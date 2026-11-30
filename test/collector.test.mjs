import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createWeGame,normalizeBattles,retryTime,SourceError} from '../lib/providers/wegame.mjs';
import {openCollector} from '../lib/collector.mjs';
import {openStore} from '../lib/store.mjs';
import {upsertReview} from '../lib/domain.mjs';
import {createServer} from '../server.mjs';

const identity={id:'fixture-openid',area:1,accountType:2,name:'示例玩家#10001'};
const row=(id='900001')=>({game_id:id,game_start_time:String(Date.now()-3600000),game_queue_id:2400,game_time_played:1300,champion_id:103,kills:12,deaths:4,assists:20,win:'Win'});
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers});
async function temporary(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),'hexscore-collector-test-'));
  t.after(async()=>{
    const resolved=path.resolve(dir);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(resolved).startsWith('hexscore-collector-test-'));
    await rm(resolved,{recursive:true,force:true});
  });return dir;
}
async function seed(t){
  const dir=await temporary(t),store=await openStore(dir);
  await store.mutate(s=>{s.players.find(p=>p.id==='player-me').wegame=identity;});
  return {dir,store};
}
async function credential(t){const dir=await temporary(t),file=path.join(dir,'wegame.cookie');await writeFile(file,'uin=o01234; tgp_ticket=synthetic-test-secret');return file;}

test('WeGame transport fixes the host, keeps cookies server-side and reloads rotated credentials',async t=>{
  const cookieFile=await credential(t),seen=[];
  const source=createWeGame({cookieFile,minGapMs:0,request:async(url,options)=>{seen.push({url,options});return json({players:[{openid:identity.id,area:1}]});}});
  const found=await source.search('示例玩家#10001');assert.equal(found[0].id,identity.id);
  assert.equal(seen[0].url,'https://www.wegame.com.cn/api/v1/wegame.pallas.game.LolBattle/SearchPlayer');
  assert.equal(seen[0].options.redirect,'error');assert.ok(seen[0].options.signal);assert.match(seen[0].options.headers.Cookie,/synthetic-test-secret/);
  await writeFile(cookieFile,'uin=o01234; tgp_ticket=rotated-test-secret');await source.search('队友#1');
  assert.match(seen[1].options.headers.Cookie,/rotated-test-secret/);
  assert.ok(!JSON.stringify(found).includes('secret'));
});
test('WeGame login, verification, hidden history, malformed data and redirects do not become empty success',async t=>{
  const cookieFile=await credential(t);
  for(const [payload,code] of [[{result:{error_code:8000102,error_message:'secret'}},'needs_login'],[{result:{error_code:8000120}},'needs_verification'],[{result:{error_code:8000021}},'private_history'],[{result:{error_code:123456}},'contract_changed'],[{},'contract_changed']]){
    const source=createWeGame({cookieFile,minGapMs:0,request:async()=>json(payload)});
    await assert.rejects(source.search('队友#1'),e=>e.code===code&&!e.message.includes('secret'));
  }
  const redirect=createWeGame({cookieFile,request:async()=>{throw Error('redirect with credential');}});
  await assert.rejects(redirect.search('队友#1'),e=>e.code==='network_error'&&!e.message.includes('credential'));
  await writeFile(cookieFile,'cookie=a\nmalformed=b');let called=false;
  await assert.rejects(createWeGame({cookieFile,request:async()=>{called=true;}}).search('队友#1'),/单行/);assert.equal(called,false);
});
test('rate limits respect numeric and date Retry-After without leaking upstream errors',async t=>{
  const cookieFile=await credential(t);let now=1700000000000,calls=0;
  const source=createWeGame({cookieFile,minGapMs:0,now:()=>now,sleep:async()=>{},request:async()=>{calls++;return json({},429,{'Retry-After':'3600'});}});
  await assert.rejects(source.search('队友#1'),e=>e.retryAt===now+3600000);
  now+=1000;await assert.rejects(source.search('队友#1'),e=>e.code==='rate_limited');assert.equal(calls,1);
  assert.equal(retryTime(new Date(now+7200000).toUTCString(),now),now+7200000);
});
test('normalization selects only Mayhem and never fabricates performance or Hexdata score',()=>{
  const p={id:'player-me',wegame:identity};const rows=[row(),{...row('other-mode'),game_queue_id:450}];
  const matches=normalizeBattles(rows,p,{103:'九尾妖狐'});
  assert.equal(matches.length,1);assert.equal(matches[0].source,'wegame');assert.equal(matches[0].champion,'九尾妖狐');assert.equal(matches[0].sourceHexScore,null);
  for(const patch of [{kills:null},{win:'new-enum'},{game_start_time:'garbage'},{game_id:123},{champion_id:1.5}])assert.throws(()=>normalizeBattles([{...row(),...patch}],p),e=>e.code==='contract_changed');
});
test('collector upserts by player and game, preserves reviews, and persists bindings on restart',async t=>{
  const {dir,store}=await seed(t);
  await store.mutate(s=>{s.players.push({id:'teammate',gameId:'队友#123',nickname:'队友',region:'艾欧尼亚',demo:false,estimate:null,wegame:{...identity,id:'other-openid'}});});
  const source={configured:true,history:async()=>[row()]};const collector=await openCollector({store,directory:dir,source});
  await collector.run();assert.equal(store.read().matches.filter(m=>m.source==='wegame').length,2);
  await store.mutate(s=>upsertReview(s,{matchId:'wegame:1:900001',playerId:'player-me',score:8,body:'这局不错'},{id:'author-a',name:'甲'}));
  await collector.run();assert.equal(store.read().reviews.filter(r=>r.authorId==='author-a').length,1);
  assert.ok(collector.status().results.every(r=>r.added===0));
  const reopened=await openStore(dir);assert.deepEqual(reopened.read().players[0].wegame,identity);assert.equal(reopened.read().matches.find(m=>m.source==='wegame').queueId,2400);
  await collector.stop();
});
test('malformed later page leaves all previous games and comments unchanged',async t=>{
  const {dir,store}=await seed(t);const before=store.read();
  const source={configured:true,history:async(_binding,offset)=>offset===0?Array.from({length:20},(_,i)=>row(String(i))):[{...row('bad'),kills:null}]};
  const collector=await openCollector({store,directory:dir,source});await collector.run();
  assert.deepEqual(store.read(),before);assert.equal(collector.status().phase,'contract_changed');assert.equal(collector.status().paused,true);
  const restarted=await openCollector({store,directory:dir,source});assert.equal(restarted.status().paused,true);assert.throws(()=>restarted.run(),/格式/);
});
test('collector serializes jobs, reports bounded history and blocks early rate-limit resume',async t=>{
  const {dir,store}=await seed(t);let release;
  const gate=new Promise(r=>release=r);let calls=0;
  const source={configured:true,history:async(_binding,offset)=>{await gate;calls++;return Array.from({length:20},(_,i)=>row(String(offset+i)));}};
  const collector=await openCollector({store,directory:dir,source});const job=collector.run();assert.throws(()=>collector.run(),/正在运行/);release();await job;
  assert.equal(calls,5);assert.equal(collector.status().results[0].truncated,true);assert.equal(store.read().matches.filter(m=>m.source==='wegame').length,100);
  source.history=async()=>{throw new SourceError('rate_limited','限流',Date.now()+3600000);};
  await collector.run();await assert.rejects(collector.resume(),/冷却/);assert.throws(()=>collector.run(),/冷却/);
});
test('private history does not delete data or prevent other players from collecting',async t=>{
  const {dir,store}=await seed(t);
  await store.mutate(s=>s.players.push({id:'teammate',gameId:'队友#123',nickname:'队友',region:'艾欧尼亚',demo:false,estimate:null,wegame:{...identity,id:'other-openid'}}));
  const source={configured:true,history:async b=>{if(b.id===identity.id)throw new SourceError('private_history','该角色隐藏了战绩');return [row()];}};
  const collector=await openCollector({store,directory:dir,source});await collector.run();assert.equal(collector.status().phase,'partial');assert.equal(collector.status().results.length,2);assert.equal(store.read().matches.filter(m=>m.source==='wegame').length,1);
});
test('automatic scheduler runs due work and does not repeat before the next interval',async t=>{
  const {dir,store}=await seed(t);let requests=0;
  const source={configured:true,history:async()=>{requests++;return [row()];}};
  const collector=await openCollector({store,directory:dir,source,intervalSeconds:300});
  try{
    collector.start();const deadline=Date.now()+6500;
    while(!collector.status().lastSuccessAt&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));
    assert.equal(requests,1);assert.ok(collector.status().lastSuccessAt>0);assert.ok(collector.status().nextRunAt>Date.now()+290000);
    await collector.pause();assert.equal(collector.status().paused,true);
    const reloaded=await openCollector({store,directory:dir,source,intervalSeconds:300});assert.equal(reloaded.status().paused,true);await reloaded.stop();
  }finally{await collector.stop();}
});
test('HTTP collector configuration requires admin and server-issued preview before binding',async t=>{
  const dir=await temporary(t),cookieFile=path.join(dir,'wegame.cookie');await writeFile(cookieFile,'tgp_ticket=fixture-secret');
  const app=await createServer({dataDir:dir,wegameCookieFile:cookieFile,wegameMinGapMs:0,wegameFetch:async url=>{
    if(url.endsWith('SearchPlayer'))return json({players:[{openid:identity.id,area:1}]});
    if(url.endsWith('GetSummonerInfo'))return json({summoner:{name:identity.name}});
    return json({battles:[row()]});
  }});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  t.after(async()=>{await app.collector.stop();await new Promise(r=>app.server.close(r));});
  const base=`http://127.0.0.1:${app.server.address().port}/api`,admin={},member={},guest={};let key;
  async function call(who,route,body){const response=await fetch(base+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Hexscore-Key':key??'',...(who.cookie?{Cookie:who.cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});if(response.headers.get('set-cookie'))who.cookie=response.headers.get('set-cookie').split(';')[0];return {status:response.status,value:await response.json()};}
  const initial=await call(guest,'/state');key=initial.value.writeKey;assert.equal(initial.value.collector,undefined);
  assert.equal((await call(guest,'/collector/search',{playerId:'player-me'})).status,401);
  await call(admin,'/auth/register',{username:'admin',name:'管理员',password:'collector-test-password'});
  await call(member,'/auth/register',{username:'member',name:'成员',password:'collector-test-password'});
  assert.equal((await call(member,'/collector/search',{playerId:'player-me'})).status,403);
  assert.equal((await call(admin,'/collector/bind',{token:'forged'})).status,400);
  const search=await call(admin,'/collector/search',{playerId:'player-me'});assert.equal(search.status,200);const token=search.value.candidates[0].token;
  assert.equal((await call(admin,'/collector/bind',{token})).status,400);
  const preview=await call(admin,'/collector/preview',{token});assert.equal(preview.value.profile.name,identity.name);
  assert.equal((await call(admin,'/collector/bind',{token})).status,200);
  assert.equal((await call(admin,'/collector/run',{})).status,202);
  while(app.collector.status().busy)await new Promise(r=>setTimeout(r,10));
  const state=await call(member,'/state');assert.equal(state.value.matches.filter(m=>m.source==='wegame').length,1);assert.ok(!JSON.stringify(state.value).includes('fixture-secret'));
  const backup=await call(admin,'/backup');assert.ok(!JSON.stringify(backup.value).includes('fixture-secret'));
});

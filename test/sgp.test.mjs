import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createSgp} from '../lib/providers/sgp.mjs';
import {SgpError,normalizeSgp} from '../lib/sgp-contract.mjs';
import {openQueryQueue} from '../lib/query-queue.mjs';
import {openStore} from '../lib/store.mjs';
import {upsertReview} from '../lib/domain.mjs';
import {createServer} from '../server.mjs';
import {createWorker} from '../worker.mjs';

const identity={region:'HN1',puuid:'synthetic-puuid-1234567890',name:'示例玩家#10001'};
const key='synthetic-node-secret-123456789012345678901234';
const json=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers});
const row=(id=900001)=>({metadata:{match_id:`HN1_${id}`},json:{gameId:id,platformId:'HN1',queueId:2400,gameStartTimestamp:Date.now()-3600000,gameDuration:1300,participants:[{puuid:identity.puuid,championId:103,kills:12,deaths:4,assists:20,win:true},{puuid:'unrelated-private-player',kills:5}]}});
async function temporary(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),'hexscore-sgp-test-'));
  t.after(async()=>{const target=path.resolve(dir);assert.ok(target.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(target).startsWith('hexscore-sgp-test-'));await rm(target,{recursive:true,force:true});});return dir;
}
async function seed(t,options={}){
  const directory=await temporary(t),store=await openStore(directory);
  await store.mutate(s=>{s.players.find(p=>p.id==='player-me').sgp=identity;});
  const q=await openQueryQueue({store,directory,configured:true,...options});
  return {directory,store,q};
}
const claim=async q=>{const {job}=await q.poll({workerId:'test-worker'});assert.ok(job);return {jobId:job.id,workerId:'test-worker',lease:job.lease};};

test('SGP uses fixed CN routes, separate token types, rotation and safe failures',async t=>{
  const dir=await temporary(t),credentialFile=path.join(dir,'source.json'),seen=[];
  const credentials={version:1,regions:{HN1:{accessToken:'synthetic-access-token',leagueSessionToken:'synthetic-session-token'}}};
  await writeFile(credentialFile,JSON.stringify(credentials));
  const source=createSgp({credentialFile,minGapMs:0,request:async(url,options)=>{seen.push({url,options});return json(options.method==='POST'?[identity]:{games:[row()]});}});
  assert.equal((await source.profile(identity)).puuid,identity.puuid);await source.history(identity);
  assert.equal(seen[0].url,'https://hn1-k8s-sgp.lol.qq.com:21019/summoner-ledge/v1/regions/HN1/summoners/puuids');
  assert.equal(seen[0].options.headers.Authorization,'Bearer synthetic-session-token');
  assert.equal(seen[1].options.headers.Authorization,'Bearer synthetic-access-token');
  assert.match(seen[1].url,/SUMMARY\?startIndex=0&count=20$/);assert.equal(seen[1].options.redirect,'error');assert.ok(seen[1].options.signal);
  credentials.regions.HN1.accessToken='rotated-synthetic-access';await writeFile(credentialFile,JSON.stringify(credentials));await source.history(identity);
  assert.equal(seen[2].options.headers.Authorization,'Bearer rotated-synthetic-access');
  await assert.rejects(source.history({...identity,region:'evil.example'}),e=>e.code==='contract_changed');assert.equal(seen.length,3);
  for(const [status,code] of [[401,'needs_login'],[403,'access_denied'],[404,'not_found'],[500,'network_error']]){
    await assert.rejects(createSgp({credentialFile,minGapMs:0,request:async()=>json({secret:'never-reflect-this'},status)}).history(identity),e=>e.code===code&&!e.message.includes('never-reflect'));
  }
  await assert.rejects(createSgp({credentialFile,minGapMs:0,request:async()=>json({})}).history(identity),e=>e.code==='contract_changed');
  await writeFile(credentialFile,'bad-json');await assert.rejects(source.history(identity),e=>e.code==='needs_login');
});

test('SGP honors Retry-After without another upstream request',async t=>{
  const dir=await temporary(t),credentialFile=path.join(dir,'source.json');
  await writeFile(credentialFile,JSON.stringify({version:1,regions:{HN1:{accessToken:'synthetic-access-token'}}}));
  let clock=Date.now(),calls=0;
  const source=createSgp({credentialFile,minGapMs:0,now:()=>clock,request:async()=>{calls++;return json({},429,{'Retry-After':'3600'});}});
  await assert.rejects(source.history(identity),e=>e.retryAt===clock+3600000);clock+=1000;
  await assert.rejects(source.history(identity),e=>e.code==='rate_limited');assert.equal(calls,1);
});

test('real CN empty legacy names remain explicit and never impersonate a verified game name',async t=>{
  const source=createSgp({minGapMs:0,credentialLoader:async()=>({version:1,regions:{HN1:{leagueSessionToken:'synthetic-session-token'}}}),request:async()=>json([{puuid:identity.puuid,name:''}])});
  const profile=await source.profile(identity);
  assert.equal(profile.name,undefined);assert.equal(profile.nameUnavailable,true);assert.equal(profile.puuid,identity.puuid);
  const {q,store,directory}=await seed(t);
  const jobId=await q.verify('player-me',identity);await q.complete({...await claim(q),profile});await q.bind(jobId);
  const restored=await openStore(directory);assert.equal(restored.read().players[0].sgp.nameUnavailable,true);assert.equal(store.read().players[0].sgp.name,undefined);
  await q.stop();
  const malformed=createSgp({minGapMs:0,credentialLoader:async()=>({version:1,regions:{HN1:{leagueSessionToken:'synthetic-session-token'}}}),request:async()=>json([{puuid:identity.puuid}])});
  await assert.rejects(malformed.profile(identity),e=>e.code==='contract_changed');
});

test('SGP normalization checks identity, shard and match id and never invents a score',()=>{
  const player={id:'player-me',sgp:identity};
  const other=row(900002);other.json.queueId=450;
  const matches=normalizeSgp([row(),other],player,{103:'九尾妖狐'});
  assert.equal(matches.length,1);assert.equal(matches[0].champion,'九尾妖狐');assert.equal(matches[0].sourceHexScore,null);
  assert.ok(!JSON.stringify(matches).includes('unrelated-private-player'));
  for(const change of [r=>r.json.platformId='HN10',r=>r.metadata.match_id='HN1_1',r=>r.json.participants[0].puuid='wrong-player',r=>r.json.participants[0].kills=null,r=>r.json.gameStartTimestamp=3]){
    const r=row();change(r);assert.throws(()=>normalizeSgp([r],player),e=>e.code==='contract_changed');
  }
});

test('durable queue deduplicates, expires leases and rejects stale or forged completions',async t=>{
  let clock=Date.now();const {q,store,directory}=await seed(t,{now:()=>clock});
  const a=await q.enqueue('player-me'),b=await q.enqueue('player-me');assert.deepEqual(a,b);
  const old=await claim(q);assert.equal((await q.poll({workerId:'second'})).job,null);
  await assert.rejects(q.complete({...old,lease:'wrong',rows:[row()],scanned:1,truncated:false}),e=>e.status===409);
  await q.stop();clock+=181000;
  const restarted=await openQueryQueue({store,directory,configured:true,now:()=>clock});
  const current=await claim(restarted);assert.equal(current.jobId,old.jobId);assert.notEqual(current.lease,old.lease);
  await assert.rejects(restarted.complete({...old,rows:[row()],scanned:1,truncated:false}),e=>e.status===409);
  await restarted.complete({...current,rows:[row()],scanned:1,truncated:false});
  await restarted.complete({...current,rows:[row()],scanned:1,truncated:false});
  assert.equal(store.read().matches.filter(m=>m.source==='sgp').length,1);
  assert.ok(!JSON.stringify(restarted.status()).includes(current.lease));await restarted.stop();
});

test('repeated histories keep votes; invalid pages and changed identities never partially import',async t=>{
  const {q,store}=await seed(t);
  await q.enqueue('player-me');await q.complete({...await claim(q),rows:[row()],scanned:1,truncated:false});
  await store.mutate(s=>upsertReview(s,{matchId:'sgp:HN1_900001',playerId:'player-me',score:10,body:'这把不错'},{id:'real-user',name:'队友'}));
  await q.enqueue('player-me');const lease=await claim(q);
  const broken=row(900003);broken.json.participants[0].puuid='wrong-identity';
  await assert.rejects(q.complete({...lease,rows:[row(900002),broken],scanned:2,truncated:false}));
  assert.equal(store.read().matches.filter(m=>m.source==='sgp').length,1);
  await q.complete({...lease,rows:[row()],scanned:1,truncated:false});assert.equal(store.read().reviews.find(r=>r.authorId==='real-user').body,'这把不错');
  await q.enqueue('player-me');const changed=await claim(q);
  await store.mutate(s=>{s.players.find(p=>p.id==='player-me').sgp.puuid='different-puuid-1234567890';});
  await assert.rejects(q.complete({...changed,rows:[row(900004)],scanned:1,truncated:false}),/绑定已改变/);await q.stop();
});

test('expired auth pauses across restarts and rate limits cannot be resumed early',async t=>{
  let clock=Date.now();const {q,store,directory}=await seed(t,{now:()=>clock});
  await q.enqueue();await q.failure({...await claim(q),code:'needs_login',message:'never-save-this-secret'});await q.stop();
  const restarted=await openQueryQueue({store,directory,configured:true,now:()=>clock});
  assert.equal(restarted.status().paused,true);assert.equal((await restarted.poll({workerId:'test-worker'})).job,null);
  assert.ok(!(await readFile(path.join(directory,'queries.json'),'utf8')).includes('never-save-this-secret'));
  await restarted.resume();await restarted.failure({...await claim(restarted),code:'rate_limited',retryAt:clock+3600000});
  await assert.rejects(restarted.resume(),e=>e.status===429);clock+=3600001;await restarted.resume();assert.ok((await restarted.poll({workerId:'test-worker'})).job);await restarted.stop();
});

test('HTTP worker flow verifies role, binds explicitly, imports, isolates auth and hides secrets',async t=>{
  const dataDir=await temporary(t),keyFile=path.join(dataDir,'node.key');await writeFile(keyFile,key);
  const {server,store,queries,collector}=await createServer({dataDir,nodeKeyFile:keyFile});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{await queries.stop();await collector.stop();await new Promise(r=>server.close(r));});
  const base=`http://127.0.0.1:${server.address().port}`;
  const guest=await (await fetch(base+'/api/state')).json();assert.equal(guest.queries,undefined);
  const headers={'Content-Type':'application/json','x-hexscore-key':guest.writeKey};
  const post=(route,body={},extra={})=>fetch(base+'/api/'+route,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
  let response=await post('auth/register',{username:'admin',name:'管理员',password:'synthetic-password-123'});assert.equal(response.status,200);
  headers.Cookie=response.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('worker/poll',{workerId:'test-worker'})).status,401);
  response=await post('sgp/verify',{playerId:'player-me',...identity});assert.equal(response.status,202);const {jobId}=await response.json();
  assert.equal((await post('sgp/bind',{jobId})).status,400);
  const seen=[];
  const worker=createWorker({serverUrl:base,keyFile,workerId:'test-worker',source:{profile:async()=>identity,history:async()=>[row()]},request:async(url,options)=>{seen.push(options.body);return fetch(url,options);}});
  assert.equal((await worker.runOnce()).state,'done');assert.equal(store.read().players[0].sgp,undefined);
  assert.equal((await post('sgp/bind',{jobId})).status,200);assert.equal(store.read().players[0].sgp.puuid,identity.puuid);
  assert.equal((await post('sgp/run',{})).status,202);assert.equal((await worker.runOnce()).state,'done');
  assert.equal(store.read().matches.filter(m=>m.source==='sgp').length,1);assert.ok(!seen.join('').includes('unrelated-private-player'));
  const state=await (await fetch(base+'/api/state',{headers:{Cookie:headers.Cookie}})).text();assert.ok(!state.includes(key));assert.ok(!state.includes('"lease"'));
  // Node credentials never authorize normal account actions; member sessions never authorize worker endpoints.
  assert.equal((await post('sgp/run',{}, {Cookie:'',Authorization:`Bearer ${key}`})).status,401);
  response=await post('auth/register',{username:'member',name:'队友',password:'synthetic-password-123'},{Cookie:''});
  const member=response.headers.get('set-cookie').split(';')[0];assert.equal((await post('sgp/run',{}, {Cookie:member})).status,403);
  const backup=await (await fetch(base+'/api/backup',{headers:{Cookie:headers.Cookie}})).text();assert.ok(!backup.includes(key));assert.ok(backup.includes('"sgp"'));
});

test('worker caps pagination at 100 and upstream errors do not import partial results',async t=>{
  const dir=await temporary(t),keyFile=path.join(dir,'node.key');await writeFile(keyFile,key);const requests=[];
  const job={id:'job',kind:'history',playerId:'player-me',binding:identity,lease:'lease'};
  const request=async(url,options)=>{requests.push({url,body:JSON.parse(options.body)});return json(url.endsWith('/poll')?{job}:{ok:true});};
  const worker=createWorker({keyFile,request,source:{history:async(b,offset)=>Array.from({length:20},(_,i)=>row(900001+offset+i))}});
  await worker.runOnce();assert.equal(requests.at(-1).body.scanned,100);assert.equal(requests.at(-1).body.truncated,true);assert.equal(requests.at(-1).body.rows.length,100);
  requests.length=0;
  const broken=createWorker({keyFile,request,source:{history:async(b,offset)=>{if(offset)throw new SgpError('needs_login');return Array.from({length:20},(_,i)=>row(900001+i));}}});
  assert.equal((await broken.runOnce()).state,'needs_login');assert.ok(requests.at(-1).url.endsWith('/fail'));assert.ok(!requests.some(r=>r.url.endsWith('/complete')));
});

test('scheduled SGP jobs run only when due and paused queues remain idle',async t=>{
  const {q,directory,store}=await seed(t,{intervalSeconds:300});
  t.after(()=>q.stop());q.start();
  const deadline=Date.now()+6500;
  while(!q.status().pending&&Date.now()<deadline)await new Promise(r=>setTimeout(r,50));
  assert.equal(q.status().pending,1);const next=q.status().nextRunAt;assert.ok(next>Date.now()+290000);
  const lease=await claim(q);await q.complete({...lease,rows:[row()],scanned:1,truncated:false});
  assert.equal(q.status().pending,0);assert.equal(q.status().nextRunAt,next);
  await q.pause();await q.stop();
  const restarted=await openQueryQueue({store,directory,configured:true,intervalSeconds:300});
  assert.equal(restarted.status().paused,true);assert.equal((await restarted.poll({workerId:'test-worker'})).job,null);await restarted.stop();
});

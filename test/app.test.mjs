import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createServer} from '../server.mjs';
import {performance,normalizeReport,validateBackup,createInitialState} from '../lib/domain.mjs';
import {openStore} from '../lib/store.mjs';

const report=()=>({report:{schemaVersion:'hexdata-public-match-report-v1',resolvedGameId:'示例玩家#10001',regionKey:'HN1',generatedAt:Date.now(),targetEstimate:{status:'ready',score:2000,confidence:'medium'},recentMatches:[{gameId:'test-match-001',startedAt:Date.now()-3600000,durationSeconds:1200,targetWin:true,targetMatchSummary:{championId:103,championName:'九尾妖狐',kills:12,deaths:4,assists:20,matchHexScore:84}}]}});

test('automatic score stays finite and does not invent missing performance',()=>{
  assert.equal(performance({kills:null,deaths:2,assists:3}).score,null);
  for(const kills of [0,1,50])for(const deaths of [0,1,30]){
    const score=performance({kills,deaths,assists:40,win:true,durationSeconds:1200}).score;
    assert.ok(Number.isFinite(score)&&score>=2&&score<=10);
  }
});
test('report identity, missing stats, and backup references are validated',()=>{
  const p={id:'p',gameId:'示例玩家#10001'};
  const x=report();x.report.recentMatches[0].targetMatchSummary.kills=null;
  assert.equal(performance(normalizeReport(x,p).matches[0]).score,null);
  assert.throws(()=>normalizeReport(report(),{id:'p',gameId:'别人#123'}),/报告属于/);
  const s=createInitialState();s.reviews[0].playerId='missing';assert.throws(()=>validateBackup(s),/关联/);
});

test('public deployment requires invite, validates host and issues Secure cookies',async()=>{
  await assert.rejects(createServer({publicOrigin:'http://hex.example.com',inviteCode:'1234567890123456'}),/HTTPS/);
  await assert.rejects(createServer({publicOrigin:'https://hex.example.com',inviteCode:'short'}),/邀请码|INVITE_CODE/);
  const directory=await mkdtemp(path.join(os.tmpdir(),'hexscore-test-'));
  const {server}=await createServer({dataDir:directory,publicOrigin:'https://hex.example.com',inviteCode:'test-invite-code-1234'});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const request=(route,options={})=>new Promise((resolve,reject)=>{
    const req=http.request(base+route,{method:options.method??'GET',headers:options.headers},res=>{let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,value:JSON.parse(body),headers:res.headers}));});
    req.on('error',reject);req.end(options.body);
  });
  try{
    const headers={Host:'hex.example.com',Origin:'https://hex.example.com','Content-Type':'application/json'};
    const state=(await request('/api/state',{headers})).value;assert.equal(state.requiresInvite,true);headers['X-Hexscore-Key']=state.writeKey;
    const payload={username:'owner',name:'拥有者',password:'owner-test-password'};
    assert.equal((await request('/api/auth/register',{method:'POST',headers,body:JSON.stringify(payload)})).status,403);
    const res=await request('/api/auth/register',{method:'POST',headers,body:JSON.stringify({...payload,inviteCode:'test-invite-code-1234'})});
    const cookie=res.headers['set-cookie'].join(';');assert.equal(res.status,200);assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Strict/);assert.match(cookie,/; Secure/);
    assert.equal((await request('/api/health',{headers:{Host:'wrong.example.com'}})).status,403);
  }finally{
    await new Promise(resolve=>server.close(resolve));
    const resolved=path.resolve(directory);if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep)||!path.basename(resolved).startsWith('hexscore-test-'))throw Error('Unexpected cleanup target');
    await rm(resolved,{recursive:true,force:true});
  }
});

test('local service, accounts and persistent votes work together',async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'hexscore-test-'));
  const requests=[];
  const app=await createServer({dataDir:directory,upstreamFetch:async(url,opts)=>{
    requests.push({url,auth:opts.headers.Authorization});
    if(url.endsWith('/v1/auth/login'))return new Response(JSON.stringify({sessionToken:'fixture-upstream-session'}),{status:200});
    return new Response(JSON.stringify(report()),{status:200});
  }});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const guest={},alice={},bob={};let voteId;
  async function call(client,route,body,method=body===undefined?'GET':'POST',extra={}){
    const res=await fetch(base+'/api'+route,{method,headers:{...(body!==undefined?{'Content-Type':'application/json','X-Hexscore-Key':client.key??guest.key}:{}),...(client.cookie?{Cookie:client.cookie}:{}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const cookie=res.headers.get('set-cookie');if(cookie)client.cookie=cookie.split(';')[0];const value=await res.json();if(value.writeKey)client.key=value.writeKey;return {status:res.status,value};
  }
  try{
    await t.test('guest can preview only synthetic records; unsafe requests fail',async()=>{
      const r=await call(guest,'/state');assert.equal(r.status,200);assert.equal(r.value.user,null);assert.ok(r.value.players.every(p=>p.demo));
      assert.equal((await call(guest,'/reviews',{matchId:'demo-match-0',playerId:'demo-0',score:8,body:''})).status,401);
      assert.equal((await call(guest,'/auth/register',{},'POST',{'X-Hexscore-Key':'wrong'})).status,403);
      assert.equal((await call(guest,'/auth/login',{},'POST',{Origin:'https://untrusted.example'})).status,403);
    });
    await t.test('register creates distinct accounts with first admin and hashed passwords',async()=>{
      const a=await call(alice,'/auth/register',{username:'alice',name:'甲队友',password:'test-password-123'});assert.equal(a.status,200);assert.equal(a.value.user.role,'admin');alice.id=a.value.user.id;
      const b=await call(bob,'/auth/register',{username:'bob',name:'乙队友',password:'test-password-456'});assert.equal(b.status,200);assert.equal(b.value.user.role,'member');bob.id=b.value.user.id;assert.notEqual(alice.id,bob.id);
      const accounts=await readFile(path.join(directory,'accounts.json'),'utf8');assert.ok(!accounts.includes('test-password'));assert.match(accounts,/"hash"/);
      const state=await call(alice,'/state');assert.ok(!JSON.stringify(state.value).includes('"hash"'));assert.equal(state.value.players.filter(p=>!p.demo).length,1);
      assert.equal((await call(guest,'/auth/register',{username:'ALICE',name:'冒名',password:'another-password'})).status,409);
    });
    await t.test('login failures are generic and existing account can log in again',async()=>{
      assert.equal((await call({},'/auth/login',{username:'alice',password:'incorrect'})).status,401);
      assert.equal((await call(alice,'/auth/login',{username:'alice',password:'test-password-123'})).status,200);
    });
    await t.test('same match gets one vote per account, repeat submit edits, forged author ignored',async()=>{
      const input={matchId:'demo-match-0',playerId:'demo-0',score:8,body:'第一条评价',authorId:bob.id};
      const first=await call(alice,'/reviews',input);assert.equal(first.status,200);voteId=first.value.review.id;assert.equal(first.value.review.authorId,alice.id);
      await Promise.all([call(alice,'/reviews',{...input,score:10,body:'改成十分'}),call(bob,'/reviews',{...input,score:6,body:'独立评价'})]);
      const state=(await call(alice,'/state')).value;const rows=state.reviews.filter(r=>r.matchId===input.matchId&&r.playerId===input.playerId&&[alice.id,bob.id].includes(r.authorId));
      assert.equal(rows.length,2);assert.equal(rows.find(r=>r.authorId===alice.id).id,voteId);assert.equal(rows.find(r=>r.authorId===alice.id).score,10);
    });
    await t.test('users cannot delete another account vote or access administrator backup',async()=>{
      assert.equal((await call(bob,'/reviews/'+voteId,{},'DELETE')).status,403);
      assert.equal((await call(bob,'/backup')).status,403);
      assert.equal((await call(bob,'/players/player-me',{},'DELETE')).status,403);
      assert.equal((await call(alice,'/backup')).status,200);
    });
    await t.test('nickname edits preserve identity and votes; re-opened store preserves values',async()=>{
      await call(alice,'/profile',{name:'改名后的甲队友'});
      const reopened=await openStore(directory);const row=reopened.read().reviews.find(r=>r.id===voteId);
      assert.equal(row.authorId,alice.id);assert.equal(row.author,'改名后的甲队友');assert.equal(row.score,10);
    });
    await t.test('report import is idempotent and mismatch leaves existing data intact',async()=>{
      for(let i=0;i<2;i++)assert.equal((await call(alice,'/import-report',{playerId:'player-me',report:report()})).status,200);
      const state=(await call(alice,'/state')).value;assert.equal(state.matches.filter(m=>m.source==='hexdata').length,1);
      const wrong=report();wrong.report.resolvedGameId='其他人#123';assert.equal((await call(alice,'/import-report',{playerId:'player-me',report:wrong})).status,400);
      assert.equal((await call(alice,'/state')).value.matches.length,state.matches.length);
    });
    await t.test('Hexdata connection belongs only to the current session and never persists tokens',async()=>{
      assert.equal((await call(alice,'/hexdata/login',{identifier:'fixture',password:'fixture-password'})).status,200);
      assert.equal((await call(alice,'/state')).value.connected,true);assert.equal((await call(bob,'/state')).value.connected,false);
      assert.equal((await call(bob,'/hexdata/pull',{})).status,401);
      assert.equal((await call(alice,'/hexdata/pull',{})).value.ok,true);
      assert.ok(requests.some(r=>r.url.endsWith('/v1/public/match-report')&&r.auth==='Bearer fixture-upstream-session'));
      assert.ok(!(await readFile(path.join(directory,'database.json'),'utf8')).includes('fixture-upstream'));
    });
    await t.test('invalid restore leaves current data untouched; logout prevents further writes',async()=>{
      const prior=app.store.read();assert.equal((await call(alice,'/restore',{schemaVersion:99})).status,400);assert.deepEqual(app.store.read(),prior);
      await call(alice,'/auth/logout',{});assert.equal((await call(alice,'/state')).value.user,null);
      assert.equal((await call(alice,'/reviews',{matchId:'demo-match-0',playerId:'demo-0',score:2,body:''})).status,401);
    });
  }finally{
    await new Promise(resolve=>app.server.close(resolve));
    const resolved=path.resolve(directory),expected=path.resolve(os.tmpdir())+path.sep;
    if(!resolved.startsWith(expected)||!path.basename(resolved).startsWith('hexscore-test-'))throw Error('Unexpected cleanup target');
    await rm(resolved,{recursive:true,force:true});
  }
});

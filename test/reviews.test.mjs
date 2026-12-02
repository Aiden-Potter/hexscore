import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServer} from '../server.mjs';
import {createInitialState,upsertReview,validateBackup,reviewSummary} from '../lib/domain.mjs';
import {openStore} from '../lib/store.mjs';
import {matchRoast} from '../public/scoring.js';

test('zero is a real vote in averages, distribution, edits and restored backups',()=>{
  const state=createInitialState();state.reviews=[];
  const input={matchId:'demo-match-0',playerId:'demo-0',score:0,body:'这把下饭，下把加油'};
  const first=upsertReview(state,input,{id:'a',name:'甲'});
  upsertReview(state,{...input,score:10},{id:'b',name:'乙'});
  assert.deepEqual(reviewSummary(state.reviews,input.matchId,input.playerId),{count:2,average:5,distribution:[1,0,0,0,0,0,0,0,0,0,1]});
  const restored=validateBackup(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.reviews.find(r=>r.id===first.id).score,0);
  const updated=upsertReview(restored,{...input,score:8},{id:'a',name:'甲'});
  assert.equal(updated.id,first.id);assert.equal(restored.reviews.length,2);
  for(let score=0;score<=10;score++){
    upsertReview(restored,{...input,score},{id:'a',name:'甲'});
    assert.equal(validateBackup(restored).reviews.find(r=>r.id===first.id).score,score);
    const summary=reviewSummary(restored.reviews,input.matchId,input.playerId);
    assert.equal(summary.average,(score+10)/2);assert.equal(summary.distribution[10-score],score===10?2:1);
  }
  for(const score of [-2,11,0.5,null,'0',NaN]){
    assert.throws(()=>upsertReview(restored,{...input,score},{id:'a',name:'甲'}),/请选择/);
    const invalid=structuredClone(restored);invalid.reviews[0].score=score;
    assert.throws(()=>validateBackup(invalid),/评分关联/);
  }
});

test('API accepts every integer score, persists one-point votes and rejects missing scores',async()=>{
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'hexscore-review-test-'));
  const {server}=await createServer({dataDir});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  let cookie='',key='';
  async function call(route,body){
    const res=await fetch(base+'/api'+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-Hexscore-Key':key,Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    const value=await res.json();if(value.writeKey)key=value.writeKey;
    return {status:res.status,value};
  }
  try{
    await call('/state');
    assert.equal((await call('/auth/register',{username:'review_test',name:'测试队友',password:'local-test-password'})).status,200);
    const input={matchId:'demo-match-0',playerId:'demo-0',score:0,body:'零分测试'};
    const first=await call('/reviews',input);assert.equal(first.status,200);assert.equal(first.value.review.score,0);
    for(const score of [0,1,2,3,4,5,6,7,8,9,10,1]){
      const saved=await call('/reviews',{...input,score});assert.equal(saved.status,200);assert.equal(saved.value.review.id,first.value.review.id);assert.equal(saved.value.review.score,score);
    }
    assert.equal((await call('/reviews',{matchId:input.matchId,playerId:input.playerId})).status,400);
    const backup=(await call('/backup')).value;
    assert.equal((await call('/restore',backup)).status,200);
    const store=await openStore(dataDir);
    const saved=store.read().reviews.find(r=>r.id===first.value.review.id);assert.equal(saved.score,1);assert.equal(saved.body,'零分测试');
  }finally{
    await new Promise(resolve=>server.close(resolve));
    assert.ok(dataDir.startsWith(path.join(os.tmpdir(),'hexscore-review-test-')));
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('rule commentary handles missing data and describes recorded numbers only',()=>{
  assert.match(matchRoast({kills:null,deaths:0,assists:0}).basis,/缺失/);
  assert.match(matchRoast({kills:0,deaths:0,assists:0}).title,/不下结论/);
  const lines=matchRoast({kills:3,deaths:15,assists:4});assert.match(lines.body,/15 次阵亡/);
  assert.match(matchRoast({kills:1,deaths:4,assists:30}).body,/30 次助攻/);
  assert.match(matchRoast({kills:20,deaths:2,assists:5}).body,/20 个击杀/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createInitialState,upsertReview,validateBackup} from '../lib/domain.mjs';
import {mergeClientUpload} from '../lib/client-upload.mjs';
import {retainMatchLibrary} from '../lib/match-library.mjs';
import {reviewTargets,reviewBelongsTo} from '../public/review-targets.js';
import {createServer} from '../server.mjs';
import {openStore} from '../lib/store.mjs';

function payload(owner=0){
  const roster=Array.from({length:10},(_,i)=>({participantId:i+1,teamId:i<5?100:200,championId:23+i,gameId:`玩家${i}#1000`,kills:10,deaths:5,assists:20,win:i<5}));
  const p=roster[owner],puuid=`participant-puuid-${owner}`;
  return {version:1,owner:{region:'HN1',puuid,gameId:p.gameId},games:[{gameId:98766,startedAt:Date.now()-60000,durationSeconds:1200,context:{ownerTeamId:p.teamId,uploaderGameId:p.gameId,uploaderWin:p.win,gameVersion:'16.23',lineup:roster.map(({teamId,championId})=>({teamId,championId})),roster},participants:[{...p,puuid}]}]};
}
const author={id:'friend',name:'朋友'};
test('both teams receive reviews without registration; repeats, restore and later opponent uploads preserve one vote',()=>{
  let state=createInitialState();mergeClientUpload(state,payload());
  const match=state.matches.find(m=>m.source==='client'),before=state.players.length;
  const targets=reviewTargets(state,match.id);assert.equal(targets.length,10);
  assert.equal(targets.filter(p=>p.teamId===200).length,5);
  for(const playerId of ['participant:2','participant:6'])upsertReview(state,{matchId:match.id,playerId,score:0,body:'本局点评'},author);
  assert.equal(state.players.length,before);assert.equal(state.matches.filter(m=>m.source==='client').length,1);
  const vote=state.reviews.find(r=>r.matchId===match.id&&r.playerId==='participant:6');
  mergeClientUpload(state,payload());retainMatchLibrary(state);state=validateBackup(state);
  assert.equal(state.reviews.find(r=>r.id===vote.id).score,0);
  mergeClientUpload(state,payload(5));
  const member=state.players.find(p=>p.gameId==='玩家5#1000');
  const edited=upsertReview(state,{matchId:match.id,playerId:member.id,score:1},author);
  assert.equal(edited.id,vote.id);
  const target=reviewTargets(state,match.id).find(m=>m.playerId==='participant:6');
  assert.equal(state.reviews.filter(r=>reviewBelongsTo(r,target)).length,1);
  assert.equal(validateBackup(state).reviews.find(r=>r.id===vote.id).score,1);
  for(const playerId of [undefined,null,6,'','participant:0','participant:11','participant:06','unknown'])assert.throws(()=>upsertReview(state,{matchId:match.id,playerId,score:5},author));
  assert.throws(()=>upsertReview(state,{matchId:'missing',playerId:'participant:6',score:5},author));
  state.matches=state.matches.filter(m=>m.id!==match.id);retainMatchLibrary(state);
  assert.equal(state.reviews.some(r=>r.id===vote.id),false);
});

test('legacy member reviews and roster-slot reviews share a vote and reject duplicate aliases in backups',()=>{
  const state=createInitialState();mergeClientUpload(state,payload());
  const match=state.matches.find(m=>m.source==='client');
  const vote=upsertReview(state,{matchId:match.id,playerId:match.playerId,score:8},author);
  vote.playerId=match.playerId; // Existing pre-upgrade database format.
  assert.equal(upsertReview(state,{matchId:match.id,playerId:'participant:1',score:9},author).id,vote.id);
  const clean=validateBackup(state);assert.equal(clean.reviews.find(r=>r.id===vote.id).score,9);
  clean.reviews.push({...vote,id:'duplicate',playerId:'participant:1'});
  assert.throws(()=>validateBackup(clean),/评分关联/);
});

test('opponent review API persists, isolates authors and survives re-open without adding an opponent to crew',async t=>{
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'hexscore-opponent-test-'));
  const {server,store}=await createServer({dataDir});
  await store.mutate(s=>mergeClientUpload(s,payload()));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await rm(dataDir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`;
  const module=await fetch(base+'/review-targets.js');
  assert.equal(module.status,200);assert.match(module.headers.get('content-type'),/javascript/);
  assert.match(await module.text(),/export function reviewTargets/);
  const key=(await(await fetch(base+'/api/state')).json()).writeKey;
  async function call(route,body,cookie='',method='POST'){
    const response=await fetch(base+'/api'+route,{method,headers:{'Content-Type':'application/json','X-Hexscore-Key':key,Cookie:cookie},body:JSON.stringify(body)});
    return {status:response.status,value:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  const matchId=store.read().matches.find(m=>m.source==='client').id;
  const body={matchId,playerId:'participant:6',score:0,body:'对面的操作值得点评'};
  assert.equal((await call('/reviews',body)).status,401);
  const a=(await call('/auth/register',{username:'reviewer_a',name:'甲',password:'test-password'})).cookie;
  const b=(await call('/auth/register',{username:'reviewer_b',name:'乙',password:'test-password'})).cookie;
  const first=await call('/reviews',body,a);assert.equal(first.status,200);
  assert.equal((await call('/reviews',{...body,score:1},a)).value.review.id,first.value.review.id);
  assert.equal((await call('/reviews',{...body,score:10},b)).status,200);
  assert.equal((await call('/reviews/'+first.value.review.id,{},b,'DELETE')).status,403);
  assert.equal((await call('/reviews',{...body,playerId:'participant:11'},a)).status,404);
  const saved=(await openStore(dataDir)).read();
  assert.equal(saved.reviews.filter(r=>r.matchId===matchId).length,2);
  assert.equal(saved.players.some(p=>p.gameId==='玩家5#1000'),false);
  assert.equal((await call('/reviews/'+first.value.review.id,{},a,'DELETE')).status,200);
});

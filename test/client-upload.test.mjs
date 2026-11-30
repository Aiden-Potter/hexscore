import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {mergeClientUpload} from '../lib/client-upload.mjs';
import {createInitialState,validateBackup,upsertReview} from '../lib/domain.mjs';
import {createServer} from '../server.mjs';
const fixture=()=>({version:1,owner:{region:'HN1',puuid:'uploader-puuid-123456',gameId:'示例玩家#10001'},games:[{gameId:123456,startedAt:Date.now()-60000,durationSeconds:1200,participants:[{puuid:'uploader-puuid-123456',gameId:'示例玩家#10001',championId:103,kills:10,deaths:3,assists:20,win:true},{puuid:'teammate-puuid-123456',gameId:'队友#1000',championId:22,kills:8,deaths:5,assists:30,win:true}]}]});

test('multiple uploaders deduplicate the same game and retain votes',()=>{
  let s=createInitialState();const payload=fixture();
  assert.deepEqual(mergeClientUpload(s,payload),{games:1,added:1,updated:0,registered:0});
  assert.equal(s.players.filter(p=>!p.demo).length,1);
  const m=s.matches.find(m=>m.source==='client');
  upsertReview(s,{matchId:m.id,playerId:m.playerId,score:8,body:'不错'},{id:'reviewer',name:'朋友'});
  s=validateBackup(s);const votes=structuredClone(s.reviews);
  assert.deepEqual(mergeClientUpload(s,payload),{games:1,added:0,updated:1,registered:0});
  assert.deepEqual(s.reviews,votes);
  payload.owner={region:'HN1',puuid:payload.games[0].participants[1].puuid,gameId:payload.games[0].participants[1].gameId};
  assert.deepEqual(mergeClientUpload(s,payload),{games:1,added:1,updated:1,registered:0});
  assert.deepEqual(s.reviews,votes);
});

test('rejects unrelated games, malformed stats, duplicate participants and oversized batches',()=>{
  for(const corrupt of [p=>p.games[0].participants.shift(),p=>p.games[0].participants[0].kills=-1,p=>p.games[0].participants.push(p.games[0].participants[0]),p=>p.games=Array(21).fill(p.games[0])]){
    const p=fixture();corrupt(p);assert.throws(()=>mergeClientUpload(createInitialState(),p));
  }
});

test('HTTP preview/upload accepts members, rejects foreign selections, preserves data after failed upload',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'hexscore-upload-test-'));
  const previewFixture=fixture();previewFixture.games.push({...structuredClone(previewFixture.games[0]),gameId:123457});
  const {server,store}=await createServer({dataDir:directory,localReader:async()=>previewFixture});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const key=(await(await fetch(base+'/api/state')).json()).writeKey;
  async function call(route,body,cookie=''){
    const res=await fetch(base+'/api'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Hexscore-Key':key,Cookie:cookie},body:JSON.stringify(body)});
    return {status:res.status,value:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
  }
  try{
    assert.equal((await call('/client-upload',fixture())).status,401);
    const admin=(await call('/auth/register',{username:'owner',name:'站长',password:'password-123456'})).cookie;
    const member=(await call('/auth/register',{username:'member',name:'朋友',password:'password-123456'})).cookie;
    assert.equal((await call('/client-upload',fixture(),member)).status,200);
    assert.equal((await call('/local/preview',{},member)).status,200);
    const preview=await call('/local/preview',{},admin);assert.equal(preview.status,200);
    assert.equal((await call('/local/upload',{token:preview.value.token,gameIds:[999]},admin)).status,400);
    const uploaded=await call('/local/upload',{token:preview.value.token,gameIds:[123456]},admin);
    assert.equal(uploaded.status,200);assert.equal(uploaded.value.updated,1);
    assert.equal((await(await fetch(base+'/api/state')).json()).uploadOwner,undefined);
    const selected=await call('/local/upload',{token:preview.value.token,gameIds:[123456],playerPuuids:[]},admin);
    assert.equal(selected.value.updated,1);assert.equal(selected.value.added,0);
    assert.equal(store.read().matches.filter(m=>m.source==='client').length,1);
    const record=store.read().matches.find(m=>m.source==='client');
    assert.equal((await call('/favorites',{matchId:record.id,favorite:true},member)).status,200);
    assert.equal((await call('/favorites',{matchId:record.id,favorite:true},member)).status,200);
    assert.equal(store.read().favorites.length,1);
    assert.equal((await call('/favorites',{matchId:record.id,favorite:false},admin)).status,200);
    assert.equal(store.read().favorites.length,1);
    const grouped=await call('/local/upload',{token:preview.value.token,gameIds:[123456],squads:{123456:['teammate-puuid-123456']}},member);
    assert.equal(grouped.status,400); // preview belongs to the creating account
    assert.equal((await call('/local/upload',{token:preview.value.token,gameIds:[123456],squads:{123456:['teammate-puuid-123456']}},admin)).status,200);
    assert.equal(store.read().parties.length,0); // a one-game stranger is not registered
    assert.equal((await call('/local/upload',{token:preview.value.token,gameIds:[123456],squads:{123456:['foreign']}},admin)).status,400);
    const batch=await call('/local/upload',{token:preview.value.token,gameIds:[123456,123457],squads:{123456:[],123457:[]}},admin);
    assert.equal(batch.status,200);assert.equal(batch.value.games,2);assert.equal(batch.value.added,1);assert.equal(batch.value.updated,1);
    assert.equal(new Set(store.read().matches.filter(m=>m.source==='client').map(m=>m.id)).size,2);
    const repeat=await call('/local/upload',{token:preview.value.token,gameIds:[123456,123457],squads:{123456:[],123457:[]}},admin);
    assert.equal(repeat.value.added,0);assert.equal(repeat.value.updated,2);
    const before=store.read();const invalid=fixture();invalid.games[0].participants[1].assists=-3;
    assert.equal((await call('/client-upload',invalid,admin)).status,502);
    assert.deepEqual(store.read(),before);
    assert.equal((await call('/client-upload',fixture(),admin)).value.updated,1);
  }finally{
    await new Promise(resolve=>server.close(resolve));
    const resolved=path.resolve(directory);if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep)||!path.basename(resolved).startsWith('hexscore-upload-test-'))throw Error('Unexpected cleanup target');
    await rm(resolved,{recursive:true,force:true});
  }
});

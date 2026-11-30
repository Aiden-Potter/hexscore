import test from 'node:test';import assert from 'node:assert/strict';
import {participantDetails,validateDetails,validateContext} from '../lib/match-details.mjs';
import {mergeClientUpload} from '../lib/client-upload.mjs';
import {createInitialState,validateBackup,upsertReview} from '../lib/domain.mjs';
const context=()=>({ownerTeamId:200,uploaderGameId:'示例玩家#10001',uploaderWin:false,gameVersion:'16.23.840.6595',lineup:Array.from({length:10},(_,i)=>({teamId:i<5?100:200,championId:23+i}))});
test('detailed fields preserve empty slots, unavailable stats and real zeroes',()=>{
  const d=participantDetails({item0:6333,item1:0,item6:220013,totalDamageDealtToChampions:68226,totalDamageTaken:95121,goldEarned:26390,totalMinionsKilled:56,totalHeal:0,spell1Id:4,spell2Id:32,playerAugment1:2135});
  assert.equal(d.items.length,7);assert.equal(d.items[1],0);assert.equal(d.items[2],null);assert.equal(d.totalHeal,0);assert.equal(d.visionScore,null);
  assert.equal(d.totalDamageDealtToChampions,68226);assert.deepEqual(validateDetails(d),d);
  assert.throws(()=>validateDetails({...d,items:[6333]}));assert.throws(()=>validateDetails({...d,totalDamageTaken:-1}));
});
test('lineups require ten champions in two teams and uploader perspective',()=>{
  assert.equal(validateContext(context()).uploaderWin,false);
  assert.throws(()=>validateContext({...context(),lineup:context().lineup.slice(0,5)}));
  assert.throws(()=>validateContext({...context(),ownerTeamId:999}));
});
test('reimport and backup roundtrip retain equipment, lineup and reviews; old clients cannot erase detail',()=>{
  const s=createInitialState(),p={puuid:'uploader-puuid-123456',gameId:'示例玩家#10001',championId:23,kills:22,deaths:23,assists:25,win:false,details:participantDetails({item0:6333,item1:2512,item6:220013,totalDamageDealtToChampions:68226})};
  const payload={version:1,owner:{region:'HN1',puuid:p.puuid,gameId:p.gameId},games:[{gameId:98765,startedAt:Date.now()-60000,durationSeconds:1552,context:context(),participants:[p]}]};
  mergeClientUpload(s,payload);const m=s.matches.find(m=>m.source==='client');upsertReview(s,{matchId:m.id,playerId:m.playerId,score:8,body:'不错'},{id:'friend',name:'队友'});
  delete p.details;delete payload.games[0].context;mergeClientUpload(s,payload);const copy=validateBackup(s),saved=copy.matches.find(m=>m.source==='client');
  assert.equal(saved.details.items[0],6333);assert.equal(saved.context.lineup.length,10);assert.equal(saved.context.uploaderWin,false);assert.equal(copy.reviews.at(-1).body,'不错');
});

test('opposite-side uploaders merge one game and keep the first uploader perspective with all ten records',()=>{
 const s=createInitialState(),roster=Array.from({length:10},(_,i)=>({participantId:i+1,teamId:i<5?100:200,championId:23+i,gameId:'玩家'+i+'#1000',kills:10,deaths:10,assists:20,win:i<5,details:participantDetails({item0:6333,totalDamageDealtToChampions:40000})}));
 function payload(i){const p=roster[i],puuid='participant-puuid-'+String(i).padStart(4,'0');return {version:1,owner:{region:'HN1',puuid,gameId:p.gameId},games:[{gameId:98766,startedAt:Date.now()-60000,durationSeconds:1200,context:{ownerTeamId:p.teamId,uploaderGameId:p.gameId,uploaderWin:p.win,gameVersion:'16.23',lineup:roster.map(({teamId,championId})=>({teamId,championId})),roster},participants:[{...p,puuid}]}]};}
 mergeClientUpload(s,payload(0));mergeClientUpload(s,payload(5));mergeClientUpload(s,payload(0));
 const rows=validateBackup(s).matches.filter(m=>m.source==='client');assert.equal(rows.length,2);assert.equal(new Set(rows.map(m=>m.id)).size,1);
 for(const m of rows){assert.equal(m.context.ownerTeamId,100);assert.equal(m.context.uploaderWin,true);assert.equal(m.context.roster.length,10);}
 assert.equal(rows[1].win,false);
 const bad=payload(0);bad.games[0].context.roster=roster.map(p=>({...p,participantId:1}));assert.throws(()=>mergeClientUpload(s,bad));
});

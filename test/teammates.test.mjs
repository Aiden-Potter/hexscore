import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeClientUpload} from '../lib/client-upload.mjs';
import {createInitialState,validateBackup,upsertReview} from '../lib/domain.mjs';

function fixture(ids,ownerIndex=0,region='HN1'){
 const roster=Array.from({length:10},(_,i)=>({participantId:i+1,teamId:i<5?100:200,championId:23+i,gameId:`自动玩家${i}#1000`,kills:10,deaths:5,assists:15,win:i<5}));
 const owner=roster[ownerIndex];
 return {version:1,owner:{region,gameId:owner.gameId,puuid:`stable-uploader-${ownerIndex}-0000`},games:ids.map(gameId=>({gameId,startedAt:Date.now()-gameId*1000,durationSeconds:1200,context:{ownerTeamId:owner.teamId,uploaderGameId:owner.gameId,uploaderWin:owner.win,gameVersion:'16.23',lineup:roster.map(({teamId,championId})=>({teamId,championId})),roster},participants:roster.filter(p=>p.teamId===owner.teamId).map(p=>({...p,puuid:`stable-uploader-${p.participantId-1}-0000`}))}))};
}

test('upload registers a teammate on the third distinct game and backfills saved games for review',()=>{
 let state=createInitialState();mergeClientUpload(state,fixture([101,102]));
 assert.equal(state.players.filter(p=>p.autoRegistered).length,0);
 const own=state.players.find(p=>p.gameId==='自动玩家0#1000');
 upsertReview(state,{matchId:'sgp:HN1_101',playerId:own.id,score:8,body:'保留评价'},{id:'reviewer',name:'朋友'});
 mergeClientUpload(state,fixture([101,102]));assert.equal(state.players.filter(p=>p.autoRegistered).length,0);
 const result=mergeClientUpload(state,fixture([103]));assert.equal(result.registered,4);
 assert.equal(state.players.filter(p=>p.autoRegistered).length,4);
 assert.ok(state.players.filter(p=>p.autoRegistered).every(p=>p.sharedGames===3));
 assert.equal(state.players.some(p=>p.gameId==='自动玩家5#1000'),false);
 assert.equal(state.matches.filter(m=>m.source==='client').length,15);
 state=validateBackup(state);const teammate=state.players.find(p=>p.gameId==='自动玩家1#1000');
 upsertReview(state,{matchId:'sgp:HN1_101',playerId:teammate.id,score:10,body:'自动补齐可互评'},{id:'reviewer',name:'朋友'});
 const repeated=mergeClientUpload(state,fixture([101,102,103]));assert.equal(repeated.registered,0);
 assert.equal(state.reviews.filter(r=>r.authorId==='reviewer').length,2);
 assert.equal(state.matches.filter(m=>m.source==='client').length,15);
});

test('different uploaders share one game count while opposite sides stay distinct',()=>{
 let state=createInitialState();mergeClientUpload(state,fixture([201,202]));
 mergeClientUpload(state,fixture([201,202],1));
 assert.equal(state.players.filter(p=>p.autoRegistered).length,0);
 mergeClientUpload(state,fixture([203]));
 assert.equal(state.players.filter(p=>p.autoRegistered).length,3);
 mergeClientUpload(state,fixture([201,202,203],5));state=validateBackup(state);
 assert.equal(state.players.filter(p=>p.autoRegistered).length,7);
 assert.ok(state.players.filter(p=>p.autoRegistered).every(p=>p.sharedGames===3));
 const m=state.matches.find(m=>m.id==='sgp:HN1_201');assert.equal(m.context.uploaders.length,3);
 assert.equal(m.context.uploaderGameId,'自动玩家0#1000');assert.equal(m.context.ownerTeamId,100);
});

test('same names on different regions do not pool the three-game threshold',()=>{
 const state=createInitialState();mergeClientUpload(state,fixture([301,302],0,'HN1'));mergeClientUpload(state,fixture([303],0,'HN10'));
 assert.equal(state.players.filter(p=>p.autoRegistered).length,0);
 mergeClientUpload(state,fixture([304],0,'HN1'));
 assert.equal(state.players.filter(p=>p.autoRegistered).length,4);
 assert.ok(state.players.filter(p=>p.autoRegistered).every(p=>p.region==='HN1'&&p.sharedGames===3));
});

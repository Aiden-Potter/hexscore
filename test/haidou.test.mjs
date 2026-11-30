import test from 'node:test';
import assert from 'node:assert/strict';
import {estimatesFromReport,mergeHaidouEstimates,validateHaidouEstimates} from '../lib/haidou.mjs';
import {createInitialState,mergeReport,normalizeReport,validateBackup} from '../lib/domain.mjs';

const participant=(publicGameId,score,extra={})=>({publicGameId,currentEstimate:score==null?null:{score,confidence:'medium',basis:'direct_snapshot',evidenceThrough:1700000000000},...extra});
const report=()=>({schemaVersion:'hexdata-public-match-report-v1',resolvedGameId:'示例玩家#10001',regionKey:'HN1',generatedAt:1800000000000,targetEstimate:{status:'ready',score:2407,confidence:'medium'},recentMatches:[{gameId:'123',startedAt:1700000000000,durationSeconds:1500,targetWin:false,targetMatchSummary:{championId:23,championName:'蛮族之王',kills:22,deaths:23,assists:25,matchHexScore:61},teams:[{participants:[participant('队友#123',2608),participant('隐藏#123',3000,{hidden:true}),participant('未知#123',null),participant('无标签',2000)]},{participants:[participant('对手#456',2239)]}]}]});

test('extracts current estimates for both teams without making unknown or hidden scores',()=>{
  const rows=estimatesFromReport(report());
  assert.deepEqual(rows.map(x=>[x.gameId,x.score]),[['队友#123',2608],['对手#456',2239],['示例玩家#10001',2407]]);
  assert.ok(rows.every(x=>x.region==='HN1'&&x.source==='hexdata'));
  assert.equal(rows[0].evidenceThrough,1700000000000);
  assert.equal(rows[0].score===report().recentMatches[0].targetMatchSummary.matchHexScore,false);
  const missing=report();missing.targetEstimate.score=null;
  assert.equal(normalizeReport(missing,{gameId:missing.resolvedGameId,id:'p'}).estimate,null);
  assert.equal(estimatesFromReport(missing).some(x=>x.gameId===missing.resolvedGameId),false);
});

test('cache is region-scoped, deduplicated and never replaces newer data with older reports',()=>{
  const state={};const rows=estimatesFromReport(report());mergeHaidouEstimates(state,rows);
  mergeHaidouEstimates(state,rows.map(x=>({...x,score:1,generatedAt:x.generatedAt-1})));
  assert.equal(state.haidouEstimates.length,3);assert.equal(state.haidouEstimates[0].score,2608);
  mergeHaidouEstimates(state,[{...rows[0],region:'HN2',score:1000}]);
  assert.equal(state.haidouEstimates.length,4);
  assert.throws(()=>validateHaidouEstimates([{...rows[0],source:'sgp'}]),/格式/);
  assert.throws(()=>validateHaidouEstimates([{...rows[0],score:null}]),/格式/);
  assert.throws(()=>validateHaidouEstimates([{...rows[0],region:''}]),/格式/);
});

test('report import and backup preserve opponent estimates without registering extra teammates',()=>{
  const state=createInitialState();const n=state.players.length;
  mergeReport(state,'player-me',report());
  const restored=validateBackup(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.players.length,n);
  assert.equal(restored.haidouEstimates.length,3);
  assert.equal(restored.haidouEstimates.find(x=>x.gameId==='对手#456').score,2239);
  assert.equal(restored.matches.find(x=>x.source==='hexdata').sourceHexScore,61);
  assert.equal(validateBackup(createInitialState()).haidouEstimates.length,0);
});

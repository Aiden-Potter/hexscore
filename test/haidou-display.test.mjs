import test from 'node:test';
import assert from 'node:assert/strict';
import {haidouEstimate} from '../public/haidou.js';
import {participantDetails} from '../lib/match-details.mjs';

test('Haidou lookup recognizes saved SGP IDs and isolates regions and missing scores',()=>{
  const state={players:[],haidouEstimates:[{gameId:'Player#123',region:'HN1',score:2407,source:'hexdata',generatedAt:2},{gameId:'Player#123',region:'HN2',score:3100,source:'hexdata',generatedAt:3}]};
  assert.equal(haidouEstimate(state,{id:'sgp:HN1_123',gameId:'player#123'}).score,2407);
  assert.equal(haidouEstimate(state,{id:'hexdata:HN2:123',gameId:'Player#123'}).score,3100);
  assert.equal(haidouEstimate(state,{id:'sgp:HN3_123',gameId:'Player#123'}),null);
  assert.equal(haidouEstimate(state,{id:'sgp:HN1_123',gameId:'Player'}),null);
});

test('native hard CC comes from SGP challenges and preserves a real zero',()=>{
  assert.equal(participantDetails({challenges:{enemyChampionImmobilizations:18}}).enemyChampionImmobilizations,18);
  assert.equal(participantDetails({enemyChampionImmobilizations:0,challenges:{enemyChampionImmobilizations:18}}).enemyChampionImmobilizations,0);
  assert.equal(participantDetails({}).enemyChampionImmobilizations,null);
});

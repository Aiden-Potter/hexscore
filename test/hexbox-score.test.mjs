import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {hexboxScore} from '../public/hexbox-score.js';

function fixture() {
  const roster = Array.from({length:10}, (_,i) => ({participantId:i+1,teamId:i<5?100:200,kills:10,deaths:10,assists:20,win:i<5,
    details:{totalDamageDealtToChampions:20000,totalDamageDealt:80000,goldEarned:10000,totalDamageTaken:20000,
      damageSelfMitigated:10000,timeCCingOthers:20,enemyChampionImmobilizations:18,totalHealsOnTeammates:2000,
      totalDamageShieldedOnTeammates:1000,totalTimeSpentDead:100}}));
  return {...roster[0],durationSeconds:1500,context:{roster}};
}
const close = (actual,expected) => assert.ok(Math.abs(actual-expected)<1e-9, `${actual} != ${expected}`);

test('recovered native formula: complete synthetic team golden vector', () => {
  const result=hexboxScore(fixture());
  assert.equal(result.version,'hexbox-1.1.4');
  assert.equal(result.coverage,1);
  assert.equal(result.score,68);
  close(result.rawScore,67.71614630779848);
  close(result.metrics.utility,.03); // 3k support / 100k TEAM damage taken.
  close(result.parts.find(p=>p.key==='pressure').score,3.227913043478262);
});

test('opponents do not enter team denominators; match duration does not replace team dead time', () => {
  const m=fixture(),before=hexboxScore(m);
  for(const p of m.context.roster.filter(p=>p.teamId===200)) for(const key of Object.keys(p.details)) p.details[key]*=100;
  m.durationSeconds=10000;
  assert.deepEqual(hexboxScore(m),before);
});

test('missing push/hard CC removes 8 of 81 points, then renormalizes positive contributions', () => {
  const m=fixture(),full=hexboxScore(m);
  for(const p of m.context.roster) {delete p.details.totalDamageDealt;delete p.details.enemyChampionImmobilizations;}
  const result=hexboxScore(m);
  close(result.coverage,73/81);
  const removed=full.parts.filter(p=>['push','hardControl'].includes(p.key)).reduce((s,p)=>s+p.score,0);
  close(result.rawScore,35+(full.rawScore-35-removed)*81/73);
  assert.deepEqual(result.parts.filter(p=>!p.available).map(p=>p.key),['push','hardControl']);
});

test('push uses non-champion damage, not turret damage; healing uses team taken damage', () => {
  const m=fixture(),before=hexboxScore(m);
  m.details.damageDealtToTurrets=9999999;
  assert.deepEqual(hexboxScore(m),before);
  m.details.totalDamageDealt=20000;
  assert.equal(hexboxScore(m).metrics.push,0);
  const n=fixture();
  for(const p of n.context.roster.filter(p=>p.teamId===100)) p.details.totalDamageTaken*=2;
  close(hexboxScore(n).metrics.utility,.015);
});

test('dead-time share over 30 percent penalizes after positive-score normalization', () => {
  const m=fixture();m.details.totalTimeSpentDead=400; // 400 / (400 + 4*100) = 0.5
  const result=hexboxScore(m);
  close(result.parts.find(p=>p.key==='death').score,-3.5);
  close(result.rawScore,67.71614630779848-3.5);
});

test('missing team details and empty games do not invent a score', () => {
  const m=fixture();m.context.roster=m.context.roster.slice(0,4);
  assert.equal(hexboxScore(m).score,null);
  const n=fixture();n.kills=n.deaths=n.assists=0;n.details.totalDamageDealtToChampions=0;
  assert.equal(hexboxScore(n).score,null);
  const z=fixture();for(const p of z.context.roster)p.details.timeCCingOthers=0;
  assert.equal(hexboxScore(z).parts.find(p=>p.key==='control').available,false);
});

// Read the existing private database only when explicitly requested. No player
// identities or private fixture payloads are copied into this test/repository.
test('user screenshot: all ten full-data scores agree', {skip:process.env.HEXBOX_VERIFY_LOCAL_SAMPLE!=='1'}, t => {
  const path=new URL('../data/database.json',import.meta.url);
  if(!fs.existsSync(path))return t.skip('local database is absent');
  const expected={23:61,50:60,61:55,41:83,115:66,555:62,51:63,110:57,166:63,13:84};
  const db=JSON.parse(fs.readFileSync(path,'utf8'));
  const m=db.matches.find(m=>m.durationSeconds===1552&&m.context?.roster?.length===10&&m.context.roster.every(p=>p.championId in expected));
  if(!m)return t.skip('the screenshot match is absent');
  const scores=m.context.roster.map(p=>({champion:p.championId,result:hexboxScore({...p,context:m.context,durationSeconds:m.durationSeconds})}));
  if(scores.some(p=>p.result.coverage!==1))return t.skip('the local record still lacks full native scoring fields');
  for(const p of scores)assert.equal(p.result.score,expected[p.champion],`champion ${p.champion}`);
});

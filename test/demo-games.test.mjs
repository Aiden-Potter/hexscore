import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createInitialState,validateBackup} from '../lib/domain.mjs';
import {completeDemoGames} from '../lib/demo-games.mjs';
import {openStore} from '../lib/store.mjs';
import {performance,contributionMetrics,teamAveragePerformance} from '../public/scoring.js';
import {hexboxScore} from '../public/hexbox-score.js';
import {createServer} from '../server.mjs';

test('all three synthetic games contain ten complete participants and all chart dimensions',()=>{
  const s=validateBackup(createInitialState()),catalog=JSON.parse(readFileSyncCatalog());
  const games=[...new Map(s.matches.map(m=>[m.id,m])).values()];assert.equal(games.length,3);
  for(const base of games){
    const roster=base.context.roster;assert.equal(roster.length,10);
    const allies=roster.filter(p=>p.teamId===100),enemies=roster.filter(p=>p.teamId===200);
    assert.equal(allies.reduce((s,p)=>s+p.kills,0),enemies.reduce((s,p)=>s+p.deaths,0));
    assert.equal(enemies.reduce((s,p)=>s+p.kills,0),allies.reduce((s,p)=>s+p.deaths,0));
    for(const p of roster){
      const m={...p,context:base.context,durationSeconds:base.durationSeconds};
      assert.equal(performance(m).parts.length,6);
      assert.ok(teamAveragePerformance(m).every(p=>Number.isFinite(p.score)));
      assert.ok(contributionMetrics(m).every(p=>p.share!==null));
      assert.equal(hexboxScore(m).coverage,1);
      assert.equal(p.details.physicalDamageDealtToChampions+p.details.magicDamageDealtToChampions+p.details.trueDamageDealtToChampions,p.details.totalDamageDealtToChampions);
      assert.ok(catalog.champions[p.championId]);
      for(const [kind,ids] of [['items',p.details.items],['augments',p.details.augments],['spells',p.details.spells]])for(const id of ids.filter(Boolean))assert.ok(catalog[kind][id],`${kind} ${id}`);
    }
  }
});
function readFileSyncCatalog(){return readFileSync(new URL('../public/game-catalog.json',import.meta.url),'utf8');}

test('existing demo fixtures upgrade once while preserving real data and user reviews',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'hexscore-demo-upgrade-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const s=createInitialState();
  for(const m of s.matches){delete m.context;delete m.details;delete m.championId;}
  s.reviews=s.reviews.filter(r=>!r.id.startsWith('demo-opponent-'));
  s.reviews.push({...s.reviews[0],id:'local-custom-review',authorId:'real-user',body:'Keep this user review'});
  const real={...s.matches[0],id:'real-match',playerId:'player-me',source:'manual'};s.matches.push(real);
  const originalReviews=structuredClone(s.reviews),originalReal=structuredClone(real);
  await writeFile(path.join(dir,'database.json'),JSON.stringify(s));
  const store=await openStore(dir),saved=store.read();
  assert.equal(saved.matches.filter(m=>m.source==='demo'&&m.context?.roster?.length===10).length,15);
  for(const r of originalReviews)assert.deepEqual(saved.reviews.find(v=>v.id===r.id),r);
  const normalizedReal=validateBackup(s).matches.find(m=>m.id==='real-match');
  assert.deepEqual(saved.matches.find(m=>m.id==='real-match'),normalizedReal);
  assert.equal(completeDemoGames(saved),false);
  assert.deepEqual((await openStore(dir)).read(),saved);
  assert.equal(originalReal.context,undefined);
  assert.equal(JSON.parse(await readFile(path.join(dir,'database.json'),'utf8')).matches[0].context.roster.length,10);
});

test('guest demo includes both teams sample votes but excludes actual user reviews',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'hexscore-demo-guest-'));
  const {server,store}=await createServer({dataDir:dir});
  await store.mutate(s=>{s.reviews.push({...s.reviews.at(-1),id:'private-comment',authorId:'real-user',body:'Private comment'});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await rm(dir,{recursive:true,force:true});});
  const s=await(await fetch(`http://127.0.0.1:${server.address().port}/api/state`)).json();
  assert.equal(s.user,null);assert.ok(s.reviews.some(r=>r.playerId==='participant:6'));
  assert.ok(s.reviews.every(r=>r.authorId.startsWith('sample-author-')));
  assert.ok(s.matches.every(m=>m.source==='demo'&&m.context.roster.length===10));
});

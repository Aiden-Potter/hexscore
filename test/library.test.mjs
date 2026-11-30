import test from 'node:test';
import assert from 'node:assert/strict';
import {retainMatchLibrary,setFavorite} from '../lib/match-library.mjs';
import {squadStats,recordedSquads} from '../public/squad-stats.js';
import {performance,contributionMetrics,teamAveragePerformance} from '../public/scoring.js';

test('retention counts unique games, preserves all bookmarked participants and reviews, and removes expired references',()=>{
 const state={matches:[],reviews:[],favorites:[],parties:[]};
 for(let i=0;i<205;i++)for(const playerId of ['a','b'])state.matches.push({id:'g'+i,playerId,startedAt:i,source:'client'});
 state.reviews=[{matchId:'g0',playerId:'a'},{matchId:'g1',playerId:'b'},{matchId:'g204',playerId:'a'}];
 state.parties=[{matchId:'g0',playerIds:['a','b']},{matchId:'g1',playerIds:['a','b']}];
 setFavorite(state,'g0','alice',true);setFavorite(state,'g0','bob',true);setFavorite(state,'g0','alice',false);
 assert.equal(retainMatchLibrary(state),4);assert.equal(state.matches.length,402);assert.deepEqual(state.reviews.map(r=>r.matchId),['g0','g204']);assert.equal(state.parties.length,1);
 setFavorite(state,'g0','bob',false);assert.equal(retainMatchLibrary(state),1);assert.equal(state.matches.length,400);assert.equal(state.parties.length,0);
});

test('combination leaderboard deduplicates repeat uploads and overlapping groups; exact parties stay distinct',()=>{
 const matches=['g1','g2','g3'].flatMap((id,i)=>['a','b','c'].map(playerId=>({id,playerId,win:i<2})));
 const parties=[{matchId:'g1',playerIds:['a','b','c']},{matchId:'g1',playerIds:['b','a']},{matchId:'g2',playerIds:['a','b']},{matchId:'g3',playerIds:['a','b','c']}];
 const pair=squadStats(parties,matches,{size:2,minGames:3});assert.equal(pair.length,1);assert.equal(pair[0].played,3);assert.equal(pair[0].wins,2);assert.equal(pair[0].rate,2/3);
 const exact=squadStats(parties,matches,{size:'exact',minGames:1});assert.equal(exact.length,2);assert.equal(exact.find(r=>r.playerIds.length===3).wins,1);
 assert.equal(squadStats(parties,matches,{size:2,minGames:5}).length,0);
});

function scoringFixture(){const roster=Array.from({length:10},(_,i)=>({participantId:i+1,teamId:i<5?100:200,kills:10,deaths:10,assists:20,details:{totalDamageDealtToChampions:40000,totalDamageTaken:40000,damageSelfMitigated:40000,totalHealsOnTeammates:0,totalDamageShieldedOnTeammates:0,goldEarned:20000,timeCCingOthers:20,damageDealtToTurrets:1000,totalTimeSpentDead:250}}));return {...roster[0],durationSeconds:1200,context:{roster}};}
test('multidimensional scores reward support and damage, reflect downtime, and stay independent of selected members',()=>{
 const base=scoringFixture(),before=performance(base);assert.equal(before.version,'impact-v2');
 const support=scoringFixture();Object.assign(support.details,{totalDamageDealtToChampions:10000,totalHealsOnTeammates:50000,totalDamageShieldedOnTeammates:50000,timeCCingOthers:80});
 const after=performance(support);assert.equal(after.role,'保护');assert.ok(after.score>=5);assert.ok(after.parts.some(p=>p.label==='控制'));
 const damage=scoringFixture();damage.details.totalDamageDealtToChampions=100000;assert.ok(performance(damage).score>before.score);
 const dead=scoringFixture();dead.details.totalTimeSpentDead=900;assert.ok(performance(dead).score<before.score);
 assert.deepEqual(performance({...base,playerId:'unrelated-selection'}),before);
 const empty=scoringFixture();for(const p of empty.context.roster)for(const k of Object.keys(p.details))p.details[k]=0;assert.ok(Number.isFinite(performance(empty).score));
 delete empty.context;assert.equal(performance(empty).version,'kda-v1');
});

test('factual shares use all five teammates, exclude opponents and distinguish zero from unavailable',()=>{
 const m=scoringFixture(),get=()=>Object.fromEntries(contributionMetrics(m).map(v=>[v.key,v]));
 let values=get();assert.equal(values.damage.share,.2);assert.equal(values.taken.share,.2);assert.equal(values.gold.share,.2);assert.equal(values.participation.share,.6);
 for(const p of m.context.roster.filter(p=>p.teamId===200))p.details.totalDamageDealtToChampions=9999999;
 assert.equal(get().damage.share,.2);
 const sum=m.context.roster.filter(p=>p.teamId===100).reduce((total,p)=>total+contributionMetrics({...p,context:m.context}).find(v=>v.key==='damage').share,0);assert.ok(Math.abs(sum-1)<1e-10);
 m.details.totalDamageDealtToChampions=0;assert.equal(get().damage.share,0);
 m.context.roster[1].details.totalDamageDealtToChampions=null;assert.equal(get().damage.share,null);assert.match(get().damage.reason,/缺少/);
 assert.equal(get().healing.share,null);assert.equal(get().healing.total,0);assert.match(get().healing.reason,/为 0/);
 delete m.context;assert.equal(get().taken.share,null);
});

test('recorded members automatically form same-side combinations even without manual party flags',()=>{
 const players=[{id:'a',gameId:'甲#1',demo:false},{id:'b',gameId:'乙#1',demo:false},{id:'c',gameId:'丙#1',demo:false},{id:'d',gameId:'丁#1',demo:false}];
 const context={roster:[{gameId:'甲#1',win:true},{gameId:'乙#1',win:true},{gameId:'丙#1',win:false},{gameId:'丁#1',win:false},{gameId:'路人#1',win:true}]};
 const match={id:'g',playerId:'a',source:'client',win:true,context};
 const inferred=recordedSquads(players,[match,match]);assert.equal(inferred.records.length,4);assert.equal(inferred.parties.length,2);
 const result=squadStats(inferred.parties,inferred.records,{size:2,minGames:1});assert.deepEqual(result.map(r=>[r.playerIds,r.wins,r.losses]),[[['a','b'],1,0],[['c','d'],0,1]]);
 assert.equal(result.some(r=>r.playerIds.includes('a')&&r.playerIds.includes('c')),false);
});


test('radar team mean uses all five actual dimension scores and preserves unavailable values',()=>{
 const m=scoringFixture(),initial=teamAveragePerformance(m);
 assert.deepEqual(initial.map(p=>p.score),[60,50,50,58,50,50]);
 m.details.timeCCingOthers=80;
 assert.equal(teamAveragePerformance(m).find(p=>p.label==='控制').score,44.8);
 for(const p of m.context.roster.filter(p=>p.teamId===200))p.details.timeCCingOthers=99999;
 assert.equal(teamAveragePerformance(m).find(p=>p.label==='控制').score,44.8);
 m.context.roster[1].details.timeCCingOthers=null;
 assert.equal(teamAveragePerformance(m).find(p=>p.label==='控制').score,null);
 assert.equal(teamAveragePerformance(m).find(p=>p.label==='参团').score,60);
 m.context.roster=m.context.roster.filter(p=>p.participantId!==5);
 assert.ok(teamAveragePerformance(m).every(p=>p.score===null));
});

import { randomUUID } from 'node:crypto';
import {validateDetails,validateContext} from './match-details.mjs';
import {sgpBinding} from './sgp-contract.mjs';
import {estimatesFromReport,mergeHaidouEstimates,validateHaidouEstimates} from './haidou.mjs';
import {resolveReviewTarget,reviewBelongsTo,reviewTargetIndex} from '../public/review-targets.js';
import {completeDemoGames} from './demo-games.mjs';

export function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
export function text(value, name, max = 100, optional = false) {
  if (typeof value !== 'string' || value.trim().length > max || (!optional && !value.trim())) fail(`${name}格式不正确`);
  return value.trim();
}
export function gameId(value) {
  const id = text(value, '游戏名#标签', 160);
  if (!/^[^#\r\n]+#[^#\s]+$/u.test(id)) fail('请输入完整的游戏名#标签');
  return id;
}
export function number(value, name, max = 999, nullable = false) {
  if (nullable && (value === null || value === undefined)) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) fail(`${name}格式不正确`);
  return value;
}
export {performance, reviewSummary} from '../public/scoring.js';
export function upsertReview(state, input, author) {
  if(!author?.id)fail('请先登录自己的账号',401);
  const match = resolveReviewTarget(state,input.matchId,input.playerId);
  if (!match) fail('这条战绩不存在', 404);
  if (!Number.isInteger(input.score) || input.score < 0 || input.score > 10) fail('请选择 0 到 10 之间的整数分数');
  const body = text(input.body ?? '', '评论', 500, true);
  let review = state.reviews.find(r => reviewBelongsTo(r,match) && r.authorId === author.id);
  if (!review) {
    review = {id: randomUUID(), matchId: match.id, playerId: match.memberId===input.playerId?input.playerId:match.playerId, authorId: author.id, createdAt: Date.now()};
    state.reviews.push(review);
  }
  Object.assign(review, {author: author.name, score: input.score, body, updatedAt: Date.now()});
  return review;
}
export function normalizeReport(payload, player) {
  const r = payload?.report ?? payload;
  if (!r || r.schemaVersion !== 'hexdata-public-match-report-v1' || !Array.isArray(r.recentMatches) || r.recentMatches.length > 20) fail('不是受支持的 Hexdata 战绩报告');
  const resolved = gameId(r.resolvedGameId);
  if (resolved.toLocaleLowerCase() !== player.gameId.toLocaleLowerCase()) fail(`报告属于 ${resolved}，请先添加并选择该账号`);
  const region = text(r.regionKey, '大区', 32);
  const matches = r.recentMatches.map(m => {
    const s = m.targetMatchSummary;
    if (!s || typeof s !== 'object') fail('战绩缺少玩家摘要');
    if (![true,false,null].includes(m.targetWin)) fail('战绩胜负字段不正确');
    const startedAt = number(m.startedAt, '对局时间', 8640000000000000);
    if (startedAt < 1e11) fail('对局时间需要毫秒时间戳');
    return {id: `hexdata:${region}:${text(m.gameId, '对局 ID', 128)}`, playerId: player.id, startedAt,
      champion: text(s.championName ?? '未知英雄', '英雄', 128), championId: number(s.championId, '英雄 ID', 99999, true),
      kills: number(s.kills, '击杀', 999, true), deaths: number(s.deaths, '死亡', 999, true), assists: number(s.assists, '助攻', 999, true),
      durationSeconds: number(m.durationSeconds, '时长', 18000, true), win: m.targetWin, source: 'hexdata',
      sourceHexScore: number(s.matchHexScore, 'HexScore', 100000, true)};
  });
  let estimate = null;
  if (r.targetEstimate?.status === 'ready' && r.targetEstimate.score != null) {
    estimate = {score: number(r.targetEstimate.score, '海斗分', 100000), confidence: String(r.targetEstimate.confidence ?? ''), generatedAt: number(r.generatedAt, '报告时间', 8640000000000000)};
  }
  return {matches, estimate, region, haidouEstimates:estimatesFromReport(r)};
}
export function mergeReport(state, playerId, payload) {
  const player = state.players.find(p => p.id === playerId && !p.demo);
  if (!player) fail('请选择真实车队成员');
  const result = normalizeReport(payload, player);
  mergeHaidouEstimates(state,result.haidouEstimates);
  for (const match of result.matches) {
    const old = state.matches.findIndex(m => m.id === match.id && m.playerId === match.playerId);
    if (old < 0) state.matches.push(match); else state.matches[old] = match;
  }
  Object.assign(player, {estimate: result.estimate, region: result.region, refreshedAt: Date.now()});
  return result.matches.length;
}
export function createInitialState(now = Date.now()) {
  const players = [{id:'player-me',gameId:'示例玩家#10001',nickname:'示例玩家',region:'待查询',demo:false,estimate:null},
    ...[['今晚不加班','Ahri','九尾妖狐'],['峡谷保安队长','Braum','弗雷尔卓德之心'],['只会一点操作','Jinx','暴走萝莉'],['闪现撞墙选手','Yasuo','疾风剑豪'],['给我一个海克斯','Gwen','灵罗娃娃']].map(([name,icon,champion],i)=>({id:`demo-${i}`,gameId:`${name}#DEMO${i+1}`,nickname:name,region:'演示大区',demo:true,icon,champion,estimate:{score:[2138,1986,2246,1725,2058][i],generatedAt:now,confidence:'示例'}}))];
  const matches=[];const reviews=[];
  const stats=[[18,5,26],[5,7,38],[23,8,15],[6,15,12],[14,6,24]];
  for(let round=0;round<3;round++) for(let i=0;i<5;i++) {
    const p=players[i+1]; const [k,d,a]=stats[i];
    const m={id:`demo-match-${round}`,playerId:p.id,startedAt:now-(round*26+18)*60000,champion:p.champion,icon:p.icon,kills:Math.max(0,k-round*2),deaths:d+round,assists:a+round*3,durationSeconds:1342+round*90,win:round!==1,source:'demo'};
    matches.push(m);
    if(round===0) for(let v=0;v<5;v++) reviews.push({id:`demo-review-${i}-${v}`,matchId:m.id,playerId:p.id,authorId:`sample-author-${v}`,author:['河道观察员','再来一把','下班就上线','别急有我','美团饿了么外卖互助'][v],score:[[10,10,8,10,8],[8,10,8,8,10],[10,8,10,10,10],[2,4,6,4,4],[8,8,10,8,10]][i][v],body:v===0?['说好的下班摸鱼，怎么峡谷也在加班。','盾举起来的那一刻，安全感就来了。','这火力，建议检查一下是不是开了两把枪。','墙：今天的 KPI 又完成了。','剪刀一响，对面白忙。'][i]:v===1?'这把看在眼里，分数给到位。':'',createdAt:now-(10-v)*60000,updatedAt:now-(10-v)*60000});
  }
  const state={schemaVersion:1,profile:{id:'local-me',name:'我'},players,matches,reviews};
  completeDemoGames(state);
  return state;
}
export function validateBackup(s) {
  if (!s || s.schemaVersion!==1 || !s.profile || !Array.isArray(s.players) || !Array.isArray(s.matches) || !Array.isArray(s.reviews)) fail('备份格式不正确');
  if(s.players.length>100||s.matches.length>10000||s.reviews.length>50000) fail('备份数据量过大');
  const out={schemaVersion:1,profile:{id:text(s.profile.id,'身份 ID'),name:text(s.profile.name,'昵称',24)},players:[],matches:[],reviews:[]};
  out.haidouEstimates=validateHaidouEstimates(s.haidouEstimates);
  if(s.uploadOwner)out.uploadOwner={...sgpBinding(s.uploadOwner),gameId:gameId(s.uploadOwner.gameId)};
  const ids=new Set(), keys=new Set(), votes=new Set(), reviewIds=new Set();
  for(const p of s.players){
    const id=text(p.id,'玩家 ID'); if(ids.has(id)) fail('备份中玩家重复'); ids.add(id);
    out.players.push({id,gameId:gameId(p.gameId),nickname:text(p.nickname,'备注',32),region:text(p.region??'待查询','大区',32),demo:p.demo===true,
      icon:typeof p.icon==='string'&&/^[A-Za-z]+$/.test(p.icon)?p.icon:undefined,
      estimate:p.estimate?{score:number(p.estimate.score,'海斗分',100000),generatedAt:number(p.estimate.generatedAt,'时间',8640000000000000),confidence:String(p.estimate.confidence??'').slice(0,40)}:null,
      refreshedAt:p.refreshedAt?number(p.refreshedAt,'更新时间',8640000000000000):undefined,
      isUploader:p.isUploader===true,autoRegistered:p.autoRegistered===true,sharedGames:p.sharedGames==null?undefined:number(p.sharedGames,'一起游戏场数',10000),
      wegame:p.wegame?validateWeGameBinding(p.wegame):undefined,sgp:p.sgp?sgpBinding(p.sgp):undefined});
  }
  for(const m of s.matches){
    const id=text(m.id,'对局 ID',240),playerId=text(m.playerId,'玩家 ID');const key=JSON.stringify([id,playerId]);
    if(!ids.has(playerId)||keys.has(key)||!['demo','manual','hexdata','wegame','sgp','client'].includes(m.source)||![true,false,null].includes(m.win))fail('备份中战绩关联不正确');keys.add(key);
    if((m.source==='demo')!==out.players.find(p=>p.id===playerId).demo)fail('演示和真实数据不能混合');
    out.matches.push({id,playerId,startedAt:number(m.startedAt,'时间',8640000000000000),champion:text(m.champion,'英雄',128),icon:typeof m.icon==='string'&&/^[A-Za-z]+$/.test(m.icon)?m.icon:undefined,
      championId:number(m.championId,'英雄 ID',99999,true),kills:number(m.kills,'击杀',999,true),deaths:number(m.deaths,'死亡',999,true),assists:number(m.assists,'助攻',999,true),durationSeconds:number(m.durationSeconds,'时长',18000,true),win:m.win,source:m.source,sourceHexScore:number(m.sourceHexScore,'HexScore',100000,true),queueId:number(m.queueId,'模式 ID',99999,true),details:validateDetails(m.details),context:validateContext(m.context)});
  }
  const reviewTargetsByKey=reviewTargetIndex(out);
  for(const r of s.reviews){
    const id=text(r.id,'评价 ID'),matchId=text(r.matchId,'对局 ID',240),playerId=text(r.playerId,'玩家 ID'),authorId=text(r.authorId,'作者 ID');
    const target=reviewTargetsByKey.get(JSON.stringify([matchId,playerId])),vote=JSON.stringify([matchId,target?.playerId,authorId]);
    if(!target||votes.has(vote)||reviewIds.has(id)||!Number.isInteger(r.score)||r.score<0||r.score>10)fail('备份中评分关联不正确');votes.add(vote);reviewIds.add(id);
    out.reviews.push({id,matchId,playerId,authorId,author:text(r.author,'作者',24),score:r.score,body:text(r.body,'评论',500,true),createdAt:number(r.createdAt,'时间',8640000000000000),updatedAt:number(r.updatedAt,'时间',8640000000000000)});
  }
  const gameIds=new Set(out.matches.filter(m=>m.source!=='demo').map(m=>m.id)),favoriteKeys=new Set();
  if(s.favorites!=null&&(!Array.isArray(s.favorites)||s.favorites.length>50000))fail('收藏格式不正确');
  out.favorites=(s.favorites??[]).map(f=>{
    const matchId=text(f.matchId,'对局 ID',240),userId=text(f.userId,'收藏者 ID'),key=JSON.stringify([matchId,userId]);
    if(!gameIds.has(matchId)||favoriteKeys.has(key))fail('收藏对局关联不正确');favoriteKeys.add(key);
    return {matchId,userId,createdAt:number(f.createdAt,'收藏时间',8640000000000000)};
  });
  if(s.parties!=null&&(!Array.isArray(s.parties)||s.parties.length>10000))fail('组队记录格式不正确');
  const partyKeys=new Set();
  out.parties=(s.parties??[]).map(p=>{
    const matchId=text(p.matchId,'对局 ID',240);
    if(!Array.isArray(p.playerIds)||p.playerIds.length<2||p.playerIds.length>5||new Set(p.playerIds).size!==p.playerIds.length)fail('组队人数不正确');
    const playerIds=p.playerIds.map(id=>text(id,'玩家 ID')).sort();
    if(!gameIds.has(matchId)||playerIds.some(id=>!keys.has(JSON.stringify([matchId,id]))))fail('组队对局关联不正确');
    const rows=playerIds.map(id=>out.matches.find(m=>m.id===matchId&&m.playerId===id));
    if(rows.some(m=>m.win!==rows[0].win))fail('组队成员必须属于同一队伍');
    const key=JSON.stringify([matchId,playerIds]);if(partyKeys.has(key))fail('组队记录重复');partyKeys.add(key);
    return {matchId,playerIds,recordedAt:number(p.recordedAt,'记录时间',8640000000000000)};
  });
  return out;
}
export function validateWeGameBinding(value) {
  if (!value || value.accountType !== 2 || !Number.isInteger(value.area) || value.area < 1 || value.area > 100) fail('WeGame 角色绑定格式不正确');
  return {id:text(value.id,'WeGame 角色 ID',200),area:value.area,accountType:2,name:text(value.name,'来源角色名',160)};
}

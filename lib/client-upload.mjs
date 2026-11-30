import {refreshTeammates} from './teammates.mjs';
import {retainMatchLibrary} from './match-library.mjs';
import {validateDetails,validateContext} from './match-details.mjs';
import {randomUUID} from 'node:crypto';
import {fail,gameId,text} from './domain.mjs';
import {sgpBinding,normalizeSgp,sameIdentity} from './sgp-contract.mjs';

// The wire format contains only this uploader's games and allied participants.
export function normalizeClientUpload(payload,champions={}){
  if(payload?.version!==1||!Array.isArray(payload.games)||!payload.games.length||payload.games.length>20)fail('每次上传 1–20 场对局');
  const owner={...sgpBinding(payload.owner),gameId:gameId(payload.owner.gameId)};
  const seen=new Set();
  const games=payload.games.map(g=>{
    if(!g||seen.has(g.gameId)||!Array.isArray(g.participants)||!g.participants.length||g.participants.length>5)fail('对局重复或队友数据不正确');
    seen.add(g.gameId);
    if(g.context&&(g.context.uploaderGameId!==owner.gameId||g.context.uploaderWin!==g.participants.find(p=>p.puuid===owner.puuid)?.win))fail('上传人和对局结果不一致');
    const ids=new Set();
    const participants=g.participants.map(p=>{
      const identity={...sgpBinding({region:owner.region,puuid:p.puuid}),gameId:gameId(p.gameId)};
      if(ids.has(identity.puuid))fail('同局玩家重复');ids.add(identity.puuid);
      const row={metadata:{match_id:`${owner.region}_${g.gameId}`},json:{gameId:g.gameId,platformId:owner.region,queueId:2400,gameStartTimestamp:g.startedAt,gameDuration:g.durationSeconds,participants:[p]}};
      const match=normalizeSgp([row],{id:'pending',sgp:identity},champions)[0];
      return {identity,match:{...match,details:validateDetails(p.details),context:validateContext(g.context)}};
    });
    if(!participants.some(p=>p.identity.puuid===owner.puuid&&p.identity.gameId.toLowerCase()===owner.gameId.toLowerCase()))fail('只能上传当前上传者参加的对局');
    return participants;
  });
  return {owner,games};
}

export function mergeClientUpload(state,payload,champions={}){
  const batch=normalizeClientUpload(payload,champions);
  let added=0,updated=0;
  for(const [index,group] of batch.games.entries()){
    const matchId=group[0].match.id,previous=state.matches.find(m=>m.id===matchId)?.context;
    const incoming=group[0].match.context;
    const context=incoming?{...incoming,roster:incoming.roster??previous?.roster,...(previous?{uploaderGameId:previous.uploaderGameId,uploaderWin:previous.uploaderWin,ownerTeamId:previous.ownerTeamId}:{})}:previous;
    if(context?.roster){const owners=previous?.uploaders??(previous?[{gameId:previous.uploaderGameId,teamId:previous.ownerTeamId}]:[]);const owner=context.roster.find(p=>p.gameId?.toLowerCase()===batch.owner.gameId.toLowerCase());context.uploaders=[...new Map([...owners,...(owner?[{gameId:owner.gameId,teamId:owner.teamId}]:[])].map(p=>[p.gameId.toLowerCase(),p])).values()];}
    const memberIds=[];
    for(const {identity,match} of group){
    let player=state.players.find(p=>!p.demo&&sameIdentity(p.sgp,identity));
    if(!player)player=state.players.find(p=>!p.demo&&p.gameId.toLowerCase()===identity.gameId.toLowerCase()&&(!p.sgp||sameIdentity(p.sgp,identity)));
    if(!player&&identity.puuid!==batch.owner.puuid)continue;
    if(!player){
      if(state.players.filter(p=>!p.demo).length>=50)fail('车队已达 50 人，请先移除不需要的成员');
      player={id:randomUUID(),gameId:identity.gameId,nickname:identity.gameId.split('#')[0].slice(0,32),demo:false,estimate:null};state.players.push(player);
    }
    Object.assign(player,{gameId:identity.gameId,region:identity.region,sgp:{region:identity.region,puuid:identity.puuid,name:identity.gameId},refreshedAt:Date.now()});
    if(identity.puuid===batch.owner.puuid)player.isUploader=true;
    memberIds.push(player.id);
    const record={...match,context,playerId:player.id,source:'client'};
    const old=state.matches.findIndex(m=>m.id===record.id&&m.playerId===record.playerId);
    if(old<0){state.matches.push(record);added++;}else{state.matches[old]={...record,details:record.details??state.matches[old].details,context:record.context??state.matches[old].context};updated++;}
  }
    // Only explicitly selected members constitute a premade party.
    if(payload.games[index].partyConfirmed===true&&memberIds.length>=2){
      state.parties??=[];
      const ids=[...memberIds].sort();
      if(!state.parties.some(p=>p.matchId===matchId&&ids.every(id=>p.playerIds.includes(id)))){
        state.parties=state.parties.filter(p=>p.matchId!==matchId||!p.playerIds.some(id=>ids.includes(id)));
        state.parties.push({matchId,playerIds:ids,recordedAt:Date.now()});
      }
    }
    // Keep every participant record on the same factual game context.
    if(context)for(const m of state.matches)if(m.id===matchId)m.context=context;
  }
  retainMatchLibrary(state);
  const discovered=refreshTeammates(state,champions);added+=discovered.added;
  return {games:batch.games.length,added,updated,registered:discovered.registered};
}

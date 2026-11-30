import {randomUUID} from 'node:crypto';

const sameRegion=(member,region)=>member.sgp?member.sgp.region===region:!member.region||member.region==='待查询'||member.region===region;
const key=(region,name)=>JSON.stringify([region,name.toLowerCase()]);

// Recomputed only after an upload. Duplicate member rows and repeat uploads
// count once; an opponent counts only if someone on that side also uploaded.
export function refreshTeammates(state,champions={}){
  const games=new Map();
  for(const m of state.matches)if(m.source==='client'&&m.context?.roster)games.set(m.id,m);
  const candidates=new Map(),uploaders=new Set();
  for(const base of games.values()){
    const region=base.id.match(/^sgp:([^_]+)_/)?.[1];if(!region)continue;
    const c=base.context,owners=c.uploaders??[{gameId:c.uploaderGameId,teamId:c.ownerTeamId}];
    for(const owner of owners)uploaders.add(key(region,owner.gameId));
    for(const p of c.roster){
      if(!p.gameId||!owners.some(o=>o.teamId===p.teamId&&o.gameId.toLowerCase()!==p.gameId.toLowerCase()))continue;
      const id=key(region,p.gameId);
      if(!candidates.has(id))candidates.set(id,{gameId:p.gameId,region,games:new Set()});
      candidates.get(id).games.add(base.id);
    }
  }
  let registered=0,added=0;
  for(const [id,c] of candidates){
    if(c.games.size<3)continue;
    let member=state.players.find(p=>!p.demo&&p.gameId.toLowerCase()===c.gameId.toLowerCase()&&sameRegion(p,c.region));
    if(!member){
      if(state.players.filter(p=>!p.demo).length>=50)continue;
      member={id:randomUUID(),gameId:c.gameId,nickname:c.gameId.split('#')[0].slice(0,32),region:c.region,demo:false,estimate:null,autoRegistered:true};
      state.players.push(member);registered++;
    }else if(!member.region||member.region==='待查询')member.region=c.region;
  }
  for(const member of state.players.filter(p=>!p.demo)){
    const region=member.sgp?.region??member.region;
    member.sharedGames=candidates.get(key(region,member.gameId))?.games.size??0;
    member.isUploader=member.isUploader===true||uploaders.has(key(region,member.gameId));
  }
  const existing=new Set(state.matches.map(m=>JSON.stringify([m.id,m.playerId])));
  for(const base of games.values()){
    const region=base.id.match(/^sgp:([^_]+)_/)?.[1];
    for(const p of base.context.roster){
      if(!p.gameId)continue;
      const member=state.players.find(m=>!m.demo&&m.gameId.toLowerCase()===p.gameId.toLowerCase()&&sameRegion(m,region));
      if(!member)continue;
      const id=JSON.stringify([base.id,member.id]);if(existing.has(id))continue;
      state.matches.push({...base,...p,id:base.id,playerId:member.id,champion:champions[p.championId]??`英雄 ${p.championId}`,source:'client',sourceHexScore:null});
      existing.add(id);added++;
    }
  }
  return {registered,added};
}

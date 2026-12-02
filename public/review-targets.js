// Match-scoped slots let both teams receive reviews without becoming crew members.
export function reviewTargets(state, matchId) {
  const rows=state.matches.filter(m=>m.id===matchId);
  const base=rows.find(m=>m.context?.roster?.length)??rows[0];
  if(!base)return [];
  const member=id=>state.players?.find(p=>p.id===id);
  if(!base.context?.roster?.length)return rows.map(m=>({...m,memberId:m.playerId,nickname:member(m.playerId)?.nickname??'玩家'}));
  const targets=base.context.roster.map(p=>{
    const row=rows.find(m=>p.gameId&&member(m.playerId)?.gameId.toLowerCase()===p.gameId.toLowerCase());
    return {...base,...p,playerId:`participant:${p.participantId}`,memberId:row?.playerId,
      nickname:member(row?.playerId)?.nickname??p.gameId?.split('#')[0]??`玩家 ${p.participantId}`,
      champion:row?.champion??`英雄 #${p.championId}`};
  });
  // Preserve older member records which cannot reliably be matched to a roster slot.
  return [...targets,...rows.filter(m=>!targets.some(p=>p.memberId===m.playerId)).map(m=>({...m,memberId:m.playerId,nickname:member(m.playerId)?.nickname??'玩家'}))];
}

export function resolveReviewTarget(state,matchId,playerId){
  if(typeof playerId!=='string'||!playerId)return undefined;
  return reviewTargets(state,matchId).find(m=>m.playerId===playerId||m.memberId===playerId);
}

export function reviewBelongsTo(review,target){
  return !!target&&review.matchId===target.id&&(review.playerId===target.playerId||review.playerId===target.memberId);
}

export function reviewTargetIndex(state){
  const games=new Map(),index=new Map();
  for(const m of state.matches){if(!games.has(m.id))games.set(m.id,[]);games.get(m.id).push(m);}
  for(const [id,matches] of games)for(const target of reviewTargets({...state,matches},id)){
    for(const playerId of [target.playerId,target.memberId].filter(Boolean))index.set(JSON.stringify([id,playerId]),target);
  }
  return index;
}

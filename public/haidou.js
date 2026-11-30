const key=value=>String(value??'').trim().toLowerCase();
const valid=estimate=>typeof estimate?.score==='number'&&Number.isFinite(estimate.score)&&estimate.score>=0;

// Match both the full Riot ID and region; never borrow a same-name account's score.
export function haidouEstimate(state, subject){
  const member=state.players.find(p=>p.id===(subject.playerId??subject.id));
  if(member?.demo)return valid(member.estimate)?{...member.estimate,demo:true}:null;
  const gameId=key(subject.gameId??member?.gameId);
  const matchRegion=/^sgp:([^_:]+)_/.exec(subject.id??'')?.[1]??/^(?:client|sgp|hexdata):([^:]+):/.exec(subject.id??'')?.[1];
  const region=key(matchRegion??subject.region??member?.sgp?.region??member?.region);
  if(!gameId.includes('#')||!region||region==='待查询')return null;
  const cached=(state.haidouEstimates??[]).filter(e=>e.source==='hexdata'&&key(e.gameId)===gameId&&key(e.region)===region&&valid(e));
  const known=state.players.filter(p=>!p.demo&&key(p.gameId)===gameId&&key(p.sgp?.region??p.region)===region&&valid(p.estimate)).map(p=>({...p.estimate,source:'hexdata'}));
  return [...cached,...known].sort((a,b)=>(b.generatedAt??0)-(a.generatedAt??0))[0]??null;
}

// Hexdata's current estimate is separate from a match performance score.
// This adapter only reads reports already supplied by the user; it makes no requests.
function invalid(){throw Object.assign(new Error('海斗分数据格式不正确'),{status:400});}
function bounded(value,max){if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>max)invalid();return value;}
function label(value,max){if(typeof value!=='string'||!value.trim()||value.length>max)invalid();return value.trim();}
const key = row => JSON.stringify([row.region.toUpperCase(),row.gameId.toLocaleLowerCase()]);
export function validateHaidouEstimates(rows){
  if(rows==null)return [];
  if(!Array.isArray(rows)||rows.length>5000)invalid();
  const keys=new Set();
  return rows.map(row=>{
    if(!row||row.source!=='hexdata')invalid();
    const gameId=label(row.gameId,160),region=label(row.region,32).toUpperCase();
    if(!/^[^#\r\n]+#[^#\s]+$/u.test(gameId))invalid();
    const out={gameId,region,score:bounded(row.score,100000),generatedAt:bounded(row.generatedAt,8640000000000000),confidence:String(row.confidence??'').slice(0,40),source:'hexdata'};
    if(row.basis!=null)out.basis=label(row.basis,32);
    if(row.evidenceThrough!=null)out.evidenceThrough=bounded(row.evidenceThrough,8640000000000000);
    const id=key(out);if(keys.has(id))invalid();keys.add(id);return out;
  });
}
export function estimatesFromReport(report){
  const rows=new Map();
  const add=(gameId,estimate)=>{
    if(!estimate||estimate.score==null||typeof gameId!=='string'||!/^[^#\r\n]+#[^#\s]+$/u.test(gameId))return;
    const row=validateHaidouEstimates([{gameId,region:report.regionKey,score:estimate.score,confidence:estimate.confidence,generatedAt:report.generatedAt,source:'hexdata',basis:estimate.basis,evidenceThrough:estimate.evidenceThrough}])[0];
    rows.set(key(row),row);
  };
  for(const match of report.recentMatches??[]){
    if(match.teams==null)continue;
    if(!Array.isArray(match.teams)||match.teams.length>2)invalid();
    for(const team of match.teams){
      if(!Array.isArray(team.participants)||team.participants.length>5)invalid();
      for(const participant of team.participants){
        if(!participant||participant.hidden===true||!participant.publicGameId)continue;
        add(participant.publicGameId,participant.currentEstimate);
      }
    }
  }
  if(report.targetEstimate?.status==='ready')add(report.resolvedGameId,report.targetEstimate);
  return [...rows.values()];
}
export function mergeHaidouEstimates(state,rows){
  const cache=new Map(validateHaidouEstimates(state.haidouEstimates).map(row=>[key(row),row]));
  for(const row of validateHaidouEstimates(rows)){
    const old=cache.get(key(row));
    if(!old||old.generatedAt<=row.generatedAt)cache.set(key(row),row);
  }
  state.haidouEstimates=[...cache.values()].sort((a,b)=>b.generatedAt-a.generatedAt).slice(0,5000);
}

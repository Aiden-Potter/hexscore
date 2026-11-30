const fields=['champLevel','totalDamageDealt','enemyChampionImmobilizations','totalDamageDealtToChampions','physicalDamageDealtToChampions','magicDamageDealtToChampions','trueDamageDealtToChampions','totalDamageTaken','damageSelfMitigated','goldEarned','totalMinionsKilled','neutralMinionsKilled','totalHeal','totalHealsOnTeammates','totalDamageShieldedOnTeammates','visionScore','timeCCingOthers','damageDealtToTurrets','totalTimeSpentDead'];
function invalid(){throw Object.assign(new Error('对局详细数据格式不正确'),{status:400});}
function value(n,max=100000000){if(n==null)return null;if(!Number.isSafeInteger(n)||n<0||n>max)invalid();return n;}
export function validateDetails(details){
  if(details==null)return undefined;
  if(typeof details!=='object'||Array.isArray(details))invalid();
  const out={};
  for(const key of fields)out[key]=value(details[key],key==='champLevel'?100:100000000);
  for(const [key,length] of [['items',7],['spells',2],['augments',6]]){
    if(details[key]==null){out[key]=null;continue;}
    if(!Array.isArray(details[key])||details[key].length!==length)invalid();
    out[key]=details[key].map(n=>value(n,1000000));
  }
  return out;
}
export function participantDetails(p){return validateDetails({...Object.fromEntries(fields.map(k=>[k,p[k]])),enemyChampionImmobilizations:p.enemyChampionImmobilizations??p.challenges?.enemyChampionImmobilizations,items:Array.from({length:7},(_,i)=>p[`item${i}`]),spells:[p.spell1Id,p.spell2Id],augments:Array.from({length:6},(_,i)=>p[`playerAugment${i+1}`])});}
export function validateContext(context){
  if(context==null)return undefined;
  if(![100,200].includes(context.ownerTeamId)||!Array.isArray(context.lineup)||context.lineup.length!==10)invalid();
  const lineup=context.lineup.map(p=>{if(![100,200].includes(p.teamId)||!Number.isSafeInteger(p.championId)||p.championId<1||p.championId>99999)invalid();return {teamId:p.teamId,championId:p.championId};});
  if(lineup.filter(p=>p.teamId===100).length!==5)invalid();
  if(typeof context.gameVersion!=='string'||!/^\d+\.\d+(?:\.\d+){0,2}$/.test(context.gameVersion))invalid();
  if(typeof context.uploaderWin!=='boolean'||typeof context.uploaderGameId!=='string'||context.uploaderGameId.length>160||!context.uploaderGameId.includes('#'))invalid();
  let roster;
  if(context.roster!=null){
    if(!Array.isArray(context.roster)||context.roster.length!==10)invalid();
    const ids=new Set();
    roster=context.roster.map((p,i)=>{
      if(!Number.isInteger(p.participantId)||p.participantId<1||p.participantId>10||ids.has(p.participantId))invalid();ids.add(p.participantId);
      if(p.teamId!==lineup[i].teamId||p.championId!==lineup[i].championId||p.win!==(p.teamId===context.ownerTeamId?context.uploaderWin:!context.uploaderWin))invalid();
      if(p.gameId!=null&&(typeof p.gameId!=='string'||p.gameId.length>160||!p.gameId.includes('#')))invalid();
      const out={participantId:p.participantId,teamId:p.teamId,championId:p.championId,gameId:p.gameId??null,win:p.win,details:validateDetails(p.details)};
      for(const k of ['kills','deaths','assists']){out[k]=value(p[k],999);if(out[k]==null)invalid();}
      return out;
    });
  }
  let uploaders;
  if(context.uploaders!=null){if(!roster||!Array.isArray(context.uploaders)||context.uploaders.length>10)invalid();uploaders=context.uploaders.map(p=>{if(!roster.some(r=>r.gameId===p.gameId&&r.teamId===p.teamId))invalid();return {gameId:p.gameId,teamId:p.teamId};});if(new Set(uploaders.map(p=>p.gameId.toLowerCase())).size!==uploaders.length)invalid();}
  return {...(uploaders?{uploaders}:{}),ownerTeamId:context.ownerTeamId,lineup,gameVersion:context.gameVersion,uploaderGameId:context.uploaderGameId,uploaderWin:context.uploaderWin,...(roster?{roster}:{})};
}

const clamp=n=>Math.max(0,Math.min(1,n));
const valid=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
export function performance(m){
  const roster=m.context?.roster,team=roster?.filter(p=>p.teamId===m.teamId);
  if(!team||team.length!==5||![m.kills,m.deaths,m.assists].every(valid))return legacyPerformance(m);
  const relative=read=>{
    const values=team.map(read),value=read(m);
    if(!valid(value)||!values.every(valid))return null;
    const total=values.reduce((a,b)=>a+b,0);
    return total>0?clamp(value/(total/5)/2):null;
  };
  const metric=key=>relative(p=>p.details?.[key]);
  const damage=metric('totalDamageDealtToChampions');
  const pressure=relative(p=>valid(p.details?.totalDamageTaken)&&valid(p.details?.damageSelfMitigated)?p.details.totalDamageTaken+p.details.damageSelfMitigated:null);
  const utility=relative(p=>valid(p.details?.totalHealsOnTeammates)&&valid(p.details?.totalDamageShieldedOnTeammates)?p.details.totalHealsOnTeammates+p.details.totalDamageShieldedOnTeammates:null);
  const roles=[['输出',damage],['承伤',pressure],['保护',utility]].filter(([,v])=>v!==null).sort((a,b)=>b[1]-a[1]);
  const combat=roles.length?roles[0][1]*.7+roles.reduce((sum,[,v])=>sum+v,0)/roles.length*.3:null;
  const totalKills=team.reduce((s,p)=>s+p.kills,0);
  const participation=totalKills>0?clamp((m.kills+m.assists)/totalKills):null;
  const dead=m.details?.totalTimeSpentDead;
  const survival=valid(dead)&&m.durationSeconds>0?clamp(1-dead/m.durationSeconds*2):m.durationSeconds>0?clamp(1-m.deaths/(m.durationSeconds/60)):null;
  const efficiency=relative(p=>valid(p.details?.totalDamageDealtToChampions)&&valid(p.details?.goldEarned)&&p.details.goldEarned>0?p.details.totalDamageDealtToChampions/p.details.goldEarned:null);
  const parts=[['参团',participation,.22],['主要贡献',combat,.28],['经济转化',efficiency,.12],['存活',survival,.18],['控制',metric('timeCCingOthers'),.10],['推塔',metric('damageDealtToTurrets'),.10]].filter(([,v])=>v!==null);
  const weight=parts.reduce((s,[,,w])=>s+w,0);
  if(weight<.5)return {...legacyPerformance(m),comment:'详细数据不足，暂用基础 KDA 评分。'};
  const score=Math.round((2+8*parts.reduce((s,[,v,w])=>s+v*w,0)/weight)*10)/10;
  const title=score>=8?'这局贡献拉满':score>=6.5?'稳稳接住这一局':score>=5?'有发挥，还能更好':'下一把找回场子';
  return {score,title,version:'impact-v2',role:roles[0]?.[0],coverage:weight,
    parts:parts.map(([label,value,w])=>({label,score:Math.round(value*100),weight:Math.round(w/weight*100)})),
    comment:`${roles[0]?roles[0][0]+'是本局主要贡献。':''}${participation!==null?'参团率 '+Math.round(participation*100)+'%。':''}综合团队贡献、资源转化与存活表现。`};
}

function legacyPerformance(m) {
  if (![m.kills, m.deaths, m.assists].every(v => typeof v === 'number' && Number.isFinite(v))) return {score: null, title: '等待完整战绩', comment: '缺少 KDA 数据，暂不生成表现分。', version: 'kda-v1'};
  const kda = (m.kills + m.assists) / Math.max(1, m.deaths);
  const minutes = m.durationSeconds > 0 ? m.durationSeconds / 60 : null;
  const pace = minutes ? Math.min(1, m.kills / minutes) : 0;
  const deathPenalty = minutes ? Math.max(0, m.deaths / minutes - 0.5) * 2 : 0;
  const score = Math.round(Math.min(10, Math.max(2, 4 + Math.min(3, kda * .55) + pace + (m.win === true ? 1 : 0) - deathPenalty)) * 10) / 10;
  const title = score >= 9 ? '这把，你就是答案' : score >= 8 ? '车队的大腿' : score >= 6.5 ? '稳稳接住这一局' : score >= 5 ? '有发挥，还能更好' : '下一把找回场子';
  const comment = `本局 ${m.kills}/${m.deaths}/${m.assists}，KDA ${kda.toFixed(1)}。${m.assists >= 20 ? '助攻很亮眼，团战参与感拉满。' : m.kills >= 15 ? '击杀表现抢眼，关键时刻敢出手。' : m.deaths >= 12 ? '阵亡次数偏多，下一局留意进场时机。' : '继续和队友配合，把节奏保持住。'}`;
  return {score, title, comment, version: 'kda-v1'};
}
export function reviewSummary(reviews, matchId, playerId) {
  const rows = reviews.filter(r => r.matchId === matchId && r.playerId === playerId);
  return {count: rows.length, average: rows.length ? Math.round(rows.reduce((sum,r) => sum + r.score,0) / rows.length * 10) / 10 : null,
    distribution: [10,8,6,4,2].map(score => rows.filter(r => r.score === score).length)};
}

// Factual percentages use all five teammates, independently of model scores.
export function contributionMetrics(m){
  const team=m.context?.roster?.filter(p=>p.teamId===m.teamId);
  const definitions=[
    ['damage','伤害占比',p=>p.details?.totalDamageDealtToChampions,'英雄伤害',''],
    ['taken','承伤占比',p=>p.details?.totalDamageTaken,'承受伤害',''],
    ['gold','经济占比',p=>p.details?.goldEarned,'获得金币',''],
    ['healing','治疗占比',p=>p.details?.totalHealsOnTeammates,'对队友治疗',''],
    ['shield','护盾占比',p=>p.details?.totalDamageShieldedOnTeammates,'对队友护盾',''],
    ['control','控制占比',p=>p.details?.timeCCingOthers,'控制时长',' 秒'],
    ['push','推塔占比',p=>p.details?.damageDealtToTurrets,'对防御塔伤害','']
  ];
  const metrics=definitions.map(([key,label,read,valueLabel,unit])=>{
    const value=read(m),values=team?.map(read),complete=values?.length===5&&values.every(valid)&&valid(value);
    const total=complete?values.reduce((sum,v)=>sum+v,0):null;
    return {key,label,value:valid(value)?value:null,valueLabel,unit,total,share:total>0?clamp(value/total):null,reason:total===0?'全队此项为 0':!complete?'缺少完整队伍数据':null};
  });
  const totalKills=team?.length===5&&team.every(p=>valid(p.kills))?team.reduce((sum,p)=>sum+p.kills,0):null;
  const participation=valid(m.kills)&&valid(m.assists)?m.kills+m.assists:null;
  metrics.splice(2,0,{key:'participation',label:'参团率',value:participation,valueLabel:'击杀 + 助攻',unit:' 次',total:totalKills,share:totalKills>0&&participation!==null?clamp(participation/totalKills):null,reason:totalKills===0?'全队无击杀':totalKills===null||participation===null?'缺少完整队伍数据':null});
  return metrics;
}

// Arithmetic mean of the same model's six scores across the complete team.
// An unavailable teammate dimension stays unavailable instead of becoming zero.
export function teamAveragePerformance(m){
  const labels=['参团','主要贡献','经济转化','存活','控制','推塔'];
  const team=m.context?.roster?.filter(p=>p.teamId===m.teamId);
  const scores=team?.length===5?team.map(p=>performance({...p,context:m.context,durationSeconds:m.durationSeconds})):[];
  return labels.map(label=>{const values=scores.map(s=>s.version==='impact-v2'?s.parts.find(p=>p.label===label)?.score:null);return {label,score:values.length===5&&values.every(valid)?Math.round(values.reduce((sum,v)=>sum+v,0)/5*10)/10:null};});
}

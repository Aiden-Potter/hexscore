import {validateContext,validateDetails} from './match-details.mjs';

const championIds=[103,201,222,157,887,99,54,81,412,122];
const opponents=['对面也在加班','石头人先别大','Q不到就平A','灯笼请点一下','五层流血体验卡'];
const builds=[
  [6655,3020,3089,3135,4645,3157,0],[3190,3047,3083,3075,3065,3107,0],
  [6672,3006,3031,3085,3072,3036,0],[3006,3031,3072,3053,6333,3026,0],
  [3115,3020,4633,3089,3135,3157,0],[6655,3020,3089,3135,4645,3116,0],
  [3047,3075,3083,3065,3143,3110,0],[3004,3158,3078,6694,3072,3156,0],
  [3190,3111,3083,3107,3050,3075,0],[3047,3071,3053,6333,3065,3742,0]
];
function details(i,round,deaths){
  const scale=1+round*.12,n=v=>Math.round(v*scale);
  const damage=n([42000,18000,55000,29000,47000,46000,23000,49000,17000,39000][i]);
  const magic=[0,4,5,6].includes(i),physical=Math.round(damage*(magic?.08:.88)),trueDamage=Math.round(damage*.04);
  return validateDetails({champLevel:18,totalDamageDealt:damage+n(25000+i*3400),totalDamageDealtToChampions:damage,
    physicalDamageDealtToChampions:physical,magicDamageDealtToChampions:damage-physical-trueDamage,trueDamageDealtToChampions:trueDamage,
    totalDamageTaken:n([28000,64000,24000,45000,41000,26000,71000,25000,58000,63000][i]),damageSelfMitigated:n([9000,82000,6000,30000,22000,8000,110000,7500,72000,54000][i]),
    goldEarned:n([17000,13500,20500,16000,18200,17400,14200,19000,12900,17600][i]),totalMinionsKilled:40+i*7+round*6,neutralMinionsKilled:0,
    totalHeal:n([4500,12000,6000,5300,9500,2800,7000,4200,9000,15000][i]),totalHealsOnTeammates:n([300,8000,0,0,200,150,0,0,5500,0][i]),
    totalDamageShieldedOnTeammates:n([0,15000,0,0,0,18000,0,0,22000,0][i]),visionScore:10+i,timeCCingOthers:n([35,85,25,32,12,64,73,8,110,29][i]),
    enemyChampionImmobilizations:8+i*2+round,damageDealtToTurrets:n([2600,700,6100,3400,5200,2900,1100,4300,600,3500][i]),totalTimeSpentDead:deaths*(21+round),
    items:builds[i],spells:[4,i===2||i===7?6:32],augments:[i===2?11:1+i,13+i,25+i,0,0,0]});
}

// Upgrade only our known, incomplete synthetic fixtures. Real records and votes stay intact.
export function completeDemoGames(state){
  let changed=false;
  for(let round=0;round<3;round++){
    const id=`demo-match-${round}`,rows=Array.from({length:5},(_,i)=>state.matches.find(m=>m.id===id&&m.playerId===`demo-${i}`&&m.source==='demo'));
    if(rows.some(m=>!m)||rows.some(m=>m.context?.roster?.length))continue;
    const members=rows.map(m=>state.players.find(p=>p.id===m.playerId&&p.demo));
    if(members.some(p=>!p))continue;
    const win=rows[0].win;
    const roster=Array.from({length:10},(_,i)=>{
      const ally=i<5,row=ally?rows[i]:null;
      const kills=ally?row.kills:[12,6,9,4,10][i-5]+round;
      const deaths=ally?row.deaths:[12,15,11,13,15][i-5]-round*2;
      return {participantId:i+1,teamId:ally?100:200,championId:championIds[i],gameId:ally?members[i].gameId:`${opponents[i-5]}#DEMO${i+1}`,
        kills,deaths,assists:ally?row.assists:[23,29,18,30,16][i-5]+round*2,win:ally?win:!win,details:details(i,round,deaths)};
    });
    const context=validateContext({ownerTeamId:100,uploaderGameId:members[0].gameId,uploaderWin:win,gameVersion:'16.23.1',lineup:roster.map(({teamId,championId})=>({teamId,championId})),roster});
    rows.forEach((m,i)=>Object.assign(m,{championId:championIds[i],details:roster[i].details,context}));
    if(round===0)for(let i=5;i<10;i++)for(let vote=0;vote<2;vote++){
      const reviewId=`demo-opponent-review-${i}-${vote}`;
      if(state.reviews.some(r=>r.id===reviewId))continue;
      const createdAt=rows[0].startedAt+rows[0].durationSeconds*1000;
      state.reviews.push({id:reviewId,matchId:id,playerId:`participant:${i+1}`,authorId:`sample-author-${vote}`,author:['河道观察员','再来一把'][vote],
        score:[[8,9],[7,8],[9,9],[10,8],[6,7]][i-5][vote],body:vote===0?['激光有点准，走位作业得重写。','大招留得住，前排也站得住。','Q得我们一直走位，鼠标都快冒烟了。','灯笼救人及时，这把保护给满。','外圈转起来的时候，兄弟们都很懂礼貌。'][i-5]:'对面这把打得有东西。',createdAt,updatedAt:createdAt});
    }
    changed=true;
  }
  return changed;
}

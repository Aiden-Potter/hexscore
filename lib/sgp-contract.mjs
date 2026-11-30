// Route facts from HexBox 1.1.4; protocol cross-checks in docs/SGP-COLLECTOR.md.
export const SGP_REGIONS = Object.freeze({
  HN1:'https://hn1-k8s-sgp.lol.qq.com:21019',
  HN10:'https://hn10-k8s-sgp.lol.qq.com:21019',
  TJ100:'https://tj100-sgp.lol.qq.com:21019',
  TJ101:'https://tj101-sgp.lol.qq.com:21019',
  NJ100:'https://nj100-sgp.lol.qq.com:21019',
  GZ100:'https://gz100-sgp.lol.qq.com:21019',
  CQ100:'https://cq100-sgp.lol.qq.com:21019',
  BGP2:'https://bgp2-k8s-sgp.lol.qq.com:21019'
});
export const SGP_ERRORS = Object.freeze({
  needs_login:'采集凭据缺失或失效，请管理员更新后恢复',
  access_denied:'数据源拒绝访问，请检查账号权限与大区后恢复',
  rate_limited:'数据源限流，等待冷却后再试',
  network_error:'数据源连接失败，稍后重试',
  contract_changed:'数据格式与适配器不一致，已暂停，请检查接口',
  private_history:'该角色战绩不公开，本次未采集',
  not_found:'未找到该角色，请检查大区与 PUUID',
  storage_error:'保存采集结果失败，请检查数据目录',
  lease_expired:'采集任务超时，已重新排队'
});
export class SgpError extends Error {
  constructor(code,retryAt=0){super(SGP_ERRORS[code]||'采集失败');this.code=code;this.retryAt=retryAt;this.status=502;}
}
export function sgpBinding(value) {
  if(!value||!Object.hasOwn(SGP_REGIONS,value.region)||typeof value.puuid!=='string'||!/^[-a-zA-Z0-9_]{16,128}$/.test(value.puuid)) throw new SgpError('contract_changed');
  const out={region:value.region,puuid:value.puuid};
  if(value.name!==undefined){if(typeof value.name!=='string'||!value.name.trim()||value.name.length>160)throw new SgpError('contract_changed');out.name=value.name.trim();}
  if(value.nameUnavailable===true&&!out.name)out.nameUnavailable=true;
  return out;
}
export function sameIdentity(a,b){return a?.region===b?.region&&a?.puuid===b?.puuid;}

// Only project a target player's fields; never retain everyone else's raw match data.
export function normalizeSgp(rows,player,champions={}) {
  const b=sgpBinding(player.sgp),out=[];
  if(!Array.isArray(rows)||rows.length>100)throw new SgpError('contract_changed');
  for(const row of rows){
    const g=row?.json,meta=row?.metadata;
    if(!g||!Number.isInteger(g.queueId))throw new SgpError('contract_changed');
    if(g.queueId!==2400)continue;
    if(meta?.private===true)throw new SgpError('private_history');
    const validNumber=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
    if(!validNumber(g.gameId,1,Number.MAX_SAFE_INTEGER)||g.platformId!==b.region||meta?.match_id!==`${b.region}_${g.gameId}`||!Array.isArray(g.participants))throw new SgpError('contract_changed');
    const targets=g.participants.filter(p=>p.puuid===b.puuid);
    if(targets.length!==1)throw new SgpError('contract_changed');
    const p=targets[0],startedAt=g.gameStartTimestamp??g.gameCreation;
    if(!validNumber(startedAt,1e11,Date.now()+300000)||!validNumber(g.gameDuration,1,18000)||!validNumber(p.championId,1,99999)||typeof p.win!=='boolean'||!['kills','deaths','assists'].every(k=>validNumber(p[k],0,999)))throw new SgpError('contract_changed');
    out.push({id:`sgp:${meta.match_id}`,playerId:player.id,source:'sgp',queueId:2400,startedAt,durationSeconds:g.gameDuration,championId:p.championId,champion:champions[p.championId]??`英雄 #${p.championId}`,kills:p.kills,deaths:p.deaths,assists:p.assists,win:p.win,sourceHexScore:null});
  }
  return out;
}

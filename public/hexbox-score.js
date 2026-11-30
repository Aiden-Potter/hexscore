// Statically reconstructed from HexBox 1.1.4, SHA256 and addresses in
// docs/HEXBOX-SCORING.md. This is its match-performance score, not Haidou MMR.
const valid = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const clamp = value => Math.max(0, Math.min(1, value));
const ramp = (value, low, high) => value === null ? 0 : clamp((value - low) / (high - low));
const add = (...values) => values.every(valid) ? values.reduce((sum, value) => sum + value, 0) : null;

export function hexboxScore(m) {
  const team = m.context?.roster?.filter(p => p.teamId === m.teamId);
  const completeTeam = team?.length === 5;
  const detail = key => p => p.details?.[key];
  const teamTotal = read => {
    if (!completeTeam) return null;
    const values = team.map(read);
    return values.every(valid) ? values.reduce((sum, value) => sum + value, 0) : null;
  };
  const ratio = (value, total) => valid(value) && valid(total) && total > 0 ? clamp(value / total) : null;
  const share = read => ratio(read(m), teamTotal(read));
  const damage = share(detail('totalDamageDealtToChampions'));
  const gold = share(detail('goldEarned'));
  const kp = ratio(add(m.kills, m.assists), teamTotal(p => p.kills));
  const kda = [m.kills, m.deaths, m.assists].every(valid) ? (m.kills + m.assists) / Math.max(1, m.deaths) : null;
  const efficiency = damage !== null && gold !== null && gold > 0 ? damage / gold : null;
  const push = share(p => {
    const all = p.details?.totalDamageDealt, champion = p.details?.totalDamageDealtToChampions;
    return valid(all) && valid(champion) ? Math.max(0, all - champion) : null;
  });
  const pressure = share(p => add(p.details?.totalDamageTaken, p.details?.damageSelfMitigated));
  const control = share(detail('timeCCingOthers'));
  const hardControl = valid(m.details?.enemyChampionImmobilizations) ? m.details.enemyChampionImmobilizations : null;
  // Deliberately divide ally healing + shielding by TEAM DAMAGE TAKEN.
  const utility = ratio(add(m.details?.totalHealsOnTeammates, m.details?.totalDamageShieldedOnTeammates), teamTotal(detail('totalDamageTaken')));
  // Deliberately divide by TEAM DEAD TIME, not match duration.
  const death = share(detail('totalTimeSpentDead'));
  const kpUnit = ramp(kp, .35, .75), damageUnit = ramp(damage, .12, .35);
  const pressureAvailable = pressure !== null && kp !== null && damage !== null;
  const parts = [
    {key:'kda', label:'KDA', score:6 * ramp(kda, 1, 6), max:6, available:kda !== null},
    {key:'win', label:'胜利', score:m.win === true ? 4 : 0, max:4, available:typeof m.win === 'boolean'},
    {key:'participation', label:'参团', score:6 * kpUnit, max:6, available:kp !== null},
    {key:'efficiency', label:'伤害转化', score:16 * ramp(efficiency, .75, 1.65), max:16, available:efficiency !== null},
    {key:'damage', label:'伤害占比', score:16 * damageUnit, max:16, available:damage !== null},
    {key:'push', label:'非英雄伤害', score:6 * ramp(push, 0, .35), max:6, available:push !== null},
    {key:'pressure', label:'承压贡献', score:pressureAvailable ? 14 * ramp(pressure, .12, .42) * (.75 + .15 * kpUnit + .06 * damageUnit) : 0, max:14, available:pressureAvailable},
    {key:'control', label:'控制时长', score:7 * ramp(control, 0, .4), max:7, available:control !== null},
    {key:'hardControl', label:'硬控次数', score:2 * ramp(hardControl, 0, 18), max:2, available:hardControl !== null},
    {key:'utility', label:'队友治疗护盾', score:4 * ramp(utility, .02, .12), max:4, available:utility !== null}
  ];
  const availableWeight = parts.reduce((sum, part) => sum + (part.available ? part.max : 0), 0);
  const coverage = availableWeight / 81;
  const contribution = parts.reduce((sum, part) => sum + (part.available ? part.score : 0), 0);
  const penalty = 7 * ramp(death, .3, .7);
  const empty = m.kills === 0 && m.deaths === 0 && m.assists === 0 && m.details?.totalDamageDealtToChampions === 0;
  const normalized = availableWeight === 81 ? contribution : contribution * 81 / availableWeight;
  const rawScore = coverage < .5 || empty || kda === null ? null : Math.max(0, Math.min(100, 35 + normalized - penalty));
  parts.unshift({key:'base', label:'基础分', score:35, max:35, available:true});
  parts.push({key:'death', label:'阵亡时长扣分', score:-penalty, max:7, available:death !== null, penalty:true});
  return {score:rawScore === null ? null : Math.round(rawScore), rawScore, coverage, parts, version:'hexbox-1.1.4',
    metrics:{kda, participation:kp, damage, gold, efficiency, push, pressure, control, hardControl, utility, death},
    reason:empty ? '无有效对局表现数据' : coverage < .5 || kda === null ? '评分字段覆盖不足' : null};
}

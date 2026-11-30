export function performance(m) {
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

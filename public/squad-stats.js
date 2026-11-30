export function squadStats(parties,matches,{size=2,minGames=3}={}){
  const rows=new Map(matches.map(m=>[JSON.stringify([m.id,m.playerId]),m])),groups=new Map();
  function combinations(ids,n,start=0,prefix=[],out=[]){if(prefix.length===n){out.push(prefix);return out;}for(let i=start;i<=ids.length-(n-prefix.length);i++)combinations(ids,n,i+1,[...prefix,ids[i]],out);return out;}
  for(const party of parties){
    const ids=[...new Set(party.playerIds)].sort(),members=ids.map(id=>rows.get(JSON.stringify([party.matchId,id])));
    if(members.some(m=>!m)||!members.length||typeof members[0].win!=='boolean'||members.some(m=>m.win!==members[0].win))continue;
    for(const combo of size==='exact'?[ids]:combinations(ids,Number(size))){
      const key=JSON.stringify(combo);if(!groups.has(key))groups.set(key,{playerIds:combo,games:new Map()});
      groups.get(key).games.set(party.matchId,members[0].win);
    }
  }
  return [...groups.values()].map(g=>{const played=g.games.size,wins=[...g.games.values()].filter(Boolean).length;return{playerIds:g.playerIds,matchIds:[...g.games.keys()],played,wins,losses:played-wins,rate:wins/played};}).filter(g=>g.played>=minGames).sort((a,b)=>b.rate-a.rate||b.played-a.played||a.playerIds.join().localeCompare(b.playerIds.join()));
}

export function recordedSquads(players,matches){
  const members=new Map(players.map(p=>[p.id,p])),byName=new Map(players.filter(p=>p.gameId).map(p=>[p.gameId.toLowerCase(),p]));
  const records=new Map(matches.filter(m=>members.has(m.playerId)).map(m=>[JSON.stringify([m.id,m.playerId]),m]));
  const games=new Map();for(const m of matches)if(!games.has(m.id)||!games.get(m.id).context?.roster)games.set(m.id,m);
  for(const base of games.values())for(const p of base.context?.roster??[]){
    const member=p.gameId?byName.get(p.gameId.toLowerCase()):null;if(!member||member.demo!==(base.source==='demo'))continue;
    const key=JSON.stringify([base.id,member.id]);if(!records.has(key))records.set(key,{...base,...p,id:base.id,playerId:member.id,context:base.context});
  }
  const groups=new Map();
  for(const m of records.values()){
    if(typeof m.win!=='boolean')continue;
    const key=JSON.stringify([m.id,m.win]);if(!groups.has(key))groups.set(key,{matchId:m.id,playerIds:[]});
    groups.get(key).playerIds.push(m.playerId);
  }
  return {records:[...records.values()],parties:[...groups.values()].filter(p=>p.playerIds.length>=2).map(p=>({...p,playerIds:[...new Set(p.playerIds)].sort()}))};
}

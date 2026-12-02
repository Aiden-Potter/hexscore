import {fail} from './domain.mjs';
import {reviewTargetIndex} from '../public/review-targets.js';

export const RECENT_GAME_LIMIT=200;

// Retention counts games, not individual participant records. Any member's
// bookmark protects the entire game, including all of its reviews.
export function retainMatchLibrary(state){
  const games=new Map();
  for(const m of state.matches)if(m.source!=='demo')games.set(m.id,Math.max(games.get(m.id)??0,m.startedAt));
  state.favorites=(state.favorites??[]).filter(f=>games.has(f.matchId));
  const saved=new Set(state.favorites.map(f=>f.matchId));
  const recent=[...games].filter(([id])=>!saved.has(id)).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,RECENT_GAME_LIMIT);
  const keep=new Set([...saved,...recent.map(([id])=>id)]);
  const removed=[...games.keys()].filter(id=>!keep.has(id));
  state.matches=state.matches.filter(m=>m.source==='demo'||keep.has(m.id));
  const keys=reviewTargetIndex(state);
  state.reviews=state.reviews.filter(r=>keys.has(JSON.stringify([r.matchId,r.playerId])));
  state.parties=(state.parties??[]).filter(p=>keep.has(p.matchId));
  return removed.length;
}

export function setFavorite(state,matchId,userId,favorite){
  if(typeof favorite!=='boolean')fail('收藏状态不正确');
  if(!state.matches.some(m=>m.id===matchId&&m.source!=='demo'))fail('找不到这场真实对局',404);
  state.favorites??=[];
  const existing=state.favorites.find(f=>f.matchId===matchId&&f.userId===userId);
  if(favorite&&!existing)state.favorites.push({matchId,userId,createdAt:Date.now()});
  if(!favorite)state.favorites=state.favorites.filter(f=>f!==existing);
  return {favorite};
}

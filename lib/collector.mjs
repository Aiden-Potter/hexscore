import path from 'node:path';
import {readFile, writeFile, rename} from 'node:fs/promises';
import {fail} from './domain.mjs';
import {normalizeBattles, SourceError} from './providers/wegame.mjs';

const PAUSE = new Set(['needs_login','needs_verification','contract_changed']);
export async function openCollector({store, directory, source, intervalSeconds = 0, champions = {}, queueIds = [2400], now = Date.now}) {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds !== 0 && (intervalSeconds < 300 || intervalSeconds > 86400)) throw Error('采集周期必须为 0（手动）或 300–86400 秒');
  const filename = path.join(directory,'collector.json');
  let state = {version:1,phase:'idle',paused:false,nextRunAt:0,lastRunAt:0,lastSuccessAt:0,failures:0,results:[],message:''};
  try {
    const saved = JSON.parse(await readFile(filename,'utf8'));
    if (saved.version !== 1 || !Array.isArray(saved.results) || !Number.isFinite(saved.nextRunAt)) throw Error('Invalid collector state');
    state = {...state,...saved};
    if (state.phase === 'running') { state.phase = 'idle'; state.message = '服务重启，等待下一次采集'; }
  } catch (e) { if (e.code !== 'ENOENT') throw Error('collector.json 无法读取，原文件已保留，请检查采集状态文件'); }
  let active = null, stopped = false, timer = null, saveQueue = Promise.resolve();
  function save() {
    const snapshot = JSON.stringify(state,null,2);
    const work = saveQueue.then(async () => {
      await writeFile(filename+'.tmp',snapshot,{mode:0o600}); await rename(filename+'.tmp',filename);
    });
    saveQueue = work.catch(() => {}); return work;
  }
  function status() {
    return {...structuredClone(state),busy:!!active,configured:source.configured,intervalSeconds,
      automatic:!!intervalSeconds,queueIds,boundPlayers:store.read().players.filter(p=>!p.demo&&p.wegame).length};
  }
  function ready() {
    if (!source.configured) fail('请先由管理员配置 WeGame 凭据文件，详见采集文档',409);
    if (state.paused) fail(state.message || '采集已暂停，请管理员恢复',409);
    if (state.phase === 'rate_limited' && now() < state.nextRunAt) fail('WeGame 限流冷却中，尚不能恢复请求',429);
    if (stopped) fail('采集器正在关闭',503);
  }
  async function recordError(e) {
    state.phase = e instanceof SourceError ? e.code : 'storage_error';
    state.message = e instanceof SourceError ? e.message : '保存采集结果失败，请检查磁盘和数据格式';
    state.paused = PAUSE.has(state.phase) || state.phase === 'storage_error';
    state.failures++;
    state.nextRunAt = state.paused ? 0 : Math.max(e.retryAt || 0, now() + Math.min(21600000, Math.max(intervalSeconds * 1000,60000) * 2 ** Math.min(state.failures - 1,5)));
    await save();
  }
  async function inspect(fn) {
    ready(); if (active) fail('采集任务正在运行，请稍后再配置角色',409);
    const work = Promise.resolve().then(fn);
    active = work;
    try { return await work; }
    catch (e) { if (e instanceof SourceError) await recordError(e); throw e; }
    finally { active = null; }
  }
  function run(playerId) {
    if (active) fail('已有采集任务正在运行',409);
    ready();
    const targets = store.read().players.filter(p=>!p.demo&&p.wegame&&(!playerId||p.id===playerId));
    if (!targets.length) fail('请先在数据源页面查找并绑定真实车队角色',409);
    state.phase = 'running'; state.message = '正在从 WeGame 采集战绩'; state.lastRunAt = now(); state.results = [];
    const work = Promise.resolve().then(async () => {
      try {
        await save();
        let failed = false;
        for (const player of targets) {
          if (stopped) break;
          try {
            const known = new Set(store.read().matches.filter(m=>m.playerId===player.id&&m.source==='wegame').map(m=>m.id));
            const collected = new Map(); let scanned = 0, truncated = false;
            for (let page=0;page<5;page++) {
              if (stopped) throw new SourceError('network_error','服务停止，本次未完成的角色留待下次采集');
              const rows = await source.history(player.wegame,page*20,20); scanned += rows.length;
              const matches = normalizeBattles(rows,player,champions,queueIds);
              for (const m of matches) collected.set(m.id,m);
              if (rows.length < 20 || matches.length && matches.every(m=>known.has(m.id))) break;
              if (page === 4) truncated = true;
            }
            const count = await store.mutate(s => {
              const current = s.players.find(p=>p.id===player.id&&!p.demo);
              if (!current || JSON.stringify(current.wegame)!==JSON.stringify(player.wegame)) fail('采集期间角色绑定已改变');
              let added = 0;
              for (const m of collected.values()) {
                const i = s.matches.findIndex(old=>old.id===m.id&&old.playerId===m.playerId);
                if (i < 0) {s.matches.push(m);added++;} else s.matches[i] = m;
              }
              current.refreshedAt = now(); return added;
            });
            state.results.push({playerId:player.id,name:player.nickname,added:count,count:collected.size,scanned,truncated});
          } catch (e) {
            state.results.push({playerId:player.id,name:player.nickname,error:e instanceof SourceError?e.message:'本角色结果未保存',code:e instanceof SourceError?e.code:'storage_error'});
            if (e.code === 'private_history') { failed = true; continue; }
            throw e;
          }
        }
        state.phase = failed ? 'partial' : 'idle'; state.message = failed ? '部分角色限制了战绩访问，其余结果已保存' : '本轮采集完成';
        state.failures = 0;
        if (!failed && !stopped) state.lastSuccessAt = now();
        state.nextRunAt = intervalSeconds ? now()+intervalSeconds*1000 : 0;
        await save();
      } catch (e) { await recordError(e); }
      finally { active = null; }
      return status();
    });
    active = work; return work;
  }
  async function resume() {
    if (active) fail('请等待当前采集结束',409);
    if (state.phase === 'rate_limited' && now()<state.nextRunAt) fail('限流冷却尚未结束，请稍后恢复',429);
    state.paused=false;state.phase='idle';state.message='已恢复，等待采集';state.nextRunAt=now();state.failures=0;await save();
  }
  function start() {
    if (timer || !intervalSeconds || !source.configured) return;
    timer=setInterval(()=>{
      if (!active&&!stopped&&!state.paused&&now()>=state.nextRunAt&&status().boundPlayers) {
        try { run().catch(()=>{}); } catch { /* state and HTTP actions expose errors */ }
      }
    },5000);timer.unref();
  }
  return {status,run,inspect,resume,start,async pause(){
    if(active)fail('请等待当前采集结束',409);state.paused=true;state.phase='paused';state.message='管理员暂停了采集';state.nextRunAt=0;await save();
  },async stop(){stopped=true;clearInterval(timer);if(active)await active.catch(()=>{});await saveQueue;}};
}

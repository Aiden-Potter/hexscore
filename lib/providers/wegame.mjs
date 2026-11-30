import {readFile} from 'node:fs/promises';
import {text, number, validateWeGameBinding} from '../domain.mjs';

// Interface facts are documented in docs/COLLECTOR.md. No Hexdata requests here.
const BASE = 'https://www.wegame.com.cn/api/v1/wegame.pallas.game.LolBattle/';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const METHODS = new Set(['SearchPlayer', 'GetSummonerInfo', 'GetBattleList']);
export class SourceError extends Error {
  constructor(code, message, retryAt = 0) {
    super(message); this.code = code; this.status = 502; this.retryAt = retryAt;
  }
}
function invalid() { throw new SourceError('contract_changed', 'WeGame 响应格式已变化，已停止采集，需维护接口适配'); }
export const binding = validateWeGameBinding;
export function retryTime(value, now = Date.now()) {
  const seconds = /^\d+$/.test(value ?? '') ? Number(value) : NaN;
  const date = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(value ?? '');
  return Number.isFinite(date) ? Math.max(now + 60000, date) : now + 15 * 60000;
}
export function createWeGame({cookieFile = '', request = fetch, minGapMs = 1200, now = Date.now, sleep = wait} = {}) {
  let queue = Promise.resolve(), nextRequest = 0, cooldown = 0;
  async function call(method, body) {
    if (!METHODS.has(method)) throw new Error('Unsupported WeGame operation');
    const operation = queue.then(async () => {
      if (now() < cooldown) throw new SourceError('rate_limited', 'WeGame 限流中，请等待冷却结束', cooldown);
      let cookie;
      try { cookie = (await readFile(cookieFile, 'utf8')).trim(); }
      catch { throw new SourceError('needs_login', '尚未配置可读取的 WeGame 登录凭据文件，请管理员按采集文档配置'); }
      if (!cookie || cookie.length > 16000 || /[\r\n\0]/.test(cookie) || !/^(?:[^;=\s]+=[^;]*)(?:;\s*[^;=\s]+=[^;]*)*;?$/.test(cookie)) {
        throw new SourceError('needs_login', 'WeGame 登录凭据文件应为单行 Cookie 请求头，不能是完整请求或 JSON');
      }
      await sleep(Math.max(0, nextRequest - now()));
      nextRequest = now() + minGapMs;
      let response;
      try {
        response = await request(BASE + method, {method:'POST', redirect:'error', signal:AbortSignal.timeout(15000),
          headers:{'Content-Type':'application/json','trpc-caller':'wegame.pallas.web.LolBattle',
            Referer:'https://www.wegame.com.cn/helper/lol/v2/index.html', Cookie:cookie}, body:JSON.stringify(body)});
      } catch { throw new SourceError('network_error', '连接 WeGame 失败或超时，将在下一轮重试'); }
      if (response.status === 429) {
        cooldown = retryTime(response.headers.get('retry-after'), now());
        await response.body?.cancel();
        throw new SourceError('rate_limited', 'WeGame 限流，已按 Retry-After 暂停请求', cooldown);
      }
      if ([401,403].includes(response.status)) {
        await response.body?.cancel();
        throw new SourceError(response.status === 401 ? 'needs_login' : 'needs_verification', 'WeGame 拒绝访问，请在官网检查登录与验证后再恢复');
      }
      if (!response.ok) { await response.body?.cancel(); throw new SourceError('network_error', `WeGame 暂不可用（HTTP ${response.status}）`); }
      let value;
      try {
        let size = 0; const chunks = [];
        for await (const chunk of response.body) {
          size += chunk.length; if (size > 2 * 1024 * 1024) invalid(); chunks.push(chunk);
        }
        value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch { invalid(); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
      if (value.result !== undefined) {
        const code = String(value.result?.error_code);
        if (code === '8000102') throw new SourceError('needs_login', 'WeGame 登录已过期，请更新凭据文件后恢复采集');
        if (['8000022','8000120'].includes(code)) throw new SourceError('needs_verification', 'WeGame 要求人机验证，请在官网完成验证后恢复采集');
        if (['8000009','8000021','WG_COMM_ERR_USER_CONFIG_LIMIT'].includes(code)) throw new SourceError('private_history', '该角色限制了战绩查询，未读取其战绩');
        if (code !== '0') throw new SourceError('contract_changed', 'WeGame 返回未适配的业务错误，已停止采集，请维护接口');
      }
      return value;
    });
    queue = operation.catch(() => {}); return operation;
  }
  const params = b => ({account_type:2,area:b.area,id:b.id,from_src:'lol_helper'});
  return {
    configured:!!cookieFile,
    async search(gameId) {
      const value = await call('SearchPlayer', {nickname:gameId,from_src:'lol_helper'});
      if (!Array.isArray(value.players) || value.players.length > 100) invalid();
      return value.players.map(p => {
        if (!p || typeof p.openid !== 'string' || !p.openid || p.openid.length > 200 || !Number.isInteger(p.area) || p.area < 1 || p.area > 100) invalid();
        return {id:p.openid,area:p.area,accountType:2};
      });
    },
    async profile(candidate) {
      const value = await call('GetSummonerInfo', params(candidate));
      if (typeof value.summoner?.name !== 'string' || !value.summoner.name.trim() || value.summoner.name.length > 160) invalid();
      return binding({...candidate,name:value.summoner.name});
    },
    async history(b, offset = 0, count = 20) {
      const value = await call('GetBattleList', {...params(b),offset,count});
      if (!Array.isArray(value.battles) || value.battles.length > count) invalid();
      return value.battles;
    }
  };
}

export function normalizeBattles(rows, player, champions = {}, queueIds = [2400]) {
  const b = binding(player.wegame);
  const matches = [];
  try {
    for (const row of rows) {
      if (!row || !Number.isInteger(row.game_queue_id)) invalid();
      // Only requested modes enter the rating feed; other modes still count toward page offsets.
      if (!queueIds.includes(row.game_queue_id)) continue;
      const rawTime = row.game_start_time;
      if (!(typeof rawTime === 'number' || typeof rawTime === 'string' && /^\d+$/.test(rawTime))) invalid();
      const startedAt = Number(rawTime);
      if (!Number.isSafeInteger(startedAt) || startedAt < 1e11 || startedAt > Date.now() + 300000) invalid();
      const id = text(row.game_id,'对局 ID',128);
      const championId = number(row.champion_id,'英雄 ID',99999);
      if (!Number.isInteger(championId)) invalid();
      for (const key of ['kills','deaths','assists']) if (!Number.isInteger(row[key])) invalid();
      if (!['Win','Fail','LeaverWin','LeaverFail','Unknown'].includes(row.win)) invalid();
      matches.push({id:`wegame:${b.area}:${id}`,playerId:player.id,startedAt,championId,
        champion:champions[championId] ?? `英雄 #${championId}`,source:'wegame',queueId:row.game_queue_id,
        kills:number(row.kills,'击杀'),deaths:number(row.deaths,'死亡'),assists:number(row.assists,'助攻'),
        durationSeconds:number(row.game_time_played,'时长',18000),
        win:row.win === 'Unknown' ? null : row.win.endsWith('Win'),sourceHexScore:null});
    }
  } catch (e) { if (e instanceof SourceError) throw e; invalid(); }
  return matches;
}

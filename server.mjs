import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {openStore} from './lib/store.mjs';
import {openAuth} from './lib/auth.mjs';
import {createWeGame} from './lib/providers/wegame.mjs';
import {openCollector} from './lib/collector.mjs';
import {openQueryQueue} from './lib/query-queue.mjs';
import {authorizedNode} from './lib/node-key.mjs';
import {SGP_REGIONS} from './lib/sgp-contract.mjs';
import {mergeClientUpload} from './lib/client-upload.mjs';
import {setFavorite} from './lib/match-library.mjs';
import {readLocalGames,uploadToServer} from './lib/local-client.mjs';
import {fail,text,gameId,number,upsertReview,mergeReport,validateBackup} from './lib/domain.mjs';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
const UPSTREAM='https://box.hexdata.com.cn';
const MAX_BODY=64*1024*1024;
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.json':'application/json; charset=utf-8'};
export async function createServer({dataDir=path.join(ROOT,'data'),upstreamFetch=fetch,publicOrigin='',inviteCode='',wegameCookieFile='',wegameFetch=fetch,collectorInterval=0,wegameMinGapMs=1200,nodeKeyFile='',sgpInterval=0,localReader=()=>readLocalGames({dataDir})}={}) {
  const external=publicOrigin?new URL(publicOrigin):null;
  if(external&&(external.protocol!=='https:'||external.pathname!=='/'||external.search||external.hash||external.username||external.password))throw new Error('HEXSCORE_PUBLIC_ORIGIN 必须是 HTTPS 根域名，例如 https://hex.example.com');
  if(external&&(inviteCode.length<16||inviteCode.startsWith('REPLACE_')))throw new Error('公网模式需要设置真实的至少 16 位 HEXSCORE_INVITE_CODE');
  const secure=external?'; Secure':'';
  const store=await openStore(dataDir);
  const auth=await openAuth(dataDir);
  const championData=JSON.parse(await readFile(path.join(ROOT,'lib','champions.json'),'utf8'));
  const wegame=createWeGame({cookieFile:wegameCookieFile,request:wegameFetch,minGapMs:wegameMinGapMs});
  const collector=await openCollector({store,directory:dataDir,source:wegame,intervalSeconds:collectorInterval,champions:championData.names});
  const queries=await openQueryQueue({store,directory:dataDir,configured:!!nodeKeyFile,intervalSeconds:sgpInterval,champions:championData.names});
  const candidates=new Map();
  const writeKey=randomBytes(32).toString('hex');
  const sessions=new Map(),attempts=new Map();
  let pulling=false,readingLocal=false;
  const localPreviews=new Map();
  async function remote(route,body,session,authenticated=true) {
    let response;
    try {response=await upstreamFetch(UPSTREAM+route,{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://hexdata.com.cn',...(authenticated&&session?.hexToken?{Authorization:`Bearer ${session.hexToken}`}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});}
    catch {fail('连接 Hexdata 失败或超时，请稍后重试',502);}
    let value;try{value=await response.json();}catch{fail('Hexdata 返回了非 JSON 数据，接口可能已变化',502);}
    if(!response.ok){if(response.status===401&&session)session.hexToken=null;fail(value?.error?.message??`Hexdata 请求失败（${response.status}）`,response.status===429?429:response.status===401?401:502);}
    return value;
  }
  const server=http.createServer(async(req,res)=>{
    const headers={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"};
    const send=(status,value,type='application/json; charset=utf-8',extra={})=>{res.writeHead(status,{...headers,'Content-Type':type,...extra});res.end(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value));};
    try{
      const host=req.headers.host??'';
      if(!/^(127\.0\.0\.1|localhost):\d+$/.test(host)&&host!==external?.host)fail('访问域名不被允许',403);
      const origin=host===external?.host?external.origin:`http://${host}`;
      if(req.headers.origin&&req.headers.origin!==origin)fail('不接受跨站请求',403);
      const url=new URL(req.url,origin);const route=url.pathname;
      const sid=(req.headers.cookie??'').split(';').map(s=>s.trim()).find(s=>s.startsWith('hexscore_session='))?.slice('hexscore_session='.length);
      const session=sessions.get(sid);
      if(session&&session.expires<Date.now())sessions.delete(sid);
      const currentSession=sessions.get(sid),user=auth.get(currentSession?.userId);
      if(route.startsWith('/api/')){
        if(req.method==='GET'&&route==='/api/health')return send(200,{app:'hexscore-local',status:'ok'});
        const nodeRoute=route.startsWith('/api/worker/');
        if(nodeRoute&&!(await authorizedNode(nodeKeyFile,req.headers.authorization)))fail('采集节点认证失败',401);
        let body={};
        if(req.method!=='GET'){
          if(!nodeRoute&&req.headers['x-hexscore-key']!==writeKey)fail('页面已过期，请刷新后重试',403);
          if(!req.headers['content-type']?.startsWith('application/json'))fail('请求需要 JSON 格式',415);
          let size=0;const chunks=[];
          for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)fail('文件不能超过 64 MB',413);chunks.push(chunk);}
          try{body=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}catch{fail('JSON 格式不正确');}
          if(!body||typeof body!=='object'||Array.isArray(body))fail('请求需要 JSON 对象');
        }
        if(nodeRoute){
          if(req.method!=='POST')fail('不支持此请求',405);
          if(route==='/api/worker/poll')return send(200,await queries.poll(body));
          if(route==='/api/worker/complete')return send(200,await queries.complete(body));
          if(route==='/api/worker/fail')return send(200,await queries.failure(body));
          return send(404,{error:'节点接口不存在'});
        }
        if(req.method==='GET'&&route==='/api/state'){
          const state=store.read();
          state.favorites=(state.favorites??[]).filter(f=>f.userId===user?.id);
          if(!user){state.haidouEstimates=[];delete state.uploadOwner;const ids=new Set(state.players.filter(p=>p.demo).map(p=>p.id));state.players=state.players.filter(p=>p.demo);state.matches=state.matches.filter(m=>ids.has(m.playerId));const demoGames=new Set(state.matches.map(m=>m.id));state.reviews=state.reviews.filter(r=>demoGames.has(r.matchId)&&r.authorId.startsWith('sample-author-'));state.parties=[];}
          return send(200,{...state,profile:user??{id:'guest',name:'访客'},user,hasAccounts:auth.count()>0,requiresInvite:!!inviteCode,hosted:!!external,writeKey,connected:!!currentSession?.hexToken,collector:user?collector.status():undefined,queries:user?queries.status():undefined,sgpRegions:user?Object.keys(SGP_REGIONS):undefined});
        }
        if(req.method==='POST'&&(route==='/api/auth/login'||route==='/api/auth/register')){
          const key=req.socket.remoteAddress??'local';const recent=(attempts.get(key)??[]).filter(t=>Date.now()-t<60000);if(recent.length>=15)fail('尝试过于频繁，请一分钟后重试',429);recent.push(Date.now());attempts.set(key,recent);
          if(route.endsWith('register')&&inviteCode&&body.inviteCode!==inviteCode)fail('邀请码不正确，请联系车队管理员',403);
          const account=route.endsWith('register')?await auth.register(body):await auth.login(body);
          for(const [id,s]of sessions)if(s.expires<Date.now())sessions.delete(id);
          if(sid)sessions.delete(sid);const token=randomBytes(32).toString('hex');sessions.set(token,{userId:account.id,expires:Date.now()+86400000,hexToken:null});
          return send(200,{ok:true,user:account},undefined,{'Set-Cookie':`hexscore_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${secure}`});
        }
        if(req.method==='POST'&&route==='/api/auth/logout'){sessions.delete(sid);return send(200,{ok:true},undefined,{'Set-Cookie':`hexscore_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`});}
        if(!user)fail('请先登录自己的账号',401);
        if(req.method==='POST'&&route==='/api/parties'){
          const matchId=text(body.matchId,'对局 ID',240),ids=body.playerIds;
          if(!Array.isArray(ids)||ids.length<2||ids.length>5||new Set(ids).size!==ids.length)fail('请选择 2–5 位本局组队成员');
          await store.mutate(s=>{
            const rows=ids.map(id=>s.matches.find(m=>m.id===matchId&&m.playerId===id&&m.source!=='demo'));
            if(rows.some(m=>!m)||rows.some(m=>m.win!==rows[0].win))fail('请选择本局同一方的成员');
            s.parties=(s.parties??[]).filter(p=>p.matchId!==matchId||!p.playerIds.some(id=>ids.includes(id)));
            s.parties.push({matchId,playerIds:[...ids].sort(),recordedAt:Date.now()});
          });return send(200,{ok:true});
        }
        if(req.method==='POST'&&route==='/api/favorites'){
          const result=await store.mutate(s=>setFavorite(s,text(body.matchId,'对局 ID',240),user.id,body.favorite));
          return send(200,{ok:true,...result});
        }
        if(req.method==='POST'&&route==='/api/client-upload'){
          const result=await store.mutate(s=>mergeClientUpload(s,body,championData.names));
          return send(200,{ok:true,...result});
        }
        if(route.startsWith('/api/local/')){
          if(external||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))fail('请在游戏电脑打开本地版上传',403);
          if(req.method!=='POST')fail('不支持此请求',405);
          if(route==='/api/local/preview'){
            if(readingLocal)fail('正在读取，请稍候',409);
            readingLocal=true;
            try{
              localPreviews.delete(user.id);
              const payload=await localReader(),token=randomUUID();
              localPreviews.set(user.id,{payload,token,expires:Date.now()+600000});
              return send(200,{ok:true,token,owner:payload.owner,games:payload.games.map(g=>({gameId:g.gameId,startedAt:g.startedAt,players:g.participants.map(p=>p.gameId),participants:g.participants.map(p=>({puuid:p.puuid,gameId:p.gameId}))}))});
            }finally{readingLocal=false;}
          }
          if(route==='/api/local/upload'){
            const preview=localPreviews.get(user.id);
            if(!preview||preview.token!==body.token||preview.expires<Date.now())fail('预览已过期，请重新读取对局');
            if(!Array.isArray(body.gameIds)||!body.gameIds.length||body.gameIds.some(id=>!preview.payload.games.some(g=>g.gameId===id)))fail('请选择预览中的对局');
            const payload={...preview.payload,games:preview.payload.games.filter(g=>body.gameIds.includes(g.gameId)).map(g=>{
              const selected=body.squads?.[String(g.gameId)];
              if(selected!==undefined&&(!Array.isArray(selected)||selected.some(id=>!g.participants.some(p=>p.puuid===id))))fail('组队成员必须来自本局同队玩家');
              const wanted=selected??body.playerPuuids;
              return {...g,partyConfirmed:Array.isArray(selected),participants:g.participants.filter(p=>p.puuid===preview.payload.owner.puuid||!Array.isArray(wanted)||wanted.includes(p.puuid))};
            })};
            const result=body.target?await uploadToServer(body.target,{username:body.username,password:body.password},payload):await store.mutate(s=>mergeClientUpload(s,payload,championData.names));
            return send(200,{ok:true,...result});
          }
          return send(404,{error:'上传接口不存在'});
        }
        if(route.startsWith('/api/sgp/')){
          if(user.role!=='admin')fail('仅管理员可以配置和运行采集节点',403);
          if(req.method!=='POST')fail('不支持此请求',405);
          if(route==='/api/sgp/run')return send(202,{ok:true,jobs:await queries.enqueue(body.playerId)});
          if(route==='/api/sgp/verify')return send(202,{ok:true,jobId:await queries.verify(body.playerId,{region:body.region,puuid:body.puuid})});
          if(route==='/api/sgp/bind'){await queries.bind(body.jobId);return send(200,{ok:true});}
          if(route==='/api/sgp/pause'){await queries.pause();return send(200,{ok:true});}
          if(route==='/api/sgp/resume'){await queries.resume();return send(200,{ok:true});}
          return send(404,{error:'SGP 接口不存在'});
        }
        if(route.startsWith('/api/collector/')){
          if(user.role!=='admin')fail('仅管理员可以配置和运行采集器',403);
          if(req.method!=='POST')fail('不支持此请求',405);
          if(route==='/api/collector/run'){
            collector.run(body.playerId).catch(()=>{});return send(202,{ok:true,status:collector.status()});
          }
          if(route==='/api/collector/resume'){await collector.resume();return send(200,{ok:true});}
          if(route==='/api/collector/pause'){await collector.pause();return send(200,{ok:true});}
          if(route==='/api/collector/search'){
            const p=store.read().players.find(p=>p.id===body.playerId&&!p.demo);if(!p)fail('请选择真实车队成员');
            for(const [key,c]of candidates)if(c.expires<Date.now()||c.playerId===p.id)candidates.delete(key);
            if(candidates.size>500)fail('待确认角色过多，请稍后再查询',429);
            const found=await collector.inspect(async()=>{
              const list=await wegame.search(p.gameId),rows=[];
              // Return all region choices without making a profile request for every search hit.
              for(const c of list){const token=randomUUID();candidates.set(token,{...c,playerId:p.id,userId:user.id,expires:Date.now()+600000});rows.push({token,area:c.area});}
              return rows;
            });return send(200,{ok:true,candidates:found});
          }
          if(route==='/api/collector/preview'){
            const c=candidates.get(body.token);if(!c||c.expires<Date.now()||c.userId!==user.id)fail('候选角色已过期，请重新查询');
            const profile=await collector.inspect(()=>wegame.profile(c));c.profile=profile;return send(200,{ok:true,profile:{name:profile.name,area:profile.area},token:body.token});
          }
          if(route==='/api/collector/bind'){
            const c=candidates.get(body.token);if(!c?.profile||c.expires<Date.now()||c.userId!==user.id)fail('请先查询并确认角色资料');
            await store.mutate(s=>{
              const p=s.players.find(p=>p.id===c.playerId&&!p.demo);if(!p)fail('车队成员已不存在');
              if(s.players.some(other=>other.id!==p.id&&other.wegame?.id===c.id&&other.wegame?.area===c.area))fail('该角色已绑定其他车队成员');
              if(p.wegame&&(p.wegame.id!==c.id||p.wegame.area!==c.area)&&s.matches.some(m=>m.playerId===p.id&&m.source==='wegame'))fail('已有该绑定的战绩，不能直接换成另一角色，请添加新队友');
              p.wegame=c.profile;
            });candidates.delete(body.token);return send(200,{ok:true});
          }
          return send(404,{error:'采集接口不存在'});
        }
        if(req.method==='GET'&&route==='/api/backup'){
          if(user.role!=='admin')fail('仅管理员可以导出车队备份',403);
          return send(200,store.read(),'application/json; charset=utf-8',{'Content-Disposition':'attachment; filename="hexscore-backup.json"'});
        }
        if(req.method==='POST'&&route==='/api/profile'){
          const account=await auth.rename(user.id,body.name);
          await store.mutate(s=>{for(const r of s.reviews)if(r.authorId===account.id)r.author=account.name;});return send(200,{ok:true});
        }
        if(req.method==='POST'&&route==='/api/players'){
          const id=gameId(body.gameId),nickname=text(body.nickname||id.split('#')[0],'备注',32);
          await store.mutate(s=>{if(s.players.filter(p=>!p.demo).length>=50)fail('本地车队最多添加 50 人');if(s.players.some(p=>!p.demo&&p.gameId.toLocaleLowerCase()===id.toLocaleLowerCase()))fail('这位朋友已经在车队里了');s.players.push({id:randomUUID(),gameId:id,nickname,region:text(body.region||'待查询','大区',32),demo:false,estimate:null});});return send(201,{ok:true});
        }
        if(req.method==='DELETE'&&route.startsWith('/api/players/')){
          if(user.role!=='admin')fail('仅管理员可以移除队友及其战绩',403);
          const id=decodeURIComponent(route.slice('/api/players/'.length));
          await store.mutate(s=>{if(!s.players.some(p=>p.id===id&&!p.demo))fail('找不到真实车队成员',404);s.players=s.players.filter(p=>p.id!==id);s.matches=s.matches.filter(m=>m.playerId!==id);s.reviews=s.reviews.filter(r=>r.playerId!==id);s.parties=(s.parties??[]).map(p=>({...p,playerIds:p.playerIds.filter(x=>x!==id)})).filter(p=>p.playerIds.length>=2);s.favorites=(s.favorites??[]).filter(f=>s.matches.some(m=>m.id===f.matchId));});return send(200,{ok:true});
        }
        if(req.method==='POST'&&route==='/api/reviews'){
          const review=await store.mutate(s=>upsertReview(s,body,user));return send(200,{ok:true,review});
        }
        if(req.method==='DELETE'&&route.startsWith('/api/reviews/')){
          const id=decodeURIComponent(route.slice('/api/reviews/'.length));
          await store.mutate(s=>{const r=s.reviews.find(r=>r.id===id);if(!r||r.authorId!==user.id)fail('只能删除自己的评价',403);s.reviews=s.reviews.filter(r=>r.id!==id);});return send(200,{ok:true});
        }
        if(req.method==='POST'&&route==='/api/manual'){
          await store.mutate(s=>{
            if(!s.players.some(p=>p.id===body.playerId&&!p.demo))fail('请选择真实车队成员');
            if(typeof body.win!=='boolean')fail('请选择胜负');
            const startedAt=number(body.startedAt,'对局时间',Date.now()+5*60000);if(startedAt<1e11)fail('对局时间不正确');
            for(const key of ['kills','deaths','assists'])if(!Number.isInteger(body[key]))fail('KDA 必须是整数');
            s.matches.push({id:`manual:${randomUUID()}`,playerId:body.playerId,champion:text(body.champion,'英雄',64),kills:number(body.kills,'击杀'),deaths:number(body.deaths,'死亡'),assists:number(body.assists,'助攻'),durationSeconds:number(body.durationSeconds,'时长',18000),win:body.win,startedAt,source:'manual'});
          });return send(201,{ok:true});
        }
        if(req.method==='POST'&&route==='/api/import-report'){
          const count=await store.mutate(s=>mergeReport(s,body.playerId,body.report));return send(200,{ok:true,count});
        }
        if(req.method==='POST'&&route==='/api/restore'){
          if(user.role!=='admin')fail('仅管理员可以恢复车队备份',403);
          const restored=validateBackup(body);await store.mutate(s=>Object.assign(s,restored));return send(200,{ok:true});
        }
        if(req.method==='POST'&&route==='/api/hexdata/login'){
          const identifier=text(body.identifier,'Hexdata 账号',200);
          if(typeof body.password!=='string'||!body.password.length||body.password.length>300)fail('密码格式不正确');
          const password=body.password;
          const result=await remote('/v1/auth/login',{identifier,password},currentSession,false);
          if(typeof result.sessionToken!=='string'||!result.sessionToken)fail('未收到有效登录会话，接口可能已变化',502);
          currentSession.hexToken=result.sessionToken;return send(200,{ok:true});
        }
        if(req.method==='POST'&&route==='/api/hexdata/logout'){currentSession.hexToken=null;return send(200,{ok:true});}
        if(req.method==='POST'&&route==='/api/hexdata/pull'){
          if(!currentSession.hexToken)fail('请先连接 Hexdata 账号',401);
          if(pulling)fail('已有查分任务进行中，请稍候',409);
          const targets=store.read().players.filter(p=>!p.demo&&(!body.playerId||p.id===body.playerId));
          if(!targets.length)fail('没有可查询的车队成员');
          pulling=true;const results=[];
          try{for(const p of targets){
            try{const report=await remote('/v1/public/match-report',{gameId:p.gameId,singlePageHistory:true},currentSession);const count=await store.mutate(s=>mergeReport(s,p.id,report));results.push({playerId:p.id,name:p.nickname,count});}
            catch(e){results.push({playerId:p.id,name:p.nickname,error:e.message});if(e.status===401||e.status===429)break;}
            if(targets.length>1)await new Promise(resolve=>setTimeout(resolve,1000));
          }}finally{pulling=false;}
          return send(200,{ok:results.every(r=>!r.error),results});
        }
        return send(404,{error:'接口不存在'});
      }
      if(req.method!=='GET')fail('不支持此请求',405);
      const staticPath=route==='/'?'index.html':route.slice(1);
      if(!/^(index\.html|game-catalog\.json|app\.js|scoring\.js|review-targets\.js|squad-stats\.js|haidou\.js|hexbox-score\.js|style\.css|assets\/[A-Za-z0-9_-]+\.(png|jpg|svg))$/.test(staticPath))fail('页面不存在',404);
      try{const content=await readFile(path.join(ROOT,'public',staticPath));send(200,content,mime[path.extname(staticPath)]??'application/octet-stream');}catch(e){if(e.code==='ENOENT')fail('资源不存在',404);throw e;}
    }catch(e){send(e.status??500,{error:e.status?e.message:'本地保存失败，请检查磁盘空间和文件权限'});}
  });
  server.on('listening',()=>{collector.start();queries.start();});
  server.on('close',()=>{collector.stop().catch(()=>{});queries.stop().catch(()=>{});});
  return {server,store,collector,queries};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.HEXSCORE_PORT||4878);
  const {server,collector,queries}=await createServer({dataDir:process.env.HEXSCORE_DATA_DIR||path.join(ROOT,'data'),publicOrigin:process.env.HEXSCORE_PUBLIC_ORIGIN||'',inviteCode:process.env.HEXSCORE_INVITE_CODE||'',wegameCookieFile:process.env.HEXSCORE_WEGAME_COOKIE_FILE||'',collectorInterval:Number(process.env.HEXSCORE_COLLECT_INTERVAL_SECONDS||'0'),nodeKeyFile:process.env.HEXSCORE_NODE_KEY_FILE||'',sgpInterval:Number(process.env.HEXSCORE_SGP_INTERVAL_SECONDS||'0')});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await Promise.all([collector.stop(),queries.stop()]);server.close();});
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`端口 ${port} 已占用。请打开已运行的应用，或设置 HEXSCORE_PORT 使用其他端口。`:e.message);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>console.log(`海克斯局后评分\nLocal: http://127.0.0.1:${port}\n数据目录: ${process.env.HEXSCORE_DATA_DIR||path.join(ROOT,'data')}`));
}

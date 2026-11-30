import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createSgp} from './lib/providers/sgp.mjs';
import {normalizeSgp,SgpError} from './lib/sgp-contract.mjs';
import {readNodeKey} from './lib/node-key.mjs';

// Send only the requested player's fields, not unrelated participants' raw data.
function project(rows,job){
  return normalizeSgp(rows,{id:job.playerId,sgp:job.binding}).map(m=>({metadata:{match_id:m.id.slice(4)},json:{gameId:Number(m.id.split('_').at(-1)),platformId:job.binding.region,queueId:m.queueId,gameStartTimestamp:m.startedAt,gameDuration:m.durationSeconds,participants:[{puuid:job.binding.puuid,championId:m.championId,kills:m.kills,deaths:m.deaths,assists:m.assists,win:m.win}]}}));
}
export function createWorker({serverUrl='http://127.0.0.1:4878',keyFile,workerId='hk-linux-1',source,request=fetch}){
  const base=new URL(serverUrl);
  if(base.pathname!=='/'||base.search||base.hash||base.username||base.password||base.protocol!=='https:'&&!(base.protocol==='http:'&&['127.0.0.1','localhost'].includes(base.hostname)))throw Error('节点仅连接 HTTPS 根域名或本机 HTTP 回环地址');
  if(!/^[-a-zA-Z0-9_]{1,64}$/.test(workerId))throw Error('节点名称格式不正确');
  async function call(route,body){
    const key=await readNodeKey(keyFile);
    const response=await request(base.origin+'/api/worker/'+route,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify({...body,workerId}),signal:AbortSignal.timeout(15000)});
    if(!response.ok){await response.body?.cancel();throw Error(`任务服务返回 HTTP ${response.status}`);}
    return response.json();
  }
  return {async runOnce(){
    const {job}=await call('poll',{});if(!job)return {state:'idle'};
    const lease={jobId:job.id,lease:job.lease};let result;
    try{
      if(job.kind==='verify')result={profile:await source.profile(job.binding)};
      else{
        const rows=[];let scanned=0,truncated=false;
        for(let offset=0;offset<100;offset+=20){
          const page=await source.history(job.binding,offset,20);scanned+=page.length;rows.push(...project(page,job));
          if(page.length<20)break;if(offset===80)truncated=true;
        }
        result={rows,scanned,truncated};
      }
    }catch(e){
      const code=e instanceof SgpError?e.code:'contract_changed';
      await call('fail',{...lease,code,retryAt:e instanceof SgpError?e.retryAt:0});return {state:code};
    }
    // A lost completion response is retried after lease expiry; results are upserted.
    await call('complete',{...lease,...result});return {state:'done'};
  }};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const worker=createWorker({serverUrl:process.env.HEXSCORE_SERVER_URL||'http://127.0.0.1:4878',keyFile:process.env.HEXSCORE_NODE_KEY_FILE,workerId:process.env.HEXSCORE_WORKER_ID||'hk-linux-1',source:createSgp({credentialFile:process.env.HEXSCORE_SGP_CREDENTIAL_FILE})});
  const shutdown=new AbortController();for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>shutdown.abort());
  console.log('SGP 采集节点已启动；真实数据取决于管理员配置的有效令牌。');
  let previous='';
  while(!shutdown.signal.aborted){
    let state;
    try{state=(await worker.runOnce()).state;}catch{state='任务服务不可达或节点密钥无效，请检查配置';}
    if(state!==previous){console.log(new Date().toISOString(),state);previous=state;}
    await delay(state==='done'?1200:10000,undefined,{signal:shutdown.signal}).catch(()=>{});
  }
}

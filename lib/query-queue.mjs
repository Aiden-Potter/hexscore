import path from 'node:path';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fail} from './domain.mjs';
import {SGP_ERRORS,sgpBinding,sameIdentity,normalizeSgp} from './sgp-contract.mjs';

const active=j=>['queued','leased'].includes(j.state);
const PAUSE=new Set(['needs_login','access_denied','contract_changed','storage_error']);
const LEASE_MS=180000;
export async function openQueryQueue({store,directory,configured=false,intervalSeconds=0,champions={},now=Date.now}){
  if(!Number.isInteger(intervalSeconds)||intervalSeconds!==0&&(intervalSeconds<300||intervalSeconds>86400))throw Error('SGP 采集周期必须是 0 或 300–86400 秒');
  const file=path.join(directory,'queries.json');
  let state={version:1,paused:false,phase:'idle',nextRunAt:0,cooldown:0,worker:null,jobs:[]};
  try{
    const saved=JSON.parse(await readFile(file,'utf8'));
    if(saved.version!==1||typeof saved.paused!=='boolean'||!Number.isFinite(saved.nextRunAt)||!Number.isFinite(saved.cooldown)||!Array.isArray(saved.jobs)||saved.jobs.length>200)throw Error();
    const ids=new Set();
    for(const j of saved.jobs){
      if(!j.id||ids.has(j.id)||!['history','verify'].includes(j.kind)||!['queued','leased','done','failed'].includes(j.state)||typeof j.playerId!=='string'||!Number.isInteger(j.attempts))throw Error();
      sgpBinding(j.binding);ids.add(j.id);
    }
    state=saved;
  }catch(e){if(e.code!=='ENOENT')throw Error('queries.json 无法读取，原文件已保留，请检查任务队列');}
  let tail=Promise.resolve(),timer,stopped=false;
  function mutate(fn){
    const work=tail.then(async()=>{
      const next=structuredClone(state),result=await fn(next);
      next.jobs=[...next.jobs.filter(active),...next.jobs.filter(j=>!active(j)).slice(-100)].sort((a,b)=>a.createdAt-b.createdAt);
      await writeFile(file+'.tmp',JSON.stringify(next,null,2),{mode:0o600});await rename(file+'.tmp',file);state=next;return result;
    });tail=work.catch(()=>{});return work;
  }
  function status(){
    return {configured,paused:state.paused,phase:state.phase,cooldown:state.cooldown,nextRunAt:state.nextRunAt,intervalSeconds,
      worker:state.worker?{...state.worker,online:now()-state.worker.lastSeenAt<45000||state.jobs.some(j=>j.state==='leased'&&j.workerId===state.worker.id&&j.leaseUntil>now())}:null,
      boundPlayers:store.read().players.filter(p=>!p.demo&&p.sgp).length,
      pending:state.jobs.filter(active).length,
      jobs:state.jobs.slice(-30).map(({id,kind,playerId,name,state,createdAt,finishedAt,error,result})=>({id,kind,playerId,name,state,createdAt,finishedAt,error,result}))};
  }
  function ready(s){if(!configured)fail('管理员尚未配置采集节点密钥',409);if(stopped)fail('任务服务正在关闭',503);if(s.paused)fail(SGP_ERRORS[s.phase]||'采集已暂停',409);if(now()<s.cooldown)fail('数据源限流冷却中',429);}
  function add(s,p,kind,binding){
    const existing=s.jobs.find(j=>active(j)&&j.playerId===p.id&&j.kind===kind);
    if(existing){if(kind==='verify'&&!sameIdentity(existing.binding,binding))fail('该队友有角色核对任务未结束，请稍后重试',409);return existing.id;}
    if(s.jobs.filter(active).length>=100)fail('查询队列已满，请等待当前任务结束',429);
    const id=randomUUID();s.jobs.push({id,kind,playerId:p.id,gameId:p.gameId,name:p.nickname,binding:sgpBinding(binding),state:'queued',attempts:0,createdAt:now(),availableAt:now()});return id;
  }
  function enqueue(playerId){return mutate(s=>{
    ready(s);const targets=store.read().players.filter(p=>!p.demo&&p.sgp&&(!playerId||p.id===playerId));
    if(!targets.length)fail('请先核对并绑定真实队友的 SGP 角色',409);
    const ids=targets.map(p=>add(s,p,'history',p.sgp));s.nextRunAt=intervalSeconds?now()+intervalSeconds*1000:0;return ids;
  });}
  function checkLease(s,input){
    const j=s.jobs.find(j=>j.id===input.jobId);
    if(!j||j.workerId!==input.workerId||j.lease!==input.lease||typeof input.lease!=='string')fail('任务租约不匹配',409);
    if(j.state==='done')return j;
    if(j.state!=='leased'||j.leaseUntil<=now())fail('任务租约已过期，不能提交',409);
    return j;
  }
  return {status,enqueue,
    verify(playerId,binding){return mutate(s=>{ready(s);const p=store.read().players.find(p=>p.id===playerId&&!p.demo);if(!p)fail('请选择真实队友');return add(s,p,'verify',binding);});},
    bind(jobId){return mutate(async s=>{
      const j=s.jobs.find(j=>j.id===jobId&&j.kind==='verify'&&j.state==='done');
      if(!j?.result?.profile||now()-j.finishedAt>600000)fail('请重新核对角色，核对结果有效期为 10 分钟');
      const binding=sgpBinding(j.result.profile);
      await store.mutate(db=>{
        const p=db.players.find(p=>p.id===j.playerId&&!p.demo&&p.gameId===j.gameId);if(!p)fail('队友资料已改变，请重新核对');
        if(db.players.some(other=>other.id!==p.id&&sameIdentity(other.sgp,binding)))fail('该角色已绑定另一位队友');
        if(p.sgp&&!sameIdentity(p.sgp,binding)&&db.matches.some(m=>m.playerId===p.id&&m.source==='sgp'))fail('已有原角色的战绩，请添加新队友以免混合数据');
        p.sgp=binding;p.region=binding.region;
      });
    });},
    poll(input){return mutate(s=>{
      if(typeof input.workerId!=='string'||!/^[-a-zA-Z0-9_]{1,64}$/.test(input.workerId))fail('节点名称不正确');
      s.worker={id:input.workerId,lastSeenAt:now()};
      // Survive process restarts: expired leases return to the same durable queue.
      for(const j of s.jobs.filter(j=>j.state==='leased'&&j.leaseUntil<=now())){
        j.state=j.attempts>=3?'failed':'queued';j.availableAt=now();j.error=SGP_ERRORS.lease_expired;delete j.lease;delete j.workerId;
        if(j.state==='failed')j.finishedAt=now();
      }
      if(stopped||s.paused||now()<s.cooldown)return {job:null};
      const db=store.read();
      for(const j of s.jobs.filter(j=>j.state==='queued')){
        const p=db.players.find(p=>p.id===j.playerId&&!p.demo&&p.gameId===j.gameId);
        if(!p||j.kind==='history'&&!sameIdentity(p.sgp,j.binding)){j.state='failed';j.error='队友已移除或绑定改变';j.finishedAt=now();}
      }
      // One upstream request stream for the small roster, even if two workers poll.
      if(s.jobs.some(j=>j.state==='leased'))return {job:null};
      const j=s.jobs.find(j=>j.state==='queued'&&j.availableAt<=now());if(!j)return {job:null};
      j.state='leased';j.attempts++;j.workerId=input.workerId;j.lease=randomUUID();j.leaseUntil=now()+LEASE_MS;delete j.error;
      return {job:{id:j.id,kind:j.kind,playerId:j.playerId,gameId:j.gameId,binding:j.binding,lease:j.lease,leaseUntil:j.leaseUntil}};
    });},
    complete(input){return mutate(async s=>{
      const j=checkLease(s,input);if(j.state==='done')return {ok:true};
      if(j.kind==='verify'){
        const profile=sgpBinding(input.profile);
        if(!sameIdentity(profile,j.binding)||!profile.name&&!profile.nameUnavailable)fail('核对结果与查询角色不一致');
        j.result={profile};
      }else{
        if(!Number.isInteger(input.scanned)||input.scanned<0||input.scanned>100||!Array.isArray(input.rows)||input.rows.length>input.scanned||typeof input.truncated!=='boolean'||input.truncated&&input.scanned!==100)fail('采集分页结果不正确');
        const matches=normalizeSgp(input.rows,{id:j.playerId,sgp:j.binding},champions);
        const unique=[...new Map(matches.map(m=>[m.id,m])).values()];
        const added=await store.mutate(db=>{
          const p=db.players.find(p=>p.id===j.playerId&&!p.demo&&p.gameId===j.gameId);
          if(!p||!sameIdentity(p.sgp,j.binding))fail('采集期间角色绑定已改变');
          let added=0;
          for(const m of unique){const i=db.matches.findIndex(old=>old.playerId===m.playerId&&old.id===m.id);if(i<0){db.matches.push(m);added++;}else db.matches[i]=m;}
          p.refreshedAt=now();return added;
        });
        j.result={added,count:unique.length,scanned:input.scanned,truncated:input.truncated};
      }
      j.state='done';j.finishedAt=now();s.phase=s.paused?s.phase:'idle';return {ok:true};
    });},
    failure(input){return mutate(s=>{
      const j=checkLease(s,input);if(j.state==='done')return {ok:true};
      const code=Object.hasOwn(SGP_ERRORS,input.code)?input.code:'contract_changed';
      j.error=SGP_ERRORS[code];s.phase=code;
      if(code==='rate_limited')s.cooldown=Math.max(now()+60000,Number.isSafeInteger(input.retryAt)?input.retryAt:now()+900000);
      if(PAUSE.has(code)){s.paused=true;j.state='queued';j.attempts=0;j.availableAt=now();}
      else if(['network_error','rate_limited'].includes(code)&&j.attempts<3){j.state='queued';j.availableAt=Math.max(s.cooldown,now()+60000*2**(j.attempts-1));}
      else{j.state='failed';j.finishedAt=now();}
      delete j.lease;delete j.workerId;return {ok:true};
    });},
    pause(){return mutate(s=>{s.paused=true;s.phase='paused';});},
    resume(){return mutate(s=>{if(now()<s.cooldown)fail('限流冷却尚未结束',429);s.paused=false;s.phase='idle';s.nextRunAt=now();});},
    start(){if(timer||!configured||!intervalSeconds)return;timer=setInterval(()=>{
      if(!stopped&&!state.paused&&now()>=Math.max(state.nextRunAt,state.cooldown)&&status().boundPlayers)enqueue().catch(()=>{});
    },5000);timer.unref();},
    async stop(){stopped=true;clearInterval(timer);await tail;}
  };
}

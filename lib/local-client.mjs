import {participantDetails} from './match-details.mjs';
import {readdir,stat,readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {readClientFlags,localGet} from './league-client.mjs';
import {createSgp} from './providers/sgp.mjs';
import {fail} from './domain.mjs';
import {normalizeClientUpload} from './client-upload.mjs';

const execute=promisify(execFile);
async function clientLog(dataDir,clientDirectory){
  if(process.env.HEXSCORE_CLIENT_LOG)return process.env.HEXSCORE_CLIENT_LOG;
  let configuredDir=clientDirectory||process.env.HEXSCORE_CLIENT_DIR;
  if(!configuredDir&&dataDir){try{configuredDir=JSON.parse(await readFile(path.join(dataDir,'local-client.json'),'utf8')).directory;}catch(e){if(e.code!=='ENOENT')throw e;}}
  if(process.platform!=='win32')fail('请在运行英雄联盟的 Windows 电脑上打开上传助手或本地版',400);
  const {stdout}=configuredDir?{stdout:''}:await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name = 'LeagueClientUx.exe'\" | Select-Object -ExpandProperty ExecutablePath"],{windowsHide:true,timeout:10000});
  const executables=[...new Set(stdout.trim().split(/\r?\n/).filter(Boolean))];
  if(!configuredDir&&executables.length!==1)fail('请先打开并登录英雄联盟客户端；无法识别路径时，展开路径设置填写客户端目录',400);
  const root=configuredDir||path.dirname(executables[0]);
  const dated=[];
  for(const dir of [root,path.join(root,'Logs','LeagueClient Logs')]){
    let files;try{files=(await readdir(dir)).filter(f=>/LeagueClientUx\.log$/i.test(f));}catch(e){if(e.code==='ENOENT')continue;throw e;}
    dated.push(...await Promise.all(files.map(async f=>({file:path.join(dir,f),time:(await stat(path.join(dir,f))).mtimeMs}))));
  }
  dated.sort((a,b)=>b.time-a.time);
  if(!dated.length)fail('未找到当前客户端日志，请确认客户端已打开，并检查填写的客户端目录',400);
  return dated[0].file;
}

export async function readLocalGames({dataDir,clientDirectory}={}){
  try{
    const flags=await readClientFlags(await clientLog(dataDir,clientDirectory));
    const get=route=>localGet(flags.port,flags.token,route);
    const self=await get('/lol-summoner/v1/current-summoner');
    const owner={region:flags.region,puuid:self.puuid,gameId:`${self.gameName}#${self.tagLine}`};
    if(!self.gameName||!self.tagLine)fail('客户端没有返回当前游戏名，请登录后重试');
    const source=createSgp({credentialLoader:async()=>{
      const access=await get('/entitlements/v1/token');
      return {version:1,regions:{[flags.region]:{accessToken:access.accessToken}}};
    }});
    const rows=await source.history(owner,0,20),games=[];
    for(const row of rows){
      if(row.json?.queueId!==2400)continue;
      if(row.metadata?.private===true)fail('对局设置为不公开，无法上传');
      let g=row.json;
      // SUMMARY can omit teammates; fetch details only for the uploader's games.
      if(!Array.isArray(g.participants)||g.participants.length<10){
        const detail=await source.details(owner,g.gameId);g=detail.json;
      }
      if(g?.platformId!==owner.region||g.queueId!==2400)fail('对局大区或模式不匹配');
      const own=g.participants?.find(p=>p.puuid===owner.puuid);
      if(!own||![100,200].includes(own.teamId))fail('对局缺少当前玩家或队伍信息');
      const allies=g.participants.filter(p=>p.teamId===own.teamId);
      if(allies.length!==5)fail('对局队友数据不完整，请稍后重试');
      games.push({context:{uploaderGameId:owner.gameId,uploaderWin:own.win,gameVersion:g.gameVersion,ownerTeamId:own.teamId,roster:g.participants.map(p=>({participantId:p.participantId,teamId:p.teamId,championId:p.championId,gameId:p.riotIdGameName&&(p.riotIdTagline??p.riotIdTagLine)?`${p.riotIdGameName}#${p.riotIdTagline??p.riotIdTagLine}`:null,kills:p.kills,deaths:p.deaths,assists:p.assists,win:p.win,details:participantDetails(p)})),lineup:g.participants.map(p=>({championId:p.championId,teamId:p.teamId}))},gameId:g.gameId,startedAt:g.gameStartTimestamp??g.gameCreation,durationSeconds:g.gameDuration,participants:allies.map(p=>{
        const name=p.riotIdGameName,tag=p.riotIdTagline??p.riotIdTagLine;
        if(!name||!tag)fail('对局缺少队友游戏名，暂不能可靠匹配，请稍后重试');
        return {puuid:p.puuid,gameId:`${name}#${tag}`,championId:p.championId,kills:p.kills,deaths:p.deaths,assists:p.assists,win:p.win,details:participantDetails(p)};
      })});
    }
    if(!games.length)fail('最近 20 场中没有海克斯大乱斗对局');
    const payload={version:1,owner,games};normalizeClientUpload(payload);return payload;
  }catch(e){if(e.status)throw e;fail('读取客户端失败，请确认英雄联盟已登录，日志路径属于当前客户端',502);}
}

export async function uploadToServer(target,credentials,payload){
  let url;try{url=new URL(target);}catch{fail('请输入完整的 HTTPS 车队网站地址');}
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)fail('车队网站必须是 HTTPS 根地址');
  let cookie='',key='';
  async function call(route,body){
    let response;
    try{response=await fetch(url.origin+'/api'+route,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json','X-Hexscore-Key':key,...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch{fail('无法连接车队网站，请检查地址和网络',502);}
    let result;try{result=await response.json();}catch{fail('车队网站返回格式不正确',502);}
    if(!response.ok)fail(typeof result.error==='string'?result.error:'上传失败',response.status);
    if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    return result;
  }
  key=(await call('/state')).writeKey;
  try{await call('/auth/login',credentials);return await call('/client-upload',payload);}
  finally{if(cookie)await call('/auth/logout',{}).catch(()=>{});}
}

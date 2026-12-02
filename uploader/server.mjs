import http from 'node:http';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {readLocalGames,uploadToServer} from '../lib/local-client.mjs';
import {normalizeClientUpload} from '../lib/client-upload.mjs';
import {fail} from '../lib/domain.mjs';

export const WEBSITE='https://hex.67721342.xyz';
export const PREVIEW_TTL=10*60*1000;
const MAX_BODY=16*1024;

// A launch-scoped capability replaces local registration. No accounts/database are created.
export function createUploaderServer({assets,champions={},readGames=readLocalGames,upload=uploadToServer,now=Date.now,onShutdown=()=>{},onActivity=()=>{}}={}){
  const sessionKey=randomBytes(32).toString('hex');
  let preview=null,busy=false;
  const server=http.createServer(async(req,res)=>{
    const origin=`http://127.0.0.1:${server.address().port}`;
    const send=(status,value,type='application/json; charset=utf-8')=>{
      res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"});
      res.end(type.startsWith('application/json')?JSON.stringify(value):value);
    };
    try{
      if(req.headers.host!==new URL(origin).host||!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))fail('请从上传助手打开页面',403);
      if(req.headers.origin&&req.headers.origin!==origin)fail('不允许此来源访问上传助手',403);
      const route=new URL(req.url,origin).pathname;
      const asset={'/':['ui.html','text/html; charset=utf-8'],'/ui.js':['ui.js','text/javascript; charset=utf-8'],'/ui.css':['ui.css','text/css; charset=utf-8']}[route];
      if(req.method==='GET'&&asset)return send(200,assets[asset[0]],asset[1]);
      if(route==='/favicon.ico')return send(204,'','text/plain');
      const received=Buffer.from(String(req.headers['x-upload-session']??'')),expected=Buffer.from(sessionKey);
      if(received.length!==expected.length||!timingSafeEqual(received,expected))fail('连接已失效，请重新双击上传助手',403);
      onActivity();
      if(req.method==='GET'&&route==='/api/state')return send(200,{website:WEBSITE,busy,previewExpiresAt:preview?.expiresAt??null});
      if(req.method!=='POST')fail('不支持此请求',405);
      if(!req.headers['content-type']?.startsWith('application/json'))fail('请求格式不正确',415);
      let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)fail('请求过大',413);chunks.push(chunk);}
      let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail('请求格式不正确');}
      if(!body||typeof body!=='object'||Array.isArray(body))fail('请求格式不正确');
      if(!['/api/preview','/api/upload','/api/shutdown'].includes(route))fail('页面不存在',404);
      if(busy)fail('正在读取或上传，请稍候',409);
      if(route==='/api/shutdown'){preview=null;send(200,{ok:true});setImmediate(onShutdown);return;}
      busy=true;
      try{
        if(route==='/api/preview'){
          preview=null;
          const directory=body.clientDirectory;
          if(directory!==undefined&&(typeof directory!=='string'||directory.length>1024||/[\x00-\x1f]/.test(directory)))fail('请填写有效的英雄联盟客户端目录');
          const payload=await readGames({clientDirectory:directory?.trim()||undefined});
          normalizeClientUpload(payload,champions);
          preview={payload,token:randomUUID(),expiresAt:now()+PREVIEW_TTL};
          return send(200,{token:preview.token,expiresAt:preview.expiresAt,owner:{gameId:payload.owner.gameId,region:payload.owner.region},games:payload.games.map(g=>{
            const p=g.participants.find(p=>p.puuid===payload.owner.puuid);
            return {gameId:g.gameId,startedAt:g.startedAt,durationSeconds:g.durationSeconds,champion:champions[p.championId]??`英雄 #${p.championId}`,kills:p.kills,deaths:p.deaths,assists:p.assists,win:p.win};
          })});
        }
        if(!preview||body.token!==preview.token||preview.expiresAt<=now()){preview=null;fail('对局列表已过期，请重新读取');}
        if(!Array.isArray(body.gameIds)||!body.gameIds.length||body.gameIds.length>20||new Set(body.gameIds).size!==body.gameIds.length||body.gameIds.some(id=>!preview.payload.games.some(g=>g.gameId===id)))fail('请至少选择一场列表中的对局');
        if(typeof body.username!=='string'||!body.username.trim()||body.username.length>32||typeof body.password!=='string'||!body.password||body.password.length>128)fail('请填写网站账号和密码');
        // The caller cannot override the destination or submit arbitrary match data.
        const payload={...preview.payload,games:preview.payload.games.filter(g=>body.gameIds.includes(g.gameId))};
        const credentials={username:body.username.trim(),password:body.password};
        try{
          const result=await upload(WEBSITE,credentials,payload);
          return send(200,{ok:true,games:result.games,uploadedGameIds:payload.games.map(g=>g.gameId),website:WEBSITE});
        }finally{credentials.password='';body.password='';}
      }finally{busy=false;}
    }catch(error){
      // Unknown transport errors may contain URLs or credentials; never echo them.
      send(error.status??500,{error:error.status?error.message:'操作暂未完成，请重试。已有对局不会重复添加。'});
    }
  });
  server.requestTimeout=30000;server.headersTimeout=10000;
  return {server,sessionKey,isBusy:()=>busy};
}

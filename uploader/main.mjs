import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {getAsset,isSea} from 'node:sea';
import path from 'node:path';
import {createUploaderServer} from './server.mjs';

const execute=promisify(execFile);
async function main(){
  const sourceDirectory=path.dirname(path.resolve(process.argv[1]));
  const read=async(name,file=name)=>isSea()?getAsset(name,'utf8'):readFile(path.join(sourceDirectory,file),'utf8');
  const assets=Object.fromEntries(await Promise.all(['ui.html','ui.css','ui.js'].map(async name=>[name,await read(name)])));
  const champions=JSON.parse(await read('champions.json','../lib/champions.json')).names;
  let lastActivity=Date.now();
  const {server,sessionKey,isBusy}=createUploaderServer({assets,champions,onShutdown:()=>server.close(),onActivity:()=>{lastActivity=Date.now();}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const url=`http://127.0.0.1:${server.address().port}/`;
  if(process.argv.includes('--self-test')){
    try{
      const response=await fetch(url+'api/state',{headers:{'X-Upload-Session':sessionKey}});
      const page=await(await fetch(url)).text();
      if(!response.ok||!page.includes('上传助手')||!assets['ui.js'].includes('api/preview')||Object.keys(champions).length<100)throw Error('self-test failed');
      console.log(JSON.stringify({ok:true,packaged:isSea(),platform:process.platform,arch:process.arch,website:(await response.json()).website}));
    }finally{await new Promise(resolve=>server.close(resolve));}
    return;
  }
  const launchUrl=url+'#'+sessionKey;
  console.log('对局锐评 · 上传助手已启动。\n正在打开上传页面；关闭此窗口即可退出。');
  if(process.argv.includes('--no-open'))console.log(launchUrl);
  else{
    try{
      if(process.platform==='win32')await execute('rundll32.exe',['url.dll,FileProtocolHandler',launchUrl],{windowsHide:true});
      else await execute(process.platform==='darwin'?'open':'xdg-open',[launchUrl]);
    }catch{console.log('浏览器未能自动打开，请复制以下本机地址：\n'+launchUrl);}
  }
  const idle=setInterval(()=>{if(!isBusy()&&Date.now()-lastActivity>30*60*1000)server.close();},60000);
  idle.unref();
  server.on('close',()=>clearInterval(idle));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{server.close();server.closeAllConnections();});
}
main().catch(()=>{console.error('上传助手未能启动，请重新打开；若仍失败，请联系维护者。');process.exitCode=1;});

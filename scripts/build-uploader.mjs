import {build} from 'esbuild';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

// SEA host and target must have the exact same Node version.
const VERSION='26.9.0';
if(process.versions.node!==VERSION)throw Error(`Build with Node ${VERSION}; found ${process.versions.node}`);
if(!process.config.variables.single_executable_application)throw Error('This Node build disables SEA. Use the official Node distribution from nodejs.org.');
const root=fileURLToPath(new URL('../',import.meta.url));
const native=process.argv.includes('--native');
const cache=path.join(root,'.build','uploader');
const dist=path.join(root,'dist');
await mkdir(cache,{recursive:true});await mkdir(dist,{recursive:true});
const hash=data=>createHash('sha256').update(data).digest('hex');
async function download(url){
  const response=await fetch(url,{signal:AbortSignal.timeout(180000)});
  if(!response.ok)throw Error(`Download failed: ${response.status} ${url}`);
  return Buffer.from(await response.arrayBuffer());
}
let executable=process.execPath;
if(!native){
  executable=path.join(cache,`node-v${VERSION}-win-x64.exe`);
  const base=`https://nodejs.org/dist/v${VERSION}/`;
  const checksums=(await download(base+'SHASUMS256.txt')).toString();
  const expected=checksums.split('\n').find(line=>line.trim().endsWith(' win-x64/node.exe'))?.split(/\s+/)[0];
  if(!/^[a-f0-9]{64}$/.test(expected??''))throw Error('Windows runtime checksum missing');
  let binary;try{binary=await readFile(executable);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!binary||hash(binary)!==expected){
    console.log('Downloading official Windows runtime…');
    binary=await download(base+'win-x64/node.exe');
    if(hash(binary)!==expected)throw Error('Windows runtime checksum mismatch');
    await writeFile(executable,binary);
  }
}
const main=path.join(cache,'uploader.cjs');
const nodeLicense=path.join(cache,'NODE-LICENSE.txt');
let license;
for(const candidate of [path.join(path.dirname(process.execPath),'LICENSE'),path.resolve(path.dirname(process.execPath),'../LICENSE')]){
  try{license=await readFile(candidate);break;}catch(error){if(error.code!=='ENOENT')throw error;}
}
license??=await download(`https://raw.githubusercontent.com/nodejs/node/v${VERSION}/LICENSE`);
await writeFile(nodeLicense,license);
await build({entryPoints:[path.join(root,'uploader/main.mjs')],bundle:true,platform:'node',format:'cjs',target:'node26',outfile:main,logLevel:'warning'});
const output=native?path.join(cache,`uploader-${process.platform}${process.platform==='win32'?'.exe':''}`):path.join(dist,'Hexscore-Uploader-win-x64.exe');
const assets=Object.fromEntries(['ui.html','ui.css','ui.js'].map(name=>[name,path.join(root,'uploader',name)]));
assets['champions.json']=path.join(root,'lib/champions.json');
assets['LICENSE']=path.join(root,'LICENSE');
assets['THIRD_PARTY_NOTICES.md']=path.join(root,'THIRD_PARTY_NOTICES.md');
assets['NODE-LICENSE.txt']=nodeLicense;
const config=path.join(cache,native?'sea-native.json':'sea-win-x64.json');
await writeFile(config,JSON.stringify({main,executable,output,mainFormat:'commonjs',disableExperimentalSEAWarning:true,useSnapshot:false,useCodeCache:false,execArgvExtension:'none',assets},null,2));
execFileSync(process.execPath,['--build-sea',config],{stdio:'inherit'});
if(native&&process.platform!=='win32'){
  await chmod(output,0o755);
  if(process.platform==='darwin')execFileSync('codesign',['--force','--sign','-',output],{stdio:'inherit'});
}
const digest=hash(await readFile(output));
await writeFile(output+'.sha256',`${digest}  ${path.basename(output)}\n`);
if(!native){
  await writeFile(path.join(dist,'使用说明.txt'),'对局锐评 · Windows 上传助手\r\n\r\n1. 在 Windows 10/11 64 位电脑上打开并登录英雄联盟客户端。\r\n2. 双击 Hexscore-Uploader-win-x64.exe，浏览器会自动打开上传页面。\r\n3. 点击“读取对局”，选择需要上传的海克斯大乱斗。\r\n4. 输入 https://hex.67721342.xyz 的网站账号和密码，点击上传。\r\n\r\n不需要安装 Node，不需要注册本地账号。没有网站账号请先去网站注册。\r\n助手不保存密码；重复对局由网站合并，不会重复计数。\r\n读取不到客户端时，展开页面中的路径设置，填入 LeagueClientUx.exe 所在目录。\r\n完成后点击“退出助手”或关闭控制台窗口。\r\n\r\n这是未签名的测试版本，Windows 可能显示未知发布者提示。\r\n维护者可运行：Hexscore-Uploader-win-x64.exe --self-test\r\n');
  await writeFile(path.join(dist,'LICENSE.txt'),await readFile(path.join(root,'LICENSE')));
  await writeFile(path.join(dist,'THIRD_PARTY_NOTICES.md'),await readFile(path.join(root,'THIRD_PARTY_NOTICES.md')));
  await writeFile(path.join(dist,'NODE-LICENSE.txt'),license);
}
console.log(`Built ${output}\nSHA256 ${digest}`);

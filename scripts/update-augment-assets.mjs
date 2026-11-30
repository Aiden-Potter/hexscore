// Snapshot static augment names/icons from the user's logged-in official client.
import {readFile,readdir,writeFile,access} from 'node:fs/promises';
import path from 'node:path';import https from 'node:https';
import {readClientFlags,localGet} from './probe-sgp.mjs';
const directory=process.env.HEXSCORE_CLIENT_DIR||JSON.parse(await readFile(new URL('../data/local-client.json',import.meta.url),'utf8')).directory;
const log=(await readdir(directory)).filter(f=>f.endsWith('LeagueClientUx.log')).sort().at(-1);
const flags=await readClientFlags(path.join(directory,log));
const augments=await localGet(flags.port,flags.token,'/lol-game-data/assets/v1/cherry-augments.json');
const catalogFile=new URL('../public/game-catalog.json',import.meta.url),catalog=JSON.parse(await readFile(catalogFile,'utf8'));
function download(route){return new Promise((resolve,reject)=>{
  if(!/^\/lol-game-data\/assets\/ASSETS\/(?:UX\/(?:Cherry|Kiwi)\/Augments\/Icons|Maps\/Particles\/Kiwi)\/[A-Za-z0-9_.-]+\.png$/i.test(route))return reject(Error('Invalid asset path'));
  const req=https.get({hostname:'127.0.0.1',port:flags.port,path:route,rejectUnauthorized:false,headers:{Authorization:'Basic '+Buffer.from('riot:'+flags.token).toString('base64')},timeout:8000},res=>{const parts=[];let size=0;res.on('data',b=>{size+=b.length;if(size>1024*1024)req.destroy();else parts.push(b);});res.on('error',reject);res.on('end',()=>{const bytes=Buffer.concat(parts);if(res.statusCode!==200||bytes[0]!==137)return reject(Error('Invalid icon response'));resolve(bytes);});});req.on('error',reject);req.on('timeout',()=>req.destroy());
});}
let cursor=0,failed=[];const previous=catalog.augments??{};catalog.augments={};
await Promise.all(Array.from({length:6},async()=>{while(cursor<augments.length){const a=augments[cursor++];if(!Number.isSafeInteger(a.id))continue;const dest=new URL(`../public/assets/augment-${a.id}.png`,import.meta.url);try{try{await access(dest);}catch{await writeFile(dest,await download(a.augmentSmallIconPath));}catalog.augments[a.id]={...(previous[a.id]?.name===a.nameTRA?previous[a.id]:{}),apiName:a.augmentNameId,tags:a.augmentDisplayTags??[],name:a.nameTRA,icon:`/assets/augment-${a.id}.png`,rarity:a.rarity};}catch{failed.push(a.id);}}}));
await writeFile(catalogFile,JSON.stringify(catalog));console.log(JSON.stringify({augments:Object.keys(catalog.augments).length,failed}));if(failed.length)process.exitCode=1;

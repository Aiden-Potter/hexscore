// Official Data Dragon assets, pinned to the current game patch. No player data.
import {readFile,writeFile,mkdir,access} from 'node:fs/promises';
const version=process.argv[2]||'16.23.1';
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid version');
const root=new URL('../public/',import.meta.url),catalog={version,champions:{},items:{},spells:{},augments:{}};
await mkdir(new URL('assets/',root),{recursive:true});const jobs=[];
for(const [kind,group]of [['champion','champions'],['item','items'],['summoner','spells']]){
  const url=`https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/${kind}.json`;
  const response=await fetch(url);if(!response.ok)throw Error(`Catalog ${response.status}`);const data=await response.json();
  for(const [key,entry]of Object.entries(data.data)){
    const id=kind==='item'?key:entry.key,type=kind==='summoner'?'spell':kind;
    const filename=`${type}-${id}.png`;
    catalog[group][id]={name:entry.name,icon:`/assets/${filename}`,...(entry.plaintext?{description:entry.plaintext}:{})};
    jobs.push({filename,url:`https://ddragon.leagueoflegends.com/cdn/${version}/img/${kind==='summoner'?'spell':kind}/${entry.image.full}`});
  }
}
let cursor=0,failed=[];
await Promise.all(Array.from({length:10},async()=>{while(cursor<jobs.length){const j=jobs[cursor++],dest=new URL('assets/'+j.filename,root);try{await access(dest);continue;}catch{}try{const r=await fetch(j.url,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error();await writeFile(dest,new Uint8Array(await r.arrayBuffer()));}catch{failed.push(j.filename);}}}));
// Keep the separately captured official client augment catalog across updates.
try{catalog.augments=JSON.parse(await readFile(new URL('game-catalog.json',root),'utf8')).augments??{};}catch{}
await writeFile(new URL('game-catalog.json',root),JSON.stringify(catalog));
console.log(JSON.stringify({version,assets:jobs.length,failed}));if(failed.length)process.exitCode=1;

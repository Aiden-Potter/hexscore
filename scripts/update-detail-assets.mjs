import {readFile,writeFile,mkdir} from 'node:fs/promises';
const root=new URL('../',import.meta.url),catalogPath=new URL('public/game-catalog.json',root),catalog=JSON.parse(await readFile(catalogPath,'utf8'));
const patch=catalog.version.split('.').slice(0,2).join('.');
const sourceUrl=`https://raw.communitydragon.org/${patch}/game/zh_cn/data/menu/en_us/lol.stringtable.json`;
const cache=new URL(`data/lol-strings-${patch}.json`,root);let strings;
try{strings=JSON.parse(await readFile(cache,'utf8')).entries;}catch{const r=await fetch(sourceUrl,{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Cannot load augment translations');const raw=await r.json();strings=raw.entries;await mkdir(new URL('data/',root),{recursive:true});await writeFile(cache,JSON.stringify(raw));}
const augmentRows=Object.entries(catalog.augments).filter(([,a])=>a.apiName).map(([id,a])=>({id:Number(id),augmentNameId:a.apiName,nameTRA:a.name,augmentDisplayTags:a.tags??[]}));
if(!augmentRows.length)throw Error('Run update-augment-assets.mjs first to capture augment identifiers');
const names=new Map();for(const [key,value]of Object.entries(strings))if(key.endsWith('_name')&&typeof value==='string'){if(!names.has(value))names.set(value,[]);names.get(value).push(key);}
function textOnly(raw){let value=raw;for(let i=0;i<5;i++){const next=value.replace(/\{\{([^}]+)\}\}/g,(all,key)=>strings[key.toLowerCase()]??(key==='SpellName'?'技能':all));if(next===value)break;value=next;}
 const dynamic=/@[^@]+@|\{\{/.test(value);
 value=value.replace(/<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/%i:[^%]+%/g,'').replace(/@SpellName@/gi,'对应技能').replace(/@[^@]+@/g,'（动态数值）').replace(/\{\{[^}]+\}\}/g,'（随局内状态变化）').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();return {value,dynamic};}
let described=0;
for(const a of augmentRows){const entry=catalog.augments[a.id];if(!entry)continue;const api=a.augmentNameId.toLowerCase(),simple=api.replace(/^aram_/,'');
 const named=(names.get(a.nameTRA)??[]).filter(k=>!k.startsWith('perk_')).sort((a,b)=>Number(b.startsWith('kiwi_'))-Number(a.startsWith('kiwi_')));
 const candidates=[...[`kiwi_${api}`,`kiwi_${simple}`,`kiwi_augment_${simple}`,`augment_${api}`,...named.filter(k=>k.startsWith('kiwi_')).map(k=>k.slice(0,-5))].flatMap(prefix=>['_description','_summary','_tooltip'].map(suffix=>prefix+suffix)),...named.flatMap(k=>['_description','_summary','_tooltip'].map(suffix=>k.slice(0,-5)+suffix)),`kiwi_${api}_summary`,`kiwi_${simple}_summary`,`augment_${api}_summary`,...(names.get(a.nameTRA)??[]).filter(k=>k.startsWith('kiwi_')).map(k=>k.replace(/_name$/,'_summary')),`cherry_${api}_summary`,...(names.get(a.nameTRA)??[]).map(k=>k.replace(/_name$/,'_summary')),`kiwi_${simple}_tooltip`];
 const key=candidates.find(k=>typeof strings[k]==='string'&&strings[k].length);if(key){const clean=textOnly(strings[key]);entry.description=clean.value;entry.dynamicDescription=clean.dynamic;entry.descriptionVersion=patch;entry.descriptionSource='Riot 游戏文本（CommunityDragon 提取）';described++;}
 entry.tags=a.augmentDisplayTags??[];
}
await writeFile(catalogPath,JSON.stringify(catalog));console.log(JSON.stringify({augmentDescriptions:described,augments:augmentRows.length}));

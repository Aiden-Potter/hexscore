// One-off real-data check using an explicitly selected, already logged-in local client.
// No credentials are written to disk or printed. This is not Linux auth renewal.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createSgp} from '../lib/providers/sgp.mjs';
import {SgpError,normalizeSgp} from '../lib/sgp-contract.mjs';
import {gameId as validateGameId} from '../lib/domain.mjs';
import {readClientFlags,localGet} from '../lib/league-client.mjs';
export {readClientFlags,localGet} from '../lib/league-client.mjs';

function blocked(code){throw Object.assign(new Error(code),{probeCode:code});}
function tokenExpiry(token){
  try{const payload=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));return Number.isFinite(payload.exp)?{expiresAt:new Date(payload.exp*1000).toISOString(),remainingSeconds:Math.floor(payload.exp-Date.now()/1000),...(Number.isFinite(payload.iat)?{declaredLifetimeSeconds:payload.exp-payload.iat}:{})}:null;}catch{return null;}
}
export async function probeSgp({clientLog,gameId,reportFile}){
  const target=validateGameId(gameId),split=target.lastIndexOf('#'),name=target.slice(0,split),tag=target.slice(split+1);
  const flags=await readClientFlags(clientLog);
  const aliases=await localGet(flags.riotPort,flags.riotToken,'/player-account/aliases/v1/lookup?'+new URLSearchParams({gameName:name,tagLine:tag}));
  if(!Array.isArray(aliases))blocked('alias_response_changed');
  const exact=aliases.filter(a=>a.alias?.game_name?.toLocaleLowerCase()===name.toLocaleLowerCase()&&a.alias?.tag_line?.toLocaleLowerCase()===tag.toLocaleLowerCase());
  if(exact.length!==1)blocked('game_id_not_uniquely_resolved');
  const identity={region:flags.region,puuid:exact[0].puuid};let expiry;
  const credentialLoader=async()=>{
    const [access,league]=await Promise.all([localGet(flags.port,flags.token,'/entitlements/v1/token'),localGet(flags.port,flags.token,'/lol-league-session/v1/league-session-token')]);
    expiry={access:tokenExpiry(access.accessToken),league:tokenExpiry(league)};
    return {version:1,regions:{[flags.region]:{accessToken:access.accessToken,leagueSessionToken:league}}};
  };
  const provider=createSgp({credentialLoader});
  const profile=await provider.profile(identity);
  const rows=await provider.history(identity,0,20);
  const champions=JSON.parse(await readFile(new URL('../lib/champions.json',import.meta.url),'utf8')).names;
  const matches=normalizeSgp(rows,{id:'probe-target',sgp:identity},champions);
  const report={version:1,checkedAt:new Date().toISOString(),method:'windows-client-session-to-public-sgp',linuxIndependentAuthVerified:false,
    resolvedGameId:`${exact[0].alias.game_name}#${exact[0].alias.tag_line}`,identityResolvedBy:'riot-client-alias-lookup',binding:profile,
    scanned:rows.length,mayhemMatches:matches.length,tokenExpiry:expiry,matches};
  if(reportFile){await mkdir(path.dirname(path.resolve(reportFile)),{recursive:true});await writeFile(reportFile,JSON.stringify(report,null,2),{mode:0o600});}
  return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const options={};for(let i=2;i<process.argv.length;i+=2)options[process.argv[i]]=process.argv[i+1];
  if(!options['--client-log']||!options['--game-id']){console.error('Usage: node scripts/probe-sgp.mjs --client-log <current LeagueClientUx.log> --game-id <name#tag> [--report <private JSON path>]');process.exitCode=1;}
  else try{
    const report=await probeSgp({clientLog:options['--client-log'],gameId:options['--game-id'],reportFile:options['--report']});
    console.log(JSON.stringify({ok:true,checkedAt:report.checkedAt,gameId:report.resolvedGameId,region:report.binding.region,profileNameReturned:!report.binding.nameUnavailable,scanned:report.scanned,mayhemMatches:report.mayhemMatches,tokenExpiry:report.tokenExpiry,latest:report.matches.slice(0,5).map(m=>({champion:m.champion,kills:m.kills,deaths:m.deaths,assists:m.assists,win:m.win,startedAt:m.startedAt})),reportFile:options['--report']??null,linuxIndependentAuthVerified:false},null,2));
  }catch(e){console.error(JSON.stringify({ok:false,code:e instanceof SgpError?e.code:e.probeCode||'probe_failed',httpStatus:e.httpStatus}));process.exitCode=1;}
}

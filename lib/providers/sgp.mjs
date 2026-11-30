import {readFile} from 'node:fs/promises';
import {SGP_REGIONS,SgpError,sgpBinding} from '../sgp-contract.mjs';

export function createSgp({credentialFile='',credentialLoader,request=fetch,minGapMs=1200,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  let tail=Promise.resolve(),next=0,cooldown=0;
  async function call(binding,kind,route,body){
    const b=sgpBinding(binding);
    const operation=tail.then(async()=>{
      if(now()<cooldown)throw new SgpError('rate_limited',cooldown);
      let token;
      try{
        let data;
        if(credentialLoader)data=await credentialLoader();
        else{const raw=await readFile(credentialFile,'utf8');if(raw.length>128*1024)throw Error();data=JSON.parse(raw);}
        if(data.version!==1)throw Error();
        token=data.regions?.[b.region]?.[kind];
        if(typeof token!=='string'||token.length<16||token.length>24000||!/^[-A-Za-z0-9_.~+/=]+$/.test(token))throw Error();
      }catch{throw new SgpError('needs_login');}
      await sleep(Math.max(0,next-now()));next=now()+minGapMs;
      let response;
      try{response=await request(SGP_REGIONS[b.region]+route,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});}
      catch{throw new SgpError('network_error');}
      if(!response.ok){
        await response.body?.cancel();
        if(response.status===429){
          const h=response.headers.get('retry-after');const parsed=/^\d+$/.test(h??'')?now()+Number(h)*1000:Date.parse(h??'');
          cooldown=Number.isFinite(parsed)?Math.max(now()+60000,parsed):now()+900000;
          throw new SgpError('rate_limited',cooldown);
        }
        throw new SgpError(({401:'needs_login',403:'access_denied',404:'not_found'})[response.status]||(response.status>=500?'network_error':'contract_changed'));
      }
      try{
        let size=0;const chunks=[];
        for await(const chunk of response.body){size+=chunk.length;if(size>4*1024*1024)throw Error();chunks.push(chunk);}
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
      }catch{throw new SgpError('contract_changed');}
    });
    tail=operation.catch(()=>{});return operation;
  }
  return {
    configured:!!credentialFile||typeof credentialLoader==='function',
    async profile(identity){
      const b=sgpBinding(identity);
      const profiles=await call(b,'leagueSessionToken',`/summoner-ledge/v1/regions/${b.region}/summoners/puuids`,[b.puuid]);
      if(!Array.isArray(profiles))throw new SgpError('contract_changed');
      if(!profiles.length)throw new SgpError('not_found');
      if(profiles.length!==1||profiles[0].puuid!==b.puuid)throw new SgpError('contract_changed');
      if(typeof profiles[0].name!=='string')throw new SgpError('contract_changed');
      // CN SGP can return an empty legacy name even for a valid Riot ID.
      // Keep this explicit; never substitute the requested name as a verified name.
      const name=profiles[0].name.trim();
      return sgpBinding({region:b.region,puuid:b.puuid,...(name?{name}:{nameUnavailable:true})});
    },
    async details(identity,gameId){
      const b=sgpBinding(identity);
      if(!Number.isSafeInteger(gameId)||gameId<1)throw new SgpError('contract_changed');
      const result=await call(b,'accessToken',`/match-history-query/v1/products/lol/${b.region}_${gameId}/DETAILS`);
      if(result?.json?.gameId!==gameId||result?.metadata?.match_id!==`${b.region}_${gameId}`||result.metadata.private===true)throw new SgpError('contract_changed');
      return result;
    },
    async history(identity,offset=0,count=20){
      const b=sgpBinding(identity);
      if(!Number.isInteger(offset)||offset<0||offset>80||count!==20)throw new SgpError('contract_changed');
      const data=await call(b,'accessToken',`/match-history-query/v1/products/lol/player/${encodeURIComponent(b.puuid)}/SUMMARY?startIndex=${offset}&count=${count}`);
      if(!Array.isArray(data?.games)||data.games.length>count)throw new SgpError('contract_changed');
      return data.games;
    }
  };
}

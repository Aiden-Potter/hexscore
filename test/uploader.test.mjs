import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createUploaderServer,WEBSITE,PREVIEW_TTL} from '../uploader/server.mjs';
import {uploadToServer} from '../lib/local-client.mjs';
import {createServer} from '../server.mjs';

const fixture=()=>({version:1,owner:{region:'HN1',puuid:'uploader-puuid-123456',gameId:'示例玩家#10001'},games:[123456,123457].map(gameId=>({gameId,startedAt:Date.now()-60000,durationSeconds:1200,participants:[{puuid:'uploader-puuid-123456',gameId:'示例玩家#10001',championId:103,kills:10,deaths:3,assists:20,win:true}]}))});
async function launch(t,options={}){
  const app=createUploaderServer({assets:{'ui.html':'upload','ui.js':'','ui.css':''},readGames:async()=>fixture(),...options});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{app.server.close(resolve);app.server.closeAllConnections();}));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  return {...app,base,call:async(route,body,headers={})=>{
    const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'X-Upload-Session':app.sessionKey,'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,value:await response.json()};
  }};
}
const uploadBody=preview=>({token:preview.value.token,gameIds:[123456],username:'teammate',password:'test-password'});

test('uploader requires launch capability and rejects cross-origin requests without local registration',async t=>{
  let reads=0;
  const app=await launch(t,{readGames:async()=>{reads++;return fixture();}});
  assert.equal((await app.call('/api/state')).value.website,WEBSITE);
  assert.equal((await app.call('/api/preview',{}, {'X-Upload-Session':''})).status,403);
  assert.equal((await app.call('/api/preview',{}, {Origin:'https://example.com'})).status,403);
  const foreignHost=await new Promise((resolve,reject)=>{
    http.get(app.base+'/api/state',{headers:{Host:'example.com','X-Upload-Session':app.sessionKey}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject);
  });
  assert.equal(foreignHost,403);
  assert.equal((await app.call('/api/auth/register',{})).status,404);
  assert.equal(reads,0);
  const preview=await app.call('/api/preview',{});
  assert.equal(preview.status,200);assert.equal(reads,1);
  assert.equal(JSON.stringify(preview.value).includes('puuid'),false);
  assert.equal(preview.value.games.length,2);
});

test('upload uses fixed website and only validated selected games; failure can retry',async t=>{
  const calls=[];
  const app=await launch(t,{upload:async(target,credentials,payload)=>{
    calls.push({target,credentials:{...credentials},payload});
    if(calls.length===1)throw Error('secret transport details must not reach UI');
    return {games:payload.games.length};
  }});
  const preview=await app.call('/api/preview',{}),body=uploadBody(preview);
  for(const gameIds of [[],[999],[123456,123456],['123456']])assert.equal((await app.call('/api/upload',{...body,gameIds})).status,400);
  assert.equal((await app.call('/api/upload',{...body,token:'bad'})).status,400);
  const fresh=await app.call('/api/preview',{});
  const request={...uploadBody(fresh),target:'https://attacker.invalid',payload:{fake:true}};
  const failed=await app.call('/api/upload',request);
  assert.equal(failed.status,500);assert.doesNotMatch(failed.value.error,/secret/);
  assert.equal((await app.call('/api/upload',request)).status,200);
  assert.equal(calls.length,2);
  assert.equal(calls[1].target,WEBSITE);
  assert.deepEqual(calls[1].credentials,{username:'teammate',password:'test-password'});
  assert.deepEqual(calls[1].payload.games.map(g=>g.gameId),[123456]);
});

test('expired previews cannot upload and concurrent operations cannot replace a pending preview',async t=>{
  let timestamp=Date.now(),release,reads=0,uploads=0;
  const app=await launch(t,{now:()=>timestamp,readGames:async()=>{reads++;if(reads===2)await new Promise(resolve=>{release=resolve;});return fixture();},upload:async()=>{uploads++;return {games:1};}});
  const preview=await app.call('/api/preview',{});
  timestamp+=PREVIEW_TTL;
  assert.equal((await app.call('/api/upload',uploadBody(preview))).status,400);assert.equal(uploads,0);
  const pending=app.call('/api/preview',{});
  while(!release)await new Promise(resolve=>setImmediate(resolve));
  try{
    assert.equal((await app.call('/api/preview',{})).status,409);
    assert.equal((await app.call('/api/shutdown',{})).status,409);
    assert.equal((await app.call('/api/state')).value.busy,true);
  }finally{release();}
  assert.equal((await pending).status,200);
  assert.equal((await app.call('/api/preview',{clientDirectory:123})).status,400);
  assert.equal((await app.call('/api/upload',uploadBody(preview))).status,400);
});

test('standalone uploader authenticates with website account and duplicate retries merge through real server API',async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'hexscore-uploader-test-'));
  const site=await createServer({dataDir:directory});
  await new Promise(resolve=>site.server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>{site.server.close(resolve);site.server.closeAllConnections();});await rm(directory,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${site.server.address().port}`,realFetch=globalThis.fetch;
  const key=(await(await realFetch(base+'/api/state')).json()).writeKey;
  const registered=await realFetch(base+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json','X-Hexscore-Key':key},body:JSON.stringify({username:'teammate',name:'队友',password:'test-password'})});
  assert.equal(registered.status,200);
  const routes=[];
  t.mock.method(globalThis,'fetch',(url,options)=>{
    if(String(url).startsWith(WEBSITE+'/')){
      assert.equal(options.redirect,'error');routes.push(new URL(url).pathname);
      return realFetch(String(url).replace(WEBSITE,base),options);
    }
    return realFetch(url,options);
  });
  const app=await launch(t,{upload:uploadToServer});
  const preview=await app.call('/api/preview',{}),body=uploadBody(preview);
  assert.equal((await app.call('/api/upload',{...body,password:'incorrect-password'})).status,401);
  assert.equal(site.store.read().matches.filter(m=>m.source==='client').length,0);
  for(let n=0;n<2;n++)assert.equal((await app.call('/api/upload',body)).status,200);
  assert.equal(site.store.read().matches.filter(m=>m.source==='client').length,1);
  assert.equal(routes.filter(route=>route==='/api/auth/logout').length,2);
  assert.ok(routes.includes('/api/client-upload'));
});

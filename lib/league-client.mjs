// Shared local-client transport; never writes or prints client credentials.
import {open} from 'node:fs/promises';
import https from 'node:https';
import {SGP_REGIONS} from './sgp-contract.mjs';

function blocked(code){throw Object.assign(new Error(code),{probeCode:code});}
export async function readClientFlags(logFile){
  const handle=await open(logFile,'r');let data;
  try{const buffer=Buffer.alloc(128*1024);const {bytesRead}=await handle.read(buffer,0,buffer.length,0);data=buffer.subarray(0,bytesRead).toString('utf8');}finally{await handle.close();}
  const value=name=>data.match(new RegExp('--'+name+'(?:=| +)([^\\s"\\r\\n]+)'))?.[1];
  const port=Number(value('app-port')),riotPort=Number(value('riotclient-app-port'));
  const token=value('remoting-auth-token'),riotToken=value('riotclient-auth-token'),region=value('rso_platform_id');
  if(![port,riotPort].every(p=>Number.isInteger(p)&&p>0&&p<65536)||![token,riotToken].every(t=>typeof t==='string'&&/^[-a-zA-Z0-9_]{16,256}$/.test(t))||value('region')!=='TENCENT'||!Object.hasOwn(SGP_REGIONS,region))blocked('client_arguments_unavailable');
  return {port,riotPort,token,riotToken,region};
}
export function localGet(port,token,route){
  return new Promise((resolve,reject)=>{
    // Riot's local client uses a self-signed certificate. This exception is confined
    // to this hardcoded loopback connection; public SGP uses normal TLS validation.
    const req=https.request({hostname:'127.0.0.1',port,path:route,method:'GET',rejectUnauthorized:false,headers:{Authorization:'Basic '+Buffer.from('riot:'+token).toString('base64')},timeout:8000},res=>{
      const chunks=[];let size=0;
      res.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024)req.destroy();else chunks.push(chunk);});
      res.on('error',()=>reject(Object.assign(new Error(),{probeCode:'client_response_failed'})));
      res.on('end',()=>{
        if(res.statusCode!==200)return reject(Object.assign(new Error(),{probeCode:'client_not_ready',httpStatus:res.statusCode}));
        try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(Object.assign(new Error(),{probeCode:'client_response_changed'}));}
      });
    });
    req.on('timeout',()=>req.destroy());req.on('error',()=>reject(Object.assign(new Error(),{probeCode:'client_connection_failed'})));req.end();
  });
}

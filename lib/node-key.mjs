import {readFile} from 'node:fs/promises';
import {timingSafeEqual} from 'node:crypto';
export async function readNodeKey(file){
  try{const key=(await readFile(file,'utf8')).trim();if(!/^[a-zA-Z0-9_-]{32,256}$/.test(key))throw Error();return key;}
  catch{throw Error('采集节点密钥文件缺失或格式不正确');}
}
export async function authorizedNode(file,header){
  if(!file||typeof header!=='string'||header.length>300)return false;
  const expected=Buffer.from(`Bearer ${await readNodeKey(file)}`),actual=Buffer.from(header);
  return expected.length===actual.length&&timingSafeEqual(expected,actual);
}

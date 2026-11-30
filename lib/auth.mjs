import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fail,text} from './domain.mjs';
const derive=promisify(scrypt);
export const publicUser=u=>u?{id:u.id,username:u.username,name:u.name,role:u.role}:null;
export async function openAuth(directory) {
  await mkdir(directory,{recursive:true});const file=path.join(directory,'accounts.json');
  let users=[];try{const saved=JSON.parse(await readFile(file,'utf8'));if(saved.version!==1||!Array.isArray(saved.users))throw Error('Unsupported account format');users=saved.users;}catch(e){if(e.code!=='ENOENT')throw new Error('账号文件无法读取，原文件已保留',{cause:e});}
  let queue=Promise.resolve();
  function mutate(fn){const op=queue.then(async()=>{const next=structuredClone(users),result=await fn(next);await writeFile(file+'.tmp',JSON.stringify({version:1,users:next},null,2),{mode:0o600});await rename(file+'.tmp',file);users=next;return result;});queue=op.catch(()=>{});return op;}
  const dummySalt=randomBytes(16).toString('hex');
  return {
    count:()=>users.length,
    get:id=>publicUser(users.find(u=>u.id===id)),
    async register(input){
      const username=text(input.username,'账号名',32).toLowerCase();if(!/^[a-z0-9_]{3,32}$/.test(username))fail('账号名使用 3–32 位英文字母、数字或下划线');
      const name=text(input.name,'显示昵称',24);
      if(typeof input.password!=='string'||input.password.length<8||input.password.length>128)fail('密码需要 8–128 个字符');
      const salt=randomBytes(16).toString('hex'),hash=(await derive(input.password,salt,64)).toString('hex');
      return mutate(list=>{if(list.length>=100)fail('本地版最多支持 100 个账号');if(list.some(u=>u.username===username))fail('这个账号名已被使用',409);
        const user={id:randomUUID(),username,name,salt,hash,role:list.length?'member':'admin',createdAt:Date.now()};list.push(user);return publicUser(user);});
    },
    async login(input){
      const username=text(input.username,'账号名',32).toLowerCase();if(typeof input.password!=='string'||input.password.length>128)fail('账号或密码不正确',401);
      const user=users.find(u=>u.username===username),hash=await derive(input.password,user?.salt??dummySalt,64);
      if(!user||!timingSafeEqual(Buffer.from(user.hash,'hex'),hash))fail('账号或密码不正确',401);
      return publicUser(user);
    },
    async rename(id,name){const newName=text(name,'昵称',24);return mutate(list=>{const user=list.find(u=>u.id===id);if(!user)fail('账号不存在',404);user.name=newName;return publicUser(user);});}
  };
}

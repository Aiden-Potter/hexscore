import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import {createInitialState,validateBackup} from './domain.mjs';
import {retainMatchLibrary} from './match-library.mjs';
import {completeDemoGames} from './demo-games.mjs';

export async function openStore(directory) {
  await mkdir(directory,{recursive:true});
  const filename=path.join(directory,'database.json');
  let state;
  try {
    state=validateBackup(JSON.parse(await readFile(filename,'utf8')));
    if(completeDemoGames(state)){
      state=validateBackup(state);
      await writeFile(filename+'.tmp',JSON.stringify(state,null,2),{mode:0o600});
      await rename(filename+'.tmp',filename);
    }
  } catch(e) {
    if(e.code!=='ENOENT') throw new Error('本地数据库无法读取。原文件已保留，请先检查或恢复备份。',{cause:e});
    state=createInitialState();
    await writeFile(filename,JSON.stringify(state,null,2),{mode:0o600});
  }
  let queue=Promise.resolve();
  return {read:()=>structuredClone(state),filename,
    mutate(fn){
      const operation=queue.then(async()=>{
        const next=structuredClone(state);const result=await fn(next);
        const clean=validateBackup(next);
        retainMatchLibrary(clean);
        await writeFile(filename+'.tmp',JSON.stringify(clean,null,2),{mode:0o600});
        await rename(filename+'.tmp',filename);state=clean;return result;
      });
      queue=operation.catch(()=>{});return operation;
    }
  };
}

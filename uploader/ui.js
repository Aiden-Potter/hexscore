'use strict';
const $=s=>document.querySelector(s);
const key=location.hash.slice(1)||sessionStorage.getItem('upload-session')||'';
if(key){sessionStorage.setItem('upload-session',key);history.replaceState(null,'',location.pathname);}
let preview=null,busy=false,connected=false;
const uploaded=new Set();
const gameKey=id=>`${preview.owner.region}_${id}`;
function status(message,error=false){$('#status').textContent=message;$('#status').classList.toggle('error',error);}
async function api(route,body){
  let response;
  try{response=await fetch(route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-Upload-Session':key},...(body===undefined?{}:{body:JSON.stringify(body)})});}
  catch{throw Error('上传助手连接已断开，请重新双击 exe 打开。');}
  const result=await response.json();if(!response.ok)throw Error(result.error||'操作失败，请重试');return result;
}
const selected=()=>[...document.querySelectorAll('#games input:checked')].map(el=>Number(el.value));
function update(){
  const count=selected().length;
  $('#count').textContent=`已选 ${count} / ${preview?.games.length??0} 场`;
  $('#upload').textContent=busy?'正在处理…':`上传所选 ${count} 场对局`;
  $('#upload').disabled=!connected||busy||!count;
  for(const el of document.querySelectorAll('#read,#quit,#select-all,#select-none,#games input,.fields input,#client-directory'))el.disabled=!connected||busy;
}
function renderGames(){
  $('#games').replaceChildren();
  preview.games.forEach((g,index)=>{
    const label=document.createElement('label');label.className='game';
    const input=document.createElement('input');input.type='checkbox';input.value=String(g.gameId);input.checked=index===0&&!uploaded.has(gameKey(g.gameId));input.setAttribute('aria-label',`选择 ${g.champion} ${new Date(g.startedAt).toLocaleString('zh-CN')} 的对局`);
    const result=document.createElement('span');result.className='result'+(g.win?'':' loss');result.textContent=g.win?'胜利':'失败';
    const main=document.createElement('span');main.className='game-main';
    const title=document.createElement('strong');title.textContent=g.champion;
    const date=document.createElement('small');date.textContent=`${new Date(g.startedAt).toLocaleString('zh-CN')} · ${Math.floor(g.durationSeconds/60)}分${g.durationSeconds%60}秒`;
    main.append(title,date);
    if(uploaded.has(gameKey(g.gameId))){const badge=document.createElement('span');badge.className='game-uploaded';badge.textContent='本次已上传';main.append(badge);}
    const kda=document.createElement('span');kda.className='kda';kda.textContent=`${g.kills} / ${g.deaths} / ${g.assists}`;
    const caption=document.createElement('small');caption.textContent='K / D / A';kda.append(caption);
    label.append(input,result,main,kda);$('#games').append(label);
  });
  $('#owner').textContent=`${preview.owner.gameId} · ${preview.owner.region}`;
  $('#selection').hidden=false;$('#upload-form').hidden=false;update();
}
$('#read').addEventListener('click',async()=>{
  if(busy)return;busy=true;preview=null;$('#selection').hidden=true;$('#upload-form').hidden=true;$('#success').hidden=true;$('#form-error').textContent='';update();status('正在读取客户端战绩，请稍候…');
  try{preview=await api('/api/preview',{clientDirectory:$('#client-directory').value});renderGames();status(`已读取 ${preview.games.length} 场海克斯对局。选好场次后，用网站账号上传。`);}
  catch(error){status(error.message,true);}finally{busy=false;update();}
});
$('#games').addEventListener('change',update);
for(const [id,checked] of [['select-all',true],['select-none',false]])$('#'+id).addEventListener('click',()=>{if(busy)return;document.querySelectorAll('#games input').forEach(el=>{el.checked=checked;});update();});
$('#upload-form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy||!preview)return;
  if(preview.expiresAt<=Date.now()){status('对局列表已过期，请点击「读取对局」重新获取。',true);return;}
  const gameIds=selected();if(!gameIds.length)return;
  const username=$('[name=username]').value,password=$('[name=password]').value;
  busy=true;$('#form-error').textContent='';$('#success').hidden=true;update();status('正在验证网站账号并上传，请稍候…');
  try{
    const result=await api('/api/upload',{token:preview.token,gameIds,username,password});
    result.uploadedGameIds.forEach(id=>uploaded.add(gameKey(id)));
    renderGames();document.querySelectorAll('#games input').forEach(el=>{el.checked=false;});
    $('#success-message').textContent=`${result.games} 场对局已上传到车队网站，重复对局已自动合并。`;
    $('#success').hidden=false;status('上传成功！去网站和队友一起评分。');
  }catch(error){$('#form-error').textContent=error.message;status('这次上传未确认成功。可以重试，重复对局不会多算。',true);}
  finally{$('[name=password]').value='';busy=false;update();}
});
$('#quit').addEventListener('click',async()=>{
  if(busy)return;
  try{await api('/api/shutdown',{});connected=false;preview=null;$('#selection').hidden=true;$('#upload-form').hidden=true;$('[name=password]').value='';sessionStorage.removeItem('upload-session');update();status('助手已退出，可以关闭此页面。');}
  catch(error){status(error.message,true);}
});
api('/api/state').then(()=>{connected=true;update();status('已就绪。先登录英雄联盟，再点击「读取对局」。');}).catch(error=>status(error.message,true));
setInterval(()=>{if(connected&&!busy)api('/api/state').catch(()=>{connected=false;update();status('连接已断开，请重新双击上传助手。',true);});},60000);

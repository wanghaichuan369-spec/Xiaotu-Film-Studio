'use strict';
window.StudioOfficial={async open(ctx){
 const {el,action,field,sheet,select}=StudioKit,s=sheet('LibTV 云端工具');
 const call=(key,data={})=>ctx.api('/api/official/'+key,'POST',{projectId:ctx.projectId,...data});
 const uuid=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
 const categories=[
  ['角色',/character|actor|persona/i],['声音',/voice|speech|music|audio|sound/i],['素材',/asset|upload|inspect_media|material|media_library/i],
  ['剧本与分镜',/script|screenplay|storyboard/i],['时间线',/timeline|transition|clip|edit_video/i],['导出与交付',/export|delivery|download/i],
  ['模型与任务',/model|generation|generate|task|job|inference/i],['画布与项目',/canvas|project|node|group|workspace/i]];
 function group(t){return categories.find(([,re])=>re.test(t.name))?.[0]||'账户与其他';}
 const states={queued:'已排队',calling:'调用中',checking:'查询中',uncertain:'返回待核对',waiting:'云端处理中',returned:'已返回',reported_error:'官方报告错误'};
 let tools=[],chosen,fields=[],running=false,authTimer,pollTimer,preview=null,rawMode=false,currentJob='',closed=false;
 const controls=el('div',null,'actions'),status=el('p'),search=el('input'),list=el('select'),category=el('select');
 const details=el('div',null,'official-tools-form'),raw=el('textarea'),description=el('p'),form=el('div'),jsonTab=el('details'),warnings=el('pre'),flow=el('details'),guide=el('pre');
 const presets=el('div',null,'actions'),history=el('div'),hist=el('select'),receipt=el('div'),result=el('pre'),files=el('div',null,'actions');
 category.setAttribute('aria-label','分类');search.setAttribute('aria-label','搜索工具');list.setAttribute('aria-label','可用工具');
 search.type='search';search.placeholder='按中文分类、名称或说明搜索';list.size=6;raw.rows=7;hist.setAttribute('aria-label','已提交任务');
 const connect=action('连接 LibTV 账户',()=>job(async()=>{await call('connect');await check();})),refresh=action('刷新目录',()=>job(load)),logout=action('断开本机连接',()=>job(async()=>{await call('disconnect');tools=[];history.hidden=true;receipt.replaceChildren();await check();}));
 controls.append(connect,refresh,logout);jsonTab.append(el('summary','查看或编辑完整 JSON 参数'),raw);
 flow.append(el('summary','官方运行说明'),guide);
 const run=action('预览调用',()=>job(async()=>{
  if(!chosen)throw Error('请选择工具。');
  let args=argumentsForTool();const signature=JSON.stringify([chosen.name,args]);
  if(!preview||preview.signature!==signature){
   const key=uuid();args={...args};
   const ik=['idempotency_key','idempotencyKey'].find(k=>k in (chosen.inputSchema?.properties||{}));
   if(ik&&!args[ik])args[ik]=key;
   preview={signature,key,args};warnings.textContent='工具　'+chosen.name+'\n'+JSON.stringify(args,null,2)+'\n生成、导出或修改云端项目可能消耗积分或更改项目。';run.textContent='确认执行';return;
  }
  const ticket=preview;
  // Reuse the preview key when the HTTP acknowledgement is lost.
  const jobData=await call('submit',{name:chosen.name,arguments:ticket.args,requestId:ticket.key,confirmed:true});
  reset();await refreshJobs(jobData.id);s.msg.textContent='已记录此调用，可随时返回查看进度。';
 }),'accent');
 function reset(){preview=null;warnings.textContent='';run.textContent='预览调用';}
 function argumentsForTool(){
  if(rawMode){const value=JSON.parse(raw.value||'{}');if(!value||Array.isArray(value)||typeof value!=='object')throw Error('参数必须是 JSON 对象。');return value;}
  const args={};for(const [k,t,n,req] of fields){if(!n.value.trim()){if(req&&!['idempotency_key','idempotencyKey'].includes(k))throw Error('请填写 '+k);continue;}
   args[k]=['object','array','boolean','number','integer','json'].includes(t)?JSON.parse(n.value):n.value;}
  return args;
 }
 function renderForm(){
  chosen=tools.find(t=>t.name===list.value);reset();form.replaceChildren();fields=[];raw.value='{}';rawMode=false;jsonTab.open=false;
  if(!chosen){description.textContent='没有匹配的工具。';run.disabled=true;return;}run.disabled=false;description.textContent=chosen.description||chosen.title||chosen.name;
  const schema=chosen.inputSchema||{},props=schema.properties||{};for(const [k,p] of Object.entries(props)){
   const type=Array.isArray(p.type)?p.type.find(x=>x!=='null'):p.type||'json',req=(schema.required||[]).includes(k);
   const n=p.enum?select([['','请选择'],...p.enum.map(v=>[String(v),String(v)])]):type==='boolean'?select([['','请选择'],['true','是'],['false','否']]):['array','object','json'].includes(type)?el('textarea'):el('input');
   n.placeholder=['idempotency_key','idempotencyKey'].includes(k)?'留空将由工作室生成稳定键':p.description||type;n.title=p.description||'';fields.push([k,type,n,req]);form.append(field(k+(req?' *':'')+(p.title?' · '+p.title:''),n));
  }
  if(!Object.keys(props).length&&Object.keys(schema).some(k=>['anyOf','oneOf','allOf','$ref','additionalProperties'].includes(k))){jsonTab.open=true;rawMode=true;}
 }
 function filter(preferred){
  const q=search.value.trim().toLowerCase();list.replaceChildren();
  for(const t of tools.filter(v=>(!category.value||group(v)===category.value)&&(group(v)+' '+v.name+' '+(v.title||'')+' '+(v.description||'')).toLowerCase().includes(q))){
   const o=el('option',(t.title?t.title+' · ':'')+t.name);o.value=t.name;list.append(o);}
  if(preferred&&[...list.options].some(o=>o.value===preferred))list.value=preferred;else list.selectedIndex=list.options.length?0:-1;
  renderForm();
 }
 async function check(){
  const st=await call('status');connect.hidden=st.connected;refresh.hidden=logout.hidden=!st.connected;details.hidden=history.hidden=!st.connected;
  status.textContent=st.connected?'已连接 LibTV。可先检查身份，再绑定唯一的目标项目。':st.pending?'请在浏览器完成授权，随后返回此窗口。':'用自己的 LibTV 账户授权后，可查看和操作该账户开放的工具。';
  if(st.pending&&!authTimer)authTimer=setInterval(()=>{if(!running&&!closed)job(async()=>{if((await check()).connected)await load();});},1800);
  if(!st.pending&&authTimer){clearInterval(authTimer);authTimer=null;}return st;
 }
 async function load(){
  const data=await call('list');tools=data.tools||[];guide.textContent=data.instructions||'';flow.hidden=!guide.textContent;
  const previous=category.value;category.replaceChildren();const all=el('option','全部类别');all.value='';category.append(all);
  for(const g of [...new Set(tools.map(group))]){const op=el('option',g);op.value=g;category.append(op);}
  if([...category.options].some(o=>o.value===previous))category.value=previous;
  filter();presets.replaceChildren();for(const [key,label] of [['doctor','检查身份'],['list_projects','列出项目'],['project_list','列出项目'],['target_project','绑定目标项目']]){
   if(tools.some(t=>t.name===key))presets.append(action(label,()=>{category.value='';search.value='';filter(key);}));
  }
  status.textContent='当前账户开放 '+tools.length+' 项工具';await refreshJobs(currentJob);
 }
 async function refreshJobs(prefer){
  const data=await call('history');if(closed)return;hist.replaceChildren();
  for(const v of data.jobs){const o=el('option',states[v.state]+' · '+v.name+' · '+new Date(v.created*1000).toLocaleTimeString('zh-CN'));o.value=v.id;hist.append(o);}
  currentJob=data.jobs.some(j=>j.id===prefer)?prefer:data.jobs[0]?.id||'';
  if(!currentJob){receipt.textContent='尚未提交工具调用。';files.replaceChildren();result.textContent='';return;}
  hist.value=currentJob;await readJob(currentJob);
 }
 function resultNode(j,key,type,asset,text){
  const previous=(ctx.getNodes?.()||ctx.nodes).find(n=>n.officialReceipt?.job===j.id&&n.officialReceipt.key===key);
  if(previous){s.msg.textContent='此结果已在当前画布。';return;}
  const patch={title:asset?.name||j.name+' · 工具结果',officialReceipt:{job:j.id,key}};if(asset){patch.asset=asset;patch.assetId=asset.id;}if(text)patch.text=text;
  ctx.addNode(type,patch,[]);s.msg.textContent='已放入画布。';
 }
 async function readJob(id){
  const j=await call('job',{id});if(id!==currentJob||closed)return;receipt.replaceChildren();files.replaceChildren();
  receipt.append(el('p',(states[j.state]||j.state)+' · '+j.message),el('small','调用 '+j.id+(j.taskId?'　任务 '+j.taskId:'')+(j.idempotencyKey?'　幂等键 '+j.idempotencyKey:'')));
  if(['waiting','uncertain','reported_error'].includes(j.state))receipt.append(action('查询原任务进度',()=>job(async()=>{await call('recover',{id});await readJob(id);})));
  const out=JSON.stringify(j.result||{},null,2);result.textContent=out==='{}'?'':out.length<=120000?out:out.slice(0,120000)+'\n（面板仅显示前 12 万字符）';
  for(const file of j.assets||[])files.append(action('取回 '+file.name,()=>job(async()=>{const a=await call('deliver',{id,index:file.index,confirmed:true});
   const kind=a.type.split('/')[0];resultNode(j,'file-'+file.index,['audio','video','image'].includes(kind)?kind:'file',a);await ctx.flush();})));
  for(const [i,link] of (j.links||[]).entries())files.append(action('读取资源 '+link.name,()=>job(async()=>{await call('read-resource',{id,index:i});await readJob(id);})));
  if(j.result?.content?.some(r=>r.type==='text'&&r.text)){
   files.append(action('把文字结果放入画布',()=>job(async()=>{const txt=j.result.content.filter(r=>r.type==='text'&&r.text).map(r=>r.text).join('\n');
    resultNode(j,'text','text',null,txt);await ctx.flush();})));
  }
  if(j.uploadPossible){
   const nodes=(ctx.getNodes?.()||ctx.nodes).filter(n=>n.assetId);
   const uploadNode=select([['','选择要上传的本地素材'],...nodes.map(n=>[n.id,n.title])]);
   files.append(uploadNode,action('按凭证上传所选素材',()=>job(async()=>{if(!uploadNode.value)throw Error('请先选择本地素材。');
    const u=await call('upload',{id,nodeId:uploadNode.value,confirmed:true});s.msg.textContent='已传输 '+u.size+' 字节。请用原凭证继续 upload_complete 和 upload_media。';})));
  }
  clearTimeout(pollTimer);if(['queued','calling','checking'].includes(j.state))pollTimer=setTimeout(()=>{if(!closed)readJob(id).catch(e=>s.msg.textContent=e.message);},1600);
 }
 async function job(fn){if(running)return;running=true;s.msg.textContent='';controls.inert=details.inert=history.inert=true;s.close.disabled=true;try{await fn();}catch(e){s.msg.textContent=e.message;}finally{controls.inert=details.inert=history.inert=false;s.close.disabled=false;running=false;}}
 jsonTab.addEventListener('toggle',()=>{if(jsonTab.open&&!rawMode){try{raw.value=JSON.stringify(argumentsForTool(),null,2);}catch{}rawMode=true;}else if(!jsonTab.open&&rawMode){try{const args=JSON.parse(raw.value||'{}');for(const [k,,n] of fields)n.value=args[k]==null?'':typeof args[k]==='string'?args[k]:JSON.stringify(args[k]);}catch{}rawMode=false;}});
 search.oninput=category.onchange=()=>filter();list.onchange=renderForm;form.oninput=raw.oninput=reset;hist.onchange=()=>{currentJob=hist.value;job(()=>readJob(currentJob));};
 s.d.addEventListener('cancel',e=>{if(running)e.preventDefault();});
 details.append(presets,field('分类',category),field('搜索工具',search),list,description,form,jsonTab,run,warnings,flow);
 history.className='official-tools-form';history.append(field('调用记录',hist),action('刷新记录',()=>job(()=>refreshJobs(currentJob))),receipt,files,result);
 details.hidden=history.hidden=true;s.body.append(status,controls,details,history);
 await job(async()=>{if((await check()).connected)await load();});try{await s.done;}finally{closed=true;clearInterval(authTimer);clearTimeout(pollTimer);}
}};

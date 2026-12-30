'use strict';
window.StudioBatch={async open(c){
 const {sheet,el,action,field,select}=StudioKit,s=sheet('批量工作流与模型对比'),kindNames={image:'图片',video:'视频',audio:'音频',text:'文本',script:'剧本'},cloud=(op,args)=>c.api('/api/cloud/'+op,'POST',args);
 let token=null,running=false,snapshot=null,output=new Set(),active=true;const list=el('div',null,'batch-nodes'),preview=el('div',null,'batch-steps'),history=el('div'),controls=el('div',null,'actions'),details=el('details'),models=el('div',null,'batch-models');
 const start=action('确认提交生成',()=>job(submit),'accent'),plan=action('预览所选工作流',()=>job(prepare));
 const src=select(c.nodes.filter(n=>kindNames[n.type]).map(n=>[n.id,n.title]));const choice=c.selectedIds.find(id=>c.nodes.some(n=>n.id===id&&kindNames[n.type]));if(choice)src.value=choice;
 const state=c.getState();const selected=c.selectedIds.length?c.selectedIds:(state.targets||[]);for(const id of selected)if(c.nodes.find(n=>n.id===id)?.model)output.add(id);
 if(!output.size)for(const n of c.nodes)if(n.model&&!c.edges.some(e=>e.from===n.id))output.add(n.id);
 const byId=id=>c.getNodes().find(n=>n.id===id);
 async function job(fn){if(running)return;running=true;s.msg.textContent='';s.body.inert=true;s.close.disabled=true;try{await fn();}catch(e){s.msg.textContent=e.message;}finally{running=false;s.body.inert=false;s.close.disabled=false;}}
 function reset(){token=null;start.hidden=true;preview.replaceChildren();}
 function render(){list.replaceChildren();for(const n of c.getNodes().filter(n=>kindNames[n.type])){
  const label=el('label'),cb=el('input');cb.type='checkbox';cb.checked=output.has(n.id);cb.onchange=()=>{cb.checked?output.add(n.id):output.delete(n.id);reset();};
  label.append(cb,el('span',n.title),el('small',n.model||'尚未选模型'));list.append(label);
 }if(!list.childElementCount)list.append(el('p','请先添加生成节点并为节点选择模型。'));}
 async function prepare(){reset();await c.flush();snapshot=new Map(c.getNodes().map(n=>[n.id,{text:n.text,prompt:n.prompt,assetId:n.assetId}]));
  const data=await cloud('preview',{projectId:c.projectId,name:c.projectName,nodes:c.getNodes(),edges:c.edges,targets:[...output]});const gs=data.steps.filter(x=>x.action==='generate');
  preview.append(el('strong',gs.length+' 项生成 · '+data.steps.length+' 个独立步骤'));for(const t of data.steps)preview.append(el('p',t.title+'　'+(t.action==='generate'?t.model+' × '+t.count:t.action==='upload'?'上传 '+t.file:'读取文本')+(t.excerpt?'\n'+t.excerpt:'')));
  preview.append(el('p',gs.every(v=>v.estimate!=null)?'手填单价预算约 '+gs.reduce((v,x)=>v+x.estimate,0)+' 积分。':'本次实际费用以 LibTV 账户为准。'));token=data.token;start.hidden=false;
  await c.saveState({targets:[...output]});}
 async function submit(){if(!token)return;const saved=token;start.hidden=true;token=null;try{const j=await cloud('run',{token:saved,confirmed:true});s.msg.textContent='已提交。可在运行记录中查看进度并取回结果。';await records();}catch(e){await records();throw e;}}
 async function records(){const {jobs}=await cloud('history',{projectId:c.projectId});if(!active)return;history.replaceChildren();for(const item of jobs){
  const row=el('div',null,'actions'),label=el('span',new Date(item.created*1000).toLocaleTimeString()+' · '+item.message);row.append(label);
  if(Object.keys(item.results||{}).length)row.append(action('取回画布',()=>job(async()=>{const j=await cloud('job',{id:item.id});window.CanvasTools.applyResults({...c,nodes:c.getNodes()},j,snapshot);await c.flush();s.msg.textContent='已核对任务结果。';})));history.append(row);
 }if(!jobs.length)history.append(el('p','当前工程还没有运行记录。'));}
 const read=action('读取可比模型',()=>job(async()=>{models.replaceChildren();const n=byId(src.value);if(!n)throw Error('请先选择原始节点。');
  const {models:available}=await cloud('models',{type:n.type});for(const m of available){const cb=el('input'),l=el('label');cb.type='checkbox';cb.value=m.name;l.append(cb,el('span',m.name));models.append(l);}
  if(!available.length)throw Error('这个类型当前没有可用模型。');}));
 const duplicate=action('建立对比节点',()=>job(async()=>{const n=byId(src.value),values=[...models.querySelectorAll(':checked')].map(x=>x.value);
  if(!n||!values.length)throw Error('请勾选要比较的模型。');const before=c.getNodes().length;
  const inputs=c.edges.filter(e=>e.to===n.id).map(e=>e.from),nodes=values.map((model,i)=>({id:'model-'+i,type:n.type,title:n.title+' · '+model,text:n.text||'',prompt:n.prompt||n.text||'',model,params:{},x:0,y:i*218}));
  c.addGraph({nodes,edges:[],groups:[],sourceIds:inputs});output=new Set(c.getNodes().slice(before).map(x=>x.id));reset();render();await c.flush();s.msg.textContent='对比节点已建立。可预览各分支的输入和模型后再运行。';}));
 src.onchange=()=>models.replaceChildren();details.append(el('summary','用同一提示词和输入比较多个模型'),field('原始节点',src),read,models,duplicate);controls.append(plan,start);start.hidden=true;
 s.d.addEventListener('cancel',e=>{if(running)e.preventDefault();});s.body.append(details,el('h3','输出节点'),list,controls,preview,el('h3','工程运行记录'),action('刷新运行记录',()=>job(records)),history);render();await job(records);await s.done;active=false;
}};

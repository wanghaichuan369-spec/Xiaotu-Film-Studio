'use strict';
window.StudioReview={async open(ctx){
 const {el,sheet,action,select,field}=StudioKit,s=sheet('审阅与分享'),state=ctx.getState();let notes=Array.isArray(state.notes)?state.notes:[],busy=false;
 const scope=select([['all','整个工程'],['selection','本次选中的 '+ctx.selectedIds.length+' 个节点']]),node=select(ctx.nodes.map(n=>[n.id,n.title]));
 if(ctx.selectedIds.length){scope.value='selection';node.value=ctx.selectedIds[0];}
 const input=el('textarea'),list=el('div',null,'review-list'),author=el('input'),bar=el('div',null,'actions'),live=el('div',null,'review-live'),link=el('input'),file=el('input'),net=select([['loopback','仅本机浏览器'],['lan','同一局域网']]);
 link.readOnly=true;link.setAttribute('aria-label','审阅链接');file.type='file';file.accept='.json';file.hidden=true;author.value=state.author||'导演';input.rows=2;
 const ids=()=>{if(scope.value==='selection'&&!ctx.selectedIds.length)throw Error('请先选中要分享的节点。');return scope.value==='selection'?ctx.selectedIds:[];};
 const save=async()=>{await ctx.saveState({notes,author:author.value});await ctx.flush();};
 function job(fn){return async()=>{if(busy)return;busy=true;s.body.inert=true;s.close.disabled=true;try{await fn();}catch(e){s.msg.textContent=e.message;}finally{busy=false;s.body.inert=false;s.close.disabled=false;}};}
 const call=(act,data={})=>ctx.api('/api/review/'+act,'POST',{...data,projectId:ctx.projectId});
 function render(){list.replaceChildren();const names=new Map(ctx.nodes.map(n=>[n.id,n.title]));for(const n of notes.slice().reverse()){
  const row=el('article');row.append(el('strong',(names.get(n.nodeId)||'已移除节点')+' · '+n.author),el('p',n.text),action(n.resolved?'重新打开':'标为已处理',job(async()=>{n.resolved=!n.resolved;await save();render();})));if(n.resolved)row.className='resolved';list.append(row);
 }if(!notes.length)list.append(el('p','还没有审阅意见。'));}
 function merge(incoming){if(!Array.isArray(incoming)||incoming.length>3000)throw Error('意见数据格式无效。');let count=0;const known=new Set(notes.map(n=>n.id));for(const n of incoming){
  if(!n||typeof n.id!=='string'||n.id.length>100||typeof n.nodeId!=='string'||typeof n.text!=='string'||!n.text.trim()||n.text.length>4000||known.has(n.id))continue;
  // Keep the author's original ID for offline and live delivery deduplication.
  const duplicate=notes.some(v=>v.nodeId===n.nodeId&&v.text===n.text&&v.author===n.author&&Math.abs((+v.time||0)-(+n.time||0))<2000);
  if(!duplicate){notes.push({id:n.id,nodeId:n.nodeId,text:n.text.trim(),author:String(n.author||'审阅者').slice(0,80),time:+n.time||Date.now(),resolved:false});count++;}known.add(n.id);
 }return count;}
 file.onchange=job(async()=>{const f=file.files[0];if(!f)return;if(f.size>5*1024*1024)throw Error('意见文件过大。');const data=JSON.parse(await f.text());if(data.format!=='sundao.review'||data.projectId!==ctx.projectId)throw Error('这份意见不属于当前画布工程。');const count=merge(data.notes);await save();render();file.value='';s.msg.textContent='已导入 '+count+' 条新意见。';});
 const ticket=el('p'),start=action('开始共享',job(async()=>{await ctx.flush();await show(await call('start',{scope:net.value,nodeIds:ids()}));})),end=action('结束共享',job(async()=>show(await call('stop')))),copy=action('复制链接',job(async()=>{link.select();if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(link.value);s.msg.textContent='已复制，可发送给审阅者。';return;}catch{}}if(!document.execCommand('copy'))throw Error('请按 ⌘C 复制已选中的链接。');}));
 function show(data){start.hidden=!!data.active;net.disabled=!!data.active;end.hidden=link.hidden=copy.hidden=!data.active;link.value=data.url||'';ticket.textContent=data.active?'正在共享版本 '+data.revision+'，有效至 '+new Date(data.expires*1000).toLocaleTimeString()+'。退出画布也会结束共享。':'共享所选节点的当前版本，链接一小时有效。局域网模式使用 HTTP，适合可信网络内的看片。';}
 live.append(el('h3','实时审阅'),field('可访问范围',net),ticket,link,start,copy,end);
 bar.append(action('导出离线审阅包',job(async()=>{const selected=ids();await ctx.flush();const {ticket}=await call('package',{nodeIds:selected});const a=el('a');a.href='/api/review/package/'+ticket;a.download=ctx.projectName+'-审阅.zip';document.body.append(a);a.click();a.remove();s.msg.textContent='解压后打开 index.html 即可审阅，可将导出的意见文件带回此处。';})),action('导入意见文件',()=>file.click()),action('接收实时意见',job(async()=>{const data=await call('notes'),c=merge(data.notes);await save();render();s.msg.textContent='已收取 '+c+' 条新意见。';})));
 s.d.addEventListener('cancel',e=>{if(busy)e.preventDefault();});s.body.append(field('分享内容',scope),bar,file,live,el('h3','节点批注'),field('节点',node),field('署名',author),field('意见',input),action('记录批注',job(async()=>{if(!node.value||!input.value.trim())throw Error('请选择节点并填写意见。');if(input.value.length>4000)throw Error('单条意见最多 4000 字。');notes.push({id:crypto.randomUUID(),nodeId:node.value,text:input.value.trim(),author:author.value||'导演',time:Date.now(),resolved:false});await save();input.value='';render();})),list);render();await job(async()=>show(await call('status')))();return s.done;
}};

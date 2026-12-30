'use strict';
(async()=>{
 const $=x=>document.getElementById(x),el=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
 const live=location.protocol!=='file:';
 try{
  if(live&&location.hash){const r=await fetch('/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:location.hash.slice(1)})});if(!r.ok)throw Error('共享链接无效或已到期。');history.replaceState(null,'',location.pathname);}
  await new Promise((ok,no)=>{const script=el('script');script.src='project-data.js';script.onload=ok;script.onerror=()=>no(Error('无法打开审阅数据。请解压完整的审阅包，或重新打开完整共享链接。'));document.head.append(script);});
  const p=window.screeningData;let idx=0,notes=[];const key='sun-screening-'+p.projectId+'-'+p.revision;
  try{notes=JSON.parse(localStorage.getItem(key)||'[]');if(!Array.isArray(notes))notes=[];}catch{}
  $('meta').textContent=p.nodes.length+' 个节点 · 版本 '+p.revision;document.querySelector('h1').textContent=p.name;$('save').hidden=false;$('editor').hidden=false;
  function render(){const n=p.nodes[idx];$('title').textContent=n.title;$('text').textContent=n.text||'';$('view').replaceChildren();
   if(n.asset){const a=n.asset,kind=a.type.split('/')[0];if(['video','audio','image'].includes(kind)&&a.type!=='image/svg+xml'){const m=el(kind==='image'?'img':kind);m.src=a.src;if(kind!=='image'){m.controls=true;m.preload='metadata';}$('view').append(m);}else{const l=el('a','下载 '+a.name);l.href=a.src;l.download=a.name;$('view').append(l);}}
   for(const [i,r] of (n.rows||[]).entries())$('view').append(el('p',(i+1)+'. '+(typeof r==='string'?r:Object.values(r||{}).filter(v=>typeof v==='string'||typeof v==='number').join(' · '))));
   $('notes').replaceChildren(...notes.filter(v=>v.nodeId===n.id).map(x=>el('li',x.author+' · '+x.text)));[...$('list').children].forEach((e,i)=>e.classList.toggle('active',idx===i));}
  p.nodes.forEach((n,i)=>{const b=el('button',(i+1)+'　'+n.title);b.onclick=()=>{idx=i;render();};$('list').append(b);});render();
  let draft=null;$('add').onclick=async()=>{const text=$('note').value.trim();if(!text)return;const n=p.nodes[idx],author=$('author').value.trim()||'审阅者';
   if(!draft||draft.text!==text||draft.nodeId!==n.id||draft.author!==author)draft={id:Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join(''),nodeId:n.id,text,author,time:Date.now()};
   $('add').disabled=true;try{if(live){const r=await fetch('/comments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)});if(!r.ok)throw Error('发送失败，可重试，或导出意见后交给制作人。');}
    notes.push(draft);draft=null;try{localStorage.setItem(key,JSON.stringify(notes));}catch{}$('note').value='';$('status').textContent=live?'意见已送达工作室。':'已记录，完成后请导出意见文件。';render();
   }catch(e){$('status').textContent=e.message;}finally{$('add').disabled=false;}};
  $('save').onclick=()=>{const items=draft?[...notes,draft]:notes;const a=el('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({format:'sundao.review',projectId:p.projectId,revision:p.revision,notes:items},null,2)],{type:'application/json'}));a.download=p.name+'-审阅意见.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),15000);};
 }catch(e){$('title').textContent=e.message;}
})();

'use strict';
window.StudioShots={async open(ctx){
 const {el,sheet,action,select,field,download}=StudioKit,s=sheet('分镜表');s.d.classList.add('shot-sheet');
 const columns=[['title','镜头'],['duration','秒'],['scene','场景'],['shotSize','景别'],['visual','画面与动作'],['camera','运镜'],['dialogue','对白与声音'],['prompt','图像提示词']];
 const aliases={title:['shotName','镜头名','镜号'],visual:['description','画面','画面内容','action','内容'],scene:['场景'],shotSize:['景别'],duration:['时长'],prompt:['图像提示词','imagePrompt'],camera:['运镜','运动'],dialogue:['对白','声音']};
 const scripts=ctx.nodes.filter(n=>n.type==='script');let node=null,rows=[],dirty=false,sequence=0;
 const picker=select([['','新建分镜表'],...scripts.map(n=>[n.id,n.title])]);picker.value=ctx.selectedIds.find(id=>scripts.some(n=>n.id===id))||scripts[0]?.id||'';
 const grid=el('div',null,'shot-grid'),bar=el('div',null,'actions'),selection=new Set();
 const blank=()=>({title:'镜头 '+(++sequence),duration:4,scene:'',shotSize:'',visual:'',camera:'',dialogue:'',prompt:''});
 function fromRow(r,i){const obj=typeof r==='string'?{visual:r}:{...r};for(const [k] of columns){if(obj[k]==null){const key=aliases[k]?.find(a=>obj[a]!=null);obj[k]=key?obj[key]:k==='duration'?4:k==='title'?'镜头 '+(i+1):'';}}return obj;}
 function choose(){node=scripts.find(n=>n.id===picker.value)||null;const saved=node?.rows||node?.result?.rows||[];sequence=0;rows=saved.length?saved.map(fromRow):[];sequence=rows.length;selection.clear();dirty=false;draw();}
 function store(){if(!dirty&&node)return node;if(!rows.length&&!node)return null;
  if(rows.some(r=>!Number.isFinite(+r.duration)||+r.duration<=0))throw Error('每个镜头的时长必须大于零。');
  const data=rows.map(r=>({...r,duration:+r.duration}));if(!node){node=ctx.addNode('script',{title:'分镜表',rows:data});scripts.push(node);const o=el('option',node.title);o.value=node.id;picker.append(o);picker.value=node.id;}else ctx.updateNode(node.id,{rows:data},true);
  dirty=false;return node;}
 function draw(){grid.replaceChildren();const table=el('table'),head=el('thead'),tr=el('tr');tr.append(el('th','选'));for(const [,title] of columns)tr.append(el('th',title));tr.append(el('th','行操作'));head.append(tr);table.append(head);const body=el('tbody');
  rows.forEach((r,i)=>{const line=el('tr'),check=el('input');check.type='checkbox';check.checked=selection.has(r);check.setAttribute('aria-label','选择第 '+(i+1)+' 镜');check.onchange=()=>check.checked?selection.add(r):selection.delete(r);const first=el('td');first.append(check);line.append(first);
   for(const [k,title] of columns){const td=el('td'),input=el(k==='duration'?'input':'textarea');if(k==='duration'){input.type='number';input.step='0.1';input.min='0.1';}else input.rows=2;input.value=r[k]??'';input.setAttribute('aria-label',title+' '+(i+1));input.oninput=()=>{r[k]=input.value;dirty=true;};td.append(input);line.append(td);}
   const tools=el('td');for(const [txt,delta] of [['↑',-1],['↓',1],['×',0]]){const b=action(txt,()=>{if(!delta){rows.splice(i,1);selection.delete(r);}else [rows[i],rows[i+delta]]=[rows[i+delta],rows[i]];dirty=true;draw();});b.disabled=(delta<0&&!i)||(delta>0&&i===rows.length-1);b.title=delta<0?'上移':delta>0?'下移':'删除此行';tools.append(b);}line.append(tools);body.append(line);
  });table.append(body);grid.append(table);if(!rows.length)grid.append(el('p','添加第一镜，或导入已有的分镜 CSV。'));}
 function parseCSV(text){let rows=[],row=[],part='',quote=false;const t=text.replace(/^\uFEFF/,'');for(let i=0;i<t.length;i++){const c=t[i];
  if(c==='"'){if(quote&&t[i+1]==='"'){part+='"';i++;}else quote=!quote;}else if(c===','&&!quote){row.push(part);part='';}else if((c==='\n'||c==='\r')&&!quote){if(c==='\r'&&t[i+1]==='\n')i++;row.push(part);rows.push(row);row=[];part='';}else part+=c;
 }if(quote)throw Error('CSV 引号未闭合。');if(part||row.length){row.push(part);rows.push(row);}return rows;}
 function wrap(fn){return async()=>{try{await fn();}catch(e){s.msg.textContent=e.message;}};}
 const file=el('input');file.type='file';file.accept='.csv,text/csv';file.hidden=true;file.onchange=wrap(async()=>{const f=file.files[0];if(!f)return;if(f.size>2*1024*1024)throw Error('CSV 超过 2 MB。');const [labels,...data]=parseCSV(await f.text());
  const keys=(labels||[]).map(v=>columns.find(([k,t])=>[k,t,...(aliases[k]||[])].includes(v.trim()))?.[0]);if(!keys.some(Boolean))throw Error('没有识别出表头，可先导出 CSV 查看列名。');
  const imported=data.filter(row=>row.some(x=>x.trim())).map((row,i)=>fromRow(Object.fromEntries(row.flatMap((v,j)=>keys[j]?[[keys[j],v]]:[])),rows.length+i));
  if(rows.length+imported.length>500)throw Error('单张分镜表最多 500 镜。');rows.push(...imported);sequence=rows.length;dirty=true;file.value='';draw();});
 function spawn(type){const list=selection.size?rows.filter(r=>selection.has(r)):rows;if(!list.length)throw Error('请先添加镜头。');
  const src=store();const parentX=src.x+315;list.forEach((r,i)=>ctx.addNode(type,{title:r.title+' · '+(type==='image'?'画面':'视频'),text:[r.prompt||r.visual,r.shotSize,r.camera,r.dialogue].filter(Boolean).join('，'),x:parentX,y:src.y+i*215},[src.id]));return ctx.flush().then(()=>s.msg.textContent='已在画布建立 '+list.length+' 个关联节点。');}
 picker.onchange=()=>{const next=picker.value;try{if(dirty)store();picker.value=next;choose();}catch(e){picker.value=node?.id||'';s.msg.textContent=e.message;}};
 bar.append(action('添加一镜',()=>{if(rows.length>=500){s.msg.textContent='单表最多 500 镜。';return;}rows.push(blank());dirty=true;draw();}),action('导入 CSV',()=>file.click()),action('导出 CSV',wrap(()=>{const csv=[columns.map(c=>c[1]),...rows.map(r=>columns.map(([k])=>r[k]))].map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');download(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}),(node?.title||'分镜表')+'.csv');})),action('建立图片节点',wrap(()=>spawn('image'))),action('建立视频节点',wrap(()=>spawn('video'))));
 const finish=wrap(async()=>{if(dirty)store();await ctx.flush();s.d.close();});s.close.replaceWith(action('保存并关闭',finish));s.d.addEventListener('cancel',e=>{e.preventDefault();finish();});s.body.append(field('剧本节点',picker),bar,file,grid);choose();return s.done;
}};

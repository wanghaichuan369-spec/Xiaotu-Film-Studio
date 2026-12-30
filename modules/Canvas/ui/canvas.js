'use strict';
(() => {
const $ = (s, el=document) => el.querySelector(s);
const $$ = (s, el=document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = name => '<svg class="ic" aria-hidden="true"><use href="#i-'+esc(name)+'"></use></svg>';
$$('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon));
const kinds = {
 text:{name:'文本',icon:'notes',color:'#cce2a4',hint:'写下创意、提示词或制作备注'},
 script:{name:'剧本',icon:'script',color:'#e8c89d',hint:'写下场景、动作与对白'},
 image:{name:'图片',icon:'photo',color:'#a9cbd9',hint:'导入参考图，或设置图片生成任务'},
 video:{name:'视频',icon:'movie',color:'#dbb4ad',hint:'导入片段，或设置视频生成任务'},
 audio:{name:'音频',icon:'headphones',color:'#c7b7d9',hint:'导入对白、配乐或环境音'},
 file:{name:'文件',icon:'file-text',color:'#bfc7bc',hint:'导入制作资料'}
};
const kind = type => kinds[type] || kinds.file;
const templates = [
 {name:'剧本到分镜',desc:'把场景描述、视觉参考与镜头预演连成一条工作流。',nodes:[['script','场景剧本','写下场景、角色目标和动作。',0,0],['image','视觉参考','确定角色、空间与光线。',1,0],['video','镜头预演','记录景别、运镜与时长。',2,0]],edges:[[0,1],[1,2]]},
 {name:'声画合成',desc:'分别准备画面与声音，在一个成片节点汇合。',nodes:[['video','画面素材','',0,0],['audio','声音素材','',0,1],['video','合成片段','',1,.5]],edges:[[0,2],[1,2]]},
 {name:'角色与场景',desc:'用两份独立参考共同约束一个镜头。',nodes:[['image','角色参考','',0,0],['image','场景参考','',0,1],['text','镜头提示词','',1,.5],['image','镜头画面','',2,.5]],edges:[[0,2],[1,2],[2,3]]}
];
const stage=$('#stage'), world=$('#world'), panel=$('#inspector'), dlg=$('#dialog'), menu=$('#menu');
const uuid=()=>crypto.randomUUID(), copy=o=>JSON.parse(JSON.stringify(o)), clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const emptyDoc=()=>({nodes:[],edges:[],groups:[],viewport:{x:48,y:100,zoom:1}});
let project=null, graph=emptyDoc(), selected=new Set(), edgeId='', groupId='', mode='select', armed=null;
let undoStack=[], redoStack=[], change=0, saved=0, saveTimer=null, ongoing=null, conflict=false;
let toolBusy=0, mapShown=true, dragging=null, space=false, clipboard=null, copiedTimes=0, projectSwitch=false;
let addPoint=null, stagePoint=null, area=null, renderFrame=0, toastTimer=0, fieldEdit=null, targetAssetNode=null, dropAt=null;
let mediaLead=null,wireMenu=null;
let modalGeneration=0, materialCache=new Map(), defaultRef=null, mapTransform=null, leaveBlock=false;
const byId=id=>graph.nodes.find(n=>n.id===id);
const assetById=id=>materialCache.get(id)||null;
const assetOf=n=>assetById(n?.assetId)||n?.asset||null;
const mediaURL=a=>a?.id?'/api/assets/'+encodeURIComponent(a.id)+'/content':'';
const mediaType=a=>(a?.type||'').split('/')[0];
const isMediaNode=n=>n?.type==='image'||n?.type==='video';
const readableBytes=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.round((n||0)/1024))+' KB';
const button=(act,label,ic='',cls='')=>'<button class="'+cls+'" data-action="'+act+'">'+(ic?icon(ic):'')+esc(label)+'</button>';
const toast=text=>{clearTimeout(toastTimer);$('#toast').textContent=text;$('#toast').classList.add('on');toastTimer=setTimeout(()=>$('#toast').classList.remove('on'),3500);};
function report(error){if(error?.message)toast(error.message);else toast(String(error));}
async function api(path,method='GET',body,raw=false){
 const opts={method,cache:'no-store'};
 if(body!==undefined){opts.body=raw?body:JSON.stringify(body);if(!raw)opts.headers={'Content-Type':'application/json'};}
 const res=await fetch(path,opts);
 if(!res.ok){let err;try{err=await res.json();}catch{} const ex=new Error(err?.error||'请求失败（'+res.status+'）');ex.status=res.status;throw ex;}
 return res.status===204?null:res.json();
}
function normalize(doc){
 const g=doc && typeof doc==='object'?copy(doc):{};
 for(const key of ['nodes','edges','groups'])if(!Array.isArray(g[key]))g[key]=[];
 if(!g.studio||typeof g.studio!=='object'||Array.isArray(g.studio))g.studio={};
 g.nodes=g.nodes.filter(n=>n&&typeof n.id==='string').map(n=>({...n,x:Number.isFinite(n.x)?n.x:0,y:Number.isFinite(n.y)?n.y:0}));
 const ids=new Set(g.nodes.map(n=>n.id));
 g.edges=g.edges.filter(e=>e&&ids.has(e.from)&&ids.has(e.to)).map(e=>({...e,id:e.id||uuid()}));
 g.groups=g.groups.filter(Boolean).map(v=>({...v,id:v.id||uuid(),nodeIds:(Array.isArray(v.nodeIds)?v.nodeIds:[]).filter(id=>ids.has(id))})).filter(v=>v.nodeIds.length);
 const v=g.viewport||{};g.viewport={x:Number.isFinite(v.x)?v.x:48,y:Number.isFinite(v.y)?v.y:100,zoom:clamp(+v.zoom||1,.12,3.5)};
 g.nodes.forEach(n=>{if(n.asset?.id&&n.asset.url)materialCache.set(n.asset.id,n.asset);});return g;
}
function status(msg,err=false){$('#saveState').textContent=msg;$('#saveState').classList.toggle('error',err);}
function mark(){change++;status('正在保存…');clearTimeout(saveTimer);saveTimer=setTimeout(()=>flush().catch(report),450);}
function snapshot(withView=false){
 const entry={nodes:graph.nodes,edges:graph.edges,groups:graph.groups,studio:graph.studio||{},
  focus:{ids:[...selected],edgeId,groupId,mediaLead}};
 if(withView)entry.viewport=graph.viewport;
 return JSON.stringify(entry);
}
function pushHistory(stack,entry){
 stack.push(entry);let chars=0;
 for(let i=stack.length-1;i>=0;i--){
  chars+=stack[i].length;
  if((chars>8*1024*1024||stack.length-i>45)&&i<stack.length-1){stack.splice(0,i+1);break;}
 }
}
function checkpoint(withView=false){pushHistory(undoStack,snapshot(withView));redoStack=[];fieldEdit=null;}
function changeGraph(fn,opts={}){checkpoint(opts.viewport);fn();mark();render(opts.inspector!==false);}
function fieldCheckpoint(key){if(fieldEdit!==key){checkpoint();fieldEdit=key;}}
async function flush(){
 clearTimeout(saveTimer);if(!project)return;
 if(ongoing){await ongoing;if(change>saved)return flush();return;}
 if(change<=saved)return;
 if(conflict)throw Error('此工程已有更新，请在项目菜单另存副本，或重新载入。');
 const seq=change, id=project.id, doc=copy(graph), revision=project.revision;
 ongoing=api('/api/projects/'+encodeURIComponent(id),'PUT',{name:project.name,revision,document:doc}).then(result=>{
  if(project?.id===id){project.revision=result.revision;project.updatedAt=result.updatedAt;saved=seq;status(change===saved?'已保存':'正在保存…');}
 }).catch(e=>{if(e.status===409){conflict=true;status('版本冲突 · 项目菜单',true);}else status('保存失败 · 可重试',true);throw e;}).finally(()=>ongoing=null);
 await ongoing;if(change>saved)return flush();
}
function busy(){return Boolean(toolBusy||window.CanvasTools?.isBusy?.()||window.StudioAgent?.isBusy?.()||window.StudioTimeline?.busy?.());}
window.canvasFlushForExit=async()=>{document.activeElement?.blur();await window.StudioFocus?.flush?.();await window.StudioTimeline?.flush?.();await window.StudioDirector?.flush?.();await window.StudioAgent?.flush?.();await window.CanvasTools?.flush?.();await flush();};
window.canvasPrepareToLeave=async()=>{
 if(window.studioImportBusy)return '请等待文件夹资产导入完成。';
 if(toolBusy&&document.querySelector('dialog[open]'))return '请先保存并关闭当前创作工具。';
 if(busy()||projectSwitch||leaveBlock)return '画布正在处理素材或切换工程，请稍后再试。';
 if(dlg.open&&$('#textForm'))return '当前名称还未提交，请先确定或取消。';
 try{await window.canvasFlushForExit();return null;}catch(e){return e.message;}
};
function setProject(p){
 if(project&&project.id!==p.id)window.dispatchEvent(new Event('workbench-project-changed'));
 materialCache=new Map((p.assets||[]).map(a=>[a.id,a]));
 project=p;graph=normalize(p.document);selected.clear();edgeId='';groupId='';armed=null;undoStack=[];redoStack=[];fieldEdit=null;change=saved=0;conflict=false;dragging=null;
 clearTimeout(saveTimer);closeMenu();closeDialog();$('#projectName').textContent=p.name;status('已保存');render();workspace.projectChanged(graph.tapDraft);
}
async function transition(action){
 if(projectSwitch)throw Error('工程正在切换。');
 if(busy())throw Error('素材正在处理，请稍后切换工程。');
 projectSwitch=true; $('main').inert=true; $('.top').inert=true;
 try{return await action();}finally{projectSwitch=false;$('main').inert=false;$('.top').inert=false;}
}
async function switchProject(id){
 if(!id)return false;
 return transition(async()=>{await flush();setProject(await api('/api/projects/'+encodeURIComponent(id)));return true;});
}
window.canvasOpenProject=async id=>{await window.canvasReady;return switchProject(id);};
function undo(redo){
 const from=redo?redoStack:undoStack,to=redo?undoStack:redoStack;
 if(!from.length||projectSwitch||dragging)return;
 const {focus,...documentState}=JSON.parse(from.pop());
 pushHistory(to,snapshot(!!documentState.viewport));
 Object.assign(graph,documentState);
 selected=new Set(focus.ids);edgeId=focus.edgeId;groupId=focus.groupId;mediaLead=focus.mediaLead;
 armed=null;fieldEdit=null;closeMenu();surface.escape();prune();mark();render();
}
function prune(){selected=new Set([...selected].filter(byId));if(!graph.edges.find(e=>e.id===edgeId))edgeId='';if(!graph.groups.find(g=>g.id===groupId))groupId='';}
function rect(){return stage.getBoundingClientRect();}
function screenPoint(ev){const r=rect();return{x:ev.clientX-r.left,y:ev.clientY-r.top};}
function toWorld(p){const v=graph.viewport;return{x:(p.x-v.x)/v.zoom,y:(p.y-v.y)/v.zoom};}
function center(){const r=rect();return toWorld({x:r.width/2-100,y:r.height/2-60});}
function nodeHeight(n){
 const measured=document.getElementById('node-'+n.id)?.offsetHeight;
 return measured||(assetOf(n)&&['image','video','audio'].includes(mediaType(assetOf(n)))?208:168);
}
function safeViewport(){
 const r=rect(), compact=r.width<=805;
 const reserved=compact?141:96;
 const top=Math.min(96,Math.max(54,r.height*.17));
 return {left:25,top,width:Math.max(100,r.width-50),height:Math.max(100,r.height-top-reserved)};
}
function bounds(nodes){
 if(!nodes.length)return null;let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
 for(const n of nodes){l=Math.min(l,n.x);t=Math.min(t,n.y);r=Math.max(r,n.x+244);b=Math.max(b,n.y+nodeHeight(n));}
 return {l,t,r,b,w:r-l,h:b-t};
}
function fit(nodes=graph.nodes){
 const b=bounds(nodes);
 if(!b){graph.viewport={x:48,y:100,zoom:1};}else{
  if(nodes===graph.nodes&&graph.groups.length){b.l-=16;b.w+=32;b.t-=38;b.h+=50;}
  const area=safeViewport();
  const z=clamp(Math.min(area.width/b.w,area.height/b.h),.12,1.35);
  graph.viewport={x:area.left+(area.width-b.w*z)/2-b.l*z,y:area.top+(area.height-b.h*z)/2-b.t*z,zoom:z};
 }paintViewport();mark();
}
function zoomAt(ratio,p){
 const v=graph.viewport, old=toWorld(p),z=clamp(v.zoom*ratio,.12,3.5);
 v.x=p.x-old.x*z;v.y=p.y-old.y*z;v.zoom=z;paintViewport();mark();
}
function nodeNew(type,patch={},point=center()){
 const base=kind(type);return {...patch,id:uuid(),type,title:patch.title||base.name,text:patch.text||'',x:Number.isFinite(patch.x)?patch.x:Math.round(point.x),y:Number.isFinite(patch.y)?patch.y:Math.round(point.y)};
}
function mkEdge(from,to){return {id:uuid(),from,to};}
function freeCardPosition(origin,linked){
 const stageRect=rect(),v=graph.viewport;
 const room=p=>!graph.nodes.some(n=>p.x<n.x+268&&p.x+268>n.x&&p.y<n.y+Math.max(210,nodeHeight(n))+14&&p.y+224>n.y);
 const visible=p=>p.x*v.zoom+v.x>=5&&p.y*v.zoom+v.y>=5&&(p.x+244)*v.zoom+v.x<=stageRect.width-5&&(p.y+210)*v.zoom+v.y<=stageRect.height-5;
 if(room(origin))return origin;
 for(let ring=1;;ring++){
  const choices=[];
  for(let i=-ring;i<=ring;i++){
   for(let j=-ring;j<=ring;j++){
    if(Math.max(Math.abs(i),Math.abs(j))!==ring||(linked&&i<0))continue;
    const p={x:origin.x+i*292,y:origin.y+j*246};
    if(!room(p))continue;
    const distance=Math.abs(i)+Math.abs(j);
    const alignment=linked?Math.abs(i):Math.abs(j);
    const backwards=i<0||j<0;
    choices.push({p,score:(visible(p) ? 0 : 10)+distance+alignment*0.3+(backwards ? 0.1 : 0)});
   }
  }
  if(choices.length)return choices.sort((a,b)=>a.score-b.score)[0].p;
 }
}
function revealCard(n){
 const area=safeViewport(),v=graph.viewport,left=n.x*v.zoom+v.x,top=n.y*v.zoom+v.y;
 const w=244*v.zoom,h=nodeHeight(n)*v.zoom;
 const x=clamp(left,area.left,Math.max(area.left,area.left+area.width-w));
 const y=clamp(top,area.top,Math.max(area.top,area.top+area.height-h));
 if(x!==left||y!==top){v.x+=x-left;v.y+=y-top;paintViewport();mark();}
}
function addNode(type,patch={},fromIDs=[]){
 const upstream=fromIDs.filter(byId).map(byId);
 let point=upstream.length?{x:Math.max(...upstream.map(n=>n.x))+304,y:upstream[0].y}:(addPoint||center());
 if(!addPoint&&!Number.isFinite(patch.x))point=freeCardPosition(point,upstream.length>0);
 const n=nodeNew(type,patch,point);changeGraph(()=>{graph.nodes.push(n);upstream.forEach(v=>graph.edges.push(mkEdge(v.id,n.id)));selected=new Set([n.id]);groupId=edgeId='';});addPoint=null;return n;
}
function connect(from,to){
 if(from===to||!byId(from)||!byId(to))return;
 if(graph.edges.some(e=>e.from===from&&e.to===to)){toast('这两个节点已连接。');return;}
 const todo=[to],seen=new Set();while(todo.length){const id=todo.pop();if(id===from){toast('此连接会形成循环。');return;}if(seen.has(id))continue;seen.add(id);graph.edges.filter(e=>e.from===id).forEach(e=>todo.push(e.to));}
 changeGraph(()=>graph.edges.push(mkEdge(from,to)));
}
function updateNode(id,patch,redrawTools=false){
 const n=byId(id);if(!n)return;const priorAsset=n.assetId, safe={...patch};delete safe.id;
 if(safe.asset?.id){materialCache.set(safe.asset.id,safe.asset);safe.assetId=safe.asset.id;}
 if(Object.keys(safe).every(k=>JSON.stringify(n[k])===JSON.stringify(safe[k])))return;
 fieldCheckpoint(id+':'+Object.keys(safe).sort().join(','));
 Object.assign(n,safe);mark();refreshCard(n);renderGroups();renderEdges();paintMap();refreshStats();
 if(defaultRef===id){for(const [key,selector] of [['text','#nodeText'],['title','#nodeTitle']]){
  const field=$(selector);if(field&&field!==document.activeElement&&typeof safe[key]==='string')field.value=safe[key];
 }}
 if(redrawTools||(defaultRef===id&&priorAsset!==n.assetId))renderInspector();
 if(priorAsset!==n.assetId)syncSurface();
}
function pruneGroups(){
 const ids=new Set(graph.nodes.map(n=>n.id));graph.groups=graph.groups.map(g=>({...g,nodeIds:g.nodeIds.filter(id=>ids.has(id))})).filter(g=>g.nodeIds.length);
}
function removeSelection(){
 if(!project||projectSwitch||dragging||busy()||document.querySelector('dialog[open]'))return;
 if(edgeId){
  changeGraph(()=>{graph.edges=graph.edges.filter(e=>e.id!==edgeId);edgeId='';});
  return;
 }
 const ids=new Set([...selected].filter(byId));
 if(!ids.size)return;
 const owner=project.id;
 const remove=()=>{
  if(project?.id!==owner||projectSwitch||busy()||![...ids].every(byId))return;
  changeGraph(()=>{
   graph.nodes=graph.nodes.filter(n=>!ids.has(n.id));
   graph.edges=graph.edges.filter(e=>!ids.has(e.from)&&!ids.has(e.to));
   selected.clear();groupId=edgeId='';armed=null;pruneGroups();
  });
  stage.focus({preventScroll:true});
 };
 if(ids.size===1)return remove();
 const wires=graph.edges.filter(e=>ids.has(e.from)||ids.has(e.to)).length;
 confirmDialog('删除选区','要从本画布移除 '+ids.size+' 个节点和 '+wires+' 条相关连线吗？可撤销，原素材会保留。',remove);
 $('#dialogBody [data-action=close]').focus();
}
function selectNodes(ids,g=''){selected=new Set(ids);groupId=g;edgeId='';fieldEdit=null;armed=null;render();}
function createGroup(){
 if(!selected.size)return;
 textDialog('节点分组','分组名称','新分组',value=>{changeGraph(()=>{for(const g of graph.groups)g.nodeIds=g.nodeIds.filter(id=>!selected.has(id));pruneGroups();const g={id:uuid(),name:value,nodeIds:[...selected]};graph.groups.push(g);groupId=g.id;});});
}
// Layout data is independent of node titles, prompts, media and edit order.
function arrangePlan(nodes,edges,groups,measure){
 const order=['script','text','file','image','audio','video'];
 const cards=new Map(nodes.map((n,i)=>[n.id,{id:n.id,i,rank:order.includes(n.type)?order.indexOf(n.type):order.length,
  w:244,h:Math.ceil(measure(n)),items:[{id:n.id,x:0,y:0}]}]));
 const compare=(a,b)=>a.rank-b.rank||a.i-b.i;
 const canvas=()=>({w:0,h:0,items:[]});
 function put(box,part,x,y){
  x=Math.round(x);y=Math.round(y);
  for(const item of part.items)box.items.push({id:item.id,x:item.x+x,y:item.y+y});
  box.w=Math.max(box.w,x+part.w);box.h=Math.max(box.h,y+part.h);
 }
 // A shelf for loose cards, disconnected flows and unusually wide fan-outs.
 function grid(parts,columns,gap=44){
  const out=canvas();
  if(!parts.length)return out;
  const width=columns?Infinity:Math.sqrt(parts.reduce((s,p)=>s+(p.w+gap)*(p.h+gap),0)*1.88)+90;
  let x=0,y=0,count=0;
  for(const p of parts){
   if(count&&(count===columns||x+p.w>width)){x=0;y=out.h+gap;count=0;}
   put(out,p,x,y);x+=p.w+gap;count++;
  }
  return out;
 }
 function arrange(parts,links){
  const loose=[],pending=new Set(),out=canvas();
  for(const p of parts){p.next=new Set();p.prev=new Set();}
  for(const [a,b] of links)if(a!==b){a.next.add(b);b.prev.add(a);}
  for(const p of parts)if(p.prev.size||p.next.size)pending.add(p);else loose.push(p);
  const flows=[];
  // Keep each connected pipeline together. Use iterative traversal for long graphs.
  while(pending.size){
   const start=pending.values().next().value,flow=[start];pending.delete(start);
   for(const p of flow)for(const set of [p.next,p.prev])for(const q of set)if(pending.delete(q))flow.push(q);
   const columns=[],remaining=new Set(flow);
   for(const p of flow){p.left=p.prev.size;p.center=0;}
   let frontier=flow.filter(p=>!p.left);
   while(remaining.size){
    // Imported cycles and interleaved groups can lack an initial source.
    if(!frontier.length)frontier=[remaining.values().next().value];
    const batch=frontier;frontier=[];
    for(const p of batch){
     remaining.delete(p);
     for(const next of p.next)if(remaining.has(next)&&--next.left===0)frontier.push(next);
    }
    const upstream=p=>{
     let sum=0,count=0;
     for(const q of p.prev)if(q.position!=null){sum+=q.position;count++;}
     return count?sum/count:0;
    };
    for(const p of batch)p.center=upstream(p);
    batch.sort((a,b)=>a.center-b.center||compare(a,b));
    batch.forEach((p,i)=>p.position=(i+.5)/batch.length);
    columns.push(grid(batch,batch.length>7?Math.ceil(Math.sqrt(batch.length/3)):1));
   }
   const tile=canvas(),height=columns.reduce((h,c)=>Math.max(h,c.h),0);
   for(const column of columns)put(tile,column,tile.items.length?tile.w+86:0,(height-column.h)/2);
   flows.push(tile);
  }
  if(flows.length)put(out,grid(flows,0,74),0,0);
  if(loose.length)put(out,grid(loose.sort(compare)),0,flows.length?out.h+72:0);
  return out;
 }
 // Collapse existing groups into padded blocks for the outer pass, laying out
 // each group's own internal links first. Never replace user group definitions.
 const member=new Map(),blocks=[];
 for(const g of groups){
  const set=[];
  for(const id of g.nodeIds)if(cards.has(id)&&!member.has(id)){
   set.push(cards.get(id));member.set(id,true);
  }
  if(!set.length)continue;
  set.sort(compare);
  const block={parts:set,links:[],rank:set[0].rank,i:set[0].i};
  for(const p of set)member.set(p.id,block);
  blocks.push(block);
 }
 for(const p of cards.values())if(!member.has(p.id)){member.set(p.id,p);blocks.push(p);}
 const outer=[];
 for(const e of edges){
  const from=member.get(e.from),to=member.get(e.to);
  if(!from||!to||e.from===e.to)continue;
  if(from!==to)outer.push([from,to]);
  else from.links.push([cards.get(e.from),cards.get(e.to)]);
 }
 for(const block of blocks)if(block.parts){
  const inside=arrange(block.parts,block.links);
  block.w=inside.w+32;block.h=inside.h+50;
  block.items=inside.items.map(p=>({id:p.id,x:p.x+16,y:p.y+38}));
 }
 const plan=arrange(blocks.sort(compare),outer).items;
 // Anchor to the first occupied row and column so a second click is a no-op.
 const left=plan.reduce((x,p)=>Math.min(x,p.x),Infinity),top=plan.reduce((y,p)=>Math.min(y,p.y),Infinity);
 const x0=Math.round(nodes.reduce((x,p)=>Math.min(x,p.x),Infinity));
 const y0=Math.round(nodes.reduce((y,p)=>Math.min(y,p.y),Infinity));
 for(const item of plan){item.x+=x0-left;item.y+=y0-top;}
 return plan;
}
function layout(){
 if(!graph.nodes.length)return toast('先添加节点，再整理画布。');
 if(projectSwitch||dragging||busy())return toast('请在当前操作完成后再整理画布。');
 const plan=arrangePlan(graph.nodes,graph.edges,graph.groups,nodeHeight);
 const positions=new Map(plan.map(p=>[p.id,p]));
 const order=plan.map(p=>p.id);
 const moved=graph.nodes.some(n=>positions.get(n.id).x!==n.x||positions.get(n.id).y!==n.y);
 if(moved||JSON.stringify(order)!==JSON.stringify(graph.studio.layoutOrder)){
  changeGraph(()=>{
   for(const n of graph.nodes){const p=positions.get(n.id);n.x=p.x;n.y=p.y;}
   graph.studio.layoutOrder=order;
  },{viewport:true});
 }
 fit();toast('已按连线和类型整理 '+order.length+' 个节点，可撤销');
}
function selectionData(ids=selected){
 const nodes=graph.nodes.filter(n=>ids.has(n.id));if(!nodes.length)return null;
 return {format:'sundao.canvas.selection',nodes:copy(nodes),edges:copy(graph.edges.filter(e=>ids.has(e.from)&&ids.has(e.to))),groups:copy(graph.groups.map(g=>({...g,nodeIds:g.nodeIds.filter(id=>ids.has(id))})).filter(g=>g.nodeIds.length))};
}
function pasteData(data,p=null){
 if(!data||data.format!=='sundao.canvas.selection'||!Array.isArray(data.nodes)||!data.nodes.length)return false;
 const source=normalize(data),b=bounds(source.nodes);if(!b)return false;
 const delta=p?{x:p.x-b.l,y:p.y-b.t}:{x:32*(++copiedTimes),y:32*copiedTimes};const ids=new Map();
 changeGraph(()=>{
  for(const n of source.nodes){const out={...n,id:uuid(),x:n.x+delta.x,y:n.y+delta.y};ids.set(n.id,out.id);graph.nodes.push(out);}
  for(const e of source.edges)if(ids.has(e.from)&&ids.has(e.to))graph.edges.push(mkEdge(ids.get(e.from),ids.get(e.to)));
  const roots=source.nodes.filter(n=>!source.edges.some(e=>e.to===n.id)),external=Array.isArray(data.sourceIds)?[...new Set(data.sourceIds)].filter(byId):[];
  for(const from of external)for(const n of roots)graph.edges.push(mkEdge(from,ids.get(n.id)));
  for(const g of source.groups)graph.groups.push({...g,id:uuid(),nodeIds:g.nodeIds.map(id=>ids.get(id))});
  selected=new Set(ids.values());edgeId=groupId='';
 });return true;
}
function applyTemplate(index){
 const t=templates[index];if(!t)return;closeDialog();const start=addPoint||center();if(graph.nodes.length)start.x=bounds(graph.nodes).r+76;
 changeGraph(()=>{const nodes=t.nodes.map(([ty,title,text,col,row])=>nodeNew(ty,{title,text},{x:start.x+col*318,y:start.y+row*220}));graph.nodes.push(...nodes);for(const [i,j] of t.edges)graph.edges.push(mkEdge(nodes[i].id,nodes[j].id));selected=new Set(nodes.map(n=>n.id));groupId=edgeId='';});
 fit();addPoint=null;
}
function card(n){
 const a=assetOf(n),type=mediaType(a),k=kind(n.type);let body;
 if(a && type==='image')body='<div class="nodebody media"><img draggable="false" loading="lazy" src="'+esc(mediaURL(a))+'" alt="'+esc(a.name)+'"></div>';
 else if(a&&type==='video')body='<div class="nodebody media"><video preload="none" controls playsinline data-preview-src="'+esc(mediaURL(a))+'"></video></div>';
 else if(a&&type==='audio')body='<div class="nodebody media">'+icon('volume')+'<span>'+esc(a.name)+'</span></div>';
 else if(isMediaNode(n)&&!a)body='<div class="nodebody empty-media"><button data-node-cmd="attach">'+icon('plus')+'添加'+k.name+'</button><p class="placeholder">'+esc(n.prompt||n.text||'或输入提示词生成'+k.name)+'</p></div>';
 else body='<div class="nodebody"><p class="'+(n.text||n.prompt||a?'':'placeholder')+'">'+esc(n.text||n.prompt||a?.name||k.hint)+'</p></div>';
 const foot=isMediaNode(n)?'<div class="mn-card-actions"><button data-node-cmd="menu">'+k.name+'工具</button><button data-node-cmd="generator">生成器</button></div>':'<span class="nodeType">'+k.name+'</span><span>'+esc(a?.name||'')+'</span>';
 return '<article id="node-'+esc(n.id)+'" class="node'+(selected.has(n.id)?' selected':'')+(isMediaNode(n)?' media-node':'')+'" data-kind="'+esc(n.type)+'" data-asset="'+esc(a?.id||'')+'" data-node="'+esc(n.id)+'" style="left:'+n.x+'px;top:'+n.y+'px;--node-color:'+k.color+'" aria-label="'+esc(n.title||k.name)+'" tabindex="-1">'+
 '<div class="nodehead"><span class="typeMark">'+icon(k.icon)+'</span><h3>'+esc(n.title||k.name)+'</h3></div>'+body+'<div class="nodefoot">'+foot+'</div>'+
 '<button class="port in" data-port="in" aria-label="输入连接点" title="输入连接点"></button><button class="port out" data-port="out" aria-label="输出连接点" title="拖到另一节点的输入连接点"></button></article>';
}
const videoVisibility=new IntersectionObserver(entries=>{
 for(const entry of entries){const video=entry.target;
  if(!video.isConnected)continue;
  if(entry.isIntersecting&&!video.hasAttribute('src')){
   video.preload='metadata';video.src=video.dataset.previewSrc;
  }else if(!entry.isIntersecting&&video.hasAttribute('src')){
   if(video.readyState>0)video.dataset.resumeTime=String(video.currentTime);
   video.pause();video.removeAttribute('src');video.load();
  }
 }
},{root:stage,rootMargin:'60px'});
stage.addEventListener('loadedmetadata',e=>{
 const v=e.target;if(v.matches?.('video[data-resume-time]')){
  const t=Number(v.dataset.resumeTime);delete v.dataset.resumeTime;if(t>0&&Number.isFinite(v.duration))v.currentTime=Math.min(t,v.duration);
 }
},true);
stage.addEventListener('play',e=>{
 if(e.target.tagName!=='VIDEO')return;for(const v of stage.querySelectorAll('video'))if(v!==e.target&&!v.paused)v.pause();
},true);
function discardCard(el){const v=el.querySelector('video');if(v){videoVisibility.unobserve(v);v.pause();v.removeAttribute('src');v.load();}el.remove();}
function renderNodes(){
 const ids=new Set(graph.nodes.map(n=>n.id));for(const el of [...$('#nodes').children])if(!ids.has(el.dataset.node))discardCard(el);
 const sequence=graph.studio.layoutOrder,numbered=Array.isArray(sequence);
 const labels=new Map();
 if(numbered)for(const id of sequence)if(ids.has(id)&&!labels.has(id))labels.set(id,labels.size+1);
 for(const n of graph.nodes){
  refreshCard(n);
  const head=document.getElementById('node-'+n.id).querySelector('.nodehead');
  let label=head.querySelector('.layout-mark');
  if(!numbered){label?.remove();continue;}
  if(!labels.has(n.id))labels.set(n.id,labels.size+1);
  if(!label){label=document.createElement('span');label.className='layout-mark';head.append(label);}
  const type=kind(n.type).name;
  label.textContent=String(labels.get(n.id)).padStart(2,'0')+' · '+type;
  label.title=label.textContent+'　'+(n.title||type);
 }
 renderGroups();
}
function refreshCard(n){
 const a=assetOf(n);let el=document.getElementById('node-'+n.id);
 if(!el||el.dataset.kind!==n.type||el.dataset.asset!==(a?.id||'')){
  if(el)discardCard(el);$('#nodes').insertAdjacentHTML('beforeend',card(n));el=document.getElementById('node-'+n.id);
  const v=el.querySelector('video');if(v)videoVisibility.observe(v);
 }else{
  el.classList.toggle('selected',selected.has(n.id));el.style.left=n.x+'px';el.style.top=n.y+'px';
  const k=kind(n.type),title=n.title||k.name;el.setAttribute('aria-label',title);el.querySelector('h3').textContent=title;
  const para=el.querySelector('.nodebody p');if(para){para.textContent=isMediaNode(n)&&!a?(n.prompt||n.text||'或输入提示词生成'+k.name):(n.text||n.prompt||a?.name||k.hint);para.classList.toggle('placeholder',!n.text&&!n.prompt&&!a);}
 }
}
function renderGroups(){
 $('#groups').innerHTML=graph.groups.map(g=>{
  const b=bounds(g.nodeIds.map(byId).filter(Boolean));if(!b)return '';
  return '<div class="groupBox'+(g.id===groupId?' selected':'')+'" style="left:'+(b.l-16)+'px;top:'+(b.t-38)+'px;width:'+(b.w+32)+'px;height:'+(b.h+50)+'px"><button class="groupLabel" data-group="'+esc(g.id)+'">'+icon('stack')+esc(g.name)+'</button></div>';
 }).join('');
}
function path(from,to){const d=Math.max(50,Math.abs(to.x-from.x)*.46);return 'M '+from.x+' '+from.y+' C '+(from.x+d)+' '+from.y+', '+(to.x-d)+' '+to.y+', '+to.x+' '+to.y;}
function portAt(n,d){return{x:n.x+(d==='out'?244:0),y:n.y+76};}
function renderEdges(){
 const svg=$('#wires g');let html='';
 for(const e of graph.edges){const a=byId(e.from),b=byId(e.to);if(!a||!b)continue;const d=path(portAt(a,'out'),portAt(b,'in'));html+='<path class="wire'+(edgeId===e.id?' selected':'')+'" d="'+d+'"/><path class="wireHit" data-edge="'+esc(e.id)+'" d="'+d+'"/>';}
 if(armed && byId(armed.id)){const origin=portAt(byId(armed.id),armed.dir),p=armed.point||origin;html+='<path class="wire pending" d="'+(armed.dir==='out'?path(origin,p):path(p,origin))+'"/>';}
 svg.innerHTML=html;
}
function paintViewport(){
 const v=graph.viewport;world.style.transform='translate('+v.x+'px,'+v.y+'px) scale('+v.zoom+')';
 $('#wires g').setAttribute('transform','translate('+v.x+' '+v.y+') scale('+v.zoom+')');
 const step=20;
 stage.style.backgroundPosition=(v.x%step)+'px '+(v.y%step)+'px';
 $('#zoom').textContent=Math.round(v.zoom*100)+'%';$('#minimap').hidden=!mapShown||!graph.nodes.length;paintMap();surface.place();
}
function paintMap(){
 const mini=$('#minimap');if(!mapShown||!graph.nodes.length)return;const c=mini.getContext('2d');const r=rect(),v=graph.viewport,b=bounds(graph.nodes),l=-v.x/v.zoom,t=-v.y/v.zoom,vr=l+r.width/v.zoom,vb=t+r.height/v.zoom;
 const x0=Math.min(l,b.l),y0=Math.min(t,b.t),w=Math.max(vr,b.r)-x0,h=Math.max(vb,b.b)-y0,z=Math.min((mini.width-14)/Math.max(1,w),(mini.height-14)/Math.max(1,h));
 const dx=(mini.width-w*z)/2-x0*z,dy=(mini.height-h*z)/2-y0*z;mapTransform={z,dx,dy};
 c.clearRect(0,0,mini.width,mini.height);for(const n of graph.nodes){c.fillStyle=selected.has(n.id)?'#dedede':'#878787';c.fillRect(n.x*z+dx,n.y*z+dy,Math.max(3,244*z),Math.max(2,nodeHeight(n)*z));}
 c.strokeStyle='#a7a7a7';c.fillStyle='#b4b4b41a';c.lineWidth=1.8;c.fillRect(l*z+dx,t*z+dy,r.width/v.zoom*z,r.height/v.zoom*z);c.strokeRect(l*z+dx,t*z+dy,r.width/v.zoom*z,r.height/v.zoom*z);
}
function refreshStats(){
 $('#stats').textContent=graph.nodes.length+' 节点　'+graph.edges.length+' 连线'+(selected.size?'　已选 '+selected.size:'');
 $('#empty').hidden=Boolean(graph.nodes.length||!project);
 $('[data-action="undo"]').disabled=!undoStack.length;$('[data-action="redo"]').disabled=!redoStack.length;
 $('.modebar [data-action="select"]').classList.toggle('active',mode==='select');
 $('.modebar [data-action="hand"]').classList.toggle('active',mode==='hand');stage.classList.toggle('hand',mode==='hand'||space);
}
function renderInspector(){
 const ins=$('#inspectorMain'),tools=$('#nodeTools');
 const one=selected.size===1?byId([...selected][0]):null, e=graph.edges.find(v=>v.id===edgeId);
 window.CanvasTools?.clear?.(tools);tools.replaceChildren();
 panel.hidden=!one&&!selected.size&&!e;defaultRef=null;
 if(panel.hidden){ins.replaceChildren();return;}
 const head=title=>'<div class="sectionTitle"><h2>'+esc(title)+'</h2>'+button('clear','关闭','x','iconbutton')+'</div>';
 if(e){
  ins.innerHTML=head('节点连线')+'<p>'+esc(byId(e.from)?.title)+' → '+esc(byId(e.to)?.title)+'</p>'+button('remove','断开连接','plug-connected');
 }else if(one){
  const a=assetOf(one),k=kind(one.type);defaultRef=one.id;
  ins.innerHTML=head(k.name+'节点')+'<label class="field">节点名称<input id="nodeTitle" maxlength="300" value="'+esc(one.title)+'"></label><label class="field">'+(one.type==='script'?'剧本正文':'节点内容')+'<textarea id="nodeText" rows="4">'+esc(one.text)+'</textarea></label>'+
  '<div class="actions">'+(a?button('preview','预览','player-play'):'')+(a&&mediaType(a)==='image'?button('editImage','编辑图片','pencil'):'')+button('attach',a?'更换素材':'挂入素材','folders')+button('duplicate','复制节点','copy')+'</div>';
  if(a){const p=document.createElement('p');p.className='sub';p.textContent=a.name+' · '+readableBytes(a.size);ins.append(p);}
  const edges=graph.edges.filter(e=>e.to===one.id||e.from===one.id);
  if(edges.length){
   const d=document.createElement('details');d.innerHTML='<summary>关联节点（'+edges.length+'）</summary><div class="list">'+edges.map(e=>'<div class="listRow"><span class="main">'+esc(e.to===one.id?'← '+byId(e.from)?.title:'→ '+byId(e.to)?.title)+'</span><button data-unlink="'+esc(e.id)+'">断开</button></div>').join('')+'</div>';ins.append(d);
  }
  const pid=project.id;
  if(one.type==='script')ins.insertAdjacentHTML('beforeend',button('shots','编辑分镜表','script'));
  if(mediaType(a)==='image')ins.insertAdjacentHTML('beforeend',button('focus','焦点编辑','photo')+button('panorama','全景取景','focus-2'));
  if(mediaType(a)==='video')ins.insertAdjacentHTML('beforeend',button('analysis','视频拉片','movie'));
  if(['video','audio'].includes(mediaType(a)))ins.insertAdjacentHTML('beforeend',button('av','音视频精修','headphones'));
  window.CanvasTools?.render?.(tools,{node:one,nodes:graph.nodes,edges:graph.edges,projectId:pid,projectName:project.name,assets:[...materialCache.values()],getAsset:assetById,toast,
   updateNode:(id,p,redraw=false)=>{if(project?.id===pid)updateNode(id,p,redraw);},
   addNode:(type,patch,fromIDs)=>{if(project?.id===pid)return addNode(type,patch,fromIDs);}});
 }else{
  const g=graph.groups.find(g=>g.id===groupId);
  ins.innerHTML=head(g?'节点分组':'多项选择')+(g?'<label class="field">分组名称<input id="groupName" value="'+esc(g.name)+'"></label>':'')+'<p class="sub">已选 '+selected.size+' 个节点</p><div class="actions">'+button('duplicate','复制选区','copy')+button('batch','运行选中分支','layers-linked')+(g?button('ungroup','解除分组','layers-subtract'):button('group','创建分组','stack'))+button('remove','删除选区','trash','danger')+'</div>';
 }
}
function render(ins=true){prune();renderNodes();renderEdges();refreshStats();if(ins)renderInspector();syncSurface();paintViewport();}
function closeMenu(){wireMenu=null;menu.hidden=true;menu.innerHTML='';}
function showMenu(entries,x,y){
 wireMenu=null; menu.innerHTML=entries.map(item=>item==='-'?'<hr>':'<button '+(item.type?'data-new="'+esc(item.type)+'"':'data-action="'+esc(item.a)+'"')+'>'+icon(item.ic||'circle-dot')+esc(item.label)+(item.key?'<small>'+esc(item.key)+'</small>':'')+'</button>').join('');
 menu.hidden=false;const b=menu.getBoundingClientRect();menu.style.left=clamp(x,5,innerWidth-b.width-5)+'px';menu.style.top=clamp(y,5,innerHeight-b.height-5)+'px';
}
function nodeMenu(x,y){showMenu(Object.entries(kinds).map(([type,k])=>({type,label:k.name+'节点',ic:k.icon})),x,y);}
function closeDialog(){modalGeneration++;if(dlg.open)dlg.close();}
function dialog(title,body){modalGeneration++;closeMenu();$('#dialogTitle').textContent=title;$('#dialogBody').innerHTML=body;if(!dlg.open)dlg.showModal();return modalGeneration;}
function textDialog(title,label,value,onOK){
 dialog(title,'<form id="textForm"><label class="field">'+esc(label)+'<input id="textValue" maxlength="200" required></label><div class="actions"><button class="accent" type="submit">确定</button><button type="button" data-action="close">取消</button></div></form>');
 const input=$('#textValue');input.value=value;input.focus();input.select();$('#textForm').onsubmit=async e=>{e.preventDefault();const val=input.value.trim();if(!val)return;closeDialog();try{await onOK(val);}catch(ex){report(ex);}};
}
function confirmDialog(title,text,callback){
 dialog(title,'<p class="sub">'+esc(text)+'</p><div class="actions"><button class="danger" id="agree">确定'+esc(title)+'</button>'+button('close','取消')+'</div>');
 $('#agree').onclick=async()=>{closeDialog();try{await callback();}catch(e){report(e);}};
}
function date(t){if(!t)return '';const d=new Date(typeof t==='number'&&t<1e12?t*1000:t);return Number.isFinite(d.getTime())?d.toLocaleString('zh-CN',{hour12:false}):'';}
async function projects(){
 const token=dialog('画布项目','<p class="sub">正在读取本机工程…</p>');const list=(await api('/api/projects')).projects;if(token!==modalGeneration)return;
 $('#dialogBody').innerHTML='<div class="actions">'+button('newProject','新建工程','plus','accent')+button('importProject','导入工程包','archive')+button('remoteProjects','LibTV 工程','layers-linked')+(project?button('copyProject','另存副本','copy'):'')+(project&&window.webkit?.messageHandlers?.storyboardProject?button('sendBoard','送到分镜','movie'):'')+'</div>'+
 (conflict?'<div class="actions">'+button('reloadProject','重新载入已保存版本')+'</div>':'')+'<div class="list">'+list.map(p=>'<div class="listRow '+(project?.id===p.id?'isCurrent':'')+'"><div class="main"><b>'+esc(p.name)+'</b><small>'+esc(date(p.updatedAt))+' · 版本 '+esc(p.revision)+'</small></div><button data-project-id="'+esc(p.id)+'">'+(project?.id===p.id?'当前':'打开')+'</button>'+(project?.id===p.id?button('rename','重命名')+button('deleteProject','删除','','danger'):'')+'</div>').join('')+'</div>';
}
async function createProject(name,doc){
 return transition(async()=>{
  if(!conflict||!doc)await flush();
  const p=await api('/api/projects','POST',{name,document:doc||emptyDoc()});setProject(p);
 });
}
async function history(){
 await flush();const pid=project.id,token=dialog('版本历史','<p class="sub">正在读取保存记录…</p>');const {history}=await api('/api/projects/'+encodeURIComponent(pid)+'/history');if(token!==modalGeneration)return;
 $('#dialogBody').innerHTML='<div class="list">'+history.map(h=>'<div class="listRow"><div class="main"><b>版本 '+esc(h.revision)+' · '+esc(h.name)+'</b><small>'+esc(date(h.updatedAt))+'</small></div>'+(h.revision===project.revision?'<span class="sub">当前版本</span>':'<button data-restore="'+esc(h.revision)+'">恢复</button>')+'</div>').join('')+'</div>';
}
async function templateDialog(){
 const token=dialog('工作流模板','<div class="list templates">'+templates.map((t,i)=>'<div class="listRow"><div class="main"><h3>'+esc(t.name)+'</h3><p class="sub">'+esc(t.desc)+'</p><div class="templateChain">'+esc(t.nodes.map(n=>n[1]).join('　→　'))+'</div></div><button data-template="'+i+'">插入</button></div>').join('')+'</div><div class="sectionTitle savedHead"><h3>我的工作流</h3>'+button('saveWorkflow',selected.size?'将选区存为工作流':'将全图存为工作流','plus')+'</div><div id="savedFlows" class="list"><p class="sub">正在读取…</p></div>');
 try{
  const {workflows}=await api('/api/workflows');if(token!==modalGeneration)return;
  $('#savedFlows').innerHTML=workflows.length?workflows.map(f=>'<div class="listRow"><div class="main"><b>'+esc(f.name)+'</b><small>'+esc(f.nodeCount)+' 个节点 · '+esc(date(f.updatedAt))+'</small></div><button data-apply-flow="'+esc(f.id)+'">套用</button><button data-delete-flow="'+esc(f.id)+'" data-flow-name="'+esc(f.name)+'" class="danger">删除</button></div>').join(''):'<p class="sub">保存常用的节点组合，可在其他工程中再次使用。</p>';
 }catch(e){if(token===modalGeneration)$('#savedFlows').textContent=e.message;}
}
function saveWorkflow(){
 const part=selectionData(selected.size?selected:new Set(graph.nodes.map(n=>n.id)));
 if(!part){toast('先在画布中添加节点。');return;}
 textDialog('保存工作流','模板名称',project.name+' 工作流',async name=>{
  const document={nodes:part.nodes,edges:part.edges,groups:part.groups};
  await api('/api/workflows','POST',{name,document});await templateDialog();toast('工作流已保存。');
 });
}
async function localPicker(){
 const pid=project.id;
 const token=dialog('本地素材','<div class="actions"><select class="searchField" id="localKind" aria-label="素材类型"></select><button id="manageSources">管理授权</button></div><input class="searchField" type="search" id="localQuery" placeholder="搜索已授权的文件夹或文件名"><p class="sub">选中后将单个文件复制到当前画布素材库。移除目录授权时，工程内的副本仍会保留。</p><div id="localList" class="list"></div><div class="actions"><button id="localBack">上一页</button><span id="localCount"></span><button id="localMore">下一页</button></div>');
 const list=$('#localList'),type=$('#localKind'),query=$('#localQuery');
 const back=$('#localBack'),more=$('#localMore'),count=$('#localCount');
 const types={image:'图片',video:'视频',audio:'声音',document:'文档'};
 for(const [key,name] of Object.entries(types))type.add(new Option(name,key));
 $('#manageSources').onclick=()=>{closeDialog();window.webkit?.messageHandlers?.openLibrary?.postMessage(null);};
 let seq=0,offset=0,timer;
 async function search(){
  const ticket=++seq;
  const result=await api('/api/local?'+new URLSearchParams({kind:type.value,q:query.value,offset}));
  if(ticket!==seq||token!==modalGeneration)return;
  list.replaceChildren();
  if(!result.items.length)list.textContent='没有匹配的本地素材。可通过「管理授权」添加目录。';
  count.textContent=result.total+' 项';
  back.disabled=offset===0;more.disabled=offset+result.items.length>=result.total;
  for(const row of result.items){
   const button=document.createElement('button');button.textContent=row.name;button.title=row.path;
   button.onclick=async()=>{
    if(token!==modalGeneration||pid!==project.id)return;
    list.inert=true;toolBusy++;
    try{
     const a=await api('/api/local/import','POST',{id:row.id});
     if(pid!==project.id||token!==modalGeneration)return;
     closeDialog();const node=applyAsset(a,null);revealCard(node);
    }catch(e){report(e);}finally{list.inert=false;toolBusy--;}
   };
   list.append(button);
  }
 }
 more.onclick=()=>{offset+=36;search().catch(report);};
 back.onclick=()=>{offset=Math.max(0,offset-36);search().catch(report);};
 type.onchange=()=>{offset=0;search().catch(report);};
 query.oninput=()=>{offset=0;clearTimeout(timer);timer=setTimeout(()=>search().catch(report),180);};
 await search();
}

async function assetDialog(){
 const labels=['角色','声音','场景','道具','服装','风格','参考','成片'];
 const tok=dialog('素材库','<div class="actions"><button id="locallyIndexed">从本地素材添加</button></div><input type="search" class="searchField" id="assetSearch" placeholder="搜索名称、分类或标签"><div class="actions"><select class="searchField" id="assetKind" aria-label="资产分类"><option value="">全部分类</option>'+labels.map(k=>'<option>'+k+'</option>').join('')+'</select><label><input type="checkbox" id="assetStar"> 只看收藏</label></div><div id="assetList" class="list"></div>');
 $('#locallyIndexed').onclick=()=>localPicker().catch(report);
 let seq=0;
 async function search(offset=0,append=false){
  const req=++seq,q=$('#assetSearch')?.value||'';const r=await api('/api/assets?limit=40&offset='+offset+'&q='+encodeURIComponent(q)+'&kind='+encodeURIComponent($('#assetKind').value)+'&star='+($('#assetStar').checked?'1':'0'));if(tok!==modalGeneration||seq!==req)return;
  const box=$('#assetList');if(append)$('#assetMore')?.remove();else box.replaceChildren();
  for(const a of r.assets){materialCache.set(a.id,a);const type=mediaType(a);
   box.insertAdjacentHTML('beforeend','<div class="listRow">'+(type==='image'?'<img class="assetThumb" src="'+esc(mediaURL(a))+'" loading="lazy" alt="">':'<span class="assetThumb assetIcon">'+icon(kind(type).icon)+'</span>')+'<div class="main"><b>'+esc(a.name)+'</b><small>'+esc([a.library?.star?'★':'',a.library?.kind||'',a.library?.tags||'',readableBytes(a.size)].filter(Boolean).join(' · '))+'</small></div><button data-label-asset="'+esc(a.id)+'">分类</button><button data-use-asset="'+esc(a.id)+'">加入画布</button></div>');
  }
  if(!r.total)box.innerHTML='<p class="sub">暂无匹配素材。使用右上角“导入素材”添加本机文件。</p>';
  if(offset+r.assets.length<r.total){box.insertAdjacentHTML('beforeend','<button id="assetMore">加载更多</button>');$('#assetMore').onclick=()=>search(offset+r.assets.length,true).catch(report);}
 }
 $('#assetList').onclick=e=>{const b=e.target.closest('[data-label-asset]');if(!b)return;const asset=materialCache.get(b.dataset.labelAsset);if(!asset)return;
  dialog('素材分类','<p id="labelName"></p><label class="field">分类<select id="labelKind"><option value="">未分类</option>'+labels.map(k=>'<option>'+k+'</option>').join('')+'</select></label><label class="field">标签<input id="labelTags" maxlength="400" placeholder="例如：女主角、雨夜"></label><label><input type="checkbox" id="labelStar"> 收藏</label><div class="actions"><button class="accent" id="applyLabel">保存分类</button></div>');
  $('#labelName').textContent=asset.name;$('#labelKind').value=asset.library?.kind||'';$('#labelTags').value=asset.library?.tags||'';$('#labelStar').checked=!!asset.library?.star;
  $('#applyLabel').onclick=async()=>{try{await api('/api/assets/'+asset.id,'PUT',{kind:$('#labelKind').value,tags:$('#labelTags').value,star:$('#labelStar').checked});await assetDialog();}catch(err){report(err);}};
 };
 $('#assetKind').onchange=$('#assetStar').onchange=()=>search().catch(report);
 let timer;$('#assetSearch').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>search().catch(report),200);};await search();
}
async function remoteProjects(query='',page=1){
 const token=dialog('LibTV 工程','<form id="remoteSearch" class="row"><input id="remoteQ" type="search" class="searchField" placeholder="搜索官方项目"><button type="submit">搜索</button></form><div id="remoteList" class="list"><p class="sub">正在读取 LibTV 项目…</p></div>');
 $('#remoteQ').value=query;$('#remoteSearch').onsubmit=e=>{e.preventDefault();remoteProjects($('#remoteQ').value.trim(),1).catch(report);};
 try{
  const result=await api('/api/remote/projects','POST',{page,q:query});if(token!==modalGeneration)return;
  const group=$('#remoteList');group.innerHTML='';
  if(!result.projects.length)group.innerHTML='<p class="sub">没有匹配的官方项目。</p>';
  for(const p of result.projects){
   const row=document.createElement('div');row.className='listRow';
   row.innerHTML='<div class="main"><b>'+esc(p.name)+'</b></div><button class="browseRemote">选择节点</button>';
   row.querySelector('button').onclick=()=>remoteNodes(p,query,page).catch(report);
   if(window.webkit?.messageHandlers?.officialCanvas){const b=document.createElement('button');b.textContent='在线打开';b.onclick=()=>window.webkit.messageHandlers.officialCanvas.postMessage(p.url);row.append(b);}
   group.append(row);
  }
  const nav=document.createElement('div');nav.className='actions';
  for(const [text,n,enabled] of [['上一页',page-1,page>1],['下一页',page+1,result.hasMore]])if(enabled){const b=document.createElement('button');b.textContent=text;b.onclick=()=>remoteProjects(query,n).catch(report);nav.append(b);}group.append(nav);
 }catch(e){if(token===modalGeneration)$('#remoteList').textContent=e.message;}
}
async function remoteNodes(p,query,page){
 const token=dialog(p.name,'<div id="remoteNodes"><p class="sub">正在读取节点…</p></div>');
 try{
  const result=await api('/api/remote/nodes','POST',{projectId:p.id});if(token!==modalGeneration)return;
  const box=$('#remoteNodes');
  box.innerHTML='<div class="actions"><button id="remoteBack">返回项目</button><button id="remoteAll">选择前 100 个</button></div><div class="list">'+
   result.nodes.map(n=>'<label class="listRow"><input type="checkbox" class="remotePick" value="'+esc(n.id)+'"><span class="main">'+esc(n.name||kind(n.type).name)+'</span><small>'+esc(kind(n.type).name)+'</small></label>').join('')+
   '</div><div class="actions"><label class="row"><input id="remoteMedia" type="checkbox" checked>一并下载已有素材</label><button id="remoteImport" class="accent">导入本地工程</button></div><p id="remoteMessage" class="sub"></p>';
  $('#remoteBack').onclick=()=>remoteProjects(query,page).catch(report);
  $('#remoteAll').onclick=()=>$$('.remotePick',box).forEach((el,i)=>el.checked=i<100);
  $('#remoteImport').onclick=async()=>{
   const ids=$$('.remotePick:checked',box).map(el=>el.value),msg=$('#remoteMessage'),run=$('#remoteImport');
   if(!ids.length||ids.length>100){msg.textContent='请选择 1 至 100 个节点。';return;}
   const media=$('#remoteMedia').checked;run.disabled=true;msg.textContent=media?'正在导入节点并下载可用素材…':'正在导入节点…';
   try{await transition(async()=>{await flush();const r=await api('/api/remote/import','POST',{projectId:p.id,name:p.name,nodeIds:ids,includeMedia:media});setProject(r.project);fit();
    if(r.warnings?.length){dialog('工程已导入','<p>已导入 '+esc(r.importedNodes)+' 个节点和 '+esc(r.importedAssets)+' 个素材。</p><ul>'+r.warnings.map(w=>'<li>'+esc(w)+'</li>').join('')+'</ul>');}
    else toast('已导入 '+r.importedNodes+' 个节点。');
   });}catch(e){if(run.isConnected){run.disabled=false;msg.textContent=e.message;}else report(e);}
  };
 }catch(e){if(token===modalGeneration)$('#remoteNodes').textContent=e.message;}
}
function mediaPreview(a){
 const src=esc(mediaURL(a)),type=mediaType(a);
 if(type==='image')return '<img class="preview" src="'+src+'" alt="'+esc(a.name)+'">';
 if(type==='video')return '<video class="preview" src="'+src+'" controls autoplay playsinline></video>';
 if(type==='audio')return '<audio class="preview" src="'+src+'" controls autoplay></audio>';
 return '<p class="sub">'+esc(a.type||'文件')+' · '+readableBytes(a.size)+'</p>';
}
function preview(n){
 const a=assetOf(n);dialog(n.title||kind(n.type).name,(a?mediaPreview(a)+'<p><a href="'+esc(mediaURL(a))+'?download=1" download>另存素材</a></p>':'<div class="previewText">'+esc(n.text||n.prompt||'节点还没有内容。')+'</div>'));
}
function applyAsset(a,p,target){
 materialCache.set(a.id,a);const ty=mediaType(a);
 if(target&&byId(target)){const n=byId(target);if(isMediaNode(n)&&ty!==n.type)throw Error('请为'+kind(n.type).name+'节点选择同类型素材。');updateNode(target,{assetId:a.id,asset:a},true);return byId(target);}
 return addNode(kinds[ty]?ty:'file',{title:a.name,assetId:a.id,asset:a,...(p?{x:p.x,y:p.y}:{})});
}
async function importFiles(files,point=null,target=null){
 if(!files.length||!project)return;
 if(files.some(f=>f.name.toLowerCase().endsWith('.suncanvas'))){
  if(files.length!==1)throw Error('请单独导入一个画布工程包。');
  return transition(async()=>{await flush();setProject(await api('/api/import','POST',files[0],true));});
 }
 const pid=project.id;toolBusy++;try{
  let idx=0;const p=point||center();for(const f of files){
   if(project.id!==pid)throw Error('工程已更改，导入已停止。');
   status('正在导入 '+(idx+1)+' / '+files.length);const a=await api('/api/assets?name='+encodeURIComponent(f.name),'POST',f,true);
   applyAsset(a,{x:p.x+(idx%3)*288,y:p.y+Math.floor(idx/3)*214},idx===0?target:null);idx++;
  }
  await flush();
 }finally{toolBusy--;}
}
const moduleFiles={
 director:['director','StudioDirector'],timeline:['timeline','StudioTimeline'],agent:['agent-session','StudioAgent'],
 batch:['batch','StudioBatch'],focus:['focus-image','StudioFocus'],analysis:['shot-analysis','StudioAnalysis'],av:['av-finish','StudioAV'],official:['official-tools','StudioOfficial'],shots:['shot-table','StudioShots'],panorama:['panorama','StudioPanorama'],review:['review','StudioReview']
};
const loadedModules=new Map();
function loadModule(name){
 const [file,symbol]=moduleFiles[name];
 if(window[symbol])return Promise.resolve(window[symbol]);
 if(loadedModules.has(name))return loadedModules.get(name);
 const promise=new Promise((resolve,reject)=>{
  if(!document.querySelector('link[data-module="'+file+'"]')){
   const css=document.createElement('link');css.rel='stylesheet';css.href=file+'.css';css.dataset.module=file;document.head.append(css);
  }
  const script=document.createElement('script');script.src=file+'.js';
  script.onload=()=>window[symbol]?resolve(window[symbol]):reject(Error('工具初始化失败。'));
  script.onerror=()=>{script.remove();reject(Error('工具载入失败，请重新打开。'));};document.head.append(script);
 }).catch(e=>{loadedModules.delete(name);throw e;});loadedModules.set(name,promise);return promise;
}
async function openStudioTool(name,options={}){
 const pid=project.id;closeDialog();toolBusy++;
 function current(){if(project?.id!==pid)throw Error('当前工程已经切换。');}
 function getState(){current();return copy(graph.studio[name]||{});}
 try{
  const mod=await loadModule(name);
  const ctx={projectId:pid,projectName:project.name,nodes:graph.nodes,edges:graph.edges,selectedIds:options.sourceNodeId?[options.sourceNodeId,...[...selected].filter(id=>id!==options.sourceNodeId)]:[...selected],options,state:getState(),
   getState,getNodes:()=>graph.nodes,saveState:value=>{current();if(JSON.stringify(graph.studio[name])!==JSON.stringify(value)){fieldCheckpoint('studio:'+name);graph.studio[name]=copy(value);mark();}return Promise.resolve();},
   addNode:(...args)=>{current();return addNode(...args);},updateNode:(...args)=>{current();return updateNode(...args);},
   addGraph:data=>{current();return pasteData({...data,format:'sundao.canvas.selection'},center());},api,toast,flush,assetOf,
   official:url=>setTimeout(()=>window.webkit?.messageHandlers?.officialCanvas?.postMessage(url||'open'),0)};
  await mod.open(ctx);
 }finally{toolBusy--;}
}
function production(){
 dialog('制作工具','<div class="productionGrid">'+[
 ['batch','批量工作流与模型对比','共用上游素材，分别预览多个输出','layers-linked'],
 ['focus','焦点编辑','图层、局部蒙版与画面处理','photo'],
 ['analysis','视频拉片','检测切点，逐镜取图与记录','movie'],
 ['av','音视频精修','视频增强与独立音轨处理','headphones'],
 ['shots','分镜表','逐镜编辑、导出表格和创建生成节点','script'],
 ['panorama','720° 全景取景','环视全景图、调整视角并回存画面','focus-2'],
 ['review','审阅与分享','节点批注、离线交付和审阅意见回收','layers-linked'],
 ['official','LibTV 云端工具','连接官方工具目录，调用账户可用的创作功能','plug-connected'],
 ['findNode','查找节点','按名称或正文定位画布中的内容','notes'],
 ['theme','切换明暗模式','设置画布外观','circle-dot'],
 ['guide','制作流程指南','从剧本到样片，查找对应入口','notes']
 ].map(([act,title,sub,ic])=>'<button data-action="'+act+'">'+icon(ic)+'<span><strong>'+title+'</strong><small>'+sub+'</small></span></button>').join('')+'</div>');
}
function findNode(){
 dialog('查找节点','<label class="field">节点名称或正文<input id="nodeSearch" type="search"></label><div id="nodeMatches" class="list"></div>');
 const input=$('#nodeSearch'),list=$('#nodeMatches');
 function search(){const q=input.value.toLocaleLowerCase();list.replaceChildren();
  for(const n of graph.nodes.filter(n=>[n.title,n.text,n.prompt].some(s=>String(s||'').toLocaleLowerCase().includes(q))).slice(0,125)){
   const b=document.createElement('button');b.textContent=kind(n.type).name+' · '+n.title;b.onclick=()=>{closeDialog();selectNodes([n.id]);fit([n]);};list.append(b);
  }if(!list.childElementCount)list.textContent='没有匹配的节点。';
 }input.oninput=search;search();input.focus();
}
function activateMedia(id){
 mediaLead=id;if(!selected.has(id))selectNodes([id]);else syncSurface();
}
function syncSurface(){
 const focus=selected.has(mediaLead)?byId(mediaLead):byId([...selected][0]);
 const media=focus&&isMediaNode(focus)&&[...selected].every(id=>byId(id)?.type===focus.type)?focus:null;
 surface.sync(media,project?.id);if(media)mediaLead=media.id;
}
async function pickForNode(n,label){
 const original=project.id,id=n.id,k=kind(n.type);
 const {sheet,el,action,field}=window.StudioKit,s=sheet((label?label+' · ':'')+'为「'+(n.title||k.name)+'」选择'+k.name);
 s.d.classList.add('mn-pick');s.close.textContent='取消';
 const library=el('div',null,'chosen-list'),query=el('input'),file=el('input'),choose=action('从本机导入'+k.name,()=>file.click());
 query.type='search';query.placeholder='素材名称或标签';file.type='file';file.accept=n.type+'/*';file.hidden=true;
 let chosen=null,loading=false,request=0,timer;
 function apply(a){
  if(project?.id!==original||!byId(id))throw Error('源节点已经变更。');
  if(mediaType(a)!==n.type)throw Error('请选择'+k.name+'格式的文件。');
  applyAsset(a,null,id);chosen=a;s.d.close();
 }
 async function search(offset=0){
  const seq=++request,url='/api/assets?limit=30&offset='+offset+'&media='+n.type+'&q='+encodeURIComponent(query.value);
  try{const response=await api(url);if(seq!==request||!s.d.open)return;
   if(!offset)library.replaceChildren();else library.querySelector('[data-more]')?.remove();
   for(const a of response.assets){const b=action(a.name+' · '+readableBytes(a.size),()=>{try{apply(a);}catch(e){s.msg.textContent=e.message;}});library.append(b);}
   if(offset+response.assets.length<response.total){const b=action('加载更多',()=>search(offset+response.assets.length));b.dataset.more='';library.append(b);}
   if(!response.total)library.append(el('p','素材库中没有匹配的'+k.name+'。'));
  }catch(e){if(seq===request)s.msg.textContent=e.message;}
 }
 file.onchange=async()=>{const f=file.files[0];if(!f)return;
  loading=true;s.body.inert=true;s.close.disabled=true;s.msg.textContent='正在导入…';
  try{if(f.type&&!f.type.startsWith(n.type+'/'))throw Error('请选择'+k.name+'文件。');
   apply(await api('/api/assets?name='+encodeURIComponent(f.name),'POST',f,true));
  }catch(e){s.msg.textContent=e.message;}finally{loading=false;file.value='';s.body.inert=false;s.close.disabled=false;}
 };
 s.d.addEventListener('cancel',e=>{if(loading)e.preventDefault();});
 query.oninput=()=>{clearTimeout(timer);timer=setTimeout(search,150);};
 const authorized=action('检索已授权目录',async()=>{
  clearTimeout(timer);const prior=++request;
  try{
   const result=await api('/api/local?'+new URLSearchParams({kind:n.type,q:query.value}));
   if(prior!==request||!s.d.open)return;
   library.replaceChildren();
   for(const row of result.items){
    const button=action(row.name,async()=>{
     loading=true;s.body.inert=true;s.close.disabled=true;
     try{apply(await api('/api/local/import','POST',{id:row.id}));}
     catch(e){s.msg.textContent=e.message;}
     finally{loading=false;s.body.inert=false;s.close.disabled=false;}
    });
    button.title=row.path;library.append(button);
   }
   s.msg.textContent=result.total?'选择后将素材复制到画布。显示前 '+result.items.length+' 项，可输入名称后重新检索。':'没有匹配的本地素材，请先在「本地素材」中授权文件夹。';
  }catch(e){s.msg.textContent=e.message;}
 });
 s.body.append(choose,file,field('从素材库选择',query),authorized,library);search();
 try{await s.done;return chosen;}finally{clearTimeout(timer);request++;}
}
function mediaContext(source){
 const pid=project.id,id=source.id;
 const current=()=>{if(project?.id!==pid||!byId(id))throw Error('源节点或工程已变更，请重新选择。');return byId(id);};
 const node=current(),asset=mediaType(assetOf(node))===node.type?assetOf(node):null;
 const player=()=>document.getElementById('node-'+id)?.querySelector('video');
 const ctx={node,asset,selectedNodes:[...selected].map(byId).filter(Boolean),get nodes(){return graph.nodes;},get edges(){return graph.edges;},
  projectId:pid,projectName:project.name,assets:[...materialCache.values()],getAsset:assetById,assetOf,api,toast,flush,player,
  playhead:()=>{const v=player();return v?.readyState?v.currentTime:Number(v?.dataset.resumeTime)||0;},
  updateNode:(...args)=>{current();return updateNode(...args);},addNode:(type,patch,ids=[id])=>{current();return addNode(type,patch,ids);},
  openStudioTool:(name,options={})=>openStudioTool(name,{...options,sourceNodeId:current().id}),
  editImage:(options={})=>editNodeImage(current(),{...options,nodeId:id}),chooseAsset:label=>pickForNode(current(),label),
  newLinked:(type,patch={})=>{current();const dest=addNode(type,patch,[id]);revealCard(dest);if(isMediaNode(dest))surface.showGenerator(dest.id);return dest;},
  download:()=>{const a=assetOf(current());if(!a)throw Error('请先添加素材。');const link=document.createElement('a');link.href=mediaURL(a)+'?download=1';link.download=a.name;document.body.append(link);link.click();link.remove();},
  preview:()=>{player()?.pause();preview(current());},generate:()=>surface.showGenerator(current().id),shortcut:scene=>window.CanvasTools.openShortcut(ctx,scene)};
 return ctx;
}
const surface=window.MediaNodeSurface.create({stage,getNode:byId,getProjectId:()=>project?.id,activate:activateMedia,context:mediaContext,
 start:()=>toolBusy++,end:()=>toolBusy--,properties:id=>{if(selected.size!==1)selectNodes([id]);renderInspector();}});
async function editNodeImage(one,options={}){
  if(!window.CanvasImageEditor?.open){throw Error('图片编辑器未能载入。');}
  const id=one.id,pid=project.id;toolBusy++;
  try{await window.CanvasImageEditor.open({asset:assetOf(one),node:one,projectId:pid,...options,onSave:asset=>{
   if(project?.id!==pid||!byId(id))throw Error('原节点已变更。');
   materialCache.set(asset.id,asset);return addNode('image',{title:asset.name,asset,assetId:asset.id},[id]);
  },onSaveGroup:(items,columns)=>{
   if(project?.id!==pid||!byId(id))throw Error('原节点已变更。');
   if(!Array.isArray(items)||!items.length||items.some(a=>!a?.id))throw Error('拆分素材无效。');
   const cols=clamp(Math.floor(columns)||3,1,items.length),x=bounds(graph.nodes).r+85,y=byId(id).y;
   const added=items.map((asset,i)=>{materialCache.set(asset.id,asset);return nodeNew('image',{title:asset.name,asset,assetId:asset.id},{x:x+(i%cols)*286,y:y+Math.floor(i/cols)*218});});
   changeGraph(()=>{graph.nodes.push(...added);for(const n of added)graph.edges.push(mkEdge(id,n.id));const g={id:uuid(),name:one.title+' · 分格',nodeIds:added.map(n=>n.id)};graph.groups.push(g);selected=new Set(g.nodeIds);groupId=g.id;edgeId='';});
   fit([byId(id),...added]);return added;
  }});}finally{toolBusy--;}
 }
async function act(a,btn){
 if(!project&&a!=='projects'&&a!=='newProject'&&a!=='close')return;
 const one=selected.size===1?byId([...selected][0]):null;
 if(moduleFiles[a])return openStudioTool(a);
 switch(a){
 case 'production':return production();
 case 'guide':return dialog('制作流程指南','<div class="studio-guide"><h3>从一场戏开始</h3><p>点左栏「对话」，在「本地拆镜」粘贴剧本。修改镜头后放入画布。选中剧本节点，点「编辑分镜表」，可以更改景别、运镜和时长，或导出 CSV。</p><h3>设计画面和镜位</h3><p>「导演台」可放置角色、道具、灯和摄影机，保存机位及预演。选中图片，用「焦点编辑」抠图、叠图或画蒙版；全景素材可在「全景取景」中截取机位。</p><h3>剪成样片</h3><p>选视频点「视频拉片」检查切点；左栏「时间线」接收本工程或素材库的画面、声音，支持入出点、变速、转场、混音、字幕和 MP4 导出。</p><h3>使用云端模型</h3><p>在节点右侧选择模型，点「预览工作流与费用」查看输入和生成数量。「工具箱 → 批量工作流与模型对比」可同时运行多个输出。「LibTV 云端工具」用浏览器授权后显示账户实时开放的项目、角色、声音、模型和导出工具。</p><h3>交给他人查看</h3><p>「导出工程」保存可继续编辑的工程与媒体；「审阅与分享」可交付浏览器能打开的离线审阅包，也可开启一小时的局域网审阅。对方的意见能按节点收回。「项目 → 送到分镜」可继续制作分镜。</p></div>');

 case 'findNode':return findNode();
 case 'theme':{const light=!document.documentElement.classList.contains('lightCanvas');await api('/api/appearance','PUT',{theme:light?'light':'dark'});document.documentElement.classList.toggle('lightCanvas',light);closeDialog();break;}
 case 'projects':return projects();
 case 'remoteProjects':return remoteProjects();
 case 'newProject':return textDialog('新建画布工程','工程名称','新画布',v=>createProject(v));
 case 'copyProject':return textDialog('另存工程副本','副本名称',project.name+' 副本',v=>createProject(v,copy(graph)));
 case 'reloadProject':return confirmDialog('重新载入','当前没有保存的编辑将被已保存的工程替换。',()=>transition(async()=>{setProject(await api('/api/projects/'+encodeURIComponent(project.id)));}));
 case 'rename':return textDialog('重命名工程','工程名称',project.name,async v=>{project.name=v;$('#projectName').textContent=v;mark();await flush();await workspace.refresh();});
 case 'deleteProject':return confirmDialog('删除工程','删除“'+project.name+'”及其版本记录。素材库里的文件会保留。',()=>transition(async()=>{
  await flush();await api('/api/projects/'+encodeURIComponent(project.id)+'?revision='+project.revision,'DELETE');project=null;await bootstrap();
 }));
 case 'importProject':closeDialog();$('#package').click();break;
 case 'export':{await flush();const link=document.createElement('a');link.href='/api/projects/'+encodeURIComponent(project.id)+'/export';link.download=project.name+'.suncanvas';document.body.append(link);link.click();link.remove();break;}
 case 'sendBoard':{
  if(busy())throw Error('请在当前素材处理完毕后送到分镜。');
  await flush();toolBusy++;
  let result;
  try{result=await api('/api/storyboard','POST',{projectId:project.id,revision:project.revision,nodeIds:[...selected]});}finally{toolBusy--;}
  if(!/^[a-f0-9]{32}\.jingxu$/.test(result.filename))throw Error('生成的分镜工程无效。');
  closeDialog();window.webkit?.messageHandlers?.storyboardProject?.postMessage(result.filename);break;
 }
 case 'assets':return assetDialog();
 case 'templates':return templateDialog();
 case 'saveWorkflow':return saveWorkflow();
 case 'history':return history();
 case 'clear':return selectNodes([]);
 case 'close':closeDialog();break;
 case 'undo':return undo(false);case 'redo':return undo(true);
 case 'add':{const r=btn?.getBoundingClientRect()||rect();addPoint=null;nodeMenu(r.right+5,r.top);break;}
 case 'select':case 'hand':mode=a;refreshStats();break;
 case 'layout':return layout();
 case 'zoomIn':case 'zoomOut':case 'zoomReset':{const r=rect();zoomAt(a==='zoomIn'?1.18:a==='zoomOut'?1/1.18:1/graph.viewport.zoom,{x:r.width/2,y:r.height/2});break;}
 case 'fit':return fit();
 case 'map':mapShown=!mapShown;paintViewport();if(dlg.open)closeDialog();break;
 case 'sidebar':workspace.toggle();closeDialog();break;
 case 'importAssets':case 'attach':targetAssetNode=a==='attach'?one?.id:null;dropAt=null;$('#files').click();break;
 case 'preview':if(one)preview(one);break;
 case 'editImage':if(one&&assetOf(one))return editNodeImage(one);break;
 case 'mediaMenu':if(byId(mediaLead))return surface.open(mediaLead,'menu');break;
 case 'duplicate':{const item=selectionData();if(item){copiedTimes=0;pasteData(item);}break;}
 case 'copy':{const data=selectionData();if(data){clipboard=data;copiedTimes=0;try{await navigator.clipboard.writeText(JSON.stringify(data));}catch{}toast('节点和选区内的连线已复制。');}break;}
 case 'paste':{let d=clipboard;try{const t=await navigator.clipboard.readText(),parsed=JSON.parse(t);if(parsed?.format==='sundao.canvas.selection')d=parsed;}catch{}if(!pasteData(d,addPoint||center()))toast('剪贴板中没有可粘贴的节点。');break;}
 case 'remove':return removeSelection();
 case 'group':return createGroup();
 case 'ungroup':if(groupId)changeGraph(()=>{graph.groups=graph.groups.filter(g=>g.id!==groupId);groupId='';});break;
 case 'help':return shortcutGuide();
 }
}
document.addEventListener('click',async ev=>{
 const b=ev.target.closest('button');if(!b)return;
 try{
  if(b.dataset.nodeCmd){const id=b.closest('[data-node]')?.dataset.node;if(id)await surface.open(id,b.dataset.nodeCmd);else await surface.run(b.dataset.nodeCmd);return;}
  if(b.dataset.new){
   const pending=wireMenu;closeMenu();const origin=pending&&byId(pending.id);let n;
   if(origin){n=addNode(b.dataset.new,{x:pending.point.x,y:pending.point.y},pending.dir==='out'?[origin.id]:[]);if(pending.dir==='in')connect(n.id,origin.id);}
   else n=addNode(b.dataset.new);
   revealCard(n);if(isMediaNode(n))surface.showGenerator(n.id);return;
  }
  if(b.dataset.projectId){if(b.dataset.projectId!==project?.id)await switchProject(b.dataset.projectId);else closeDialog();return;}
  if(b.dataset.restore){const rev=Number(b.dataset.restore);confirmDialog('恢复版本','恢复到版本 '+rev+'，当前版本仍可在历史中找到。',()=>transition(async()=>{await flush();setProject(await api('/api/projects/'+encodeURIComponent(project.id)+'/restore','POST',{revision:project.revision,targetRevision:rev}));}));return;}
  if(b.dataset.useAsset){const asset=assetById(b.dataset.useAsset);if(asset){closeDialog();applyAsset(asset,center());}return;}
  if(b.dataset.unlink){changeGraph(()=>graph.edges=graph.edges.filter(e=>e.id!==b.dataset.unlink));return;}
  if(b.dataset.applyFlow){
   const target=project.id;toolBusy++;
   try{
    const f=await api('/api/workflows/'+encodeURIComponent(b.dataset.applyFlow));if(target!==project?.id)return;
    closeDialog();const bnd=bounds(graph.nodes),p=bnd?{x:bnd.r+75,y:bnd.t}:center();
    if(pasteData({...f.document,format:'sundao.canvas.selection'},p))fit();
   }finally{toolBusy--;}return;
  }
  if(b.dataset.deleteFlow){const id=b.dataset.deleteFlow;confirmDialog('删除工作流','删除模板“'+b.dataset.flowName+'”。已插入工程的节点会保留。',async()=>{await api('/api/workflows/'+encodeURIComponent(id),'DELETE');await templateDialog();});return;}
  if(b.dataset.template!==undefined){applyTemplate(+b.dataset.template);return;}
  if(b.dataset.action){if(menu.contains(b))closeMenu();await act(b.dataset.action,b);}
 }catch(e){report(e);}
});
document.addEventListener('pointerdown',e=>{surface.outside(e.target);if(!menu.hidden&&!menu.contains(e.target))closeMenu();},true);
function editField(el){
 const id=defaultRef;if(el.id==='nodeTitle'&&byId(id))updateNode(id,{title:el.value});
 if(el.id==='nodeText'&&byId(id))updateNode(id,{text:el.value});
 if(el.id==='groupName'){const g=graph.groups.find(v=>v.id===groupId);if(g&&el.value!==g.name){fieldCheckpoint(g.id+':name');g.name=el.value;renderGroups();mark();refreshStats();}}
}
$('#inspectorMain').addEventListener('input',e=>editField(e.target));
$('#inspectorMain').addEventListener('focusout',()=>fieldEdit=null);
$('#files').addEventListener('change',e=>{const fs=[...e.target.files];e.target.value='';importFiles(fs,dropAt,targetAssetNode).catch(report);targetAssetNode=dropAt=null;});
$('#package').addEventListener('change',e=>{const fs=[...e.target.files];e.target.value='';importFiles(fs).catch(report);});
dlg.addEventListener('close',()=>{if(!dlg.open)$('#dialogBody').replaceChildren();});
function addGesture(ev,kind,extra={}){
 const s=screenPoint(ev);dragging={kind,start:s,current:s,world:toWorld(s),p:!!(ev.shiftKey||ev.metaKey),moved:false,pointer:ev.pointerId,...extra};
 try{stage.setPointerCapture(ev.pointerId);}catch{}ev.preventDefault();
}
function onPort(node,dir,ev){
 if(armed&&armed.dir!==dir){const a=armed;armed=null;connect(a.dir==='out'?a.id:node.id,a.dir==='out'?node.id:a.id);renderEdges();ev.preventDefault();return;}
 if(armed&&armed.id===node.id&&armed.dir===dir){armed=null;renderEdges();ev.preventDefault();return;}
 armed={id:node.id,dir,point:portAt(node,dir)};addGesture(ev,'wire');renderEdges();
}
stage.addEventListener('pointerdown',ev=>{
 if(!project||ev.button===2||ev.target.closest('.modebar,#bottom,#minimap,#empty,[data-node-surface],[data-node-cmd]'))return;
 if(ev.target.closest('video,audio')){const id=ev.target.closest('[data-node]')?.dataset.node;if(id)activateMedia(id);return;}
 stage.focus({preventScroll:true});const pan=ev.button===1||space||mode==='hand';
 if(pan){addGesture(ev,'pan',{vx:graph.viewport.x,vy:graph.viewport.y});stage.classList.add('moving');return;}
 const port=ev.target.closest('[data-port]'),el=ev.target.closest('[data-node]'),ge=ev.target.closest('[data-group]'),ee=ev.target.closest('[data-edge]');
 if(port&&el){onPort(byId(el.dataset.node),port.dataset.port,ev);return;}
 if(armed){armed=null;renderEdges();}
 if(el||ge){
  const id=el?.dataset.node;if(id)mediaLead=id;const g=graph.groups.find(g=>g.id===ge?.dataset.group);
  if(g)selectNodes(g.nodeIds,g.id);
  else if(ev.shiftKey||ev.metaKey){const ids=new Set(selected);ids.has(id)?ids.delete(id):ids.add(id);selectNodes(ids);}
  else if(!selected.has(id))selectNodes([id]);
  const startPos=[...selected].map(id=>{const n=byId(id);return {id,x:n.x,y:n.y};});
  if(startPos.length)addGesture(ev,'move',{startPos});return;
 }
 if(ee){selected.clear();groupId='';edgeId=ee.dataset.edge;render();return;}
 addGesture(ev,'box',{original:new Set(ev.shiftKey||ev.metaKey?selected:[])});return;
});
function refreshMoving(){
 for(const el of $$('.node')){const n=byId(el.dataset.node);if(n&&selected.has(n.id)){el.style.left=n.x+'px';el.style.top=n.y+'px';}}
 renderGroups();renderEdges();paintMap();surface.place();
}
stage.addEventListener('pointermove',ev=>{
 const s=screenPoint(ev);stagePoint=s;
 if(!dragging){if(armed){armed.point=toWorld(s);renderEdges();}return;}
 const d=dragging;if(ev.pointerId!==d.pointer)return;d.current=s;const dx=s.x-d.start.x,dy=s.y-d.start.y,v=graph.viewport;
 if(!d.moved&&Math.hypot(dx,dy)>3){d.moved=true;if(d.kind==='move')checkpoint();}
 if(d.kind==='pan'){v.x=d.vx+dx;v.y=d.vy+dy;paintViewport();}
 if(d.kind==='wire'&&armed){armed.point=toWorld(s);renderEdges();}
 if(d.kind==='move'&&d.moved){d.startPos.forEach(o=>{const n=byId(o.id);if(n){n.x=Math.round(o.x+dx/v.zoom);n.y=Math.round(o.y+dy/v.zoom);}});if(!renderFrame)renderFrame=requestAnimationFrame(()=>{renderFrame=0;refreshMoving();});}
 if(d.kind==='box'&&d.moved){const box=$('#box');box.hidden=false;box.style.left=Math.min(s.x,d.start.x)+'px';box.style.top=Math.min(s.y,d.start.y)+'px';box.style.width=Math.abs(dx)+'px';box.style.height=Math.abs(dy)+'px';}
});
function endGesture(ev,cancel=false){
 const d=dragging;if(!d||ev.pointerId!==d.pointer)return;dragging=null;stage.classList.remove('moving');$('#box').hidden=true;
 try{stage.releasePointerCapture(ev.pointerId);}catch{}
 if(d.kind==='wire'){
  if(cancel){armed=null;renderEdges();return;}
  if(!d.moved)return;
  const dest=document.elementFromPoint(ev.clientX,ev.clientY),pe=dest?.closest('[data-port]'),ne=dest?.closest('[data-node]'),a=armed;armed=null;
  if(ne&&a&&(!pe||pe.dataset.port!==a.dir))connect(a.dir==='out'?a.id:ne.dataset.node,a.dir==='out'?ne.dataset.node:a.id);
  else if(a&&!ne&&dest&&stage.contains(dest)&&!dest.closest('[data-node-surface],button,input,video')){
   const point=toWorld(screenPoint(ev));nodeMenu(ev.clientX,ev.clientY);wireMenu={id:a.id,dir:a.dir,point};
  }renderEdges();return;
 }
 if(d.kind==='box'){
  const ids=d.original;if(d.moved&&!cancel){
   const p=toWorld(d.start),q=toWorld(d.current),l=Math.min(p.x,q.x),t=Math.min(p.y,q.y),r=Math.max(p.x,q.x),b=Math.max(p.y,q.y);
   graph.nodes.filter(n=>n.x+244>=l&&n.x<=r&&n.y+nodeHeight(n)>=t&&n.y<=b).forEach(n=>ids.add(n.id));
  }
  if(!cancel)selectNodes(ids);return;
 }
 if(d.moved){mark();refreshStats();renderEdges();paintMap();}
}
stage.addEventListener('pointerup',e=>endGesture(e));stage.addEventListener('pointercancel',e=>endGesture(e,true));
stage.addEventListener('dblclick',e=>{
 if(!project||e.target.closest('button,video,audio,#minimap,#empty,[data-edge],[data-node-surface]'))return;
 const el=e.target.closest('[data-node]');if(el){const n=byId(el.dataset.node);if(assetOf(n))preview(n);else{$('#nodeText')?.focus();}return;}
 addPoint=toWorld(screenPoint(e));nodeMenu(e.clientX,e.clientY);
});
stage.addEventListener('contextmenu',e=>{
 if(!project||e.target.closest('[data-node-surface],textarea,input,video'))return;e.preventDefault();const el=e.target.closest('[data-node]'),ee=e.target.closest('[data-edge]');
 if(el)mediaLead=el.dataset.node;if(el&&!selected.has(el.dataset.node))selectNodes([el.dataset.node]);if(ee){selected.clear();groupId='';edgeId=ee.dataset.edge;render();}
 addPoint=toWorld(screenPoint(e));let rows=ee?[{a:'remove',label:'断开连线',ic:'plug-connected'}]:el?[{a:'preview',label:'预览节点',ic:'player-play'},{a:'copy',label:'复制',ic:'copy',key:'⌘C'},{a:'duplicate',label:'复制到旁边',ic:'stack',key:'⌘D'},{a:'group',label:'创建分组',ic:'stack',key:'⌘G'},'-',{a:'remove',label:'删除选区',ic:'trash'}]:[...Object.entries(kinds).map(([type,k])=>({type,label:k.name+'节点',ic:k.icon})),'-',{a:'paste',label:'粘贴节点',ic:'copy'},{a:'templates',label:'插入工作流',ic:'layers-linked'}];
 if(el&&isMediaNode(byId(el.dataset.node)))rows.unshift({a:'mediaMenu',label:kind(byId(el.dataset.node).type).name+'节点工具',ic:'layers-linked'},'-');
 showMenu(rows,e.clientX,e.clientY);
});
stage.addEventListener('wheel',e=>{
 if(!project||e.target.closest('[data-node-surface],video,audio'))return;e.preventDefault();const v=graph.viewport;
 if(e.ctrlKey||e.metaKey||(!e.deltaX&&Math.abs(e.deltaY)>=45&&Number.isInteger(e.deltaY)))zoomAt(Math.exp(-clamp(e.deltaY,-130,130)*.009),screenPoint(e));
 else{v.x-=e.shiftKey?e.deltaY:e.deltaX;v.y-=e.shiftKey?0:e.deltaY;paintViewport();mark();}
},{passive:false});
let gestureZoom=1;
stage.addEventListener('gesturestart',e=>{e.preventDefault();gestureZoom=graph.viewport.zoom;});
stage.addEventListener('gesturechange',e=>{e.preventDefault();zoomAt(gestureZoom*e.scale/graph.viewport.zoom,screenPoint(e));});
stage.addEventListener('gestureend',e=>e.preventDefault());
$('#minimap').addEventListener('pointerdown',e=>{
 if(!mapTransform)return;const b=e.currentTarget.getBoundingClientRect(),w=e.currentTarget.width,h=e.currentTarget.height,t=mapTransform;
 const p={x:((e.clientX-b.left)*w/b.width-t.dx)/t.z,y:((e.clientY-b.top)*h/b.height-t.dy)/t.z},v=graph.viewport,r=rect();
 v.x=r.width/2-p.x*v.zoom;v.y=r.height/2-p.y*v.zoom;paintViewport();mark();
});
let fileDepth=0;
function dropTarget(el,files){const n=byId(el.closest('[data-node]')?.dataset.node);return isMediaNode(n)&&files.length===1&&(!files[0].type||files[0].type.startsWith(n.type+'/'))?n.id:null;}
const fileDrag=e=>[...(e.dataTransfer?.types||[])].includes('Files');
stage.addEventListener('dragenter',e=>{if(fileDrag(e)){e.preventDefault();fileDepth++;$('#dropLabel').hidden=false;}});
stage.addEventListener('dragover',e=>{if(fileDrag(e)){e.preventDefault();e.dataTransfer.dropEffect='copy';}});
stage.addEventListener('dragleave',e=>{if(fileDrag(e)&&--fileDepth<=0){fileDepth=0;$('#dropLabel').hidden=true;}});
stage.addEventListener('drop',e=>{e.preventDefault();fileDepth=0;$('#dropLabel').hidden=true;const files=[...(e.dataTransfer?.files||[])];if(files.length)importFiles(files,toWorld(screenPoint(e)),dropTarget(e.target,files)).catch(report);});
window.addEventListener('dragover',e=>{if(fileDrag(e))e.preventDefault();});window.addEventListener('drop',e=>e.preventDefault());
let composing=false;
document.addEventListener('compositionstart',()=>{composing=true;},true);
document.addEventListener('compositionend',()=>{composing=false;},true);
function shortcutProtected(el){
 return !!(el?.isContentEditable||el?.closest?.('input,textarea,select,option,form,video,audio,[role=textbox],[role=combobox],[role=spinbutton],dialog,[aria-modal=true],[contenteditable]:not([contenteditable=false])'));
}
function isEditing(e){
 return e.defaultPrevented||e.isComposing||composing||e.keyCode===229||e.key==='Process'||
  shortcutProtected(e.target)||shortcutProtected(document.activeElement)||!!document.querySelector('dialog[open],[aria-modal=true]');
}
function editingGraph(e){
 return !project||projectSwitch||isEditing(e)||dragging||!menu.hidden||workspace.menuOpen()||!!document.querySelector('.media-node-palette:not([hidden])');
}
document.addEventListener('copy',e=>{if(editingGraph(e))return;const data=selectionData();if(!data)return;e.preventDefault();clipboard=data;copiedTimes=0;e.clipboardData.setData('text/plain',JSON.stringify(data));});
document.addEventListener('cut',e=>{if(editingGraph(e)||busy())return;const data=selectionData();if(!data)return;e.preventDefault();clipboard=data;copiedTimes=0;e.clipboardData.setData('text/plain',JSON.stringify(data));removeSelection();});
document.addEventListener('paste',e=>{
 if(editingGraph(e))return;const t=e.clipboardData?.getData('text/plain')||'';
 if(e.clipboardData?.files.length){e.preventDefault();importFiles([...e.clipboardData.files],center()).catch(report);return;}
 try{if(pasteData(JSON.parse(t))){e.preventDefault();return;}}catch{}
 if(t){e.preventDefault();addNode('text',{text:t});}else if(clipboard&&pasteData(clipboard))e.preventDefault();
});
const commandKey=/Mac|iPhone|iPad/i.test(navigator.platform)?'⌘':'Ctrl+';
function shortcutGuide(){
 const cmd=commandKey;
 const keys=[
  ['快捷键 / 聚焦输入','?  /  /'],['引用节点 / 标注','@  /  A'],['创作对话',cmd+'J'],
  ['添加菜单','N / 双击或右键空白处'],['新建文本 / 图片 / 视频','T  /  I  /  V'],
  ['上传素材 / 素材库','U  /  L'],['画布偏好','P'],['搜索节点',cmd+'F'],
  ['编辑选中的图片或视频','E'],['预览选中节点','Enter'],['平移画布','空格 + 拖动 / 中键'],
  ['选择 / 平移模式','S  /  H'],['多选节点','Shift + 点击 / 拖动框选'],
  ['适应全部 / 小地图','F  /  M'],['放大 / 缩小 / 原始比例',cmd+'+  /  '+cmd+'−  /  '+cmd+'0'],
  ['折叠或展开侧栏',cmd+'\\'],['删除节点或连线','Backspace / Delete'],
  ['撤销 / 重做',cmd+'Z  /  '+cmd+'Shift+Z'],['复制 / 剪切 / 粘贴',cmd+'C  /  '+cmd+'X  /  '+cmd+'V'],
  ['就地复制',cmd+'D'],['组合 / 解除组合',cmd+'G  /  '+cmd+'Shift+G'],['一键整理画布并编号','Shift+Alt+F'],
  ['全选 / 保存',cmd+'A  /  '+cmd+'S'],['取消选择 / 收起工具','Esc']
 ];
 dialog('画布快捷键','<div class="keyGrid">'+keys.map(([name,key])=>'<span>'+esc(name)+'</span><kbd>'+esc(key)+'</kbd>').join('')+'</div>');
}
function openPreferences(){
 const light=document.documentElement.classList.contains('lightCanvas');
 dialog('画布偏好','<div class="actions">'+button('theme',light?'切换深色':'切换浅色','circle-dot')+
  button('map',mapShown?'隐藏小地图':'显示小地图','layout-grid')+
  button('sidebar',$('.rail').classList.contains('tap-collapsed')?'展开侧栏':'收起侧栏','layout-dashboard')+'</div>');
}
function addTypedNode(type){
 surface.escape();addPoint=null;mode='select';
 const n=addNode(type);
 revealCard(n);
 stage.focus({preventScroll:true});
 if(isMediaNode(n))surface.showGenerator(n.id);
}
function annotate(){
 const current=selected.size===1?byId([...selected][0]):null;
 if(current?.type==='image')return surface.open(current.id,'annotate');
 const refs=[...selected];
 return textDialog('画布标注','标注文字','',value=>{
  const n=addNode('text',{title:'标注',text:value},refs);revealCard(n);
 });
}
function editSelectedMedia(){
 const current=selected.size===1?byId([...selected][0]):null;
 if(!current||!isMediaNode(current)){toast('请先选中一张图片或一段视频。');return;}
 if(current.type==='image'&&assetOf(current))return editNodeImage(current);
 return surface.open(current.id,current.type==='image'?'annotate':'edit');
}
function canvasCommand(e){
 const key=e.key.normalize('NFKC').toLowerCase();
 const mod=e.metaKey||e.ctrlKey;
 if(e.altKey)return !mod&&e.shiftKey&&e.code==='KeyF'?'layout':null;
 if(mod){
  if(key==='='||key==='+'||e.code==='NumpadAdd')return 'zoomIn';
  if(key==='-'||key==='−'||e.code==='NumpadSubtract')return 'zoomOut';
  if(e.shiftKey)return ({z:'redo',g:'ungroup'})[key];
  return ({z:'undo',y:'redo',a:'selectAll',d:'duplicate',g:'group',f:'findNode',s:'save',j:'agent','0':'zoomReset','\\':'sidebar'})[key];
 }
 if(key==='?'||key==='@')return key==='?'?'help':'mention';
 if(e.shiftKey)return;
 if(key===' '||e.code==='Space')return 'panStart';
 return ({'/':'focusInput',a:'annotate',n:'add',t:'text',i:'image',v:'video',u:'importAssets',p:'preferences',
  l:'assets',f:'fit',m:'map',s:'select',h:'hand',e:'editMedia',delete:'remove',backspace:'remove',enter:'preview'})[key];
}
document.addEventListener('keydown',e=>{
 if(isEditing(e)||!project||projectSwitch)return;
 if(e.key==='Escape'){
  if(!menu.hidden){e.preventDefault();closeMenu();return;}
  if(workspace.closeMenu()||surface.escape()){e.preventDefault();stage.focus({preventScroll:true});return;}
  armed=null;selectNodes([]);return;
 }
 if(editingGraph(e))return;
 if((e.key==='Enter'||e.code==='Space')&&e.target.closest?.('button,a,summary'))return;
 const command=canvasCommand(e);
 if(!command)return;
 e.preventDefault();
 if(e.repeat||busy())return;
 try{
  switch(command){
   case 'save':flush().catch(report);return;
   case 'selectAll':selectNodes(graph.nodes.map(n=>n.id));return;
   case 'panStart':space=true;refreshStats();return;
   case 'sidebar':workspace.toggle();return;
   case 'preferences':openPreferences();return;
   case 'focusInput':surface.escape();workspace.focusInput();return;
   case 'mention':surface.escape();workspace.reference([...selected]);return;
   case 'annotate':Promise.resolve(annotate()).catch(report);return;
   case 'editMedia':Promise.resolve(editSelectedMedia()).catch(report);return;
   case 'text':case 'image':case 'video':addTypedNode(command);return;
   case 'add':{
    const r=rect(),s=stagePoint||{x:r.width/2,y:r.height/2};
    addPoint=toWorld(s);nodeMenu(r.left+s.x,r.top+s.y);return;
   }
   default:act(command).catch(report);
  }
 }catch(error){report(error);}
});
window.addEventListener('keyup',e=>{if(e.code==='Space'){space=false;refreshStats();}});
window.addEventListener('blur',()=>{space=false;composing=false;refreshStats();});
window.addEventListener('resize',()=>{closeMenu();paintMap();});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&change>saved)flush().catch(()=>{});});
async function bootstrap(){
 document.documentElement.classList.toggle('lightCanvas',(await api('/api/appearance')).theme==='light');
 const {projects}=await api('/api/projects');
 const p=projects.length?await api('/api/projects/'+encodeURIComponent(projects[0].id)):await api('/api/projects','POST',{name:'我的画布',document:emptyDoc()});setProject(p);return true;
}
const workspace=window.TapWorkspace.mount({
 icon, kinds, api, dialog, closeDialog, report,
 project:()=>project, nodes:()=>graph.nodes,
 saveDraft:(type,text,references)=>{
  if(!project||projectSwitch)return;
  if(text)graph.tapDraft={type,text,...(references?.length?{references}: {})};
  else if(graph.tapDraft)delete graph.tapDraft;
  else return;
  mark();
 },
 resize:()=>{paintMap();surface.place();},
 focus:id=>{closeDialog();if(byId(id)){selectNodes([id]);fit([byId(id)]);}},
 create:(type,value,referenceIds=[])=>{
  if(!project||projectSwitch)return false;
  addPoint=null;
  const generated=['image','video','audio'].includes(type);
  const node=addNode(type,generated?{prompt:value}:{text:value},referenceIds);
  const box=bounds(graph.nodes),area=safeViewport();
  const available=Math.min(area.width/box.w,area.height/box.h);
  if(graph.nodes.length<=6&&available>=0.6&&available<graph.viewport.zoom)fit();
  else revealCard(node);
  if(isMediaNode(node))surface.showGenerator(node.id);
  return true;
 }
});
$('[data-action=undo]').title='撤销 · '+commandKey+'Z';
$('[data-action=redo]').title='重做 · '+commandKey+'Shift+Z';
$('.modebar [data-action=select]').title='选择与框选 S';
// Restrict external commands to the foreground document. No remote tools or generation.
window.studioCanvasControl=async c=>{
 if(!project||projectSwitch||leaveBlock||conflict)throw Error('请等待当前工程准备就绪。');
 const doc=project.id;
 if(c.expectedProjectId!=null&&c.expectedProjectId!==doc)throw Error('画布已切换，需重新授权。');
 const allowed=['image','text','video','audio'];
 if(c.op==='snapshot'){
   return {projectId:doc,nodes:graph.nodes.map(n=>({id:n.id,kind:allowed.includes(n.type)?n.type:'other',title:String(n.title||'').slice(0,120),
      text:String(n.text||'').slice(0,2000),x:n.x,y:n.y})),links:graph.edges.map(({id,from,to})=>({id,from,to})),
      canUndo:!!undoStack.length,canRedo:!!redoStack.length};
 }
 if(c.expectedProjectId!==doc||document.hidden||dragging||armed||busy()||document.querySelector('dialog[open]')||
    document.activeElement?.closest('input,select,textarea,[contenteditable=true]'))throw Error('当前正在编辑或画布未就绪，请稍后再试。');
 const fields={};
 for(const k of ['title','text','x','y'])if(c[k]!==undefined)fields[k]=c[k];
 const reply={ok:true};
 if(c.op==='fit'){fit();return reply}
 if(c.op==='create'){
   if(!allowed.includes(c.kind))throw Error('不支持的节点类型。');
   addPoint=null;
   const node=addNode(c.kind,fields);revealCard(node);reply.id=node.id;
 }else if(c.op==='connect'){
   const len=graph.edges.length;connect(c.from,c.to);
   if(len===graph.edges.length)throw Error('连接无效、重复或构成循环。');
   reply.id=graph.edges[len].id;
 }else if(c.op==='disconnect'){
   if(!graph.edges.some(e=>e.id===c.id))throw Error('找不到该连线。');
   changeGraph(()=>{graph.edges=graph.edges.filter(e=>e.id!==c.id);edgeId='';});
 }else if(c.op==='update'||c.op==='delete'){
   const n=byId(c.id);
   if(!n||!allowed.includes(n.type))throw Error('找不到可操作的普通节点。');
   if(c.op==='delete'){
     selectNodes([n.id]);removeSelection();
     if(byId(n.id))throw Error('未删除节点。');
   }else changeGraph(()=>Object.assign(n,fields));
 }else if(c.op==='undo'||c.op==='redo'){
   if(!(c.op==='undo'?undoStack:redoStack).length)throw Error('没有可撤销或重做的步骤。');
   undo(c.op==='redo');
 }else throw Error('不支持的操作。');
 await flush();
 return reply;
};
window.addEventListener('studio-agent-open',()=>closeMenu());

window.studioAddLocal=async(pid,items)=>{
 if(!project||project.id!==pid||busy()||projectSwitch||conflict)throw Error('当前画布暂不可用。');
 const first=graph.nodes.length?{x:bounds(graph.nodes).r+84,y:bounds(graph.nodes).t}:center();
 const baseY=Number.isFinite(first.y)?first.y:center().y;
 let col=-1,row=0,last=null;const nodes=[];
 for(const {asset,file,text} of items){
   if(last!==file.kind||row>=4){col++;row=0;last=file.kind}
   const type=text!=null?'text':mediaType(asset);
   const node=nodeNew(kinds[type]?type:'file',{title:file.name.slice(0,110),text:text||'',...(asset?{assetId:asset.id,asset}:{})},
     {x:first.x+col*316,y:baseY+row*304});
   if(asset)materialCache.set(asset.id,asset);
   nodes.push(node);row++
 }
 changeGraph(()=>{graph.nodes.push(...nodes);selected=new Set(nodes.map(n=>n.id));groupId=edgeId='';armed=null;});
 fit(nodes);await flush();toast('已导入 '+nodes.length+' 项本地资产。')
};

window.canvasReady=bootstrap().catch(e=>{status('打开失败',true);toast(e.message);throw e;});
})();

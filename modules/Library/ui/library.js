'use strict';
const $=id=>document.getElementById(id);
const bridge=window.webkit?.messageHandlers;
const labels={image:'图片',video:'视频',audio:'音频',document:'文档',skill:'技能'};
const icons={image:'photo',video:'movie',audio:'wave-sine',document:'file-text',skill:'layers-linked'};
const rooms={image:['Board','分镜'],video:['Film','拉片'],audio:['Sound','音效'],document:['Study','学习'],skill:['Board','分镜']};
const titles={stage:'首页',home:'总览',list:'素材库',favorites:'收藏',tags:'标签'};
const make=(tag,label='',cls='')=>{const el=document.createElement(tag);el.textContent=label;if(cls)el.className=cls;return el;};
function icon(name){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 24 24');
 const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','/icons.svg#i-'+name);svg.append(use);
 return svg;
}
function bind(el,action){
 el.onclick=()=>Promise.resolve().then(action).catch(report);
 return el;
}
function button(label,action,cls='',glyph='',hint=''){
 const b=make('button',label,cls);b.type='button';
 if(glyph)b.prepend(icon(glyph));
 if(hint){b.title=hint;b.setAttribute('aria-label',hint);}
 return bind(b,action);
}
function pressed(b,active){b.setAttribute('aria-pressed',String(active));return b;}
const tip=(label,action,glyph)=>button('',action,'mini',glyph,label);
const number=n=>Number(n||0).toLocaleString('zh-CN');
const pad=n=>String(n).padStart(2,'0');
const dateKey=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const dayName=d=>'日一二三四五六'[d.getDay()];
const formatDay=value=>new Date(value*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function size(n){
 if(n<1024)return n+' B';
 const power=Math.min(4,Math.floor(Math.log(n)/Math.log(1024)));
 return (n/1024**power).toFixed(1)+' '+['B','KB','MB','GB','TB'][power];
}
const nameOf=raw=>raw.split(/[\\/]/).pop();
let tab='stage',month=new Date(),folder='',day='',tag='',offset=0,active=null;
let folders=[],stats={},files=[],batch=false,selection=new Set(),requestNo=0,summaryNo=0,snapshot='';
let noticeTimer,searchTimer,stateNo=0,clearing=false;
month.setDate(1);
function report(err){
 const text=err.message||String(err);
 if($('sheet').open){$('error').textContent=text;return;}
 $('notice').textContent=text;$('notice').hidden=false;clearTimeout(noticeTimer);
 noticeTimer=setTimeout(()=>$('notice').hidden=true,3900);
}
async function api(route,data){
 const options=data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{};
 const res=await fetch(route,options);
 const value=await res.json();
 if(!res.ok||value.error)throw Error(value.error||'操作失败，请重试。');
 return value;
}
function closeSheet(){
 if(clearing)return;
 const media=$('sheetBody').querySelector('video,audio');
 if(media){media.pause();media.removeAttribute('src');media.load();}
 $('sheet').close();$('sheetBody').replaceChildren();$('foot').replaceChildren();
}
function sheet(name,children,actions=[],movie=false){
 $('sheetTitle').textContent=name;
 $('sheetBody').replaceChildren(...children);$('foot').replaceChildren(...actions);
 $('sheet').classList.toggle('viewing',movie);$('error').textContent='';
 if(!$('sheet').open)$('sheet').showModal();
}
function go(room){
 if(bridge?.openModule)bridge.openModule.postMessage(room);
 else report('请从顶部选择工作区。');
}
async function grant(mode,keepView=false){
 if($('sheet').open)closeSheet();
 const method=mode==='files'?'authorizeFiles':'authorizeFolder';
 if(!bridge?.[method])throw Error('请在工作台应用中选择素材。');
 const result=await bridge[method].postMessage(null);
 if(!result)return;
 if(result.error)throw Error(result.error);
 active=null;
 await updateState(true);
 if(mode==='files'){
  await view('list',{id:result.id});
  report('已登记 '+result.count+' 项'+(result.skipped?'，跳过 '+result.skipped+' 项重复或不支持的文件':''));
 }else if(!keepView)await view('home');
}
function addDialog(){
 sheet('添加素材',[make('p','添加文件只登记你点选的文件。授权文件夹会自动检索该目录及子目录，完整路径将在确认前显示。')],
  [button('添加文件',()=>grant('files'),'','plus'),button('允许并选择文件夹',()=>grant('folder'),'light','folder-open')]);
}
function about(){
 sheet('本地素材与授权',[
  make('p','文件名、路径、类型、大小、修改时间、收藏和标签保存在本机。检索不会上传或移动原件。遇到 ZIP 会核对包内文件名来识别技能。'),
  make('p','首页打开时检查已授权文件夹，停留期间每 10 分钟更新一次。点日历按修改日期筛选，搜索框可查文件名、路径和标签。'),
  make('p','暂停会保留已有索引。单独移除一个来源会同时移除它在这里的收藏和标签。清除全部检索结果会保留收藏和标签，重新添加同一路径的文件后即可恢复。原文件和已导入的工程都不受影响。')],
  [button('管理授权',manage),button('知道了',closeSheet,'light')]);
}
function removeSource(r){
 sheet(r.scope==='file'?'移除此文件？':'移除文件夹授权？',[make('p',r.path),
   make('p','此操作会移除对应的检索条目、标签和收藏。原文件及已导入工程的副本会保留。')],
   [button('取消',manage),button('移除授权',async()=>{
    await api('/api/remove',{id:r.id});active=null;selection.clear();folder='';offset=0;
    await updateState(true);manage();
   },'coral')]);
}
function statusText(r){
 if(!r.online)return '已离线或位置变更';
 if(r.scope==='file')return '单独添加';
 if(r.paused)return '已暂停';
 return r.working||r.note||(r.last_scan?'已更新 '+formatDay(r.last_scan):'等待检索');
}
function resetAfterClear(){
 // Drop stale state, search and dashboard responses, even on hidden tabs.
 ++stateNo;++summaryNo;++requestNo;clearTimeout(searchTimer);
 active=null;files=[];folders=[];snapshot='[]';selection.clear();batch=false;
 stats={total:0,stars:0,tags:{},days:{},trend:{},counts:{}};
 folder=day=tag='';offset=0;
 for(const name of ['query','stageQuery','kind'])$(name).value='';
 $('sort').value='recent';$('rows').scrollTop=0;$('reload').disabled=true;
 skillScan.reset();
 $('status').textContent='等待添加本地素材';$('stageStatus').textContent='本地素材';
 for(const child of $('mediaTypes').children)child.lastElementChild.textContent='0';
 window.studioStage.update([]);window.workReel.reload();
 $('mark').onclick=null;
 home();list(0);renderDetail();
}
function confirmClearAll(){
 const ids=folders.map(r=>r.id),roots=folders.filter(r=>r.scope==='folder').length;
 const cancel=button('取消',manage);cancel.id='cancelClear';
 const confirm=button('确认清除',async()=>{
  if(clearing)return;
  clearing=true;
  cancel.disabled=confirm.disabled=$('close').disabled=true;
  confirm.textContent='正在清除…';
  let result;
  try{
   result=await api('/api/clear',{confirm:true,ids});
  }finally{
   clearing=false;cancel.disabled=confirm.disabled=$('close').disabled=false;
   confirm.textContent='确认清除';
  }
  resetAfterClear();closeSheet();
  report('已清除 '+number(result.count)+' 条检索结果，原文件和工程均已保留。');
 },'clear-index');
 confirm.id='confirmClear';
 sheet('清除全部检索结果？',[
  make('p','将停止正在进行的检索，移除 '+number(roots)+' 个文件夹的授权和 '+number(ids.length-roots)+' 个单独添加的文件记录。再次授权前，重新打开工作台也不会自动检索。'),
  make('strong','只清除软件中的索引。原文件和已导入的工程不会被删除或修改。'),
  make('p','收藏和标签保留在本机。重新添加同一路径的素材后会恢复。')
 ],[cancel,confirm]);
 $('sheetBody').scrollTop=0;cancel.focus();
}
function manage(){
 const body=[make('p','只读取在这里授权的位置。暂停自动检索可保留已有索引，移除授权会清除相应记录。')];
 for(const r of folders){
  const row=make('div','','line'),label=make('span',r.path);
  label.append(make('small',statusText(r)+' · '+number(r.count)+' 项'));row.append(label);
  if(r.scope==='folder')row.append(button(r.paused?'恢复检索':'暂停检索',async()=>{
   await api(r.paused?'/api/resume':'/api/pause',{id:r.id});await updateState(true);manage();
  }));
  row.append(button(r.scope==='file'?'移除文件':'移除授权',()=>removeSource(r)));
  body.push(row);
 }
 if(!folders.length)body.push(make('p','尚未添加文件或授权文件夹。'));
 const clear=button('清除全部检索结果',confirmClearAll,'clear-index');
 clear.id='clearAll';clear.disabled=!folders.length;
 sheet('管理授权',body,[clear,button('添加文件',()=>grant('files')),button('授权文件夹',()=>grant('folder'),'light')]);
}
async function organize(ids,patch){
 await api('/api/organize',{ids,...patch});
 selection.clear();
 if($('sheet').open)closeSheet();
 await refreshView();
}
function editTags(items,multiple=false){
 const field=make('input');field.placeholder='例如  夜景，婚礼，转场';field.setAttribute('aria-label','素材标签');
 field.value=multiple?'':items[0].tags.join('，');
 const save=async()=>{
   const tags=[...new Set(field.value.split(/[,，、\n]/).map(v=>v.trim()).filter(Boolean))];
   if(multiple&&!tags.length)throw Error('请填写要添加的标签。');
   await organize(items.map(v=>v.id),{tags,append:multiple});
 };
 const choices=make('div','','toolbar');
 for(const name of Object.keys(stats.tags).slice(0,20)){
  choices.append(button(name,()=>{field.value+=(field.value.trim()?'，':'')+name;field.focus();}));
 }
 sheet(multiple?'给 '+items.length+' 项添加标签':'编辑标签',[make('p',multiple?'保留已有标签，多个新标签用逗号分隔。':'多个标签用逗号分隔，清空并保存可移除全部标签。'),field,choices],
 [button('取消',closeSheet),button('保存标签',save,'light')]);
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)save().catch(report);};
 field.focus();
}
function preview(file){
 const children=[],actions=[];
 const player={video:'video',audio:'audio',image:'img'}[file.kind];
 if(player){
  const content=make(player);content.controls=true;
  content.onerror=()=>content.replaceWith(make('p','该格式暂时无法预览，可使用系统应用打开。'));
  content.src='/preview/'+file.id;children.push(content);
 }
 children.push(make('p',file.path));
 if(file.kind!=='skill')actions.push(button('在系统中打开',()=>api('/api/open',{id:file.id})));
 actions.push(button('显示位置',()=>api('/api/reveal',{id:file.id}),'light','folder'));
 sheet(file.name,children,actions,true);
}
function picked(row){
 active=row;
 for(const item of document.querySelectorAll('[data-row]'))item.classList.toggle('active',item.dataset.row===row.id);
 renderDetail();
}
function renderDetail(){
 document.dispatchEvent(new Event('studio-hide-preview'));
 const file=active;
 const box=$('properties'),meta=$('meta'),art=$('art');
 $('panelTitle').textContent=file?labels[file.kind]+'预览':'素材预览';
 const old=art.querySelector('video');if(old){old.pause();old.removeAttribute('src');old.load();}
 art.replaceChildren();box.replaceChildren();meta.replaceChildren();
 const featured=()=>{art.replaceChildren(icon('folder-open'));};
 $('mark').hidden=!file;
 if(!file){
  featured();bind(art,addDialog);art.setAttribute('aria-label','添加素材');art.title='添加素材';
  meta.append(make('h2','洗小土影视工作台'),make('p','本地素材库'));
  box.append(make('h3',stats.total?'选择素材查看详情':'添加你的第一份素材'),
   make('p',stats.total?'选择左侧素材查看预览，或按文件名和标签搜索。':'仅检索你选定的目录和文件，原件留在原处。'),
   button('允许并选择文件夹',()=>grant('folder'),'primary light','folder-open'));
  if(!stats.total)box.append(button('暂不授权，打开画布',()=>go('Canvas'),'primary subtle'));
  return;
 }
 const fallback=()=>{if(active?.id===file.id)art.replaceChildren(icon(icons[file.kind]));};
 if(['image','video'].includes(file.kind)){
  const image=make(file.kind==='image'?'img':'video');
  image.onerror=fallback;image.muted=true;image.playsInline=true;image.preload='metadata';
  image.src='/preview/'+file.id+(file.kind==='video'?'#t=0.08':'');art.append(image);
 }else fallback();
 bind(art,()=>preview(file));art.title='打开预览';art.setAttribute('aria-label','打开预览');
 const bookmark=pressed($('mark'),file.star);
 bookmark.title=file.star?'取消收藏':'收藏';bookmark.setAttribute('aria-label',bookmark.title);
 bind(bookmark,()=>organize([file.id],{star:!file.star}));
 meta.append(make('h2',file.name),make('p',size(file.size)+'  ·  '+formatDay(file.mtime)));
 const tags=make('div','','toolbar tagbar');
 for(const t of file.tags)tags.append(button(t,()=>view('tags',{tag:t})));
 tags.append(button(file.tags.length?'编辑标签':'添加标签',()=>editTags([file]),'','pencil'));
 const displayPath=file.scope==='file'?file.name:nameOf(file.root)+' / '+file.path.slice(file.root.length+1).split(/[\\/]/).join(' / ');
 const line=make('p',displayPath,'filePath');line.title=file.path;
 const actions=make('div','','toolbar');
 actions.append(button('预览',()=>preview(file),'light','player-play'),
    tip('定位原文件',()=>api('/api/reveal',{id:file.id}),'folder-open'));
 const [room,name]=rooms[file.kind];actions.append(button(name,()=>go(room),'','arrow-up-right'));
 box.append(line,tags,actions);
}
function calendar(){
 const year=month.getFullYear(),n=month.getMonth();
 $('month').textContent=(n+1)+' 月';$('year').textContent=year;
 const start=new Date(year,n,1),now=dateKey(new Date());
 start.setDate(1-(start.getDay()+6)%7);
 $('days').replaceChildren();
 for(let i=0;i<42;i++){
  const date=new Date(start);date.setDate(date.getDate()+i);
  const key=dateKey(date),hits=stats.days[key]||0;
  const b=button(String(date.getDate()),()=>view('list',{day:key}));
  b.classList.toggle('other',date.getMonth()!==n);b.classList.toggle('now',key===now);
  b.classList.toggle('has',hits>0);
  b.title=key+(date.getMonth()===n?' · '+hits+' 项':'');b.setAttribute('aria-label',b.title);$('days').append(b);
 }
}
function chart(){
 const values=[];
 for(let i=6;i>=0;i--){
  const d=new Date();d.setDate(d.getDate()-i);
  values.push([d,stats.trend[dateKey(d)]||0]);
 }
 const high=Math.max(1,...values.map(v=>v[1])),sum=values.reduce((n,v)=>n+v[1],0);
 $('weekly').replaceChildren(make('b',number(sum)),make('small','项修改'));
 const graph=$('chart');graph.replaceChildren();
 for(const [d,n] of values){
  const b=button('',()=>view('list',{day:dateKey(d)}),'','',dateKey(d)+' · '+n+' 项');
  const c=make('canvas','','bars');c.width=38;c.height=150;
  const ctx=c.getContext('2d'),h=Math.max(3,n/high*144);
  const gradient=ctx.createLinearGradient(0,150-h,0,150);gradient.addColorStop(0,'#ffbf9a');gradient.addColorStop(1,'#9775ff');
  ctx.fillStyle=n?gradient:'#a8a3c3';ctx.fillRect(8,150-h,22,h);
  b.append(c,make('span',dayName(d)));graph.append(b);
 }
}
function home(){
 const now=new Date();$('today').textContent=(now.getMonth()+1)+'月'+now.getDate()+'日\n星期'+dayName(now);
 const countFolders=folders.filter(r=>r.scope==='folder').length;
 const actions=[['全部素材',stats.total,()=>view('list')],['已收藏',stats.stars,()=>view('favorites')],['标签',Object.keys(stats.tags).length,()=>view('tags')],['已授权目录',countFolders,manage]];
 $('totals').replaceChildren();
 for(const [name,n,fn] of actions){
  const b=button('',fn,'metric'),line=make('div');line.append(make('b',number(n)),make('em',name.includes('素材')||name==='已收藏'?'项':'个'));
  b.append(line,make('small',name));$('totals').append(b);
 }
 calendar();chart();
 const sources=$('sourceCards');sources.replaceChildren();
 for(const r of folders.filter(v=>v.scope==='folder')){
  const b=button('',()=>view('list',{folder:r.id}),'source','folder'),title=make('span');
  b.title=r.path;title.append(make('b',nameOf(r.path)),make('small',number(r.count)+' 项  ·  '+statusText(r)));b.append(title);sources.append(b);
 }
 const single=folders.filter(r=>r.scope==='file').length;
 if(single)sources.append(button('单独添加 · '+single+' 项',()=>view('list',{folder:'picked'}),'source','file-text'));
 if(!folders.length)sources.append(button('添加文件夹',()=>grant('folder'),'source','folder-open'),make('p','尚未授权任何目录。','empty'));
 $('skills').textContent='技能文件 '+number(stats.counts.skill)+' ›';
 $('tiles').replaceChildren();
 for(const [key,formats] of Object.entries({image:['JPG','PNG'],video:['MP4','MOV'],audio:['WAV','MP3'],document:['PDF','TXT']})){
  const card=button('',()=>view('list',{kind:key}),'tile '+key);
  const caption=make('span',labels[key],'caption'),num=make('b',number(stats.counts[key]));
  num.append(make('small','项'));caption.append(num);
  const orb=make('span','','bubble');orb.append(icon(icons[key]),make('em',formats[0]));card.append(caption,orb,make('i',formats[1]),make('i'));
  $('tiles').append(card);
 }
 const recent=$('recents');recent.replaceChildren();
 for(const row of files.slice(0,5)){
   const b=button('',()=>picked(row),'recentFile '+row.kind,icons[row.kind]);
   const lines=make('span');lines.append(make('b',row.name),make('small',formatDay(row.mtime)));
   b.append(lines);b.dataset.row=row.id;b.classList.toggle('active',row.id===active?.id);recent.append(b);
 }
 if(!files.length)recent.append(make('p','选择文件后，可在此快速预览。','empty'),button('添加文件',()=>grant('files'),'','plus'));
}
// This action owns only the skills job. The rail's ordinary refresh remains separate.
const skillScan=(()=>{
 const route='/api/skills/scan';
 const bar=make('div','','skillScanBar'),status=make('span');
 const run=button('',()=>request(true),'light','focus-2'),caption=make('span');
 const authorize=button('',()=>folders.some(r=>r.scope==='folder')?manage():grant('folder',true),'','folder-open');
 const sourceLabel=make('span');
 run.id='skillScan';run.append(caption);
 status.id='skillScanStatus';status.setAttribute('role','status');status.setAttribute('aria-atomic','true');
 run.setAttribute('aria-describedby',status.id);
 authorize.id='skillScanSource';authorize.append(sourceLabel);
 bar.hidden=true;bar.dataset.noI18n='';bar.append(run,status,authorize);
 $('listing').querySelector('.filters').after(bar);
 let current={state:'idle'},timer=0,revision=0;
 let english=window.__studioLang==='en';
 const text=(zh,en)=>english?en:zh;
 const count=key=>Math.max(0,Number(current[key])||0).toLocaleString(english?'en-US':'zh-CN');
 function render(){
  const roots=folders.filter(r=>r.scope==='folder'),running=current.state==='running';
  const empty=current.state==='empty',failed=current.state==='error';
  const help=text('只扫描已授权文件夹中的技能文件','Scan only skills in authorized folders');
  run.disabled=running;
  run.title=help;
  caption.textContent=running?text('扫描中…','Scanning…'):text('一键扫描','Scan skills');
  bar.dataset.state=current.state;
  authorize.hidden=running||(!empty&&!current.offline);
  sourceLabel.textContent=roots.length?text('管理授权','Manage access'):text('授权文件夹','Allow folder');
  let message=help;
  if(running||current.state==='done'){
   const parts=[text('已检查 '+count('visited')+' 项',count('visited')+' checked'),
                text('找到 '+count('found')+' 项技能',count('found')+' skills found')];
   if(!running||current.added)parts.push(text('新增 '+count('added')+' 项',count('added')+' added'));
   if(current.skipped)parts.push(text('跳过 '+count('skipped')+' 项',count('skipped')+' skipped'));
   if(current.offline)parts.push(text('离线目录 '+count('offline'),count('offline')+' offline'));
   message=(running?'':text('扫描完成 · ','Done · '))+parts.join(' · ');
  }else if(empty){
   message=roots.length?text('没有可扫描的文件夹。请检查授权、暂停状态或磁盘连接。','No folders available. Check access, paused folders or offline drives.'):
    text('请先授权存放技能的文件夹。','Allow access to a folder containing skills first.');
  }else if(failed){
   const detail=String(current.errorText||'').trim();
   message=detail&&(!english||!/[一-鿿]/.test(detail))?detail:text('扫描失败，请重试。','Scan failed. Please try again.');
  }
  status.textContent=message;
 }
 async function request(start){
  if(start&&current.state==='running')return;
  clearTimeout(timer);
  const ticket=++revision;
  const wasRunning=current.state==='running';
  if(start){current={state:'running'};render()}
  try{
   const next=await api(route,start?{}:undefined);
   if(ticket!==revision)return;
   if(!['idle','running','done','empty','error'].includes(next?.state))throw Error();
   current=next;
  }catch{
   if(ticket!==revision)return;
   current={state:'error'};
  }
  render();
  if(current.state==='running'){
   timer=setTimeout(()=>request(false),document.hidden?2400:700);
  }else if((start||wasRunning)&&current.state==='done'){
   // Rerun the current query, including search, source, tag, sorting and paging.
   await updateState(true).catch(report);
  }
 }
 function sync(){
  const shown=['list','favorites','tags'].includes(tab)&&$('kind').value==='skill';
  const entering=shown&&bar.hidden;
  bar.hidden=!shown;
  if(!shown)return;
  render();
  if(entering&&current.state!=='running')request(false);
 }
 function reset(){
  ++revision;clearTimeout(timer);current={state:'idle'};sync();
 }
 function sourcesChanged(){
  if(current.state==='empty'&&folders.some(r=>r.scope==='folder'&&!r.paused&&r.online))current={state:'idle'};
  if(!bar.hidden)render();
 }
 window.addEventListener('studio-language',e=>{
  english=(e.detail||window.__studioLang)==='en';
  if(!bar.hidden)render();
 });
 return {sync,reset,sourcesChanged};
})();
function batchControls(){
 $('selection').hidden=!batch;
 $('batch').textContent=batch?'结束多选':'多选整理';
 $('nSelected').textContent='已选 '+selection.size+' 项';
 for(const id of ['collect','unstar','tagMany'])$(id).disabled=!selection.size;
 $('all').textContent=files.length&&files.every(v=>selection.has(v.id))?'取消全选':'全选本页';
}
function list(total){
 const name=tab==='tags'&&tag?tag:day||titles[tab];
 $('listTitle').textContent=name;$('chips').replaceChildren();
 const filters=[['','全部来源'],...folders.filter(r=>r.scope==='folder').map(r=>[r.id,nameOf(r.path)])];
 if(folders.some(r=>r.scope==='file'))filters.push(['picked','单独添加的文件']);
 $('scope').replaceChildren(...filters.map(([v,name])=>new Option(name,v)));$('scope').value=folder;
 if(tab==='tags'){
  $('chips').append(pressed(button('全部',()=>{tag='';offset=0;return results();}),!tag));
  for(const [t,count] of Object.entries(stats.tags))$('chips').append(pressed(button(t+' '+count,()=>{tag=t;offset=0;return results();}),tag===t));
  if(!Object.keys(stats.tags).length)$('chips').append(make('small','选择一项素材即可添加标签，也可以多选整理。'));
 }
 $('chips').hidden=tab!=='tags';
 const rows=$('rows');rows.replaceChildren();
 if(!files.length)rows.append(make('p',tab==='favorites'?'暂无匹配的收藏。点素材旁的书签即可收藏。':'没有匹配的素材。可以清除筛选，或添加其他文件。','empty'),button('添加素材',addDialog,'','plus'));
 for(const row of files){
  const el=make('div','','row '+row.kind);el.dataset.row=row.id;el.classList.toggle('active',row.id===active?.id);
  if(batch){
   const cb=make('input');cb.type='checkbox';cb.checked=selection.has(row.id);cb.setAttribute('aria-label','选择 '+row.name);
   cb.onchange=()=>{if(cb.checked&&selection.size>=200){cb.checked=false;return report('每批最多整理 200 项。');}
    if(cb.checked)selection.add(row.id);else selection.delete(row.id);batchControls();};el.append(cb);
  }
  const select=button('',()=>picked(row),'file');
  const mark=make('span','','icon');
  if(row.kind==='image'&&row.size<8*1024*1024){
   const img=make('img');img.alt='';img.loading='lazy';img.src='/preview/'+row.id;
   img.onerror=()=>mark.replaceChildren(icon('photo'));mark.append(img);
  }else mark.append(icon(icons[row.kind]));
  const copy=make('span',row.name,'rowTitle');copy.append(make('small',row.tags.length?row.tags.join('  ·  '):nameOf(row.root)));
  select.title=row.path;select.append(mark,copy);
  const fav=tip(row.star?'取消收藏':'收藏',()=>organize([row.id],{star:!row.star}),'bookmark');
  el.append(select,make('small',size(row.size)),pressed(fav,row.star),tip('编辑标签',()=>editTags([row]),'pencil'));
  rows.append(el);
 }
 $('count').textContent=number(total)+' 项';$('page').textContent=(total?1+offset/48:0)+' / '+Math.ceil(total/48);
 $('prev').disabled=!offset;$('next').disabled=offset+files.length>=total;batchControls();
}
async function results(prefer=''){
 const ticket=++requestNo;
 const args=(tab==='home'||tab==='stage')?{}:{q:$('query').value.trim(),folder,kind:$('kind').value,star:tab==='favorites'?'1':'0',sort:$('sort').value,day,tag,offset};
 const data=await api('/api/search?'+new URLSearchParams(args));
 if(ticket!==requestNo)return;
 if(!data.items.length&&offset){offset=0;return results();}
 files=data.items;
 const cover=tab==='home'?files.slice(0,5).find(f=>f.kind==='image'):null;
 active=files.find(f=>f.id===(prefer||active?.id))||cover||files[0]||null;
 if(tab==='stage'){
   $('stageStatus').textContent=folders.some(r=>r.working)?'正在检索 · '+number(stats.total)+' 项':stats.total?'本机已收录 '+number(stats.total)+' 项素材':'本地素材';
   for(const child of $('mediaTypes').children)child.lastElementChild.textContent=number(stats.counts[child.dataset.kind]);
   window.studioStage.update(files);window.workReel.reload();
   return;
 }
 if(tab==='home')home();else list(data.total);
 renderDetail();
}
async function refreshView(){
 const id=++summaryNo;
 const data=await api('/api/dashboard?month='+dateKey(month).slice(0,7));
 if(id!==summaryNo)return;
 stats=data;
 if(tag&&!stats.tags[tag])tag='';
 await results();
}
async function view(mode,params={}){
 document.dispatchEvent(new Event('studio-hide-preview'));
 clearTimeout(searchTimer);
 document.body.dataset.view=mode;
 $('stageHome').hidden=mode!=='stage';
 document.querySelector('.workspace').hidden=mode==='stage';
 window.studioStage.active(mode==='stage');window.workReel.stop();
 tab=mode;day=params.day||'';folder=params.folder||'';tag=params.tag||'';offset=0;batch=false;selection.clear();
 $('kind').value=params.kind||'';$('sort').value='recent';
 if(!params.query)$('query').value='';
 $('overview').hidden=tab!=='home';$('listing').hidden=tab==='home';
 skillScan.sync();
 for(const b of $('tabs').children)pressed(b,b.dataset.tab===tab);
 $('rows').scrollTop=0;
 await results(params.id);
}
async function updateState(force=false){
 if(clearing)return;
 const ticket=++stateNo;
 const data=await api('/api/state');
 if(ticket!==stateNo||clearing)return;
 const now=JSON.stringify(data.folders);
 if(!force&&snapshot===now)return;
 snapshot=now;folders=data.folders;
 skillScan.sourcesChanged();
 if($('sheet').open&&$('clearAll')&&$('clearAll').disabled!==!folders.length)manage();
 const running=folders.find(r=>r.working);
 $('reload').disabled=!folders.some(r=>r.scope==='folder'&&!r.working&&!r.paused);
 $('status').textContent=running?.working||(!folders.length?'等待添加本地素材':'本机索引 · '+number(folders.reduce((n,f)=>n+f.count,0))+' 项');
 await refreshView();
}
async function poll(){
 try{await updateState();}catch(e){report(e);}
 setTimeout(poll,folders.some(r=>r.working)?950:3000);
}
for(const el of document.querySelectorAll('[data-icon]'))el.prepend(icon(el.dataset.icon));
for(const [key,glyph] of Object.entries({stage:'assembly',home:'layout-grid',list:'folders',favorites:'bookmark',tags:'stack'})){
 const b=button(titles[key],()=>view(key),'',glyph);b.dataset.tab=key;$('tabs').append(pressed(b,key==='stage'));
}
for(const [key,glyph] of Object.entries({Board:'movie',Sound:'headphones',Canvas:'layout-dashboard',Film:'video'})){
 $('satellites').append(tip('打开'+({Board:'分镜',Sound:'音效',Canvas:'画布',Film:'拉片'}[key]),()=>go(key),glyph));
}
$('kind').add(new Option('全部类型',''));
for(const [k,title] of Object.entries(labels))$('kind').add(new Option(title,k));
bind($('quickAdd'),addDialog);bind($('files'),()=>grant('files'));bind($('allow'),()=>grant('folder'));
bind($('manage'),manage);bind($('sources'),manage);bind($('help'),about);
bind($('reload'),async()=>{await api('/api/refresh',{});await updateState(true);report('已请求更新授权目录');});
for(const id of ['openList','browse','allRecent'])bind($(id),()=>view('list'));
bind($('skills'),()=>view('list',{kind:'skill'}));
for(const [id,n] of [['monthPrev',-1],['monthNext',1],['resetMonth',0]])bind($(id),()=>{
 const now=new Date();month=n?new Date(month.getFullYear(),month.getMonth()+n,1):new Date(now.getFullYear(),now.getMonth(),1);
 return refreshView();
});
for(const id of ['kind','scope','sort'])$(id).onchange=()=>{
 folder=$('scope').value;offset=0;selection.clear();skillScan.sync();results().catch(report);
};
bind($('reset'),()=>view('list'));
bind($('prev'),()=>{offset=Math.max(0,offset-48);$('rows').scrollTop=0;return results();});
bind($('next'),()=>{offset+=48;$('rows').scrollTop=0;return results();});
bind($('batch'),()=>{batch=!batch;selection.clear();return results();});
bind($('all'),()=>{
 const remove=files.every(f=>selection.has(f.id));
 for(const f of files){if(remove)selection.delete(f.id);else if(selection.size<200)selection.add(f.id);}
 return results();
});
bind($('collect'),()=>organize([...selection],{star:true}));
bind($('unstar'),()=>organize([...selection],{star:false}));
bind($('tagMany'),()=>editTags([...selection].map(id=>({id})),true));
bind($('close'),closeSheet);$('sheet').oncancel=e=>{e.preventDefault();closeSheet();};
function searchNow(){
 clearTimeout(searchTimer);offset=0;selection.clear();
 if(tab==='home')view('list',{query:true}).catch(report);else results().catch(report);
}
$('query').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(searchNow,190);};
$('find').onsubmit=e=>{e.preventDefault();searchNow();};
for(const el of document.querySelectorAll('[data-room]'))bind(el,()=>go(el.dataset.room));
for(const el of document.querySelectorAll('[data-channel]'))bind(el,()=>view('list',{kind:el.dataset.channel}));
for(const kind of ['image','video','audio','document','skill']){
 const b=button(labels[kind],()=>view('list',{kind}),'',icons[kind]);
 b.dataset.kind=kind;b.append(make('b','0'));$('mediaTypes').append(b);
}
bind($('stageSource'),manage);
$('stageFind').onsubmit=e=>{
 e.preventDefault();$('query').value=$('stageQuery').value.trim();
 view('list',{query:true}).catch(report);
};
document.addEventListener('keydown',e=>{
 if(tab==='stage'&&!$('preferences').open&&!$('sheet').open&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&e.key==='/'&&e.target!==$('stageQuery')){
    e.preventDefault();$('stageQuery').focus();
 }
});
window.studioStage.init(icon);
window.workReel.init({api,icon,report,bridge,preview,view,updateState});
window.homeSettings.init({api,icon,report,bridge,view}).finally(poll);

// A single, disposable hover player. A click still opens the regular media viewer.
;(()=>{
 const layer=make('aside','','media-hover-viewer');
 const picture=make('div'),name=make('strong');layer.append(picture,name);layer.hidden=true;layer.setAttribute('aria-hidden','true');
 document.body.append(layer);
 let owner=null,timer=0,element=null,epoch=0;
 function close(){
   epoch++;clearTimeout(timer);
   if(owner)owner.classList.remove('is-peeking');
   owner=null;
   if(element?.tagName==='VIDEO'){element.pause();element.removeAttribute('src');element.load()}
   if(element)element.onerror=null;
   element=null;picture.replaceChildren();layer.hidden=true;
 }
 function play(target,item){
   if(!item||!['video','image'].includes(item.kind)||document.hidden||$('sheet').open)return;
   close();owner=target;
   const turn=epoch;
   timer=setTimeout(()=>{
     if(owner!==target||!target.isConnected||turn!==epoch||document.hidden||$('sheet').open)return;
     const r=target.getBoundingClientRect(),video=item.kind==='video';
     owner.classList.add('is-peeking');
     const width=Math.min(500,innerWidth*.39),height=Math.min(365,innerHeight*.52);
     const media=make(video?'video':'img');element=media;
     const onLeft=r.left>innerWidth*.60;
     const x=onLeft?r.left-width-17:r.left+Math.min(r.width,62)+16;
     layer.style.width=width+'px';
     layer.style.left=Math.max(12,Math.min(x,innerWidth-width-12))+'px';
     layer.style.top=Math.max(12,Math.min(r.top+r.height/2-height/2,innerHeight-height-62))+'px';
     picture.style.height=height+'px';
     const autoplay=video&&document.body.dataset.videoHover!=='false';
     if(video){media.defaultMuted=true;media.muted=true;media.loop=true;media.playsInline=true;media.autoplay=autoplay;media.preload=autoplay?'auto':'metadata';if(!autoplay)media.poster='/poster/'+item.id}
     else media.alt='';
     const failed=()=>{
       if(epoch!==turn||media!==element)return;
       picture.replaceChildren(make('span','此格式无法在窗口中预览，可点击素材查看详情。'))
     };
     media.onerror=failed;
     name.textContent=item.name;name.dataset.noI18n='true';picture.replaceChildren(media);
     layer.hidden=false;
     media.src='/preview/'+item.id;
     if(autoplay)media.play().catch(()=>{if(epoch===turn&&media===element&&media.error)failed()})
   },183)
 }
 function hit(node){
   if(!(node instanceof Element))return null;
   return node.closest('#art,.row .file,.recentFile');
 }
 document.addEventListener('pointerover',e=>{
   if(e.pointerType==='touch')return;
   const el=hit(e.target);if(!el||owner===el)return;
   const id=el.closest('[data-row]')?.dataset.row;
   play(el,el.id==='art'?active:files.find(f=>f.id===id))
 },true);
 document.addEventListener('pointerout',e=>{if(owner&&owner.contains(e.target)&&!owner.contains(e.relatedTarget))close()},true);
 for(const name of ['pointerdown','wheel','keydown','visibilitychange','studio-hide-preview'])document.addEventListener(name,close,true);
 window.addEventListener('resize',close);
 window.addEventListener('blur',close);
 window.addEventListener('pagehide',close);
 new MutationObserver(()=>{if(owner&&!owner.isConnected)close()}).observe($('rows'),{childList:true});
})();

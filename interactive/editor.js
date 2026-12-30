const M=StoryModel,C=FilmCore;
const $=(s,root=document)=>root.querySelector(s),$$=(s,root=document)=>[...root.querySelectorAll(s)];
const byId=(list,id)=>list.find(o=>o.id===id);
const h=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
let p,chapter,selected,views,coverage,undo=[],redo=[],query='',collapsed=new Set(),noticeTimer,observer;
const current=()=>byId(p.nodes,selected);
const currentNodes=()=>p.nodes.filter(n=>n.chapter===chapter);
function chapterTitle(id){
  const index=p.chapters.findIndex(c=>c.id===id);
  return index<0?'未归档章节':'第'+('一二三四五六七八九十'[index]||index+1)+'章 · '+p.chapters[index].title;
}
function btn(action,ic,label='',title=label,id='',cls=''){
  return `<button type="button" data-do="${action}" data-id="${h(id)}" title="${h(title)}" aria-label="${h(title||label)}" class="${cls}">${ic?icon(ic):''}${label?'<span>'+h(label)+'</span>':''}</button>`;
}
function toast(message){
  clearTimeout(noticeTimer);const el=$('#notice');el.textContent=message;el.classList.add('visible');
  noticeTimer=setTimeout(()=>el.classList.remove('visible'),3400);
}
function closePop(){$('#floating').replaceChildren()}
function pop(anchor,body){
  const el=$('#floating');
  el.innerHTML='<div class="popover">'+body+'</div>';
  const box=el.firstChild;
  const r=anchor.getBoundingClientRect?anchor.getBoundingClientRect():{left:anchor.clientX,bottom:anchor.clientY};
  box.style.left=Math.max(8,Math.min(innerWidth-box.offsetWidth-8,r.left))+'px';
  box.style.top=Math.max(8,Math.min(innerHeight-box.offsetHeight-8,r.bottom+7))+'px';
}
function closeModal(){
  const m=$('#modal');
  if(m.open)m.close();m.replaceChildren();
}
function modal(title,body,width=480,submit=null,submitLabel='保存'){
  closePop();
  const m=$('#modal');
  m.style.width=width+'px';
  m.innerHTML=`<div class="modal-head row"><h2 class="truncate">${h(title)}</h2><span class="spacer"></span>${btn('close','x','','关闭','','tiny')}</div>
    <form><div class="modal-body">${body}</div>${submit?`<div class="modal-foot row"><span class="spacer"></span>${btn('close','','取消')}<button class="primary" type="submit">${h(submitLabel)}</button></div>`:''}</form>`;
  const form=$('form',m);
  form.onsubmit=e=>{e.preventDefault();if(submit)submit(new FormData(form))};
  if(!m.open)m.showModal();
  $('[autofocus]',m)?.focus();
}
function askName(title,initial,fn){
  modal(title,row('名称','<input autofocus name="title" required maxlength="120" value="'+h(initial)+'">'),415,f=>{
    const value=f.get('title').trim();if(!value)return toast('请输入名称');closeModal();fn(value);
  });
  $('#modal input').select();
}
function projectMenu(anchor){
  const group=(name,buttons)=>'<section><div class="menu-title">'+name+'</div>'+buttons+'</section>';
  pop(anchor,'<div class="project-menu">'+group('项目与文件',
    btn('new','plus','新建项目')+btn('projects','folder','本地项目')+btn('import','upload','导入项目 JSON')+
    btn('rename','edit','重命名项目')+btn('save','save','保存项目')+btn('copyProject','copy','另存副本')+
    btn('backups','time','备份与恢复')+btn('guide','book','新手中心'))+group('创作练习',btn('showcase','fork','新建文字示例副本'))+'</div>');
}
function nodeMenu(id,anchor){
  selectOnly(id);
  pop(anchor,btn('playHere','play','从此处严格预览',undefined,id)+btn('debugHere','bolt','从此处调试',undefined,id)+'<hr>'+
    btn('start','flag','设为起点',undefined,id)+btn('duplicate','copy','复制节点',undefined,id)+btn('removeNode','trash','删除节点',undefined,id,'danger'));
}
const paletteTypes={...M.types,battleNode:['视频战斗','bolt','#ffb577']};
function addMenu(anchor,point){
  pop(anchor,'<div class="menu-title">添加节点</div>'+Object.entries(paletteTypes).map(([k,[title,ic,tone]])=>
    `<button type="button" data-insert="${k}" style="--tone:${tone}">${icon(ic)}${title}</button>`).join(''));
  for(const el of $$('#floating [data-insert]'))el.onclick=()=>{closePop();createNode(el.dataset.insert,point)};
}
function previewMenu(anchor){
  pop(anchor,btn('play','play','从头严格预览')+btn('playHere','target','从选中节点预览',undefined,selected)+'<hr>'+
    btn('debug','bolt','从头调试')+btn('debugHere','sliders','从选中节点调试',undefined,selected)+'<p>调试可强制选择出口，不计入走查覆盖。</p>');
}
// Decode voice metadata before opening the player. Modal cancellation is
// respected and analysis never changes storage belonging to another project.
async function withSpeech(next){
  const project=p;
  if(![...voiceSourceIds(p)].some(id=>byId(p.assets,id)?.vad===undefined))return next([]);
  modal('本地人声检测','<p class="hint" id="voice-preflight">正在读取对白采样，标记说话与停顿。分析只在本机进行。</p>',460);
  const tag=$('#voice-preflight');
  const {changed,failed}=await ensureVoiceActivity(project);
  if(p!==project)return;
  if(changed)save();
  if(!tag?.isConnected||!$('#modal').open)return;
  closeModal();
  if(failed.length)toast('部分对白无法检测人声，请在音频编辑器中复核。未检测的部分不会压低音乐。');
  return next(failed);
}
function startPreview(id,debug=false){
  return withSpeech(()=>mountPreview(id,debug));
}
function mountPreview(id,debug=false){
  if(!byId(p.nodes,id))return toast('请先指定有效的起点');
  const root=$('#screen');
  if(!root.hidden)return;
  closeModal();closePop();connect=null;space=false;
  root.hidden=false;$('#app').inert=true;
  let dispose;
  function end(){
    dispose?.();root.hidden=true;root.replaceChildren();$('#app').inert=false;
    if(!debug)flushEdit();
    // Playback changes coverage only; keep the existing canvas and inspector.
  }
  try{dispose=FilmPlayer.mount(root,p,{start:id,debug,coverage,assetURL,onProgress:()=>{if(!debug)deferSave()},onClose:end})}
  catch(e){end();toast('无法预览 · '+e.message)}
}
function createNode(type,point){
  const el=$('#surface'),r=el.getBoundingClientRect();
  const pos=point||world(r.left+canvasWidth()/2,r.top+r.height/2);
  if(!Object.hasOwn(paletteTypes,type))return;
  const n=M.node(type==='battleNode'?'qte':type,chapter,pos.x-WIDTH/2,pos.y-70);
  if(type==='battleNode'){
    n.combat=FilmCombat.defaults();n.title='新战斗';n.seconds=16;
    n.exits[0].label='击败对手';n.exits[1].label='战败或超时';
  }
  if(!point){
    const nodes=currentNodes();
    const origX=n.x,origY=n.y;
    for(let i=1;nodes.some(t=>Math.abs(t.x-n.x)<WIDTH+30&&Math.abs(t.y-n.y)<230);i++){
      n.x=origX+Math.round(Math.cos(i*2.4)*Math.sqrt(i)*160);
      n.y=origY+Math.round(Math.sin(i*2.4)*Math.sqrt(i)*160);
    }
  }
  commit(()=>{p.nodes.push(n);selected=n.id;if(!p.start)p.start=n.id;collapsed.delete(chapter)});
  locate(n.id,!point);
}
function duplicate(id){
  const n=byId(p.nodes,id);if(!n)return;
  const copy={...structuredClone(n),id:M.id(),x:n.x+52,y:n.y+64,title:n.title+' 副本'};
  commit(()=>{p.nodes.push(copy);selected=copy.id});locate(copy.id);
}
function removeNode(id){
  const node=byId(p.nodes,id);if(!node)return;
  if(!confirm('删除「'+node.title+'」并断开相关连线？可通过撤销恢复。'))return;
  commit(()=>{
    p.nodes=p.nodes.filter(n=>n!==node);
    for(const n of p.nodes)for(const e of n.exits)if(e.target===id)e.target='';
    if(p.start===id)p.start='';
    if(selected===id)selected=currentNodes()[0]?.id||'';
  });
}
function chapterEdit(id){
  const c=byId(p.chapters,id),index=p.chapters.indexOf(c);
  if(!c){
    askName('新增章节','新章节',title=>commit(()=>{
      const ch={id:M.id(),title};p.chapters.push(ch);chapter=ch.id;selected='';
    },false));
    return;
  }
  modal('编辑章节',row('章节名称','<input required autofocus name="title" value="'+h(c.title)+'">')+
    '<div class="row">'+(index>0?btn('earlier','left','前移',undefined,id):'')+
    (index<p.chapters.length-1?btn('later','right','后移',undefined,id):'')+
    '<span class="spacer"></span>'+btn('removeChapter','trash','删除空章',undefined,id,'danger')+'</div>',450,form=>{
      const title=form.get('title').trim();if(!title)return toast('请输入名称');
      closeModal();commit(()=>c.title=title,false);
    });
}
function orderChapter(id,delta){
  const arr=p.chapters,i=arr.findIndex(c=>c.id===id);
  if(!arr[i+delta])return;
  closeModal();commit(()=>arr.splice(i+delta,0,...arr.splice(i,1)),false);
}
function removeChapter(id){
  if(p.chapters.length<2||p.nodes.some(n=>n.chapter===id))return alert('请至少保留一章。只可删除空章，可在节点属性底部更换所属章节。');
  closeModal();
  commit(()=>{
    p.chapters=p.chapters.filter(c=>c.id!==id);
    if(chapter===id){chapter=p.chapters[0].id;selected=currentNodes()[0]?.id||''}
  },false);
}
function chooseChapter(id){
  if(chapter===id){collapsed.has(id)?collapsed.delete(id):collapsed.add(id);outline();return}
  collapsed.delete(id);connect=null;chapter=id;selected=currentNodes()[0]?.id||'';
  document.body.classList.remove('showLeft');
  refresh();save();
}
function outline(){
  const search=query.trim().toLowerCase();
  const list=p.chapters.slice();
  for(const n of p.nodes)if(!byId(list,n.chapter))list.push({id:n.chapter,title:'未归档'});
  $('#tree').innerHTML=list.map((c,order)=>{
    const active=chapter===c.id,nodes=p.nodes.filter(n=>n.chapter===c.id&&(!search||(n.title+n.text+chapterTitle(c.id)).toLowerCase().includes(search)));
    if(search&&!nodes.length)return '';
    const show=search||(active&&!collapsed.has(c.id));
    return `<div class="chapter ${active?'active':''}">
      <div class="row chapter-row"><button type="button" data-do="chapter" data-id="${c.id}">${icon(show?'down':'right',14)}<span class="chapter-index">${String(order+1).padStart(2,'0')}</span><b class="truncate">${h(c.title)}</b><small>${nodes.length}</small></button>${btn('chapterEdit','more','','编辑章节',c.id,'tiny')}</div>
      ${show?`<div class="tree-nodes">${nodes.map(n=>{
        const [,ic,tone]=M.types[n.type];
        return `<button type="button" class="tree-node ${n.id===selected?'chosen':''}" data-do="locate" data-id="${n.id}" style="--tone:${tone}">${icon(ic,15)}<span class="truncate">${h(n.title||'未命名节点')}</span>${n.exits.some(e=>!e.target)?'<span class="open-port" title="存在未连线的出口">缺线</span>':''}${n.id===p.start?'<i title="项目起点"></i>':''}</button>`;
      }).join('')}</div>`:''}
    </div>`;
  }).join('')||'<p class="hint">没有匹配的节点</p>';
}
function refresh(mode='all'){
  if(mode==='audio'){
    $('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length;return;
  }
  if(mode==='move'||mode==='card'){
    $('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length;
    if(mode==='move'){canvasMoved();return}
    refreshCard(selected);
    const item=$('#tree .tree-node[data-id="'+selected+'"] .truncate');
    if(item)item.textContent=current()?.title||'未命名节点';
    return;
  }
  $('#projectTitle').textContent=p.title;
  document.title=p.title+' · 洗小土互动影游';
  outline();draw();if(mode!=='canvas')inspect();
  $('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length;
  const count=C.validate(p).filter(i=>i.level==='error').length;
  $('#checkCount').textContent=count||'';
  $('#checkCount').hidden=!count;
}
function shell(){
  observer?.disconnect();closePop();
  document.body.classList.remove('focus-mode');
  $('#app').innerHTML=`<header id="header">
    <div class="brand"><svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M3 8 12 3 29 13Q32 15.5 29 18L12 28 3 23 16.2 15.5Z" fill="var(--accent)"/><path d="M2 12 8 15.5 2 19Z" stroke="var(--accent)" stroke-width="2.8" stroke-linejoin="round"/></svg><span>洗小土互动影游</span></div>
    <div class="barline"></div>
    <button id="projectSwitch" data-do="project" title="项目管理"><b id="projectTitle" class="truncate"></b>${icon('down',14)}</button>
    <button data-do="save" id="saved"></button>
    <nav>${btn('canvas','canvas','剧情画布',undefined,'','active')}${btn('library','library','设定库')}${btn('media','image','素材库')}${btn('coverage','chart','走查覆盖')}</nav>
    <div class="spacer"></div>
    <button data-do="check" title="项目检查" class="plain">${icon('scan',18)}<span>检查</span><small id="checkCount"></small></button>
    <div class="split">${btn('play','play','预览','从头严格预览')}${btn('previewMenu','down','','预览方式')}</div>
    ${btn('export','download','导出')}
  </header>
  <div class="workspace">
    <aside id="left">
      <div class="section-head"><strong>章节大纲</strong><span class="spacer"></span>${btn('chapterEdit','plus','','新增章节','','tiny')}${btn('toggleLeft','x','','关闭大纲','','tiny mobile')}</div>
      <div class="searchbox">${icon('search',16)}<input id="query" placeholder="搜索节点" aria-label="搜索节点"><kbd>/</kbd></div><div id="tree"></div>
      <div class="palette"><button type="button" data-do="palette" aria-expanded="true" aria-controls="nodeTypes"><strong>节点库</strong><span class="spacer"></span><small>点击或拖入</small>${icon('down',14)}</button>
      <div id="nodeTypes" class="tiles">${Object.entries(paletteTypes).map(([type,[title,ic,tone]])=>`<button data-do="add" data-id="${type}" draggable="true" style="--tone:${tone}" title="点击或拖放添加${title}">${icon(ic,16)}${type==='story'?'剧情':title}</button>`).join('')}</div></div>
      <div class="foot row">${btn('guide','book','新手中心',undefined,'','plain')}<span class="spacer"></span>${btn('lesson','book','','文字教程','','tiny')}${btn('help','help','','使用帮助','','tiny')}${btn('backups','time','','备份与恢复','','tiny')}</div>
    </aside>
    <main id="surface">
      <div id="world"></div>
      <div id="empty" hidden><p>此章节暂无节点</p>${btn('addMenu','plus','添加节点')}</div>
      <div class="canvas-tools">
        ${btn('toggleLeft','collapse','','切换大纲','','tiny')}
        <b id="crumb" class="truncate"></b><span class="spacer"></span>
        <div class="tool-box"><button class="tiny" id="undo" data-do="undo" title="撤销" aria-label="撤销">${icon('undo')}</button><button class="tiny" id="redo" data-do="redo" title="重做" aria-label="重做">${icon('redo')}</button><i></i>${btn('pointer','pointer','','选择和移动节点','','tiny on')}${btn('hand','hand','','抓手平移','','tiny')}</div>
        ${btn('addMenu','plus','添加节点')}${btn('toggleRight','sliders','','切换属性','','tiny mobile-right')}
      </div>
      <div id="linkHint" hidden>点选目标节点完成连线　Esc 取消</div>
      <div id="zoomTools" class="tool-box">${btn('minus','minus','','缩小','','tiny')}<button id="zoomValue" data-do="actual" title="原始比例"></button>${btn('plus','plus','','放大','','tiny')}<i></i>${btn('fit','fit','','适应画布　F','','tiny')}${btn('map','map','','显示或隐藏小地图','','tiny')}<i></i>${btn('focusCanvas','grid','专注','收起或恢复两侧面板　⇧ F','','plain focus-canvas')}</div>
      <svg id="mini" role="img" aria-label="画布小地图" viewBox="0 0 154 95"></svg>
    </main>
    <aside id="right"><div class="section-head"><strong>节点属性</strong><span class="spacer"></span>${btn('nodeMenu','more','','节点操作','','tiny')}${btn('toggleRight','x','','收起属性','','tiny')}</div>
      <div id="inspector"></div>
      <div class="inspector-foot">${btn('playHere','play','从此节点预览')}${btn('debugHere','bolt','调试','从此节点调试')}</div>
    </aside>
  </div>`;
  $('#query').oninput=e=>{query=e.target.value;outline()};
  for(const el of $$('.tiles button'))el.ondragstart=e=>{e.dataTransfer.setData('application/yingzhi',el.dataset.id);e.dataTransfer.effectAllowed='copy'};
  canvasEvents();inspectorEvents();refresh();showStatus();handMode(false);
  let width=$('#surface').clientWidth,height=$('#surface').clientHeight;
  observer=new ResizeObserver(()=>{
    const el=$('#surface');
    if(el.clientWidth===width&&el.clientHeight===height)return;
    width=el.clientWidth;height=el.clientHeight;fit(false);
  });observer.observe($('#surface'));
}
function focusCanvasMode(){
  if(drag)return;
  const body=document.body,focus=body.classList.toggle('focus-mode'),button=$('.focus-canvas');
  if(focus){
    body.classList.remove('showRight','showLeft');
  }else if($('#inspector')?.dataset.current!==selected)inspect();
  button.setAttribute('aria-pressed',String(focus));
  button.querySelector('span').textContent=focus?'退出专注':'专注';
  requestAnimationFrame(()=>{if(p)fit(false)});
}
function handMode(on){
  hand=on;$('#surface').classList.toggle('hand',hand);
  $('[data-do="pointer"]').classList.toggle('on',!hand);$('[data-do="hand"]').classList.toggle('on',hand);
}
function help(){
  modal('使用帮助',`<div class="guide">
    <b>创作</b><p>左上角项目名可新建、保存、备份和导入。点击或拖动左侧节点库添加节点，单击编辑，拖动卡片移动。右键空白处也可添加。</p>
    <b>连线与导航</b><p>从右侧圆点拖到目标卡片，或点圆点再点卡片。右键圆点断线。跨章目标在属性的出口下拉框中选择。滚轮缩放，拖动空白处或小地图平移。</p>
    <b>热区与媒体</b><p>探索节点绑定图片或视频，点「编辑画面热区」。在原图内拖出矩形，调整位置大小并设置出口。逐段配置热区。多目标在同一帧分别框选，勾选各项后点击「协同跟踪」，可逐项复核纠偏。开启「增强跟踪」和「自动重识别」可估算旋转和轮廓变化，并在遮挡后搜索同一目标。复核弱匹配，必要时修正后续跟。严格播放时文字选项和数字键也受时段限制。图片手动切换，音视频播完自动切至下一段。切片不重置计时，也不会自动走出口。</p>
    <b>身份与局部重算</b><p>到清晰画面点「锁定此帧」。目标恢复时可「重新关联」并重框，确认后设置局部起止点再重算。交换后续轨迹时，条件、出口和跳转仍跟随原选项。</p>
    <b>主视频同步</b><p>视频暂停、拖动进度、调整倍速和读档时，配乐、对白和音效跟随视频位置。没有视频时分轨独立运行。限时选择和 QTE 按真实时间倒计时。</p>
    <b>玩家存档</b><p>严格预览和离线播放器各有三个独立存档位，支持存档文件备份。读档恢复已执行进入效果后的状态和剩余秒数。调试不存读档。修改作品内容可能使旧存档失效。</p>
    <b>声音分轨</b><p>节点属性可分别指定背景音乐、对白和音效。打开「波形裁剪与编排」可切换自由时间线，拖动叠放和交叉淡化。对白在本机检测说话与停顿，可在波形窗口逐段修订。背景音乐可按检测区间自动压低。还可设置音量、循环、淡入淡出和跨节点续播。后续节点留空即可延续，选择停止则淡出。播放器的混音面板可单独调低各轨，也可在自动播放受限时点击启用声音。</p>
    <b>字幕和画面操作</b><p>在「内容 → 编辑字幕」里按秒设置短句。切到「出口」可为每一项绑定不同的 A–Z 键。触屏点画面或选项。键盘和点击都要满足条件与生效时间。</p>
    <b>视频战斗</b><p>从左侧节点库添加「视频战斗」。在内容栏调整生命、伤害和按键，在「动作视频」批量导入同名素材。攻击接怪物受击，致命一击接怪物死亡。连接成功和失败出口。为动作绑定自己的视频后即可预览。</p>
    <b>自己的镜头如何衔接</b><p>每段主视频下点「设置切点」，在原片上标出入点与出点。选右侧接入画面，试接前后各一秒。跨节点仍需在出口栏指定目标。动作视频用行内滑杆单独裁剪。选姿势、视线与机位相近的帧，预留连续配乐。</p>
    <b>规则和走查</b><p>进入效果先执行，再判断全部条件。选项效果在跳转前执行。限时选择用秒数开启超时出口。严格走查计入覆盖，调试可强制通行。指定节点预览从设定初始值开始。修改内容或逻辑会重置覆盖。</p>
    <b>快捷键</b><p>⌘ / Ctrl + S 保存，⌘ / Ctrl + Z 撤销，Shift + ⌘ / Ctrl + Z 重做，F 适应画布，/ 搜索，空格临时平移，Delete 删除，Esc 取消连线。</p>
    <b>交付</b><p>先检查并严格预览，再导出 HTML。建议同时留存可编辑 JSON。浏览器清理本地数据会删除项目和本地备份。</p></div>`,560);
}
// A native close request waits for IndexedDB transactions. No host API is
// exposed to the page; opening index.html directly still works unchanged.
globalThis.yingzhiHostFlush=async(show=false)=>{
  if(!p)return true;
  if(document.activeElement?.type==='number')document.activeElement.blur();
  if(viewSave!==undefined){
    clearTimeout(viewSave);viewSave=undefined;
    return save(show);
  }
  if(show)return save(true);
  await flushEdit();
  let observed;
  do {observed=pendingSave;await observed}while(observed!==pendingSave);
  return !dirty;
};
const actions={
  project:(_,el)=>projectMenu(el),projects,
  guide:()=>FilmGuide.open(),lesson:showLesson,showcase:openShowcase,
  lessonBack:()=>{closeModal();FilmGuide.open()},
  property:showProperty,captions:id=>openCaptionEditor(Number(id)||0),
  cuts:id=>openCutEditor(Number(id)||0),battleCut,battleImport,battlePreview,battleClear,locateBattle,
  new:()=>askName('新建项目','未命名影游',title=>switchRecord({p:M.fresh(title)})),
  import:()=>{$('#pickJSON').value='';$('#pickJSON').click()},
  rename:()=>askName('重命名项目',p.title,value=>commit(()=>p.title=value,false)),
  copyProject:()=>askName('另存副本',p.title+' 副本',title=>{
    const snap=snapshot();snap.p.title=title;switchRecord(snap,true);
  }),
  openProject:async id=>switchRecord(await Vault.get('projects',id)),
  deleteProject:async id=>{
    if(id===p.id||!confirm('确认从本地删除项目及其本地备份？此操作不可撤销。'))return;
    for(const r of await Vault.list('backups'))if(r.p.id===id)await Vault.remove('backups',r.bid);
    await Vault.remove('projects',id);projects();
  },
  backups,backup:async()=>{
    if(!dbReady)return toast('当前浏览器不支持本地存储，请下载 JSON');
    await Vault.backup({...snapshot(),bid:M.id(),stamp:Date.now()});backups();
  },
  restore:async id=>{const r=await Vault.get('backups',id);r.p.title+=' 恢复版';switchRecord(r,true)},
  delBackup:async id=>{if(confirm('确认删除此备份？')){await Vault.remove('backups',id);backups()}},
  save:()=>save(true),export:exportMenu,offline:()=>withSpeech(failed=>checkProject(true,failed)),deliver,json:()=>withSpeech(()=>exportJSON()),
  canvas:()=>fit(),library:()=>library(),libraryTab:library,editDef,delDef:id=>eraseLibrary(id,true),
  media:()=>mediaLibrary(),mediaTab:mediaLibrary,viewMedia,
  importMedia:()=>pickAssets(),attach:()=>pickAssets(selected),replaceAsset:id=>pickAssets('',id),
  renameAsset:id=>{
    const a=byId(p.assets,id);
    askName('重命名素材',a.name,value=>{commit(()=>a.name=value,false);mediaLibrary()});
  },
  delAsset:id=>eraseLibrary(id,false),bind:id=>bindMedia(id),appendMedia:id=>bindMedia(id,true),
  audioEditor:kind=>editAudioTrack(kind),bindTrack,locateTrack,hotspots:id=>editHotspots(id),clipMove,clipRemove,importSequence:()=>pickAssets(selected,'',true),
  coverage:coveragePanel,resetCoverage:()=>{if(confirm('清空当前项目所有严格走查记录？')){coverage=C.emptyCoverage();save();coveragePanel()}},
  check:()=>withSpeech(failed=>checkProject(false,failed)),play:()=>startPreview(p.start),debug:()=>startPreview(p.start,true),
  previewMenu:(_,el)=>previewMenu(el),playHere:id=>startPreview(id||selected),debugHere:id=>startPreview(id||selected,true),
  close:closeModal,help,chapter:chooseChapter,chapterEdit,earlier:id=>orderChapter(id,-1),later:id=>orderChapter(id,1),removeChapter,
  nodeMenu:(id,el)=>{if(current()||id)nodeMenu(id||selected,el)},
  addMenu:(_,el)=>addMenu(el),add:type=>createNode(type),duplicate,removeNode,
  start:id=>commit(()=>p.start=id),addOption,removeOption,addRule,removeRule,locate:id=>locate(id),
  undo:()=>historyMove(true),redo:()=>historyMove(false),fit:()=>fit(),plus:()=>zoom(view().z+.1),minus:()=>zoom(view().z-.1),actual:()=>zoom(1),
  focusCanvas:focusCanvasMode,
  palette:(_,button)=>{
    const panel=$('#nodeTypes');panel.hidden=!panel.hidden;
    button.setAttribute('aria-expanded',String(!panel.hidden));
  },
  pointer:()=>handMode(false),hand:()=>handMode(true),map:()=>$('#mini').classList.toggle('hide'),
  toggleLeft:()=>document.body.classList.contains('focus-mode')?focusCanvasMode():document.body.classList.toggle(matchMedia('(max-width: 1020px)').matches?'showLeft':'hideLeft'),
  toggleRight:()=>document.body.classList.contains('focus-mode')?focusCanvasMode():toggleInspector()
};
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#floating'))closePop()});
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-do]');if(!el)return;
  if(FilmGuide.isOpen())return;
  const fn=Object.hasOwn(actions,el.dataset.do)&&actions[el.dataset.do];
  if(el.closest('#floating'))closePop();
  try{if(fn)await fn(el.dataset.id||'',el,e)}catch(err){console.error(err);toast('操作未完成 · '+err.message)}
});
window.addEventListener('pointermove',onMove);
window.addEventListener('pointerup',onUp);
window.addEventListener('pointercancel',onUp);
window.addEventListener('keydown',e=>{
  if(!p||!$('#screen').hidden||$('#modal').open||FilmGuide.isOpen()||e.isComposing)return;
  const key=e.key.toLowerCase(),mod=e.metaKey||e.ctrlKey;
  if(mod&&key==='s'){e.preventDefault();if(e.target.type==='number')e.target.blur();save(true);return}
  if(e.target.matches('input,textarea,select,[contenteditable]'))return;
  if(key==='escape'){closePop();if(document.body.classList.contains('focus-mode')&&!connect&&!drag)focusCanvasMode();else cancelCanvasAction()}
  if(mod&&key==='z'){e.preventDefault();historyMove(!e.shiftKey)}
  else if(!mod&&key==='f'){e.preventDefault();if(e.shiftKey)focusCanvasMode();else fit()}
  else if(!mod&&key==='/'){e.preventDefault();$('#query').focus()}
  else if(key==='delete'||key==='backspace'){e.preventDefault();removeNode(selected)}
  else if(key===' '&&!e.target.closest('button')){space=true;e.preventDefault()}
});
window.addEventListener('keyup',e=>{if(e.key===' ')space=false});
window.addEventListener('beforeunload',e=>{if(dirty){flushEdit();e.preventDefault();e.returnValue=''}});
$('#modal').onclose=()=>{if(!$('#modal').open)$('#modal').replaceChildren()};
// The signed Mac build sets this switch only for its ephemeral demo store.
// The fixture uses new IDs and never touches the currently open project.
if(globalThis.__studioSilent===true){
  globalThis.checkStudioWires=()=>{
    const tmp=M.sample(),fork=tmp.nodes[1];
    useRecord({p:tmp,selected:fork.id});
    const measure=(scale,layout)=>{
      const points=[
        [[45,95],[361,82],[686,85],[358,466]],
        [[683,260],[365,186],[50,36],[46,410]],
        [[12,200],[348,81],[635,78],[635,414]],
        [[-64,-90],[258,-124],[253,244],[-62,263]]
      ][layout];
      tmp.nodes.forEach((n,i)=>{[n.x,n.y]=points[i]});
      draw();
      const b=bounds(),v=view();v.z=scale;
      v.x=(canvasWidth()-b.w*scale)/2-b.x*scale;
      v.y=66+(board.height-166-b.h*scale)/2-b.y*scale;
      updateView();
      const centre=el=>{const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}};
      const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
      return board.edges.map(edge=>{
        const {path,source,target,port}=edge;
        const input=centre(target.el.querySelector('.port.in')),output=centre(port);
        const start=path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
        const stop=path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
        return {scale,layout,from:source.node.id,to:target.node.id,
          gapIn:+dist(stop,input).toFixed(4),gapOut:+dist(start,output).toFixed(4)};
      });
    };
    const report=[];
    for(const layout of [0,1,2,3])for(const scale of [.25,.5,.75,.86,1,1.25,1.5,2])report.push(...measure(scale,layout));
    measure(.86,0);
    const prior=[];
    // Parse the original 1.1 return curve in a separate, offscreen SVG path.
    // This deliberately reproduces the truncated final command for comparison.
    for(const edge of board.edges){
      const s=edge.source,t=edge.target;
      const x1=s.x+244,y1=s.y+edge.dy,x2=t.x,y2=t.y+t.h/2;
      if(x2>=x1)continue;
      const y=Math.abs(y2-y1)<175?Math.min(y1,y2)-180:(y1+y2)/2;
      const old=document.createElementNS('http://www.w3.org/2000/svg','path');
      old.setAttribute('opacity','0');
      old.setAttribute('d',`M${x1} ${y1}C${x1+72} ${y1} ${x1+72} ${y} ${x1} ${y}H${x2}C${x2-72} ${y} ${x2-72} ${y2}`);
      board.lines.append(old);
      const stop=old.getPointAtLength(old.getTotalLength()).matrixTransform(old.getScreenCTM());
      const r=t.el.querySelector('.port.in').getBoundingClientRect();
      prior.push({scale:.86,from:s.node.id,to:t.node.id,gapIn:+Math.hypot(stop.x-r.left-r.width/2,stop.y-r.top-r.height/2).toFixed(4)});
      old.remove();
    }
    return JSON.stringify({prior,report});
  };
}
$('#pickJSON').onchange=e=>importProject(e.target.files[0]);
$('#pickMedia').onchange=e=>receiveMedia([...e.target.files]);
(async()=>{
  let r;
  try{
    await Vault.open();dbReady=true;
    const last=await Vault.get('prefs','last');
    if(last)r=await Vault.get('projects',last);
    if(r)M.check(r.p);
  }catch(e){console.warn(e);r=null}
  useRecord(r||{p:M.sample()});
  FilmGuide.welcome();
})();

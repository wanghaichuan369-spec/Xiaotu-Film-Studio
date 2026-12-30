
"use strict";
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const I=(name)=>`<svg class="ic" aria-hidden="true"><use href="/icons.svg#i-${name}"></use></svg>`;
const button=(label,act,icon='',cls='btn')=>`<button class="${cls}" data-act="${act}">${icon?I(icon):''}${E(label)}</button>`;
const tool=(label,act,icon)=>`<button class="tool" data-act="${act}" title="${E(label)}" aria-label="${E(label)}">${I(icon)}</button>`;
const sectionNames={sizes:'景别',positions:'机位',angles:'角度',spaces:'空间',compositions:'构图',lenses:'镜头光学',cuts:'剪接',motions:'运镜'};
const fields={sizes:'size',positions:'position',angles:'angle',spaces:'space',compositions:'composition',lenses:'lens',cuts:'cutType',motions:'motion'};
const refGroups={director:'本地图片',storyboard:'本地文档'};
let bootData, project, index=0, view='board', pane='frame', tempGroup='sizes', refGroup='director', tplQuery='',refQuery='',refOffset=0, refRows=[], lastRows=[],change=0,stored=0, ongoing=null, timer=null, saveError='', t=0, playing=false, frameHandle=0, last=0, seq=0, listObserver=null, grid=false, loop=true, searchTimer=0, pickerKind='', currentModal='', importing=false, exportRunning=null, lastExport=null;
const pics=new Map(), historyById=new Map();
let detailGroup='',recommendations=[];
const current=()=>project.shots[index];
const nowAspect=()=>({'16:9':[1280,720],'2.39:1':[1280,536],'4:3':[960,720],'9:16':[720,1280],'1:1':[900,900]}[project.aspect]||[1280,720]);
const id=()=>crypto.randomUUID?.().replaceAll('-','')||('s'+Date.now()+Math.random().toString(16).slice(2));
const padded=(i,n=3)=>String(i).padStart(n,'0');
const secs=v=>Number(Number(v||0).toFixed(2));
const listFor=g=>g==='motions'?BoardRender.motions:(bootData.templates[g]||[]);
const spec=(g,key)=>listFor(g).find(x=>x.id===key);
const label=(g,key)=>spec(g,key)?.label||key||'—';
function toast(text){const n=$('#toast');n.textContent=text;n.classList.add('on');clearTimeout(toast.timer);toast.timer=setTimeout(()=>n.classList.remove('on'),3300);}
async function api(path,data){
  const opts=data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)};
  const r=await fetch(path,opts),d=await r.json();if(!r.ok)throw Object.assign(new Error(d.error||'请求失败'),{status:r.status});return d;
}
function touch(){change++;saveError='';$('#saved').textContent='保存中…';clearTimeout(timer);timer=setTimeout(()=>flush().catch(e=>notifySave(e)),420);}
function notifySave(e){saveError=e.message;$('#saved').textContent='有修改待保存';toast(e.message);}
async function flush(){
  clearTimeout(timer);
  if(ongoing){await ongoing;if(stored<change)return flush();return;}
  if(!project||stored>=change)return;
  const doc=project, version=change;
  const copy=JSON.parse(JSON.stringify(doc));
  ongoing=api('/api/save',copy).then(v=>{if(project===doc){doc.rev=v.rev;stored=version;$('#saved').textContent=stored===change?'已保存到本机':'保存中…';}}).finally(()=>{ongoing=null;});
  await ongoing;if(stored<change)await flush();
}
window.jingxuFlush=async()=>{try{window.BoardStage?.commit();await flush();return true;}catch(e){notifySave(e);return false;}};
let activeBoardActions = 0;
window.jingxuPrepareToLeave = async () => {
  if (activeBoardActions || importing || exportRunning) return 'busy';
  document.activeElement?.blur();
  if (!await window.jingxuFlush()) return 'failed';
  if ($('#modal').open && (
    (currentModal === 'import' && ($('#newScript')?.value.trim() || $('#newName')?.value.trim())) ||
    (currentModal === 'projects' && $('#rename')?.value.trim() !== project.name)
  )) return 'draft';
  return 'saved';
};
function setProject(doc){window.BoardStage?.close();stopPlay();project=doc;index=Math.max(0,doc.shots.findIndex(s=>s.id===doc.entryShotId));t=0;change=stored=0;saveError='';view=doc.shots[index]?.stage?'stage':'board';$('#saved').textContent='已保存到本机';render();}
function shotImageURL(s){return s.media?'/media/'+encodeURIComponent(s.media):s.visualRef?'/ref-img/'+encodeURIComponent(s.visualRef):'';}
function imageFor(s){
  const url=shotImageURL(s);if(!url)return null;
  if(!pics.has(url)){const im=new Image();pics.set(url,im);im.onload=()=>{if(view==='board'){drawMain();paintRail();}if(view==='stage')BoardStage.redraw();if(view==='cine')window.Cine?.paint();if(currentModal==='template')drawTiny();};im.onerror=()=>{if(view==='board'&&shotImageURL(current())===url)toast('参考图未连接，已显示空间草图。');};im.src=url;}
  const im=pics.get(url);return im.complete&&im.naturalWidth?im:null;
}
function draw(canvas,shot,phase,w,h){if(!canvas||!shot)return;if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;BoardRender.draw(canvas,shot,Math.max(0,Math.min(1,phase)),imageFor(shot));}
function drawMain(){if(view!=='board'||!$('#preview'))return;const [w,h]=nowAspect();draw($('#preview'),current(),t,w,h);$('#tc').textContent=secs(t*current().duration).toFixed(1)+' / '+secs(current().duration).toFixed(1)+' s';$('#scrub').value=Math.round(t*1000);}
function paintRail(){
  listObserver?.disconnect();const root=$('.filmstrip');if(!root)return;
  listObserver=new IntersectionObserver(entries=>{for(const a of entries){if(a.isIntersecting){const c=a.target;draw(c,project.shots[+c.dataset.shotThumb],0,180,100);listObserver.unobserve(c);}}},{root,rootMargin:'80px'});
  $$('[data-shot-thumb]').forEach(c=>listObserver.observe(c));
}
function stopPlay(){playing=false;cancelAnimationFrame(frameHandle);const b=$('[data-act="play"]');if(b){b.innerHTML=I('player-play');b.setAttribute('aria-label','播放运镜');}}
function play(){
  if(playing){stopPlay();return;}if(t>=.999)t=0;playing=true;last=performance.now();const b=$('[data-act="play"]');b.innerHTML=I('player-pause');b.setAttribute('aria-label','暂停运镜');
  const step=stamp=>{if(!playing||view!=='board')return;t+=(stamp-last)/(1000*current().duration);last=stamp;if(t>=1){if(loop)t%=1;else{t=1;drawMain();stopPlay();return;}}drawMain();frameHandle=requestAnimationFrame(step);};frameHandle=requestAnimationFrame(step);
}
function mkModal(name,title,body,foot=''){
  const el=$('#modal');currentModal=name;$('#modalBody').innerHTML=`<div class="dialoghead"><h2>${E(title)}</h2>${tool('关闭','close','x')}</div>${body}${foot?`<div class="dialogfoot">${foot}</div>`:''}`;
  if(!el.open)el.showModal();
}
function closeModal(){if($('#modal').open)$('#modal').close();currentModal='';}
function render(){
  window.Cine?.close();
  window.BoardStage?.close();window.FilmLearning?.close();seq++;stopPlay();listObserver?.disconnect();$$('.appbar nav [data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  if(view==='skills'){
    $('#shell').innerHTML='<main id="skillsHost"></main>';
    SkillLibrary.mount($('#skillsHost'));
  }else if(view==='board')editor();else if(view==='cine')Cine.open();else if(view==='stage')sceneWorkshop();else if(view==='teaching'){const focus=lessonFocus;lessonFocus=null;learningWorkshop(focus).catch(ex=>toast(ex.message));}else if(view==='templates')templatePage();else refPage();
}

let lessonsData=null,lessonFocus=null;
let lessonsPromise=null;
function lessons(){
  if(!lessonsPromise)lessonsPromise=api('/api/teaching').then(d=>(lessonsData=d)).catch(e=>{lessonsPromise=null;throw e;});
  return lessonsPromise;
}
function relevantMethods(s){return [...new Set([...(s.methodNotes||[]),...(s.teachingApplied?[s.teachingApplied.id]:[]),...(s.suggestedMethods||[])])];}
function fillLessonBox(){
  const o=$('#shotLearning');if(!o||!lessonsData)return;
  const s=current(),ids=relevantMethods(s),found=ids.map(id=>lessonsData.methods.find(m=>m.id===id)).filter(Boolean).slice(0,3);
  const sources=(s.sourceExercises||[]).map(id=>lessonsData.sources.find(r=>r.id===id)).filter(Boolean);
  if(!found.length&&!sources.length){o.innerHTML='';return;}
  o.innerHTML='<div class="storynote"><h3>本镜的研习依据</h3></div>'+found.map(m=>`<button class="techcue" data-lesson-id="${E(m.id)}"><span><b>${E(m.title)}</b><small>${E(m.sourceTitle+' · '+m.locator)}</small></span><strong>${s.methodNotes?.includes(m.id)||s.teachingApplied?.id===m.id?'已采用':'可试用'} ↗</strong></button>`).join('')+sources.map(r=>`<button class="techcue" data-lesson-source="${E(r.id)}"><span><b>${E(r.title)}</b><small>${E(r.anchor)} · ${E(r.exercise)}</small></span><strong>书籍练习 ↗</strong></button>`).join('');
}
async function learningWorkshop(focus){
  $('#shell').innerHTML=projectBar()+'<main id="teachHost"></main>';
  const host=$('#teachHost'),data=await lessons();if(!host.isConnected)return;
  const page=FilmLearning.open(host,{mode:'board',data,matched:relevantMethods(current()),apply:applyLesson,practice:practiceLesson,useSourceExercise:id=>{const s=current();s.sourceExercises=[...new Set([...(s.sourceExercises||[]),id])];touch();view='board';render();toast('已把这本书的练习加入本镜');},openSource:id=>api('/api/teaching-open',{id})});
  if(focus?.method)page.method(focus.method);else if(focus?.source)page.source(focus.source);
}
async function practiceLesson(mid){
  await flush();
  const d=await api('/api/teaching-practice',{id:mid});
  setProject(d);
  toast('已创建对照镜头和练习镜头');
}
function applyLesson(mid){
  const m=lessonsData.methods.find(v=>v.id===mid);if(!m)return;
  const s=current(),patch=m.patch||{};Object.assign(s,patch);
  if(patch.motion)s.moves=[];
  if(patch.lens){
    s.focal=({ultrawide:18,wide:24,normal:40,portrait:75,tele:100,macro:70,deep_focus:28,shallow_focus:65,split_diopter:38})[patch.lens]||35;
    const cam=s.stage?.camera;
    if(cam&&(cam.focal>0||cam.keys?.some(k=>k.focal>0))){
      const frame=Math.round(t*StageAnim.largestFrame(s.duration));
      cam.keys=cam.keys||[];let key=cam.keys.find(v=>Math.round(v.time*24)===frame);
      if(!key){key={time:frame/24,ease:'smooth'};cam.keys.push(key);cam.keys.sort((a,b)=>a.time-b.time);}
      key.focal=s.focal;
    }
  }
  s.methodNotes=[...new Set([...(s.methodNotes||[]),m.id])];
  touch();view='board';render();toast(Object.keys(patch).length?'已应用镜头参数与验收要点':'已将练习与验收要点加入本镜');
}

function sceneWorkshop() {
  $('#shell').innerHTML=projectBar()+`<div id="stageHost"></div>`;
  const host=$('#stageHost');
  const bridge={shot:current,aspect:nowAspect,draw,touch,toast,
    initialPhase:t,exit:phase=>{t=Number.isFinite(phase)?phase:0;view='board';render();}};
  BoardStage.open(host,bridge);
  host.setAttribute('data-stage-ready','true');
}
function starterDialog(){
  BoardStage.pause?.();
  const list=[['blank','空白摄影棚','从第一个模型开始摆放'],['greeting','街角会面','走入画面、停步、挥手'],['dialogue','桌边对话','两人落座，按对白调整姿态']];
  mkModal('starter','新建场景工程',`<div class="starts">${list.map(([k,l,desc])=>`<button class="starttile" data-starter="${k}"><canvas data-still="${k}" width="260" height="146"></canvas><b>${E(l)}</b><small>${E(desc)}</small></button>`).join('')}</div>`);
  for(const cv of $$('canvas[data-still]'))draw(cv,StageScenes.starter(cv.dataset.still).shots[0],.57,260,146);
}
async function createStarter(k){
  if(!['blank','greeting','dialogue'].includes(k))return;
  await flush();
  const doc=await api('/api/copy',StageScenes.starter(k));
  closeModal();setProject(doc);
}
function addScriptCast(){
  const already=new Set((current().stage?.objects||[]).map(o=>o.name));
  const cast=StageScenes.cast(current()).filter(o=>!already.has(o.name));
  if(!cast.length){toast(already.size?'本镜已有对应人物，可从模型库继续添加。':'本镜尚未填写人物，可以直接从模型库放入人物。');return;}
  BoardStage.addCast(cast);toast('已放入 '+cast.length+' 位剧本人物');
}


function projectBar(){
  return `<div class="projectbar"><button class="projectTitle" data-act="projects" aria-label="切换工程"><span>${E(project.name)}</span>${I('chevron-down')}</button><span class="projectmeta">${padded(project.shots.length)} 镜 / ${secs(project.shots.reduce((n,s)=>n+s.duration,0))} 秒</span>${(view==='stage'||view==='cine')?`<select class="stageShotSelect" aria-label="选择要布置的镜头" id="stageShotSelect">${project.shots.map((sh,i)=>`<option value="${i}" ${i===index?'selected':''}>${padded(i+1)}　${E(sh.title)}</option>`).join('')}</select>`:''}<span class="spacer"></span>${view==='stage'?button('新建场景','newStage','plus')+(current().subjects?.length?button('剧本人物入场','scriptCast','users'):''):''}${button('导入剧本','import','script')}${button('导出','export','arrow-up-right','btn primary')}</div>`;
}
function rail(){
  let scene='';return project.shots.map((s,i)=>{const header=s.scene!==scene?`<div class="scenename" title="${E(s.scene)}">${E(s.scene)}</div>`:'';scene=s.scene;
    return `${header}<button class="shotrow ${index===i?'on':''}" data-shot="${i}" draggable="true" aria-label="镜头 ${i+1} ${E(s.title)}"><span class="smallframe"><canvas data-shot-thumb="${i}" width="180" height="100"></canvas><span class="sindex">${padded(i+1)}</span></span><span><b class="rowtitle">${E(s.title)}</b><small class="rowmeta">${E(label('sizes',s.size))} · ${secs(s.duration)} s</small></span></button>`;}).join('');
}
function editor(){
  const railY=$('.filmstrip')?.scrollTop||0;
  $('#shell').innerHTML=projectBar()+`<div class="editor"><aside class="shotrail"><div class="panelhead"><strong>镜头序列</strong><small>${padded(project.shots.length)}</small><span class="spacer"></span>${tool('新增镜头','newShot','plus')}</div><div class="filmstrip">${rail()}</div><div class="railfoot">${tool('上移镜头','earlier','arrow-left')}${tool('下移镜头','later','arrow-right')}${tool('复制镜头','dupShot','copy')}${tool('删除本镜','removeShot','trash')}<span class="spacer"></span>${tool('查看完整剧本','raw','script')}</div></aside><main class="center"></main><aside class="inspector"><div class="panelhead"><strong>镜头设计</strong></div><div class="paneltabs">${[['frame','画面'],['motion','运镜'],['refs','参考']].map(([k,l])=>`<button data-pane="${k}" class="${pane===k?'on':''}">${l}</button>`).join('')}</div><div class="panelbody"></div></aside></div>`;
  center();inspector();paintRail();const strip=$('.filmstrip');strip.scrollTop=railY;$('.shotrow.on')?.scrollIntoView({block:'nearest'});
}
function center(){
  const s=current(),[w,h]=nowAspect();
  $('.center').innerHTML=`<div class="shotTitle"><span class="num">${padded(index+1)}</span><h1 title="${E(s.title)}">${E(s.title)}</h1>${button('搭建场景','stageEntry','layout-grid','btn bare')}${tool('查看原剧本','raw','script')}</div><div class="wrapFrame"><div class="frame ${grid?'grid':''}" style="aspect-ratio:${w}/${h}"><canvas id="preview" aria-label="当前镜头运镜预览"></canvas></div><div class="transport"><button data-act="play" class="play" aria-label="播放运镜">${I('player-play')}</button><input id="scrub" class="scrub" type="range" min="0" max="1000" value="0" aria-label="运镜时间轴"><span class="clock" id="tc"></span><button class="tool ${loop?'selected':''}" data-act="loop" title="循环播放" aria-label="循环播放">${I('rotate-2')}</button><button class="tool ${grid?'selected':''}" data-act="grid" title="三分构图辅助线" aria-label="三分构图辅助线">${I('layout-grid')}</button></div></div><div class="tagline" id="tags"></div><div class="storynote"><h3>剧本原文</h3><p class="quote" id="shotScript">${E(s.script||'尚未填写原文')}</p></div><div class="storynote"><h3>调度与切镜依据</h3><p id="shotAction">${E(s.action||'')}</p><p class="reason" id="shotReason">${E(s.reason||'')}</p></div>${s.continuity?`<div class="storynote"><h3>连续性</h3><p class="reason">${E(s.continuity)}</p></div>`:''}`;
  const teach=document.createElement('section');teach.id='shotLearning';$('.center').appendChild(teach);if(lessonsData)fillLessonBox();else lessons().then(fillLessonBox).catch(()=>{});
  const sug=document.createElement('section');sug.id='suggestions';$('.center').appendChild(sug);showSuggestions();
  $('#scrub').oninput=e=>{stopPlay();t=+e.target.value/1000;drawMain();};tags();drawMain();
}
function showSuggestions(){
  const box=$('#suggestions');if(!box||!window.BoardSuggest)return;
  recommendations=BoardSuggest.rank(current(),bootData.history,bootData.templates).slice(0,3);
  box.innerHTML=recommendations.length?'<div class="storynote"><h3>本镜可参考</h3></div><div class="suggestrow">'+recommendations.map(({item:r,reason},i)=>`<button data-suggest="${i}" class="casecard">${r.refId?`<img loading="lazy" src="/ref-img/${encodeURIComponent(r.refId)}?size=thumb" alt="">`:`<span class="caseyear">${E(r.year||'')}</span>`}<span><b>${E(histTitle(r))}</b><small>${E(reason)}</small></span></button>`).join('')+'</div>':'';
}
function railActive(s){const p=s.stage?.camera?.path;return !!p&&p.enabled!==false&&p.points?.length>1;}
function pauseRail(s){if(railActive(s))s.stage.camera.path.enabled=false;}
function tags(){const s=current();$('#tags').innerHTML=[project.aspect,label('sizes',s.size),label('positions',s.position),label('angles',s.angle),railActive(s)?'摄影机轨迹':s.moves?.length?'自定运镜 · '+s.moves.length+' 段':label('motions',s.motion)].map((v,i)=>`<span class="tag ${i===4?'warm':''}">${E(v)}</span>`).join('');}
function fld(title,control){return `<label class="formrow"><span>${E(title)}</span>${control}</label>`;}
function opts(list,value){return list.map(x=>`<option value="${E(x.id)}" ${x.id===value?'selected':''}>${E(x.label)}</option>`).join('');}
function select(g){return fld(sectionNames[g],`<select data-field="${fields[g]}">${opts(listFor(g),current()[fields[g]])}</select>`);}
function inp(field,label,type='text',more=''){return fld(label,`<input data-field="${field}" type="${type}" value="${E(current()[field]??'')}" ${more}>`);}
function area(field,title){return fld(title,`<textarea data-field="${field}" rows="2">${E(current()[field]||'')}</textarea>`);}
function slider(field,name,min,max,step,def){const v=current()[field]??def;return `<div class="formrow"><span>${E(name)}</span><div class="srange"><input aria-label="${E(name)}" type="range" data-field="${field}" min="${min}" max="${max}" step="${step}" value="${E(v)}"><output>${E(v)}</output></div></div>`;}
function nameOf(v){return typeof v==='string'?v:String(v?.name||'');}
function stagePanel(s){
  const actors=s.subjects||[];
  return `<details class="fold"><summary>人物站位与道具</summary>${fld('人物（逗号分隔）',`<input data-field="subjects" value="${E(actors.map(nameOf).join('，'))}">`)}${fld('道具（逗号分隔）',`<input data-field="props" value="${E((s.props||[]).join('，'))}">`)}<div id="stageCast">${actorRows(actors)}</div></details>`;
}
function actorRows(actors){return actors.slice(0,5).map((a,i)=>`<div class="stagePerson"><b>${E(nameOf(a)||'人物'+(i+1))}</b><div class="grid2">${['x','z'].map((f,k)=>fld(k?'前后位置':'左右位置',`<input aria-label="${E(nameOf(a)+(k?'的前后位置':'的左右位置'))}" type="number" min="-12" max="12" step=".1" data-person="${i}" data-coordinate="${f}" value="${Number.isFinite(a?.[f])?a[f]:''}" placeholder="自动">`)).join('')}</div>${fld('姿态',`<select data-person="${i}" data-coordinate="pose">${opts([{id:'',label:'跟随原文'},{id:'站立',label:'站立'},{id:'坐下',label:'坐姿'},{id:'走向',label:'迈步'}],a?.pose||'')}</select>`)}</div>`).join('');}

function inspector(){
  const s=current();const p=$('.panelbody');if(!p)return;
  if(pane==='frame'){
    p.innerHTML=inp('title','镜头名称')+`<div class="grid2">${select('sizes')}${select('positions')}${select('angles')}${select('spaces')}</div>`+select('compositions')+`<div class="grid2">${inp('duration','时长（秒）','number','min=".25" max="3600" step=".25"')}${fld('全片画幅',`<select id="aspect">${['2.39:1','16:9','4:3','9:16','1:1'].map(a=>`<option ${project.aspect===a?'selected':''}>${a}</option>`).join('')}</select>`)}</div>`+slider('focal','等效焦距（mm）',14,135,1,({deep_focus:28,shallow_focus:65,split_diopter:38,wide:24,ultrawide:18,normal:40,portrait:75,tele:100,macro:70}[s.lens]||35))+slider('subjectOffset','横向构图',-1,1,.05,0)+stagePanel(s)+`<details class="fold"><summary>原文与衔接</summary>${area('action','画面动作')}${area('reason','切镜依据')}${area('script','原文')}${inp('scene','场次')}${area('continuity','连续性')}${area('sound','声音')}${area('cut','剪接提示')}</details>`;
  }else if(pane==='motion'){
    const mv=spec('motions',s.motion);const groups=[...new Set(listFor('motions').map(x=>x.group))];
    p.innerHTML=`<button class="btn primary" data-view="cine">打开运镜台 · 双视窗</button><div class="boardpathlinks">${button('画运动轨迹','drawObjectPath','layout-grid','btn bare')}${button('画运镜轨迹','drawCameraPath','movie','btn bare')}</div>`+(railActive(s)?'<p class="info">摄影机正沿绘制的轨道运行。切换下方预设会暂停这条轨迹。</p>':'')+fld('运镜预设',`<select data-field="motion">${groups.map(g=>`<optgroup label="${E(g)}">${opts(listFor('motions').filter(x=>x.group===g),s.motion)}</optgroup>`).join('')}</select>`)+`<p class="info">${E(mv?.description||'')}</p>`+slider('intensity','运动幅度',.2,2,.05,1)+inp('duration','时长（秒）','number','min=".25" max="3600" step=".25"')+`<hr><div class="minihead"><strong>自定义组合运镜</strong>${tool('添加一段运动','addMove','plus')}</div><div class="info">按顺序执行各段运动，数字决定该段占用的相对时长。</div>${(s.moves||[]).map((m,i)=>`<div class="moveItem"><select data-step="${i}">${opts(listFor('motions'),m.id)}</select><input data-weight="${i}" type="number" min=".1" max="99" step=".1" value="${E(m.weight||1)}" aria-label="第${i+1}段时长权重"><button data-delete-step="${i}" aria-label="删除第${i+1}段">${I('x')}</button></div>`).join('')}${button('添加运动段','addMove','plus','btn bare fullline')}`;
  }else{
    p.innerHTML=`<div class="blocklabel">本镜参考</div>${(s.references||[]).map((r,i)=>`<div class="selectedRef"><div class="pair"><button class="refrevisit" data-revisit="${i}">${E(r.title)}</button><span class="spacer"></span><button data-detach="${i}" aria-label="解除参考">${I('x')}</button></div><div class="tiny">${E(r.subtitle||'')}</div></div>`).join('')}${!s.references?.length&&!s.media?'<p class="info">可将既有分镜、影片构图、色卡或名画关联到这一镜。</p>':''}${button('从参考馆选择','chooseRef','palette','btn fullline')}${button('导入自己的画稿','image','photo','btn bare fullline')}${s.media||s.visualRef?`<hr><div class="selectedRef"><img src="${E(shotImageURL(s))}" alt="镜头画稿"></div>${fld('画稿用途',`<select data-field="imageMode">${opts([{id:'plate',label:'以画稿为主体预演运镜'},{id:'reference',label:'参考画稿的空间草图'}],s.imageMode||'plate')}</select>`)}${button('移除画稿','dropImage','x','btn bare fullline')}`:''}${s.palette?.length?`<div class="smallspace">${s.palette.map(c=>`<i class="swatch" style="background:${E(/^#[0-9a-f]{3,8}$/i.test(c)?c:'#777')}"></i>`).join('')}</div>${button('还原分镜色调','dropPalette','','btn bare fullline')}`:''}`;
  }
  $$('.paneltabs [data-pane]').forEach(b=>b.classList.toggle('on',b.dataset.pane===pane));
}
function invalidateShot(){const c=$(`[data-shot-thumb="${index}"]`);if(c)draw(c,current(),0,180,100);if(view==='board'){tags();drawMain();}}
function updateField(el){
  const s=current(),f=el.dataset.field;
  if(el.type==='number'&&el.value==='')return;
  let val=el.type==='number'||el.type==='range'?Number(el.value):el.value;
  if(f==='subjects'){const old=s.subjects||[];val=val.split(/[,，、]/).map(v=>v.trim()).filter(Boolean).map(v=>old.find(a=>nameOf(a)===v)||v);if($('#stageCast'))$('#stageCast').innerHTML=actorRows(val);}
  if(f==='props')val=val.split(/[,，、]/).map(v=>v.trim()).filter(Boolean);
  if(f==='duration'){if(!Number.isFinite(val)||val<.25||val>3600)return;stopPlay();}
  s[f]=val;if(['size','position','angle','space','composition','motion'].includes(f))showSuggestions();if(f==='motion'){pauseRail(s);s.moves=[];t=0;stopPlay();inspector();}
  if(el.type==='range'&&el.nextElementSibling)el.nextElementSibling.textContent=val;
  if(f==='duration'&&$('.projectmeta'))$('.projectmeta').textContent=padded(project.shots.length)+' 镜 / '+secs(project.shots.reduce((n,sh)=>n+sh.duration,0))+' 秒';
  if(f==='title'){const v=$('.shotTitle h1');if(v)v.textContent=val;const row=$('.shotrow.on .rowtitle');if(row)row.textContent=val;}
  if(['action','script','reason'].includes(f)){const tag=$({action:'#shotAction',reason:'#shotReason',script:'#shotScript'}[f]);if(tag)tag.textContent=val;}
  const meta=$('.shotrow.on .rowmeta');if(meta)meta.textContent=label('sizes',s.size)+' · '+secs(s.duration)+' s';
  touch();invalidateShot();
}
function chooseShot(i){if(!Number.isInteger(i)||i<0||i>=project.shots.length)return;stopPlay();index=i;t=0;editor();}
function reorder(from,to){if(to<0||to>=project.shots.length||from===to)return;const s=project.shots.splice(from,1)[0];project.shots.splice(to,0,s);index=to;t=0;touch();editor();}


function templatePage(){
  $('#shell').innerHTML=projectBar()+`<main class="catalog"><div class="cathead"><div><h1>镜头图谱</h1><p>选择一种镜头语言，在当前分镜上查看效果。</p></div><input class="search" id="tq" type="search" placeholder="搜索名称、用途或技法" value="${E(tplQuery)}"></div><div class="filterline">${Object.entries(sectionNames).map(([k,l])=>`<button data-template-group="${k}" class="${tempGroup===k?'active':''}">${l} · ${listFor(k).length}</button>`).join('')}</div><div id="tiles" class="tiles"></div></main>`;
  $('#tq').oninput=e=>{tplQuery=e.target.value;templateResults();};templateResults();
}
function matches(obj,q){const hay=JSON.stringify(obj).toLocaleLowerCase();return q.toLocaleLowerCase().split(/\s+/).every(s=>hay.includes(s));}
function templateResults(){
  const items=listFor(tempGroup).filter(x=>matches(x,tplQuery));lastRows=items;
  $('#tiles').innerHTML=items.map((v,i)=>`<button class="tile" data-template="${i}"><canvas data-tpl-preview="${i}"></canvas><span class="caption"><small>${E(v.group||sectionNames[tempGroup])}</small><b>${E(v.label)}</b><p>${E(v.description)}</p></span></button>`).join('')||'<div class="empty">没有匹配的模板</div>';
  listObserver?.disconnect();listObserver=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){const c=e.target;const v=items[+c.dataset.tplPreview];draw(c,withTemplate(v),tempGroup==='motions'?.68:0,360,176);listObserver.unobserve(c);}},{root:$('.catalog')});$$('[data-tpl-preview]').forEach(c=>listObserver.observe(c));
}
function withTemplate(v){const s={...current(),visualRef:'',media:'',imageMode:'reference',[fields[tempGroup]]:v.id};if(tempGroup==='motions'){s.moves=[];if(railActive(s))s.stage={...s.stage,camera:{...s.stage.camera,path:{...s.stage.camera.path,enabled:false}}};}if(tempGroup==='lenses'){const foc={ultrawide:17,wide:26,normal:45,portrait:75,tele:105,long_tele:135,macro:70,deep_focus:28,shallow_focus:65,split_diopter:38};s.focal=foc[v.id]||s.focal||42;}return s;}
let detailTemplate=null,tinyRaf=0,detailRef=null;
function drawTiny(){if(!detailTemplate||currentModal!=='template')return;draw($('#tplCanvas'),withTemplate(detailTemplate),.45,880,400);}
function showTemplate(i){
  const v=lastRows[i];if(!v)return;detailTemplate=v;const thisGroup=tempGroup;
  mkModal('template',v.label,`<canvas class="previewMini" id="tplCanvas"></canvas><p class="readable">${E(v.description)}</p>${v.usage?`<div class="blocklabel">适用场面</div><p class="readable">${E(v.usage)}</p>`:''}${v.guidance?`<div class="blocklabel">拍摄提示</div><p class="readable">${E(v.guidance)}</p>`:''}`,
    button(tempGroup==='motions'&&railActive(current())?'应用预设并暂停手绘轨迹':'应用到第 '+padded(index+1)+' 镜','useTemplate','check','btn primary'));
  drawTiny();
  if(thisGroup==='motions'){cancelAnimationFrame(tinyRaf);const start=performance.now();const anim=ts=>{if(currentModal!=='template'||detailTemplate!==v)return;draw($('#tplCanvas'),withTemplate(v),((ts-start)%3600)/3600,880,400);tinyRaf=requestAnimationFrame(anim);};tinyRaf=requestAnimationFrame(anim);}
}
function applyTemplate(){
  const v=detailTemplate,s=current();s[fields[tempGroup]]=v.id;
  if(tempGroup==='motions'){pauseRail(s);s.moves=[];pane='motion';}
  if(tempGroup==='lenses')s.focal=withTemplate(v).focal;
  if(tempGroup==='cuts')s.cut=v.label+'。'+(v.guidance||v.description);
  touch();closeModal();view='board';t=0;render();toast('已应用「'+v.label+'」');
}
function refPage(){
  $('#shell').innerHTML=projectBar()+`<main class="catalog"><div class="cathead"><div><h1>参考馆</h1><p>从本地素材选择画面参考，或浏览影史案例。</p></div><input class="search" id="rq" type="search" placeholder="搜索文件名、文件夹或影史案例" value="${E(refQuery)}"></div><div class="filterline">${Object.entries({...refGroups,history:'影史案例'}).map(([k,l])=>`<button data-ref-group="${k}" class="${refGroup===k?'active':''}">${l}</button>`).join('')}</div><div id="refCount" class="tiny"></div><div class="tiles smallspace" id="refTiles"></div><div class="catfoot" id="refFoot"></div></main>`;
  $('#rq').oninput=e=>{refQuery=e.target.value;refOffset=0;clearTimeout(searchTimer);searchTimer=setTimeout(refResults,160);};refResults();
}
const histTitle=r=>r.film&&r.title&&!r.title.includes(r.film)?r.film+' · '+r.title:r.title||r.film||r.name;
async function refResults(){
  const ticket=++seq,g=refGroup,q=refQuery,off=refOffset,page=28;const box=$('#refTiles');if(!box)return;
  let rows,total;
  if(g==='history'){
    const all=bootData.history.filter(r=>matches(r,q));rows=all.slice(off,off+page);total=all.length;
  }else{
    $('#refCount').textContent='正在查找参考…';
    try{const res=await api('/api/refs?'+new URLSearchParams({group:g,q,offset:off,limit:page}));rows=res.items;total=res.total;}
    catch(ex){if(ticket===seq)$('#refCount').textContent=ex.message;return;}
  }
  if(ticket!==seq||view!=='references')return;refRows=rows;
  $('#refCount').textContent=(g==='history'?'收录案例 ':'匹配资料 ')+total.toLocaleString()+' 项';
  box.innerHTML=rows.map((r,i)=>`<button class="tile" data-ref="${i}">${(r.hasImage||r.refId)?`<img loading="lazy" src="/ref-img/${encodeURIComponent(r.refId||r.id)}?size=thumb" alt="">`:g==='history'?`<div class="tileart"><span class="historyYear">${E(r.year||'')}</span></div>`:`<div class="tileart">${I('script')}</div>`}<span class="caption"><small>${E(g==='history'?(r.technique||r.category||'影史案例'):r.subtitle||refGroups[g])}</small><b>${E(g==='history'?histTitle(r):r.title)}</b><p>${E(r.description||r.scene||'')}</p></span></button>`).join('')||'<div class="empty">没有匹配的资料</div>';
  $('#refFoot').innerHTML=`<button class="btn bare" data-act="refPrev" ${off===0?'disabled':''}>上一页</button><span>${Math.floor(off/page)+1} / ${Math.max(1,Math.ceil(total/page)).toLocaleString()}</span><button class="btn bare" data-act="refNext" ${off+page>=total?'disabled':''}>下一页</button>`;
}
const httpUrl=u=>{try{const a=new URL(u);return /^https?:$/.test(a.protocol)?a.href:'';}catch{return '';}};
function refDetail(i){return displayRef(refRows[i],refGroup);}
function displayRef(r,group){
  if(!r)return;detailRef=r;detailGroup=group;
  const his=group==='history',title=his?histTitle(r):r.title;
  const desc=[r.scene, r.description, r.exercise||r.application||r.takeaway||r.lesson].filter((v,i,a)=>v&&a.indexOf(v)===i);
  const url=httpUrl(r.sourceUrl||r.url);
  const src=url?`<p class="tiny">来源　<a href="${E(url)}" data-ext="${E(url)}" class="srcurl">${E(r.sourceTitle||r.source||new URL(url).hostname)} ↗</a></p>`:'';
  mkModal('reference',title,`${r.hasImage||r.refId?`<img class="dialogimg" src="/ref-img/${encodeURIComponent(r.refId||r.id)}" alt="${E(r.title)}">`:''}<p class="tiny">${E(his?[r.year,r.director,r.technique].filter(Boolean).join(' · '):r.subtitle||'')}</p>${desc.map(d=>`<p class="readable">${E(d)}</p>`).join('')}${r.palette?.length?`<p>${r.palette.map(v=>`<i class="swatch" style="background:${E(/^#[a-f0-9]{3,8}$/i.test(v)?v:'#666')}"></i>`).join('')}</p>`:''}${src}<div id="excerpt"></div>`,
  (!his&&!r.hasImage?button('阅读文稿','readRef','script','btn bare'):'')+(!his?button('定位文件','refOpen','external-link','btn bare'):'')+button('关联到本镜','linkRef','bookmark')+((r.hasImage||r.refId)?button(r.palette?.length?'应用此配色':'用作运镜底图','useRef','photo','btn primary'):'')+(his&&r.motion?button('应用运镜','histMove','movie'):''));
}
function attachRef(use){
  const r=detailRef,s=current(),his=detailGroup==='history';s.references=s.references||[];
  if(!s.references.some(v=>v.id===r.id))s.references.push({id:r.id,title:his?histTitle(r):r.title,subtitle:r.subtitle||[r.year,r.technique].filter(Boolean).join(' · '),group:detailGroup,refId:r.refId||''});
  if(use==='motion'&&r.motion&&spec('motions',r.motion)){s.motion=r.motion;s.moves=[];}
  else if(use&&r.palette?.length){s.palette=[...r.palette];}
  else if(use&&(r.hasImage||r.refId)){s.visualRef=r.refId||r.id;s.media='';s.imageMode='plate';}
  else if(use&&his&&r.motion&&spec('motions',r.motion)){s.motion=r.motion;s.moves=[];}
  touch();closeModal();view='board';pane='refs';t=0;render();toast(use?'已应用到当前镜头':'已关联参考');
}
function importDialog(script='',name=''){
  importing=false;
  mkModal('import','从剧本创建分镜',`${fld('工程名称',`<input id="newName" value="${E(name)}" placeholder="未命名分镜">`)}<button class="dropzone" data-act="pickScript">${I('script')}<b>将剧本拖到这里，或选择文件</b><small>TXT · Markdown · Fountain · Word · PDF · FDX · 分镜工程</small></button>${fld('剧本正文','<textarea id="newScript" class="largearea" placeholder="粘贴场次、动作和对白…"></textarea>')}<label class="useLessons"><input type="checkbox" id="useLessons" checked> 用研习资料辅助构图、轴线与剪接</label><div id="importStatus" aria-live="polite" class="busy"></div>`,button('取消','close','','btn bare')+button('生成参考分镜','generate','movie','btn primary'));
  $('#newScript').value=script;
}
function pick(kind){
  pickerKind=kind;
  if(window.webkit?.messageHandlers?.files){window.webkit.messageHandlers.files.postMessage({kind});return;}
  const el=$('#webFile');el.value='';el.accept=kind==='image'?'.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff,.bmp,.avif':'.txt,.md,.fountain,.doc,.docx,.rtf,.pdf,.fdx,.jingxu';el.click();
}
function beginIngest(kind){
  if(kind==='script'&&currentModal!=='import')importDialog();
  const status=$('#importStatus');if(status)status.textContent='正在读取文件…';if(kind==='image')toast('正在载入画稿…');
}
async function receive(result,kind){
  if(result.project){await flush();closeModal();setProject(result.project);toast('可编辑工程已打开');}
  else if(result.media){const s=current();s.media=result.media.id;s.visualRef='';s.imageMode='plate';s.mediaTitle=result.media.title;touch();closeModal();pane='refs';view='board';t=0;render();toast('画稿已加到当前镜头');}
  else {importDialog(result.script,result.name);}
}
function ingestFail(err){if($('#importStatus'))$('#importStatus').textContent=err.message;else toast(err.message);}
window.boardPicked=async(path,kind)=>{try{beginIngest(kind);await receive(await api('/api/import-path',{path,kind}),kind);}catch(ex){ingestFail(ex);}};
window.boardError=msg=>{if($('#importStatus'))$('#importStatus').textContent=msg;toast(msg);};
async function webIngest(file){
  if(!file)return;
  const kind=/\.(png|jpe?g|webp|heic|tiff?|bmp|avif)$/i.test(file.name)?'image':'script';
  if(/别动|別動/.test(file.name)){toast('已跳过保护名称');return;}
  beginIngest(kind);
  try{const r=await fetch('/api/upload?'+new URLSearchParams({kind,name:file.name}),{method:'POST',body:file});const j=await r.json();if(!r.ok)throw Error(j.error||'导入失败');await receive(j,kind);}catch(ex){ingestFail(ex);}
}
async function generate(){
  if(importing)return;const val=$('#newScript').value.trim();if(!val){$('#importStatus').textContent='请先选择剧本文件，或粘贴正文。';return;}
  importing=true;$('#importStatus').textContent='正在按场次、动作和对白拆镜…';$('[data-act="generate"]').disabled=true;
  try{await flush();const p=await api('/api/generate',{script:val,teaching:$('#useLessons')?.checked!==false,name:$('#newName').value.trim()||'未命名分镜'});closeModal();setProject(p);toast('已建立 '+p.shots.length+' 个可编辑镜头');}
  catch(ex){ingestFail(ex);if($('[data-act="generate"]'))$('[data-act="generate"]').disabled=false;}finally{importing=false;}
}
async function projectDialog(){
  const projects=await api('/api/projects');
  mkModal('projects','本机工程',`${projects.map(p=>`<button class="projline" data-project="${E(p.id)}"><b>${E(p.name)}</b><small>${p.shotCount} 镜 · ${E(new Date(p.updated*1000).toLocaleDateString())}</small></button>`).join('')}<div class="fold">${fld('当前工程名称',`<input id="rename" value="${E(project.name)}">`)}</div>`,button('另存工程副本','copyProject','copy','btn bare')+button('保存名称','rename','','btn')+button('导入新剧本','import','plus','btn primary'));
}
function exportDialog(){
  window.Cine?.pause();
  if(view==='stage'){BoardStage.commit();BoardStage.pause();t=BoardStage.phase();}
  if(exportRunning){showJob(exportRunning);return;}
  mkModal('export','导出镜头与工程',`<div class="tiny">${E(project.name)}　／　第 ${padded(index+1)} 镜　${E(current().title)}</div><div class="exportlist">${[['reference','AI 参考视频','纯运镜 · 人物动作 · 人物走位 · 自定义'],['blend','Blender 摄影机工程','BLEND · 逐帧机位、焦距与首帧白模'],['mp4','运镜预演','MP4 · H.264 · 24 fps'],['png','当前时间点的分镜图','PNG · 原画幅'],...(PathSheet.hasRoutes(current())?[['plan','俯视调度轨迹图','PNG · 走位、机位、方向与到点标记']]:[]),['shot','可编辑的单镜头','JINGXU · 模型、动作、轨迹与关键帧'],['project','完整可编辑工程','JINGXU · 剧本与全部镜头']].map(([k,l,desc])=>`<button data-export="${k}"><strong>${E(l)}</strong><small>${E(desc)}　↗</small></button>`).join('')}</div>${lastExport?button('查看上次导出','lastExport','history','btn bare smallspace'):''}`);
}
function showJob(j){if(!j)return;const ready=j.status==='ready';mkModal('job',ready?'导出完成':j.status==='error'?'导出未完成':'正在导出',`<p>${E(j.name)}</p>${ready?'<p class="info">文件已生成，可以另存到指定位置。</p>':j.status==='error'?`<p class="helpError">${E(j.error)}</p>`:`<progress class="pbar" max="1" value="${Number(j.progress)||0}"></progress><p class="tiny">正在生成文件　${Math.round((j.progress||0)*100)}%</p>`}`,
  (ready?`<button class="btn" data-show-export="${E(j.id)}">${I('external-link')}访达中显示</button><a class="btn primary" download href="/download/${encodeURIComponent(j.id)}">另存文件</a>`:button('返回分镜台','close','','btn bare')));}
async function runExport(kind){
  if(kind==='reference'&&currentModal!=='reference')return AIReference.open();
  window.Cine?.pause();
  stopPlay();if(exportRunning){showJob(exportRunning);return;}await flush();
  const req={projectId:project.id,shotId:current().id,kind};
  if(kind==='reference')req.reference=AIReference.settings();
  if(kind==='png'){const c=document.createElement('canvas');const [w,h]=nowAspect();draw(c,current(),t,w,h);req.png=c.toDataURL('image/png').split(',')[1];}
  if(kind==='blend')req.rig=Cine.package(current());
  if(kind==='plan'){const c=document.createElement('canvas');PathSheet.draw(c,current(),t,{number:index+1,project:project.name});req.png=c.toDataURL('image/png').split(',')[1];}
  let j=await api('/api/export',req);exportRunning=j;showJob(j);
  try{while(j.status==='working'){await new Promise(r=>setTimeout(r,500));j=await api('/api/job/'+j.id);exportRunning=j;if(currentModal==='job'&&$('#modal').open)showJob(j);}
    if(j.status==='ready'){lastExport=j;if(currentModal!=='job')toast('导出完成，可在「导出」中查看文件');}}
  finally{exportRunning=null;}
}
async function act(a){
  const s=current();
  switch(a){
    case 'close':if(!importing)closeModal();break;
    case 'projects':return projectDialog();
    case 'newStage':return starterDialog();
    case 'scriptCast':return addScriptCast();
    case 'stageEntry':view='stage';return render();
    case 'drawCameraPath':case 'drawObjectPath':view='stage';render();BoardStage.drawPath(a==='drawCameraPath'?'camera':'object');return;
    case 'import':return importDialog();
    case 'pickScript':return pick('script');
    case 'image':return pick('image');
    case 'generate':return generate();
    case 'rename':project.name=$('#rename').value.trim()||project.name;touch();closeModal();render();break;
    case 'copyProject':{const copy=await api('/api/copy',{...project,name:project.name+' 副本'});closeModal();setProject(copy);break;}
    case 'raw':mkModal('raw','原剧本',`<pre class="rawscript">${E(project.script)}</pre>`,button('编辑并生成新工程','revise','script'));break;
    case 'revise':return importDialog(project.script,project.name+' 修订');
    case 'earlier':return reorder(index,index-1);
    case 'later':return reorder(index,index+1);
    case 'dupShot':case 'newShot':{const copy=a==='dupShot'?JSON.parse(JSON.stringify(s)):{...s,title:'新镜头',script:'',action:'',reason:'',subjects:[],motion:'static',duration:4,moves:[],media:'',visualRef:'',references:[],palette:[],props:[]};copy.id=id();if(a==='dupShot')copy.title+=' 副本';else{for(const k of ['cineRig','cineMesh','stage','methodNotes','sourceExercises','suggestedMethods','teachingApplied'])delete copy[k];}project.shots.splice(index+1,0,copy);index++;t=0;touch();editor();break;}
    case 'removeShot':if(project.shots.length===1){toast('工程需要保留一个镜头');return;}mkModal('remove','删除当前镜头？',`<p>${E(s.title)}</p>`,button('取消','close','','btn bare')+button('删除镜头','confirmRemove','trash','btn primary'));break;
    case 'confirmRemove':project.shots.splice(index,1);index=Math.min(index,project.shots.length-1);closeModal();t=0;touch();editor();break;
    case 'play':return play();
    case 'grid':grid=!grid;$('.frame').classList.toggle('grid',grid);$('[data-act="grid"]').classList.toggle('selected',grid);break;
    case 'loop':loop=!loop;$('[data-act="loop"]').classList.toggle('selected',loop);break;
    case 'addMove':s.moves=s.moves||[];if(!s.moves.length&&s.motion!=='static')s.moves.push({id:s.motion,weight:1});s.moves.push({id:s.moves.length?'pan_right':'push',weight:1});touch();inspector();invalidateShot();break;
    case 'chooseRef':view='references';refGroup='director';refQuery='';refOffset=0;render();break;
    case 'dropImage':s.media=s.visualRef='';touch();inspector();invalidateShot();break;
    case 'dropPalette':s.palette=[];touch();inspector();invalidateShot();break;
    case 'refPrev':refOffset=Math.max(0,refOffset-28);return refResults();
    case 'refNext':refOffset+=28;return refResults();
    case 'refOpen':return api('/api/ref-open',{id:detailRef.id});
    case 'useRef':return attachRef(true);
    case 'histMove':return attachRef('motion');
    case 'readRef':{const here=detailRef.id,box=$('#excerpt');box.textContent='正在读取文稿…';try{const d=await api('/api/ref-text/'+encodeURIComponent(here));if(detailRef.id===here)box.innerHTML='<h3>'+(d.excerpt?'文稿节选':'文稿')+'</h3><pre class="rawscript">'+E(d.text)+'</pre>';}catch(ex){box.textContent=ex.message;}break;}
    case 'linkRef':return attachRef(false);
    case 'useTemplate':return applyTemplate();
    case 'aiRef':return AIReference.open();
    case 'export':return exportDialog();
    case 'lastExport':return showJob(lastExport);
  }
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('button,a');if(!b)return;activeBoardActions++;try{
    const d=b.dataset;
    if(d.ext){if(window.webkit?.messageHandlers?.external){e.preventDefault();window.webkit.messageHandlers.external.postMessage(d.ext);}else{e.preventDefault();window.open(d.ext,'_blank','noopener');}return;}
    if(d.lessonId||d.lessonSource){lessonFocus={method:d.lessonId,source:d.lessonSource};view='teaching';render();return;}
    if(d.starter){await createStarter(d.starter);return;}
    if(d.view){if(view==='stage')t=BoardStage.phase();view=d.view;render();return;}
    if(d.act){await act(d.act);return;}
    if(d.shot!==undefined){chooseShot(+d.shot);return;}
    if(d.pane){pane=d.pane;inspector();return;}
    if(d.templateGroup){tempGroup=d.templateGroup;templatePage();return;}
    if(d.template!==undefined){showTemplate(+d.template);return;}
    if(d.refGroup){refGroup=d.refGroup;refOffset=0;refPage();return;}
    if(d.suggest!==undefined){displayRef(recommendations[+d.suggest]?.item,'history');return;}
    if(d.revisit!==undefined){const it=current().references[+d.revisit];const r=it.group==='history'?bootData.history.find(v=>v.id===it.id):await api('/api/ref/'+encodeURIComponent(it.id));displayRef(r,it.group);return;}
    if(d.ref!==undefined){refDetail(+d.ref);return;}
    if(d.detach!==undefined){const s=current(),r=s.references.splice(+d.detach,1)[0];if(s.visualRef===(r.refId||r.id))s.visualRef='';touch();inspector();invalidateShot();return;}
    if(d.deleteStep!==undefined){current().moves.splice(+d.deleteStep,1);touch();inspector();invalidateShot();return;}
    if(d.project){await flush();const doc=await api('/api/project/'+d.project);closeModal();setProject(doc);return;}
    if(d.export){await runExport(d.export);return;}
    if(d.showExport){await api('/api/reveal',{id:d.showExport});}
  }catch(ex){toast(ex.message);}finally{activeBoardActions--;}
});
document.addEventListener('input',e=>{const el=e.target;if(el.dataset.field&&el.tagName!=='SELECT')updateField(el);});
document.addEventListener('change',e=>{const el=e.target;if(el.dataset.field&&el.tagName==='SELECT')updateField(el);
  if(el.dataset.person!==undefined){const s=current(),i=Number(el.dataset.person),f=el.dataset.coordinate;const a=s.subjects[i];const o=typeof a==='string'?{name:a}:{...a};if(el.value==='')delete o[f];else if(f==='pose')o.pose=el.value;else o[f]=Math.max(-12,Math.min(12,Number(el.value)||0));s.subjects[i]=o;touch();invalidateShot();}
  if(el.id==='stageShotSelect'){index=Number(el.value);t=0;render();return;}
  if(el.id==='aspect'){project.aspect=el.value;touch();stopPlay();center();paintRail();}
  if(el.dataset.step!==undefined){current().moves[+el.dataset.step].id=el.value;touch();invalidateShot();}
  if(el.dataset.weight!==undefined){current().moves[+el.dataset.weight].weight=Math.max(.1,Math.min(99,Number(el.value)||1));touch();invalidateShot();}});
document.addEventListener('focusout',e=>{if(e.target?.dataset?.field&&stored<change)flush().catch(notifySave);});
window.addEventListener('pagehide',()=>{if(project&&change>stored){const snapshot=new Blob([JSON.stringify(project)],{type:'application/json'});if(snapshot.size<60000)navigator.sendBeacon('/api/save',snapshot);}});
$('#webFile').onchange=e=>webIngest(e.target.files[0]);
$('#modal').addEventListener('close',()=>{if(!$('#modal').open){currentModal='';cancelAnimationFrame(tinyRaf);}});
let draggedShot=null;
document.addEventListener('dragstart',e=>{const row=e.target.closest('[data-shot]');if(row){draggedShot=+row.dataset.shot;e.dataTransfer.setData('text/plain',String(draggedShot));}});
document.addEventListener('dragend',()=>{draggedShot=null;document.body.classList.remove('drag');});
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')||draggedShot!==null){e.preventDefault();if(e.dataTransfer.types.includes('Files'))document.body.classList.add('drag');}});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag');});
document.addEventListener('drop',e=>{e.preventDefault();document.body.classList.remove('drag');if(e.dataTransfer.files.length){if(!window.webkit?.messageHandlers?.files)webIngest(e.dataTransfer.files[0]);}
else if(draggedShot!==null){const row=e.target.closest('[data-shot]');if(row)reorder(draggedShot,+row.dataset.shot);}draggedShot=null;});
document.addEventListener('keydown',e=>{
  if(e.isComposing||$('#modal').open||!project)return;
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){
    e.preventDefault();
    if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName))e.target.blur();
    BoardStage.commit();
    flush().then(()=>toast('工程已保存')).catch(notifySave);
    return;
  }
  if(['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName)||view!=='board')return;
  if(e.code==='Space'){e.preventDefault();play();}
  if(e.key==='ArrowDown'){e.preventDefault();chooseShot(index+1);}
  if(e.key==='ArrowUp'){e.preventDefault();chooseShot(index-1);}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden){window.Cine?.pause();window.BoardStage?.pause();stopPlay();flush().catch(notifySave);}});
async function start(){bootData=await api('/api/bootstrap');const p=bootData.projects[0];setProject(await api('/api/project/'+p.id));}
start().catch(ex=>{$('#shell').innerHTML=`<div class="loading">无法打开分镜台　${E(ex.message)}</div>`;});


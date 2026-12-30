(() => {

'use strict';
const FPS=24;
const esc=v=>String(v??'').replace(/[<>&"']/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[ch]));
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),round=v=>Math.round(v*1000)/1000;
const clone=v=>JSON.parse(JSON.stringify(v));
const newId=()=>globalThis.crypto?.randomUUID?.().replaceAll('-','')||('o'+Date.now().toString(36)+Math.random().toString(36).slice(2,10));
const blankStage=()=>({objects:[],camera:{x:0,y:0,z:0,yaw:0,pitch:0,roll:0,focal:0,keys:[]},background:'scene',hideSubjects:false});
const easing={linear:'线性',smooth:'缓入缓出',hold:'保持'};
const objectChannels=['x','y','z','rx','ry','rz','scale','color','action','speed','phase'];
const cameraChannels=['x','y','z','yaw','pitch','roll','focal'];
const axes={x:'水平 X',y:'高度 Y',z:'纵深 Z',rx:'俯仰 X',ry:'朝向 Y',rz:'倾斜 Z',yaw:'水平摇角',pitch:'俯仰角',roll:'翻滚角',scale:'整体缩放',focal:'焦距',speed:'动作速度',phase:'起始相位'};
const limits={x:[-100,100,.1],y:[-100,100,.1],z:[-100,100,.1],rx:[-360,360,1],ry:[-360,360,1],rz:[-360,360,1],yaw:[-360,360,1],pitch:[-360,360,1],roll:[-360,360,1],scale:[.05,20,.05],focal:[0,240,1],speed:[.1,4,.1],phase:[0,1,.05]};
const icons={box:'m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5 12 12l8-4.5M12 12v9',actor:'M12 2a2.5 2.5 0 1 0 .001 0M6 11l6-3 6 3m-6-3v7l-4 6m4-6 5 6',camera:'M3 6h12v12H3zM15 10l6-3v10l-6-3z',map:'m4 6 5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14m6-12v14',key:'m12 3 8.5 9-8.5 9-8.5-9z',plus:'M12 5v14M5 12h14',minus:'M5 12h14',arrow:'m13 5-7 7 7 7M6 12h14',undo:'M9 5 4 10l5 5M4 10h10c4 0 6 3 6 7',redo:'m15 5 5 5-5 5m5-5H10c-4 0-6 3-6 7',play:'m8 4 12 8-12 8z',pause:'M8 4v16M16 4v16',start:'M5 6v12m14-12-9 6 9 6z',end:'M19 6v12M5 6l9 6-9 6z',prev:'m14 5-7 7 7 7',next:'m10 5 7 7-7 7',loop:'M4 9V7h13l-3-3m6 11v2H7l3 3M4 12V9m16 3v3',copy:'M8 8h12v12H8zM15 5V3H3v12h2',trash:'M4 6h16m-12 0 1-3h6l1 3M6 6l1 14h10l1-14',search:'M15 10a5.5 5.5 0 1 0-11 0 5.5 5.5 0 0 0 11 0zm-1 4 6 6',target:'M18.5 12a6.5 6.5 0 1 0-13 0 6.5 6.5 0 0 0 13 0zM12 2v5m0 10v5M2 12h5m10 0h5',film:'M3 5h18v14H3zM7 5v14m10-14v14M4 10h3m10 0h3M4 14h3m10 0h3'};
const ico=n=>`<svg class="sx-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[n]||''}"/></svg>`;
const btn=(act,label,icon,cls='',text='')=>`<button type="button" data-sx="${act}" title="${esc(label)}" aria-label="${esc(label)}" class="sx-button ${cls}">${ico(icon)}${text?`<span>${esc(text)}</span>`:''}</button>`;
const opt=(v,l,s)=>`<option value="${esc(v)}"${v===s?' selected':''}>${esc(l)}</option>`;
const tc=f=>`${String(Math.floor(f/FPS/60)).padStart(2,'0')}:${String(Math.floor(f/FPS)%60).padStart(2,'0')}:${String(f%FPS).padStart(2,'0')}`;
let active=null;

class Editor{
  constructor(host,bridge){
    this.host=host;this.bridge=bridge;this.shot=bridge.shot();this.empty=blankStage();
    this.models=window.StageModels.models;this.actions=window.StageActions.actions;this.byId=new Map(this.models.map(m=>[m.id,m]));this.byAction=new Map(this.actions.map(a=>[a.id,a]));
    this.poseChannels=window.StagePose?.channels||[];for(const p of this.poseChannels){axes[p.id]=p.label;limits[p.id]=[p.min,p.max,p.step||1];}
    this.chosen=this.stage.objects[0]?.id||'camera';this.mode='camera';this.tab='models';this.filter={models:{q:'',g:''},actions:{q:'',g:''}};
    this.placement=false;this.brush=this.models.find(m=>m.actor)?.id||this.models[0]?.id;this.last=StageAnim.largestFrame(Number(this.shot.duration));this.frame=Math.round(clamp(Number(bridge.initialPhase)||0,0,1)*this.last);this.auto=true;this.loop=true;this.zoom=1;this.mapSpan=12;this.mapCenter={x:0,z:0};
    this.paths=new StagePathEditor(this);this.saved=[];this.forward=[];this.controller=new AbortController();this.playing=false;this.drag=null;this.mount();
  }
  get stage(){return this.shot.stage||this.empty;}
  get selected(){return this.isCam?this.stage.camera:this.stage.objects.find(o=>o.id===this.chosen);}
  get isCam(){return this.chosen==='camera';}
  get actor(){return !this.isCam&&this.byId.get(this.selected?.model)?.actor;}
  get channels(){return this.isCam?cameraChannels:this.actor?[...objectChannels,...this.poseChannels.map(p=>p.id)]:objectChannels.filter(s=>!['action','speed','phase'].includes(s));}
  get keys(){return this.selected?.keys||[];}
  get key(){return this.keys.find(k=>Math.round(k.time*FPS)===this.frame);}
  get time(){return this.frame/FPS;}
  get phase(){return this.frame/Math.max(1,this.last);}
  sample(obj){return obj!==this.stage.camera&&window.StagePaths?StagePaths.object(obj,this.time):StageAnim.sample(obj,this.time);}
  actualFocal(){return Number(this.shot.focal)||({ultrawide:18,wide:24,normal:40,portrait:75,tele:100,macro:70,deep_focus:28,shallow_focus:65,split_diopter:38}[this.shot.lens]||35);}
  el(s){return this.host.querySelector(s);}
  all(s){return Array.from(this.host.querySelectorAll(s));}
  listen(node,type,fn,opts={}){node.addEventListener(type,fn,{...opts,signal:this.controller.signal});}
  ensure(){if(!this.shot.stage)this.shot.stage=clone(this.empty);return this.shot.stage;}
  snapshot(){return JSON.stringify(this.shot.stage||null);}
  remember(before){if(before===this.snapshot())return;this.saved.push(before);if(this.saved.length>60)this.saved.shift();this.forward=[];this.bridge.touch();}
  edit(fn){this.stop();const before=this.snapshot();this.ensure();fn();this.remember(before);this.refresh();}
  undo(redo){if(this.paths.undo(redo))return;const stack=redo?this.forward:this.saved,other=redo?this.saved:this.forward;if(!stack.length)return;
    this.stop();other.push(this.snapshot());const stage=JSON.parse(stack.pop());if(stage)this.shot.stage=stage;else delete this.shot.stage;
    if(!this.selected)this.chosen=this.stage.objects[0]?.id||'camera';this.bridge.touch();this.refresh();}
  mount(){
    this.host.innerHTML=`<section class="sx"><header class="sx-head">${btn('exit','返回分镜台','arrow','sx-back','分镜台')}<i></i><strong>场景调度台</strong><span class="sx-shot">${esc(this.shot.title||'当前镜头')}</span><span class="sx-flex"></span><button class="spr-entry spr-object" data-path-command="object" title="绘制或编辑所选对象的运动轨迹"><i></i>画运动轨迹</button><button class="spr-entry spr-camera" data-path-command="camera" title="绘制或编辑摄影机轨道"><i></i>画运镜轨迹</button><span class="spr-vrule"></span>${btn('undo','撤销 ⌘Z','undo')}${btn('redo','重做 ⇧⌘Z','redo')}</header>
    <div class="sx-body"><aside class="sx-bank"><div class="sx-bank-tabs"><button data-sx-tab="models">${ico('box')}模型</button><button data-sx-tab="actions">${ico('actor')}动作</button></div>
    <label class="sx-search">${ico('search')}<input id="sx-search" type="search" aria-label="搜索资源" placeholder="搜索模型"></label>
    <select id="sx-group" class="sx-filter" aria-label="按分类筛选"></select><div id="sx-tiles"></div></aside>
    <main class="sx-mid"><div class="sx-viewport"><header class="sx-viewbar"><div class="sx-switch"><button data-sx-mode="camera">${ico('camera')}摄影机</button><button data-sx-mode="map">${ico('map')}俯视图</button></div><span class="sx-flex"></span>${btn('place','在画面中点选落点放置模型','plus','sx-place','点放模型')}<div id="sx-map-controls">${btn('mapOut','扩大俯视范围','minus')}${btn('mapFocus','对准选中模型','target')}${btn('mapIn','缩小俯视范围','plus')}</div></header>
    <div id="spr-tools" hidden></div><div id="sx-picture"><div id="sx-screen"><canvas id="sx-camera" aria-label="摄影机预演"></canvas><canvas id="sx-overlay" aria-label="在摄影机画面选取或拖放模型"></canvas></div><canvas id="sx-map" aria-label="场景俯视摆放图"></canvas></div><footer class="sx-viewfoot"><span id="sx-view-hint"></span><b id="sx-aspect"></b></footer></div>
    <section class="sx-timeline"><div class="sx-timetop"><strong>${ico('film')}关键帧</strong><span class="sx-fps">24 fps</span><span class="sx-flex"></span>${btn('auto','切换自动关键帧','key','sx-auto','自动 K')}${btn('addKey','记录当前姿态（K）','plus','sx-addkey','打关键帧')}</div>
    <div class="sx-trackline"><select id="sx-track" aria-label="当前动画轨道"></select><span class="sx-flex"></span><span id="sx-keycount"></span>${btn('timeOut','缩小时间轴','minus')}${btn('timeIn','放大时间轴','plus')}</div>
    <div id="sx-lane" role="slider" tabindex="0" aria-label="关键帧时间轴" aria-valuemin="0"><div id="sx-ruler"></div><div id="sx-marks"></div><div id="spr-span" hidden></div><i id="sx-playhead"></i></div>
    <div class="sx-transport">${btn('first','首帧','start')}${btn('prev','上一帧','prev')}${btn('play','播放或暂停','play','sx-play')}${btn('next','下一帧','next')}${btn('last','末帧','end')}${btn('loop','循环播放','loop')}<span id="sx-clock"></span><span class="sx-flex"></span><label class="sx-ff"><input id="sx-frame" type="number" aria-label="当前帧" min="0" step="1"> 帧</label></div><div id="sx-keyedit"></div></section></main>
    <aside class="sx-right"><div id="sx-scene"></div><section id="spr-panel" hidden></section><div id="sx-props"></div></aside></div></section>`;
    this.root=this.el('.sx');this.listen(this.root,'click',e=>this.clicked(e));this.listen(this.root,'change',e=>this.changed(e));
    this.listen(this.el('#sx-search'),'input',e=>{this.filter[this.tab].q=e.target.value;this.tiles();});
    this.listen(this.root,'dragstart',e=>{const card=e.target.closest('[data-sx-model]');if(!card)return;e.dataTransfer.setData('application/x-jingxu-model',card.dataset.sxModel);e.dataTransfer.setData('text/plain',card.dataset.sxModel);e.dataTransfer.effectAllowed='copy';});
    this.listen(this.el('#sx-picture'),'dragover',e=>{if(Array.from(e.dataTransfer.types).includes('application/x-jingxu-model')){e.preventDefault();e.dataTransfer.dropEffect='copy';this.root.classList.add('sx-over');}});
    this.listen(this.el('#sx-picture'),'dragleave',e=>{if(!this.el('#sx-picture').contains(e.relatedTarget))this.root.classList.remove('sx-over');});
    this.listen(this.el('#sx-picture'),'drop',e=>{const id=e.dataTransfer.getData('application/x-jingxu-model');this.root.classList.remove('sx-over');if(!this.byId.has(id))return;e.preventDefault();e.stopPropagation();this.addModel(id,this.floorAt(e),true);});
    this.listen(this.root,'pointerdown',e=>this.pointerDown(e));this.listen(this.root,'pointermove',e=>this.pointerMove(e));
    this.listen(this.root,'pointerup',e=>this.pointerEnd(e));this.listen(this.root,'pointercancel',e=>this.pointerEnd(e));
    this.listen(document,'keydown',e=>this.keyboard(e),{capture:true});this.listen(document,'visibilitychange',()=>{if(document.hidden)this.stop();});
    this.resize=new ResizeObserver(()=>this.draw());this.resize.observe(this.el('#sx-picture'));this.library();this.refresh();
  }
  commit(){const el=document.activeElement;if(el&&this.root.contains(el)&&el.matches('input,select'))el.blur();if(this.paths.draft){this.paths.save();this.refresh();}}
  close(){this.commit();this.stop();if(this.drag?.changed)this.remember(this.drag.before);this.drag=null;this.resize?.disconnect();this.controller.abort();cancelAnimationFrame(this.thumbRaf);}


  library(){
    const model=this.tab==='models',f=this.filter[this.tab];this.all('[data-sx-tab]').forEach(b=>b.classList.toggle('on',b.dataset.sxTab===this.tab));
    const groups=[...new Set((model?this.models:this.actions).map(x=>x.group))];this.el('#sx-group').innerHTML=opt('','全部分类',f.g)+groups.map(g=>opt(g,g,f.g)).join('');
    const search=this.el('#sx-search');search.placeholder=model?'搜索模型':'搜索动作';search.value=f.q;this.tiles();
  }
  tiles(){
    const model=this.tab==='models',f=this.filter[this.tab],q=f.q.toLowerCase().trim();
    const rows=(model?this.models:this.actions).filter(m=>(!f.g||m.group===f.g)&&(!q||[m.label,m.id,m.group,m.description].join(' ').toLowerCase().includes(q)));
    this.el('#sx-tiles').className=model?'sx-model-grid':'sx-action-grid';
    this.el('#sx-tiles').innerHTML=rows.map(m=>model?`<button class="sx-tile" draggable="true" data-sx-model="${esc(m.id)}" title="${esc('添加'+m.label+'；可拖到画面落位')}" aria-label="${esc('添加'+m.label)}"><canvas width="138" height="86" aria-hidden="true"></canvas><span>${esc(m.label)}</span></button>`:`<button data-sx-action="${esc(m.id)}" class="sx-action-row" title="${esc(m.description)}"><span>${esc(m.label)}</span><small>${esc(m.group)}</small></button>`).join('')||'<p class="sx-tip">没有匹配的资源。</p>';
    cancelAnimationFrame(this.thumbRaf);if(model)this.thumbRaf=requestAnimationFrame(()=>{for(const b of this.all('[data-sx-model]'))window.StageModels.thumb(b.querySelector('canvas'),b.dataset.sxModel);});
    this.actionHighlight();
  }
  actionHighlight(){if(this.tab!=='actions')return;const val=this.actor?this.sample(this.selected).action:'';this.all('[data-sx-action]').forEach(b=>b.classList.toggle('on',b.dataset.sxAction===val));}
  defaultValue(field){return ({scale:1,speed:1,color:this.byId.get(this.selected?.model)?.color||'#e8b788',action:'idle'})[field]??0;}
  makeObject(id,position){
    const m=this.byId.get(id),others=this.stage.objects;
    const baseName=m.label,used=new Set(others.map(o=>o.name));let name=baseName;
    for(let i=2;used.has(name);i++)name=baseName+' '+i;
    const obj={id:newId(),model:id,name,x:round(clamp(position?.x??0,-100,100)),y:0,z:round(clamp(position?.z??0,-100,100)),rx:0,ry:0,rz:0,scale:1,color:m.color||'#e8b788',keys:[]};
    if(m.actor)Object.assign(obj,{action:'idle',speed:1,phase:0});return obj;
  }
  addModel(id,position,fromDrop=false){
    if(!this.byId.has(id))return;
    if(!position&&fromDrop&&this.mode==='camera'){this.bridge.toast('请把模型拖到可见地面，或在俯视图中摆放。');return;}
    const pos=position||this.centerPosition();
    this.edit(()=>{const obj=this.makeObject(id,pos);this.stage.objects.push(obj);this.chosen=obj.id;});
  }
  centerPosition(){
    if(this.mode==='map')return this.mapCenter;
    const o=this.stage.objects,projection=this.projection(),canvas=this.el('#sx-camera');
    const bias=(o.length%5)*.045;
    const pos=projection?.unprojectFloor(canvas.width*(.49+bias),canvas.height*.76,0);
    if(pos&&Math.abs(pos.x)<40&&Math.abs(pos.z)<40)return pos;
    return {x:(o.length%5)*.55,z:Math.floor(o.length%15/5)*.45};
  }
  select(id){
    if(id!=='camera'&&!this.stage.objects.some(o=>o.id===id))return;this.paths.save();this.stop();this.chosen=id;this.refresh();
  }
  addKey(full){
    const o=this.selected;if(!o)return null;let k=this.key;
    if(!k){k={time:this.time,ease:'smooth'};if(!o.keys)o.keys=[];o.keys.push(k);o.keys.sort((a,b)=>a.time-b.time);}
    if(full){const val=this.sample(o);for(const f of this.channels){if(this.paths.locked(f))continue;k[f]=val[f]??this.defaultValue(f);if(f==='focal'&&!k[f])k[f]=this.actualFocal();}}
    return k;
  }
  setValues(values){
    const o=this.selected;if(!o)return;let target=this.key;
    if(!target&&this.auto&&this.frame>0)target=this.addKey(false);
    if(target){if(this.isCam&&'focal' in values&&!o.focal)o.focal=this.actualFocal();Object.assign(target,values);}
    else Object.assign(o,values);
  }
  moveKey(to){
    const key=this.key;if(!key)return;
    to=clamp(Math.round(to),0,this.last);
    if(this.keys.some(k=>k!==key&&Math.round(k.time*FPS)===to)){this.bridge.toast('该帧已有关键帧。');this.frameAt(this.frame);return;}
    this.edit(()=>{key.time=to/FPS;this.keys.sort((a,b)=>a.time-b.time);this.frame=to;});
  }
  scene(){
    const st=this.stage;
    this.el('#sx-scene').innerHTML=`<div class="sx-sectionhead"><h3>场景对象</h3><small>${st.objects.length}</small></div>
    <div class="sx-objectlist"><button data-sx-object="camera" class="${this.isCam?'on':''}">${ico('camera')}<span>摄影机</span></button>${st.objects.map(o=>`<button data-sx-object="${esc(o.id)}" class="${this.chosen===o.id?'on':''}">${ico(this.byId.get(o.model)?.actor?'actor':'box')}<span>${esc(o.name)}</span>${o.keys?.length?ico('key'):''}</button>`).join('')}</div>
    <div class="sx-set"><select id="sx-background" aria-label="场景背景">${opt('scene','原分镜场景',st.background||'scene')}${opt('studio','空白摄影棚',st.background)}</select>
    <label class="sx-check"><input type="checkbox" id="sx-original"${st.hideSubjects?'':' checked'}>显示剧本人物</label></div>`;
    this.el('#sx-track').innerHTML=opt('camera','摄影机',this.chosen)+st.objects.map(o=>opt(o.id,o.name,this.chosen)).join('');
  }
  field(f,unit=''){
    const [min,max,step]=limits[f];return `<label class="sx-field"><span>${esc(axes[f])}</span><div><input type="number" data-sx-field="${f}" aria-label="${esc(axes[f])}" min="${min}" max="${max}" step="${step}">${unit?`<small>${esc(unit)}</small>`:''}</div></label>`;
  }
  props(){
    const o=this.selected;if(!o)return;const panel=this.el('#sx-props'),poseOpen=panel.querySelector('.sx-pose')?.open||false;
    panel.innerHTML=`<div class="sx-sectionhead"><h3>${this.isCam?'摄影机设置':'模型设置'}</h3><span class="sx-flex"></span>${this.isCam?'':btn('duplicate','复制模型','copy')+btn('remove','删除模型','trash')}</div>
    ${this.isCam?'':`<label class="sx-prop-name"><input id="sx-name" value="${esc(o.name)}" aria-label="模型名称" maxlength="100"></label>`}
    <div id="sx-editmode"></div><h4>位置 <small>米</small></h4><div class="sx-triple">${['x','y','z'].map(f=>this.field(f)).join('')}</div>
    <h4>${this.isCam?'摄影角度':'旋转'} <small>度</small></h4><div class="sx-triple">${(this.isCam?['yaw','pitch','roll']:['rx','ry','rz']).map(f=>this.field(f)).join('')}</div>
    ${this.isCam?`<div class="sx-optrow">${this.field('focal','mm')}</div>`:`<div class="sx-optrow">${this.field('scale','×')}<label class="sx-field"><span>模型颜色</span><input type="color" data-sx-field="color" aria-label="模型颜色"></label></div>`}
    ${this.actor?`<div class="walkConfig"><h4>步态与走位</h4><select data-walk="gait" aria-label="步态来源">${opt('auto','真人动捕 · 自动步幅',o.gait||'auto')}${opt('legacy','旧版程序动作',o.gait)}</select>
    ${o.gait==='legacy'?'':`<div class="sx-optrow"><label class="sx-field"><span>朝向</span><select data-walk="facing">${opt('auto','自动',o.facing||'auto')}${opt('travel','沿路线',o.facing)}${opt('manual','保留手调',o.facing)}</select></label><label class="sx-field"><span>步幅 ×</span><input type="number" data-walk="stride" min=".6" max="1.35" step=".05" value="${clamp(Number(o.stride)||1,.6,1.35)}"></label></div><small>绘制走位或设置位置关键帧，自动起步、转向、锁脚、收步。没有位移时，可选步行动作原地预演。</small>`}
    </div><h4>角色动作</h4><select data-sx-field="action" aria-label="角色动作">${[...new Set(this.actions.map(a=>a.group))].map(g=>`<optgroup label="${esc(g)}">${this.actions.filter(a=>a.group===g).map(a=>opt(a.id,a.label,'')).join('')}</optgroup>`).join('')}</select><div class="sx-optrow">${this.field('speed','×')}${this.field('phase')}</div>
    ${this.poseChannels.length?`<details class="sx-pose" ${poseOpen?'open':''}><summary>局部姿态 <small>度</small></summary><div class="sx-optrow">${this.poseChannels.map(p=>this.field(p.id)).join('')}</div></details>`:''}`:''}`;
    this.propValues();
  }
  propValues(){
    const o=this.selected;if(!o)return;
    const base=!this.auto&&!this.key&&!this.playing,values=base?o:this.sample(o);
    const state=this.el('#sx-editmode');if(state)state.textContent=this.paths.locked('x')?'位置随轨迹，其他通道可继续打 K。':this.playing?'播放中的姿态':this.key?'编辑当前关键帧':this.auto&&this.frame>0?'修改将在本帧自动打 K':'编辑基础姿态';
    for(const el of this.all('[data-sx-field]')){if(document.activeElement===el)continue;const f=el.dataset.sxField;let v=values[f]??this.defaultValue(f);
      const lock=this.paths.locked(f);el.disabled=lock;
      if(lock){
        if(this.isCam){
          const projection=this.projection(),dir=projection?.direction;
          if(['x','y','z'].includes(f))v=projection?.camera?.[f]??v;
          else if(dir)v=f==='yaw'?Math.atan2(dir.x,dir.z)*180/Math.PI:Math.asin(Math.min(1,Math.max(-1,dir.y)))*180/Math.PI;
        }else v=this.sample(o)[f];
      }
      if(f==='focal'&&!v)v=this.actualFocal();el.value=typeof v==='number'?round(v):v;}
  }
  libraryAction(id){
    if(!this.byAction.has(id))return;
    this.edit(()=>{if(!this.actor){const actor=this.stage.objects.find(o=>this.byId.get(o.model)?.actor);if(actor)this.chosen=actor.id;else{const type=this.models.find(m=>m.actor);if(!type)return;const o=this.makeObject(type.id,this.centerPosition());this.stage.objects.push(o);this.chosen=o.id;}}
      this.setValues({action:id});});
  }
  range(){
    const span=Math.min(this.last,Math.max(12,Math.ceil(this.last/this.zoom)));
    const start=clamp(this.laneStart||0,0,this.last-span);return {start,span,end:start+span};
  }
  fitCursor(){const r=this.range();if(this.frame<r.start||this.frame>r.end)this.laneStart=clamp(this.frame-Math.round(r.span*.3),0,this.last-r.span);}
  timeline(){
    const r=this.range(),pct=f=>100*(f-r.start)/Math.max(1,r.span);
    const stepRaw=Math.max(1,r.span/(this.el('#sx-lane').clientWidth>360?6:4));
    const step=[1,2,3,4,6,12,24,48,72,120,240,480,1200,2400,7200,14400,28800].find(v=>v>=stepRaw)||28800;
    const marks=[];for(let f=Math.ceil(r.start/step)*step;f<=r.end;f+=step)marks.push(`<i style="left:${pct(f)}%"><span>${f}f</span></i>`);
    this.el('#sx-ruler').innerHTML=marks.join('');
    this.el('#sx-marks').innerHTML=this.keys.filter(k=>k.time*FPS>=r.start-.01&&k.time*FPS<=r.end+.01).map(k=>{const f=Math.round(k.time*FPS);return `<button data-sx-key="${f}" class="${f===this.frame?'on':''}" title="第 ${f} 帧 · ${easing[k.ease]||'缓入缓出'}" aria-label="第 ${f} 帧关键帧" style="left:${pct(f)}%"></button>`;}).join('');
    this.el('#sx-keycount').textContent=this.keys.length+' 个关键帧';
    const k=this.key;
    this.el('#sx-keyedit').innerHTML=k?`<span>${ico('key')}已选键</span><label>帧号 <input type="number" id="sx-keyframe" min="0" max="${this.last}" step="1" value="${this.frame}" aria-label="移动关键帧到帧号"></label><label>出键 <select id="sx-ease" aria-label="到下一关键帧的插值">${Object.entries(easing).map(([v,n])=>opt(v,n,k.ease||'smooth')).join('')}</select></label>${btn('deleteKey','删除当前关键帧','trash')}`:`<span class="sx-note">${ico('key')}${this.keys.length?'点菱形可调整这一键的位置和插值。':'将时间移到下一帧并改变姿态，或按 K 记录当前姿态。'}</span>`;
    this.paths.lane(r);const lane=this.el('#sx-lane');lane.setAttribute('aria-valuemax',this.last);
    const fi=this.el('#sx-frame');fi.max=this.last;this.timeDisplay();
  }
  timeDisplay(){const r=this.range(),lane=this.el('#sx-lane');lane.setAttribute('aria-valuenow',this.frame);this.el('#sx-playhead').style.left=`${100*(this.frame-r.start)/Math.max(r.span,1)}%`;this.el('#sx-clock').textContent=tc(this.frame);if(document.activeElement!==this.el('#sx-frame'))this.el('#sx-frame').value=this.frame;}
  frameAt(n){this.frame=clamp(Math.round(n)||0,0,this.last);this.fitCursor();this.propValues();this.timeline();this.draw();this.actionHighlight();}
  togglePlay(){if(this.playing){this.stop();this.frameAt(this.frame);return;}if(this.frame>=this.last)this.frameAt(0);
    if(!this.last)return;this.playing=true;const start=this.frame,origin=performance.now();this.el('[data-sx="play"]').innerHTML=ico('pause');
    const tick=now=>{if(!this.playing)return;let f=start+Math.floor((now-origin)*FPS/1000);if(f>this.last){if(this.loop)f%=this.last+1;else{this.stop();this.frameAt(this.last);return;}}
      if(f!==this.frame){this.frame=f;const old=this.laneStart;this.fitCursor();if(old!==this.laneStart)this.timeline();else this.timeDisplay();this.propValues();this.draw();}
      this.tick=requestAnimationFrame(tick);};this.tick=requestAnimationFrame(tick);
  }
  stop(){if(!this.playing)return;this.playing=false;cancelAnimationFrame(this.tick);const b=this.el('[data-sx="play"]');if(b)b.innerHTML=ico('play');}


  projection(){const canvas=this.el('#sx-camera');return window.BoardRender?.stageProjection?.(this.shot,this.phase,canvas.width,canvas.height);}
  mapGeometry(){
    const canvas=this.el('#sx-map'),w=canvas.clientWidth||400,h=canvas.clientHeight||240;
    return {w,h,k:Math.min(w,h)/this.mapSpan};
  }
  mapToWorld(px,py){const {w,h,k}=this.mapGeometry();return{x:this.mapCenter.x+(px-w/2)/k,z:this.mapCenter.z-(py-h/2)/k};}
  mapToPixel(x,z){const {w,h,k}=this.mapGeometry();return{x:w/2+(x-this.mapCenter.x)*k,y:h/2-(z-this.mapCenter.z)*k};}
  localPoint(e,canvas){const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top,w:r.width,h:r.height};}
  floorAt(e,altitude=0){
    if(this.mode==='map'){const p=this.localPoint(e,this.el('#sx-map'));return this.mapToWorld(p.x,p.y);}
    const c=this.el('#sx-camera'),p=this.localPoint(e,c);if(!p.w||p.x<0||p.x>p.w||p.y<0||p.y>p.h)return null;
    const v=this.projection()?.unprojectFloor(p.x*c.width/p.w,p.y*c.height/p.h,altitude);
    return v&&Math.abs(v.x)<=100&&Math.abs(v.z)<=100?v:null;
  }
  draw(){
    if(!this.root?.isConnected)return;
    const pic=this.el('#sx-picture'),rect=pic.getBoundingClientRect();if(rect.width<2||rect.height<2)return;
    const [aw,ah]=this.bridge.aspect(),isMap=this.mode==='map';this.el('#sx-screen').hidden=isMap;this.el('#sx-map').hidden=!isMap;
    const w=Math.min(rect.width-8,(rect.height-8)*aw/ah),h=w*ah/aw,screen=this.el('#sx-screen');if(w<1)return;
    screen.style.width=`${w}px`;screen.style.height=`${h}px`;this.el('#sx-aspect').textContent=`${aw} × ${ah}`;
    if(isMap){this.drawMap();return;}
    const canvas=this.el('#sx-camera'),quality=Math.min(1,aw/Math.max(w,1)),width=Math.max(2,Math.round(w*quality)),height=Math.max(2,Math.round(width*ah/aw));
    this.bridge.draw(canvas,this.shot,this.phase,width,height);
    const overlay=this.el('#sx-overlay');if(overlay.width!==width)overlay.width=width;if(overlay.height!==height)overlay.height=height;
    const ctx=overlay.getContext('2d');ctx.clearRect(0,0,width,height);
    const camera=this.projection();this.hits=[];
    if(!camera)return;
    for(const o of this.stage.objects){const v=this.sample(o),m=this.byId.get(o.model);if(!m)continue;
      const box=this.bounds(camera,v,m);if(!box)continue;
      this.hits.push({id:o.id,...box});
      if(o.id===this.chosen&&!this.playing){const {x,y,w:bw,h:bh}=box,l=Math.min(11,bw*.35,bh*.35);ctx.strokeStyle='#ffb772';ctx.lineWidth=1.6;ctx.beginPath();
        for(const [tx,ty,dx,dy] of [[x,y,1,1],[x+bw,y,-1,1],[x,y+bh,1,-1],[x+bw,y+bh,-1,-1]]){ctx.moveTo(tx+l*dx,ty);ctx.lineTo(tx,ty);ctx.lineTo(tx,ty+l*dy);}ctx.stroke();}
    }
  }
  bounds(camera,v,m){
    const a=(v.ry||0)*Math.PI/180,c=Math.cos(a),s=Math.sin(a),k=v.scale||1,w=(m.width||.8)*k/2,h=(m.height||1)*k,d=(m.depth||.7)*k/2;
    const pts=[];for(const x of [-w,w])for(const z of [-d,d])for(const y of [0,h]){const p=camera.project({x:v.x+x*c+z*s,y:v.y+y,z:v.z+z*c-x*s});if(p&&p.depth>0&&Number.isFinite(p.x)&&Number.isFinite(p.y))pts.push(p);}
    if(pts.length!==8)return null;const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
    return {x,y,w:Math.max(9,Math.max(...xs)-x),h:Math.max(9,Math.max(...ys)-y),depth:Math.min(...pts.map(p=>p.depth))};
  }
  drawMap(){
    const canvas=this.el('#sx-map'),{w,h,k}=this.mapGeometry(),ratio=Math.min(devicePixelRatio||1,2);
    const rw=Math.round(w*ratio),rh=Math.round(h*ratio);if(canvas.width!==rw)canvas.width=rw;if(canvas.height!==rh)canvas.height=rh;
    const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.fillStyle='#182021';ctx.fillRect(0,0,w,h);ctx.lineWidth=1;ctx.font='10px Menlo, monospace';
    const interval=k<13?5:k<24?2:1,tl=this.mapToWorld(0,0),br=this.mapToWorld(w,h);
    for(let x=Math.floor(tl.x/interval)*interval;x<=br.x;x+=interval){const pos=Math.round(this.mapToPixel(x,0).x)+.5;ctx.strokeStyle=x===0?'#5a4943':'#2c3838';ctx.beginPath();ctx.moveTo(pos,0);ctx.lineTo(pos,h);ctx.stroke();}
    for(let z=Math.floor(br.z/interval)*interval;z<=tl.z;z+=interval){const pos=Math.round(this.mapToPixel(0,z).y)+.5;ctx.strokeStyle=z===0?'#405950':'#2c3838';ctx.beginPath();ctx.moveTo(0,pos);ctx.lineTo(w,pos);ctx.stroke();}
    ctx.fillStyle='#8eaaa0';ctx.fillText('＋Z',8,16);ctx.fillText('＋X',w-30,h-10);
    this.paths.lines(ctx);const camera=this.projection();this.mapCamera=null;
    if(camera?.camera&&camera.direction){
      const p=this.mapToPixel(camera.camera.x,camera.camera.z),ax=camera.direction.x,az=-camera.direction.z,d=Math.hypot(ax,az)||1;
      this.mapCamera=p;ctx.save();ctx.translate(p.x,p.y);ctx.rotate(Math.atan2(az/d,ax/d));
      ctx.fillStyle='rgba(166,209,187,.10)';ctx.strokeStyle=this.isCam?'#ffc083':'#98bea7';ctx.lineWidth=this.isCam?1.7:1;
      ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(29,-14);ctx.lineTo(29,14);ctx.closePath();ctx.fill();ctx.stroke();
      ctx.fillStyle='#8aad9a';ctx.fillRect(-6,-4,8,8);ctx.restore();
    }
    for(const o of this.stage.objects){
      const v=this.sample(o),m=this.byId.get(o.model);if(!m)continue;const p=this.mapToPixel(v.x,v.z),ww=Math.max(12,(m.width||.8)*k*(v.scale||1)),dd=Math.max(12,(m.depth||.65)*k*(v.scale||1)),sel=this.chosen===o.id;
      if(sel&&!o.path?.enabled&&(o.keys||[]).length){ctx.strokeStyle='#ccad7f';ctx.lineWidth=1.5;ctx.setLineDash([3,4]);ctx.beginPath();let j=0;
        for(const tm of [...new Set([0,...o.keys.map(kk=>kk.time)])].sort((a,b)=>a-b)){const vv=window.StageAnim.sample(o,tm),pt=this.mapToPixel(vv.x,vv.z);if(j++)ctx.lineTo(pt.x,pt.y);else ctx.moveTo(pt.x,pt.y);}ctx.stroke();ctx.setLineDash([]);}
      ctx.save();ctx.translate(p.x,p.y);ctx.rotate((v.ry||0)*Math.PI/180);ctx.strokeStyle=sel?'#ffc083':'#84918d';ctx.lineWidth=sel?2.4:1;ctx.fillStyle=/^#[\da-f]{6}$/i.test(v.color)?v.color+'aa':'#839b90';
      ctx.beginPath();if(m.actor)ctx.ellipse(0,0,ww*.5,dd*.5,0,0,2*Math.PI);else ctx.rect(-ww/2,-dd/2,ww,dd);ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(0,dd/2+4);ctx.stroke();ctx.restore();
      ctx.textAlign='center';ctx.font=sel?'bold 11px -apple-system,sans-serif':'10px -apple-system,sans-serif';ctx.fillStyle=sel?'#ffd5a4':'#c6d1c7';ctx.fillText(o.name,p.x,p.y+dd*.55+15);
    }ctx.textAlign='left';this.paths.overlay(ctx);
  }
  pickObject(e){
    if(this.mode==='map'){const p=this.localPoint(e,this.el('#sx-map')),{k}=this.mapGeometry();
      const obj=[...this.stage.objects].reverse().find(o=>{const v=this.sample(o),m=this.byId.get(o.model),pos=this.mapToPixel(v.x,v.z),a=-(v.ry||0)*Math.PI/180;
        const dx=p.x-pos.x,dy=p.y-pos.y;return Math.abs(dx*Math.cos(a)-dy*Math.sin(a))<Math.max(9,(m?.width||1)*v.scale*k/2+3)&&Math.abs(dx*Math.sin(a)+dy*Math.cos(a))<Math.max(9,(m?.depth||1)*v.scale*k/2+3);})?.id;
      return obj||(this.mapCamera&&Math.hypot(p.x-this.mapCamera.x,p.y-this.mapCamera.y)<12?'camera':null);
    }
    const c=this.el('#sx-camera'),p=this.localPoint(e,c),x=p.x*c.width/p.w,y=p.y*c.height/p.h;
    return (this.hits||[]).filter(b=>x>=b.x-4&&x<=b.x+b.w+4&&y>=b.y-4&&y<=b.y+b.h+4).sort((a,b)=>a.depth-b.depth)[0]?.id;
  }
  refresh(){
    if(!this.selected)this.chosen='camera';this.scene();this.props();this.timeline();this.actionHighlight();
    this.all('[data-sx-mode]').forEach(b=>b.classList.toggle('on',b.dataset.sxMode===this.mode));
    this.el('#sx-map-controls').hidden=this.mode!=='map';this.el('#sx-view-hint').textContent=this.placement?('选择模型后点击地面放置「'+(this.byId.get(this.brush)?.label||'模型')+'」，Esc 结束。'):this.mode==='map'?'拖动对象调整站位，拖动空地平移视图。':'从模型库拖入画面，或点模型直接添加。';
    this.all('[data-sx-model]').forEach(b=>b.classList.toggle('brush',this.placement&&b.dataset.sxModel===this.brush));
    for(const [name,value] of [['auto',this.auto],['loop',this.loop],['place',this.placement]]){const b=this.el(`[data-sx="${name}"]`);b.classList.toggle('on',value);b.setAttribute('aria-pressed',value);}
    this.el('[data-sx="undo"]').disabled=!(this.paths.draft?this.paths.history:this.saved).length;this.el('[data-sx="redo"]').disabled=!(this.paths.draft?this.paths.future:this.forward).length;this.paths.panel();this.draw();
  }
  rangeFrame(e,range){const r=this.el('#sx-lane').getBoundingClientRect();return clamp(Math.round(range.start+(e.clientX-r.left)/Math.max(1,r.width)*range.span),0,this.last);}
  pointerDown(e){
    if(e.button!==0)return;if(this.paths.down(e))return;
    const line=e.target.closest('#sx-lane');
    if(line){
      this.stop();e.preventDefault();const mark=e.target.closest('[data-sx-key]'),range=this.range(),f=mark?Number(mark.dataset.sxKey):this.rangeFrame(e,range);
      this.drag={type:mark?'key':'scrub',range,start:f,pid:e.pointerId,px:e.clientX};line.setPointerCapture(e.pointerId);this.frameAt(f);return;
    }
    if(!['sx-map','sx-overlay'].includes(e.target.id))return;
    if(this.placement){const pos=this.floorAt(e);this.addModel(this.brush,pos,true);e.preventDefault();return;}
    this.stop();const id=this.pickObject(e);if(!id&&this.mode!=='map')return;
    e.preventDefault();e.target.setPointerCapture(e.pointerId);
    if(!id){this.drag={type:'pan',pid:e.pointerId,center:{...this.mapCenter},px:e.clientX,py:e.clientY};return;}
    this.chosen=id;this.refresh();if(this.paths.locked('x'))return;
    const v=this.sample(this.selected),ground=this.floorAt(e,v.y);if(!ground)return;
    this.drag={type:'object',pid:e.pointerId,before:this.snapshot(),ground,alt:v.y,x:v.x,z:v.z,px:e.clientX,py:e.clientY,changed:false};
  }
  pointerMove(e){if(this.paths.move(e))return;const d=this.drag;if(!d||d.pid!==e.pointerId)return;
    if(d.type==='scrub'||d.type==='key'){if(d.type==='key'&&Math.abs(e.clientX-d.px)<4)return;this.frameAt(this.rangeFrame(e,d.range));return;}
    if(d.type==='pan'){const {k}=this.mapGeometry();this.mapCenter={x:d.center.x-(e.clientX-d.px)/k,z:d.center.z+(e.clientY-d.py)/k};this.draw();return;}
    if(!d.changed&&Math.hypot(e.clientX-d.px,e.clientY-d.py)<3)return;
    const pos=this.floorAt(e,d.alt);if(!pos)return;this.ensure();
    this.setValues({x:round(clamp(d.x+pos.x-d.ground.x,-100,100)),z:round(clamp(d.z+pos.z-d.ground.z,-100,100))});
    d.changed=true;this.draw();this.propValues();this.timeline();
  }
  pointerEnd(e){if(this.paths.endGesture(e.type!=='pointercancel',e))return;const d=this.drag;if(!d||d.pid!==e.pointerId)return;this.drag=null;
    if(d.type==='key'){const target=this.frame;this.frame=d.start;if(target!==d.start)this.moveKey(target);else this.frameAt(target);return;}
    if(d.changed){this.remember(d.before);this.refresh();}
  }
  clicked(e){
    const b=e.target.closest('button');if(!b)return;const d=b.dataset;
    if(d.pathCommand){this.paths.execute(d.pathCommand,b);return;}
    if(this.paths.draft&&((d.sxModel||d.sxAction||d.sxObject||d.sxMode==='camera')||['play','place','duplicate','remove','addKey','deleteKey','exit'].includes(d.sx))){this.paths.save();this.refresh();}
    if(d.sxModel){this.brush=d.sxModel;if(this.placement)this.refresh();else this.addModel(d.sxModel);return;}if(d.sxAction){this.libraryAction(d.sxAction);return;}
    if(d.sxTab){this.tab=d.sxTab;this.library();return;}if(d.sxObject){this.select(d.sxObject);return;}
    if(d.sxMode){this.mode=d.sxMode;this.refresh();return;}
    if(d.sxKey!==undefined){if(e.detail===0){this.stop();this.frameAt(Number(d.sxKey));}return;}
    switch(d.sx){
      case 'exit':this.bridge.exit(this.phase);break;
      case 'place':this.placement=!this.placement;if(this.placement){this.tab='models';this.library();}this.refresh();break;
      case 'undo':this.undo(false);break;case 'redo':this.undo(true);break;
      case 'duplicate':{const src=this.selected;if(!src||this.isCam)return;this.edit(()=>{const c=clone(src);c.id=newId();c.name=src.name+' 副本';c.x=round((c.x||0)+.5);if(c.path)for(const p of c.path.points)p.x=round(p.x+.5);for(const k of c.keys||[])if(k.x!=null)k.x=round(k.x+.5);this.stage.objects.push(c);this.chosen=c.id;});break;}
      case 'remove':if(!this.isCam)this.edit(()=>{const i=this.stage.objects.findIndex(o=>o.id===this.chosen);if(i>=0)this.stage.objects.splice(i,1);const rail=this.stage.camera.path;if(rail?.targetId===this.chosen){delete rail.targetId;if(rail.heading==='target')rail.heading='manual';}this.chosen=this.stage.objects[Math.min(i,this.stage.objects.length-1)]?.id||'camera';});break;
      case 'first':case 'prev':case 'next':case 'last':this.stop();this.frameAt(({first:0,prev:this.frame-1,next:this.frame+1,last:this.last})[d.sx]);break;
      case 'auto':this.auto=!this.auto;this.refresh();break;case 'loop':this.loop=!this.loop;this.refresh();break;case 'play':this.togglePlay();break;
      case 'addKey':this.edit(()=>{this.addKey(true);});break;
      case 'deleteKey':if(this.key)this.edit(()=>{this.selected.keys=this.keys.filter(k=>k!==this.key);});break;
      case 'timeIn':case 'timeOut':this.zoom=clamp(this.zoom*(d.sx==='timeIn'?2:.5),1,Math.max(1,this.last/12));this.laneStart=clamp(this.frame-Math.floor(this.range().span/2),0,this.last-this.range().span);this.timeline();break;
      case 'mapIn':case 'mapOut':this.mapSpan=clamp(this.mapSpan*(d.sx==='mapIn'?.7:1.4),2,220);this.draw();break;
      case 'mapFocus':{const v=this.isCam?(this.projection()?.camera||{x:0,z:0}):this.sample(this.selected);this.mapCenter={x:v.x,z:v.z};this.draw();break;}
    }
  }
  changed(e){
    const el=e.target,f=el.dataset.sxField;
    if(el.dataset.walk&&this.actor){
      const k=el.dataset.walk;this.edit(()=>{this.selected[k]=k==='stride'?clamp(el.valueAsNumber||1,.6,1.35):el.value;});return;
    }
    if(el.dataset.pathField){this.paths.change(el);return;}
    if(f){if(this.paths.locked(f))return;let value=el.value;if(el.type==='number'){if(value===''||!Number.isFinite(el.valueAsNumber)){this.propValues();return;}
      const [lo,hi]=limits[f];value=round(clamp(el.valueAsNumber,lo,hi));if(f==='focal'&&value>0)value=Math.max(12,value);}
      this.edit(()=>this.setValues({[f]:value}));return;}
    switch(el.id){case 'sx-group':this.filter[this.tab].g=el.value;this.tiles();break;
      case 'sx-background':this.edit(()=>{this.stage.background=el.value;});break;case 'sx-original':this.edit(()=>{this.stage.hideSubjects=!el.checked;});break;
      case 'sx-track':this.select(el.value);break;case 'sx-name':this.edit(()=>{this.selected.name=el.value.trim()||this.byId.get(this.selected.model)?.label||'模型';});break;
      case 'sx-frame':this.stop();this.frameAt(el.valueAsNumber);el.value=this.frame;break;case 'sx-keyframe':if(Number.isFinite(el.valueAsNumber))this.moveKey(el.valueAsNumber);break;
      case 'sx-ease':if(this.key)this.edit(()=>{this.key.ease=el.value;});break;}
  }
  keyboard(e){
    if(!this.root.isConnected||document.querySelector('dialog[open]')||e.isComposing||e.altKey||e.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;
    const key=e.key.toLowerCase();if((e.metaKey||e.ctrlKey)&&key==='z'){e.preventDefault();e.stopPropagation();this.undo(e.shiftKey);return;}if(e.metaKey||e.ctrlKey)return;
    if(this.paths.keyboard(e)){e.preventDefault();e.stopPropagation();return;}
    if(this.paths.draft&&key===' '){this.paths.save();this.refresh();}
    if(key==='escape'&&this.placement){e.preventDefault();this.placement=false;this.refresh();return;}
    if(![' ','k','arrowleft','arrowright','home','end'].includes(key))return;e.preventDefault();e.stopPropagation();
    if(key===' ')this.togglePlay();else if(key==='k')this.edit(()=>{this.addKey(true);});else {this.stop();this.frameAt(key==='home'?0:key==='end'?this.last:this.frame+(key==='arrowleft'?-1:1)*(e.shiftKey?10:1));}
  }
  addCast(objects){if(!objects?.length)return;this.paths.save();this.edit(()=>{this.stage.objects.push(...objects);this.stage.hideSubjects=true;this.chosen=objects[0].id;});}

}
window.BoardStage={open(host,bridge){this.close();active=new Editor(host,bridge);},close(){active?.close();active=null;},phase(){return active?.phase||0;},commit(){active?.commit();},pause(){if(active){active.stop();active.frameAt(active.frame);}},redraw(){active?.draw();},addCast(objects){active?.addCast(objects);},selection(){return active?.chosen||null;},drawPath(kind){if(active&&['camera','object'].includes(kind))active.paths.begin(kind);}};
})();

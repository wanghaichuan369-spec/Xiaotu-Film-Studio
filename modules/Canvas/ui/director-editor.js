import {Viewport} from './director-render.js';
import rig from './director-geometry.js';
const clone=x=>JSON.parse(JSON.stringify(x));
const id=()=>crypto.randomUUID();
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp=(n,min,max)=>Math.max(min,Math.min(max,Number(n)));
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const defs=new Map(rig.catalog.map(v=>[v.id,v]));
const looks={skin:'#ce997d',hair:'#40372e',pants:'#424d55',lips:'#b17871',hairStyle:'short',mark:'none',bodyWidth:1,head:1,faceWidth:1,jaw:1,nose:1,eyes:1};
const lightPresets={
 studio:{name:'柔光影棚',azi:-35,elev:45,power:2.15,fill:.75,ambient:1.45,color:'#fff2d9',background:'#58665f',floor:'#8b9489'},
 sunset:{name:'落日斜光',azi:115,elev:17,power:3.0,fill:.48,ambient:1.0,color:'#ffc181',background:'#9a8778',floor:'#978b78'},
 night:{name:'月夜逆光',azi:143,elev:36,power:1.7,fill:.26,ambient:.48,color:'#a5cfff',background:'#263442',floor:'#657077'},
 high:{name:'高调白棚',azi:-20,elev:66,power:2.35,fill:1.15,ambient:1.77,color:'#fffdf8',background:'#d6d7ce',floor:'#d8dad2'}
};
const sizes={'16:9':[1280,720],'2.39:1':[1600,670],'9:16':[720,1280],'1:1':[1024,1024],'4:3':[1024,768]};
const camera=(p=[4.4,2.8,-5.6],t=[0,.86,0],f=38)=>({position:p,target:t,fov:f});
function object(model,patch={}){const d=defs.get(model);return {id:id(),model,name:d?.label||'自定义模型',color:d?.color||'#8a9f9a',pos:[0,0,0],rot:[0,0,0],scale:1,visible:true,...(d?.actor?{pose:'idle',time:0,style:clone(looks),joints:{}}:{}),...patch};}
const scenePresets={
 dialogue:{name:'室内对话',camera:camera([3.45,2.04,-4.8],[0,.97,0],36),objects:()=>[object('actor',{name:'演员 A',pos:[-.80,0,.06],rot:[0,-60,0],pose:'talk'}),object('actor_b',{name:'演员 B',pos:[.72,0,-.22],rot:[0,107,0],pose:'listen',style:{...looks,hairStyle:'bun',skin:'#ac7c64'}}),object('table',{pos:[.1,0,1.2]}),object('plant',{pos:[-1.9,0,1.7]}),object('window',{pos:[.1,0,2.2],scale:1.15})]},
 street:{name:'街口相遇',camera:camera([5.4,2.35,-6.5],[0,1,0],42),objects:()=>[object('actor',{pos:[-.55,0,0],pose:'walk'}),object('actor_b',{pos:[.8,0,-.55],rot:[0,100,0],pose:'turn'}),object('bench',{pos:[-2,0,1]}),object('tree',{pos:[-3.2,0,1.8]}),object('streetlight',{pos:[1.9,0,1.6]}),object('car',{pos:[2.9,0,3],rot:[0,70,0]})]},
 portrait:{name:'角色造型棚',camera:camera([0,1.60,-.79],[0,1.52,0],38),objects:()=>[object('actor',{name:'角色造型'})]},
 product:{name:'产品转台',camera:camera([1.9,1.5,-2.3],[0,.77,0],32),objects:()=>[object('cylinder',{scale:.75,color:'#aeb8aa'}),object('bottle',{pos:[0,.75,0],scale:1.25,color:'#638c8d'}),object('softbox',{pos:[-2,0,1.8],rot:[0,30,0]})]},
 empty:{name:'空场',camera:camera(),objects:()=>[]}
};
function initial(key='dialogue'){const p=scenePresets[key];return {version:1,objects:p.objects(),light:clone(lightPresets.studio),camera:clone(p.camera),cameras:[],route:[],routeHeight:1.55,routeTarget:null,seconds:4,size:[1280,720],grid:false,thirds:false,selected:null};}
function safeCamera(c){return c&&[c.position,c.target].every(a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite))&&Number.isFinite(c.fov);}
function restore(raw){
 const base=initial();if(!raw||raw.version!==1||!Array.isArray(raw.objects))return base;
 const s={...base,...clone(raw),light:{...base.light,...raw.light}};
 s.objects=s.objects.filter(o=>o?.id&&(defs.has(o.model)||o.model==='import')).map(o=>({...object(o.model),...o, ...(defs.get(o.model)?.actor?{style:{...looks,...o.style},joints:o.joints||{}}:{})}));
 if(!safeCamera(s.camera))s.camera=base.camera;s.cameras=(s.cameras||[]).filter(safeCamera);
 if(!Array.isArray(s.route))s.route=[];if(!Object.values(sizes).some(x=>x[0]===s.size?.[0]&&x[1]===s.size?.[1]))s.size=base.size;
 return s;
}
const btn=(a,t,cls='')=>'<button type="button" class="'+cls+'" data-dact="'+a+'">'+esc(t)+'</button>';
const opt=(pairs,chosen)=>pairs.map(([k,v])=>'<option value="'+esc(k)+'"'+(String(k)===String(chosen)?' selected':'')+'>'+esc(v)+'</option>').join('');
const sel=(key,pairs,val)=>'<select data-key="'+key+'">'+opt(pairs,val)+'</select>';
const field=(l,h)=>'<label class="field">'+esc(l)+h+'</label>';
const num=(k,v,a,b,step=.05)=>'<input data-key="'+k+'" type="number" value="'+Math.round(v*1000)/1000+'" min="'+a+'" max="'+b+'" step="'+step+'">';
const range=(k,v,a,b,step=.01)=>'<input data-key="'+k+'" type="range" value="'+v+'" min="'+a+'" max="'+b+'" step="'+step+'">';
const color=(k,v)=>'<input data-key="'+k+'" type="color" value="'+esc(v)+'">';
function coords(key,a,min,max,step=.05,labels=['X','Y','Z']){return '<div class="coords">'+a.map((v,i)=>'<label>'+labels[i]+num(key+i,v,min,max,step)+'</label>').join('')+'</div>';}
const choices=o=>Object.entries(o).map(([k,v])=>[k,v.name]);
export class Editor {
 constructor(ctx){
  this.ctx=ctx;this.s=restore(ctx.getState?.()??ctx.state);
  this.s.selected=this.s.objects.some(o=>o.id===this.s.selected)?this.s.selected:this.s.objects[0]?.id;
  this.tab='object';this.exportActors=true;this.dirty=false;this.undo=[];this.redo=[];this.job=false;this.sequence=0;
  if(!document.querySelector('link[href$="director.css"]')){this.styles=document.createElement('link');this.styles.rel='stylesheet';this.styles.href='/director.css';document.head.append(this.styles);}
 }
 async open(){
  const d=document.createElement('dialog');this.el=d;d.className='sdd';d.setAttribute('aria-label','3D 导演台');
  d.innerHTML='<header class="sdd-head"><strong>3D 导演台</strong><small>'+esc(this.ctx.projectName||'')+'</small><div class="spacer"></div>'+btn('undo','撤销')+btn('redo','重做')+btn('shot','取景出图','primary')+btn('close','保存并关闭')+'</header>'+
  '<div class="sdd-layout"><aside class="sdd-left"></aside><section class="viewport-column"><div class="sdd-tools">'+[['orbit','环视'],['move','移物'],['plan','俯视'],['route','画运镜轨迹'],['focus','对准所选'],['face','近看'],['grid','网格'],['thirds','三分线']].map(([a,b])=>btn(a,b)).join('')+'</div><div class="sdd-matte"><div class="sdd-frame"></div></div><div class="sdd-bottom"><span class="sdd-status" role="status"></span><span class="sdd-lens"></span></div></section><aside class="sdd-right"><div class="sdd-tabs">'+[['object','对象'],['camera','机位'],['light','灯光']].map(([a,b])=>btn('tab-'+a,b)).join('')+'</div><div class="ins"></div></aside></div><input class="sdd-hidden" id="sdd-file" type="file" accept=".glb,.obj">';
  document.body.append(d);d.showModal();this.$=s=>d.querySelector(s);
  this.finished=new Promise(r=>this.resolve=r);
  this.resizeObs=new ResizeObserver(()=>this.frame());this.resizeObs.observe(this.$('.sdd-matte'));
  await new Promise(r=>requestAnimationFrame(r));this.frame();
  this.view=new Viewport(this.$('.sdd-frame'),this.s,{
   onCamera:c=>{this.s.camera=c;this.s.cameraId=null;
    if(this.tab==='camera')for(const [prefix,a] of [['cam',c.position],['aim',c.target]])a.forEach((v,i)=>{const input=this.$('[data-key="'+prefix+i+'"]');if(input&&input!==document.activeElement)input.value=Math.round(v*1000)/1000;});
    this.updateLens();this.mark();},
   onPick:key=>this.pick(key),onMove:(key,p,done)=>this.moveObject(key,p,done),
   onRoute:points=>{this.check();this.s.route=points.map(p=>[p[0],0,p[2]]);this.s.routeTarget=[...this.s.camera.target];this.view.showRoute(this.s.route);this.mark();this.right();this.say('已保存 '+points.length+' 个轨迹采样点。');},
   onError:e=>this.say(e.message,true)
  });
  this.view.setGrid(this.s.grid);this.view.showRoute(this.s.route);this.view.select(this.s.selected);
  this.controller=new AbortController();const on=(name,cb)=>d.addEventListener(name,cb,{signal:this.controller.signal});
  on('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.dact)this.action(b.dataset.dact).catch(ex=>this.say(ex.message,true));if(b.dataset.pick)this.pick(b.dataset.pick);if(b.dataset.camera)this.recall(b.dataset.camera);});
  on('input',e=>{const k=e.target.dataset.key;if(k&&e.target.type!=='number'&&e.target.tagName!=='SELECT')this.edit(e.target);});
  on('change',e=>{if(e.target.id==='sdd-with-actions'){this.exportActors=e.target.checked;return;}if(e.target.id==='sdd-file'){const f=e.target.files[0];e.target.value='';if(f)this.importModel(f).catch(ex=>this.say(ex.message,true));return;}if(e.target.dataset.key)this.edit(e.target);});
  on('focusout',()=>{this.editKey=null;});
  on('cancel',e=>{e.preventDefault();this.close().catch(ex=>this.say(ex.message,true));});
  on('keydown',e=>{if(e.target.closest('input,select,textarea'))return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();this.restoreVersion(e.shiftKey);}if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();this.action('delete').catch(ex=>this.say(ex.message,true));}});
  this.left();this.right();this.refresh();this.say('拖动环视，滚轮推拉；右键拖动平移。');return this.finished;
 }
 current(){return this.s.objects.find(o=>o.id===this.s.selected);}
 pick(key){this.s.selected=key;this.tab='object';this.view.select(key);this.left();this.right();this.mark();}
 frame(){const b=this.$('.sdd-matte').getBoundingClientRect(),f=this.$('.sdd-frame'),ratio=this.s.size[0]/this.s.size[1],w=Math.min(b.width,b.height*ratio);f.style.width=w+'px';f.style.height=(w/ratio)+'px';f.classList.toggle('thirds',this.s.thirds);}
 updateLens(){this.$('.sdd-lens').textContent=Math.round(24/(2*Math.tan(this.s.camera.fov*Math.PI/360)))+' mm　'+this.s.size.join(' × ');}
 refresh(){this.updateLens();this.frame();for(const a of ['orbit','move','plan','route','grid','thirds']){
  this.$('[data-dact="'+a+'"]').classList.toggle('on',a==='grid'||a==='thirds'?this.s[a]:this.view.mode===a);
 }this.$('[data-dact=undo]').disabled=!this.undo.length;this.$('[data-dact=redo]').disabled=!this.redo.length;}
 left(){const o=this.current();this.$('.sdd-left').innerHTML='<h3>布景</h3><div class="presetrow"><select aria-label="布景预设" id="sdd-preset">'+opt(choices(scenePresets),this.preset||'dialogue')+'</select>'+btn('preset','套用')+'</div><h3>场景对象 · '+this.s.objects.length+'</h3><ul class="sdd-list">'+this.s.objects.map(n=>'<li><button data-pick="'+esc(n.id)+'" class="'+(o===n?'on':'')+'"><span>'+esc(n.name)+'</span><small>'+(n.visible?'':'隐藏')+'</small></button></li>').join('')+'</ul><h3>添加到场景</h3><select id="sdd-model" aria-label="模型类型">'+[...new Set(rig.catalog.map(n=>n.group))].map(g=>'<optgroup label="'+esc(g)+'">'+opt(rig.catalog.filter(v=>v.group===g).map(v=>[v.id,v.label]),this.modelChoice||'actor')+'</optgroup>').join('')+'</select><div class="controls">'+btn('add','添加对象')+btn('import','导入 GLB / OBJ')+'</div><h3>Blender 场景交接</h3><label class="sdd-export-opt"><input id="sdd-with-actions" type="checkbox" '+(this.exportActors?'checked':'')+'>包含角色动作</label><div class="controls">'+btn('export-glb','导出 Blender 场景（GLB）')+'</div><h3>画布角色卡</h3><div id="sdd-cards"></div>';
  const nodes=this.ctx.getNodes?.()||this.ctx.nodes||[],cards=nodes.filter(n=>n.directorCharacter?.model&&defs.get(n.directorCharacter.model)?.actor);
  this.$('#sdd-cards').innerHTML=cards.length?'<select id="sdd-card">'+opt(cards.map(n=>[n.id,n.title]),'')+'</select><div class="controls">'+btn('use-card','调入角色')+'</div>':'<p class="small">在角色属性中将造型存为角色卡。</p>';
 }
 right(){
  this.el.querySelectorAll('[data-dact^=tab-]').forEach(b=>b.classList.toggle('on',b.dataset.dact==='tab-'+this.tab));
  this.$('.ins').innerHTML=this.tab==='light'?this.lightsPanel():this.tab==='camera'?this.cameraPanel():this.objectPanel();
 }
 objectPanel(){
  const o=this.current();if(!o)return '<p class="empty">选择一个场景对象，或从左侧添加模型。</p>';let html='<h3>对象属性</h3>'+field('名称','<input data-key="name" maxlength="100" value="'+esc(o.name)+'">')+field('可见','<input data-key="visible" type="checkbox" '+(o.visible?'checked':'')+'>')+
  '<h3>位置（米）</h3>'+coords('pos',o.pos,-150,150)+'<h3>旋转（度）</h3>'+coords('rot',o.rot,-360,360,1)+field('统一缩放',num('scale',o.scale,.02,20,.05))+
  (o.model==='import'?'':field('主色',color('color',o.color)))+'<div class="controls">'+btn('copy','复制对象')+btn('delete','删除对象','delete')+'</div>';
  if(!defs.get(o.model)?.actor)return html;
  const s=o.style,acts=rig.StageActions.actions;
  html+='<details open><summary>动作与关节</summary>'+field('动作',sel('pose',acts.map(a=>[a.id,a.label]),o.pose))+field('姿势时间 / 秒',num('time',o.time,0,20,.1))+
  rig.StagePose.channels.map(ch=>field(ch.label,range('joint-'+ch.id,o.joints[ch.id]||0,ch.min,ch.max,1))).join('')+'</details><details open><summary>角色造型</summary>'+
  '<div class="colors">'+[['skin','肤色'],['hair','发色'],['pants','裤装']].map(([k,l])=>'<label>'+l+color('style-'+k,s[k])+'</label>').join('')+'</div>'+
  field('发型',sel('style-hairStyle',[['short','短发'],['long','长发'],['bun','发髻'],['bald','无发']],s.hairStyle))+
  field('签名特征',sel('style-mark',[['none','无'],['mole','面痣'],['freckles','雀斑'],['scar','面部疤痕']],s.mark))+
  [['bodyWidth','体型宽度',.65,1.65],['head','头部比例',.75,1.35],['faceWidth','脸宽',.68,1.4],['jaw','下颌',.65,1.4],['nose','鼻深',.4,1.8],['eyes','眼距',.65,1.4]].map(([k,l,a,b])=>field(l,range('style-'+k,s[k],a,b))).join('')+btn('character','将造型存为角色卡')+'</details>';return html;
 }
 cameraPanel(){
  const c=this.s.camera,ratio=Object.keys(sizes).find(k=>sizes[k][0]===this.s.size[0]&&sizes[k][1]===this.s.size[1]);return '<h3>摄影机</h3>'+field('画幅',sel('size',Object.keys(sizes).map(v=>[v,v]),ratio))+field('焦距 / mm',num('lens',24/(2*Math.tan(c.fov*Math.PI/360)),12,160,1))+'<h3>机位（米）</h3>'+coords('cam',c.position,-150,150)+'<h3>注视点（米）</h3>'+coords('aim',c.target,-150,150)+'<h3>已存机位</h3><div class="presetrow"><input id="sdd-camname" maxlength="100" placeholder="机位名称"><button data-dact="store">存机位</button></div><ul class="sdd-list">'+this.s.cameras.map((c,i)=>'<li><button class="'+(c.id===this.s.cameraId?'on':'')+'" data-camera="'+esc(c.id)+'">'+esc(c.name||('机位 '+(i+1)))+'</button></li>').join('')+'</ul>'+
  (this.s.cameras.length?'<div class="controls">'+btn('drop-camera','移除当前选定机位')+'</div>':'')+'<details open><summary>运镜预演</summary><p class="small">按存储顺序衔接机位，也可在俯视图手绘轨迹。</p>'+field('时长 / 秒',num('seconds',this.s.seconds,1,30,.5))+field('轨迹高度 / 米',num('routeHeight',this.s.routeHeight,.1,35,.1))+
  '<div class="controls">'+btn('route','手绘轨迹')+btn('clear-route','清除轨迹')+btn('play','预演')+btn('record','导出预演视频')+btn('stop','停止')+'</div><p class="small">'+(this.s.route.length?'已记录 '+this.s.route.length+' 个轨迹点':'轨迹未绘制')+'</p></details>';
 }
 lightsPanel(){const l=this.s.light;return '<h3>环境与布光</h3><div class="presetrow"><select id="sdd-light">'+opt(choices(lightPresets),this.lightChoice||'studio')+'</select>'+btn('apply-light','套用')+'</div>'+
 [['color','主灯颜色'],['background','背景色'],['floor','地面色']].map(([k,t])=>field(t,color('light-'+k,l[k]))).join('')+
 [['azi','主灯方位',-180,180,1],['elev','主灯仰角',4,88,1],['power','主灯强度',0,7,.05],['fill','补灯强度',0,5,.05],['ambient','环境光',0,4,.05]].map(([k,t,a,b,n])=>field(t,range('light-'+k,l[k],a,b,n))).join('');
 }
 say(text,err=false){const status=this.$('.sdd-status');status.textContent=text;status.classList.toggle('error',err);}
 mark(){this.dirty=true;this.sequence++;clearTimeout(this.timer);this.timer=setTimeout(()=>this.persist().catch(e=>this.say(e.message,true)),450);}
 async persist(){
  clearTimeout(this.timer);if(this.pending){await this.pending;if(this.dirty)return this.persist();return;}
  if(!this.dirty)return;const serial=this.sequence,value=clone(this.s);
  this.pending=Promise.resolve().then(()=>this.ctx.saveState(value)).then(()=>{if(this.sequence===serial)this.dirty=false;}).finally(()=>this.pending=null);
  await this.pending;if(this.dirty)return this.persist();
 }
 async flush(){if(!this.el||!this.$)return;this.el.ownerDocument.activeElement?.blur();await this.persist();await this.ctx.flush?.();}
 check(){this.undo.push(clone(this.s));if(this.undo.length>32)this.undo.shift();this.redo=[];this.editKey=null;}
 restoreVersion(redo){
  if(this.job)return;const from=redo?this.redo:this.undo,to=redo?this.undo:this.redo;if(!from.length)return;
  to.push(clone(this.s));this.s=restore(from.pop());this.replaceScene();this.mark();
 }
 replaceScene(){
  this.view.data=this.s;this.view.sync([]);
  this.view.sync(this.s.objects);this.view.setCamera(this.s.camera);this.view.setLight(this.s.light);this.view.setGrid(this.s.grid);this.view.showRoute(this.s.route);this.view.select(this.s.selected);
  this.left();this.right();this.refresh();
 }
 moveObject(key,p,done){
  const o=this.s.objects.find(o=>o.id===key);if(!o)return;
  if(p){if(!this.moveStarted){this.check();this.moveStarted=true;}o.pos=p.map(n=>Math.round(n*1000)/1000);this.view.sync(this.s.objects);this.mark();}
  if(done){this.moveStarted=false;this.right();this.refresh();}
 }
 edit(el){
  if(this.job)return;const k=el.dataset.key,o=this.current();let v=el.type==='checkbox'?el.checked:el.value;
  if(el.type==='number'||el.type==='range'){if(v===''||!Number.isFinite(Number(v)))return;v=clamp(v,el.min,el.max);}
  if(this.editKey!==k){this.check();this.editKey=k;}
  if(k.startsWith('light-')){this.s.light[k.slice(6)]=v;this.view.setLight(this.s.light);}
  else if(k==='size'){this.s.size=[...sizes[v]];this.frame();this.view.resize();}
  else if(k==='lens'||/^(cam|aim)[0-2]$/.test(k)){const c=clone(this.s.camera);
   if(k==='lens')c.fov=2*Math.atan(24/(2*v))*180/Math.PI;else c[k.startsWith('cam')?'position':'target'][+k.slice(-1)]=v;
   if(Math.hypot(...c.position.map((q,i)=>q-c.target[i]))<.025)return;
   this.s.camera=c;this.view.setCamera(c);
  }else if(k==='seconds'||k==='routeHeight')this.s[k]=v;
  else if(o){
   let rebuild=false;
   if(/^(pos|rot)[0-2]$/.test(k))o[k.slice(0,-1)][+k.slice(-1)]=v;
   else if(k.startsWith('style-')){o.style[k.slice(6)]=v;rebuild=true;}
   else if(k.startsWith('joint-')){o.joints[k.slice(6)]=v;rebuild=true;}
   else if(['name','visible','scale','pose','time','color'].includes(k)){o[k]=v;rebuild=['pose','time','color'].includes(k);}
   if(k==='name'||k==='visible')this.left();this.view.sync(this.s.objects,rebuild?o.id:null);
  }
  this.mark();this.refresh();
 }
 recall(key){
  if(this.job)return;const c=this.s.cameras.find(n=>n.id===key);if(!c)return;this.check();this.s.camera={position:[...c.position],target:[...c.target],fov:c.fov};this.s.cameraId=key;this.view.setMode('orbit');this.view.setCamera(this.s.camera);this.right();this.refresh();this.mark();this.say('已切换至「'+c.name+'」。');
 }
 add(o){this.s.objects.push(o);this.s.selected=o.id;this.tab='object';this.view.sync(this.s.objects);this.view.select(o.id);this.left();this.right();this.refresh();this.mark();}
 async upload(blob,name){return this.ctx.api('/api/assets?name='+encodeURIComponent(name),'POST',blob,true);}
 async output(type,title,blob,extra={}){
  const suffix=type==='image'?'.png':blob.type.includes('mp4')?'.mp4':'.webm';
  const asset=await this.upload(blob,title+suffix);
  await this.ctx.addNode(type,{title,assetId:asset.id,asset,...extra},this.ctx.selectedIds||[]);
  await this.ctx.flush?.();this.say('已加入画布：'+title);
 }
 async importModel(f){
  if(this.job)return;if(f.size>64*1024*1024)throw Error('请选择小于 64 MB 的预演模型。');
  const ext=f.name.split('.').pop().toLowerCase();if(!['obj','glb'].includes(ext))throw Error('请选择 GLB 或 OBJ 模型。');
  this.job=true;this.say('正在载入模型…');
  try{
   const asset=await this.upload(f,f.name);this.check();const o=object('import',{name:f.name.replace(/\.[^.]+$/,''),assetId:asset.id,ext});this.add(o);const error=await this.view.pending.get(o.id);if(error instanceof Error){this.s.objects=this.s.objects.filter(n=>n.id!==o.id);this.s.selected=this.s.objects[0]?.id||null;this.view.sync(this.s.objects);this.left();this.right();this.mark();throw error;}this.say('已载入 '+f.name);
  }finally{this.job=false;}
 }
 async action(a){
  if(a==='stop'){this.view.stop();return;}if(a==='close'){await this.close();return;}if(this.job){this.say('请先停止或完成当前预演。');return;}
  this.editKey=null;
  if(a.startsWith('tab-')){this.tab=a.slice(4);this.right();return;}
  if(['orbit','move','plan','route'].includes(a)){this.view.setMode(a);if(a==='route'){this.tab='camera';this.right();}
   this.say({orbit:'拖动环视，滚轮推拉；右键拖动平移。',move:'拖住对象，在地面上移动。',plan:'俯视全场，点击对象选择。',route:'在俯视图连续拖动画出摄影机路线。'}[a]);this.refresh();return;}
  if(a==='undo'||a==='redo'){this.restoreVersion(a==='redo');return;}
  const o=this.current();
  if(a==='add'){this.modelChoice=this.$('#sdd-model').value;this.check();const t=this.s.camera.target;this.add(object(this.modelChoice,{pos:[t[0]+.3,0,t[2]+.4]}));return;}
  if(a==='import'){this.$('#sdd-file').click();return;}
  if(a==='export-glb'){
   this.job=true;this.view.canvas.style.pointerEvents='none';this.say('正在准备 Blender 场景…');
   try{
    await this.flush();const {exportGLB}=await import('./director-export.js');const name=(this.ctx.projectName||'导演台').slice(0,85)+' · 导演台';
    const result=await exportGLB(this.view,name,this.exportActors),asset=await this.upload(result.blob,name+'.glb');
    const summary=result.objects+' 个场景对象、'+result.cameras+' 个摄影机，'+result.animatedActors+' 个角色含动作形态键。';
    this.ctx.addNode('file',{title:name+' · Blender 场景',text:summary+' 在 Blender 中选择「文件 → 导入 → glTF 2.0」导入 GLB。',assetId:asset.id,asset},this.ctx.selectedIds||[]);
    await this.ctx.flush();const a=document.createElement('a');a.href=asset.url+'?download=1';a.download=asset.name;a.hidden=true;document.body.append(a);a.click();a.remove();
    this.say('GLB 已存入画布，可另存至 Blender。'+summary);
   }finally{this.view.canvas.style.pointerEvents='';this.job=false;}return;
  }
  if(a==='copy'&&o){this.check();this.add({...clone(o),id:id(),name:o.name+' 副本',pos:[o.pos[0]+.55,o.pos[1],o.pos[2]+.2]});return;}
  if(a==='delete'&&o){this.check();this.s.objects=this.s.objects.filter(n=>n.id!==o.id);this.s.selected=this.s.objects[0]?.id||null;this.view.sync(this.s.objects);this.view.select(this.s.selected);this.left();this.right();this.mark();}
  if(a==='preset'){
   const key=this.$('#sdd-preset').value;this.check();this.s=initial(key);this.preset=key;this.s.selected=this.s.objects[0]?.id||null;this.replaceScene();this.mark();this.say('已套用布景，可撤销。');
  }
  if(a==='use-card'){
   const cid=this.$('#sdd-card')?.value,card=(this.ctx.getNodes?.()||this.ctx.nodes||[]).find(n=>n.id===cid)?.directorCharacter;if(card){this.check();const n=object(card.model,{...clone(card),id:id(),pos:[.3,0,0]});this.add(n);}return;
  }
  if(a==='focus'||a==='face'){if(o){this.view.setMode('orbit');this.view.focus(o,a==='face');if(this.tab==='camera')this.right();}else this.say('先选择一个对象。');}
  if(a==='grid'||a==='thirds'){this.s[a]=!this.s[a];this.view.setGrid(this.s.grid);this.mark();}
  if(a==='apply-light'){this.lightChoice=this.$('#sdd-light').value;this.check();this.s.light=clone(lightPresets[this.lightChoice]);this.view.setLight(this.s.light);this.right();this.mark();}
  if(a==='store'){this.check();const c={...clone(this.s.camera),id:id(),name:this.$('#sdd-camname').value.trim()||('机位 '+(this.s.cameras.length+1))};this.s.cameras.push(c);this.s.cameraId=c.id;this.mark();this.right();}
  if(a==='drop-camera'){
   const active=this.s.cameraId;if(!this.s.cameras.some(c=>c.id===active)){this.say('请先点选要移除的机位。');return;}this.check();this.s.cameras=this.s.cameras.filter(c=>c.id!==active);this.s.cameraId=null;this.mark();this.right();
  }
  if(a==='clear-route'){this.check();this.s.route=[];this.s.routeTarget=null;this.view.showRoute([]);this.mark();this.right();}
  if(a==='shot'||a==='character'||a==='record'||a==='play'){
   if(a==='character'&&(!o||!defs.get(o.model)?.actor))return;
   this.job=true;const v=this.view;this.say(a==='record'?'正在录制预演，请保持窗口可见。':a==='play'?'正在预演…':'正在出图…');
   try{
    if(a==='play'){await v.play();this.say('预演结束。');}
    if(a==='record'){const b=await v.play(true);await this.output('video','导演台 · 运镜预演',b);}
    if(a==='shot'){const plan=v.top,b=await v.capture(this.s.size,plan);await this.output('image',plan?'导演台 · 俯视调度图':(this.s.cameras.find(c=>c.id===this.s.cameraId)?.name||'导演台')+' · 取景',b,{directorCamera:clone(this.s.camera)});}
    if(a==='character'){
     const c=v.cameraData(),visibility=[];let b;
     try{for(const [id,g] of v.map){visibility.push([g,g.visible]);g.visible=id===o.id;}
      const yaw=o.rot[1]*Math.PI/180,target=[o.pos[0],o.pos[1]+1.25*o.scale,o.pos[2]],dist=1.97*o.scale;
      v.setCamera(camera([target[0]-Math.sin(yaw)*dist,target[1]+.12*o.scale,target[2]-Math.cos(yaw)*dist],target,39));b=await v.capture([768,1024]);
     }finally{for(const [g,show] of visibility)g.visible=show;v.setCamera(c);}
     const template=clone(o);delete template.id;template.pos=[0,0,0];await this.output('image',o.name+' · 角色卡',b,{directorCharacter:template});this.left();
    }
    await this.flush();
   }finally{this.job=false;v.select(this.s.selected);this.refresh();}
  }
  this.refresh();
 }
 async close(){if(this.job){this.view?.stop();this.say('当前操作结束后可保存并关闭。');return;}await this.flush();if(this.el.open)this.el.close();this.resolve?.();}
 dispose(){clearTimeout(this.timer);this.controller?.abort();this.resizeObs?.disconnect();this.view?.dispose();rig.clear();this.el?.remove();this.styles?.remove();}
}

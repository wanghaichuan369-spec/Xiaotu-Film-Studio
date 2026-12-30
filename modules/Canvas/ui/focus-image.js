'use strict';
window.StudioFocus=(()=>{
 const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
 const copy=v=>JSON.parse(JSON.stringify(v));
 const uid=()=>crypto.randomUUID();
 const limitPixels=12000000,limitSide=8192;
 const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c;};
 const blank=()=>({version:1,width:1280,height:720,fill:'transparent',background:'#242723',layers:[],mask:[],maskBase:'black',maskSourceIds:[],brush:44,prompt:'',active:null});
 const toolNames={move:'移动图层',erase:'透明擦除',repair:'恢复擦除',mask:'绘制选区',unmask:'减去选区',key:'取样抠图',light:'定位灯光'};
 const desc={move:'拖动选中图层改变位置，按住空格拖动查看画布。',erase:'在图层上涂抹，导出的 PNG 将保留透明区域。',repair:'涂过的区域会恢复图层原有像素。',mask:'绿色覆盖为已选区域，导出蒙版时显示为白色。',unmask:'从当前选区减去涂抹区域。',key:'点击图中的背景颜色，右侧可调整容差和范围。',light:'点击图层设置局部光源中心。'};
 function label(text,field){const l=document.createElement('label');const s=document.createElement('span');s.textContent=text;l.append(s,field);return l;}
 function button(text,act){const b=document.createElement('button');b.type='button';b.textContent=text;b.dataset.f=act;return b;}
 function field(id,type,value,min,max,step){const i=document.createElement('input');i.id='sif-'+id;i.type=type;i.value=value;if(min!=null)i.min=min;if(max!=null)i.max=max;if(step)i.step=step;return i;}
 function select(id,opts){const s=document.createElement('select');s.id='sif-'+id;for(const [v,text] of opts){const o=document.createElement('option');o.value=v;o.textContent=text;s.append(o);}return s;}
 function row(...children){const n=document.createElement('div');n.className='sif-line';n.append(...children);return n;}
 function fields(...children){const n=document.createElement('div');n.className='sif-fields';n.append(...children);return n;}
 function section(text,open=false){const d=document.createElement('details');d.open=open;const s=document.createElement('summary');s.textContent=text;d.append(s);return d;}
 function sizeFit(w,h,max){const k=Math.min(1,limitSide/Math.max(w,h),Math.sqrt(max/(w*h)));return [Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k))];}
 function strokePath(ctx,stroke,w,h){
  const pts=stroke.pts;if(!pts?.length)return;
  ctx.lineCap='round';ctx.lineJoin='round';ctx.lineWidth=Math.max(.5,stroke.r*w*2);
  ctx.beginPath();ctx.moveTo(pts[0][0]*w,pts[0][1]*h);
  if(pts.length===1){ctx.beginPath();ctx.arc(pts[0][0]*w,pts[0][1]*h,ctx.lineWidth/2,0,2*Math.PI);ctx.fill();}
  else{for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i][0]*w,pts[i][1]*h);ctx.stroke();}
 }
 function pushHistory(stack,value){
  const json=JSON.stringify(value);stack.push({json,bytes:json.length*2});let bytes=0;
  for(let i=stack.length-1;i>=0;i--){bytes+=stack[i].bytes;if((bytes>6*1024*1024||stack.length-i>28)&&i<stack.length-1){stack.splice(0,i+1);break;}}
 }
 function layerDims(l){return [l.w,l.w*l.ih/l.iw];}
 function pointInLayer(p,l){const t=-l.angle*Math.PI/180,c=Math.cos(t),s=Math.sin(t),dx=p.x-l.x,dy=p.y-l.y,[w,h]=layerDims(l);return [(c*dx-s*dy)/w+.5,(s*dx+c*dy)/h+.5];}
 function alphaMask(c,l){
  if(!l.strokes.length)return;
  const mask=canvas(c.width,c.height),g=mask.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,mask.width,mask.height);g.strokeStyle=g.fillStyle='#fff';
  for(const stroke of l.strokes){g.globalCompositeOperation=stroke.remove?'destination-out':'source-over';strokePath(g,stroke,mask.width,mask.height);}
  const dest=c.getContext('2d');dest.save();dest.globalCompositeOperation='destination-in';dest.drawImage(mask,0,0);dest.restore();mask.width=mask.height=1;
 }
 function removeColor(data,w,h,key){
  const p=data.data,sx=clamp(Math.round(key.x*(w-1)),0,w-1),sy=clamp(Math.round(key.y*(h-1)),0,h-1);
  const base=(sy*w+sx)*4,r=p[base],g=p[base+1],b=p[base+2],dist=(key.tolerance||0)*4.415;
  const match=(i)=>{const j=i*4,dr=p[j]-r,dg=p[j+1]-g,db=p[j+2]-b;return dr*dr+dg*dg+db*db<=dist*dist;};
  if(key.scope==='all'){for(let i=0;i<w*h;i++)if(match(i))p[i*4+3]=0;return;}
  const queue=new Int32Array(w*h),seen=new Uint8Array(w*h);let head=0,tail=0;
  const visit=i=>{if(!seen[i]){seen[i]=1;if(match(i)){queue[tail++]=i;p[i*4+3]=0;}}};
  visit(sy*w+sx);
  while(head<tail){const i=queue[head++],x=i%w;if(x>0)visit(i-1);if(x<w-1)visit(i+1);if(i>=w)visit(i-w);if(i+w<w*h)visit(i+w);}
 }
 function adjustPixels(data,l){
  const bytes=data.data,b=l.brightness/100,contrast=l.contrast/100,s=l.saturation/100,warm=l.warm;
  for(let i=0;i<bytes.length;i+=4){let r=bytes[i],g=bytes[i+1],bl=bytes[i+2],gray=.2126*r+.7152*g+.0722*bl;
   bytes[i]=((gray+(r-gray)*s-127.5)*contrast+127.5)*b+warm*.4;
   bytes[i+1]=((gray+(g-gray)*s-127.5)*contrast+127.5)*b;
   bytes[i+2]=((gray+(bl-gray)*s-127.5)*contrast+127.5)*b-warm*.4;
  }
 }
 function makeRaster(l,img,w,h){
  const c=canvas(w,h),g=c.getContext('2d',{willReadFrequently:!!l.key});g.drawImage(img,0,0,c.width,c.height);
  const adjust=l.brightness!==100||l.contrast!==100||l.saturation!==100||l.warm!==0;
  if(l.key||adjust){const pix=g.getImageData(0,0,c.width,c.height);if(l.key)removeColor(pix,c.width,c.height,l.key);if(adjust)adjustPixels(pix,l);g.putImageData(pix,0,0);}
  if(l.light.power){const {x,y,power,color,radius}=l.light,gx=x*c.width,gy=y*c.height,rad=Math.max(c.width,c.height)*radius/100;
   const grad=g.createRadialGradient(gx,gy,0,gx,gy,Math.max(1,rad));grad.addColorStop(0,color);grad.addColorStop(1,color+'00');
   g.save();g.globalCompositeOperation='source-atop';g.globalAlpha=power/100;g.fillStyle=grad;g.fillRect(0,0,c.width,c.height);g.restore();
  }alphaMask(c,l);return c;
 }
 class Editor{
  constructor(ctx){
   this.ctx=ctx;this.entry=ctx.options||{};this.bound=this.entry.sourceNodeId?(ctx.getNodes?.()||ctx.nodes||[]).find(n=>n.id===this.entry.sourceNodeId):null;
   if(this.entry.sourceNodeId&&!this.bound)throw Error('源图片节点已移除。');
   this.stateKey=this.entry.mode==='element'?'imageElementState':'imageFocusState';
   this.sourceAssetId=this.bound?ctx.assetOf(this.bound)?.id:null;
   if(this.bound&&!this.sourceAssetId)throw Error('源图片还没有可编辑的素材。');
   const saved=this.bound?.[this.stateKey],data=this.bound?(!this.entry.replaceElements&&saved?.sourceAssetId===this.sourceAssetId?saved.document:{}):(ctx.getState?.()||ctx.state||{});this.s=data.version===1&&Array.isArray(data.layers)?copy(data):blank();this.initial=!data.version&&this.s.layers.length===0;
   this.assets=new Map();this.images=new Map();this.cache=new Map();this.undo=[];this.redo=[];this.mode='move';this.zoom=1;this.pan={x:0,y:0};this.showMask=true;this.loading=false;this.closed=false;this.busy=false;this.dirty=false;this.raf=0;this.keys={};this.abort=new AbortController();
  }
  n(id){return this.d.querySelector('#sif-'+id);}
  b(key){return this.d.querySelector('[data-f="'+key+'"]');}
  get layer(){return this.s.layers.find(l=>l.id===this.s.active);}
  say(text,error=false){this.msg.textContent=text;this.msg.classList.toggle('error',error);}
  remember(){pushHistory(this.undo,this.s);this.redo=[];}
  changed(){this.dirty=true;clearTimeout(this.saveTimer);this.saveTimer=setTimeout(()=>this.persist().catch(e=>this.say(e.message,true)),400);this.render();this.refreshButtons();}
  async persist(){clearTimeout(this.saveTimer);if(this.dirty){if(this.bound){
    const current=(this.ctx.getNodes?.()||this.ctx.nodes||[]).find(n=>n.id===this.bound.id);
    if(!current||this.ctx.assetOf(current)?.id!==this.sourceAssetId)throw Error('源图片已变化，编辑状态无法写回。');
    await this.ctx.updateNode(this.bound.id,{[this.stateKey]:{sourceAssetId:this.sourceAssetId,document:copy(this.s)}});
   }else await this.ctx.saveState(copy(this.s));this.dirty=false;}await this.ctx.flush();}
  async open(){
   this.d=document.createElement('dialog');this.d.className='sif';this.d.setAttribute('aria-label','焦点编辑');this.d.innerHTML='<header><h2>焦点编辑</h2><small></small></header><div class="sif-main"><section class="sif-stage"><div class="sif-toolbar"></div><div class="sif-workarea"><div class="sif-board"><canvas></canvas></div><p class="sif-empty">从画布选图，或导入一张本地图片开始。</p></div><div class="sif-bar"><small></small><div></div></div></section><aside class="sif-rail"></aside></div><footer><span class="sif-status" role="status"></span></footer>';
   const one=q=>this.d.querySelector(q);one('header small').textContent=this.ctx.projectName;one('header').append(button('撤销','undo'),button('重做','redo'),button('完成','close'));
   this.area=one('.sif-workarea');this.board=one('.sif-board');this.surface=one('.sif-board canvas');this.rail=one('aside');this.msg=one('[role=status]');this.dim=one('.sif-bar small');
   this.tools=one('.sif-toolbar');for(const [v,t] of Object.entries(toolNames))this.tools.append(button(t,'tool-'+v));
   one('.sif-bar div').append(button('−','zoomOut'),button('适应窗口','fit'),button('＋','zoomIn'));
   const foot=one('footer');foot.append(button('蒙版回画布','saveMask'),button('合成图回画布','export'));this.b('export').className='primary';
   this.drawRail();document.body.append(this.d);this.d.showModal();this.d.addEventListener('cancel',e=>{e.preventDefault();this.action('close');});
   this.d.addEventListener('click',e=>{const act=e.target.closest('[data-f]');if(act)this.action(act.dataset.f);});
   this.d.addEventListener('change',e=>this.onChange(e.target));
   this.d.addEventListener('input',e=>{if(e.target.id==='sif-prompt'){this.s.prompt=e.target.value;this.changed();}});
   this.d.addEventListener('keydown',e=>{e.stopPropagation();if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName))return;if(e.code==='Space'){e.preventDefault();this.keys.space=true;}
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();this.action(e.shiftKey?'redo':'undo');}});
   this.d.addEventListener('keyup',e=>{e.stopPropagation();if(e.code==='Space')this.keys.space=false;});
   window.addEventListener('blur',()=>{this.keys={};},{signal:this.abort.signal});
   this.surface.addEventListener('pointerdown',e=>this.down(e));this.surface.addEventListener('pointermove',e=>this.move(e));
   for(const ev of ['pointerup','pointercancel','lostpointercapture'])this.surface.addEventListener(ev,e=>this.up(e));
   this.area.addEventListener('wheel',e=>{e.preventDefault();this.zoomAt(this.zoom*Math.exp(-e.deltaY*.0018),e.clientX,e.clientY);},{passive:false});
   this.area.addEventListener('dragover',e=>e.preventDefault());this.area.addEventListener('drop',e=>{e.preventDefault();if(e.dataTransfer.files.length)this.useFiles([...e.dataTransfer.files]);});
   this.observer=new ResizeObserver(()=>{this.layout();this.render();});this.observer.observe(this.area);
   this.refresh();this.layout();this.render();
   this.loading=true;this.refreshButtons();
   try{
    await this.ensureImages();
    if(this.initial){
     const parts=this.entry.parts;
     if(this.entry.mode==='element'&&Array.isArray(parts)&&parts.length){
      const [dw,dh]=sizeFit(this.entry.width,this.entry.height,limitPixels),ratio=dw/this.entry.width;
      this.initial=false;this.s.width=dw;this.s.height=dh;
      for(const part of parts){const l=await this.addAsset(part.asset,part.name,this.bound.id);l.x=(part.x+part.width/2)*ratio;l.y=(part.y+part.height/2)*ratio;l.w=part.width*ratio;}this.changed();
     }else{
      const ids=new Set(this.bound?[this.bound.id]:(this.ctx.selectedIds||[]));const picked=this.sources().filter(x=>ids.has(x.nodeId));for(const source of picked)await this.addAsset(source.asset,source.name,source.nodeId);
     }
    }
   }catch(e){this.say(e.message,true);}finally{this.loading=false;this.refresh();this.render();}
   this.enterMode();
   return new Promise(resolve=>{this.done=resolve;});
  }
  enterMode(){
   if(!this.bound)return;const mode=this.entry.mode||'focus',defs={focus:['焦点编辑','move','图层变换'],element:['元素编辑','move','图层变换'],outpaint:['扩图','move','画布与扩边'],inpaint:['局部重绘','mask','AI 局部重绘与扩图'],erase:['擦除','erase','笔刷与蒙版'],light:['打光','light','色彩与灯光']};
   const [title,tool,sec]=defs[mode]||defs.focus;this.d.querySelector('h2').textContent=title;this.d.setAttribute('aria-label',title);this.d.querySelector('header small').textContent=this.bound.title||this.ctx.projectName;
   this.mode=tool;this.showMask=mode==='inpaint'||mode==='outpaint';for(const d of this.rail.querySelectorAll('details'))d.open=d.querySelector('summary').textContent===sec||(mode==='outpaint'&&d.querySelector('summary').textContent==='AI 局部重绘与扩图');
   if(mode==='outpaint'){const w=Math.round(this.s.width*1.25),h=Math.round(this.s.height*1.25);const [a,b]=sizeFit(w,h,limitPixels);this.n('width').value=Math.max(a,this.s.width);this.n('height').value=Math.max(b,this.s.height);this.say('设置新的画布尺寸并应用，填写外扩内容后建立扩图任务。');}
   else this.say(mode==='element'?'选择独立元素后拖动，右侧可以改变大小、角度和层序。':desc[tool]);this.refreshButtons();this.layout();this.render();
  }
  drawRail(){
   const addSec=document.createElement('section');const heading=document.createElement('h3');heading.textContent='图层';addSec.append(heading);
   this.source=select('source',[]);this.source.className='sif-wide';addSec.append(this.source,row(button('添加画布图片','add'),button('导入本地图片','file')));
   this.files=field('files','file','');this.files.accept='image/*';this.files.multiple=true;this.files.hidden=true;addSec.append(this.files);this.list=document.createElement('div');this.list.className='sif-layerlist';addSec.append(this.list,row(button('上移','up'),button('下移','down'),button('复制','dupe'),button('移除','remove')));
   const tr=section('图层变换',true);tr.append(fields(label('中心 X',field('x','number',0,-65536,65536)),label('中心 Y',field('y','number',0,-65536,65536)),label('图层宽度（px）',field('w','number',1,1,65536)),label('旋转角度',field('angle','number',0,-360,360,.1)),label('不透明度（%）',field('opacity','number',100,0,100)),label('混合模式',select('blend',[['source-over','正常'],['multiply','正片叠底'],['screen','滤色'],['overlay','叠加'],['lighten','变亮'],['darken','变暗']]))));
   const brush=section('笔刷与蒙版',true);brush.append(fields(label('笔刷直径（px）',field('brush','number',44,1,4096)),label('色域容差（%）',field('tolerance','number',12,0,100)),label('抠图取样范围',select('scope',[['connected','连通背景'],['all','所有同色像素']]))));
   brush.append(row(button('查看选区','overlay'),button('清空选区','clearMask'),button('选择透明空白','selectEmpty'),button('还原取样抠图','resetKey'),button('智能主体抠图','foreground')));
   const tone=section('色彩与灯光');tone.append(fields(...[['brightness','亮度（%）',0,250,100],['contrast','对比（%）',0,250,100],['saturation','饱和度（%）',0,250,100],['warm','色温偏移',-100,100,0],['power','局部光强（%）',0,100,0],['radius','光照半径（%）',1,200,65]].map(([id,t,min,max,v])=>label(t,field(id,'number',v,min,max))),label('灯光颜色',field('color','color','#ffdbac'))));tone.append(row(button('一键增强','enhance'),button('归零调色','neutral')));
   const board=section('画布与扩边');board.append(fields(label('画布宽（px）',field('width','number',1280,1,limitSide)),label('画布高（px）',field('height','number',720,1,limitSide)),label('新增区域对齐',select('anchor',[['center','居中'],['nw','左上'],['ne','右上'],['sw','左下'],['se','右下']])),label('底色',select('fill',[['transparent','透明'],['solid','填充颜色']])),label('填充颜色',field('background','color','#242723'))));board.append(row(button('应用画布尺寸','resize')));
   const ai=section('AI 局部重绘与扩图');this.prompt=document.createElement('textarea');this.prompt.id='sif-prompt';this.prompt.rows=3;this.prompt.placeholder='描述选区需要出现的内容';ai.append(label('生成要求',this.prompt),row(button('建立重绘任务','draft'),button('建立扩图任务','outpaint')));
   const note=document.createElement('p');note.className='sif-note';note.textContent='任务将引用合成图与黑白蒙版。建好后可在画布选择模型并确认生成。仅支持蒙版的模型可精确限定区域。';ai.append(note);
   this.rail.append(addSec,tr,brush,tone,board,ai);
  }
  sources(){return (this.ctx.getNodes?.()||this.ctx.nodes||[]).map(n=>({nodeId:n.id,name:n.title,asset:this.ctx.assetOf(n)})).filter(x=>x.asset?.id&&String(x.asset.type||'').startsWith('image/'));}
  async image(a){if(!a?.id)throw Error('图层缺少素材。');const known=this.images.get(a.id);if(known)return known;
   const pending=(async()=>{const img=new Image();img.src='/api/assets/'+encodeURIComponent(a.id)+'/content';await img.decode();return img;})();
   this.images.set(a.id,pending);try{const ready=await pending;this.images.set(a.id,ready);return ready;}catch{this.images.delete(a.id);throw Error('图片无法解码或素材已移除：'+(a.name||a.id));}}
  async ensureImages(){const results=await Promise.allSettled([...this.s.layers.map(l=>l.asset),...(this.s.maskBase?.asset?[this.s.maskBase.asset]:[])].map(a=>this.image(a)));const failed=results.find(x=>x.status==='rejected');if(failed)this.say(failed.reason.message,true);}
  async addAsset(a,name,nodeId){
   const img=await this.image(a);const first=this.s.layers.length===0&&this.initial;
   if(first){[this.s.width,this.s.height]=sizeFit(img.naturalWidth,img.naturalHeight,limitPixels);this.initial=false;}
   const w=Math.min(this.s.width,img.naturalWidth,this.s.height*img.naturalWidth/img.naturalHeight);
   const l={id:uid(),assetId:a.id,asset:a,nodeId:nodeId||null,name:name||a.name,iw:img.naturalWidth,ih:img.naturalHeight,x:this.s.width/2,y:this.s.height/2,w,angle:0,opacity:100,blend:'source-over',visible:true,strokes:[],key:null,brightness:100,contrast:100,saturation:100,warm:0,light:{x:.5,y:.4,power:0,radius:65,color:'#ffdbac'}};
   this.s.layers.push(l);this.s.active=l.id;this.changed();this.refresh();return l;
  }
  async useFiles(files){if(this.busy||this.loading)return;this.busy=true;this.refreshButtons();try{this.remember();for(const f of files){if(!f.type.startsWith('image/'))throw Error('请选择图片文件。');const a=await this.ctx.api('/api/assets?name='+encodeURIComponent(f.name),'POST',f,true);await this.addAsset(a,f.name,null);}this.say('图片已加入图层。');}catch(e){this.say(e.message,true);}finally{this.busy=false;this.refreshButtons();this.files.value='';}}
  refresh(){
   const old=this.source.value;this.source.replaceChildren();for(const a of this.sources()){const o=document.createElement('option');o.value=a.nodeId;o.textContent=a.name||a.asset.name;this.source.append(o);}if([...this.source.options].some(o=>o.value===old))this.source.value=old;
   this.list.replaceChildren();for(const l of [...this.s.layers].reverse()){const r=document.createElement('div');r.className='sif-row';const select=button(l.name,'choose-'+l.id);select.setAttribute('aria-pressed',l.id===this.s.active);const eye=button(l.visible?'可见':'隐藏','visible-'+l.id);eye.setAttribute('aria-label',(l.visible?'隐藏':'显示')+' '+l.name);r.append(select,eye);this.list.append(r);}
   this.n('width').value=this.s.width;this.n('height').value=this.s.height;this.n('fill').value=this.s.fill;this.n('background').value=this.s.background;this.n('brush').value=this.s.brush;this.prompt.value=this.s.prompt||'';
   const l=this.layer;if(l){for(const k of ['x','y','w','angle','opacity','brightness','contrast','saturation','warm'])this.n(k).value=Math.round(l[k]*100)/100;this.n('blend').value=l.blend;for(const k of ['power','radius','color'])this.n(k).value=l.light[k];if(l.key){this.n('tolerance').value=l.key.tolerance;this.n('scope').value=l.key.scope;}}
   this.d.querySelector('.sif-empty').hidden=this.s.layers.length>0;this.refreshButtons();this.layout();this.render();
  }
  refreshButtons(){if(!this.d)return;const l=this.layer;const valid=!!l,busy=this.busy||this.loading;for(const b of this.d.querySelectorAll('button'))b.disabled=busy;
   this.b('undo').disabled=busy||!this.undo.length;this.b('redo').disabled=busy||!this.redo.length;
   this.b('add').disabled=busy||!this.source?.options.length;for(const k of ['up','down','dupe','remove','enhance','neutral','foreground','resetKey'])this.b(k).disabled=busy||!valid;
   for(const k of ['export','saveMask','draft','outpaint','selectEmpty'])this.b(k).disabled=busy||!this.s.layers.length;
   for(const k of Object.keys(toolNames))this.b('tool-'+k).setAttribute('aria-pressed',k===this.mode);this.b('overlay').setAttribute('aria-pressed',String(this.showMask));}
  layout(){if(!this.area?.clientWidth)return;const aw=this.area.clientWidth,ah=this.area.clientHeight;this.fit=Math.max(.001,Math.min(Math.max(1,aw-34)/this.s.width,Math.max(1,ah-34)/this.s.height));const w=Math.max(1,this.s.width*this.fit*this.zoom),h=Math.max(1,this.s.height*this.fit*this.zoom);
   this.board.style.width=w+'px';this.board.style.height=h+'px';this.board.style.position='absolute';this.board.style.left=(aw-w)/2+this.pan.x+'px';this.board.style.top=(ah-h)/2+this.pan.y+'px';
   this.dim.textContent=this.s.width+' × '+this.s.height+' px  ·  '+Math.round(this.fit*this.zoom*100)+'%';this.surface.style.cursor=this.mode==='move'?'grab':'crosshair';
  }
  zoomAt(value,cx,cy){const prev=this.zoom;this.zoom=clamp(value,.22,8);const r=this.area.getBoundingClientRect(),dx=(cx??r.left+r.width/2)-r.left-r.width/2,dy=(cy??r.top+r.height/2)-r.top-r.height/2;this.pan.x=dx-(dx-this.pan.x)*this.zoom/prev;this.pan.y=dy-(dy-this.pan.y)*this.zoom/prev;this.layout();this.render();}
  raster(l,img,scale,preview){
   const [w,h]=layerDims(l);let [pw,ph]=sizeFit(Math.max(1,Math.min(img.naturalWidth,w*scale)),Math.max(1,Math.min(img.naturalHeight,h*scale)),preview?2300000:limitPixels);
   const special=l.key||l.strokes.length||l.light.power||l.brightness!==100||l.contrast!==100||l.saturation!==100||l.warm;
   if(!special)return img;
   const old=this.cache.get(l.id),sig=[pw,ph,l.brightness,l.contrast,l.saturation,l.warm,JSON.stringify(l.key),JSON.stringify(l.light),l.strokes.length,l.strokes.at(-1)?.pts.length||0,l.assetId].join('/');
   if(preview&&old?.sig===sig){this.cache.delete(l.id);this.cache.set(l.id,old);return old.im;}
   const im=makeRaster(l,img,pw,ph);if(preview){if(old){old.im.width=old.im.height=1;this.cache.delete(l.id);}this.cache.set(l.id,{sig,im});
    let total=0;for(const [id,entry] of [...this.cache].reverse()){total+=entry.im.width*entry.im.height;if(total>6000000&&id!==l.id){entry.im.width=entry.im.height=1;this.cache.delete(id);}}
   }return im;
  }
  drawLayers(g,w,h,{base=true,preview=false,only=null}={}){
   const s=this.s,sx=w/s.width,sy=h/s.height;g.clearRect(0,0,w,h);if(base&&s.fill==='solid'){g.fillStyle=s.background;g.fillRect(0,0,w,h);}
   for(const l of s.layers){if(!l.visible||only&&l.id!==only)continue;const im=this.images.get(l.assetId);if(!(im instanceof HTMLImageElement)){if(!preview)throw Error('请先补齐无法读取的图层：'+l.name);continue;}
    const [lw,lh]=layerDims(l),bitmap=this.raster(l,im,Math.max(sx,sy),preview);g.save();g.scale(sx,sy);g.translate(l.x,l.y);g.rotate(l.angle*Math.PI/180);g.globalAlpha=l.opacity/100;g.globalCompositeOperation=l.blend;g.drawImage(bitmap,-lw/2,-lh/2,lw,lh);g.restore();
    if(!preview&&bitmap!==im)bitmap.width=bitmap.height=1;
   }
  }
  drawMask(g,w,h,empty=false,includeSelection=true){
   g.fillStyle='#000';g.fillRect(0,0,w,h);
   const m=this.s.maskBase;
   if(includeSelection&&typeof m==='object'&&m?.assetId){const im=this.images.get(m.assetId);if(im instanceof HTMLImageElement){g.drawImage(im,m.x*w/this.s.width,m.y*h/this.s.height,m.w*w/this.s.width,m.h*h/this.s.height);}}
   if(empty){const cc=canvas(w,h),h2=cc.getContext('2d');this.drawLayers(h2,w,h,{base:false,preview:false});h2.globalCompositeOperation='source-in';h2.fillStyle='#000';h2.fillRect(0,0,w,h);h2.globalCompositeOperation='destination-over';h2.fillStyle='#fff';h2.fillRect(0,0,w,h);g.save();g.globalCompositeOperation='lighten';g.drawImage(cc,0,0);g.restore();cc.width=cc.height=1;}
   if(includeSelection)for(const line of this.s.mask){g.strokeStyle=g.fillStyle=line.remove?'#000':'#fff';strokePath(g,line,w,h);}
  }
  render(){if(!this.d?.open||this.raf)return;this.raf=requestAnimationFrame(()=>{this.raf=0;if(this.closed)return;try{
   const max=1400,r=this.board.getBoundingClientRect();const k=Math.min(devicePixelRatio||1,max/Math.max(1,r.width,r.height));
   const w=Math.max(1,Math.round(r.width*k)),h=Math.max(1,Math.round(r.height*k));if(this.surface.width!==w)this.surface.width=w;if(this.surface.height!==h)this.surface.height=h;
   const g=this.surface.getContext('2d');this.drawLayers(g,w,h,{preview:true});
   if(this.showMask&&(this.s.mask.length||typeof this.s.maskBase==='object')){const c=canvas(w,h),cg=c.getContext('2d',{willReadFrequently:true});this.drawMask(cg,w,h);const pix=cg.getImageData(0,0,w,h);for(let i=0;i<pix.data.length;i+=4){const a=pix.data[i];pix.data[i]=122;pix.data[i+1]=249;pix.data[i+2]=121;pix.data[i+3]=a*.44;}cg.putImageData(pix,0,0);g.drawImage(c,0,0);c.width=c.height=1;}
   const l=this.layer;if(l?.visible&&this.mode==='move'){const [lw,lh]=layerDims(l);g.save();g.scale(w/this.s.width,h/this.s.height);g.translate(l.x,l.y);g.rotate(l.angle*Math.PI/180);g.strokeStyle='#b7df9a';g.lineWidth=Math.max(.45,this.s.width/w);g.setLineDash([5*this.s.width/w,4*this.s.width/w]);g.strokeRect(-lw/2,-lh/2,lw,lh);g.restore();}
  }catch(e){this.say(e.message,true);}});}
  coords(e){const r=this.surface.getBoundingClientRect();return {x:(e.clientX-r.left)/r.width*this.s.width,y:(e.clientY-r.top)/r.height*this.s.height};}
  down(e){
   if(this.busy||this.loading||this.drag||!this.s.layers.length)return;if(e.button!==0&&e.button!==1)return;e.preventDefault();
   this.surface.setPointerCapture(e.pointerId);const p=this.coords(e),l=this.layer;
   if(this.keys.space||e.button===1){this.drag={kind:'pan',id:e.pointerId,x:e.clientX,y:e.clientY,old:{...this.pan}};return;}
   if(this.mode==='move'){let hit=l;if(!l?.visible||!pointInLayer(p,l).every(t=>t>=0&&t<=1))hit=[...this.s.layers].reverse().find(x=>x.visible&&pointInLayer(p,x).every(t=>t>=0&&t<=1));
    if(!hit)return;if(hit.id!==this.s.active){this.s.active=hit.id;this.refresh();this.changed();}this.drag={kind:'move',id:e.pointerId,start:p,x:hit.x,y:hit.y,l:hit,moved:false};return;}
   if(['mask','unmask'].includes(this.mode)){this.remember();const line={r:this.s.brush/(2*this.s.width),remove:this.mode==='unmask',pts:[[p.x/this.s.width,p.y/this.s.height]]};this.s.mask.push(line);this.drag={kind:'mask',id:e.pointerId,line};this.showMask=true;this.changed();return;}
   if(!l?.visible){this.say('请先选择一个可见图层。',true);return;}const uv=pointInLayer(p,l);if(!uv.every(v=>v>=0&&v<=1)){this.say('请在选中图层内取样或绘制。',true);return;}
   this.remember();if(this.mode==='key'){l.key={x:uv[0],y:uv[1],tolerance:Number(this.n('tolerance').value),scope:this.n('scope').value};this.say('已按背景取样抠图，可调整容差或还原。');}
   if(this.mode==='light'){l.light.x=uv[0];l.light.y=uv[1];if(!l.light.power)l.light.power=45;this.n('power').value=l.light.power;this.say('局部光源中心已移动。');}
   if(['erase','repair'].includes(this.mode)){const line={r:this.s.brush/(2*l.w),remove:this.mode==='erase',pts:[uv]};l.strokes.push(line);this.drag={kind:'stroke',id:e.pointerId,line,l};}
   this.changed();
  }
  move(e){const d=this.drag;if(!d||d.id!==e.pointerId)return;
   if(d.kind==='pan'){this.pan.x=d.old.x+e.clientX-d.x;this.pan.y=d.old.y+e.clientY-d.y;this.layout();this.render();return;}
   const p=this.coords(e);
   if(d.kind==='move'){if(!d.moved){const r=this.surface.getBoundingClientRect();if(Math.hypot(p.x-d.start.x,p.y-d.start.y)*r.width/this.s.width<1.5)return;this.remember();d.moved=true;}
    d.l.x=Math.round((d.x+p.x-d.start.x)*10)/10;d.l.y=Math.round((d.y+p.y-d.start.y)*10)/10;this.n('x').value=d.l.x;this.n('y').value=d.l.y;}
   else{const uv=d.kind==='mask'?[p.x/this.s.width,p.y/this.s.height]:pointInLayer(p,d.l);const prev=d.line.pts.at(-1),w=d.kind==='mask'?this.s.width:d.l.w;if(!prev||Math.hypot(uv[0]-prev[0],uv[1]-prev[1])*w>Math.max(.35,this.s.brush*.045))d.line.pts.push(uv.map(v=>Math.round(v*100000)/100000));}
   this.changed();
  }
  up(e){if(!this.drag||this.drag.id!==e.pointerId)return;this.drag=null;if(this.surface.hasPointerCapture(e.pointerId))this.surface.releasePointerCapture(e.pointerId);}
  invalidate(){for(const x of this.cache.values())x.im.width=x.im.height=1;this.cache.clear();}
  dropUnused(){const ids=new Set(this.s.layers.map(l=>l.assetId));if(this.s.maskBase?.assetId)ids.add(this.s.maskBase.assetId);for(const id of this.images.keys())if(!ids.has(id))this.images.delete(id);}
  onChange(el){
   const k=(el.id||'').replace('sif-','');if(k==='files'){this.useFiles([...el.files]);return;}if(this.busy||this.loading)return;const l=this.layer,v=el.value;
   if(['width','height','anchor','source','prompt'].includes(k))return;
   if(k==='brush'){this.remember();this.s.brush=clamp(Number(v)||1,1,4096);}
   else if(k==='fill'||k==='background'){this.remember();this.s[k]=v;}
   else if(l){if(k==='tolerance'||k==='scope'){if(!l.key)return;this.remember();l.key[k]=k==='scope'?v:clamp(Number(v),0,100);}
    else if(k==='blend'){this.remember();l.blend=v;}
    else if(['color','power','radius'].includes(k)){this.remember();l.light[k]=k==='color'?v:clamp(Number(v),Number(el.min),Number(el.max));}
    else if(['x','y','w','angle','opacity','brightness','contrast','saturation','warm'].includes(k)){if(!v||!Number.isFinite(Number(v)))return;this.remember();l[k]=clamp(Number(v),Number(el.min),Number(el.max));}else return;
   }else return;this.changed();this.refresh();
  }
  async restore(s){this.s=copy(s);this.invalidate();this.dropUnused();await this.ensureImages();if(this.s.maskBase?.asset)await this.image(this.s.maskBase.asset);this.changed();this.refresh();}
  resize(){
   const w=Math.round(Number(this.n('width').value)),h=Math.round(Number(this.n('height').value));if(w<1||h<1||!Number.isFinite(w*h)||w>limitSide||h>limitSide||w*h>limitPixels)throw Error('画布最长边为8192像素，总面积最多1200万像素。');
   if(w===this.s.width&&h===this.s.height)return;const oldW=this.s.width,oldH=this.s.height,anc=this.n('anchor').value;
   const dx=anc==='center'?(w-oldW)/2:anc.endsWith('e')?w-oldW:0,dy=anc==='center'?(h-oldH)/2:anc.startsWith('s')?h-oldH:0;
   this.remember();for(const l of this.s.layers){l.x+=dx;l.y+=dy;}const m=this.s.maskBase;if(typeof m==='object'){m.x+=dx;m.y+=dy;}
   for(const line of this.s.mask){line.r*=oldW/w;line.pts=line.pts.map(([x,y])=>[(x*oldW+dx)/w,(y*oldH+dy)/h]);}
   this.s.width=w;this.s.height=h;this.zoom=1;this.pan={x:0,y:0};this.changed();this.refresh();this.say('画布已设为 '+w+' × '+h+' 像素。');
  }
  async png(c,name){const blob=await new Promise((resolve,reject)=>c.toBlob(data=>data?resolve(data):reject(Error('PNG 编码失败。')),'image/png'));return this.ctx.api('/api/assets?name='+encodeURIComponent(name+'.png'),'POST',blob,true);}
  originalIds(){const known=new Set((this.ctx.getNodes?.()||this.ctx.nodes||[]).map(n=>n.id));return [...new Set(this.s.layers.filter(l=>l.visible&&known.has(l.nodeId)).map(l=>l.nodeId))];}
  async flatAsset(){const c=canvas(this.s.width,this.s.height);try{this.drawLayers(c.getContext('2d'),c.width,c.height);return await this.png(c,'焦点编辑-合成图');}finally{c.width=c.height=1;}}
  async maskAsset(empty=false,requireSelection=true,includeSelection=true){const c=canvas(this.s.width,this.s.height);try{const g=c.getContext('2d',{willReadFrequently:true});this.drawMask(g,c.width,c.height,empty,includeSelection);if(requireSelection){const p=g.getImageData(0,0,c.width,c.height).data;let white=false;for(let i=0;i<p.length;i+=4){if(p[i]){white=true;break;}}if(!white)throw Error(empty?'没有可扩展的空白，请先在“画布与扩边”增加尺寸或绘制选区。':'选区为空，请先绘制选区或选择透明空白。');}return await this.png(c,'焦点编辑-'+(empty?'扩图':'局部')+'蒙版');}finally{c.width=c.height=1;}}
  async selectEmpty(){const asset=await this.maskAsset(true,true,false);await this.image(asset);this.remember();this.s.mask=[];this.s.maskBase={assetId:asset.id,asset,x:0,y:0,w:this.s.width,h:this.s.height};this.showMask=true;this.changed();this.say('已根据图层透明度建立选区。');}
  saveNode(a,title,refs=this.originalIds(),extra={}){return this.ctx.addNode('image',{title,assetId:a.id,asset:a,...extra},refs);}
  async draft(empty){
   const prompt=this.s.prompt.trim();if(!prompt)throw Error('先写下需要生成的画面内容。');const mask=await this.maskAsset(empty),source=await this.flatAsset();
   const sourceNode=this.saveNode(source,'焦点编辑 · '+(empty?'扩图底图':'重绘底图'));const maskNode=this.saveNode(mask,'焦点编辑 · '+(empty?'扩图蒙版':'重绘蒙版'),[sourceNode.id],{maskConvention:'white-edit'});
   const title=empty?'扩图':'局部重绘';const fullPrompt='根据第一张源图和第二张黑白蒙版执行'+title+'。白色区域为需要生成的部分，黑色区域应保持原样。'+prompt;
   this.ctx.addNode('image',{title:title+' · 待生成',text:fullPrompt,prompt:fullPrompt,params:{modeType:'image2image'},editMode:empty?'outpaint':'inpaint',sourceAssetId:source.id,maskAssetId:mask.id,focusEdit:{mode:empty?'outpaint':'inpaint',source:{assetId:source.id},mask:{assetId:mask.id},maskConvention:'white-edit',requiresMaskSupport:true}},[sourceNode.id,maskNode.id]);
   await this.ctx.flush();this.say('已建立'+title+'草稿，源图和蒙版已连接。');
  }
  async foreground(){
   const l=this.layer;if(!l)return;const asset=await this.ctx.api('/api/foreground','POST',{assetId:l.assetId});if(!asset?.id)throw Error('主体抠图没有返回图片。');
   const img=await this.image(asset);
   const original=copy(l);this.remember();const out={...original,id:uid(),key:null,assetId:asset.id,asset,name:'主体 · '+original.name,iw:img.naturalWidth,ih:img.naturalHeight};
   l.visible=false;this.s.layers.splice(this.s.layers.indexOf(l)+1,0,out);this.s.active=out.id;this.changed();this.refresh();this.say('已新增透明主体图层，原图层可重新显示。');
  }
  async action(key){
   if(this.busy||this.loading)return;
   try{
    if(key==='close'){this.busy=true;this.refreshButtons();try{document.activeElement?.blur();await this.persist();this.closed=true;this.observer.disconnect();cancelAnimationFrame(this.raf);this.abort.abort();this.invalidate();this.images.clear();this.surface.width=this.surface.height=1;this.d.close();this.d.remove();this.done?.();}finally{this.busy=false;if(!this.closed)this.refreshButtons();}return;}
    if(key.startsWith('tool-')){this.mode=key.slice(5);if(['mask','unmask'].includes(this.mode))this.showMask=true;this.refreshButtons();this.layout();this.render();this.say(desc[this.mode]);return;}
    if(key==='zoomIn'||key==='zoomOut'){this.zoomAt(this.zoom*(key==='zoomIn'?1.25:.8));return;}if(key==='fit'){this.pan={x:0,y:0};this.zoom=1;this.layout();this.render();return;}
    if(key==='file'){this.files.click();return;}if(key==='overlay'){this.showMask=!this.showMask;this.refreshButtons();this.render();return;}
    if(['draft','outpaint','saveMask','export','selectEmpty','foreground','add','undo','redo'].includes(key)){this.busy=true;this.refreshButtons();try{
     if(key==='undo'&&this.undo.length){pushHistory(this.redo,this.s);await this.restore(JSON.parse(this.undo.pop().json));}
     if(key==='redo'&&this.redo.length){pushHistory(this.undo,this.s);await this.restore(JSON.parse(this.redo.pop().json));}
     if(key==='add'){const a=this.sources().find(x=>x.nodeId===this.source.value);if(a){this.remember();await this.addAsset(a.asset,a.name,a.nodeId);this.say('已添加画布图片。');}}
     if(key==='export'){const a=await this.flatAsset();this.saveNode(a,'焦点编辑 · 合成图');await this.ctx.flush();this.say('合成图已加入画布，透明通道已保留。');}
     if(key==='saveMask'){const a=await this.maskAsset();this.saveNode(a,'焦点编辑 · 选区蒙版');await this.ctx.flush();this.say('黑白蒙版已加入画布。');}
     if(key==='draft'||key==='outpaint')await this.draft(key==='outpaint');if(key==='selectEmpty')await this.selectEmpty();if(key==='foreground')await this.foreground();
    }finally{this.busy=false;this.refresh();}return;}
    if(key==='resize'){this.resize();return;}if(key==='clearMask'){this.remember();this.s.mask=[];this.s.maskBase='black';this.changed();return;}
    if(key.startsWith('choose-')){this.s.active=key.slice(7);this.changed();this.refresh();return;}
    if(key.startsWith('visible-')){const ls=this.s.layers.find(l=>l.id===key.slice(8));if(ls){this.remember();ls.visible=!ls.visible;this.changed();this.refresh();}return;}
    const l=this.layer;if(!l)return;const i=this.s.layers.indexOf(l);
    if(key==='up'&&i===this.s.layers.length-1||key==='down'&&i===0)return;
    this.remember();if(key==='up'||key==='down'){const j=i+(key==='up'?1:-1);[this.s.layers[i],this.s.layers[j]]=[this.s.layers[j],this.s.layers[i]];}
    else if(key==='dupe'){const n=copy(l);n.id=uid();n.name+=' 副本';n.x+=12;n.y+=12;this.s.layers.splice(i+1,0,n);this.s.active=n.id;}
    else if(key==='remove'){this.s.layers.splice(i,1);this.s.active=this.s.layers[Math.min(i,this.s.layers.length-1)]?.id||null;this.invalidate();this.dropUnused();}
    else if(key==='resetKey')l.key=null;else if(key==='enhance'){l.brightness=107;l.contrast=114;l.saturation=109;}
    else if(key==='neutral'){l.brightness=l.contrast=l.saturation=100;l.warm=0;l.light.power=0;}else return;
    this.changed();this.refresh();
   }catch(e){this.say(e.message||String(e),true);}
  }
 }
 let current=null;
 return {async open(ctx){if(current)return;const ed=new Editor(ctx);current=ed;try{return await ed.open();}finally{current=null;}},async flush(){if(current&&!current.closed)await current.persist();}};
})();

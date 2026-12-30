'use strict';
window.ImageNodeActions=(()=>{
 const descriptors=[
  ['element','元素编辑','创意编辑'],['focus','焦点编辑','创意编辑',true],['upscale','高清放大','创意编辑',true],['outpaint','扩图','创意编辑',true],
  ['angles','多角度','创意编辑'],['light','打光','创意编辑'],['inpaint','局部重绘','创意编辑'],['erase','擦除','创意编辑'],
  ['cutout','抠图','分解与取景',true],['grid','拆分宫格','分解与取景'],['layers','图层分离','分解与取景'],['panorama','720°全景','分解与取景'],
  ['rotate','旋转翻转','构图与标注'],['annotate','标注','构图与标注'],['crop','裁剪','构图与标注',true]
 ];
 const items=()=>descriptors.map(([id,label,section,primary=false])=>({id,label,section,primary,needsAsset:true}));
 const getPixels=()=>import('./image-node-pixels.js');
 const stem=c=>String(c.node.title||c.asset.name||'图片').slice(0,86);
 const upload=(c,name,blob)=>c.api('/api/assets?name='+encodeURIComponent(name),'POST',blob,true);
 const emit=(c,type,asset,title,extra={})=>c.addNode(type,{asset,assetId:asset.id,title,...extra},[c.node.id]);
 function sButton(host,label,fn){const b=StudioKit.action(label,fn);host.append(b);return b;}
 function sheet(title,c){
  if(!document.querySelector('link[href$="image-node.css"]')){const css=document.createElement('link');css.rel='stylesheet';css.href='/image-node.css';document.head.append(css);}
  const {sheet,el}=StudioKit,s=sheet(title);s.d.classList.add('image-node-sheet');s.d.dataset.sourceNode=c.node.id;
  s.body.append(el('p','源图 · '+stem(c),'sub'));
  s.buttons=[];s.busy=false;s.next=null;
  s.d.addEventListener('cancel',e=>{if(s.busy)e.preventDefault();});
  s.action=(host,label,fn)=>{const b=sButton(host,label,async()=>{if(s.busy)return;s.busy=true;s.close.disabled=true;s.d.setAttribute('aria-busy','true');for(const btn of s.buttons)btn.disabled=true;
   try{await fn();}catch(e){s.msg.textContent=e.message||String(e);}finally{s.busy=false;s.close.disabled=false;s.d.removeAttribute('aria-busy');for(const btn of s.buttons)btn.disabled=false;}
  });s.buttons.push(b);return b;};
  s.finish=(next=null)=>{s.next=next;s.d.close();};s.wait=async()=>{await s.done;if(s.next)return s.next();};return s;
 }
 function input(type,value,min,max){const n=document.createElement('input');n.type=type;n.value=value;if(min!=null)n.min=min;if(max!=null)n.max=max;return n;}
 function bindField(parent,title,control){parent.append(StudioKit.field(title,control));return control;}
 function goFocus(c,mode,extra={}){return c.openStudioTool('focus',{sourceNodeId:c.node.id,mode,...extra});}
 function makeDraft(c,label,prompt,meta){return c.newLinked('image',{title:stem(c)+' · '+label,prompt,text:prompt,params:{modeType:'image2image'},imageOperation:{source:{assetId:c.asset.id},...meta}});}
 async function upscalePanel(c){
  const px=await getPixels(),im=await px.decode(c.asset),s=sheet('高清放大',c);s.d.dataset.operation='upscale';
  const choices=StudioKit.select([['2','2 倍'],['4','4 倍'],['1.5','1.5 倍'],['custom','指定长边']]),length=input('number',Math.max(im.naturalWidth,im.naturalHeight)*2,1,10000),sharp=input('range',30,0,100);
  bindField(s.body,'放大倍率',choices);const long=StudioKit.field('目标长边（像素）',length);s.body.append(long);bindField(s.body,'细节锐化',sharp);
  const out=StudioKit.el('output');s.body.append(out);let w,h;
  const dims=()=>{const scale=choices.value==='custom'?Number(length.value)/Math.max(im.naturalWidth,im.naturalHeight):Number(choices.value);w=Math.round(im.naturalWidth*scale);h=Math.round(im.naturalHeight*scale);long.hidden=choices.value!=='custom';out.textContent=im.naturalWidth+' × '+im.naturalHeight+' → '+w+' × '+h+' 像素';};choices.onchange=length.oninput=dims;dims();
  s.action(s.foot,'本地放大并回画布',async()=>{dims();if(!(w>=1&&h>=1&&w<=10000&&h<=10000&&w*h<=36000000))throw Error('目标图最长边上限 10000 像素、总面积 3600 万像素。请减小倍率。');s.msg.textContent='正在本机插值放大…';const canvas=await px.upscale(im,w,h,Number(sharp.value));
   try{const a=await upload(c,stem(c)+'-高清-'+w+'x'+h+'.png',await px.png(canvas));emit(c,'image',a,stem(c)+' · 高清 '+w+'×'+h,{imageOperation:{operation:'upscale',width:w,height:h,sharpen:+sharp.value,source:{assetId:c.asset.id}}});await c.flush();c.toast('高清 PNG 已连接至源图。');s.finish();}finally{canvas.width=canvas.height=1;}
  }).classList.add('accent');
  s.action(s.foot,'使用 AI 模型增强',()=>{dims();s.finish(()=>makeDraft(c,'AI 高清增强','以输入的原图为唯一结构参考，提高真实细节清晰度和边缘质量。保持原构图、色彩、人物身份和原有文字，目标尺寸 '+w+'×'+h+'。',{operation:'ai-upscale',width:w,height:h}));});
  s.msg.textContent='本地放大使用插值与锐化。AI 增强可在生成器中选择模型并检查费用。';return s.wait();
 }
 const cameraViews=[['front','正面',0,0],['threequarter','右前 45°',45,0],['left','左侧',-90,0],['rear','背面',180,0],['high','高角度',25,40],['low','低角度',-20,-25]];
 async function anglePanel(c){
  const s=sheet('多角度',c),{el,select}=StudioKit;s.d.dataset.operation='angles';const preview=el('img');preview.src=c.asset.url;preview.alt='当前参考图';preview.className='image-node-reference';s.body.append(preview);
  const choice=select(cameraViews.map(v=>[v[0],v[1]])),yaw=input('range',45,-180,180),pitch=input('range',0,-85,85),framing=select([['保持原景别','保持原景别'],['特写','特写'],['中景','中景'],['全景','全景']]),more=el('textarea'),read=el('output');
  choice.value='threequarter';bindField(s.body,'机位预设',choice);bindField(s.body,'水平方位',yaw);bindField(s.body,'俯仰',pitch);bindField(s.body,'景别',framing);bindField(s.body,'补充要求',more);s.body.append(read);
  const refresh=()=>read.textContent='水平 '+yaw.value+'°　俯仰 '+pitch.value+'°';choice.onchange=()=>{const v=cameraViews.find(x=>x[0]===choice.value);yaw.value=v[2];pitch.value=v[3];refresh();};yaw.oninput=pitch.oninput=refresh;refresh();
  const patch=(a,p)=>{const spec='水平 '+a+'°，俯仰 '+p+'°，'+framing.value;const prompt='根据参考图重建同一主体的另一摄影机视角：'+spec+'。保持身份、服装、材质、场景光向与空间关系。'+more.value.trim();
   return {title:stem(c)+' · '+spec,prompt,text:prompt,params:{modeType:'image2image'},imageOperation:{operation:'multi-angle',source:{assetId:c.asset.id},yaw:a,pitch:p,framing:framing.value}};};
  s.action(s.foot,'建立当前机位生成节点',()=>s.finish(()=>c.newLinked('image',patch(+yaw.value,+pitch.value)))).classList.add('accent');
  s.action(s.foot,'建立四向机位节点',async()=>{for(const a of [0,90,180,-90])c.addNode('image',patch(a,+pitch.value),[c.node.id]);await c.flush();c.toast('4 个机位已连接至参考图。');s.finish();});
  s.msg.textContent='新视角需要模型生成。每个机位保留独立提示和原图引用。';return s.wait();
 }
 async function separationPanel(c,mode){
  const px=await getPixels(),im=await px.decode(c.asset),s=sheet(mode==='element'?'元素编辑':mode==='cutout'?'抠图':'图层分离',c);s.d.dataset.operation=mode;
  const {el,select,field}=StudioKit,preview=el('canvas');const z=Math.min(1,420/im.naturalWidth,200/im.naturalHeight);preview.width=Math.max(1,Math.round(im.naturalWidth*z));preview.height=Math.max(1,Math.round(im.naturalHeight*z));preview.className='image-node-preview';preview.setAttribute('aria-label','源图，可点击取样背景颜色');const g=preview.getContext('2d',{willReadFrequently:true});g.drawImage(im,0,0,preview.width,preview.height);s.body.append(preview);
  const method=select([['vision','智能主体（本机处理）'],['key','按背景色抠图'],['alpha','使用已有透明通道'],['mask','使用黑白蒙版图片']]);
  bindField(s.body,'分离方式',method);const key=input('color','#ffffff'),tolerance=input('number',14,0,100),soft=input('number',4,0,80),colorFields=el('div'),maskBox=el('div'),maskFile=input('file',''),multi=input('checkbox','');multi.checked=mode!=='cutout';
  colorFields.append(field('背景色 · 可点击原图取样',key),field('容差 %',tolerance),field('边缘过渡 %',soft));maskFile.accept='image/*';maskBox.append(field('白色保留主体，黑色移除背景',maskFile));s.body.append(colorFields,maskBox);
  const keepFrame=input('checkbox','');keepFrame.checked=true;
  if(mode!=='cutout')bindField(s.body,'将彼此分离的主体拆成独立元素',multi);else bindField(s.body,'保持原图画幅',keepFrame);
  const current=c.node.imageElementState;if(mode==='element'&&current?.sourceAssetId===c.asset.id)s.action(s.body,'继续编辑已保存的元素',()=>s.finish(()=>goFocus(c,'element')));
  const resultList=el('div');s.body.append(resultList);let result=null,vision=null,urls=[];const clear=()=>{for(const u of urls)URL.revokeObjectURL(u);urls=[];resultList.replaceChildren();result=null;};
  const refresh=()=>{clear();colorFields.hidden=method.value!=='key';maskBox.hidden=method.value!=='mask';s.msg.textContent='先预览分离结果，再选择输出方式。';};method.onchange=refresh;for(const f of [key,tolerance,soft,maskFile,multi])f.onchange=clear;refresh();
  preview.onclick=e=>{const r=preview.getBoundingClientRect();if(!r.width)return;const x=Math.min(preview.width-1,Math.max(0,Math.floor((e.clientX-r.left)*preview.width/r.width))),y=Math.min(preview.height-1,Math.max(0,Math.floor((e.clientY-r.top)*preview.height/r.height)));const p=g.getImageData(x,y,1,1).data;method.value='key';key.value='#'+Array.from(p.slice(0,3),v=>v.toString(16).padStart(2,'0')).join('');refresh();s.msg.textContent='已取样背景色 '+key.value;};
  async function calc(){if(result)return result;s.msg.textContent='正在分离像素…';let mask=null,localURL;
   try{if(method.value==='vision'){if(!vision){const a=await c.api('/api/foreground','POST',{assetId:c.asset.id});vision=await px.decode(a);}mask=vision;}
    if(method.value==='mask'){const f=maskFile.files[0];if(!f)throw Error('请选择一张黑白蒙版图片。');localURL=URL.createObjectURL(f);mask=new Image();mask.src=localURL;await mask.decode();if(mask.naturalWidth!==im.naturalWidth||mask.naturalHeight!==im.naturalHeight)throw Error('蒙版尺寸应与源图一致。');}
    result=await px.separate({img:im,maskImage:mask,method:method.value,key:key.value,tolerance:Math.max(0,Math.min(100,Number(tolerance.value))),softness:Math.max(0,Math.min(80,Number(soft.value))),multiple:mode!=='cutout'&&multi.checked});
    resultList.replaceChildren();for(const l of result.parts){const r=el('div'),pic=el('img'),u=URL.createObjectURL(l.blob);urls.push(u);pic.src=u;pic.alt=l.name;pic.className='image-node-chip';r.append(pic,el('span',l.name+'　'+l.width+' × '+l.height));resultList.append(r);}s.msg.textContent='已分离 '+result.parts.length+' 层，保留原图坐标。';return result;
   }finally{if(localURL)URL.revokeObjectURL(localURL);}
  }
  s.action(s.body,'预览分离结果',calc);
  async function storeParts(){const r=await calc();for(const part of r.parts)if(!part.asset){part.asset=await upload(c,stem(c)+'-'+part.name+'.png',part.blob);}return r;}
  if(mode==='cutout'){
   s.action(s.foot,'透明主体回画布',async()=>{const r=await calc(),p=r.parts.find(x=>x.name!=='背景');if(!p)throw Error('没有可导出的主体。');let blob=p.blob,x=p.x,y=p.y;if(keepFrame.checked&&(p.width!==r.width||p.height!==r.height)){const url=URL.createObjectURL(p.blob),cut=new Image();cut.src=url;const padded=px.surface(r.width,r.height);try{await cut.decode();padded.getContext('2d').drawImage(cut,x,y);blob=await px.png(padded);x=y=0;}finally{URL.revokeObjectURL(url);padded.width=padded.height=1;}}const a=await upload(c,stem(c)+'-抠图.png',blob);emit(c,'image',a,stem(c)+' · 抠图',{imageLayer:{x,y,canvasWidth:r.width,canvasHeight:r.height,source:{assetId:c.asset.id}}});await c.flush();c.toast('透明主体已回画布。');s.finish();}).classList.add('accent');
  }else{
   s.action(s.foot,'进入元素编辑',async()=>{const r=await storeParts(),parts=r.parts.map(({asset,name,width,height,x,y})=>({asset,name,width,height,x,y}));s.finish(()=>goFocus(c,'element',{parts,width:r.width,height:r.height,replaceElements:true}));}).classList.add('accent');
   s.action(s.foot,'图层分别回画布',async()=>{const r=await storeParts();for(const p of r.parts)emit(c,'image',p.asset,stem(c)+' · '+p.name,{imageLayer:{x:p.x,y:p.y,canvasWidth:r.width,canvasHeight:r.height,source:{assetId:c.asset.id}}});await c.flush();c.toast(r.parts.length+' 个图层已连接至源图。');s.finish();});
   s.action(s.foot,'导出分层文件（ORA）',async()=>{const r=await calc(),blob=await px.openRaster(r,im),a=await upload(c,stem(c)+'-分层.ora',blob);emit(c,'file',a,stem(c)+' · 分层工程',{text:'OpenRaster 分层图，可在 Krita 或 GIMP 打开。'});await c.flush();const link=el('a');link.href=a.url+'?download=1';link.download=a.name;document.body.append(link);link.click();link.remove();c.toast('分层文件已回画布。');s.finish();});
  }
  try{return await s.wait();}finally{clear();preview.width=preview.height=1;}
 }
 async function run(id,c){
  if(!descriptors.some(i=>i[0]===id))throw Error('未找到这项图片操作。');
  if(!c.asset?.id||!c.node?.id)throw Error('请先给当前节点选择图片素材。');
  if(['focus','outpaint','light','inpaint','erase'].includes(id))return goFocus(c,id);
  if(id==='element'&&c.node.imageElementState?.sourceAssetId===c.asset.id)return goFocus(c,'element');
  if(id==='element'||id==='layers'||id==='cutout')return separationPanel(c,id);
  if(id==='upscale')return upscalePanel(c);if(id==='angles')return anglePanel(c);
  if(id==='panorama')return c.openStudioTool('panorama',{sourceNodeId:c.node.id,mode:'panorama'});
  return c.editImage({nodeId:c.node.id,mode:id});
 }
 return {items,run};
})();

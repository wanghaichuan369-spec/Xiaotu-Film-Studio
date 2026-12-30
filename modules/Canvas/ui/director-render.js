import * as T from './director-three.js';
import rig from './director-geometry.js';

const vec=a=>new T.Vector3(...a), rad=Math.PI/180;
const mat=(color,misc={})=>new T.MeshStandardMaterial({color,roughness:.83,metalness:.03,...misc});
const defs=new Map(rig.catalog.map(m=>[m.id,m]));
export function geometry(o,time=0){
 const actor=defs.get(o.model)?.actor;
 const pose=actor?rig.StagePose.apply(rig.StageActions.pose(o.pose||'idle',time+(o.time||0)),o.joints||{}):null;
 const faces=rig.faces(o.model,o.color,pose,o.style||{}),xyz=[],normals=[],colors=[],color=new T.Color();
 for(const {points:p,n,color:c} of faces){
  if(p.length<3)continue;color.set(c);
  const a=p[0],b=p[1],d=p[2];
  const dot=((b.y-a.y)*(d.z-a.z)-(b.z-a.z)*(d.y-a.y))*n.x+((b.z-a.z)*(d.x-a.x)-(b.x-a.x)*(d.z-a.z))*n.y+((b.x-a.x)*(d.y-a.y)-(b.y-a.y)*(d.x-a.x))*n.z;
  for(let k=1;k<p.length-1;k++)for(const v of (dot<0?[a,p[k+1],p[k]]:[a,p[k],p[k+1]])){
   xyz.push(v.x,v.y,v.z);normals.push(n.x,n.y,n.z);colors.push(color.r,color.g,color.b);
  }
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));return g;
}
function free(obj){
 const geos=new Set(),mats=new Set(),textures=new Set();
 obj.traverse(n=>{if(n.geometry)geos.add(n.geometry);if(n.material)for(const m of [].concat(n.material)){mats.add(m);for(const value of Object.values(m))if(value?.isTexture)textures.add(value);}});
 for(const t of textures){t.dispose();if(t.image?.close)t.image.close();}
 for(const g of geos)g.dispose();for(const m of mats)m.dispose();
}
function disposeObject(obj){if(!obj)return;obj.removeFromParent();free(obj);}
function curve(points){return new T.CatmullRomCurve3(points.map(vec),false,'centripetal');}
function shapeObject(node,o){
 node.position.fromArray(o.pos);node.rotation.set(...o.rot.map(v=>v*rad));node.scale.set(o.scale*(o.style?.bodyWidth||1),o.scale,o.scale);node.visible=o.visible!==false;
}
function lightTarget(s){const a=s.azi*rad,b=s.elev*rad;return [Math.sin(a)*Math.cos(b)*9,Math.sin(b)*9,Math.cos(a)*Math.cos(b)*9];}
export class Viewport {
 constructor(host,state,{onCamera,onPick,onMove,onRoute,onError}){
  this.host=host;this.data=state;this.onCamera=onCamera;this.onPick=onPick;this.onMove=onMove;this.onRoute=onRoute;this.onError=onError;
  this.renderer=new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'low-power',preserveDrawingBuffer:false});
  this.renderer.outputColorSpace=T.SRGBColorSpace;this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=T.PCFSoftShadowMap;
  this.canvas=this.renderer.domElement;this.canvas.setAttribute('aria-label','三维空间视口');host.append(this.canvas);
  this.scene=new T.Scene();this.camera=new T.PerspectiveCamera(38,1,.03,350);this.planCamera=new T.OrthographicCamera(-10,10,10,-10,.02,300);
  this.controls=new T.OrbitControls(this.camera,this.canvas);this.controls.minDistance=.16;this.controls.maxDistance=90;this.controls.maxPolarAngle=Math.PI*.494;this.controls.enableDamping=false;
  this.controls.addEventListener('change',()=>{if(this.syncing)return;this.draw();this.onCamera(this.cameraData());});
  const floor=new T.Mesh(new T.PlaneGeometry(260,260),mat('#55615c'));floor.rotation.x=-Math.PI/2;floor.position.y=-.006;floor.receiveShadow=true;this.floor=floor;this.scene.add(floor);
  this.grid=new T.GridHelper(70,70,'#7b827e','#68706b');this.grid.position.y=.002;this.grid.material.transparent=true;this.grid.material.opacity=.50;this.scene.add(this.grid);
  this.world=new T.Group();this.scene.add(this.world);this.map=new Map();this.pending=new Map();
  this.hemi=new T.HemisphereLight('#f4f6ff','#b9b1a0',1.4);this.key=new T.DirectionalLight('#fff1d4',2.4);this.fill=new T.DirectionalLight('#b9d8ff',.75);
  this.fill.position.set(-3,4,-5);this.key.castShadow=true;this.key.shadow.mapSize.set(1024,1024);this.key.shadow.normalBias=.012;this.key.shadow.bias=-.0005;
  Object.assign(this.key.shadow.camera,{left:-12,right:12,top:12,bottom:-12,near:.02,far:65});this.scene.add(this.hemi,this.key,this.fill);
  this.ray=new T.Raycaster();this.plane=new T.Plane(new T.Vector3(0,1,0),0);this.mode='orbit';this.ignoreSelection=false;
  this.controller=new AbortController();const assign=(k,fn)=>this.canvas.addEventListener(k,fn,{signal:this.controller.signal});
  assign('pointerdown',e=>this.down(e));assign('pointermove',e=>this.move(e));assign('pointerup',e=>this.up(e));assign('pointercancel',e=>this.cancel(e));assign('contextmenu',e=>e.preventDefault());
  this.resizeObs=new ResizeObserver(()=>this.resize());this.resizeObs.observe(host);this.setCamera(state.camera);this.setLight(state.light);this.sync(state.objects);this.resize();
 }
 cameraData(){return {position:this.camera.position.toArray(),target:this.controls.target.toArray(),fov:this.camera.fov};}
 setCamera(c){this.syncing=true;this.camera.position.fromArray(c.position);this.controls.target.fromArray(c.target);this.camera.fov=c.fov;this.camera.updateProjectionMatrix();this.controls.update();this.syncing=false;this.draw();}
 setLight(l){
  this.scene.background=new T.Color(l.background);this.floor.material.color.set(l.floor);this.key.color.set(l.color);this.key.intensity=l.power;this.fill.intensity=l.fill;this.hemi.intensity=l.ambient;this.key.position.fromArray(lightTarget(l));this.draw();
 }
 resize(){
  if(this.dead)return;const w=this.host.clientWidth,h=this.host.clientHeight;if(w<4||h<4)return;
  this.renderer.setPixelRatio(Math.min(1.7,window.devicePixelRatio||1));this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.updatePlan();this.draw();
 }
 updatePlan(){
  const a=this.camera.aspect||1,range=this.planRange||7,t=this.controls.target;
  this.planCamera.left=-range*a;this.planCamera.right=range*a;this.planCamera.top=range;this.planCamera.bottom=-range;this.planCamera.position.set(t.x,75,t.z);this.planCamera.up.set(0,0,-1);this.planCamera.lookAt(t.x,0,t.z);this.planCamera.updateProjectionMatrix();this.planCamera.updateMatrixWorld();
 }
 draw(){if(!this.dead&&this.camera&&this.floor)this.renderer.render(this.scene,this.top?this.planCamera:this.camera);}
 setGrid(v){this.grid.visible=!!v;this.draw();}
 setMode(mode){this.mode=mode;this.top=mode==='route'||mode==='plan';this.controls.enabled=mode==='orbit';this.updatePlan();this.canvas.style.cursor=mode==='route'?'crosshair':mode==='move'?'move':mode==='plan'?'crosshair':'grab';this.draw();}
 focus(o,close=false){
  const obj=this.map.get(o.id);if(!obj)return;const box=new T.Box3().setFromObject(obj),center=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3());
  if(close&&defs.get(o.model)?.actor){center.y=box.max.y-.14*o.scale;center.x=obj.position.x;center.z=obj.position.z;}
  const dir=this.camera.position.clone().sub(this.controls.target).normalize(),distance=close?.57*o.scale:Math.max(1.1,size.length()*1.4);
  this.setCamera({position:center.clone().addScaledVector(dir,distance).toArray(),target:center.toArray(),fov:close?33:42});this.onCamera(this.cameraData());
 }
 sync(items,rebuild=null){
  const ids=new Set(items.map(o=>o.id));for(const [id,obj] of this.map)if(!ids.has(id)){disposeObject(obj);this.map.delete(id);this.pending.delete(id);}
  for(const o of items){
   let obj=this.map.get(o.id);if(obj&&(rebuild===o.id||obj.userData.model!==o.model)){disposeObject(obj);this.map.delete(o.id);obj=null;}
   if(!obj){obj=o.model==='import'?new T.Group():new T.Mesh(geometry(o),mat('#ffffff',{vertexColors:true}));obj.userData.id=o.id;obj.userData.model=o.model;
    obj.castShadow=obj.receiveShadow=true;this.world.add(obj);this.map.set(o.id,obj);
    if(o.model==='import'){const promise=this.loadCustom(o,obj).catch(e=>{if(!this.dead&&this.map.get(o.id)===obj)this.onError(e);return e;});this.pending.set(o.id,promise);}
   }
   shapeObject(obj,o);
  }
  this.select(this.selected);this.draw();
 }
 async loadCustom(o,root){
  if(!/^[a-f0-9]{64}$/.test(o.assetId||''))throw Error('本地模型素材编号无效。');
  const r=await fetch('/api/assets/'+o.assetId+'/content');if(!r.ok)throw Error('未能读取本地模型。');
  const manager=new T.LoadingManager();manager.setURLModifier(url=>{if(/^(blob:|data:image\/(png|jpeg|webp);base64,)/.test(url))return url;throw Error('请将模型依赖的贴图嵌入 GLB。');});
  let model;
  if(o.ext==='obj')model=new T.OBJLoader(manager).parse(await r.text());
  else if(o.ext==='glb')model=(await new T.GLTFLoader(manager).parseAsync(await r.arrayBuffer(),'' )).scene;
  else throw Error('请选择 GLB 或 OBJ 模型。');
  const bounds=new T.Box3().setFromObject(model),sz=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3()),max=Math.max(sz.x,sz.y,sz.z);
  if(!Number.isFinite(max)||max<=0){free(model);throw Error('模型没有可见的网格。');}
  const wrapper=new T.Group();model.position.sub(new T.Vector3(center.x,bounds.min.y,center.z));wrapper.add(model);wrapper.scale.setScalar(2/max);
  wrapper.traverse(n=>{if(n.isMesh)n.castShadow=n.receiveShadow=true;});
  if(this.dead||this.map.get(o.id)!==root){free(wrapper);return;}root.add(wrapper);this.select(this.selected);this.draw();
 }
 select(id){
  this.selected=id;disposeObject(this.outline);this.outline=null;const o=this.map.get(id);if(o&&o.visible){const bounds=new T.Box3().setFromObject(o);if(!bounds.isEmpty()){this.outline=new T.Box3Helper(bounds,0xd8efa8);this.scene.add(this.outline);}}
  this.draw();
 }
 normalized(ev){const r=this.canvas.getBoundingClientRect();return new T.Vector2(2*(ev.clientX-r.left)/r.width-1,1-2*(ev.clientY-r.top)/r.height);}
 rayAt(ev){this.ray.setFromCamera(this.normalized(ev),this.top?this.planCamera:this.camera);return this.ray;}
 ground(ev){const out=this.rayAt(ev).ray.intersectPlane(this.plane,new T.Vector3());return out?.toArray();}
 hit(ev){
  for(const i of this.rayAt(ev).intersectObjects(this.world.children,true)){let parent=i.object;while(parent&&parent!==this.world){if(parent.userData.id){if(parent.visible)return parent.userData.id;break;}parent=parent.parent;}}
  return null;
 }
 down(e){if(this.playing||e.button!==0)return;
  this.drag={start:[e.clientX,e.clientY],id:this.hit(e),pid:e.pointerId};const p=this.ground(e);
  if(this.mode==='route'&&p){this.drag.points=[p];this.canvas.setPointerCapture(e.pointerId);}
  if(this.mode==='move'&&this.drag.id&&p){const o=this.data.objects.find(n=>n.id===this.drag.id);this.drag.old=[...o.pos];this.drag.ground=p;this.onPick(o.id);this.canvas.setPointerCapture(e.pointerId);}
 }
 move(e){const d=this.drag;if(d?.pid!==e.pointerId)return;const p=this.ground(e);if(!p)return;
  if(d.points){const last=d.points.at(-1);if(Math.hypot(last[0]-p[0],last[2]-p[2])>.12){d.points.push(p);this.showRoute(d.points);}return;}
  if(d.ground){const pos=[d.old[0]+p[0]-d.ground[0],d.old[1],d.old[2]+p[2]-d.ground[2]];this.onMove(d.id,pos,false);}
 }
 up(e){const d=this.drag;if(d?.pid!==e.pointerId)return;this.drag=null;
  if(d.points){if(d.points.length>=2)this.onRoute(d.points);else this.showRoute(this.data.route);return;}
  if(d.ground){this.onMove(d.id,null,true);return;}
  if(Math.hypot(e.clientX-d.start[0],e.clientY-d.start[1])<5&&d.id)this.onPick(d.id);
 }
 cancel(e){const d=this.drag;if(d?.pid!==e.pointerId)return;this.drag=null;if(d.ground)this.onMove(d.id,d.old,true);if(d.points)this.showRoute(this.data.route);}
 showRoute(points=[]){
  disposeObject(this.routeLine);this.routeLine=null;if(points?.length>1){const pts=points.map(a=>new T.Vector3(a[0],.045,a[2]));const g=new T.BufferGeometry().setFromPoints(pts);this.routeLine=new T.Line(g,new T.LineBasicMaterial({color:0xecb46e}));this.scene.add(this.routeLine);}this.draw();
 }
 animateActors(t){
  for(const o of this.data.objects){if(!defs.get(o.model)?.actor||!o.visible)continue;const mesh=this.map.get(o.id);if(mesh){const old=mesh.geometry;mesh.geometry=geometry(o,t);old.dispose();}}
 }
 async capture(size,plan=false){
  await Promise.all(this.pending.values());
  return this.withOutput(size,async()=>{if(plan)this.updatePlan();this.renderer.render(this.scene,plan?this.planCamera:this.camera);return new Promise((resolve,reject)=>this.canvas.toBlob(b=>b?resolve(b):reject(Error('无法写出图片。')),'image/png'));});
 }
 async withOutput(size,fn){
  const pix=this.renderer.getPixelRatio(),aspect=this.camera.aspect,grid=this.grid.visible,ol=this.outline?.visible,path=this.routeLine?.visible;
  this.grid.visible=false;if(this.outline)this.outline.visible=false;if(this.routeLine)this.routeLine.visible=false;
  this.camera.aspect=size[0]/size[1];this.camera.updateProjectionMatrix();this.renderer.setPixelRatio(1);this.renderer.setSize(...size,false);
  try{return await fn();}finally{this.grid.visible=grid;if(this.outline)this.outline.visible=!!ol;if(this.routeLine)this.routeLine.visible=!!path;this.renderer.setPixelRatio(pix);this.camera.aspect=aspect;this.camera.updateProjectionMatrix();this.resize();}
 }
 cameraAt(t,motion=this.motionCurve){
  const s=this.data,position=motion?motion.getPointAt(t).toArray():null;
  const stored=s.cameras;
  let target=s.camera.target,fov=s.camera.fov,pos=s.camera.position;
  if(stored.length>=2){const index=t*(stored.length-1),lo=Math.min(stored.length-2,Math.floor(index)),k=index-lo,a=stored[lo],b=stored[lo+1];target=vec(a.target).lerp(vec(b.target),k).toArray();fov=a.fov+(b.fov-a.fov)*k;pos=vec(a.position).lerp(vec(b.position),k).toArray();}
  if(position){position[1]=s.routeHeight;pos=position;target=s.routeTarget||target;}
  return {position:pos,target,fov};
 }
 async play(record=false){
  if(this.playing)throw Error('预演已在播放。');await Promise.all(this.pending.values());
  this.playing=true;this.cancelPlay=false;this.motionCurve=this.data.route?.length>1?curve(this.data.route):null;
  const saved=this.cameraData(),prevMode=this.mode;this.setMode('orbit');this.controls.enabled=false;this.select(null);
  const run=async()=>{
   let stream,rec,result,error,stopRec;
   if(record){
    if(!this.canvas.captureStream||!window.MediaRecorder)throw Error('当前 WebKit 不支持视频录制。');
    const mime=['video/mp4;codecs=avc1','video/mp4','video/webm;codecs=vp9','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));if(!mime)throw Error('没有可用的视频编码器。');
    stream=this.canvas.captureStream(24);
    try{rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:6500000});}catch(e){stream.getTracks().forEach(t=>t.stop());throw e;}
    const parts=[];rec.ondataavailable=e=>{if(e.data.size)parts.push(e.data);};stopRec=new Promise(resolve=>{rec.onstop=()=>{result=new Blob(parts,{type:rec.mimeType});resolve();};rec.onerror=e=>{error=e.error||Error('视频录制失败。');resolve();};});
    rec.start(250);
   }
   try{const start=performance.now(),duration=this.data.seconds;let prev=-1;
    await new Promise((resolve,reject)=>{const tick=now=>{try{
     if(this.cancelPlay||this.dead||error){resolve();return;}
     const t=Math.min((now-start)/1000,duration);if(t-prev>=1/25||t===duration){this.animateActors(t);this.setCamera(this.cameraAt(t/duration));prev=t;}
     if(t>=duration)resolve();else requestAnimationFrame(tick);
    }catch(ex){reject(ex);}};requestAnimationFrame(tick);});
   }finally{
    if(rec&&rec.state!=='inactive')rec.stop();if(stopRec)await stopRec;stream?.getTracks().forEach(t=>t.stop());
   }
   if(error)throw error;if(record&&(!result?.size||this.cancelPlay))throw Error('预演视频已取消。');return result;
  };
  try{return record?await this.withOutput(this.data.size,run):await run();}
  finally{this.playing=false;this.animateActors(0);this.setCamera(saved);this.setMode(prevMode);}
 }
 stop(){this.cancelPlay=true;}
 dispose(){this.dead=true;this.cancelPlay=true;this.controller.abort();this.resizeObs.disconnect();this.controls.dispose();free(this.scene);this.map.clear();this.pending.clear();this.renderer.dispose();this.renderer.forceContextLoss();this.canvas.width=this.canvas.height=1;this.canvas.remove();}
}

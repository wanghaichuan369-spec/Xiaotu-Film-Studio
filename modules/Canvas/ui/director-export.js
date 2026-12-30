import * as T from './director-three.js';
import {GLTFExporter,cloneSkinned} from './director-export-vendor.js';
import rig from './director-geometry.js';
import {geometry} from './director-render.js';

const presets=new Map(rig.StageActions.actions.map(p=>[p.id,p]));
const isActor=new Set(rig.catalog.filter(p=>p.actor).map(p=>p.id));
const renderFrame=()=>new Promise(resolve=>setTimeout(resolve,0));

function cameraFrom(name,spec,aspect){
 const camera=new T.PerspectiveCamera(spec.fov,aspect,.03,350);
 camera.name=name;camera.position.fromArray(spec.position);camera.lookAt(...spec.target);
 camera.userData.aim=spec.target.slice();return camera;
}
function assignLight(scene,source,name){
 const l=source.clone();l.name=name;
 const dir=l.position.clone().sub(source.target.position).normalize();l.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),dir);
 l.target.name=name+' · 指向';l.target.position.set(0,0,-1);l.add(l.target);scene.add(l);
}
function cameraTracks(view,scene,tracks,aspect){
 const s=view.data;
 if(s.route.length<2&&s.cameras.length<2)return null;
 const motion=s.route.length>1?new T.CatmullRomCurve3(s.route.map(v=>new T.Vector3(...v)),false,'centripetal'):null;
 const at=t=>view.cameraAt(t,motion);
 const cam=cameraFrom('运镜摄影机',at(0),aspect);cam.userData.role='motion-camera';scene.add(cam);
 const sample=cam.clone(),times=[],positions=[],rotations=[],lenses=[],previous=new T.Quaternion();
 const steps=Math.max(1,Math.ceil(s.seconds*24));
 for(let i=0;i<=steps;i++){
  const k=i/steps,v=at(k);sample.position.fromArray(v.position);sample.lookAt(...v.target);const q=sample.quaternion;
  if(i&&previous.dot(q)<0)q.set(-q.x,-q.y,-q.z,-q.w);previous.copy(q);
  times.push(k*s.seconds);positions.push(...v.position);rotations.push(...q.toArray());lenses.push(T.MathUtils.degToRad(v.fov));
 }
 tracks.push(new T.VectorKeyframeTrack(cam.uuid+'.position',times,positions),new T.QuaternionKeyframeTrack(cam.uuid+'.quaternion',times,rotations));
 return {cam,times,lenses};
}
function morphTrack(o,mesh,seconds,stepsLimit,tempGeo){
 const clip=presets.get(o.pose)||presets.get('idle');
 const span=clip.loop?Math.min(seconds,clip.duration):Math.min(seconds,Math.max(0,clip.duration-o.time));
 if(span<.001)return null;
 const repeat=clip.loop&&seconds>=clip.duration,steps=Math.min(stepsLimit,Math.max(1,Math.ceil(span*12))),count=repeat?steps-1:steps;
 if(!count)return null;
 const base=mesh.geometry,geom=base.clone(),targets=[];tempGeo.push(geom);
 const origin=base.getAttribute('position');
 for(let k=1;k<=count;k++){
  const frame=geometry(o,span*k/steps),pos=frame.getAttribute('position');
  if(pos.count!==origin.count){frame.dispose();throw Error('角色「'+o.name+'」在动作中改变网格拓扑。取消“包含角色动作”可导出当前造型。');}
  const delta=pos.array.slice();for(let j=0;j<delta.length;j++)delta[j]-=origin.array[j];
  const target=new T.Float32BufferAttribute(delta,3);target.name=clip.label+' '+k;targets.push(target);frame.dispose();
 }
 geom.morphTargetsRelative=true;geom.morphAttributes.position=targets;mesh.geometry=geom;mesh.updateMorphTargets();
 const stepTime=span/steps,nt=Math.ceil((repeat?seconds:span)/stepTime-1e-8),times=[],weights=[];
 for(let i=0;i<=nt;i++){
  const t=Math.min(i*stepTime,repeat?seconds:span),phase=t/stepTime,j=Math.floor(phase+1e-8),fraction=Math.max(0,phase-j);
  const left=repeat?j%steps:Math.min(j,steps),right=repeat?(j+1)%steps:Math.min(j+1,steps);
  const row=new Float32Array(count);if(left)row[left-1]+=1-fraction;if(right)row[right-1]+=fraction;times.push(t);weights.push(...row);
 }
 return new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',times,weights);
}
// Standard glTF camera-property animation. Blender's importer turns perspective.yfov into focal-length keyframes.
function lensExtension(writer,lens){
 return {writeNode(object,definition){
  if(object.isCamera&&definition.camera!==undefined){
   const camera=writer.json.cameras[definition.camera];camera.name=object.name;
   if(camera.orthographic){camera.orthographic.xmag=(object.right-object.left)/(2*object.zoom);camera.orthographic.ymag=(object.top-object.bottom)/(2*object.zoom);}
  }
 },afterParse(){
  if(!lens||!lens.lenses.some(v=>Math.abs(v-lens.lenses[0])>1e-6))return;
  const def=writer.json,animation=def.animations[0],camIndex=def.nodes[writer.nodeMap.get(lens.cam)].camera;
  const input=writer.processAccessor(new T.Float32BufferAttribute(lens.times,1)),output=writer.processAccessor(new T.Float32BufferAttribute(lens.lenses,1));
  const sampler=animation.samplers.push({input,output,interpolation:'LINEAR'})-1;
  animation.channels.push({sampler,target:{path:'pointer',extensions:{KHR_animation_pointer:{pointer:'/cameras/'+camIndex+'/perspective/yfov'}}}});
  writer.extensionsUsed.KHR_animation_pointer=true;
 }};
}
export async function exportGLB(view,name,withActors){
 const s=view.data,ready=await Promise.all([...view.pending].filter(([id])=>view.map.get(id)?.visible).map(([,v])=>v));const failed=ready.find(v=>v instanceof Error);if(failed)throw failed;
 const scene=new T.Scene(),aspect=s.size[0]/s.size[1],tracks=[],tempGeo=[];scene.name=name||'导演台';
 scene.userData={studio:'工作台',renderWidth:s.size[0],renderHeight:s.size[1],seconds:s.seconds,framesPerSecond:24,backgroundColor:s.light.background,ambientIntensity:s.light.ambient};
 const floor=view.floor.clone();floor.name='场地地面';scene.add(floor);assignLight(scene,view.key,'主光');assignLight(scene,view.fill,'补光');
 const current=cameraFrom('当前取景',s.camera,aspect);current.userData.role='current-camera';scene.add(current);
 if(view.top){view.updatePlan();const overhead=view.planCamera.clone();overhead.name='当前俯视机位';scene.add(overhead);}
 for(const [i,c] of s.cameras.entries()){const saved=cameraFrom(c.name||'机位 '+(i+1),c,aspect);saved.userData={role:'saved-camera',shotNumber:i+1,aim:c.target};scene.add(saved);}
 const lens=cameraTracks(view,scene,tracks,aspect),objects=s.objects.filter(o=>o.visible),actors=objects.filter(o=>isActor.has(o.model));
 const vertexSum=actors.reduce((sum,o)=>sum+(view.map.get(o.id)?.geometry?.getAttribute('position').count||0),0);
 const stepsLimit=Math.min(32,Math.floor(42*1024*1024/Math.max(1,vertexSum*12)));
 if(withActors&&actors.length&&stepsLimit<4)throw Error('当前角色数量较多。取消“包含角色动作”可导出全部角色的当前姿势，或分场导出动作。');
 let animatedActors=0;
 try{
  for(const o of objects){
   const original=view.map.get(o.id);if(!original)continue;
   const mesh=cloneSkinned(original);mesh.name=o.name||o.model;mesh.userData={model:o.model,stageObjectId:o.id};
   if(isActor.has(o.model)){mesh.userData.pose=o.pose;if(withActors){const track=morphTrack(o,mesh,s.seconds,stepsLimit,tempGeo);if(track){tracks.push(track);animatedActors++;}}}
   scene.add(mesh);if(withActors&&isActor.has(o.model))await renderFrame();
  }
  scene.updateMatrixWorld(true);
  const exporter=new GLTFExporter();exporter.register(writer=>lensExtension(writer,lens));
  const animations=tracks.length?[new T.AnimationClip('导演台预演',s.seconds,tracks)]:[];
  const data=await exporter.parseAsync(scene,{binary:true,trs:true,animations,onlyVisible:true});
  return {blob:new Blob([data],{type:'model/gltf-binary'}),objects:objects.length,cameras:1+s.cameras.length+(lens?1:0)+(view.top?1:0),animatedActors};
 }finally{for(const g of tempGeo)g.dispose();scene.clear();}
}

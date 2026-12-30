/* Editable world-space camera rails. Distances follow the existing framing in metres. */
(() => {
  "use strict";
  const items = [
    {id:"track",label:"侧向伴拍",description:"摄影机在行进路线一侧并行，保持人物的侧面关系。人物静止时沿身侧横移。",requiresTarget:true},
    {id:"lead",label:"倒轨领拍",description:"机位先到人物前方，边后退边拍正面，保留人物身后的空间。",requiresTarget:true},
    {id:"orbit",label:"四分之一环绕",description:"摄影机与主体保持距离，绕转 90°，让背景随观察角度变化。",requiresTarget:true},
    {id:"truck",label:"横移揭示",description:"镜头朝向保持原设定，摄影机横切画面。可在轨道与主体之间摆一道门框。",requiresTarget:false},
    {id:"push",label:"缓推收紧",description:"从当前机位沿视线收近，固定焦距也能让前后景的相对大小发生变化。",requiresTarget:false},
    {id:"boom",label:"升臂展开",description:"机位升高并略微后撤，越过近景，逐渐展开后方的空间。",requiresTarget:false},
    {id:"skim",label:"低位掠行",description:"贴近地面从主体前侧掠过，用椅脚、台阶或立柱产生明显的视差。",requiresTarget:false},
    {id:"track_arc",label:"侧跟转弧绕",description:"先与人物并行，再逐渐绕到斜前方；视线持续落在人物身上。",requiresTarget:true}
  ];
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const round=v=>Math.round(v*10000)/10000;
  const unit=(x,z,fallback)=>{const m=Math.hypot(x,z);return m>.00001?{x:x/m,z:z/m}:fallback;};
  const dot=(a,b)=>a.x*b.x+a.z*b.z;
  const vec=(x,y,z)=>({x:round(x),y:round(y),z:round(z)});
  const samples=(n,fn)=>Array.from({length:n},(_,i)=>fn(i/(n-1)));
  function position(target,frame){
    const t=frame/24;
    const p=window.StagePaths?.object?StagePaths.object(target,t):StageAnim.sample(target,t);
    return {x:p.x||0,y:p.y||0,z:p.z||0,ry:p.ry||0,scale:p.scale||1,action:p.action||"idle"};
  }
  function subjectTime(target,last){
    const p=target?.path;
    if(p?.enabled&&p.points?.length>1&&p.startFrame<last){
      const first=clamp(Math.round(p.startFrame)||0,0,last-1);
      return [first,clamp(Math.round(p.endFrame)||last,first+1,last)];
    }
    if(target){
      const frames=(target.keys||[]).filter(k=>k.x!=null||k.z!=null||k.y!=null).map(k=>Math.round(k.time*24));
      const first=position(target,0);
      if(frames.some(f=>{const p=position(target,f);return Math.hypot(p.x-first.x,p.y-first.y,p.z-first.z)>.001;})){
        return [0,clamp(Math.max(...frames),1,last)];
      }
    }
    return [0,last];
  }
  function anchorHeight(def,actor){
    const scale=actor?.scale||1,height=(def?.height||1.76)*scale;
    const amount=def?.actor?(/sit|seated|squat|kneel|crouch/.test(actor.action||"")?.43:.63):.50;
    return round(clamp(height*amount,.05,60));
  }
  function build(id,shot,phase=0,targetId){
    const preset=items.find(r=>r.id===id);
    if(!preset)throw Error("未找到摄影机轨道预设。");
    const objects=shot.stage?.objects||[],models=StageModels.models;
    const target=objects.find(o=>o.id===targetId)||objects.find(o=>models.find(m=>m.id===o.model)?.actor);
    if(!target&&preset.requiresTarget)throw Error("请先放入一个演员，或从锁定对象中选择现有模型。");
    const last=StageAnim.largestFrame(shot.duration||4);
    phase=clamp(Number(phase)||0,0,1);
    const proj=BoardRender.stageProjection(shot,phase,1280,720),origin=proj.camera;
    const forward=unit(proj.direction.x,proj.direction.z,{x:0,z:1}),right={x:forward.z,z:-forward.x};
    const model=models.find(m=>m.id===target?.model);
    const here=target?position(target,phase*last):null;
    const rawDistance=here?Math.hypot(here.x-origin.x,here.z-origin.z):4;
    const subjectScale=here?Math.max(.25,(model?.height||1.76)*here.scale/1.76):1;
    const distance=clamp(rawDistance,2.25*subjectScale,8*subjectScale);
    const aimHeight=anchorHeight(model,here);
    const synced=["track","lead","orbit","track_arc"].includes(id);
    const [start,end]=synced?subjectTime(target,last):[0,last];
    const at=u=>position(target,start+(end-start)*u);
    const base=(t,dir,d,y)=>vec(t.x+dir.x*d,t.y+y,t.z+dir.z*d);
    function relative(f,rise,side=0){
      return vec(origin.x+forward.x*f+right.x*side,origin.y+rise,origin.z+forward.z*f+right.z*side);
    }
    const path={enabled:true,curve:"smooth",timing:"uniform",startFrame:start,endFrame:end,
      heading:target&&id!=="truck"?"target":"manual",aimHeight,points:[]};
    if(path.heading==="target")path.targetId=target.id;
    const height=clamp(origin.y-(here?.y||0),.65*subjectScale,2.55*subjectScale);
    if(id==="push"){
      path.curve="linear";path.timing="ease_in_out";
      const direction=here?{x:here.x-origin.x,y:here.y+aimHeight-origin.y,z:here.z-origin.z}:proj.direction;
      const len=Math.hypot(direction.x,direction.y,direction.z);
      const axis=len>.001?{x:direction.x/len,y:direction.y/len,z:direction.z/len}:proj.direction;
      let advance=here?Math.min(len*.38,distance*.50):distance*.42;
      if(!here&&axis.y<-.01&&origin.y>.12)advance=Math.min(advance,(origin.y-.12)/-axis.y);
      path.points=[vec(origin.x,origin.y,origin.z),vec(origin.x+axis.x*advance,origin.y+axis.y*advance,origin.z+axis.z*advance)];
      if(advance<.01)path.points[0]=vec(origin.x-axis.x*.65,origin.y-axis.y*.65,origin.z-axis.z*.65);
    }else if(id==="truck"){
      path.curve="linear";path.timing="ease_in_out";
      path.points=[relative(0,0,-distance*.28),relative(0,0,distance*.48)];
    }else if(id==="boom"){
      path.timing="ease_in_out";
      const lift=distance*.46;
      path.points=[relative(0,0),relative(-distance*.03,lift*.44,distance*.055),relative(-distance*.23,lift,distance*.10)];
    }else if(id==="skim"){
      const floor=here?.y||0,foot=clamp(.32*subjectScale,.16,.78);
      const offsets=[[-.60,0,foot],[-.18,.10,foot],[.30,.18,foot+.05],[.60,.26,foot+.13]];
      path.points=offsets.map(([side,ahead,h])=>{const p=relative(distance*ahead,0,distance*side);p.y=round(floor+h);return p;});
    }else{
      const centers=samples(9,at),a=centers[0];
      const traveled=centers.slice(1).reduce((length,p,i)=>length+Math.hypot(p.x-centers[i].x,p.z-centers[i].z),0);
      const facing={x:-Math.sin(a.ry*Math.PI/180),z:-Math.cos(a.ry*Math.PI/180)};
      const firstMotion=centers.find(p=>Math.hypot(p.x-a.x,p.z-a.z)>.04);
      const moving=traveled>.06;
      const motion=firstMotion?unit(firstMotion.x-a.x,firstMotion.z-a.z,facing):facing;
      function travelDirection(u){
        const before=at(Math.max(0,u-.09)),after=at(Math.min(1,u+.09));
        return unit(after.x-before.x,after.z-before.z,motion);
      }
      const radial=unit(origin.x-(here?.x||0),origin.z-(here?.z||0),{x:-forward.x,z:-forward.z});
      const lateral={x:motion.z,z:-motion.x};
      const sideSign=dot(lateral,radial)<0?-1:1;
      lateral.x*=sideSign;lateral.z*=sideSign;
      const tiny=(t,u,span,dir)=>({x:t.x+(u-.5)*dir.x*span,y:t.y,z:t.z+(u-.5)*dir.z*span});
      if(id==="track"){
        path.points=samples(7,u=>{
          const p=at(u),c=moving?p:tiny(p,u,distance*.7,motion);
          const f=travelDirection(u);return base(c,{x:f.z*sideSign,z:-f.x*sideSign},distance,height);
        });
      }else if(id==="lead"){
        path.points=samples(7,u=>{
          const p=at(u),extension=moving?1:.79+.45*u;
          return base(p,travelDirection(u),distance*extension,height);
        });
      }else if(id==="orbit"){
        const direction=dot({x:-radial.z,z:radial.x},right)>=0?1:-1;
        path.points=samples(5,u=>{
          const r=Math.PI/2*u*direction;
          return base(at(u),{x:radial.x*Math.cos(r)-radial.z*Math.sin(r),z:radial.x*Math.sin(r)+radial.z*Math.cos(r)},distance,height);
        });
        // A stationary orbit is an exact circular cubic approximation for each arc.
        if(!moving){
          const angle=Math.PI/8*direction,k=Math.abs(4/3*Math.tan(angle/4)*distance);
          path.points.forEach((p,i)=>{
            const d=unit(p.x-a.x,p.z-a.z,radial);
            const tangent={x:-d.z*direction,z:d.x*direction};
            if(i>0)p.in=vec(-tangent.x*k,0,-tangent.z*k);
            if(i<4)p.out=vec(tangent.x*k,0,tangent.z*k);
          });
        }
      }else{
        const sense=dot({x:-lateral.z,z:lateral.x},motion)>=0?1:-1;
        path.points=samples(9,u=>{
          const mix=clamp((u-.38)/.62,0,1),arc=sense*1.12*mix*mix*(3-2*mix),p=at(u);
          const c=moving?p:tiny(p,u,distance*.5,motion);
          return base(c,{x:lateral.x*Math.cos(arc)-lateral.z*Math.sin(arc),z:lateral.x*Math.sin(arc)+lateral.z*Math.cos(arc)},distance,height);
        });
      }
      if(moving&&target.path?.enabled&&target.path.timing)path.timing=target.path.timing;
    }
    return path;
  }
  window.DollySetups={items,build};
})();

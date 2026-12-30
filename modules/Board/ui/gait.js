/* Distance-based footfalls. Coordinates in the animation rig: +Y up, +Z forward.
 * The schedule is deterministic under scrubbing; no accumulated playback clock. */
window.Gait=(()=>{
 'use strict';
 const clamp=(x,l=0,h=1)=>Math.min(h,Math.max(l,x)),mix=(a,b,t)=>a+(b-a)*t;
 const ease=x=>(x=clamp(x),x*x*(3-2*x)),rad=Math.PI/180;
 const V=(x,y,z)=>({x,y,z}),sub=(a,b)=>V(a.x-b.x,a.y-b.y,a.z-b.z),plus=(a,b)=>V(a.x+b.x,a.y+b.y,a.z+b.z),mul=(a,k)=>V(a.x*k,a.y*k,a.z*k);
 const interp=(a,b,t)=>plus(a,mul(sub(b,a),t)),norm=v=>Math.hypot(v.x,v.y,v.z),unit=v=>mul(v,1/(norm(v)||1)),dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
 const delta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
 const planar=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
 const sizes={actor:1,actor_b:.975,figure:1,senior:.94,child:.73};
 const walking=new Set(['walk','run','jog','backstep','sidestep','creep','tiptoe','carry','pull_case','push_cart']);
 const upper=new Set(['carry','phone_call','pull_case','push_cart','wave','point','talk','nod','beckon','head_shake','arms_crossed','read','listen','stop','hush','give','search','ask','explain']);
 const moves=a=>a==='idle'||walking.has(a)||upper.has(a);
 const cache=new WeakMap();
 function cycle(t,run){
   const x=((t%1+1)%1)*48,i=Math.floor(x)%48,k=(i+1)%48,u=x-Math.floor(x),[walk,running]=GaitCycles,pose={};
   for(const name in walk){
     const sample=j=>mix(mix(walk[name][i][j],walk[name][k][j],u),mix(running[name][i][j],running[name][k][j],u),run)*.0001;
     pose[name]=V(sample(0),sample(1),sample(2));
   }
   return pose;
 }
 function plan(o){
   if(!Object.hasOwn(sizes,o.model)||o.gait==='legacy')return null;
   const key=JSON.stringify([o.model,o.x,o.y,o.z,o.ry,o.action,o.scale,o.speed,o.phase,o.ease,o.path,o.keys,o.gait,o.stride,o.facing]);
   const old=cache.get(o);if(old?.key===key)return old.data;
   const enabled=o.path?.enabled&&o.path.points?.length>1;
   const end=Math.min(86400,Math.max(enabled?o.path.endFrame:0,...(o.keys||[]).filter(k=>k.x!=null||k.z!=null).map(k=>Math.round(k.time*24))));
   const stride=Math.max(1,Math.ceil(end/7200)),N=Math.ceil(end/stride);
   let data={end,stride,segments:[],moving:false};
   cache.set(o,{key,data});if(!end)return data;
   const raw=Array.from({length:N+1},(_,i)=>StagePaths.rawObject(o,Math.min(i*stride,end)/24));
   const goes=i=>i>0&&i<=N&&planar(raw[i],raw[i-1])>1e-6&&moves(raw[i-1].action);
   for(let i=1;i<=N;){
     if(!goes(i)){i++;continue}
     const lo=i-1;while(goes(i))i++;const hi=i-1;
     if(hi-lo<2)continue;
     const start=lo*stride,stop=Math.min(end,hi*stride),count=hi-lo;
     const at=j=>raw[clamp(j,lo,hi)];
     const arr=[],ramp=Math.min(count*.35,5/stride);
     let length=0,angle;
     for(let j=lo;j<=hi;j++){
       let f=j-lo;
       // Keep user timing anchors. Ease constant-speed entries and exits only.
       const easeEnds=!(enabled&&o.path.timing==='ease_in_out');
       if(easeEnds&&f<ramp)f*=f/ramp*(2-f/ramp);
       else if(easeEnds&&count-f<ramp){let v=(count-f)/ramp;f=count-ramp*v*v*(2-v)}
       const a=Math.floor(f)+lo,pt=interp(at(a),at(a+1),f%1);
       if(arr.length)length+=planar(pt,arr.at(-1));
       const auto=o.facing==='travel'||(o.facing!=='manual'&&(enabled?o.path.heading==='tangent':!(o.keys||[]).some(k=>k.ry!=null)));
       const span=Math.max(1,Math.round(5/stride));
       let desired=raw[j].ry*rad;
       if(auto){
         const d=sub(at(j+span),at(j-span));
         if(Math.hypot(d.x,d.z)>.000001)desired=Math.atan2(-d.x,-d.z)+(raw[j].action==='backstep'?Math.PI:0);
       }
       if(angle===undefined)angle=desired;
       angle+=delta(angle,desired);
       arr.push({...pt,d:length,a:angle,auto});
     }
     if(length<.008)continue;
     const body=sizes[o.model]*clamp(raw[lo].scale||1,.012,50);
     const speed=length*24/((stop-start)*body);
     const steps=[0],modes=[];
     for(let k=0;k<=count;k++){
       const a=arr[Math.max(0,k-4)],b=arr[Math.min(count,k+4)],v=(b.d-a.d)*24/Math.min(stop-start,(Math.min(count,k+4)-Math.max(0,k-4))*stride)/body;
       const state=raw[lo+k];
       let run=state.action==='run'?1:state.action==='jog'?.58:ease((v-1.8)/1.1);
       if(['creep','tiptoe','backstep','sidestep'].includes(state.action))run=0;
       modes.push(run);
       const bend=Math.abs(b.a-a.a);
       const step=clamp((.28+Math.min(v,1.7)*.255+run*.36)*clamp(o.stride||1,.6,1.35)/clamp(Math.sqrt(state.speed||1),.72,1.45),.19,.74+run*.41)*body;
       if(k)steps.push(steps[k-1]+(arr[k].d-arr[k-1].d)/step*(1+Math.min(.5,bend*.32)));
     }
     const total=steps.at(-1),n=clamp(Math.round(total),1,Math.min(count,2048));
     for(let k=0;k<=count;k++){
       let f=arr[k];f.step=steps[k]/total*n;
       f.run=modes.slice(Math.max(0,k-3),k+4).reduce((a,b)=>a+b,0)/(Math.min(count+1,k+4)-Math.max(0,k-3));
       f.slope=clamp((k<3?arr[Math.min(count,k+3)].a-f.a:f.a-arr[k-3].a)*.5,-.32,.32);
     }
     const anchors=[];let m=0;
     for(let j=0;j<=n;j++){
       while(m<count-1&&arr[m+1].step<j)m++;
       const p=arr[m],q=arr[m+1],w=clamp((j-p.step)/(q.step-p.step||1));
       anchors.push({...interp(p,q,w),a:mix(p.a,q.a,w)});
     }
     data.segments.push({start,stop,arr,anchors,n,speed,body,count});data.moving=true;
   }
   return data;
 }
 function state(o,time){
   const p=plan(o);if(!p?.moving)return null;
   const frame=time*24;
   let seg=p.segments.find(s=>frame>=s.start-1e-5&&frame<=s.stop+1e-5);
   if(!seg)return null;
   const x=clamp((frame-seg.start)/p.stride,0,seg.count),i=Math.min(seg.count-1,Math.floor(x)),w=x-i;
   const a=seg.arr[i],b=seg.arr[i+1],pt=interp(a,b,w);
   return {...pt,seg,frame,a:mix(a.a,b.a,w),step:mix(a.step,b.step,w),run:mix(a.run,b.run,w),slope:mix(a.slope,b.slope,w)};
 }
 function pivot(pre,next,frame){
   const arc=delta(pre.arr.at(-1).a,next.arr[0].a);
   const span=Math.min(next.start-pre.stop,Math.max(6,Math.ceil(Math.abs(arc)*10)));
   return {arc,t:clamp(1-(next.start-frame)/span)};
 }
 function object(o,time){
   const v=StagePaths.rawObject(o,time);
   if(!Object.hasOwn(sizes,o.model)||o.gait==='legacy')return v;
   const s=state(o,time);
   if(s)Object.assign(v,{x:s.x,y:s.y,z:s.z,ry:s.a/rad});
   else if(plan(o)?.moving){
     const a=plan(o).segments,pre=a.findLast(k=>k.stop<time*24),next=a.find(k=>k.start>time*24);
     const last=pre?.arr.at(-1),first=next?.arr[0];
     if(last?.auto||first?.auto){
       const h=last?.a??first.a;
       const spin=next&&pre?pivot(pre,next,time*24):null;
       v.ry=(h+(spin?spin.arc*ease(spin.t):0))/rad;
     }
   }
   return v;
 }
 function target(s,sign,run,phase,body,wide){
   const {anchors,n}=s.seg,u=s.step;
   const offset=(sign===1?0:1)^phase;
   const a=Math.floor((u-offset)/2)*2+offset,b=a+2;
   const contact=.56-.30*run;
   let start=a+contact,stop=b-contact;
   if(a<0)start=0;if(b>n)stop=n;
   const v=clamp((u-start)/Math.max(.001,stop-start)),t=ease(v);
   function foot(i){
     const k=clamp(i,0,n),p=anchors[k],cs=Math.cos(p.a),sn=Math.sin(p.a);
     const w=sign*(k===0||k===n?.119:.087)*body*wide;
     const f=(k===0||k===n?.025:.006)*body;
     return V(p.x+cs*w-sn*f,p.y,p.z-sn*w-cs*f);
   }
   const x=foot(a),y=foot(b),d=planar(x,y)/body;
   const lift=Math.min(1,d/.85)*Math.sin(Math.PI*v);
   const world=interp(x,y,t);
   const cs=Math.cos(s.a),sn=Math.sin(s.a),dx=world.x-s.x,dz=world.z-s.z;
   const yaw=mix(anchors[clamp(a,0,n)].a,anchors[clamp(b,0,n)].a,t)-s.a;
   return {x:(dx*cs-dz*sn)/body/wide,z:(-dx*sn-dz*cs)/body,yaw,v,lift,ground:world.y,locked:v<=0||v>=1};
 }
 function solve(hip,ank,pole){
   const dir=unit(sub(ank,hip)),l=clamp(norm(sub(ank,hip)),.021,.871999);
   const h=(.446**2-.426**2+l*l)/(2*l),p=sub(pole,hip);
   let bend=sub(p,mul(dir,dot(p,dir)));
   if(norm(bend)<1e-5)bend=V(0,0,1);
   return plus(hip,plus(mul(dir,h),mul(unit(bend),Math.sqrt(Math.max(0,.446**2-h*h)))));
 }
 function pose(source,o,sec){
   if(!source||source.gait==='legacy')return null;
   const p=plan(source),s=state(source,sec),action=o.action;
   if(!s){
     if(p?.moving&&moves(action)){
       const frame=sec*24,pre=p.segments.findLast(k=>k.stop<frame),next=p.segments.find(k=>k.start>frame);
       const rest=StageActions.pose('idle',sec);
       if(upper.has(action)){
         const gesture=StageActions.pose(action,o.motionTime??sec,1,o.phase);
         const w=ease(Math.min(o.actionTime??sec,pre?(frame-pre.stop)/24:1)/.2);
         for(const k in rest)if(/Shoulder|Elbow|Wrist|Hand|nose|head/.test(k))
           rest[k]=interp(rest[k],plus(rest.pelvis,sub(gesture[k],gesture.pelvis)),w);
       }
       if(!pre||!next||!pre.arr.at(-1).auto||!next.arr[0].auto)return rest;
       const {arc,t}=pivot(pre,next,frame);
       if(t<=0||Math.abs(arc)<.001)return rest;
       const width=o.model==='actor_b'?.88:1;
       for(const side of ['left','right']){
         const lead=arc>0?'right':'left',f=clamp(2*t-(side===lead?0:1));
         const a=arc*(ease(f)-ease(t)),c=Math.cos(a),sn=Math.sin(a);
         for(const joint of ['Ankle','Foot']){
           const v=rest[side+joint],x=v.x*width;
           v.x=(x*c-v.z*sn)/width;v.z=x*sn+v.z*c;
           v.y+=.055*Math.min(1,Math.abs(arc)*2)*Math.sin(f*Math.PI);
         }
         rest[side+'Knee']=solve(rest[side+'Hip'],rest[side+'Ankle'],V(0,.08,1));
       }
       return rest;
     }
     if(!walking.has(action))return null;
     if(!['walk','jog','run'].includes(action))return null;
     const r=action==='run'?1:action==='jog'?.58:0;
     return cycle((o.motionTime??sec)/mix(1.075,.74,r)+(o.phase||0),r);
   }
   const {start,stop,n}=s.seg,body=sizes[o.model]*clamp(o.scale||1,.012,50),wide=o.model==='actor_b'?.88:1;
   const phase=(o.phase||0)%1>=.5?1:0,run=s.run;
   const weight=ease(Math.min(s.frame-start,stop-s.frame)/Math.min(6,(stop-start)/2));
   const idle=StageActions.pose('idle',sec);
   const mo=cycle((s.step+phase)/2,run);
   const out={};
   for(const k in idle)out[k]=interp(idle[k],mo[k],weight);
   const turn=s.slope*weight;
   for(const k of ['head','nose','neck','chest','leftShoulder','rightShoulder','leftElbow','rightElbow','leftWrist','rightWrist','leftHand','rightHand']){
     const v=out[k],d=sub(v,out.pelvis),ang=turn*(k==='nose'||k==='head'?1.4:.55);
     v.x=out.pelvis.x+d.x*Math.cos(ang)-d.z*Math.sin(ang)-turn*d.y*.26;
     v.z=out.pelvis.z+d.x*Math.sin(ang)+d.z*Math.cos(ang);
   }
   if(upper.has(action)){
     const perf=StageActions.pose(action,o.motionTime??o.actionTime,1,o.phase);
     const w=ease((o.actionTime||0)/.18);
     for(const k in out)if(/Shoulder|Elbow|Wrist|Hand|nose|head/.test(k))out[k]=interp(out[k],plus(out.pelvis,sub(perf[k],perf.pelvis)),w);
   }
   const feet=[];let drop=action==='creep'?.16*weight:0;
   for(const [side,sign] of [['left',1],['right',-1]]){
     const foot=target(s,sign,run,phase,body,wide);
     const ankle=mo[side+'Ankle'],toe=mo[side+'Foot'];
     const lift=foot.lift*(.06+Math.max(0,ankle.y-.079)*.7+run*.045);
     const ground=(foot.ground-s.y)/body;
     const y=mix(.078,.083,weight)+lift+ground+(action==='tiptoe'?.044*weight:0);
     const pos=V(foot.x,y,foot.z);
     const hip=out[side+'Hip'];
     const dx=pos.x-hip.x,dz=pos.z-hip.z;
     const range=Math.hypot(dx,dz);
     if(range>.66){pos.x=hip.x+dx*.66/range;pos.z=hip.z+dz*.66/range}
     const reach=Math.sqrt(Math.max(.01,.870**2-(pos.x-hip.x)**2-(pos.z-hip.z)**2));
     drop=Math.max(drop,hip.y-pos.y-reach);
     const dy=clamp((toe.y-ankle.y+.035)*foot.lift-.035,-.148,.11);
     const dzFoot=Math.sqrt(Math.max(.0001,.154**2-dy*dy));
     const tip=V(pos.x-Math.sin(foot.yaw)*dzFoot,Math.max(ground+.048,pos.y+dy),pos.z+Math.cos(foot.yaw)*dzFoot);
     feet.push({side,pos,tip,locked:foot.locked});
   }
   for(const k in out)out[k].y-=drop;
   for(const {side,pos,tip} of feet){
     const hip=out[side+'Hip'],pole=out[side+'Knee'];
     out[side+'Knee']=solve(hip,pos,V(hip.x+(pos.x-hip.x)*.5,hip.y-.4,hip.z+.55+pole.z*.13));
     out[side+'Ankle']=pos;out[side+'Foot']=tip;
   }
   return out;
 }
 return {object,pose,plan,state,cycle};
})();
StagePaths.rawObject=StagePaths.object;
StagePaths.object=Gait.object;

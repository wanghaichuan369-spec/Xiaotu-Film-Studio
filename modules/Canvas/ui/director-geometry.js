/* Adapted from the studio's metre-scale JingXu scene and pose models. */
const modelLibrary={};
// An original, metre-scaled blocking rig. Clip time stays independent of scene transforms.
(() => {
  'use strict';
  const FPS=24, TAU=2*Math.PI;
  const finite=(v,d=0)=>typeof v==='number'&&Number.isFinite(v)?v:d;
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const sat=v=>clamp(v,0,1);
  const mix=(a,b,t)=>a+(b-a)*t;
  const smooth=t=>t*t*(3-2*t);
  const ramp=(t,a,b)=>smooth(sat((t-a)/(b-a)));
  const rampHold=(t,a,b,c,d)=>ramp(t,a,b)*(1-ramp(t,c,d));
  const deg=n=>n*Math.PI/180;
  const pt=(x,y,z)=>({x,y,z});
  const plus=(a,b)=>pt(a.x+b.x,a.y+b.y,a.z+b.z);
  const minus=(a,b)=>pt(a.x-b.x,a.y-b.y,a.z-b.z);
  const mul=(a,n)=>pt(a.x*n,a.y*n,a.z*n);
  const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
  const norm=a=>Math.hypot(a.x,a.y,a.z);
  const unit=a=>mul(a,1/(norm(a)||1));
  const rotate=(v,pitch=0,yaw=0,roll=0)=>{
    const p=deg(pitch),h=deg(yaw),r=deg(roll);
    const py=v.y*Math.cos(p)-v.z*Math.sin(p), pz=v.y*Math.sin(p)+v.z*Math.cos(p);
    const rx=v.x*Math.cos(r)-py*Math.sin(r), ry=v.x*Math.sin(r)+py*Math.cos(r);
    return pt(rx*Math.cos(h)+pz*Math.sin(h),ry,pz*Math.cos(h)-rx*Math.sin(h));
  };
  const frameToTime=f=>Math.max(0,Math.round(finite(f)))/FPS;
  const timeToFrame=t=>Math.max(0,Math.round(finite(t)*FPS));
  const largestFrame=d=>Math.max(1,Math.floor(Math.max(0,finite(d))*FPS+.5))-1;
  const defaults={x:0,y:0,z:0,rx:0,ry:0,rz:0,scale:1,yaw:0,pitch:0,roll:0,focal:0,speed:1,phase:0,
    armL:0,armR:0,elbowL:0,elbowR:0,kneeL:0,kneeR:0,headTilt:0,bodyLean:0};
  const angles=new Set(['rx','ry','rz','yaw','pitch','roll']);
  function easing(k){return k==='linear'||k==='hold'?k:'smooth';}
  const curve=(kind,t)=>kind==='linear'?t:kind==='hold'?0:smooth(t);
  // Integral of the easing curve over [0,t], used to keep action playback continuous when speed is keyed.
  const area=(kind,t)=>kind==='linear'?t*t/2:kind==='hold'?0:t*t*t*(1-t/2);
  function valueAt(k,a,b,time){
    if(!b||a.time>=b.time||time<=a.time)return a.value;
    const t=sat((time-a.time)/(b.time-a.time));
    let delta=b.value-a.value;
    if(angles.has(k))delta=((delta%360+540)%360)-180;
    return a.value+delta*curve(a.ease,t);
  }
  function speedArea(knots,start,end){
    let total=0;
    for(let i=0;i<knots.length;i++){
      const a=knots[i],b=knots[i+1];
      const lo=Math.max(start,a.time),hi=Math.min(end,b?b.time:end);
      if(hi<=lo)continue;
      total+=(hi-lo)*a.value;
      if(b){const span=b.time-a.time;total+=span*(b.value-a.value)*(area(a.ease,(hi-a.time)/span)-area(a.ease,(lo-a.time)/span));}
    }
    return total;
  }
  function sample(source={},seconds=0){
    const time=Math.max(0,finite(seconds)),out={...defaults,...source};
    out.action=source.action||'idle';out.phase=finite(source.phase);
    out.speed=Math.max(0,finite(source.speed,1));
    if(!source.keys?.length){out.actionTime=time;out.motionTime=time*out.speed;return out;}
    const keys=source.keys.filter(k=>k&&Number.isFinite(k.time)).slice().sort((a,b)=>a.time-b.time);
    const tracks=new Map(), speedTrack=[], startEase=easing(source.ease);
    let actionStart=0;
    for(const key of keys){
      const kt=frameToTime(timeToFrame(key.time));
      if(kt<=time+1e-8){
        if(typeof key.action==='string'&&key.action&&key.action!==out.action){out.action=key.action;actionStart=kt;}
        if(typeof key.color==='string')out.color=key.color;
      }
      for(const name of Object.keys(key)){
        if(!Object.prototype.hasOwnProperty.call(defaults,name)||!Number.isFinite(key[name]))continue;
        const knot={time:kt,value:name==='speed'?Math.max(0,key[name]):key[name],ease:easing(key.ease)};
        if(!tracks.has(name))tracks.set(name,{a:{time:0,value:name==='speed'?Math.max(0,finite(source[name],1)):finite(source[name],defaults[name]),ease:startEase},b:null});
        const track=tracks.get(name);
        if(kt<=time+1e-8)track.a=knot;
        else if(!track.b||track.b.time===kt)track.b=knot;
        if(name==='speed'){
          if(speedTrack.length&&speedTrack[speedTrack.length-1].time===kt)speedTrack.pop();
          speedTrack.push(knot);
        }
      }
    }
    for(const [name,{a,b}] of tracks)out[name]=valueAt(name,a,b,time);
    if(speedTrack.length&&speedTrack[0].time>0)speedTrack.unshift({time:0,value:Math.max(0,finite(source.speed,1)),ease:startEase});
    out.actionTime=Math.max(0,time-actionStart);
    out.motionTime=speedTrack.length?speedArea(speedTrack,actionStart,time):out.actionTime*out.speed;
    return out;
  }
  modelLibrary.StageAnim={FPS,frameToTime,timeToFrame,largestFrame,sample};

  // Arm positions are (out from shoulder, up, forward). Feet are world-local targets above the floor.
  function base(){
    return {rootX:0,rootY:.925,rootZ:0,pitch:0,roll:0,twist:0,heading:0,headPitch:0,headYaw:0,headRoll:0,shoulderLift:0,
      L:[.054,-.535,.038],R:[.054,-.535,.038],LP:[.4,-.1,-.4],RP:[.4,-.1,-.4],
      lf:[.119,.078,.025],rf:[-.119,.078,.025],lfAngle:0,rfAngle:0};
  }
  function solve(origin,target,pole,l1,l2){
    const vec=minus(target,origin),d=clamp(norm(vec),Math.abs(l1-l2)+1e-5,l1+l2-1e-5);
    const forward=norm(vec)>1e-7?unit(vec):pt(0,-1,0);
    let bend=minus(pole,mul(forward,dot(pole,forward)));
    if(norm(bend)<1e-5){const alt=Math.abs(forward.y)>.7?pt(0,0,1):pt(0,1,0);bend=minus(alt,mul(forward,dot(alt,forward)));}
    const h=(l1*l1-l2*l2+d*d)/(2*d);
    return [plus(origin,plus(mul(forward,h),mul(unit(bend),Math.sqrt(Math.max(0,l1*l1-h*h))))),plus(origin,mul(forward,d))];
  }
  function positions(q){
    const o=pt(q.rootX,q.rootY,q.rootZ),j={pelvis:o};
    const trunk=(x,y,z)=>plus(o,rotate(pt(x,y,z),q.pitch,q.twist,q.roll));
    j.chest=trunk(0,.365,.012);j.neck=trunk(0,.54,.006);
    const skull=(x,y,z)=>plus(j.neck,rotate(rotate(pt(x,y,z),q.headPitch,q.headYaw,q.headRoll),q.pitch,q.twist,q.roll));
    j.head=skull(0,.142,.006);j.nose=skull(0,.125,.132);
    for(const [name,side,s,fk,fa] of [['left','L',1,'lf','lfAngle'],['right','R',-1,'rf','rfAngle']]){
      const sh=trunk(s*.192,.468+q.shoulderLift,0),arm=q[side],ap=q[side+'P'];
      const aim=plus(sh,rotate(pt(s*arm[0],arm[1],arm[2]),q.pitch,q.twist,q.roll));
      const [elbow,wrist]=solve(sh,aim,rotate(pt(s*ap[0],ap[1],ap[2]),q.pitch,q.twist,q.roll),.291,.254);
      j[name+'Shoulder']=sh;j[name+'Elbow']=elbow;j[name+'Wrist']=wrist;
      j[name+'Hand']=plus(wrist,mul(unit(minus(wrist,elbow)),.085));
      const hip=plus(o,pt(s*.095,0,0)),foot=q[fk];
      const [knee,ankle]=solve(hip,pt(...foot),pt(s*.13,.08,1),.446,.426);
      j[name+'Hip']=hip;j[name+'Knee']=knee;j[name+'Ankle']=ankle;
      const toe=plus(ankle,rotate(pt(s*.012,-.04,.152),q[fa]));
      toe.y=Math.max(.012,toe.y);j[name+'Foot']=toe;
    }
    if(q.heading)for(const k in j)j[k]=rotate(j[k],0,q.heading,0);
    return j;
  }
  const actions=[],clips=new Map();
  function clip(id,label,group,description,duration,loop,perform){
    const spec={id,label,group,description,duration,loop};actions.push(spec);clips.set(id,{...spec,perform});
  }
  const move='移动与步法', level='身体与重心', gest='手势与交流', acting='情绪表演', daily='日常与工作', pair='双人配合', dance='节奏与舞台';
  function addArm(q,side,dx,dy,dz){q[side]=[q[side][0]+dx,q[side][1]+dy,q[side][2]+dz];}
  const both=(q,x,y,z)=>{q.L=[x,y,z];q.R=[x,y,z];};
  function armBlend(q,side,to,t){q[side]=q[side].map((v,k)=>mix(v,to[k],t));}
  function sit(q,t=1){
    q.rootY-=.37*t;q.rootZ-=.14*t;q.pitch+=7*t;
    q.lf[2]+=.17*t;q.rf[2]+=.15*t;q.lf[0]+=.035*t;q.rf[0]-=.035*t;
    armBlend(q,'L',[-.015,-.32,.22],t);armBlend(q,'R',[-.015,-.32,.22],t);
  }
  function squat(q,t=1){
    q.rootY-=.41*t;q.rootZ-=.09*t;q.pitch+=27*t;q.lf[0]+=.065*t;q.rf[0]-=.065*t;
    armBlend(q,'L',[.02,-.115,.42],t);armBlend(q,'R',[.02,-.115,.42],t);
  }
  function stride(q,t,{reach=.245,lift=.09,bob=.034,swing=.24,lean=4,back=1,sneak=0}={}){
    const a=TAU*t,w=Math.sin(a),c=Math.cos(a);
    q.rootY-=bob*(.5+.5*Math.cos(2*a))+sneak;q.rootX+=.025*w;q.pitch+=lean;q.twist-=7*w;q.roll+=1.8*c;
    for(const [side,f,s] of [['L','lf',1],['R','rf',-1]]){
      const step=w*s,up=Math.max(0,c*s);
      q[f][2]+=step*reach*back;q[f][1]+=lift*up;q[f+'Angle']=-11*up;
      q[side]=[.078,-.47+swing*.30*Math.max(0,-step),.075-step*swing*back]; 
    }
  }
  clip('idle','自然站立',level,'双脚着地，胸口随呼吸微微起伏。',3.4,true,(q,t)=>{q.rootY+=.004*Math.sin(TAU*t);q.pitch+=.55*Math.sin(TAU*t);});
  clip('weight_shift','换脚站立',level,'重量在两只脚之间交替，肩胯反向倾斜。',3.2,true,(q,t)=>{const w=Math.sin(TAU*t);q.rootX+=.084*w;q.roll-=5*w;q.rf[1]+=.033*Math.max(0,w);q.lf[1]+=.033*Math.max(0,-w);});
  clip('walk','自然步行',move,'双臂与对侧腿交替摆动。用位置关键帧安排路线。',1.18,true,(q,t)=>stride(q,t));
  clip('run','奔跑',move,'身体前倾、屈肘摆臂，蹬地后双脚短暂腾空。',.77,true,(q,t)=>{stride(q,t,{reach:.38,lift:.21,bob:.066,swing:.30,lean:20});const w=Math.sin(TAU*t);q.rootY+=.1*Math.abs(w);for(const [s,n] of [['L',1],['R',-1]])q[s]=[.09,-.23-.16*w*n,.13-.31*w*n];});
  clip('jog','慢跑',move,'短步小幅弹跳，前臂保持弯曲节奏。',.94,true,(q,t)=>{stride(q,t,{reach:.23,lift:.13,bob:.063,swing:.16,lean:10});const w=Math.sin(TAU*t);q.L=[.06,-.25,.18-.17*w];q.R=[.06,-.25,.18+.17*w];});
  clip('backstep','倒退',move,'向后交替试探落脚，上身稍微后仰。',1.45,true,(q,t)=>{stride(q,t,{reach:.23,lift:.065,swing:.12,lean:-7,back:-1});q.headYaw=-18;});
  clip('sidestep','侧向并步',move,'重心先移向一侧，外侧脚迈开，另一脚跟上。',1.35,true,(q,t)=>{const w=Math.sin(TAU*t);q.rootX=.1*w;q.roll=-5*w;q.rootY-=.045;q.lf[0]+=.19*(1+Math.sin(TAU*t))*.5;q.rf[0]+=.10*(1-Math.cos(TAU*t))*.5;q.lf[1]+=.075*Math.max(0,Math.cos(TAU*t));q.rf[1]+=.065*Math.max(0,-Math.cos(TAU*t));both(q,.13,-.44,.06);});
  clip('tiptoe','踮脚轻走',move,'脚跟抬起，短步落地，双手轻抬保持平衡。',1.65,true,(q,t)=>{stride(q,t,{reach:.15,lift:.055,swing:.09,bob:.012,lean:7});q.lf[1]+=.058;q.rf[1]+=.058;q.lfAngle+=23;q.rfAngle+=23;both(q,.17,-.30,.23);});
  clip('creep','低身潜行',move,'髋膝保持弯曲，上身压低，手臂靠前。',1.74,true,(q,t)=>{stride(q,t,{reach:.22,lift:.085,bob:.016,sneak:.20,lean:23,swing:.10});q.L=[.10,-.19,.33];q.R=[.14,-.34,.10];q.headPitch=-15;});
  clip('stairs_up','迈上台阶',move,'依次抬膝，脚掌朝前方的高一级落点伸出。',1.65,true,(q,t)=>{stride(q,t,{reach:.16,lift:.285,bob:.052,swing:.19,lean:16});q.rootY-=.045;q.headPitch=5;});
  clip('stairs_down','下台阶',move,'脚跟先向下一级试探，双臂外张控制重心。',1.75,true,(q,t)=>{stride(q,t,{reach:.25,lift:.05,bob:.09,swing:.09,lean:-5});const c=Math.cos(TAU*t);q.lf[1]+=.16*Math.max(0,-c);q.rf[1]+=.16*Math.max(0,c);both(q,.27,-.34,.09);q.headPitch=15;});
  clip('ladder','攀爬梯子',move,'两手交替够高处，膝盖轮流抬起靠近梯面。',1.9,true,(q,t)=>{const w=Math.sin(TAU*t);q.rootY-=.14;q.pitch=11;q.L=[.005,.12+.24*w,.31];q.R=[.005,.12-.24*w,.31];q.lf[1]+=.20*(1-w)/2;q.rf[1]+=.20*(1+w)/2;q.lf[2]=q.rf[2]=.19;q.headPitch=-19;});
  clip('turn','转身回看',move,'先转头寻找目标，再由肩和脚完成半转身。',1.55,false,(q,t)=>{q.heading=165*ramp(t,.2,.94);q.headYaw=52*rampHold(t,0,.29,.53,.93);q.twist=18*rampHold(t,.1,.35,.66,.96);q.rf[1]+=.13*rampHold(t,.18,.34,.49,.64);q.lf[1]+=.10*rampHold(t,.52,.66,.76,.91);});
  clip('jump','原地起跳',move,'下蹲蓄力、双脚离地，落地后屈膝吸收冲击。',1.45,false,(q,t)=>{const load=rampHold(t,0,.24,.27,.42)+.63*rampHold(t,.68,.79,.82,1);squat(q,.62*load);const air=Math.max(0,1-((t-.55)/.205)**2);q.rootY+=.32*air;q.lf[1]+=.38*air;q.rf[1]+=.35*air;q.lf[2]-=.13*air;q.rf[2]-=.08*air;armBlend(q,'L',[.26,.31,.10],air);armBlend(q,'R',[.26,.31,.10],air);});
  clip('stumble','踉跄站稳',move,'身体向前失衡，急迈一步张开手臂再收回。',1.55,false,(q,t)=>{const a=rampHold(t,.03,.38,.50,.97);q.rootY-=.14*a;q.rootX-=.10*a;q.pitch=30*a;q.roll=-11*a;q.rf[2]+=.39*a;q.rf[1]+=.14*rampHold(t,.05,.21,.29,.44);armBlend(q,'L',[.42,-.04,.2],a);armBlend(q,'R',[.22,.14,.32],a);});
  clip('sit','坐着',level,'髋部下降，膝盖朝前，双手自然放在大腿附近。',3.1,true,(q,t)=>{sit(q);q.pitch+=1.5*Math.sin(TAU*t);});
  clip('sit_down','坐下',level,'向后移重心，下沉髋部至座面，双手落到膝旁。',1.65,false,(q,t)=>{sit(q,ramp(t,.06,.92));q.pitch+=13*rampHold(t,0,.28,.55,1);});
  clip('stand_up','从椅子起身',level,'由坐姿先俯身，再伸髋起立。',1.8,false,(q,t)=>{sit(q,1-ramp(t,.21,.91));q.pitch+=22*rampHold(t,0,.26,.49,.95);q.rootZ+=.095*rampHold(t,.05,.26,.47,.9);});
  clip('crouch','下蹲观察',level,'屈膝压低身体，伸手维持平衡并稍微探头。',1.4,false,(q,t)=>{const a=ramp(t,0,.83);squat(q,a);q.headYaw=23*ramp(t,.47,1);});
  clip('kneel','单膝跪地',level,'一脚前踏，后侧膝盖落低，保持单膝支撑。',1.65,false,(q,t)=>{const a=ramp(t,.04,.93);q.rootY-=.43*a;q.rf[2]-=.43*a;q.rfAngle+=45*a;q.lf[2]+=.27*a;q.pitch=9*a;armBlend(q,'L',[-.025,-.35,.25],a);q.rootX+=.045*a;});
  clip('lean_wall','靠墙休息',level,'偏向一侧肩膀承重，外侧脚前伸并放松。',2.9,true,(q,t)=>{q.rootX=.105;q.roll=-13;q.rootY-=.065;q.lf[0]+=.18;q.rf[2]+=.21;q.R=[-.13,-.25,.16];q.headRoll=8+1.5*Math.sin(TAU*t);});
  clip('arms_crossed','抱臂站立',level,'前臂交叠在胸口，重心静落在一条腿上。',2.9,true,(q,t)=>{q.L=[-.32,-.13,.14];q.R=[-.315,-.18,.12];q.rootX=.045;q.headYaw=5*Math.sin(TAU*t);});
  clip('balance','单脚平衡',level,'一腿提膝，双臂水平展开，身体微调以站稳。',2.6,true,(q,t)=>{q.rootX=.07;q.rf[1]=.39;q.rf[2]=.19;q.rf[0]=-.19;both(q,.50,.01,.045);q.roll=3*Math.sin(TAU*t);q.rootY-=.03;});
  clip('bow','鞠躬',gest,'躯干前屈并短暂停住，然后回到直立。',2,false,(q,t)=>{const a=rampHold(t,.05,.38,.60,.98);q.pitch=44*a;q.rootZ=-.07*a;q.headPitch=9*a;both(q,.02,-.51,.06);});
  clip('wave','挥手招呼',gest,'一只手举到肩上方，由手肘带动左右挥动。',1.4,true,(q,t)=>{const w=Math.sin(TAU*t);q.R=[.19+.13*w,.25+.04*Math.cos(TAU*t),.13];q.RP=[.52,-.25,.05];q.headRoll=-4;});
  clip('beckon','招手示意靠近',gest,'手臂向前招引，手腕在胸前反复回收。',1.15,true,(q,t)=>{const w=(1-Math.cos(TAU*t))/2;q.R=[.02,-.06+.19*w,.42-.25*w];q.RP=[.32,-.43,0];q.pitch=7;});
  clip('stop','抬手示停',gest,'手从身侧迅速抬起，掌位停在身前。',1.05,false,(q,t)=>{const a=ramp(t,0,.42);armBlend(q,'R',[.015,.055,.445],a);q.RP=[.39,-.36,0];q.roll=4*a;});
  clip('point','指向远处',gest,'手臂伸向画侧，头部与胸口跟着转向目标。',1.45,false,(q,t)=>{const a=ramp(t,.03,.70);armBlend(q,'L',[.43,.05,.28],a);q.twist=16*a;q.headYaw=25*a;q.headPitch=-5*a;});
  clip('hush','示意安静',gest,'手抬到嘴前停住，头部微微前倾。',1.35,false,(q,t)=>{const a=ramp(t,.04,.66);armBlend(q,'R',[-.15,.15,.13],a);q.pitch=4*a;q.headPitch=6*a;});
  clip('clap','鼓掌',gest,'双手在胸前接合并分开，保持清晰的拍点。',.70,true,(q,t)=>{const w=(1-Math.cos(TAU*t))/2;both(q,mix(-.185,.03,w),-.065,.29+.035*w);q.twist=2*Math.sin(TAU*t);});
  clip('cheer','举手欢呼',gest,'双手高举，身体随兴奋的重心一同上提。',1.5,true,(q,t)=>{const w=(1-Math.cos(TAU*t))/2;both(q,.23,.27+.18*w,.065);q.rootY-=.06*(1-w);q.headPitch=-12;q.lf[1]+=.04*w;q.rf[1]+=.04*w;});
  clip('nod','点头应答',gest,'头部两次向前应答，肩膀保持安定。',1.2,true,(q,t)=>{q.headPitch=3+13*(1-Math.cos(TAU*t))/2;q.pitch=2;});
  clip('head_shake','摇头拒绝',gest,'视线随头部左右摆动，身体维持正面。',1.25,true,(q,t)=>{q.headYaw=28*Math.sin(TAU*t);q.headRoll=2.5*Math.sin(TAU*t);});
  clip('count_off','手势说明层次',gest,'一手在身前分三拍依次横向指示。',2.7,true,(q,t)=>{const w=t<.78?Math.min(2,Math.floor(t/.26)):0;const lift=Math.sin(Math.PI*((t%.26)/.26));q.R=[-.20+.16*w,-.12+.09*lift,.29];q.L=[-.06,-.21,.19];q.headYaw=-10+8*w;});
  clip('shrug','耸肩摊手',acting,'双肩同时抬起，手臂向两侧摊开，随后放松。',2.1,false,(q,t)=>{const a=rampHold(t,0,.34,.63,1);q.shoulderLift=.062*a;armBlend(q,'L',[.24,-.14,.23],a);armBlend(q,'R',[.24,-.14,.23],a);q.headRoll=9*a;});
  clip('think','托腮思考',acting,'一手扶住另一只手肘，手靠下巴，头部略倾。',3.5,true,(q,t)=>{q.R=[-.13,.09,.135];q.L=[-.32,-.23,.095];q.headRoll=-7;q.headPitch=9+2*Math.sin(TAU*t);q.rootX=-.045;});
  clip('startle','受惊退缩',acting,'双手突然护到脸前，同时缩肩退半步。',1.8,false,(q,t)=>{const w=rampHold(t,.1,.24,.50,.98);q.rootZ=-.12*w;q.rootY-=.13*w;q.rf[2]-=.24*w;q.shoulderLift=.04*w;armBlend(q,'L',[.07,.13,.25],w);armBlend(q,'R',[.03,.04,.31],w);q.pitch=-12*w;});
  clip('shiver','打冷颤',acting,'前臂收近胸口，双肩快速交替微颤。',1.05,true,(q,t)=>{const w=Math.sin(TAU*t*3);q.L=[-.25,-.11,.12];q.R=[-.27,-.15,.10];q.shoulderLift=.033+.008*w;q.roll=2.0*w;q.headRoll=-1.5*w;q.pitch=9;});
  clip('cry','掩面啜泣',acting,'双手遮面，头垂低，呼吸带动肩膀起落。',2.2,true,(q,t)=>{both(q,-.12,.135,.15);q.headPitch=24;q.pitch=13+3*Math.sin(TAU*t);q.shoulderLift=.02+.016*Math.abs(Math.sin(TAU*t));});
  clip('laugh','捧腹大笑',acting,'一手扶腹，另一手靠近胸口，躯干起伏。',1.4,true,(q,t)=>{const w=Math.sin(TAU*t);q.L=[-.17,-.29,.145];q.R=[-.12,-.10,.20];q.pitch=14+7*w;q.headPitch=-7+4*w;q.rootY-=.035*(1+w);});
  clip('weary','疲惫喘息',acting,'俯身把手撑在靠近膝盖的位置，肩背有呼吸起伏。',2.25,true,(q,t)=>{q.rootY-=.16;q.pitch=44+3*Math.sin(TAU*t);both(q,.0,-.35,-.24);q.headPitch=3;q.lf[0]+=.065;q.rf[0]-=.065;});
  clip('search','环顾寻找',acting,'先向一侧张望，回过中间，再探向另一侧。',3.35,true,(q,t)=>{q.headYaw=56*Math.sin(TAU*t);q.twist=15*Math.sin(TAU*t-.28);q.headPitch=-3+4*Math.cos(TAU*t);q.R=[.02,.18,.12];});
  clip('listen_close','侧耳倾听',acting,'向一侧倾头，一手靠近耳边，身体稍向前探。',2.4,true,(q,t)=>{q.R=[.005,.14,.015];q.headRoll=16;q.headYaw=-22;q.pitch=9+1.8*Math.sin(TAU*t);});
  clip('carry','双手搬物',daily,'双臂在腰胸间围住物件，抬腿时躯干保持稳定。',1.5,true,(q,t)=>{stride(q,t,{reach:.17,lift:.052,bob:.02,swing:0,lean:-4});both(q,-.015,-.25,.30);q.lf[0]+=.035;q.rf[0]-=.035;});
  clip('pick_up','拾起地上物件',daily,'屈髋下探，一手接近地面后将物件带回身侧。',2.1,false,(q,t)=>{const down=rampHold(t,0,.43,.53,.96);squat(q,.87*down);q.pitch+=37*down;q.twist=-15*down;q.R=[.015,-.50+.24*down,.05+.36*down];q.headPitch=15*down;armBlend(q,'R',[-.025,-.29,.22],ramp(t,.58,1));});
  clip('set_down','放下手中物件',daily,'从双手托持开始，弯腰送到低处后松手收回。',2.25,false,(q,t)=>{const down=rampHold(t,0,.50,.62,.97);squat(q,.73*down);q.pitch+=20*down;const release=ramp(t,.62,.90);both(q,mix(-.055,.10,release),mix(-.19,-.49,release)+.02*down,.32*(1-release));});
  clip('reach_high','伸手够高处',daily,'脚跟抬起，单臂向头顶斜上方伸长。',1.65,false,(q,t)=>{const a=ramp(t,.02,.80);armBlend(q,'L',[.08,.49,.16],a);q.roll=-10*a;q.headPitch=-29*a;q.lf[1]+=.066*a;q.rf[1]+=.05*a;q.lfAngle=25*a;q.rfAngle=18*a;});
  clip('read','手捧书阅读',daily,'两手托住打开的书，低头阅读并逐行移动视线。',3.2,true,(q,t)=>{both(q,-.06,-.18,.30);q.headPitch=19;q.headYaw=6*Math.sin(TAU*t);q.pitch=4;});
  clip('write','坐姿书写',daily,'一手压纸，一手在桌面附近做连续短笔画。',1.7,true,(q,t)=>{sit(q);q.pitch=20;q.headPitch=16;q.L=[-.045,-.23,.30];q.R=[-.16+.045*Math.sin(TAU*t),-.24+.018*Math.sin(3*TAU*t),.35+.025*Math.cos(2*TAU*t)];});
  clip('type','键盘输入',daily,'坐定后伸出双前臂，两手交错敲击。',1.15,true,(q,t)=>{sit(q);q.pitch=8;q.L=[-.035,-.23+.027*Math.sin(TAU*t*2),.33];q.R=[-.04,-.235-.025*Math.sin(TAU*t*2),.335];q.headPitch=8;});
  clip('phone_call','接听电话',daily,'一手举到耳侧，头部间歇点动，另一手自然放松。',2.3,true,(q,t)=>{q.R=[.026,.136,.032];q.headRoll=6;q.headPitch=4+3*Math.sin(TAU*t);q.rootX=.045;});
  clip('text_phone','低头看手机',daily,'双手在胸前靠拢，低头滑动右手。',2.05,true,(q,t)=>{q.L=[-.125,-.15,.24];q.R=[-.145,-.15+.035*Math.sin(TAU*t),.22+.018*Math.cos(TAU*t)];q.headPitch=25;q.pitch=5;});
  clip('drink','端杯饮水',daily,'从腰前举杯至口边，仰头饮用，再放回。',2.5,false,(q,t)=>{const a=rampHold(t,.08,.45,.67,.98);q.R=[-.03-.115*a,-.28+.417*a,.23-.09*a];q.headPitch=-12*a;});
  clip('pour','倾倒饮品',daily,'一手托杯，另一手先抬高再倾向杯口。',2.25,false,(q,t)=>{const a=rampHold(t,.08,.42,.69,.97);q.L=[-.09,-.22,.30];q.R=[-.13-.20*a,-.20+.25*a,.29+.02*a];q.RP=[.46,-.16,0];q.headPitch=14;});
  clip('open_door','转把手开门',daily,'伸手至腰高，短暂转动，随后引门回身。',2.05,false,(q,t)=>{const reach=rampHold(t,.05,.30,.75,.97),pull=rampHold(t,.40,.68,.75,.96);armBlend(q,'R',[.01+.18*pull,-.31,.41-.32*pull],reach);q.twist=-23*pull;q.rf[2]-=.20*pull;q.headYaw=-12*pull;});
  clip('push_cart','推行手推车',daily,'双臂向前支撑，身体随步伐持续向前倾。',1.35,true,(q,t)=>{stride(q,t,{reach:.20,lift:.065,bob:.017,swing:0,lean:17});both(q,0,-.23,.42);});
  clip('pull_case','拉着行李',daily,'一只手留在身体后方，另一手随步伐摆动。',1.3,true,(q,t)=>{stride(q,t,{reach:.22,lift:.07,swing:.18,lean:5});q.R=[.105,-.39,-.29];q.twist-=9;q.headYaw=-7;});
  clip('sweep','扫地',daily,'两手上下错开握杆，带动上身往复扫动。',1.75,true,(q,t)=>{const w=Math.sin(TAU*t);q.pitch=15;q.twist=18*w;q.L=[-.15+.09*w,-.19,.25];q.R=[-.16-.14*w,-.34,.32];q.rootX=.07*w;q.headPitch=16;});
  clip('camera_eye','举相机取景',daily,'两肘分开托住相机，眼睛贴近取景位置。',1.75,false,(q,t)=>{const a=ramp(t,.04,.66);armBlend(q,'L',[-.11,.15,.22],a);armBlend(q,'R',[-.12,.14,.19],a);q.headRoll=5*a;q.headPitch=5*a;});
  clip('talk','交谈陈述',pair,'手在对话对象前方画出小弧线，另一手随句尾接应。',2.15,true,(q,t)=>{const w=Math.sin(TAU*t);q.R=[-.015+.10*w,-.17+.12*Math.cos(TAU*t),.25+.07*w];q.L=[.025,-.34-.07*Math.cos(TAU*t),.15];q.twist=5*w;q.headPitch=3*Math.sin(2*TAU*t);});
  clip('listen','面对面聆听',pair,'双手低交于腹前，头部间歇轻点，身体略向前。',3.0,true,(q,t)=>{q.L=[-.19,-.34,.115];q.R=[-.19,-.37,.11];q.pitch=4;q.headPitch=2+8*rampHold(t,.3,.47,.53,.73);});
  clip('ask','提问',pair,'上身微微前探，单手掌位向上抬起，停下等候。',1.85,false,(q,t)=>{const a=ramp(t,.03,.65);q.pitch=9*a;q.headRoll=-7*a;armBlend(q,'R',[.06,-.10,.30],a);});
  clip('explain','两手比划说明',pair,'两臂在胸前拉开距离，再收拢来描述形状或尺度。',2.4,true,(q,t)=>{const w=(1-Math.cos(TAU*t))/2;both(q,-.12+.40*w,-.11+.055*w,.29);q.headYaw=11*Math.sin(TAU*t);});
  clip('give','向对方递出',pair,'将一手从身前送向对方并停住，等待交接。',1.60,false,(q,t)=>{const a=ramp(t,.10,.76);q.R=[-.11+.10*a,-.27+.17*a,.18+.32*a];q.pitch=6*a;q.L=[-.04,-.33,.10];});
  clip('receive','从对方接过',pair,'双手先伸向对方，接到后带回胸前。',2,false,(q,t)=>{const a=rampHold(t,.04,.38,.60,.99),done=ramp(t,.66,.98);both(q,-.045-.045*done,-.30+.16*a+.15*done,.125+.34*a+.10*done);q.pitch=9*a;q.headPitch=11*done;});
  clip('handshake','握手致意',pair,'右手前伸，在固定接触点上下轻振后撤回。',2.1,false,(q,t)=>{const a=rampHold(t,.04,.26,.77,.97);const pulse=Math.sin(TAU*(t-.26)*3.8)*.044*rampHold(t,.26,.32,.73,.78);armBlend(q,'R',[-.045,-.18+pulse,.42],a);q.pitch=5*a;});
  clip('comfort','拍肩安慰',pair,'靠近同伴，向侧前方抬手轻拍肩部。',2.25,true,(q,t)=>{q.L=[.27,.01+.07*Math.sin(TAU*t),.37];q.pitch=7;q.twist=15;q.headYaw=20;q.R=[.01,-.41,.08];});
  clip('embrace','拥抱',pair,'双臂先展开迎接，再收拢围住身前的对方。',2.15,false,(q,t)=>{const a=ramp(t,.03,.38),b=ramp(t,.45,.90);both(q,mix(.06,.46,a)-.51*b,mix(-.52,.02,a)-.04*b,.04+.15*a+.20*b);q.pitch=7*b;q.headRoll=-12*b;});
  clip('greet','碰掌问候',pair,'面向同伴抬起一侧手掌，向前轻送后收回。',1.35,false,(q,t)=>{const a=rampHold(t,0,.36,.55,.94),tap=rampHold(t,.32,.47,.52,.69);armBlend(q,'L',[.10,.22,.21+.19*tap],a);q.twist=9*tap;});
  clip('stretch','举臂伸展',dance,'两手向头顶伸长，脊柱上提并短暂停留。',2.35,false,(q,t)=>{const a=ramp(t,0,.75);armBlend(q,'L',[-.10,.51,.04],a);armBlend(q,'R',[-.10,.51,.04],a);q.headPitch=-14*a;});
  clip('side_stretch','侧弯拉伸',dance,'手臂越过头顶，身体向另一侧缓慢弯曲。',2.4,false,(q,t)=>{const a=ramp(t,.04,.80);q.roll=-23*a;armBlend(q,'R',[-.19,.415,.06],a);armBlend(q,'L',[.03,-.45,.04],a);q.headRoll=4*a;q.lf[0]+=.11*a;q.rf[0]-=.11*a;});
  clip('dance_sway','左右律动',dance,'膝盖带动重心左右弹动，肩臂向相反方向摆动。',1.45,true,(q,t)=>{const w=Math.sin(TAU*t);q.rootX=.115*w;q.rootY-=.075*Math.abs(Math.cos(TAU*t));q.roll=-10*w;q.twist=18*w;q.L=[.20+.14*w,-.20+.13*w,.16];q.R=[.20-.14*w,-.20-.13*w,.16];});
  clip('spin','原地转一圈',dance,'双臂从侧面收回，重心落在支撑脚上完成一周旋转。',2.20,false,(q,t)=>{const a=ramp(t,.05,.94);q.heading=360*a;q.rf[1]+=.16*rampHold(t,.04,.24,.76,.97);q.rf[2]-=.14*rampHold(t,.04,.22,.76,.97);const inside=rampHold(t,.12,.40,.75,.97);both(q,.38-.45*inside,-.05-.08*inside,.06+.22*inside);});
  clip('mark_beat','抬臂打拍',dance,'手臂按落拍、外划、上抬的节奏循环指挥。',1.55,true,(q,t)=>{q.R=[.11+.18*Math.sin(TAU*t),.09+.22*Math.cos(TAU*t),.28];q.L=[.08,-.15+.08*Math.cos(TAU*t),.19];q.headPitch=3*Math.cos(TAU*t);});

  function pose(id,seconds=0,speed=1,phase=0){
    const c=clips.get(id)||clips.get('idle'),q=base();
    const value=Math.max(0,finite(seconds))*Math.max(0,finite(speed,1))/c.duration+finite(phase);
    const t=c.loop?((value%1)+1)%1:sat(value);
    c.perform(q,t);
    return positions(q);
  }
  modelLibrary.StageActions={actions,pose};
})();

/* Local joint adjustments in degrees, layered on top of each performance preset. */
(() => {
  "use strict";
  const channels = [
    ["armL","左臂抬起",-70,160], ["armR","右臂抬起",-70,160],
    ["elbowL","左肘屈伸",-100,135], ["elbowR","右肘屈伸",-100,135],
    ["kneeL","左膝屈伸",-85,125], ["kneeR","右膝屈伸",-85,125],
    ["headTilt","低头／仰头",-55,55], ["bodyLean","上身前倾",-55,65]
  ].map(([id,label,min,max])=>({id,label,min,max,step:1}));
  function apply(input, values) {
    if(!input || !values || !channels.some(({id})=>Number(values[id])))return input;
    const pose={...input};
    function rotate(pivot, joints, field, direction, axis) {
      const channel=channels.find(v=>v.id===field);
      const angle=Math.max(channel.min,Math.min(channel.max,Number(values[field])||0))*direction*Math.PI/180;
      const origin=pose[pivot];
      if(!angle||!origin)return;
      const s=Math.sin(angle),c=Math.cos(angle);
      for(const name of joints){
        const p=pose[name];if(!p)continue;
        const x=p.x-origin.x,y=p.y-origin.y,z=p.z-origin.z;
        pose[name]=axis==='x'
          ? {x:p.x,y:origin.y+c*y-s*z,z:origin.z+s*y+c*z}
          : {x:origin.x+c*x-s*y,y:origin.y+s*x+c*y,z:p.z};
      }
    }
    for(const [side,suffix,sign] of [["left","L",1],["right","R",-1]]){
      rotate(side+"Elbow",[side+"Wrist",side+"Hand"],"elbow"+suffix,-1,"x");
      rotate(side+"Shoulder",[side+"Elbow",side+"Wrist",side+"Hand"],"arm"+suffix,sign,"z");
      rotate(side+"Knee",[side+"Ankle",side+"Foot"],"knee"+suffix,1,"x");
    }
    rotate("neck",["head","nose"],"headTilt",1,"x");
    rotate("pelvis",["chest","neck","head","nose","leftShoulder","leftElbow","leftWrist","leftHand","rightShoulder","rightElbow","rightWrist","rightHand"],"bodyLean",1,"x");
    return pose;
  }
  modelLibrary.StagePose={channels,apply};
})();

/* Low-poly, meter-scale blocking models shared by the viewport and the movie renderer. */
(() => {
  'use strict';
  const V=(x=0,y=0,z=0)=>({x,y,z});
  const add=(a,b)=>V(a.x+b.x,a.y+b.y,a.z+b.z);
  const sub=(a,b)=>V(a.x-b.x,a.y-b.y,a.z-b.z);
  const mul=(a,s)=>V(a.x*s,a.y*s,a.z*s);
  const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
  const cross=(a,b)=>V(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);
  const unit=a=>mul(a,1/(Math.hypot(a.x,a.y,a.z)||1));
  const mid=(a,b)=>mul(add(a,b),.5);
  const avg=points=>mul(points.reduce(add,V()),1/points.length);
  const colorCache=new Map();
  function rgb(hex){
    if(!colorCache.has(hex)){
      const n=parseInt(hex.slice(1),16);colorCache.set(hex,[(n>>16)&255,(n>>8)&255,n&255]);
    }
    return colorCache.get(hex);
  }
  function mix(a,b,t){
    const x=rgb(a),y=rgb(b);
    return '#'+x.map((v,k)=>Math.round(v+(y[k]-v)*t).toString(16).padStart(2,'0')).join('');
  }
  const zero=V(), TAU=Math.PI*2, radians=Math.PI/180;
  const unitLight=unit(V(-.35,.88,-.46));
  const rows=[], definitions=new Map(), staticCache=new Map();
  const timber='#b9885b',charcoal='#39444b',steel='#7d939c',pale='#e1d8be',glass='#7598a2',leaf='#7c9376',rubber='#354047',skin='#d6a57e';
  // Each convex primitive stores consistently outward face normals for culling and lighting.
  class Mesh {
    constructor(){this.faces=[];}
    face(points,color,inside){
      let n=unit(cross(sub(points[1],points[0]),sub(points[2],points[0])));
      if(!dot(n,n))return;
      if(dot(n,sub(avg(points),inside))<0)n=mul(n,-1);
      this.faces.push({points,n,color});
    }
    rings(rings,color){
      const center=avg(rings.flat());
      this.face(rings[0],color,center);
      for(let k=1;k<rings.length;k++){
        const a=rings[k-1],b=rings[k];
        for(let i=0;i<a.length;i++){
          const j=(i+1)%a.length;
          this.face([a[i],a[j],b[j],b[i]],color,center);
        }
      }
      this.face(rings[rings.length-1],color,center);
    }
    box(x,y,z,w,h,d,c){
      const ring=yy=>[V(x-w/2,yy,z-d/2),V(x+w/2,yy,z-d/2),V(x+w/2,yy,z+d/2),V(x-w/2,yy,z+d/2)];
      this.rings([ring(y),ring(y+h)],c);
    }
    bevel(x,y,z,w,h,d,r,c){
      r=Math.min(r,w*.24,d*.24,h*.32);
      const ring=(yy,w,d,r)=>[[ -w/2+r,-d/2],[w/2-r,-d/2],[w/2,-d/2+r],[w/2,d/2-r],[w/2-r,d/2],[-w/2+r,d/2],[-w/2,d/2-r],[-w/2,-d/2+r]].map(([a,b])=>V(x+a,yy,z+b));
      this.rings([ring(y,w-r,d-r,r*.5),ring(y+r*.5,w,d,r),ring(y+h-r*.5,w,d,r),ring(y+h,w-r,d-r,r*.5)],c);
    }
    tube(a,b,r0,r1,c,n=8,ratio=1){
      const axis=unit(sub(b,a));
      if(!dot(axis,axis))return;
      const u=unit(cross(axis,Math.abs(axis.y)<.9?V(0,1,0):V(0,0,1))),v=unit(cross(axis,u));
      const ring=(center,r)=>Array.from({length:n},(_,i)=>add(center,add(mul(u,r*Math.cos(i*TAU/n)),mul(v,ratio*r*Math.sin(i*TAU/n)))));
      this.rings([ring(a,Math.max(.0002,r0)),ring(b,Math.max(.0002,r1))],c);
    }
    cylinder(x,y,z,r0,r1,h,c,n=12){this.tube(V(x,y,z),V(x,y+h,z),r0,r1,c,n);}
    ball(x,y,z,rx,ry,rz,c,n=8,layers=5){
      const rings=Array.from({length:layers+1},(_,j)=>{
        const phi=-Math.PI/2+Math.PI*j/layers,lat=Math.max(.015,Math.cos(phi));
        return Array.from({length:n},(_,i)=>V(x+rx*lat*Math.cos(i*TAU/n),y+ry*Math.sin(phi),z+rz*lat*Math.sin(i*TAU/n)));
      });
      this.rings(rings,c);
    }
    plate(points,offset,c){this.rings([points,points.map(p=>add(p,offset))],c);}
    wheel(x,y,z,r,c){
      const ax=V(.08,0,0);
      this.tube(sub(V(x,y,z),ax),add(V(x,y,z),ax),r,r,rubber,14);
      const outer=V(x+Math.sign(x)*.082,y,z),tip=V(outer.x+Math.sign(x)*.015,y,z);
      this.tube(outer,tip,r*.52,r*.48,c,10);
    }
  }
  const register=(id,label,color,fn,actor=false)=>{const def={id,label,color,group:groupName,actor};rows.push(def);definitions.set(id,{def,fn});};
  const post=(m,x,y,z,h,r,c)=>m.cylinder(x,y,z,r,r,h,c,8);
  function legs(m,w,d,h,c,size=.075){
    for(const x of [-1,1])for(const z of [-1,1])m.box(x*(w-size)/2,0,z*(d-size)/2,size,h,size,c);
  }
  const beam=(m,a,b,r,c,r2=r)=>m.tube(V(...a),V(...b),r,r2,c,7);
  let groupName='家具';
  register('chair','靠背椅','#a77853',(m,c)=>{
    legs(m,.47,.47,.45,timber,.058);m.bevel(0,.43,0,.53,.075,.49,.035,c);
    for(const x of [-.198,.198])beam(m,[x,.45,.183],[x,.94,.23],.028,timber);
    m.bevel(0,.73,.222,.49,.215,.069,.025,c);
  });
  register('stool','圆凳','#bc8d63',(m,c)=>{
    for(let i=0;i<3;i++){
      const a=TAU*i/3;beam(m,[.25*Math.cos(a),0,.25*Math.sin(a)],[.16*Math.cos(a),.43,.16*Math.sin(a)],.035,timber);
    }
    m.cylinder(0,.43,0,.255,.26,.075,c,16);
  });
  register('table','方桌','#bf926d',(m,c)=>{legs(m,1.38,.78,.73,timber);m.bevel(0,.7,0,1.52,.09,.90,.036,c);});
  register('round_table','圆桌','#b38d6d',(m,c)=>{m.cylinder(0,0,0,.38,.25,.055,charcoal);post(m,0,.05,0,.68,.075,steel);m.cylinder(0,.72,0,.65,.65,.075,c,20);});
  register('bench','公园长椅','#a57e54',(m,c)=>{
    for(const x of [-.6,.6]){m.box(x,0,0,.10,.42,.48,charcoal);beam(m,[x,.33,.22],[x,.88,.29],.037,charcoal);}
    for(let i=0;i<4;i++)m.bevel(0,.42,-.2+i*.13,1.68,.07,.105,.015,c);
    for(let i=0;i<2;i++)m.bevel(0,.60+i*.14,.26+i*.02,1.68,.115,.074,.015,c);
  });
  register('sofa','双人沙发','#647f79',(m,c)=>{
    legs(m,1.65,.70,.13,timber,.09);m.bevel(0,.13,0,1.83,.31,.82,.09,mix(c,charcoal,.17));
    for(const x of [-.41,.41])m.bevel(x,.41,-.07,.78,.14,.61,.06,mix(c,pale,.11));
    for(const x of [-.85,.85])m.bevel(x,.34,0,.20,.33,.86,.065,c);
    m.bevel(0,.45,.323,1.65,.48,.22,.07,c);
  });
  register('armchair','单人扶手椅','#b8785b',(m,c)=>{
    legs(m,.73,.65,.18,timber,.09);m.bevel(0,.16,0,.82,.33,.75,.09,c);m.bevel(0,.45,-.09,.64,.14,.58,.055,mix(c,pale,.15));
    m.bevel(0,.4,.25,.81,.62,.18,.07,c);
    for(const x of [-.386,.386])m.bevel(x,.32,-.04,.15,.40,.65,.052,c);
  });
  register('bed','单人床','#8b9ead',(m,c)=>{
    legs(m,1.16,2.02,.30,timber,.09);m.box(0,.28,0,1.20,.16,2.12,timber);m.bevel(0,.43,0,1.18,.22,2.07,.09,pale);
    m.bevel(0,.62,-.27,1.18,.08,1.50,.03,c);m.bevel(0,.63,.72,.78,.16,.42,.065,'#dedac8');m.bevel(0,.38,1.04,1.22,.54,.10,.04,timber);
  });
  register('shelf','书架','#a57b55',(m,c)=>{
    for(const x of [-.54,.54])m.box(x,0,0,.075,1.87,.36,c);
    for(let i=0;i<5;i++)m.box(0,.025+i*.445,0,1.09,.055,.36,c);
    for(let row=0;row<4;row++)for(let i=0;i<3+(row%3);i++){
      const colours=['#71848a','#b56f53','#c4b18d','#687663'];
      m.box(-.435+i*.12,.085+row*.445,0,.095,.22+.035*((i+row)%4),.23,colours[(i+row)%4]);
    }
  });
  register('cabinet','矮柜','#849793',(m,c)=>{
    legs(m,1.12,.47,.11,timber,.075);m.bevel(0,.11,0,1.26,.72,.54,.027,c);
    for(const x of [-.302,.302]){m.box(x,.15,-.28,.58,.62,.032,mix(c,pale,.12));m.box(x*.34,.47,-.315,.028,.13,.02,charcoal);}
  });
  register('lamp','落地灯','#c9a86a',(m,c)=>{
    m.cylinder(0,0,0,.23,.19,.06,charcoal,16);post(m,0,.055,0,1.34,.023,steel);
    m.cylinder(0,1.24,0,.32,.15,.34,c,16);m.cylinder(0,1.57,0,.16,.13,.026,pale);
  });
  groupName='建筑';
  register('wall','墙板','#a8aea2',(m,c)=>{
    m.box(0,0,0,2.5,2.5,.16,c);m.box(0,0,-.091,2.5,.115,.026,mix(c,charcoal,.2));
  });
  register('door','门框','#a37e60',(m,c)=>{
    for(const x of [-.57,.57])m.box(x,0,0,.105,2.20,.23,c);
    m.box(0,2.12,0,1.25,.11,.23,c);
  });
  register('window','四格窗','#779394',(m,c)=>{
    for(const x of [-.72,0,.72])m.box(x,0,0,x===0?.042:.078,1.25,.12,c);
    for(const y of [0,.595,1.20])m.box(0,y,0,1.51,.055,.12,c);
    m.box(0,-.01,0,1.61,.07,.23,pale);
  });
  register('stairs','台阶','#a7a294',(m,c)=>{
    for(let i=0;i<5;i++)m.box(0,0,-.68+i*.34,1.35,.17*(i+1),.34,mix(c,pale,i*.025));
  });
  register('column','圆柱','#b8ad95',(m,c)=>{
    m.box(0,0,0,.71,.14,.71,c);m.cylinder(0,.14,0,.32,.25,.14,c,12);m.cylinder(0,.27,0,.225,.205,2.02,c,14);
    m.cylinder(0,2.28,0,.215,.32,.13,c,12);m.box(0,2.41,0,.71,.12,.71,c);
  });
  register('platform','舞台地台','#81908c',(m,c)=>{
    m.box(0,0,0,2.35,.27,1.54,mix(c,charcoal,.25));m.bevel(0,.265,0,2.42,.07,1.62,.024,c);
  });
  register('arch','拱门','#bcad92',(m,c)=>{
    for(const x of [-.84,.84]){m.box(x,0,0,.24,1.42,.37,c);m.box(x,0,0,.32,.14,.43,c);}
    const r=.84,t=.14,thick=.19;
    for(let i=0;i<10;i++){const a=Math.PI*i/10,b=Math.PI*(i+1)/10;
      m.plate([[r-t,a],[r+t,a],[r+t,b],[r-t,b]].map(([rr,k])=>V(rr*Math.cos(k),1.4+rr*Math.sin(k),-thick)),V(0,0,thick*2),mix(c,pale,(i%2)*.07));}
  });
  register('house','坡顶小屋','#c2ac8b',(m,c)=>{
    m.box(0,0,0,2.8,2.01,2.45,c);
    m.plate([V(-1.52,1.98,-1.34),V(1.52,1.98,-1.34),V(0,2.94,-1.34)],V(0,0,2.68),'#8c6755');
    m.box(-.54,0,-1.24,.62,1.45,.045,timber);
    for(const x of [.31,.71])m.box(x,.81,-1.245,.34,.54,.045,glass);
    m.box(.88,2.26,.52,.31,.52,.30,mix(c,charcoal,.22));
  });
  groupName='环境';
  register('tree','阔叶树','#7d9674',(m,c)=>{
    m.cylinder(0,0,0,.19,.12,1.65,timber,9);
    beam(m,[0,1.04,0],[-.44,1.76,-.1],.075,timber);beam(m,[0,1.13,0],[.40,1.81,.14],.07,timber);
    m.ball(-.37,2.07,-.1,.76,.70,.62,c,9,4);m.ball(.41,2.22,.07,.73,.76,.63,mix(c,pale,.10),9,4);m.ball(-.04,2.68,.07,.63,.63,.60,mix(c,pale,.17),9,4);
  });
  register('pine','松树','#638778',(m,c)=>{
    m.cylinder(0,0,0,.15,.075,1.72,timber);
    for(let i=0;i<3;i++)m.cylinder(0,.57+i*.64,0,.88-i*.17,.013,1.38-i*.13,mix(c,pale,i*.045),9);
  });
  register('plant','盆栽','#718f73',(m,c)=>{
    m.cylinder(0,.02,0,.16,.225,.35,'#b48568');m.cylinder(0,.33,0,.24,.24,.055,'#ba9272');
    for(let i=0;i<7;i++){
      const a=i*2.39,r=.22+(i%3)*.04,h=.79+(i%3)*.13;
      const st=V(Math.cos(a)*r,.63+(i%3)*.1,Math.sin(a)*r);
      m.tube(V(0,.37,0),st,.018,.012,'#647e60',5);
      m.ball(st.x,h,st.z,.145,.22,.14,mix(c,pale,(i%3)*.1),6,4);
    }
  });
  register('rock','岩石','#92938b',(m,c)=>{
    m.ball(0,.31,0,.72,.41,.54,c,7,4);m.ball(.48,.15,.19,.35,.23,.29,mix(c,pale,.08),6,3);
  });
  register('streetlight','路灯','#899898',(m,c)=>{
    m.cylinder(0,0,0,.15,.095,.32,charcoal);m.cylinder(0,.29,0,.07,.047,2.81,c,9);
    beam(m,[0,3.1,0],[.53,3.27,0],.043,c);m.bevel(.58,3.20,0,.39,.115,.20,.04,charcoal);m.box(.58,3.18,0,.32,.028,.16,pale);
  });
  groupName='交通';
  register('car','轿车','#729798',(m,c)=>{
    m.bevel(0,.26,0,1.64,.54,3.42,.17,c);
    const a=[V(-.74,.76,-.82),V(.74,.76,-.82),V(.74,.76,1.08),V(-.74,.76,1.08)],b=[V(-.56,1.27,-.35),V(.56,1.27,-.35),V(.56,1.27,.74),V(-.56,1.27,.74)];
    m.rings([a,b],glass);m.bevel(0,1.25,.19,1.2,.065,1.2,.024,c);
    for(const x of [-.79,.79])for(const z of [-1.08,1.06])m.wheel(x,.31,z,.31,'#b1b8b3');
    for(const x of [-.55,.55]){m.box(x,.48,-1.70,.30,.14,.052,'#e3d7ac');m.box(x,.48,1.70,.28,.13,.050,'#a76150');}
  });
  register('bus','巴士','#c99661',(m,c)=>{
    m.bevel(0,.37,0,1.97,1.78,4.90,.12,c);m.bevel(0,2.11,0,2.0,.1,4.9,.04,pale);
    m.box(0,1.10,-2.449,1.67,.80,.05,glass);
    for(const x of [-.984,.984])for(let i=0;i<5;i++)m.box(x,1.19,-1.78+i*.88,.04,.66,.74,glass);
    for(const x of [-.966,.966])for(const z of [-1.42,1.46])m.wheel(x,.36,z,.36,pale);
    for(const x of [-.72,.72])m.box(x,.63,-2.448,.21,.13,.065,pale);
  });
  register('bicycle','自行车','#b77257',(m,c)=>{
    for(const z of [-.66,.66]){
      for(let i=0;i<16;i++){const a=i*TAU/16,b=(i+1)*TAU/16,p=V(0,.36+.34*Math.sin(a),z+.34*Math.cos(a)),q=V(0,.36+.34*Math.sin(b),z+.34*Math.cos(b));
        m.tube(p,q,.033,.033,rubber,5);if(i%4===0)m.tube(V(0,.36,z),p,.011,.011,steel,4);}
    }
    const a=[0,.37,.65],b=[0,.28,-.02],d=[0,.81,.18],e=[0,.79,-.43],f=[0,.35,-.65];
    for(const [i,j] of [[a,b],[a,d],[b,d],[d,e],[e,b],[f,e]])beam(m,i,j,.027,c);
    beam(m,d,[0,.91,.20],.024,steel);m.bevel(0,.90,.20,.15,.065,.27,.025,charcoal);
    beam(m,e,[0,1.04,-.5],.021,steel);beam(m,[-.23,1.04,-.5],[.23,1.04,-.5],.024,charcoal);
  });
  register('cart','手推平板车','#7f9994',(m,c)=>{
    m.box(0,.19,0,.82,.085,1.34,c);
    for(const x of [-.33,.33])for(const z of [-.53,.53])m.wheel(x,.12,z,.11,steel);
    for(const x of [-.31,.31])beam(m,[x,.26,.55],[x,.96,.55],.03,steel);
    beam(m,[-.31,.96,.55],[.31,.96,.55],.035,charcoal);
  });
  groupName='摄影器材';
  function tripod(m,h,c){
    for(let i=0;i<3;i++){
      const a=i*TAU/3;
      beam(m,[.44*Math.sin(a),.02,.44*Math.cos(a)],[.04*Math.sin(a),h,.04*Math.cos(a)],.034,c);
    }
    m.cylinder(0,h-.045,0,.095,.085,.095,charcoal);
  }
  register('camera','摄影机','#61737c',(m,c)=>{
    tripod(m,1.22,steel);m.bevel(0,1.22,0,.38,.275,.42,.033,c);
    m.tube(V(0,1.357,-.17),V(0,1.357,-.42),.102,.119,charcoal,12);
    m.tube(V(0,1.357,-.42),V(0,1.357,-.432),.096,.090,glass,12);
    for(const z of [-.12,.12])m.tube(V(-.054,1.60,z),V(.054,1.60,z),.125,.125,charcoal,12);
    m.box(.22,1.33,.06,.09,.12,.20,charcoal);
  });
  register('spotlight','聚光灯','#85949a',(m,c)=>{
    tripod(m,.94,steel);post(m,0,.93,0,.42,.037,steel);
    m.tube(V(0,1.41,.21),V(0,1.41,-.21),.16,.215,c,12);
    m.tube(V(0,1.41,-.22),V(0,1.41,-.24),.197,.19,'#ecdcaf',12);
    for(const side of [-1,1])m.plate([V(side*.15,1.23,-.227),V(side*.15,1.59,-.227),V(side*.29,1.61,-.37),V(side*.29,1.21,-.37)],V(.008,0,0),charcoal);
  });
  register('softbox','柔光箱','#819195',(m,c)=>{
    tripod(m,1.13,steel);post(m,0,1.1,0,.40,.033,steel);
    const ring=(z,w,h)=>[V(-w/2,1.51-h/2,z),V(w/2,1.51-h/2,z),V(w/2,1.51+h/2,z),V(-w/2,1.51+h/2,z)];
    m.rings([ring(.26,.16,.20),ring(-.16,.85,.77)],c);m.box(0,1.136,-.171,.83,.747,.018,'#e9e2ca');
  });
  register('reflector','反光板','#d2c9aa',(m,c)=>{
    tripod(m,.88,steel);post(m,0,.86,0,.43,.028,steel);
    m.tube(V(0,1.44,.035),V(0,1.44,-.035),.49,.49,charcoal,20);
    m.tube(V(0,1.44,-.04),V(0,1.44,-.052),.465,.465,c,20);
  });
  register('slate','场记板','#596970',(m,c)=>{
    m.bevel(0,.018,0,.56,.37,.051,.014,c);
    m.box(0,.389,0,.56,.07,.056,charcoal);
    for(let i=0;i<5;i++)m.plate([V(-.24+i*.107,.395,-.030),V(-.185+i*.107,.395,-.030),V(-.14+i*.107,.449,-.030),V(-.194+i*.107,.449,-.030)],V(0,0,-.002),pale);
    for(const y of [.13,.22,.31])m.box(0,y,-.029,.49,.007,.006,pale);
  });
  groupName='日常道具';
  register('crate','木箱','#ac805a',(m,c)=>{
    m.box(0,.015,0,.71,.61,.58,c);
    for(const x of [-.31,.31])for(const z of [-.296,.296])m.box(x,0,z,.065,.645,.036,mix(c,pale,.20));
    for(const z of [-.302,.302])for(const y of [.03,.55])m.box(0,y,z,.66,.068,.031,mix(c,pale,.17));
    for(const z of [-.323,.323])beam(m,[-.274,.10,z],[.274,.52,z],.025,mix(c,pale,.14));
  });
  register('suitcase','手提箱','#ad7c59',(m,c)=>{
    m.bevel(0,.015,0,.65,.46,.24,.055,c);
    for(const x of [-.21,.21])m.bevel(x,.015,0,.045,.47,.247,.014,mix(c,charcoal,.44));
    for(const x of [-.105,.105])post(m,x,.465,0,.065,.015,charcoal);
    beam(m,[-.105,.53,0],[.105,.53,0],.019,charcoal);
  });
  register('bottle','水瓶','#72999d',(m,c)=>{
    m.cylinder(0,0,0,.072,.075,.21,c);m.cylinder(0,.21,0,.075,.034,.067,c);
    m.cylinder(0,.275,0,.034,.033,.05,c);m.cylinder(0,.322,0,.038,.038,.034,charcoal);
  });
  register('book','书本','#af795e',(m,c)=>{
    m.bevel(0,0,0,.27,.018,.38,.006,c);m.box(0,.018,.006,.254,.052,.355,pale);m.bevel(0,.07,0,.27,.016,.38,.006,c);m.box(-.128,.013,0,.021,.06,.365,c);
  });
  register('mug','马克杯','#ad997c',(m,c)=>{
    m.cylinder(0,0,0,.088,.104,.17,c,14);m.cylinder(0,.168,0,.091,.093,.003,'#685a50',14);
    for(let i=0;i<7;i++){const a=-Math.PI/2+i*Math.PI/7,b=a+Math.PI/7;
      beam(m,[.084+.072*Math.cos(a),.092+.056*Math.sin(a),0],[.084+.072*Math.cos(b),.092+.056*Math.sin(b),0],.013,c);}
  });
  register('clock','台钟','#92a499',(m,c)=>{
    m.bevel(0,0,0,.27,.065,.13,.017,charcoal);m.tube(V(0,.18,.06),V(0,.18,-.06),.145,.145,c,18);
    m.tube(V(0,.18,-.062),V(0,.18,-.065),.125,.125,pale,18);
    beam(m,[0,.18,-.071],[.067,.246,-.071],.006,charcoal);beam(m,[0,.18,-.071],[-.054,.20,-.071],.007,charcoal);
  });
  register('ticket','纸票','#d6b398',(m,c)=>{
    m.box(0,0,0,.24,.004,.105,c);
    m.box(-.015,.004,-.021,.16,.001,.008,charcoal);
    for(let i=0;i<9;i++)m.box(-.090+i*.014,.004,.025,.006+(i%3)*.001,.001,.022,charcoal);
    for(let i=0;i<4;i++)m.box(.076,.004,-.042+i*.025,.002,.001,.011,timber);
  });
  register('key','钥匙','#c5a464',(m,c)=>{
    for(let i=0;i<12;i++){
      const a=i*TAU/12,b=(i+1)*TAU/12;
      beam(m,[-.059+.034*Math.cos(a),.011,.034*Math.sin(a)],[-.059+.034*Math.cos(b),.011,.034*Math.sin(b)],.008,c);
    }
    m.box(.030,.004,0,.115,.014,.014,c);m.box(.061,.003,.010,.014,.015,.031,c);m.box(.082,.003,.007,.009,.015,.023,c);
  });
  register('umbrella','收拢的雨伞','#698b8c',(m,c)=>{
    m.cylinder(0,.035,0,.018,.081,.56,c,10);m.cylinder(0,.595,0,.081,.022,.047,c,10);
    m.cylinder(0,0,0,.011,.012,.055,charcoal,6);post(m,0,.626,0,.12,.014,timber);
    for(let i=0;i<7;i++){const a=Math.PI+i*Math.PI/7,b=a+Math.PI/7;
      beam(m,[.045+.045*Math.cos(a),.75-.045*Math.sin(a),0],[.045+.045*Math.cos(b),.75-.045*Math.sin(b),0],.014,timber);}
  });
  register('coat','挂起的外套','#8a9e9a',(m,c)=>{
    const contour=[[-.20,.77],[-.096,.82],[-.052,.84],[.06,.84],[.095,.81],[.20,.76],[.31,.31],[.235,.27],[.135,.55],[.149,.02],[.024,0],[-.021,.021],[-.143,0],[-.134,.53],[-.239,.28],[-.302,.33]];
    // Convex torso and sleeves overlap to preserve a readable coat silhouette from both sides.
    m.plate(contour.slice(0,6).map(([x,y])=>V(x,y,0)).concat([V(.14,.02,0),V(-.14,.02,0)]),V(0,0,.06),c);
    for(const i of [-1,1])m.tube(V(i*.167,.751,.03),V(i*.272,.31,.015),.066,.042,c,7);
    m.box(-.006,.09,-.007,.012,.63,.012,mix(c,charcoal,.37));
    m.tube(V(0,.82,.03),V(0,.90,.03),.009,.009,steel,6);
  });
  groupName='基础体';
  register('cube','立方体','#82a39d',(m,c)=>m.box(0,0,0,1,1,1,c));
  register('sphere','球体','#c5a17c',(m,c)=>m.ball(0,.50,0,.50,.50,.50,c,14,8));
  register('cylinder','圆柱体','#8aa0ae',(m,c)=>m.cylinder(0,0,0,.45,.45,1,c,18));
  register('cone','圆锥体','#bd917e',(m,c)=>m.cylinder(0,0,0,.53,.002,1.1,c,20));
  register('wedge','斜坡体','#96a095',(m,c)=>m.plate([V(-.6,0,-.53),V(-.6,0,.53),V(-.6,.7,.53)],V(1.2,0,0),c));
  register('plane','地面板','#9fa69a',(m,c)=>m.box(0,0,0,2,.035,2,c));

  const neutral=()=>{
    const r={pelvis:V(0,.94,0),chest:V(0,1.32,0),neck:V(0,1.53,0),head:V(0,1.66,0),nose:V(0,1.66,.112)};
    for(const [s,k] of [['left',1],['right',-1]]){
      const p=(name,x,y,z)=>r[s+name]=V(k*x,y,z);
      p('Shoulder',.194,1.414,0);p('Elbow',.249,1.14,.018);p('Wrist',.251,.91,.043);p('Hand',.25,.85,.049);
      p('Hip',.104,.93,0);p('Knee',.108,.51,.015);p('Ankle',.115,.095,-.01);p('Foot',.115,.055,.13);
    }
    return r;
  };
  // A profile is built in the joint's own coordinates so roll, bowing, and turns move the costume too.
  function performer(mesh,color,variant,pose,style={}){
    const joints=pose||neutral(),j={};
    const child=variant==='child',senior=variant==='senior',two=variant==='actor_b',dummy=variant==='figure';
    const height=child?.73:senior?.94:two?.975:1,shoulder=child?.94:two?.88:1;
    for(const [name,p] of Object.entries(joints)){
      if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z))j[name]=V(p.x*height*shoulder,p.y*height,-p.z*height);
    }
    if(!j.leftElbow||!j.head)return;
    const matSkin=style.skin || (dummy?mix(color,pale,.37):two?'#c99777':senior?'#b98869':skin);
    const pants=style.pants || (dummy?mix(color,charcoal,.18):mix('#39474f',color,.14));
    const shoes=dummy?mix(color,charcoal,.31):'#384148';
    const b=unit(sub(j.leftShoulder,j.rightShoulder)),up=unit(sub(j.chest,j.pelvis)),front=unit(cross(up,b));
    const neck=j.neck||mid(j.leftShoulder,j.rightShoulder);
    const waist=add(j.pelvis,mul(up,.095*height)),shoulders=mid(j.leftShoulder,j.rightShoulder);
    function ovalAt(p,xRadius,zRadius,upAxis=up,leftAxis=b,frontAxis=front){
      return Array.from({length:8},(_,i)=>{const a=i*TAU/8;return add(p,add(mul(leftAxis,xRadius*height*Math.cos(a)),mul(frontAxis,zRadius*height*Math.sin(a))));});
    }
    mesh.rings([ovalAt(add(j.pelvis,mul(up,-.069*height)),.16,.116),ovalAt(waist,.136,.11)],pants);
    mesh.rings([ovalAt(add(j.pelvis,mul(up,.035*height)),two?.18:.16,.12),ovalAt(add(waist,mul(up,.07*height)),.144,.108),ovalAt(j.chest,.184*shoulder,.134),ovalAt(shoulders,.196*shoulder,.114),ovalAt(neck,.074,.075)],color);
    const collar=add(neck,mul(up,-.057*height));
    mesh.rings([ovalAt(collar,.091,.083),ovalAt(add(collar,mul(up,.032*height)),.074,.074)],mix(color,pale,.48));
    const face=j.head,faceDelta=sub(j.nose||add(face,front),face);
    const f=unit(faceDelta),headLeft=unit(cross(up,f)),headUp=unit(cross(f,headLeft));
    const fw=dot(headLeft,b)<0?mul(headLeft,-1):headLeft;
    const gu=dot(headUp,up)<0?mul(headUp,-1):headUp;
    const headFactor=(child?1.12:1)*(style.head||1);
    const ring=(dy,rx,rz)=>ovalAt(add(face,mul(gu,dy*height*headFactor)),rx*headFactor*(style.faceWidth||1)*(dy<-.05?(style.jaw||1):1),rz*headFactor,gu,fw,f);
    mesh.tube(collar,face,.058*height,.059*height,matSkin,8);
    mesh.rings([ring(-.12,.049,.06),ring(-.076,.085,.091),ring(.011,.112,.105),ring(.079,.104,.099),ring(.119,.052,.047)],matSkin);
    if(!dummy){
      const hair=style.hair || (senior?'#aead9e':child?'#69534a':two?'#504940':'#524c45');
      if(style.hairStyle!=='bald')mesh.rings([ring(.042,.112,.105),ring(.090,.108,.104),ring(.126,.077,.069),ring(.136,.038,.033)],hair);
      if(style.hairStyle==='long'||(two&&!style.hairStyle)){
        const back=add(add(face,mul(f,-.077*height)),mul(gu,-.037*height));
        mesh.ball(back.x,back.y,back.z,.101*height,.118*height,.085*height,hair,7,4);
      }
      if(style.hairStyle==='bun'){
        const bun=add(add(face,mul(f,-.09*height)),mul(gu,.10*height));
        mesh.ball(bun.x,bun.y,bun.z,.069*height,.074*height,.065*height,hair,9,5);
      }
      const noseEnd=add(add(face,mul(f,(.086+.029*(style.nose||1))*height*headFactor)),mul(gu,-.014*height));
      mesh.tube(add(face,mul(f,.071*height)),noseEnd,.025*height,.014*height,matSkin,6);
      for(const s of [-1,1]){
        const eye=add(add(add(face,mul(f,.096*height*headFactor)),mul(fw,s*.040*height*(style.eyes||1))),mul(gu,.01*height));
        mesh.ball(eye.x,eye.y,eye.z,.008*height,.007*height,.008*height,'#414343',5,2);
      }
      const facePoint=(sx,yy,zz)=>add(add(add(face,mul(f,zz*height)),mul(fw,sx*height)),mul(gu,yy*height));
      for(const side of [-1,1]){
        const outer=facePoint(side*.070,.029,.088),inner=facePoint(side*.025,.030,.101);
        mesh.tube(inner,outer,.003,.004,hair,5);
      }
      const mouthL=facePoint(-.025,-.055,.091),mouthR=facePoint(.025,-.055,.091);
      mesh.tube(mouthL,mouthR,.003,.003,style.lips||'#a76963',5);
      if(style.mark==='mole'||style.mark==='freckles'){
        const dots=style.mark==='mole'?[[.052,-.029,.092,.0048]]:[[-.055,-.021,.097,.0028],[-.04,-.026,.098,.003],[.042,-.021,.098,.003],[.060,-.016,.095,.003],[.024,-.020,.101,.0027]];
        for(const [x,y,z,r] of dots){const p=facePoint(x,y,z);mesh.ball(p.x,p.y,p.z,r,r,r,'#714635',6,3);}
      }
      if(style.mark==='scar')mesh.tube(facePoint(.038,.038,.095),facePoint(.062,-.013,.093),.0026,.003,'#a8766b',5);
      const line0=add(j.chest,mul(front,.137*height)),line1=add(waist,mul(front,.11*height));
      mesh.tube(line0,line1,.007*height,.006*height,mix(color,charcoal,.44),4);
    }
    for(const side of ['left','right']){
      const joint=n=>j[side+n],s=joint('Shoulder'),e=joint('Elbow'),w=joint('Wrist'),h=joint('Hand'),hip=joint('Hip'),k=joint('Knee'),a=joint('Ankle'),foot=joint('Foot');
      const tube=(a,b,r,t,c)=>mesh.tube(a,b,r*height,t*height,c,7);
      tube(s,e,.080,.059,color);tube(e,w,.060,.038,dummy?color:mix(color,pale,.09));
      tube(w,h,.036,.041,matSkin);mesh.ball(h.x,h.y,h.z,.042*height,.052*height,.040*height,matSkin,7,3);
      tube(hip,k,.101,.068,pants);tube(k,a,.068,.045,pants);
      tube(a,foot,.059,.057,shoes);
      const toe=add(foot,mul(unit(sub(foot,a)),.035*height));mesh.ball(toe.x,toe.y,toe.z,.061*height,.032*height,.069*height,shoes,7,3);
      if(dummy)for(const [jointPos,r] of [[e,.054],[k,.062],[s,.066]]){
        mesh.ball(jointPos.x,jointPos.y,jointPos.z,r*height,r*height,r*height,mix(color,charcoal,.28),7,3);
      }
    }
  }
  groupName='人物';
  for(const [id,label,c] of [['actor','演员 · 夹克','#8a9f9a'],['actor_b','演员 · 短外套','#aa7768'],['child','儿童','#d0a65d'],['senior','年长人物','#898ba1'],['figure','素体人偶','#bba98d']]){
    register(id,label,c,(m,col,pose)=>performer(m,col,id,pose),true);
  }
  function make(id,color,pose){
    const entry=definitions.get(id);if(!entry)return [];
    const c=/^#[a-f\d]{6}$/i.test(color||'')?color:entry.def.color;
    const key=id+c;if(!pose&&staticCache.has(key))return staticCache.get(key);
    const mesh=new Mesh();entry.fn(mesh,c,pose);
    if(!pose){if(staticCache.size>512)staticCache.clear();staticCache.set(key,mesh.faces);}
    return mesh.faces;
  }
  modelLibrary.catalog=rows;
  modelLibrary.faces=(id,color,pose,style={})=>{
    const entry=definitions.get(id);
    if(!entry)return [];
    if(!entry.def.actor)return make(id,color);
    const m=new Mesh();
    performer(m,color||entry.def.color,id,pose,style);
    return m.faces;
  };
  modelLibrary.clear=()=>{staticCache.clear();colorCache.clear();};
})();

export default modelLibrary;

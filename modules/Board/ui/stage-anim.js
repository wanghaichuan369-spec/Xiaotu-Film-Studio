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
  window.StageAnim={FPS,frameToTime,timeToFrame,largestFrame,sample};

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
  window.StageActions={actions,pose};
})();

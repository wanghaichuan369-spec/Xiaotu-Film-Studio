(() => {
  "use strict";
  const B=window.BoardRender=window.BoardRender||{};
  const TAU=Math.PI*2,rad=Math.PI/180;
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  const hash=s=>{let h=2166136261;for(const c of String(s)){h^=c.codePointAt(0);h=Math.imul(h,16777619)}return h>>>0};
  const rand=(a,b=0)=>{const x=Math.sin(a*12.9898+b*78.233)*43758.5453;return x-Math.floor(x)};
  const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
  const pt=(x,y,z)=>({x,y,z});
  const sub=(a,b)=>pt(a.x-b.x,a.y-b.y,a.z-b.z);
  const unit=v=>{const d=Math.hypot(v.x,v.y,v.z)||1;return pt(v.x/d,v.y/d,v.z/d)};
  const cross=(a,b)=>pt(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);
  const mix=(a,b,n)=>{const x=parseInt(a.slice(1),16),y=parseInt(b.slice(1),16);return "#"+[16,8,0].map(k=>Math.round(((x>>k)&255)*(1-n)+((y>>k)&255)*n).toString(16).padStart(2,"0")).join("")};
  const rgb=c=>[16,8,0].map(k=>(parseInt(c.slice(1),16)>>k)&255);
  const lum=c=>{const v=rgb(c);return .2126*v[0]+.7152*v[1]+.0722*v[2]};
  const imgColors=new WeakMap();
  function imagePalette(img) {
    if(imgColors.has(img))return imgColors.get(img);
    let colors=[];
    try {
      const cv=document.createElement("canvas");cv.width=cv.height=24;
      const cx=cv.getContext("2d",{willReadFrequently:true});cx.drawImage(img,0,0,24,24);
      const d=cx.getImageData(0,0,24,24).data, bins=new Map();
      for(let i=0;i<d.length;i+=4){const key=[d[i],d[i+1],d[i+2]].map(v=>Math.min(255,Math.floor(v/40)*40+20).toString(16).padStart(2,"0")).join("");bins.set(key,(bins.get(key)||0)+1)}
      colors=[...bins].sort((a,b)=>b[1]-a[1]).slice(0,6).map(e=>"#"+e[0]);
    } catch{}
    imgColors.set(img,colors);return colors;
  }
  const defaultPalette=["#232c31","#5a615c","#a99b82","#cead7f","#ece4d4"];
  function palette(shot,pic) {
    const manual=Array.isArray(shot.palette)?shot.palette.filter(c=>/^#[a-f\d]{6}$/i.test(String(c))):[];
    let arr=manual.length?manual:pic?imagePalette(pic):[];
    if(!arr.length)arr=defaultPalette;
    arr=arr.slice().sort((a,b)=>lum(a)-lum(b));
    const dark=mix(arr[0],"#181b1c",.49), light=mix(arr[arr.length-1],"#faf2de",.32);
    const accent=arr.reduce((a,b)=>{const sat=c=>Math.max(...rgb(c))-Math.min(...rgb(c));return sat(a)>sat(b)?a:b});
    return {paper:light,ink:dark,accent,far:mix(light,arr[Math.floor(arr.length/2)],.28),mid:mix(light,dark,.34),shadow:mix(light,dark,.63),black:mix(dark,"#111619",.38),face:mix(light,"#d8ae84",.34),wall:mix(light,arr[Math.floor(arr.length/2)],.50)};
  }
  const lensMap={ultrawide:18,ultra_wide:18,deep_focus:28,shallow_focus:65,split_diopter:38,wide:24,moderate_wide:28,normal:40,standard:50,portrait:75,tele:100,telephoto:100,long:135,macro:70};
  const sizes={
    extreme_wide:[16,1.0],very_wide:[10,1.0],wide:[7.6,1.0],full:[3.25,.93],
    cowboy:[2.47,1.12],medium_full:[2.47,1.12],medium:[1.76,1.27],medium_close:[1.08,1.43],
    close:[.68,1.56],extreme_close:[.36,1.61],detail:[.35,1.2],insert:[.45,1.15]
  };
  function frameInfo(shot,w,h) {
    const text=[shot.scene,shot.place,shot.location,shot.environment,shot.title,shot.keywords,shot.props,shot.action,shot.script].filter(Boolean).join(" ");
    const words=[shot.scene,shot.place,shot.location,shot.environment].filter(Boolean).join(" ");
    const search=(re)=>re.test(words)||re.test(text);
    const cinema=search(/影院|售票|放映|影厅|电影院|胶片|projector|cinema|projection|film reel/i);
    const coast=search(/海岸|海面|水面|沙滩|码头|河岸|河畔|湖边|海上|海滩|coast|beach|waterfront|riverbank|pier|ocean/i);
    const wood=search(/林间|树林|森林|山林|草地|林地|山谷|公园|forest|woods|meadow|park\b/i);
    const street=search(/街道|街头|街口|马路|路边|街上|街景|巷口|小巷|车站|天台|street|alley|boulevard|road\b|rooftop/i);
    const facade=cinema&&/外景|售票窗|影院门口|影院外|EXT[ .]|box office|ticket booth/i.test(words+" "+(shot.script||""))&&!/放映室|projection room/i.test(words);
    const type=facade?"cinema_front":coast?"coast":street?"street":cinema?"cinema":wood?"forest":/走廊|楼道|corridor|hallway/i.test(text)||shot.space==="corridor"?"corridor":"room";
    const object=shot.subjectType==="object"||["detail","insert"].includes(shot.size)||/insert|detail|特写物|物件特写/i.test(shot.position||"");
    const empty=shot.subjectType==="empty"||(Array.isArray(shot.cues)&&shot.cues.includes("ambience")&&!(shot.subjects||[]).length)||/空镜|无人街|空无一人|empty establishing|empty room/i.test([shot.action,shot.title].join(" "));
    const meta=(Array.isArray(shot.subjects)?shot.subjects:[]).filter(Boolean);
    const count=empty||object?0:clamp(meta.length||(/两人|二人|对话|看向对方|二人对话|two.shot|reverse|ots/i.test(text+" "+shot.space+" "+shot.position)?2:1),1,5);
    const comp=String(shot.composition||"");
    const left=/(left|左)/.test(comp)||["thirds","negative","eyeroom","balance","split"].includes(comp),right=/(right|右)/.test(comp);
    const offset=clamp(Number(shot.subjectOffset)||0,-1,1);
    const lensN=Number(shot.focal)||lensMap[shot.lens]||parseFloat(shot.lens)||35;
    const focal=clamp(lensN,12,240),base=sizes[shot.size]||sizes.medium;
    let distance=base[0]*(lensMap[shot.lens]||35)/35,aimY=base[1];
    if(/坐|蹲|seated|sits|sit down/i.test(shot.script||shot.action||"")&&!object)aimY-=.41;
    if(object){distance=Math.max(distance,.75);aimY=1.16}
    const subjects=Array.from({length:count},(_,i)=>{
      const a=meta[i],o=(a&&typeof a==="object")?a:{name:a||""};
      const pair=shot.space==="two_shot"||shot.space==="parallel"||/two.shot|双人|群像/.test(comp);
      const closeDistance=distance<2.9;
      let x=Number.isFinite(o.x)?o.x:i===0?((count>1&&!closeDistance)?-.65:0):i===1?((count>1&&!closeDistance)?1.0:1.12):i%2===0?-.8*i:.65*i;
      let z=Number.isFinite(o.z)?o.z:i===0?0:((pair?.45:1.65)+(i-1)*.57);
      if(!Number.isFinite(o.x)&&i>0) {
        if(["triangle","group","separate","parallel","axis_pair"].includes(shot.space))x=(i%2?1:-1)*(shot.space==="separate"?2.35:1.2);
        if(shot.space==="vertical")x=.55*i;
      }
      if(!Number.isFinite(o.z)&&i>0){
        const depth={two_shot:.32,parallel:.15,separate:.17,single:3.1,triangle:1.22,group:.83,foreground:2.3,layered_planes:2.6,axis_pair:.61};
        if(depth[shot.space]!=null)z=depth[shot.space]*i;
      }
      return {x:x+offset*.70,z,pose:o.pose||"",name:o.name||"",height:(i? .96:1)*1.76,face:i===0?.28:-.7};
    });
    const c=shot.position||"",ang=shot.angle||"";
    let az=c==="side"?75:c==="rear"?174:c==="three_quarter"?28:0;
    if(/profile|side|lateral/.test(c))az=75;
    if(/reverse|rear|back/.test(c))az=167;
    if(/three_quarter|quarter/.test(c))az=c.startsWith("rear")?136:32;
    if(c==="observer")az=14;
    if(c==="reverse")az=153;
    if(c==="reflection")az=-26;
    if(c==="inside_object")az=-8;
    if(c==="vehicle")az=62;
    if(c==="subject_mount")az=-11;
    if(c==="doorframe")az=9;
    if(c==="pov")az=-5;
    if(comp==="diagonal")az+=11;
    if(shot.space==="axis_pair")az-=11;
    if(shot.space==="axis_reset")az=0;
    if(/left/.test(c))az=-Math.abs(az||27);
    if(/right/.test(c))az=Math.abs(az||27);
    const ots=/ots|shoulder/.test(c)||/ots/.test(shot.space||"");
    if(ots)az=c.includes("left")?-18:18;
    let elev=ang==="high"?24:ang==="low"?-15:0;
    if(/high|俯|bird/.test(ang)||/high|overhead/.test(c))elev=30;
    if(/low|worm|仰/.test(ang)||c==="low")elev=-12;
    if(/top|overhead|vertical|birdseye/.test(ang)||c==="overhead")elev=76;
    if(/floor|ground/.test(c)||ang==="worm")elev=-24;
    if(ang==="slight_high")elev=11;
    if(ang==="slight_low")elev=-8;
    if(c==="inside_object")elev=-10;
    if(c==="vehicle")elev=4;
    if(shot.space==="open"||shot.space==="reestablish")distance*=1.11;
    if(comp==="tight")distance*=.89;
    if(shot.space==="tabletop"&&!object){aimY=Math.max(1.34,aimY+.015);elev=Math.max(elev,9)}
    const handProps=[...(Array.isArray(shot.props)?shot.props:[]),shot.script||""].join(" ");
    const types=[["sign",/招牌|霓虹字|neon sign|cinema sign/i],["ticket",/电影票|门票|车票|票根|old ticket|ticket stub/i],["reel",/胶片|胶卷|film reel|filmstrip/i],["letter",/信封|信件|信纸|letter|envelope/i],["key",/钥匙|key\b/i],["phone",/手机|电话|phone/i],["camera",/相机|摄像机|camera/i],["projector",/放映机|projector/i],["book",/书|册|book/i],["clock",/钟|手表|clock|watch/i],["door",/门把|handle|doorknob/i],["cup",/茶杯|水杯|杯子|cup|mug/i],["hand",/手指|掌心|手掌|指尖|finger|palm/i]];
    const objectType=types.find(([k,re])=>re.test(handProps))?.[0]||(cinema?"projector":"box");
    if(object){
      aimY=objectType==="projector"?1.29:objectType==="sign"?1.17:objectType==="reel"?1.16:1.00;
      const large=objectType==="projector"?1.30:objectType==="sign"?.91:.76;
      if(["detail","insert","extreme_close"].includes(shot.size))distance=large*(lensMap[shot.lens]||35)/35;
    }
    if(object&&["letter","ticket","book","phone","key"].includes(objectType))elev=Math.max(48,elev);
    const shift=comp==="negative"?.27:left?.35:right?.65:.50;
    const focusX=subjects[0]?.x||0;
    return {text,type,subjects,object,empty,ots,distance,aimY,az:az*rad,elev:elev*rad,
      focusX:focusX-offset*.7,centerX:w*shift,centerY:h*(comp==="headroom"?.6:comp==="horizon"?.45:.50),baseRoll:/dutch|cant|倾斜/.test(ang+" "+comp)?-.13:comp==="diagonal"?-.032:0,
      f:h*focal/24,baseF:h*35/24,w,h,seed:hash(shot.scene||shot.title||"stage")%1999,objectType};
  }
  function stageTime(shot,u){
    return u*(window.StageAnim?StageAnim.largestFrame(shot.duration||4):Math.max(0,Math.round((shot.duration||4)*24)-1))/24;
  }
  function stageCamera(shot,info,u){
    const source=shot.stage?.camera;
    if(!source)return null;
    const base=info.f*24/info.h;
    let normalized=source;
    if(!source.focal||source.keys?.some(k=>k?.focal===0)){
      normalized={...source,focal:source.focal||base,keys:source.keys?.map(k=>k.focal===0?{...k,focal:base}:k)};
    }
    const seconds=stageTime(shot,u);
    const key=window.StageAnim?StageAnim.sample(normalized,seconds):normalized;
    const rail=window.StagePaths?.sample(source.path,seconds*24);
    if(!rail)return key;
    let aim=null;
    if(source.path.heading==="tangent"){
      aim=pt(rail.dx,rail.dy,rail.dz);
    }else if(source.path.heading==="target"){
      const target=shot.stage.objects?.find(o=>o.id===source.path.targetId);
      if(target){
        const actor=StagePaths.object(target,seconds);
        const height=Number.isFinite(source.path.aimHeight)?source.path.aimHeight:1;
        aim=pt(actor.x-rail.x,(actor.y||0)+height-rail.y,actor.z-rail.z);
      }
    }
    return {...key,rail,aim};
  }
  function camera(info,shot,u,m,key=null){
    if(shot._wide){
      info.centerX=info.w/2;info.centerY=info.h/2;info.az=0;info.elev=0;info.baseRoll=0;
      m=B.cameraMotion({motion:'static'},0);key={rail:shot._wide,focal:35};
    }else if(shot._ai?.camera==='locked'){
      const f=shot._ai.frame;
      m=B.cameraMotion(shot,f);key=stageCamera(shot,info,f);
    }
    const {distance:d,w,h}=info, az=info.az+m.orbit;
    const scale=clamp(d/3.3,.24,2.2);
    const dir=pt(-Math.sin(az),0,Math.cos(az));
    const lateral=pt(Math.cos(az),0,Math.sin(az));
    const radius=Math.max(.15,d*(1-clamp(m.advance,-3,.78)));
    const offset=m.right*scale;
    let p=pt(info.focusX+Math.sin(az)*radius*Math.cos(info.elev)+lateral.x*offset,
      info.aimY+radius*Math.sin(info.elev)+m.up*scale,
      -Math.cos(az)*radius*Math.cos(info.elev)+lateral.z*offset);
    const followX=info.subjects[0]?m.followX*scale:0;
    const followZ=info.subjects[0]?m.followZ*d:0;
    let yaw=-az+m.pan,pitch=-info.elev+m.tilt;
    const re=clamp(m.reAim,0,1);
    if(re){const to=sub(pt(info.focusX,info.aimY,0),p),newYaw=Math.atan2(to.x,to.z);yaw+=re*Math.atan2(Math.sin(newYaw+az),Math.cos(newYaw+az));pitch+=re*(Math.atan2(to.y,Math.hypot(to.x,to.z))+info.elev)}
    if(key){
      p=key.rail?pt(key.rail.x,key.rail.y,key.rail.z):pt(p.x+(key.x||0),p.y+(key.y||0),p.z+(key.z||0));
      yaw+=(key.yaw||0)*rad;pitch+=(key.pitch||0)*rad;
      if(key.aim){
        const horizontal=Math.hypot(key.aim.x,key.aim.z);
        if(horizontal>1e-8)yaw=Math.atan2(key.aim.x,key.aim.z);
        if(horizontal>1e-8||Math.abs(key.aim.y)>1e-8)pitch=Math.atan2(key.aim.y,horizontal);
      }
    }
    const fwd=pt(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    const right=unit(cross(pt(0,1,0),fwd)),up=cross(fwd,right);
    const roll=info.baseRoll+m.roll+(key?.roll||0)*rad,co=Math.cos(roll),si=Math.sin(roll);
    const f=(key?.focal?info.h*clamp(key.focal,8,300)/24:info.f)*Math.exp(clamp(m.zoom,-1.8,1.8));
    const cameraPoint=a=>{const v=sub(a,p);return {x:dot(v,right),y:dot(v,up),z:dot(v,fwd)}};
    const screen=v=>{const z=Math.max(.04,v.z),x=f*v.x/z,y=-f*v.y/z;return {x:info.centerX+x*co-y*si,y:info.centerY+y*co+x*si,depth:v.z}};
    function unprojectFloor(px,py,height=0){
      const x=px-info.centerX,y=py-info.centerY;
      const a=(x*co+y*si)/f,b=(x*si-y*co)/f;
      const ray=pt(fwd.x+right.x*a+up.x*b,fwd.y+right.y*a+up.y*b,fwd.z+right.z*a+up.z*b);
      if(Math.abs(ray.y)<.00001)return null;
      const d=(height-p.y)/ray.y;
      if(d<=.08||d>500)return null;
      return pt(p.x+d*ray.x,height,p.z+d*ray.z);
    }
    return {roll,p,followX,followZ,dir,lateral,right,up,fwd,cameraPoint,screen,unprojectFloor,proj:a=>screen(cameraPoint(a)),f};
  }
  B.stageProjection=(shot,t,w,h)=>{
    const u=clamp(Number(t)||0,0,1),info=frameInfo(shot,w,h),m=B.cameraMotion(shot,u);
    const cam=camera(info,shot,u,m,stageCamera(shot,info,u));
    return {project(p){const v=cam.proj(p);return {...v,visible:v.depth>.08&&v.x>=0&&v.x<=w&&v.y>=0&&v.y<=h};},
      unprojectFloor:cam.unprojectFloor,camera:cam.p,direction:cam.fwd,
      right:cam.right,up:cam.up,roll:cam.roll,mm:cam.f*24/h,aim:pt(info.focusX,info.aimY,0),cx:info.centerX/w,cy:info.centerY/h};
  };
  // A per-pixel inverse-depth test avoids triangle ordering errors in drilled parts.
  function solidMesh(cx,info,cam,part){
    const verts=part.points.map(v=>pt(...v)),eye=verts.map(cam.cameraPoint);
    const bounds=eye.filter(a=>a.z>=.08).map(cam.screen);
    if(!bounds.length)return;
    const full=bounds.length!==eye.length;
    const left=full?0:Math.max(0,Math.floor(Math.min(...bounds.map(p=>p.x))));
    const top=full?0:Math.max(0,Math.floor(Math.min(...bounds.map(p=>p.y))));
    const w=full?info.w:Math.min(info.w,Math.ceil(Math.max(...bounds.map(p=>p.x))))-left;
    const h=full?info.h:Math.min(info.h,Math.ceil(Math.max(...bounds.map(p=>p.y))))-top;
    if(w<1||h<1)return;
    const surface=document.createElement('canvas');surface.width=w;surface.height=h;
    const ctx=surface.getContext('2d'),im=ctx.createImageData(w,h),rgba=im.data,zbuf=new Float32Array(w*h);
    function triangle(a,b,c,color){
      const det=(b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);
      if(Math.abs(det)<1e-9)return;
      const x0=Math.max(left,Math.floor(Math.min(a.x,b.x,c.x))),x1=Math.min(left+w,Math.ceil(Math.max(a.x,b.x,c.x)));
      const y0=Math.max(top,Math.floor(Math.min(a.y,b.y,c.y))),y1=Math.min(top+h,Math.ceil(Math.max(a.y,b.y,c.y)));
      for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
        const px=x+.5-c.x,py=y+.5-c.y;
        const s=((b.y-c.y)*px+(c.x-b.x)*py)/det,t=((c.y-a.y)*px+(a.x-c.x)*py)/det;
        if(s< -1e-7||t< -1e-7||s+t>1.0000001)continue;
        const idx=(y-top)*w+x-left,depth=s/a.depth+t/b.depth+(1-s-t)/c.depth;
        if(depth<=zbuf[idx])continue;
        zbuf[idx]=depth;const j=idx*4;
        rgba[j]=color[0];rgba[j+1]=color[1];rgba[j+2]=color[2];rgba[j+3]=255;
      }
    }
    for(const f of part.faces){
      const [a,b,c]=f.map(i=>verts[i]);
      const n=unit(cross(sub(c,a),sub(b,a)));
      const color=mix('#0a213a','#68b0df',clamp(.22+.74*dot(n,pt(-.36,.82,-.44)),.08,1));
      if(collect)collect.push([color,[a,b,c].map(v=>[v.x,v.z,v.y])]);
      const clipped=[];
      for(let j=0;j<3;j++){
        const p=eye[f[j]],q=eye[f[(j+1)%3]];
        if(p.z>=.08)clipped.push(cam.screen(p));
        if((p.z>=.08)!==(q.z>=.08)){
          const t=(.08-p.z)/(q.z-p.z);
          clipped.push(cam.screen(pt(p.x+t*(q.x-p.x),p.y+t*(q.y-p.y),.08)));
        }
      }
      const fill=rgb(color);
      for(let j=2;j<clipped.length;j++)triangle(clipped[0],clipped[j-1],clipped[j],fill);
    }
    ctx.putImageData(im,0,0);cx.drawImage(surface,left,top);
  }
  const extras=new WeakMap();
  function castFor(shot,info){
    const sig=JSON.stringify([shot.duration,shot.motion,shot.moves,shot.ease,shot.intensity,shot.script,shot.action,info.az,info.distance,info.subjects]);
    const cached=extras.get(shot);if(cached?.sig===sig)return cached.actors;
    const actors=info.subjects.map((person,i)=>{
      const act=person.pose||shot.script||shot.action||'';
      const run=/奔|跑|冲向|runs?/i.test(act);
      const walking=run||/走向|走过|走近|走来|行走|步行|迈步|穿过|walk|crosses|paces/i.test(act);
      const n=StageAnim.largestFrame(shot.duration||4),keys=[];
      const count=Math.min(30,n);
      for(let k=0;k<=count;k++){
        const frame=Math.round(n*k/count),m=B.cameraMotion(shot,frame/n),a=info.az+m.orbit;
        const x=i?0:m.followX*clamp(info.distance/3.3,.24,2.2),z=i?0:m.followZ*info.distance;
        keys.push({time:frame/24,ease:'linear',x:person.x+Math.cos(a)*x-Math.sin(a)*z,z:person.z+Math.sin(a)*x+Math.cos(a)*z});
      }
      const travel=keys.some(v=>Math.hypot(v.x-person.x,v.z-person.z)>.005);
      if(!travel&&walking){
        const d=Math.min((run?2.85:1.2)*(shot.duration||4),Math.max(.75,info.distance*.85))*(/向左|往左/.test(act)?-1:1);
        keys.splice(0,keys.length,{time:0,ease:'linear',x:person.x-d/2,z:person.z},{time:n/24,ease:'linear',x:person.x+d/2,z:person.z});
      }
      return {id:'script-'+i,name:person.name||'剧本人物 '+(i+1),model:i%2?'actor_b':'actor',color:i%2?'#607f82':'#b4754e',
        x:person.x,y:0,z:person.z,ry:-person.face/rad,action:run?'run':walking||travel?'walk':'idle',keys,scale:person.height/1.76,scriptActor:true,walking:walking||travel};
    });
    extras.set(shot,{sig,actors});return actors;
  }
  B.castFor=shot=>shot.stage?.hideSubjects||shot.imageMode==='plate'&&(shot.media||shot.visualRef)?[]:castFor(shot,frameInfo(shot,1280,720));
  B.isActor=o=>StageModels.models.some(m=>m.actor&&m.id===o.model);
  const refCache=new WeakMap();
  function referenceShot(source,w,h){
    const cached=refCache.get(source);
    if(cached&&cached.w===w&&cached.h===h)return cached.shot;
    const cfg=source._ai;
    const shot={...source,stage:{objects:[],...(source.stage||{})}};
    if(source.imageMode==='plate'&&(source.media||source.visualRef))shot.stage.hideSubjects=true;
    if(cfg.clean){shot.imageMode='reference';shot.stage.background='studio';delete shot.cineMesh}
    if(cfg.camera==='wide'){
      const actors=[...B.castFor(source),...(source.stage?.objects||[]).filter(B.isActor)].filter(a=>!cfg.actor||a.id===cfg.actor);
      const bounds=[Infinity,-Infinity,Infinity,-Infinity,Infinity];
      for(const actor of actors)for(let i=0;i<=48;i++){
        const p=StagePaths.object(actor,stageTime(source,i/48)),r=.52*(p.scale||1);
        bounds[0]=Math.min(bounds[0],p.x-r);bounds[1]=Math.max(bounds[1],p.x+r);
        bounds[2]=Math.min(bounds[2],p.y-.15);bounds[3]=Math.max(bounds[3],p.y+4*r);
        bounds[4]=Math.min(bounds[4],p.z);
      }
      if(actors.length){
        const [l,r,b,t,z]=bounds,d=Math.max(t-b,(r-l)*h/w)*1.68;
        const point=pt((l+r)/2,(b+t)/2,z-d);
        shot._wide=point;
      }
    }
    refCache.set(source,{w,h,shot});return shot;
  }
  function makeScene(cx,info,cam,pal,m,shot,u,plateOnly=false){
    const shapes=[],near=.08,lineScale=info.h/650;
    const colorStroke=mix(pal.ink,pal.paper,.13);
    let propYaw=0, propDepthBias=0;
    const stagePoint=a=>propYaw?pt(a.x*Math.cos(propYaw)-a.z*Math.sin(propYaw),a.y,a.x*Math.sin(propYaw)+a.z*Math.cos(propYaw)):a;
    function clipped(list,loop){
      const a=list.map(stagePoint).map(cam.cameraPoint);
      if(a.every(k=>k.z>=near))return a.map(cam.screen);
      if(a.every(k=>k.z<near))return [];
      if(!loop&&a.length!==2)return [];
      const dst=[];
      for(let i=0;i<(loop?a.length:a.length-1);i++){
        const x=a[i],y=a[(i+1)%a.length];
        if(x.z>=near)dst.push(x);
        if((x.z<near)!==(y.z<near)){
          const t=(near-x.z)/(y.z-x.z);dst.push(pt(x.x+(y.x-x.x)*t,x.y+(y.y-x.y)*t,near));
        }
        if(!loop&&i===a.length-2&&y.z>=near)dst.push(y);
      }
      return dst.map(cam.screen);
    }
    function path(points,fill,stroke,width=1,loop=true,priority=0) {
      if(collect && loop && fill && !String(fill).startsWith("rgba") && points.length>=3){
        const pts=points.map(stagePoint).map(a=>[a.x,a.z,a.y].map(x=>Math.round(x*10000)/10000));
        collect.push([fill,pts]);
      }
      const xy=clipped(points,loop);
      if(xy.length<(loop?3:2))return;
      if(xy.every(s=>s.x< -3)||xy.every(s=>s.x>info.w+3)||xy.every(s=>s.y< -3)||xy.every(s=>s.y>info.h+3))return;
      const z=xy.reduce((s,a)=>s+a.depth,0)/xy.length+priority+propDepthBias;
      shapes.push({z,paint(){cx.beginPath();cx.moveTo(xy[0].x,xy[0].y);for(let j=1;j<xy.length;j++)cx.lineTo(xy[j].x,xy[j].y);if(loop)cx.closePath();if(fill){cx.fillStyle=fill;cx.fill()}if(stroke){cx.lineWidth=width*lineScale;cx.strokeStyle=stroke;cx.stroke()}}});
    }
    const seg=(a,b,col=colorStroke,lw=1,pr=0)=>path([a,b],null,col,lw,false,pr);
    const rectZ=(x1,y1,x2,y2,z,col,stroke=colorStroke,lw=1,offset=0)=>path([pt(x1,y1,z),pt(x2,y1,z),pt(x2,y2,z),pt(x1,y2,z)],col,stroke,lw,true,offset);
    function box(x,y,z,dx,dy,dz,col){
      const p=(i,j,k)=>pt(x+(i-.5)*dx,y+j*dy,z+(k-.5)*dz);
      path([p(0,0,0),p(1,0,0),p(1,1,0),p(0,1,0)],col,colorStroke,.86);
      path([p(1,0,1),p(0,0,1),p(0,1,1),p(1,1,1)],mix(col,pal.ink,.10),colorStroke,.8);
      path([p(0,0,1),p(0,0,0),p(0,1,0),p(0,1,1)],mix(col,pal.ink,.2),colorStroke,.8);
      path([p(1,0,0),p(1,0,1),p(1,1,1),p(1,1,0)],mix(col,pal.ink,.29),colorStroke,.8);
      path([p(0,1,0),p(1,1,0),p(1,1,1),p(0,1,1)],mix(col,pal.paper,.32),colorStroke,.65);
    }
    function disc(x,y,z,rx,ry,fill,stroke=colorStroke,lw=1,axis="xy",priority=0){
      const points=[];for(let j=0;j<32;j++){const a=j*TAU/32;
        points.push(axis==="xz"?pt(x+rx*Math.cos(a),y,z+ry*Math.sin(a)):pt(x+rx*Math.cos(a),y+ry*Math.sin(a),z))}
      path(points,fill,stroke,lw,true,priority);
    }
    function projector(x,y,z,big=1){
      const s=big,metal=mix(pal.ink,pal.mid,.3);
      box(x,y,z,.70*s,.42*s,.46*s,metal);
      for(const side of [-1,1]){
        const xx=x+side*.224*s,yy=y+.55*s,zz=z-.005;
        disc(xx,yy,zz,.214*s,.214*s,pal.shadow,colorStroke,2);
        disc(xx,yy,zz-.015,.15*s,.15*s,pal.mid,colorStroke,1.5);
        for(let j=0;j<5;j++){const a=j*TAU/5+u*(/转|放映|project/i.test(info.text)?5:0);disc(xx+.103*s*Math.cos(a),yy+.103*s*Math.sin(a),zz-.019,.037*s,.037*s,pal.ink,null)}
        disc(xx,yy,zz-.024,.032*s,.032*s,pal.paper);
      }
      box(x+.38*s,y+.13*s,z,.20*s,.20*s,.22*s,pal.ink);
      for(let j=0;j<5;j++)seg(pt(x-.26*s+j*.05*s,y+.12*s,z-.24*s),pt(x-.23*s+j*.05*s,y+.23*s,z-.24*s),pal.mid,1.2);
      path([pt(x+.48*s,y+.21*s,z),pt(x+4*s,y-.6*s,z+.5),pt(x+4*s,y+1.26*s,z+.5)],"rgba(255,229,163,.18)",null);
    }
    function smallObject(x,y,z,kind){
      if(kind==="projector"){projector(x,y,z,1.02);return}
      if(kind==="sign"){
        rectZ(x-.27,y-.12,x+.27,y+.56,z,pal.ink,pal.shadow,3);
        worldText("影",x,y+.22,z-.011,.43,pal.paper);return;
      }
      if(kind==="ticket"){
        const outline=[[-.31,-.14],[-.21,-.145],[-.18,-.125],[.27,-.14],[.29,-.09],[.268,-.07],[.31,.115],[-.282,.14],[-.30,.08],[-.28,.03],[-.32,0]];
        path(outline.map(([a,b])=>pt(x+a,y+.016,z+b)),mix(pal.accent,pal.paper,.46),pal.ink,1.6);
        for(let n=0;n<6;n++)seg(pt(x+.17,y+.019,z-.115+n*.039),pt(x+.17,y+.019,z-.092+n*.039),pal.shadow,1.4);
        const a=x-.245;
        for(let j=0;j<7;j++)seg(pt(a+.042*j,y+.022,z+.05),pt(a+.042*j,y+.022,z+.10),pal.ink,j%3+1);
        seg(pt(x-.245,y+.023,z-.075),pt(x+.12,y+.023,z-.075),pal.shadow,2.7);
        flatText("电 影 院",x-.038,y+.023,z+.04,.070,pal.ink);
        flatText("今日  ·  ADMIT ONE",x-.055,y+.023,z-.044,.036,pal.ink);
        flatText("0187",x+.222,y+.024,z+.02,.024,pal.ink);
        return;
      }
      if(kind==="reel"){
        disc(x,y+.21,z,.22,.22,pal.shadow,pal.ink,2);
        disc(x,y+.21,z-.002,.199,.199,mix(pal.shadow,pal.paper,.23),pal.ink,1,"xy",-.065);
        for(let j=0;j<6;j++){
          const a=TAU*j/6+u*(/转|spin|turn/i.test(info.text)?3.7:0);
          disc(x+.137*Math.cos(a),y+.21+.137*Math.sin(a),z-.004,.046,.046,pal.ink,pal.shadow,1,"xy",-.18);
        }
        disc(x,y+.21,z-.007,.043,.043,pal.mid,pal.ink,1.9,"xy",-.22);
        disc(x,y+.21,z-.009,.016,.016,pal.ink,null,1,"xy",-.24);
        path([pt(x+.17,y+.13,z),pt(x+.31,y+.015,z),pt(x+.69,y+.009,z-.11),pt(x+.7,y+.01,z-.06),pt(x+.29,y+.016,z+.05)],pal.ink,null);return;
      }
      if(kind==="cup"){
        box(x,y,z,.27,.05,.25,pal.mid);disc(x,y+.205,z,.13,.14,pal.paper,pal.ink,1.4);disc(x+.13,y+.20,z+.01,.078,.07,pal.wall,pal.ink,2);return;
      }
      if(kind==="door"){box(x,y,z,.65,.48,.08,pal.wall);box(x,y+.19,z-.08,.29,.055,.08,pal.shadow);return}
      if(kind==="hand"){
        const fingers=[[-.19,0],[-.21,-.06],[-.18,-.13],[-.13,-.14],[-.07,-.045],[-.045,-.235],[.005,-.24],[.02,-.08],[.067,-.25],[.11,-.238],[.083,-.07],[.15,-.186],[.187,-.164],[.133,-.014],[.191,-.071],[.215,-.045],[.12,.14],[-.065,.19],[-.157,.14]];
        path(fingers.map(([a,b])=>pt(x+a,y+.015,z+b)),pal.face,pal.ink,1.4);return;
      }
      if(kind==="letter"||kind==="book"||kind==="phone"){
        const cover=kind==="letter"?pal.paper:kind==="phone"?pal.ink:pal.accent;
        box(x,y,z,.59,.037,.36,cover);
        path([pt(x-.27,y+.04,z+.15),pt(x,y+.04,z-.03),pt(x+.27,y+.04,z+.15)],null,colorStroke,1.3,false);
        if(kind==="book")seg(pt(x-.21,y+.044,z-.17),pt(x-.21,y+.044,z+.17),pal.ink,2);
        if(kind==="phone")box(x,y+.038,z,.50,.008,.26,pal.shadow);
      }else if(kind==="key"){
        disc(x-.12,y+.01,z,.105,.075,pal.accent,pal.ink,3,"xz");disc(x-.12,y+.015,z,.045,.033,pal.wall,pal.ink,1,"xz");
        box(x+.07,y,z,.28,.024,.034,pal.shadow);box(x+.17,y,z+.036,.04,.028,.09,pal.shadow);
      }else if(kind==="clock"){disc(x,y+.18,z,.21,.21,pal.paper,pal.ink,3);seg(pt(x,y+.18,z-.01),pt(x+.08,y+.30,z-.01),pal.ink,3);seg(pt(x,y+.18,z-.01),pt(x-.10,y+.19,z-.01),pal.ink,2)}
      else{box(x,y,z,.52,.32,.32,kind==="camera"?pal.ink:pal.accent);if(kind==="camera")disc(x,y+.17,z-.171,.132,.132,pal.shadow,pal.ink,3)}
    }
    const outdoor=["forest","street","coast","cinema_front"].includes(info.type);
    function flatText(value,x,y,z,size,color){
      const c=cam.proj(stagePoint(pt(x,y,z))),r=cam.proj(stagePoint(pt(x+size,y,z))),u=cam.proj(stagePoint(pt(x,y,z+size)));
      if(Math.min(c.depth,r.depth,u.depth)<=.1)return;
      shapes.push({z:c.depth+propDepthBias-.22,paint(){
        cx.save();cx.transform((r.x-c.x)/100,(r.y-c.y)/100,(c.x-u.x)/100,(c.y-u.y)/100,c.x,c.y);
        cx.font='600 100px "Songti SC","PingFang SC",serif';cx.textAlign="center";cx.textBaseline="middle";cx.fillStyle=color;
        cx.fillText(value,0,0);cx.restore();
      }});
    }
    function worldText(value,x,y,z,size,color,depthBias=-.02){
      const c=cam.proj(stagePoint(pt(x,y,z))),right=cam.proj(stagePoint(pt(x+size,y,z))),up=cam.proj(stagePoint(pt(x,y+size,z)));
      if(c.depth<=.1||right.depth<=.1||up.depth<=.1)return;
      shapes.push({z:c.depth+depthBias+propDepthBias,paint(){
        cx.save();cx.transform((right.x-c.x)/100,(right.y-c.y)/100,(c.x-up.x)/100,(c.y-up.y)/100,c.x,c.y);
        cx.font='600 100px "Songti SC","PingFang SC",serif';cx.fillStyle=color;cx.textAlign="center";cx.textBaseline="middle";cx.fillText(value,0,0);cx.restore();
      }});
    }
    const renderSet=!plateOnly&&shot.stage?.background!=="studio";
    if(!renderSet&&!plateOnly){
      // The sweep is behind all models. Grid lines are split by metre so they remain in depth order.
      const floor="#c6c5b9",line="#b2b5ac";
      for(let z=-12;z<19;z++){
        path([pt(-22,0,z),pt(22,0,z),pt(22,0,z+1),pt(-22,0,z+1)],floor,null,0,true,800);
      }
      for(let i=-12;i<=12;i++){
        seg(pt(i,.002,-12),pt(i,.002,18),line,.66,700);
        seg(pt(-16,.002,i),pt(16,.002,i),line,.66,700);
      }
    }
    if(renderSet){
    if(info.type==="cinema_front"){
      const z=3.0;
      rectZ(-6.8,0,6.8,5.9,z,pal.shadow,pal.ink,1,1);
      for(let j=-3;j<=3;j++){
        const xx=j*1.6;
        box(xx,0,z-.06,.25,5.5,.17,pal.mid);
        rectZ(xx-.64,3.52,xx+.63,5.31,z-.02,pal.ink,pal.shadow,1.5);
        seg(pt(xx,3.52,z-.04),pt(xx,5.31,z-.04),pal.mid,2);
      }
      box(.65,2.72,2.39,8.2,.40,1.82,pal.ink);
      box(.65,2.79,1.44,8.30,.20,.13,mix(pal.accent,pal.paper,.23));
      for(let n=0;n<19;n++)disc(-3.30+n*.43,2.78,1.364,.033,.033,pal.paper,null);
      for(let j=0;j<3;j++){
        const xx=.55+j*.94;rectZ(xx,0,xx+.85,2.57,z-.19,pal.ink,pal.mid,2);
        rectZ(xx+.09,1.09,xx+.77,2.44,z-.21,mix(pal.shadow,pal.paper,.18),pal.shadow,1);
        seg(pt(xx+.18,.99,z-.23),pt(xx+.70,.99,z-.23),pal.mid,3);
      }
      rectZ(-2.98,.17,-.20,2.47,z-.19,pal.ink,pal.mid,2.2);
      rectZ(-2.83,.98,-.37,2.27,z-.22,mix(pal.mid,pal.paper,.22),pal.ink,1.5);
      for(const xx of [-2.3,-1.6,-.9])seg(pt(xx,.99,z-.23),pt(xx,2.28,z-.23),pal.shadow,1.5);
      box(-1.59,.92,2.55,2.87,.10,.54,pal.accent);
      rectZ(-4.66,1.63,-3.57,5.56,1.76,pal.ink,pal.mid,3);
      const chars=["影","院"];
      chars.forEach((ch,i)=>worldText(ch,-4.12,4.59-i*1.27,1.72,.85,i===0?pal.paper:pal.mid));
      for(let j=0;j<3;j++)box(.1,-.04,1.0-j*.37,9.3,.056,.69,pal.mid);
      for(let j=0;j<13;j++){
        const xx=rand(j,27)*14-7, zz=rand(j,31)*4-3.8;
        path([pt(xx,0,zz),pt(xx+.44,0,zz+.045),pt(xx+.69,0,zz+.10),pt(xx+.12,0,zz+.08)],mix(pal.paper,pal.mid,.23),null);
      }
    }
    const distant=mix(pal.mid,pal.paper,.47);
    if(outdoor){
      for(let j=-8;j<=8;j++){
        const x=j*3.0,zz=13+rand(j,info.seed)*3;
        const height=info.type==="street"?2+rand(j+3,info.seed)*6:1.5+rand(j+1,info.seed)*2.2;
        if(info.type==="street"||info.type==="cinema_front"){
          box(x,0,zz,2.65,height,2.2,distant);
          for(let row=0;row<Math.floor(height/1.0);row++)for(let col=0;col<3;col++)
            rectZ(x-1.01+col*.72,.3+row*.96,x-.63+col*.72,.73+row*.96,zz-1.11,pal.mid,null);
        }else{
          path([pt(x-3,0,zz),pt(x-1.6,height*.65,zz),pt(x,height,zz),pt(x+1.7,height*.77,zz),pt(x+3,0,zz)],distant,null);
        }
      }
      for(let k=0;k<13;k++){const z=1+k*1.25;seg(pt(-26,0,z),pt(26,0,z),mix(pal.wall,pal.paper,.55+k*.025),.72)}
      if(info.type==="coast"){
        for(let n=0;n<38;n++){
          const x=(rand(n,29)-.5)*40,z=rand(n,9)*13+1;seg(pt(x,.025,z),pt(x+rand(n,2)*1.7+.2,.025,z),distant,1.5);
        }
        for(let j=0;j<11;j++){const z=j*.58-2;box(-2.0,0,z,.14,.97,.14,pal.shadow);if(j<10)seg(pt(-2,.79,z),pt(-2,.79,z+.58),pal.shadow,2)}
      }else if(info.type==="forest"){
        for(let j=0;j<21;j++){
          const x=(rand(j,7)-.5)*21,z=3+rand(j,8)*10,h=1.6+rand(j,2)*4.5;
          const tree=mix(pal.mid,pal.paper,Math.min(.52,(z-3)/15));
          path([pt(x-.07,0,z),pt(x+.10,0,z),pt(x+.03,h*.84,z)],pal.shadow,null);
          for(let k=0;k<3;k++)path([pt(x-(h*.23-k*.13),h*(.20+k*.17),z),pt(x,h*(.68+k*.16),z),pt(x+h*.25-k*.13,h*(.2+k*.17),z)],tree,colorStroke,.55);
        }
      }else{
        path([pt(-4,0,-12),pt(-1.75,0,-12),pt(-1.75,0,14),pt(-4,0,14)],pal.wall,null,.6,true,2);
        for(let j=-2;j<6;j++){const z=j*2.1;seg(pt(1.8,.014,z),pt(1.8,.014,z+.91),pal.paper,3)}
        for(let j=-1;j<=3;j++){const z=j*2.9+2.7;box(-2.55,0,z,.095,3.4,.095,pal.shadow);seg(pt(-2.55,3.4,z),pt(-2.1,3.53,z),pal.ink,2);box(-2.04,3.45,z,.31,.07,.19,pal.shadow)}
      }
    }else{
      const corridor=info.type==="corridor"||/corridor|廊/.test(shot.space||"");
      const breadth=corridor?2.4:5.25,wallZ=corridor?11:5.75,ceil=3.65;
      rectZ(-breadth,0,breadth,ceil,wallZ,pal.wall,null,1,1.2);
      for(const side of [-1,1]){
        const x=side*breadth;
        path([pt(x,0,-8.5),pt(x,0,wallZ),pt(x,ceil,wallZ),pt(x,ceil,-8.5)],mix(pal.wall,pal.mid,side<0?.36:.61),null,1,true,6);
        seg(pt(x,.15,-5),pt(x,.15,wallZ),pal.shadow,1.4);
        seg(pt(x,ceil,-5),pt(x,ceil,wallZ),pal.shadow,1.6);
        for(let j=0;j<5;j++){const z=j*1.75-1.2;
          seg(pt(x-.01*side,.22,z),pt(x-.01*side,ceil-.1,z),pal.shadow,.7);
          if(corridor){path([pt(x-.02*side,0,z),pt(x-.02*side,0,z+.78),pt(x-.02*side,2.55,z+.78),pt(x-.02*side,2.55,z)],pal.shadow,colorStroke,1.25)}
        }
      }
      for(let zz=-6;zz<wallZ;zz+=.94)seg(pt(-breadth,0,zz),pt(breadth,0,zz),mix(pal.mid,pal.paper,.34),.78);
      for(let xx=-4;xx<=4;xx+=1)seg(pt(xx,0,-6),pt(xx,0,wallZ),mix(pal.mid,pal.paper,.4),.8);
      seg(pt(-breadth,0,wallZ-.03),pt(breadth,0,wallZ-.03),pal.shadow,2);
      if(info.type==="cinema"){
        const ticket=/售票|ticket booth|box office/i.test(info.text);
        const screenZ=wallZ-.07;
        rectZ(-3.4,.76,3.4,3.08,screenZ,pal.ink,pal.shadow,2);
        rectZ(-3.27,.89,3.27,2.95,screenZ-.02,ticket?pal.wall:mix(pal.paper,pal.accent,.13),null);
        if(ticket){
          for(let n=-2;n<=2;n++)box(n*1.13,.88,screenZ-.06,.058,2.04,.06,pal.shadow);
          box(0,.92,1.7,5.5,.16,.45,pal.shadow);box(0,0,1.82,5.2,.94,.23,pal.wall);
          for(let n=-3;n<=3;n++)seg(pt(n*.67,.12,1.69),pt(n*.67,.82,1.69),pal.mid,.8);
        }else{
          for(let j=0;j<2;j++)for(let n=-3;n<=3;n++){
            if(n===0)continue;
            const x=n*.98,z=2.1+j*1.08,coat=mix(pal.shadow,pal.accent,.24);
            box(x,.17,z,.67,.11,.53,coat);
            rectZ(x-.33,.30,x+.33,.88,z+.21,coat,colorStroke,1.2);
          }
          if(!info.object){
            box(-1.44,0,.9,.62,1.0,.50,pal.shadow);
            projector(-1.44,1.0,.9,.77);
          }
        }
      }else{
        const z=wallZ-.05;
        const doorX=corridor?0:-2.75;
        rectZ(doorX-.62,0,doorX+.62,2.55,z,pal.shadow,colorStroke,2.4);
        rectZ(doorX-.50,.12,doorX+.50,2.44,z-.023,pal.wall,colorStroke,1);
        seg(pt(doorX+.24,1.02,z-.05),pt(doorX+.42,1.02,z-.05),pal.ink,2.5);
        if(!corridor){
          rectZ(-.98,1.08,2.87,3.1,z,pal.paper,colorStroke,2.5);
          for(let j=0;j<4;j++)seg(pt(-.93+j*.94,1.07,z-.06),pt(-.93+j*.94,3.11,z-.06),pal.shadow,2);
          seg(pt(-1.0,2.1,z-.05),pt(2.88,2.1,z-.05),pal.shadow,2);
          for(let j=0;j<4;j++){
            const x=-1.15+j*.73;
            path([pt(x,0.012,3.55),pt(x+.62,.012,3.55),pt(x-.5,.012,1.20),pt(x-1.13,.012,1.20)],mix(pal.paper,pal.accent,.08),null);
          }
          box(2.58,0,2.0,1.25,.82,.70,pal.mid);
          box(2.58,.82,2.0,1.39,.06,.83,pal.shadow);
        }
      }
    }
    if(info.object){
      if(info.objectType==="sign"){
        box(0,.12,.24,.10,1.39,.12,pal.shadow);
      }else{
        box(0,.85,0,1.57,.09,.83,pal.mid);
        for(const x of [-.62,.62])box(x,0,.27,.09,.85,.09,pal.shadow);
      }
      propYaw=["sign","reel","clock"].includes(info.objectType)?info.az*.83:0;
      propDepthBias=-.55;
      smallObject(0,.946,0,info.objectType);
      propYaw=0;propDepthBias=0;
      if(/票|ticket/i.test(info.text)&&!["projector","ticket"].includes(info.objectType)){
        path([pt(-.21,.964,-.18),pt(.27,.964,-.22),pt(.32,.964,-.06),pt(-.18,.964,-.02)],pal.accent,pal.ink,1);
      }
    }
    }
    const action=String(shot.script||shot.action||"");
    const stageActor=(person,i,foreground=false)=>{
      const s=person.height/1.76;
      let x=person.x,z=person.z;
      if(i===0){x+=cam.lateral.x*cam.followX+cam.dir.x*cam.followZ;z+=cam.lateral.z*cam.followX+cam.dir.z*cam.followZ}
      const here=pt(x,0,z);
      let sit=/坐|座位|蹲|跪|seated|sits|sitting|kneels/.test(person.pose||action);
      const walk=/奔|跑|走向|走过|走近|走来|踏|迈|穿过|walk|runs|crosses|paces/i.test(person.pose||action)||Math.abs(cam.followX)+Math.abs(cam.followZ)>.04;
      const longHair=/女|姑娘|小姐|妈妈|少女|阿姨|婆婆|wife|mother|girl|woman/i.test(person.name+" "+person.pose)||(!i&&/女孩|少女|她独自/.test(action));
      const older=/爷|老[\u4e00-\u9fff]|叔|伯|阿婆|grand|elder|old man/.test(person.name+" "+person.pose)||(!i&&/老人|老放映员/.test(action));
      const speak=/说|问|喊|答|对话|回答|say|tell|call|ask|speak/i.test(action)||/[：“”]/.test(shot.script||"");
      const reach=/伸手|举起|递|推开|举手|挥|拿起|reaches|hands|raises|opens|points/i.test(action);
      const fear=/低头|垂下|沉默|俯身|looks down|bows/i.test(action);
      const gait=walk?Math.sin(u*TAU*1.35+i*.9):0,breath=Math.sin(u*Math.PI*2+i)*.006;
      const top=cam.proj(pt(x,(sit?1.28:1.76)*s,z));
      const base=cam.proj(here);
      if(top.depth<.07||base.depth<.07)return;
      const ground=(sit?.38:0), height=(sit?1.32:1.76)*s;
      const center=cam.proj(pt(x,.9-ground,z));
      const unitPx=cam.f/Math.max(.12,center.depth)*s;
      const xAxis=cam.proj(pt(x+cam.lateral.x*.4,0,z+cam.lateral.z*.4));
      const lean=(walk?.025*gait:0)+(fear?.025:0);
      const profile=clamp(Math.sin(person.face+info.az+m.orbit),-1,1);
      const rear=Math.cos(person.face+info.az+m.orbit)<-.15;
      const angle=Math.atan2(cam.p.y-(height*.85),Math.hypot(cam.p.x-x,cam.p.z-z));
      const silhouette=shot.composition==="silhouette";
      const coat=foreground||silhouette?pal.ink:(i%2?mix(pal.shadow,pal.paper,.26):mix(pal.ink,pal.shadow,.39));
      const coatLit=mix(coat,pal.paper,.21),shade=mix(coat,pal.ink,.46);
      // The cast shadow is on the floor, while the figure retains a drawn silhouette.
      disc(x+.11,.008,z+.06,.38*s,sit?.23:.18,mix(pal.mid,pal.paper,.17),null,0,"xz");
      shapes.push({z:center.depth-.02,paint(){
        const W=unitPx;
        cx.save();
        cx.translate(base.x,base.y);
        const vAngle=Math.atan2(top.y-base.y,top.x-base.x)+Math.PI/2;
        cx.rotate(vAngle);
        const vscale=Math.hypot(top.y-base.y,top.x-base.x)/Math.max(.001,height/s*W);
        cx.scale(W,W*Math.max(.24,vscale));
        if(angle>.94){
          cx.fillStyle=coat;cx.beginPath();cx.ellipse(0,-.57*s,.24,.29,profile*.25,0,TAU);cx.fill();
          cx.strokeStyle=pal.ink;cx.lineWidth=.018;cx.stroke();
          cx.fillStyle=pal.face;cx.beginPath();cx.ellipse(profile*.045,-.70*s,.143,.176,profile*.2,0,TAU);cx.fill();cx.stroke();
          cx.fillStyle=older?pal.shadow:pal.ink;cx.beginPath();cx.ellipse(profile*.012,-.755*s,.137,.141,profile*.12,0,TAU);cx.fill();
          cx.restore();return;
        }
        const y=(n)=>-(n-(sit&&n>.83?.44:0));
        function form(points,fill,stroke=pal.ink,lw=.012){
          cx.beginPath();cx.moveTo(...points[0]);for(let q=1;q<points.length;q++)cx.lineTo(...points[q]);cx.closePath();if(fill){cx.fillStyle=fill;cx.fill()}if(stroke){cx.lineWidth=lw;cx.strokeStyle=stroke;cx.stroke()}
        }
        function curve(points,fill,stroke=pal.ink,lw=.01,close=true){
          cx.beginPath();cx.moveTo(...points[0]);for(let q=1;q<points.length;q++){const a=points[q];if(a.length===2)cx.lineTo(...a);else if(a.length===4)cx.quadraticCurveTo(...a);else cx.bezierCurveTo(...a)}
          if(close)cx.closePath();if(fill){cx.fillStyle=fill;cx.fill()}if(stroke){cx.strokeStyle=stroke;cx.lineWidth=lw;cx.stroke()}
        }
        function ell(a,b,rx,ry,fill,stroke=null,lw=.01){
          cx.beginPath();cx.ellipse(a,b,rx,Math.max(.001,ry),0,0,TAU);cx.fillStyle=fill;cx.fill();if(stroke){cx.strokeStyle=stroke;cx.lineWidth=lw;cx.stroke()}
        }
        function limb(a,b,c,r1,r2,r3,col){
          const norm=(p,q)=>{const dx=q[0]-p[0],dy=q[1]-p[1],l=Math.hypot(dx,dy)||1;return [-dy/l,dx/l]};
          const n=norm(a,b),k=norm(b,c),v=[(n[0]+k[0])/2,(n[1]+k[1])/2];
          const step=(p,t,d)=>[p[0]+t[0]*d,p[1]+t[1]*d];
          form([step(a,n,r1),step(b,v,r2),step(c,k,r3),step(c,k,-r3),step(b,v,-r2),step(a,n,-r1)],col);
        }
        const ankleL=[-.11-.14*gait,-.095],ankleR=[.12+.14*gait,-.095];
        const kneeL=[sit?-.33:-.115-.055*gait,sit?-.55:-.51],kneeR=[sit?.24:.12+.055*gait,sit?-.53:-.50];
        const hipY=sit?-.58:-.92;
        limb([-.085,hipY],kneeL,ankleL,.115,.079,.052,shade);
        limb([.09,hipY],kneeR,ankleR,.117,.083,.056,mix(coat,pal.ink,.20));
        for(const [n,a] of [ankleL,ankleR].entries()){
          const fx=a[0],fy=a[1];form([[fx-.056,fy-.025],[fx+.045,fy-.02],[fx+.065+profile*.048,-.048],[fx+.10+profile*.075,-.031],[fx+.083+profile*.073,-.010],[fx-.062,-.011]],pal.ink);
        }
        cx.translate(lean,breath);
        const sW=.22*(1-.26*Math.abs(profile));
        const shoulderY=y(1.40),waist=y(.94),collarY=y(1.47);
        const rGesture=reach?.62:speak?.23:0;
        const leftE=[-sW-.055,shoulderY+.27+gait*.026],leftW=[-sW-.04-gait*.045,waist+.07];
        const rightE=[sW+.09+rGesture*.23,shoulderY+.22-rGesture*.22],rightW=[sW+.043+rGesture*.62,waist+.07-rGesture*.87];
        limb([-sW+.012,shoulderY],leftE,leftW,.086,.068,.047,shade);
        ell(leftW[0],leftW[1]+.043,.044,.071,pal.face,pal.ink,.009);
        curve([[-sW+.08,shoulderY-.038],[-sW-.025,shoulderY-.006,-sW-.008,shoulderY+.104],[-sW+.066,waist+.054],[-.013,waist+.09],[sW-.036,waist+.066],[sW+.01,shoulderY+.09],[sW+.018,shoulderY-.019,.08,shoulderY-.035]],coat);
        form([[-sW+.02,shoulderY+.035],[-.075,shoulderY+.01],[-.040,waist+.07],[-sW+.069,waist+.042]],coatLit,null);
        if(!rear){
          form([[-.087,collarY],[.072,collarY],[.035,shoulderY+.201],[-.058,shoulderY+.036]],pal.paper);
          form([[-.121,shoulderY-.018],[-.08,collarY+.008],[-.042,shoulderY+.183],[-.147,shoulderY+.066],[-.111,shoulderY+.049]],coatLit);
          curve([[-.018,shoulderY+.19],[-.017,waist-.03]],null,pal.ink,.008,false);
          for(let k=0;k<2;k++)ell(.016,waist-.072-k*.079,.011,.011,pal.ink);
        }else curve([[-sW+.026,shoulderY+.045],[0,shoulderY+.09,sW-.02,shoulderY+.04]],null,shade,.014,false);
        limb([sW-.015,shoulderY+.023],rightE,rightW,.079,.065,.042,coatLit);
        ell(rightW[0]+(reach?.022:0),rightW[1]+.033,.044,.065,pal.face,pal.ink,.009);
        if(reach)curve([[rightW[0]-.02,rightW[1]+.03],[rightW[0]+.04,rightW[1]-.02,rightW[0]+.107,rightW[1]-.035]],null,pal.face,.026,false);
        const headX=profile*.024,headY=y(1.59)+(fear?.022:0);
        cx.translate(headX,headY);
        cx.rotate(fear?.10*profile:0);
        form([[-.058,.06],[.058,.067],[.068,.165],[-.063,.174]],mix(pal.face,pal.shadow,.22));
        curve([[-.108,-.040],[-.125,-.148,-.049,-.178,.02,-.17],[.103,-.17,.135,-.106,.116,-.012],[.106,.055,.085,.101,.036,.132],[-.014,.157,-.055,.119,-.078,.087],[-.111,.048,-.116,.014,-.108,-.04]],rear?shade:pal.face,pal.ink,.012);
        if(rear){
          curve([[-.103,-.051],[-.113,-.155,-.033,-.192,.039,-.177],[.137,-.156,.135,-.077,.12,.015],[.094,.068,.059,.090],[.011,.073,-.047,.108,-.083,.072],[-.107,.032,-.114,-.016,-.103,-.051]],pal.ink);
        }else{
          const flip=profile<0?-1:1,side=Math.abs(profile);
          if(longHair)curve([[-.104,-.074],[-.157,.014,-.147,.119,-.116,.206],[-.096,.186,-.041,.182,-.036,.165],[-.081,.115,-.075,.038,-.064,.004]],pal.ink);
          cx.scale(flip,1);
          const sh=side*.049;
          curve([[-.099,-.013],[-.15,-.075,-.118,-.157,-.048,-.177],[.024,-.207,.107,-.164,.12,-.096],[.068,-.072,.028,-.09,.004,-.101],[-.035,-.082,-.047,-.037,-.069,-.022],[-.083,.011,-.082,.038],[-.102,.018]],older?pal.shadow:pal.ink);
          curve([[-.096,.012],[-.119,-.017,-.132,.013,-.115,.04],[-.098,.065,-.078,.047,-.08,.037]],pal.face,pal.ink,.006);
          const eyeY=-.028+Math.min(.022,angle*.025),eyex=.053+sh;
          curve([[eyex-.030,eyeY-.003],[eyex-.009,eyeY-.021,eyex+.022,eyeY-.005]],null,pal.ink,.010,false);
          curve([[eyex-.028,eyeY+.003],[eyex-.004,eyeY+.012,eyex+.017,eyeY+.004]],null,pal.shadow,.005,false);
          ell(eyex+.001,eyeY+.001,.008,.009,pal.ink);
          if(side<.76){
            const fX=-.043+sh*1.12;
            curve([[fX-.023,eyeY],[fX,eyeY-.014,fX+.02,eyeY+.001]],null,pal.ink,.008,false);
            ell(fX+.003,eyeY+.002,.006,.007,pal.ink);
          }
          curve([[.029+sh,-.017],[.030+sh,.011,.045+sh,.03],[.026+sh,.04,.012+sh,.031]],null,pal.shadow,.007,false);
          curve([[-.003+sh,.073],[.018+sh,.077,.048+sh,.066]],null,pal.ink,.007,false);
          curve([[-.074,.057],[-.055,.100,-.032,.124,.009,.132]],null,pal.shadow,.008,false);
          for(let j=0;j<3;j++)curve([[-.090+j*.017,-.087],[-.071+j*.019,-.139,-.035+j*.023,-.148]],null,coatLit,.004,false);
          if(older){
            curve([[.0,.059],[.019,.055,.026,.064]],null,pal.shadow,.004,false);
            curve([[-.038,-.061],[.005,-.072,.049,-.061]],null,pal.shadow,.004,false);
            curve([[.055+sh,.042],[.073+sh,.052,.066+sh,.083]],null,pal.shadow,.004,false);
          }
          cx.scale(flip,1);
        }
        cx.restore();
      }});
    };
    if(renderSet){
    if(!info.object&&shot.space==="tabletop"){
      if(info.objectType==="ticket"&&/掏|贴|拿|递|举|hold|raise|hand/i.test(action)){
        const xx=info.subjects[0]?.x||0,zz=info.subjects[0]?.z||0;
        rectZ(xx+.16,1.03,xx+.42,1.19,zz-.19,pal.accent,pal.ink,2,-.4);
        seg(pt(xx+.19,1.14,zz-.20),pt(xx+.35,1.14,zz-.20),pal.ink,1.9,-.4);
      }else{
        box(0,.82,-.10,1.61,.10,.63,pal.mid);propDepthBias=-.25;
        smallObject(-.22,.925,-.22,info.objectType);propDepthBias=0;
      }
    }
    if(["vertical","axis_path"].includes(shot.space)){
      for(let j=0;j<6;j++)box(-1.95,j*.095,1.15+j*.39,1.54,.105,.42,pal.wall);
    }
    if(shot.space==="threshold"||shot.position==="doorframe"||shot.composition==="frame"){
      for(const x of [-1.63,1.63])box(x,0,-.95,.26,2.6,.24,pal.shadow);
      box(0,2.56,-.95,3.53,.20,.24,pal.shadow);
    }
    if(["foreground","layered_planes"].includes(shot.space)||["layer","split"].includes(shot.composition)){
      box(-1.12,0,-.79,.24,2.21,.4,pal.shadow);
      if(shot.composition==="split")box(.04,0,.88,.10,2.83,.13,pal.shadow);
    }
    if(shot.space==="reflection"||shot.position==="reflection"){
      rectZ(.76,.62,2.65,2.57,1.01,mix(pal.paper,pal.mid,.17),pal.ink,3);
      for(let n=0;n<3;n++)seg(pt(1.04+n*.24,1.81,1.00),pt(1.37+n*.24,2.23,1.00),pal.paper,2);
    }
    if(shot.composition==="leading"||shot.space==="axis_path"){
      for(const xx of [-1.2,1.2])seg(pt(xx,.01,-9),pt(xx,.01,8),pal.shadow,2.3);
    }
    if(shot.space==="offscreen"&&!info.object)seg(pt(-2.15,0,-.5),pt(-2.15,2.72,-.5),pal.shadow,6);
    }
    const ref=shot._ai,actorMode=ref?.people||'full';
    const show=a=>actorMode!=='off'&&(!ref?.actor||ref.actor===a.id);
    const extras3d=[];
    if(!plateOnly&&!shot.stage?.hideSubjects){
      const cast=castFor(shot,info);
      info.subjects.forEach((a,i)=>{
        const src=cast[i];if(!show(src))return;
        if(src.walking||actorMode==='marks')extras3d.push(src);else stageActor(a,i);
      });
    }
    if(!plateOnly&&!shot.stage?.hideSubjects&&actorMode==="full"&&!ref?.actor&&info.ots&&!info.object&&!info.empty){
      const z=Math.max(-2.4,-info.distance*.56),side=String(shot.position).includes("right")?1:-1;
      stageActor({x:side*clamp(info.distance*.315,.4,1.35),z,name:"",pose:"",height:1.86,face:Math.PI},0,true);
    }
    if(renderSet&&!info.empty&&!info.object&&/桌子|桌前|桌上|desk|table\b/i.test(info.text))box(-.82,.76,-.48,1.2,.08,.66,pal.shadow);
    if(window.StageModels&&(shot.stage?.objects?.length||extras3d.length)){
      const seconds=stageTime(shot,u);
      for(const source of [...(shot.stage?.objects||[]),...extras3d]){
        const actor=B.isActor(source);
        if(actor?!show(source):ref?.clean)continue;
        const o=window.StagePaths?StagePaths.object(source,seconds):window.StageAnim?StageAnim.sample(source,seconds):source;
        if(o.visible===false)continue;
        if(actor&&actorMode==='marks'){
          const sc=(o.scale||1),c=source.color||'#dc884c',h=(StageModels.models.find(a=>a.id===o.model)?.height||1.78)*sc;
          disc(o.x,o.y+.012,o.z,.23*sc,.23*sc,c,null,0,'xz');
          box(o.x,o.y,o.z,.15*sc,.81*h,.15*sc,c);
          box(o.x,o.y+.84*h,o.z,.16*h,.16*h,.16*h,c);
          continue;
        }
        if(!plateOnly&&o.visible!==false){
          const spec=StageModels.models.find(k=>k.id===o.model);
          if(spec){
            const scale=o.scale||1;
            const r=Math.min(1.3,Math.max(.085,(spec.actor?.25:Math.max(spec.width,spec.depth)*.32)*scale));
            const yy=o.y||0;
            if(yy>=-.08&&yy<3)disc((o.x||0)+.1*scale,.008,(o.z||0)+.09*scale,r*(1+Math.max(0,yy)*.25),r*.55,"rgba(48,61,57,.15)",null,0,"xz",.28);
          }
        }
        StageModels.paintObject(o,seconds,cam.p,(points,color)=>path(points,color,color,.32),source);
      }
    }
    if(shot.cineMesh?.faces && shot.cineMesh?.points) {
      const z=cam.cameraPoint(pt(0,shot.cineMesh.kind==='plate'?.21:1.8,0)).z;
      shapes.push({z,paint:()=>solidMesh(cx,info,cam,shot.cineMesh)});
    }
    shapes.sort((a,b)=>b.z-a.z);
    // A depth-dependent defocus preview keeps actors and environment on their own planes.
    const focusPlan=focusDesign(shot),refocus=focusPlan!==null;
    const focus=(focusPlan==="rack_near"?1:0)+m.focus;
    const focusZ=Math.max(.1,info.distance*(1-clamp(m.advance,-3,.78)))+clamp(focus,0,1)*2.05;
    for(const shape of shapes){
      if(refocus){
        const amount=clamp(Math.abs(shape.z-focusZ)*1.15,0,5.4)*lineScale;
        cx.filter=amount>.25?'blur('+amount.toFixed(1)+'px)':'none';
      }
      shape.paint();
    }
    cx.filter="none";
    if(renderSet&&["inside_object","vehicle"].includes(shot.position)){
      const context=shot.position==="vehicle";
      cx.fillStyle=pal.ink;cx.beginPath();
      cx.moveTo(0,0);cx.lineTo(info.w*.12,0);cx.lineTo(info.w*.025,info.h);cx.lineTo(0,info.h);cx.closePath();cx.fill();
      cx.beginPath();cx.moveTo(0,info.h);cx.lineTo(0,info.h*(context?.87:.91));cx.quadraticCurveTo(info.w*.55,info.h*.98,info.w,info.h*(context?.81:.91));cx.lineTo(info.w,info.h);cx.closePath();cx.fill();
    }
    if(renderSet&&/雨|rain/i.test(info.text)&&!/雨停|雨后|rain stopped/i.test(info.text)&&outdoor){
      cx.strokeStyle=mix(pal.shadow,pal.paper,.54);cx.lineWidth=.95*lineScale;
      for(let j=0;j<42;j++){const a=(rand(j,7)+u*.065)%1,b=(rand(j,13)+u*.74)%1;cx.beginPath();cx.moveTo(a*info.w,b*info.h);cx.lineTo(a*info.w-info.h*.013,b*info.h+info.h*.049);cx.stroke()}
    }
  }
  const firstFocus=new Map(B.motions.map(x=>[x.id,(x.steps?.flat()||[x.id]).find(id=>id==="rack"||id==="rack_near")||null]));
  function focusDesign(shot){
    if(!Array.isArray(shot.moves)||!shot.moves.length)return firstFocus.get(shot.motion)||null;
    return shot.moves.map(s=>firstFocus.get(s?.id||s)).find(Boolean)||null;
  }
  const photoLayers=new WeakMap();
  function focusPlate(img,frac){
    if(!photoLayers.has(img)){
      const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=Math.min(1,1600/Math.max(w,h));
      const surface=(a,b)=>{const c=document.createElement("canvas");c.width=Math.max(1,Math.round(a));c.height=Math.max(1,Math.round(b));return c};
      const sw=Math.max(1,Math.round(w*k)),sh=Math.max(1,Math.round(h*k)),thumb=surface(sw/18,sh/18);
      thumb.getContext("2d").drawImage(img,0,0,thumb.width,thumb.height);
      const sides=[false,true].map(right=>{
        const cv=surface(sw,sh),c=cv.getContext("2d");
        c.imageSmoothingEnabled=true;c.drawImage(thumb,0,0,sw,sh);
        const mask=c.createLinearGradient(0,0,sw,0);
        mask.addColorStop(.27,right?"transparent":"#000");mask.addColorStop(.73,right?"#000":"transparent");
        c.globalCompositeOperation="destination-in";c.fillStyle=mask;c.fillRect(0,0,sw,sh);
        return cv;
      });
      photoLayers.set(img,{sides,cv:surface(sw,sh)});
    }
    const {sides,cv}=photoLayers.get(img),c=cv.getContext("2d");
    c.globalAlpha=1;c.drawImage(img,0,0,cv.width,cv.height);
    c.globalAlpha=frac;c.drawImage(sides[0],0,0);c.globalAlpha=1-frac;c.drawImage(sides[1],0,0);c.globalAlpha=1;
    return cv;
  }
  function drawPlate(cx,w,h,img,m,shot){
    const focusPlan=focusDesign(shot);
    if(focusPlan)img=focusPlate(img,clamp((focusPlan==="rack_near"?1:0)+m.focus,0,1));
    const iw=img.naturalWidth||img.width,ih=img.naturalHeight||img.height;
    const fit=Math.max(w/iw,h/ih);
    const ratio=Math.max(.3,Math.exp(clamp(m.zoom,-1.8,1.8))/(1-clamp(m.advance,-2,.75)));
    // A supplied picture is a single plane. Wider framing exposes the matte around it.
    const dw=iw*fit*ratio,dh=ih*fit*ratio;
    const dx=-m.right*w*.14-m.pan*w*.62,dy=m.up*h*.16+m.tilt*h*.74;
    cx.fillStyle="#242628";cx.fillRect(0,0,w,h);cx.save();
    cx.translate(w*.5+dx,h*.5+dy);cx.rotate(m.roll);
    const orb=m.orbit, tilt=clamp(Math.sin(orb)*.22,-.34,.34);
    if(Math.abs(tilt)<.001){
      cx.drawImage(img,-dw/2,-dh/2,dw,dh);
    }else{
      const strips=48;
      for(let i=0;i<strips;i++){
        const a=i/strips-.5,b=(i+1)/strips-.5;
        const f=x=>x/(1+tilt*x);
        const left=f(a)*dw,right=f(b)*dw;
        const height=dh/(1+tilt*(a+b)/2);
        cx.drawImage(img,i*iw/strips,0,iw/strips+.12,ih,left,-height/2,right-left+1,height);
      }
    }
    cx.restore();
  }
  let collect=null;
  B.blocking=(shot,w,h)=>{
    const c=document.createElement('canvas');c.width=w;c.height=h;
    collect=[];try{B.draw(c,shot,0);return collect;}finally{collect=null;}
  };
  B.draw=(canvas,shot={},t=0,imageOrNull=null)=>{
    const w=canvas.width,h=canvas.height;
    if(!w||!h)return;
    if(shot._ai){shot=referenceShot(shot,w,h);if(shot._ai.clean)imageOrNull=null;}
    const cx=canvas.getContext("2d",{alpha:false});
    const pic=imageOrNull&&(imageOrNull.naturalWidth||imageOrNull.width)>0?imageOrNull:null;
    const u=clamp(Number(t)||0,0,1), m=B.cameraMotion(shot,u);
    cx.save();cx.setTransform(1,0,0,1,0,0);cx.globalAlpha=1;cx.filter="none";cx.lineJoin="round";cx.lineCap="round";
    if(pic&&shot.imageMode==="plate"){
      if(shot.stage){
        const info=frameInfo(shot,w,h),at=shot._ai?.camera==='locked'?shot._ai.frame:u,key=stageCamera(shot,info,at);
        const move=shot._wide?B.cameraMotion({motion:'static'},0):B.cameraMotion(shot,at);
        const backingMotion=key?.rail?{...B.cameraMotion({motion:"static"},0),focus:move.focus}:move;
        const plain=camera({...info},{...shot,_ai:null,_wide:null},at,backingMotion),cam=key||shot._wide?camera(info,shot,at,move,key):plain;
        // Project the photo as a flat backing at the shot's subject distance. Meshes stay three-dimensional.
        const altered=key&&(key.rail||key.x||key.y||key.z||key.yaw||key.pitch||key.roll||Math.abs((key.focal||0)-info.f*24/h)>.001);
        cx.fillStyle="#242628";cx.fillRect(0,0,w,h);cx.save();
        let showPlate=true;
        if(altered){
          const d=Math.max(.45,info.distance);
          const o=pt(plain.p.x+plain.fwd.x*d,plain.p.y+plain.fwd.y*d,plain.p.z+plain.fwd.z*d);
          const dx=pt(o.x+plain.right.x,o.y+plain.right.y,o.z+plain.right.z);
          const dy=pt(o.x+plain.up.x,o.y+plain.up.y,o.z+plain.up.z);
          const base=[o,dx,dy].map(plain.proj),v=[o,dx,dy].map(cam.proj);
          if(v.every(p=>p.depth>.08)){
            const ax=base[1].x-base[0].x,ay=base[1].y-base[0].y,bx=base[2].x-base[0].x,by=base[2].y-base[0].y,det=ax*by-ay*bx;
            const ex=v[1].x-v[0].x,ey=v[1].y-v[0].y,fx=v[2].x-v[0].x,fy=v[2].y-v[0].y;
            const a=(ex*by-fx*ay)/det,b=(ey*by-fy*ay)/det,c=(fx*ax-ex*bx)/det,d2=(fy*ax-ey*bx)/det;
            cx.transform(a,b,c,d2,v[0].x-a*base[0].x-c*base[0].y,v[0].y-b*base[0].x-d2*base[0].y);
          }else showPlate=false;
        }
        if(showPlate)drawPlate(cx,w,h,pic,backingMotion,shot);
        cx.restore();makeScene(cx,info,cam,palette(shot,pic),m,shot,u,true);
      }else drawPlate(cx,w,h,pic,m,shot);
    }
    else{
      const info=frameInfo(shot,w,h),pal=palette(shot,pic),cam=camera(info,shot,u,m,stageCamera(shot,info,u));
      const night=/雨夜|夜景|深夜|夜幕|(?:^|[ ·/])夜(?:[ ·/]|$)|night/i.test([shot.scene,shot.environment].join(" "));
      if(night){
        pal.wall=mix(pal.wall,"#354451",.44);pal.mid=mix(pal.mid,"#394a56",.33);pal.shadow=mix(pal.shadow,"#293844",.32);
      }
      const grad=cx.createLinearGradient(0,0,0,h);
      grad.addColorStop(0,night?pal.shadow:mix(pal.paper,pal.mid,.18));grad.addColorStop(.64,night?pal.wall:pal.paper);grad.addColorStop(1,night?pal.mid:mix(pal.paper,pal.mid,.36));
      if(shot.stage?.background==="studio"){
        const sweep=cx.createLinearGradient(0,0,0,h);sweep.addColorStop(0,"#adb5b1");sweep.addColorStop(.57,"#d8d7c9");sweep.addColorStop(1,"#c4c6bb");cx.fillStyle=sweep;
      }else cx.fillStyle=grad;
      cx.fillRect(0,0,w,h);
      makeScene(cx,info,cam,pal,m,shot,u);
    }
    cx.restore();
  };
})();

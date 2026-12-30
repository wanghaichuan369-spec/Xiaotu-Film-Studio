/* Mirror the native shot editor: metres, Y up, 24 fps. No second project store. */
window.Cine=(()=>{
'use strict';
const modes={push:'推进',pull:'拉远',orbit:'环绕',truck:'横移',boom:'升降',pan:'摇镜',tilt:'俯仰',zoom:'变焦',dolly:'滑动变焦',follow:'跟随',hand:'手持',arc:'推后环绕',free:'手绘轨迹',still:'固定'};
const speeds={uniform:'匀速',ease_in:'先慢后快',ease_out:'先快后慢',ease_in_out:'缓入缓出'};
const rad=Math.PI/180,cl=(v,a,b)=>Math.min(b,Math.max(a,v)),copy=x=>JSON.parse(JSON.stringify(x)),round=x=>Math.round(x*10000)/10000;
const vec=(x,y,z)=>({x:round(x),y:round(y),z:round(z)}),xyz=v=>[v.x,v.y,v.z],yaw=v=>Math.atan2(v.x,v.z)/rad,pitch=v=>Math.atan2(v.y,Math.hypot(v.x,v.z))/rad;
const diff=(p,q)=>vec(p.x-q.x,p.y-q.y,p.z-q.z),proj=(s,u)=>BoardRender.stageProjection(s,u,1280,720);
const base=s=>proj({...s,motion:'static',moves:[],stage:null},0);
const limits={dist:[.35,60,.05],height:[-8,35,.05],az:[-360,360,1],angle:[-360,360,1],travel:[-40,40,.1],lens:[12,240,1],end:[12,240,1],aim:[-8,35,.05],seconds:[.25,3600,.25],roll:[-90,90,1]};
const types={angle:['orbit','pan','tilt','arc'],travel:['push','pull','truck','boom','arc','dolly'],end:['zoom']};
let shot,r,active=false,run=0,clean,undo=[],redo=[],drawing=false,stroke=[],drag,mapSpace,route=[],lastTime=0;
const q=s=>document.querySelector('#cine '+s),obj=()=>shot.stage?.objects||[],lastFrame=()=>StageAnim.largestFrame(shot.duration);
function target(u=0){
  const a=obj().find(o=>o.id===r.target);
  const p=a?StagePaths.object(a,u*lastFrame()/24):r.origin;
  return vec(p.x,p.y+r.aim,p.z);
}
function defaults(){
  const p=proj(shot,0),a=base(shot).aim,g=shot.cineMesh?.kind,first=obj().find(o=>StageModels.models.find(m=>m.id===o.model)?.actor)||obj()[0];
  const def={mode:'orbit',target:first?.id||'',origin:vec(a.x,0,a.z),aim:g==='plate'?.21:g?1.8:first?1.25:a.y,
    dist:g?7:Math.hypot(p.camera.x-a.x,p.camera.z-a.z),height:g==='plate'?4.6:g?2.2:p.camera.y,az:g?-45:-yaw(p.direction),
    lens:g?42:p.mm,end:70,angle:90,travel:1.2,seconds:shot.duration,roll:0,speed:'ease_in_out',points:[]};
  return def;
}
function safe(values){
  const d=defaults(),cfg={...d,...values};
  for(const [key,[lo,hi]] of Object.entries(limits))cfg[key]=cl(Number.isFinite(cfg[key])?cfg[key]:d[key],lo,hi);
  if(!Object.hasOwn(modes,cfg.mode))cfg.mode='orbit';
  if(!Object.hasOwn(speeds,cfg.speed))cfg.speed='uniform';
  if(!obj().some(o=>o.id===cfg.target))cfg.target='';
  cfg.origin=d.origin;
  cfg.points=Array.isArray(cfg.points)?cfg.points.filter(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z)).slice(0,120):[];
  cfg.stops=Array.isArray(cfg.stops)?cfg.stops.filter(k=>k&&Number.isFinite(k.u)&&k.u>=0&&k.u<=1&&Number.isFinite(k.mm)&&k.mm>=12&&k.mm<=240).slice(0,128):[];
  return cfg;
}
function signature(){
  const stringify=v=>v&&typeof v==='object'?Array.isArray(v)?v.map(stringify):Object.fromEntries(Object.keys(v).sort().map(k=>[k,stringify(v[k])])):v;
  const str=JSON.stringify(stringify([shot.stage?.camera,shot.duration,shot.motion,shot.moves,shot.position,shot.angle,shot.composition,shot.focal]));
  let n=1;for(let i=0;i<str.length;i++)n=Math.imul(31,n)+str.charCodeAt(i)|0;return n;
}
function bind(){
  active=!!shot.cineRig?.settings && signature()===shot.cineRig.signature;
  r=safe(active?shot.cineRig.settings:{});
}
function snapshot(){return copy({stage:!!shot.stage,camera:shot.stage?.camera,rig:shot.cineRig,motion:shot.motion,moves:shot.moves,duration:shot.duration,focal:shot.focal})}
function load(v){
  if(!v.stage&&!obj().length)delete shot.stage;
  else{shot.stage??={objects:[],background:'scene'};shot.stage.camera=v.camera||{keys:[]};}
  for(const k of ['motion','moves','duration','focal'])if(v[k]===undefined)delete shot[k];else shot[k]=v[k];
  if(v.rig)shot.cineRig=v.rig;else delete shot.cineRig;
  bind();touch();refresh();
}
function remember(){undo.push(snapshot());if(undo.length>32)undo.shift();redo=[]}
function compile(){
  const {mode,dist,height,angle,travel,az,roll,speed,lens,end}=r;
  const last=lastFrame(),origin=target(),basis=base(shot);
  const shift=cl(Math.abs(travel),0,Math.max(0,dist-.2));
  function position(u){
    const g=mode==='follow'?target(u):origin;
    const turn=mode==='orbit'?u:mode==='arc'?cl((u-.38)/.62,0,1):0;
    const h=(az+angle*turn)*rad;
    let d=dist,x=0,y=height+(mode==='follow'?g.y-origin.y:0);
    if(mode==='push'||mode==='dolly')d-=shift*u;
    if(mode==='arc')d-=shift*cl(u/.38,0,1);
    if(mode==='pull')d+=Math.abs(travel)*u;
    if(mode==='truck')x=travel*(u-.5);
    if(mode==='boom')y+=travel*u;
    if(mode==='hand'){x=.022*Math.sin(u*37)+.018*Math.sin(u*14);y+=.03*Math.sin(u*27)}
    return vec(g.x+d*Math.sin(h)+x*Math.cos(h),y,g.z-d*Math.cos(h)+x*Math.sin(h));
  }
  const n=mode==='hand'?80:mode==='follow'?Math.min(last,48):['orbit','arc'].includes(mode)?Math.max(18,Math.ceil(Math.abs(angle)/7)):1;
  const points=mode==='free'&&r.points.length>1?r.points.map(p=>vec(p.x,height,p.z)):Array.from({length:n+1},(_,i)=>position(i/n));
  const path={enabled:true,curve:points.length>2?'smooth':'linear',timing:mode==='follow'?'uniform':speed,startFrame:0,endFrame:last,points,heading:'manual'};
  if(mode==='follow'&&r.target)path.marks=points.slice(1,-1).map((_,i)=>({frame:Math.round((i+1)*last/n),at:StagePaths.fractionAtNode(path,i+1)})).filter((p,i,all)=>p.frame>0&&p.frame<last&&(!i||p.frame>all[i-1].frame));
  const start=position(0),initial=diff(origin,start),keys=[];
  const steps=Math.min(last,mode==='hand'?144:mode==='follow'||mode==='free'||r.target?160:64);
  for(let i=0;i<=steps;i++){
    const frame=Math.round(i*last/steps),u=frame/last,f=speed==='ease_in'?u*u:speed==='ease_out'?1-(1-u)**2:speed==='ease_in_out'?u*u*(3-2*u):u;
    const p=StagePaths.sample(path,frame),to=diff(target(u),p);
    const ray=['truck','pan','tilt','hand'].includes(mode)?diff(origin,mode==='truck'?vec(origin.x+dist*Math.sin(az*rad),height,origin.z-dist*Math.cos(az*rad)):start):to;
    let mm=mode==='zoom'?lens+(end-lens)*f:mode==='dolly'?lens*Math.hypot(...xyz(to))/Math.max(.001,Math.hypot(...xyz(initial))):lens;
    const h=yaw(ray)-yaw(basis.direction)+(mode==='pan'?angle*f:0);
    const v=cl(pitch(ray)+(mode==='tilt'?angle*f:0),-89,89)-pitch(basis.direction);
    keys.push({time:frame/24,ease:'linear',yaw:round(((h%360+540)%360)-180),pitch:round(v),roll:round(roll+(mode==='hand'?Math.sin(34*u)*.6:0)),focal:round(cl(mm,12,240))});
  }
  if(r.stops.length){
    // Sparse focal keys share the same native channel with the stage editor.
    const first=keys[0].focal,final=keys.at(-1).focal;
    for(const k of keys)delete k.focal;
    for(const stop of [{u:0,mm:first},{u:1,mm:final},...r.stops]){
      const time=Math.round(last*stop.u)/24;
      let k=keys.find(k=>k.time===time);
      if(!k){k={time,ease:'linear'};keys.push(k)}
      k.focal=stop.mm;
    }
    keys.sort((a,b)=>a.time-b.time);
  }
  return {x:0,y:0,z:0,yaw:0,pitch:0,roll:0,focal:lens,path,keys};
}
function apply(history=true,layout=true){
  if(history)remember();
  let original=active?shot.cineRig.original:snapshot();
  if(original)delete original.rig;
  r=safe(r);if(r.mode==='free'&&r.points.length<2)r.mode='still';
  if(['push','arc','dolly'].includes(r.mode))r.travel=round(Math.min(Math.abs(r.travel),r.dist-.2));
  if(r.mode==='pull')r.travel=Math.abs(r.travel);
  shot.duration=r.seconds;shot.focal=r.lens;shot.motion='static';shot.moves=[];
  shot.stage??={objects:[],background:'scene',hideSubjects:false};
  shot.stage.camera=compile();shot.cineRig={settings:copy(r),original,signature:signature()};active=true;
  touch();refresh(layout);
}
function preset(k){
  r.mode=k;r.stops=[];
  if(k==='pan'||k==='tilt')r.angle=k==='pan'?18:12;
  if(['orbit','arc'].includes(k))r.angle=90;
  if(k==='zoom')r.end=cl(Math.round(r.lens*1.6),12,240);
  if(types.travel.includes(k))r.travel=round(Math.max(.1,r.dist*(k==='truck'?.48:k==='boom'?.32:.36)));
}
function parse(text){
  const v=text.replace(/\s/g,'');let changed=false;
  const tests=[['dolly',/希区柯克|滑动变焦/],['arc',/推.*(环|绕)/],['orbit',/环|绕/],['hand',/手持/],['follow',/跟随|跟拍/],['truck',/横移|右移|左移/],['boom',/升|下降|降下/],['pan',/摇/],['tilt',/俯仰|上仰|下俯/],['zoom',/变焦/],['push',/推/],['pull',/拉远|后退|拉镜/],['still',/固定/]];
  const k=tests.find(a=>a[1].test(v))?.[0];if(k){preset(k);changed=true}
  for(const [key,re] of [['angle',/([\d.]+)(?:度|°)/],['seconds',/([\d.]+)(?:秒|s\b)/i],['travel',/([\d.]+)(?:米|m(?!m))/i],['lens',/([\d.]+)(?:mm|毫米)/i]]){
    const m=v.match(re);if(m&&Number.isFinite(+m[1])){r[key]=+m[1];changed=true}
  }
  const lenses=[...v.matchAll(/([\d.]+)(?:mm|毫米)/gi)];
  if(k==='zoom'&&lenses.length>1)r.end=+lenses[1][1];
  if(/左|下俯/.test(v))r.angle=-Math.abs(r.angle);
  if(/左|降/.test(v)&&['truck','boom'].includes(r.mode))r.travel=-Math.abs(r.travel);
  if(/背后|背面/.test(v)){r.az=180;changed=true}
  const ease=Object.keys(speeds).find(k=>v.includes(speeds[k]));
  if(ease){r.speed=ease;changed=true}
  if(!changed){bind();toast('可输入「先推进，再向右环绕 120 度，35mm，6 秒」');return}
  t=0;apply();play();
}
function describe(){
  const cam=shot.stage?.camera,g=proj(shot,0),b=proj(shot,1);
  const subject=obj().find(o=>o.id===r.target)?.name||shot.title;
  const name=active?modes[r.mode]:cam?.path?.enabled?'自定义轨迹':label('motions',shot.motion);
  const dx=active&&types.angle.includes(r.mode)?(r.mode==='tilt'?(r.angle<0?'下俯':'上仰'):(r.angle<0?'向左':'向右'))+Math.abs(r.angle)+'°':'';
  const lens=Math.round(g.mm)+'mm'+(Math.abs(g.mm-b.mm)>.1?' 变至 '+Math.round(b.mm)+'mm':'');
  const dist=cam?.path?.enabled?'，轨迹长约 '+StagePaths.length(cam.path).toFixed(2)+' 米':'';
  const direction=active&&r.mode==='truck'?(r.travel<0?'向左':'向右'):active&&r.mode==='boom'?(r.travel<0?'下降':'升起'):'';
  return '以「'+subject+'」为画面主体，'+project.aspect+'，'+secs(shot.duration)+' 秒，24 fps，'+lens+'。'+direction+name+dx+dist+'，机位高度从 '+g.camera.y.toFixed(2)+' 米到 '+b.camera.y.toFixed(2)+' 米。'+(active?(r.mode==='follow'?'跟随主体节奏':speeds[r.speed])+'。':'')+(active&&r.stops.length?'焦距关键帧为'+r.stops.map(k=>secs(k.u*shot.duration)+'秒 '+k.mm+'mm').join('，')+'。':'')+'一个连续镜头，保持人物、道具和场景空间关系一致。';
}
function packageShot(s){
  const [w,h]=nowAspect(),n=StageAnim.largestFrame(s.duration)+1;
  if(n>14400)throw Error('Blender 单次导出最长 10 分钟');
  const frames=[];let p;
  for(let i=0;i<n;i++){
    p=BoardRender.stageProjection(s,i/(n-1),w,h);
    frames.push([xyz(p.camera),xyz(p.direction),xyz(p.right),xyz(p.up),p.roll,p.mm]);
  }
  return {frames,w,h,cx:p.cx,cy:p.cy,name:s.title,mesh:BoardRender.blocking(s,Math.round(w/2),Math.round(h/2))};
}
function field(k,title){
  const [a,b,step]=limits[k];
  return `<label>${title}<input type="number" data-k="${k}" min="${a}" max="${b}" step="${step}" value="${secs(r[k])}"></label>`;
}
function options(dict,v){return Object.entries(dict).map(([k,label])=>`<option value="${E(k)}" ${v===k?'selected':''}>${E(label)}</option>`).join('')}
function marks(){
  const f=lastFrame(),frame=Math.round(t*f);
  const stops=active?r.stops:[];
  const at=stops.find(k=>Math.round(k.u*f)===frame);
  q('[data-cmd=unkey]').disabled=!at;
  q('[data-cmd=key]').textContent=at?'◆ 更新焦距':'◇ 焦距打点';
  q('[data-cmd=key]').disabled=!active;
  q('#ciKey').disabled=!active;
  if(document.activeElement!==q('#ciKey'))q('#ciKey').value=secs(proj(shot,t).mm);
}
function controls(){
  q('.ciMarks').innerHTML=(active?r.stops:[]).map(k=>`<button style="left:${100*k.u}%" data-jump="${k.u}" title="第 ${1+Math.round(lastFrame()*k.u)} 帧 · ${k.mm} mm">◆</button>`).join('');
  const pane=q('aside'),scroll=pane.scrollTop;
  q('.ciMode').textContent=active?modes[r.mode]:'原运镜';
  q('[data-cmd="undo"]').disabled=!undo.length;q('[data-cmd="redo"]').disabled=!redo.length;
  q('[data-cmd="restore"]').disabled=!active;
  pane.innerHTML=`<section><h3>运镜方式 <small>改动自动保存到本镜</small></h3>
    <div class="ciModes">${Object.entries(modes).map(([k,label])=>`<button data-mode="${k}" class="${active&&k===r.mode?'on':''}">${label}</button>`).join('')}</div>
    <div class="ciPair"><label>时长 · 秒<input type="number" min=".25" max="3600" step=".25" data-k="seconds" value="${r.seconds}"></label>
    <label>速度<select data-k="speed" ${r.mode==='follow'?'disabled':''}>${r.mode==='follow'?'<option>与主体同步</option>':options(speeds,r.speed)}</select></label></div>
    ${r.mode==='follow'&&!r.target?'<small>选择场景台里有走位的角色，即可跟拍。</small>':''}
    </section><section><h3>摄影机 <small>焦距 · mm</small></h3><div class="ciGlass">${[14,24,35,50,85,135].map(v=>`<button data-mm="${v}" class="${r.lens===v?'on':''}">${v}</button>`).join('')}</div>
    <div class="ciPair">${field('lens','起始焦距')}${types.end.includes(r.mode)?field('end','结束焦距'):field('roll','横滚 °')}
    ${types.angle.includes(r.mode)?field('angle','转角 °  ±'):''}${types.travel.includes(r.mode)?field('travel',['truck','boom'].includes(r.mode)?'位移 m  ±':'行程 m'):''}
    ${r.mode!=='free'?field('dist','水平距离 m')+field('az','起始方位 °'):''}
    ${field('height','机位高度 m')}${field('aim','目标高度 m')}</div>
    <label>取景目标<select data-k="target">${options(Object.fromEntries([['','场景焦点'],...obj().map(o=>[o.id,o.name||o.model])]),r.target)}</select></label>
    ${shot.imageMode==='plate'&&shotImageURL(shot)?'<small>当前底图是平面，绕到侧面可能露出边界。</small>':''}
    </section><section><h3>运镜提示词 <button data-cmd="copy">复制</button></h3><textarea readonly rows="5" aria-label="运镜提示词">${E(describe())}</textarea></section>
    <section><h3>Sculta <small>新增练习镜头</small></h3><div class="ciPair"><button data-model="plate">＋ 五孔板</button><button data-model="arch">＋ 门框</button></div></section>`;
  pane.scrollTop=scroll;
}
function fit(){
  route=Array.from({length:65},(_,i)=>proj(shot,i/64).camera);
  const ps=[...route,target(),...obj().slice(0,16).map(o=>StagePaths.object(o,0))];
  const xs=ps.map(v=>v.x),zs=ps.map(v=>v.z);
  mapSpace={x:(Math.min(...xs)+Math.max(...xs))/2,z:(Math.min(...zs)+Math.max(...zs))/2,
    w:Math.max(...xs)-Math.min(...xs),h:Math.max(...zs)-Math.min(...zs)};
}
function paintMap(p){
  const cv=q('#ciMap'),rect=cv.getBoundingClientRect(),w=rect.width,h=rect.height;
  if(w<1||h<1)return;
  const k=Math.min(2,devicePixelRatio||1);
  if(cv.width!==Math.round(w*k)||cv.height!==Math.round(h*k)){cv.width=Math.round(w*k);cv.height=Math.round(h*k)}
  const c=cv.getContext('2d');c.setTransform(k,0,0,k,0,0);c.clearRect(0,0,w,h);
  const g=mapSpace,s=cl(Math.min((w-54)/Math.max(g.w,3),(h-63)/Math.max(g.h,3)),.03,85);
  const at=a=>[w/2+(a.x-g.x)*s,h/2-(a.z-g.z)*s];
  g.from=e=>vec(g.x+(e.clientX-rect.left-w/2)/s,r.height,g.z-(e.clientY-rect.top-h/2)/s);
  const line=(pts,col,n=1,fill=false)=>{c.beginPath();for(const a of pts)c.lineTo(...a);c.lineWidth=n;if(fill){c.closePath();c.fillStyle=col;c.fill()}else{c.strokeStyle=col;c.stroke()}};
  const dot=(a,sz,col)=>{c.fillStyle=col;c.beginPath();c.arc(...a,sz,0,7);c.fill()};
  const unit=s<.4?500:s<2?50:s<6?10:s<16?5:1,grid=unit*s;
  const [x,z]=at({x:0,z:0});
  for(let i=x%grid;i<w;i+=grid)line([[i,0],[i,h]],'#293133');
  for(let i=z%grid;i<h;i+=grid)line([[0,i],[w,i]],'#293133');
  c.font='11px -apple-system, sans-serif';c.fillStyle='#9caeac';c.fillText(unit+' m / 格',10,h-10);
  const a=at(p.camera),ang=Math.atan2(-p.direction.z,p.direction.x),half=Math.atan(nowAspect()[0]/nowAspect()[1]*12/p.mm);
  const d=Math.min(w,h)*.52,pt=(ang,len)=>[a[0]+Math.cos(ang)*len,a[1]+Math.sin(ang)*len];
  line([a,pt(ang-half,d),pt(ang+half,d)],'#efad6a22',1,true);
  line([pt(ang-half,d),a,pt(ang+half,d)],'#b5814b',1);
  line(route.map(at),'#f4b26b',2.4);
  for(const o of obj()){
    const pos=at(StagePaths.object(o,t*lastFrame()/24));dot(pos,5,'#73c6b1');c.fillStyle='#b0d3cb';c.fillText(o.name||o.model,pos[0]+7,pos[1]-6,84)
  }
  const b=at(target(t));dot(b,7,'#8ad7be');dot(b,3,'#193d36');
  for(const u of [0,1]){const v=at(route[u*64]);dot(v,4,'#ffd3a4');c.fillStyle='#ffd3a4';c.fillText(u?'止':'起',v[0]+8,v[1]+14)}
  line([pt(ang,12),pt(ang+2.38,10),pt(ang-2.38,10)],'#ffe4bd',1,true);
  if(stroke.length)line(stroke.map(at),'#70ffdb',3);
}
function paint(){
  if(!shot||!q('#ciCam'))return;
  const [w,h]=nowAspect(),f=lastFrame(),p=proj(shot,t);
  draw(q('#ciCam'),shot,t,w,h);paintMap(p);
  q('#ciTime').value=Math.round(t*f);q('output').textContent=(t*f/24).toFixed(2)+' s  /  '+secs(shot.duration)+' s';
  q('.ciRead').textContent=p.mm.toFixed(1)+' mm   ·   高 '+p.camera.y.toFixed(2)+' m';
  marks();
  q('.ciFrame').textContent=String(Math.round(t*f)+1).padStart(3,'0')+' / '+(f+1)+' F';
}
function refresh(layout=true){
  if(!drag)fit();else route=Array.from({length:65},(_,i)=>proj(shot,i/64).camera);
  q('#ciTime').max=lastFrame();if(layout)controls();
  const meta=$('.projectmeta');if(meta)meta.textContent=padded(project.shots.length)+' 镜 / '+secs(project.shots.reduce((n,s)=>n+s.duration,0))+' 秒';
  paint();
}
function pause(){cancelAnimationFrame(run);run=0;if(q('#ciPlay'))q('#ciPlay').textContent='▶  播放'}
function play(){
  if(run){pause();return}
  if(t>.999)t=0;lastTime=performance.now();q('#ciPlay').textContent='Ⅱ  暂停';
  const tick=stamp=>{if(!shot||!run)return;t=cl(t+(stamp-lastTime)/1000/shot.duration,0,1);lastTime=stamp;paint();if(t>=1)pause();else run=requestAnimationFrame(tick)};
  run=requestAnimationFrame(tick);
}
function pen(on){
  drawing=on;stroke=[];q('#ciMap').classList.toggle('drawing',on);q('[data-cmd="draw"]').textContent=on?'取消绘制':'手绘轨迹';
  q('.ciHelp').textContent=on?'在左图按住鼠标画出路线，松手后自动对准目标。':'拖动左图调整起始机位，拖动画面调整方位和高度。';
}
async function click(e){
  const b=e.target.closest('button');if(!b)return;
  const {cmd,mode,model,mm}=b.dataset;
  if(cmd==='play'){play();return}
  pause();
  if(cmd==='draw'||mode==='free'){pen(!drawing);paint();return}
  pen(false);
  if(b.dataset.jump!==undefined){t=Math.round(+b.dataset.jump*lastFrame())/lastFrame();paint();return}
  if(cmd==='key'||cmd==='unkey'){
    const frame=Math.round(t*lastFrame());
    const next=r.stops.filter(k=>Math.round(k.u*lastFrame())!==frame);
    if(cmd==='key'){
      const mm=Number(q('#ciKey').value);
      if(!Number.isFinite(mm)||mm<12||mm>240){toast('焦距范围是 12 到 240 mm');return}
      if(next.length>=128){toast('一个镜头最多设置 128 个焦距点');return}
      next.push({u:frame/lastFrame(),mm});
    }
    r.stops=next.sort((a,b)=>a.u-b.u);apply();return;
  }
  if(mode){preset(mode);t=0;apply();play();return}
  if(mm){if(!active)r.mode='still';r.stops=r.stops.filter(k=>Math.round(k.u*lastFrame())!==0);r.lens=+mm;apply();return}
  if(model){
    b.disabled=true;const src=shot;
    try{
      const mesh=await api('/api/cine-model',{kind:model});if(shot!==src||view!=='cine')return;
      const s=StageScenes.starter('blank').shots[0];s.title='Sculta · '+(model==='plate'?'五孔板':'门框');s.cineMesh=mesh;
      project.shots.splice(index+1,0,s);index++;t=0;render();preset('orbit');apply();play();
    }catch(err){toast(err.message)}finally{b.disabled=false}
    return;
  }
  switch(cmd){
    case 'first':t=0;paint();break;
    case 'last':t=1;paint();break;
    case 'undo':if(undo.length){redo.push(snapshot());load(undo.pop())}break;
    case 'redo':if(redo.length){undo.push(snapshot());load(redo.pop())}break;
    case 'restore':if(active&&shot.cineRig.original){remember();load(shot.cineRig.original)}break;
    case 'copy':{const a=q('textarea');a.select();try{if(!document.execCommand('copy'))await navigator.clipboard.writeText(a.value);toast('已复制运镜提示词')}catch{toast('已选中提示词，按 ⌘C 复制')}break}
    case 'parse':parse(q('#ciText').value);break;
    case 'advance':view='stage';render();BoardStage.drawPath('camera');break;
  }
}
function open(){
  shot=current();undo=[];redo=[];bind();clean=new AbortController();const signal=clean.signal;
  $('#shell').innerHTML=projectBar()+`<main id="cine"><div class="ciMain">
    <div class="ciTools"><b>导演监看</b><span class="ciMode"></span><span class="spacer"></span>
    <button data-cmd="undo">撤销</button><button data-cmd="redo">重做</button><button data-cmd="restore">恢复原运镜</button></div>
    <div class="ciViews">
    <div class="ciView"><header>俯视机位<button data-cmd="draw">手绘轨迹</button></header><div><canvas id="ciMap"></canvas></div></div>
    <div class="ciView"><header>摄影机 · ${E(project.aspect)}<span class="ciRead"></span></header><div><canvas id="ciCam"></canvas></div></div></div>
    <div class="ciFoot"><span class="ciHelp"></span><button data-cmd="advance">场景台细调轨迹 ↗</button></div>
    <div class="ciTime"><button data-cmd="first" title="首帧">|◀</button><button id="ciPlay" data-cmd="play">▶  播放</button><button data-cmd="last" title="末帧">▶|</button><output></output><span class="spacer"></span><span class="ciFrame"></span></div>
    <input type="range" aria-label="逐帧预览" id="ciTime" min="0" step="1">
    <div class="ciMarks"></div>
    <div class="ciKeys"><input id="ciKey" type="number" min="12" max="240" step="1" aria-label="当前帧焦距"> mm
    <button data-cmd="key" title="先选运镜，再修改左边的焦距并打点。打点后按各点线性变焦，切换预设会重置。">◇ 焦距打点</button>
    <button data-cmd="unkey">删除点</button><small>选预设后可逐帧打点</small></div>
    <div class="ciLine"><input id="ciText" aria-label="文字运镜" placeholder="先推进，再向右环绕 120 度，35mm，6 秒"><button data-cmd="parse" title="本地规则解析常见运镜词与数字">按文字试拍</button></div>
    <div class="ciOut"><button data-act="aiRef">AI 参考视频</button><button data-export="png">导出分镜图</button><button data-export="mp4">导出 MP4</button><button data-export="blend" title="逐帧机位、焦距与首帧静态布景">导出 Blender</button><span class="spacer"></span><small>24 fps · 本地预演</small></div>
    </div><aside></aside></main>`;
  const ui=$('#cine');ui.addEventListener('click',click,{signal});
  ui.onchange=e=>{const k=e.target.dataset.k;if(!k)return;pause();if(e.target.value===''){controls();return}
    if(!active)r.mode='still';
    r[k]=['speed','target'].includes(k)?e.target.value:+e.target.value;
    if(k==='lens'||k==='end')r.stops=r.stops.filter(a=>Math.round(a.u*lastFrame())!==(k==='lens'?0:lastFrame()));
    if(k==='target'){const o=obj().find(o=>o.id===r.target),m=StageModels.models.find(m=>m.id===o?.model);r.aim=o?(m?.height||1.7)*(o.scale||1)*(m?.actor?.72:.5):defaults().aim}
    apply();
  };
  q('#ciKey').onfocus=pause;
  q('#ciTime').oninput=e=>{pause();t=+e.target.value/lastFrame();paint()};
  for(const cv of [q('#ciMap'),q('#ciCam')]){
    cv.onpointerdown=e=>{
      if(e.button!==0)return;
      pause();cv.setPointerCapture(e.pointerId);
      drag={x:e.clientX,y:e.clientY,map:cv.id==='ciMap',old:copy(r),changed:false};
      if(drawing&&drag.map)stroke=[mapSpace.from(e)];
    };
    cv.onpointermove=e=>{
      if(!drag||!cv.hasPointerCapture(e.pointerId))return;
      if(drawing&&drag.map){
        const p=mapSpace.from(e),a=stroke.at(-1);
        if(Math.hypot(p.x-a.x,p.z-a.z)>.08){stroke.push(p);paintMap(proj(shot,t))}
        return;
      }
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.changed){if(Math.hypot(dx,dy)<3)return;remember();drag.changed=true;if(!active)r.mode='still'}
      if(r.mode==='free'){
        if(drag.map){const p=mapSpace.from(e);r.points[0]=p}
        else{r.height=drag.old.height-dy*.018;const a=target(),h=dx*.007;
          r.points=drag.old.points.map(p=>vec(a.x+(p.x-a.x)*Math.cos(h)-(p.z-a.z)*Math.sin(h),r.height,a.z+(p.x-a.x)*Math.sin(h)+(p.z-a.z)*Math.cos(h)))}
        apply(false,false);return;
      }
      if(drag.map){const p=mapSpace.from(e),a=target();r.az=Math.atan2(p.x-a.x,a.z-p.z)/rad;r.dist=Math.hypot(p.x-a.x,p.z-a.z)}
      else{r.az=drag.old.az+dx*.42;r.height=drag.old.height-dy*.018}
      apply(false,false);
    };
    cv.onpointerup=cv.onlostpointercapture=()=>{
      if(!drag)return;
      if(drawing&&drag.map&&stroke.length>=2){const n=Math.min(stroke.length,100);r.points=Array.from({length:n},(_,i)=>stroke[Math.round(i*(stroke.length-1)/(n-1))]);r.mode='free';t=0;pen(false);apply()}
      drag=null;refresh();
    };
  }
  window.addEventListener('keydown',e=>{
    if($('#modal').open||e.isComposing)return;
    if(e.target.id==='ciKey'&&e.key==='Enter'){e.target.blur();q('[data-cmd=key]').click();return}
    if(e.target.id==='ciText'&&e.key==='Enter'){pause();parse(e.target.value);return}
    if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
    if(e.code==='Space'){e.preventDefault();play()}
    if(e.key==='Escape'){pen(false);paint()}
    if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();pause();t=cl(t+(e.key==='ArrowLeft'?-1:1)/lastFrame(),0,1);paint()}
  },{signal});
  newObserver=new ResizeObserver(()=>paint());newObserver.observe(q('.ciViews'));
  pen(false);refresh();
}
let newObserver;
function close(){pause();clean?.abort();newObserver?.disconnect();shot=null;drag=null;stroke=[]}
return {open,close,paint,pause,package:packageShot};
})();

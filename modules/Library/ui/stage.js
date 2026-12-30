'use strict';
// The animation is drawn entirely on this device. It never opens a microphone or reads a folder.
window.studioStage=(()=>{
 const get=id=>document.getElementById(id);
 const clamp=(x,q=0,r=1)=>Math.min(r,Math.max(q,x));
 const tau=2*Math.PI;
 const seed=s=>()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
 const smooth=t=>t*t*(3-2*t);
 const media=matchMedia('(prefers-reduced-motion: reduce)');
 let on=true,enabled=!media.matches,field,g,w=0,h=0,dpr=1,frame=0,t=0,last=0,end=0;
 let px=.6,py=.5,tx=.6,ty=.5,power=0,strength=0,route=-1,lane=-1,icon;
 let dots=[],edges=[],filaments=[],joints=[];
 const mk=(width,height)=>{const c=document.createElement('canvas');c.width=width;c.height=height;return c};
 const glow=mk(80,80);
 {
  const b=glow.getContext('2d'),v=b.createRadialGradient(40,40,0,40,40,40);
  v.addColorStop(0,'#ffffff');v.addColorStop(.055,'#eaf5ffef');v.addColorStop(.18,'#c0d8ffa3');v.addColorStop(.43,'#8fb5ff38');v.addColorStop(1,'#639aff00');
  b.fillStyle=v;b.fillRect(0,0,80,80);
 }
 function spark(x,y,r,a){g.globalAlpha=clamp(a);g.drawImage(glow,x-r,y-r,2*r,2*r)}
 function previews(){
   const base=field.getBoundingClientRect();
   joints=[...document.querySelectorAll('.routes button')].map(el=>{
      const r=el.getBoundingClientRect();
      return [r.left-base.left-14,r.top-base.top+r.height*.5];
   });
 }
 function update(){wake(320)}
 function layout(){
  if(!on)return;
  w=field.clientWidth;h=field.clientHeight;if(!w||!h)return;
  dpr=Math.max(1,Math.min(devicePixelRatio||1,1.7,Math.sqrt(3250000/(w*h))));
  field.width=Math.round(w*dpr);field.height=Math.round(h*dpr);g.setTransform(dpr,0,0,dpr,0,0);
  const rng=seed(5591426),spread=Math.min(w*.10,h*.19);
  const bell=()=>rng()+rng()+rng()-1.5;
  dots=[];edges=[];filaments=[];
  for(let j=0;j<620;j++){
   const v=j<442?(rng()-.5)*2:bell()*.35;
   const radius=Math.sqrt(1-v*v)*(.60+.38*Math.exp(-v*v*16));
   const dx=bell()*radius;
   const x=w*.605+spread*(dx-.19*Math.exp(-v*v*6)+Math.sin(7*v)*.051);
   const y=h*(.51+.381*v);
   dots.push({x,y,v,dx,angle:rng()*tau,size:rng()**4,px:x,py:y})
  }
  for(let j=0;j<dots.length;j++){
   const a=dots[j],near=[];
   for(let k=0;k<dots.length;k++)if(k!==j){
    const b=dots[k],dist=Math.hypot(a.x-b.x,a.y-b.y);
    if(dist<h*.152)near.push([k,dist])
   }
   near.sort((a,b)=>a[1]-b[1]);
   for(const [k,dist] of near.slice(0,6+Math.floor(rng()*6))){
    if(k>j||dist>h*.061)edges.push([j,k,Math.floor(clamp(1-dist/(h*.135)+rng()*.55-.32,0,.999)*4)])
   }
  }
  for(let i=0;i<146;i++){
   const sign=i%2?1:-1,v=rng();
   const target=dots[Math.floor(rng()*dots.length)];
   filaments.push({sign,v,angle:rng()*tau,reach:.30+rng()*.21,spread:bell(),target,
      start:sign<0?.04+rng()*.385:.67+rng()*.34,alpha:.085+.29*rng()**2});
  }
  previews();wake(450)
 }
 function curves(mx,my){
  const T=t*.00056;
  g.lineCap='round';g.globalCompositeOperation='lighter';
  for(let j=0;j<dots.length;j++){
   const d=dots[j],lx=w*px-d.x,ly=h*py-d.y;
   const force=power*Math.exp(-(lx*lx+ly*ly)/(h*h*.055));
   d.px=d.x+mx*(.55+d.dx*.42)+Math.cos(T+d.angle)*h*.008+lx*force*.23;
   d.py=d.y+my*(.57+d.v*.3)+Math.sin(T*1.36+d.angle)*h*.009+ly*force*.25;
  }
  let j=0;
  for(const f of filaments){
   const drift=Math.sin(T+f.angle),v=f.v,s=f.sign;
   const x0=-w*.03,y0=h*f.start;
   const x1=w*(.188+f.spread*.135)+mx*.60,y1=h*(f.start+.17*f.spread)+my*.98;
   const x2=w*(f.reach-.045)+mx*.51,y2=h*(.572+s*.014+drift*.032+f.spread*.06)+my*1.55;
   const cx=w*(.46+f.spread*.021)+mx*.76,cy=h*(.536+f.spread*.049)+my;
   const b=f.target;
   g.strokeStyle=j%4===0?'#9bc1ff':'#d6e5ff';g.globalAlpha=f.alpha;g.lineWidth=.34+.53*v;
   g.beginPath();g.moveTo(x0,y0);
   g.bezierCurveTo(x1,y1,x2-w*.06,y2,cx,cy);
   g.bezierCurveTo(cx+w*.075,cy-.037*h*drift,b.px-h*.078,b.py+h*.095*f.spread,b.px,b.py);
   g.stroke();
   if(j%5===0){
    const u=(t*.000075+v)%1,a=1-u;
    spark(a**3*x0+3*a*a*u*x1+3*a*u*u*(x2-w*.06)+u**3*cx,a**3*y0+3*a*a*u*y1+3*a*u*u*y2+u**3*cy,3+3*v,.7)
   }
   if(j<48){
    const pick=dots[j%2?j+4:j+8];
    const y=h*(s<0?.112:.91)+my*.34,x=w*(.615+f.spread*.028)+mx*.57;
    g.beginPath();g.moveTo(pick.px,pick.py);
    g.bezierCurveTo(x+w*.027*f.spread,pick.py*.45+y*.55,x-w*.044,y+h*.10*s,x+w*.083,y+h*.054*s);
    g.bezierCurveTo(w*.816,y+s*h*(.06+v*.069),w*.898,y-h*.055*s*f.spread,w*1.03,y+s*h*(.066+.028*drift));
    g.lineWidth=.44+.28*v;g.globalAlpha=.07+f.alpha*.35;g.stroke()
   }
   j++
  }
  for(let band=0;band<4;band++){
   g.beginPath();
   for(const [i,j,k] of edges)if(k===band){
    const a=dots[i],b=dots[j];g.moveTo(a.px,a.py);g.lineTo(b.px,b.py)
   }
   g.lineWidth=[.38,.52,.62,.72][band];g.strokeStyle='#c5dfff';g.globalAlpha=[.15,.23,.36,.52][band];g.stroke();
  }
  for(const p of dots){
   const lum=.57+.42*Math.sin(p.angle+T*1.6);
   if(p.size>.3)spark(p.px,p.py,(3+12*p.size)*(.72+lum*.41),.37+.48*lum);
   g.fillStyle='#eff7ff';g.globalAlpha=.6+.38*lum;
   g.beginPath();g.arc(p.px,p.py,.55+p.size*1.12,0,tau);g.fill();
  }
  spark(w*.578+mx*.73,h*.516+my*.83,Math.min(w,h)*.245,.20);
  g.globalCompositeOperation='source-over';g.globalAlpha=1;
 }
 function output(){
  for(let i=0;i<joints.length;i++){
   const [x,y]=joints[i],hot=route===i;
   const p=dots.reduce((best,d)=>Math.abs(d.py-y)-d.px*.18<Math.abs(best.py-y)-best.px*.18?d:best);
   g.strokeStyle=hot?'#f5fbff':'#b8ccebaf';g.lineWidth=hot?1.25:.7;g.beginPath();g.moveTo(p.px,p.py);g.lineTo(p.px+12,y);g.lineTo(x,y);g.stroke();
   spark(x,y,hot?18:7,.85);g.globalAlpha=1;g.fillStyle='white';g.beginPath();g.arc(x,y,hot?3.2:2.1,0,tau);g.fill()
  }
 }
 function paint(){
  if(!on||!w)return;
  g.clearRect(0,0,w,h);
  const mx=(px-.50)*.119*w*power,my=(py-.5)*.139*h*power;
  curves(mx,my);
  const veil=g.createLinearGradient(0,0,w*.46,0);
  veil.addColorStop(0,'#060911ba');veil.addColorStop(.59,'#070b13d5');veil.addColorStop(1,'#070b1300');
  g.fillStyle=veil;g.fillRect(0,0,w*.46,h);
  const fade=g.createLinearGradient(w*.66,0,w*.88,0);
  fade.addColorStop(0,'#070b1300');fade.addColorStop(1,'#070b13b5');
  g.fillStyle=fade;g.fillRect(w*.66,0,w*.34,h);
  output();
  if(power>.01){
   const z=g.createRadialGradient(px*w,py*h,0,px*w,py*h,h*.24);
   z.addColorStop(0,'rgba(115,170,255,'+power*.105+')');z.addColorStop(1,'#467cfe00');
   g.fillStyle=z;g.fillRect(px*w-h*.24,py*h-h*.24,h*.48,h*.48);
  }
 }
 function tick(now){
  frame=0;
  if(!on||document.hidden)return;
  if(!enabled){power=0;paint();return}
  const dt=Math.min(50,now-last);
  if(now-last>=28){
   last=now;t+=dt;
   const a=1-Math.exp(-dt*.01);
   px+=(tx-px)*a;py+=(ty-py)*a;power+=(strength-power)*a;
   paint()
  }
  if(now<end)frame=requestAnimationFrame(tick);
 }
 function wake(ms=1060){
  if(!on||document.hidden)return;
  if(!enabled){paint();return}
  end=performance.now()+ms;if(!frame)frame=requestAnimationFrame(tick)
 }
 function leave(){if(!on||!enabled)return;strength=0;lane=route=-1;wake(880)}
 function active(value){
  on=value;if(frame)cancelAnimationFrame(frame);frame=0;
  if(on)layout();else{power=strength=0;field.width=field.height=1;w=0}
 }
 function motion(value){
  document.dispatchEvent(new CustomEvent("reel-motion",{detail:value}));
  enabled=value;power=strength=0;
  const b=get('motion');b.title=value?'暂停动效':'启用动效';b.setAttribute('aria-label',b.title);b.replaceChildren(icon(value?'player-pause':'player-play'));wake()
 }
 function init(glyph){
  icon=glyph;field=get('signalField');g=field.getContext('2d');
  layout();
  window.addEventListener('pointermove',e=>{
   if(!enabled||!on||get('sheet').open||get('preferences')?.open)return;
   tx=clamp(e.clientX/w);ty=clamp(e.clientY/h);strength=1;
   route=['Canvas','Board','Sound'].indexOf(e.target.closest?.('[data-room]')?.dataset.room);
   lane=['video','image','audio'].indexOf(e.target.closest?.('[data-channel]')?.dataset.channel);wake()
  },{passive:true});
  document.documentElement.addEventListener('pointerleave',leave);
  window.addEventListener('blur',leave);
  document.addEventListener('visibilitychange',()=>{
   if(document.hidden){cancelAnimationFrame(frame);frame=0;power=strength=0}else wake()
  });
  let resize;
  window.addEventListener('resize',()=>{cancelAnimationFrame(resize);resize=requestAnimationFrame(layout)});
  media.addEventListener('change',e=>{if(!window.__studioAppearance)motion(!e.matches)});
  get('motion').onclick=()=>motion(!enabled);motion(enabled)
 }
 return {init,active,update,motion};
})();

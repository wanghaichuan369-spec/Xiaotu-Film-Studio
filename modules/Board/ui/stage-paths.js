/* Open cubic Bezier rails in world space. Positions are in metres, time in project frames. */
(() => {
  'use strict';
  const cache = new WeakMap();
  const clocks = new WeakMap();
  const axes = ['x','y','z'];
  const eps = 1e-9;
  const cells = 16;
  const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
  const v = (x=0,y=0,z=0) => ({x,y,z});
  const plus = (a,b) => v(a.x+b.x,a.y+b.y,a.z+b.z);
  const diff = (a,b) => v(a.x-b.x,a.y-b.y,a.z-b.z);
  const times = (a,k) => v(a.x*k,a.y*k,a.z*k);
  const size = a => Math.hypot(a.x,a.y,a.z);
  const normalize = a => size(a)>eps ? times(a,1/size(a)) : v();
  const between = (a,b,t) => v(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,a.z+(b.z-a.z)*t);
  const read = o => v(Number(o?.x)||0,Number(o?.y)||0,Number(o?.z)||0);

  // A closed smooth rail repeats its first node. Its endpoint handles use
  // tangents from both sides of the seam, including when a point is repeated.
  function automaticHandles(points) {
    const n=points.length, prev=new Array(n), next=new Array(n);
    const distinct=(a,b)=>size(diff(a,b))>eps;
    prev[0]=-1; next[n-1]=-1;
    for(let i=1;i<n;i++)prev[i]=distinct(points[i],points[i-1])?i-1:prev[i-1];
    for(let i=n-2;i>=0;i--)next[i]=distinct(points[i],points[i+1])?i+1:next[i+1];
    const loop=n>=4&&!distinct(points[0],points[n-1]);
    return points.map((p,i)=>{
      const left=prev[i]>=0?prev[i]:loop?prev[n-1]:-1;
      const right=next[i]>=0?next[i]:loop?next[0]:-1;
      const a=left>=0?normalize(diff(p,points[left])):null;
      const b=right>=0?normalize(diff(points[right],p)):null;
      const direction=a&&b?times(plus(a,b),.5):a||b||v();
      const incoming=i?size(diff(p,points[i-1])):0;
      const outgoing=i<n-1?size(diff(points[i+1],p)):0;
      return {
        in:p.in?read(p.in):times(direction,-incoming/3),
        out:p.out?read(p.out):times(direction,outgoing/3)
      };
    });
  }
  function bezier(a,b,c,d) {
    const coefficients=axes.map(k=>[
      a[k], 3*(b[k]-a[k]), 3*(a[k]-2*b[k]+c[k]), -a[k]+3*b[k]-3*c[k]+d[k]
    ]);
    return {a,d,coefficients};
  }
  function cubicPoint(segment,t) {
    const scalar=k=>((k[3]*t+k[2])*t+k[1])*t+k[0];
    return v(scalar(segment.coefficients[0]),scalar(segment.coefficients[1]),scalar(segment.coefficients[2]));
  }
  function derivative(segment,t) {
    const scalar=k=>(3*k[3]*t+2*k[2])*t+k[1];
    return v(scalar(segment.coefficients[0]),scalar(segment.coefficients[1]),scalar(segment.coefficients[2]));
  }
  function speed(segment,t) {
    const [x,y,z]=segment.coefficients;
    const s=k=>(3*k[3]*t+2*k[2])*t+k[1];
    return Math.hypot(s(x),s(y),s(z));
  }
  // Five-point Gauss-Legendre integration gives stable distance even when
  // control points are collinear and the cubic parameter runs nonuniformly.
  function arc(segment,a,b) {
    const h=(b-a)/2,m=(a+b)/2,p=.5384693101056831*h,q=.9061798459386640*h;
    return h*(.5688888888888889*speed(segment,m)
      +.4786286704993665*(speed(segment,m-p)+speed(segment,m+p))
      +.2369268850561891*(speed(segment,m-q)+speed(segment,m+q)));
  }
  function build(path) {
    const points=path.points.map(p=>({...read(p),in:p?.in&&read(p.in),out:p?.out&&read(p.out)}));
    const handles=automaticHandles(points);
    const segments=[];
    const nodeDistances=[0];
    let length=0;
    for(let i=0;i<points.length-1;i++){
      const a=read(points[i]),d=read(points[i+1]);
      let segment;
      if(path.curve==='linear'){
        segment={a,d,length:size(diff(d,a))};
      }else{
        segment=bezier(a,plus(a,handles[i].out),plus(d,handles[i+1].in),d);
        const cumulative=[0];
        for(let j=0;j<cells;j++)cumulative.push(cumulative[j]+arc(segment,j/cells,(j+1)/cells));
        segment.cumulative=cumulative;
        segment.length=cumulative[cells];
      }
      if(segment.length>eps){
        segment.start=length;
        length+=segment.length;
        segment.end=length;
        segments.push(segment);
      }
      nodeDistances.push(length);
    }
    return {curve:path.curve,points,handles,segments,length,nodeDistances};
  }
  function sameVector(a,b) {
    if(!a||!b)return !a&&!b;
    return (Number(a.x)||0)===b.x&&(Number(a.y)||0)===b.y&&(Number(a.z)||0)===b.z;
  }
  function geometry(path) {
    if(!path||!Array.isArray(path.points)||path.points.length<1)return null;
    let g=cache.get(path);
    if(g&&g.curve===path.curve&&g.points.length===path.points.length){
      let i=0;
      // Also detect property edits made in place by numeric fields, scripts or importers.
      for(;i<g.points.length;i++){
        const p=path.points[i],q=g.points[i];
        if(!sameVector(p,q)||!sameVector(p.in,q.in)||!sameVector(p.out,q.out))break;
      }
      if(i===g.points.length)return g;
    }
    g=build(path);cache.set(path,g);
    return g;
  }
  function upper(n,predicate) {
    let lo=0,hi=n;
    while(lo<hi){const mid=(lo+hi)>>>1;if(predicate(mid))hi=mid;else lo=mid+1;}
    return lo;
  }
  function parameter(segment,distance) {
    if(distance<=0)return 0;
    if(distance>=segment.length)return 1;
    const t=segment.cumulative;
    const j=Math.min(cells-1,upper(cells,i=>t[i+1]>distance));
    const a=j/cells,b=(j+1)/cells,within=distance-t[j];
    let low=a,high=b,guess=a+(b-a)*(within/Math.max(eps,t[j+1]-t[j]));
    for(let n=0;n<6;n++){
      const error=arc(segment,a,guess)-within;
      if(Math.abs(error)<=Math.max(1e-9,segment.length*1e-9))break;
      if(error>0)high=guess;else low=guess;
      const step=guess-error/Math.max(eps,speed(segment,guess));
      guess=step>low&&step<high?step:(low+high)/2;
    }
    return guess;
  }
  function at(g,progress) {
    const distance=g.length*progress,segments=g.segments;
    let point,dir;
    if(!segments.length){point=read(g.points[0]);dir=v();}
    else{
      const i=Math.min(segments.length-1,upper(segments.length,j=>segments[j].end>distance));
      const s=segments[i],local=clamp(distance-s.start,0,s.length);
      if(!s.cumulative){point=between(s.a,s.d,local/s.length);dir=diff(s.d,s.a);}
      else{
        const t=parameter(s,local);
        point=t===0?s.a:t===1?s.d:cubicPoint(s,t);
        dir=derivative(s,t);
        if(size(dir)<eps){
          const ahead=Math.min(1,t+.0001),behind=Math.max(0,t-.0001);
          dir=t<1?diff(cubicPoint(s,ahead),point):diff(point,cubicPoint(s,behind));
        }
      }
    }
    dir=normalize(dir);
    return {x:point.x,y:point.y,z:point.z,dx:dir.x,dy:dir.y,dz:dir.z,distance,progress};
  }
  function knots(path,start,end) {
    const marks=path.marks;
    const cached=clocks.get(path);
    if(cached&&cached.start===start&&cached.end===end&&cached.raw.length===marks.length
      &&marks.every((m,i)=>m?.frame===cached.raw[i].frame&&m?.at===cached.raw[i].at))return cached.ordered;
    const raw=marks.map(m=>({frame:m?.frame,at:m?.at}));
    const valid=raw.filter(m=>Number.isInteger(m.frame)&&m.frame>start&&m.frame<end
      &&Number.isFinite(m.at)&&m.at>=0&&m.at<=1).sort((a,b)=>a.frame-b.frame);
    const ordered=[{frame:start,at:0}];
    for(const m of valid){
      const last=ordered[ordered.length-1];
      if(m.frame>last.frame&&m.at>=last.at)ordered.push(m);
    }
    ordered.push({frame:end,at:1});
    clocks.set(path,{start,end,raw,ordered});
    return ordered;
  }
  function fraction(path,frame) {
    const start=Number(path.startFrame)||0,end=Number(path.endFrame)||0;
    if(frame<=start)return 0;
    if(frame>=end)return 1;
    let a=start,b=end,from=0,to=1;
    if(Array.isArray(path.marks)&&path.marks.length){
      const marks=knots(path,start,end);
      const hi=upper(marks.length,i=>marks[i].frame>frame);
      a=marks[hi-1].frame;from=marks[hi-1].at;
      b=marks[hi].frame;to=marks[hi].at;
    }
    let t=clamp((frame-a)/(b-a),0,1);
    if(path.timing==='ease_in')t*=t;
    else if(path.timing==='ease_out')t=1-(1-t)*(1-t);
    else if(path.timing==='ease_in_out')t=t*t*(3-2*t);
    return from+(to-from)*t;
  }
  function sample(path,frame) {
    if(!path?.enabled||!Array.isArray(path.points)||path.points.length<2)return null;
    const g=geometry(path);
    return g?at(g,fraction(path,Number.isFinite(frame)?frame:0)):null;
  }
  function object(source,seconds) {
    const out=window.StageAnim?StageAnim.sample(source,seconds):{...source};
    const p=sample(source?.path,seconds*24);
    if(!p)return out;
    out.x=p.x;out.y=p.y;out.z=p.z;
    if(!(source.facing==='manual'&&source.gait!=='legacy')&&source.path.heading==='tangent'&&Math.hypot(p.dx,p.dz)>1e-6){
      out.ry=Math.atan2(-p.dx,-p.dz)*180/Math.PI;
    }
    return out;
  }
  function polyline(path,n=64) {
    const g=geometry(path);if(!g)return [];
    const count=clamp(Math.round(n)||64,1,4096);
    return Array.from({length:count+1},(_,i)=>at(g,i/count));
  }
  function handles(path,index) {
    const pair=geometry(path)?.handles[index];
    return pair?{in:read(pair.in),out:read(pair.out)}:{in:v(),out:v()};
  }
  function fractionAtNode(path,index) {
    const g=geometry(path);
    if(!g||g.length<=eps)return 0;
    return g.nodeDistances[clamp(Math.trunc(index)||0,0,g.points.length-1)]/g.length;
  }
  window.StagePaths={sample,object,polyline,handles,fractionAtNode,length:path=>geometry(path)?.length||0};
})();

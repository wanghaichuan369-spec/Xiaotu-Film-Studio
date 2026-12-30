// Geometry is always in the media's own frame, excluding the letterbox.
// Displayed percentages are rounded separately from the stored rectangle.
const hotGeometry = (() => {
  const clip=(value,min=0,max=1)=>Math.max(min,Math.min(max,value));
  const snap=v=>Number(v.toFixed(8));
  function contain(width,height,nativeWidth,nativeHeight){
    if(![width,height,nativeWidth,nativeHeight].every(v=>Number.isFinite(v)&&v>0))return null;
    const scale=Math.min(width/nativeWidth,height/nativeHeight);
    const w=nativeWidth*scale,h=nativeHeight*scale;
    return {left:(width-w)/2,top:(height-h)/2,width:w,height:h};
  }
  function point(frame,x,y,bounded=true){
    if(!(frame.width>0&&frame.height>0))return null;
    const u=(x-frame.left)/frame.width,v=(y-frame.top)/frame.height;
    return bounded?{x:clip(u),y:clip(v)}:{x:u,y:v};
  }
  // CSS rotates in actual display pixels. Rotate a normalized delta by first
  // undoing the different unit lengths along the two screen axes.
  function turn(x,y,degrees,frame){
    const rad=(degrees%360)*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
    return {x:x*c-y*s*frame.height/frame.width,y:x*s*frame.width/frame.height+y*c};
  }
  function vertex(box,at,frame){
    const delta=turn(at.x-box.x-box.w/2,at.y-box.y-box.h/2,-(box.rotation||0),frame);
    return {x:clip(snap(.5+delta.x/box.w)),y:clip(snap(.5+delta.y/box.h))};
  }
  function bounds(points){
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
    if(w<.001||h<.001)return null;
    return {x,y,w,h,points:points.map(p=>({x:clip(snap((p.x-x)/w)),y:clip(snap((p.y-y)/h))}))};
  }
  function adjust(kind,before,origin,at,frame={width:1,height:1}){
    let left,right,top,bottom;
    const dx=at.x-origin.x,dy=at.y-origin.y;
    if(kind==='draw'){
      left=Math.min(origin.x,at.x);right=Math.max(origin.x,at.x);
      top=Math.min(origin.y,at.y);bottom=Math.max(origin.y,at.y);
      if(snap(right-left)<.01||snap(bottom-top)<.01)return null;
    }else{
      const {x,y,w,h}=before;
      if(dx===0&&dy===0)return before;
      if(kind==='move')return {...before,x:clip(snap(x+dx),0,1-w),y:clip(snap(y+dy),0,1-h)};
      if(kind==='rotate'){
        const polar=p=>Math.atan2((p.y-y-h/2)*frame.height,(p.x-x-w/2)*frame.width);
        const diff=polar(at)-polar(origin);
        const step=Math.atan2(Math.sin(diff),Math.cos(diff))*180/Math.PI;
        return {...before,rotation:Number(((before.rotation||0)+step).toFixed(2))};
      }
      if(before.rotation){
        const d=turn(dx,dy,-before.rotation,frame);
        const sx=kind.includes('w')?-1:kind.includes('e')?1:0;
        const sy=kind.includes('n')?-1:kind.includes('s')?1:0;
        const dw=Math.max(Math.min(.01,w)-w,d.x*sx);
        const dh=Math.max(Math.min(.01,h)-h,d.y*sy);
        const shift=turn(sx*dw/2,sy*dh/2,before.rotation,frame);
        const dl=shift.x-dw/2,dt=shift.y-dh/2;
        // Keep the opposite anchor in place, stopping at the first boundary.
        let f=1;
        for(const [space,delta] of [[x,-dl],[y,-dt],[1-x-w,dl+dw],[1-y-h,dt+dh]])
          if(delta>1e-12)f=Math.min(f,Math.max(0,space)/delta);
        const nx=clip(x+f*dl),ny=clip(y+f*dt);
        return {...before,x:nx,y:ny,w:Math.min(1-nx,w+f*dw),h:Math.min(1-ny,h+f*dh)};
      }
      left=x;top=y;right=x+w;bottom=y+h;
      if(kind.includes('w'))left=clip(snap(x+dx),0,right-Math.min(.01,w));
      if(kind.includes('e'))right=clip(snap(right+dx),left+Math.min(.01,w));
      if(kind.includes('n'))top=clip(snap(y+dy),0,bottom-Math.min(.01,h));
      if(kind.includes('s'))bottom=clip(snap(bottom+dy),top+Math.min(.01,h));
    }
    // Pointer fractions can have more digits than the serialized extent.
    // Cap after rounding, otherwise an edge drag can end just beyond 100%.
    const w=Math.min(1-left,snap(right-left)||right-left);
    const h=Math.min(1-top,snap(bottom-top)||bottom-top);
    return w>0&&h>0?{x:left,y:top,w,h,...(kind!=='draw'&&before.rotation===0?{rotation:0}:{})}:null;
  }
  function percentage(rect,key,pct){
    if(!Number.isFinite(pct))return rect;
    const extent=key==='w'||key==='h';
    const other=rect[{x:'w',y:'h',w:'x',h:'y'}[key]];
    const max=1-other,min=extent?Math.min(.0001,max):0;
    return {...rect,[key]:clip(snap(pct/100),min,max)};
  }
  function overlap(a,b){
    return a.x<b.x+b.w-1e-10&&b.x<a.x+a.w-1e-10&&a.y<b.y+b.h-1e-10&&b.y<a.y+a.h-1e-10;
  }
  return {contain,point,adjust,percentage,overlap,vertex,turn,bounds};
})();

// Generated contours start at the top left, clockwise. Before/after a
// partial track keep rectangular hit areas using the same vertex numbering.
function perimeter(count){
  if(count<4)throw Error('自动轮廓顶点过少，已保留原热区。');
  const points=[];
  for(let edge=0;edge<4;edge++){
    const n=Math.floor(count/4)+(edge<count%4?1:0);
    for(let j=0;j<n;j++){
      const u=j/n;
      points.push([{x:u,y:0},{x:1,y:u},{x:1-u,y:1},{x:0,y:1-u}][edge]);
    }
  }
  return points;
}

// Preserve the old motion right up to a range cut. A fixed epsilon would
// change interpolated positions outside it (and can leap over a short key).
// For positive finite media times the bit patterns are monotonically ordered.
function adjacentHotspotTime(t,direction){
  if(!t)return direction<0?-Number.MIN_VALUE:Number.MIN_VALUE;
  const word=new DataView(new ArrayBuffer(8));
  word.setFloat64(0,t);
  word.setBigUint64(0,word.getBigUint64(0)+BigInt(direction));
  return word.getFloat64(0);
}
function hotspotPose(area,time){
  const {x,y,w,h,rotation=0}=C.hotspotRect(area,time);
  const points=C.hotspotPoints(area,time);
  return {time,x,y,w,h,rotation,...(points?{points:structuredClone(points)}:{})};
}
function putHotspotKey(keys,pose){
  const index=keys.findIndex(k=>k.time===pose.time);
  if(index<0)keys.push(pose);
  else keys[index]=pose;
}
function exactIdentityKeys(next,source,from,to){
  for(const a of source.anchors||[]){
    if(a.time<from||a.time>to)continue;
    const {kind,...key}=a;
    const points=key.points||C.hotspotPoints(source,a.time)||
      (!source.points&&next.points?perimeter(next.points.length):null);
    putHotspotKey(next.keys,{...key,rotation:key.rotation??source.rotation??0,
      ...(points?{points:structuredClone(points)}:{})});
  }
  next.keys.sort((a,b)=>a.time-b.time);
}

// Snapshot a known identity. A relink only changes the motion from its
// timestamp onwards. Disabled samples before that timestamp remain disabled.
function anchorHotspot(area,pose,kind,length=Infinity,reactivate=true){
  const time=pose.time;
  if(!C.validIdentityAnchor({...pose,kind},area.points))throw Error('身份帧数据无效，请重新定位目标。');
  if(area.anchors?.some(a=>Math.abs(a.time-time)<.0005))throw Error('该时刻已有身份帧，先解锁再调整。');
  const next={...area,keys:area.keys.slice(),
    anchors:[...(area.anchors||[]),{...structuredClone(pose),kind}].sort((a,b)=>a.time-b.time)};
  if(kind==='relink'&&reactivate){
    if(time>0)putHotspotKey(next.keys,hotspotPose(area,adjacentHotspotTime(time,-1)));
    const gap=area.gaps?.find(g=>g.start<=time&&time<g.end);
    if(gap){
      // The previous track may have held a stale sample until just before
      // reacquisition. Do not animate back to that pose once reactivated.
      const boundary=Math.min(gap.end,area.anchors?.find(a=>a.time>time)?.time??Infinity);
      next.keys=next.keys.filter(k=>k.time<=time||k.time>=boundary);
      const hold=Math.min(length,adjacentHotspotTime(boundary,-1));
      if(hold>time)putHotspotKey(next.keys,{...structuredClone(pose),time:hold});
      if(boundary<=length&&!next.keys.some(k=>k.time===boundary))
        putHotspotKey(next.keys,hotspotPose(area,boundary));
    }
    const gaps=(area.gaps||[]).flatMap(g=>g.start<=time&&time<g.end?
      (g.start<time?[{start:g.start,end:time}]:[]):[g]);
    if(gaps.length)next.gaps=gaps;else delete next.gaps;
  }
  putHotspotKey(next.keys,structuredClone(pose));
  next.keys.sort((a,b)=>a.time-b.time);
  if(!C.validHotspotTrack(next))throw Error('无法保存身份帧，原轨迹已保留。');
  return next;
}

// Cut the two motion curves together. Exit labels, state changes, conditions,
// jump destinations, identity references and activation spans stay with the
// original exits. Both replacement curves must validate before either is used.
function exchangeHotspotTails(first,second,time){
  if(!first||!second||first.clip!==second.clip||
      ![first,second].every(a=>C.hotspotActive(a,time)))throw Error('请选择同一片段中两个同时生效的目标。');
  if([first,second].some(a=>a.anchors?.some(k=>k.time>=time-.0005)))
    throw Error('当前或后续存在身份锁定。请先核对并解除相关锁定。');
  if(first.points?.length!==second.points?.length)
    throw Error('两条轨迹轮廓的顶点数量不同，请用重新关联逐个修正。');
  function cut(own,other){
    const pose=hotspotPose(other,time);
    const prefix=own.keys.filter(k=>k.time<time);
    if(time>0)putHotspotKey(prefix,hotspotPose(own,adjacentHotspotTime(time,-1)));
    const tail=other.keys.filter(k=>k.time>time).map(k=>hotspotPose(other,k.time));
    const next={...own,keys:[...prefix,pose,...tail],
      anchors:[...(own.anchors||[]),{...structuredClone(pose),kind:'relink'}]};
    for(const field of ['gaps','review']){
      const items=[...(own[field]||[]).filter(x=>(field==='gaps'?x.start:x.time)<time),
        ...(other[field]||[]).filter(x=>(field==='gaps'?x.start:x.time)>=time)];
      if(items.length)next[field]=structuredClone(items);else delete next[field];
    }
    if(!C.validHotspotTrack(next))throw Error('轨迹不兼容，两个目标均未修改。');
    return next;
  }
  return [cut(first,second),cut(second,first)];
}

function mergeHotspotTracking(area,from,to,result,length=to){
  const {keys,lost}=result;
  if(!Array.isArray(keys)||!keys.length||!keys.every((k,i)=>C.validHotspot(k)&&
    Number.isFinite(k.time)&&k.time>=from&&k.time<=to&&(!i||k.time>keys[i-1].time))||
    Math.abs(keys[0].time-from)>.000001||
    (lost?!(lost.time>=keys.at(-1).time&&lost.time<=to):Math.abs(keys.at(-1).time-to)>.000001))
    throw Error('跟踪结果无效，原关键帧已保留。');
  const fallback=area.points;
  const dynamicAngle=keys.some(k=>k.rotation!==undefined);
  const dynamicShape=!!result.points||keys.some(k=>k.points!==undefined);
  const points=result.points||fallback||keys.find(k=>k.points)?.points;
  if((dynamicShape&&(!C.validPolygon(points)||fallback&&points.length!==fallback.length))||
     keys.some(k=>k.points!==undefined&&(!C.validPolygon(k.points)||k.points.length!==points?.length)))
    throw Error('跟踪轮廓的顶点顺序或数量不兼容，已保留原关键帧。');
  const missing=[];
  for(const gap of result.gaps||[]){
    if(!Number.isFinite(gap.start)||!Number.isFinite(gap.end)||gap.start<from||
        gap.end>to||gap.start>=gap.end)throw Error('跟踪返回的停用时间无效。');
    missing.push({...gap});
  }
  if(lost&&lost.time<to)missing.push({start:lost.time,end:to});
  missing.sort((a,b)=>a.start-b.start);
  // Hold the entire last reliable pose throughout each occlusion. Neither
  // the box, angle nor polygon should drift toward a future match.
  const samples=new Map();
  let index=0,last=keys[0];
  for(const gap of missing){
    while(index<keys.length&&keys[index].time<gap.start){
      last=keys[index++];samples.set(last.time,last);
    }
    while(index<keys.length&&keys[index].time<gap.end)index++;
    samples.set(gap.start,{...last,time:gap.start});
    const hold=gap.end-Math.min(.001,(gap.end-gap.start)/2);
    samples.set(hold,{...last,time:hold});
  }
  while(index<keys.length){const k=keys[index++];samples.set(k.time,k)}
  const tracked={keys:[...samples.values()].sort((a,b)=>a.time-b.time),points,rotation:area.rotation};
  const times=new Set(samples.keys());
  if(lost){times.add(lost.time);times.add(to)}
  // Basic tracking changes only the box. Re-sample all original authored
  // angles and shape changes, including keys between tracker samples.
  if(!dynamicAngle||!dynamicShape){
    for(const k of area.keys)if(k.time>=from&&k.time<=to)times.add(k.time);
  }
  const generated=dynamicShape&&!fallback;
  const outside=generated?perimeter(points.length):fallback;
  const merged=area.keys.filter(k=>k.time<from||k.time>to)
    .map(k=>generated?{...k,points:outside}:k);
  for(const [time,keep] of [[adjacentHotspotTime(from,-1),area.keys.some(k=>k.time<from)],[adjacentHotspotTime(to,1),area.keys.some(k=>k.time>to)]]){
    if(!keep||time<0||time>length||merged.some(k=>time===k.time))continue;
    const shape=C.hotspotPoints(area,time)||outside;
    merged.push({time,...C.hotspotRect(area,time),...(shape?{points:shape}:{})});
  }
  const authoredShape=area.keys.some(k=>k.points);
  for(const time of times){
    const {x,y,w,h}=C.hotspotRect(tracked,time);
    const {rotation}=C.hotspotRect(dynamicAngle?tracked:area,time);
    const shape=dynamicShape?C.hotspotPoints(tracked,time):authoredShape?C.hotspotPoints(area,time):undefined;
    merged.push({time,x,y,w,h,...(rotation!==undefined?{rotation}:{}),...(shape?{points:shape}:{})});
  }
  const next={...area,keys:merged.sort((a,b)=>a.time-b.time)};
  if(generated)next.points=structuredClone(points);
  exactIdentityKeys(next,area,from,to);
  // Replace only the interval examined. Trim both sides when reacquisition
  // occurs inside an earlier period of occlusion.
  const disabled=[];
  for(const gap of area.gaps||[]){
    if(gap.end<=from||gap.start>=to)disabled.push({...gap});
    else{
      if(gap.start<from)disabled.push({start:gap.start,end:from});
      if(gap.end>to&&to<length)disabled.push({start:to,end:gap.end});
    }
  }
  disabled.push(...missing);
  // A paused last frame can sit exactly at duration. Keep it disabled if
  // there was no reacquisition. A successful re-track removes this guard.
  if(lost && to>=length)disabled.push({start:lost.time,end:to+.000001});
  const gaps=[];
  for(const gap of disabled.sort((a,b)=>a.start-b.start)){
    const last=gaps.at(-1);
    if(last&&gap.start<=last.end)last.end=Math.max(last.end,gap.end);
    else gaps.push(gap);
  }
  if(gaps.length)next.gaps=gaps;else delete next.gaps;
  if(!C.validHotspotTrack(next))throw Error('无法合并跟踪结果，原关键帧已保留。');
  return next;
}

function editHotspots(exitId='',clipIndex){
  const node=current();
  if(node?.type!=='explore')return;
  const baseline=JSON.stringify(node.exits),draft=structuredClone(node.exits);
  const choices=draft.filter(e=>e.kind==='option');
  const visuals=C.mediaIds(node).map((id,index)=>({index,asset:byId(p.assets,id)}))
    .filter(({asset})=>asset?.type==='image'||asset?.type==='video');
  let active=byId(choices,exitId)||choices[0],mode='select',gesture=null,media=null,ready=false;
  const first=Number.isInteger(clipIndex)?clipIndex:active?.hotspots?.[0]?.clip;
  let visual=visuals.find(v=>v.index===first)||visuals[0],animation=0;
  let polygon=[],selectedVertex=-1,job=null,recovery=null,binding=null;
  // Review bookmarks are only used by the editor. Keep them with the clip.
  const reviews=new Map();
  for(const option of choices)for(const area of option.hotspots||[]){
    if(area.review?.length)reviews.set(option.id+':'+area.clip,area.review);
  }
  const reviewKey=(index=visual?.index,option=active)=>option&&index!==undefined?option.id+':'+index:'';
  // Selection is local to the displayed clip. All writes, review events and
  // reacquisition cursors are keyed by the real exit ID, never by row order.
  const batches=new Map(),corrections=new Map();
  const color=e=>C.targetColor?.(e.id,choices)||['#62dfbc','#ffbc66','#88b6ff','#f693bf',
    '#d7abff','#e4e37d','#7cd7e7','#ef9470'][choices.indexOf(e)%8];
  const number=e=>String(choices.indexOf(e)+1).padStart(2,'0');
  function saveCorrection(value,option=active,clip=visual?.index){
    const key=reviewKey(clip,option);
    if(value)corrections.set(key,value);else corrections.delete(key);
    if(option===active&&clip===visual?.index)recovery=value;
  }
  const drawing=()=>mode==='polygon';
  const isVideo=()=>visual?.asset.type==='video';
  const duration=()=>isVideo()&&Number.isFinite(media?.duration)?media.duration:0;
  const clock=()=>isVideo()&&Number.isFinite(media?.currentTime)?media.currentTime:0;
  const seconds=t=>Number(t.toFixed(3));
  const track=(e=active)=>e&&visual?C.hotspotFor(e,visual.index):null;
  const rect=({x,y,w,h,rotation})=>({x,y,w,h,...(Number.isFinite(rotation)?{rotation}:{})});
  const at=(e=active,t=clock())=>{
    if(binding&&e===active)return rect(binding.pose);
    const area=track(e);
    return area?rect(C.hotspotRect(area,t)):undefined;
  };
  const contour=(e=active,t=clock())=>binding&&e===active?binding.pose.points:C.hotspotPoints(track(e),t);
  const hasPointKeys=area=>!!area?.keys.some(k=>k.points!==undefined);
  const withoutPoints=({points,...rest})=>rest;
  function replaceTopology(){
    if(track()?.anchors?.length){
      warnIdentity('请先解除本段的身份锁定，再更换轮廓或顶点数量。');return false;
    }
    return !hasPointKeys(track())||confirm('更换顶点数量或顺序会清除本段的轮廓动画。原有位置、大小、旋转和时间保留，继续吗？');
  }
  const keyAt=(keys,t)=>{
    const exact=keys.findIndex(k=>k.time===t);
    if(exact>=0)return exact;
    let best=-1,delta=.0005;
    for(const [i,k] of keys.entries()){
      const d=Math.abs(k.time-t);if(d<delta){delta=d;best=i}
    }
    return best;
  };
  const identityAt=(t=clock(),a=track())=>a?.anchors?.[keyAt(a.anchors,t)];
  function warnIdentity(text){
    identityState.textContent=text;
    trackerMessage.textContent=text;
  }
  function lockedAt(t=clock()){
    if(!identityAt(t))return false;
    warnIdentity('当前帧已锁定。请先解除锁定，再修改位置、形状或角度。');
    return true;
  }
  const staticTrack=(clip,r,points)=>({clip,...rect(r),start:0,end:null,keys:[],
    ...(points?{points:structuredClone(points)}:{})});
  // Expand an old shared rectangle only when the author actually edits it.
  // A clip index always refers to a particular occurrence, even for repeats.
  function write(area,clip=visual?.index,option=active){
    if(!area||clip!==visual?.index){
      reviews.delete(reviewKey(clip,option));saveCorrection(null,option,clip);
    }
    batches.get(clip)?.outcomes.delete(option.id);
    let tracks=option.hotspots||[];
    if(C.validHotspot(option.hotspot))tracks=visuals.map(v=>staticTrack(v.index,option.hotspot));
    delete option.hotspot;
    tracks=tracks.filter(r=>r.clip!==clip);
    if(area)tracks.push(area);
    if(tracks.length)option.hotspots=tracks.sort((a,b)=>a.clip-b.clip);
    else delete option.hotspots;
  }
  function setRect(r,createKey=false,t=clock(),shape=contour(active,t),change='box'){
    if(!active||!visual||!C.validHotspot(r)||job||lockedAt(t))return false;
    if(binding){
      binding.pose={...binding.pose,...rect(r)};
      binding.changed=true;return true;
    }
    const area=track();
    if(!isVideo()&&area?.anchors?.length){
      message.textContent='此图片替换了含身份帧的视频，请先移除本段旧热区再框选。';return false;
    }
    if(isVideo()&&(createKey||area?.keys.length||area?.anchors?.length||change==='vertex')){
      if(!area)return;
      const replace=change==='replace',pose=change==='vertex'||!replace&&hasPointKeys(area);
      const keys=replace?area.keys.map(withoutPoints):area.keys.slice(),i=keyAt(keys,t);
      const time=i<0?Math.min(duration()||Infinity,seconds(t)):keys[i].time;
      if(lockedAt(time))return false;
      if(change==='vertex'&&!keys.length&&time>0){
        keys.push({time:0,...rect(area),points:structuredClone(area.points)});
      }
      if(recovery?.kind==='lost'&&!recovery.corrected&&!createKey&&time>recovery.time+.001){
        // A later reacquisition must not imply the object started moving
        // across the occluder as soon as the tracker lost its reference.
        const hold=time-.001;
        if(!keys.some(k=>Math.abs(k.time-hold)<1e-7))
          keys.push({time:hold,...rect(C.hotspotRect(area,hold)),...(pose?{points:contour(active,hold)}:{})});
      }
      const key={time,...rect(r),...(pose&&shape?{points:structuredClone(shape)}:{})};
      if(i<0)keys.push(key);
      else keys[i]=key;
      const next={...area,keys:keys.sort((a,b)=>a.time-b.time)};
      if(replace)next.points=structuredClone(shape);
      exactIdentityKeys(next,area,0,Infinity);write(next);
    }else write({...staticTrack(visual.index,r,shape),...(isVideo()&&area?
      {start:area.start,end:area.end,...(area.gaps?{gaps:area.gaps}:{})}:{})});
    if(recovery&&t>=recovery.time-.0005&&!createKey){
      const keys=track().keys;
      recovery.corrected=true;recovery.from=keys[keyAt(keys,t)]?.time??t;
      trackerMessage.textContent='已在 '+recovery.from.toFixed(3)+' 秒修正。'+
        (recovery.kind==='lost'?'继续跟踪后，新匹配区间会恢复生效，遮挡期间仍停用。':'可继续跟踪以更新后续位置和形状。');
    }
    return true;
  }
  const labels={x:'左边距',y:'上边距',w:'宽度',h:'高度'};
  const handles=['nw','n','ne','e','se','s','sw','w'].map(k=>'<i data-handle="'+k+'"></i>').join('')+
    '<i data-handle="rotate" title="旋转"></i>';
  const action=(key,ic,label,cls='')=>`<button type="button" class="hz-${key} ${cls}">${icon(ic,15)}${label}</button>`;
  modal('画面热区 · '+node.title,`
    <div class="hz-editor">
      <div class="hz-layout">
        <div class="hz-view">
          <div class="hz-tools">
            <select class="hz-clip" aria-label="预览素材段" ${visuals.length?'':'disabled'}>
            ${visuals.map(({index,asset},i)=>`<option value="${i}">第 ${index+1} 段 · ${h(asset.name)}</option>`).join('')||'<option>未绑定画面</option>'}</select>
            ${action('select','pointer','调整')}${action('draw','scan','框选')}${action('polygon','diamond','多边形')}
            ${action('new-target','plus','新增目标')}
          </div>
          <div class="hz-polybar" hidden>
            <span class="hz-polycount"></span><span class="spacer"></span>
            ${action('takeback','undo','撤回一点')}${action('abortpoly','x','取消绘制')}${action('finish','check','闭合','primary')}
          </div>
          <div class="hz-binding" hidden>
            <strong></strong>
            ${action('bind-draw','scan','重框')}${action('bind-adjust','pointer','调整')}
            <span class="spacer"></span>${action('bind-cancel','x','取消关联')}${action('bind-confirm','check','确认关联','primary')}
          </div>
          <div class="hz-stage">
            <div class="hz-info" role="status"></div>
            <div class="hz-image" hidden>
              <div class="hz-media"></div>
              <div class="hz-plane" role="group" tabindex="0" aria-label="画面选区，可按方向键移动已选热区"></div>
            </div>
          </div>
          <div class="hz-transport" hidden>
            <div class="hz-player">
              ${action('play','play','播放')}
              <div class="hz-scrub">
                <div class="hz-timeline"><div class="hz-lifespan"></div><div class="hz-breaks"></div><div class="hz-markers"></div><div class="hz-anchor-marks"></div></div>
                <input class="hz-seek" type="range" min="0" max="1" step="any" value="0" aria-label="视频定位">
              </div>
              <input class="hz-position" type="number" min="0" step="0.001" aria-label="定位到秒"><output></output>
            </div>
            <div class="hz-actions">
              <span class="hz-live"></span><span class="spacer"></span>
              ${action('key','diamond','添加关键帧')}${action('unkey','minus','删除当前帧')}
            </div>
            <div class="hz-keylist" aria-label="点击关键帧定位"></div>
            <small class="hz-keytip"></small>
            <div class="hz-identity" hidden>
              <div class="hz-ref-controls">
                <strong class="hz-identity-label"></strong>
                <span class="spacer"></span>
                ${action('lock','lock','锁定此帧')}${action('relink','jump','重新关联')}
              </div>
              <div class="hz-anchors" aria-label="点击身份帧定位"></div>
              <div class="hz-swap-row">
                <select class="hz-swap-id" aria-label="交换后续轨迹的目标"></select>
                ${action('swap','fork','交换后续轨迹')}
              </div>
              <small class="hz-ref-state" role="status"></small>
            </div>
          </div>
          <div class="hz-tracker" hidden>
            <div class="hz-method">
              <strong>本地跟踪</strong>
              <label><input class="hz-advanced" type="checkbox" checked>增强跟踪</label>
              <label><input class="hz-reid" type="checkbox" checked>自动重识别</label>
            </div>
            <div class="hz-track-config">
              <strong>局部重算</strong>
              <label>起点（秒）<input type="number" class="hz-from" min="0" step="0.001" placeholder="当前帧"></label>
              ${action('from-here','left','标起点','text-btn')}
              <label>终点（秒）<input type="number" class="hz-until" min="0" step="0.001" placeholder="片尾"></label>
              ${action('until-here','right','标终点','text-btn')}
              ${action('range-reset','undo','重置','text-btn')}
              <small class="hz-range-tip"></small>
              <label>采样 / 秒<input type="number" class="hz-fps" min="1" max="12" step="1" value="6"></label>
              ${action('follow','target','单独跟踪')}${action('follow-many','stack','协同跟踪')}
            </div>
            <small class="hz-many-note"></small>
            <div class="hz-status" hidden><progress max="1" value="0"></progress>${action('stop','x','取消跟踪')}</div>
            <div class="hz-running" aria-label="各目标跟踪进度" hidden></div>
            <p class="hz-track-msg" role="status"></p>
            <div class="hz-review" hidden>
              <div class="row"><strong>定位复核</strong><span class="spacer"></span>${action('review-clear','check','完成复核','text-btn')}</div>
              <div class="hz-reviewlist"></div>
              <small>点选时间定位。拖动、缩放、旋转或修正顶点后可单独继续。增强修正会避开其他勾选目标。复核标记随工程保存。</small>
            </div>
            <div class="hz-recovery" hidden>
              ${action('lost','target','定位丢失帧')}${action('resume','play','修正后仅跟踪此项')}
            </div>
            <div class="hz-gaps" hidden><span></span>${action('ungap','undo','清除停用区间')}</div>
            <small class="hz-method-help"></small>
          </div>
          <p class="hz-guide"></p>
          <small>各段独立框选。一个选项共用文字、条件、效果和跳转。</small>
        </div>
        <div class="hz-side">
          <div class="row"><strong>探索选项</strong><span class="spacer"></span>${action('add','plus','新增选项','text-btn')}</div>
          <select class="hz-choice" aria-label="切换探索选项"></select>
          <section class="hz-batch" hidden>
            <div class="row">
              <strong>多目标协同</strong><span class="hz-total"></span><span class="spacer"></span>
              ${action('check-all','check','选可见','text-btn')}${action('check-none','x','清空','text-btn')}
            </div>
            <div class="hz-targets"></div>
            <small>勾选 2–8 项协同跟踪，点名称单独编辑。每个目标在起始帧须清晰可见、各自框选。</small>
          </section>
          <div class="hz-detail">
            <label>选项文字<input class="hz-label" placeholder="输入探索动作"></label>
            <label>画面操作键<select class="hz-action-key" aria-label="画面操作键"></select></label>
            <div class="row"><strong>位置与尺寸 (%)</strong><span class="spacer"></span>${action('clear','x','移除此段','text-btn')}</div>
            <div class="hz-coordinates">${Object.entries(labels).map(([key,name])=>
              `<label>${name}<input type="number" data-pct="${key}" min="0" max="100" step="0.01" placeholder="—"></label>`).join('')}</div>
            <div class="hz-turn">
              <label>顺时针角度（°）<input class="hz-angle" type="number" min="-360000" max="360000" step="0.1" placeholder="—"></label>
              ${action('flat','undo','归零','text-btn')}
            </div>
            <div class="hz-editpoints" hidden>
              ${action('vertices','edit','编辑顶点')}${action('erasepoint','minus','删选中点')}${action('unpoly','scan','改为矩形','text-btn')}
              <small class="hz-point-help"></small>
            </div>
            <p class="hz-hint" role="status"></p>
            <div class="hz-span" hidden>
              <div class="row"><strong>生效时间（秒）</strong><span class="spacer"></span>${action('fullspan','time','整段','text-btn')}</div>
              <div class="hz-coordinates">
                <label>开始<input class="hz-start" type="number" min="0" step="0.001"></label>
                <label>结束前<input class="hz-end" type="number" min="0" step="0.001" placeholder="片尾"></label>
                ${action('markin','left','当前为起点','text-btn')}${action('markout','right','当前为终点','text-btn')}
              </div>
            </div>
            <div class="hz-copyrow">
              <select class="hz-dest" aria-label="复制目标片段"></select>
              ${action('copy','copy','复制形状')}
            </div>
            <p class="hz-message" role="status"></p>
            <div class="hz-orphan"></div>
            ${action('clearall','trash','移除本选项全部热区','text-btn')}
            <label>跳转目标<select class="hz-target"></select></label>
            <div class="hz-rules"></div>
          </div>
        </div>
      </div>
      <div class="hz-footer">
        <span class="hz-count"></span><span class="spacer"></span>
        ${btn('close','','取消')}${action('locate','target','应用并定位出口')}${action('apply','check','应用热区','primary')}
      </div>
    </div>`,1160);
  const dialog=$('#modal'),root=$('.hz-editor',dialog);
  const find=s=>$(s,root),plane=find('.hz-plane'),stage=find('.hz-stage'),frame=find('.hz-image');
  const hint=find('.hz-hint'),drop=find('.hz-choice'),seek=find('.hz-seek');
  const coords=$$('[data-pct]',root);

  // Content is authored in a local draft. Cancel and Escape never touch the
  // live project, its undo stack, or its coverage.
  function apply(locate){
    if(gesture||drawing()||job||binding||current()!==node)return;
    if(JSON.stringify(node.exits)!==baseline){
      hint.textContent='原节点已更改。请关闭窗口后重新打开，避免覆盖未合并的修改。';return;
    }
    closeModal();
    if(JSON.stringify(draft)!==baseline)commit(()=>node.exits=draft);
    if(locate&&active){
      document.body.classList.remove('hideRight');document.body.classList.add('showRight');
      if(typeof showProperty==='function')showProperty('rules');
      const section=$('#inspector [data-exit-id="'+active.id+'"]');
      section?.scrollIntoView({block:'nearest'});
      section?.querySelector('.target-line select')?.focus({preventScroll:true});
    }
  }
  const position=find('.hz-position'),start=find('.hz-start'),end=find('.hz-end'),dest=find('.hz-dest');
  const message=find('.hz-message'),strip=find('.hz-keylist'),markers=find('.hz-markers');
  const keyButton=find('.hz-key'),unkey=find('.hz-unkey'),live=find('.hz-live');
  const angle=find('.hz-angle'),trackerMessage=find('.hz-track-msg'),trackerEnd=find('.hz-until'),trackerStart=find('.hz-from');
  const identityState=find('.hz-ref-state'),anchorList=find('.hz-anchors'),swapId=find('.hz-swap-id');
  const trackRate=find('.hz-fps'),progress=find('.hz-status progress');
  const advanced=find('.hz-advanced'),reidentify=find('.hz-reid'),reviewList=find('.hz-reviewlist');
  const targetList=find('.hz-targets'),runGroup=find('.hz-follow-many'),manyNote=find('.hz-many-note');
  function batchSelection(){
    if(!isVideo())return null;
    if(!batches.has(visual.index))batches.set(visual.index,{
      checked:new Set(),present:new Set(),outcomes:new Map()
    });
    const state=batches.get(visual.index);
    for(const e of choices){
      if(!track(e)){
        state.present.delete(e.id);state.checked.delete(e.id);
        state.outcomes.delete(e.id);continue;
      }
      // Never silently reselect an item after a deliberate user deselection.
      if(!state.present.has(e.id)&&state.checked.size<8)state.checked.add(e.id);
      state.present.add(e.id);
    }
    return state;
  }
  const batchLabels={tracking:'跟踪中',weak:'弱匹配',lost:'目标丢失',recovered:'重识别',
    conflict:'身份冲突',done:'完成',error:'出错'};
  function renderTargets(liveStates){
    const show=isVideo()&&ready;
    drop.hidden=show;
    find('.hz-batch').hidden=!show;
    find('.hz-new-target').hidden=!show;
    runGroup.hidden=!show;
    manyNote.hidden=!show;
    if(!show)return;
    const state=batchSelection(),n=state.checked.size;
    find('.hz-total').textContent='已选 '+n+' / 8';
    runGroup.disabled=!!job||n<2||n>8||!advanced.checked||!duration();
    showRange();
    manyNote.textContent=!advanced.checked?'开启增强跟踪可协调多个目标。':
      n<2?'请在同一帧分别框选并勾选至少两个目标。':
      '协同跟踪会同时处理已勾选的 '+n+' 项，单独跟踪仅修改当前项。';
    const top=targetList.scrollTop;
    targetList.innerHTML=choices.map(e=>{
      const id=e.id,marked=state.checked.has(id),configured=!!track(e);
      const issueCount=reviews.get(reviewKey(visual.index,e))?.length||0;
      const result=liveStates?.get(id)??state.outcomes.get(id);
      const phase=Object.hasOwn(batchLabels,result?.state)?result.state:'';
      const text=phase?(batchLabels[phase]+(result.note?' · '+result.note:scoreText(result.confidence))):
        !configured?'点名称以框选':issueCount?'有待复核时刻':(track(e).keys.length+' 个关键帧');
      const locked=track(e)?.anchors?.length;
      const identity=locked?' · 锁 '+locked:'';
      const label=number(e)+' · '+(e.label||'未命名')+identity;
      return `<div class="hz-target-row${e===active?' hz-current':''}" data-phase="${phase}" style="--identity:${color(e)}">
        <input type="checkbox" aria-label="选择目标 ${h(label)}" data-batch-id="${id}" ${marked?'checked':''} ${configured?'':'disabled'}>
        <button type="button" class="hz-target-select" title="${h(label+' · '+text)}" data-pick-id="${id}">
          <b>${number(e)}</b><span>${h(e.label||'未命名')}</span><small>${h(text+identity)}</small>
        </button>
        ${issueCount?`<button type="button" data-notes-id="${id}" title="定位此项的复核时刻">复核 ${issueCount}</button>`:''}
      </div>`;
    }).join('');
    targetList.scrollTop=top;
  }
  targetList.onchange=event=>{
    const id=event.target.dataset.batchId,state=batchSelection();
    if(job||drawing()||binding||!state?.present.has(id))return;
    const tooMany=event.target.checked&&state.checked.size>=8&&!state.checked.has(id);
    if(!event.target.checked)state.checked.delete(id);
    else if(!tooMany)state.checked.add(id);
    renderTargets();
    if(tooMany)manyNote.textContent='一次最多跟踪 8 项，请先取消勾选一个目标。';
  };
  targetList.onclick=event=>{
    const btn=event.target.closest('[data-pick-id],[data-notes-id]');
    if(!btn||job||binding||gesture||drawing())return;
    const e=byId(choices,btn.dataset.pickId||btn.dataset.notesId);
    if(!e)return;
    media?.pause?.();choose(e);
    if(btn.dataset.notesId){
      const events=reviews.get(reviewKey());
      const item=events?.find(v=>v.kind==='lost')||events?.[0];
      if(item)openReview(item);
    }else frame.scrollIntoView({block:'nearest'});
  };
  function selectTargets(all){
    if(job||binding||!isVideo()||drawing())return;
    const state=batchSelection();
    state.checked.clear();
    if(all)for(const e of choices){
      if(state.checked.size===8)break;
      if(C.hotspotActive(track(e),clock()))state.checked.add(e.id);
    }
    renderTargets();
  }
  find('.hz-check-all').onclick=()=>selectTargets(true);
  find('.hz-check-none').onclick=()=>selectTargets(false);
  advanced.checked=true;reidentify.checked=true;
  function syncMethod(){
    reidentify.disabled=!advanced.checked;
    find('.hz-method-help').textContent=advanced.checked?
      '估计位置、尺寸、角度和轮廓，替换区间内的运动关键帧。矩形会生成多边形。'+
      (reidentify.checked?'遮挡后自动搜索目标，匹配结果需复核。':'跟丢即停止，可手动校正再继续。'):
      '基础跟踪只更新外框位置和尺寸。存在身份帧时会使用增强定位以保护锁定，自动重识别关闭。';
    if(ready)renderTargets();
  }
  advanced.onchange=reidentify.onchange=syncMethod;syncMethod();
  const hasZones=e=>!!(e?.hotspot||e?.hotspots?.length);
  let latestKey=-2;
  function listChoices(){
    drop.disabled=!choices.length;
    drop.innerHTML=choices.length?options(choices.map((e,i)=>[e.id,(i+1)+' · '+(e.label||'未命名')+
      (track(e)?'　当前段':hasZones(e)?'　其他段':'　列表')]),active.id):'<option>请新增探索选项</option>';
    const count=choices.filter(e=>track(e)).length;
    find('.hz-count').textContent='本段热区 '+count+' / '+choices.length;
    const targets=visuals.filter(v=>v!==visual).map(v=>[v.index,'第 '+(v.index+1)+' 段 · '+v.asset.name]);
    find('.hz-copyrow').hidden=!targets.length||!track();
    dest.innerHTML=options(targets,'','复制到指定段…');
    find('.hz-clearall').hidden=!active?.hotspots?.length&&!active?.hotspot;
    find('.hz-clear').disabled=visual?!track():!active?.hotspot;
    const orphan=active?.hotspots?.filter(t=>!visuals.some(v=>v.index===t.clip))||[];
    find('.hz-orphan').innerHTML=orphan.map(t=>`<button type="button" data-orphan="${t.clip}">第 ${t.clip+1} 段无画面 · 移除此段热区</button>`).join('');
    message.textContent='';
    updateTimeline();
  }
  function updateTimeline(){
    const area=track(),enabled=!!area&&isVideo();
    find('.hz-identity').hidden=!enabled;
    find('.hz-span').hidden=!enabled;
    find('.hz-tracker').hidden=!isVideo()||!ready;
    renderTargets();
    find('.hz-follow').disabled=!enabled||!ready||!duration()||!!job;
    find('.hz-recovery').hidden=!recovery;
    find('.hz-lost').textContent=recovery?.kind==='lost'?'定位丢失帧':'定位复核帧';
    find('.hz-resume').disabled=!recovery?.corrected;
    find('.hz-point-help').textContent=isVideo()?'拖动顶点自动写入当前时刻，保持顶点数量和顺序。重画、删点或改为矩形会重置本段轮廓动画。':'轮廓只应用于本段图片。';
    renderReview();
    if(enabled){
      start.value=area.start;
      end.value=area.end??'';
    }
    if(!isVideo()){
      if(area&&(area.start||area.end!==null||area.keys.length))
        message.textContent='该段已换为图片，请调整矩形转为静态，或移除当前热区。';
      return;
    }
    const length=duration(),keys=area?.keys||[],anchors=area?.anchors||[];
    const pct=t=>Math.max(0,Math.min(100,t/(length||1)*100));
    find('.hz-anchor-marks').innerHTML=anchors.map(a=>`<i style="left:${pct(a.time)}%"></i>`).join('');
    anchorList.hidden=!anchors.length;
    anchorList.innerHTML=anchors.map((a,i)=>{
      const name=(a.kind==='relink'?'重新关联':'锁定')+' '+a.time.toFixed(3)+' 秒';
      return `<span><button type="button" data-reference="${i}" title="定位到${name}">${icon('lock',12)}${name}</button>
        <button type="button" data-unlock="${i}" aria-label="解除${name}" title="解除锁定并保留轨迹">${icon('x',12)}</button></span>`;
    }).join('');
    const others=choices.filter(e=>e!==active&&track(e)).map(e=>[e.id,number(e)+' · '+(e.label||'未命名')]);
    find('.hz-swap-row').hidden=!others.length;
    swapId.innerHTML=options(others,'','选择另一目标…');
    identityState.textContent='锁定可固定位置和轮廓，作为后续识别的身份参考。若认错目标，暂停并重新关联。';
    const gaps=area?.gaps||[];
    find('.hz-gaps').hidden=!gaps.length;
    find('.hz-gaps span').textContent='停用区间（秒） '+gaps.map(g=>g.start.toFixed(3)+' – '+g.end.toFixed(3)).join('，');
    find('.hz-breaks').innerHTML=gaps.map(g=>`<i style="left:${pct(g.start)}%;width:${pct(g.end)-pct(g.start)}%"></i>`).join('');
    const life=find('.hz-lifespan');
    life.hidden=!enabled;
    if(enabled){
      life.style.left=pct(area.start)+'%';
      life.style.width=Math.max(0,pct(area.end??length)-pct(area.start))+'%';
    }
    const tag=k=>'定位到 '+k.time.toFixed(3)+' 秒';
    markers.innerHTML=keys.map(k=>`<i style="left:${pct(k.time)}%"></i>`).join('');
    const locks=new Set(anchors.map(a=>a.time));
    strip.innerHTML=keys.map((k,i)=>`<span>
      <button type="button" title="${tag(k)}" data-key="${i}">${icon(locks.has(k.time)?'lock':'diamond',13)}${k.time.toFixed(3)}</button>
      <button type="button" data-unkey="${i}" aria-label="删除 ${k.time.toFixed(3)} 秒关键帧" ${locks.has(k.time)?'disabled title="请先解除身份锁定"':'title="删除此关键帧"'}>${icon('x',12)}</button>
    </span>`).join('');
    strip.hidden=!keys.length;
    latestKey=-2;
    keyButton.disabled=!enabled||!ready;
    find('.hz-keytip').textContent=!area?'先在本段框选，再添加关键帧。':keys.length?
      '拖动、缩放、旋转或改顶点会写入当前帧。按角度数值插值，360° 可绕一圈。':
      '当前为静态热区。点击添加关键帧，再定位到下一时刻调整位置和尺寸。';
    if(enabled&&length&&(area.start>=length||area.end>length||keys.at(-1)?.time>length))
      message.textContent='部分时间超过片长，请检查时段和关键帧。';
  }
  // Moving boxes reuse the same elements during playback and drag. Rebuild
  // handles only when the visible set, labels or active selection changes.
  let boxes=[],structure='';
  function polyMarkup(points,editing){
    if(!points)return '';
    const path=points.map(p=>p.x+','+p.y).join(' ');
    const clip=points.map(p=>100*p.x+'% '+100*p.y+'%').join(',');
    const digits=editing?points.map((p,i)=>`<i class="hz-vertex${selectedVertex===i?' hz-picked':''}" data-vertex="${i}"
      title="顶点 ${i+1}" style="left:${p.x*100}%;top:${p.y*100}%"></i>`).join(''):'';
    return `<div class="hz-fill" style="clip-path:polygon(${clip})"></div>
      <svg class="hz-outline" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="${path}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      </svg>${digits}`;
  }
  function drawingMarkup(){
    if(!drawing()||!polygon.length)return '';
    const path=polygon.map(p=>p.x+','+p.y).join(' ');
    return `<svg class="hz-outline hz-wire" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${path}" fill="#72e6cb24" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/>
      </svg>`+polygon.map((p,i)=>`<i class="hz-knot${i?'':' hz-first'}" style="left:${p.x*100}%;top:${p.y*100}%"></i>`).join('');
  }
  function paint(regions){
    const shape=JSON.stringify([mode,polygon,selectedVertex,regions.map(({e,selected,ghost,i,points})=>[e.id,e.label,selected,ghost,i,points?.length])]);
    if(shape!==structure||regions.length!==boxes.length){
      structure=shape;
      plane.innerHTML=regions.map(({e,i,selected,ghost,r,points})=>
        `<div class="hz-box${selected?' hz-active':''}${ghost?' hz-inactive':''}${points?' hz-shaped':''}" data-region="${e.id}" title="${h(e.label)}"
           style="--identity:${color(e)};left:${100*r.x}%;top:${100*r.y}%;width:${100*r.w}%;height:${100*r.h}%;transform:rotate(${r.rotation||0}deg)">
           ${polyMarkup(points,selected&&mode==='vertices')}<span>${number(e)}${e.actionKey?' · '+h(e.actionKey):''}</span>${selected&&mode==='select'?handles:''}</div>`).join('')+drawingMarkup();
      boxes=$$('[data-region]',plane).map(box=>({
        style:box.style,fill:$('.hz-fill',box),path:$('polygon',box),dots:$$('[data-vertex]',box)
      }));
    }else boxes.forEach(({style,fill,path,dots},i)=>{
      const {x,y,w,h,rotation=0}=regions[i].r;
      Object.assign(style,{left:100*x+'%',top:100*y+'%',width:100*w+'%',height:100*h+'%',transform:'rotate('+rotation+'deg)'});
      const points=regions[i].points;
      if(points){
        fill.style.clipPath='polygon('+points.map(p=>100*p.x+'% '+100*p.y+'%').join(',')+')';
        path.setAttribute('points',points.map(p=>p.x+','+p.y).join(' '));
        dots.forEach((dot,j)=>Object.assign(dot.style,{left:100*points[j].x+'%',top:100*points[j].y+'%'}));
      }
    });
  }
  function renderGeometry(preview=at(),previewPoints=contour(),trackingState=''){
    const extra=job?.overlay,selectedPreview=extra?.get(active?.id);
    if(selectedPreview){
      preview=selectedPreview.rect;previewPoints=selectedPreview.points;
      trackingState=selectedPreview.state;
    }
    const t=job?.time??clock(),area=track(),valid=C.validHotspot(preview),inRange=area&&C.hotspotActive(area,t);
    const keys=area?.keys||[],anchor=identityAt(t,area);
    if(isVideo()){
      const i=keyAt(keys,t);
      if(i!==latestKey){
        latestKey=i;
        keyButton.textContent=i<0?'添加关键帧':'更新关键帧';
        for(const b of $$('[data-key]',strip))b.setAttribute('aria-pressed',String(Number(b.dataset.key)===i));
      }
      keyButton.disabled=!valid||!!anchor||!ready;
      unkey.disabled=i<0||!!anchor;
      const identityLabel=find('.hz-identity-label');
      identityLabel.textContent=active?'目标 '+number(active)+' · '+(anchor?anchor.kind==='lock'?'已锁定':'已重新关联':(area?.anchors?.length||0)+' 个身份帧'):'';
      if(active)identityLabel.style.color=color(active);
      find('.hz-lock').disabled=!valid||!ready||(!anchor&&!inRange);
      find('.hz-lock').textContent=anchor?'解除锁定':'锁定此帧';
      find('.hz-relink').disabled=!valid||!ready||!!anchor;
      if(!job)for(const el of $$('[data-reference]',anchorList))el.setAttribute('aria-pressed',String(area?.anchors?.[el.dataset.reference]===anchor));
      live.dataset.active=inRange&&!['lost','error','conflict'].includes(trackingState)?'true':'false';
      const paused=area?.gaps?.some(g=>g.start<=t&&t<g.end);
      live.textContent=trackingState?batchLabels[trackingState]||'跟踪中':!area?'未框选':(inRange?'生效中':paused?'已停用':'时段外')+' · '+keys.length+' 帧';
    }
    plane.dataset.tool=mode;
    let overlapping=false;
    const regions=[];
    choices.forEach((e,i)=>{
      const point=extra?.get(e.id),selected=e===active,r=point?.rect||(selected?preview:at(e,t)),other=track(e);
      const phase=point?.state||(selected?trackingState:'');
      const visible=phase?!['lost','error','conflict'].includes(phase):other&&C.hotspotActive(other,t);
      if(!C.validHotspot(r)||(!visible&&!point&&!(selected&&(gesture||media?.paused))))return;
      if(!selected&&inRange&&valid&&hotGeometry.overlap(preview,r))overlapping=true;
      if(selected&&drawing())return;
      regions.push({e,i,selected,r,points:point?.points||(selected?previewPoints:contour(e,t)),ghost:!visible&&!!other&&!binding});
    });
    paint(regions);
    for(const field of coords){
      if(field===document.activeElement)continue;
      field.disabled=!valid||!!anchor;
      field.value=valid?String(Number((preview[field.dataset.pct]*100).toFixed(4))):'';
    }
    angle.disabled=!valid||!!anchor;
    if(document.activeElement!==angle)angle.value=valid?String(Number((preview.rotation||0).toFixed(2))):'';
    find('.hz-flat').disabled=!valid||!!anchor;
    find('.hz-editpoints').hidden=!area?.points;
    find('.hz-vertices').setAttribute('aria-pressed',String(mode==='vertices'));
    find('.hz-erasepoint').disabled=selectedVertex<0||area?.points?.length<=3||!!area?.anchors?.length;
    find('.hz-unpoly').disabled=!!area?.anchors?.length;
    find('.hz-polybar').hidden=!drawing();
    find('.hz-polycount').textContent=polygon.length+' / 64 点';
    find('.hz-takeback').disabled=!polygon.length;
    find('.hz-finish').disabled=polygon.length<3;
    for(const tool of ['select','draw','polygon']){
      const button=find('.hz-'+tool);
      button.disabled=!active||frame.hidden||(tool==='polygon'&&!!area?.anchors?.length)||
        (tool==='draw'&&!!anchor);
      button.setAttribute('aria-pressed',String(mode===tool));
    }
    hint.classList.toggle('hz-warn',overlapping);
    hint.textContent=overlapping?'此刻外框重叠，请检查点击范围。':valid&&area&&!inRange?'时段外的虚线框仅供暂停编辑。':
      valid?'坐标以原画面左上角为起点。':hasZones(active)?'本段未配置，此选项仅在已配置段生效。':'未框选的选项保留为普通列表按钮。';
    find('.hz-guide').textContent=binding?'在正确对象上拖出新框，或调整当前框。确认关联后从当前帧恢复，原先的遮挡时段保留。':
      anchor?'身份帧已锁定，调整前请先解除锁定。':
      drawing()?'逐点点击画面，点击首点或按回车闭合。退格撤回一点，Esc 取消绘制。':
      mode==='vertices'?'拖动橙色顶点修改轮廓，按方向键微调所选顶点。切回「调整」移动或缩放整体。':
      mode==='draw'?'拖出矩形，宽高至少为画面的 1%。重框会保留原轮廓和角度。':
      '拖动图形移动，拖动边角缩放，圆柄旋转。方向键微调，按住 Shift 加速。';
  }
  function renderRules(){
    find('.hz-rules').innerHTML=rulesHTML(active.conditions,'conditions',active.id)+rulesHTML(active.effects,'effects',active.id);
  }
  function lockTools(){
    const locked=!!job||drawing()||!!binding;
    for(const s of ['.hz-transport','.hz-clip','.hz-side','.hz-method','.hz-track-config','.hz-recovery','.hz-gaps','.hz-review'])find(s).inert=locked;
    find('.hz-plane').inert=!!job;
    for(const s of ['.hz-select','.hz-draw','.hz-polygon','.hz-new-target'])find(s).inert=locked;
    find('.hz-apply').disabled=locked;
    find('.hz-locate').disabled=locked||!active;
    find('.hz-status').hidden=!job;
    find('.hz-binding').hidden=!binding;
    const line=find('.hz-running');
    line.hidden=!job?.overlay;
    if(line.hidden)line.replaceChildren();
  }
  function choose(option){
    if(binding||job)return;
    polygon=[];selectedVertex=-1;
    trackerMessage.textContent='';
    active=option;mode=track()?'select':'draw';
    recovery=corrections.get(reviewKey())||null;
    lockTools();
    listChoices();renderGeometry();
    find('.hz-detail').hidden=!active;
    find('.hz-locate').disabled=!active;
    if(!active)return;
    find('.hz-label').value=active.label;
    find('.hz-action-key').innerHTML=actionOptions(draft,active);
    find('.hz-target').innerHTML=options(p.nodes.map(n=>[n.id,(n.chapter===chapter?'':'['+chapterTitle(n.chapter)+'] ')+
      (n.title||'未命名')]),active.target,'未连线 · 选择目标');
    renderRules();
  }
  find('.hz-apply').onclick=()=>apply(false);
  find('.hz-locate').onclick=()=>apply(true);
  function addTarget(draw){
    if(job||gesture||drawing()||binding)return;
    media?.pause?.();
    const next=M.exit('option','',(draw?'目标 ':'探索项 ')+(choices.length+1));
    choices.push(next);draft.push(next);choose(next);
    if(draw){
      plane.focus({preventScroll:true});frame.scrollIntoView({block:'nearest'});
      find('.hz-guide').textContent='请为目标 '+number(next)+' 单独框选一个清晰可见的对象，然后设置跳转出口。';
      targetList.scrollTop=targetList.scrollHeight;
    }else find('.hz-label').select();
  }
  find('.hz-add').onclick=()=>addTarget(false);
  find('.hz-new-target').onclick=()=>addTarget(true);
  drop.onchange=()=>choose(byId(choices,drop.value));
  find('.hz-label').oninput=e=>{active.label=e.target.value;listChoices()};
  find('.hz-action-key').onchange=e=>{
    if(!active)return;
    const changed=setActionKey(draft,active,e.target.value);
    find('.hz-action-key').innerHTML=actionOptions(draft,active);
    listChoices();renderGeometry();
    if(!changed)hint.textContent='按键已被其他选项使用。';
  };
  find('.hz-target').onchange=e=>active.target=e.target.value;
  function allowRemove(area){
    return !area?.anchors?.length||confirm('移除此段也会删除全部身份锁定和关联记录，确认继续吗？');
  }
  find('.hz-clear').onclick=()=>{if(allowRemove(track())){write(null);choose(active)}};
  find('.hz-orphan').onclick=event=>{
    const b=event.target.closest('[data-orphan]');
    if(!b)return;
    const i=Number(b.dataset.orphan);
    if(allowRemove(C.hotspotFor(active,i))){write(null,i);choose(active)}
  };
  find('.hz-clearall').onclick=()=>{
    if(!confirm('移除此选项的全部热区、关键帧和身份锁定？选项会保留为普通列表按钮。'))return;
    for(const visual of visuals){
      reviews.delete(active.id+':'+visual.index);saveCorrection(null,active,visual.index);
    }
    delete active.hotspot;delete active.hotspots;choose(active);
  };
  find('.hz-copy').onclick=()=>{
    media?.pause?.();
    const r=at(),idx=Number(dest.value);
    if(!dest.value||!visuals.some(v=>v.index===idx&&v!==visual)){message.textContent='请先选择目标段。';return}
    if(!r)return;
    if(C.hotspotFor(active,idx)?.anchors?.length){message.textContent='目标片段存在身份锁定，请先解除锁定。';return}
    if(C.hotspotFor(active,idx)&&!confirm('将当前形状复制为静态热区，覆盖目标段已有的位置、时段和关键帧？'))return;
    write(staticTrack(idx,r,contour()),idx);listChoices();renderGeometry();
    message.textContent='已将当前位置作为静态热区复制到第 '+(idx+1)+' 段。';
  };
  function changeMode(tool){
    if(job||binding||gesture||!active)return;
    if(tool==='polygon'&&track()?.anchors?.length){warnIdentity('请先解除本段身份锁定再重画轮廓。');return}
    media?.pause?.();polygon=[];selectedVertex=-1;
    mode=tool;lockTools();renderGeometry();plane.focus({preventScroll:true});
  }
  for(const tool of ['select','draw','polygon','vertices'])find('.hz-'+tool).onclick=()=>changeMode(tool);
  const cancelPoly=()=>changeMode(track()?'select':'draw');
  const takeBack=()=>{polygon.pop();renderGeometry()};
  function finishPoly(){
    if(!drawing())return;
    const box=hotGeometry.bounds(polygon);
    if(!box||!C.validPolygon(box.points)){
      find('.hz-guide').textContent='轮廓需要 3–64 个不重复、不交叉的顶点，且不能退化为直线。请撤回后重试。';
      return;
    }
    if(!replaceTopology())return;
    setRect({...box,rotation:0},false,clock(),box.points,'replace');
    listChoices();changeMode('vertices');
  }
  find('.hz-finish').onclick=finishPoly;
  find('.hz-abortpoly').onclick=cancelPoly;
  find('.hz-takeback').onclick=takeBack;
  find('.hz-unpoly').onclick=()=>{
    const area=track();if(!area?.points||!replaceTopology())return;
    const next={...area,keys:area.keys.map(withoutPoints)};delete next.points;write(next);
    listChoices();changeMode('select');
  };
  function setPoints(points,replace=false){
    if(!C.validPolygon(points)){
      message.textContent='此动作会使边缘相交、顶点重叠或面积为零，已保留原轮廓。';
      renderGeometry();return false;
    }
    if(replace&&!replaceTopology())return false;
    if(!setRect(at(),false,clock(),points,replace?'replace':'vertex'))return false;
    listChoices();renderGeometry();return true;
  }
  function eraseVertex(){
    const points=contour();
    if(selectedVertex<0||!points||points.length<=3)return;
    if(setPoints(points.filter((_,i)=>i!==selectedVertex),true)){
      selectedVertex=-1;renderGeometry();
    }
  }
  find('.hz-erasepoint').onclick=eraseVertex;
  function setAngle(v){
    if(!track()||job||drawing())return;
    media?.pause?.();
    if(Number.isFinite(v)&&Math.abs(v)<=360000){
      setRect({...at(),rotation:v});listChoices();
    }else message.textContent='请输入 -360000 至 360000 之间的角度。';
    angle.value=String(at().rotation||0);renderGeometry();
  }
  angle.onfocus=()=>media?.pause?.();
  angle.onchange=()=>setAngle(angle.valueAsNumber);
  find('.hz-flat').onclick=()=>setAngle(0);
  for(const input of coords){
    input.onfocus=()=>media?.pause?.();
    input.onchange=()=>{
      const r=at();if(!r)return;
      const next=hotGeometry.percentage(r,input.dataset.pct,input.valueAsNumber);
      input.value=String(Number((next[input.dataset.pct]*100).toFixed(4)));
      if(next===r)return;
      setRect(next);listChoices();renderGeometry();
    };
  }
  function changeSpan(s,f){
    const area=track();
    if(!area||!isVideo())return;
    media?.pause?.();
    const length=duration();
    if(!Number.isFinite(s)||s<0||(length&&s>=length)||
        (f!==null&&(!Number.isFinite(f)||f<=s||(length&&f>length)))){
      updateTimeline();message.textContent='起点须在片内，终点须晚于起点且不超过片长。留空表示到片尾。';return;
    }
    write({...area,start:s,end:f});listChoices();renderGeometry();
  }
  start.onchange=end.onchange=()=>changeSpan(start.value===''?NaN:Number(start.value),end.value===''?null:Number(end.value));
  find('.hz-markin').onclick=()=>changeSpan(seconds(clock()),track().end);
  find('.hz-markout').onclick=()=>changeSpan(track().start,Math.min(duration()||Infinity,seconds(clock())));
  find('.hz-fullspan').onclick=()=>changeSpan(0,null);
  keyButton.onclick=()=>{
    if(!track()||!isVideo()||!ready)return;
    media.pause();setRect(at(),true);listChoices();renderGeometry();
  };
  function removeKey(i){
    media?.pause?.();
    const area=track();
    if(!area?.keys[i]||lockedAt(area.keys[i].time))return;
    const keys=area.keys.filter((_,j)=>j!==i);
    const frozen=!keys.length?{...at(),...(area.points?{points:contour()}:{})}:{};
    write({...area,...frozen,keys});
    listChoices();renderGeometry();
  }
  unkey.onclick=()=>removeKey(keyAt(track()?.keys||[],clock()));

  function positionVideo(time){
    if(!isVideo()||!media||!ready)return;
    media.pause();media.currentTime=Math.max(0,Math.min(duration(),time));
    seek.value=clock();position.value=clock().toFixed(3);
    renderGeometry();
  }
  function anchorReady(){
    if(!isVideo()||!media||!ready||!track()||job||binding||gesture||drawing())return false;
    media.pause();return true;
  }
  function unlock(index){
    const area=track();if(!anchorReady()||!area.anchors?.[index])return;
    const next={...area,anchors:area.anchors.filter((_,i)=>i!==index)};
    if(!next.anchors.length)delete next.anchors;
    write(next);listChoices();renderGeometry();
    identityState.textContent='已解除该帧锁定，现有轨迹和生效时间保持不变。';
  }
  find('.hz-lock').onclick=()=>{
    if(!anchorReady())return;
    const area=track(),t=clock(),anchor=identityAt(t);
    if(anchor){unlock(area.anchors.indexOf(anchor));return}
    if(!C.hotspotActive(area,t)){
      warnIdentity('请在生效且目标清晰可见的帧锁定。停用区间内可使用重新关联。');return;
    }
    try{
      write(anchorHotspot(area,hotspotPose(area,t),'lock'));listChoices();renderGeometry();
      identityState.textContent='已锁定目标 '+number(active)+' 在 '+t.toFixed(3)+' 秒的位置、角度和形状。';
    }catch(error){warnIdentity(error.message)}
  };
  anchorList.onclick=event=>{
    const button=event.target.closest('[data-reference],[data-unlock]');
    if(!button||!anchorReady())return;
    if(button.dataset.unlock!==undefined){unlock(Number(button.dataset.unlock));return}
    const a=track().anchors?.[Number(button.dataset.reference)];
    if(a){positionVideo(a.time);frame.scrollIntoView({block:'nearest'})}
  };
  function resetBinding(){
    binding=null;mode='select';selectedVertex=-1;lockTools();renderGeometry();
  }
  function queueRepair(option,time){
    saveCorrection({kind:'recovered',time,from:time,corrected:true},option);
    trackerStart.value=String(time);
    if(trackerEnd.value&&Number(trackerEnd.value)<=time)trackerEnd.value='';
  }
  find('.hz-relink').onclick=()=>{
    if(!anchorReady()||lockedAt())return;
    const area=track(),time=clock();
    if(time<area.start||(area.end!==null&&time>=area.end)){
      warnIdentity('该帧超出选项的生效时段，请先调整开始或结束时间。');return;
    }
    binding={time,pose:hotspotPose(area,time),option:active,changed:false};
    mode='draw';selectedVertex=-1;
    find('.hz-binding strong').textContent='确认目标 '+number(active)+' · '+time.toFixed(3)+' 秒';
    lockTools();renderGeometry();plane.focus({preventScroll:true});frame.scrollIntoView({block:'nearest'});
  };
  find('.hz-bind-draw').onclick=()=>{if(binding&&!gesture){mode='draw';renderGeometry()}};
  find('.hz-bind-adjust').onclick=()=>{if(binding&&!gesture){mode='select';renderGeometry()}};
  find('.hz-bind-cancel').onclick=()=>{
    if(!binding)return;cancelGesture();resetBinding();
    identityState.textContent='关联已取消，未修改原轨迹。';
  };
  find('.hz-bind-confirm').onclick=()=>{
    if(!binding||gesture||active!==binding.option||job)return;
    if(!binding.changed&&!confirm('采用当前框作为此目标的新身份参考，确认继续吗？'))return;
    try{
      const next=anchorHotspot(track(),binding.pose,'relink',duration());
      queueRepair(active,binding.time);
      write(next);resetBinding();listChoices();renderGeometry();
      identityState.textContent='已锁定当前帧。原停用区间的剩余部分暂时保持新位置，请继续重算运动。';
      trackerMessage.textContent='从 '+clock().toFixed(3)+' 秒重新关联到目标 '+number(active)+'，可继续跟踪此项。';
    }catch(error){warnIdentity(error.message)}
  };
  find('.hz-swap').onclick=()=>{
    if(!anchorReady())return;
    const other=byId(choices,swapId.value),time=clock();
    if(!other||other===active||!track(other)){warnIdentity('请先选择另一目标。');return}
    try{
      const pair=exchangeHotspotTails(track(),track(other),time);
      const names=number(active)+' 与 '+number(other);
      if(!confirm('从 '+time.toFixed(3)+' 秒起交换目标 '+names+' 的轨迹、停用区间和复核记录，并锁定两个新位置？出口规则、跳转和生效起止时间保持不变。'))return;
      for(const [index,option] of [active,other].entries()){
        const area=pair[index];
        write(area,visual.index,option);
        reviews.set(reviewKey(visual.index,option),area.review||[]);
        queueRepair(option,time);
      }
      listChoices();renderGeometry();
      identityState.textContent='已交换目标 '+names+' 的后续轨迹，交换点均已锁定。';
    }catch(error){warnIdentity(error.message)}
  };
  function stopTracking(restore=true){
    if(!job)return;
    const pending=job;job=null;
    pending.controller.abort();
    lockTools();updateTimeline();
    if(restore){
      positionVideo(pending.start);
      trackerMessage.textContent='已取消，未写入本次跟踪的关键帧。';
    }
  }
  const scoreText=c=>Number.isFinite(c)?' · 匹配 '+Math.round(c*100)+'%':'';
  const issueNames={weak:'弱匹配',lost:'目标丢失',recovered:'重新识别',conflict:'身份冲突',error:'出错'};
  let displayedReview=null;
  function collectReview(result,from,to,option){
    const k=reviewKey(visual.index,option);
    const events=(reviews.get(k)||[]).filter(item=>item.time<from||item.time>to);
    const losses=new Set((result.gaps||[]).map(g=>g.start));
    if(result.lost)losses.add(result.lost.time);
    const notes=new Map();
    const add=(item,kind)=>{
      if(!item||!Number.isFinite(item.time)||item.time<from||item.time>to)return;
      const old=notes.get(item.time);
      const reason=item.reason||old?.reason||'';
      notes.set(item.time,{time:item.time,kind,confidence:item.confidence??old?.confidence,
        reason:item.kind==='conflict'?'身份冲突 · '+reason:reason});
    };
    for(const note of result.warnings||[])add(note,losses.has(note.time)?'lost':'weak');
    for(const time of losses)if(!notes.has(time))add({time},'lost');
    if(result.lost)add(result.lost,'lost');
    for(const found of result.recovered||[])add(found,'recovered');
    events.push(...notes.values());
    return events.sort((a,b)=>a.time-b.time);
  }
  function prepareResult(option,area,result,from,to){
    const next=mergeHotspotTracking(area,from,to,result,duration());
    const items=collectReview(result,from,to,option);
    if(items.length)next.review=items;else delete next.review;
    if(!C.validHotspotTrack(next))throw Error('轨迹或复核标记无效');
    return {next,items,option,result};
  }
  function acceptResult({option,next,items,result}){
    write(next,visual.index,option);
    reviews.set(reviewKey(visual.index,option),items);
    const loss=result.lost;
    saveCorrection(loss?{time:loss.time,kind:'lost',corrected:false}:null,option);
  }
  function renderReview(){
    const items=reviews.get(reviewKey());
    find('.hz-review').hidden=!items?.length;
    if(items===displayedReview)return;
    displayedReview=items;
    reviewList.innerHTML=(items||[]).map((item,i)=>{
      const text=item.time.toFixed(3)+' 秒 · '+issueNames[item.kind]+scoreText(item.confidence);
      return `<button type="button" data-review="${i}" data-kind="${item.kind}">
        <span>${h(text)}</span>${item.reason?'<small>'+h(item.reason)+'</small>':''}</button>`;
    }).join('');
    reviewList.scrollTop=0;
  }
  find('.hz-review-clear').onclick=()=>{
    if(!track()||job||gesture)return;
    const changed={...track()}; delete changed.review;
    reviews.delete(reviewKey());saveCorrection(null);
    write(changed);listChoices();
    trackerMessage.textContent='已清除本段复核记录，停用区间和轨迹保持不变。';
  };
  function openReview(item){
    if(!item||job||gesture||drawing()||!isVideo()||!ready)return;
    saveCorrection({...item,corrected:false});
    changeMode('select');positionVideo(item.time);updateTimeline();
    frame.scrollIntoView({block:'nearest'});
    trackerMessage.textContent='目标 '+number(active)+' · '+issueNames[item.kind]+' · '+item.time.toFixed(3)+' 秒'+scoreText(item.confidence)+
      '。'+(item.reason?item.reason+'。':'')+'调整位置、尺寸、角度或顶点后可继续跟踪。';
  }
  reviewList.onclick=event=>{
    const item=reviews.get(reviewKey())?.[event.target.closest('[data-review]')?.dataset.review];
    openReview(item);
  };
  function showRange(){
    const custom=!!(trackerStart.value||trackerEnd.value);
    find('.hz-follow').textContent=(custom?'单独重算':'单独跟踪')+(active?' '+number(active):'');
    runGroup.textContent=custom?'协同重算':'协同跟踪';
    find('.hz-range-tip').textContent=custom?'只替换选定范围内的轨迹，保留身份帧和范围外的运动。':
      '留空时从当前帧跟踪到片尾。可定位到两个时刻，再分别标记起点、终点。';
  }
  trackerStart.oninput=trackerEnd.oninput=showRange;
  function markRange(field){
    if(job||gesture||drawing()||binding||!ready)return;
    media.pause();field.value=String(clock());showRange();
  }
  find('.hz-from-here').onclick=()=>markRange(trackerStart);
  find('.hz-until-here').onclick=()=>markRange(trackerEnd);
  find('.hz-range-reset').onclick=()=>{trackerStart.value='';trackerEnd.value='';showRange()};
  function readRange(origin,resume=false){
    const from=resume||!trackerStart.value?origin:Number(trackerStart.value);
    const fps=Number(trackRate.value||6);
    const to=trackerEnd.value?Number(trackerEnd.value):duration();
    if(!(duration()>0&&Number.isFinite(from)&&from>=0&&Number.isFinite(to)&&to>from&&to<=duration())){
      trackerMessage.textContent='起点不能小于零，终点需晚于起点并且不超过片长。';return;
    }
    if(!Number.isInteger(fps)||fps<1||fps>12||Math.ceil((to-from)*fps-1e-9)>3600){
      trackerMessage.textContent='每秒采样 1 至 12 次，每次跟踪最多 3600 个间隔。请降低采样或缩短区间。';return;
    }
    return {from,to,fps};
  }
  function seedFor(option,area,time){
    if(!area||time<area.start||area.end!==null&&time>=area.end){
      trackerMessage.textContent='目标 '+number(option)+' 在起始帧未生效，请选择生效时段内的起点。';return null;
    }
    const anchors=area.anchors||[],known=anchors.find(a=>Math.abs(a.time-time)<1e-7);
    const seedMissing=!known&&!C.hotspotActive(area,time);
    if(seedMissing&&(!advanced.checked||!anchors.length)){
      trackerMessage.textContent='目标 '+number(option)+' 在起点处停用。请选择可见帧、手动重新关联，或锁定一个可见参考帧并启用增强跟踪。';return null;
    }
    const pose=known||hotspotPose(area,time);
    return {id:option.id,rect:{rotation:0,...rect(pose)},seedMissing,anchors:structuredClone(anchors),
      points:structuredClone(pose.points||C.hotspotPoints(area,time))};
  }
  function reservePeers(option){
    // Reopened projects initialize checkboxes from this clip's authored tracks.
    // An unchecked peer is deliberately not part of a repair constraint.
    const ids=batchSelection().checked;
    return choices.filter(e=>e.id!==option.id&&ids.has(e.id)&&track(e))
      .map(e=>({id:e.id,track:structuredClone(track(e))}));
  }
  async function follow(resume=false){
    let area=track();
    if(job||binding||gesture||drawing()||!area||!isVideo()||!media||!ready)return;
    if(!globalThis.FilmTracker?.follow){
      trackerMessage.textContent='此工作台未载入本地跟踪器，请使用手动关键帧。';return;
    }
    if(resume&&!recovery?.corrected)return;
    media.pause();
    const range=readRange(resume?recovery.from:clock(),resume);if(!range)return;
    const {from,to,fps}=range;
    if(resume&&area.gaps?.some(g=>g.start<=from&&from<g.end)&&!identityAt(from,area)){
      if(!confirm('当前修正帧位于停用区间。确认将修正后的位置作为身份关联帧，并从此处继续跟踪？'))return;
      // The subsequent range merge alone decides which inactive samples to
      // replace. A partial continuation must not reactivate the entire tail.
      try{area=anchorHotspot(area,hotspotPose(area,from),'relink',duration(),false)}
      catch(error){warnIdentity(error.message);return}
    }
    const seed=seedFor(active,area,from);if(!seed)return;
    const video=media,source=active,controller=new AbortController();
    const prior=JSON.stringify(source);
    const pending={controller,start:from};
    const currentJob=()=>job===pending&&active===source&&media===video&&current()===node&&dialog.open;
    job=pending;mode='select';selectedVertex=-1;
    lockTools();progress.value=0;
    trackerMessage.textContent='正在本机读取视频并匹配目标…';
    let target=from,minConfidence=1,weakTime=from;
    try{
      const enhanced=advanced.checked||!!seed.anchors.length,auto=advanced.checked&&reidentify.checked;
      const result=await globalThis.FilmTracker.follow({
        video,start:from,end:to,fps,signal:controller.signal,...seed,
        reserved:(resume||seed.anchors.length||trackerStart.value||trackerEnd.value)&&enhanced?reservePeers(source):[],
        advanced:enhanced,reidentify:auto,
        onProgress:({time,progress:fraction,rect:r,confidence,points,state='tracking'})=>{
          if(!currentJob())return;
          if(!['lost','conflict','error'].includes(state)&&confidence<minConfidence){minConfidence=confidence;weakTime=time}
          progress.value=fraction;
          seek.value=time;position.value=time.toFixed(3);
          trackerMessage.dataset.state=state;
          const status=state==='lost'&&auto?'目标丢失，正在搜索':issueNames[state]||'正在跟踪';
          trackerMessage.textContent=status+' · '+Math.round(100*fraction)+'% · '+time.toFixed(3)+' 秒'+scoreText(confidence);
          const rotation=r.rotation??C.hotspotRect(area,time).rotation;
          renderGeometry({...r,...(rotation!==undefined?{rotation}:{})},points||contour(active,time),state);
        }
      });
      if(!currentJob())return;
      if((result.id!==undefined&&result.id!==source.id)||prior!==JSON.stringify(source)||JSON.stringify(node.exits)!==baseline)
        throw Error('目标或原节点已改变，本次结果未写入。');
      acceptResult(prepareResult(source,area,result,from,to));
      const loss=result.lost;
      target=loss?loss.time:to;
      const count=result.recovered?.length||0;
      const foundText=count?'重识别成功 '+count+' 次，丢失区间已停用。':'';
      trackerMessage.dataset.state=loss?'lost':'done';
      if(loss){
        trackerMessage.textContent=foundText+'在 '+loss.time.toFixed(3)+' 秒丢失目标'+scoreText(loss.confidence)+'。'+
          loss.reason+'。从 '+result.lastTime.toFixed(3)+' 秒起，外框保持最后可靠位置至 '+to.toFixed(3)+
          ' 秒。'+(loss.time<to?'丢失区间已停用。':'')+'可在此帧或拖到目标重现时重新框选、拖动修正，再继续跟踪。';
      }else{
        trackerMessage.textContent='已跟踪至 '+to.toFixed(3)+' 秒，共 '+result.keys.length+' 个采样点。'+foundText+'最低匹配 '+
          Math.round(minConfidence*100)+'%（'+weakTime.toFixed(3)+' 秒），请复核轨迹。';
      }
    }catch(error){
      if(currentJob())trackerMessage.textContent=error.name==='AbortError'?'已取消，本次结果未写入。':
        '跟踪未完成。'+(error.message||'检查视频编码和选框后重试。');
    }finally{
      if(job===pending){
        const valid=currentJob();
        job=null;lockTools();
        if(valid){listChoices();positionVideo(target)}
      }
    }
  }
  // A batch uses one shared video clock and one identity assignment per sample.
  // Keep previews and candidate results separate from the editable exits until
  // the whole request settles. Never pair rows by their arrival order.
  async function followGroup(){
    if(job||binding||gesture||drawing()||!isVideo()||!ready||!media)return;
    const group=batchSelection(),selected=choices.filter(e=>group.checked.has(e.id));
    if(!advanced.checked||selected.length<2||selected.length>8){
      trackerMessage.textContent='请开启增强跟踪并勾选 2 至 8 个目标。';return;
    }
    if(!globalThis.FilmTracker?.followMany){
      trackerMessage.textContent='多目标跟踪器未载入，可先使用单独跟踪。';return;
    }
    media.pause();
    const range=readRange(clock());if(!range)return;
    const {from,to,fps}=range,targets=[],sources=new Map();
    for(const option of selected){
      const area=track(option),seed=seedFor(option,area,from);
      if(!seed)return;
      if(!seed.seedMissing&&targets.some(t=>!t.seedMissing&&['x','y','w','h'].every(k=>Math.abs(seed.rect[k]-t.rect[k])<1e-6))){
        trackerMessage.textContent='目标 '+number(option)+' 与其他选框完全重合，请在分开时分别框选。';return;
      }
      const id=option.id;
      sources.set(id,{option,area,prior:JSON.stringify(option)});
      targets.push(seed);
    }
    const video=media,clip=visual.index,controller=new AbortController();
    const pending={controller,start:from,overlay:new Map(),time:from};
    const currentJob=()=>job===pending&&media===video&&visual?.index===clip&&current()===node&&dialog.open;
    job=pending;mode='select';selectedVertex=-1;
    lockTools();progress.value=0;
    trackerMessage.dataset.state='tracking';
    trackerMessage.textContent='正在为 '+targets.length+' 个目标建立独立参考…';
    let target=from;
    try{
      const response=await globalThis.FilmTracker.followMany({
        video,start:from,end:to,fps,targets,reidentify:reidentify.checked,signal:controller.signal,
        onProgress:({time,progress:fraction,targets:reports})=>{
          if(!currentJob())return;
          const overlay=new Map();
          for(const r of reports||[]){
            const entry=sources.get(r.id);
            if(!entry||overlay.has(r.id))continue;
            const frameRect=C.validHotspot(r.rect)?r.rect:C.hotspotRect(entry.area,time);
            const shape=r.points&&C.validPolygon(r.points)?r.points:C.hotspotPoints(entry.area,time);
            overlay.set(r.id,{rect:frameRect,points:shape,confidence:r.confidence,state:r.state,note:r.error});
          }
          pending.time=time;pending.overlay=overlay;
          progress.value=fraction;seek.value=time;position.value=time.toFixed(3);
          const count=kind=>[...overlay.values()].filter(v=>v.state===kind).length;
          const changes=['lost','conflict','weak','recovered','error']
            .filter(kind=>count(kind)).map(kind=>batchLabels[kind]+' '+count(kind));
          // The full selection list can scroll. During a run show every
          // selected identity here too, while the editing panel is locked.
          find('.hz-running').innerHTML=selected.map(e=>{
            const item=overlay.get(e.id),label=batchLabels[item?.state]||'等待';
            return `<span style="--identity:${color(e)}" title="${h(e.label)}"><b>${number(e)}</b>${h(label)}${Number.isFinite(item?.confidence)?' '+Math.round(item.confidence*100)+'%':''}</span>`;
          }).join('');
          trackerMessage.textContent='协同跟踪 '+Math.round(fraction*100)+'% · '+time.toFixed(3)+' 秒'+
            (changes.length?' · '+changes.join(' · '):'');
          renderTargets(overlay);renderGeometry();
        }
      });
      if(!currentJob())return;
      if(!Array.isArray(response?.results)||JSON.stringify(node.exits)!==baseline){
        throw Error('结果无效或原节点已改变，本次跟踪未写入。');
      }
      const staged=[],failed=new Map();
      for(const [id,{option,area,prior}] of sources){
        const matches=response.results.filter(item=>item?.id===id);
        try{
          if(matches.length!==1)throw Error(matches.length?'目标返回了重复结果':'没有对应的跟踪结果');
          if(JSON.stringify(option)!==prior)throw Error('跟踪期间目标已被修改');
          const result=matches[0];
          if(result.error!==undefined)throw Error(String(result.error)||'无法识别目标');
          staged.push(prepareResult(option,area,result,from,to));
        }catch(error){
          failed.set(id,{state:'error',note:(error.message||'结果无效')+'。保留原轨迹'});
        }
      }
      // Commit only validated rows. If a result is absent, malformed or
      // ambiguous, even its old review notes remain unchanged.
      let lost=0,found=0,notes=0;
      for(const item of staged){
        const {option,result,items}=item;
        acceptResult(item);
        const count=result.recovered?.length||0;
        notes+=items.length;found+=count;
        if(result.lost){
          lost++;
          group.outcomes.set(option.id,{state:'lost',note:result.lost.time.toFixed(3)+' 秒 · '+(result.lost.reason||'请复核')});
        }else{
          group.outcomes.set(option.id,{state:'done',note:result.keys.length+' 帧'+(count?' · 重识别 '+count+' 次':'')});
        }
        if(option===active)target=result.lost?.time??to;
      }
      for(const [id,error] of failed)group.outcomes.set(id,error);
      trackerMessage.dataset.state=lost||failed.size?'lost':'done';
      trackerMessage.textContent='协同跟踪结束。已写入草稿 '+staged.length+' 项，丢失 '+lost+
        ' 项，重识别 '+found+' 次。'+(failed.size?'有 '+failed.size+' 项出错，保留原轨迹。':'')+
        (notes?'点各目标旁的「复核」定位。':'请回放核对各目标。');
    }catch(error){
      if(currentJob())trackerMessage.textContent='协同跟踪未写入。'+(error.message||'请检查画面和起始选框。');
    }finally{
      if(job===pending){
        const valid=currentJob();job=null;lockTools();
        if(valid){listChoices();positionVideo(target)}
      }
    }
  }
  runGroup.onclick=followGroup;
  find('.hz-follow').onclick=()=>follow();
  find('.hz-resume').onclick=()=>follow(true);
  find('.hz-stop').onclick=()=>stopTracking();
  find('.hz-lost').onclick=()=>{if(recovery&&!job)positionVideo(recovery.time)};
  find('.hz-ungap').onclick=()=>{
    if(job||!track()?.gaps?.length||!confirm('清除本段全部停用区间？请先确认遮挡期间的热区不会误触。'))return;
    const next={...track()};delete next.gaps;write(next);
    listChoices();renderGeometry();trackerMessage.textContent='本段停用区间已清除，请复核生效时间。';
  };

  // Reuse the inspector's rule markup but keep its document-level actions
  // from writing directly to the selected node while this dialog is open.
  find('.hz-rules').onclick=event=>{
    const button=event.target.closest('[data-do]');
    if(!button)return;
    event.stopPropagation();
    const [,kind,index]=button.dataset.id.split('|');
    if(button.dataset.do==='removeRule')active[kind].splice(Number(index),1);
    else{
      const def=availableDefs()[0];
      if(!def){hint.textContent='请先在设定库中创建道具、线索、数值或变量。';return}
      const value=def.kind==='stat'?0:true;
      active[kind].push(kind==='effects'?M.effect(def.id,value):M.condition(def.id,value));
    }
    renderRules();
  };
  find('.hz-rules').onchange=event=>{
    const field=event.target,[,kind,index,key]=field.dataset.field.split('|');
    const rule=active[kind][index];
    if(key==='ref'){
      rule.ref=field.value;rule.value=byId(p.defs,rule.ref)?.kind==='stat'?0:true;
      rule.op=kind==='effects'?'set':'==';renderRules();
    }else if(key==='op')rule.op=field.value;
    else if(field.type==='number'){
      if(Number.isFinite(field.valueAsNumber))rule.value=field.valueAsNumber;
      else field.value=String(rule.value);
    }else rule.value=field.value==='true';
  };

  // Capture on the stable plane: region elements may be replaced mid-drag.
  const point=event=>hotGeometry.point(plane.getBoundingClientRect(),event.clientX,event.clientY,mode==='draw'||drawing());
  function preview(event){
    const cursor=point(event);
    if(!cursor)return null;
    const size=plane.getBoundingClientRect(),{kind,before,origin}=gesture;
    if(kind==='vertex'){
      const points=contour(active,gesture.time).slice();
      // Keep the pointer's distance from the handle centre. Merely selecting a
      // vertex (especially on a small polygon) must not alter the contour.
      if(cursor.x===origin.x&&cursor.y===origin.y)return {r:before,points,unchanged:true};
      const v=points[selectedVertex];
      const offset=hotGeometry.turn((v.x-.5)*before.w,(v.y-.5)*before.h,before.rotation||0,size);
      const destination={x:before.x+before.w/2+offset.x+cursor.x-origin.x,
        y:before.y+before.h/2+offset.y+cursor.y-origin.y};
      points[selectedVertex]=hotGeometry.vertex(before,destination,size);
      return {r:before,points};
    }
    const r=hotGeometry.adjust(kind,before,origin,cursor,size);
    if(r&&kind==='draw'&&before?.rotation!==undefined)r.rotation=before.rotation;
    return r&&{r,points:contour(active,gesture.time)};
  }
  function cancelGesture(){
    if(!gesture)return;
    const id=gesture.id;gesture=null;
    if(plane.hasPointerCapture(id))plane.releasePointerCapture(id);
    renderGeometry();
  }
  plane.onpointerdown=event=>{
    if(!active||job||gesture||event.button!==0||frame.hidden)return;
    const origin=point(event),hit=event.target.closest('[data-region]');
    if(!origin||(!hit&&(mode==='select'||mode==='vertices')))return;
    if(binding&&mode==='select'&&hit?.dataset.region!==active.id)return;
    event.preventDefault();
    media?.pause?.();plane.focus({preventScroll:true});
    if(drawing()){
      const size=plane.getBoundingClientRect(),first=polygon[0];
      const distance=p=>Math.hypot((p.x-origin.x)*size.width,(p.y-origin.y)*size.height);
      if(polygon.length>=3&&distance(first)<8){finishPoly();return}
      if(polygon.length<64&&!polygon.some(p=>distance(p)<1))polygon.push(origin);
      renderGeometry();return;
    }
    let kind='draw';
    if(mode==='vertices'&&event.target.dataset.vertex!==undefined){
      selectedVertex=Number(event.target.dataset.vertex);kind='vertex';
    }else if(mode==='select'||mode==='vertices'){
      kind=event.target.dataset.handle||'move';
      if(active.id!==hit.dataset.region)choose(byId(choices,hit.dataset.region));
      selectedVertex=-1;
    }
    if(lockedAt())return;
    gesture={id:event.pointerId,kind,origin,before:at(),time:clock(),exit:active};
    plane.setPointerCapture(event.pointerId);
  };
  plane.onpointermove=event=>{
    if(!gesture||event.pointerId!==gesture.id)return;
    const next=preview(event);
    renderGeometry(next?.r||gesture.before,next?.points);
  };
  plane.onpointerup=event=>{
    if(!gesture||event.pointerId!==gesture.id)return;
    const next=preview(event),drag=gesture;gesture=null;
    if(next&&drag.exit===active){
      if(drag.kind==='vertex'){
        if(next.unchanged)renderGeometry();
        else setPoints(next.points);
        return;
      }
      if(next.r!==drag.before&&C.validHotspot(next.r)){
        setRect(next.r,false,drag.time,next.points);mode='select';
      }
    }
    listChoices();renderGeometry();
  };
  plane.onpointercancel=plane.onlostpointercapture=event=>{if(event.pointerId===gesture?.id)cancelGesture()};
  plane.onkeydown=event=>{
    if(gesture||job)return;
    if(drawing()){
      if(event.key==='Enter'){event.preventDefault();finishPoly()}
      if(['Backspace','Delete'].includes(event.key)){event.preventDefault();takeBack()}
      return;
    }
    if(!C.validHotspot(at())||lockedAt())return;
    if(selectedVertex>=0&&['Backspace','Delete'].includes(event.key)){
      event.preventDefault();eraseVertex();return;
    }
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!direction)return;
    event.preventDefault();media?.pause?.();
    const step=event.shiftKey ? .01 : .001;
    const delta={x:direction[0]*step,y:direction[1]*step};
    if(selectedVertex>=0&&mode==='vertices'){
      const points=contour().slice(),p=points[selectedVertex],r=at();
      const offset=hotGeometry.turn(delta.x,delta.y,-(r.rotation||0),plane.getBoundingClientRect());
      points[selectedVertex]={x:Math.min(1,Math.max(0,p.x+offset.x/r.w)),y:Math.min(1,Math.max(0,p.y+offset.y/r.h))};
      setPoints(points);return;
    }
    setRect(hotGeometry.adjust('move',at(),{x:0,y:0},delta));
    listChoices();renderGeometry();
  };

  function layout(){
    if(!media||!ready)return;
    const box=hotGeometry.contain(stage.clientWidth,stage.clientHeight,
      media.videoWidth||media.naturalWidth,media.videoHeight||media.naturalHeight);
    if(!box)return;
    for(const [key,n] of Object.entries(box))frame.style[key]=n+'px';
    if(frame.hidden){frame.hidden=false;find('.hz-info').textContent='';renderGeometry()}
  }
  function stopMedia(){
    stopTracking(false);cancelClock();
    const old=media;media=null;ready=false;
    if(old?.tagName==='VIDEO'){old.pause();old.removeAttribute('src');old.load()}
    find('.hz-media').replaceChildren();
  }
  function loadClip(index){
    cancelGesture();stopMedia();
    visual=visuals[index];
    binding=null;trackerStart.value='';trackerEnd.value='';
    find('.hz-clip').value=String(index);
    frame.hidden=true;find('.hz-transport').hidden=true;
    choose(active);
    const info=find('.hz-info'),asset=visual?.asset;
    if(!asset){info.textContent='此节点没有可用画面。请在节点属性中绑定图片或视频，再框选热区。';return}
    info.textContent='正在载入画面…';
    const video=asset.type==='video';
    const el=document.createElement(video?'video':'img');media=el;
    el.draggable=false;
    el.onerror=()=>{
      if(el!==media)return;
      stopTracking(false);cancelClock();ready=false;cancelGesture();frame.hidden=true;find('.hz-transport').hidden=true;
      find('.hz-tracker').hidden=true;
      info.textContent='画面无法解码，请更换素材或切换预览段。';renderGeometry();
    };
    if(video){
      el.muted=true;el.playsInline=true;el.preload='auto';
      const play=find('.hz-play');
      const sync=()=>{
        if(el!==media||!ready||gesture||job)return;
        const length=duration(),t=clock();
        seek.disabled=length<=0;seek.max=length||1;seek.value=t;
        position.max=length;
        if(position!==document.activeElement)position.value=t.toFixed(3);
        find('output').textContent='/ '+length.toFixed(2)+' 秒';
        renderGeometry();
      };
      // Stay locked to the media clock. A delayed frame never advances a
      // keyframe independently of the actual video position.
      const tick=()=>{
        if(el!==media||!ready||el.paused||el.ended)return;
        sync();
        if(typeof requestAnimationFrame==='function')animation=requestAnimationFrame(tick);
      };
      const state=()=>{
        if(el!==media)return;
        cancelClock();play.textContent=el.paused?'播放':'暂停';
        if(el.paused)sync();else tick();
      };
      el.onloadedmetadata=()=>{
        if(el!==media)return;
        if(!el.videoWidth||!el.videoHeight){el.onerror();return}
        ready=true;find('.hz-transport').hidden=false;updateTimeline();state();sync();layout();
      };
      el.ondurationchange=()=>{if(el===media&&ready){updateTimeline();sync()}};
      el.ontimeupdate=el.onseeked=sync;
      el.onplay=el.onpause=el.onended=state;
      el.onresize=()=>{if(el===media)layout()};
      play.onclick=()=>{if(el.paused)el.play().catch(()=>{if(el===media)hint.textContent='视频未能播放，请检查素材。'});else el.pause()};
      const go=time=>{
        if(el!==media||!ready||!Number.isFinite(time))return;
        el.pause();el.currentTime=Math.min(duration()||Infinity,Math.max(0,time));sync();
      };
      seek.oninput=()=>go(Number(seek.value));
      position.onfocus=()=>el.pause();
      position.onchange=()=>{go(position.valueAsNumber);position.value=clock().toFixed(3)};
      strip.onclick=event=>{
        const del=event.target.closest('[data-unkey]')?.dataset.unkey;
        if(del!==undefined)return removeKey(Number(del));
        const b=event.target.closest('[data-key]');
        if(b)go(track()?.keys[Number(b.dataset.key)]?.time);
      };
    }else{
      el.alt=asset.name;
      el.onload=()=>{
        if(el!==media)return;
        if(!el.naturalWidth||!el.naturalHeight){el.onerror();return}
        ready=true;layout();
      };
    }
    find('.hz-media').append(el);el.src=assetURL(asset);
  }
  function cancelClock(){
    if(animation)cancelAnimationFrame(animation);
    animation=0;
  }
  const watch=new ResizeObserver(layout);
  watch.observe(stage);
  function cancel(event){
    if(job){event.preventDefault();stopTracking()}
    else if(drawing()){event.preventDefault();cancelPoly()}
    else if(gesture){event.preventDefault();cancelGesture()}
    else if(binding){event.preventDefault();resetBinding()}
  }
  function dispose(){
    if(root.isConnected&&dialog.open)return;
    watch.disconnect();stopMedia();
    dialog.removeEventListener('cancel',cancel);dialog.removeEventListener('close',dispose);
  }
  dialog.addEventListener('cancel',cancel);
  dialog.addEventListener('close',dispose);
  find('.hz-clip').onchange=e=>loadClip(Number(e.target.value));
  loadClip(Math.max(0,visuals.indexOf(visual)));
}

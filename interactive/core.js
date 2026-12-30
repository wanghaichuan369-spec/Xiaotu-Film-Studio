// Shared by the editor, its preview and the exported, standalone film.
// Data is JSON. Rules are typed instructions and are never evaluated as JS.
(() => {
  'use strict';

  if(!globalThis.FilmCaptions&&typeof module==='object'&&typeof require==='function')require('./captions.js');
  if(!globalThis.FilmCombat&&typeof module==='object'&&typeof require==='function')require('./combat.js');
  const keyAllowed=(node,e)=>e.kind==='option'&&['choice','explore'].includes(node.type)||
    e.kind==='next'&&['story','dialogue','chapter'].includes(node.type);
  const arrowKeys=Object.freeze({ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→'});
  const actionKeys=Object.freeze(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ')]);
  const validActionKey=(k,allowSpace=false)=>typeof k==='string'&&(/^[A-Z]$/.test(k)||Object.hasOwn(arrowKeys,k)||(allowSpace&&k==='Space'));
  const keyLabel=k=>k==='Space'?'空格':arrowKeys[k]||k||'';
  const actionIcons=Object.freeze({
    up:'向上',down:'向下',left:'向左',right:'向右',
    attack:'攻击',guard:'格挡',burst:'重击',dodge:'闪避',
    escape:'逃跑',search:'调查',talk:'交谈',use:'互动'
  });
  const actionPaths=Object.freeze({
    up:'M12 19V5m-6 6 6-6 6 6',
    down:'M12 5v14m-6-6 6 6 6-6',
    left:'M19 12H5m6-6-6 6 6 6',
    right:'M5 12h14m-6-6 6 6-6 6',
    attack:'M14.5 4.5 19.5 9.5 9 20H4v-5zM13 6l5 5M4 20l4-4',
    guard:'M12 3 5 6v5.5c0 4.6 3 8.4 7 9.5 4-1.1 7-4.9 7-9.5V6z',
    burst:'M13 2 4.5 13.5H11L9.5 22 19.5 10.5H13z',
    dodge:'M4 15c3-5 8-7 15-6m-4-4 4 4-4 4M3 19h9',
    escape:'M14 4h5v16h-5M3 12h11m-4-4 4 4-4 4',
    search:'M16.5 10.5a6 6 0 1 1-12 0 6 6 0 1 1 12 0zm-1.5 4.5 5 5',
    talk:'M20 11.5c0 4.4-3.8 7.5-8.5 7.5-1.4 0-2.8-.3-4-.9L3 19.5l1.2-3.7C3.4 14.6 3 13.1 3 11.5 3 7.1 6.8 4 11.5 4S20 7.1 20 11.5z',
    use:'M12 3v5m0 8v5M3 12h5m8 0h5m-9-3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z'
  });
  const validActionIcon=v=>typeof v==='string'&&v.length>0&&(Object.hasOwn(actionIcons,v)||([...v].length<=4&&!/[\r\n\t<>]/.test(v)));
  const validQTE = q=>isObject(q)&&Number.isInteger(q.hits)&&q.hits>=1&&q.hits<=30&&
    Number.isInteger(q.mistakes)&&q.mistakes>=0&&q.mistakes<=30;
  const nodeTypes = ['story', 'dialogue', 'choice', 'condition', 'explore', 'qte', 'jump', 'chapter', 'ending'];
  const stateKinds = ['item', 'clue', 'variable', 'stat'];
  const defKinds = ['character', 'scene', ...stateKinds];
  const comparisons = {
    '==': (a, b) => a === b, '!=': (a, b) => a !== b,
    '<': (a, b) => a < b, '>': (a, b) => a > b,
    '<=': (a, b) => a <= b, '>=': (a, b) => a >= b,
  };
  const exitNames = {
    next: '继续', option: '选项', timeout: '超时', yes: '成立', no: '不成立',
    success: '成功', failure: '失败',
  };
  const AUTO_LIMIT = 1000;
  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const rows = v => Array.isArray(v) ? v.filter(isObject) : [];
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(id) && !(id in Object.prototype);
  const nonempty = s => typeof s === 'string' && s.trim().length > 0;
  const validValue = (kind, value) => kind === 'stat' ? Number.isFinite(value) : typeof value === 'boolean';
  const automatic = n => n?.type === 'condition' || n?.type === 'jump';
  // Keep the original asset field as clip 1. An absent sequence is the
  // pre-hotspot format. Do not de-duplicate intentionally repeated clips.
  function targetColor(id,options=[]) {
    const palette=['#76f3cd','#ffc26d','#92baff','#ff8e96','#cfa1ff','#c1ed76','#6ae0fa','#ff99d6'];
    const named={red:'#ff8e82',blue:'#70e4ff',gold:'#ffdb76'};
    const used=new Set(),byId=new Map();
    const ids=[...new Set([...options.map(o=>o.id),id])].sort();
    for(const key of ids){
      if(Object.hasOwn(named,key)){byId.set(key,named[key]);continue}
      let hash=0;
      for(const c of String(key))hash=(31*hash+c.codePointAt(0))>>>0;
      let pos=hash%palette.length;
      for(let i=0;i<palette.length&&used.has(pos);i++)pos=(pos+1)%palette.length;
      used.add(pos);byId.set(key,palette[pos]);
    }
    return byId.get(id);
  }
  function validVAD(v){
    return isObject(v)&&v.version===1&&Number.isFinite(v.duration)&&v.duration>0&&Array.isArray(v.intervals)&&
      v.intervals.every((s,i)=>isObject(s)&&Number.isFinite(s.start)&&Number.isFinite(s.end)&&
        s.start>=0&&s.end>s.start&&s.end<=v.duration+.001&&(!i||s.start>=v.intervals[i-1].end));
  }
  const validVideoCut=c=>isObject(c)&&Number.isSafeInteger(c.clip)&&c.clip>=0&&Number.isFinite(c.start)&&c.start>=0&&
    (c.end===null||Number.isFinite(c.end)&&c.end>c.start);
  function mediaIds(node) {
    const ids = node?.asset ? [node.asset] : [];
    return Array.isArray(node?.sequence) ? ids.concat(node.sequence) : ids;
  }
  const cross = (a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  function onLine(a,b,p) {
    return Math.abs(cross(a,b,p))<1e-10 &&
      p.x>=Math.min(a.x,b.x)-1e-10 && p.x<=Math.max(a.x,b.x)+1e-10 &&
      p.y>=Math.min(a.y,b.y)-1e-10 && p.y<=Math.max(a.y,b.y)+1e-10;
  }
  function validPolygon(points) {
    if (!Array.isArray(points)||points.length<3||points.length>64||
        !points.every(p=>isObject(p)&&[p.x,p.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1)))return false;
    const n=points.length;
    let area=0;
    for(let i=0;i<n;i++){
      const a=points[i],b=points[(i+1)%n],next=points[(i+2)%n];
      if(Math.hypot(b.x-a.x,b.y-a.y)<1e-6||onLine(a,b,next)||onLine(b,next,a))return false;
      area+=a.x*b.y-a.y*b.x;
      for(let j=i+2;j<n;j++){
        if(i===0&&j===n-1)continue;
        const c=points[j],d=points[(j+1)%n];
        if((cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)||
           onLine(a,b,c)||onLine(a,b,d)||onLine(c,d,a)||onLine(c,d,b))return false;
      }
    }
    return Math.abs(area)>1e-7;
  }
  // Point and rectangle coordinates are normalized to the full contained
  // frame. Undo rotation in *pixels* before testing the local polygon.
  function hotspotContains(track,time,x,y,width,height) {
    if(!hotspotActive(track,time)||![x,y,width,height].every(Number.isFinite)||
       width<=0||height<=0||x<0||x>1||y<0||y>1)return false;
    const r=hotspotRect(track,time),a=-(r.rotation||0)*Math.PI/180;
    const dx=(x-r.x-r.w/2)*width,dy=(y-r.y-r.h/2)*height;
    const p={x:.5+(dx*Math.cos(a)-dy*Math.sin(a))/(width*r.w),
             y:.5+(dx*Math.sin(a)+dy*Math.cos(a))/(height*r.h)};
    if(p.x< -1e-10||p.x>1+1e-10||p.y< -1e-10||p.y>1+1e-10)return false;
    const points=hotspotPoints(track,time);
    if(!points)return true;
    let inside=false;
    for(let i=0,j=points.length-1;i<points.length;j=i++){
      const u=points[j],v=points[i];
      if(onLine(u,v,p))return true;
      if((u.y>p.y)!==(v.y>p.y)&&p.x<(v.x-u.x)*(p.y-u.y)/(v.y-u.y)+u.x)inside=!inside;
    }
    return inside;
  }

  const validAngle=a=>a===undefined || (Number.isFinite(a)&&Math.abs(a)<=360000);
  function validHotspot(r) {
    return isObject(r) && validAngle(r.rotation) && [r.x,r.y,r.w,r.h].every(Number.isFinite) &&
      r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 &&
      r.x + r.w <= 1 + 1e-10 && r.y + r.h <= 1 + 1e-10;
  }

  // New tracks are keyed by sequence position (including audio slots), never
  // by the asset ID. A v1 single hotspot keeps its old cross-clip semantics.
  function hotspotFor(exit, clip) {
    if (Array.isArray(exit?.hotspots)) return exit.hotspots.find(t => t?.clip === clip) || null;
    return validHotspot(exit?.hotspot) ? {...exit.hotspot,clip,start:0,end:null,keys:[]} : null;
  }
  function hotspotActive(track, time) {
    return !!track && Number.isFinite(time) && time >= track.start &&
      (track.end === null || time < track.end) &&
      !track.gaps?.some(g=>time>=g.start&&time<g.end);
  }
  function hotspotRect(track, time) {
    if (!track) return null;
    const keys=track.keys || [];
    const box=({x,y,w,h,rotation=track.rotation})=>rotation===undefined?{x,y,w,h}:{x,y,w,h,rotation};
    if (!keys.length) return box(track);
    if (time <= keys[0].time) return box(keys[0]);
    if (time >= keys[keys.length-1].time) return box(keys[keys.length-1]);
    let left=0, right=keys.length-1;
    while (right-left>1) {
      const mid=(left+right)>>>1;
      if (keys[mid].time<=time) left=mid;
      else right=mid;
    }
    const a=keys[left], b=keys[right], f=(time-a.time)/(b.time-a.time);
    const r={};
    for (const k of ['x','y','w','h']) r[k]=a[k]+(b[k]-a[k])*f;
    if(a.rotation!==undefined||b.rotation!==undefined||track.rotation!==undefined){
      const from=a.rotation??track.rotation??0;
      r.rotation=from+((b.rotation??track.rotation??0)-from)*f;
    }
    return r;
  }
  // Fixed vertex identity across time, in unrotated local box coordinates.
  // If two valid endpoint contours cross during interpolation, hold the
  // nearest valid one. The visible shape and hit test use the same function.
  function hotspotPoints(track,time) {
    const base=track?.points;
    if(!base)return undefined;
    const keys=track.keys||[];
    if(!keys.length)return base;
    if(time<=keys[0].time)return keys[0].points||base;
    if(time>=keys.at(-1).time)return keys.at(-1).points||base;
    let l=0,h=keys.length-1;
    while(h-l>1){
      const mid=(h+l)>>>1;
      if(keys[mid].time<=time)l=mid;else h=mid;
    }
    const a=keys[l],b=keys[h],u=a.points||base,v=b.points||base;
    if(u===v || time===a.time)return u;
    if(u.length!==v.length)return base;
    const f=(time-a.time)/(b.time-a.time);
    const points=u.map((p,i)=>({x:p.x+(v[i].x-p.x)*f,y:p.y+(v[i].y-p.y)*f}));
    return validPolygon(points)?points:f<.5?u:v;
  }
  function validIdentityAnchor(a,basePoints){
    return validHotspot(a) && Number.isFinite(a.time) && a.time>=0 &&
      (a.kind==='lock'||a.kind==='relink') && (a.points===undefined ||
      (Array.isArray(basePoints)&&a.points?.length===basePoints.length&&validPolygon(a.points)));
  }
  function validHotspotTrack(t) {
    return validHotspot(t) &&
      (t.anchors===undefined || (Array.isArray(t.anchors)&&t.anchors.every((a,i)=>
        validIdentityAnchor(a,t.points)&&(!i||a.time>t.anchors[i-1].time)))) &&
      (t.review===undefined || (Array.isArray(t.review) && t.review.every(item=>
        isObject(item) && ['lost','weak','recovered'].includes(item.kind) && Number.isFinite(item.time) &&
        item.time>=0 && (item.reason===undefined || typeof item.reason==='string') &&
        (item.confidence===undefined || (Number.isFinite(item.confidence)&&item.confidence>=0&&item.confidence<=1))))) &&
      (t.gaps===undefined || (Array.isArray(t.gaps)&&t.gaps.every(g=>isObject(g)&&Number.isFinite(g.start)&&
        g.start>=0&&Number.isFinite(g.end)&&g.end>g.start))) &&
      (t.points===undefined||validPolygon(t.points)) && Number.isSafeInteger(t.clip) && t.clip>=0 &&
      Number.isFinite(t.start) && t.start>=0 &&
      (t.end===null || (Number.isFinite(t.end) && t.end>t.start)) && Array.isArray(t.keys) &&
      t.keys.every((k,i)=>validHotspot(k) &&
        (k.points===undefined||(t.points?.length===k.points?.length&&validPolygon(k.points))) &&
        Number.isFinite(k.time) && k.time>=0 &&
        (i===0 || k.time>t.keys[i-1].time));
  }
  // On each linear segment, overlap is the intersection of four strict
  // inequalities. Testing just the authored keyframes misses crossing paths.
  function overlapsDuring(a,b) {
    const start=Math.max(a.start,b.start), end=Math.min(a.end??Infinity,b.end??Infinity);
    if (a.clip!==b.clip || start>=end) return false;
    const gapsOnTimeline=[...(a.gaps||[]),...(b.gaps||[])].flatMap(g=>[g.start,g.end]);
    const cuts=[start,...new Set([...a.keys.map(k=>k.time),...b.keys.map(k=>k.time),...gapsOnTimeline]
      .filter(t=>t>start && t<end).sort((u,v)=>u-v)),end];
    const gaps=t=>{
      const l=hotspotRect(a,t),r=hotspotRect(b,t);
      return [l.x+l.w-r.x,r.x+r.w-l.x,l.y+l.h-r.y,r.y+r.h-l.y].map(d=>d-1e-10);
    };
    let from=gaps(start),previous=start;
    for(const cut of cuts.slice(1)){
      const to=Number.isFinite(cut)?gaps(cut):from;
      let lo=0,hi=1;
      for(let j=0;j<4;j++){
        if(from[j]<=0 && to[j]<=0){hi=0;break}
        if(from[j]<=0)lo=Math.max(lo,-from[j]/(to[j]-from[j]));
        if(to[j]<=0)hi=Math.min(hi,from[j]/(from[j]-to[j]));
      }
      if(lo<hi&&hotspotActive(a,previous)&&hotspotActive(b,previous))return true;
      from=to;previous=cut;
    }
    return false;
  }
  function validateDurations(project, durations) {
    const results=[];
    for (const n of rows(project?.nodes)) {
      for(const [track,cue] of Object.entries(n.tracks||{})){
        if(!Object.hasOwn(trackNames,track)||!validTrack(cue,track))continue;
        trackSegments(cue).forEach((segment,segmentIndex)=>{
          const d=durations.get(segment.asset);
          if(!Number.isFinite(d)||d<=0)return;
          const loc={nodeId:n.id,track,segmentIndex,level:'error'};
          const msg=trackNames[track]+'第 '+(segmentIndex+1)+' 段 · 音频时长 '+Number(d.toFixed(3))+' 秒，';
          if(segment.trimIn>=d)results.push({...loc,code:'track-start',message:msg+'裁剪起点超出音频'});
          else if(segment.trimOut!==null&&segment.trimOut>d+.001)
            results.push({...loc,code:'track-duration',message:msg+'裁剪终点超出音频'});
        });
      }
      const ids=mediaIds(n);
      for(const cut of rows(n.cuts)){
        const d=durations.get(ids[cut.clip]);
        if(validVideoCut(cut)&&Number.isFinite(d)&&(cut.start>=d||cut.end!==null&&cut.end>d+.001))
          results.push({nodeId:n.id,clipIndex:cut.clip,code:'video-cut',level:'error',message:'第 '+(cut.clip+1)+' 段切点超出素材时长 '+d.toFixed(3)+' 秒'});
      }
      if(n.combat?.clips&&globalThis.FilmCombat?.validClips(n.combat.clips)){
        for(const [role,assetId] of Object.entries(n.combat.clips)){
          const d=durations.get(assetId),limit=FilmCombat.clipLimit(role);
          const cut=n.combat.cuts?.[role],start=cut?.start??0,end=cut?.end??d;
          if(Number.isFinite(d)&&(start>=d||end>d+.001))results.push({nodeId:n.id,assetId,clipRole:role,code:'combat-cut',level:'error',
            message:FilmCombat.clipLabels[role]+'切点超出素材时长 '+d.toFixed(3)+' 秒'});
          else if(Number.isFinite(end)&&end-start>limit+.001)results.push({nodeId:n.id,assetId,clipRole:role,code:'combat-length',
            level:'warning',message:FilmCombat.clipLabels[role]+'片段较长。建议剪到 '+limit+' 秒以内，否则可能被下一次操作打断或需要等待结算。'});
        }
      }
      if(n.captions!==undefined&&globalThis.FilmCaptions){
        const timings=new Map(ids.map((id,i)=>[i,durations.get(id)]));
        for(const issue of FilmCaptions.issues(n.captions,{count:Math.max(1,ids.length),durations:timings})){
          if(issue.code==='caption-duration')results.push({...issue,nodeId:n.id});
        }
      }
      for (const e of rows(n.exits)) for (const t of rows(e.hotspots)) {
        const duration=durations.get(ids[t.clip]);
        if (!Number.isFinite(duration) || duration<=0 || !validHotspotTrack(t)) continue;
        const loc={nodeId:n.id,exitId:e.id,clipIndex:t.clip};
        const label='第 '+(t.clip+1)+' 段 · 视频时长 '+Number(duration.toFixed(3))+' 秒，';
        if (t.anchors?.some(a=>a.time>duration+.001))
          results.push({...loc,level:'error',code:'hotspot-anchor-length',message:label+'身份锁定或重新关联时刻超出片长'});
        if (t.start>=duration) results.push({...loc,level:'error',code:'hotspot-start',message:label+'生效起点已超出可播放范围'});
        else if ((t.end!==null && t.end>duration+.001) || t.keys.some(k=>k.time>duration+.001))
          results.push({...loc,level:'warning',code:'hotspot-duration',message:label+'部分关键帧或结束时间超出片长'});
      }
    }
    return results;
  }
  const trackNames=Object.freeze({music:'背景音乐',voice:'对白',sfx:'音效'});
  function trackSegments(cue) {
    if(!cue||cue.stop)return [];
    return cue.segments??[{asset:cue.asset,trimIn:0,trimOut:null,delay:0,volume:1}];
  }
  function validSegment(s){
    return isObject(s)&&validId(s.asset)&&Number.isFinite(s.trimIn)&&s.trimIn>=0&&
      (s.trimOut===null||(Number.isFinite(s.trimOut)&&s.trimOut>s.trimIn))&&
      Number.isFinite(s.delay)&&s.delay>=0&&s.delay<=3600&&
      Number.isFinite(s.volume)&&s.volume>=0&&s.volume<=1;
  }
  function validTrack(config, kind) {
    if (!isObject(config)) return false;
    if (config.stop===true) return Object.keys(config).length===1;
    if(config.duck!==undefined){
      const d=config.duck;
      if((kind!==undefined&&kind!=='music')||!isObject(d)||!Number.isFinite(d.amount)||d.amount<0||d.amount>1||
        ![d.attack,d.release].every(v=>Number.isFinite(v)&&v>=0&&v<=60))return false;
    }
    if(config.layout!==undefined && config.layout!=='timeline')return false;
    if(config.layout==='timeline'&&!Array.isArray(config.segments))return false;
    if(config.segments!==undefined&&(!Array.isArray(config.segments)||!config.segments.length||
        !config.segments.every(validSegment)||config.segments[0].asset!==config.asset))return false;
    if(config.segments?.some(s=>config.layout==='timeline'?
      !Number.isFinite(s.at)||s.at<0||s.at>86400||s.trimOut===null||s.delay!==0||
      typeof s.crossfade!=='boolean'||!Number.isFinite(s.at+(s.trimOut-s.trimIn)):
      s.at!==undefined||s.crossfade!==undefined))return false;
    return config.stop===undefined && validId(config.asset) && Number.isFinite(config.volume) &&
      config.volume>=0 && config.volume<=1 && [config.fadeIn,config.fadeOut].every(
        v=>Number.isFinite(v) && v>=0 && v<=120) &&
      typeof config.loop==='boolean' && typeof config.carry==='boolean';
  }

  function ruleProblem(rule, defs, effect) {
    const def = isObject(rule) && defs.get(rule.ref);
    if (!def) return '引用的设定不存在';
    if (!stateKinds.includes(def.kind)) return '只能引用道具、线索、数值或变量';
    if (!validValue(def.kind, rule.value)) return def.kind === 'stat' ? '需要有效数字' : '需要布尔值';
    const ok = effect
      ? rule.op === 'set' || (def.kind === 'stat' && rule.op === 'add')
      : rule.op === '==' || rule.op === '!=' ||
        (def.kind === 'stat' && typeof rule.op === 'string' && Object.hasOwn(comparisons, rule.op));
    return ok ? '' : '操作符与设定类型不匹配';
  }

  // The editor separately tests browser decoding. Avoid rescanning large data
  // URLs every time a title or coordinate changes, without pinning old assets.
  const mediaCache = new WeakMap();
  // Only a genuine, typed binary object from a local editing session can
  // take this path. JSON objects, paths and URLs cannot impersonate it.
  function localMedia(a) {
    return typeof Blob === 'function' && a?.data instanceof Blob && a.data.size > 0 &&
      validId(a.localVersion) && /^(audio|video|image)\/[\w.+-]+$/i.test(a.data.type) &&
      a.data.type.startsWith(a.type+'/');
  }
  function validMedia(asset) {
    const { data, type } = asset;
    if (typeof data !== 'string') return localMedia(asset);
    const cache = mediaCache.get(asset);
    if (cache && cache.data === data && cache.type === type) return cache.ok;
    const header = /^data:(image|video|audio)\/[\w.+-]+(?:;charset=[\w.-]+)?;base64,/i.exec(data);
    let ok = false;
    if (header && header[1].toLowerCase() === type) {
      const body = data.slice(header[0].length);
      const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
      ok = body.length > 0 && body.length % 4 === 0 &&
        !/[^A-Za-z0-9+/]/.test(body.slice(0, body.length - padding));
    }
    mediaCache.set(asset, { data, type, ok });
    return ok;
  }

  // Check graph structure independent of inventory. A path that requires an
  // impossible value is still structurally reachable. Actual runs are tracked
  // separately by report(). Iterative traversals tolerate long imported chains.
  function checkPaths(nodes, start, issue) {
    if (nodes.has(start)) {
      const visited = new Set([start]);
      for (const id of visited) {
        for (const e of rows(nodes.get(id).exits)) if (nodes.has(e.target)) visited.add(e.target);
      }
      for (const id of nodes.keys()) {
        if (!visited.has(id)) issue('warning', 'unreachable', '从项目起点无法到达此节点', { nodeId: id });
      }
    }
    const done = new Set();
    const active = new Map();
    const stack = [];
    function push(n) {
      active.set(n.id, stack.length);
      stack.push({ node: n, exits: rows(n.exits), next: 0 });
    }
    for (const n of nodes.values()) {
      if (done.has(n.id) || !automatic(n)) continue;
      push(n);
      while (stack.length) {
        const frame = stack[stack.length - 1];
        const e = frame.exits[frame.next++];
        if (!e) {
          stack.pop();
          done.add(frame.node.id);
          active.delete(frame.node.id);
          continue;
        }
        const to = nodes.get(e.target);
        if (!automatic(to) || done.has(to.id)) continue;
        if (!active.has(to.id)) {
          push(to);
          continue;
        }
        const jumpsOnly = stack.slice(active.get(to.id)).every(f => f.node.type === 'jump');
        issue(jumpsOnly ? 'error' : 'warning', 'auto-cycle', jumpsOnly
          ? '跳转构成无限循环，请把出口接到循环外'
          : '自动分支可能循环，请检查条件或增加可退出的路径',
        { nodeId: frame.node.id, exitId: e.id });
      }
    }
  }

  function validate(project) {
    const issues = [];
    const issue = (level, code, message, where = {}) => issues.push({ level, code, message, ...where });
    const error = (code, message, where) => issue('error', code, message, where);
    const warn = (code, message, where) => issue('warning', code, message, where);
    if (!isObject(project)) {
      error('format', '无效的项目数据');
      return issues;
    }
    if (project.version !== 1) error('version', '无法读取此项目版本');
    if (!validId(project.id)) error('project-id', '无效的项目编号');
    if (!nonempty(project.title)) warn('title', '项目尚未命名');

    function index(list, label, idKey) {
      const map = new Map();
      if (!Array.isArray(list)) {
        error('list', label + '列表无效');
        return map;
      }
      list.forEach((obj, i) => {
        if (!isObject(obj) || !validId(obj.id)) {
          error('id', label + '第 ' + (i + 1) + ' 项编号无效', typeof obj?.id === 'string' ? { [idKey]: obj.id } : {});
        } else if (map.has(obj.id)) {
          error('duplicate-id', label + '第 ' + (i + 1) + ' 项编号重复', { [idKey]: obj.id });
        } else map.set(obj.id, obj);
      });
      return map;
    }
    const chapters = index(project.chapters, '章节', 'chapterId');
    const nodes = index(project.nodes, '节点', 'nodeId');
    const defs = index(project.defs, '设定', 'defId');
    const assets = index(project.assets, '素材', 'assetId');
    if (!chapters.size) error('no-chapter', '请先创建章节');
    if (!nodes.has(project.start)) error('start', '未指定有效的项目起点');
    if (![...nodes.values()].some(n => n.type === 'ending')) warn('no-ending', '项目中还没有结局');
    for (const c of chapters.values()) {
      if (!nonempty(c.title)) warn('title', '章节尚未命名', { chapterId: c.id });
    }
    for (const d of defs.values()) {
      const where = { defId: d.id };
      if (!nonempty(d.name)) warn('name', '设定尚未命名', where);
      if (!defKinds.includes(d.kind)) error('def-kind', '未知的设定类型', where);
      else if (stateKinds.includes(d.kind) ? !validValue(d.kind, d.initial) : d.initial != null) {
        error('initial', '初始值与设定类型不匹配', where);
      }
    }
    for (const a of assets.values()) {
      const where = { assetId: a.id };
      if (!nonempty(a.name)) warn('name', '素材尚未命名', where);
      if (a.vad!==undefined&&(a.type!=='audio'||!validVAD(a.vad)))
        error('vad','人声区间无效，请在音频编辑器内重新分析或调整时间',where);
      if (!validMedia(a)) error('media', '素材数据缺失、格式错误或媒体类型不匹配', where);
    }

    function rules(list, effect, where) {
      const label = effect ? '效果' : '条件';
      if (!Array.isArray(list)) return error('rule-list', label + '列表无效', where);
      list.forEach((rule, i) => {
        const problem = ruleProblem(rule, defs, effect);
        if (problem) error(effect ? 'effect' : 'condition', label + ' ' + (i + 1) + ' · ' + problem, where);
      });
    }
    for (const n of nodes.values()) {
      const at = { nodeId: n.id };
      if (!chapters.has(n.chapter)) error('chapter', '节点所属章节不存在', at);
      if (!nonempty(n.title)) warn('title', '节点尚未命名', at);
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) error('position', '画布坐标无效', at);
      if (typeof n.text !== 'string') error('text', '节点正文应为文本', at);
      if (n.character && defs.get(n.character)?.kind !== 'character') error('character', '引用的角色不存在或类型错误', at);
      if (n.scene && defs.get(n.scene)?.kind !== 'scene') error('scene', '引用的场景不存在或类型错误', at);
      if (n.sequence !== undefined && (!Array.isArray(n.sequence) ||
          (n.sequence.length && (!n.asset || automatic(n))))) {
        error('sequence', '媒体序列需要首段素材，且只能用于停留播放的节点', at);
      }
      if (n.tracks!==undefined) {
        if (!isObject(n.tracks) || automatic(n)) error('tracks','自动跳转节点不能配置音轨或音轨格式有误',at);
        else for (const [track,config] of Object.entries(n.tracks)) {
          const loc={...at,track};
          if (!Object.hasOwn(trackNames,track) || !validTrack(config,track))
            error('track-format','请检查音轨片段起点、裁剪、交叉淡化及对白压低参数',loc);
          else trackSegments(config).forEach((s,segmentIndex)=>{
            if(assets.get(s.asset)?.type!=='audio')error('track-asset',
              trackNames[track]+'第 '+(segmentIndex+1)+' 段需要有效音频',{...loc,segmentIndex});
          });
        }
      }
      if(n.combat!==undefined&&(n.type!=='qte'||n.qte!==undefined||!globalThis.FilmCombat?.valid(n.combat)))
        error('combat','战斗参数无效或操作键有重复',at);
      if(n.combat?.clips&&globalThis.FilmCombat?.validClips(n.combat.clips)){
        for(const [role,assetId] of Object.entries(n.combat.clips)){
          if(assets.get(assetId)?.type!=='video')error('combat-clip',FilmCombat.clipLabels[role]+'需要本地视频素材',{...at,assetId,clipRole:role});
        }
      }
      if(n.qte!==undefined&&(!validQTE(n.qte)||n.type!=='qte'))error('qte-target','命中目标须为 1–30 次，允许失误 0–30 次',at);
      if(n.captions!==undefined){
        if(!globalThis.FilmCaptions||automatic(n))error('caption-format','当前节点不支持定时字幕',at);
        else for(const problem of FilmCaptions.issues(n.captions,{count:Math.max(1,mediaIds(n).length)}))
          issues.push({...problem,...at});
      }
      const clips=mediaIds(n).map(id=>assets.get(id));
      if(n.cuts!==undefined){
        if(!Array.isArray(n.cuts)||n.cuts.length!==rows(n.cuts).length)error('cut-format','视频切点格式错误',at);
        const occupied=new Set();
        for(const cut of rows(n.cuts)){
          const loc={...at,clipIndex:cut.clip};
          if(!validVideoCut(cut)||occupied.has(cut.clip)||clips[cut.clip]?.type!=='video')
            error('cut-format','切点需对应有效且不重复的视频段，出点应晚于入点',loc);
          else {
            const hidden=item=>item.clip===cut.clip&&((item.end!==null&&item.end<=cut.start)||(cut.end!==null&&item.start>=cut.end));
            const clipped=item=>item.clip===cut.clip&&!hidden(item)&&(item.start<cut.start-1e-6||(cut.end!==null&&(item.end===null||item.end>cut.end+1e-6)));
            if(rows(n.captions).some(hidden))warn('cut-caption','有字幕完全处在切点之外，请复核字幕时间',loc);
            else if(rows(n.captions).some(clipped))warn('cut-caption','有字幕超出视频切点范围，裁掉的部分不会显示',loc);
            for(const e of rows(n.exits)){
              if(rows(e.hotspots).some(hidden))
                warn('cut-zone','热区完全处在切点之外，当前片段不能触发这一选项',{...loc,exitId:e.id});
              else if(rows(e.hotspots).some(item=>(item.start>0||item.end!==null)&&clipped(item)))
                warn('cut-zone','热区生效时段超出视频切点范围，裁掉的部分不会触发',{...loc,exitId:e.id});
            }
          }
          occupied.add(cut.clip);
        }
      }
      let visual = false;
      mediaIds(n).forEach((id, clipIndex) => {
        const a = assets.get(id);
        if (!validId(id) || !a) {
          error('asset', '第 ' + (clipIndex + 1) + ' 段引用的素材不存在', { ...at, clipIndex });
        } else if (a.type === 'video' || a.type === 'image') visual = true;
      });
      if (n.type === 'choice' || n.type === 'qte') {
        if (!Number.isFinite(n.seconds) || !Number.isFinite(n.seconds * 1000) ||
          n.seconds < 0 || (n.type === 'qte' && n.seconds === 0)) {
          error('seconds', n.type === 'qte' ? 'QTE 时限必须大于零' : '选择时限应为非负数字', at);
        }
      }
      if (n.type === 'qte' && !validActionKey(n.key, true)) {
        error('key', 'QTE 按键须为空格、方向键或大写字母 A 到 Z', at);
      }
      if (n.actionIcon !== undefined && (n.type !== 'qte' || !validActionIcon(n.actionIcon))) {
        error('action-icon', 'QTE 按钮图标无效', at);
      }
      rules(n.effects, true, at);
      const options = n.type === 'choice' || n.type === 'explore';
      const timed = n.type === 'choice' && n.seconds > 0;
      if (!nodeTypes.includes(n.type)) error('node-type', '未知节点类型', at);
      const required = options ? (timed ? ['option', 'timeout'] : ['option'])
        : n.type === 'condition' ? ['yes', 'no']
        : n.type === 'qte' ? ['success', 'failure']
        : n.type === 'ending' ? [] : ['next'];
      const exits = rows(n.exits);
      if (!Array.isArray(n.exits) || exits.length !== n.exits.length) error('exits', '出口列表无效', at);
      for (const kind of required) {
        const count = exits.filter(e => e.kind === kind).length;
        if (!count) error('missing-exit', '缺少「' + exitNames[kind] + '」出口', at);
        else if (kind !== 'option' && count > 1) error('duplicate-exit', '存在多个「' + exitNames[kind] + '」出口', at);
      }
      const seen = new Set(), regions = [], keyset=new Set();
      for (const e of exits) {
        const where = { nodeId: n.id, exitId: e.id };
        if (!validId(e.id) || seen.has(e.id)) error('exit-id', '出口编号无效或重复', where);
        seen.add(e.id);
        if(e.actionKey!==undefined){
          if(!keyAllowed(n,e)||!validActionKey(e.actionKey))
            error('action-key','画面操作键须为方向键或 A 到 Z 的单个字母，且只用于可点击出口',where);
          else if(keyset.has(e.actionKey))error('action-duplicate','当前节点有多个动作绑定了 '+keyLabel(e.actionKey),where);
          keyset.add(e.actionKey);
        }
        if(e.actionIcon!==undefined&&(!keyAllowed(n,e)||!validActionIcon(e.actionIcon))){
          error('action-icon','按钮图标须为预设动作图标或 1–4 个字符的自定义符号',where);
        }
        if (!required.includes(e.kind)) error('exit-kind', '此节点不支持该出口', where);
        if (!nonempty(e.label) && e.kind === 'option') warn('label', '选项尚未填写文字', where);
        if (e.hotspot!==undefined || e.hotspots!==undefined) {
          const legacy=e.hotspot!==undefined, current=e.hotspots!==undefined;
          if (n.type!=='explore'||e.kind!=='option') error('hotspot-kind','只有探索选项可以设置画面热区',where);
          if (legacy && !validHotspot(e.hotspot)) error('hotspot-bounds','热区超出画面或没有面积，请重新框选',where);
          if (current && (legacy || !Array.isArray(e.hotspots) || !e.hotspots.length))
            error('hotspot-format','分段热区为空或与旧共享热区冲突',where);
          if (!visual) error('hotspot-media','热区需要至少一段图片或视频，请绑定素材或移除热区',where);
          const tracks=legacy ? clips.flatMap((a,i)=>['image','video'].includes(a?.type)?[hotspotFor(e,i)]:[]) : rows(e.hotspots);
          if (!legacy && tracks.length!==e.hotspots?.length) error('hotspot-format','热区记录格式不正确',where);
          const configured=new Set();
          for (const t of tracks) {
            if (t?.points!==undefined&&!validPolygon(t.points)){
              error('hotspot-polygon','多边形需要 3 至 64 个不同顶点，不能自交或退化',{...where,clipIndex:t.clip}); continue;
            }
            if (!validHotspotTrack(t)) {
              if(!legacy) error('hotspot-timing','请检查身份锁定时刻、关键帧时间顺序、轮廓顶点数与边界',{...where,clipIndex:t?.clip});
              continue;
            }
            const loc={...where,clipIndex:t.clip}, label='第 '+(t.clip+1)+' 段 · ';
            if (configured.has(t.clip)) error('hotspot-duplicate',label+'同一选项有重复热区',loc);
            configured.add(t.clip);
            const kind=clips[t.clip]?.type;
            if (!['image','video'].includes(kind)) error('hotspot-clip',label+'热区缺少对应图片或视频',loc);
            else if (kind==='image' && (t.start!==0 || t.end!==null || t.keys.length || t.gaps?.length || t.anchors?.length))
              error('hotspot-static',label+'图片不能设置视频时段或关键帧，请在热区编辑中改为静态',loc);
            if(regions.some(other=>overlapsDuring(t,other)))
              warn('hotspot-overlap',label+'生效期间未旋转外框重叠，请复核实际热区',loc);
            regions.push(t);
          }
        }
        if (!e.target) error('unlinked', '出口尚未连线', where);
        else if (!nodes.has(e.target)) error('target', '连线指向的节点不存在', where);
        if (e.kind === 'yes' && !e.conditions?.length) error('empty-condition', '分支尚未设置判断条件', where);
        if (e.kind !== 'option' && e.kind !== 'yes' && e.conditions?.length) {
          error('unexpected-condition', '该出口应无条件通过', where);
        }
        rules(e.conditions, false, where);
        rules(e.effects, true, where);
      }
      if (options && !timed && exits.length && exits.every(e => e.conditions?.length)) {
        warn('all-locked', '所有选项都有条件，可能出现无路可走的状态', at);
      }
    }
    const durations=new Map([...assets.values()].filter(a=>['video','audio'].includes(a.type)&&Number.isFinite(a.duration)).map(a=>[a.id,a.duration]));
    if (durations.size) issues.push(...validateDurations(project,durations));
    checkPaths(nodes, project.start, issue);
    return issues;
  }

  // Persist only distinct, completed visits. Exit IDs are local to each
  // node. A colon cannot occur in either ID, so this encoding is unambiguous.
  const exitToken = (nodeId, exitId) => nodeId + ':' + exitId;
  const emptyCoverage = () => ({ nodes: [], exits: [] });
  const recorded = list => new Set(Array.isArray(list) ? list : []);
  function report(project, coverage) {
    const visits = recorded(coverage?.nodes);
    const taken = recorded(coverage?.exits);
    const metric = () => ({ hit: 0, total: 0, missing: [] });
    const result = { nodes: metric(), exits: metric(), qte: metric(), endings: metric() };
    function count(group, hit, location) {
      group.total++;
      if (hit) group.hit++;
      else group.missing.push(location);
    }
    for (const n of rows(project?.nodes)) {
      if (!validId(n.id)) continue;
      const visited = visits.has(n.id);
      count(result.nodes, visited, { nodeId: n.id });
      if (n.type === 'ending') count(result.endings, visited, { nodeId: n.id });
      for (const e of rows(n.exits)) {
        if (!validId(e.id)) continue;
        const hit = taken.has(exitToken(n.id, e.id));
        const where = { nodeId: n.id, exitId: e.id };
        count(result.exits, hit, where);
        if (n.type === 'qte' && (e.kind === 'success' || e.kind === 'failure')) count(result.qte, hit, where);
      }
    }
    return result;
  }

  // Local compatibility and accidental corruption checks only, not authentication.
  // Skip canvas coordinates but retain exit geometry, order, rules and media.
  const savedMedia = new WeakMap();
  function fingerprint(text) {
    const mul = Math.imul;
    let a = 2166136261, b = 5381;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = mul(a ^ c, 16777619);
      b = mul(b, 33) ^ c;
    }
    return [text.length, a >>> 0, b >>> 0].map(x => x.toString(36)).join('-');
  }
  function contentId(value) {
    return fingerprint(JSON.stringify(value, (_, item) => {
      if (!isObject(item)) return item;
      const sorted = Object.create(null);
      for (const key of Object.keys(item).sort()) sorted[key] = item[key];
      return sorted;
    }));
  }
  function checkpointSignature(project) {
    const { id, version, title, start, chapters, defs } = project;
    const nodes = rows(project.nodes).map(({ x, y, ...node }) => node);
    const assets = rows(project.assets).map(asset => {
      const { id, type, name, data } = asset;
      let cached = savedMedia.get(asset);
      if (!cached || cached.data !== data || cached.version !== asset.localVersion) {
        cached = { data, version: asset.localVersion, token: typeof data === 'string' ? fingerprint(data) :
          localMedia(asset) ? 'blob-'+asset.localVersion+'-'+data.size : null };
        savedMedia.set(asset, cached);
      }
      return { id, type, name, token: cached.token };
    });
    return contentId({ id, version, title, start, chapters, defs, nodes, assets });
  }

  function create(project, options = {}) {
    const debug = options.debug === true;
    const now = options.now || Date.now;
    const coverage = options.coverage || emptyCoverage();
    const visits = recorded(coverage.nodes);
    const taken = recorded(coverage.exits);
    const defs = new Map(rows(project?.defs).map(d => [d.id, d]));
    const nodes = new Map(rows(project?.nodes).map(n => [n.id, n]));
    const state = Object.create(null);
    const session = {
      state, coverage, node: null, qte: null, deadline: 0, error: '',
      available, conditionMet, choose, press, tick, checkpoint, act, fight:null, pendingResult:'', finishBattle,
    };
    function fail(message) {
      session.error = message;
      session.deadline = 0;
      return false;
    }
    function mark(key, seen, id) {
      if (debug || seen.has(id)) return;
      if (!Array.isArray(coverage[key])) coverage[key] = [];
      coverage[key].push(id);
      seen.add(id);
    }
    function meets(exit) {
      if (!Array.isArray(exit.conditions)) return fail('出口条件格式错误');
      return exit.conditions.every(rule => {
        const error = ruleProblem(rule, defs, false);
        return error ? fail('条件错误 · ' + error) : comparisons[rule.op](state[rule.ref], rule.value);
      });
    }
    // A fallback list or keyboard action must obey the same time window.
    function inFrame(exit, position) {
      if (!exit.hotspots) return true;
      const {clip=0,time=0}=position||{};
      return hotspotActive(hotspotFor(exit,clip),time);
    }
    function conditionMet(exitId) {
      if (!session.node || session.error) return false;
      const e=rows(session.node.exits).find(e=>e.id===exitId);
      return !!e && meets(e);
    }
    function available(exitId,position) {
      if (!session.node || session.error) return false;
      const exit = rows(session.node.exits).find(e => e.id === exitId);
      return !!exit && inFrame(exit,position) && meets(exit);
    }
    // Commit an exit and its destination's entry as one ordered update. A
    // malformed rule or numeric overflow leaves the previous state intact.
    function apply(exit, destination) {
      const changes = Object.create(null);
      for (const list of [exit ? exit.effects : [], destination.effects]) {
        if (!Array.isArray(list)) return fail('效果列表无效');
        for (const rule of list) {
          const error = ruleProblem(rule, defs, true);
          if (error) return fail('效果错误 · ' + error);
          const { ref, value, op } = rule;
          const next = op === 'add' ? (changes[ref] ?? state[ref]) + value : value;
          if (!validValue(defs.get(ref).kind, next)) return fail('效果执行后数值超出有效范围');
          changes[ref] = next;
        }
      }
      Object.assign(state, changes);
      return true;
    }
    function enter(target, via = null) {
      let hops = 0;
      for (;;) {
        const n = nodes.get(target);
        if (!n || !validId(target)) return fail('找不到目标节点，请检查起点和出口连线');
        if (!nodeTypes.includes(n.type)) return fail('无法播放未知类型的节点');
        if (automatic(n) && ++hops > AUTO_LIMIT) return fail('连续自动跳转超过 1000 次，请检查循环');
        if (!apply(via, n)) return false;
        if (via) mark('exits', taken, exitToken(session.node.id, via.id));
        if(n.qte!==undefined&&(n.type!=='qte'||!validQTE(n.qte)))return fail('QTE 命中或容错设置有误');
        if(n.combat!==undefined&&(n.qte||n.type!=='qte'||!globalThis.FilmCombat?.valid(n.combat)))return fail('战斗配置无效');
        session.fight=n.combat?FilmCombat.begin(n.combat):null;
        session.node = n;
        session.qte=n.type==='qte'?{hits:0,mistakes:0}:null;
        session.deadline = 0;
        mark('nodes', visits, n.id);
        if (!automatic(n)) {
          if (!debug && (n.type === 'qte' || (n.type === 'choice' && n.seconds > 0))) {
            const deadline = now() + n.seconds * 1000;
            if (!(n.seconds > 0) || !Number.isFinite(deadline)) return fail('计时设置无效');
            session.deadline = deadline;
          }
          return true;
        }
        const exits = rows(n.exits);
        if (n.type === 'jump') via = exits.find(e => e.kind === 'next');
        else {
          const yes = exits.find(e => e.kind === 'yes');
          if (!yes?.conditions?.length) return fail('分支缺少判断条件');
          via = meets(yes) ? yes : exits.find(e => e.kind === 'no');
          if (session.error) return false;
        }
        if (!via) return fail('缺少自动跳转所需的出口');
        target = via.target;
      }
    }
    function outcome(kind) {
      const e = rows(session.node.exits).find(exit => exit.kind === kind);
      return e ? enter(e.target, e) : fail('缺少「' + exitNames[kind] + '」出口');
    }
    function expired() {
      return session.deadline !== 0 && now() >= session.deadline;
    }
    function timeout() {
      return outcome(session.node.type === 'qte' ? 'failure' : 'timeout');
    }
    // The player may hold the result until the cutaway ends. Do not run
    // destination effects or start the next node's countdown in that window.
    function finishBattle(){
      if(!session.pendingResult||session.error)return false;
      const kind=session.pendingResult;
      session.pendingResult='';
      return outcome(kind);
    }
    function act(action) {
      if(session.error||debug||session.pendingResult||!session.fight)return false;
      const ms=session.node.seconds*1000,remaining=session.deadline-now();
      const config=session.node.combat;
      const result=remaining<=0?'failure':FilmCombat.step(config,session.fight,action,ms-remaining);
      if(!result)return false;
      if(options.deferBattle&&config.clips&&Object.keys(config.clips).length){
        session.pendingResult=result;session.deadline=0;return true;
      }
      return outcome(result);
    }
    function tick() {
      if(session.fight)return act('');
      return !session.error && expired() && timeout();
    }
    function choose(exitId,position) {
      if (session.pendingResult || session.error || session.node.type === 'ending') return false;
      // Timers may be throttled by the browser. Recheck before every input,
      // and never apply a late click to the following node.
      if (expired()) return timeout();
      const e = rows(session.node.exits).find(exit => exit.id === exitId);
      if (!e) return false;
      if (!debug) {
        const type = session.node.type;
        const allowed = (type === 'choice' || type === 'explore')
          ? e.kind === 'option'
          : ['story', 'dialogue', 'chapter'].includes(type) && e.kind === 'next';
        if (!allowed || !inFrame(e,position) || !meets(e)) return false;
      }
      return enter(e.target, e);
    }
    function press(key) {
      if (session.error || session.fight || session.node.type !== 'qte') return false;
      if (expired()) return timeout();
      const {node,qte}=session;
      // Classic projects keep ignoring wrong keys. With an authored target,
      // errors are counted and the limit itself is inclusive.
      if(!node.qte)return key===node.key&&outcome('success');
      if(key!==node.key)return ++qte.mistakes>node.qte.mistakes&&outcome('failure');
      return ++qte.hits>=node.qte.hits&&outcome('success');
    }
    function checkpoint() {
      if(session.pendingResult)throw Error('正在结算战斗，请稍后存档');
      if (debug) throw Error('调试模式不能保存玩家进度');
      if (session.error || !session.node || !validId(project?.id)) throw Error('当前进度无法保存');
      const remainingMs = session.deadline
        ? Math.min(session.node.seconds * 1000, session.deadline - now()) : 0;
      if (session.deadline && (!Number.isFinite(remainingMs) || remainingMs <= 0)) {
        throw Error('本轮计时已结束，无法保存');
      }
      const record = {
        version: 1, projectId: project.id, signature: checkpointSignature(project),
        nodeId: session.node.id, state: { ...state }, remainingMs,
      };
      if(session.fight){
        const fight={...session.fight,ready:{...session.fight.ready}};
        if(FilmCombat.step(session.node.combat,fight,'',session.node.seconds*1000-remainingMs))throw Error('战斗已经结束');
        record.fight=fight;
      }
      if(session.node.qte)record.qte={...session.qte};
      return { ...record, checksum: contentId(record) };
    }
    function resume(record) {
      if (debug) return fail('调试模式不能读取玩家进度');
      if (!isObject(record) || record.version !== 1) return fail('不支持的存档格式或版本');
      if (!validId(record.projectId) || record.projectId !== project?.id) return fail('存档属于其他项目');
      if (record.signature !== checkpointSignature(project)) return fail('作品已更改，当前存档与作品不兼容');
      const node = nodes.get(record.nodeId);
      if (!validId(record.nodeId) || !node || !nodeTypes.includes(node.type) || automatic(node)) {
        return fail('存档中的节点无法停留或已不存在');
      }
      const keys = Object.keys(state);
      if (!isObject(record.state) || Object.keys(record.state).length !== keys.length ||
          !keys.every(k => Object.hasOwn(record.state, k) && validValue(defs.get(k).kind, record.state[k]))) {
        return fail('存档中的状态缺失或类型不匹配');
      }
      const timed = node.type === 'qte' || (node.type === 'choice' && node.seconds > 0);
      const ms = record.remainingMs;
      if (!Number.isFinite(ms) || (timed ? !(ms > 0 && ms <= node.seconds * 1000) : ms !== 0)) {
        return fail('存档中的剩余时间无效');
      }
      const { checksum, ...payload } = record;
      if(node.qte){
        const q=record.qte;
        if(!validQTE(node.qte)||!isObject(q)||Object.keys(q).length!==2||!Number.isInteger(q.hits)||
          q.hits<0||q.hits>=node.qte.hits||!Number.isInteger(q.mistakes)||q.mistakes<0||q.mistakes>node.qte.mistakes)
          return fail('存档中的命中进度无效');
      }
      const fight=node.combat?globalThis.FilmCombat?.restore(node.combat,record.fight,node.seconds*1000-ms):null;
      if(node.combat&&!fight)return fail('存档中的战斗状态无效');
      if (Object.keys(payload).length !== (node.qte||node.combat?7:6) || checksum !== contentId(payload)) return fail('存档内容损坏');
      const clock = now(), deadline = timed ? clock + ms : 0;
      if (timed && (!Number.isFinite(deadline) || deadline <= clock)) return fail('无法恢复计时');
      // This is a snapshot after entry. No effect replay, no visited-node or
      // exit credit on load. Existing strict coverage is owned by the caller.
      for (const k of keys) state[k] = record.state[k];
      session.node = node;
      session.fight=fight;
      session.qte=node.type==='qte'?(node.qte?{...record.qte}:{hits:0,mistakes:0}):null;
      session.deadline = deadline;
      return true;
    }
    for (const d of defs.values()) {
      if (!stateKinds.includes(d.kind)) continue;
      if (!validId(d.id) || !validValue(d.kind, d.initial)) {
        fail('设定编号或初始值无效');
        return session;
      }
      state[d.id] = d.initial;
    }
    if (Object.hasOwn(options, 'resume')) resume(options.resume);
    else enter(options.start ?? project?.start);
    return session;
  }

  globalThis.FilmCore = Object.freeze({ create, validate, emptyCoverage, report, checkpointSignature, mediaIds, validVideoCut, localMedia, keyAllowed, arrowKeys, actionKeys, validActionKey, keyLabel, actionIcons, actionPaths, validActionIcon, validQTE, validHotspot, hotspotFor, hotspotRect, hotspotPoints, hotspotActive, validHotspotTrack, validIdentityAnchor, validPolygon, hotspotContains, validTrack, trackSegments, validSegment, validateDurations, targetColor, validVAD });
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.FilmCore;
})();

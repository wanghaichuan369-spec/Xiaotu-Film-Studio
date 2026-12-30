// Keep layout measurements separate from pointer updates. Geometry is in
// unscaled chapter coordinates, so a camera change never remeasures cards.
const WIDTH=244;
let drag=null,connect=null,hand=false,miniTransform,space=false;
let board=null,paintRequest=0,paintNeeded=false,lastPointer=null,wheelBounds=null;
function chapterKey(id=chapter){return 'v-'+id}
function view(){return views[chapterKey()]||(views[chapterKey()]={x:40,y:70,z:1})}
function world(cx,cy,rect=$('#surface').getBoundingClientRect()){
  const v=view();
  return {x:Math.round((cx-rect.left-v.x)/v.z),y:Math.round((cy-rect.top-v.y)/v.z)};
}
function isInspectorOpen(){
  const classes=document.body?.classList;
  if(!classes||classes.contains?.('focus-mode'))return false;
  return typeof matchMedia==='function'&&matchMedia('(max-width: 900px)').matches?
    classes.contains('showRight'):!classes.contains('hideRight');
}
function canvasWidth(){
  const width=board?.width||$('#surface').clientWidth;
  const panel=isInspectorOpen()?board?.drawer||0:0;
  // A narrow drawer is full-height and temporarily covers the workspace.
  // Keep the underlying camera intact if there is no useful remaining width.
  return width-panel>=275?width-panel:width;
}
function setInspectorOpen(open=true,reveal=true){
  const body=document.body;
  if(!body)return;
  if(open&&body.classList.contains?.('focus-mode'))return;
  const was=isInspectorOpen();
  body.classList.toggle('showRight',open);
  body.classList.toggle('hideRight',!open);
  if(open)body.classList.remove('showLeft');
  if(open&&board?.cards.has(selected)&&$('#inspector')?.dataset?.current!==selected)inspect();
  if(board&&was!==open)view().width=canvasWidth();
  if(open&&reveal&&!was&&board?.cards.has(selected)){
    const r=board.cards.get(selected),v=view(),w=canvasWidth();
    const left=v.x+r.x*v.z,right=left+WIDTH*v.z;
    let delta=0;
    if(right>w-24)delta=w-24-right;
    if(left+delta<24)delta=24-left;
    if(delta&&w<board.width){
      v.x+=delta;updateView();rememberView();
    }
  }
  if(board&&was!==open)mini();
}
function toggleInspector(){setInspectorOpen(!isInspectorOpen())}

// A single decoder is shared by all visible video cards. No video elements
// are left on the canvas, and no frame extraction starts before a card
// approaches the viewport. Failure leaves a visible video label, never a
// substitute frame. Generated previews are session-only and never exported.
const canvasPosters=(()=>{
  const cached=new WeakMap(),byIdCache=new Map(),queue=new Set(),assets=new WeakMap();
  let observer=null,busy=null,timer=0;
  function hit(asset){
    const prev=cached.get(asset)||byIdCache.get(asset.id);
    return prev&&prev.data===asset.data?prev:null;
  }
  function remember(asset,data,url){
    const entry={data,url};
    cached.set(asset,entry);
    if(asset.id){
      byIdCache.delete(asset.id);
      if(byIdCache.size>=48)byIdCache.delete(byIdCache.keys().next().value);
      byIdCache.set(asset.id,entry);
    }
  }
  function display(cell,a,url){
    if(!cell.isConnected||assets.get(cell)!==a)return;
    const image=cell.querySelector('img');
    if(url&&image){image.src=url;image.hidden=false;cell.classList.add('has-frame')}
    else cell.classList.add('no-frame');
  }
  function schedule(){
    if(!busy&&!timer&&queue.size)timer=setTimeout(()=>{timer=0;decode()},70);
  }
  function request(cell){
    const asset=assets.get(cell);if(!asset)return;
    const prev=hit(asset);
    if(prev){display(cell,asset,prev.url);return}
    queue.add(cell);schedule();
  }
  function decode(){
    if(busy||!queue.size)return;
    if(drag||paintRequest){schedule();return}
    const cell=queue.values().next().value,asset=assets.get(cell);
    queue.delete(cell);
    if(!asset||!cell.isConnected){schedule();return}
    const data=asset.data,prior=hit(asset);
    if(prior){display(cell,asset,prior.url);schedule();return}
    const v=document.createElement('video');
    let timeout=0,requested=false,frame=null,delayed=0,armed=false;
    function complete(url,abort=false){
      if(busy!==stop)return;
      busy=null;clearTimeout(timeout);clearTimeout(delayed);
      if(frame!==null)v.cancelVideoFrameCallback?.(frame);
      v.pause?.();v.remove?.();
      v.onloadedmetadata=v.onloadeddata=v.onseeked=v.onerror=null;
      v.removeAttribute('src');v.load();
      if(!abort&&asset.data===data){
        remember(asset,data,url);display(cell,asset,url);
        for(const item of queue)if(assets.get(item)===asset){queue.delete(item);display(item,asset,url)}
      }
      if(!abort)schedule();
    }
    function stop(){complete('',true)}
    function capture(){
      if(busy!==stop||!v.videoWidth||!v.videoHeight||v.seeking)return;
      try{
        const c=document.createElement('canvas');
        c.width=416;c.height=234;
        const ctx=c.getContext('2d'),s=Math.min(c.width/v.videoWidth,c.height/v.videoHeight);
        const w=v.videoWidth*s,h=v.videoHeight*s;
        ctx.fillStyle='#11161c';ctx.fillRect(0,0,c.width,c.height);
        ctx.drawImage(v,(c.width-w)/2,(c.height-h)/2,w,h);
        const url=c.toDataURL('image/jpeg',.8);
        c.width=c.height=0;complete(url);
      }catch{complete('')}
    }
    busy=stop;
    timeout=setTimeout(()=>complete(''),8000);
    v.muted=true;v.playsInline=true;v.preload='auto';
    if(v.style&&document.body?.append){
      v.setAttribute('aria-hidden','true');
      v.style.cssText='position:fixed;left:0;bottom:0;width:2px;height:2px;pointer-events:none;opacity:.001';
      document.body.append(v);
    }
    function decoded(){
      if(armed||busy!==stop||v.seeking)return;
      if(!v.requestVideoFrameCallback){capture();return}
      armed=true;
      frame=v.requestVideoFrameCallback(()=>{frame=null;capture()});
      delayed=setTimeout(capture,380);
      v.play()?.catch?.(()=>capture());
    }
    v.onloadedmetadata=()=>{
      const time=Math.min(.35,v.duration*.15);
      if(Number.isFinite(time)&&time>.015){
        try{requested=true;v.currentTime=time}catch{requested=false}
      }
    };
    v.onloadeddata=()=>{if(!requested||!v.seeking)decoded()};
    v.onseeked=decoded;v.onerror=()=>complete('');
    try{v.src=assetURL(asset)}catch{complete('')}
  }
  function reset(){
    observer?.disconnect();observer=null;queue.clear();
    if(timer)clearTimeout(timer);timer=0;
    busy?.();
  }
  function attach(el,asset,surface){
    if(!el||!asset||!globalThis.document?.createElement)return;
    assets.set(el,asset);
    const prev=hit(asset);
    if(prev&&prev.url){display(el,asset,prev.url);return}
    if(typeof IntersectionObserver==='undefined'){request(el);return}
    if(!observer)observer=new IntersectionObserver(items=>{
      for(const entry of items){
        if(entry.isIntersecting)request(entry.target);
        else queue.delete(entry.target);
      }
    },{root:surface,rootMargin:'125px'});
    observer.observe(el);
  }
  function detach(cell){
    if(!cell)return;
    observer?.unobserve(cell);queue.delete(cell);assets.delete(cell);
  }
  function requestVisible(cell,asset){if(cell&&asset){assets.set(cell,asset);request(cell)}}
  return {reset,attach,detach,requestVisible};
})();

function nodeCard(n){
  const [type,ic,tone]=M.types[n.type],a=board.assets.get(n.asset),d=board.defs.get(n.character);
  const single=n.exits.length===1&&n.exits[0].kind==='next';
  const source=n.id===p.start;
  const cut0=n.cuts?.find(q=>q?.clip===0);
  const clipDur=a?.duration>0?Math.max(0,(cut0?.end!=null?Math.min(a.duration,cut0.end):a.duration)-(cut0?.start||0)):0;
  const shownDur=clipDur>0?Math.max(1,Math.round(clipDur)):0;
  const time=shownDur>0?Math.floor(shownDur/60)+':'+String(shownDur%60).padStart(2,'0'):'';
  const thumb=!a?(n.asset?'<div class="attachment broken">素材失效</div>':''):
    a.type==='image'?`<img class="card-photo" loading="lazy" decoding="async" draggable="false" src="${assetURL(a)}" alt="">`:
    a.type==='video'?`<div class="video-thumb" data-preview="${a.id}" title="${h(a.name)}">
      <img draggable="false" alt="" hidden><span class="video-name truncate">${h(a.name)}</span>
      <span class="video-mark">${icon('play',12)}${time||'视频'}</span></div>`:
      `<div class="attachment">${icon('sound',15)}<span class="truncate">${h(a.name)}</span></div>`;
  function port(e){
    const t=board.nodes.get(e.target);
    return `<button class="port out ${!t?'free':''} ${connect?.eid===e.id&&connect.nid===n.id?'pending':''}" data-wire="${e.id}" aria-label="连接 ${h(e.label)}" title="${h(t?'连至 '+t.title+' · 拖动重连，右键断开':'拖动或点选出口，再点目标节点')}"></button>`;
  }
  const dest=single&&board.nodes.get(n.exits[0].target);
  const outgoing=single?'':n.exits.map(e=>{
    const t=board.nodes.get(e.target),cross=t&&t.chapter!==chapter;
    const symbol=e.kind==='timeout'?'time':(e.hotspot||e.hotspots?.length)?'target':e.conditions.length?'lock':cross?'jump':'arrow';
    const action=cross?`<button data-do="locate" data-id="${t.id}" class="go-other" title="定位到 ${h(t.title)}">跨章${icon('jump',12)}</button>`:
      !t?'<small>未连</small>':'';
    const keyText=e.actionKey?(globalThis.FilmCore?.keyLabel?.(e.actionKey)||e.actionKey):'';
    const badge=e.actionIcon?(globalThis.actionBadge?actionBadge(e.actionIcon,13):''):'';
    return `<div class="out-row" data-kind="${e.kind}">${badge||icon(symbol,14)}
      ${keyText?`<kbd>${h(keyText)}</kbd>`:''}<span class="truncate" title="${h(e.label)}">${h(e.label||M.labels[e.kind])}</span>${action}${port(e)}</div>`;
  }).join('');
  const body=n.text||(n.type==='condition'?'按条件自动分流':n.type==='jump'?'自动跳转':'');
  return `<article class="node ${n.id===selected?'selected':''}" data-node="${n.id}" style="--tone:${tone};left:${n.x}px;top:${n.y}px">
    <button class="port in" title="连入此节点" aria-label="连入 ${h(n.title)}"></button>
    <div class="node-top">${icon(ic,16)}${n.combat?'视频战斗':type}${source?'<em>起点</em>':''}<span class="spacer"></span>${n.sequence?.length?'<small class="clip-count">'+(n.sequence.length+1)+' 段</small>':''}${n.seconds?icon('time',13)+n.seconds+'s':''}${btn('nodeMenu','more','','节点操作',n.id,'tiny')}</div>
    ${a&&a.type!=='audio'?`<div class="node-picture">${thumb}${btn('playHere','play','','从这里严格预览 · '+n.title,n.id,'tiny card-play')}</div>`:thumb}<div class="node-content"><b>${h(n.title||'未命名节点')}</b>${body?`<p>${d?h(d.name)+' · ':''}${h(body.slice(0,150))}</p>`:''}</div>
    ${single?port(n.exits[0])+(dest&&dest.chapter!==chapter?`<button class="cross-link" data-do="locate" data-id="${dest.id}">${icon('jump',14)}${h(dest.title)}</button>`:''):outgoing}
    </article>`;
}
function cardElement(id){return $('[data-node="'+id+'"]',board.world)}
// Cache socket centres in the card's local layout space. Both the path
// and the node then inherit the same world transform at every zoom/pan.
// No geometry reads are needed on pointermove or on each zoom frame.
function measureCard(card){
  const el=card.el,r=el.getBoundingClientRect(),z=r.width/WIDTH||1;
  card.h=el.offsetHeight||200;
  function centre(port,dx){
    const a=port?.getBoundingClientRect?.();
    if(!a||!a.width||a.width>=r.width/2)return {x:dx,y:card.h/2};
    return {x:(a.left+a.width/2-r.left)/z,y:(a.top+a.height/2-r.top)/z};
  }
  card.input=centre($('.port.in',el),0);
  for(const edge of card.out){
    edge.port=$('[data-wire="'+edge.exit.id+'"]',el);
    const pos=centre(edge.port,WIDTH);
    edge.dx=pos.x;edge.dy=pos.y;
  }
}
function attr(el,name,value){
  if(!el)return;
  const v=String(value);
  if(el.getAttribute(name)!==v)el.setAttribute(name,v);
}
function createBoard(nodes){
  canvasPosters.reset();
  const b=board,world=b.world;
  world.innerHTML='<svg id="lines" width="1" height="1" aria-hidden="true"></svg>'+nodes.map(nodeCard).join('');
  b.cards=new Map();b.edges=[];
  const articles=$$('[data-node]',world);
  for(const [i,n] of nodes.entries())b.cards.set(n.id,{node:n,el:articles[i]||cardElement(n.id),x:n.x,y:n.y,h:200,
    w:WIDTH,out:[],incident:new Set()});
  for(const source of b.cards.values())for(const exit of source.node.exits){
    const target=b.cards.get(exit.target),edge={source,target,exit,dy:0,index:b.edges.length};
    b.edges.push(edge);source.out.push(edge);source.incident.add(edge);
    target?.incident.add(edge);
  }
  // All layout reads are batched after the card DOM exists, before any paths
  // or controls are updated. Preview sizes are fixed even before media load.
  for(const card of b.cards.values())measureCard(card);
  b.lines=$('#lines');
  b.lines.innerHTML=b.edges.map(edge=>`<path d="" data-edge="${edge.index}" fill="none" stroke-width="2.2" stroke-linecap="round"/>`).join('');
  const paths=$$('[data-edge]',b.lines);
  for(const edge of b.edges)edge.path=paths[edge.index]||$('[data-edge="'+edge.index+'"]',b.lines);
  b.map=$('#mini');
  b.map.innerHTML='<g data-overview>'+Array.from(b.cards,([id])=>`<rect data-tile="${id}" rx="11"/>`).join('')+
    '<rect data-viewport rx="12" fill="#4da3ff" fill-opacity=".08" stroke="#70b8ff"/></g>';
  b.mapGroup=$('[data-overview]',b.map);b.viewport=$('[data-viewport]',b.map);
  const tiles=$$('[data-tile]',b.map);
  let i=0;
  for(const card of b.cards.values()){
    card.tile=tiles[i++]||$('[data-tile="'+card.node.id+'"]',b.map);
    tilePosition(card);tileTone(card);attachPoster(card);
  }
  b.bounds=scanBounds();
  for(const edge of b.edges)paintWire(edge);
  b.focus=selected;
}
function attachPoster(card){
  const asset=board.assets.get(card.node.asset);
  if(asset?.type==='video'){
    card.preview=card.el?.querySelector?.('[data-preview]');
    canvasPosters.attach(card.preview,asset,board.el);
  }
}
function scanBounds(){
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const c of board.cards.values()){
    x=Math.min(x,c.x);y=Math.min(y,c.y);
    right=Math.max(right,c.x+WIDTH);bottom=Math.max(bottom,c.y+c.h);
  }
  return x===Infinity?{x:0,y:0,w:WIDTH,h:220}:{x,y,w:right-x,h:bottom-y};
}
function rectOf(n){
  const r=board?.cards.get(n.id);
  return {x:r?.x??n.x,y:r?.y??n.y,w:WIDTH,h:r?.h??200};
}
function bounds(){return board?.bounds||{x:0,y:0,w:WIDTH,h:220}}
function draw(){
  const nodes=currentNodes(),initial=views[chapterKey()],el=$('#surface');
  if(drag)cancelCanvasAction();
  cancelPaint();
  board={el,world:$('#world'),project:p,chapter,width:el.clientWidth,height:el.clientHeight,
    drawer:$('#right')?.offsetWidth||0,zoom:$('#zoomValue'),hint:$('#linkHint'),
    nodes:new Map(p.nodes.map(n=>[n.id,n])),defs:new Map(p.defs.map(d=>[d.id,d])),
    assets:new Map(p.assets.map(a=>[a.id,a]))};
  createBoard(nodes);
  $('#empty').hidden=!!nodes.length;
  $('#crumb').innerHTML=h(chapterTitle(chapter))+'<span>'+nodes.length+' 个节点</span>';
  board.hint.hidden=!connect;
  if(!initial||initial.width!==canvasWidth()||initial.height!==board.height)fit(false);
  else updateView();
}
// Fast path for title/body/option-label edits: replace just the edited card.
// Its old incident edges and keyed mini-map tile stay alive.
function refreshCard(id=selected){
  const card=board?.cards.get(id);
  if(!card||card.node.exits.length!==card.out.length||card.node.exits.some((e,i)=>e!==card.out[i].exit)){
    draw();return;
  }
  canvasPosters.detach(card.preview);
  const before=card.h;
  card.el.outerHTML=nodeCard(card.node);
  card.el=cardElement(id);measureCard(card);attachPoster(card);
  for(const edge of card.incident){
    if(edge.target===card&&edge.port)edge.port.title='连至 '+card.node.title+' · 拖动重连，右键断开';
    paintWire(edge);
  }
  if(card.h!==before){
    tilePosition(card);board.bounds=scanBounds();mini();
  }
}
function canvasMoved(){
  if(!board)return;
  board.bounds=scanBounds();mini();
}
function fittedView(b,width,height){
  const top=66,bottom=height>690?120:96;
  const ideal=Math.min((width-62)/b.w,(height-top-bottom)/b.h);
  const z=Math.max(.06,Math.min(1.16,Math.floor(ideal*100)/100));
  return {width,height,x:(width-z*b.w)/2-z*b.x,y:top+(height-top-bottom-z*b.h)/2-z*b.y,z};
}
function fit(store=true){
  if(!board)return;
  const b=board;
  b.width=b.el.clientWidth;b.height=b.el.clientHeight;b.drawer=$('#right')?.offsetWidth||0;
  views[chapterKey()]=fittedView(bounds(),canvasWidth(),b.height);
  updateView();if(store)save();
}
function zoom(next,x,y,defer=false){
  if(!board)return;
  const v=view();
  x??=canvasWidth()/2;y??=board.height/2;
  // Retain sub-percent trackpad deltas, even at very small zoom levels.
  const z=Math.min(2,Math.max(.06,Math.round(next*1e6)/1e6));
  if(z===v.z)return;
  v.x=x-(x-v.x)*z/v.z;v.y=y-(y-v.y)*z/v.z;v.z=z;
  if(defer){paintNeeded=true;queuePaint()}
  else{updateView();rememberView()}
}
let viewSave;
function rememberView(){clearTimeout(viewSave);viewSave=setTimeout(()=>{viewSave=undefined;save()},350)}
function updateView(){
  const v=view(),b=board;
  v.width=canvasWidth();v.height=b.height;
  const x=Math.round(v.x*100)/100,y=Math.round(v.y*100)/100;
  b.world.style.transform=`translate3d(${x}px,${y}px,0) scale(${v.z})`;
  b.el.style.backgroundPosition=(x-1)+'px '+(y-1)+'px';
  if(b.zoomLevel!==v.z){
    b.zoomLevel=v.z;
    const grid=Math.max(9,22*v.z);
    b.el.style.backgroundSize=grid+'px '+grid+'px';
    const label=Math.round(v.z*100)+'%';
    if(b.zoom.textContent!==label)b.zoom.textContent=label;
  }
  mini();
}
function curve(x1,y1,x2,y2,from,to){
  const dx=Math.max(42,Math.abs(x2-x1)*.55);
  if(x2>=x1){
    if(from&&to&&board?.cards&&x2-x1>WIDTH*.55){
      const blockers=[];
      for(const c of board.cards.values()){
        if(c===from||c===to||c.x+WIDTH<=x1+14||c.x>=x2-14)continue;
        const cx=c.x+WIDTH/2,t=(cx-x1)/Math.max(1,x2-x1),ly=y1+(y2-y1)*t;
        if(ly>=c.y-18&&ly<=c.y+c.h+18)blockers.push(c);
      }
      if(blockers.length){
        const topEdge=Math.min(...blockers.map(c=>c.y))-28;
        const botEdge=Math.max(...blockers.map(c=>c.y+c.h))+28;
        const midY=(y1+y2)/2,by=Math.abs(midY-topEdge)<=Math.abs(botEdge-midY)?topEdge:botEdge;
        const mx=Math.round((Math.min(...blockers.map(c=>c.x))+Math.max(...blockers.map(c=>c.x+WIDTH)))/2);
        const d1=Math.max(36,(mx-x1)*.5),d2=Math.max(36,(x2-mx)*.5);
        return `M${x1} ${y1}C${x1+d1} ${y1} ${mx-d1} ${by} ${mx} ${by}C${mx+d2} ${by} ${x2-d2} ${y2} ${x2} ${y2}`;
      }
    }
    return `M${x1} ${y1}C${x1+dx} ${y1} ${x2-dx} ${y2} ${x2} ${y2}`;
  }
  // Return routes use two complete cubics. Each has two control points
  // AND an endpoint. Route outside both cards when their y ranges overlap.
  let y=Math.abs(y2-y1)<175?Math.min(y1,y2)-180:(y1+y2)/2;
  if(from&&to){
    const top=Math.min(from.y,to.y),bottom=Math.max(from.y+from.h,to.y+to.h);
    const upper=Math.min(from.y+from.h,to.y+to.h),lower=Math.max(from.y,to.y);
    y=lower-upper>36?(lower+upper)/2:
      (y1+y2<top+bottom?top-38:bottom+38);
  }
  return `M${x1} ${y1}C${x1+64} ${y1} ${x1+64} ${y} ${x1} ${y}H${x2}C${x2-64} ${y} ${x2-64} ${y2} ${x2} ${y2}`;
}
function paintWire(edge,cursor){
  const {source:s,target:t,path}=edge;
  const active=!!cursor||connect?.nid===s.node.id&&connect?.eid===edge.exit.id;
  const point=cursor||(t?{x:t.x+t.input.x,y:t.y+t.input.y}:null);
  attr(path,'d',point?curve(s.x+edge.dx,s.y+edge.dy,point.x,point.y,s,cursor?null:t):'');
  attr(path,'stroke',active||s.node.id===selected?'#5ac8fa':t?.node.id===selected?'#3b84c4':'#636670');
  attr(path,'opacity',active||s.node.id===selected||t?.node.id===selected?'1':'.72');
  attr(path,'stroke-dasharray',active?'6 5':'none');
}
function tileTone(c){
  const chosen=c.node.id===selected;
  attr(c.tile,'fill',chosen?'#5ac8fa':'#8e8e98');
  attr(c.tile,'opacity',chosen?'.97':'.63');
}
function tilePosition(c){
  attr(c.tile,'x',c.x);attr(c.tile,'y',c.y);attr(c.tile,'width',WIDTH);attr(c.tile,'height',c.h);
}
function mini(){
  if(!board)return;
  const b=bounds(),v=view(),left=-v.x/v.z,top=-v.y/v.z;
  const w=canvasWidth()/v.z,hh=board.height/v.z;
  const x=Math.min(b.x,left),y=Math.min(b.y,top);
  const width=Math.max(b.x+b.w,left+w)-x,height=Math.max(b.y+b.h,top+hh)-y;
  const s=Math.min(138/width,79/height),ox=(154-width*s)/2-x*s,oy=(95-height*s)/2-y*s;
  miniTransform={ox,oy,s};
  attr(board.mapGroup,'transform',`translate(${ox} ${oy}) scale(${s})`);
  const frame=board.viewport;
  attr(frame,'x',left);attr(frame,'y',top);attr(frame,'width',w);attr(frame,'height',hh);attr(frame,'stroke-width',1/s);
}
function locate(id,center=true){
  const n=board?.nodes.get(id)||byId(p.nodes,id);
  if(!n)return;
  closeModal();closePop();clearWire();
  const rebuild=chapter!==n.chapter||!board?.cards.has(id);
  const filtered=query||collapsed.has(n.chapter);
  query='';$('#query').value='';collapsed.delete(n.chapter);
  if(rebuild){chapter=n.chapter;selected=id;refresh()}
  else{
    if(filtered)outline();
    selectOnly(id,false);
  }
  setInspectorOpen(true,!center);
  const v=view(),r=rectOf(n);
  if(center){
    v.z=Math.max(v.z,.86);
    v.x=canvasWidth()/2-(r.x+r.w/2)*v.z;
    v.y=board.height/2-(r.y+r.h/2)*v.z;
    updateView();
  }
  rememberView();
}
function selectOnly(id,reveal=true){
  if(!board?.cards.has(id))return;
  const previous=board.focus;
  const changed=previous!==id;
  selected=id;board.focus=id;
  if(changed){
    for(const key of [previous,id]){
      const card=board.cards.get(key);if(!card)continue;
      card.el.classList.toggle('selected',key===id);
      const item=$('#tree .tree-node[data-id="'+key+'"]');
      item?.classList.toggle('chosen',key===id);
      tileTone(card);
      for(const edge of card.incident)paintWire(edge);
    }
  }
  if(reveal)setInspectorOpen(true);
  else if(changed&&isInspectorOpen())inspect();
}
function clearWire(){
  const edge=board?.pending;
  connect=null;
  if(!board)return;
  if(edge){
    edge.port?.classList.remove('pending');board.pending=null;
    paintWire(edge);
  }
  board.hover?.classList.remove('link-target');board.hover=null;
  board.el.classList.remove('wiring');board.hint.hidden=true;
}
function finishLink(nid){
  const source=board?.nodes.get(connect?.nid),e=source?.exits.find(exit=>exit.id===connect.eid);
  const target=board?.nodes.get(nid);
  if(!e||!target)return;
  clearWire();
  if(e.target===nid)return;
  commit(()=>{e.target=nid;selected=source.id;chapter=source.chapter});
  toast('已连接到「'+target.title+'」');
}
function queuePaint(){
  if(paintRequest)return;
  if(typeof requestAnimationFrame==='function')paintRequest=requestAnimationFrame(paintCanvas);
  else paintCanvas();
}
function cancelPaint(){
  if(paintRequest)cancelAnimationFrame(paintRequest);
  paintRequest=0;paintNeeded=false;lastPointer=null;wheelBounds=null;
}
function flushCanvas(){
  if(!lastPointer&&!paintNeeded)return;
  if(paintRequest)cancelAnimationFrame(paintRequest);
  paintCanvas();
}
function paintCanvas(){
  const e=lastPointer,d=drag;
  paintRequest=0;lastPointer=null;wheelBounds=null;
  if(!board)return;
  if(e&&d){
    const dx=e.clientX-d.cx,dy=e.clientY-d.cy,v=view();
    if(d.type==='map')panMini(e);
    if(d.type==='pan'){v.x=d.x+dx;v.y=d.y+dy;updateView()}
    if(d.type==='move'){
      const c=d.card,tx=Math.round(dx/v.z),ty=Math.round(dy/v.z);
      c.x=d.x+tx;c.y=d.y+ty;
      c.el.style.transform=`translate3d(${tx}px,${ty}px,0)`;
      for(const edge of c.incident)paintWire(edge);
      tilePosition(c);
      const b=board.bounds,left=Math.min(b.x,c.x),top=Math.min(b.y,c.y);
      if(left<b.x||top<b.y||c.x+WIDTH>b.x+b.w||c.y+c.h>b.y+b.h){
        board.bounds={x:left,y:top,w:Math.max(b.x+b.w,c.x+WIDTH)-left,h:Math.max(b.y+b.h,c.y+c.h)-top};
        mini();
      }
    }
    if(d.type==='link'){
      const hover=document.elementFromPoint(e.clientX,e.clientY)?.closest('.node')||null;
      if(hover!==board.hover){
        board.hover?.classList.remove('link-target');
        hover?.classList?.add('link-target');board.hover=hover?.classList?hover:null;
      }
      paintWire(d.edge,world(e.clientX,e.clientY,d.bounds));
    }
  }
  if(paintNeeded){
    paintNeeded=false;
    updateView();rememberView();
  }
}
function onPointer(e){
  if(drag||![0,1].includes(e.button)||e.target.closest('[data-do],.canvas-tools,#zoomTools,#empty'))return;
  flushCanvas();closePop();
  const card=e.target.closest('.node'),wire=e.target.closest('.out'),v=view(),b=board;
  const c=b.cards.get(card?.dataset.node),n=c?.node;
  const start={cx:e.clientX,cy:e.clientY,pointer:e.pointerId};
  if(e.target.closest('#mini')){
    drag={...start,type:'map',...miniTransform,bounds:b.map.getBoundingClientRect()};panMini(e);return;
  }
  const pan=hand||space||e.button===1;
  if(connect&&n&&!wire&&!pan){finishLink(n.id);return}
  if(wire&&n&&!pan){
    const edge=c.out.find(t=>t.exit.id===wire.dataset.wire);
    if(!edge)return;
    const bounds=b.el.getBoundingClientRect();
    if(b.pending===edge){clearWire();return}
    clearWire();connect={nid:n.id,eid:wire.dataset.wire};b.pending=edge;
    drag={...start,type:'link',edge,bounds};
    wire.classList.add('pending');b.el.classList.add('wiring');b.hint.hidden=false;
    paintWire(edge);e.preventDefault();return;
  }
  if(connect&&!pan)clearWire();
  const moveNode=n&&!pan;
  drag={...start,type:moveNode?'move':'pan',card:c,x:moveNode?n.x:v.x,y:moveNode?n.y:v.y};
  if(moveNode)selectOnly(n.id,false);
  e.preventDefault();
}
function panMini(e){
  const r=drag.bounds,v=view();
  const x=((e.clientX-r.left)*154/r.width-drag.ox)/drag.s,y=((e.clientY-r.top)*95/r.height-drag.oy)/drag.s;
  v.x=canvasWidth()/2-x*v.z;v.y=board.height/2-y*v.z;updateView();
}
function onMove(e){
  if(!drag||(drag.pointer!=null&&drag.pointer!==e.pointerId))return;
  const dx=e.clientX-drag.cx,dy=e.clientY-drag.cy;
  if(drag.type!=='map'&&!drag.moved&&Math.hypot(dx,dy)<3)return;
  if(!drag.moved){
    drag.moved=true;
    if(drag.type==='move'||drag.type==='pan')board.el.classList.add('moving');
    if(drag.pointer!=null&&board.el.setPointerCapture){
      try{board.el.setPointerCapture(drag.pointer)}catch{}
    }
  }
  lastPointer=e;queuePaint();
}
function releasePointer(d){
  if(d?.pointer!=null&&board?.el.hasPointerCapture?.(d.pointer))board.el.releasePointerCapture(d.pointer);
}
function cancelCanvasAction(){
  flushCanvas();const d=drag;drag=null;
  if(d){
    releasePointer(d);board.el.classList.remove('moving');
    if(d.type==='move'&&d.moved){
      const c=d.card;c.x=d.x;c.y=d.y;c.el.style.transform='';
      for(const edge of c.incident)paintWire(edge);
      tilePosition(c);canvasMoved();
    }
  }
  if(connect)clearWire();
  else if(!d)setInspectorOpen(false);
}
function onUp(e){
  if(!drag||(drag.pointer!=null&&drag.pointer!==e.pointerId))return;
  if(e.type==='pointercancel'){cancelCanvasAction();return}
  flushCanvas();
  const d=drag;drag=null;releasePointer(d);
  board.el.classList.remove('moving');
  if(d.type==='link'&&d.moved){
    const t=document.elementFromPoint(e.clientX,e.clientY)?.closest('.node');
    if(t)finishLink(t.dataset.node);else clearWire();
  }else if(d.type==='move'&&d.moved){
    const c=d.card;
    c.el.style.left=c.x+'px';c.el.style.top=c.y+'px';c.el.style.transform='';
    if(c.x!==d.x||c.y!==d.y)commit(()=>{c.node.x=c.x;c.node.y=c.y},false,'move');
    else canvasMoved();
  }else if(d.type==='move'){
    selectOnly(d.card.node.id,true);rememberView();
  }else if(d.moved||d.type==='map')rememberView();
}
function canvasEvents(){
  const el=$('#surface');
  el.addEventListener('pointerdown',onPointer);
  el.addEventListener('wheel',e=>{
    e.preventDefault();if(drag||!board)return;
    if(e.shiftKey||(!e.ctrlKey&&Math.abs(e.deltaX)>Math.abs(e.deltaY))){
      view().x-=e.shiftKey?e.deltaY||e.deltaX:e.deltaX;
    }else{
      wheelBounds??=el.getBoundingClientRect();
      zoom(view().z*Math.exp(-e.deltaY*(e.deltaMode===1 ? .04 : .002)),e.clientX-wheelBounds.left,e.clientY-wheelBounds.top,true);
    }
    paintNeeded=true;queuePaint();
  },{passive:false});
  el.addEventListener('contextmenu',e=>{
    e.preventDefault();const n=e.target.closest('.node'),w=e.target.closest('.out');
    if(w){
      const exit=board.nodes.get(n.dataset.node).exits.find(x=>x.id===w.dataset.wire);
      clearWire();if(exit.target)commit(()=>exit.target='');return;
    }
    if(n) nodeMenu(n.dataset.node,e);
    else addMenu(e,world(e.clientX,e.clientY));
  });
  el.addEventListener('dblclick',e=>{
    if(e.target.closest('.node')&&!e.target.closest('button')){
      if(document.body.classList.contains('focus-mode'))focusCanvasMode();
      setInspectorOpen(true);
      if(typeof showProperty==='function')showProperty('content');
      $('#nodeTitle')?.focus();
    }
  });
  el.ondragover=e=>e.preventDefault();
  el.ondrop=e=>{
    e.preventDefault();const type=e.dataTransfer.getData('application/yingzhi');
    if(type==='battleNode'||Object.hasOwn(M.types,type))createNode(type,world(e.clientX,e.clientY));
  };
}

// Source positions remain absolute. A cut belongs to one media occurrence,
// including when the same source file is reused several times in a node.
function cutNeighbors(project,n,index){
  const ids=C.mediaIds(n),list=[];
  function append(node,i,desc){
    if(!node)return;
    const asset=byId(project.assets,C.mediaIds(node)[i]);
    if(asset&&!['image','video'].includes(asset.type))return;
    if(asset)list.push({id:node.id,index:i,label:desc+' · '+asset.name,asset,start:node.cuts?.find(c=>c.clip===i)?.start??0,end:node.cuts?.find(c=>c.clip===i)?.end??null});
  }
  if(index+1<ids.length)append(n,index+1,'下一段');
  for(const e of n.exits)append(byId(project.nodes,e.target),0,e.label||M.labels[e.kind]);
  return list;
}
function writeCut(n,clip,start,end){
  const cuts=(n.cuts||[]).filter(q=>q.clip!==clip);
  if(start||end!==null)cuts.push({clip,start,end});
  if(cuts.length)n.cuts=cuts.sort((a,b)=>a.clip-b.clip);
  else delete n.cuts;
}
function openCutEditor(index=0){
  const node=current(),asset=node&&byId(p.assets,C.mediaIds(node)[index]);
  if(asset?.type!=='video')return toast('请先绑定有效视频');
  const saved=node.cuts?.find(c=>c.clip===index)||{start:0,end:null};
  const adjacent=cutNeighbors(p,node,index);
  const button=(key,label)=>`<button type="button" class="cut-${key}">${label}</button>`;
  modal('视频切点 · 第 '+(index+1)+' 段',`<section class="cut-editor">
    <div class="cut-pair">
      <div><div class="row"><strong>本段</strong><span class="truncate">${h(asset.name)}</span></div>
        <div class="cut-frame"><video playsinline muted preload="auto"></video></div>
        <div class="row">${button('play','播放')}<input class="cut-seek" aria-label="原片定位" type="range" min="0" max="1" step="0.001" value="0" disabled><output>0.000 秒</output></div>
      </div>
      <div><div class="row"><strong>接入画面</strong>${adjacent.length?`<select class="cut-target" aria-label="接缝参考目标">${options(adjacent.map((a,i)=>[i,a.label]),0)}</select>`:''}</div>
        <div class="cut-frame cut-next"></div>
        <p class="cut-note"></p>
      </div>
    </div>
    <div class="cut-fields">
      <label>入点（原片秒）<input type="number" min="0" step="0.001" class="cut-start" value="${saved.start}"></label>
      ${button('in','取当前入点')}
      <label>出点（原片秒）<input type="number" min="0" step="0.001" class="cut-end" value="${saved.end??''}" placeholder="片尾"></label>
      ${button('out','取当前出点')}
    </div>
    <p class="cut-info" role="status"></p>
    <div class="row wrap">${button('reset','还原全片')}${button('range','试播选段')}${adjacent.length?button('join','试接前后各 1 秒'):''}
    <span class="spacer"></span>${btn('close','','取消')}<button type="button" class="cut-apply primary">应用切点</button></div>
    <p class="hint">静音对照动作方向、构图和光线。右侧只预看目标入点，不执行分支或条件。字幕、热区与主视频使用原片秒数，裁掉的部分不会触发。序列连播，跨节点仍需走出口。</p>
  </section>`,920);
  const dialog=$('#modal'),root=$('.cut-editor',dialog),find=sel=>$(sel,root);
  const a=find('video'),start=find('.cut-start'),end=find('.cut-end');
  const slider=find('.cut-seek'),note=find('.cut-info'),next=find('.cut-next');
  let b,second,frame,job='',serial=0,disposed=false;
  const valid=()=>!disposed&&root.isConnected&&current()===node&&dialog.open;
  const duration=()=>Number.isFinite(a.duration)&&a.duration>0?a.duration:asset.duration;
  const values=()=>({start:start.value===''?NaN:Number(start.value),end:end.value===''?null:Number(end.value)});
  function info(){
    const cut=values(),d=duration(),limit=cut.end??d;
    const ok=C.validVideoCut({...cut,clip:index})&&(!d||cut.start<d&&limit<=d+.001);
    note.classList.toggle('bad',!ok);
    note.textContent=!ok?'确认入点小于出点，且没有超出素材时长。':
      d?'选段 '+(limit-cut.start).toFixed(3)+' 秒　/　原片 '+d.toFixed(3)+' 秒':'未取得时长，请在检查中核对。';
    find('.cut-apply').disabled=!ok;
    return ok;
  }
  function stop(){
    serial++;
    job='';cancelAnimationFrame(frame);frame=0;
    a.pause();b?.pause?.();
    find('.cut-play').textContent='播放';
    root.dataset.side='';
  }
  function position(v,t){
    if(!Number.isFinite(t)||t<0)return;
    try{v.currentTime=t}catch{note.textContent='请等视频载入后再定位。'}
  }
  function loadNext(i){
    stop();
    if(b){b.removeAttribute('src');b.load?.();b.remove()}
    second=adjacent[i];
    find('.cut-note').textContent=second?'从目标 '+second.start.toFixed(3)+' 秒开始。':'追加下一段画面，或连到有图片、视频的节点后可试接。';
    if(!second)return;
    b=document.createElement(second.asset.type==='image'?'img':'video');
    if(second.asset.type==='video'){
      b.muted=true;b.playsInline=true;b.preload='auto';
      const el=b;
      b.onloadedmetadata=()=>{if(valid()&&el===b)position(el,second.start)};
    }
    const owner=b;
    b.onerror=()=>{if(valid()&&owner===b)find('.cut-note').textContent='目标画面未能加载，请复核素材。'};
    next.append(b);b.src=assetURL(second.asset);
  }
  function play(v){
    const t=serial;
    v.play().catch(()=>{if(valid()&&t===serial){stop();note.textContent='无法试播，请检查视频编码。'}});
  }
  function watch(){
    if(!valid())return;
    const t=a.currentTime||0,cut=values(),limit=cut.end??duration();
    find('output').textContent=t.toFixed(3)+' 秒';slider.value=String(t);
    if(job==='next'){
      if(b.ended||b.currentTime>=Math.min(second.start+1,second.end??Infinity))stop();
    }else if(job&&(a.ended||job!=='all'&&t>=limit)){
      a.pause();
      if(job==='join'&&b){
        root.dataset.side='next';
        if(second.asset.type==='video'){
          job='next';position(b,second.start);play(b);
        }else{
          job='';find('.cut-play').textContent='播放';
          note.textContent='已接到目标图片。';
        }
      }else stop();
    }
    if(job&&!frame)frame=requestAnimationFrame(()=>{frame=0;watch()});
  }
  function run(mode){
    const running=!!job;stop();
    if(running&&mode==='all')return;
    if(!info()||!duration())return;
    const cut=values();
    if(mode!=='all'){
      position(a,mode==='join'?Math.max(cut.start,(cut.end??duration())-1):cut.start);
      if(second?.asset.type==='video')position(b,second.start);
    }
    job=mode;root.dataset.side='source';
    find('.cut-play').textContent='暂停';play(a);
    frame=requestAnimationFrame(()=>{frame=0;watch()});
  }
  a.onloadedmetadata=()=>{
    if(!valid())return;
    slider.disabled=false;slider.max=String(duration());
    position(a,Math.min(saved.start,duration()));info();watch();
  };
  a.ontimeupdate=watch;a.onended=watch;
  a.onerror=()=>{if(valid()){stop();note.textContent='本段视频无法解码，请在素材库中替换原片。'}};
  slider.oninput=()=>{stop();position(a,Number(slider.value));watch()};
  start.oninput=end.oninput=()=>{stop();info()};
  start.onchange=()=>position(a,values().start);
  end.onchange=()=>position(a,Math.max(0,(values().end??duration())-.035));
  find('.cut-in').onclick=()=>{stop();start.value=a.currentTime.toFixed(3);info()};
  find('.cut-out').onclick=()=>{stop();end.value=a.currentTime.toFixed(3);info()};
  find('.cut-reset').onclick=()=>{stop();start.value='0';end.value='';position(a,0);info()};
  find('.cut-play').onclick=()=>run('all');find('.cut-range').onclick=()=>run('range');
  if(adjacent.length){
    find('.cut-join').onclick=()=>run('join');
    find('.cut-target').onchange=e=>loadNext(Number(e.target.value));
  }
  function onClose(){if(!root.isConnected||!dialog.open)clean()}
  function clean(){
    if(disposed)return;
    disposed=true;stop();
    for(const el of [a,b])if(el){el.removeAttribute('src');el.load?.()}
    dialog.removeEventListener('close',onClose);
  }
  find('.cut-apply').onclick=()=>{
    if(!valid()||!info())return;
    const {start:from,end:to}=values();
    clean();closeModal();
    if(saved.start!==from||saved.end!==to)commit(()=>writeCut(node,index,from,to));
  };
  dialog.addEventListener('close',onClose);
  a.muted=true;a.src=assetURL(asset);
  loadNext(0);info();
}

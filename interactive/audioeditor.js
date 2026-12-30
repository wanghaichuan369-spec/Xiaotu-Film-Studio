// Audio source positions are seconds relative to the uncut file. The strip
// above the waveform is in sequence time, including the silence before clips.
const aeTools=(()=>{
  const ms=t=>Math.round(t*1000)/1000;
  const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
  const fresh=asset=>({asset,trimIn:0,trimOut:null,delay:0,volume:1});
  function time(t){
    if(!Number.isFinite(t))return '—';
    const ticks=Math.max(0,Math.round(t*1000));
    const pad=(n,d=2)=>String(n).padStart(d,'0');
    return pad(Math.floor(ticks/60000))+':'+pad(Math.floor(ticks/1000)%60)+'.'+pad(ticks%1000,3);
  }
  function span(s,duration){
    if(!s)return null;
    const end=s.trimOut??duration;
    return Number.isFinite(end)?Math.max(0,end-s.trimIn):null;
  }
  // Preserve both polarities and narrow transients across all channels.
  // No decorative noise or inferred waveform when PCM decoding is absent.
  function envelope(buffer,bins=2048){
    if(!(buffer.length>0&&buffer.numberOfChannels>0&&buffer.duration>0&&Number.isFinite(buffer.duration)))throw Error('音频没有可解码的采样');
    const count=Math.min(buffer.length,bins),low=new Float32Array(count),high=new Float32Array(count);
    low.fill(Infinity);high.fill(-Infinity);
    let peak=0;
    for(let c=0;c<buffer.numberOfChannels;c++){
      const values=buffer.getChannelData(c);
      for(let b=0;b<count;b++){
        const left=Math.floor(b*buffer.length/count),right=Math.floor((b+1)*buffer.length/count);
        let min=low[b],max=high[b];
        for(let i=left;i<right;i++){
          const v=values[i];
          if(v<min)min=v;
          if(v>max)max=v;
        }
        low[b]=min;high[b]=max;peak=Math.max(peak,Math.abs(min),Math.abs(max));
      }
    }
    return {low,high,peak};
  }
  function draw(canvas,wave){
    const ctx=canvas.getContext('2d');
    if(!ctx)return false;
    const {width:w,height:h}=canvas,mid=h/2;
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle='#886541';ctx.fillRect(0,mid,w,1);
    if(wave.peak<=0)return true;
    const gain=(mid-10)/wave.peak,step=w/wave.low.length;
    ctx.fillStyle='#eeb764';
    for(let i=0;i<wave.low.length;i++){
      const hi=wave.high[i],lo=wave.low[i];
      if(hi||lo)ctx.fillRect(i*step,mid-hi*gain,Math.ceil(step),Math.max(1,(hi-lo)*gain));
    }
    return true;
  }
  function pointer(box,clientX,length){
    if(!(box.width>0&&Number.isFinite(length)&&length>0))return null;
    return clamp(ms((clientX-box.left)*length/box.width),0,length);
  }
  function trim(s,side,t,duration){
    if(!Number.isFinite(duration)||duration<=0||!Number.isFinite(t))return;
    const max=s.trimOut??duration;
    if(side==='in')s.trimIn=clamp(t,0,Math.max(0,ms(Math.min(max,duration)-.001)));
    else if(side==='out'){
      const end=clamp(t,Math.min(duration,ms(s.trimIn+.001)),duration);
      s.trimOut=end>=duration?null:end;
    }
  }
  function problem(s,duration){
    if(![s.trimIn,s.volume,s.delay].every(Number.isFinite)||s.trimIn<0||s.volume<0||s.volume>1||s.delay<0||s.delay>3600)return '请检查入点、段前静音和音量。';
    if(s.trimOut!==null&&(!Number.isFinite(s.trimOut)||s.trimOut<=s.trimIn))return '出点必须晚于入点。';
    if(duration>0&&s.trimIn>=duration)return '入点须早于音频末尾。';
    if(duration>0&&s.trimOut!==null&&s.trimOut>duration+.001)return '出点超出音频时长，可清空出点以使用文件末尾。';
    return '';
  }
  function timelineEnd(s){
    const raw=s.at+(s.trimOut-s.trimIn),rounded=Math.round(raw*1e9)/1e9;
    return rounded>s.at&&Number.isFinite(rounded)?rounded:raw;
  }
  function timeline(clips){
    const rows=[],pairs=[],entries=clips.map((s,i)=>({i,start:s.at,end:timelineEnd(s)}))
      .sort((a,b)=>a.start-b.start||a.i-b.i);
    const visible=new Set();
    for(const e of entries){
      let row=rows.findIndex(end=>end<=e.start);
      if(row<0)row=rows.length;
      rows[row]=e.end;e.row=row;
      for(const a of visible){
        if(a.end<=e.start){visible.delete(a);continue}
        pairs.push({earlier:a.i,later:e.i,start:e.start,end:Math.min(e.end,a.end),
          nested:e.end<a.end,fade:clips[e.i].crossfade});
      }
      visible.add(e);
    }
    return {rows:rows.length,total:rows.reduce((max,x)=>Math.max(max,x),0),entries,pairs};
  }
  function toTimeline(clips,durations){
    let end=0;
    return clips.map((s,i)=>{
      const trimOut=s.trimOut??durations.get(s.asset);
      const error=problem({...s,trimOut},durations.get(s.asset));
      if(error||!Number.isFinite(trimOut))throw Error('第 '+(i+1)+' 段 · '+(error||'请先填写出点，无法读取音频时长。'));
      const at=end+s.delay;
      if(at>86400)throw Error('第 '+(i+1)+' 段起点超过 24 小时，请先缩短音轨。');
      end=timelineEnd({at,trimOut,trimIn:s.trimIn});
      return {...s,at,trimOut,delay:0,crossfade:false};
    });
  }
  function toSequential(clips){
    let end=0;
    return timeline(clips).entries.map(e=>{
      const {at,crossfade,...part}=clips[e.i];
      part.delay=Math.max(0,at-end);
      if(part.delay>3600)throw Error('存在超过一小时的段前静音，请先缩短间隔。');
      end+=part.delay+(part.trimOut-part.trimIn);
      return part;
    });
  }
  // Each pair has its own GainNode in series. Consecutive gains multiply
  // exactly even when three or more clips overlap. A cue nested completely
  // inside another hands the sound back to that earlier cue at its end.
  function ramp(pair,index){
    const lo=index===pair.later?0:1,hi=1-lo;
    return pair.nested?[[pair.start,lo],[(pair.start+pair.end)/2,hi],[pair.end,lo]]:
      [[pair.start,lo],[pair.end,hi]];
  }
  function rampValue(points,t){
    if(t<=points[0][0])return points[0][1];
    for(let k=1;k<points.length;k++){
      const [a,x]=points[k-1],[b,y]=points[k];
      if(t<=b)return x+(y-x)*(t-a)/(b-a);
    }
    return points.at(-1)[1];
  }
  return {ms,clamp,fresh,time,span,envelope,draw,pointer,trim,problem,timeline,toTimeline,toSequential,ramp,rampValue};
})();

function editAudioTrack(kind,segmentIndex=0){
  const node=current();
  if(!acceptsClips(node)||!Object.hasOwn(laneNames,kind))return;
  const {ms,clamp,fresh,time,span,envelope,draw,pointer,trim,problem,timeline,toTimeline,toSequential,ramp,rampValue}=aeTools;
  const cue=node.tracks?.[kind],base=cue?.asset?cue:defaultLaneSettings(kind);
  const clips=structuredClone(C.trackSegments(cue)),before=JSON.stringify(clips);
  const library=p.assets.filter(a=>a.type==='audio'),choices=library.map(a=>[a.id,a.name]);
  const lengths=new Map(library.filter(a=>Number.isFinite(a.duration)&&a.duration>0).map(a=>[a.id,a.duration]));
  let index=clamp(segmentIndex,0,Math.max(0,clips.length-1)),context=null,decoded=null,loading=0;
  let cursor=0,drag=null,closed=false,source=null,gainNode=null,frame=0,run=0,token=0;
  let free=cue?.layout==='timeline',zoom=1,placement=null,secondsPerWidth=10,
    timelineHead=0,audition=[],converting=false;
  const action=(key,ic,label,cls='')=>`<button type="button" class="ae-${key} ${cls}">${ic?icon(ic,15):''}${label}</button>`;
  modal(laneNames[kind]+' · '+node.title,`
    <div class="ae-editor">
      <div class="ae-row">
        <strong class="ae-mode">片段序列</strong>
        ${action('convert','fork','切换自由时间线')}
        <small class="ae-total"></small><span class="spacer"></span>
        <select aria-label="追加音频素材" class="ae-choice">${options(choices,choices[0]?.[0]||'',library.length?undefined:'请先在音频库导入素材')}</select>
        ${action('add','plus','追加片段')}
      </div>
      <div class="ae-list" aria-label="按顺序播放的音频片段"></div>
      <div class="ae-lane" aria-label="本轨时长分布"></div>
      <section class="ae-placement" hidden>
        <div class="ae-row ae-scale">
          <small>横向拖动片段。下移的行仍属同一音轨。</small>
          <span class="spacer"></span>
          ${action('smaller','minus','缩小')}${action('fit','fit','适配')}${action('larger','plus','放大')}
        </div>
        <div class="ae-scroll">
          <div class="ae-board" role="group" aria-label="自由时间线，点击空白处定位，拖动片段调整开始时间"></div>
        </div>
        <div class="ae-row ae-overlap">
          <div class="ae-pairs"></div><span class="spacer"></span>
          <output class="ae-clock"></output>${action('here','play','从游标听')}
        </div>
      </section>
      <div class="ae-row ae-tools">
        <span class="ae-number"></span><select class="ae-replace" aria-label="替换当前片段"></select>
        <span class="spacer"></span>
        ${action('left','left','前移')}${action('right','right','后移')}${action('duplicate','copy','复制')}${action('remove','trash','移除')}
      </div>
      <div class="ae-layout">
        <div class="ae-view">
          <div class="ae-row ae-source"><strong>源音频</strong><span class="ae-duration"></span><span class="spacer"></span><small class="ae-waveinfo"></small></div>
          <div class="ae-plot" tabindex="0" role="group" aria-label="点击或拖动波形定位，方向键移动试听位置">
            <canvas width="2048" height="336" hidden></canvas>
            <div class="ae-mask ae-before"></div><div class="ae-mask ae-after"></div>
            <div class="ae-window"></div>
            ${kind==='voice'?'<div class="ae-vad-overlay" hidden></div>':''}
            <div class="ae-cursor"></div>
            <span class="ae-handle ae-in" data-cut="in" title="拖动入点"></span>
            <span class="ae-handle ae-out" data-cut="out" title="拖动出点"></span>
            <span class="ae-empty" role="status"></span>
          </div>
          <div class="ae-ruler"></div>
          <div class="ae-row ae-playbar">
            ${action('play','play','试听选段')}${action('all','list','全轨试听')}${action('stop','','停止')}
            <span class="spacer"></span><output class="ae-time"></output>
          </div>
          ${kind==='voice'?`<section class="ae-vad">
            <div class="ae-row">
              <strong>语音区间</strong><small class="ae-vad-count"></small><span class="spacer"></span>
              ${action('vad-run','scan','重新检测')}${action('vad-add','plus','游标处新增')}
            </div>
            <div class="ae-vad-rail" role="group" aria-label="语音区间，拖动黄色边界可校正时间"></div>
            <div class="ae-vad-settings">
              <select class="ae-vad-choice" aria-label="选择语音区间"></select>
              <label>起点（秒）<input class="ae-vad-start" type="number" min="0" step="0.001"></label>
              <label>终点（秒）<input class="ae-vad-end" type="number" min="0" step="0.001"></label>
              ${action('vad-delete','trash','删除')}
            </div>
            <p class="ae-vad-info" role="status"></p>
            <small>彩色表示语音，深灰表示停顿。单击定位，拖动边界校正。应用后使用这份源音频的所有对白片段共用修改。</small>
          </section>`:''}
          <p class="ae-help">拖动两端裁剪。点击波形定位，方向键微调 0.01 秒。选段从游标试听，全轨从头播放一遍并包含段前静音。</p>
        </div>
        <div class="ae-panel">
          <div class="ae-row"><strong>片段参数</strong><span class="spacer"></span>${action('reset','undo','恢复全段','text-btn')}</div>
          <div class="ae-pair">
            <label>入点（秒）<input type="number" class="ae-start" step="0.001" min="0"></label>
            <label>出点（秒）<input type="number" class="ae-end" step="0.001" min="0" placeholder="文件末尾"></label>
            ${action('markin','','当前为入点')}${action('markout','','当前为出点')}
          </div>
          <div class="ae-row ae-length">保留时长<span class="spacer"></span><b></b></div>
          <label class="ae-offset">段前静音（秒）<input class="ae-delay" type="number" min="0" max="3600" step="0.001"></label>
          <div class="ae-place-fields" hidden>
            <label>时间线起点（秒）<input class="ae-at" type="number" min="0" max="86400" step=".001"></label>
            <label class="ae-switch"><input type="checkbox" class="ae-cross">与先播片段交叉淡化</label>
            <small class="ae-mix-note"></small>
          </div>
          <label class="ae-gain">片段音量<output></output><input class="ae-volume" type="range" min="0" max="100" step="1"></label>
          <small>试听音量为片段音量乘本轨音量（${Math.round(base.volume*100)}%）。淡入淡出、循环和跨节点续播请在剧情预览中核对。</small>
        </div>
      </div>
      <div class="ae-row ae-footer">
        <div role="status" class="ae-status"></div><span class="spacer"></span>
        ${btn('close','','取消')}${action('apply','check','应用到音轨','primary')}
      </div>
    </div>`,1100);
  const dialog=$('#modal'),root=$('.ae-editor',dialog),find=s=>$(s,root);
  const plot=find('.ae-plot'),canvas=find('canvas'),list=find('.ae-list'),strip=find('.ae-lane');
  const message=find('.ae-status'),empty=find('.ae-empty'),gain=find('.ae-volume');
  const active=()=>clips[index];
  const duration=()=>lengths.get(active()?.asset);
  const alive=()=>!closed&&dialog.open&&root.isConnected;
  const cache=new Map();
  const board=find('.ae-board'),scroll=find('.ae-scroll');

  // A single draft per source keeps repeated segments and references in
  // sync. Do not change the project or its undo history until Apply.
  const voiceDrafts=new Map();
  const voiceMode=kind==='voice',speechRail=voiceMode&&find('.ae-vad-rail');
  let selectedSpeech=0,speechDrag=null;
  const speechAsset=()=>byId(library,active()?.asset);
  const speechRecord=()=>voiceDrafts.get(active()?.asset)||speechAsset()?.vad;
  function paintSpeech(){
    if(!voiceMode)return;
    const file=speechAsset(),v=speechRecord(),valid=C.validVAD(v);
    const items=valid?v.intervals:[];
    const seconds=v?.duration||duration();
    selectedSpeech=clamp(selectedSpeech,0,Math.max(0,items.length-1));
    const region=items[selectedSpeech];
    find('.ae-vad-count').textContent=valid?items.length+' 段 · '+ms(items.reduce((sum,q)=>sum+q.end-q.start,0))+' 秒':'尚未检测';
    const choice=find('.ae-vad-choice');
    choice.disabled=!region;
    choice.innerHTML=items.length?options(items.map((s,i)=>[i,'语音 '+(i+1)+'　'+time(s.start)]),selectedSpeech):
      '<option>'+(valid?'无语音区间':'无检测结果')+'</option>';
    for(const key of ['start','end']){
      const field=find('.ae-vad-'+key);
      field.value=region?ms(region[key]):'';field.disabled=!region;field.max=seconds||0;
    }
    find('.ae-vad-delete').disabled=!region;
    find('.ae-vad-add').disabled=!(file&&seconds>0);
    find('.ae-vad-run').disabled=!decoded||!globalThis.FilmVAD;
    const boxes=items.map((s,i)=>{
      const left=100*s.start/seconds,width=100*(s.end-s.start)/seconds;
      return `<span data-region="${i}" data-chosen="${selectedSpeech===i}" title="语音 ${i+1} · ${time(s.start)} – ${time(s.end)}"
        style="left:${left}%;width:${width}%"><i data-bound="start"></i><i data-bound="end"></i></span>`;
    }).join('');
    speechRail.innerHTML=boxes;
    const overlay=find('.ae-vad-overlay');
    overlay.hidden=!decoded||!valid;
    overlay.innerHTML=boxes;
    find('.ae-vad-info').textContent=valid?
      (voiceDrafts.has(file.id)?'源素材区间已更新，应用后生效。':'已读取源素材保存的区间。') :
      decoded?'未能自动检测，可手动标记区间。':'在本机解码后检测语音，结果可人工校正。';
  }
  function detectSpeech(replace=false){
    if(!voiceMode||!decoded||!globalThis.FilmVAD)return;
    const file=speechAsset();
    if(!file)return;
    if(C.validVAD(speechRecord())){
      if(!replace||!confirm('重新检测会替换这份源音频已标记的语音区间。取消整个编辑窗口可放弃修改。继续吗？'))return;
    }
    try{
      const result=globalThis.FilmVAD.analyze(decoded);
      if(C.validVAD(result)){voiceDrafts.set(file.id,result);selectedSpeech=0}
    }catch{/* The waveform and manual correction still work without VAD. */}
  }
  function editIntervals(change){
    const file=speechAsset(),prior=speechRecord();
    if(!file||(!prior&&!duration()))return;
    const v=prior?structuredClone(prior):{version:1,duration:duration(),intervals:[]};
    const selected=change(v.intervals,v.duration);
    if(!C.validVAD(v)){
      paintSpeech();find('.ae-vad-info').textContent='时间须在文件内，起点早于终点，且不能与相邻区间重叠。';return;
    }
    voiceDrafts.set(file.id,v);
    if(selected!==undefined)selectedSpeech=selected;
    paintSpeech();
  }
  function cancelSpeechDrag(){
    if(!speechDrag)return;
    const {id,file,prior}=speechDrag;speechDrag=null;
    if(speechRail.hasPointerCapture(id))speechRail.releasePointerCapture(id);
    if(prior)voiceDrafts.set(file,prior);else voiceDrafts.delete(file);
    paintSpeech();
  }
  if(voiceMode){
    find('.ae-vad-run').onclick=()=>{stop();detectSpeech(true);paintSpeech()};
    find('.ae-vad-choice').onchange=e=>{
      stop();selectedSpeech=Number(e.target.value);
      cursor=speechRecord().intervals[selectedSpeech].start;displayCursor();paintSpeech();
    };
    for(const key of ['start','end'])find('.ae-vad-'+key).onchange=e=>{
      stop();
      const t=e.target.value===''?NaN:Number(e.target.value);
      editIntervals(items=>{items[selectedSpeech][key]=t});
    };
    find('.ae-vad-delete').onclick=()=>{stop();editIntervals(items=>{items.splice(selectedSpeech,1)})};
    find('.ae-vad-add').onclick=()=>{
      stop();
      const v=speechRecord(),items=v?.intervals||[],length=v?.duration||duration();
      const start=ms(cursor),i=items.filter(s=>s.end<=start).length;
      const end=Math.min(length,start+.25,items[i]?.start??Infinity);
      if(!(end>start)){
        find('.ae-vad-info').textContent='请在停顿处点击定位，再新增语音区间。';return;
      }
      editIntervals(rows=>{rows.splice(i,0,{start,end});return i});
    };
    const speechPoint=e=>pointer(speechRail.getBoundingClientRect(),e.clientX,speechRecord()?.duration||duration());
    speechRail.onpointerdown=e=>{
      if(speechDrag||e.button!==0)return;
      const t=speechPoint(e);if(t===null)return;
      stop();e.preventDefault();
      const match=e.target.closest('[data-region]');
      cursor=t;displayCursor();
      if(!match)return;
      selectedSpeech=Number(match.dataset.region);
      const key=e.target.dataset.bound;
      if(key==='start'||key==='end'){
        const file=speechAsset().id;
        speechDrag={id:e.pointerId,file,prior:voiceDrafts.get(file),key};
        speechRail.setPointerCapture(e.pointerId);
      }
      paintSpeech();
    };
    speechRail.onpointermove=e=>{
      if(!speechDrag||speechDrag.id!==e.pointerId)return;
      const t=speechPoint(e);if(t===null)return;
      const key=speechDrag.key;
      editIntervals((items,length)=>{
        const i=selectedSpeech,r=items[i],min=items[i-1]?.end??0,max=items[i+1]?.start??length;
        r[key]=key==='start'?clamp(t,min,Math.max(min,r.end-.001)):clamp(t,Math.min(max,r.start+.001),max);
        cursor=r[key];displayCursor();
      });
    };
    speechRail.onpointerup=e=>{if(speechDrag&&e.pointerId===speechDrag.id)speechDrag=null};
    speechRail.onpointercancel=speechRail.onlostpointercapture=e=>{
      if(e.pointerId===speechDrag?.id)cancelSpeechDrag();
    };
  }
  function stop(){
    run++;
    cancelAnimationFrame(frame);frame=0;
    if(source){
      source.onended=null;
      try{source.stop()}catch{}
      source.disconnect();source=null;
    }
    gainNode?.disconnect();gainNode=null;
    for(const v of audition){
      v.source.onended=null;
      try{v.source.stop()}catch{}
      v.source.disconnect();
      for(const gain of v.gains)gain.disconnect();
    }
    audition=[];
    find('.ae-stop').disabled=true;
  }
  function dispose(){
    if(closed)return;
    closed=true;loading++;token++;stop();
    dialog.removeEventListener('close',onClose);
    dialog.removeEventListener('cancel',escape);
    context?.close()?.catch(()=>{});
    cache.clear();decoded=null;
  }
  function escape(e){
    if(speechDrag){e.preventDefault();cancelSpeechDrag()}
    if(drag){e.preventDefault();cancelDrag()}
    if(placement){e.preventDefault();endPlacement(true)}
  }
  // The shared modal may have a pending close event from the previous dialog.
  function onClose(){if(!alive())dispose()}
  dialog.addEventListener('close',onClose);
  dialog.addEventListener('cancel',escape);
  function showHead(t){
    timelineHead=t;
    find('.ae-clock').textContent=time(t);
    const marker=board.querySelector('.ae-needle');
    if(marker)marker.style.left=(t/secondsPerWidth*100)+'%';
  }
  function renderTimeline(){
    const {entries,pairs,rows,total}=timeline(clips);
    const width=scroll.clientWidth||scroll.getBoundingClientRect().width||800;
    secondsPerWidth=placement?.span||Math.max(2,total*1.15,timelineHead*1.05);
    const pixels=placement?.pixels||width*zoom;
    board.style.width=pixels+'px';
    board.style.height=(34+Math.max(rows,1)*39)+'px';
    const pct=t=>100*t/secondsPerWidth;
    const ticks=Math.min(150,Math.max(4,Math.floor(pixels/100)));
    const labels=Array.from({length:ticks},(_,i)=>
      '<small style="left:'+i/ticks*100+'%">'+time(i/ticks*secondsPerWidth)+'</small>').join('');
    const blocks=entries.map(({start,end,row,i})=>{
      const name=byId(library,clips[i].asset)?.name||'失效音频';
      const marks=pairs.filter(r=>r.earlier===i||r.later===i).map(r=>{
        const a=100*(r.start-start)/(end-start),b=100*(r.end-r.start)/(end-start);
        return '<i class="'+(r.fade?'ae-xfade':'ae-stack')+'" style="left:'+a+'%;width:'+b+'%"></i>';
      }).join('');
      const caption=time(start)+' – '+time(end)+'　'+name;
      return `<button type="button" class="ae-block" data-part="${i}" title="${h(caption)}" aria-label="${h(caption)}" aria-pressed="${i===index}"
        style="left:${pct(start)}%;width:${pct(end-start)}%;top:${26+row*39}px">${marks}<b>${String(i+1).padStart(2,'0')}</b><span>${h(name)}</span></button>`;
    }).join('');
    board.innerHTML=labels+blocks+'<span class="ae-needle"></span>';
    showHead(Math.min(timelineHead,total));
    find('.ae-total').textContent=clips.length+' 段　跨度 '+time(total);
    const info=pairs.filter(r=>r.earlier===index||r.later===index);
    find('.ae-pairs').innerHTML=info.length?info.map(r=>
      `<span class="${r.fade?'is-fade':''}">${r.earlier+1} → ${r.later+1}　${ms(r.start)}–${ms(r.end)} 秒 · ${r.fade?(r.nested?'往返淡化':'交叉淡化'):'叠放'}</span>`).join(''):'当前片段没有重叠';
    const incoming=info.filter(r=>r.later===index);
    find('.ae-mix-note').textContent=incoming.length?
      (active().crossfade?'已启用。完全嵌套时先淡入再淡出。':'当前为普通叠放，两段同时发声。'):
      '此开关控制本段与先播片段的重叠。同起点按片段编号决定先后。';
  }
  function endPlacement(cancel){
    if(!placement)return;
    const {id,origin,i}=placement;
    placement=null;
    if(board.hasPointerCapture(id))board.releasePointerCapture(id);
    if(cancel)clips[i].at=origin;
    renderList();renderCut();explain();
    board.querySelector('[data-part="'+i+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function movePlacement(e){
    const move=placement;
    if(!move||e.pointerId!==move.id)return;
    const delta=e.clientX-move.x+(scroll.scrollLeft||0)-move.scroll;
    if(!delta&&!move.moved)return;
    move.moved=true;
    const t=clamp(ms(move.origin+delta*move.span/move.pixels),0,86400);
    clips[move.i].at=t;
    find('.ae-at').value=t;
    renderTimeline();
    message.textContent='第 '+(move.i+1)+' 段 · 起点 '+time(t);
  }
  board.onpointerdown=e=>{
    if(!free||drag||placement||e.button!==0||converting)return;
    const target=e.target.closest('[data-part]');
    stop();e.preventDefault();
    if(!target){
      const t=pointer(board.getBoundingClientRect(),e.clientX,secondsPerWidth);
      if(t!==null)showHead(Math.min(t,timeline(clips).total));
      return;
    }
    const i=Number(target.dataset.part);
    if(!clips[i])return;
    const width=board.getBoundingClientRect().width;
    if(!width)return;
    placement={id:e.pointerId,x:e.clientX,i,origin:clips[i].at,span:secondsPerWidth,pixels:width,scroll:scroll.scrollLeft||0};
    board.setPointerCapture(e.pointerId);
    if(i!==index)select(i);
  };
  board.onpointermove=movePlacement;
  board.onpointerup=e=>{
    if(e.pointerId!==placement?.id)return;
    movePlacement(e);endPlacement(false);
  };
  board.onpointercancel=board.onlostpointercapture=e=>{if(e.pointerId===placement?.id)endPlacement(true)};
  board.onclick=e=>{
    const target=e.target.closest('[data-part]');
    if(target&&e.detail===0&&!placement)select(Number(target.dataset.part));
  };
  board.onkeydown=e=>{
    const target=e.target.closest('[data-part]');
    if(!target||!['ArrowLeft','ArrowRight'].includes(e.key)||placement)return;
    e.preventDefault();stop();
    const i=Number(target.dataset.part);
    if(index!==i)select(i);
    const part=clips[i];
    part.at=clamp(ms(part.at+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?.1:.01)),0,86400);
    renderList();renderCut();board.querySelector('[data-part="'+i+'"]')?.focus();
  };
  for(const [name,factor] of [['larger',2],['smaller',.5],['fit',0]])find('.ae-'+name).onclick=()=>{
    if(placement)return;
    zoom=clamp(zoom*factor,1,16);renderTimeline();
    board.querySelector('[data-part="'+index+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  };

  function renderList(){
    find('.ae-mode').textContent=free?'自由时间线':'顺序播放';
    find('.ae-convert').textContent=free?'切回顺序播放':'切换自由时间线';
    find('.ae-placement').hidden=!free;
    find('.ae-offset').hidden=free;
    find('.ae-place-fields').hidden=!free;
    find('.ae-help').textContent=free?'拖动画面上方的色块调整起点。点击时间线空白处定位。全轨试听包含所有叠放与交叉淡化。':'拖动两端裁剪。点击波形定位，方向键微调 0.01 秒。顺序播放含段前静音，切换到自由时间线可叠放。';
    let total=0,known=true;
    const widths=[];
    list.innerHTML=clips.map((part,i)=>{
      const a=byId(library,part.asset),length=span(part,lengths.get(part.asset));
      if(length===null)known=false;
      total+=(length||0)+part.delay;
      widths.push({delay:part.delay,length});
      return `<button type="button" data-segment="${i}" aria-pressed="${index===i}" title="${h(a?.name||'素材失效')}">
        <em>${String(i+1).padStart(2,'0')}</em><span class="truncate">${h(a?.name||'素材失效')}</span>
        <small>${length===null?'时长待测':ms(length)+' 秒'}${free?'　始于 '+ms(part.at)+' 秒':part.delay?'　前置 '+ms(part.delay)+' 秒':''}</small></button>`;
    }).join('')||'<small>从上方选择音频，追加第一段。可多次使用同一素材。</small>';
    find('.ae-total').textContent=clips.length+' 段　'+(known?'合计 '+time(total):'完整时长待测');
    strip.hidden=free||!known||!total;
    if(free)renderTimeline();
    strip.innerHTML=strip.hidden?'':widths.map((part,i)=>
      (part.delay?`<i style="width:${part.delay/total*100}%" title="段前静音 ${ms(part.delay)} 秒"></i>`:'')+
      `<button type="button" data-segment="${i}" title="第 ${i+1} 段" aria-label="定位第 ${i+1} 段" aria-pressed="${i===index}" style="width:${part.length/total*100}%"></button>`).join('');
  }
  function displayCursor(wait=0){
    find('.ae-time').textContent=wait>0?'静音 '+wait.toFixed(1)+' 秒':time(cursor);
    const bar=find('.ae-cursor');
    if(decoded)bar.style.left=clamp(cursor/duration(),0,1)*100+'%';
  }
  function renderCut(){
    const part=active(),seconds=duration();
    const start=find('.ae-start'),end=find('.ae-end');
    start.value=part?.trimIn??'';end.value=part?.trimOut??'';
    find('.ae-delay').value=part?.delay??'';
    find('.ae-at').value=part?.at??'';
    find('.ae-cross').checked=!!part?.crossfade;
    find('.ae-at').disabled=find('.ae-cross').disabled=!part;
    find('.ae-here').disabled=!decoded;
    end.placeholder=free?'须填写出点':'文件末尾';
    gain.value=part?Math.round(part.volume*100):0;
    find('.ae-gain output').textContent=part?gain.value+'%':'—';
    find('.ae-length b').textContent=time(span(part,seconds));
    find('.ae-duration').textContent=time(seconds);
    find('.ae-ruler').innerHTML=decoded?Array.from({length:5},(_,i)=>'<span>'+time(seconds*i/4)+'</span>').join(''):'';
    plot.dataset.ready=String(!!decoded);
    for(const suffix of ['play','all','markin','markout'])find('.ae-'+suffix).disabled=!decoded;
    if(decoded){
      const x=100*clamp(part.trimIn/seconds,0,1),y=100*clamp((part.trimOut??seconds)/seconds,0,1);
      find('.ae-before').style.width=x+'%';find('.ae-in').style.left=x+'%';
      find('.ae-after').style.width=(100-y)+'%';find('.ae-out').style.left=y+'%';
      find('.ae-window').style.left=x+'%';find('.ae-window').style.width=Math.max(0,y-x)+'%';
    }
    displayCursor();
  }
  function explain(){
    const part=active();
    message.textContent=part?problem(part,duration())||'只修改剪辑范围，原始素材不会被改写。':
      library.length?'请追加音频片段。':'当前项目没有可用音频。请先在音频库导入。';
  }
  const pending=new Map();
  async function readAudio(asset){
    if(!asset)throw Error('缺少音频素材，请替换或移除。');
    const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
    if(!Audio)throw Error('当前环境不支持 Web Audio。');
    context??=new Audio();
    if(cache.has(asset.id))return cache.get(asset.id);
    if(pending.has(asset.id))return pending.get(asset.id);
    const task=(async()=>{
      const raw=await blobOf(asset.data).arrayBuffer();
      if(!alive())throw Error('编辑已结束');
      const buffer=await context.decodeAudioData(raw);
      if(!alive())throw Error('编辑已结束');
      const data={buffer,wave:envelope(buffer)};
      lengths.set(asset.id,buffer.duration);
      if(buffer.length*buffer.numberOfChannels<8000000){
        if(cache.size>=2)cache.delete(cache.keys().next().value);
        cache.set(asset.id,data);
      }
      return data;
    })();
    pending.set(asset.id,task);
    try{return await task}finally{pending.delete(asset.id)}
  }
  async function resolveEnd(id){
    try{return (await readAudio(byId(library,id))).buffer.duration}
    catch{
      const measured=lengths.get(id);
      if(measured>0)return measured;
      throw Error('无法读取完整时长。请先在顺序播放中为该片段填写出点。');
    }
  }
  // Conversion happens on the draft only. If a length is unknown, leave
  // every segment in its original layout, even if the first few decoded.
  async function updateLayout(fn){
    if(converting||placement||drag)return;
    stop();converting=true;root.inert=true;
    message.textContent='正在读取片段时长…';
    try{
      const next=await fn();
      if(next&&alive()){
        clips.splice(0,clips.length,...next.clips);
        free=next.free;timelineHead=0;zoom=1;
        select(next.index);
      }
    }catch(e){if(alive())message.textContent=e.message}
    finally{converting=false;root.inert=false}
  }
  find('.ae-convert').onclick=()=>{
    if(free&&clips.length&&!confirm('切回顺序播放会按起点排序，重叠片段会向后顺延，交叉淡化将清除。确认转换吗？'))return;
    return updateLayout(async()=>{
      if(free)return {free:false,clips:toSequential(clips),index:timeline(clips).entries.findIndex(e=>e.i===index)};
      const ids=new Set(clips.filter(s=>s.trimOut===null).map(s=>s.asset));
      for(const id of ids)await resolveEnd(id);
      return {free:true,clips:toTimeline(clips,lengths),index};
    });
  };
  find('.ae-at').onchange=e=>{
    if(!free||!active()||placement)return;
    stop();
    const t=Number(e.target.value);
    if(e.target.value===''||!Number.isFinite(t)||t<0||t>86400){
      e.target.value=active().at;message.textContent='起点必须在 0 至 86400 秒内。';return;
    }
    active().at=t;renderList();renderCut();explain();
    board.querySelector('[data-part="'+index+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  };
  find('.ae-cross').onchange=e=>{
    if(!free||!active()||placement)return;
    stop();active().crossfade=e.target.checked;renderList();renderCut();explain();
  };
  async function listenTimeline(from=0){
    if(!free||!clips.length||drag||placement||!context)return;
    stop();
    const pass=run,layout=timeline(clips);
    const start=from>=layout.total?0:from;
    find('.ae-stop').disabled=false;
    message.textContent='正在准备叠放试听…';
    try{
      await context.resume();
      if(!alive()||pass!==run)return;
      if(context.state!=='running')throw Error('音频播放受限，请重新点击试听。');
      const buffers=new Map();
      for(const e of layout.entries){
        if(e.end<=start)continue;
        const part=clips[e.i];
        if(!buffers.has(part.asset)){
          const data=await readAudio(byId(library,part.asset));
          if(!alive()||pass!==run)return;
          buffers.set(part.asset,data.buffer);
        }
        const invalid=problem(part,buffers.get(part.asset).duration);
        if(invalid)throw Error('第 '+(e.i+1)+' 段 · '+invalid);
      }
      // Prepare independent source and gain chains before starting the clock.
      for(const e of layout.entries){
        if(e.end<=start)continue;
        const s=clips[e.i], handle=context.createBufferSource(),level=context.createGain();
        const item={source:handle,gains:[level],entry:e,automations:[]};
        audition.push(item);
        handle.buffer=buffers.get(s.asset);handle.connect(level);
        level.gain.value=base.volume*s.volume;
        let tail=level;
        for(const pair of layout.pairs){
          if(!pair.fade||(pair.earlier!==e.i&&pair.later!==e.i)||pair.end<=start)continue;
          const gain=context.createGain();
          tail.connect(gain);tail=gain;item.gains.push(gain);
          item.automations.push({gain:gain.gain,points:ramp(pair,e.i)});
        }
        tail.connect(context.destination);
      }
      let remaining=audition.length;
      const anchor=context.currentTime+.04;
      for(const item of audition){
        const {source:handle,entry:e}=item;
        const t=Math.max(e.start,start),when=anchor+t-start;
        for(const {gain,points} of item.automations){
          gain.setValueAtTime(rampValue(points,t),when);
          for(let i=0;i<points.length;i++){
            const [point,value]=points[i];
            if(point<=t)continue;
            if(i===0)gain.setValueAtTime(value,anchor+point-start);
            else gain.linearRampToValueAtTime(value,anchor+point-start);
          }
        }
        handle.onended=()=>{
          if(pass!==run||!alive()||--remaining)return;
          stop();showHead(layout.total);message.textContent='全轨试听结束。';
        };
        handle.start(when,clips[e.i].trimIn+t-e.start,e.end-t);
      }
      const tick=()=>{
        if(pass!==run||!alive())return;
        showHead(clamp(context.currentTime-anchor+start,start,layout.total));
        frame=requestAnimationFrame(tick);
      };
      message.textContent='正在试听自由时间线 · 共 '+audition.length+' 段。';
      tick();
    }catch(e){
      if(pass===run&&alive()){stop();message.textContent='试听失败 · '+e.message}
    }
  }
  async function select(i){
    stop();cancelDrag();cancelSpeechDrag();selectedSpeech=0;
    const request=++loading;
    index=clamp(i,0,Math.max(clips.length-1,0));
    const part=active(),asset=byId(library,part?.asset);
    cursor=part?.trimIn||0;
    decoded=null;canvas.hidden=true;empty.hidden=false;
    empty.textContent=!part?'等待添加音频':!asset?'素材缺失，请替换此段或移除。':'正在解码本地音频…';
    find('.ae-waveinfo').textContent='';
    find('.ae-number').textContent=part?'第 '+(index+1)+' 段':'未选中片段';
    find('.ae-replace').innerHTML=options(choices,part?.asset||'',part?undefined:'等待追加');
    find('.ae-choice').disabled=find('.ae-add').disabled=!choices.length;
    find('.ae-left').disabled=index<=0;
    find('.ae-right').disabled=index+1>=clips.length;
    for(const suffix of ['duplicate','remove','replace','start','end','delay','volume','reset'])find('.ae-'+suffix).disabled=!part;
    renderList();renderCut();explain();paintSpeech();
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    if(!asset)return false;
    try{
      const data=await readAudio(asset);
      if(request!==loading||!alive())return false;
      if(!draw(canvas,data.wave))throw Error('波形画布不可用');
      decoded=data.buffer;canvas.hidden=false;empty.hidden=true;
      find('.ae-waveinfo').textContent=decoded.numberOfChannels+' 声道 · '+decoded.sampleRate+' Hz · '+(data.wave.peak?'峰值归一显示':'静音');
      detectSpeech();paintSpeech();renderCut();renderList();explain();
      return true;
    }catch{
      if(request===loading&&alive()){
        empty.textContent='波形与试听不可用。请检查音频编码或 Web Audio 支持。';
        message.textContent='仍可输入时间、调整音量和编排片段。';
      }
      return false;
    }
  }
  async function listen(all){
    if(!decoded||drag)return;
    stop();
    let pass=run;
    const attempt=++token;
    find('.ae-stop').disabled=false;
    try{
      await context.resume();
      if(pass!==run||!alive()||attempt!==token)return;
      if(context.state!=='running')throw Error('音频播放受限，请再次点击试听。');
      if(all&&index!==0){
        const loadingFirst=select(0);pass=run;
        if(!await loadingFirst||pass!==run||!alive()||attempt!==token)return;
      }
      const play=()=>{
        if(!decoded||pass!==run||!alive()||attempt!==token)return;
        const part=active(),seconds=duration();
        const invalid=problem(part,seconds);
        if(invalid){stop();message.textContent=invalid;return}
        const end=Math.min(part.trimOut??seconds,seconds);
        if(all||cursor<part.trimIn||cursor>=end)cursor=part.trimIn;
        const offset=cursor,when=context.currentTime+(all?part.delay:0);
        const bus=context.createGain();gainNode=bus;
        bus.gain.value=base.volume*part.volume;
        source=context.createBufferSource();source.buffer=decoded;
        source.connect(bus);bus.connect(context.destination);
        const handle=source;
        handle.onended=async()=>{
          if(handle!==source||pass!==run||!alive())return;
          handle.disconnect();bus.disconnect();gainNode=null;source=null;cancelAnimationFrame(frame);frame=0;
          cursor=end;displayCursor();
          if(all&&index+1<clips.length){
            const loadingNext=select(index+1);pass=run;
            if(await loadingNext&&pass===run&&alive()&&attempt===token)play();
          }else{stop();message.textContent='试听结束。'}
        };
        const tick=()=>{
          if(handle!==source||pass!==run||!alive())return;
          const t=context.currentTime-when;
          cursor=clamp(offset+t,offset,end);displayCursor(-t);
          frame=requestAnimationFrame(tick);
        };
        handle.start(when,offset,end-offset);
        message.textContent=all?'全轨试听 · 第 '+(index+1)+' 段':'正在试听当前选段。';
        find('.ae-stop').disabled=false;
        tick();
      };
      play();
    }catch{if(pass===run&&alive()){stop();message.textContent='试听失败，请确认音频输出可用后重试。'}}
  }
  function scrub(e){
    const v=pointer(plot.getBoundingClientRect(),e.clientX,duration());if(v===null)return;
    if(drag.side){
      trim(active(),drag.side,v,duration());
      if(free)active().trimOut??=duration();
      cursor=drag.side==='in'?active().trimIn:active().trimOut??duration();renderCut();
    }else{cursor=v;displayCursor()}
  }
  function cancelDrag(){
    if(!drag)return;
    const {id,part,copy,pos}=drag;drag=null;
    if(plot.hasPointerCapture(id))plot.releasePointerCapture(id);
    Object.assign(part,copy);cursor=pos;renderCut();renderList();
  }
  plot.onpointerdown=e=>{
    if(!decoded||drag||e.button!==0)return;
    e.preventDefault();stop();plot.focus({preventScroll:true});
    drag={id:e.pointerId,side:e.target.dataset.cut,part:active(),copy:{...active()},pos:cursor};
    plot.setPointerCapture(e.pointerId);scrub(e);
  };
  plot.onpointermove=e=>{if(drag&&e.pointerId===drag.id)scrub(e)};
  plot.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    scrub(e);drag=null;renderList();explain();
  };
  plot.onpointercancel=plot.onlostpointercapture=e=>{if(e.pointerId===drag?.id)cancelDrag()};
  plot.onkeydown=e=>{
    if(!decoded||drag||!['ArrowLeft','ArrowRight'].includes(e.key))return;
    stop();e.preventDefault();
    cursor=clamp(ms(cursor+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?1:.01)),0,duration());
    displayCursor();
  };
  list.onclick=strip.onclick=e=>{
    const target=e.target.closest('[data-segment]');
    if(target&&!drag)select(Number(target.dataset.segment));
  };
  find('.ae-add').onclick=()=>{
    const id=find('.ae-choice').value;
    if(!byId(library,id)||drag)return;
    if(free)return updateLayout(async()=>{
      const at=timeline(clips).total;
      if(at>86400)throw Error('追加起点超过 24 小时，请先移动已有片段。');
      const trimOut=await resolveEnd(id);
      return {free,clips:[...clips,{...fresh(id),at,trimOut,crossfade:false}],index:clips.length};
    });
    clips.push(fresh(id));select(clips.length-1);
  };
  find('.ae-replace').onchange=e=>{
    const id=e.target.value,part=active();
    if(!part||!byId(library,id)||part.asset===id||drag)return;
    if(free){
      part.asset=id;
      select(index);
    }else{Object.assign(part,{asset:id,trimIn:0,trimOut:null});select(index)}
  };
  for(const [name,step] of [['left',-1],['right',1]])find('.ae-'+name).onclick=()=>{
    const to=index+step;
    if(drag||!clips[to])return;
    clips.splice(to,0,clips.splice(index,1)[0]);select(to);
  };
  find('.ae-duplicate').onclick=()=>{if(active()&&!drag){clips.splice(index+1,0,{...active()});select(index+1)}};
  find('.ae-remove').onclick=()=>{if(active()&&!drag){clips.splice(index,1);select(index)}};
  find('.ae-reset').onclick=()=>{
    if(!active()||drag)return;
    if(free&&!duration()){message.textContent='无法获取音频时长，请手动输入出点。';return}
    stop();active().trimIn=0;active().trimOut=free?duration():null;cursor=0;
    renderCut();renderList();explain();
  };
  for(const [name,property] of [['start','trimIn'],['end','trimOut'],['delay','delay']]){
    find('.ae-'+name).onchange=e=>{
      const part=active();if(!part||drag)return;
      stop();
      const v=e.target.value.trim(),value=property==='trimOut'&&!v?null:Number(v);
      if(free&&value===null){renderCut();message.textContent='自由时间线需要明确出点，请输入秒数或恢复全段。';return}
      const invalid=problem({...part,[property]:value},duration());
      if(invalid){renderCut();message.textContent=invalid;return}
      part[property]=value;
      if(property==='trimIn')cursor=value;
      else if(property==='trimOut'&&value!==null)cursor=Math.min(cursor,value);
      renderCut();renderList();explain();
    };
  }
  for(const side of ['in','out'])find('.ae-mark'+side).onclick=()=>{
    if(!decoded||drag)return;
    stop();trim(active(),side,cursor,duration());if(free)active().trimOut??=duration();renderCut();renderList();explain();
  };
  gain.oninput=()=>{
    if(!active()||drag)return;
    stop();active().volume=clamp(Number(gain.value)/100,0,1);
    find('.ae-gain output').textContent=gain.value+'%';
  };
  find('.ae-play').onclick=()=>listen(false);
  find('.ae-all').onclick=()=>free?listenTimeline(0):listen(true);
  find('.ae-here').onclick=()=>listenTimeline(timelineHead);
  find('.ae-stop').onclick=()=>{stop();explain()};
  find('.ae-apply').onclick=()=>{
    if(drag||placement||speechDrag||converting||current()!==node)return;
    const mediaChanged=before!==JSON.stringify(clips);
    const voiceEdits=[...voiceDrafts].filter(([id,vad])=>clips.some(s=>s.asset===id)&&
      C.validVAD(vad)&&JSON.stringify(byId(library,id)?.vad)!==JSON.stringify(vad));
    if(!mediaChanged&&!voiceEdits.length){dispose();closeModal();return}
    for(let i=0;i<clips.length;i++){
      const part=clips[i];
      const invalid=byId(library,part.asset)?problem(part,lengths.get(part.asset)):'素材缺失，请先替换或移除。';
      if(invalid){message.textContent='第 '+(i+1)+' 段 · '+invalid;return}
    }
    if(!clips.length&&!confirm('确认移除本轨的全部片段，恢复为沿用上一节点或静音吗？'))return;
    dispose();closeModal();
    commit(()=>{
      for(const [id,vad] of voiceEdits){
        const asset=byId(p.assets,id);
        if(asset&&asset.type==='audio')asset.vad=vad;
      }
      if(!mediaChanged)return;
      if(!clips.length){
        delete node.tracks[kind];
        if(!Object.keys(node.tracks).length)delete node.tracks;
      }else{
        node.tracks??={};
        const stored={...base,asset:clips[0].asset,segments:clips};
        if(free)stored.layout='timeline';else delete stored.layout;
        node.tracks[kind]=stored;
      }
    });
    focusLane(kind);
  };
  select(index);
}

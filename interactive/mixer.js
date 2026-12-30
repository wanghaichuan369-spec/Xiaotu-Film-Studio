// Audio lanes outlive the picture/video clip. A sequential playlist runs one
// segment at a time. An explicit timeline can run any number concurrently.
(() => {
  'use strict';
  const kinds = ['music', 'voice', 'sfx'];
  const labels = { music:'背景音乐', voice:'对白', sfx:'音效' };
  const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  const unit = x => Number.isFinite(x) && x >= 0 && x <= 1;
  const seconds = x => Number.isFinite(x) && x >= 0;
  const bounded = v => Math.max(0, Math.min(1, v));
  const now = () => globalThis.performance?.now() ?? Date.now();
  const tracks = cue => cue.segments ?? [{asset:cue.asset,trimIn:0,trimOut:null,delay:0,volume:1}];
  const fields = ['asset','trimIn','trimOut','delay','volume','at','crossfade'];
  const samePlaylist = (a,b) => a.length===b.length &&
    a.every((s,i)=>fields.every(k=>s[k]===b[i][k]));
  const duration = m => Number.isFinite(m?.duration) && m.duration>0 ? m.duration : Infinity;
  const limit = (seg,m) => Math.min(seg.trimOut ?? Infinity, duration(m));
  const nativeLoop = v => v.cue.loop && v.list.length===1 && !v.part.trimIn &&
    v.part.trimOut===null && !v.part.delay;
  const nextIndex = v => v.index+1<v.list.length ? v.index+1 : v.cue.loop ? 0 : -1;
  const delayLeft = v => v?.heldDelay ?? (v?.due ? Math.max(0,(v.due-now())/1000)*(v.rate||1) : 0);
  // One anchor per lane measured in *media* seconds. Never base a seek on
  // the last seek's result; that would accumulate error across many scrubs.
  const masterTime = (video,t)=>video.time+(video.paused?0:Math.max(0,t-video.stamp)*video.rate);
  function videoRecord(video,t,lanes) {
    if (!video) return null;
    const offsets={};
    for (const k of Object.keys(video.offsets)) {
      if (!lanes || Object.hasOwn(lanes,k)) offsets[k]=video.offsets[k];
    }
    return {time:masterTime(video,t),paused:video.paused,rate:video.rate,offsets};
  }
  function validVideo(v,lanes) {
    if (!record(v) || !seconds(v.time) || typeof v.paused!=='boolean' ||
        !Number.isFinite(v.rate) || v.rate<.5 || v.rate>2 || !record(v.offsets)) return false;
    return Object.keys(v.offsets).every(k=>kinds.includes(k) && Number.isFinite(v.offsets[k]) &&
      (!lanes || Object.hasOwn(lanes,k))) && (!lanes || Object.keys(lanes).every(k=>Object.hasOwn(v.offsets,k)));
  }
  function inputVideo(data,t,previous) {
    const v={time:data?.time,paused:data?.paused,rate:data?.rate??1,stamp:t,
      offsets:{...((!data?.attach && previous?.offsets)||{}),...data?.offsets}};
    if (!validVideo(v))throw Error('视频同步位置或速率无效');
    return v;
  }
  function phase(raw,total,loop) {
    if (!loop || !Number.isFinite(total) || !(total>0))return Math.min(total,Math.max(0,raw));
    const local=((raw%total)+total)%total;
    return total-local<1e-9 || local<1e-9?0:local;
  }
  // Reconstruct the side-chain's gain at a seek destination instead of
  // restarting a fresh attack or retaining attenuation from the old scene.
  function speechEnvelope(windows,elapsed,total,loop,d) {
    const pos=loop?phase(elapsed,total,true):elapsed;
    const spans=[];
    const add=(a,b)=>{
      const last=spans.at(-1);
      if(last && a<=last[1]+1e-9)last[1]=Math.max(last[1],b);
      else spans.push([a,b]);
    };
    // A phrase may straddle the end/start of a loop. Include its tail.
    if(loop && Number.isFinite(total) && (elapsed>=total||elapsed<0))
      for(const [a,b] of windows)add(a-total,b-total);
    for(const [a,b] of windows)add(a,b);
    let from=1,target=1,at=0,length=0;
    const gainAt=x=>length?from+(target-from)*bounded((x-at)/length):target;
    for(const [a,b] of spans) {
      if(pos<a)break;
      from=gainAt(a);at=a;target=1-d.amount;length=d.attack;
      if(pos<b)break;
      from=gainAt(b);at=b;target=1;length=d.release;
    }
    const gain=gainAt(pos);
    return {gain,target,remaining:gain===target?0:Math.max(0,at+length-pos)};
  }

  const endAt = seg => {
    const raw=seg.at+(seg.trimOut-seg.trimIn);
    // Do not turn an authored boundary of 0.3 into 0.30000000000000004.
    const rounded=Math.round(raw*1e9)/1e9;
    return rounded>seg.at && Number.isFinite(rounded) ? rounded : raw;
  };
  // Resolve ties by array position without reordering the authored data.
  function activeAt(segments,time) {
    const active=[];
    for(let i=0;i<segments.length;i++) {
      const s=segments[i];
      if (s.at<=time && time<endAt(s)) active.push(i);
    }
    return active.sort((a,b)=>segments[a].at-segments[b].at || a-b);
  }
  function crossfadeGains(segments,time,active=activeAt(segments,time)) {
    const gains=segments.map(()=>0);
    for (let j=0;j<active.length;j++) {
      const later=active[j], b=segments[later];
      gains[later]=1;
      if (!b.crossfade) continue;
      for (let k=0;k<j;k++) {
        const earlier=active[k], a=segments[earlier];
        const from=b.at, until=Math.min(endAt(a),endAt(b));
        const f=bounded((time-from)/(until-from));
        // A fully nested sound must hand the signal back before it ends.
        const mix=endAt(b)<endAt(a) ? 1-Math.abs(2*f-1) : f;
        gains[earlier]*=1-mix;
        gains[later]*=mix;
      }
    }
    return gains;
  }

  // Intervals are absolute times in the original decoded source, never
  // relative to a scene or to a trimmed segment. [] means measured silence;
  // null means the source could not be analyzed.
  function speechIntervals(asset) {
    const vad=asset?.vad;
    if (!vad || vad.version!==1 || !seconds(vad.duration) || !Array.isArray(vad.intervals)) return null;
    const intervals=[];
    for (const row of vad.intervals) {
      if (!seconds(row?.start) || !seconds(row?.end) || row.end<=row.start || row.end>vad.duration+.001) return null;
      intervals.push({start:row.start,end:row.end});
    }
    const merged=[];
    for (const r of intervals.sort((a,b)=>a.start-b.start)) {
      const prev=merged.at(-1);
      if (prev && r.start<=prev.end) prev.end=Math.max(prev.end,r.end);
      else merged.push(r);
    }
    return merged;
  }

  function create(options) {
    const {project}=options;
    const voices=new Set(project.nodes.flatMap(n=>{
      const cue=n.tracks?.voice;
      return cue?.asset?tracks(cue).map(s=>s.asset):[];
    }));
    const vad=new Map(project.assets.filter(a=>voices.has(a.id)).map(a=>[a.id,speechIntervals(a)]));
    // Unknown media never implies speech. Legacy projects without analysis
    // still play normally, with a status flag rather than blanket ducking.
    const intervals=id=>vad.get(id)??[];
    const missing=id=>!vad.get(id);
    let reason='兼容播放 · 当前环境不支持音频时钟';
    const html=createHTML({...options,intervals,missing,reason:()=>reason});
    const Context=globalThis.AudioContext||globalThis.webkitAudioContext;
    if (!Context || !globalThis.FilmAudioClock || options.preferHTML) return html;
    try {
      return globalThis.FilmAudioClock.create({...options,Context,html,intervals,missing,
        tracks,activeAt,endAt,samePlaylist,labels,kinds,masterTime,videoRecord,inputVideo,phase,speechEnvelope,
        fallbackReason:s=>{reason='兼容播放 · '+s;}});
    } catch {
      reason='兼容播放 · 音频时钟初始化失败';
      return html;
    }
  }

  function createHTML({project, root, onStatus, intervals, missing, reason, assetURL}) {
    const assets = new Map(project.assets.map(a=>[a.id,a]));
    const nodes = new Map(project.nodes.map(n=>[n.id,n]));
    const lengths = new Map();
    const levels = {music:1,voice:1,sfx:1};
    const current = new Map(), tails = new Map();
    let muted = false, disposed = false, batch = false, frame = null, video = null;
    let speech=false, vadMissing=false, speechTimer=null, speechDue=Infinity,rebaseDuck=false;
    const clockFrame = typeof globalThis.requestAnimationFrame === 'function' &&
      typeof globalThis.cancelAnimationFrame === 'function';
    const schedule = fn => clockFrame ? requestAnimationFrame(fn) : setTimeout(fn,25);
    const cancel = id => clockFrame ? cancelAnimationFrame(id) : clearTimeout(id);

    function status() {
      const lanes = {}, errors = [];
      let blocked = false;
      for (const kind of kinds) {
        const v = current.get(kind);
        const lane = lanes[kind] = v?.timeline ? timelineStatus(v) : {
          level:levels[kind], asset:v?.part.asset || '', name:v?.name || '',
          state:v?.state || 'idle', message:v?.message || '',
          segmentIndex:v?.index ?? -1, segmentCount:v?.list.length ?? 0, delayRemaining:delayLeft(v),
          activeIndices:v?.state==='playing'?[v.index]:[], timelineTime:null, timelineDuration:null
        };
        lane.activeCount=lane.activeIndices.length;
        lane.duckGain=v?.dip?.gain??1;
        lane.ducking=lane.duckGain<1 || (v?.dip?.target??1)<1;
        if (lane.state === 'blocked') blocked = true;
        if (v?.timeline) {
          for (const item of v.voices.values()) if (item.state==='error') errors.push(item.message);
        } else if (lane.state === 'error') errors.push(lane.message);
      }
      return { muted, blocked, errors, lanes, speech, vadMissing,backend:'html',backendMessage:reason(),
        video:videoRecord(video,now()/1000) };
    }
    function publish() {
      if (batch || disposed) return;
      updateDucking(now());
      syncFrame();
      if (onStatus) onStatus(status());
    }
    function change(fn) {
      if (disposed) return;
      batch = true;
      try { fn(); }
      finally { batch = false; syncFrame(); publish(); }
    }
    function source(segment) {
      const a = assets.get(segment.asset);
      if (a?.type==='audio' && assetURL && globalThis.FilmCore?.localMedia(a)) return a;
      return a?.type === 'audio' && typeof a.data === 'string' &&
        /^data:audio\/[\w.+-]+(?:;charset=[\w.-]+)?;base64,/i.test(a.data) ? a : null;
    }

    // The attack accumulates playing time, not delay, buffering, or blocked
    // autoplay. Never reset it at a segment boundary or on a playlist loop.
    function advance(v,t) {
      if (v.attackAt !== null) {
        t=Math.max(v.attackAt,t);
        v.attack = v.cue.fadeIn > 0 ? bounded(v.attack+(t-v.attackAt)*(v.rate||1)/(1000*v.cue.fadeIn)) : 1;
        v.attackAt = v.attack < 1 ? t : null;
      }
    }
    function remaining(v) {
      let left = Math.max(0,limit(v.part,v.el)-v.el.currentTime);
      // If the final fade spans several short cuts, ramp across those cuts,
      // using known trim-outs or metadata. Never fade at an intermediate end.
      for(let i=v.index+1;i<v.list.length && left<v.cue.fadeOut;i++) {
        const seg=v.list[i];
        const end=Math.min(seg.trimOut ?? Infinity,lengths.get(seg.asset) ?? Infinity);
        left+=seg.delay+Math.max(0,end-seg.trimIn);
      }
      return left;
    }
    function gain(v,t) {
      if (v.tail) return v.tail.initial*bounded(1-(t-v.tail.start)/v.tail.length);
      if (v.due!==null||v.heldDelay>0) return 0;
      advance(v,t);
      const end = !v.cue.loop && v.cue.fadeOut>0 ? bounded(remaining(v)/v.cue.fadeOut) : 1;
      return Math.min(end,v.attack)*v.part.volume*(unit(v.cue.volume)?v.cue.volume:1);
    }
    function adjust(v,t=now()) {
      if (v?.timeline) return adjustTimeline(v,t);
      if (!v?.el) return;
      const volume = bounded(gain(v,t)*levels[v.kind]*(v.dip?.gain??1));
      v.effective=volume;
      if (Number.isFinite(volume) && v.el.volume!==volume) v.el.volume=volume;
      if (v.el.muted!==muted) v.el.muted=muted;
    }
    // The compatibility renderer also keys ducking from source time. Arm a
    // boundary timer and recheck the decoder on wake: stalled transport is
    // never advanced just because a wall-clock timer has elapsed.
    function speechGate(t) {
      let speaking=false, unknown=false, next=Infinity;
      for (const v of [current.get('voice'),tails.get('voice')]) {
        if (!v) continue;
        for (const s of v.timeline?v.voices.values():[v]) {
          const seg=v.list[s.index],m=s.el;
          if (!m || s.dead || s.state==='ended' || s.state==='error') continue;
          if (missing(seg.asset)) unknown=true;
          if (muted || levels.voice===0 || s.state!=='playing' || m.paused || m.ended ||
              m.muted || m.seeking || !seconds(m.currentTime) || m.currentTime<seg.trimIn) continue;
          const pos=m.currentTime,end=limit(seg,m);
          if (pos>=end) continue;
          const rows=intervals(seg.asset);
          const rate=m.playbackRate>0?m.playbackRate:1;
          let lo=0,hi=rows.length;
          while(lo<hi) {
            const mid=(lo+hi)>>>1;
            if(rows[mid].start<=pos)lo=mid+1;else hi=mid;
          }
          const row=rows[lo-1];
          if (row && pos<row.end) {
            if (s.effective>0 && m.volume>0) speaking=true;
            next=Math.min(next,(Math.min(row.end,end)-pos)/rate);
          } else if (rows[lo] && rows[lo].start<end) {
            next=Math.min(next,(rows[lo].start-pos)/rate);
          } else if(m.loop && rows.length) {
            next=Math.min(next,(end-pos+rows[0].start)/rate);
          }
        }
      }
      const due=Number.isFinite(next)?t+Math.max(2,next*1000):Infinity;
      if (speechTimer!==null && (due===Infinity || Math.abs(due-speechDue)>2)) {
        clearTimeout(speechTimer);speechTimer=null;
      }
      if (!disposed && speechTimer===null && due!==Infinity) {
        speechDue=due;
        const id=setTimeout(()=>{
          if (speechTimer!==id || disposed) return;
          speechTimer=null;
          publish();
        },Math.min(2147483647,Math.ceil(due-t)));
        speechTimer=id;
      }
      const changed=speech!==speaking || vadMissing!==unknown;
      speech=speaking;vadMissing=unknown;
      return changed;
    }
    function updateDucking(t) {
      let changed=speechGate(t);
      const voice=current.get('voice');
      const correct=video&&rebaseDuck&&!batch;
      if (correct && (video.paused||voice?.state!=='loading'))rebaseDuck=false;
      for(const music of [current.get('music'),tails.get('music')]) {
        if (!music) continue;
        const d=music.cue.duck;
        if (!d) {
          if (music.dip) {delete music.dip;adjust(music,t);changed=true;}
          continue;
        }
        if (correct && !music.tail) {
          let result={gain:1,target:1,remaining:0};
          if(voice && !video.paused && !muted && levels.voice>0 && voice.cue.volume>0 &&
              !['blocked','error','loading'].includes(voice.state)) {
            const table=voice.timeline?{end:voice.total,rows:voice.list.map((s,i)=>
              ({i,start:s.at,end:endAt(s)}))}:rowMap(voice);
            const spans=[];
            for(const row of table.rows) {
              const s=voice.list[row.i];
              if(!s.volume)continue;
              for(const interval of intervals(s.asset)) {
                const a=row.start+Math.max(0,interval.start-s.trimIn);
                const b=Math.min(row.end,row.start+interval.end-s.trimIn);
                if(b>a)spans.push([a,b]);
              }
            }
            const desired=speechEnvelope(spans.sort((a,b)=>a[0]-b[0]),videoHead(voice,t),table.end,voice.cue.loop,d);
            if(speech||desired.target===1)result=desired;
          }
          music.dip={gain:result.gain,from:result.gain,target:result.target,
            length:result.remaining*1000/video.rate,start:t};
          adjust(music,t);changed=true;
        }
        const dip=music.dip??={gain:1,from:1,target:1,start:t,length:0};
        const previous=dip.gain;
        if (dip.length>0) {
          const f=bounded((t-dip.start)/dip.length);
          dip.gain=dip.from+(dip.target-dip.from)*f;
          if (f>=1) {dip.gain=dip.target;dip.length=0;changed=true;}
        }
        const target=speech?1-d.amount:1;
        if (dip.target!==target) {
          // Retarget the *current* gain so interrupted ramps are continuous.
          dip.from=dip.gain;dip.start=t;dip.target=target;
          dip.length=1000*(target<dip.from?d.attack:d.release)/(music.rate||1);
          if (!dip.length || dip.from===target) {dip.gain=target;dip.length=0;}
          changed=true;
        }
        if (dip.gain!==previous) adjust(music,t);
      }
      return changed;
    }
    function saveDuck(v,t) {
      if (!v.dip) return {};
      const {gain,target,start,length}=v.dip;
      return {duck:{gain,target,remaining:Math.max(0,start+length-t)*(v.rate||1)/1000}};
    }
    function restoreDuck(v,saved) {
      if (!saved?.duck) return;
      const {gain,target,remaining}=saved.duck;
      v.dip={gain,from:gain,target,length:remaining*1000/(v.rate||1),start:now()};
      adjust(v);
    }

    // An explicitly placed lane uses one monotonic transport. Media events
    // and boundary timers are independent of animation frames. Only when all
    // active sounds are blocked or buffering does this lane stop advancing.
    const timelineLength = list=>list.reduce((m,s)=>Math.max(m,endAt(s)),0);
    // Use an anchored epoch, not a sum of per-frame deltas. This keeps an
    // exact cut at 300 ms from lingering on screen after 30 x 10 ms frames.
    const playhead=(v,t)=>video&&!v.tail?masterTime(video,t/1000)+(video.offsets[v.kind]??0):
      v.since===null?v.position:Math.max(v.position,(t-v.since)/1000);
    function head(v,t) {
      const p=playhead(v,t);
      if(video&&!v.tail)return phase(p,v.total,v.cue.loop);
      if (p<v.total) return p;
      if (!v.cue.loop) return v.total;
      const remainder=p%v.total;
      return v.total-remainder<=Math.min(v.total*1e-8,Number.EPSILON*p*8)?0:remainder;
    }
    function timelineStatus(v) {
      const items=[...v.voices.values()], active=items.filter(s=>s.state==='playing');
      const delayed=v.order.find(i=>v.list[i].at>v.position);
      const blocked=items.find(s=>s.state==='blocked'), error=items.find(s=>s.state==='error');
      const loading=items.find(s=>s.state==='loading');
      const idx=active[0]?.index??blocked?.index??loading?.index??error?.index??delayed??v.order.at(-1);
      const state=v.ended?'ended':video?.paused?'paused':blocked?'blocked':active.length?'playing':loading?'loading':error?'error':'delay';
      return {level:levels[v.kind],asset:v.list[idx].asset,
        name:active.length?active.map(s=>s.name).join(' + '):assets.get(v.list[idx].asset)?.name||'',
        state,message:blocked?.message || error?.message || '',
        segmentIndex:idx,segmentCount:v.list.length,activeIndices:active.map(s=>s.index),
        timelineTime:head(v,now()),timelineDuration:v.total,
        delayRemaining:state==='delay' && delayed!==undefined ? Math.max(0,v.list[delayed].at-head(v,now())):0};
    }
    function adjustTimeline(v,t) {
      for (const item of v.voices.values()) {
        if (item.dead || !item.el) continue;
        const m=item.el;
        const base=v.tail?item.tailGain*bounded(1-(t-v.tail.start)/item.tailLength):item.gain;
        const volume=bounded(base*levels[v.kind]*(v.dip?.gain??1));
        item.effective=volume;
        if (Number.isFinite(volume) && m.volume!==volume) m.volume=volume;
        if (m.muted!==muted) m.muted=muted;
      }
    }
    function closeTimeline(v) {
      v.closed=true;
      clearTimeout(v.timer);
      if (tails.get(v.kind)===v) tails.delete(v.kind);
      for (const item of v.voices.values()) drop(item);
      for (const item of v.cache.values()) drop(item);
      v.voices.clear();v.cache.clear();
    }
    function retireTimeline(v) {
      clearTimeout(v.timer);
      for (const item of v.cache.values()) drop(item);
      v.cache.clear();
      const t=now();
      let length=0;
      for (const [i,item] of v.voices) {
        const left=item.el?limit(v.list[i],item.el)-item.el.currentTime:0;
        const ms=1000*Math.min(v.cue.fadeOut,left);
        if (item.state!=='playing'||!(ms>0)||!(item.gain>0)) {
          drop(item);v.voices.delete(i);
        } else {
          item.tailGain=item.gain;item.tailLength=ms;
          length=Math.max(length,ms);
          item.stop=setTimeout(()=>{if(!item.dead)drop(item);},ms);
        }
      }
      if (!length) return closeTimeline(v);
      release(tails.get(v.kind));
      v.tail={start:t,length};
      tails.set(v.kind,v);
      v.timer=setTimeout(()=>{closeTimeline(v);publish();},length);
    }
    function makeVoice(v,i) {
      const seg=v.list[i],a=source(seg);
      const item={index:i,name:a?.name||seg.asset,state:'loading',gain:0,attempt:0};
      const live=()=>!item.dead && !v.closed && !v.tail && v.voices.get(i)===item;
      function mark(state,message='') {
        if (item.dead || v.closed) return;
        item.state=state;item.message=message;
        if (live() && !v.syncing) syncTimeline(v,now(),true);
      }
      function issue() {
        mark('error',labels[v.kind]+'第 '+(i+1)+' 段「'+item.name+'」无法播放。');
        drop(item);
      }
      if (!a) {issue();return item;}
      const m=item.el=(root?.ownerDocument||document).createElement('audio');
      m.hidden=true;m.preload='auto';m.volume=0;
      m.dataset.track=v.kind;m.dataset.segment=String(i);m.className='fp-track-audio';
      function atEnd() {
        if (item.dead) return;
        mark('ended');drop(item);
      }
      function play() {
        if (!live() || item.requested || video?.paused) return;
        const pos=v.syncing?v.position:head(v,now());
        if (pos<seg.at || pos>=endAt(seg)) return syncTimeline(v,now());
        // A restored voice can finish loading while another voice keeps the
        // lane running. Catch up by the time advanced since the checkpoint.
        const target=video||item.cursor==null ? seg.trimIn+(pos-seg.at) : item.cursor+(pos-item.cursorAt);
        if (target>0 && !item.ready) return;
        if (seg.trimIn>=duration(m)) return issue();
        if (target>=limit(seg,m)) return atEnd();
        try {
          if (Math.abs(target-m.currentTime)>.00001) m.currentTime=target;
        } catch {return issue();}
        item.requested=true;
        item.cursor=null;
        const attempt=++item.attempt;
        const pending=()=>live() && item.attempt===attempt;
        function rejected(err) {
          if (!pending()) return;
          if (err?.name==='NotAllowedError' || err?.name==='AbortError') {
            item.requested=false;
            mark('blocked',labels[v.kind]+'需要点击后播放');
          } else issue();
        }
        try {
          const started=m.play();
          if (started?.then) started.then(()=>{
            if (pending() && !m.paused && item.state!=='playing') mark('playing');
          },rejected);
          else if (!m.paused) mark('playing');
        } catch(err) {rejected(err);}
      }
      function metadata(){
        if (item.dead || item.ready) return;
        item.ready=true;
        if (seg.trimIn>=duration(m)) return issue();
        if (live()&&video) syncTimeline(v,now(),true);
        else if (live()) play();
        else if (seg.trimIn>0) {
          try {m.currentTime=seg.trimIn;} catch {issue();}
        }
      }
      item.play=play;
      m.addEventListener('loadedmetadata',metadata);
      m.addEventListener('error',issue);
      m.addEventListener('ended',atEnd);
      m.addEventListener('playing',()=>{
        if(!live())return;
        if(video?.paused){if(!m.paused)m.pause();return;}
        if(!m.paused)mark('playing');
      });
      m.addEventListener('waiting',()=>{
        if (!live() || item.state!=='playing') return;
        item.attempt++;mark('loading');
      });
      m.addEventListener('pause',()=>{
        if (!live() || item.state!=='playing' || m.ended || !m.paused || video?.paused) return;
        item.attempt++;item.requested=false;
        mark('blocked',labels[v.kind]+'需要点击后播放');
      });
      for(const event of ['timeupdate','seeked','seeking','ratechange']) m.addEventListener(event,()=>{
        if (live()) {
          syncTimeline(v,now());
          if (v.kind==='voice' && updateDucking(now())) publish();
        }
      });
      m.src=typeof a.data==='string'?a.data:assetURL(a);
      if(m.readyState>=1)metadata();
      return item;
    }
    function planBoundary(v) {
      const next=v.cuts.find(c=>c>v.position);
      if (v.since!==null && next!==undefined && v.planned===next && v.timer!==null) return;
      clearTimeout(v.timer);
      v.timer=null;
      if (v.since===null || next===undefined) return;
      v.planned=next;
      const wait=Math.max(1,Math.ceil((next-v.position)*1000/(v.rate||1)-1e-7));
      const timer=setTimeout(()=>{
        if(v.closed || v.tail || timer!==v.timer)return;
        v.timer=null;
        syncTimeline(v,now());
      },Math.min(wait,2147483647));
      v.timer=timer;
    }
    function syncTimeline(v,t,force=false) {
      if (v.syncing || v.closed || v.tail || v.ended) return;
      v.syncing=true;
      const oldState=v.state;
      const absolute=playhead(v,t);
      const cycle=Math.floor(absolute/v.total);
      const wrapped=v.cue.loop&&(video?v.cycle!==undefined&&v.cycle!==cycle:absolute>=v.total);
      v.cycle=video?cycle:undefined;
      v.position=head(v,t);
      const active=activeAt(v.list,v.position);
      const weights=crossfadeGains(v.list,v.position,active);
      const wanted=new Set(active);
      let changed=force||wrapped;
      for (const [i,item] of v.voices) {
        if (wrapped || !wanted.has(i) || (video && item.dead && (force||item.state==='ended'))) {
          drop(item);v.voices.delete(i);changed=true;
        } else if (!video && !item.dead && item.el?.currentTime>=v.list[i].trimOut) {
          item.state='ended';drop(item);changed=true;
        }
      }
      advance(v,t);
      const releaseGain=v.cue.loop||!v.cue.fadeOut?1:bounded((v.total-v.position)/v.cue.fadeOut);
      const envelope=Math.min(v.attack,releaseGain)*v.cue.volume;
      for (const i of active) {
        if(!v.voices.has(i)) {
          const item=v.cache.get(i)||makeVoice(v,i);
          v.cache.delete(i);
          item.cursor=v.restorePositions?.get(i);
          item.cursorAt=v.position;
          v.voices.set(i,item);changed=true;
          if (!item.dead) root?.append(item.el);
        }
        const item=v.voices.get(i);
        item.gain=weights[i]*v.list[i].volume*envelope;
        if (!item.dead && item.el) {
          const m=item.el;
          if (m.playbackRate!==(v.rate||1))m.playbackRate=v.rate||1;
          if(video?.paused){
            if(item.state!=='paused') {
              item.attempt++;item.requested=false;item.state='paused';
              if (!m.paused)m.pause();
            }
          } else if(item.state==='paused'){
            item.state='loading';item.message='';
          }
          if(video&&item.ready) {
            const target=v.list[i].trimIn+v.position-v.list[i].at;
            if (Math.abs(m.currentTime-target)>(force||video.paused?.0001:.045)) {
              try {m.currentTime=target;} catch {item.message='音频定位失败';item.state='error';drop(item);}
            }
          }
        }
      }
      v.restorePositions=null;
      adjustTimeline(v,t);
      for (const item of v.voices.values()) {
        if(!item.dead && item.state==='loading' && !item.requested) item.play();
      }
      const items=[...v.voices.values()];
      const playing=items.some(s=>s.state==='playing');
      const pending=items.some(s=>s.state==='loading' || s.state==='blocked');
      v.ended=!v.cue.loop && v.position>=v.total;
      if (v.ended || video?.paused || (!video && !playing && pending)) v.since=null;
      else if (v.since===null || wrapped) v.since=t-v.position*1000;
      v.attackAt=playing && v.attack<1 ? t : null;
      // Keep only the next simultaneous group decoded ahead of its entrance.
      const next=v.order.find(i=>v.list[i].at>v.position);
      const future=next===undefined && v.cue.loop?v.order[0]:next;
      const target=future===undefined?null:v.list[future].at;
      for (const [i,item] of v.cache) {
        if (v.list[i].at!==target) {drop(item);v.cache.delete(i);}
      }
      if (target!==null) for (const i of v.order) {
        if (v.list[i].at===target && !v.cache.has(i)) v.cache.set(i,makeVoice(v,i));
      }
      const state=timelineStatus(v);
      v.state=state.state;
      if (wrapped) v.planned=null;
      planBoundary(v);
      v.syncing=false;
      if (changed || oldState!==v.state) publish();
      syncFrame();
    }
    function beginTimeline(kind,node,cue,saved) {
      const list=cue.segments.map(s=>({...s}));
      const cuts=[...new Set(list.flatMap(s=>[s.at,endAt(s)]))].sort((a,b)=>a-b);
      const v={timeline:true,kind,origin:node.id,cue:{...cue},list,
        order:list.map((_,i)=>i).sort((a,b)=>list[a].at-list[b].at||a-b),
        total:cuts.at(-1),cuts,voices:new Map(),cache:new Map(),timer:null,tail:null,
        position:saved?.time??0,since:null,ended:!!saved?.ended,fresh:!saved,rate:video?.rate??1,
        attack:saved?.attack??(cue.fadeIn>0?0:1),attackAt:null,
        restorePositions:new Map((saved?.cursors||[]).map(c=>[c.segmentIndex,c.time]))};
      current.set(kind,v);
      syncTimeline(v,now(),true);
      restoreDuck(v,saved);
    }
    function timelineSave(v,t) {
      const time=head(v,t);
      const ended=v.ended||(!v.cue.loop&&time>=v.total);
      const cursors=activeAt(v.list,time).map(i=>{
        const seg=v.list[i], item=v.voices.get(i),m=item?.el;
        const expected=item?.cursor==null?seg.trimIn+(time-seg.at):item.cursor+(time-item.cursorAt);
        const sourceTime=!item?.dead && item?.requested && seconds(m?.currentTime) &&
          m.currentTime>=seg.trimIn && m.currentTime<seg.trimOut ? m.currentTime :
          expected>=seg.trimIn && expected<seg.trimOut?expected:seg.trimIn;
        return {segmentIndex:i,segmentAsset:seg.asset,time:sourceTime};
      });
      return {nodeId:v.origin,asset:v.cue.asset,layout:'timeline',time,attack:v.attack,ended,cursors,...saveDuck(v,t)};
    }
    function checkTimeline(item,cue,reject) {
      const list=cue.segments, total=timelineLength(list);
      if (item.layout!=='timeline' || item.time>total || !Array.isArray(item.cursors) ||
          item.ended!==(item.time===total) || (item.ended&&cue.loop)) reject();
      const active=activeAt(list,item.time);
      if (active.length!==item.cursors.length) reject();
      active.forEach((i,j)=>{
        const row=item.cursors[j],seg=list[i];
        if(!record(row) || row.segmentIndex!==i || row.segmentAsset!==seg.asset ||
          !seconds(row.time) || row.time<seg.trimIn || row.time>=seg.trimOut) reject();
      });
    }
    function drop(slot) {
      if (!slot || slot.dead) return;
      slot.dead=true;
      if (slot.stop!==undefined) clearTimeout(slot.stop);
      const m=slot.el;
      m?.pause?.();
      m?.removeAttribute?.('src');
      m?.load?.();
      m?.remove?.();
    }
    function unschedule(v) {
      if (v.cutTimer!==null) clearTimeout(v.cutTimer);
      if (v.delayTimer!==null) clearTimeout(v.delayTimer);
      v.cutTimer=v.delayTimer=v.due=null;
      v.heldDelay=null;
    }
    function dropActive(v) {
      unschedule(v);
      const slot=v.slot;
      v.slot=null;v.el=null; // Invalidate pending play() promises before pause.
      drop(slot);
    }
    function release(v) {
      if (!v) return;
      if (v.timeline) return closeTimeline(v);
      if (v.tail) {
        clearTimeout(v.tail.timer);
        if (tails.get(v.kind)===v) tails.delete(v.kind);
        v.tail=null;
      }
      dropActive(v);
      drop(v.prepared);v.prepared=null;
    }
    function pump() {
      frame=null;
      if (disposed) return;
      const t=now();
      for (const v of current.values()) {
        if (v.timeline) syncTimeline(v,t);
        else if (v.state==='playing' && !checkCut(v)) adjust(v,t);
      }
      for (const v of tails.values()) {
        if (t-v.tail.start>=v.tail.length) release(v);
        else adjust(v,t);
      }
      if (updateDucking(t)) publish();
      syncFrame();
    }
    function syncFrame() {
      const need = !disposed && (tails.size || [...current.values()].some(v=>
        v.dip?.length>0 || (v.timeline ? v.since!==null && v.voices.size>0 :
          v.el && v.state==='playing' && (v.part.trimOut!==null || v.attackAt!==null ||
          (!v.cue.loop && v.cue.fadeOut>0)))));
      if (need && frame===null) frame=schedule(pump);
      if (!need && frame!==null) {cancel(frame); frame=null;}
    }
    function retire(kind) {
      const v=current.get(kind);
      if (!v) return;
      current.delete(kind);
      if (v.timeline) return retireTimeline(v);
      if (!v.el || v.state!=='playing' || !(v.cue.fadeOut>0)) return release(v);
      const start=now(), initial=gain(v,start);
      let length=v.cue.fadeOut*1000;
      if (!nativeLoop(v)) length=Math.min(length,(limit(v.part,v.el)-v.el.currentTime)*1000);
      if (!(length>0) || !(initial>0)) return release(v);
      unschedule(v);drop(v.prepared);v.prepared=null;
      release(tails.get(kind));
      tails.set(kind,v);
      v.tail={start,initial,length};
      // Release also in a background tab where animation frames may stop.
      v.tail.timer=setTimeout(()=>{release(v);publish();},length);
    }
    function finish(v,state,message='') {
      const visible=current.get(v.kind)===v;
      advance(v,now());v.attackAt=null;
      if (v.el && seconds(v.el.currentTime)) {
        v.position=Math.max(v.part.trimIn,Math.min(v.el.currentTime,limit(v.part,v.el)));
      }
      release(v);
      if (visible) {v.state=state;v.message=message;publish();}
      syncFrame();
    }
    function fail(v,reason='无法播放，请检查素材或编码。') {
      finish(v,'error',labels[v.kind]+'第 '+(v.index+1)+' 段「'+v.name+'」'+reason);
    }

    // A one-shot timer targets the out point. Never advance on wall time
    // alone: buffering may have stopped the decoder. RAF and media events
    // provide extra checks during rate changes, seeks and delayed timers.
    function checkCut(v) {
      if (v.tail || v.state!=='playing' || !v.el || v.part.trimOut===null ||
          !(v.el.currentTime>v.part.trimIn) || v.el.currentTime+1e-7<v.part.trimOut) return false;
      complete(v);return true;
    }
    function armCut(v) {
      if (v.cutTimer!==null) clearTimeout(v.cutTimer);
      v.cutTimer=null;
      if (v.tail || v.state!=='playing' || !v.el || v.part.trimOut===null) return;
      const el=v.el, index=v.index;
      if (checkCut(v)) return;
      const wait=(v.part.trimOut-el.currentTime)*1000/(el.playbackRate>0?el.playbackRate:1);
      const handle=setTimeout(()=>{
        if (v.cutTimer!==handle || v.el!==el || v.index!==index) return;
        v.cutTimer=null;
        armCut(v);
      },Math.min(2147483647,Math.max(4,Math.ceil(wait-1e-6))));
      v.cutTimer=handle;
    }
    function playing(v) {
      if (!v.el || v.tail || v.state==='playing' || v.due!==null || video?.paused || v.el.paused) return;
      v.state='playing';v.message='';
      if (v.attack<1) v.attackAt=now();
      adjust(v);armCut(v);syncFrame();publish();
    }
    function suspend(v,blocked) {
      if (v.tail || !v.el) return;
      v.attempt++; // A late resolution from the previous play() cannot resume this stall.
      advance(v,now());v.attackAt=null;
      v.state=blocked?'blocked':'loading';
      v.message=blocked?labels[v.kind]+'需要点击后播放':'';
      armCut(v);syncFrame();publish();
    }
    function request(v) {
      const slot=v.slot, m=v.el;
      if (!m || v.tail || !slot.ready || v.due!==null || video?.paused) return;
      const attempt=++v.attempt;
      v.state='loading';v.message='';slot.requested=true;
      const live=()=>slot===v.slot && !v.tail && attempt===v.attempt;
      function rejected(err) {
        if (!live()) return;
        if (err?.name==='NotAllowedError' || err?.name==='AbortError') suspend(v,true);
        else fail(v);
      }
      try {
        const started=m.play();
        if (started?.then) started.then(()=>{if(live()&&!m.paused)playing(v);},rejected);
        else if (!m.paused) playing(v);
      } catch(err) { rejected(err); }
    }

    function startReady(v) {
      const slot=v.slot;
      if (!slot || v.tail) return;
      if (slot.problem) return fail(v,slot.problem);
      if (v.due!==null || !slot.ready || slot.requested) return;
      if (slot.exhausted) return complete(v);
      request(v);
    }
    // A prepared element is never played and never attached to the player
    // until the previous cut has stopped. Readiness and failures on the old
    // source are ignored when a scene changes while metadata is loading.
    function prepare(v,index,position) {
      const seg=v.list[index],a=source(seg);
      const slot={index,ready:position===0,requested:false,dead:false,goal:position};
      if (!a) {slot.problem='缺少本地音频素材。';return slot;}
      const m=slot.el=(root?.ownerDocument || document).createElement('audio');
      m.hidden=true;
      m.preload='auto';
      m.dataset.track=v.kind;
      m.dataset.segment=String(index);
      m.className='fp-track-audio';
      function metadata() {
        if (slot.dead) return;
        const d=duration(m);
        if (Number.isFinite(d)) lengths.set(seg.asset,d);
        if (seg.trimIn>=d) slot.problem='裁剪起点超出音频时长。';
        else if (!slot.ready) {
          if (slot.goal>=limit(seg,m)) slot.exhausted=true;
          else {
            try { m.currentTime=slot.goal; }
            catch { slot.problem='无法定位至音频片段。'; }
          }
          slot.ready=true;
        }
        if (v.slot===slot) {
          if(video && !v.tail && !batch && !slot.problem) alignSequential(v,videoHead(v,now()),true);
          else {adjust(v);startReady(v);}
        }
      }
      m.addEventListener('loadedmetadata',metadata);
      m.addEventListener('error',()=>{
        if (slot.dead) return;
        slot.problem='无法播放，请检查素材或编码。';
        if (v.slot===slot) fail(v,slot.problem);
      });
      m.src=typeof a.data==='string'?a.data:assetURL(a);
      if (m.readyState>=1) metadata();
      return slot;
    }
    function adjacent(v,index) {
      if (index<0 || index===v.index) return false;
      const next=v.list[index];
      return v.part.asset===next.asset && v.part.trimOut===next.trimIn && next.delay===0;
    }
    function lookAhead(v) {
      const next=nativeLoop(v)?-1:nextIndex(v);
      if (v.prepared && v.prepared.index!==next) {drop(v.prepared);v.prepared=null;}
      if (next>=0 && !v.prepared && !adjacent(v,next)) v.prepared=prepare(v,next,v.list[next].trimIn);
    }
    function complete(v) {
      if (v.tail) {release(v);syncFrame();return;}
      const index=nextIndex(v);
      advance(v,now());
      if (index<0) return finish(v,'ended');
      // Adjacent cuts from the same source need no pause or decode reset.
      if (adjacent(v,index) && v.el && !v.el.ended && !v.el.paused &&
          v.el.currentTime<limit(v.list[index],v.el)) {
        v.index=index;v.part=v.list[index];v.position=v.part.trimIn;
        v.el.dataset.segment=String(index);
        lookAhead(v);adjust(v);armCut(v);syncFrame();publish();
        return;
      }
      v.attackAt=null;
      dropActive(v);
      segment(v,index);
    }
    function segment(v,index,saved) {
      v.index=index;v.part=v.list[index];
      v.name=assets.get(v.part.asset)?.name || v.part.asset;
      v.position=saved?.time ?? v.part.trimIn;
      v.message='';
      if (saved?.ended) {v.state='ended';return;}
      const slot=v.prepared || prepare(v,index,v.position);
      v.prepared=null;v.slot=slot;v.el=slot.el;
      if (!v.el || slot.problem) return fail(v,slot.problem);
      const m=v.el;
      m.playbackRate=v.rate||1;
      m.loop=nativeLoop(v);
      if (slot.goal!==v.position) {
        slot.goal=v.position;
        if (slot.ready && m.readyState===0 && v.position>0) slot.ready=false;
        if (slot.ready) {
          try {m.currentTime=v.position;} catch {return fail(v,'无法定位至音频片段。');}
        }
      }
      const listen=(event,fn)=>m.addEventListener(event,()=>{if(v.slot===slot)fn()});
      listen('ended',()=>{
        if (video&&!v.tail)alignSequential(v,videoHead(v,now()),false);
        else complete(v);
      });
      listen('playing',()=>playing(v));
      listen('waiting',()=>{if(v.state==='playing')suspend(v,false);});
      listen('pause',()=>{
        if (v.state==='playing' && !v.tail && m.paused && !video?.paused && !m.ended && !checkCut(v)) suspend(v,true);
      });
      listen('timeupdate',()=>{
        if(!checkCut(v))adjust(v);
        if(v.kind==='voice' && updateDucking(now()))publish();
      });
      for(const event of ['seeked','seeking','ratechange'])listen(event,()=>{
        armCut(v);
        if (v.kind==='voice') publish();
      });
      const delay=saved?.delayRemaining ?? (saved ? 0 : v.part.delay);
      root?.append(m);
      lookAhead(v);
      defer(v,delay);syncFrame();publish();
    }
    function defer(v,delay) {
      const slot=v.slot;
      unschedule(v);
      v.state=video?.paused?'paused':delay>0?'delay':'loading';
      if (video?.paused) {
        v.heldDelay=delay;
      } else if (delay>0) {
        const speed=v.rate||1;
        v.due=now()+delay*1000/speed;
        const wake=()=>{
          if (v.slot!==slot || v.due===null || v.delayTimer!==id)return;
          if (delayLeft(v)>1e-7) {
            id=v.delayTimer=setTimeout(wake,Math.ceil(delayLeft(v)*1000/speed));
            return;
          }
          v.delayTimer=v.due=null;v.state='loading';
          adjust(v);startReady(v);publish();
        };
        let id=v.delayTimer=setTimeout(wake,Math.ceil(delay*1000/speed-1e-7));
      }
      adjust(v);
      startReady(v);
    }
    function begin(kind,node,cue,saved) {
      if (cue.layout==='timeline') return beginTimeline(kind,node,cue,saved);
      const list=tracks(cue).map(part=>({...part}));
      const v={kind,origin:node.id,cue:{...cue},list,el:null,slot:null,prepared:null,
        attempt:0,cutTimer:null,delayTimer:null,due:null,tail:null,fresh:!saved,rate:video?.rate??1,
        attack:saved?.attack??(cue.fadeIn>0?0:1),attackAt:null};
      current.set(kind,v);
      segment(v,saved?.segmentIndex??0,saved);
      restoreDuck(v,saved);
    }
    function videoHead(v,t) {
      return masterTime(video,t/1000)+(video.offsets[v.kind]??0);
    }
    // A sequential lane has authored silences before segments. Decoder
    // metadata (or the project's measured duration) resolves untrimmed ends.
    function rowMap(v) {
      let end=0;
      const rows=v.list.map((s,i)=>{
        const m=i===v.index?v.el:v.prepared?.index===i?v.prepared.el:null;
        const a=assets.get(s.asset);
        const stop=s.trimOut??lengths.get(s.asset)??a?.duration??a?.vad?.duration??duration(m);
        const start=end+s.delay;
        end=start+Math.max(0,stop-s.trimIn);
        return {i,start,end,stop};
      });
      return {rows,end};
    }
    function laneHead(v,t) {
      if (v.timeline)return head(v,t);
      const row=rowMap(v).rows[v.index];
      if (!Number.isFinite(row.start))return v.lastElapsed??0;
      const pos=v.slot?.ready&&seconds(v.el?.currentTime)?v.el.currentTime:v.position;
      return Math.max(0,row.start+Math.max(0,pos-v.part.trimIn)-delayLeft(v));
    }
    function alignSequential(v,elapsed,force) {
      if (v.state==='error'&&!force)return;
      const {rows,end}=rowMap(v);
      const pos=phase(elapsed,end,v.cue.loop);
      v.lastElapsed=pos;
      const row=rows.find(r=>pos+1e-9<r.end);
      if (!row) {
        if (v.el)release(v);
        v.index=v.list.length-1;v.part=v.list[v.index];
        v.position=rows.at(-1).stop;v.state='ended';v.attackAt=null;
        return;
      }
      const left=Math.max(0,row.start-pos);
      const target=v.list[row.i].trimIn+Math.max(0,pos-row.start);
      if (row.i!==v.index||!v.el) {
        dropActive(v);
        if(v.prepared && v.prepared.index!==row.i){drop(v.prepared);v.prepared=null;}
        segment(v,row.i,{time:target,delayRemaining:left});
        return;
      }
      const m=v.el,slot=v.slot,paused=!!video?.paused;
      const changed=m.playbackRate!==v.rate;
      if (changed)m.playbackRate=v.rate;
      const wait=delayLeft(v);
      const deferred=wait>0||v.state==='delay';
      v.position=slot.goal=target;
      if (slot.ready && Math.abs(m.currentTime-target)>((force||paused)?.0001:.045)) {
        try {m.currentTime=target;}catch {return fail(v,'无法定位到视频对应的声音。');}
      }
      if (paused||left>1e-9) {
        if (force || (paused&&v.state!=='paused') || (!paused&&v.state!=='delay') ||
            Math.abs(wait-left)>.02 || !m.paused) {
          v.attempt++;slot.requested=false;v.attackAt=null;
          v.state=paused?'paused':'delay';v.message='';
          if(!m.paused)m.pause();
          defer(v,left);
        }
      } else if (v.state==='paused'||deferred){
        slot.requested=false;
        defer(v,0);
      } else {
        startReady(v);
        if (changed||force)armCut(v);
        adjust(v);
      }
    }
    function alignVideo(t,force) {
      for(const v of current.values()) {
        const elapsed=videoHead(v,t);
        v.fresh=false;v.rate=video.rate;
        if(force) {
          v.attack=v.cue.fadeIn?bounded((elapsed-(v.timeline?v.list[v.order[0]].at:v.list[0].delay))/v.cue.fadeIn):1;
          v.attackAt=null;
        }
        if(v.timeline) {
          if(v.ended&&(v.cue.loop||elapsed<v.total))v.ended=false;
          if(force)v.planned=null;
          syncTimeline(v,t,force);
        } else {
          alignSequential(v,elapsed,force);
          if(v.state==='playing'&&v.attack<1&&!video.paused&&v.attackAt===null)v.attackAt=t;
        }
      }
    }
    function syncVideo(data) {
      if(disposed)return;
      const t=now(),old=video,next=inputVideo(data,t/1000,old);
      const attach=!!data.attach||!old;
      const force=attach || !!data.discontinuity || old.paused!==next.paused ||
        old.rate!==next.rate || Math.abs(masterTime(old,t/1000)-next.time)>.045;
      for(const [kind,v] of current) {
        if(next.offsets[kind]===undefined) {
          next.offsets[kind]=v.fresh&&data.firstClip!==false?0:laneHead(v,t)-next.time;
        }
      }
      change(()=>{
        video=next;
        rebaseDuck||=force;
        if(video.paused)for(const v of tails.values())release(v);
        alignVideo(t,force);
      });
    }
    function detachVideo() {
      if(!video||disposed)return;
      change(()=>{
        const t=now();
        alignVideo(t,false);
        const old=video;video=null;
        for(const v of current.values()) {
          v.rate=1;v.fresh=false;
          if(v.timeline) {
            v.since=null;v.planned=null;v.cycle=undefined;
            syncTimeline(v,t,true);
          } else if(v.state!=='ended') {
            alignSequential(v,masterTime(old,t/1000)+old.offsets[v.kind],true);
          }
        }
      });
    }
    function enter(node) {
      if(video)detachVideo();
      change(()=>{
        for (const kind of kinds) {
          const old=current.get(kind), cue=node.tracks?.[kind];
          if (old?.timeline) syncTimeline(old,now());
          const alive=old?.timeline?!old.ended:!!old?.el;
          if (alive && old.cue.carry && !cue?.stop &&
              (!cue || (old.cue.layout===cue.layout && samePlaylist(old.list,tracks(cue))))) {
            old.fresh=false;
            if (cue) {
              advance(old,now());
              old.origin=node.id;
              if (old.dip && ['attack','release','amount'].some(k=>old.cue.duck?.[k]!==cue.duck?.[k])) {
                old.dip.target=old.dip.gain;
                old.dip.length=0;
              }
              old.cue={...cue};
              if (!cue.fadeIn) {old.attack=1;old.attackAt=null;}
              if (old.timeline) syncTimeline(old,now());
              else {
                old.el.loop=nativeLoop(old);
                lookAhead(old);adjust(old);
              }
            }
            continue;
          }
          retire(kind);
          if (cue && !cue.stop) begin(kind,node,cue);
        }
      });
    }
    function clear() {
      video=null;rebaseDuck=false;
      if (speechTimer!==null)clearTimeout(speechTimer);
      speechTimer=null;speech=false;vadMissing=false;
      for (const v of current.values()) release(v);
      current.clear();
      for (const v of tails.values()) release(v);
      tails.clear();
      syncFrame();
    }
    function reset() {change(clear);}
    function dispose() {if(!disposed){disposed=true;clear();}}
    function unlock() {
      change(()=>{
        for (const v of current.values()) {
          if (!v.timeline) {if (v.state==='blocked') request(v);continue;}
          syncTimeline(v,now());
          for (const item of v.voices.values()) {
            if (item.state!=='blocked') continue;
            item.state='loading';item.message='';
            item.play();
          }
          syncTimeline(v,now(),true);
        }
      });
    }
    function setVolume(kind,level) {
      if (!kinds.includes(kind) || !unit(level)) return;
      change(()=>{levels[kind]=level;adjust(current.get(kind));adjust(tails.get(kind));});
    }
    function setMuted(value) {
      change(()=>{
        muted=!!value;
        for (const v of current.values()) adjust(v);
        for (const v of tails.values()) adjust(v);
      });
    }

    // The outer checkpoint verifies the project. Resolve all media and trim
    // settings from the authored cue; a save file never supplies a media URL.
    function snapshot() {
      const lanes={};
      const t=now();
      updateDucking(t);
      for (const [kind,v] of current) {
        advance(v,t);
        if (v.timeline) {lanes[kind]=timelineSave(v,t);continue;}
        if (v.state==='error') continue;
        let index=v.index, delayRemaining=delayLeft(v);
        let time=v.slot?.ready && delayRemaining===0 && seconds(v.el?.currentTime)
          ? Math.max(v.part.trimIn,v.el.currentTime) : v.position;
        let ended=v.state==='ended';
        // A save may run after the media clock crossed a boundary but before
        // its event arrived. Serialize the next cursor without playing it.
        if (!ended && v.el && !nativeLoop(v) && (v.el.ended || time>=limit(v.part,v.el))) {
          const next=nextIndex(v);
          if (next<0) {ended=true;time=Math.min(time,limit(v.part,v.el));}
          else {index=next;time=v.list[next].trimIn;delayRemaining=v.list[next].delay;}
        }
        lanes[kind]={nodeId:v.origin,asset:v.cue.asset,time,attack:v.attack,ended,...saveDuck(v,t)};
        if (v.cue.segments) Object.assign(lanes[kind],{segmentIndex:index,segmentAsset:v.list[index].asset,delayRemaining});
      }
      return {version:1,levels:{...levels},muted,lanes,...(video?{video:videoRecord(video,t/1000,lanes)}:{})};
    }
    function validate(saved) {
      if (saved===undefined) return true;
      const onlyKinds=x=>record(x)&&Object.keys(x).every(k=>kinds.includes(k));
      if (!record(saved) || saved.version!==1 || typeof saved.muted!=='boolean' ||
          !onlyKinds(saved.levels) || !kinds.every(k=>unit(saved.levels[k])) || !onlyKinds(saved.lanes))
        throw Error('存档的混音设置无效');
      if(saved.video!==undefined&&!validVideo(saved.video,saved.lanes))throw Error('存档的视频同步参数无效');
      for (const [kind,item] of Object.entries(saved.lanes)) {
        const cue=nodes.get(item?.nodeId)?.tracks?.[kind];
        const reject=()=>{throw Error('存档的'+labels[kind]+'轨道或播放位置无效');};
        if (!record(item) || !cue || cue.stop || cue.asset!==item.asset ||
            !seconds(item.time) || !unit(item.attack) || typeof item.ended!=='boolean') reject();
        const parts=tracks(cue);
        if (!parts.every(source)) reject();
        if (item.duck!==undefined) {
          const d=item.duck,c=cue.duck;
          if (kind!=='music' || !record(d) || !c || !unit(d.gain) || !seconds(d.remaining) ||
              (d.target!==1 && d.target!==1-c.amount) || d.remaining>Math.max(c.attack,c.release)+1e-6)
            reject();
        }
        if (cue.layout==='timeline') {checkTimeline(item,cue,reject);continue;}
        if (item.layout!==undefined || item.cursors!==undefined) reject();
        const i=item.segmentIndex;
        if (!cue.segments) {
          if (i!==undefined || item.delayRemaining!==undefined || item.segmentAsset!==undefined) reject();
          continue;
        }
        if (!Number.isSafeInteger(i) || i<0 || i>=parts.length) reject();
        const seg=parts[i], left=item.delayRemaining;
        const end=Math.min(seg.trimOut??Infinity,lengths.get(seg.asset)??Infinity);
        if (item.segmentAsset!==seg.asset || !seconds(left) || left>seg.delay+1e-8 ||
            (left>0 && (item.ended || item.time!==seg.trimIn)) ||
            item.time<seg.trimIn || item.time>end || (!item.ended && item.time===end) ||
            (item.ended && (cue.loop || i!==parts.length-1))) reject();
      }
      return true;
    }
    function restore(saved) {
      validate(saved);
      change(()=>{
        clear();
        if (!saved) return;
        if(saved.video)video=inputVideo(saved.video,now()/1000);
        muted=saved.muted;
        Object.assign(levels,saved.levels);
        for (const [kind,item] of Object.entries(saved.lanes)) {
          const node=nodes.get(item.nodeId);
          begin(kind,node,node.tracks[kind],item);
        }
        if(video)alignVideo(now(),true);
      });
    }
    return { enter,reset,dispose,snapshot,validate,restore,setVolume,setMuted,unlock,status,syncVideo,detachVideo };
  }
  globalThis.FilmMixer=Object.freeze({create,crossfadeGains});
})();

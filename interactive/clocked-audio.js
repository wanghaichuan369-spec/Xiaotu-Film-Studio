// Optional local PCM renderer. Each lane's cuts occupy integer sample ranges
// in a single buffer. Only node transitions and user actions touch transport;
// JavaScript callbacks do not start the next cut or restart a loop.
(() => {
  'use strict';
  const clamp=x=>Math.max(0,Math.min(1,x));
  const near=x=>Math.round(x*1e9)/1e9;
  const isAudio=a=>a?.type==='audio' && (globalThis.FilmCore?.localMedia?.(a) || (typeof a.data==='string' &&
    /^data:audio\/[\w.+-]+(?:;charset=[\w.-]+)?;base64,/i.test(a.data)));
  function union(pairs) {
    const out=[];
    for (const [a,b] of pairs.sort((x,y)=>x[0]-y[0])) {
      if (!(b>a)) continue;
      const prev=out.at(-1);
      if (prev && a<=prev[1]+1e-9) prev[1]=Math.max(prev[1],b);
      else out.push([a,b]);
    }
    return out;
  }
  function readBase64(data) {
    const text=data.slice(data.indexOf(',')+1);
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text).buffer;
    const raw=atob(text),bytes=new Uint8Array(raw.length);
    for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
    return bytes.buffer;
  }
  // Use an offline memory budget before allocating long silent spans. An
  // unsupported layout/codec falls back to the media-element transport.
  const LIMIT=192*1024*1024;
  function renderPCM(ctx,parts,timeline,buffers,intervals,missing,reserve) {
    const sr=ctx.sampleRate;
    let frameCount=0,channels=1;
    const rows=parts.map((s,i)=>{
      const input=buffers[i];
      if (input.sampleRate!==sr || input.numberOfChannels<1 || input.numberOfChannels>2)
        throw Error('声道或采样率不兼容');
      channels=Math.max(channels,input.numberOfChannels);
      const first=Math.round(s.trimIn*sr);
      const last=s.trimOut===null?input.length:Math.min(input.length,Math.round(s.trimOut*sr));
      if (last<=first) throw Error('裁剪后没有有效采样');
      const a=timeline?Math.round(s.at*sr):frameCount+Math.round(s.delay*sr);
      const b=a+(last-first);
      frameCount=Math.max(frameCount,b);
      return {i,a,b,first,last,start:a/sr,end:b/sr,segment:s,pairs:[]};
    });
    const sorted=rows.slice().sort((x,y)=>x.a-y.a||x.i-y.i);
    const live=new Set();
    for(const r of sorted) {
      for(const prev of live) {
        if (prev.b<=r.a) {live.delete(prev);continue;}
        if (!r.segment.crossfade)continue;
        const span={a:r.a,b:Math.min(prev.b,r.b),nested:r.b<prev.b};
        prev.pairs.push({...span,incoming:false});
        r.pairs.push({...span,incoming:true});
      }
      live.add(r);
    }
    const only=rows[0];
    const reuse=rows.length===1 && only.a===0 && only.first===0 &&
      only.last===buffers[0].length && only.segment.volume===1;
    if (!reuse)reserve(frameCount*channels*4);
    const pcm=reuse?buffers[0]:ctx.createBuffer(channels,frameCount,sr);
    if (!reuse) {
      for(const r of rows) {
        if (!r.segment.volume) continue;
        const input=buffers[r.i];
        for(let c=0;c<channels;c++) {
          const src=input.getChannelData(Math.min(c,input.numberOfChannels-1));
          const dest=pcm.getChannelData(c);
          for(let n=r.a,k=r.first;n<r.b;n++,k++) {
            let weight=r.segment.volume;
            for(const pair of r.pairs) {
              if (n<pair.a || n>=pair.b)continue;
              const u=(n-pair.a)/(pair.b-pair.a);
              const f=pair.nested?1-Math.abs(2*u-1):u;
              weight*=pair.incoming?f:1-f;
            }
            dest[n]+=src[k]*weight;
          }
        }
      }
    }
    const speech=[];
    for(const r of rows) {
      const s=r.segment;
      r.unknown=missing(s.asset);
      if (s.volume===0) continue;
      for(const w of intervals(s.asset)) {
        const start=Math.max(r.first,Math.ceil(w.start*sr-1e-7));
        const end=Math.min(r.last,Math.ceil(w.end*sr-1e-7));
        if (end>start) speech.push([(r.a+start-r.first)/sr,(r.a+end-r.first)/sr]);
      }
    }
    return {pcm,rows,sorted,duration:frameCount/sr,speech:union(speech),
      cuts:[...new Set(rows.flatMap(r=>[r.start,r.end]))].sort((a,b)=>a-b)};
  }

  function rampAt(steps,t) {
    let r;
    for (const step of steps||[]) {
      if (step.at>t)break;
      r=step;
    }
    if (!r) return {gain:1,target:1,remaining:0};
    const remaining=Math.max(0,r.end-t);
    const gain=remaining>0?r.from+(r.target-r.from)*clamp((t-r.at)/(r.end-r.at)):r.target;
    return {gain,target:r.target,remaining};
  }
  function duckSteps(cfg,wins,t,initial) {
    const events=[];
    for (const [a,b] of wins) {
      if (b<=t)continue;
      if (a>t)events.push([a,true]);
      events.push([b,false]);
    }
    events.unshift([t,wins.some(([a,b])=>a<=t&&t<b)]);
    const steps=[];
    for (const [at,on] of events) {
      const old=steps.length?rampAt([steps.at(-1)],at):initial;
      const target=on?1-cfg.amount:1;
      // Preserve an interrupted ramp's exact gain and remaining time.
      const length=target===old.gain?0:target===old.target?old.remaining:
        target<old.gain?cfg.attack:cfg.release;
      steps.push({at,from:old.gain,target,end:at+length});
    }
    return steps;
  }
  function setSteps(param,steps) {
    param.cancelScheduledValues(steps[0].at);
    for (let i=0;i<steps.length;i++) {
      const r=steps[i],until=Math.min(r.end,steps[i+1]?.at??Infinity);
      if (until<=r.at) param.setValueAtTime(r.target,r.at);
      else {
        param.setValueAtTime(r.from,r.at);
        const f=clamp((until-r.at)/(r.end-r.at));
        param.linearRampToValueAtTime(r.from+(r.target-r.from)*f,until);
      }
    }
  }

  function create({project,Context,html,fallbackReason,tracks,samePlaylist,activeAt,endAt,
                   intervals,missing,kinds,onStatus,masterTime,videoRecord,inputVideo,phase,speechEnvelope}) {
    const assets=new Map(project.assets.map(a=>[a.id,a]));
    const nodes=new Map(project.nodes.map(n=>[n.id,n]));
    const current=new Map(),tails=new Map(),decoded=new Map(),plans=new Map();
    const levels={music:1,voice:1,sfx:1};
    const ctx=new Context({latencyHint:'interactive'});
    let out;
    try {
      if (!ctx.decodeAudioData || !ctx.createBufferSource || !ctx.createBuffer || !(ctx.sampleRate>0))
        throw Error('音频时钟不可用');
      out=ctx.createGain();out.connect(ctx.destination);
    } catch(e) {ctx.close?.()?.catch?.(()=>{});throw e;}
    let muted=false,disposed=false,fallback=false,started=false,timer=null,bytes=0;
    let video=null;
    // Limit the amount of compressed media being decoded simultaneously.
    const queues=[Promise.resolve(),Promise.resolve()];
    let decoder=0,pendingTimeout=null;
    let gateWindows=[],renew=Infinity,attempt=0;
    const running=()=>!ctx.state || ctx.state==='running';
    const live=()=>!disposed&&!fallback;
    const clock=()=>ctx.currentTime;
    const lead=()=>Math.ceil((clock()+.008)*ctx.sampleRate)/ctx.sampleRate;
    function reserve(size) {
      if (!Number.isSafeInteger(size) || size<0 || bytes+size>LIMIT)throw Error('预解码占用较大');
      bytes+=size;
    }
    function decode(id) {
      if (!decoded.has(id)) {
        const asset=assets.get(id);
        const slot=decoder++%queues.length;
        const task=queues[slot].then(()=>{
          if (!live()) throw Error('已停止');
          if (!isAudio(asset))throw Error('本地音轨不可用');
          if ((asset.duration||asset.vad?.duration||0)*ctx.sampleRate*4>LIMIT-bytes)throw Error('素材过长');
          const decodeBytes=payload=>new Promise((resolve,reject)=>{
            const p=ctx.decodeAudioData(payload,resolve,reject);
            p?.then?.(resolve,reject);
          });
          return typeof asset.data==='string'?decodeBytes(readBase64(asset.data)):asset.data.arrayBuffer().then(decodeBytes);
        }).then(buf=>{reserve(buf.length*buf.numberOfChannels*4);return buf;});
        decoded.set(id,task);
        queues[slot]=task.then(()=>{},()=>{});
      }
      return decoded.get(id);
    }
    function plan(cue) {
      const parts=tracks(cue);
      const key=JSON.stringify([cue.layout,...parts.map(s=>[s.asset,s.trimIn,s.trimOut,s.delay,s.volume,s.at,s.crossfade])]);
      if (!plans.has(key)) {
        const result={};
        result.promise=Promise.all(parts.map(s=>decode(s.asset))).then(buffers=>{
          if (!live())return;
          result.value=renderPCM(ctx,parts,cue.layout==='timeline',buffers,intervals,missing,reserve);
          return result.value;
        });
        plans.set(key,result);
      }
      return plans.get(key);
    }
    // Warm only upcoming local cues; failures here are not playback failures
    // unless that cue is actually selected.
    function prefetch(node) {
      if (bytes>LIMIT/2)return;
      for(const exit of (node.exits||[]).slice(0,5)) {
        const target=nodes.get(exit.target);
        for(const cue of Object.values(target?.tracks||{})) {
          if (cue?.asset && tracks(cue).every(s=>(assets.get(s.asset)?.data?.length??Infinity)<4e6))
            plan(cue).promise.catch(()=>{});
        }
      }
    }
    function unsound(v) {
      if (v.src) {
        v.src.onended=null;
        try {v.src.stop();} catch {}
        for(const n of [v.src,v.env,v.duck,v.level])try {n.disconnect();}catch{}
        v.src=v.env=v.duck=v.level=null;
      }
    }
    function stop(v) {
      if (!v || v.dead) return;
      v.dead=true;
      unsound(v);
      if(tails.get(v.kind)===v)tails.delete(v.kind);
    }
    function clear() {
      attempt++;
      if(timer!==null)clearTimeout(timer);
      if (pendingTimeout!==null)clearTimeout(pendingTimeout);
      pendingTimeout=null;
      timer=null;gateWindows=[];renew=Infinity;video=null;
      for(const v of current.values())stop(v);
      for(const v of tails.values())stop(v);
      current.clear();tails.clear();
    }
    function closeContext() {
      ctx.removeEventListener?.('statechange',stateChange);
      try {out.disconnect();ctx.close?.()?.catch?.(()=>{});}catch{}
      decoded.clear();plans.clear();
    }
    function dispose() {
      if(disposed)return;
      disposed=true;clear();closeContext();
    }
    function downgrade(message) {
      if (!live()) return;
      const saved=snapshot();
      const present=[...current.values()];
      fallback=true;clear();closeContext();
      fallbackReason(message);
      // A broken authored reference can also make its own snapshot invalid.
      // Keep valid cursors when one unsupported cue cannot be recovered.
      try {html.validate(saved);}
      catch {
        for(const v of present) {
          const one={...saved,lanes:{[v.kind]:saved.lanes[v.kind]}};
          delete one.video;
          try {html.validate(one);}catch {
            delete saved.lanes[v.kind];
            if(saved.video)delete saved.video.offsets[v.kind];
          }
        }
      }
      html.restore(saved);
    }
    function stateChange() {
      if (!live()||!started)return;
      if (ctx.state==='closed')return downgrade('音频时钟已关闭');
      if (video) {
        const t=clock();
        let corrected=false;
        try {
          for (const v of current.values()) if (follow(v,t,false))corrected=true;
          if (corrected)duck(t,true);
        } catch {return downgrade('设备切换后无法恢复同步');}
      }
      publish();
    }
    ctx.addEventListener?.('statechange',stateChange);
    function unlock() {
      if (running() || !live())return;
      const token=++attempt;
      const update=()=>{if(live()&&token===attempt)stateChange();};
      try {Promise.resolve(ctx.resume()).then(update,update);} catch {update();}
    }
    const position=(v,t)=>{
      const d=v.plan.duration;
      if (v.ended)return d;
      const local=v.offset+(v.held?0:Math.max(0,t-v.start)*v.rate);
      if (!v.cue.loop)return Math.min(d,near(local));
      // Normalize by sample count, not a chain of media-ended callbacks.
      const pos=local%d;
      return d-pos<=1e-9?0:near(pos);
    };
    const activeRows=(v,p)=>v.plan.sorted.filter(r=>r.start<=p&&p<r.end);
    const laneLevel=v=>levels[v.kind]*v.cue.volume;
    const attack=(v,t)=>v.cue.fadeIn>0?clamp(v.attack+(v.held?0:Math.max(0,t-v.attackStart)*v.rate/v.cue.fadeIn)):1;
    const envelope=(v,t)=>Math.min(attack(v,t),!v.cue.loop && v.cue.fadeOut?
      clamp((v.end-t)*v.rate/v.cue.fadeOut):1);
    function configureEnvelope(v,t) {
      const old=v.env.gain;
      const fi=v.cue.fadeIn/v.rate,fo=v.cue.loop?0:v.cue.fadeOut/v.rate;
      old.cancelScheduledValues(t);
      old.setValueAtTime(envelope(v,t),t);
      const points=[v.attackStart,v.attackStart+(1-v.attack)*fi];
      if(fo) {
        points.push(v.end-fo,v.end);
        const cross=v.attackStart+(v.end-v.attackStart-fo*v.attack)*fi/(fi+fo);
        if(fi && cross>v.attackStart && cross<v.end)points.push(cross);
      }
      let last=t;
      for(const x of points.sort((a,b)=>a-b)) {
        if (x>last && Number.isFinite(x) && x<=v.end) {
          old.linearRampToValueAtTime(envelope(v,x),x);
          last=x;
        }
      }
    }
    function retire(kind,t) {
      const v=current.get(kind);
      if (!v)return;
      current.delete(kind);
      if (!v.src||v.ended||t<v.start||!v.cue.fadeOut||!running())return stop(v);
      const p=position(v,t);
      if (!activeRows(v,p).length)return stop(v);
      const next=v.plan.sorted.find(r=>r.start>p)?.start??v.plan.duration;
      const duration=Math.min(v.cue.fadeOut,next-p)/v.rate;
      if (!(duration>0))return stop(v);
      stop(tails.get(kind));
      tails.set(kind,v);v.until=t+duration;
      v.env.gain.cancelScheduledValues(t);
      v.env.gain.setValueAtTime(envelope(v,t),t);
      v.env.gain.linearRampToValueAtTime(0,v.until);
      v.src.stop(v.until);
    }
    function restoreOffset(v) {
      const save=v.saved;
      if (!save)return 0;
      if (save.ended)return v.plan.duration;
      if (save.layout==='timeline')return save.time;
      const r=v.plan.rows[save.segmentIndex??0];
      return save.delayRemaining>0?Math.max(0,r.start-save.delayRemaining):
        r.start+(save.time-r.segment.trimIn);
    }
    // AudioBufferSourceNode is one-shot. Reuse the already rendered PCM,
    // but retire its old source *and* automations on every hard video seek.
    function sound(v,when,p,level,rate=1,held=false) {
      unsound(v);
      v.offset=p;v.start=when;v.rate=rate;v.held=held;v.dead=false;
      v.attack=level;v.ended=p>=v.plan.duration;
      v.end=v.cue.loop?Infinity:when+(v.plan.duration-p)/rate;
      v.attackStart=when+Math.max(0,v.plan.sorted[0].start-p)/rate;
      if (held||v.ended) return;
      v.src=ctx.createBufferSource();
      if (v.src.playbackRate) v.src.playbackRate.setValueAtTime(rate,when);
      else if (rate!==1) throw Error('设备不支持变速播放');
      v.src.buffer=v.plan.pcm;v.src.loop=!!v.cue.loop;
      v.env=ctx.createGain();v.level=ctx.createGain();v.duck=ctx.createGain();
      v.src.connect(v.env);v.env.connect(v.duck);v.duck.connect(v.level);v.level.connect(out);
      v.level.gain.setValueAtTime(laneLevel(v),clock());
      configureEnvelope(v,when);
      const src=v.src;
      v.src.onended=()=>{
        if (!live() || src!==v.src || v.dead || current.get(v.kind)!==v && tails.get(v.kind)!==v)return;
        v.ended=true;
        stop(v);
        publish();
      };
      v.src.start(when,v.offset);
    }
    function launch(v,when) {
      v.plan=v.prepared.value;
      const p=restoreOffset(v);
      if (video) {
        if (v.savedTime!==undefined) {
          video.offsets[v.kind]=p-v.savedTime;
          delete v.savedTime;
        }
        follow(v,when,true);
      } else if (v.deferred) {
        const elapsed=v.deferred.time+(when-v.deferred.at)+(v.deferred.relative?p:0);
        delete v.deferred;
        sound(v,when,phase(elapsed,v.plan.duration,v.cue.loop),
          v.cue.fadeIn?clamp((elapsed-v.plan.sorted[0].start)/v.cue.fadeIn):1);
      } else sound(v,when,p,v.saved?.attack??(v.cue.fadeIn?0:1));
    }
    function follow(v,t,hard) {
      if (!v.plan) return false;
      const elapsed=masterTime(video,t)+video.offsets[v.kind];
      const d=v.plan.duration;
      const p=phase(elapsed,d,v.cue.loop);
      const held=video.paused||!running();
      const diff=v.start===undefined?Infinity:Math.abs(position(v,t)-p);
      const drift=v.cue.loop?Math.min(diff,d-diff):diff;
      if (!hard && v.rate===video.rate && !!v.held===held &&
          !!v.ended===(p>=d) && drift<=(held ? .00001 : .035)) return false;
      const envelopeTime=v.cue.loop&&elapsed<0?p:elapsed;
      const a=v.cue.fadeIn?clamp((envelopeTime-v.plan.sorted[0].start)/v.cue.fadeIn):1;
      v.steps=[];v.savedDip=null;v.saved=null;
      sound(v,t,p,a,video.rate,held);
      return true;
    }
    function pendingHead(v,t) {
      const delta=v.deferred?v.deferred.time+t-v.deferred.at:0;
      if (!v.saved || (v.deferred&&!v.deferred.relative))return delta;
      if (v.saved.layout==='timeline')return v.saved.time+delta;
      const list=tracks(v.cue),index=v.saved.segmentIndex??0;
      let at=delta;
      for (let i=0;i<=index;i++) {
        const seg=list[i],a=assets.get(seg.asset);
        at+=seg.delay;
        if (i===index)return at+v.saved.time-seg.trimIn-(v.saved.delayRemaining||0);
        const end=seg.trimOut??a?.duration??a?.vad?.duration;
        if(!Number.isFinite(end))return null;
        at+=end-seg.trimIn;
      }
      return null;
    }
    function syncVideo(data) {
      const t=clock(),old=video;
      const next=inputVideo(data,t,old);
      const attach=!!data.attach || !old;
      const refresh=attach || old.paused!==next.paused || old.rate!==next.rate || !!data.discontinuity;
      for(const [kind,v] of current) {
        if(next.offsets[kind]===undefined) {
          // A new cue is relative to the node's first video. An inherited
          // cue, a subsequent clip, or a v1 save already has a playhead.
          const fresh=v.fresh && data.firstClip!==false;
          const prior=v.plan?position(v,t):pendingHead(v,t);
          if (!fresh && prior===null) v.savedTime=next.time;
          next.offsets[kind]=fresh?0:(prior??0)-next.time;
        } else if(data.offsets?.[kind]!==undefined) delete v.savedTime;
        delete v.deferred;v.fresh=false;
      }
      video=next;
      if (video.paused)for(const v of tails.values())stop(v);
      let corrected=false;
      try {
        for (const v of current.values()) {
          if (follow(v,t,!!data.discontinuity))corrected=true;
        }
        if (corrected||refresh) {duck(t,true);publish();}
      } catch {downgrade('音频时钟无法跟随视频');}
    }
    function detachVideo() {
      if (!video)return;
      const t=clock();
      const time=masterTime(video,t),offsets=video.offsets;
      video=null;
      try {
        for(const [kind,v] of current) {
          if (!v.plan) {
            v.deferred={time:time+offsets[kind],at:t,relative:v.savedTime!==undefined};
            delete v.savedTime;
            continue;
          }
          const p=phase(time+offsets[kind],v.plan.duration,v.cue.loop);
          if (v.held || v.rate!==1 || Math.abs(position(v,t)-p)>.035)
            sound(v,t,p,attack(v,t));
        }
        duck(t,true);publish();
      } catch {downgrade('音频时钟无法切回独立播放');}
    }
    function rebind(v,node,cue,t) {
      v.nodeId=node.id;
      if (v.src && !v.ended) {
        const p=position(v,t);
        v.attack=attack(v,t);
        v.attackStart=Math.max(t,v.attackStart);
        if (v.cue.loop!==cue.loop) {
          v.offset=p;v.start=Math.max(t,v.start);v.src.loop=!!cue.loop;
          v.end=cue.loop?Infinity:v.start+(v.plan.duration-p)/v.rate;
        }
        v.level.gain.setValueAtTime(cue.volume*levels[v.kind],t);
      }
      v.cue=cue;
      if (v.src && !v.ended)configureEnvelope(v,t);
    }
    // Convert speech starts/stops into exact context-clock gain automation.
    // The sample stream is left untouched, including rests between phrases.
    function speechWindows(t,horizon) {
      if (muted || levels.voice<=0)return [];
      const windows=[];
      for (const v of [current.get('voice'),tails.get('voice')]) {
        if (!v?.src || v.dead || v.ended || !v.cue.volume || !v.plan.speech.length)continue;
        const d=v.plan.duration/v.rate, start=v.start-v.offset/v.rate, end=Math.min(horizon,v.until??v.end);
        let base=start+(v.cue.loop?Math.max(0,Math.floor((t-start)/d))*d:0);
        let loops=0;
        while (base<end) {
          if (++loops>8192)throw Error('循环周期过短');
          for(const [from,to] of v.plan.speech) {
            const a=Math.max(v.start,base+from/v.rate),b=Math.min(end,base+to/v.rate);
            if (b>t&&b>a)windows.push([a,b]);
          }
          if (!v.cue.loop)break;
          base+=d;
        }
      }
      return union(windows);
    }
    function duck(t,rebase=false) {
      const voice=current.get('voice');
      const cycling=voice?.cue.loop && voice?.plan?.speech.length;
      const span=cycling?Math.min(120,Math.max(.5,2048*voice.plan.duration/voice.plan.speech.length)):Infinity;
      const horizon=t+span;
      gateWindows=speechWindows(t,horizon);
      renew=t+span/2;
      for(const v of [current.get('music'),tails.get('music')]) {
        if (!v?.src || v.dead || v.ended)continue;
        const authored=v.cue.duck;
        const cfg=authored && {...authored,attack:authored.attack/v.rate,release:authored.release/v.rate};
        const at=Math.max(t,v.start);
        let initial=v.saved?.duck??rampAt(v.steps,at);
        if (rebase && cfg) {
          initial={gain:1,target:1,remaining:0};
          if (!muted && levels.voice>0 && voice?.plan && voice.cue.volume>0 && !voice.held) {
            const atSource=video?masterTime(video,t)+video.offsets.voice:position(voice,t);
            initial=speechEnvelope(voice.plan.speech,atSource,voice.plan.duration,voice.cue.loop,authored);
            initial.remaining/=v.rate;
          }
        }
        if(v.saved?.duck)v.savedDip=v.saved.duck;
        if (v.saved)v.saved=null;
        if (!cfg) {
          v.duck.gain.cancelScheduledValues(t);v.duck.gain.setValueAtTime(1,t);v.steps=[];
        } else {
          v.steps=duckSteps(cfg,gateWindows,at,initial);
          setSteps(v.duck.gain,v.steps);
        }
      }
    }

    function arm(t) {
      if(timer!==null)clearTimeout(timer);
      timer=null;
      if(!running()||!live())return;
      let next=renew;
      for(const v of [...current.values(),...tails.values()]) {
        if(!v.src||v.ended)continue;
        if (v.start>t) next=Math.min(next,v.start);
        else {
          const p=position(v,t),cut=v.plan.cuts.find(x=>x>p+1e-8);
          if(cut!==undefined)next=Math.min(next,t+(cut-p)/v.rate);
        }
        if(v.until>t)next=Math.min(next,v.until);
        for(const r of v.steps||[])if(r.end>t+1e-7){next=Math.min(next,r.end);break;}
      }
      for(const [a,b] of gateWindows) {
        if(a>t+1e-7){next=Math.min(next,a);break;}
        if(b>t+1e-7){next=Math.min(next,b);break;}
      }
      if (Number.isFinite(next)) {
        const handle=setTimeout(()=>{
          if(!live()||timer!==handle)return;
          timer=null;publish();
        },Math.min(2147483647,Math.max(10,Math.ceil((next-t)*1000))));
        timer=handle;
      }
    }
    function publish() {
      if (!live())return;
      const t=clock();
      if (renew<=t)duck(t);
      for(const [k,v] of tails)if(v.until<=t)stop(v);
      arm(t);
      if (onStatus)onStatus(status());
    }
    function flush() {
      if(!live())return;
      const pending=[...current.values()].filter(v=>!v.plan);
      if(pending.some(v=>!v.prepared.value)){
        if(pendingTimeout===null) {
          const id=setTimeout(()=>{
            if (live() && pendingTimeout===id)downgrade('等待音频解码超时');
          },20000);
          pendingTimeout=id;
        }
        publish();return;
      }
      clearTimeout(pendingTimeout);pendingTimeout=null;
      if(!pending.length)return;
      const when=video?clock():lead();
      try {
        for(const v of pending)launch(v,when);
        duck(clock(),!!video);publish();
      } catch {downgrade('无法安排采样播放');}
    }
    function begin(kind,node,cue,saved) {
      const v={kind,nodeId:node.id,cue,saved,prepared:plan(cue),steps:[],fresh:!saved,rate:1};
      current.set(kind,v);
      if (!v.prepared.value) v.prepared.promise.then(()=>{
        if(live()&&current.get(kind)===v)flush();
      },()=>{
        if(live()&&current.get(kind)===v)downgrade('当前音频无法预解码');
      });
    }
    function finishChange() {
      clearTimeout(pendingTimeout);pendingTimeout=null;
      if ([...current.values()].some(v=>!v.plan)) {
        duck(clock());flush();
      } else {
        duck(clock());publish();
      }
    }
    function enter(node) {
      if (video) detachVideo();
      started=true;
      if(!running())unlock();
      const t=clock();
      try {
        for(const kind of kinds) {
          const old=current.get(kind),cue=node.tracks?.[kind];
          if (old && !old.ended && old.cue.carry && !cue?.stop &&
              (!cue || (old.cue.layout===cue.layout && samePlaylist(tracks(old.cue),tracks(cue))))) {
            old.fresh=false;
            if(cue)rebind(old,node,cue,t);
            continue;
          }
          retire(kind,t);
          if(cue&&!cue.stop)begin(kind,node,cue);
        }
        finishChange();
        if(live())prefetch(node);
      } catch {downgrade('无法初始化音轨');}
    }
    function reset() {clear();publish();}
    function restore(saved) {
      html.validate(saved);
      clear();
      if (!saved) {publish();return;}
      started=true;
      if (saved.video) video=inputVideo(saved.video,clock());
      if(!running())unlock();
      muted=saved.muted;Object.assign(levels,saved.levels);
      out.gain.setValueAtTime(muted?0:1,clock());
      for(const [kind,item] of Object.entries(saved.lanes)) {
        const node=nodes.get(item.nodeId);begin(kind,node,node.tracks[kind],item);
      }
      finishChange();
    }
    function setVolume(kind,level) {
      if(!kinds.includes(kind)||!Number.isFinite(level)||level<0||level>1)return;
      levels[kind]=level;
      for(const v of [current.get(kind),tails.get(kind)]) if(v?.level&&!v.dead)v.level.gain.setValueAtTime(laneLevel(v),clock());
      if(kind==='voice')duck(clock());
      publish();
    }
    function setMuted(value) {
      muted=!!value;out.gain.setValueAtTime(muted?0:1,clock());
      duck(clock());publish();
    }

    function details(v,t) {
      const parts=tracks(v.cue);
      const p=v.plan?position(v,t):0;
      const ended=v.ended||!!(v.plan&&!v.cue.loop&&p>=v.plan.duration);
      const active=v.plan&&!ended?activeRows(v,p):[];
      const next=v.plan?.sorted.find(r=>r.start>p);
      const index=active[0]?.i??next?.i??0;
      const delay=active.length||ended?0:Math.max(0,(next?.start??0)-p);
      return {parts,p,ended,active,next,index,delay};
    }
    const dipAt=(v,t)=>t<v.start&&v.savedDip?v.savedDip:rampAt(v.steps,t);
    function safeTime(part,time,ended=false) {
      const limit=part.trimOut??Infinity;
      if (!ended && time>=limit) return Math.max(part.trimIn,limit-Number.EPSILON*limit);
      return Math.min(limit,Math.max(part.trimIn,time));
    }
    function snapshot() {
      const t=clock(),lanes={};
      for (const [kind,v] of current) {
        if (!v.plan && v.saved) {
          lanes[kind]=JSON.parse(JSON.stringify(v.saved));
          lanes[kind].nodeId=v.nodeId;
          continue;
        }
        const {parts,p,ended,active,next}=details(v,t);
        const item={nodeId:v.nodeId,asset:v.cue.asset,time:0,
          attack:v.plan&&!v.ended?attack(v,t):v.attack??(v.cue.fadeIn?0:1),ended:!!ended};
        if(v.cue.layout==='timeline') {
          item.layout='timeline';
          const total=parts.reduce((d,s)=>Math.max(d,endAt(s)),0);
          item.time=ended?total:Math.min(p,total-Number.EPSILON*total);
          item.cursors=activeAt(parts,item.time).map(i=>({
            segmentIndex:i,segmentAsset:parts[i].asset,time:safeTime(parts[i],parts[i].trimIn+(item.time-parts[i].at))
          }));
        } else {
          const i=ended?parts.length-1:active[0]?.i??next?.i??0;
          const part=parts[i],row=v.plan?.rows[i];
          const left=active.length||ended?0:Math.min(part.delay,Math.max(0,(row?.start??part.delay)-p));
          item.time=safeTime(part,ended?(part.trimOut??row.end-row.start+part.trimIn):
            part.trimIn+Math.max(0,p-(row?.start??0)),ended);
          if(parts.length>0&&v.cue.segments)Object.assign(item,{segmentIndex:i,segmentAsset:part.asset,delayRemaining:left});
        }
        if (v.cue.duck && v.plan) {
          item.duck={...dipAt(v,t)};
          item.duck.remaining*=v.rate;
        }
        lanes[kind]=item;
      }
      return {version:1,muted,levels:{...levels},lanes,...(video?{video:videoRecord(video,t,lanes)}:{})};
    }
    function status() {
      const t=clock(),blocked=!running()&&current.size>0;
      const lanes={},errors=[];
      let vadMissing=false;
      for(const kind of kinds) {
        const v=current.get(kind),base={level:levels[kind],state:'idle',message:'',activeCount:0,
          activeIndices:[],name:'',asset:'',segmentIndex:-1,segmentCount:0,duckGain:1,ducking:false,
          timelineTime:null,timelineDuration:null,delayRemaining:0};
        lanes[kind]=base;
        if (!v)continue;
        const {parts,p,ended,active,index,delay}=details(v,t);
        const state=ended?'ended':video?.paused?'paused':blocked?'blocked':!v.plan||t<v.start?'loading':active.length?'playing':'delay';
        const indices=state==='playing'?active.map(r=>r.i):[];
        const dip=dipAt(v,t);
        if(kind==='voice' && active.some(r=>r.unknown))vadMissing=true;
        Object.assign(base,{state,asset:parts[index].asset,
          name:(indices.length?indices:[index]).map(i=>assets.get(parts[i].asset)?.name||'').join(' + '),
          segmentIndex:index,segmentCount:parts.length,activeCount:indices.length,activeIndices:indices,
          delayRemaining:delay,timelineTime:v.cue.layout==='timeline'?p:null,
          timelineDuration:v.cue.layout==='timeline'?v.plan?.duration??null:null,
          duckGain:dip.gain,ducking:dip.gain<1||dip.target<1});
      }
      return {backend:'webaudio',backendMessage:'音频时钟 · 本地 PCM',blocked,muted,errors,lanes,video:videoRecord(video,t),
        speech:running()&&gateWindows.some(([a,b])=>t>=a&&t<b),vadMissing};
    }
    const methods={enter,reset,dispose,snapshot,restore,validate:html.validate,setVolume,setMuted,unlock,status,syncVideo,detachVideo};
    return Object.fromEntries(Object.entries(methods).map(([name,fn])=>[name,(...args)=>{
      if (fallback)return html[name](...args);
      if (disposed && !['status','snapshot','validate'].includes(name))return;
      return fn(...args);
    }]));
  }
  globalThis.FilmAudioClock=Object.freeze({create,renderPCM});
})();

// Shared, dependency-free caption timing and playback. Each cue uses seconds
// from the start of ONE occurrence of an asset, never its reusable asset ID.
(() => {
  'use strict';
  const ms = value => Math.round(value * 1000) / 1000;
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const validCue = c => !!c && typeof c === 'object' && !Array.isArray(c) &&
    Number.isSafeInteger(c.clip) && c.clip >= 0 &&
    Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end > c.start &&
    typeof c.text === 'string' && !!c.text.trim();
  const order = (a,b) => a.clip - b.clip || a.start - b.start || a.end - b.end;
  const forClip = (node,clip=0) => (Array.isArray(node?.captions) ? node.captions : [])
    .filter(c=>validCue(c) && c.clip===clip).sort(order);
  const light = /[\p{P}\p{S}]/u;
  function units(text) {
    let count=0;
    for (const ch of text) count+=/\s/u.test(ch) ? .25 : light.test(ch) ? .45 : ch.codePointAt(0)<128 ? .56 : 1;
    return count;
  }
  // Keep dates, decimal values, acronyms and trailing quotation marks intact.
  // Newlines are explicit phrase boundaries. Prefer punctuation, then spaces,
  // before using a hard wrap for long stretches of unpunctuated CJK.
  function split(text, limit=18) {
    if (typeof text!=='string') return [];
    const max=Number.isFinite(limit)?clamp(limit,6,50):18;
    const out=[];
    for (const line of text.trim().split(/\r\n?|\n/)) {
      const letters=Array.from(line.trim());
      let from=0;
      while (from<letters.length) {
        let width=0,soft=-1,end=from;
        while (end<letters.length) {
          const c=letters[end],prev=letters[end-1]||'',next=letters[end+1]||'';
          const close=/[」』”’）》】〉\]）"']/.test(c);
          const numeric=/\d/.test(prev)&&/\d/.test(next)&&/[,.:]/.test(c);
          const sentence=/[。！？!?；;…]/.test(c)||(c==='.'&&!numeric&&(!next||/\s/.test(next)));
          const hint=!numeric&&/[,，、：:]/.test(c);
          const trailing=close||sentence||hint;
          const size=units(c);
          if (width+size>max&&!trailing&&end>from) {
            if (soft>from&&soft-from>=(end-from)*.45)end=soft;
            break;
          }
          end++;width+=size;
          if (sentence||(hint&&width>=5)) {
            while (end<letters.length&&/[。！？!?…，,」』”’）》】〉\]）"']/.test(letters[end]))end++;
            break;
          }
          if (hint||/\s/.test(c))soft=end;
        }
        const phrase=letters.slice(from,end).join('').trim();
        if(phrase)out.push(phrase);
        from=end;
        while(from<letters.length&&/\s/.test(letters[from]))from++;
      }
    }
    return out;
  }
  function weight(text) {
    const body=units(text);
    const pause=/[。！？!?…][」』”’）》】"']*$/.test(text) ? 1.4 :
      /[,，;；：:]$/.test(text) ? .7 : 0;
    return Math.max(1.4,body+pause);
  }
  function readingDuration(text) {
    const phrases=split(text);
    return ms(Math.max(1,phrases.reduce((t,line)=>t+Math.max(.75,weight(line)/4.8),0)));
  }
  function union(intervals,start=0,end=Infinity) {
    const ranges=[];
    if(!Array.isArray(intervals))return ranges;
    for(const s of intervals)if(Number.isFinite(s?.start)&&Number.isFinite(s.end)){
      const a=Math.max(start,s.start),b=Math.min(end,s.end);
      if(b>a)ranges.push({start:a,end:b});
    }
    ranges.sort((a,b)=>a.start-b.start);
    const output=[];
    for(const s of ranges){
      const prev=output.at(-1);
      if(prev&&s.start<=prev.end+1e-8)prev.end=Math.max(prev.end,s.end);
      else output.push(s);
    }
    return output;
  }
  function voiceWindows(node,clip,project) {
    const assets=new Map((project?.assets||[]).map(a=>[a.id,a]));
    const ids=[node.asset,...(node.sequence||[])];
    const attached=assets.get(ids[clip]);
    if(attached?.type==='audio'&&attached.vad)return union(attached.vad.intervals);
    // Only the first presentation clip has a known node-relative origin.
    // Later clips may be entered manually, at arbitrary times.
    if(clip!==0)return [];
    const voice=node.tracks?.voice;
    if(!voice||voice.stop||voice.volume===0)return [];
    const parts=voice.segments||[{asset:voice.asset,trimIn:0,trimOut:null,delay:0,volume:1}];
    const ranges=[];
    let cursor=0;
    for(const part of parts){
      const a=assets.get(part.asset),first=part.trimIn??0;
      const last=part.trimOut??a?.vad?.duration??a?.duration;
      const at=voice.layout==='timeline'?part.at:cursor+(part.delay||0);
      if(!Number.isFinite(at))continue;
      if(part.volume!==0){
        for(const s of union(a?.vad?.intervals,first,last)){
          ranges.push({start:at+(s.start-first),end:at+(s.end-first)});
        }
      }
      if(voice.layout!=='timeline'&&!Number.isFinite(last))break;
      cursor=at+last-first;
    }
    return union(ranges);
  }
  // Allocate the number of phrases per speech window by cumulative reading
  // weight. If there are more speech windows than phrases, group neighbouring
  // windows before distributing phrases, preserving the larger pauses.
  function generate(text,options={}) {
    const clip=options.clip??0;
    const start=options.start??0;
    const end=options.end??start+readingDuration(text);
    if(!Number.isSafeInteger(clip)||clip<0||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)return [];
    const lines=split(text,options.maxUnits);
    if(!lines.length)return [];
    let windows=union(options.intervals,start,end);
    if(!windows.length)windows=[{start,end}];
    if(windows.length>lines.length){
      const gaps=windows.slice(1).map((w,i)=>({i,d:w.start-windows[i].end})).sort((a,b)=>b.d-a.d);
      const keep=new Set(gaps.slice(0,lines.length-1).map(g=>g.i));
      const merged=[];
      windows.forEach((w,i)=>{
        if(i===0||keep.has(i-1))merged.push({...w});
        else merged.at(-1).end=w.end;
      });
      windows=merged;
    }
    const duration=windows.reduce((total,w)=>total+w.end-w.start,0);
    const prefix=[0];
    for(const line of lines)prefix.push(prefix.at(-1)+weight(line));
    const cues=[];
    let elapsed=0,i=0;
    for(let k=0;k<windows.length;k++){
      const w=windows[k],seconds=w.end-w.start;
      elapsed+=seconds;
      const target=prefix.at(-1)*elapsed/duration;
      let j=i+1;
      const max=lines.length-(windows.length-k-1);
      while(j<max&&Math.abs(prefix[j+1]-target)<=Math.abs(prefix[j]-target))j++;
      const raw=q=>q===i?w.start:q===j?w.end:w.start+seconds*(prefix[q]-prefix[i])/(prefix[j]-prefix[i]);
      let position=w.start;
      for(let u=i;u<j;u++){
        const next=raw(u+1),rounded=ms(next);
        const boundary=u+1===j||rounded<=position||rounded>=raw(u+2)?next:rounded;
        cues.push({clip,start:position,end:boundary,text:lines[u]});
        position=boundary;
      }
      i=j;
    }
    return cues;
  }
  function issues(list,{count=1,durations=new Map()}={}){
    if(list===undefined)return [];
    const errors=[];
    const issue=(code,message,index=-1,level='error')=>{
      const clip=list?.[index]?.clip;
      const label=Number.isSafeInteger(clip)&&clip>=0?'第 '+(clip+1)+' 段 · ':'';
      const prefix=index>=0?'字幕 '+(index+1)+' · ':'';
      errors.push({code,message:label+prefix+message,level,clipIndex:clip,captionIndex:index});
    };
    if(!Array.isArray(list)){issue('caption-format','字幕列表格式无效');return errors}
    const ordered=[];
    list.forEach((cue,i)=>{
      if(!cue||typeof cue!=='object'||Array.isArray(cue)){issue('caption-format','记录格式无效',i);return}
      if(!Number.isSafeInteger(cue.clip)||cue.clip<0||cue.clip>=Math.max(1,count))issue('caption-clip','素材段不存在',i);
      if(typeof cue.text!=='string'||!cue.text.trim())issue('caption-text','请输入字幕文字',i);
      if(!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.start<0||cue.end<=cue.start){
        issue('caption-time','起点须从 0 秒开始或更晚，终点必须晚于起点',i);return;
      }
      const seconds=durations?.get?.(cue.clip);
      if(Number.isFinite(seconds)&&seconds>0&&(cue.end>seconds+.001||cue.start>=seconds))
        issue('caption-duration','超出素材时长 '+ms(seconds)+' 秒',i);
      if(validCue(cue)){
        ordered.push({cue,i});
        const length=cue.end-cue.start;
        if(length<.18||units(cue.text)/length>12)issue('caption-speed','显示时间较短，建议延长或精简文字',i,'warning');
      }
    });
    let previous;
    for(const {cue,i} of ordered.sort((a,b)=>order(a.cue,b.cue))){
      if(previous?.clip===cue.clip&&cue.start<previous.end)
        issue('caption-overlap','与同一片段的其他字幕重叠',i);
      if(previous?.clip!==cue.clip||previous.end<cue.end)previous=cue;
    }
    return errors;
  }
  function active(cues,time){
    if(!Number.isFinite(time)||time<0)return null;
    let lo=0,hi=cues.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(cues[mid].start<=time)lo=mid+1;
      else hi=mid;
    }
    const cue=cues[lo-1];
    return cue&&time<cue.end?cue:null;
  }

  // Keep audio/video synchronized to its own media clock. Static pictures
  // and text-only scenes have a separate local clock, clamped to the last cue.
  function mount(el,node,settings={}){
    const cues=forClip(node,settings.clipIndex??0);
    const duration=cues.at(-1)?.end||0;
    const src=settings.media;
    const tag=(src?.tagName||src?.tag||'').toLowerCase();
    const media=src&&(tag==='audio'||tag==='video'||(!tag&&typeof src.currentTime==='number'))?src:null;
    const now=settings.now||(()=>globalThis.performance?.now?.()??Date.now());
    let speed=settings.rate>0&&Number.isFinite(settings.rate)?settings.rate:1;
    let clock=clamp(settings.time||0,0,duration),epoch=now(),paused=!!settings.paused||duration===0;
    let disposed=false,frame=null,ended=false;
    const read=()=>media?media.currentTime:clamp(clock+(paused?0:(now()-epoch)*speed/1000),0,duration);
    const stopped=()=>media?!!(media.paused||media.ended||ended):paused;
    function sync(){
      if(disposed)return;
      const t=read();
      if(!media&&t>=duration){paused=true;clock=duration}
      const cue=ended||media?.ended?null:active(cues,t),text=cue?.text||'';
      if(el.textContent!==text)el.textContent=text;
      el.hidden=!text;
      const running=!stopped()&&cues.length&&t<duration;
      if(running&&frame===null&&globalThis.requestAnimationFrame){
        frame=requestAnimationFrame(()=>{frame=null;sync()});
      }else if(!running&&frame!==null){
        cancelAnimationFrame(frame);frame=null;
      }
    }
    function update(type){
      if(disposed)return;
      if(type==='ended'||type==='error'||type==='emptied')ended=true;
      else if(type!=='pause')ended=false;
      sync();
    }
    const events=['loadedmetadata','loadeddata','timeupdate','play','playing','pause','seeked','seeking','ratechange','ended','error','emptied'];
    const handlers=media&&cues.length?events.map(name=>[name,()=>update(name)]):[];
    for(const [name,fn] of handlers)media.addEventListener(name,fn);
    function dispose(){
      if(disposed)return;
      disposed=true;
      if(frame!==null)cancelAnimationFrame(frame);
      for(const [name,fn] of handlers)media.removeEventListener?.(name,fn);
      el.textContent='';el.hidden=true;
    }
    dispose.time=read;
    dispose.isPaused=stopped;
    dispose.duration=duration;
    dispose.seek=t=>{
      if(disposed||!Number.isFinite(t))return;
      ended=false;
      if(media)media.currentTime=Math.max(0,t);
      else {clock=clamp(t,0,duration);epoch=now()}
      sync();
    };
    dispose.pause=()=>{
      if(disposed)return;
      if(media)media.pause();
      else {clock=read();paused=true}
      sync();
    };
    dispose.play=()=>{
      if(disposed)return;
      if(media)return media.play();
      if(!paused||!duration)return;
      if(clock>=duration)clock=0;
      epoch=now();paused=false;sync();
    };
    dispose.setRate=rate=>{
      if(disposed||!(rate>0)||!Number.isFinite(rate))return;
      if(media)media.playbackRate=rate;
      else {clock=read();epoch=now();speed=rate}
      sync();
    };
    dispose.refresh=sync;
    sync();
    return dispose;
  }
  globalThis.FilmCaptions=Object.freeze({split,generate,readingDuration,issues,validCue,order,forClip,voiceWindows,active,mount});
})();

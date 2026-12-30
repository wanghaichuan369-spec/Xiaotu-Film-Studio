// All clip edits stay local to this panel. Applying commits one undo step.
function openCaptionEditor(clipIndex=0){
  const node=current(),F=globalThis.FilmCaptions;
  if(!node||['condition','jump'].includes(node.type)||!F)return;
  const ids=C.mediaIds(node);
  if(!ids.length)ids.push('');
  const count=ids.length,durations=new Map();
  const assetAt=i=>byId(p.assets,ids[i]);
  const cutAt=i=>(node.cuts||[]).find(q=>q?.clip===i);
  const tracks=ids.map((id,i)=>{
    const asset=assetAt(i),cut=cutAt(i);
    if(asset&&asset.type!=='image'&&Number.isFinite(asset.duration)&&asset.duration>0)durations.set(i,asset.duration);
    const cues=structuredClone((node.captions||[]).filter(c=>c.clip===i)).sort(F.order);
    const source=cues.length?cues.map(c=>c.text).join('\n'):node.text||'';
    const intervals=F.voiceWindows(node,i,p);
    const rawEnd=durations.get(i)??Math.max(F.readingDuration(source),cues.at(-1)?.end||0,intervals.at(-1)?.end||0);
    const from=cut?.start>0?cut.start:0;
    const to=cut?.end!=null&&cut.end>from?Math.min(rawEnd>from?rawEnd:cut.end,cut.end):rawEnd;
    return {cues,source,intervals,align:!!intervals.length,from,to:Math.max(to,from+.1),editedRange:false,measured:!!durations.get(i)};
  });
  // Preserve imported orphan references. An unrelated edit must never
  // silently delete subtitles associated with an invalid clip index.
  const orphans=structuredClone((node.captions||[]).filter(c=>c.clip<0||c.clip>=count));
  const allCues=()=>[...tracks.flatMap(t=>t.cues),...orphans].sort(F.order);
  const before=JSON.stringify(allCues());
  let index=Number.isSafeInteger(clipIndex)&&tracks[clipIndex]?clipIndex:0;
  let selected=0,at=0,rate=1,playing=false,token=0,disposed=false,element=null,clocked=false;
  let frame=null,anchor=0,epoch=0,live=[],drag=null,replacePending=false;
  const ms=n=>Math.round(n*1000)/1000;
  const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
  const currentTrack=()=>tracks[index],cues=()=>currentTrack().cues;
  const seconds=()=>durations.get(index)??cues().reduce((greatest,c)=>Number.isFinite(c.end)?Math.max(greatest,c.end):greatest,Math.max(1,currentTrack().to));
  const fmt=n=>Number.isFinite(n)?ms(n).toFixed(3):'—';
  const action=(id,label,ic='',cls='')=>`<button class="ce-${id} ${cls}" type="button">${ic?icon(ic,14):''}${label}</button>`;
  const number=(id,label)=>`<label>${label}<input class="ce-${id}" type="number" min="0" step="0.001"></label>`;
  modal('编辑字幕 · '+node.title,`
    <div class="ce-panel">
      <div class="ce-row ce-header">
        <strong>素材段</strong>
        <select class="ce-clips" aria-label="字幕所属片段">
          ${options(ids.map((id,i)=>[i,id?'第 '+(i+1)+' 段 · '+(assetAt(i)?.name||'缺失素材'):'无素材 · 文本场景']),index)}
        </select>
        <small class="ce-length"></small><span class="spacer"></span>
        <small>各段从 0 秒独立计时</small>
      </div>
      ${orphans.length?`<div class="ce-row ce-orphans"><small>${orphans.length} 条字幕所属的片段不存在。</small>${action('prune','移除失效段字幕','trash')}</div>`:''}
      <div class="ce-layout">
        <div class="ce-left">
          <div class="ce-stage">
            <div class="ce-media"></div>
            <span class="ce-file"></span>
            <div class="ce-caption" hidden></div>
          </div>
          <div class="ce-row ce-transport">
            ${action('play','播放','play')}
            <input aria-label="字幕播放位置" type="range" class="ce-seek" min="0" step="0.001">
            <output class="ce-clock"></output>
            <select class="ce-rate" aria-label="预览速度">${options([.5,.75,1,1.25,1.5,2].map(r=>[r,r+'×']),1)}</select>
          </div>
          <div class="ce-timeline" role="group" aria-label="字幕时间线，拖动字幕移动或调整宽度"></div>
          <div class="ce-row ce-origin">
            <strong>自动分句</strong><span class="spacer"></span>
            ${action('copy','取用节点正文','copy','text-btn')}
          </div>
          <textarea class="ce-script" rows="3" aria-label="待分句文字" placeholder="输入台词或旁白，换行可指定断句。"></textarea>
          <div class="ce-range ce-row">
            ${number('from','开始（秒）')}${number('to','结束（秒）')}
            ${action('generate','分句排时','sliders')}
          </div>
          <label class="ce-align"><input type="checkbox" class="ce-vad">参考已检测的对白停顿</label>
          <small class="ce-method"></small>
        </div>
        <div class="ce-right">
          <div class="ce-row">
            <strong>字幕条目</strong><span class="ce-count"></span><span class="spacer"></span>
            ${action('split','拆分所选')}${action('add','新增','plus')}
          </div>
          <div class="ce-row ce-shortcuts">
            ${action('markin','游标设为起点','left')}${action('markout','游标设为终点','right')}
          </div>
          <div class="ce-list"></div>
          <small>点击序号定位。拖动时间条可平移，拖动两端可改起止时间。到终点时字幕消失。</small>
        </div>
      </div>
      <div class="ce-row ce-footer">
        <span class="ce-message" role="status"></span><span class="spacer"></span>
        ${btn('close','','取消')}${action('apply','应用字幕','check','primary')}
      </div>
    </div>`,1080);
  const dialog=$('#modal'),root=$('.ce-panel',dialog),find=s=>$(s,root);
  const timeline=find('.ce-timeline'),seek=find('.ce-seek'),list=find('.ce-list'),caption=find('.ce-caption');
  const script=find('.ce-script'),from=find('.ce-from'),to=find('.ce-to'),auto=find('.ce-generate');
  const info=find('.ce-message'),slot=find('.ce-media'),file=find('.ce-file'),picker=find('.ce-clips');
  const stillHere=()=>!disposed&&dialog.open&&root.isConnected;
  const now=()=>globalThis.performance?.now?.()??Date.now();
  function note(text,bad=false){info.textContent=text;info.classList.toggle('bad',bad)}
  function disarm(){
    replacePending=false;
    auto.textContent='分句排时';
  }
  function showTime(){
    const length=seconds();
    find('.ce-clock').textContent=fmt(at)+' 秒';
    const line=F.active(live,at);
    caption.textContent=line?.text||'';caption.hidden=!line;
    seek.value=at;
    const head=timeline.querySelector('.ce-pointer');
    if(head)head.style.left=clamp(at/length*100,0,100)+'%';
  }
  function setPlaying(value){
    playing=value;
    find('.ce-play').textContent=value?'暂停':'播放';
    if(frame!==null){cancelAnimationFrame(frame);frame=null}
    if(playing)frame=requestAnimationFrame(tick);
  }
  function tick(){
    frame=null;
    if(!playing||!stillHere())return;
    at=clamp(clocked?element.currentTime:anchor+(now()-epoch)*rate/1000,0,seconds());
    showTime();
    if(at>=seconds()||clocked&&element.paused){setPlaying(false);return}
    frame=requestAnimationFrame(tick);
  }
  function pause(){
    if(playing&&!clocked)at=clamp(anchor+(now()-epoch)*rate/1000,0,seconds());
    if(clocked&&element){at=element.currentTime;element.pause()}
    setPlaying(false);showTime();
  }
  function seekTo(t){
    if(!Number.isFinite(t))return;
    at=clamp(t,0,seconds());anchor=at;epoch=now();
    if(clocked&&element){
      try{element.currentTime=at}catch{note('当前素材还不能定位。',true)}
    }
    showTime();
  }
  function clearMedia(){
    token++;setPlaying(false);
    if(clocked&&element){element.pause();element.removeAttribute('src');element.load()}
    element=null;clocked=false;slot.replaceChildren();
  }
  function close(){
    if(stillHere())return;
    disposed=true;clearMedia();
    dialog.removeEventListener('close',close);dialog.removeEventListener('cancel',escape);
  }
  function escape(e){if(drag){e.preventDefault();endDrag(true)}}
  dialog.addEventListener('close',close);dialog.addEventListener('cancel',escape);
  function load(){
    clearMedia();
    const asset=assetAt(index);
    file.textContent=asset?.type==='audio'?'音频 · '+asset.name:asset?'':ids[index]?'素材缺失':node.title;
    if(!asset)return;
    const m=document.createElement(asset.type==='image'?'img':asset.type),request=token;
    element=m;clocked=asset.type!=='image';
    const currentMedia=()=>stillHere()&&request===token&&element===m;
    m.draggable=false;
    m.onerror=()=>{
      if(!currentMedia())return;
      clearMedia();file.textContent='画面或声音不可用';
      note('素材无法解码，仍可按秒编辑字幕。',true);
    };
    if(clocked){
      m.playsInline=true;m.preload='auto';m.playbackRate=rate;
      m.onloadedmetadata=m.ondurationchange=()=>{
        if(!currentMedia()||!Number.isFinite(m.duration)||m.duration<=0)return;
        durations.set(index,m.duration);
        const track=currentTrack();
        if(!track.editedRange){
          const cut=cutAt(index),lo=cut?.start>0?Math.min(cut.start,m.duration):0;
          const hi=cut?.end!=null&&cut.end>lo?Math.min(m.duration,cut.end):m.duration;
          track.from=lo;track.to=hi;from.value=fmt(track.from);to.value=fmt(track.to);
        }
        track.measured=true;
        at=clamp(at,0,m.duration);
        renderTimeline();validate();
      };
      m.ontimeupdate=m.onseeked=()=>{if(currentMedia()){at=m.currentTime;showTime()}};
      m.onplay=()=>{if(currentMedia())setPlaying(true)};
      m.onpause=()=>{if(currentMedia()){at=m.currentTime;setPlaying(false);showTime()}};
      m.onended=()=>{if(currentMedia()){at=m.duration;setPlaying(false);showTime()}};
    }else m.alt=asset.name;
    slot.append(m);m.src=assetURL(asset);
  }
  function activeButtons(){
    for(const cls of ['split','markin','markout'])find('.ce-'+cls).disabled=!cues().length;
    for(const r of list.querySelectorAll('[data-row]'))r.classList.toggle('ce-selected',Number(r.dataset.row)===selected);
  }
  function renderRows(){
    selected=clamp(selected,0,Math.max(0,cues().length-1));
    list.innerHTML=cues().map((c,i)=>`<section data-row="${i}" class="ce-item">
      <div class="ce-row">
        <button type="button" data-locate="${i}" title="定位到此句">${String(i+1).padStart(2,'0')}</button>
        <input type="number" min="0" step="0.001" aria-label="第 ${i+1} 句开始秒数" data-key="start" value="${Number.isFinite(c.start)?fmt(c.start):''}">
        <span>至</span>
        <input type="number" min="0" step="0.001" aria-label="第 ${i+1} 句结束秒数" data-key="end" value="${Number.isFinite(c.end)?fmt(c.end):''}">
        <button type="button" class="tiny" data-delete="${i}" aria-label="删除第 ${i+1} 句" title="删除此句">${icon('trash',15)}</button>
      </div>
      <textarea rows="2" data-key="text" aria-label="第 ${i+1} 句字幕">${h(c.text)}</textarea>
    </section>`).join('')||'<p class="ce-empty">本段尚未设置字幕。可用左侧文字分句排时，也可在游标处新增。</p>';
    find('.ce-count').textContent=cues().length+' 句';activeButtons();
  }
  function focusRow(text=false){
    const r=list.querySelector('[data-row="'+selected+'"]');
    r?.scrollIntoView({block:'nearest'});
    if(text)r?.querySelector('textarea')?.select();
  }
  function renderTimeline(){
    const length=seconds(),cut=cutAt(index);
    seek.max=length;
    const cutText=cut&&(cut.start>0||cut.end!==null)?
      ' · 生效切点 '+fmt(cut.start||0)+' – '+(cut.end!==null?fmt(Math.min(length,cut.end)):fmt(length))+' 秒':'';
    find('.ce-length').textContent=(durations.has(index)?'素材时长 ':'预览时长 ')+fmt(length)+' 秒'+cutText;
    live=cues().filter(F.validCue).sort(F.order);
    const masks=[];
    if(cut&&length>0){
      if(cut.start>0){
        const w=clamp(cut.start/length,0,1)*100;
        masks.push(`<div class="ce-trim-mask" style="left:0;width:${w}%" title="切点入点前已裁掉"></div>`);
      }
      if(cut.end!==null&&cut.end<length){
        const l=clamp(cut.end/length,0,1)*100;
        masks.push(`<div class="ce-trim-mask" style="left:${l}%;width:${100-l}%" title="切点出点后已裁掉"></div>`);
      }
    }
    timeline.innerHTML=masks.join('')+cues().map((c,i)=>{
      if(!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.end<=c.start)return '';
      const a=clamp(c.start/length,0,1),b=clamp(c.end/length,a,1);
      const clipped=cut&&(c.start<(cut.start||0)-1e-6||(cut.end!==null&&c.end>cut.end+1e-6));
      return `<div class="ce-block" data-index="${i}" data-active="${i===selected}" data-clipped="${!!clipped}" style="left:${100*a}%;width:${100*(b-a)}%" title="${h(c.text)}">
        <i data-edge="start"></i><span>${i+1}</span><i data-edge="end"></i>
      </div>`;
    }).join('')+'<div class="ce-pointer"></div>';
    showTime();
  }
  function validate(){
    const problems=F.issues(cues(),{count,durations}),bad=problems.find(i=>i.level==='error');
    const first=bad||problems[0],cut=cutAt(index);
    const invalid=new Set(problems.filter(i=>i.level==='error').map(i=>i.captionIndex));
    for(const r of list.querySelectorAll('[data-row]'))r.classList.toggle('ce-invalid',invalid.has(Number(r.dataset.row)));
    const outOfCut=!first&&cut&&cues().some(c=>F.validCue(c)&&(c.start<(cut.start||0)-1e-6||(cut.end!==null&&c.end>cut.end+1e-6)));
    if(first)note(first.message,!!bad);
    else if(outOfCut)note('提醒：有字幕超出当前片段切点范围（'+fmt(cut.start||0)+' – '+(cut.end!==null?fmt(cut.end):'片尾')+' 秒），裁掉的部分不会播放。');
    else note(cues().length?'已编辑的各段字幕将一起应用。节点正文保留。':'未设置字幕时，按原有剧情正文展示。');
  }
  function refresh(){disarm();renderRows();renderTimeline();validate()}
  function changeClip(i){
    if(!tracks[i])return;
    if(drag)endDrag(true);
    index=i;picker.value=String(i);selected=0;
    const cut=cutAt(i);at=cut?.start>0?cut.start:0;
    const track=currentTrack();
    script.value=track.source;from.value=fmt(track.from);to.value=fmt(track.to);
    const enabled=!!track.intervals.length;
    const vad=find('.ce-vad');
    vad.disabled=!enabled;vad.checked=track.align;
    find('.ce-method').textContent=enabled?'可参考本段已有语音区间，按字数与标点分配时间。请对照原声校准。':'按字数、词长与标点分配所选时间。换行可指定断句，不会转写音频。';
    refresh();load();
  }
  picker.onchange=()=>changeClip(Number(picker.value));
  if(orphans.length)find('.ce-prune').onclick=()=>{orphans.length=0;find('.ce-orphans').hidden=true};
  script.oninput=()=>{
    const track=currentTrack();
    disarm();track.source=script.value;note('点击「分句排时」将文字转成字幕，再应用。');
    if(!track.editedRange&&!track.measured){
      track.to=Math.max(F.readingDuration(track.source),track.intervals.at(-1)?.end||0);
      to.value=fmt(track.to);renderTimeline();
    }
  };
  find('.ce-copy').onclick=()=>{script.value=node.text||'';script.oninput()};
  find('.ce-vad').onchange=e=>{currentTrack().align=e.target.checked;disarm()};
  for(const [field,key] of [[from,'from'],[to,'to']])field.oninput=()=>{
    disarm();currentTrack().editedRange=true;
    const v=Number(field.value);
    if(Number.isFinite(v)&&v>=0)currentTrack()[key]=v;
  };
  auto.onclick=()=>{
    const track=currentTrack(),start=Number(from.value),end=Number(to.value);
    if(!script.value.trim())return note('请先输入分句文字。',true);
    if(from.value===''||to.value===''||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)
      return note('请输入有效的分句起止秒数。',true);
    const limit=durations.get(index);
    if(limit&&end>limit+.001)return note('分句终点超过素材时长。',true);
    if(cues().length&&!replacePending){
      replacePending=true;auto.textContent='确认重排';note('再次点击会替换本段所有字幕。其他片段不受影响。');return;
    }
    pause();
    track.cues=F.generate(script.value,{clip:index,start,end:limit?Math.min(end,limit):end,intervals:track.align?track.intervals:[]});
    selected=0;seekTo(track.cues[0]?.start||0);refresh();
  };
  find('.ce-play').onclick=async()=>{
    if(playing){pause();return}
    if(at>=seconds())seekTo(0);
    if(!clocked){anchor=at;epoch=now();setPlaying(true);return}
    const request=token;
    try{await element.play()}catch{if(request===token)note('无法播放，请确认素材可用。',true)}
  };
  find('.ce-rate').onchange=e=>{
    const value=Number(e.target.value);
    if(!clocked&&playing){at=clamp(anchor+(now()-epoch)*rate/1000,0,seconds());anchor=at;epoch=now()}
    rate=value;if(clocked)element.playbackRate=value;
  };
  seek.oninput=()=>seekTo(Number(seek.value));
  list.onfocusin=e=>{
    const r=e.target.closest('[data-row]');if(!r)return;
    selected=Number(r.dataset.row);activeButtons();renderTimeline();
  };
  list.onclick=e=>{
    const button=e.target.closest('button');if(!button)return;
    if(button.dataset.delete!==undefined){
      pause();selected=Number(button.dataset.delete);cues().splice(selected,1);refresh();
    }else if(button.dataset.locate!==undefined){
      pause();selected=Number(button.dataset.locate);seekTo(cues()[selected].start);activeButtons();renderTimeline();
    }
  };
  list.oninput=e=>{
    const r=e.target.closest('[data-row]'),key=e.target.dataset.key;if(!r||!key)return;
    disarm();selected=Number(r.dataset.row);
    cues()[selected][key]=key==='text'?e.target.value:e.target.value===''?NaN:Number(e.target.value);
    renderTimeline();validate();
  };
  find('.ce-add').onclick=()=>{
    pause();
    const sorted=cues().filter(F.validCue).sort(F.order);
    let start=ms(at),limit=durations.get(index)??Infinity;
    for(const c of sorted){
      if(c.start>start){limit=Math.min(limit,c.start);break}
      if(c.end>start)start=c.end;
    }
    if(limit-start<.01)return note('这里没有空位。请把游标移到空白处，或拆分所选字幕。',true);
    const line={clip:index,start,end:Math.min(limit,ms(start+2)),text:'新字幕'};
    cues().push(line);cues().sort(F.order);selected=cues().indexOf(line);
    refresh();seekTo(start);focusRow(true);
  };
  find('.ce-split').onclick=()=>{
    pause();
    const c=cues()[selected];
    if(!F.validCue(c)||c.end-c.start<.02)return note('请先设置完整的字幕和有效时间。',true);
    const chars=Array.from(c.text.trim());
    if(chars.length<2)return note('至少需要两个字符才能拆分。',true);
    const middle=Math.ceil(chars.length/2);
    const t=ms(at>c.start+.005&&at<c.end-.005?at:(c.start+c.end)/2);
    const second={clip:index,start:t,end:c.end,text:chars.slice(middle).join('').trim()};
    c.text=chars.slice(0,middle).join('').trim();c.end=t;
    cues().splice(++selected,0,second);refresh();seekTo(t);focusRow();
  };
  for(const [cls,key] of [['markin','start'],['markout','end']])find('.ce-'+cls).onclick=()=>{
    if(cues()[selected]){pause();cues()[selected][key]=ms(at);refresh();focusRow()}
  };
  function point(e,length){
    const box=timeline.getBoundingClientRect();
    return box.width>0?clamp(ms((e.clientX-box.left)*length/box.width),0,length):0;
  }
  timeline.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    pause();e.preventDefault();
    const hit=e.target.closest('[data-index]'),length=seconds(),pos=point(e,length);
    if(!hit){seekTo(pos);return}
    selected=Number(hit.dataset.index);
    const c=cues()[selected],before={...c};
    const low=Math.max(0,...cues().filter(x=>x!==c&&x.end<=c.start).map(x=>x.end));
    const high=Math.min(length,...cues().filter(x=>x!==c&&x.start>=c.end).map(x=>x.start));
    drag={id:e.pointerId,c,before,side:e.target.dataset.edge||'move',length,pos,low,high};
    timeline.setPointerCapture(e.pointerId);seekTo(pos);activeButtons();renderTimeline();
  };
  timeline.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const {c,before,side,length,pos,low,high}=drag,t=point(e,length);
    const width=before.end-before.start;
    const d=ms(t-pos);
    if(!d&&c.start===before.start&&c.end===before.end)return;
    if(side==='start')c.start=clamp(ms(before.start+d),low,before.end-Math.min(.01,width));
    else if(side==='end')c.end=clamp(ms(before.end+d),before.start+Math.min(.01,width),high);
    else{c.start=clamp(ms(before.start+d),low,high-width);c.end=Math.min(high,ms(c.start+width))}
    disarm();seekTo(side==='end'?c.end:c.start);renderTimeline();
  };
  function endDrag(cancel){
    if(!drag)return;
    const prior=drag;drag=null;
    if(timeline.hasPointerCapture(prior.id))timeline.releasePointerCapture(prior.id);
    if(cancel)Object.assign(prior.c,prior.before);
    refresh();focusRow();
  }
  timeline.onpointerup=e=>{if(drag&&e.pointerId===drag.id){timeline.onpointermove(e);endDrag(false)}};
  timeline.onpointercancel=timeline.onlostpointercapture=e=>{if(drag&&e.pointerId===drag.id)endDrag(true)};
  find('.ce-apply').onclick=()=>{
    if(current()!==node||drag)return;
    const draft=allCues();
    const problems=F.issues(draft,{count,durations});
    const error=problems.find(item=>item.level==='error');
    if(error){
      if(tracks[error.clipIndex]){
        if(index!==error.clipIndex)changeClip(error.clipIndex);
        selected=cues().indexOf(draft[error.captionIndex]);focusRow();activeButtons();renderTimeline();
      }
      note(error.message,true);return;
    }
    const changed=before!==JSON.stringify(draft);
    closeModal();close();
    if(changed)commit(()=>{if(draft.length)node.captions=draft;else delete node.captions});
  };
  changeClip(index);
}

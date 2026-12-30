(() => {
  'use strict';
  const $=(root,s)=>root.querySelector(s);
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
  const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
  const snap=n=>Math.round(n*24)/24;
  const clone=v=>JSON.parse(JSON.stringify(v));
  const uid=()=>crypto.randomUUID();
  const stamp=n=>{n=Math.max(0,n||0);return String(Math.floor(n/60)).padStart(2,'0')+':'+(n%60).toFixed(2).padStart(5,'0');};
  const length=c=>snap((c.out-c.in)/(c.speed||1));
  const mediaURL=id=>'/api/assets/'+encodeURIComponent(id)+'/content';
  const blank=()=>({version:1,visual:[],audio:[],captions:[],settings:{aspect:'16:9',resolution:720}});
  let current=null;
  async function open(ctx){
    if(current){current.dlg.focus();return;}
    const modal=make('dialog','studio-timeline');modal.setAttribute('aria-label','剪辑时间线');
    modal.innerHTML=`<div class="tl-shell"><header class="tl-head"><strong>剪辑时间线</strong><span class="tl-name"></span><span class="tl-spacer"></span><span class="tl-job" aria-live="polite"></span><a class="tl-export-link" download hidden>下载成片</a><button type="button" data-tl="cancel" hidden>取消导出</button><button type="button" data-tl="export" class="tl-primary">导出 MP4</button><button type="button" data-tl="close" aria-label="保存并关闭">完成</button></header>
    <div class="tl-main"><section class="tl-source"><h3>素材</h3><div class="tl-source-top"><select aria-label="素材来源" data-tl="scope"><option value="project">当前画布</option><option value="all">本地素材库</option></select><button data-tl="import">导入</button><input type="file" multiple hidden data-tl="files" accept="image/*,audio/*,video/*"></div><input type="search" data-tl="search" placeholder="搜索素材"><div class="tl-assets"></div></section>
    <section class="tl-monitor"><div class="tl-screen"><div class="tl-empty">从左侧添加镜头或音频</div><div class="tl-layer" hidden><img hidden alt=""><video playsinline preload="metadata" hidden></video></div><div class="tl-layer" hidden><img hidden alt=""><video playsinline preload="metadata" hidden></video></div><div class="tl-caption-preview"></div></div></section>
    <section class="tl-inspector" aria-label="片段设置"></section></div><div class="tl-transport"><button type="button" data-tl="play">播放</button><button type="button" data-tl="home" aria-label="回到片头">↤</button><button data-tl="prev" title="上一帧" aria-label="上一帧">◂</button><button data-tl="next" title="下一帧" aria-label="下一帧">▸</button><button data-tl="back" title="后退 5 秒">−5s</button><button data-tl="forward" title="快进 5 秒">+5s</button><button data-tl="fullscreen" title="全屏预览">全屏</button><span class="tl-clock"></span><span class="tl-spacer"></span><button type="button" data-tl="caption">＋ 字幕</button><label>比例 <select data-tl="aspect"><option>16:9</option><option>9:16</option><option>1:1</option><option>2.39:1</option></select></label><label>分辨率 <select data-tl="quality"><option value="720">720p</option><option value="1080">1080p</option></select></label><input type="range" aria-label="时间线缩放" data-tl="zoom" min="2" max="360" value="65"><button data-tl="fit" type="button" title="适应全部片段">适应</button></div><div class="tl-scroll"><div class="tl-track-grid"></div></div></div>`;
    document.body.append(modal);modal.showModal();
    const el=s=>$(modal,s),action=n=>el('[data-tl="'+n+'"]');
    const src=ctx.getState?.() || ctx.state;
    const state=src&&typeof src==='object'?Object.assign(blank(),clone(src)):blank();
    for(const lane of ['visual','audio','captions'])if(!Array.isArray(state[lane]))state[lane]=[];
    state.settings=Object.assign(blank().settings,state.settings||{});
    let head=0,px=65,playing=false,from=0,began=0,raf=0,closed=false,rev=0,written=0,saveTimer=0,writing=null;
    let job='',localWork=0,selected=null,requestSeq=0,drag=null;
    const sounds=new Map(),metadata=new Map();
    const nodeAssets=new Map();
    for(const node of ctx.nodes||[]){const a=ctx.assetOf?.(node)||node.asset;if(a?.id&&/^(image|audio|video)\//.test(a.type||''))nodeAssets.set(a.id,a);}
    for(const clip of [...state.visual,...state.audio]){
      if(clip.assetId&&!nodeAssets.has(clip.assetId))nodeAssets.set(clip.assetId,{id:clip.assetId,name:clip.name,type:clip.mime||clip.kind+'/*'});
    }
    const notify=msg=>{el('.tl-job').textContent=msg||'';el('.tl-job').title=msg||'';};
    const error=e=>{const message=e?.message||String(e);notify(message);ctx.toast?.(message);};
    const api=(a,p)=>ctx.api('/api/timeline/'+a,'POST',p);
    const tracks=()=>[1,2,...new Set(state.audio.map(c=>+c.track||1).filter(i=>i>2))].sort((a,b)=>a-b);
    const piece=()=>selected&&state[selected.lane]?.find(v=>v.id===selected.id);
    const positions=()=>{let at=0,prev=0;return state.visual.map(c=>{
      const len=length(c),overlap=c.transition&&c.transition!=='cut'&&prev
        ? Math.min(snap(c.transitionDuration??.5),Math.floor(prev*24/2)/24,Math.floor(len*24/2)/24):0;
      const start=at-overlap;at=start+len;prev=len;return {c,start,end:at,overlap};
    });};
    const duration=()=>Math.max(0,positions().at(-1)?.end||0,...state.audio.map(c=>c.start+length(c)),...state.captions.map(c=>c.end));
    function mark(){rev++;clearTimeout(saveTimer);saveTimer=setTimeout(()=>commit().catch(error),260);}
    async function commit(){
      clearTimeout(saveTimer);
      if(writing){await writing;if(written<rev)return commit();return;}
      if(written>=rev)return;
      const target=rev,value=clone(state);
      writing=Promise.resolve().then(()=>ctx.saveState(value)).then(()=>{written=target;}).finally(()=>{writing=null;});
      await writing;if(written<rev)await commit();
    }
    async function persist(){await commit();await ctx.flush?.();}
    let resolveClose;
    const closing=new Promise(r=>resolveClose=r);
    current={dlg:modal,flush:async()=>{document.activeElement?.blur();await commit();},busy:()=>!!(job||localWork)};
    el('.tl-name').textContent=ctx.projectName||'';
    action('aspect').value=state.settings.aspect;action('quality').value=state.settings.resolution;
    function finalLink(){
      const link=el('.tl-export-link'),a=state.lastExport?.asset;
      link.hidden=!a?.id;
      if(a?.id){link.href=mediaURL(a.id)+'?download=1';link.download=a.name||'时间线.mp4';}
      else link.removeAttribute('href');
    }
    const screen=el('.tl-screen'),overlay=el('.tl-caption-preview');
    const slots=[...modal.querySelectorAll('.tl-layer')].map(layer=>({layer,v:$(layer,'video'),img:$(layer,'img'),id:null}));
    function controlPlayer(m,wanted,run,speed=1){
      if(m.playbackRate!==speed)m.playbackRate=speed;
      if(Number.isFinite(m.duration))wanted=clamp(wanted,0,Math.max(0,m.duration-.001));
      if(m.readyState>=1&&(Math.abs(m.currentTime-wanted)>(run?.16:.035))){try{m.currentTime=wanted;}catch{}}
      if(run&&m.paused&&!m.ended)m.play().catch(()=>{});else if(!run&&!m.paused)m.pause();
    }
    function releaseSlot(s){s.v.pause();s.v.removeAttribute('src');s.v.load();s.img.removeAttribute('src');s.layer.hidden=true;s.id=null;}
    function audioPause(){for(const s of slots)s.v.pause();for(const m of sounds.values())m.pause();}
    function paintMonitor(){
      if(closed)return;
      const asp=state.settings.aspect.split(':').map(Number);screen.style.setProperty('--tl-aspect',asp[0]/asp[1]);
      const active=positions().filter(p=>head>=p.start&&head<p.end);
      for(const s of slots)if(s.id&&!active.some(p=>p.c.id===s.id))releaseSlot(s);
      const incoming=active.length>1?active[active.length-1]:null;
      const ratio=incoming?clamp((head-incoming.start)/incoming.overlap,0,1):0;
      for(const [i,p] of active.entries()){
        const c=p.c,slot=slots.find(s=>s.id===c.id)||slots.find(s=>!s.id);
        if(!slot)continue;
        if(slot.id!==c.id){slot.id=c.id;if(c.kind==='image')slot.img.src=mediaURL(c.assetId);else slot.v.src=mediaURL(c.assetId);}
        slot.layer.hidden=false;slot.img.hidden=c.kind!=='image';slot.v.hidden=c.kind==='image';slot.layer.style.zIndex=i+1;
        let opacity=1,clip='none';
        if(incoming){const fx=incoming.c.transition;
          if(fx==='dissolve'&&i===1)opacity=ratio;
          if(fx==='fadeblack')opacity=i===0?Math.max(0,1-2*ratio):Math.max(0,2*ratio-1);
          if(fx==='wipeleft'&&i===1)clip='inset(0 0 0 '+((1-ratio)*100)+'%)';
        }
        slot.layer.style.opacity=opacity;slot.layer.style.clipPath=clip;
        if(c.kind!=='image'){slot.v.volume=clamp((c.volume??1)*(incoming?(i===0?1-ratio:ratio):1),0,1);
          controlPlayer(slot.v,c.in+(head-p.start)*(c.speed||1),playing,c.speed||1);}
      }
      el('.tl-screen .tl-empty').hidden=duration()>0;
      overlay.textContent=state.captions.filter(c=>head>=c.start&&head<c.end).map(c=>c.text).join('\n');
      overlay.style.fontSize=Math.max(8,Math.min(screen.clientWidth,screen.clientHeight)*.05)+'px';
      const needed=new Set();
      for(const a of state.audio){
        if(head<a.start||head>=a.start+length(a))continue;
        needed.add(a.id);let m=sounds.get(a.id);
        if(!m){m=new Audio(mediaURL(a.assetId));m.preload='auto';m.onloadedmetadata=()=>{if(!closed)paintMonitor();};sounds.set(a.id,m);}
        m.volume=clamp(a.volume??1,0,1);controlPlayer(m,a.in+(head-a.start)*(a.speed||1),playing,a.speed||1);
      }
      for(const [id,m] of sounds)if(!needed.has(id)){m.pause();m.removeAttribute('src');m.load();sounds.delete(id);}
      el('.tl-clock').textContent=stamp(head)+' / '+stamp(duration());
      const marker=el('.tl-playhead');if(marker)marker.style.left=(el('.tl-track-title')?.offsetWidth||85)+head*px+'px';
    }
    for(const s of slots)s.v.addEventListener('loadedmetadata',()=>{if(!closed)paintMonitor();});
    const resize=new ResizeObserver(()=>{if(!closed)paintMonitor();});resize.observe(screen);
    function stop(){playing=false;cancelAnimationFrame(raf);audioPause();action('play').textContent='播放';}
    function seek(t){
      head=clamp(t,0,duration());if(playing){from=head;began=performance.now();}paintMonitor();
    }
    function play(){
      if(playing){stop();return;}
      if(!duration())return;
      if(head>=duration()-.018)head=0;
      playing=true;began=performance.now();from=head;action('play').textContent='暂停';
      function tick(){if(!playing||closed)return;head=Math.min(duration(),from+(performance.now()-began)/1000);if(head>=duration())stop();paintMonitor();if(playing)raf=requestAnimationFrame(tick);}
      tick();
    }
    function drawTracks(){
      const grid=el('.tl-track-grid'),scroll=el('.tl-scroll');
      const labelWidth=window.innerWidth<850?69:85;
      const w=Math.max(scroll.clientWidth-labelWidth,Math.ceil((duration()+1.5)*px),240);
      grid.style.width=(w+labelWidth)+'px';grid.replaceChildren();
      let tickSec=.5;while(tickSec*px<60)tickSec*=2;
      grid.style.setProperty('--tick-px',(tickSec*px)+'px');
      const row=(title, ruler=false)=>{const r=make('div',ruler?'tl-ruler':'tl-lane'),label=make('div','tl-track-title',title),area=make('div','tl-track-area');r.append(label,area);grid.append(r);return area;};
      const ruler=row('时间',true);ruler.dataset.ruler='1';
      // Never construct a DOM node for each frame on long productions.
      const firstTick=Math.max(0,Math.floor(scroll.scrollLeft/px/tickSec)-2)*tickSec;
      const lastTick=Math.min(w/px,firstTick+(scroll.clientWidth+500)/px);
      for(let v=firstTick;v<=lastTick;v+=tickSec){const tick=make('span','tl-tick',stamp(v).replace(/\.00$/,''));tick.style.left=(v*px+3)+'px';ruler.append(tick);}
      function chip(area,lane,c,start,end){
        const b=make('button','tl-chip',lane==='captions'?c.text:c.name);b.type='button';b.title= b.textContent+' · '+stamp(start)+' – '+stamp(end);
        b.dataset.lane=lane;b.dataset.clip=c.id;b.style.left=start*px+'px';b.style.width=Math.max(3,(end-start)*px-2)+'px';
        b.classList.toggle('selected',selected?.id===c.id);area.append(b);
      }
      const visuals=row('V1　画面');visuals.dataset.lane='visual';for(const v of positions())chip(visuals,'visual',v.c,v.start,v.end);
      for(const n of tracks()){const a=row('A'+n+'　声音');a.dataset.lane='audio';a.dataset.track=n;for(const c of state.audio.filter(c=>Number(c.track||1)===n))chip(a,'audio',c,c.start,c.start+length(c));}
      const ca=row('S1　字幕');ca.dataset.lane='captions';for(const c of state.captions)chip(ca,'captions',c,c.start,c.end);
      grid.append(make('span','tl-playhead'));paintMonitor();
    }
    let scrollRender=0;el('.tl-scroll').addEventListener('scroll',()=>{if(drag||closed)return;cancelAnimationFrame(scrollRender);scrollRender=requestAnimationFrame(()=>{if(!drag&&!closed)drawTracks();});});
    function field(label,type,value,onchange,attrs={}){
      const l=make('label','tl-field');l.append(document.createTextNode(label));
      const inp=make(type==='textarea'?'textarea':type==='select'?'select':'input');
      inp.setAttribute('aria-label',label);if(inp.tagName==='INPUT')inp.type=type;
      for(const [k,v] of Object.entries(attrs)){if(k==='options'){for(const [id,text] of v){const o=make('option','',text);o.value=id;inp.append(o);}}else inp.setAttribute(k,v);}
      inp.value=value;inp.addEventListener('change',()=>{try{onchange(inp.value);mark();head=Math.min(head,duration());drawTracks();inspector();}catch(e){error(e);inp.value=value;}});
      l.append(inp);return l;
    }
    function inspector(){
      const box=el('.tl-inspector');box.replaceChildren();const c=piece();
      box.append(make('h3','',c?(selected.lane==='captions'?'字幕设置':'片段设置'):'片段设置'));
      if(!c){box.append(make('p','tl-meta','点击时间线上的片段，可调整入出点、位置和音量。'));return;}
      const lane=selected.lane;
      if(lane!=='captions')box.append(make('p','tl-meta',c.name));
      const numeric=(v,lo,hi)=>{let x=Number(v);if(v===''||!Number.isFinite(x)||x<lo||x>hi)throw Error('输入超出有效范围。');return x;};
      const time=(text,v,fn,max=3600)=>field(text,'number',Number(v.toFixed(3)),raw=>fn(numeric(raw,0,max)),{min:0,max,step:.01});
      if(lane==='captions'){
        box.append(field('字幕文字','textarea',c.text,v=>{if(!v.trim())throw Error('请输入字幕。');c.text=v.trim();},{maxlength:600}));
        const pair=make('div','tl-fields2');pair.append(time('入点（秒）',c.start,v=>{if(v>=c.end)throw Error('入点应早于出点。');c.start=snap(v);}),time('出点（秒）',c.end,v=>{if(snap(v)<=c.start)throw Error('出点应晚于入点。');c.end=snap(v);}));box.append(pair);
      }else{
        const pair=make('div','tl-fields2');const max=c.sourceDuration||3600;
        if(c.kind==='image')box.append(time('画面时长（秒）',length(c),v=>{if(snap(v)<1/24)throw Error('至少一帧。');c.in=0;c.out=snap(v);}));
        else{
          pair.append(time('素材入点（秒）',c.in,v=>{if(snap(c.out-v)<1/24)throw Error('入点应早于出点。');c.in=v;},max),
            time('素材出点（秒）',c.out,v=>{if(snap(v-c.in)<1/24)throw Error('出点应晚于入点。');c.out=v;},max));box.append(pair);
          box.append(field('片段速度','select',String(c.speed||1),v=>c.speed=Number(v),{options:[.25,.5,.75,1,1.25,1.5,2,3,4].map(n=>[String(n),n+'×'])}));
          box.append(field('音量（%）','number',Math.round((c.volume??1)*100),v=>c.volume=numeric(v,0,100)/100,{min:0,max:100,step:1}));
        }
        if(lane==='visual'&&state.visual.indexOf(c)>0){
          box.append(field('进入镜头的转场','select',c.transition||'cut',v=>{c.transition=v;c.transitionDuration??=.5;},{options:[['cut','直接切换'],['dissolve','交叉叠化'],['fadeblack','淡出转黑'],['wipeleft','向左划像']]}));
          if(c.transition&&c.transition!=='cut'){
            box.append(time('转场时长（秒）',c.transitionDuration??.5,v=>{if(snap(v)<1/24)throw Error('转场至少一帧。');c.transitionDuration=snap(v);},5));
            const applied=positions().find(p=>p.c.id===c.id)?.overlap||0;
            box.append(make('p','tl-meta','实际重叠 '+applied.toFixed(2)+' 秒，最长为相邻较短片段的一半。'));
          }
        }
        if(lane==='audio'){
          box.append(time('时间线起点（秒）',c.start,v=>c.start=snap(v)),
            field('音轨','select',String(c.track||1),v=>c.track=Number(v),{options:[1,2,3,4].map(n=>[String(n),'A'+n])}));
        }
      }
      const row=make('div','tl-row');
      if(lane==='visual'){
        const index=state.visual.indexOf(c);
        for(const [delta,title] of [[-1,'前移'],[1,'后移']]){const b=make('button','',title);b.disabled=index+delta<0||index+delta>=state.visual.length;b.onclick=()=>{state.visual.splice(index,1);state.visual.splice(index+delta,0,c);mark();drawTracks();inspector();};row.append(b);}
      }
      const remove=make('button','','移除');remove.onclick=()=>{state[lane]=state[lane].filter(v=>v.id!==c.id);selected=null;mark();head=Math.min(head,duration());drawTracks();inspector();};row.append(remove);box.append(row);
    }
    function activate(lane,clip){selected={lane,id:clip.id};drawTracks();inspector();}
    async function getMeta(a){if(!metadata.has(a.id))metadata.set(a.id,await api('probe',{assetId:a.id}));return metadata.get(a.id);}
    async function makeClip(a,nodeId){
      const m=await getMeta(a);
      if(m.kind==='video'&&!m.hasVideo)throw Error('视频没有可读取的画面。');
      const c={id:uid(),assetId:a.id,name:a.name,kind:m.kind,mime:a.type,in:0,out:m.kind==='image'?3:m.duration,sourceDuration:m.duration,volume:1};
      if(nodeId)c.sourceNodeId=nodeId;
      if(m.kind==='audio'){c.start=snap(head);c.track=selected?.lane==='audio'?piece()?.track||1:1;}
      return c;
    }
    async function add(a){
      if(job)return;
      localWork++;
      try{
        const c=await makeClip(a);if(closed)return;
        const lane=c.kind==='audio'?'audio':'visual';
        state[lane].push(c);mark();if(autoScale)fitScale();activate(lane,c);notify('');
      }finally{localWork--;}
    }

    async function openSourceClips(options){
      if(!options?.nodeIds?.length)return;
      localWork++;
      try{
        const graph=ctx.getNodes?.()||ctx.nodes;
        const input=options.nodeIds.map(id=>{
          const node=graph.find(n=>n.id===id),asset=node&&(ctx.assetOf?.(node)||node.asset);
          if(!asset?.id||node.type!=='video')throw Error('视频节点的素材已改变，请重新选择。');
          return {node,asset};
        });
        const matches=(clip,entry)=>clip?.assetId===entry.asset.id&&(!clip.sourceNodeId||clip.sourceNodeId===entry.node.id);
        let index=state.visual.findIndex((_,i)=>input.every((entry,j)=>matches(state.visual[i+j],entry)));
        if(index<0){
          // Extend an existing trailing selection before appending new clips.
          let shared=Math.min(state.visual.length,input.length-1);
          while(shared&&!input.slice(0,shared).every((entry,j)=>matches(state.visual[state.visual.length-shared+j],entry)))shared--;
          const additions=[];
          for(const entry of input.slice(shared))additions.push(await makeClip(entry.asset,entry.node.id));
          index=state.visual.length-shared;
          state.visual.push(...additions);
          mark();
        }
        for(const [i,entry] of input.entries()){
          if(!state.visual[index+i].sourceNodeId){
            state.visual[index+i].sourceNodeId=entry.node.id;mark();
          }
        }
        const c=state.visual[index],segment=positions()[index];
        if(autoScale)fitScale();activate('visual',c);
        const offset=options.mode==='edit'?(Math.max(c.in,Number(options.playhead)||0)-c.in)/(c.speed||1):0;
        seek(Math.min(segment.end-1/24,segment.start+offset));
        notify(options.mode==='join'?(input.length===1?'已放入当前视频，可从左侧继续添加拼接素材。':'已定位 '+input.length+' 段视频，可拖动调整拼接顺序。'):'已定位当前视频，可调整素材入点与出点。');
      }finally{localWork--;}
      await persist();
    }
    async function sources(){
      const seq=++requestSeq,box=el('.tl-assets'),q=action('search').value.trim();
      let assets;
      if(action('scope').value==='all'){assets=(await ctx.api('/api/assets?limit=150&q='+encodeURIComponent(q))).assets||[];}
      else assets=[...nodeAssets.values()].filter(a=>!q||a.name.toLowerCase().includes(q.toLowerCase()));
      if(closed||seq!==requestSeq)return;
      box.replaceChildren();
      for(const a of assets.filter(a=>/^(audio|image|video)\//.test(a.type||''))){
        const b=make('button','tl-asset');b.type='button';b.title='添加 '+a.name;
        const t=a.type.split('/')[0];if(t==='image'){const img=make('img');img.loading='lazy';img.src=mediaURL(a.id);img.alt='';b.append(img);}else b.append(make('span','tl-icon',t==='video'?'视频':'音频'));
        b.append(make('span','',a.name),make('span','tl-plus','＋'));b.onclick=()=>add(a).catch(error);box.append(b);
      }
      if(!box.childElementCount)box.append(make('p','tl-meta',q?'没有匹配的素材。':'可导入文件，或从本地素材库添加。'));
    }
    action('scope').onchange=()=>sources().catch(error);
    let searchTimer=0;action('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>sources().catch(error),200);};
    action('import').onclick=()=>action('files').click();
    action('files').onchange=async()=>{
      const files=[...action('files').files];action('files').value='';
      localWork++;try{
        for(const f of files){
          const a=await ctx.api('/api/assets?name='+encodeURIComponent(f.name),'POST',f,true);
          if(!/^(image|audio|video)\//.test(a.type))throw Error('请选择图片、视频或音频。');
          nodeAssets.set(a.id,a);await add(a);
        }await sources();
      }catch(e){error(e);}finally{localWork--;}
    };
    action('caption').onclick=()=>{
      const c={id:uid(),text:'字幕',start:snap(head),end:snap(head+2)};state.captions.push(c);mark();activate('captions',c);const t=el('.tl-inspector textarea');t.focus();t.select();
    };
    action('aspect').onchange=e=>{state.settings.aspect=e.target.value;mark();paintMonitor();};
    action('quality').onchange=e=>{state.settings.resolution=Number(e.target.value);mark();};
    action('play').onclick=play;action('home').onclick=()=>{stop();seek(0);};
    for(const [key,offset] of [['prev',-1/24],['next',1/24],['back',-5],['forward',5]]){
      action(key).onclick=()=>{stop();seek(snap(head+offset));};
    }
    const monitor=el('.tl-monitor');
    const exitBig=make('button','tl-exit-full','退出全屏');monitor.append(exitBig);
    exitBig.onclick=()=>{if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});monitor.classList.remove('tl-expanded');};
    action('fullscreen').onclick=async()=>{
      try{if(!monitor.requestFullscreen)throw Error();await monitor.requestFullscreen();}
      catch{monitor.classList.toggle('tl-expanded');}
    };
    let autoScale=true;
    function fitScale(){const d=duration();if(d>0){px=clamp(Math.floor((el('.tl-scroll').clientWidth-115)/d),2,360);action('zoom').value=px;}}
    action('fit').onclick=()=>{autoScale=true;fitScale();el('.tl-scroll').scrollLeft=0;drawTracks();};
    action('zoom').oninput=e=>{autoScale=false;px=Number(e.target.value);drawTracks();};
    const grid=el('.tl-track-grid');
    grid.onpointerdown=e=>{
      if(e.button!==0)return;
      const chip=e.target.closest('.tl-chip'),area=e.target.closest('.tl-track-area');if(!area)return;
      e.preventDefault();stop();
      const pos=clamp((e.clientX-area.getBoundingClientRect().left)/px,0,duration());
      if(!chip){seek(pos);drag={mode:'seek',id:e.pointerId,area};grid.setPointerCapture(e.pointerId);return;}
      const lane=chip.dataset.lane,c=state[lane].find(v=>v.id===chip.dataset.clip);if(!c)return;
      const start=lane==='visual'?positions().find(v=>v.c.id===c.id).start:c.start;
      seek(start);selected={lane,id:c.id};inspector();for(const b of grid.querySelectorAll('.tl-chip'))b.classList.toggle('selected',b===chip);
      drag={mode:'clip',id:e.pointerId,clip:c,lane,x:e.clientX,initial:start,chip};grid.setPointerCapture(e.pointerId);
    };
    grid.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      if(drag.mode==='seek'){const area=grid.querySelector('[data-ruler]');seek((e.clientX-area.getBoundingClientRect().left)/px);return;}
      if(Math.abs(e.clientX-drag.x)>4){drag.moved=true;drag.chip.style.transform='translateX('+(e.clientX-drag.x)+'px)';}
    };
    grid.onpointerup=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const d=drag;drag=null;grid.releasePointerCapture(e.pointerId);
      if(d.moved&&d.mode==='clip'){
        const pos=Math.max(0,snap(d.initial+(e.clientX-d.x)/px)),c=d.clip;
        if(d.lane==='visual'){
          const order=positions();const i=state.visual.indexOf(c);
          const others=order.filter(v=>v.c.id!==c.id);
          const j=others.findIndex(v=>pos<(v.start+v.end)/2);
          state.visual.splice(i,1);state.visual.splice(j<0?state.visual.length:j,0,c);
        }else if(d.lane==='audio'){c.start=clamp(pos,0,3600-length(c));const lane=document.elementFromPoint(e.clientX,e.clientY)?.closest('.tl-track-area');if(lane?.dataset.lane==='audio')c.track=Number(lane.dataset.track);}
        else{const len=c.end-c.start;c.start=clamp(pos,0,3600-len);c.end=snap(c.start+len);}
        mark();
      }drawTracks();inspector();
    };
    grid.onpointercancel=()=>{drag=null;drawTracks();};
    async function exportMovie(){
      if(job||localWork)return;
      if(!duration())throw Error('请先添加画面、音频或字幕。');
      stop();localWork++;action('export').disabled=true;el('.tl-export-link').hidden=true;
      try{
        await persist();const p=await ctx.api('/api/projects/'+encodeURIComponent(ctx.projectId));
        const begin=await api('render',{projectId:ctx.projectId,revision:p.revision});job=begin.id;
        action('cancel').hidden=false;action('export').disabled=true;
        for(;;){
          const res=await api('status',{id:job});
          notify(res.message+'　'+Math.round(res.progress*100)+'%');
          if(res.state==='done'){
            state.lastExport={asset:res.asset,createdAt:new Date().toISOString()};mark();
            if(ctx.addNode){
              const sources=[...new Set([...state.visual,...state.audio].map(c=>c.sourceNodeId).filter(Boolean))];
              await ctx.addNode('video',{title:res.asset.name,assetId:res.asset.id,asset:res.asset},sources);
            }
            await persist();notify('成片已保存');return;
          }
          if(res.state==='failed')throw Error(res.message);
          if(res.state==='cancelled'){notify('已取消导出');return;}
          await new Promise(r=>setTimeout(r,350));
        }
      }finally{job='';localWork--;action('cancel').hidden=true;action('export').disabled=false;finalLink();}
    }
    action('export').onclick=()=>exportMovie().catch(error);
    action('cancel').onclick=()=>job&&api('cancel',{id:job}).catch(error);
    async function close(){
      if(closed)return;
      if(job||localWork){notify(job?'导出尚未结束，可先取消。':'素材正在处理，请稍候。');return;}
      document.activeElement?.blur();stop();await persist();closed=true;resize.disconnect();clearTimeout(searchTimer);cancelAnimationFrame(scrollRender);
      for(const m of sounds.values()){m.pause();m.removeAttribute('src');m.load();}
      for(const slot of slots)releaseSlot(slot);
      modal.close();modal.remove();current=null;resolveClose();
    }
    action('close').onclick=()=>close().catch(error);modal.oncancel=e=>{e.preventDefault();if(monitor.classList.contains('tl-expanded')){monitor.classList.remove('tl-expanded');return;}close().catch(error);};
    modal.addEventListener('keydown',e=>{if(e.code==='Space'&&!e.target.closest('textarea,input,select,button')){e.preventDefault();e.stopPropagation();play();}});
    finalLink();fitScale();drawTracks();inspector();sources().catch(error);modal.focus();openSourceClips(ctx.options).catch(error);return closing;
  }
  window.StudioTimeline={open,busy:()=>!!current?.busy(),flush:()=>current?.flush()||Promise.resolve()};
})();

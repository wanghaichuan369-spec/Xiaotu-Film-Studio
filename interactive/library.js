const urls=new Map(),mediaTypes={image:'图片',video:'视频',audio:'音频'};
const laneNames={music:'背景音乐',voice:'对白',sfx:'音效'};
let mediaBind='',replaceMedia='',appendSequence=false,libKind='character',mediaKind='all',battlePicker=null;
function clearURLs(){
  for(const {url} of urls.values())URL.revokeObjectURL(url);
  urls.clear();
}
function releaseURL(id){
  const cached=urls.get(id);
  if(cached)URL.revokeObjectURL(cached.url);
  urls.delete(id);
}
function blobOf(data){
  if(typeof data!=='string'&&data instanceof Blob)return data;
  const i=data.indexOf(','),mime=data.slice(5,data.indexOf(';'));
  if(Uint8Array.fromBase64)return new Blob([Uint8Array.fromBase64(data.slice(i+1))],{type:mime});
  const parts=[];
  for(let j=i+1;j<data.length;j+=262144){
    const str=atob(data.slice(j,j+262144)),bytes=new Uint8Array(str.length);
    for(let k=0;k<str.length;k++)bytes[k]=str.charCodeAt(k);
    parts.push(bytes);
  }
  return new Blob(parts,{type:mime});
}
// This operation is deliberately silent: no output connections and no
// media playback. Prefer an offline decoder. Results belong to the original
// source file, irrespective of trim positions, repeated cuts or cue timing.
const voiceAnalysisJobs=new WeakMap();
function voiceSourceIds(project){
  const used=new Set();
  for(const node of project.nodes){
    for(const part of C.trackSegments(node.tracks?.voice))used.add(part.asset);
  }
  return used;
}
async function ensureVoiceActivity(project){
  const failed=[];
  let changed=false,decoder;
  try{
    for(const id of voiceSourceIds(project)){
      const asset=byId(project.assets,id);
      if(!asset||asset.type!=='audio'){failed.push(id);continue}
      if(asset.vad!==undefined){
        if(C.validVAD&&!C.validVAD(asset.vad))failed.push(id);
        continue;
      }
      const data=asset.data;
      try{
        if(!globalThis.FilmVAD)throw Error('语音检测模块不可用');
        let job=voiceAnalysisJobs.get(asset);
        if(!job||job.data!==data){
          if(!decoder){
            const Offline=globalThis.OfflineAudioContext||globalThis.webkitOfflineAudioContext;
            const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
            if(Offline)decoder=new Offline(1,1,16000);
            else if(Audio)decoder=new Audio();
            else throw Error('本地音频解码不可用');
          }
          const pending=blobOf(data).arrayBuffer()
            .then(bytes=>decoder.decodeAudioData(bytes))
            .then(buffer=>globalThis.FilmVAD.analyze(buffer));
          job={data,pending};
          voiceAnalysisJobs.set(asset,job);
          const release=()=>{if(voiceAnalysisJobs.get(asset)===job)voiceAnalysisJobs.delete(asset)};
          pending.then(release,release);
        }
        const result=await job.pending;
        if(data!==asset.data||!project.assets.includes(asset)){failed.push(id);continue}
        if(asset.vad!==undefined||!voiceSourceIds(project).has(id))continue;
        if(C.validVAD&&!C.validVAD(result))throw Error('语音区间无效');
        asset.vad=result;changed=true;
      }catch{failed.push(id)}
    }
  }finally{
    try{await decoder?.close?.()}catch{}
  }
  return {changed,failed};
}
function assetURL(a){
  const old=urls.get(a.id);
  if(old?.data===a.data)return old.url;
  if(old)URL.revokeObjectURL(old.url);
  try{
    const url=URL.createObjectURL(blobOf(a.data));
    urls.set(a.id,{url,data:a.data});return url;
  }catch{return 'data:,'}
}
function decodeMedia(a,observed,reason={}){
  return new Promise(resolve=>{
    const el=document.createElement(a.type==='image'?'img':a.type);
    const end=ok=>{
      clearTimeout(timer);el.onload=el.onerror=el.onloadeddata=null;
      if(a.type!=='image'){
        // Read before clearing src. Checking a project must not modify the
        // stored assets, so decoding only reports to a caller-owned map.
        if(ok&&Number.isFinite(el.duration)&&el.duration>0)observed?.set(a.id,el.duration);
        el.removeAttribute('src');el.load();
      }
      resolve(ok);
    };
    const timer=setTimeout(()=>{reason.timeout=true;end(false)},mediaSize(a)>=binaryCutover?60000:20000);
    el.onerror=()=>end(false);el.onload=el.onloadeddata=()=>end(true);
    el.preload='auto';el.muted=true;el.src=assetURL(a);
  });
}
function acceptsClips(n){return !!n&&!['condition','jump'].includes(n.type)}
function putClips(n,additions,append){
  const ids=C.mediaIds(n);
  const order=ids.map((_,i)=>i);
  if(append){
    M.setMediaIds(n,ids.concat(additions),order.concat(additions.map(()=>null)));
  }else{
    // Binding a new first asset is an in-place replacement. Keep any
    // hotspots, including those of a repeated asset later in the sequence.
    M.setMediaIds(n,additions.concat(ids.slice(1)),additions.map((_,i)=>i===0&&ids.length?0:null).concat(order.slice(1)));
  }
}
function bindMedia(id,append=false){
  const n=current();
  if(!acceptsClips(n)||!byId(p.assets,id))return;
  if(append||n.asset!==id)commit(()=>putClips(n,[id],append));
  closeModal();
}
function defaultLaneSettings(kind){
  const music=kind==='music';
  return {
    volume:music ? .4 : kind==='voice' ? 1 : .75,
    fadeIn:music ? .6 : 0,fadeOut:music ? .8 : .1,
    loop:music,carry:music
  };
}
function setLaneSource(n,kind,value){
  if(!acceptsClips(n)||!Object.hasOwn(laneNames,kind))return false;
  const previous=n.tracks?.[kind];
  if((!value&&!previous)||(value==='!stop'&&previous?.stop)||(value&&previous?.asset===value))return false;
  if(value&&value!=='!stop'&&byId(p.assets,value)?.type!=='audio')return false;
  if(previous?.segments?.length&&(!value||value==='!stop')&&
    !confirm('此操作会清空「'+laneNames[kind]+'」的 '+previous.segments.length+' 段剪辑及其裁剪设置，保留素材文件。确认继续吗？'))return false;
  commit(()=>{
    if(!value){
      delete n.tracks[kind];
      if(!Object.keys(n.tracks).length)delete n.tracks;
      return;
    }
    n.tracks??={};
    const settings=previous?.asset?previous:defaultLaneSettings(kind);
    n.tracks[kind]=value==='!stop'?{stop:true}:{...settings,asset:value};
    if(n.tracks[kind].segments){
      // A timeline needs explicit numeric cut points. Preserve authored
      // placement and flag the new duration at validation if it is too short.
      const cut=settings.layout==='timeline'?{}:{trimIn:0,trimOut:null};
      n.tracks[kind].segments=settings.segments.map((s,i)=>i?s:{...s,asset:value,...cut});
    }
  });
  return true;
}
function focusLane(kind){
  if(!Object.hasOwn(laneNames,kind))return;
  document.body.classList.remove('hideRight');document.body.classList.add('showRight');
  if(typeof showProperty==='function')showProperty('audio');
  const lane=$('#inspector [data-audio-lane="'+kind+'"]');
  if(!lane)return;
  lane.open=true;lane.scrollIntoView({block:'nearest'});lane.querySelector('select')?.focus({preventScroll:true});
}
function bindTrack(code){
  const [kind,id]=code.split('|'),n=current();
  if(!acceptsClips(n)||!Object.hasOwn(laneNames,kind)||byId(p.assets,id)?.type!=='audio')return;
  setLaneSource(n,kind,id);closeModal();focusLane(kind);
}
function locateTrack(code){
  const [kind,id,segment]=code.split('|');
  if(!byId(p.nodes,id))return;
  locate(id);
  if(segment!==undefined)editAudioTrack(kind,Number(segment));
  else focusLane(kind);
}
function battleLabels(){return globalThis.FilmCombat?.clipLabels||{}}
function battleConfig(node){
  if(node?.type!=='qte')return null;
  const config=node.combat||node.savedBattle;
  return config&&globalThis.FilmCombat?.valid(config)?config:null;
}
function battleLimit(role){return FilmCombat.clipLimit(role)}
function isActionVideo(asset){
  if(asset?.type!=='video')return false;
  return C.localMedia?.(asset)||typeof asset.data==='string'&&
    /^data:video\/[\w.+-]+(?:;charset=[\w.-]+)?;base64,.+/i.test(asset.data.slice(0,128));
}
// Only call inside commit. Removing the final binding leaves old v1 JSON
// unchanged rather than persisting an empty mapping.
function writeBattleCut(config,role,cut){
  if(cut&&(cut.start!==0||cut.end!==null)){
    config.cuts??={};config.cuts[role]=cut;
  }else if(config.cuts){
    delete config.cuts[role];
    if(!Object.keys(config.cuts).length)delete config.cuts;
  }
}
function writeBattleVideo(config,role,id){
  if((config.clips?.[role]||'')!==id)writeBattleCut(config,role,null);
  if(id){
    config.clips??={};
    config.clips[role]=id;
  }else if(config.clips){
    delete config.clips[role];
    if(!Object.keys(config.clips).length)delete config.clips;
  }
}
function bindBattleVideo(node,role,id){
  const config=battleConfig(node);
  if(!config||!Object.hasOwn(battleLabels(),role)||typeof id!=='string')return false;
  if(id&&!isActionVideo(byId(p.assets,id))){
    toast('请选择本地视频素材');return false;
  }
  if((config.clips?.[role]||'')===id)return false;
  commit(()=>writeBattleVideo(config,role,id));
  return true;
}
function battleClear(role){bindBattleVideo(current(),role,'')}
function battlePreview(role){
  const id=battleConfig(current())?.clips?.[role];
  if(id&&Object.hasOwn(battleLabels(),role)&&isActionVideo(byId(p.assets,id)))viewMedia(id);
}
function focusBattleVideo(role){
  if(!Object.hasOwn(battleLabels(),role))return;
  if(typeof showProperty==='function')showProperty('content');
  const section=$('#inspector .battle-sources');
  if(section)section.open=true;
  if(typeof selectBattleRole==='function')selectBattleRole(role);
  const field=$('#inspector [data-battle-role="'+role+'"] select');
  field?.scrollIntoView?.({block:'center'});field?.focus?.({preventScroll:true});
}
function locateBattle(code){
  const [role,id]=code.split('|');
  if(!Object.hasOwn(battleLabels(),role)||!battleConfig(byId(p.nodes,id)))return;
  locate(id);
  focusBattleVideo(role);
}
function battleImport(role=''){
  const node=current(),config=battleConfig(node);
  if(!config||role&&!Object.hasOwn(battleLabels(),role))return;
  pickAssets(node.id,'',!role,{node,config,role});
}
// Never infer from the order returned by the OS file picker. Both Chinese
// role names and English role IDs are supported. Ambiguity leaves a slot
// empty; a deliberate per-role import always replaces just that slot.
function battleAssignments(config,assets,role){
  if(role)return [[role,assets[0].id]];
  const assignments=[];
  for(const [key,label] of Object.entries(battleLabels())){
    if(config.clips?.[key])continue;
    const matches=assets.filter(a=>{
      const stem=a.name.replace(/\.[^.]+$/,'').trim().toLowerCase();
      return stem===label||stem===key;
    });
    if(matches.length===1)assignments.push([key,matches[0].id]);
  }
  return assignments;
}
function roleSummary(refs){
  const affected=refs.filter(r=>r.clipRole);
  if(!affected.length)return '';
  const names=affected.slice(0,5).map(r=>r.node.title+' · '+battleLabels()[r.clipRole]+(r.savedBattle?'（已保留）':''));
  return '\n关联 '+affected.length+' 个战斗动作，包含 '+names.join('、')+(affected.length>5?' 等。':'。');
}
function eachMediaReference(visit){
  for(const node of p.nodes){
    C.mediaIds(node).forEach((id,index)=>visit(id,{node,index}));
    for(const key of ['combat','savedBattle']){
      const clips=node[key]?.clips;
      if(!clips)continue;
      for(const clipRole of Object.keys(battleLabels())){
        if(clips[clipRole])visit(clips[clipRole],{node,clipRole,savedBattle:key==='savedBattle'});
      }
    }
    for(const track of Object.keys(laneNames)){
      const lane=node.tracks?.[track];
      if(lane?.segments?.length)lane.segments.forEach((s,segmentIndex)=>visit(s.asset,{node,track,segmentIndex}));
      else if(lane?.asset)visit(lane.asset,{node,track});
    }
  }
}
function clipReferences(id){
  const references=[];
  eachMediaReference((assetId,reference)=>{if(id===assetId)references.push(reference)});
  return references;
}
function pickAssets(bind='',replace='',append=false,battle=null){
  mediaBind=bind;replaceMedia=replace;appendSequence=append;battlePicker=battle;
  const input=$('#pickMedia');
  input.multiple=!replace&&(!bind||append);input.value='';input.click();
}
// Keep binary payloads in IndexedDB. Only the two portable formats need
// Base64. Old v1 data URLs and small new files remain unchanged.
const binaryCutover=8*1024*1024;
const mediaSuffixes=Object.freeze({
  jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',
  tif:'image/tiff',tiff:'image/tiff',avif:'image/avif',heic:'image/heic',heif:'image/heif',svg:'image/svg+xml',
  mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',ogv:'video/ogg',mkv:'video/x-matroska',
  avi:'video/x-msvideo',mpg:'video/mpeg',mpeg:'video/mpeg',m2ts:'video/mp2t',
  mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',aac:'audio/aac',flac:'audio/flac',ogg:'audio/ogg',
  opus:'audio/ogg',oga:'audio/ogg',aif:'audio/aiff',aiff:'audio/aiff',caf:'audio/x-caf'
});
function guessMedia(f){
  const mime=(f.type||'').split(';')[0].trim().toLowerCase();
  if(/^(image|video|audio)\/[a-z0-9.+-]+$/.test(mime))return mime;
  if(mime&&!['application/octet-stream','application/ogg','application/mp4','binary/octet-stream'].includes(mime))return '';
  const ext=/\.([a-z0-9]+)$/i.exec(f.name)?.[1].toLowerCase();
  return Object.hasOwn(mediaSuffixes,ext)?mediaSuffixes[ext]:'';
}
function readSmall(f,mime){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>{
      const result=reader.result,comma=typeof result==='string'?result.indexOf(','):-1;
      if(comma<0||comma===result.length-1)return reject(Error('文件为空或未读完整'));
      resolve('data:'+mime+';base64,'+result.slice(comma+1));
    };
    reader.onerror=reader.onabort=()=>reject(Error('未能读取，请先将文件保存到本机再试'));
    reader.readAsDataURL(f);
  });
}
function compatibilityHint(type){
  return ({image:'可试 JPEG 或 PNG',video:'可试 MP4（H.264 视频和 AAC 音频）',audio:'可试 MP3 或 WAV'})[type];
}
let importingMedia=false;
async function receiveMedia(files){
  if(!files.length||importingMedia)return;
  importingMedia=true;
  const project=p,bind=mediaBind,replace=replaceMedia,append=appendSequence,battle=battlePicker,accepted=[],errors=[];
  battlePicker=null;
  const durations=new Map();
  // When a dialog is open, show progress inside it (native modal dialogs
  // cover ordinary toasts). Cancellation discards the whole pending batch.
  let meter;
  try{
    if(typeof document.getElementById==='function'&&(files.length>1||files[0].size>=binaryCutover)){
      modal('导入素材','<p id="import-state" role="status"></p><p class="hint">正在本机检查文件。关闭窗口可取消本批导入，原项目保持不变。</p>',490);
      meter=$('#import-state');
    }
    const cancelled=()=>project!==p||meter&&(!meter.isConnected||!$('#modal').open);
    for(const [i,f] of files.entries()){
      if(cancelled())return;
      if(meter)meter.textContent=(i+1)+' / '+files.length+'　'+f.name+'　'+mib(f.size);
      const mime=guessMedia(f),type=mime.split('/')[0];
      if(!mime){errors.push(f.name+' · 格式未知，请选择图片、视频或音频。工程文件请用「导入项目 JSON」。');continue}
      if(battle&&type!=='video'){errors.push(f.name+' · 战斗动作仅可绑定视频');continue}
      if(replace&&type!=='video'&&clipReferences(replace).some(r=>r.clipRole)){
        errors.push(f.name+' · 已绑定战斗动作，请替换为视频，或先清空动作绑定。');continue;
      }
      if(f.size===0){errors.push(f.name+' · 空文件，请检查原件');continue}
      const a={id:M.id(),name:f.name,type};
      try{
        if(f.size>=binaryCutover){
          // slice preserves opaque bytes without retaining a file path or
          // creating a second, full-size JavaScript string.
          a.data=f.slice(0,f.size,mime);
          a.localVersion=M.id();
          if(!C.localMedia(a)||a.data.size!==f.size)throw Error('文件未读完整，请确认原件可用');
        }else a.data=await readSmall(f,mime);
        const reason={};
        if(!await decodeMedia(a,durations,reason))
          throw Error((reason.timeout?'等待首帧超时':'无法读取或解码')+'，'+compatibilityHint(type));
        if(durations.has(a.id))a.duration=durations.get(a.id);
        accepted.push(a);
      }catch(err){errors.push(f.name+' · '+(err.message||'读取失败'))}
      finally{releaseURL(a.id)}
    }
    if(cancelled())return;
    if(meter)closeModal();
    if(accepted.length){
      const node=bind&&byId(p.nodes,bind),asset=replace&&byId(p.assets,replace);
      if(bind&&!acceptsClips(node)||replace&&!asset)return toast('原目标已不可用，导入已取消');
      if(battle&&(node!==battle.node||battleConfig(node)!==battle.config))return toast('战斗节点已变化，导入已取消');
      const assignments=battle?battleAssignments(battle.config,accepted,battle.role):[];
      const refs=asset?clipReferences(asset.id):[];
      const affected=roleSummary(refs);
      if(affected){
        if(accepted[0].type!=='video')return alert('动作仍在使用此素材，只可替换为视频。'+affected);
        if(!confirm('替换素材「'+asset.name+'」会同步更新所有引用并重置关联动作的入点和出点。'+affected+'\n确认替换吗？'))return;
      }
      if(asset&&accepted[0].type!==asset.type&&clipReferences(asset.id).length&&
         !confirm('新素材类型不同，可能使热区或分轨失效。仍要替换并保留所有引用吗？'))return;
      commit(()=>{
        if(asset){
          for(const ref of refs)if(ref.clipRole)writeBattleCut(ref.savedBattle?ref.node.savedBattle:ref.node.combat,ref.clipRole,null);
          releaseURL(asset.id);
          delete asset.duration;delete asset.vad;delete asset.localVersion;
          Object.assign(asset,accepted[0],{id:replace});
        }else p.assets.push(...accepted);
        if(battle)for(const [role,id] of assignments)writeBattleVideo(battle.config,role,id);
        else if(node)putClips(node,accepted.map(a=>a.id),append);
      },!!replace||!!bind&&(!battle||!!assignments.length));
      if(!bind){studioMedia.stop();mediaLibrary('all')}
      if(battle){
        toast('已导入 '+accepted.length+' 个视频，绑定 '+assignments.length+' 个动作。'+
          (assignments.length<accepted.length?'其余请在动作下拉框中选择。':''));
      }else toast('已'+(replace?'替换':append?'追加':'导入')+' '+accepted.length+' 份本地素材');
      if(accepted.some(a=>a.localVersion)&&typeof pendingSave!=='undefined'){
        if(!await pendingSave&&project===p)alert('素材已进入当前工作区，但本机保存失败。请先导出项目 JSON，检查可用空间后重试。');
      }
    }
    if(errors.length)alert('未导入 '+errors.length+' 份素材\n'+errors.join('\n'));
  }finally{importingMedia=false}
}
function mib(size){return (size/1048576).toFixed(2)+' MiB'}
function mediaSize(a){
  const d=a.data;
  if(typeof d!=='string')return d.size;
  return Math.max(0,Math.floor((d.length-d.indexOf(',')-1)*.75)-(d.endsWith('==')?2:d.endsWith('=')?1:0));
}
function formattedSize(a){return mib(mediaSize(a))}
function sizeHint(){
  const bytes=p.assets.reduce((s,a)=>s+mediaSize(a),0);
  return '共 '+p.assets.length+' 份素材，原始大小 '+mib(bytes)+'。导出内嵌素材约 '+mib(bytes*4/3)+'，另加剧情与播放器。';
}
// A single modal is reused for the grid, a preview, a rename form, etc.
// Keep view state only for direct switches in the same project. Dispose on
// replacement as well as close, so an audio preview or stale observer cannot
// keep running behind another view. The canvas owns the one decoder queue.
const studioMedia=(()=>{
  let active=null;
  function stop(){active?.release()}
  function state(){
    const previous=active;
    const carry=previous?.state&&previous.owner===p&&previous.panel.open&&previous.root.isConnected;
    stop();
    return carry?previous.state:{query:'',usage:'all',scroll:0,kind:mediaKind};
  }
  function mount(panel,root,state,cleanup){
    if(!root||!panel?.addEventListener)return;
    stop();
    let watching=null,ended=false;
    const owner=p;
    function release(){
      if(ended)return;
      ended=true;
      if(active?.root===root)active=null;
      watching?.disconnect();
      panel.removeEventListener('close',gone);
      cleanup();
    }
    function gone(){
      if(!panel.open||!root.isConnected||owner!==p)release();
    }
    active={owner,panel,root,state,release};
    panel.addEventListener('close',gone);
    if(typeof MutationObserver==='function'){
      watching=new MutationObserver(gone);
      watching.observe(panel,{childList:true});
    }
  }
  return {state,stop,mount};
})();

const studioMediaKinds={all:'全部',...mediaTypes};
const studioUsages={all:'全部用途',here:'当前节点',used:'已引用',unused:'未使用'};
const mediaSearchText=s=>String(s||'').normalize('NFKC').toLowerCase().trim();
function mediaIndex(node){
  const entries=p.assets.map(asset=>({asset,count:0,here:false,terms:new Set([asset.name,mediaTypes[asset.type]])}));
  const byAsset=new Map(entries.map(entry=>[entry.asset.id,entry]));
  const roles=battleLabels();
  eachMediaReference((id,ref)=>{
    const found=byAsset.get(id);
    if(!found)return;
    found.count++;
    if(node===ref.node)found.here=true;
    found.terms.add(ref.node.title);
    if(ref.clipRole)found.terms.add(roles[ref.clipRole]);
    if(ref.track)found.terms.add(laneNames[ref.track]);
  });
  return entries.map(({asset,count,here,terms})=>({
    asset,count,here,search:mediaSearchText([...terms].join(' '))
  }));
}
function mediaMatches(item,terms,usage){
  if(usage==='here'&&!item.here||usage==='used'&&!item.count||usage==='unused'&&item.count)return false;
  return terms.every(word=>item.search.includes(word));
}
function assetFormat(a){
  const mime=typeof a.data==='string'?a.data.slice(5,a.data.indexOf(';')):a.data?.type;
  const sub=(mime||'').split('/')[1]||'';
  return ({'svg+xml':'SVG',jpeg:'JPG',quicktime:'MOV',mpeg:a.type==='audio'?'MP3':'MPEG','x-wav':'WAV'})[sub]||
    (/^[a-z0-9.-]{1,12}$/i.test(sub)?sub.toUpperCase():'');
}
function studioDuration(a){
  if(!Number.isFinite(a.duration)||a.duration<0)return '';
  if(a.duration<60)return Number(a.duration.toFixed(2))+' 秒';
  const seconds=Math.floor(a.duration);
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
function studioBindActions(a,node){
  if(!acceptsClips(node))return '';
  const already=node.asset===a.id;
  const first=already?'当前首段':node.asset?'替换首段':'绑定节点';
  return btn('bind',already?'check':'',first,'绑定为当前节点的第一段',a.id,already?'ls-current':'ls-bind')+
    (node.asset?btn('appendMedia','plus','追加','追加到当前节点末尾',a.id,'ls-append'):'');
}
function studioRouting(a,node){
  if(!acceptsClips(node))return '';
  if(a.type==='audio')return '<div class="seq-assign">'+Object.entries(laneNames).map(([kind,name])=>
    btn('bindTrack','',name,'绑定到当前节点的'+name+'首段，'+(node.tracks?.[kind]?.layout==='timeline'?'保留首段裁剪和位置':'替换时重置首段裁剪'),
      kind+'|'+a.id,'lane-bind'+(node.tracks?.[kind]?.asset===a.id?' ls-assigned':''))).join('')+'</div>';
  const config=battleConfig(node);
  if(!config||!isActionVideo(a))return '';
  const roles=Object.entries(battleLabels()),used=roles.filter(([k])=>config.clips?.[k]===a.id).map(([,label])=>label);
  return `<div class="battle-video-bind">
    <select data-battle-video="${h(a.id)}" aria-label="将 ${h(a.name)} 分配给当前节点的战斗动作">${options(roles.map(([k,label])=>
      [k,label+(config.clips?.[k]===a.id?' · 正在使用':config.clips?.[k]?' · 替换':'')]),'',node.combat?'指定战斗动作…':'指定保留的战斗动作…')}</select>
    ${used.length?'<small>已绑定 · '+used.map(h).join('、')+'</small>':''}
  </div>`;
}
function mediaAssetCard(item,node){
  const {asset:a,count,here}=item,format=assetFormat(a),stamp=studioDuration(a);
  const art=a.type==='audio'?icon('sound',38):
    `<img alt="" decoding="async" hidden><span class="ls-placeholder">${icon(a.type==='video'?'film':'image',26)}</span>`;
  return `<div class="asset ls-card" data-media-id="${h(a.id)}" data-media-kind="${a.type}">
    <button type="button" class="thumb" data-do="viewMedia" data-id="${h(a.id)}" aria-label="预览 ${h(a.name)}" title="预览 ${h(a.name)}">
      ${art}
      <span class="ls-kind">${mediaTypes[a.type]}${format?' · '+h(format):''}</span>
      ${stamp?'<span class="ls-runtime">'+stamp+'</span>':''}
      <span class="ls-open">${icon(a.type==='image'?'fit':'play',15)}预览</span>
    </button>
    <div class="ls-info">
      <div class="row"><b class="truncate" title="${h(a.name)}">${h(a.name)}</b>
        ${btn('renameAsset','edit','','重命名',a.id,'tiny')}</div>
      <div class="ls-meta"><small>${formattedSize(a)} · ${count} 个引用</small>${here?'<span>当前节点</span>':''}</div>
      <div class="row seq-library-actions">${studioBindActions(a,node)}
        <span class="spacer"></span>
        ${btn('replaceAsset','upload','','替换素材并更新所有引用',a.id,'tiny')}
        ${btn('delAsset','trash','','删除素材',a.id,'tiny ls-delete')}
      </div>
      ${studioRouting(a,node)}
    </div></div>`;
}

// The thumbnail queue is shared with the canvas. Its observer is rooted at
// #surface, so the library must perform its own visibility test in this grid.
function observeMediaGrid(grid,rows){
  let disposed=false,watcher=null;
  const cells=new Map(rows.filter(r=>r.cell&&r.item.asset.type!=='audio').map(r=>[r.cell,r]));
  const posters=typeof canvasPosters!=='undefined'?canvasPosters:null;
  const requested=new Set();
  function detach(cell){
    if(requested.delete(cell))posters?.detach(cell);
  }
  function reveal(cell){
    const row=cells.get(cell);
    if(disposed||!row||row.card.hidden||!cell.isConnected)return;
    const a=row.item.asset;
    if(a.type==='video'){
      if(requested.has(cell))return;
      if(!posters?.requestVisible){cell.classList.add('no-frame');return}
      requested.add(cell);posters.requestVisible(cell,a);
    }else{
      const img=cell.querySelector('img');if(!img||img.hasAttribute('src'))return;
      img.onload=()=>{if(!disposed){img.hidden=false;cell.classList.add('has-frame')}};
      img.onerror=()=>{if(!disposed)cell.classList.add('no-frame')};
      img.src=assetURL(a);
    }
  }
  if(typeof IntersectionObserver==='function'){
    watcher=new IntersectionObserver(entries=>{
      if(disposed)return;
      for(const e of entries){
        if(e.isIntersecting)reveal(e.target);
        else detach(e.target);
      }
    },{root:grid,rootMargin:'72px 0px'});
  }
  function include(cell,yes){
    if(!cells.has(cell)||disposed)return;
    if(yes){
      if(watcher)watcher.observe(cell);else reveal(cell);
    }else{
      watcher?.unobserve(cell);detach(cell);
    }
  }
  function close(){
    if(disposed)return;
    disposed=true;watcher?.disconnect();
    for(const [cell] of cells){
      detach(cell);
      const img=cell.querySelector('img');
      if(img)img.onload=img.onerror=null;
    }
    cells.clear();
  }
  return {include,close};
}
function bindBattlePickers(panel,node,after){
  if(!battleConfig(node))return;
  for(const select of panel.querySelectorAll?.('[data-battle-video]')||[])select.onchange=()=>{
    const role=select.value;select.value='';
    if(!role||current()!==node)return;
    const y=panel.scrollTop;
    if(bindBattleVideo(node,role,select.dataset.battleVideo)){
      after();panel.scrollTop=y;
    }
  };
}
function mediaLibrary(kind=mediaKind,intent){
  if(!Object.hasOwn(studioMediaKinds,kind))kind='all';
  const state=studioMedia.state();
  if(intent==='unused'){state.query='';state.usage='unused';state.scroll=0}
  if(state.kind!==kind)state.scroll=0;
  mediaKind=state.kind=kind;
  const node=current(),items=mediaIndex(node);
  const totals={all:items.length,video:0,image:0,audio:0};
  for(const {asset} of items)totals[asset.type]++;
  const visible=items.filter(i=>kind==='all'||i.asset.type===kind);
  const types=Object.entries(studioMediaKinds).map(([k,v])=>btn('mediaTab','',v+' '+totals[k],v,k,k===kind?'active':'')).join('');
  modal('素材库',`<section class="ls-media ls-studio">
    <div class="ls-command">
      <div class="tabs ls-tabs" aria-label="素材类型">${types}</div>
      <label class="ls-search">${icon('search',16)}<input type="search" autocomplete="off" maxlength="160" spellcheck="false" placeholder="搜索素材或节点" aria-label="搜索素材或引用节点" value="${h(state.query)}"></label>
      <select class="ls-usage" aria-label="筛选素材用途">${Object.entries(studioUsages).map(([id,label])=>
        `<option value="${id}" ${id===state.usage?'selected':''}>${label}</option>`).join('')}</select>
      ${btn('importMedia','upload','导入素材',undefined,'','primary')}
    </div>
    <div class="ls-summary">
      ${acceptsClips(node)?`<span class="ls-node">${icon('target',15)}当前节点 <b class="truncate" title="${h(node.title)}">${h(node.title||'未命名节点')}</b></span>`:
        '<small>选择可播放的节点后即可绑定素材。</small>'}
      <small class="ls-result" role="status"></small>
    </div>
    <div class="asset-grid ls-grid">
      ${visible.map(i=>mediaAssetCard(i,node)).join('')}
      <div class="ls-empty" ${visible.length?'hidden':''}>
        ${icon('image',28)}<b>${items.length?'没有符合条件的素材':'素材库为空'}</b>
        <p>${items.length?'换个关键词，或查看全部素材。':'点击右上角「导入素材」选择本机图片、视频或音频。'}</p>
        ${items.length?'<button class="ls-reset" type="button">查看全部</button>':''}
      </div>
    </div>
    <details class="import-tips"><summary>本机素材 · ${mib(items.reduce((n,i)=>n+mediaSize(i.asset),0))}　导入与空间说明</summary>
      <p>图片、视频和音频均保存在本机。单文件没有固定大小上限，可导入的格式和大小取决于系统解码、内存及可用空间。</p>
      <p>视频可试 H.264 / AAC 的 MP4，音频可试 MP3、WAV，图片可试 JPEG、PNG。长片可先绑定较小的样片，再换成原件。请重新核对热区、裁剪与人声。</p>
      <p>${sizeHint()} 清理本地数据前请导出工程 JSON。</p>
    </details></section>`,1040);
  const panel=$('#modal'),root=panel?.querySelector?.('.ls-media');
  bindBattlePickers(panel,node,()=>mediaLibrary(kind));
  if(!root)return;
  const grid=root.querySelector('.ls-grid'),search=root.querySelector('.ls-search input');
  const usage=root.querySelector('.ls-usage'),status=root.querySelector('.ls-result');
  const empty=root.querySelector('.ls-empty');
  const rows=Array.from(grid.querySelectorAll('[data-media-id]'),(card,i)=>({
    item:visible[i],card,cell:card.querySelector('.thumb')
  }));
  const observer=observeMediaGrid(grid,rows);
  function filter(reset=true){
    state.query=search.value;state.usage=usage.value;
    const words=mediaSearchText(state.query).split(/\s+/).filter(Boolean);
    let count=0;
    for(const r of rows){
      const show=mediaMatches(r.item,words,state.usage);
      if(show)count++;
      if(show===r.visible)continue;
      r.visible=show;r.card.hidden=!show;observer.include(r.cell,show);
    }
    empty.hidden=count!==0;
    status.textContent='显示 '+count+' / '+items.length+' 份';
    if(reset)grid.scrollTop=0;
  }
  search.oninput=()=>filter();
  usage.onchange=()=>filter();
  const reset=root.querySelector('.ls-reset');
  if(reset)reset.onclick=()=>{state.query='';state.usage='all';state.scroll=0;mediaLibrary('all')};
  search.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();if(!e.isComposing)rows.find(r=>r.visible)?.cell?.focus()}
    if(e.key==='Escape'&&search.value){e.preventDefault();e.stopPropagation();search.value='';filter()}
  };
  filter(false);grid.scrollTop=state.scroll;
  studioMedia.mount(panel,root,state,()=>{state.scroll=grid.scrollTop;observer.close()});
}
function viewMedia(id){
  const a=byId(p.assets,id);if(!a)return;
  const state=studioMedia.state(),src=assetURL(a),refs=clipReferences(id);
  const node=typeof current==='function'?current():null;
  const links=refs.map(({node,index,track,segmentIndex,clipRole,savedBattle})=>clipRole?
      btn('locateBattle','target',node.title+' · '+battleLabels()[clipRole]+(savedBattle?'（已保留）':''),undefined,clipRole+'|'+node.id):track?
      btn('locateTrack','target',node.title+' · '+laneNames[track]+(segmentIndex!==undefined?' · 第 '+(segmentIndex+1)+' 段':''),undefined,track+'|'+node.id+(segmentIndex!==undefined?'|'+segmentIndex:'')):
      btn('locate','target',node.title+' · 第 '+(index+1)+' 段',undefined,node.id)).join('');
  const preview=a.type==='image'?`<img alt="${h(a.name)}" src="${h(src)}">`:
    `<${a.type} controls preload="metadata" playsinline src="${h(src)}"></${a.type}>`;
  modal(a.name,`<section class="ls-studio ls-preview">
    <div class="media-preview">${a.type==='audio'?icon('sound',44):''}${preview}</div>
    <div class="ls-summary"><b>${mediaTypes[a.type]} · ${h(assetFormat(a))}　${studioDuration(a)}</b>
      <small>${formattedSize(a)} · ${refs.length} 个引用</small></div>
    ${acceptsClips(node)?`<section class="ls-destination">
      <div class="row"><span class="ls-node">${icon('target',15)}<b class="truncate">${h(node.title||'未命名节点')}</b></span>
        <span class="spacer"></span>${studioBindActions(a,node)}</div>${studioRouting(a,node)}</section>`:''}
    <div class="ls-links"><strong>引用位置</strong><div class="row wrap">${links||'<small>此素材尚未被引用。</small>'}</div></div>
    <footer>${btn('media','left','返回素材库')}${btn('renameAsset','edit','重命名',undefined,a.id)}
      ${btn('replaceAsset','upload','替换文件',undefined,a.id)}${btn('delAsset','trash','删除',undefined,a.id,'ls-delete')}</footer>
    </section>`,860);
  const panel=$('#modal'),root=panel?.querySelector?.('.ls-preview');
  bindBattlePickers(panel,node,()=>viewMedia(id));
  if(!root)return;
  const media=root.querySelector('video,audio');
  studioMedia.mount(panel,root,state,()=>{
    if(!media)return;
    media.pause();media.removeAttribute('src');media.load();
  });
}
function useCount(id){
  return p.nodes.filter(n=>n.scene===id||n.character===id||[...n.effects,...n.exits.flatMap(e=>[...e.conditions,...e.effects])].some(r=>r.ref===id));
}
function library(kind=libKind){
  libKind=kind;
  const entries=p.defs.filter(d=>d.kind===kind);
  modal('设定库',`<div class="tabs wrap">${Object.entries(M.kinds).map(([k,v])=>btn('libraryTab','',v,v,k,k===kind?'active':'')).join('')}<span class="spacer"></span>${btn('editDef','plus','新建'+M.kinds[kind],undefined,'','primary')}</div>
    <p class="hint">角色、场景用于标记内容。道具、线索和变量记录是或否，数值可累加或比较。</p>
    ${entries.map(d=>`<section class="entry"><div class="row"><b class="truncate">${h(d.name)}</b><small>${d.initial===null?'':'初始值 · '+(kind==='stat'?h(d.initial):d.initial?'是':'否')}</small><span class="spacer"></span>
     ${btn('editDef','edit','编辑',undefined,d.id)}${btn('delDef','trash','','删除设定',d.id,'tiny')}</div>
     <p>${h(d.description)}</p><div class="row wrap">${useCount(d.id).map(n=>btn('locate','target',n.title,undefined,n.id,'text-btn')).join('')}</div></section>`).join('')||'<p class="empty-msg">还没有'+M.kinds[kind]+'。点击右上角新建。</p>'}`,735);
}
function editDef(id){
  const src=byId(p.defs,id),kind=src?.kind||libKind;
  const d=src||{id:M.id(),name:'',kind,description:'',initial:['scene','character'].includes(kind)?null:kind==='stat'?0:false};
  const initial=['scene','character'].includes(kind)?'':row('初始值',kind==='stat'?
      '<input type="number" step="any" name="initial" required value="'+h(d.initial)+'">':
      '<select name="initial">'+options([[true,'是'],[false,'否']],d.initial)+'</select>');
  modal((src?'编辑':'新建')+M.kinds[kind],row('名称',`<input name="title" required autofocus maxlength="100" value="${h(d.name)}">`)+initial+
    row('说明',`<textarea name="desc" rows="4">${h(d.description)}</textarea>`),440,form=>{
      const title=form.get('title').trim();if(!title)return toast('请填写名称');
      commit(()=>{
        d.name=title;d.description=form.get('desc');
        if(form.has('initial'))d.initial=kind==='stat'?Number(form.get('initial')):form.get('initial')==='true';
        if(!src)p.defs.push(d);
      });library(kind);
    });
}
function eraseLibrary(id,definition){
  const refs=definition?[]:clipReferences(id);
  const count=definition?useCount(id).length:refs.length;
  if(!confirm('确认删除这项'+(definition?'设定':'素材')+'？'+(count?'将保留 '+count+' 处失效引用，可在项目检查中定位修复。':'')+roleSummary(refs)))return;
  const key=definition?'defs':'assets';
  commit(()=>p[key]=p[key].filter(d=>d.id!==id));
  if(definition)library();else{clearURLs();draw();inspect();mediaLibrary()}
}
function downloadBlob(name,content,type){
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([content],{type}));
  link.href=url;link.download=name.replace(/[\\/:*?"<>|]/g,'_');
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
// Use a random non-Base64 placeholder per binary payload, serialize only
// metadata, then splice encoded Blob parts into the v1 data URLs. Three-byte
// alignment prevents '=' padding inside the concatenated Base64 stream.
async function portableBytes(project,render,type,progress=()=>true){
  const files=[];
  const assets=project.assets.map(asset=>{
    if(typeof asset.data==='string')return asset;
    if(!C.localMedia(asset))throw Error('素材无效 · '+asset.name);
    const {data,localVersion,...rest}=asset;
    const marker='__yingzhi_'+M.id()+'__';
    files.push({marker,data});
    return {...rest,data:marker};
  });
  const skeleton=render({...project,assets}),parts=[];
  const total=files.reduce((n,f)=>n+f.data.size,0);
  let offset=0,written=0;
  const block=3*256*1024;
  for(const {marker,data} of files){
    const match=skeleton.indexOf(marker,offset);
    if(match<0||match!==skeleton.lastIndexOf(marker)||match!==skeleton.indexOf(marker))throw Error('素材索引冲突，请重试');
    parts.push(skeleton.slice(offset,match),'data:'+data.type+';base64,');
    offset=match+marker.length;
    for(let from=0;from<data.size;from+=block){
      if(!progress(written,total))return null;
      const bytes=new Uint8Array(await data.slice(from,from+block).arrayBuffer());
      if(bytes.byteLength!==Math.min(block,data.size-from))throw Error('素材读取不完整');
      let b64;
      if(bytes.toBase64)b64=bytes.toBase64();
      else{
        const chars=[];
        for(let j=0;j<bytes.length;j+=16384)chars.push(String.fromCharCode(...bytes.subarray(j,j+16384)));
        b64=btoa(chars.join(''));
      }
      parts.push(new Blob([b64]));
      written+=bytes.length;
    }
  }
  if(!progress(written,total))return null;
  parts.push(skeleton.slice(offset));
  return new Blob(parts,{type});
}
function exportFile(ext,type,render){
  const project=p,name=project.title+ext;
  if(!project.assets.some(a=>typeof a.data!=='string')){
    downloadBlob(name,render(project),type);
    if(ext==='.html')closeModal();
    return;
  }
  modal('打包本地素材','<p id="pack-progress" role="status">正在准备文件…</p><p class="hint">逐块嵌入本地素材，关闭窗口可取消。完成后请确认文件已保存。</p>',440);
  const meter=$('#pack-progress');
  const active=()=>meter.isConnected&&$('#modal').open&&p===project;
  return portableBytes(project,render,type,(done,total)=>{
    if(!active())return false;
    meter.textContent='已打包 '+mib(done)+' / '+mib(total);
    return true;
  }).then(file=>{
    if(!file||!active())return;
    downloadBlob(name,file,type);
    closeModal();
  }).catch(err=>{
    if(!active())return;
    closeModal();
    alert('打包失败，当前项目仍保留在工作台。请检查磁盘空间、原件及内存，或换用较小的素材。\n'+err.message);
  });
}
function exportJSON(){return exportFile('.json','application/json',project=>JSON.stringify(project,null,2))}
function exportMenu(){
  const used=new Set();
  eachMediaReference(id=>used.add(id));
  const unused=p.assets.filter(a=>!used.has(a.id)).length;
  const option=(action,ic,title,copy,format)=>`<button type="button" data-do="${action}">
    <span class="ls-format">${icon(ic,23)}<b>${format}</b></span>
    <span class="grow"><strong>${title}</strong><span class="ls-caption">${copy}</span></span>${icon('arrow',19)}
  </button>`;
  modal('导出项目',`<section class="ls-studio ls-export">
    <div class="ls-manifest"><strong>${h(p.title||'未命名项目')}</strong>
      <small>${p.chapters.length} 章　${p.nodes.length} 个节点　${p.nodes.filter(n=>n.type==='ending').length} 个结局</small>
    </div>
    <div class="option-list">
      ${option('offline','play','离线播放包 · HTML','自动检查后生成单文件。包含严格播放器、分支、字幕、按键和动作视频，给观众离线观看。','HTML')}
      ${option('json','download','可编辑项目 · JSON','保留章节、画布坐标、逻辑、设定和素材，可导入洗小土互动影游继续创作。不含走查记录。','JSON')}
    </div>
    <div class="ls-space">
      <b>${icon('stack',16)}两种格式均包含全部素材</b>
      <p>${sizeHint()} 请为打包及重开预留内存和磁盘空间。</p>
      ${unused?`<button type="button" data-show-unused>${icon('warn',15)}有 ${unused} 份未使用素材也会被打包 · 查看${icon('right',14)}</button>`:''}
    </div>
    <p class="ls-note">播放设备须允许本地 HTML 脚本运行，并能解码所用素材。手机文件预览可能受限，交付前请在目标设备试播。</p>
  </section>`,660);
  const unusedButton=$('#modal')?.querySelector?.('[data-show-unused]');
  if(unusedButton)unusedButton.onclick=()=>mediaLibrary('all','unused');
}
async function importProject(f){
  if(!f)return;
  try{
    const data=M.check(JSON.parse(await f.text()));
    for(const asset of data.assets){
      if(mediaSize(asset)<binaryCutover)continue;
      const parts=[],body=asset.data.slice(asset.data.indexOf(',')+1),mime=asset.data.slice(5,asset.data.indexOf(';'));
      for(let i=0;i<body.length;i+=1048576)
        parts.push(blobOf('data:'+mime+';base64,'+body.slice(i,i+1048576)));
      asset.data=new Blob(parts,{type:mime});asset.localVersion=M.id();
    }
    M.check(data);
    if(await switchRecord({p:data},true))toast('项目已作为独立副本导入');
  }catch(e){alert('未能导入项目\n'+e.message)}
}
function localRows(records,backup=false){
  return records.map((r,i)=>{
    const project=r.p,here=!backup&&project.id===p.id;
    const stamp=new Date(r.stamp).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    return `<div class="entry row ls-record${here?' ls-now':''}" data-record="${i}">
      <span class="ls-cover">${icon('film',21)}<img alt="" hidden decoding="async"></span>
      <div class="grow">
        <b class="truncate" title="${h(project.title)}">${h(project.title||'未命名项目')}</b>
        <p>${project.chapters.length} 章 · ${project.nodes.length} 个节点 · ${project.assets.length} 份素材</p>
      </div>
      <time>${stamp}</time>
      <div class="ls-record-actions">
        ${backup?btn('restore','undo','恢复为副本',undefined,r.bid)+btn('delBackup','trash','','删除备份',r.bid,'tiny ls-delete'):
          here?'<small>'+icon('check',15)+'当前项目</small>':
          btn('openProject','folder','打开',undefined,project.id)+btn('deleteProject','trash','','删除项目',project.id,'tiny ls-delete')}
      </div>
    </div>`;
  }).join('');
}
// Different projects can reuse the same internal asset IDs. Project stills
// therefore use dedicated short-lived URLs, separate from the active film.
function localListView(records){
  const panel=$('#modal'),root=panel?.querySelector?.('.ls-projects');
  if(!root)return;
  const list=root.querySelector('.ls-records');
  const rows=Array.from(list.querySelectorAll('[data-record]'));
  const pending=new Map(),owned=new Set();
  for(const row of rows){
    const project=records[Number(row.dataset.record)].p;
    const first=byId(project.nodes,project.start)?.asset;
    const a=project.assets.find(a=>a.id===first&&a.type==='image')||project.assets.find(a=>a.type==='image');
    if(a)pending.set(row,a);
  }
  function reveal(row){
    const source=pending.get(row);
    if(!source||!row.isConnected)return;
    pending.delete(row);
    const img=row.querySelector('img');
    try{
      const url=URL.createObjectURL(blobOf(source.data));
      owned.add(url);
      img.onload=()=>{if(owned.has(url))img.hidden=false};
      img.src=url;
    }catch{ /* Keep the film icon if a saved cover is unreadable. */ }
  }
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    for(const e of entries)if(e.isIntersecting)reveal(e.target);
  },{root:list,rootMargin:'70px 0px'}):null;
  for(const row of [...pending.keys()])if(observer)observer.observe(row);else reveal(row);
  const input=root.querySelector('.ls-search input');
  if(input){
    const names=records.map(r=>mediaSearchText(r.p.title));
    input.oninput=()=>{
      const value=mediaSearchText(input.value);
      let visible=0;
      for(const row of rows){
        row.hidden=!names[Number(row.dataset.record)].includes(value);
        if(!row.hidden)visible++;
      }
      root.querySelector('.ls-no-match').hidden=visible>0;
    };
    input.onkeydown=e=>{
      if(e.key==='Enter')e.preventDefault();
      if(e.key==='Escape'&&input.value){e.preventDefault();e.stopPropagation();input.value='';input.oninput()}
    };
  }
  studioMedia.mount(panel,root,null,()=>{
    observer?.disconnect();pending.clear();
    for(const url of owned)URL.revokeObjectURL(url);
    owned.clear();
  });
}
async function projects(){
  const project=p,flushed=await flushEdit();
  const records=dbReady?await Vault.list('projects'):[];
  if(p!==project)return;
  const examples=[['showcase','fork','最后一张票','文字分支 · 两个结局']];
  modal('本地项目',`<section class="ls-studio ls-projects">
    <div class="ls-command">
      ${records.length?`<label class="ls-search">${icon('search',16)}<input type="search" placeholder="搜索项目名" aria-label="搜索项目名" autocomplete="off"></label>`:''}
      <span class="spacer"></span>
      ${btn('import','upload','导入 JSON')}${btn('new','plus','新建项目',undefined,'','primary')}
    </div>
    ${!dbReady||flushed===false?`<div class="ls-unsaved">当前项目未确认保存到本地。建议先导出工程。${btn('json','download','导出 JSON')}</div>`:''}
    <div class="ls-subtitle"><strong>最近编辑</strong><small>${records.length} 个项目</small></div>
    <div class="ls-records">${localRows(records)||'<p class="empty-msg">本地库里还没有项目。可新建、导入或打开下方示例。</p>'}
      <p class="empty-msg ls-no-match" hidden>没有匹配的项目，请修改搜索词。</p>
    </div>
    <details class="ls-samples" ${records.length<=3?'open':''}><summary>文字示例 <small>打开为新副本</small></summary>
      <div>${examples.map(([action,ic,title,copy])=>
        `<button type="button" data-do="${action}">${icon(ic,17)}<span><b>${title}</b><small>${copy}</small></span></button>`).join('')}</div>
    </details>
    <p class="ls-note">项目保存在当前应用或浏览器，清理本地数据或更换设备前请先导出 JSON。</p>
  </section>`,790);
  localListView(records);
}
async function backups(){
  const project=p;
  const list=dbReady?(await Vault.list('backups')).filter(r=>r.p.id===project.id):[];
  if(p!==project)return;
  modal('备份与恢复',`<section class="ls-studio ls-projects">
    <div class="ls-command">
      <span class="ls-node">${icon('folder',16)}<b class="truncate">${h(p.title||'未命名项目')}</b></span>
      <span class="spacer"></span>${btn('json','download','下载项目 JSON')}${btn('backup','save','创建备份',undefined,'','primary')}
    </div>
    <div class="ls-subtitle"><strong>本地备份</strong><small>${list.length} 份</small></div>
    <div class="ls-records">${localRows(list,true)||'<p class="empty-msg">当前项目暂无本地备份</p>'}</div>
    <p class="ls-note">备份记录当时的工程与走查进度。恢复会新建副本，当前项目继续保留。清理本地数据前请下载 JSON。</p>
  </section>`,785);
  localListView(list);
}
async function checkProject(doExport=false,voiceFailures=[]){
  const project=p,issues=C.validate(project),durations=new Map();
  for(const assetId of voiceFailures){
    if(byId(project.assets,assetId)?.type==='audio')issues.push({level:'warning',code:'speech-unavailable',
      message:'未能检测人声。此素材播放时不会压低配乐，请在对白轨「波形裁剪与编排」复核。',assetId});
  }
  modal('项目检查','<p class="hint" id="scanning">正在检查连线、引用和素材解码…</p>',600);
  const tag=$('#scanning');
  for(const a of project.assets){
    if(!issues.some(i=>i.assetId===a.id&&i.level==='error'&&i.code!=='combat-cut')&&!await decodeMedia(a,durations))
      issues.push({assetId:a.id,level:'error',message:'浏览器未能解码此素材，请替换或删除'});
    if(p!==project||!tag.isConnected||!$('#modal').open)return;
  }
  if(durations.size&&C.validateDurations){
    // Prefer decoded media lengths to optional metadata supplied by a
    // project file. Keep diagnostics for clips we could not measure here.
    for(let i=issues.length-1;i>=0;i--){
      const item=issues[i];
      if(!['caption-duration','hotspot-duration','hotspot-start','hotspot-anchor-length','track-start','track-duration','combat-length','combat-cut','video-cut'].includes(item.code))continue;
      const n=byId(project.nodes,item.nodeId);
      if(!n)continue;
      const id=item.assetId||(item.track?C.trackSegments(n.tracks?.[item.track])[item.segmentIndex]?.asset:C.mediaIds(n)[item.clipIndex]);
      if(durations.has(id))issues.splice(i,1);
    }
    for(const result of C.validateDurations(project,durations)){
      if(result.clipRole&&!durations.has(result.assetId)&&issues.some(i=>i.code===result.code&&i.nodeId===result.nodeId&&i.clipRole===result.clipRole))continue;
      issues.push(result);
    }
  }
  const loc=i=>byId(p.nodes,i.nodeId)?.title||byId(p.assets,i.assetId)?.name||byId(p.defs,i.defId)?.name||byId(p.chapters,i.chapterId)?.title||p.title;
  const errors=issues.filter(i=>i.level==='error').length;
  if(doExport&&!issues.length)return deliver();
  modal('项目检查',`<div class="row check-summary">${icon(errors?'warn':'ok',22)}${errors} 个错误 · ${issues.length-errors} 个提醒<span class="spacer"></span>${btn('check','scan','重新检查')}</div>
    ${!issues.length?'<p class="entry">所有节点从起点结构可达，连线与引用有效，素材均通过当前浏览器解码检查。</p>':''}
    ${issues.map((i,index)=>`<button type="button" class="issue ${i.level}" data-issue="${index}">${icon('warn')}<div class="grow"><b>${h(loc(i))}${i.exitId?' · '+h(byId(byId(p.nodes,i.nodeId)?.exits||[],i.exitId)?.label):''}${Object.hasOwn(laneNames,i.track)?' · '+laneNames[i.track]:''}</b><p>${h(i.message)}</p></div>${icon('right')}</button>`).join('')}
    <p class="hint">结构检查不判断每组条件是否可满足。可在走查覆盖里查看还没走过的路线。</p>
    ${doExport?errors?'<p class="bad">有错误，已停止导出。请修复后重试。</p>':btn('deliver','download','知悉提醒，继续导出',undefined,'','primary'):''}`,620);
  for(const el of $$('[data-issue]'))el.onclick=()=>{
    const i=issues[el.dataset.issue];
    if(i.nodeId){
      locate(i.nodeId);document.body.classList.remove('hideRight');document.body.classList.add('showRight');
      if(typeof showProperty==='function')showProperty(i.track?'audio':i.exitId?'rules':'content');
      if(i.clipRole&&Object.hasOwn(battleLabels(),i.clipRole)){
        focusBattleVideo(i.clipRole);
        if(i.code==='combat-cut'||i.code==='combat-length')battleCut(i.clipRole);
      }else if(i.code==='video-cut')openCutEditor(i.clipIndex||0);
      else if(i.code?.startsWith('caption-'))openCaptionEditor(i.clipIndex||0);
      else if(i.track&&Number.isInteger(i.segmentIndex)&&byId(p.nodes,i.nodeId).tracks?.[i.track]?.segments?.length)editAudioTrack(i.track,i.segmentIndex);
      else if(i.track)focusLane(i.track);
      else if(i.exitId&&Number.isInteger(i.clipIndex)&&i.code.startsWith('hotspot-'))editHotspots(i.exitId,i.clipIndex);
      else if(i.exitId) $('[data-exit-id="'+i.exitId+'"]')?.scrollIntoView({block:'nearest'});
      else if(Number.isInteger(i.clipIndex)){
        const field=$('#inspector [data-clip-index="'+i.clipIndex+'"] select');
        field?.scrollIntoView({block:'nearest'});field?.focus({preventScroll:true});
      }
    }else if(i.assetId)viewMedia(i.assetId);
    else if(i.defId)editDef(i.defId);
    else if(i.chapterId)chapterEdit(i.chapterId);
    else {closeModal();toast('通过节点菜单设为起点，或在项目菜单修改名称')}
  };
}
function deliver(){
  return exportFile('.html','text/html;charset=utf-8',project=>OfflineFilm(project,$('#engine').textContent,$('#playerScript').textContent,$('#playerStyle').textContent));
}
function coveragePanel(){
  const report=C.report(p,coverage);
  modal('走查覆盖',`<p class="hint">累计当前版本的严格预览，含指定起点。仅计实际进入的节点和走过的出口。调试与离线播放不计入。</p>
    <div class="metrics">${Object.entries({nodes:'节点',exits:'出口',qte:'QTE 结果',endings:'结局'}).map(([k,v])=>{
      const r=report[k];
      return `<div data-metric="${k}"><span>${v}</span><b>${r.hit} / ${r.total}</b><progress value="${r.hit}" max="${r.total||1}"></progress></div>`;
    }).join('')}</div>
    <div class="row"><b>未走查的节点与出口</b><span class="spacer"></span>${btn('resetCoverage','trash','清空记录')}</div>
    ${p.nodes.map(n=>{
      const miss=report.nodes.missing.some(m=>m.nodeId===n.id),exits=report.exits.missing.filter(m=>m.nodeId===n.id);
      if(!miss&&!exits.length)return '';
      return `<button class="issue" data-do="locate" data-id="${n.id}">${icon(M.types[n.type][1])}<div class="grow"><b>${h(n.title)}</b><p>${[miss?'未进入':'',...exits.map(m=>'未走 · '+byId(n.exits,m.exitId).label)].filter(Boolean).map(h).join('　')}</p></div>${icon('target')}</button>`;
    }).join('')||(p.nodes.length?'<p class="entry">当前列表已全部走查。</p>':'<p class="entry">暂无可走查的节点。</p>')}`,650);
}

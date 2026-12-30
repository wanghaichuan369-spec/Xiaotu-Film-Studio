'use strict';
window.CanvasTools = (() => {
  const labels = {text:'文本',script:'剧本',image:'图片',video:'视频',audio:'音频'};
  const modes = {text2video:'文生视频',singleImage2video:'单图生视频',frames2video:'首尾帧',image2video:'参考图生视频',mixed2video:'多模态参考',audio2video:'音频生视频',videoEdit2video:'视频编辑',videoExtend2video:'视频延长',image2image:'参考图生图',text2image:'文生图',image2text:'读图',video2text:'读视频',audio2audio:'参考音频',text2audio:'文生音频',video2audio:'视频配音',music:'音乐',speech:'语音',soundEffect:'音效',voiceDesign:'声音设计'};
  const escape = v => String(v ?? '').replace(/[<>&"']/g, c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
  const active = new Map(), panels = new WeakMap(), cached = new Map();
  const mounted=new Set(),modelChoice=new WeakMap();
  let operations = 0;
  async function api(route, payload={}) {
    const response=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const value=await response.json().catch(()=>({}));
    if(!response.ok || value.error) throw Error(value.error || value.message || '本地服务未完成请求。');
    return value;
  }
  const cloud=(action,payload)=>api('cloud/'+action,payload);
  function publicInfo(key,load) {
    const prior=cached.get(key);
    if(prior&&Date.now()-prior.at<900000) return prior.promise;
    const promise=load().catch(e=>{cached.delete(key);throw e;});
    cached.set(key,{at:Date.now(),promise});
    return promise;
  }
  function assetOf(c,n) {
    if(!n)return null;
    return n.asset || (typeof c.getAsset==='function' ? c.getAsset(n.assetId) : null) ||
      (Array.isArray(c.assets)?c.assets.find(a=>a.id===n.assetId):c.assets?.get?.(n.assetId)||c.assets?.[n.assetId]);
  }
  function peers(c){
    return [...mounted].filter(s=>s.c.projectId===c.projectId&&s.c.node.id===c.node.id&&panels.get(s.el)===s);
  }
  function patch(c,changes) {
    c.updateNode(c.node.id,changes);
    for(const s of peers(c)){
      const n=s.c.node;
      for(const [key,selector] of [['prompt','.ct-prompt'],['estimateRate','.ct-rate'],['estimateUnit','.ct-unit'],['model','.ct-model']]){
        const input=s.el.querySelector(selector);
        if(input&&key in changes&&input.value!==String(n[key]??''))input.value=n[key]??'';
      }
      if('cameraPrompt' in changes){
        for(const field of s.el.querySelectorAll('[data-cinematic]')){
          const value=n.cameraPrompt?.[field.dataset.cinematic]||'';
          if(field.value!==value)field.value=value;
        }
      }
      if('referenceOwnAsset' in changes||'generatorReferences' in changes)s.refreshRefs?.();
      if('model' in changes)setModelFields(s);
      else if('params' in changes&&s.schema&&s.schemaModel===n.model)paramControls(s,s.schema);
    }
  }
  const opts=(items,selected)=>items.map(x=>'<option value="'+escape(x[0])+'"'+(String(x[0])===String(selected)?' selected':'')+'>'+escape(x[1])+'</option>').join('');
  const field=(label,html)=>'<label class="ct-field"><span>'+escape(label)+'</span>'+html+'</label>';
  const ctl=(text,action,cls='')=>'<button type="button" class="'+cls+'" data-ct="'+action+'">'+escape(text)+'</button>';
  function confirmDialog(heading, body, cta) {
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog');
      dialog.className='ct-dialog';dialog.setAttribute('aria-label',heading);
      dialog.innerHTML='<h2>'+escape(heading)+'</h2>'+body+'<div class="ct-dialog-actions">'+ctl('取消','cancel')+ctl(cta,'confirm','accent')+'</div>';
      document.body.append(dialog);
      dialog.addEventListener('cancel',event=>{event.preventDefault();dialog.close('cancel');});
      dialog.addEventListener('close',()=>{const yes=dialog.returnValue==='confirm';dialog.remove();resolve(yes);},{once:true});
      dialog.querySelectorAll('[data-ct]').forEach(b=>b.onclick=()=>dialog.close(b.dataset.ct));
      dialog.showModal();dialog.querySelector('[data-ct=cancel]').focus();
    });
  }
  function openOfficial(remote) {
    const bridge=window.webkit?.messageHandlers?.officialCanvas;
    if(!bridge) throw Error('请从工作室窗口打开官方画布。');
    bridge.postMessage(remote&&/^[a-zA-Z0-9_-]{16,100}$/.test(remote)?'https://www.liblib.tv/canvas?projectId='+encodeURIComponent(remote):'open');
  }
  function setStatus(screen,text,error=false) {
    if(panels.get(screen.el)!==screen)return;
    screen.message.textContent=text;screen.message.classList.toggle('ct-error',error);
  }
  function applyResults(c,job,original) {
    for(const [id,r] of Object.entries(job.results||{})) {
      const node=c.nodes.find(n=>n.id===id);
      if(!node)continue;
      const collection=Array.isArray(r.assets)?r.assets:[];
      if(r.derived){
        collection.forEach((asset,index)=>{
          if(c.nodes.some(n=>n.cloud?.jobId===job.id&&n.cloud?.resultIndex===index))return;
          c.addNode(r.kind||'image',{title:r.label+(collection.length>1?' · '+(index+1):''),assetId:asset.id,asset,
            cloud:{jobId:job.id,projectUuid:job.projectUuid,sourceId:id,resultIndex:index,name:r.resultKeys?.[index]||r.cloudName}},[id]);
        });
        continue;
      }
      if(node.cloud?.jobId===job.id)continue;
      const changes={cloud:{jobId:job.id,projectUuid:job.projectUuid,sourceId:id,name:r.nodeKey||r.cloudName}};
      if(collection.length) {
        changes.asset=collection[0];changes.assetId=collection[0].id;
        if(collection.length>1){changes.cloud.assets=collection;changes.cloud.assetIds=collection.map(a=>a.id);}
      }
      if(typeof r.text==='string')changes.text=r.text;
      if(Array.isArray(r.rows))changes.rows=r.rows;
      const prior=original?.get(id);
      if(prior && (node.text!==prior.text || node.prompt!==prior.prompt || node.assetId!==prior.assetId) && c.addNode) {
        c.addNode(node.type,{...changes,title:node.title+' · 生成结果'},[id]);
      } else {c.updateNode(id,changes,true);}
    }
  }
  async function follow(screen,job,snapshot) {
    const c=screen.c;
    if(active.has(job.id))return;
    active.set(job.id,job);
    try {
      let retries=0;
      while(job.state==='queued'||job.state==='running') {
        setStatus(screen,job.message);
        await new Promise(r=>setTimeout(r,1500));
        try{job=await cloud('job',{id:job.id});retries=0;}
        catch(e){if(++retries>=5)throw Error('暂时无法读取进度。稍后可从「运行记录」取回结果。');}
        active.set(job.id,job);
      }
      applyResults(c,job,snapshot);
      setStatus(screen,job.message,job.state!=='done');
      c.toast?.(job.message);
      if(panels.get(screen.el)===screen)await loadHistory(screen);
    } finally {active.delete(job.id);}
  }
  function attached(n){return Array.isArray(n?.generatorReferences)?n.generatorReferences:[];}
  function shortcutSource(c){
    const n=c?.node;if(!n||n.type!=='image')return null;
    const direct=x=>x&&(x.assetId||x.cloud?.jobId||x.remoteOrigin?.projectId)?x:null;
    if(direct(n))return n;
    const art=attached(n).find(a=>a.type==='image');
    if(art)return {id:n.id,assetId:art.assetId,title:art.name,type:'image'};
    for(const edge of (c.edges||[])){
      const parent=(c.nodes||[]).find(x=>edge.to===n.id&&x.id===edge.from&&x.type==='image');
      if(direct(parent))return parent;
    }
    return null;
  }
  async function preview(screen, special=false, sceneOverride) {
    const c=screen.c;
    const snapshot=new Map(c.nodes.map(n=>[n.id,{text:n.text,prompt:n.prompt,assetId:n.assetId}]));
    const selectedScene=sceneOverride||screen.el.querySelector('.ct-shortcut-kind')?.value;
    const source=c.node.type==='script'?c.node:shortcutSource(c);
    if(special&&!source)throw Error('请选择或添加一张参考图片。');
    if(!special)checkReferences(screen);
    const data=special?await cloud('shortcut-preview',{projectId:c.projectId,projectName:c.projectName,target:c.node.id,title:c.node.title,
      sourceJob:source.cloud?.jobId,sourceId:source.cloud?.sourceId||source.id,index:source.cloud?.resultIndex||0,
      assetId:source.type==='image'?source.assetId:undefined,variant:source.cloud?.variantIndex||0,origin:source.remoteOrigin,
      scene:c.node.type==='script'?'storyboard':selectedScene})
      :await cloud('preview',{projectId:c.projectId,name:c.projectName||c.name||'创作画布',target:c.node.id,nodes:c.nodes,edges:c.edges});
    const generated=data.steps.filter(s=>s.action==='generate');
    const known=generated.every(s=>s.estimate!=null);
    const amount=known?('手填单价预算约 '+(Math.round(generated.reduce((v,s)=>v+s.estimate,0)*1000)/1000)+' 积分'):'官方 CLI 未提供本次报价，实际扣费以 LibTV 为准。';
    const details=data.steps.map(s=>{
      let detail=s.action==='generate'?[s.model,s.count+' 个结果',s.duration!=null?s.duration+' 秒':'',s.estimate!=null?'预算 '+s.estimate+' 积分':''].filter(Boolean).join(' · '):
        s.action==='upload'?'上传 '+s.file+' · '+(s.size/1048576).toFixed(1)+' MB':'发送文本内容';
      if(s.parameters&&Object.keys(s.parameters).length)detail+=' · '+Object.entries(s.parameters).map(([k,v])=>k+'='+String(v)).join('，');
      return '<li><b>'+escape(s.title)+'</b><span>'+escape(detail)+'</span>'+(s.excerpt?'<small>'+escape(s.excerpt)+'</small>':'')+'</li>';
    }).join('');
    const message='<p>将使用当前 LibTV 账户，在关联的官方画布中按顺序处理这些输入。</p><ol>'+details+'</ol><p class="ct-cost">'+escape(amount)+'</p>';
    if(!await confirmDialog('本次运行预览',message,special?'确认执行官方操作':'确认提交 '+generated.length+' 项生成'))return;
    setStatus(screen,'正在检查账户并提交…');
    const job=await cloud('run',{token:data.token,confirmed:true});
    if(!screen.el.isConnected)c.toast?.('生成已提交，可在节点运行记录中查看。');
    await follow(screen,job,snapshot);
  }
  async function loadHistory(screen) {
    const history=await cloud('history',{projectId:screen.c.projectId});
    if(panels.get(screen.el)!==screen)return;
    const target=screen.c.node.id;
    const rows=(history.jobs||[]).filter(j=>j.target===target || j.results?.[target]);
    screen.history.replaceChildren();
    if(!rows.length){screen.history.textContent='此节点还没有运行记录。';return;}
    for(const job of rows){
      const line=document.createElement('div');line.className='ct-history-item';
      const date=new Date(job.created*1000).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
      line.innerHTML='<b>'+escape(date)+'</b><p>'+escape(job.message)+'</p>';
      if(Object.keys(job.results||{}).length) {
        const get=document.createElement('button');get.textContent='取回结果';
        get.onclick=()=>{applyResults(screen.c,job);setStatus(screen,'已核对本地结果。');};line.append(get);
      }
      if(job.projectUuid) {
        const b=document.createElement('button');b.textContent='打开对应云画布';b.onclick=()=>openOfficial(job.projectUuid);line.append(b);
      }
      if(job.state==='queued'||job.state==='running'){
        const b=document.createElement('button');b.textContent='查看进度';b.onclick=()=>follow(screen,job).catch(e=>setStatus(screen,e.message,true));line.append(b);
      }
      screen.history.append(line);
    }
  }
  function paramControls(screen,schema) {
    const holder=screen.el.querySelector('.ct-parameters');holder.replaceChildren();
    const node=screen.c.node, properties=schema.properties||{},config=schema.config||{};
    const make=(key,label,choices,spec={})=>{
      const row=document.createElement('label');row.className='ct-field';
      const cap=document.createElement('span');cap.textContent=label;row.append(cap);
      const saved=node.params?.[key];let input;
      if(choices){
        input=document.createElement('select');
        const unset=document.createElement('option');unset.value='';unset.textContent=spec.default==null?'模型默认':'默认 · '+String(spec.default);input.append(unset);
        choices.forEach(([v,l])=>{const op=document.createElement('option');op.value=JSON.stringify(v);op.textContent=l;input.append(op);});
        if(saved!=null)input.value=JSON.stringify(saved);
      }else{
        input=document.createElement('input');input.type='number';
        if(spec.min!=null)input.min=spec.min;if(spec.max!=null)input.max=spec.max;
        input.step=spec.step||'any';input.placeholder=spec.default==null?'模型默认':String(spec.default);
        if(saved!=null)input.value=saved;
      }
      input.onchange=()=>{
        if(!holder.contains(input)||screen.schemaModel!==node.model||holder.inert)return;
        if(!input.checkValidity()){input.reportValidity();return;}
        const params={...node.params};
        if(input.value==='') delete params[key];
        else params[key]=choices?JSON.parse(input.value):Number(input.value);
        patch(screen.c,{params});
      };
      row.append(input);holder.append(row);
    };
    screen.schema=schema;screen.schemaModel=node.model;
    const modeSchema=properties.modeType?.items;
    const modesAvailable=new Set([...Object.keys(modeSchema||{}),...(!Array.isArray(config.settings)&&typeof config.settings==='object'?Object.keys(config.settings||{}):[])]);
    if(modesAvailable.size)make('modeType','参考模式',[...modesAvailable].map(v=>[v,modes[v]||v]));
    if(config.audioToolScenes)make('scene','音频用途',Object.entries(config.audioToolScenes).map(([k,v])=>[v,modes[k]||k]));
    const selection=node.params?.modeType || ([...modesAvailable].find(k=>k==='text2'+node.type)) || [...modesAvailable][0];
    const current=key=>{const native=properties[key]?.originalField||key;return node.params?.[native]??properties[key]?.default;};
    const meets=rule=>rule&&Object.entries(rule).every(([k,v])=>(Array.isArray(v)?v:[v]).includes(current(k)));
    const visibleInMode=key=>{
      const sets=[config.settings,config.advancedSettings].filter(r=>r&&typeof r==='object'&&!Array.isArray(r));
      return !sets.some(r=>Object.values(r).some(v=>Array.isArray(v)&&v.includes(key)))||sets.some(r=>r[selection]?.includes(key));
    };
    const group=key=>{const raw=config[key];return Array.isArray(raw)?raw:raw && typeof raw==='object'?(raw[selection]||Object.values(raw).flat()):[];};
    const list=[...new Set(['count',...group('settings'),...group('advancedSettings'),...(Array.isArray(config.modelSettings)?config.modelSettings:[]),...Object.keys(properties)])];
    const keysUsed=new Set();
    for(const key of list){
      let spec=properties[key];if(!spec||['prompt','modeType'].includes(key)||!visibleInMode(key))continue;
      if(spec.activeWhen&&!meets(spec.activeWhen)||spec.lockedWhen&&meets(spec.lockedWhen))continue;
      for(const rule of schema.settingsRules||[])if(rule.override?.[key]&&meets(rule.when))spec={...spec,...rule.override[key]};
      if(key==='count' && Array.isArray(spec)){make('count','结果数量',spec.map(v=>[v,String(v)]));continue;}
      if(typeof spec!=='object'||Array.isArray(spec)||!spec.displayName)continue;
      if(spec.applicableAudioTools && node.params?.scene && config.audioToolScenes){
        if(!spec.applicableAudioTools.some(t=>config.audioToolScenes[t]===node.params.scene))continue;
      }
      const store=spec.originalField||key;
      if(keysUsed.has(store))continue;
      let choices=null;
      if(Array.isArray(spec.enum)&&spec.enum.length) {
        choices=spec.enum.map(v=>typeof v==='object'&&v!==null?[v.value,v.displayName||String(v.value)]:[v,String(v)]).filter(([v])=>v!=null);
        if(!choices.length)continue;
      }else if(spec.component==='switch'){choices=typeof spec.default==='number'?[[1,'开启'],[0,'关闭']]:[[true,'开启'],[false,'关闭']];}
      else if(!('min' in spec||'max' in spec))continue;
      keysUsed.add(store);make(store,spec.displayName,choices,spec);
    }
    if(!holder.children.length)holder.textContent='此模型使用官方默认参数。';
  }
  async function setModelFields(screen) {
    const name=screen.c.node.model,holder=screen.el.querySelector('.ct-parameters');
    screen.schema=null;screen.schemaModel='';if(!name){holder.replaceChildren();return;}
    holder.textContent='正在读取参数…';
    try{
      const {schema}=await publicInfo('schema:'+name,()=>cloud('schema',{model:name}));
      if(panels.get(screen.el)===screen && screen.c.node.model===name)paramControls(screen,schema);
    }catch(e){if(panels.get(screen.el)===screen)holder.textContent=e.message;}
  }
  function supportedModes(schema){
    const settings=schema.config?.settings;
    return new Set([...Object.keys(schema.properties?.modeType?.items||{}),...Object.keys(settings&&typeof settings==='object'&&!Array.isArray(settings)?settings:{})]);
  }
  function compatibleMode(c,schema,previous){
    const allowed=supportedModes(schema),n=c.node;
    if(!['image','video'].includes(n.type))return {mode:previous&&allowed.has(previous)?previous:null};
    const refs=[...(c.edges||[]).filter(e=>e.to===n.id).map(e=>c.nodes.find(o=>o.id===e.from)?.type),
      ...attached(n).map(r=>r.type),...(n.referenceOwnAsset&&n.assetId?[n.type]:[])].filter(k=>['image','video','audio'].includes(k));
    const input=new Set(refs);
    const hasRef=refs.length>0,priorRef=previous&&!previous.startsWith('text2');
    if(previous&&allowed.has(previous)&&(!hasRef||priorRef))return {mode:previous};
    if(!previous&&!hasRef)return {};
    let choices=[];
    if(n.type==='image'&&(priorRef||hasRef))choices=['image2image'];
    if(n.type==='video'){
      if(input.size>1||previous==='mixed2video')choices.push('mixed2video');
      if(input.has('video')||/video(Edit|Extend)2video/i.test(previous||''))choices.push('videoEdit2video','videoExtend2video','mixed2video');
      else if(input.has('audio')||previous==='audio2video')choices.push('audio2video','mixed2video');
      else if(input.has('image')||priorRef)choices.push(...(refs.filter(v=>v==='image').length>1?['image2video','frames2video','mixed2video']:['singleImage2video','image2video','frames2video','mixed2video']));
    }
    if(hasRef||priorRef){
      const mode=choices.find(k=>allowed.has(k));
      if(!mode&&n.type==='image'&&Object.hasOwn(schema.config?.generateTypes||{},'image'))return {notice:'该模型根据输入图片自动处理参考图，将随提示词提交已选图片。'};
      if(!mode)throw Error('该模型未公布与此草稿参考素材相符的模式，已保留原设置。请选择支持参考输入的模型。');
      return {mode,notice:previous?'该模型将「'+(modes[previous]||previous)+'」改为受支持的「'+(modes[mode]||mode)+'」，参考素材将一并提交。':'已根据参考素材选择「'+(modes[mode]||mode)+'」。'};
    }
    return {notice:previous?'该模型将使用其默认文字生成模式。':''};
  }
  function carryParams(schema,old,mode){
    const next={},props=schema.properties||{};
    if(mode)next.modeType=mode;
    for(const [key,v] of Object.entries(old||{})){
      if(key==='modeType')continue;
      const items=Object.entries(props).filter(([k,p])=>k===key||p?.originalField===key).map(([,p])=>p);
      if(items.some(p=>{
        const choices=Array.isArray(p)?p:p?.enum;
        if(choices)return choices.some(o=>(typeof o==='object'?o?.value:o)===v);
        if(typeof v==='number'&&(p?.min!=null||p?.max!=null))return (p.min==null||v>=p.min)&&(p.max==null||v<=p.max);
        return p?.component==='switch'&&(typeof v==='boolean'||v===0||v===1);
      }))next[key]=v;
    }
    return next;
  }
  async function chooseModel(screen,name){
    const c=screen.c,n=c.node,stamp={name};modelChoice.set(n,stamp);
    const boxes=()=>peers(c);
    const pending=(yes)=>{
      for(const s of boxes()){
        const holder=s.el.querySelector('.ct-parameters'),preview=s.el.querySelector('[data-ct=preview]');
        if(holder)holder.inert=yes;if(preview)preview.disabled=yes;
        if(yes)s.el.querySelector('.ct-model').value=name;
      }
    };
    if(!name){modelChoice.delete(n);patch(c,{model:'',params:n.params?.modeType?{modeType:n.params.modeType}:{}});pending(false);return;}
    pending(true);
    try{
      const {schema}=await publicInfo('schema:'+name,()=>cloud('schema',{model:name}));
      if(modelChoice.get(n)!==stamp||!boxes().length)return;
      const pick=compatibleMode(c,schema,n.params?.modeType);
      patch(c,{model:name,params:carryParams(schema,n.params,pick.mode)});
      for(const s of boxes())setStatus(s,pick.notice||'');
      if(pick.notice)c.toast?.(pick.notice);
    }catch(e){
      if(modelChoice.get(n)!==stamp)return;
      for(const s of boxes()){s.el.querySelector('.ct-model').value=n.model||'';setStatus(s,e.message,true);}
      c.toast?.(e.message);
    }finally{if(modelChoice.get(n)===stamp){modelChoice.delete(n);pending(false);}}
  }
  async function models(screen) {
    const c=screen.c,select=screen.el.querySelector('.ct-model');
    try{
      const response=await publicInfo('list:'+c.node.type,()=>cloud('models',{type:c.node.type}));
      if(panels.get(screen.el)!==screen)return;
      const list=response.models.map(m=>[m.name,m.name]);
      if(c.node.model&&!list.some(([name])=>name===c.node.model))list.unshift([c.node.model,c.node.model]);
      select.innerHTML='<option value="">选择模型</option>'+opts(list,c.node.model);
      if(modelChoice.has(c.node))select.value=modelChoice.get(c.node).name;
      select.disabled=false;await setModelFields(screen);
    }catch(e){setStatus(screen,e.message,true);select.disabled=false;}
  }
  function sourceAssets(c) {
    const links=c.edges.filter(e=>e.to===c.node.id);
    const parents=links.map(e=>c.nodes.find(n=>n.id===e.from)).filter(Boolean);
    return [c.node,...parents].map(n=>({n,a:assetOf(c,n)})).filter(o=>o.a?.id);
  }
  function processPanel(screen) {
    const c=screen.c,sources=sourceAssets(c);
    const video=sources.filter(s=>s.n.type==='video'||s.a.type?.startsWith('video'));
    const sound=sources.filter(s=>s.n.type==='audio'||s.a.type?.startsWith('audio'));
    const playable=sources.filter(s=>video.includes(s)||sound.includes(s));
    if(!playable.length)return;
    const block=document.createElement('details');block.className='ct-group';block.open=true;
    block.innerHTML='<summary>本地素材工具</summary>';
    const label={first:'取首帧',last:'取尾帧',frame:'指定时间取帧',audio:'提取音轨',trim:'裁剪片段',concat:'按连线顺序拼接视频',mux:'合成画面与声音'};
    const available=[...(video.length?['first','last','frame','audio']:[]),'trim',...(video.length>1?['concat']:[]),...(video.length&&sound.length?['mux']:[])];
    const controls=document.createElement('div');controls.className='ct-stack';
    controls.innerHTML=field('操作','<select class="ct-op">'+opts(available.map(v=>[v,label[v]]))+'</select>')+'<div class="ct-bounds"></div><div class="ct-localinput"></div>'+ctl('创建结果节点','process');
    block.append(controls);screen.el.prepend(block);
    const pick=controls.querySelector('select');
    const sourcesFor=()=>pick.value==='mux'?[video[0],sound[0]]:pick.value==='concat'?video:pick.value==='trim'?[playable[0]]:[video[0]];
    function describe(){
      controls.querySelector('.ct-localinput').textContent='输入 · '+sourcesFor().map(s=>s.n.title||s.a.name).join(' → ');
      controls.querySelector('.ct-bounds').innerHTML=pick.value==='frame'?field('时间（秒）','<input data-time type="number" min="0" step="0.01" value="0">'):pick.value==='trim'?'<div class="ct-two">'+field('开始（秒）','<input data-start type="number" min="0" step="0.01" value="0">')+field('结束（秒）','<input data-end type="number" min="0.01" step="0.01" value="1">')+'</div>':'';
    }
    pick.onchange=describe;describe();
    controls.querySelector('button').onclick=async event=>{
      const button=event.currentTarget;button.disabled=true;operations++;
      try{
        const use=sourcesFor(),action=pick.value,payload={action,assetIds:use.map(s=>s.a.id)};
        for(const key of ['time','start','end']){
          const f=controls.querySelector('[data-'+key+']');if(f){if(!f.value||!f.checkValidity())throw Error('请填写有效的秒数。');payload[key]=Number(f.value);}
        }
        if(payload.end!=null&&payload.end<=payload.start)throw Error('结束时间须晚于开始时间。');
        setStatus(screen,'正在处理素材…');
        const asset=await api('process',payload);
        const kind=(asset.type||'').split('/')[0];
        c.addNode(kind in labels?kind:(action==='audio'?'audio':['first','last','frame'].includes(action)?'image':'video'),
                  {title:label[action]+' · '+(use[0].n.title||use[0].a.name),assetId:asset.id,asset},[...new Set(use.map(s=>s.n.id))]);
        c.toast?.('已创建处理结果。');
      }catch(e){setStatus(screen,e.message,true);c.toast?.(e.message);}
      finally {operations--;button.disabled=false;}
    };
    fetch('/api/capabilities').then(r=>r.json()).then(cap=>{
      if(panels.get(screen.el)!==screen)return;
      if(!cap.ffmpeg) {block.querySelector('button').disabled=true;block.querySelector('.ct-localinput').textContent='此电脑未找到 FFmpeg。';}
      else if(Array.isArray(cap.actions)){for(const opt of [...pick.options])if(!cap.actions.includes(opt.value))opt.remove();if(pick.options.length)describe();else block.hidden=true;}
    }).catch(()=>{});
  }
  function checkReferences(screen){
    const c=screen.c,mode=c.node.params?.modeType,spec=screen.schema?.properties?.modeType;
    if(!mode||!spec||!Array.isArray(spec.items?.[mode]))return;
    const media=(c.edges||[]).filter(e=>e.to===c.node.id).map(e=>c.nodes.find(n=>n.id===e.from)).filter(n=>n&&['image','video','audio'].includes(n.type));
    const used=new Set(media.map(n=>n.assetId).filter(Boolean));
    for(const r of [...(c.node.referenceOwnAsset&&c.node.assetId?[c.node]:[]),...attached(c.node)]){
      if(used.has(r.assetId))continue;used.add(r.assetId);media.push(r);
    }
    const tag=({'image2image':'image','singleImage2video':'image','frames2video':'image','image2video':'image','videoEdit2video':'video','videoExtend2video':'video','audio2video':'audio'})[mode];
    const [min,max]=spec.items[mode],n=tag?media.filter(v=>v.type===tag).length:media.length;
    if(n<min||n>max)throw Error((modes[mode]||mode)+' 需要 '+(min===max?min:min+' 至 '+max)+' 个'+(labels[tag]||'媒体')+'参考，当前为 '+n+' 个。');
    if(mode==='mixed2video'){
      for(const tag of ['image','video','audio']){
        const limit=spec.mixed2videoConfig?.[tag+'Max'];
        if(typeof limit==='number'&&media.filter(v=>v.type===tag).length>limit)throw Error('此模式最多使用 '+limit+' 个'+labels[tag]+'参考。');
      }
    }
  }
  function generatorInputs(screen) {
    const c=screen.c,n=c.node,stack=screen.el.querySelector('.ct-online>.ct-stack');
    const ref=document.createElement('details');ref.className='ct-box ct-refs';
    ref.innerHTML='<summary>参考素材</summary><div class="ct-stack ct-refbody"></div>';
    const holder=ref.querySelector('div');
    const kinds=n.type==='image'?['image']:['image','video','audio'];
    const chooser=document.createElement('input');chooser.type='file';chooser.multiple=true;chooser.hidden=true;
    chooser.accept=kinds.map(k=>k+'/*').join(',');
    function show(){
      holder.replaceChildren();
      const incoming=c.edges.filter(e=>e.to===n.id).map(e=>c.nodes.find(v=>v.id===e.from)).filter(Boolean);
      for(const parent of incoming){const row=document.createElement('small');row.textContent='画布连线 · '+(parent.title||labels[parent.type]);holder.append(row);}
      if(n.assetId){
        const label=document.createElement('label'),box=document.createElement('input');box.type='checkbox';box.checked=n.referenceOwnAsset===true;
        label.append(box,' 使用本节点现有素材');box.onchange=()=>patch(c,{referenceOwnAsset:box.checked});holder.append(label);
      }
      attached(n).forEach((a,i)=>{
        const row=document.createElement('div');row.className='ct-links';
        const caption=document.createElement('span');caption.textContent=(i+1)+' · '+a.name;row.append(caption);
        const move=(label,delta)=>{const b=document.createElement('button');b.textContent=label;b.type='button';b.onclick=()=>{
          const ar=[...attached(n)];if(!delta)ar.splice(i,1);else [ar[i],ar[i+delta]]=[ar[i+delta],ar[i]];
          patch(c,{generatorReferences:ar});show();
        };return b;};
        if(i)row.append(move('上移',-1));if(i<attached(n).length-1)row.append(move('下移',1));row.append(move('移除',0));holder.append(row);
      });
      const candidates=c.nodes.filter(x=>x.id!==n.id&&x.assetId&&kinds.includes(x.type)&&!attached(n).some(r=>r.assetId===x.assetId)&&!incoming.some(r=>r.assetId===x.assetId));
      if(candidates.length){
        const pick=document.createElement('select');pick.setAttribute('aria-label','选择画布参考素材');
        pick.innerHTML='<option value="">从画布添加…</option>'+opts(candidates.map(v=>[v.id,v.title||v.type]));holder.append(pick);
        pick.onchange=()=>{const other=candidates.find(v=>v.id===pick.value);if(!other)return;
          if(attached(n).length>=20){c.toast?.('最多附加 20 个参考素材。');pick.value='';return;}
          const asset=assetOf(c,other);patch(c,{generatorReferences:[...attached(n),{assetId:other.assetId,type:other.type,name:asset?.name||other.title}]});show();};
      }
      const add=document.createElement('button');add.type='button';add.textContent='从本机添加参考素材';add.onclick=()=>chooser.click();holder.append(add,chooser);
    }
    chooser.onchange=async()=>{
      const files=[...chooser.files];chooser.value='';operations++;
      try{
        if(files.length+attached(n).length>20)throw Error('最多附加 20 个参考素材。');
        for(const file of files){
          const resp=await fetch('/api/assets?name='+encodeURIComponent(file.name),{method:'POST',body:file});
          const a=await resp.json();if(!resp.ok)throw Error(a.error||'素材导入失败。');
          const kind=a.type.split('/')[0];if(!kinds.includes(kind))throw Error('此生成器不支持该参考素材类型。');
          if(!attached(n).some(v=>v.assetId===a.id))patch(c,{generatorReferences:[...attached(n),{assetId:a.id,type:kind,name:a.name}]});
        }
        show();setStatus(screen,'参考素材已保存到本机。');
      }catch(e){setStatus(screen,e.message,true);}finally{operations--;}
    };
    screen.refreshRefs=show;show();stack.querySelector('.ct-box').before(ref);
    const shot=document.createElement('details');shot.className='ct-box ct-camera';
    shot.innerHTML='<summary>'+(n.type==='image'?'风格与摄影':'风格与运镜')+'</summary><div class="ct-stack"><small>所选描述将加入本次生成提示词。</small></div>';
    const body=shot.querySelector('div');
    for(const [key,label,choices] of [
      ['style','画面风格',['真人实拍','二维动画','定格动画','水彩','黑白摄影','产品摄影']],
      ['camera','摄影机',['电影摄影机','35 mm 胶片摄影机','16 mm 胶片摄影机','手持纪录片摄影机','数码单反']],
      ['focal','等效焦距',['14 mm','24 mm','35 mm','50 mm','85 mm','135 mm']],
      ['aperture','光圈',['f/1.4','f/2','f/2.8','f/4','f/5.6','f/8','f/11']],
      ...(n.type==='video'?[['motion','运镜',['固定机位','缓慢推近','缓慢拉远','横移跟拍','环绕主体','摇摄','升降','手持跟拍']]]:[])
    ]){
      const labelEl=document.createElement('label');labelEl.className='ct-field';
      const caption=document.createElement('span');caption.textContent=label;
      const list=document.createElement('datalist');list.id='ct-hints-'+Math.random().toString(36).slice(2);
      choices.forEach(val=>{const op=document.createElement('option');op.value=val;list.append(op);});
      const input=document.createElement('input');input.setAttribute('list',list.id);input.value=n.cameraPrompt?.[key]||'';input.maxLength=180;input.placeholder='选择或输入';input.dataset.cinematic=key;
      input.oninput=()=>{const brief={...n.cameraPrompt};if(input.value.trim())brief[key]=input.value;else delete brief[key];patch(c,{cameraPrompt:brief});};
      labelEl.append(caption,input,list);body.append(labelEl);
    }
    ref.after(shot);
  }
  function render(el,c,inline=false) {
    const n=c.node;
    clear(el);
    if(!n){clear(el);return;}
    const screen={el,c,inline};panels.set(el,screen);mounted.add(screen);el.classList.toggle('ct-generator',inline);
    if(!labels[n.type])return;
    el.innerHTML='<section class="ct-online"><h3>在线生成</h3><div class="ct-stack">'+
      field('生成提示词','<textarea class="ct-prompt" rows="3" placeholder="留空时使用节点正文">'+escape(n.prompt||'')+'</textarea>')+
      ctl('自定义 API','custom-api','accent ct-custom-api')+
      field('LibTV 模型','<select class="ct-model">'+(n.model?opts([[n.model,n.model]],n.model):'<option value="">正在读取模型…</option>')+'</select>')+
      '<details class="ct-box"><summary>模型参数</summary><div class="ct-parameters ct-stack"></div></details>'+
      '<details class="ct-box"><summary>预算单价（可选）</summary><div class="ct-two">'+
      field('积分','<input class="ct-rate" type="number" min="0" step="any" placeholder="手填单价" value="'+escape(n.estimateRate??'')+'">')+
      field('计价单位','<select class="ct-unit">'+opts([['result','每个结果'],['second','每秒']],n.estimateUnit||'result')+'</select>')+
      '</div></details>'+ctl('预览工作流与费用','preview','accent')+
      '<details class="ct-box ct-account"><summary>LibTV 账户</summary><div class="ct-links">'+ctl('连接账户','login')+ctl('检查连接','status')+ctl('重新读取模型','relist')+'</div></details>'+
      '<details class="ct-box ct-records"><summary>运行记录</summary><div class="ct-history"></div></details>'+
      '<div class="ct-status" role="status" aria-live="polite"></div></div></section>';
    screen.message=el.querySelector('.ct-status');screen.history=el.querySelector('.ct-history');
    const prompt=el.querySelector('.ct-prompt');
    prompt.oninput=e=>patch(c,{prompt:e.target.value});
    if(n.type==='image')prompt.onkeydown=e=>{
      if(e.key!=='/'||e.isComposing||prompt.value.trim()||e.ctrlKey||e.metaKey)return;
      e.preventDefault();openShortcut(c).catch(err=>{setStatus(screen,err.message,true);c.toast?.(err.message);});
    };
    el.querySelector('.ct-rate').oninput=e=>{if(e.target.checkValidity())patch(c,{estimateRate:e.target.value===''?null:Number(e.target.value)});};
    el.querySelector('.ct-unit').onchange=e=>patch(c,{estimateUnit:e.target.value});
    el.querySelector('.ct-model').onchange=e=>chooseModel(screen,e.target.value);
    el.querySelector('.ct-records').ontoggle=e=>{if(e.target.open)loadHistory(screen).catch(err=>setStatus(screen,err.message,true));};
    el.querySelectorAll('button[data-ct]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;operations++;
      try{
        if(b.dataset.ct==='custom-api'){
          const done=await window.CanvasCustomAPI.open(c);
          if(done){setStatus(screen,done);c.toast?.(done);}
        }
        if(b.dataset.ct==='preview')await preview(screen);
        if(b.dataset.ct==='status'||b.dataset.ct==='login'){const status=await cloud(b.dataset.ct);setStatus(screen,status.message,!status.authorized&&b.dataset.ct==='status');}
        if(b.dataset.ct==='relist'){cached.delete('list:'+n.type);if(n.model)cached.delete('schema:'+n.model);await models(screen);}
      }catch(e){setStatus(screen,e.message,true);}
      finally{operations--;b.disabled=false;}
    });
    if(n.cloud?.projectUuid||n.remoteOrigin?.projectId){
      const b=document.createElement('button');b.textContent='打开对应云画布';b.onclick=()=>openOfficial(n.cloud?.projectUuid||n.remoteOrigin?.projectId);el.querySelector('.ct-links').append(b);
    }
    if(Array.isArray(n.cloud?.assets)&&n.cloud.assets.length>1){
      const variation=document.createElement('details');variation.className='ct-box';
      variation.innerHTML='<summary>生成结果 · '+n.cloud.assets.length+'</summary><div class="ct-links"></div>';
      const group=variation.querySelector('div');
      n.cloud.assets.forEach((a,i)=>{const b=document.createElement('button');b.textContent='版本 '+(i+1);b.onclick=()=>{c.updateNode(n.id,{assetId:a.id,asset:a,cloud:{...n.cloud,variantIndex:i}},true);c.toast?.('已切换结果版本。');};group.append(b);});
      el.querySelector('.ct-stack').append(variation);
    }
    if(n.type==='image'||(n.type==='script'&&(n.cloud?.jobId||n.remoteOrigin?.projectId))){
      const quick=document.createElement('details');quick.className='ct-box ct-quick';
      quick.innerHTML='<summary>官方快捷操作</summary><div class="ct-stack">'+(n.type==='image'?field('图像操作','<select class="ct-shortcut-kind"><option>正在读取官方列表…</option></select>'):'<span>将云端脚本逐行生成分镜图组。</span>')+
        ctl('预览快捷操作','shortcut')+'</div>';
      el.querySelector('.ct-records').before(quick);
      const b=quick.querySelector('button');
      if(n.type==='image'){
        b.disabled=true;
        quick.ontoggle=async()=>{
          if(!quick.open||!b.disabled)return;
          try {
            const {items}=await publicInfo('shortcuts',()=>cloud('shortcuts'));
            quick.querySelector('select').innerHTML=opts(items.map(v=>[v.scene,v.label]));b.disabled=!items.length;
          }catch(e){setStatus(screen,e.message,true);}
        };
      }
      b.onclick=async()=>{b.disabled=true;operations++;try{await preview(screen,true);}catch(e){setStatus(screen,e.message,true);}finally{operations--;b.disabled=false;}};
    }
    if(n.type==='image'||n.type==='video')generatorInputs(screen);
    if(inline){el.classList.add('ct-generator');el.querySelector('.ct-online h3').textContent=labels[n.type]+'生成器';}
    else processPanel(screen);
    models(screen);
  }
  function clear(el){if(el){mounted.delete(panels.get(el));panels.delete(el);el.classList.remove('ct-generator');el.replaceChildren();}}
  async function openShortcut(c,scene){
    if(!c?.node||c.node.type!=='image')throw Error('请选择图片节点。');
    operations++;
    const el=document.createElement('div'),message=document.createElement('div'),history=document.createElement('div');
    const screen={el,c,message,history};panels.set(el,screen);
    try{
      if(!shortcutSource(c)){
        const picker=document.createElement('dialog');picker.className='ct-dialog';picker.setAttribute('aria-label','添加快捷操作参考图');
        const choices=c.nodes.filter(n=>n.type==='image'&&n.assetId&&n.id!==c.node.id);
        picker.innerHTML='<h2>添加快捷操作参考图</h2>'+field('画布中的图片','<select><option value="">选择参考图片</option>'+opts(choices.map(n=>[n.id,n.title]))+'</select>')+
          field('本机图片','<input type="file" accept="image/*">')+'<p role="status"></p><div class="ct-dialog-actions">'+ctl('取消','cancel')+ctl('使用参考图','accept','accent')+'</div>';
        document.body.append(picker);picker.showModal();
        picker.querySelector('[data-ct=cancel]').onclick=()=>picker.close('cancel');
        picker.querySelector('[data-ct=accept]').onclick=async e=>{
          const b=e.currentTarget;b.disabled=true;
          try{
            const file=picker.querySelector('input').files?.[0],node=choices.find(n=>n.id===picker.querySelector('select').value);
            let asset=node&&(assetOf(c,node)||{id:node.assetId,name:node.title,type:'image/unknown'});
            if(file){
              const res=await fetch('/api/assets?name='+encodeURIComponent(file.name),{method:'POST',body:file});
              asset=await res.json();if(!res.ok)throw Error(asset.error||'参考图导入失败。');
            }
            if(!asset?.id||!asset.type?.startsWith('image/'))throw Error('请选择一张图片。');
            patch(c,{generatorReferences:[...attached(c.node),{assetId:asset.id,name:asset.name,type:'image'}]});picker.close('accept');
          }catch(error){picker.querySelector('[role=status]').textContent=error.message;b.disabled=false;}
        };
        const ok=await new Promise(r=>picker.onclose=()=>{const yes=picker.returnValue==='accept';picker.remove();r(yes);});
        if(!ok)return;
      }
      if(!scene){
        const data=await publicInfo('shortcuts',()=>cloud('shortcuts'));
        if(!data.items.length)throw Error('官方暂未列出图像快捷操作。');
        const dialog=document.createElement('dialog');dialog.className='ct-dialog';dialog.setAttribute('aria-label','图像快捷操作');
        dialog.innerHTML='<h2>图像快捷操作</h2>'+field('操作','<select>'+opts(data.items.map(v=>[v.scene,v.label]))+'</select>')+
          '<p class="ct-help"></p><div class="ct-dialog-actions">'+ctl('取消','cancel')+ctl('查看运行预览','ok','accent')+'</div>';
        document.body.append(dialog);const pick=dialog.querySelector('select');
        pick.onchange=()=>{dialog.querySelector('p').textContent=data.items.find(v=>v.scene===pick.value)?.explain||'';};pick.onchange();
        dialog.querySelectorAll('button').forEach(b=>b.onclick=()=>dialog.close(b.dataset.ct));dialog.showModal();
        scene=await new Promise(r=>dialog.onclose=()=>{const v=dialog.returnValue==='ok'?pick.value:null;dialog.remove();r(v);});
        if(!scene)return;
      }
      await preview(screen,true,scene);
    }finally{clear(el);operations--;}
  }
  return {render,renderGenerator:(el,c)=>render(el,c,true),openShortcut,shortcutNeedsAsset:c=>!shortcutSource(c),
    listShortcuts:()=>publicInfo('shortcuts',()=>cloud('shortcuts')).then(r=>r.items),clear,applyResults,flush(){},isBusy(){return operations>0||active.size>0;}};
})();

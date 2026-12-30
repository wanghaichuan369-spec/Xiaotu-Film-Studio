'use strict';
window.StudioAnalysis=(()=>{
  let active=null;
  const escape=v=>String(v??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
  const form=(label,inner)=>'<label>'+label+inner+'</label>';
  const button=(act,label,c='')=>'<button type="button" class="'+c+'" data-sa="'+act+'">'+label+'</button>';
  const stamp=v=>{const ms=Math.round(Number(v)*1000),s=Math.floor(ms/1000);return [Math.floor(s/60),String(s%60).padStart(2,'0')].join(':')+'.'+String(ms%1000).padStart(3,'0');};
  const fields=[['visual','画面与动作'],['shotSize','景别'],['camera','运镜'],['dialogue','对白与声音']];
  const videoNodes=s=>(s.ctx.getNodes?.()||s.ctx.nodes).filter(n=>n.type==='video'&&n.assetId);
  function notes(s){if(!s.record||s.index==null)return;const shot=s.record.shots[s.index];for(const [k] of fields)shot[k]=s.q('[data-note='+k+']').value;}
  function save(s){
    if(!s.dirty)return Promise.resolve();
    notes(s);
    const value={...s.original,records:{...s.records},selected:s.source?.id||''};
    return Promise.resolve(s.ctx.saveState(value)).then(()=>{s.dirty=false;});
  }
  function change(s){s.dirty=true;clearTimeout(s.saveTimer);s.saveTimer=setTimeout(()=>save(s).catch(e=>{s.message.textContent=e.message;}),450);}
  function list(s){
    const videos=videoNodes(s);
    s.picker.innerHTML=videos.map(n=>'<option value="'+escape(n.id)+'">'+escape(n.title||'视频')+'</option>').join('')||'<option value="">尚无本地视频</option>';
    if(s.source)s.picker.value=s.source.id;
  }
  function shotInfo(s,i,seek=true){
    if(!s.record)return;
    notes(s);s.index=i;
    const shot=s.record.shots[i],wrapper=s.q('.sa-detail');
    wrapper.hidden=false;
    s.q('.sa-meta').textContent='镜 '+shot.number+'　'+stamp(shot.start)+' – '+stamp(shot.end)+'　'+shot.duration.toFixed(3)+' 秒';
    for(const [k] of fields)s.q('[data-note='+k+']').value=shot[k]||'';
    s.el.querySelectorAll('[data-shot]').forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
    if(seek&&s.player.readyState>=1)s.player.currentTime=shot.start;
  }
  function draw(s){
    s.index=null;
    const r=s.record, rows=s.q('.sa-shots');
    rows.replaceChildren();s.q('.sa-detail').hidden=!r;s.q('[data-sa=nodes]').disabled=!r;
    if(!r){
      s.q('.sa-sub').textContent=s.source?'点击检测后可逐镜记录景别、运镜和声音。':'请从画布选择已有的视频，或导入本地文件。';
      return;
    }
    s.q('.sa-sub').textContent=r.shots.length+' 个候选镜头 · '+stamp(r.start)+' – '+stamp(r.end)+(r.hasAudio?' · 含音轨':' · 无音轨');
    rows.innerHTML=r.shots.map(shot=>'<button data-shot="'+(shot.number-1)+'" class="sa-shot">'+(shot.asset?'<img loading="lazy" alt="" src="'+escape(shot.asset.url)+'">':'<span>无取帧</span>')+'<span><b>镜 '+shot.number+'</b><small>'+stamp(shot.start)+' · '+shot.duration.toFixed(2)+' 秒</small></span></button>').join('');
    if(r.shots.length)shotInfo(s,0,false);
  }
  function selectSource(s,id){
    s.source=videoNodes(s).find(n=>n.id===id)||null;
    s.player.pause();s.stopAt=null;
    if(s.source)s.player.src=s.source.asset?.url||'/api/assets/'+encodeURIComponent(s.source.assetId)+'/content';
    else{s.player.removeAttribute('src');s.player.load();}
    s.record=s.source?s.records[s.source.id]:null;
    if(s.record?.sourceId!==s.source?.assetId)s.record=null;
    const r=s.record;
    s.q('.sa-threshold').value=r?.threshold??.25;s.q('.sa-gap').value=r?.minLength??.25;
    s.q('.sa-start').value=r?.start??0;s.q('.sa-end').value=r?.end??'';
    s.q('[data-sa=detect]').disabled=!s.source;draw(s);
  }
  function sourceRows(r){return r.shots.map(s=>({title:'镜 '+s.number,duration:s.duration,scene:'',shotSize:s.shotSize,visual:s.visual,camera:s.camera,dialogue:s.dialogue,prompt:'',start:s.start,end:s.end,sampleTime:s.sampleTime,...(s.assetId?{assetId:s.assetId}:{})}));}
  function toNodes(s){
    notes(s);const r=s.record,source=s.source;
    if(!r||!source)return;
    const key=[source.id,r.start,r.end,r.threshold,r.minLength].join('-');
    const all=s.ctx.getNodes?.()||s.ctx.nodes;
    const existing=all.filter(n=>n.analysisOrigin?.key===key),index=new Map(existing.map(n=>[n.analysisOrigin.shot,n]));
    const rows=sourceRows(r);
    const rootPatch={title:'拉片分镜 · '+source.title,rows,text:rows.map((v,i)=>v.title+'　'+stamp(v.start)+' – '+stamp(v.end)+(v.visual?'　'+v.visual:'')).join('\n'),
      analysisOrigin:{key,shot:-1,sourceId:source.id}};
    const patch=(shot)=>({title:'镜 '+shot.number+' · '+stamp(shot.start),assetId:shot.assetId,asset:shot.asset,
      text:[shot.visual,shot.shotSize,shot.camera,shot.dialogue].filter(Boolean).join('\n'),analysisOrigin:{key,shot:shot.number,sourceId:source.id,start:shot.start,end:shot.end,sampleTime:shot.sampleTime}});
    if(!existing.length&&s.ctx.addGraph){
      const nodes=[{id:'table',type:'script',x:0,y:0,...rootPatch}],edges=[];
      r.shots.forEach((shot,i)=>{if(!shot.asset)return;const id='frame-'+i;nodes.push({id,type:'image',x:310+(Math.floor(i/8)*300),y:(i%8)*215,...patch(shot)});edges.push({id:'edge-'+i,from:'table',to:id});});
      if(!s.ctx.addGraph({nodes,edges,groups:[],sourceIds:[source.id]}))throw Error('画布未接收拉片结果。');
    }else{
      let root=index.get(-1);
      if(root)s.ctx.updateNode(root.id,rootPatch);else root=s.ctx.addNode('script',rootPatch,[source.id]);
      r.shots.forEach(shot=>{if(!shot.asset)return;const previous=index.get(shot.number);if(previous)s.ctx.updateNode(previous.id,patch(shot));else s.ctx.addNode('image',patch(shot),[root.id]);});
    }
    s.message.textContent='已写入分镜表和 '+r.shots.filter(v=>v.asset).length+' 个实拍帧节点。';
  }
  function structure(){return '<header class="sa-head"><div><h2>视频拉片</h2><small class="sa-sub"></small></div>'+button('close','保存并关闭')+'</header><div class="sa-toolbar">'+
    form('视频节点','<select class="sa-source"></select>')+button('import','导入视频')+'<input type="file" class="sa-file" accept="video/*,.mkv,.mov,.mp4,.m4v,.webm" hidden></div>'+
    '<div class="sa-settings">'+form('检测阈值','<input title="越低越容易检测较小的变化" class="sa-threshold" type="number" min=".01" max=".99" step=".01" value=".25">')+
    form('最短镜头 / 秒','<input class="sa-gap" type="number" min="0" max="10" step=".01" value=".25">')+
    form('起点 / 秒','<input class="sa-start" type="number" min="0" step=".001" value="0">')+
    form('终点 / 秒','<input class="sa-end" type="number" min=".001" step=".001" placeholder="至片尾">')+
    button('detect','检测镜头','sa-accent')+'</div><div class="sa-body"><div class="sa-shots" aria-label="检测到的镜头"></div><main><video class="sa-player" controls playsinline preload="metadata"></video><section class="sa-detail" hidden><div class="sa-line"><strong class="sa-meta"></strong>'+button('play','播放此镜')+'</div><div class="sa-notes">'+fields.map(([k,label])=>form(label,'<textarea maxlength="4000" data-note="'+k+'" rows="2"></textarea>')).join('')+'</div></section></main></div><footer><p role="status"></p>'+button('nodes','生成或更新分镜节点','sa-accent')+'</footer>';}
  async function open(ctx){
    if(active?.el.open)return;
    const el=document.createElement('dialog');el.className='sa-window';el.setAttribute('aria-label','视频拉片');el.innerHTML=structure();
    const original=ctx.getState?.()||ctx.state||{},s={el,ctx,original,records:{...original.records},q:q=>el.querySelector(q),index:null,dirty:false,waiting:false};
    active=s;s.player=s.q('.sa-player');s.message=s.q('[role=status]');s.picker=s.q('.sa-source');
    const videos=videoNodes(s);
    list(s);selectSource(s,ctx.options?.sourceNodeId||ctx.selectedIds?.find(id=>videos.some(v=>v.id===id))||original.selected||videos[0]?.id);list(s);
    document.body.append(el);el.showModal();
    s.player.ontimeupdate=()=>{if(s.stopAt!=null&&s.player.currentTime>=s.stopAt){s.player.pause();s.stopAt=null;}};
    s.picker.onchange=async()=>{try{await save(s);selectSource(s,s.picker.value);change(s);s.message.textContent='';}catch(e){s.message.textContent=e.message;}};
    el.querySelector('.sa-notes').oninput=()=>change(s);
    async function act(a){
      if(a==='close'){await save(s);await ctx.flush?.();el.close();return;}
      if(a==='import'){s.q('.sa-file').click();return;}
      if(a==='play'&&s.record){const shot=s.record.shots[s.index];s.stopAt=shot.end;s.player.currentTime=shot.start;await s.player.play();return;}
      if(a==='nodes'){toNodes(s);await save(s);await ctx.flush?.();return;}
      if(a==='detect'){
        await save(s);await ctx.flush?.();
        const f=(q,optional)=>{const v=s.q(q).value;if(v===''&&optional)return null;if(v===''||!Number.isFinite(Number(v)))throw Error('请检查检测参数。');return Number(v);};
        const options={projectId:ctx.projectId,nodeId:s.source.id,threshold:f('.sa-threshold'),minLength:f('.sa-gap'),start:f('.sa-start'),end:f('.sa-end',true)};
        if(s.record?.shots.some(v=>fields.some(([k])=>v[k]))){
          if(!s.pendingReplace||JSON.stringify(options)!==s.pendingReplace){s.pendingReplace=JSON.stringify(options);s.message.textContent='重新检测将替换此视频的当前批注。再次点击「检测镜头」确认。';return;}
        }
        s.pendingReplace=null;s.message.textContent='正在本地分析画面变化并提取每镜代表帧…';
        const result=await ctx.api('/api/analysis/detect','POST',options);
        s.records[s.source.id]=result;s.record=result;draw(s);s.dirty=true;await save(s);await ctx.flush?.();
        s.message.textContent='检测完成。画面变化可能来自闪光、运动或转场，请播放候选镜头核对。';
      }
    }
    async function job(fn){
      if(s.waiting)return;s.waiting=true;s.picker.disabled=true;el.classList.add('sa-busy');
      try{await fn();}catch(e){s.message.textContent=e.message||'操作未完成。';}finally{s.waiting=false;s.picker.disabled=false;el.classList.remove('sa-busy');}
    }
    el.onclick=e=>{const shot=e.target.closest('[data-shot]');if(shot&&!s.waiting){s.stopAt=null;s.player.pause();shotInfo(s,Number(shot.dataset.shot));return;}const b=e.target.closest('[data-sa]');if(b)job(()=>act(b.dataset.sa));};
    s.q('.sa-file').onchange=e=>job(async()=>{const input=e.target,file=input.files[0];if(!file)return;s.message.textContent='正在导入 '+file.name+'…';
      await save(s);const a=await ctx.api('/api/assets?name='+encodeURIComponent(file.name),'POST',file,true);
      if(!a.type.startsWith('video/'))throw Error('该文件没有可识别的视频格式。');
      const added=ctx.addNode('video',{title:file.name,assetId:a.id,asset:a});await ctx.flush?.();list(s);s.picker.value=added.id;selectSource(s,added.id);input.value='';s.message.textContent='视频已导入。';});
    el.oncancel=e=>{e.preventDefault();job(()=>act('close'));};
    await new Promise(resolve=>el.addEventListener('close',()=>{clearTimeout(s.saveTimer);s.player.pause();s.player.removeAttribute('src');s.player.load();if(active===s)active=null;el.remove();resolve();},{once:true}));
  }
  return {open,isBusy:()=>Boolean(active?.waiting),flush:async()=>{if(active){clearTimeout(active.saveTimer);await save(active);}}};
})();

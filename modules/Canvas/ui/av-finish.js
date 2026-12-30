(() => {
  'use strict';
  const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  const mediaURL=id=>'/api/assets/'+encodeURIComponent(id)+'/content';
  const labels={upscale:'视频高清放大',interpolate:'运动插帧慢放',clay:'视频转白模',audio:'音频精修'};
  const notes={
    upscale:'使用本机 Lanczos 重采样和可调锐化，保持画幅比例，输出 H.264 MP4。',
    clay:'在本机逐帧估算深度，用石膏白模的光影呈现原片动作与明暗。保留原声，输出新 MP4。可先选几秒试看片段。',
    interpolate:'通过相邻帧的运动估计生成中间帧，保调放慢原声。画面长边最高 1920 像素，每次最多处理 10 分钟源素材。快速遮挡或转场处可能出现重影。',
    audio:'以 48 kHz 输出，可单独从视频提取音轨。变速保留音高；峰值限幅可避免增益过大产生数字削波。'
  };
  let session=null;
  async function open(ctx){
    if(session){session.focus();return;}
    const d=el('dialog',null,'studio-av');d.setAttribute('aria-label','音视频精修');
    d.innerHTML=`<header><strong>音视频精修</strong><button data-av="close">完成</button></header>
    <div class="av-main"><section class="av-watch"><label>素材来源<div class="av-source"><select data-av="source" aria-label="选择素材"></select><button data-av="browse">素材库</button></div></label><div data-av="picker" hidden><input type="search" data-av="q" placeholder="搜索本地音视频"><select data-av="results" aria-label="库中素材"></select><button data-av="choose">使用</button></div><div data-av="preview"></div><span class="av-stats" data-av="stats"></span></section>
    <section><fieldset data-av="config"><label>处理工具<select data-av="mode"></select></label><p class="av-hint" data-av="hint"></p><div class="av-pair"><label>入点（秒）<input type="number" min="0" step=".001" data-av="start"></label><label>出点（秒）<input type="number" min=".001" step=".001" data-av="end"></label></div><div data-av="form"></div></fieldset></section></div>
    <footer><span class="av-status" aria-live="polite" data-av="status"></span><a download data-av="download" hidden>下载结果</a><button data-av="cancel" hidden>取消处理</button><button data-av="render" class="av-primary">生成结果节点</button></footer>`;
    document.body.append(d);d.showModal();session=d;
    const a=key=>d.querySelector('[data-av="'+key+'"]');
    const list=new Map(),sourceNodes=new Map();
    for(const n of ctx.nodes||[]){const m=ctx.assetOf?.(n)||n.asset;if(m?.id&&/^(audio|video)\//.test(m.type||'')){list.set(m.id,m);if(!sourceNodes.has(m.id)||(ctx.selectedIds||[]).includes(n.id))sourceNodes.set(m.id,n.id);}}
    const prior=ctx.getState?.()||{};
    const picked=(ctx.selectedIds||[]).map(id=>(ctx.nodes||[]).find(n=>n.id===id)).filter(Boolean).map(n=>ctx.assetOf?.(n)||n.asset).find(m=>list.has(m?.id));
    const explicit=ctx.options?.assetId;
    if(explicit&&ctx.options.sourceNodeId)sourceNodes.set(explicit,ctx.options.sourceNodeId);
    const first=(list.has(explicit)?explicit:null)||picked?.id||(list.has(prior.lastAsset)?prior.lastAsset:null)||list.keys().next().value;
    const selectOption=(select,v,label)=>{const o=el('option',label);o.value=v;select.append(o);};
    let info=null,source=null,job='',closed=false,probing=0,listSeq=0,rendering=false,cancelling=false;
    let finishDialog;const done=new Promise(r=>finishDialog=r);
    const status=m=>a('status').textContent=m||'';
    const fail=e=>{status(e?.message||String(e));};
    const api=(action,p)=>ctx.api('/api/av/'+action,'POST',p);
    const stored={upscale:{longEdge:1920,sharpness:.55},interpolate:{speed:.5,fps:30},clay:{longEdge:1080},audio:{speed:1,gainDb:0,fadeIn:0,fadeOut:0,format:'wav'}};
    for(const k of Object.keys(stored))Object.assign(stored[k],prior[k]||{});
    function selectSourceList(id){a('source').replaceChildren();if(!list.size)selectOption(a('source'),'','请从素材库选择');for(const m of list.values())selectOption(a('source'),m.id,m.name);if(id)a('source').value=id;}
    function stats(value,title){
      a('stats').textContent=[title,value.hasVideo?value.width+' × '+value.height:null,value.duration.toFixed(2)+' 秒',value.hasAudio?'有音轨':null].filter(Boolean).join('　');
    }
    function viewer(asset,result=false){
      const box=a('preview');for(const player of box.querySelectorAll('video,audio')){player.pause();player.removeAttribute('src');player.load();}
      box.replaceChildren();a('stats').textContent='';if(!asset)return;
      const video=asset.type.startsWith('video');const m=el(video?'video':'audio',null,video?'av-video':'av-audio');
      m.controls=true;m.playsInline=true;m.preload='metadata';m.src=mediaURL(asset.id)+(video?'#t=0.001':'');box.append(m);
      if(result){
        a('stats').textContent='结果预览';
        api('probe',{assetId:asset.id}).then(value=>{
          if(!closed&&box.contains(m))stats(value,'结果预览');
        }).catch(()=>{if(!closed&&box.contains(m))a('stats').textContent='结果预览 · '+asset.name;});
      }
    }
    function field(mode,key,label,options,bounds){
      const l=el('label',label);const inp=el(options?'select':'input');inp.setAttribute('aria-label',label);inp.dataset.setting=key;
      if(options){for(const [val,title] of options)selectOption(inp,val,title);}
      else{inp.type='number';for(const [k,v] of Object.entries(bounds))inp.setAttribute(k,v);}
      inp.value=stored[mode][key];inp.onchange=()=>{stored[mode][key]=key==='format'?inp.value:Number(inp.value);};l.append(inp);return l;
    }
    function form(){
      const mode=a('mode').value;a('hint').textContent=notes[mode]||'';const f=a('form');f.replaceChildren();if(!mode)return;
      a('render').textContent=mode==='clay'?'转换为白模视频':'生成结果节点';
      if(mode==='clay')f.append(field(mode,'longEdge','输出长边上限',[[720,'720 px'],[1080,'1080 px'],[1440,'1440 px'],[1920,'1920 px']]));
      if(mode==='upscale')f.append(field(mode,'longEdge','输出长边',[[1280,'1280 px'],[1920,'1920 px'],[2560,'2560 px'],[3840,'3840 px']]),field(mode,'sharpness','锐化强度',null,{min:0,max:1.5,step:.05}));
      if(mode==='interpolate')f.append(field(mode,'speed','慢放速度',[[.25,'¼ 倍'],[.5,'½ 倍'],[.75,'¾ 倍'],[1,'原速插帧']]),field(mode,'fps','输出帧率',[[24,'24 fps'],[30,'30 fps'],[60,'60 fps']]));
      if(mode==='audio'){
        f.append(field(mode,'speed','保调速度',[[.25,'.25×'],[.5,'.5×'],[.75,'.75×'],[1,'1×'],[1.25,'1.25×'],[1.5,'1.5×'],[2,'2×'],[3,'3×'],[4,'4×']]),field(mode,'gainDb','增益（dB）',null,{min:-60,max:18,step:.5}));
        const pair=el('div',null,'av-pair');pair.append(field(mode,'fadeIn','淡入（输出秒数）',null,{min:0,max:3600,step:.05}),field(mode,'fadeOut','淡出（输出秒数）',null,{min:0,max:3600,step:.05}));f.append(pair,field(mode,'format','输出格式',[['wav','WAV · 24-bit PCM'],['m4a','M4A · AAC 256 kb/s']]));
      }
    }
    async function choose(id,preferred){
      const request=++probing;preferred=preferred||a('mode').value;source=list.get(id)||null;info=null;a('download').hidden=true;a('mode').replaceChildren();a('config').disabled=true;a('render').disabled=true;viewer(source);form();
      if(!source){status('请先选择视频或音频。');return;}
      status('正在读取素材…');const value=await api('probe',{assetId:source.id});if(closed||request!==probing)return;info=value;
      stats(value,'原素材');
      a('start').value=0;a('end').value=Number(value.duration.toFixed(3));a('start').max=a('end').max=value.duration+.001;
      if(value.hasVideo)for(const mode of ['upscale','interpolate','clay'])selectOption(a('mode'),mode,labels[mode]);if(value.hasAudio)selectOption(a('mode'),'audio',labels.audio);
      if([...a('mode').options].some(o=>o.value===preferred))a('mode').value=preferred;
      a('config').disabled=!a('mode').options.length;a('render').disabled=!a('mode').options.length;form();status('');
    }
    async function browse(){
      const seq=++listSeq;const r=await ctx.api('/api/assets?limit=150&q='+encodeURIComponent(a('q').value));
      if(seq!==listSeq||closed)return;
      const display=a('results');display.replaceChildren();
      for(const m of r.assets||[])if(/^(audio|video)\//.test(m.type)){list.set(m.id,m);selectOption(display,m.id,m.name);}
      a('choose').disabled=!display.options.length;
    }
    a('browse').onclick=()=>{a('picker').hidden=!a('picker').hidden;if(!a('picker').hidden)browse().catch(fail);};
    let searchTimer;a('q').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>browse().catch(fail),200);};
    a('choose').onclick=()=>{const id=a('results').value;if(!id)return;selectSourceList(id);a('picker').hidden=true;choose(id).catch(fail);};
    a('source').onchange=()=>choose(a('source').value).catch(fail);a('mode').onchange=form;
    const save=()=>ctx.saveState?.({...stored,lastAsset:source?.id,lastMode:a('mode').value});
    async function render(){
      if(!info||rendering)return;
      const start=Number(a('start').value),end=Number(a('end').value),mode=a('mode').value;
      if(!a('start').value||!a('end').value||start<0||end<=start||end>info.duration+.06)throw Error('请检查素材入点和出点。');
      if(!a('config').checkValidity()){a('config').reportValidity();return;}
      const params={...stored[mode],mode,assetId:source.id,start,end};
      rendering=true;cancelling=false;a('cancel').disabled=false;
      try{
        for(const k of ['render','config','source','browse','choose'])a(k).disabled=true;
        a('picker').hidden=true;a('download').hidden=true;a('cancel').hidden=false;
        if(mode==='clay')status('正在准备白模转换…');
        const src=source;const begin=await api('render',params);job=begin.id;
        if(cancelling)await requestCancel();
        for(;;){const r=await api('status',{id:job});
          const pct=Number.isFinite(r.progress)&&r.state==='running'?' · '+Math.round(r.progress*100)+'%':'';
          status(r.message+pct);
          if(r.state==='done'){const output=r.asset;const srcNode=sourceNodes.get(src.id);
            await ctx.addNode(output.type.startsWith('video')?'video':'audio',{title:output.name,assetId:output.id,asset:output},srcNode?[srcNode]:[]);
            list.set(output.id,output);await save();await ctx.flush?.();viewer(output,true);
            a('download').hidden=false;a('download').href=mediaURL(output.id)+'?download=1';a('download').download=output.name;status('已生成结果节点');return;}
          if(r.state==='cancelled')return;
          if(r.state==='failed')throw Error(r.message);
          await new Promise(r=>setTimeout(r,350));}
      }finally{job='';rendering=false;cancelling=false;a('cancel').hidden=true;for(const k of ['render','config','source','browse','choose'])a(k).disabled=false;}
    }
    async function requestCancel(){
      cancelling=true;a('cancel').disabled=true;status('正在取消…');
      if(!job)return;
      try{await api('cancel',{id:job});}
      catch(error){cancelling=false;a('cancel').disabled=false;fail(error);}
    }
    a('render').onclick=()=>render().catch(fail);a('cancel').onclick=requestCancel;
    async function close(){if(rendering){status('处理仍在进行，可先取消。');return;}document.activeElement?.blur();await save();await ctx.flush?.();closed=true;clearTimeout(searchTimer);viewer(null);d.close();d.remove();session=null;finishDialog();}
    a('close').onclick=()=>close().catch(fail);d.oncancel=e=>{e.preventDefault();close().catch(fail);};
    selectSourceList(first);choose(first,ctx.options?.mode||prior.lastMode).catch(fail);
    return done;
  }
  window.StudioAV={open};
})();

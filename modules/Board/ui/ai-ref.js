/* Reference choices live in the export job only. Original tracks remain editable. */
window.AIReference=(()=>{
 const presets={
  camera:['纯运镜','off','original',false],
  acting:['人物动作','full','wide',true],
  positions:['人物走位','marks','wide',true],
  full:['完整预演','full','original',false]
 };
 let request,raf=0;
 function stop(){cancelAnimationFrame(raf);raf=0}
 function open(){
  stop();stopPlay();window.Cine?.pause();
  if(view==='stage'){BoardStage.commit();BoardStage.pause();t=BoardStage.phase()}
  const shot=current(),actors=[...BoardRender.castFor(shot),...(shot.stage?.objects||[]).filter(BoardRender.isActor)];
  const plate=shot.imageMode==='plate'&&shotImageURL(shot);
  const [w,h]=nowAspect();let phase=t,source,stamp;
  const choices=(label,id,opts)=>`<label>${label}<select id="ref-${id}">${opts.map(([key,val])=>`<option value="${E(key)}">${E(val)}</option>`).join('')}</select></label>`;
  mkModal('reference','AI 参考视频',`<section class="refBox">
    <div class="refTypes">${Object.entries(presets).map(([k,v])=>`<button data-ref-type="${k}" ${!actors.length&&['acting','positions'].includes(k)?'disabled':''}>${v[0]}</button>`).join('')}</div>
    <div class="refPreview"><canvas width="${w}" height="${h}"></canvas></div>
    <div class="refTime"><button class="btn" id="ref-play">▶ 播放</button><input type="range" min="0" max="1000" step="1" aria-label="查看参考帧"><output></output></div>
    <div class="refOptions">
    ${choices('摄影机','camera',[['original','保留本镜运镜'],['wide','固定全景 · 覆盖走位'],['locked','固定在指定帧']])}
    ${choices('人物表现','people',[['full','完整动作'],['marks','仅走位标记'],['off','隐藏人物']])}
    ${choices('布景','set',[['scene','保留场景和道具'],['clean','素色摄影棚']])}
    ${choices('出镜人物','actor',[['','全部人物'],...actors.map((a,i)=>[a.id,(i+1)+' · '+(a.name||'角色')])])}
    </div><div class="refLock"><button class="btn">锁定当前机位</button><span></span></div>
    <div class="refNote"></div>
    <small>${E(project.aspect)}　·　${w} × ${h}　·　24 fps　·　无声 MP4　·　只导出到本机</small>
    </section>`,button('取消','close','','btn bare')+'<button class="btn primary" data-export="reference">导出参考视频</button>');
  const el=$('.refBox'),cv=el.querySelector('canvas'),seek=el.querySelector('input'),play=$('#ref-play');
  const camera=$('#ref-camera'),people=$('#ref-people'),set=$('#ref-set'),actor=$('#ref-actor');
  let lock=t;
  const render=()=>{
    seek.value=Math.round(phase*1000);el.querySelector('output').textContent=(phase*shot.duration).toFixed(2)+' / '+secs(shot.duration)+' s';
    BoardRender.draw(cv,source,phase,request.clean?null:imageFor(shot));
  };
  const update=()=>{
    if(people.value==='off'&&camera.value==='wide')camera.value='locked';
    camera.options[1].disabled=people.value==='off'||!actors.length;
    actor.disabled=people.value==='off'||!actors.length;people.disabled=!actors.length;
    const clean=set.value==='clean';
    const same=Object.entries(presets).find(([,p])=>people.value===p[1]&&camera.value===p[2]&&clean===p[3]);
    const preset=same?.[0]||'custom';
    request={people:people.value,camera:camera.value,actor:actor.disabled?'':actor.value,clean,frame:lock,preset};
    source={...shot,_ai:request};
    for(const b of el.querySelectorAll('[data-ref-type]'))b.classList.toggle('on',b.dataset.refType===preset);
    $('.refLock').hidden=camera.value!=='locked';
    $('.refLock span').textContent='机位取自 '+(lock*shot.duration).toFixed(2)+' 秒';
    const warning=plate&&!clean?'底图中已有的人物无法单独隐藏。换成素色摄影棚可移除整张底图。':'';
    const help=people.value==='off'?'隐藏分镜演员，保留摄影机轨迹与注视目标。':people.value==='marks'?'用色标代替肢体表演，保留移动方向、起止和停顿。':'保留演员姿态与步态。固定全景可看清完整路线和脚下动作。';
    $('.refNote').textContent=(warning||(!actors.length?'本镜没有独立的人物图层。':'')||help)+(clean&&people.value==='off'?' 画面仅保留地面网格。':'');
    render();
  };
  function choose(k){
    const [,a,b,c]=presets[k];people.value=a;camera.value=b;set.value=c?'clean':'scene';actor.value='';update();
  }
  function pause(){stop();play.textContent='▶ 播放'}
  for(const b of el.querySelectorAll('[data-ref-type]'))b.onclick=()=>choose(b.dataset.refType);
  for(const select of el.querySelectorAll('select'))select.onchange=()=>{if(select===camera&&camera.value==='locked')lock=phase;update()};
  $('.refLock button').onclick=()=>{pause();lock=phase;update()};
  seek.oninput=()=>{pause();phase=+seek.value/1000;render()};
  play.onclick=()=>{
    if(raf){pause();return}
    if(phase>=1)phase=0;stamp=performance.now();play.textContent='Ⅱ 暂停';
    const tick=now=>{
      if(!el.isConnected||!$('#modal').open){stop();return}
      phase=Math.min(1,phase+(now-stamp)/(shot.duration*1000));stamp=now;render();
      if(phase===1)pause();else raf=requestAnimationFrame(tick);
    };raf=requestAnimationFrame(tick)
  };
  choose(actors.length?'full':'camera');
  $('#modal').addEventListener('close',stop,{once:true});
 }
 return {open,settings(){stop();return request}};
})();

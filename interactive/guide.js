// Editor-only guide. It does not use the project store, the current graph,
// the undo stack or the live coverage counters. Evaluating the module does not
// read the DOM or storage, so it can also be loaded in an isolated Node VM.
const FilmGuide = (() => {
  'use strict';
  const key='yingzhi.guide.1';
  const lessons=[
    {
      name:'项目与备份',symbol:'folder',title:'先留一份能继续编辑的原稿',
      targets:['#projectSwitch'],
      text:'点项目名可新建、切换或导入工程。准备改写已有故事时，先选「另存副本」或「备份与恢复」。',
      note:'本地备份随工作台数据保存。换设备前，另行导出工程 JSON。'
    },
    {
      name:'章节大纲',symbol:'book',title:'按章节组织故事',
      targets:['#left .section-head [data-do="chapterEdit"]','#left .chapter-row button','#surface [data-do="toggleLeft"]'],
      text:'点「章节大纲」旁的加号建章，点章名切换画布。输入节点名中的词或一句台词，可以搜索节点。',
      note:'章节顺序用于整理。跨章播放还需要在出口中指定下一章的节点。',
      alt:'大纲已收起。结束引导后，点这里展开，再用标题旁的加号建章。'
    },
    {
      name:'新增节点',symbol:'fork',title:'搭一个最小的分支',
      targets:['#left .tiles [data-id="choice"]','#surface .canvas-tools [data-do="addMenu"]','#header [data-do="canvas"]'],
      text:'从节点库加一个「选择」，再加两个「结局」。选中选择节点，为两项分别写上玩家要做的事。',
      note:'开场也要接到选择节点。选中开场，可在右侧先写第一句话。',
      alt:'通过画布的「添加节点」菜单也能找到这三张卡片。'
    },
    {
      name:'出口连线',symbol:'canvas',title:'把每个选项接到下一幕',
      targets:['#world .node.selected .port.out','#world .node .port.out','#inspector .target-line select','#surface [data-do="fit"]','#header [data-do="canvas"]'],
      text:'从卡片右侧圆点拖到目标卡片，或依次点圆点、目标卡片。让两条选项分别通往不同的结局。',
      note:'右键圆点可断开。右侧「出口与连线」里的下拉框也能指定目标。',
      alt:'画面中暂未显示出口。点「适应画布」或按 F，找到有出口的卡片。'
    },
    {
      name:'素材与片段',symbol:'image',title:'把本地画面放进剧情',
      targets:['#header [data-do="media"]'],
      text:'导入本机能解码和保存的图片、视频或音频。选中剧情节点后，可在素材库绑定首段，或追加到媒体序列。',
      note:'图片手动换段，音视频播完切到下一段。「内容 → 编辑字幕」可自动分句、设置显示和消失秒数。'
    },
    {
      name:'设定库',symbol:'library',title:'让故事记住一枚保险丝',
      targets:['#header [data-do="library"]'],
      text:'在「道具」里新建保险丝，初始设为未持有。角色和场景用于标注，线索与变量记录状态，数值可累加或比较。',
      note:'同一枚保险丝可以在一处获得，在另一处检查。下一步给节点加规则。'
    },
    {
      name:'条件与效果',symbol:'diamond',title:'区分获得道具和使用道具',
      targets:['#inspector .property-tabs [data-id="rules"]','#right .section-head','#surface [data-do="toggleRight"]','#header [data-do="library"]'],
      text:'给开场加「进入效果」获得保险丝。给「点亮备用灯」选项加上持有保险丝的条件，出口效果再将它移除。',
      note:'进入效果先执行。选项的所有条件满足才可点击，跳转前再执行出口效果。',
      alt:'打开右侧节点属性，选中一张卡片，切到「出口」设置进入效果和连线。'
    },
    {
      name:'画面热区',symbol:'target',title:'让画面里的物体可以点击',
      targets:['#inspector .seq-hotspot-btn','#left .tiles [data-id="explore"]','#surface [data-do="addMenu"]','#header [data-do="media"]'],
      text:'给探索节点绑定图片或视频，打开「编辑画面热区」，逐项框选或绘制多边形，再指定目标。各片段可独立设置。',
      note:'视频可设生效时段和关键帧。跟踪遇到遮挡时，先复核身份，必要时锁定清晰帧并局部重算。',
      alt:'先选中或新建「探索」节点，才能在右侧看到热区入口。'
    },
    {
      name:'声音分轨',symbol:'sound',title:'把对白放到音乐前面',
      targets:['#inspector .property-tabs [data-id="audio"]','#right .section-head','#surface [data-do="toggleRight"]','#header [data-do="media"]'],
      text:'在节点属性的「声音」栏中分别选择背景音乐、对白和音效。展开单轨，可进入「波形裁剪与编排」调整片段。',
      note:'先听清每段对白，再调整音乐压低和恢复。跨节点续播需要下一节点沿用该轨。',
      alt:'选中可停留的剧情节点，打开右侧属性。条件和跳转节点没有声音分轨。'
    },
    {
      name:'预览与存档',symbol:'play',title:'先从头走一遍',
      targets:['#header .split','#header [data-do="play"]'],
      text:'直接预览会从起点按规则播放。点预览旁的箭头，可从选中节点开始，或进入明确标记的调试模式。',
      note:'指定节点从初始值开始。调试可越过选项条件，不计走查，也不能存读档。严格预览和独立播放的存档分开保存。'
    },
    {
      name:'走查覆盖',symbol:'chart',title:'别漏掉失败和超时',
      targets:['#header [data-do="coverage"]'],
      text:'查看真正进入的节点和走过的出口，点未走查项可定位。试一次限时选择不操作，再分别走过 QTE 成功和失败两路。',
      note:'指定节点的严格预览也会计入。即使覆盖已满，仍应从头确认每条主路线。'
    },
    {
      name:'检查与导出',symbol:'download',title:'交付前，准备两份文件',
      targets:['#header [data-do="export"]','#header [data-do="check"]'],
      text:'先点「检查」，定位并修复错误。导出 JSON 供自己继续修改，导出独立 HTML 给观众离线播放。',
      note:'项目文件可能包含未使用的素材。交付前检查素材库，并在目标设备上试播。'
    }
  ];
  let prefs,shown=false,invite=null,dlg=null,view='',index=0,practice,previousFocus=null;
  let restoreScroll=null,watcher=null,frame=0,working=false;
  const doc=()=>globalThis.document;
  const one=(s,root=doc())=>root?.querySelector(s);
  const all=(s,root=doc())=>Array.from(root?.querySelectorAll(s)||[]);
  const num=i=>String(i+1).padStart(2,'0');
  function button(action,text,ic='',cls='',data=''){
    return `<button type="button" data-guide="${action}" class="${cls}" ${data}>${ic?icon(ic,16):''}${text}</button>`;
  }
  const dismissButton=()=>button('exit','','x','fg-icon','aria-label="关闭引导" title="关闭引导（Esc）"');
  function preferences(){
    if(prefs)return prefs;
    let json;
    try{json=JSON.parse(globalThis.localStorage?.getItem(key)||'{}')}catch{}
    const valid=i=>Number.isInteger(i)&&i>=0&&i<lessons.length;
    prefs={seen:json?.seen===true,cursor:valid(json?.cursor)?json.cursor:0,
      read:[...new Set(Array.isArray(json?.read)?json.read.filter(valid):[])],practiced:json?.practiced===true};
    return prefs;
  }
  function remember(){
    const r=preferences();r.seen=true;
    try{globalThis.localStorage?.setItem(key,JSON.stringify(r))}catch{}
  }
  function editing(){
    return !!doc()?.activeElement?.matches?.('input,textarea,select,[contenteditable="true"]');
  }
  function busy(){
    return !one('#app')||one('#modal')?.open||one('#screen')?.hidden===false||
      (typeof drag!=='undefined'&&!!drag)||(typeof connect!=='undefined'&&!!connect);
  }
  function size(){
    const outer=doc().documentElement;
    return {w:outer.clientWidth||globalThis.innerWidth||320,h:outer.clientHeight||globalThis.innerHeight||480};
  }
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
  function box(el){
    const r=el.getBoundingClientRect();
    return {left:r.left,top:r.top,right:r.left+r.width,bottom:r.top+r.height};
  }
  // Determine the visible part of a real control. A panned-off node, an
  // overflow-clipped button and a collapsed panel are not valid spotlights.
  function visible(el,viewport){
    if(!el||el.hidden)return null;
    const r=box(el);
    for(let a=el;a&&a!==doc().body;a=a.parentElement){
      const style=globalThis.getComputedStyle?.(a);
      if(a.hidden||style?.display==='none'||style?.visibility==='hidden'||style?.opacity==='0')return null;
      if(a!==el&&a.matches?.('#surface,#inspector,#left,#right,#tree,#header')){
        const parent=box(a);
        r.left=Math.max(r.left,parent.left);r.top=Math.max(r.top,parent.top);
        r.right=Math.min(r.right,parent.right);r.bottom=Math.min(r.bottom,parent.bottom);
      }
    }
    r.left=Math.max(r.left,0);r.right=Math.min(r.right,viewport.w);
    r.top=Math.max(r.top,0);r.bottom=Math.min(r.bottom,viewport.h);
    if(r.right-r.left<4||r.bottom-r.top<4)return null;
    return r;
  }
  function findTarget(step,viewport,reveal){
    for(const [i,selector] of step.targets.entries()){
      for(const el of all(selector)){
        // The guide never changes chapter, selection, panel visibility,
        // media bindings, zoom, coverage or history to reveal an example.
        const host=el.closest?.('#inspector');
        if(host&&reveal&&!restoreScroll&&host.clientHeight>0){
          const {top,bottom}=box(el),bounds=box(host);
          if(top<bounds.top||bottom>bounds.bottom){
            const old=host.scrollTop;
            host.scrollTop+=top-(bounds.top+bounds.bottom)/2+(bottom-top)/2;
            restoreScroll=()=>{host.scrollTop=old};
          }
        }
        const r=visible(el,viewport);
        if(r)return {r,el,alt:i>=(step.name==='出口连线'?3:1)};
      }
    }
    return null;
  }
  function place(viewport,target,measured){
    const {w,h}=viewport,pad=Math.min(12,w/12,h/12),gap=13;
    const width=Math.max(1,Math.min(measured.width,w-2*pad));
    const height=Math.max(1,Math.min(measured.height,h-2*pad));
    const center=(size,limit)=>Math.max(pad,(limit-size)/2);
    if(!target)return {x:center(width,w),y:center(height,h),width,height};
    const cx=(target.left+target.right)/2,cy=(target.top+target.bottom)/2;
    const available={
      left:target.left-pad-gap,right:w-pad-target.right-gap,
      above:target.top-pad-gap,below:h-pad-target.bottom-gap
    };
    const side=available.left>=available.right?'left':'right';
    const vertical=available.above>=available.below?'above':'below';
    const preferSide=available[side]>=width&&(w>590||available[vertical]<height);
    if(preferSide){
      return {x:side==='right'?target.right+gap:target.left-gap-width,
        y:clamp(cy-height/2,pad,h-pad-height),width,height};
    }
    // In a very short landscape viewport the card can scroll internally.
    // Prefer a narrower side card over clipping the controls in that case.
    if(available[vertical]<145&&available[side]>=230){
      const narrow=Math.min(width,available[side]);
      return {x:side==='right'?target.right+gap:target.left-gap-narrow,
        y:pad,width:narrow,height:h-2*pad};
    }
    const vh=Math.max(1,Math.min(height,available[vertical]));
    return {x:clamp(cx-width/2,pad,w-pad-width),y:vertical==='above'?target.top-gap-vh:target.bottom+gap,width,height:vh};
  }
  function align(reveal=false){
    if(!dlg||view!=='tour')return;
    const card=one('.fg-step',dlg),ring=one('.fg-ring',dlg),note=one('.fg-tip',dlg);
    dlg.dataset.rail='both';
    const step=lessons[index],viewport=size(),focus=findTarget(step,viewport,reveal);
    const r=focus?.r;
    dlg.dataset.rail=focus?.el.closest?.('#left')?'left':focus?.el.closest?.('#right')?'right':'center';
    note.textContent=!focus?'当前布局未显示对应控件。可先记下操作，再退出引导查看。':focus.alt&&step.alt?step.alt:step.note;
    const target=r&&{left:Math.max(3,r.left-5),top:Math.max(3,r.top-5),
      right:Math.min(viewport.w-3,r.right+5),bottom:Math.min(viewport.h-3,r.bottom+5)};
    ring.hidden=!target;
    if(target){
      Object.assign(ring.style,{left:target.left+'px',top:target.top+'px',
        width:target.right-target.left+'px',height:target.bottom-target.top+'px'});
    }
    card.style.width='';card.style.maxHeight='';
    const pos=place(viewport,target,card.getBoundingClientRect());
    Object.assign(card.style,{left:pos.x+'px',top:pos.y+'px',width:pos.width+'px',maxHeight:pos.height+'px'});
  }
  function resize(){
    if(!dlg||view!=='tour'||frame)return;
    if(globalThis.requestAnimationFrame)frame=globalThis.requestAnimationFrame(()=>{frame=0;align()});
    else align();
  }
  function resetSpot(){
    if(frame){globalThis.cancelAnimationFrame?.(frame);frame=0}
    if(restoreScroll){restoreScroll();restoreScroll=null}
  }
  function removeInvite(){
    if(!invite)return;
    invite.remove();invite=null;
    doc().removeEventListener('pointerdown',outside,true);
    doc().removeEventListener('keydown',outside,true);
  }
  function outside(event){
    if(!invite||invite.contains(event.target)&&event.key!=='Escape')return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation()}
    removeInvite();
  }
  function welcome(){
    if(shown||dlg||working||busy()||editing()||preferences().seen)return false;
    shown=true;remember();
    invite=doc().createElement('section');
    invite.id='fg-invite';invite.setAttribute('aria-label','欢迎使用洗小土互动影游');
    invite.innerHTML=`<div class="fg-line"><b>${icon('book',16)} 初次使用洗小土互动影游？</b>${dismissButton()}</div>
      <p>跟着高亮找控件，或先做一条能玩的分支。稍后可从「新手中心」重开。</p>
      <div class="fg-line">${button('center','新手中心','arrow','fg-primary')}${button('lesson','文字教程','book')}</div>`;
    invite.addEventListener('click',click);invite.addEventListener('keydown',e=>e.stopPropagation());
    doc().body.append(invite);
    doc().addEventListener('pointerdown',outside,true);
    doc().addEventListener('keydown',outside,true);
    return true;
  }
  function close(){
    removeInvite();
    if(!dlg)return;
    const el=dlg;dlg=null;view='';practice=null;
    resetSpot();watcher?.disconnect();watcher=null;
    globalThis.removeEventListener?.('resize',resize);
    const focus=previousFocus;previousFocus=null;
    if(el.open)el.close();
    el.remove();
    if(focus?.isConnected&&one('#screen')?.hidden!==false&&!one('#modal')?.open)focus.focus?.({preventScroll:true});
  }
  function open(){
    if(busy()||working||editing()&&!dlg){
      if(!dlg&&typeof toast==='function')toast('请先完成当前输入或操作，再打开新手中心。');
      return false;
    }
    removeInvite();shown=true;remember();
    if(!dlg){
      previousFocus=doc().activeElement;
      dlg=doc().createElement('dialog');
      const el=dlg;el.id='fg-dialog';
      el.setAttribute('aria-labelledby','fg-heading');
      el.addEventListener('cancel',e=>{e.preventDefault();close()});
      el.addEventListener('close',()=>{if(dlg===el)close()});
      el.addEventListener('keydown',keyPress);
      el.addEventListener('pointerdown',e=>e.stopPropagation());
      el.addEventListener('click',click);
      el.addEventListener('change',changed);
      doc().body.append(el);
      if(typeof closePop==='function')closePop();
      if(typeof el.showModal!=='function'){
        close();if(typeof toast==='function')toast('当前环境不支持对话框，请查阅项目使用手册。');return false;
      }
      try{el.showModal()}catch{
        close();
        if(typeof toast==='function')toast('暂时无法显示引导。请先关闭其他对话框。');
        return false;
      }
      globalThis.addEventListener?.('resize',resize);
      if(typeof ResizeObserver==='function'){
        watcher=new ResizeObserver(resize);watcher.observe(one('#app'));
      }
    }
    center();
    return true;
  }
  function redraw(page,body,focusSelector,stay=false){
    const scroll=stay?dlg.scrollTop:0;
    resetSpot();view=page;
    dlg.dataset.view=page;dlg.dataset.rail='both';
    dlg.innerHTML=body;
    dlg.scrollTop=scroll;
    if(!stay)(one(focusSelector,dlg)||one('#fg-heading',dlg))?.focus({preventScroll:true});
  }
  function center(){
    const {read,cursor,practiced}=preferences();
    const partial=read.length>0&&read.length<lessons.length;
    function entry(id,glyph,title,desc){
      return `<button type="button" class="fg-entry" data-guide="${id}">${icon(glyph,21)}
        <span><b>${title}</b><small>${desc}</small></span>${icon('right',15)}</button>`;
    }
    const chapters=['搭起故事','加入互动','试听与交付'].map((name,g)=>
      `<section><h4>${name}</h4>${lessons.slice(g*4,g*4+4).map((step,i)=>{
        const n=g*4+i;
        return `<button type="button" class="fg-topic" data-guide="jump" data-step="${n}">
          <span>${num(n)}</span>${step.name}${read.includes(n)?'<i title="已查看">'+icon('check',14)+'</i>':''}</button>`;
      }).join('')}</section>`).join('');
    redraw('home',`<header class="fg-head">${icon('book',18)}
      <h2 id="fg-heading" tabindex="-1">新手中心</h2>${dismissButton()}</header>
      <section class="fg-hero"><div>
        <h3>第一次创作互动影游</h3>
        <p>从一个选择、两个结局开始，跟着高亮走到交付。</p>
        <div class="fg-line">${button(partial?'resume':'begin',partial?'继续第 '+(cursor+1)+' 步':read.length?'重新引导':'开始引导','arrow','fg-primary')}
        ${partial?button('begin','从头看','','fg-plain'):''}</div></div></section>
      <div class="fg-entries">
        ${entry('exercise','fork',practiced?'再练一次分支':'练习分支',practiced?'已走通两个结局':'在练习区连接两个出口')}
        ${entry('showcase','canvas','新建文字示例副本','《最后一张票》· 一次选择，两个结局')}
        ${entry('lesson','book','文字教程','从修改剧情到导出作品')}
      </div>
      <div class="fg-line fg-catalog"><strong>按操作查找</strong><small>已查看 ${read.length} / ${lessons.length} 步</small></div>
      <div class="fg-topics">${chapters}</div>
      <footer class="fg-home-foot"><small>引导和练习不会改动当前工程。打开示例会新建副本。</small>
        ${button('exit','返回工作台','','fg-plain')}</footer>`,'#fg-heading');
  }
  function tour(n){
    if(!Number.isInteger(n)||n<0||n>=lessons.length)return;
    index=n;
    const prefs=preferences(),step=lessons[n],last=n===lessons.length-1;
    prefs.cursor=n;
    if(!prefs.read.includes(n))prefs.read.push(n);
    remember();
    const jump=`<select aria-label="跳到其他步骤" class="fg-jump">${lessons.map((s,i)=>
      `<option value="${i}" ${i===n?'selected':''}>${num(i)} · ${s.name}</option>`).join('')}</select>`;
    redraw('tour',`<div class="fg-ring" aria-hidden="true"></div>
      <section class="fg-step">
        <div class="fg-line fg-top">${icon(step.symbol,17)}${jump}<small>${n+1} / ${lessons.length}</small>${dismissButton()}</div>
        <div class="fg-progress" aria-hidden="true">${lessons.map((_,i)=>`<i class="${i===n?'here':prefs.read.includes(i)?'read':''}"></i>`).join('')}</div>
        <div class="fg-explain"><h3 id="fg-heading" tabindex="-1">${step.title}</h3><p>${step.text}</p>
        <div class="fg-tip"></div></div>
        <div class="fg-line fg-controls">${button('center','目录','list','fg-plain')}
        ${button('prev','上一步','left','',n===0?'disabled':'')}
        ${button(last?'finish':'next',last?'完成':'下一步',last?'check':'right','fg-primary')}</div>
        <div class="fg-line fg-meta"><small>← → 切换　Esc 退出</small>${button('exit','跳过引导','','fg-plain')}</div>
      </section>`,'#fg-heading');
    align(true);
  }
  function finish(){
    const seen=preferences().read.length;
    redraw('finish',`<header class="fg-head">${icon('book',18)}<h2 id="fg-heading" tabindex="-1">回到创作</h2>${dismissButton()}</header>
      <div class="fg-done"><h3>${seen===lessons.length?'下一步，亲手做个分支':'已查看 '+seen+' / '+lessons.length+' 步'}</h3>
        <p>在练习区接通两条路线，或新建《最后一张票》副本，亲手调整选项、台词和结局。</p>
        <div class="fg-line">${button('exercise','练习分支','fork','fg-primary')}${button('showcase','新建文字示例副本','canvas')}</div>
      </div><footer class="fg-home-foot">${button('center','回到目录','list','fg-plain')}${button('exit','返回工作台')}</footer>`,'#fg-heading');
  }
  // A small, independent project exercises the actual authoring schema,
  // validation, player transitions and distinct-visit coverage. No Vault writes.
  function newExercise(){
    const graph=M.sample(),[,fork,...ends]=graph.nodes;
    graph.nodes=[fork,...ends];graph.start=fork.id;
    for(const exit of fork.exits)exit.target='';
    practice={graph,fork,ends,selected:0,visits:C.emptyCoverage(),ending:null};
    exercise();
  }
  function exercise(stay=false){
    const {graph,fork,ends,selected,visits,ending}=practice;
    const issues=C.validate(graph),linked=fork.exits.every(e=>e.target);
    const valid=linked&&!issues.length;
    const report=C.report(graph,visits);
    const complete=report.endings.hit===ends.length;
    if(complete){preferences().practiced=true;remember()}
    const feedback=complete?'两条路线都已走通。可以换个连法，观察结局怎样变化。':
      valid?'两条出口已接通。试着分别走一遍，观察实际覆盖。':
      linked?'两条路指向了同一个结局。请把其中一项改接到另一个结局。':
      '已选中「'+fork.exits[selected].label+'」。点右侧结局来连线，也可以先在左侧换一个选项。';
    const selectors=fork.exits.map((e,i)=>{
      const j=ends.findIndex(o=>o.id===e.target);
      return `<button type="button" class="fg-branch" data-guide="branch" data-step="${i}" aria-pressed="${selected===i}">
        <b>${num(i)}　${e.label}</b><small>${j>=0?'已接至「'+ends[j].title+'」':'等待连接'}</small></button>`;
    }).join('');
    const endings=ends.map((o,i)=>`<button type="button" data-guide="wire" data-step="${i}" class="fg-ending">
      ${icon('flag',16)}${o.title}</button>`).join('');
    redraw('exercise',`<header class="fg-head">${icon('fork',18)}<h2 id="fg-heading" tabindex="-1">独立练习 · 最后一张票</h2>${dismissButton()}</header>
      <div class="fg-practice">
        <h3>${fork.title}</h3><p class="fg-feedback" role="status">${feedback}</p>
        <div class="fg-boards"><div>${selectors}</div>${icon('arrow',24)}<div>${endings}</div></div>
        <div class="fg-sim">
          <div class="fg-line"><b>试走路线</b><small>已到达 ${report.endings.hit} / 2 个结局</small></div>
          <div class="fg-line">${fork.exits.map((e,i)=>button('walk',e.label,'play','',`data-step="${i}" ${valid?'':'disabled'}`)).join('')}</div>
          <p aria-live="polite">${ending?'<b>'+ending.title+'</b>　'+ending.text:valid?'任选一条路线，看看它会通向哪里。':'接通两个不同的结局后，试走按钮会亮起。'}</p>
        </div>
        <small>练习使用独立数据，关闭后不会写入工程。正式画布可从出口圆点拖线，也可用右侧目标下拉框。</small>
      </div>
      <footer class="fg-home-foot">${button('center','新手中心','left','fg-plain')}${button('reset','重置练习','undo','fg-plain')}
      ${button('exit','返回工作台','','fg-primary')}</footer>`,'#fg-heading',stay);
  }
  function practiceAction(action,n){
    if(!practice||view!=='exercise'||![0,1].includes(n))return;
    const {fork,graph,ends,visits}=practice;
    if(action==='branch')practice.selected=n;
    if(action==='wire'){
      const exit=fork.exits[practice.selected];
      if(exit.target!==ends[n].id){
        exit.target=ends[n].id;
        practice.visits=C.emptyCoverage();practice.ending=null;
      }
      practice.selected=1-practice.selected;
    }
    if(action==='walk'){
      if(C.validate(graph).length)return;
      const session=C.create(graph,{coverage:visits});
      if(!session.choose(fork.exits[n].id)||session.node.type!=='ending')return;
      practice.ending=session.node;
    }
    exercise(true);
    const next=action==='branch'?'wire':action==='wire'?'branch':'walk';
    const target=one(`[data-guide="${next}"][data-step="${next==='branch'?practice.selected:n}"]`,dlg);
    target?.focus({preventScroll:true});
    target?.scrollIntoView?.({block:'nearest'});
  }
  async function external(action){
    if(working)return;
    close();working=true;
    try{
      if(action==='showcase')await openShowcase();
      else await showLesson();
    }catch(err){
      if(typeof toast==='function')toast('未能打开。'+(err?.message||'请稍后重试。'));
    }finally{working=false}
  }
  function click(event){
    const b=event.target.closest?.('[data-guide]');
    if(!b||b.disabled||(!dlg?.contains(b)&&!invite?.contains(b)))return;
    event.stopPropagation();event.preventDefault();
    const action=b.dataset.guide,n=Number(b.dataset.step);
    if(action==='exit')close();
    else if(action==='center'){if(dlg)center();else open()}
    else if(action==='begin')tour(0);
    else if(action==='resume')tour(preferences().cursor);
    else if(action==='next')tour(index+1);
    else if(action==='prev')tour(index-1);
    else if(action==='jump')tour(n);
    else if(action==='finish')finish();
    else if(action==='lesson'||action==='showcase')return external(action);
    else if(action==='exercise'||action==='reset')newExercise();
    else if(action==='branch'||action==='walk'||action==='wire')practiceAction(action,n);
  }
  function changed(e){
    if(view==='tour'&&e.target.classList.contains('fg-jump'))tour(Number(e.target.value));
  }
  function keyPress(e){
    e.stopPropagation();
    if(e.isComposing)return;
    const k=e.key;
    if(k==='Escape'){e.preventDefault();close();return}
    if(e.altKey||e.ctrlKey||e.metaKey){
      if((e.ctrlKey||e.metaKey)&&k.toLowerCase()==='s')e.preventDefault();
      return;
    }
    if(view!=='tour'||e.target.matches?.('select,input,textarea,[contenteditable="true"]'))return;
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(k))return;
    e.preventDefault();
    if(k==='ArrowLeft')tour(index-1);
    else if(k==='ArrowRight')index===lessons.length-1?finish():tour(index+1);
    else tour(k==='Home'?0:lessons.length-1);
  }
  return Object.freeze({welcome,open,close,isOpen:()=>!!dlg});
})();

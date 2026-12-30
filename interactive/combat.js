// Deterministic video battle. The session owns all gameplay; the view only
// translates taps/physical keys and renders its current state.
(()=>{
  'use strict';
  const labels=Object.freeze({strike:'攻击',guard:'格挡',burst:'重击',dodge:'闪避'});
  const defaultIcons=Object.freeze({strike:'attack',guard:'guard',burst:'burst',dodge:'dodge'});
  const defaultIconPaths=Object.freeze({
    up:'M12 19V5m-6 6 6-6 6 6',down:'M12 5v14m-6-6 6 6 6-6',
    left:'M19 12H5m6-6-6 6 6 6',right:'M5 12h14m-6-6 6 6-6 6',
    attack:'M14.5 4.5 19.5 9.5 9 20H4v-5zM13 6l5 5M4 20l4-4',
    guard:'M12 3 5 6v5.5c0 4.6 3 8.4 7 9.5 4-1.1 7-4.9 7-9.5V6z',
    burst:'M13 2 4.5 13.5H11L9.5 22 19.5 10.5H13z',
    dodge:'M4 15c3-5 8-7 15-6m-4-4 4 4-4 4M3 19h9',
    escape:'M14 4h5v16h-5M3 12h11m-4-4 4 4-4 4',
    search:'M16.5 10.5a6 6 0 1 1-12 0 6 6 0 1 1 12 0zm-1.5 4.5 5 5',
    talk:'M20 11.5c0 4.4-3.8 7.5-8.5 7.5-1.4 0-2.8-.3-4-.9L3 19.5l1.2-3.7C3.4 14.6 3 13.1 3 11.5 3 7.1 6.8 4 11.5 4S20 7.1 20 11.5z',
    use:'M12 3v5m0 8v5M3 12h5m8 0h5m-9-3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z'
  });
  const arrowMap=Object.freeze({ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→'});
  const validKey=k=>typeof k==='string'&&(/^[A-Z]$/.test(k)||Object.hasOwn(arrowMap,k));
  const keyText=k=>arrowMap[k]||k;
  const validName=v=>typeof v==='string'&&v.trim().length>=1&&[...v].length<=12&&!/[\r\n\t<>]/.test(v);
  const validIcon=v=>typeof v==='string'&&v.length>0&&(v==='none'||Object.hasOwn(defaultIconPaths,v)||([...v].length<=4&&!/[\r\n\t<>]/.test(v)));
  const validNames=names=>names===undefined||!!names&&typeof names==='object'&&!Array.isArray(names)&&
    Object.entries(names).every(([k,v])=>Object.hasOwn(labels,k)&&validName(v));
  const validIcons=icons=>icons===undefined||!!icons&&typeof icons==='object'&&!Array.isArray(icons)&&
    Object.entries(icons).every(([k,v])=>Object.hasOwn(labels,k)&&validIcon(v));
  const clipLabels=Object.freeze({idle:'待机循环',...labels,hit:'怪物受击',hurt:'我方受击',death:'怪物死亡',defeat:'我方战败'});
  const clipLimit=k=>k==='idle'?Infinity:k==='death'||k==='defeat'?8:4;
  const validCut=q=>!!q&&typeof q==='object'&&!Array.isArray(q)&&Number.isFinite(q.start)&&q.start>=0&&
    (q.end===null||Number.isFinite(q.end)&&q.end>q.start);
  const validCuts=(cuts,clips)=>cuts===undefined||!!cuts&&typeof cuts==='object'&&!Array.isArray(cuts)&&
    Object.entries(cuts).every(([k,cut])=>Object.hasOwn(clips||{},k)&&validCut(cut));
  const validClips=clips=>clips===undefined||!!clips&&typeof clips==='object'&&!Array.isArray(clips)&&
    Object.entries(clips).every(([k,id])=>Object.hasOwn(clipLabels,k)&&typeof id==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(id)&&!(id in Object.prototype));
  const actions=Object.keys(labels);
  const limits={hp:[1,999],enemy:[1,999],damage:[1,999],power:[1,999],interval:[1,10]};
  const cooldown={strike:350,guard:1250,burst:950,dodge:1600};
  const defaults=()=>({hp:100,enemy:120,damage:9,power:27,interval:2.4,
    keys:{strike:'W',guard:'A',burst:'E',dodge:'D'}});
  const valid=c=>!!c&&typeof c==='object'&&!Array.isArray(c)&&
    validClips(c.clips)&&validCuts(c.cuts,c.clips)&&validNames(c.names)&&validIcons(c.icons)&&Object.entries(limits).every(([k,[lo,hi]])=>Number.isFinite(c[k])&&c[k]>=lo&&c[k]<=hi&&(k==='interval'||Number.isInteger(c[k])))&&
    actions.every(k=>validKey(c.keys?.[k]))&&new Set(actions.map(k=>c.keys[k])).size===4;
  const begin=c=>({hp:c.hp,enemy:c.enemy,charge:0,beat:1,defense:'',until:0,clock:0,
    ready:{strike:0,guard:0,burst:0,dodge:0},message:'攻击蓄力 · 红光时格挡或闪避',serial:0});
  function restore(c,record,ms){
    if(!valid(c)||!record||typeof record!=='object')return null;
    const {hp,enemy,charge,beat,defense,until,clock,ready}=record;
    if(![hp,enemy,charge,beat].every(Number.isInteger)||hp<1||hp>c.hp||enemy<1||enemy>c.enemy||
       charge<0||charge>3||beat<1||!['','guard','dodge'].includes(defense)||![until,clock].every(Number.isFinite)||
       clock<0||clock>ms+.01||until<0||until>clock+850||beat!==Math.floor(clock/Math.round(c.interval*1000))+1||
       !actions.every(k=>Number.isFinite(ready?.[k])&&ready[k]>=0&&ready[k]<=clock+cooldown[k]))return null;
    return {...begin(c),hp,enemy,charge,beat,defense,until,clock,ready:{...ready},message:'已恢复战斗'};
  }
  function step(c,s,action,elapsed){
    const now=s.clock=Math.max(s.clock,elapsed),period=Math.round(c.interval*1000);
    const note=txt=>{s.message=txt;s.serial++};
    // The incoming hit at the exact deadline wins over a late input. Draining
    // missed beats also covers a backgrounded player without timer spam.
    while(now>=s.beat*period){
      const t=s.beat++*period;
      if(s.until>=t&&s.defense==='guard'){
        s.charge=Math.min(3,s.charge+1);note('格挡成功 · 能量 +1');
      }else if(s.until>=t&&s.defense==='dodge'){
        s.enemy=Math.max(0,s.enemy-Math.ceil(c.damage/2));note('闪避反击');
        if(!s.enemy)return 'success';
      }else{
        s.hp=Math.max(0,s.hp-c.power);note('受到攻击  −'+c.power);
        if(!s.hp)return 'failure';
      }
      s.defense='';s.until=0;
    }
    if(s.until<now)s.defense='';
    if(!actions.includes(action))return '';
    if(now<s.ready[action])return '';
    if(action==='burst'&&s.charge<3){note('重击需要 3 格能量');return ''}
    if((action==='guard'||action==='dodge')&&s.defense)return '';
    s.ready[action]=now+cooldown[action];
    const labelOf=(c,k)=>c.names?.[k]?.trim()||labels[k];
    if(action==='guard'||action==='dodge'){
      s.defense=action;s.until=now+(action==='guard'?850:540);
      note(action==='guard'?(c.names?.guard?.trim()||'举盾')+' · 迎击充能':labelOf(c,'dodge')+' · 擦身反击');
    }else{
      const heavy=action==='burst',damage=c.damage*(heavy?4:1);
      s.charge=heavy?0:Math.min(3,s.charge+1);
      s.enemy=Math.max(0,s.enemy-damage);
      note(labelOf(c,action)+'命中  −'+damage);
    }
    return s.enemy?'':'success';
  }
  function mount(stage,session,finish,live,onCue){
    const c=session.node.combat,s=session.fight;
    if(!s||!valid(c))return ()=>{};
    const root=document.createElement('div');
    root.className='battle';stage.append(root);
    const ui=(tag,cls,text,parent=root)=>{
      const el=document.createElement(tag);el.className=cls;if(text)el.textContent=text;parent.append(el);return el;
    };
    const top=ui('div','battle-top'),hp=ui('div','battle-stat',null,top);
    const count=ui('strong','battle-time','',top),enemy=ui('div','battle-stat foe',null,top);
    function meter(panel,title,limit){
      const label=ui('b','','',panel),bar=ui('div','battle-meter',null,panel),width=ui('i','','',bar);
      let last=-1;
      return n=>{if(last===n)return;last=n;label.textContent=title+'  '+n+' / '+limit;width.style.transform='scaleX('+n/limit+')'};
    }
    const life=meter(hp,'我方',c.hp),foe=meter(enemy,'敌方',c.enemy);
    const hitLabel=ui('div','battle-hit');
    let enemyBefore=s.enemy,lifeBefore=s.hp;
    const warn=ui('div','battle-warn'),panel=ui('div','battle-controls'),status=ui('div','battle-status',null,panel);
    status.setAttribute('aria-live','polite');
    const keys=ui('div','battle-keys',null,panel),buttons={};
    let raf,disposed=false,last=-1,oldThreat='',lastTime='',lastCharge=-1;
    const close=()=>{
      if(disposed)return;
      disposed=true;cancelAnimationFrame(raf);
      stage.removeEventListener('keydown',keydown,true);
      root.hidden=true;root.inert=true;root.style.visibility='hidden';
      root.dataset.threat='false';
      warn.textContent='';status.textContent='';count.textContent='';
      for(const b of Object.values(buttons))b.disabled=true;
      root.remove();
    };
    // Only a changed cooldown means the action was accepted. Both the
    // button and keyboard handler take this path. The rules run just once.
    function advance(action){
      const before=action&&s.ready[action],enemy=s.enemy,hp=s.hp;
      const changed=action?session.act(action):session.tick();
      const accepted=action&&s.ready[action]!==before;
      const cue=accepted?action:s.enemy<enemy?'hit':s.hp<hp?'hurt':'';
      if(changed||session.error){close();finish(cue);return true}
      if(cue)onCue?.(cue);
      repaint();return false;
    }
    function act(action){
      if(disposed||!live())return;
      advance(action);
    }
    function keydown(e){
      if(disposed||!live()||e.isComposing||e.repeat||e.shiftKey||e.keyCode===229||e.target?.isContentEditable||e.altKey||e.ctrlKey||e.metaKey||
        e.target?.matches?.('input,textarea,select,[contenteditable="true"]'))return;
      const arrow=Object.hasOwn(arrowMap,e.key||'')?e.key:Object.hasOwn(arrowMap,e.code||'')?e.code:'';
      const key=arrow||(/^Key[A-Z]$/.test(e.code)?e.code.slice(-1):String(e.key||'').toUpperCase());
      const action=actions.find(k=>c.keys[k]===key);
      if(action){e.preventDefault();e.stopImmediatePropagation?.();act(action)}
    }
    const hasAnyClips=!!(c.clips&&Object.keys(c.clips).length);
    function appendIcon(parent,code){
      if(!code||code==='none')return;
      const pathD=defaultIconPaths[code]||globalThis.FilmCore?.actionPaths?.[code];
      if(pathD&&document.createElementNS){
        const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');
        svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','battle-icon');
        p.setAttribute('d',pathD);svg.append(p);parent.append(svg);return;
      }
      if(!pathD)ui('em','battle-glyph',code,parent);
    }
    for(const k of actions){
      const actionName=c.names?.[k]?.trim()||labels[k];
      const iconCode=c.icons?.[k]??defaultIcons[k];
      const unbound=hasAnyClips&&!c.clips?.[k];
      const b=buttons[k]=ui('button','battle-'+k,null,keys);
      b.type='button';b.dataset.battle=k;
      if(unbound){
        b.dataset.unbound='true';
        b.title=actionName+'（未绑定独立动作视频，仅按数值结算）';
      }
      ui('kbd','',keyText(c.keys[k]),b);
      appendIcon(b,iconCode);
      ui('span','',actionName,b);
      b.setAttribute('aria-label',actionName+' '+keyText(c.keys[k]));
      // Native click covers mouse, touch activation and keyboard. A pointer
      // tap must not also register on touchend or fall through to a new scene.
      b.addEventListener('click',e=>{e.stopPropagation();act(k)});
    }
    stage.addEventListener('keydown',keydown,true);
    function repaint(){
      if(enemyBefore!==s.enemy||lifeBefore!==s.hp){
        const mine=lifeBefore!==s.hp;
        hitLabel.textContent='−'+(mine?lifeBefore-s.hp:enemyBefore-s.enemy);
        hitLabel.dataset.side=mine?'self':'enemy';
        hitLabel.dataset.flash=hitLabel.dataset.flash==='one'?'two':'one';
        enemyBefore=s.enemy;lifeBefore=s.hp;
      }
      life(s.hp);foe(s.enemy);
      const t=(Math.max(0,session.node.seconds*1000-s.clock)/1000).toFixed(1);
      if(lastTime!==t){count.textContent=t+' s';lastTime=t}
      const hit=s.beat*Math.round(c.interval*1000)-s.clock;
      const message=hit<=850?'来袭  '+(Math.ceil(hit/100)/10).toFixed(1)+' 秒':'';
      if(message!==oldThreat){root.dataset.threat=String(!!message);warn.textContent=message;oldThreat=message}
      if(last!==s.serial||lastCharge!==s.charge){
        status.textContent=s.message+'    '+('◆'.repeat(s.charge)+'◇'.repeat(3-s.charge));
        last=s.serial;lastCharge=s.charge;
      }
      for(const k of actions){
        const phase=s.defense===k?'active':s.ready[k]>s.clock?'cool':k==='burst'&&s.charge<3?'empty':'ready';
        if(buttons[k].dataset.phase!==phase)buttons[k].dataset.phase=phase;
      }
    }
    function frame(){
      if(disposed)return;
      if(!advance(''))raf=requestAnimationFrame(frame);
    }
    frame();
    return close;
  }
  // The battle runs on the session clock even if an action has not decoded
  // yet. One foreground shot and one pending shot; the idle movie continues
  // underneath. Old events and rejected play() promises must be harmless.
  function createReel({stage,config,resolve,warn,visible}){
    const clips=config.clips||{};
    const surface=document.createElement('div');
    surface.className='fp-reel';surface.setAttribute('aria-hidden','true');
    stage.append(surface);
    let idle=null,current=null,pending=null,spare=null,dead=false,serial=0,ending=false;
    const warned=new Set();
    function note(role){
      if(dead||warned.has(role))return;
      warned.add(role);warn(clipLabels[role]+'片段未能播放，已跳过。请检查素材、切点或本机播放权限。');
    }
    function make(role){
      const id=clips[role];
      if(!id)return null;
      const src=resolve(id);
      if(!src)return null;
      const v=document.createElement('video');
      v.defaultMuted=v.muted=true;v.playsInline=true;v.preload='auto';v.controls=false;
      v.disablePictureInPicture=true;
      v.dataset.shot=role;
      v.className='fp-shot';v.dataset.visible='false';
      surface.append(v);
      const item={v,role,events:[],timer:null,frame:null,active:false,dead:false};
      v.src=src;
      return item;
    }
    function stop(item,keep=false){
      if(!item||item.dead)return;
      const v=item.v;
      clearTimeout(item.timer);cancelAnimationFrame(item.frame);
      for(const [k,fn] of item.events)v.removeEventListener?.(k,fn);
      item.events=[];
      v.pause?.();
      if(keep){item.retired=true;return}
      item.dead=true;
      v.remove?.();v.removeAttribute?.('src');v.load?.();
    }
    function warm(role){
      if(dead||!role||!clips[role]||spare?.role===role)return;
      stop(spare);spare=make(role);
    }
    function show(item,loop,complete){
      const {v,role}=item,cut=config.cuts?.[role];
      const start=cut?.start||0;
      const live=()=>!dead&&!item.dead&&!item.retired&&!ended&&(loop?idle===item:current===item||pending===item);
      let ended=false,primed=false,until=Infinity;
      // A length recommendation must never silently trim the selected
      // range. Only abandon an already-started clip if its clock stalls.
      function guardPlayback(last){
        if(!live())return;
        if(v.currentTime===last&&!v.ended){done(true);return}
        if(v.ended){check();return}
        const t=v.currentTime;item.timer=setTimeout(()=>guardPlayback(t),2500);
      }
      const on=(k,f)=>{v.addEventListener(k,f);item.events.push([k,f])};
      function done(error=false){
        if(!live())return;
        ended=true;
        const keep=item.active&&!error;
        if(pending===item)pending=null;
        if(!keep&&current===item)current=null;
        if(loop&&idle===item)idle=null;
        stop(item,keep);
        if(error)note(role);
        complete();
      }
      function first(){
        if(!live()||!primed||item.active||v.seeking||v.readyState<2||v.currentTime+.045<start)return;
        if(!loop&&pending!==item)return;
        item.active=true;
        clearTimeout(item.timer);
        v.dataset.visible='true';
        if(!loop){
          const before=current;
          current=item;pending=null;
          stop(before);
          guardPlayback(-1);
        }
        visible();
      }
      function check(){
        if(!live()||!primed||v.seeking)return;
        first();
        if(v.currentTime<until-.001&&!v.ended)return;
        if(!loop){done();return}
        if(v.loop&&!v.ended)return;
        try{v.currentTime=start;if(v.paused||v.ended)play()}catch{done(true)}
      }
      function monitor(){
        item.frame=null;check();
        if(live())item.frame=requestAnimationFrame(monitor);
      }
      function play(){
        try{
          const promise=v.play();
          promise?.then?.(first,()=>done(true));
        }catch{done(true)}
      }
      function prime(){
        if(!live()||primed)return;
        if(Number.isFinite(v.duration)&&v.duration>0&&start>=v.duration){done(true);return}
        until=Math.min(cut?.end??Infinity,v.duration>0?v.duration:Infinity);
        primed=true;
        if(start>0)try{v.currentTime=start}catch{done(true);return}
        first();
      }
      item.timer=setTimeout(()=>done(true),loop?5000:2000);
      v.loop=loop&&!cut;
      on('loadedmetadata',prime);
      for(const k of ['loadeddata','canplay','playing','seeked'])on(k,()=>{prime();first()});
      on('timeupdate',check);on('ended',check);on('error',()=>done(true));
      if(v.error){done(true);return}
      if(v.readyState>=1)prime();
      // Call from the input dispatch, not after a delayed network task.
      if(live()){play();if(live())item.frame=requestAnimationFrame(monitor)}
    }
    function sequence(roles,final){
      const run=++serial,queue=roles.filter(k=>clips[k]);
      stop(pending);pending=null;
      // Pause the outgoing clip at its current frame. Never briefly reveal
      // the base movie between an attack and its reaction or terminal shot.
      stop(current,true);
      function next(){
        if(dead||run!==serial)return;
        const role=queue.shift();
        if(!role){
          if(final){final();return}
          stop(current);current=null;warm('strike');return;
        }
        let item;
        if(spare?.role===role){item=spare;spare=null}
        else {stop(spare);spare=null;item=make(role)}
        if(!item){note(role);next();return}
        pending=item;
        show(item,false,next);
        if(!dead&&run===serial&&(pending===item||current===item))warm(queue[0]);
      }
      next();
    }
    if(clips.idle){
      idle=make('idle');
      if(idle)show(idle,true,()=>visible(true));else{note('idle');visible(true)}
    }
    warm('strike');
    return {
      play(role){
        if(dead||ending)return;
        const roles=role==='strike'||role==='burst'?[role,'hit']:[role];
        if(roles.some(k=>clips[k]))sequence(roles);
      },
      finish(role,kind,fn){
        if(dead||ending)return;
        ending=true;
        const attack=role==='strike'||role==='burst';
        const tail=kind==='success'?'death':'defeat';
        const fallback=kind==='success'?'hit':'hurt';
        sequence([...(attack?[role]:[]),clips[tail]?tail:fallback],fn);
      },
      picture(){return current?.active?current.v:idle?.active?idle.v:null},
      close(){
        if(dead)return;
        dead=true;serial++;surface.hidden=true;
        for(const item of [pending,current,idle,spare])stop(item);
        surface.remove?.();
      }
    };
  }
  globalThis.FilmCombat=Object.freeze({createReel,defaults,defaultIcons,validKey,valid,labels,limits,clipLabels,clipLimit,validClips,validCut,begin,restore,step,mount});
})();

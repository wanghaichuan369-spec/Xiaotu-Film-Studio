/* 与编辑器和单文件离线包共用。所有项目文本只写入 textContent。 */
(() => {
  'use strict';

  const paths = {
    eye:'M2 12Q12 -2 22 12Q12 26 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    mixer:'M5 3v7m0 4v7M12 3v2m0 4v12M19 3v12m0 4v2M3 10h4v4H3zM10 5h4v4h-4zM17 15h4v4h-4z',
    saves: 'M5 3h12l4 4v13H3V3zM8 3v6h8V3M8 20v-7h8v7',
    before: 'M15 5l-7 7 7 7', after: 'M9 5l7 7-7 7',
    close: 'M6 6l12 12M6 18L18 6',
    restart: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
    state: 'M4 7h16v14H4zM8 7V4h8v3M4 12h16M10 12v3h4v-3',
    full: 'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
    next: 'M4 12h16m-6-6 6 6-6 6',
    lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
    clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
    play: 'M6 3l14 9-14 9z',
    pause: 'M8 4v16M16 4v16',
    sound: 'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14',
    mute: 'M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5',
    compass: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 8l-3 5-5 3 3-5z',
  };

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'fp-icon');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', paths[name]);
    svg.append(p);
    return svg;
  }
  const clickHandlers=new WeakMap();
  function button(cls, label, fn) {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', fn);
    clickHandlers.set(b,fn);
    return b;
  }
  function retireButton(b){
    const handler=clickHandlers.get(b);
    if(handler)b.removeEventListener?.('click',handler);
    clickHandlers.delete(b);
    b.disabled=true;b.hidden=true;
    b.blur?.();
    b.dataset.highlight='';
    b.removeAttribute?.('title');
  }
  function tool(name, label, fn, action = name) {
    const b = button('fp-tool', '', fn);
    b.title = label;
    b.setAttribute('aria-label', label);
    b.dataset.action = action;
    b.append(icon(name));
    return b;
  }
  function display(def, value) {
    if (typeof value !== 'boolean') return String(value);
    if (def?.kind === 'item') return value ? '已持有' : '未持有';
    if (def?.kind === 'clue') return value ? '已发现' : '未发现';
    return value ? '是' : '否';
  }
  function timecode(t) {
    if (!Number.isFinite(t)) return '--:--';
    return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  }
  // Display only. Both seek and volume controls retain their native values.
  function paintRange(input) {
    const fraction=Number(input.value)/Number(input.max);
    const percent=Number.isFinite(fraction)?Math.min(100,Math.max(0,fraction*100)):0;
    input.style?.setProperty?.('--fp-progress',percent.toFixed(2)+'%');
  }

  // Frame in CSS pixels, using the same contain/center fit as the media.
  function containFrame(width, height, iw, ih) {
    if (![width,height,iw,ih].every(v => Number.isFinite(v) && v > 0)) return null;
    const scale = Math.min(width / iw, height / ih);
    const w = iw * scale, h = ih * scale;
    return { left: (width-w)/2, top: (height-h)/2, width:w, height:h };
  }

  function mount(root, project, options = {}) {
    const core = globalThis.FilmCore;
    const editor = typeof options.onClose === 'function';
    const debug = editor && !!options.debug;
    const coverage = options.coverage || core.emptyCoverage();
    const defs = new Map(project.defs.map(d => [d.id, d]));
    const variables = project.defs.filter(d => ['stat', 'item', 'clue', 'variable'].includes(d.kind));
    const assets = new Map(project.assets.map(a => [a.id, a]));
    const chapters = new Map(project.chapters.map(c => [c.id, c]));
    const before = document.activeElement;
    let session, revision = 0, disposed = false;
    let alarm = 0, frame = 0, media = null, muted = !!globalThis.__studioSilent, lastImage = '';

    let clipRevision = 0, clipIndex = 0, clipIds = [], releaseFrame = null, pendingSeek = null;
    let drawerMode = 'state', fileRequest = 0;
    let startImageCaptions=null,reel=null,visual=null,held=null,captionClock=null,captionFrame=null,challenge=null,disposeFight=null;
    const clipListeners=[],sceneButtons=[],sceneListeners=[];
    function listen(bin,element,name,fn,opts) {
      element.addEventListener(name,fn,opts);
      bin.push(()=>element.removeEventListener?.(name,fn,opts));
    }
    const clipOn=(element,name,fn,opts)=>listen(clipListeners,element,name,fn,opts);
    const sceneOn=(element,name,fn,opts)=>listen(sceneListeners,element,name,fn,opts);
    function unbind(bin) {while(bin.length)bin.pop()();}
    const stage = el('section', 'fp-stage');
    stage.tabIndex = -1;
    stage.dataset.mode = debug ? 'debug' : editor ? 'strict' : 'standalone';
    stage.setAttribute('aria-label', '互动播放');
    if (editor) {
      stage.setAttribute('role', 'dialog');
      stage.setAttribute('aria-modal', 'true');
    }
    const backdrop = el('div', 'fp-backdrop');
    const preparing = el('div','fp-preparing','正在准备画面…');
    preparing.hidden=true;
    preparing.setAttribute('role','status');
    const shade = el('div', 'fp-shade');
    const bar = el('header', 'fp-bar');
    const meta = el('div', 'fp-meta');
    const chapter = el('span', 'fp-chapter');
    meta.append(el('strong', 'fp-film', project.title), chapter);
    bar.append(meta);
    if (editor) bar.append(el('span', 'fp-mode', debug ? '调试模式 · 不计覆盖' : '严格预览'));
    const hasMix=project.nodes.some(n=>n.tracks && Object.keys(n.tracks).length);
    const mixButton=tool('mixer','分轨混音',()=>showState(drawer.hidden || drawerMode!=='mix','mix'));
    if(hasMix){
      mixButton.append(el('span','fp-tool-name','混音'));
      bar.append(mixButton);
    }
    const saveButton = debug ? null : tool('saves','存档与读档',() =>
      showState(drawer.hidden || drawerMode !== 'saves', 'saves'));
    if (saveButton) {
      saveButton.append(el('span','fp-tool-name','存档'));
      saveButton.setAttribute('aria-expanded','false');
      bar.append(saveButton);
    }
    const stateButton = tool('state', '查看状态', () => showState(drawer.hidden || drawerMode !== 'state'));
    stateButton.append(el('span', 'fp-tool-name', '状态'));
    stateButton.setAttribute('aria-expanded', 'false');
    bar.append(stateButton, tool('restart', '从头重播', () => start(project.start)));
    if (document.fullscreenEnabled && stage.requestFullscreen) {
      bar.append(tool('full', '切换全屏', () => {
        const op = document.fullscreenElement === stage ? document.exitFullscreen() : stage.requestFullscreen();
        op.catch(() => warn('当前窗口不允许全屏。'));
      }));
    }
    if (editor) bar.append(tool('close', '关闭预览', close));
    const notice = el('div', 'fp-notice');
    notice.setAttribute('role', 'alert');
    const main = el('div', 'fp-main');
    const captions = el('p','fp-caption');
    captions.hidden=true;
    captions.setAttribute('aria-live','polite');
    const playback = el('div', 'fp-playback');
    const drawer = el('aside', 'fp-drawer');
    drawer.hidden = true;
    const drawerHead = el('div', 'fp-drawer-head');
    const drawerTitle = el('strong', '', '当前状态');
    const drawerClose = tool('close', '收起面板', () => showState(false), 'dismiss-state');
    drawerHead.append(drawerTitle,drawerClose);
    const values = el('div', 'fp-values');
    drawer.append(drawerHead, values);
    const minimal=tool('eye','收起选项，查看完整画面',()=>changeView(true),'hide-choices');
    bar.append(minimal);
    const restoreView=button('fp-restore-view','显示选项',()=>changeView(false));
    restoreView.dataset.action='show-choices';
    restoreView.hidden=true;
    stage.append(backdrop, shade, preparing, bar, notice, main, captions, playback, drawer, restoreView);
    root.append(stage);

    // Controls float over the frame. A focused slider never vanishes while
    // the player is navigating it from the keyboard.
    let quietTimer=null;
    function changeView(clean) {
      stage.dataset.minimal=clean?'true':'false';
      restoreView.hidden=!clean;
      if (clean) stage.focus({preventScroll:true});
      wake();
    }
    function wake(){
      if(disposed)return;
      if(quietTimer!==null)clearTimeout(quietTimer);
      stage.dataset.controls='shown';
      quietTimer=setTimeout(()=>{
        quietTimer=null;
        if(disposed || !drawer.hidden)return;
        const active=document.activeElement;
        if (active && (bar.contains?.(active)||playback.contains?.(active)) &&
            active.matches?.(':focus-visible'))return;
        if (bar.matches?.(':hover')||playback.matches?.(':hover'))return;
        stage.dataset.controls='quiet';
      },2400);
    }
    for (const event of ['pointermove','pointerdown','focusin','focusout','pointerleave'])
      stage.addEventListener(event,wake);
    bar.addEventListener('pointerleave',wake);
    playback.addEventListener('pointerleave',wake);

    // These controls change the local listener's mix. They never mutate the
    // authored cue levels, and they leave the primary clip controls alone.
    const trackNames = {music:'背景音乐',voice:'对白',sfx:'音效'};
    const trackStates = {paused:'跟随暂停',delay:'段前间隔',playing:'播放中',blocked:'等待启用',loading:'正在载入',idle:'未播放',error:'无法播放',ended:'已结束'};
    const audioRoot=el('div','fp-audio-root');
    audioRoot.hidden=true;
    const unlockButton=button('fp-unlock','点击启用分轨声音',()=>mixer.unlock());
    unlockButton.dataset.action='unlock';
    unlockButton.hidden=true;
    stage.append(audioRoot,unlockButton);
    const mixer=hasMix ? globalThis.FilmMixer.create({project,root:audioRoot,onStatus:syncMix,requireVAD:true,assetURL:options.assetURL}) : null;
    let mixPanel=null;
    if(globalThis.__studioSilent)mixer?.setMuted(true);
    function syncMix(status){
      if(disposed)return;
      unlockButton.hidden=!status.blocked;
      mixButton.dataset.alert=status.errors.length?'error':status.blocked?'blocked':'';
      mixButton.title=status.errors[0] || (status.blocked?'分轨需要点击启用':'分轨混音');
      if(drawer.hidden || drawerMode!=='mix' || !mixPanel)return;
      mixPanel.transport.textContent=status.backendMessage || '本机音频';
      mixPanel.speech.textContent=status.speech?'检测到说话 · 独立对白轨':
        status.vadMissing?'未检测人声 · 保持原音量':'当前没有检测到说话';
      mixPanel.speech.dataset.active=status.speech?'yes':'no';
      mixPanel.mute.textContent=status.muted?'恢复三轨声音':'三轨静音';
      mixPanel.mute.setAttribute('aria-pressed',String(status.muted));
      mixPanel.retry.hidden=!status.blocked;
      for(const [kind,lane] of Object.entries(status.lanes)){
        const r=mixPanel[kind],pct=Math.round(lane.level*100);
        r.level.value=String(pct);r.value.textContent=pct+'%';
        paintRange(r.level);
        const index=lane.activeCount>1?'第 '+lane.activeIndices.map(i=>i+1).join(' + ')+' 段 · ':
          lane.segmentCount>1?'第 '+(lane.segmentIndex+1)+' / '+lane.segmentCount+' 段 · ':'';
        r.name.textContent=index+(lane.message || lane.name || '当前没有声音');
        r.state.textContent=(lane.ducking?'对白压低 · ':'')+(lane.activeCount>1?'叠放中':trackStates[lane.state]||'');
        r.state.dataset.state=lane.state;
      }
    }
    function renderMix(){
      values.replaceChildren();
      const controls=el('div','fp-slot-controls');
      const mute=button('fp-slot-btn','',()=>mixer.setMuted(!mixer.status().muted));
      mute.dataset.action='mute-tracks';
      const retry=button('fp-slot-btn','启用声音',()=>mixer.unlock());
      retry.dataset.action='retry-tracks';
      controls.append(mute,retry);
      const transport=el('div','fp-audio-backend'),speech=el('div','fp-speech-indicator');
      values.append(transport,speech);
      mixPanel={mute,retry,transport,speech};
      for(const [kind,title] of Object.entries(trackNames)){
        const block=el('div','fp-lane');
        const row=el('div','fp-value'),state=el('span','fp-lane-state'),name=el('span','fp-lane-name');
        row.append(el('b','',title),state);
        const level=el('input','fp-level'),value=el('span','fp-level-value');
        level.type='range';level.min='0';level.max='100';level.step='1';level.dataset.lane=kind;
        level.setAttribute('aria-label',title+'相对音量');
        level.addEventListener('input',()=>mixer.setVolume(kind,Number(level.value)/100));
        const rail=el('div','fp-volume-line');rail.append(level,value);
        block.append(row,name,rail);
        values.append(block);
        mixPanel[kind]={level,value,name,state};
      }
      values.append(controls,el('p','fp-place','主视频播放时分轨跟随暂停、定位和变速，主视频原声可单独静音。限时选择与 QTE 仍按真实时间计时。'));
      syncMix(mixer.status());
    }

    function warn(message) {
      notice.textContent = message;
    }
    // The scope keeps an author's arbitrary start-node tests separate from
    // real viewers. No save or storage API is reachable in debug mode.
    const scope = editor ? 'preview' : 'film';
    const slotKey = i => 'yingzhi.player.1.' + scope + '.' + project.id + '.' + i;
    function archive() {
      if (debug) throw Error('调试模式不保存进度');
      videoTransport?.sync();
      const checkpoint = session.checkpoint();
      const inherited = !core.mediaIds(session.node).length ? lastImage : '';
      return {
        kind: 'yingzhi-player', version: 1, scope, stamp: Date.now(), checkpoint,
        ...(mixer?{audio:mixer.snapshot()}:{}),
        clip: pendingSeek ? {...pendingSeek,rate:videoRate} : { index:clipIndex, inherited,rate:videoRate,
          time:media && Number.isFinite(media.currentTime) ? Math.max(0,media.currentTime) : 0,
          paused:!!(media && media.paused) }
      };
    }
    function restore(entry) {
      if (disposed || debug) throw Error('当前不能读档');
      if (entry?.kind !== 'yingzhi-player' || entry.version !== 1 || !Number.isFinite(entry.stamp))
        throw Error('文件不是有效的洗小土互动影游玩家存档');
      if (entry.scope !== scope) throw Error('严格预览和独立播放的存档分别使用');
      // Validate before disturbing the active scene, timer or media.
      const next = core.create(project,{resume:entry.checkpoint,coverage,deferBattle:true});
      if (next.error) throw Error(next.error);
      const cursor = entry.clip, ids = core.mediaIds(next.node);
      if (!cursor || !Number.isSafeInteger(cursor.index) || cursor.index < 0 ||
          cursor.index >= Math.max(1,ids.length) || typeof cursor.inherited !== 'string' ||
          typeof cursor.paused !== 'boolean' || !Number.isFinite(cursor.time) || cursor.time < 0)
        throw Error('存档的媒体位置无效');
      if (cursor.inherited && (ids.length || !['choice','explore','qte'].includes(next.node.type)
          || assets.get(cursor.inherited)?.type !== 'image')) throw Error('存档中的背景图已失效');
      const asset = assets.get(ids[cursor.index]);
      const cut=next.node.cuts?.find(c=>c.clip===cursor.index);
      if(cut&&(cursor.time<cut.start-.002||cut.end!==null&&cursor.time>cut.end+.002))
        throw Error('存档的位置超出当前视频切点');
      if ((cursor.time || cursor.paused) && !['video','audio'].includes(asset?.type))
        throw Error('此片段不支持存档中的媒体时间');
      if (cursor.rate!==undefined&&!speeds.includes(cursor.rate))throw Error('存档播放速度无效');
      if(entry.audio?.video && (asset?.type!=='video' ||
         Math.abs(entry.audio.video.time-cursor.time)>.2 ||
         !speeds.includes(entry.audio.video.rate) ||
         (cursor.rate!==undefined&&entry.audio.video.rate!==cursor.rate)))
        throw Error('存档视频和分轨位置不一致');
      if(!mixer && entry.audio!==undefined)throw Error('此项目没有独立分轨');
      mixer?.validate(entry.audio);
      showState(false);
      session = next;
      videoRate=cursor.rate??entry.audio?.video?.rate??1;
      lastImage = cursor.inherited;
      render(null,cursor,entry.audio);
    }
    function downloadProgress() {
      const text = JSON.stringify(archive());
      const url = URL.createObjectURL(new Blob([text],{type:'application/json'}));
      const link = el('a');
      link.download = project.title.replace(/[\\/:*?"<>|]/g,'_') + (editor?'_预览':'') + '_玩家存档.json';
      link.href = url;
      stage.append(link);
      try { link.click(); }
      finally { link.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000); }
    }
    function renderSlots() {
      if (debug || drawer.hidden) return;
      const thisRequest = ++fileRequest;
      values.replaceChildren();
      const label = el('p','fp-slot-msg',session.deadline ? '计时仍在继续，存档保存操作时的剩余秒数。' :
        '读档将替换当前进度，已触发的进入效果不会重复。');
      label.setAttribute('role','status');
      values.append(label);
      let storage;
      try { storage = globalThis.localStorage; } catch { /* file:// storage may be unavailable */ }
      const action = (text, name, fn) => {
        const control = button('fp-slot-btn',text,()=>{
          if (thisRequest !== fileRequest || disposed) return;
          try { fn(control); } catch (error) { label.textContent = error.message || '操作失败'; }
        });
        control.dataset.action=name;
        return control;
      };
      for (let i=1; i<=3; i++) {
        const key=slotKey(i), cell=el('div','fp-slot');
        let raw=null,entry;
        try { raw=storage.getItem(key); }
        catch {storage=null;break;}
        if (raw) try { entry=JSON.parse(raw); } catch { /* May still be overwritten. */ }
        const title=el('b','fp-slot-title');
        const meta=el('span','fp-slot-detail');
        function describe() {
          const titleNode=project.nodes.find(n=>n.id===entry?.checkpoint?.nodeId);
          title.textContent='0'+i+'　'+(!raw?'空存档位':titleNode?.title || '无法识别的存档');
          meta.textContent=entry && Number.isFinite(entry.stamp) ?
            new Date(entry.stamp).toLocaleString('zh-CN',{hour12:false}) +
              (entry.checkpoint?.remainingMs>0?' · 剩余 '+(Math.ceil(entry.checkpoint.remainingMs/100)/10)+' 秒':'') :
              raw?'内容损坏，可覆盖':'尚未保存';
        }
        describe();
        let confirmOverwrite=false;
        const load=action('读取','load-'+i,()=>restore(JSON.parse(raw)));
        load.disabled=!raw || !entry;
        const save=action(raw?'覆盖':'保存','save-'+i,control=>{
          confirmDelete=false;remove.textContent='清除';
          if (raw && !confirmOverwrite) {
            confirmOverwrite=true; control.textContent='确认覆盖';
            label.textContent='再次点击将覆盖第 '+i+' 个存档。'; return;
          }
          const next=archive(), data=JSON.stringify(next);
          try { storage.setItem(key,data); }
          catch { throw Error('本地存储写入失败，可改用下方的导出存档。'); }
          raw=data;entry=next;load.disabled=remove.disabled=false;confirmOverwrite=false;
          control.textContent='覆盖';describe();
          label.textContent='进度已保存到第 '+i+' 个存档位。';
        });
        save.disabled=!!session.error;
        const buttons=el('div','fp-slot-controls');
        let confirmDelete=false;
        const remove=action('清除','delete-'+i,control=>{
          if (!confirmDelete) {
            confirmDelete=true; control.textContent='确认清除';
            confirmOverwrite=false;save.textContent='覆盖';
            label.textContent='再次点击将清除第 '+i+' 个存档。'; return;
          }
          try { storage.removeItem(key); }
          catch { throw Error('无法清除本地存档。'); }
          raw=null;entry=null;describe();confirmDelete=false;
          save.textContent='保存';control.textContent='清除';
          load.disabled=control.disabled=true;
          label.textContent='已清除第 '+i+' 个存档位。';
        });
        remove.disabled=!raw;
        buttons.append(save,load,remove);
        cell.append(title,meta,buttons);
        values.append(cell);
      }
      if (!storage) values.append(el('p','fp-caution','本地存储不可用，请改用存档文件。'));
      const files=el('div','fp-slot-controls');
      const picker=el('input');
      picker.hidden=true;
      picker.type='file';picker.accept='.json,application/json';
      picker.addEventListener('change',async()=>{
        const f=picker.files?.[0];if (!f) return;
        try {
          if (f.size>8*1024*1024) throw Error('存档超过 8 MiB，请确认选中的是玩家存档。');
          const text=await f.text();
          if (thisRequest===fileRequest && !disposed) restore(JSON.parse(text));
        } catch (err) {
          if (thisRequest===fileRequest) label.textContent=err instanceof SyntaxError?'存档文件格式无效':err.message;
        }
      });
      const download=action('导出存档','export-save',downloadProgress);
      download.disabled=!!session.error;
      files.append(download,action('从文件读档','import-save',()=>{picker.value='';picker.click()}),picker);
      values.append(files,el('p','fp-place','存档只适用于同一项目和内容版本。严格预览与独立播放分开保存。移动作品前建议导出存档。'));
    }
    function showState(open, mode = 'state') {
      fileRequest++;
      drawer.hidden = !open;
      drawerMode=mode;
      drawerTitle.textContent = mode==='saves'?'存档与读档':mode==='mix'?'分轨混音':'当前状态';
      mixButton.setAttribute('aria-expanded',String(open && mode==='mix'));
      drawer.dataset.panel=mode;
      stateButton.setAttribute('aria-expanded', String(open && mode==='state'));
      saveButton?.setAttribute('aria-expanded', String(open && mode==='saves'));
      if (open) {
        renderState();
        drawerClose.focus({ preventScroll:true });
      } else stage.focus({ preventScroll:true });
    }
    function renderState() {
      if (drawer.hidden) return;
      if (drawerMode==='saves') {renderSlots();return;}
      if (drawerMode==='mix') {renderMix();return;}
      const n = session.node;
      values.replaceChildren();
      if (n?.scene && defs.has(n.scene)) {
        values.append(el('div', 'fp-place', '场景 · ' + defs.get(n.scene).name));
      }
      if (editor && n) values.append(el('div', 'fp-place', '节点 · ' + n.title));
      if (session.deadline) values.append(el('p', 'fp-caution', '查看状态时仍会倒计时'));
      if (debug) values.append(el('p', 'fp-caution', '已暂停计时，可越过选项条件。'));
      const sections = { item: '道具', clue: '线索', stat: '数值', variable: '变量' };
      for (const [kind, title] of Object.entries(sections)) {
        const defsOfKind = variables.filter(d => d.kind === kind);
        if (!defsOfKind.length) continue;
        values.append(el('h3', '', title));
        for (const d of defsOfKind) {
          const row = el('div', 'fp-value');
          const v = session.state[d.id];
          row.append(el('span', '', d.name), el('b', v === false ? 'fp-off' : '', display(d, v)));
          values.append(row);
        }
      }
      if (!variables.length) values.append(el('p', 'fp-place', '本作未设置状态项。'));
    }

    // 使用系统时间判定超时。帧刷新只负责显示，切换标签页后引擎仍会核对截止时间。
    function countdown(parent, node, token) {
      const meter = el('div', 'fp-meter');
      const row = el('div', 'fp-clock');
      const count = el('span', 'fp-remaining');
      row.append(icon('clock'), el('span', '', node.type === 'qte' ? '快速反应' : '限时选择'), count);
      const track = el('div', 'fp-track');
      const fill = el('div', 'fp-fill');
      track.append(fill);
      meter.append(row, track);
      parent.append(meter);
      const deadline = session.deadline;
      function tick() {
        if (disposed || token !== revision) return;
        const remaining = deadline - Date.now();
        if (remaining > 0) {
          alarm = setTimeout(tick, Math.min(remaining, 2147483647));
        } else {
          transition(token, () => session.tick());
        }
      }
      function draw() {
        if (disposed || token !== revision) return;
        const remaining = Math.max(0, deadline - Date.now());
        count.textContent = (Math.ceil(remaining / 100) / 10).toFixed(1) + ' 秒';
        const fraction=Math.min(1,remaining/(node.seconds*1000));
        fill.style.transform='scaleX('+fraction+')';
        if(challenge && node.type==='qte'){
          challenge.target.style.setProperty?.('--fp-left',fraction*360+'deg');
          challenge.target.dataset.urgent=remaining<Math.min(2000,node.seconds*350)?'yes':'no';
          challenge.clock.textContent=count.textContent;
        }
        meter.classList.toggle('fp-urgent', remaining < 2500);
        if (remaining) frame = requestAnimationFrame(draw);
      }
      draw();
      alarm = setTimeout(tick, Math.max(0, Math.min(deadline - Date.now(), 2147483647)));
    }

    // Cleanup at clip and scene boundaries is separate. Changing a clip never
    // recreates a session, re-applies effects or restarts a choice deadline.
    // The native video element is authoritative. AudioTransport extrapolates
    // only between real media timestamps; clips, rewinds and buffering reset it.
    let videoTransport=null,videoRate=1;
    const speeds=[.5,.75,1,1.25,1.5,1.75,2];
    function attachVideo(m,live,resume,audioSave,firstClip,rail,refresh){
      const speed=el('select','fp-rate');
      speed.dataset.action='speed';
      speed.setAttribute('aria-label','视频与分轨播放速度');
      speed.title='视频、独立音轨同步变速';
      for(const n of speeds){
        const item=el('option','',n+'×');
        item.value=String(n);speed.append(item);
      }
      videoRate=resume?.rate??audioSave?.video?.rate??videoRate;
      speed.value=String(videoRate);
      rail.append(speed);
      let stalled=true,pulse=null,dead=false,last=-1;
      const valid=()=>!dead&&live();
      function sync(discontinuity=false,attach=false){
        if(!valid())return;
        const time=pendingSeek?.time??m.currentTime;
        if(!Number.isFinite(time)||time<0)return;
        const paused=!!(pendingSeek||m.paused||m.seeking||m.ended||stalled);
        const rate=speeds.includes(m.playbackRate)?m.playbackRate:videoRate;
        mixer?.syncVideo({time,paused,rate,attach,discontinuity,firstClip,
          ...(attach&&audioSave?.video?{offsets:audioSave.video.offsets}:{})});
        if(!paused&&pulse===null)pulse=requestAnimationFrame(tick);
        if(paused&&pulse!==null){cancelAnimationFrame(pulse);pulse=null}
      }
      function tick(t){
        pulse=null;
        if(!valid())return;
        if(last<0||t-last>=80){last=t;sync();refresh()}
        else pulse=requestAnimationFrame(tick);
      }
      function resumeClock(){
        if(!valid())return;
        stalled=false;sync();
      }
      function waitClock(){
        if(!valid())return;
        stalled=true;sync();
      }
      function updateRate(value){
        if(!valid()||!speeds.includes(value))return;
        try{
          m.defaultPlaybackRate=value;m.playbackRate=value;
          videoRate=m.playbackRate;speed.value=String(videoRate);
          sync(true);
        }catch{speed.value=String(videoRate);warn('当前媒体不支持此速度')}
      }
      clipOn(speed,'change',()=>updateRate(Number(speed.value)));
      clipOn(m,'ratechange',()=>{
        if(!valid())return;
        if(!speeds.includes(m.playbackRate)){updateRate(videoRate);return}
        videoRate=m.playbackRate;speed.value=String(videoRate);sync();
      });
      clipOn(m,'playing',resumeClock);
      clipOn(m,'play',()=>{if(m.readyState>=3)resumeClock();else sync()});
      clipOn(m,'waiting',waitClock);
      clipOn(m,'stalled',()=>{if(m.readyState<3)waitClock()});
      clipOn(m,'canplay',()=>{if(!m.paused)resumeClock()});
      clipOn(m,'seeking',()=>sync(true));
      clipOn(m,'seeked',()=>{
        if(!valid())return;
        if(!m.paused&&m.readyState>=2)stalled=false;
        sync(true);refresh();
      });
      clipOn(m,'pause',()=>sync());
      clipOn(m,'timeupdate',()=>sync());
      clipOn(m,'ended',()=>sync(true));
      clipOn(m,'loadedmetadata',()=>{
        if(!valid())return;
        if(m.playbackRate!==videoRate)m.playbackRate=videoRate;
        sync();
      });
      function release(){
        if(dead)return;
        dead=true;
        if(pulse!==null)cancelAnimationFrame(pulse);
        mixer?.detachVideo();
        videoTransport=null;
      }
      clipOn(m,'error',()=>{if(valid())release()});
      videoTransport={m,sync,release,ready:resumeClock,failed:waitClock};
      m.defaultPlaybackRate=videoRate;m.playbackRate=videoRate;
      sync(true,true);
    }
    // The media surface may be composited separately from the HTML controls.
    // Take one bounded still at a hand-off, never on every playback frame.
    function snapshotFrame(m){
      if(!m||m.hidden)return null;
      const w=m.videoWidth||m.naturalWidth,h=m.videoHeight||m.naturalHeight;
      if(!w||!h)return null;
      try{
        const canvas=el('canvas','fp-held-frame');
        const scale=Math.min(1,1920/w,1080/h);
        canvas.width=Math.max(1,Math.round(w*scale));
        canvas.height=Math.max(1,Math.round(h*scale));
        const ctx=canvas.getContext?.('2d',{alpha:false});
        if(!ctx)return null;
        ctx.drawImage(m,0,0,canvas.width,canvas.height);
        canvas.setAttribute('aria-hidden','true');
        return canvas;
      }catch{return null}
    }
    function discardFrame(m) {
      if(!m)return;
      // Detach first. Never call load() on a visible outgoing movie.
      m.remove?.();
      m.pause?.();
      m.removeAttribute?.('src');
      m.load?.();
    }
    function releaseHeld() {
      discardFrame(held);held=null;
      stage.dataset.still='false';
    }
    function gatePicture(pending){
      stage.dataset.pending=String(pending);
      preparing.hidden=!pending||!!held;
      if(!pending&&startImageCaptions){
        const start=startImageCaptions;startImageCaptions=null;start();
      }
      main.style.visibility=pending?'hidden':'';
      captions.style.visibility=pending?'hidden':'';
    }
    function prepareFrame(m,kind,live) {
      const entry=visual={m,ready:false};
      gatePicture(true);
      let raf=null,queued=false;
      const present=()=>{
        if(!live()||visual!==entry||m.hidden||entry.ready)return;
        queued=false;
        if(kind==='video'&&(m.seeking||m.readyState<2||pendingSeek))return;
        entry.ready=true;
        releaseHeld();
        gatePicture(false);
        captionClock?.refresh?.();
      };
      function ready(){
        if(!live()||visual!==entry||queued||entry.ready||m.hidden)return;
        if(kind==='video'&&(!(m.readyState>=2)||m.seeking||pendingSeek))return;
        if(kind==='image'&&!m.naturalWidth)return;
        queued=true;
        // Let the replacement composite underneath the still for one
        // paint opportunity. Old callbacks never release a newer layer.
        const reveal=()=>{
          if(!live()||visual!==entry)return;
          if(typeof m.decode==='function'||typeof m.requestVideoFrameCallback==='function')
            raf=requestAnimationFrame(()=>{raf=requestAnimationFrame(present)});
          else present();
        };
        if(kind==='image'&&m.decode)m.decode().then(reveal,reveal);
        else reveal();
      }
      clipListeners.push(()=>{if(raf!==null)cancelAnimationFrame(raf)});
      if(kind==='image')clipOn(m,'load',ready);
      else {
        for(const name of ['loadeddata','playing','canplay','seeked','timeupdate'])clipOn(m,name,ready);
        if(m.requestVideoFrameCallback){
          const id=m.requestVideoFrameCallback(ready);
          clipListeners.push(()=>m.cancelVideoFrameCallback?.(id));
        }
      }
      // A blocked decoder must not keep all story exits invisible forever.
      const wait=setTimeout(()=>{
        if(!live()||entry.ready||m.hidden)return;
        gatePicture(false);
        warn('画面仍未就绪，可点击播放或切换片段。');
      },8000);
      clipListeners.push(()=>clearTimeout(wait));
    }
    function clearClip(finalPicture=null) {
      clipRevision++;
      videoTransport?.release();
      unbind(clipListeners);
      startImageCaptions=null;captionClock?.();captionClock=null;
      if(captionFrame!==null)cancelAnimationFrame(captionFrame);
      captionFrame=null;
      captions.hidden=true;captions.textContent='';
      stage.dataset.captions='false';
      pendingSeek = null;
      if (releaseFrame) releaseFrame();
      releaseFrame = null;
      const outgoing=visual?.ready&&!visual.m.hidden?visual.m:null;
      if(!disposed&&(finalPicture||outgoing)){
        const still=finalPicture||snapshotFrame(outgoing);
        if(still)backdrop.append(still);
        releaseHeld();
        held=still||outgoing;
        held.className='fp-held-frame';
        held.setAttribute('aria-hidden','true');held.inert=true;
        held.pause?.();held.muted=true;
      }
      if(visual&&held!==visual.m)discardFrame(visual.m);
      if(media&&media!==visual?.m)discardFrame(media);
      media=null;visual=null;
      if(disposed)releaseHeld();
      stage.dataset.hot='false';gatePicture(false);
      stage.dataset.rail='false';stage.dataset.sequence='false';
      if(!held)backdrop.replaceChildren();
      playback.replaceChildren();
      notice.textContent='';
    }
    function attachCaptions(node,m,live) {
      const api=globalThis.FilmCaptions;
      if(!api?.mount || !api.forClip(node,clipIndex).length)return;
      stage.dataset.captions='true';
      const waitForImage=!!m&&!media&&stage.dataset.pending==='true';
      const track=captionClock=api.mount(captions,node,{clipIndex,media:m,project,paused:waitForImage});
      if(media || !track.duration)return;
      const rail=el('div','fp-rail fp-caption-rail');
      const toggle=tool('pause','暂停字幕',()=>{
        if(!live())return;
        if(track.isPaused())track.play();else track.pause();
        draw();
      },'caption-play');
      const seek=el('input','fp-seek');
      seek.type='range';seek.min='0';seek.max=String(track.duration);seek.step='.01';
      seek.setAttribute('aria-label','字幕进度');
      const time=el('span','fp-time');
      let stopped;
      function draw(){
        if(!live())return;
        const paused=track.isPaused();
        if(stopped!==paused) {
          toggle.replaceChildren(icon(paused?'play':'pause'));
          toggle.title=paused?'播放字幕':'暂停字幕';
          toggle.setAttribute('aria-label',toggle.title);
          stopped=paused;
        }
        seek.value=String(track.time());
        paintRange(seek);
        time.textContent='字幕　'+timecode(track.time())+' / '+timecode(track.duration);
        if(!paused && captionFrame===null)captionFrame=requestAnimationFrame(()=>{captionFrame=null;draw();});
      }
      clipOn(seek,'input',()=>{if(live()){track.seek(Number(seek.value));draw();}});
      stage.dataset.rail='true';
      if(waitForImage){
        toggle.disabled=seek.disabled=true;
        startImageCaptions=()=>{
          if(!live())return;
          toggle.disabled=seek.disabled=false;track.play();draw();
        };
      }
      rail.append(toggle,seek,time);
      playback.append(rail);
      draw();
    }
    // The video element's own clock is authoritative, including seeks and
    // pauses. Do not use elapsed node time or leave keyboard/list backdoors.
    let investigationRows = [], refreshZones = null;
    const activeZones=new Map(),optionButtons=new Map();
    function actionVisual(code){
      if(!code||code==='none')return null;
      const pathD=core.actionPaths?.[code];
      if(pathD&&document.createElementNS){
        const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');
        svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','fp-icon fp-act-icon');
        p.setAttribute('d',pathD);svg.append(p);return svg;
      }
      const span=el('span','fp-act-glyph',code);
      span.setAttribute('aria-hidden','true');
      return span;
    }
    function keycap(b,key) {
      if(!key)return;
      b.dataset.actionKey=key;
      b.setAttribute('aria-keyshortcuts',key);
      b.append(el('kbd','fp-action-key',core.keyLabel?core.keyLabel(key):key));
    }
    function highlight(id,on){
      for(const b of [activeZones.get(id),optionButtons.get(id)]) {
        if(b)b.dataset.highlight=on && !b.disabled && !b.hidden?'yes':'';
      }
    }
    function linkHover(b,id,register) {
      for(const name of ['pointerenter','focus'])register(b,name,()=>highlight(id,true));
      for(const name of ['pointerleave','blur','pointercancel'])register(b,name,()=>highlight(id,false));
    }
    const playhead = () => ({clip:clipIndex, time:pendingSeek ? NaN : (media?.currentTime ?? 0)});
    function optionConditions(exit) {
      return session.conditionMet(exit.id);
    }
    function updateOptions() {
      if (!investigationRows.length) return;
      const pos=playhead();
      for (const {exit,button,allowed,why} of investigationRows) {
        const track=core.hotspotFor(exit,pos.clip);
        const active=!exit.hotspots || core.hotspotActive(track,pos.time);
        button.disabled=(!allowed || !active) && !debug;
        if(!active)highlight(exit.id,false);
        const phase=active?'active':!track?'other':!Number.isFinite(pos.time)?'seek':pos.time<track.start?'early':
          track.gaps?.some(g=>pos.time>=g.start&&pos.time<g.end)?'gap':'late';
        if (phase===button.dataset.phase && button.dataset.optionClip===String(clipIndex))continue;
        button.dataset.phase=phase;button.dataset.optionClip=String(clipIndex);
        const hints=[];
        if (!track) hints.push('仅第 '+exit.hotspots.map(t=>t.clip+1).join('、')+' 段可操作');
        else if (phase==='gap') hints.push('目标暂不可见');
        else if (track.start || track.end!==null || !active) {
          // Preserve the row's height on both sides of a cue boundary so
          // enabling it does not resize the video while the viewer is aiming.
          const prefix = active?'生效中':!Number.isFinite(pos.time)?'定位中':phase==='early'?'未开始':'已结束';
          hints.push(prefix+' · '+track.start+' 秒至'+(track.end===null?'片末':track.end+' 秒'));
        }
        if (!allowed) hints.push('条件 · '+requirements(exit));
        why.textContent=(debug && (!active||!allowed)?'调试可越过 · ':'')+hints.join('　');
        why.hidden=!hints.length;
      }
    }
    function zones(node, m, token, live) {
      const exits = node.exits.filter(e => e.kind === 'option');
      if (node.type !== 'explore' || !exits.some(e => core.hotspotFor(e,clipIndex))) return;
      const entries = [];
      stage.dataset.hot = 'true';
      const layer = el('div', 'fp-zones');
      layer.hidden = true;
      backdrop.append(layer);
      exits.forEach((exit, i) => {
        const track = core.hotspotFor(exit,clipIndex);
        if (!track) return;
        const allowed = optionConditions(exit);
        const label = exit.label || '选项 ' + (i+1);
        const title = label + (allowed ? '' : ' · ' + (debug ? '调试可越过 · ' : '需要 ') + requirements(exit));
        const zone = button('fp-zone', '', event => {
          if (!live() || m.hidden || layer.hidden || zone.hidden || stage.dataset.hot!=='true')return;
          const pos=playhead();
          // CSS clips pointer events. Recheck the real position at the video
          // time of the click to also reject stale frames and polygon notches.
          if (event?.detail>0 && (track.points || track.rotation!==undefined || track.keys.some(k=>k.rotation!==undefined))) {
            const box=layer.getBoundingClientRect();
            if(!core.hotspotContains(track,pos.time,(event.clientX-box.left)/box.width,
              (event.clientY-box.top)/box.height,box.width,box.height))return;
          }
          transition(token,()=>session.choose(exit.id,pos));
        });
        // No native title tooltip: it can outlive a detached WebKit layer.
        zone.setAttribute('aria-label', '热区 ' + (exit.actionKey||i+1) + ' · ' + title);
        activeZones.set(exit.id,zone);
        linkHover(zone,exit.id,clipOn);
        zone.dataset.zone = exit.id;
        const tone=core.targetColor(exit.id,exits);
        zone.style.setProperty?.('--target-tone',tone);
        zone.dataset.tone=tone;
        zone.disabled = !allowed && !debug;
        if (!allowed) zone.classList.add('fp-zone-locked');
        const marker = el('span','fp-marker',exit.actionKey||String(i+1).padStart(2,'0'));
        if(exit.actionKey){
          zone.dataset.actionKey=exit.actionKey;
          zone.setAttribute('aria-keyshortcuts',exit.actionKey);
        }
        if (!allowed) marker.prepend(icon('lock'));
        let outline=null;
        if(track.points){
          const shape=document.createElementNS('http://www.w3.org/2000/svg','svg');
          const path=document.createElementNS('http://www.w3.org/2000/svg','polygon');
          outline=path;
          const points=track.points.map(p=>[p.x*100,p.y*100]);
          zone.style.clipPath='polygon('+points.map(([x,y])=>x+'% '+y+'%').join(',')+')';
          zone.classList.add('fp-polygon');
          shape.setAttribute('viewBox','0 0 100 100');
          shape.setAttribute('preserveAspectRatio','none');
          shape.setAttribute('aria-hidden','true');
          path.setAttribute('points',points.map(p=>p.join(',')).join(' '));
          path.setAttribute('vector-effect','non-scaling-stroke');
          shape.append(path);zone.append(shape);
        }
        zone.append(marker);
        layer.append(zone);
        entries.push({track,zone,marker,outline});
      });
      // Select one place for this clip, not a new place on every frame. A
      // moving button changes the destination of a pointer already in flight.
      let lastFrame='', folded=false, manualFold=false;
      const fold=button('fp-choice-toggle','',()=>{
        if(!live())return;
        manualFold=true;
        folded=!folded;
        showFoldState();
      });
      function showFoldState(){
        stage.dataset.choiceFolded=String(folded);
        fold.setAttribute('aria-expanded',String(!folded));
        fold.setAttribute('aria-label',folded?'展开调查选项':'收起调查选项，保留字幕');
        fold.replaceChildren(icon(folded?'after':'before'),el('span','',folded?'选项':'收起'));
      }
      fold.dataset.action='fold-choices';
      fold.hidden=true;
      showFoldState();
      main.append(fold);

      function dockChoices(box) {
        const w=backdrop.clientWidth,h=backdrop.clientHeight;
        const frameKey=[w,h,box.width,box.height].join('/');
        if(frameKey===lastFrame || !(w>0 && h>0))return;
        lastFrame=frameKey;
        const short=h<=570, phone=w<=600, compact=short&&w>h;
        const margin=Math.max(10,Math.min(34,Math.round(.024*w)));
        const gap=compact?3:7, handle=44, maxWidth=w-2*margin-handle-gap;
        const top=Math.max(bar.offsetHeight||0,short?48:phone?50:70)+6;
        // Timed captions get their largest line budget for the whole clip.
        // Do not measure the transient hint or the current caption's height.
        const timed=stage.dataset.captions==='true';
        const rail=stage.dataset.rail==='true',sequence=stage.dataset.sequence==='true';
        const base=sequence?(rail?(short?73:97):58):rail?(short?41:60):26;
        const computed=parseFloat(globalThis.getComputedStyle?.(main)?.paddingBottom);
        const reserve=timed?Math.min(94,Math.max(66,.06*w)):0;
        const padding=Number.isFinite(computed)?Math.max(base,computed-reserve):base;
        const prose=main.getElementsByClassName?.('fp-prose')[0];
        const font=short?15:phone?16:Math.max(17,Math.min(timed?30:28,(timed ? .018 : .0162)*w));
        const lines=text=>String(text||'').split('\n').reduce((n,s)=>n+Math.max(1,Math.ceil(s.length*font/Math.min(w*.81,40*font))),0);
        const rowHeight=font*(short?1.35:1.55);
        const captionHeight=timed?(node.captions||[]).reduce((n,c)=>c.clip===clipIndex?
          Math.max(n,Math.ceil(lines(c.text)*rowHeight)):n,0):0;
        const textHeight=timed?0:prose?.offsetHeight||Math.min(h*.27,Math.ceil(lines(node.text||node.title)*rowHeight));
        const bottom=Math.floor(h-padding-Math.max(textHeight,captionHeight)-(compact?4:13));
        const room=bottom-top;
        if(maxWidth<130 || room<44) {
          fold.hidden=true;
          delete stage.dataset.choiceDock;delete stage.dataset.choiceFolded;
          return;
        }

        // Sample each active interval and its authored keys. Rotate the
        // enclosing rectangle in picture pixels to conservatively include
        // the polygon, then project through the exact same contain fit.
        const footprints=[];
        for(const {track} of entries){
          const begin=track.start||0;
          const end=Math.min(track.end??Infinity,Math.max(begin,track.keys.at(-1)?.time||0,
            m.videoWidth&&Number.isFinite(m.duration)?m.duration:0));
          const count=Math.min(360,Math.ceil((end-begin)*24));
          const samples=new Set([begin,end]);
          for(let i=1;i<count;i++)samples.add(begin+i*(end-begin)/count);
          const stride=Math.max(1,Math.ceil(track.keys.length/120));
          for(let i=0;i<track.keys.length;i+=stride)samples.add(track.keys[i].time);
          const gaps=track.gaps||[];
          const gapStride=Math.max(1,Math.ceil(gaps.length/120));
          for(let i=0;i<gaps.length;i+=gapStride)samples.add(gaps[i].end);
          for(const time of samples){
            if(!core.hotspotActive(track,time))continue;
            const r=core.hotspotRect(track,time);
            const a=(r.rotation||0)*Math.PI/180,c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a));
            const x=box.left+(r.x+r.w/2)*box.width,y=box.top+(r.y+r.h/2)*box.height;
            const dx=(r.w*box.width*c+r.h*box.height*s)/2+5;
            const dy=(r.h*box.height*c+r.w*box.width*s)/2+5;
            footprints.push({x,y,dx,dy});
          }
        }
        // Minimize obscured target centers first and the area covered next.
        // Ties prefer a lower strip, then a side column, then an upper strip.
        const n=exits.length, row=compact?44:short?50:56;
        const colMin=exits.some(e=>e.actionKey||e.label.length>10)?204:178;
        const area=(r,l,t,a,b)=>Math.max(0,Math.min(l+a,r.x+r.dx)-Math.max(l,r.x-r.dx))*
          Math.max(0,Math.min(t+b,r.y+r.dy)-Math.max(t,r.y-r.dy));
        let best;
        function consider(x,y,width,height,columns,side,tag) {
          const bx=side==='left'?x:x+width+gap;
          const by=y+height-handle;
          const px=side==='left'?x+handle+gap:x;
          let loss=0,centers=0,worst=0;
          for(const r of footprints){
            const ratio=(area(r,px,y,width,height)+area(r,bx,by,handle,handle))/(4*r.dx*r.dy);
            if(ratio>0) {
              if((r.x>=px&&r.x<=px+width&&r.y>=y&&r.y<=y+height)||
                 (r.x>=bx&&r.x<=bx+handle&&r.y>=by&&r.y<=by+handle))centers++;
              loss+=ratio;worst=Math.max(worst,ratio);
            }
          }
          const score=centers*10000+worst*100+loss;
          if (!best||score<best.score)best={score,centers,worst,x:px,y,width,height,columns,bx,by,tag};
        }
        const choices=[];
        for(let columns=Math.min(3,n);columns>=1;columns--){
          const rows=Math.ceil(n/columns);
          if(columns>1&&maxWidth<columns*colMin+(columns-1)*gap)continue;
          const width=Math.min(maxWidth,columns===1?(compact?180:Math.max(250,Math.min(356,Math.round(.23*w)))):
            columns*Math.max(colMin,Math.min(282,Math.round(w*.21)))+(columns-1)*gap);
          const height=Math.min(room,Math.min(3,rows)*(row+gap)-gap);
          choices.push({width,height,columns,scroll:rows*(row+gap)-gap>height});
        }
        choices.sort((a,b)=>Number(a.scroll)-Number(b.scroll)||
          Number(n%a.columns!==0)-Number(n%b.columns!==0));
        outer:for(const [name,ay] of [['lower',1],['upper',0],['middle',.5]]){
          for(const {width,height,columns} of choices){
            const y=Math.round(top+(room-height)*ay);
            for(const [side,ax] of [['center',.5],['left',0],['right',1]]){
              const x=Math.round(margin+(maxWidth-width)*ax);
              consider(x,y,width,height,columns,side,name+'-'+side);
              if(best.score===0)break outer;
            }
          }
        }
        if(!best)return;
        stage.dataset.choiceDock=best.tag;
        stage.dataset.choiceCompact=String(compact);
        // When even the best position covers a center or more than a fifth
        // of a target's padded box, start with just the list handle. A manual
        // decision survives later resizes and orientation changes.
        if(!manualFold)folded=best.centers>0||best.worst>.2;
        showFoldState();
        const dims={x:best.x,y:best.y,w:best.width,h:best.height,bx:best.bx,by:best.by,row,gap};
        for(const [key,value] of Object.entries(dims))main.style.setProperty?.('--fp-menu-'+key,value+'px');
        main.style.setProperty?.('--fp-menu-cols',String(best.columns));
        fold.hidden=false;
      }
      let drawId=null;
      const dynamic=entries.some(({track:t})=>t.keys.length || t.start!==0 || t.end!==null || t.gaps?.length);
      function paint() {
        if(!live())return;
        const time=playhead().time;
        for(const {track,zone,marker,outline} of entries){
          zone.hidden=!core.hotspotActive(track,time);
          if (zone.hidden)continue;
          const r=core.hotspotRect(track,time);
          if(outline){
            const points=core.hotspotPoints(track,time);
            zone.style.clipPath='polygon('+points.map(p=>(100*p.x)+'% '+(100*p.y)+'%').join(',')+')';
            outline.setAttribute('points',points.map(p=>(100*p.x)+','+(100*p.y)).join(' '));
          }
          const angle=r.rotation||0;
          zone.style.transform='rotate('+angle+'deg)';
          marker.style.transform='rotate('+(-angle)+'deg)';
          Object.assign(zone.style, {left:r.x*100+'%',top:r.y*100+'%',width:r.w*100+'%',height:r.h*100+'%'});
        }
        updateOptions();
        if(dynamic && !m.paused && !m.ended && !m.hidden && drawId===null)
          drawId=requestAnimationFrame(()=>{drawId=null;paint()});
      }
      function align() {
        if (!live()) return;
        const box = containFrame(backdrop.clientWidth, backdrop.clientHeight,
          m.videoWidth || m.naturalWidth, m.videoHeight || m.naturalHeight);
        layer.hidden = !box || m.hidden === true;
        if (box) for (const [k,v] of Object.entries(box)) layer.style[k] = v+'px';
        if (box) dockChoices(box);
        paint();
      }
      for (const name of ['load','loadedmetadata','resize']) clipOn(m,name,align);
      for (const name of ['play','playing','pause','timeupdate','seeking','seeked','ended']) clipOn(m,name,paint);
      let observer;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(align);
        observer.observe(backdrop);
      } else globalThis.addEventListener?.('resize',align);
      refreshZones=paint;
      releaseFrame=()=>{
        fold.hidden=true;
        retireButton(fold);fold.remove?.();
        delete stage.dataset.choiceDock;delete stage.dataset.choiceFolded;delete stage.dataset.choiceCompact;
        layer.hidden=true;
        for(const {zone,outline} of entries) {
          highlight(zone.dataset.zone,false);
          activeZones.delete(zone.dataset.zone);
          retireButton(zone);
          zone.style.clipPath='none';
          outline?.setAttribute('points','');
        }
        layer.replaceChildren();layer.remove?.();
        if(drawId!==null)cancelAnimationFrame(drawId);
        observer?.disconnect();
        if(!observer)globalThis.removeEventListener?.('resize',align);
        refreshZones=null;
      };
      align();
    }
    function loadMedia(node, token, resume, audioSave) {
      const inherit = ['choice', 'explore', 'qte'].includes(node.type);
      clipIds = core.mediaIds(node);
      if (!clipIds.length && inherit && lastImage) clipIds.push(lastImage);
      clipIndex = resume?.index || 0;
      if (clipIds.length) showClip(node, token, clipIndex, resume, audioSave, !resume&&clipIndex===0);
      else {
        lastImage='';stage.dataset.clip='';
        if(held&&node.type==='ending')stage.dataset.still='true';
        else if(!node.combat?.clips?.idle)releaseHeld();
        attachCaptions(node,null,()=>!disposed&&token===revision);
      }
    }
    function showClip(node, token, index, resume, audioSave, firstClip=false) {
      if (disposed || token !== revision || index < 0 || index >= clipIds.length) return;
      clearClip();
      const generation = clipRevision;
      const live = () => !disposed && revision === token && generation === clipRevision;
      const move = step => { if (live()&&!session.pendingResult) showClip(node, token, index + step); };
      clipIndex = index;
      stage.dataset.clip = String(index);
      updateOptions();
      const assetId = clipIds[index], a = assets.get(assetId);
      const sameImage = assetId === lastImage;
      lastImage = '';
      if (clipIds.length > 1) {
        stage.dataset.sequence='true';
        const nav = el('div','fp-clips');
        const prev = tool('before','上一段',()=>move(-1),'previous-clip');
        const next = tool('after','下一段',()=>move(1),'next-clip');
        prev.disabled = index === 0;
        next.disabled = index === clipIds.length - 1;
        const label = el('span','fp-clip-name',a?.name || '缺失素材');
        label.title = label.textContent;
        const note = next.disabled ? '最后一段' : a?.type === 'image' ? '手动切换' : '播完切换';
        nav.append(prev,el('b','', (index+1)+' / '+clipIds.length),next,label,el('span','fp-clip-note',note));
        playback.append(nav);
      }
      const local = options.assetURL && core.localMedia(a);
      if (!a || !['image','audio','video'].includes(a.type) || (!local && (typeof a.data !== 'string' ||
          !a.data.slice(0,12).toLowerCase().startsWith('data:'+a.type+'/')))) {
        releaseHeld();
        attachCaptions(node,null,live);
        warn('找不到可用的本地素材，仍可切换片段或继续剧情。');
        return;
      }
      const cut=a.type==='video'&&node.cuts?.find(q=>q.clip===index);
      const inPoint=cut?.start||0;
      if(!resume&&inPoint>0)resume={index,inherited:'',time:inPoint,paused:false};
      const m = el(a.type === 'image' ? 'img' : a.type, 'fp-media');
      const outPoint=()=>Math.min(m.duration,cut?.end??Infinity);
      let cutFinished=false;
      const rail = el('div', 'fp-rail');
      clipOn(m,'error', () => {
        if (!live()) return;
        pendingSeek = null;
        warn('素材「'+a.name+'」无法播放，请检查文件及编码。可手动切换片段或继续剧情。');
        m.hidden = true;
        gatePicture(false);
        releaseHeld();
        lastImage = '';
        stage.dataset.hot = 'false';
        rail.hidden = true;
      });
      backdrop.append(m);
      if(a.type==='audio')releaseHeld();else prepareFrame(m,a.type,live);
      if(a.type!=='image') media=m;
      stage.dataset.rail=media?'true':'false';
      attachCaptions(node,m,live);
      if(resume?.time>0)pendingSeek=resume;
      if (a.type !== 'audio') zones(node,m,token,live);
      if (a.type === 'image') {
        lastImage = assetId;
        if (sameImage) m.classList.add('fp-still');
        m.alt = '';
        m.src = options.assetURL ? options.assetURL(a) : a.data;
        return;
      }
      media = m;
      m.playsInline = true;
      m.muted = muted;
      m.preload = 'auto';
      const play = tool('play','播放',()=>{ if (live()) m.paused ? tryPlay() : m.pause(); },'play');
      const sound = tool('sound','静音',()=>{ if (live()) muted = m.muted = !m.muted; },'sound');
      const seek = el('input','fp-seek');
      seek.type = 'range';
      seek.min = '0';
      seek.max = '1000';
      seek.value = '0';
      seek.disabled = true;
      seek.setAttribute('aria-label','媒体进度');
      const time = el('span','fp-time');
      const hint = button('fp-play-hint','',tryPlay);
      rail.append(play,hint,seek,time,sound);
      playback.append(rail);
      function updateTime() {
        if (!live()) return;
        if(cut&&Number.isFinite(outPoint())){
          const t=pendingSeek?.time??m.currentTime,span=outPoint()-inPoint;
          time.textContent=Math.max(inPoint,Math.min(t,outPoint())).toFixed(2)+' / '+outPoint().toFixed(2)+' 秒';
          seek.disabled=!(span>0);
          if(!seek.disabled)seek.value=String(Math.round(Math.min(1,Math.max(0,(t-inPoint)/span))*1000));
          paintRange(seek);
          return;
        }
        const precise=node.type==='explore' && node.exits.some(e=>e.hotspots?.length);
        time.textContent = precise && Number.isFinite(m.duration) ?
          m.currentTime.toFixed(2)+' / '+m.duration.toFixed(2)+' 秒' : timecode(m.currentTime)+' / '+timecode(m.duration);
        seek.disabled = !(m.duration > 0 && Number.isFinite(m.duration));
        if (!seek.disabled) seek.value = String(Math.round(m.currentTime / m.duration * 1000));
        paintRange(seek);
      }
      function updateButtons() {
        if (!live()) return;
        play.replaceChildren(icon(m.paused ? 'play' : 'pause'));
        play.title = m.paused ? '播放' : '暂停媒体';
        play.setAttribute('aria-label',play.title);
        sound.replaceChildren(icon(m.muted ? 'mute' : 'sound'));
        sound.title = m.muted ? '取消静音' : '静音';
        sound.setAttribute('aria-label',sound.title);
        if (!m.paused) hint.textContent = '';
      }
      function tryPlay() {
        if (!live()) return;
        if(cut&&(cutFinished||m.currentTime>=outPoint())){
          cutFinished=false;m.currentTime=inPoint;
        }
        m.play().then(()=>{
          if (live() && videoTransport?.m===m && !m.paused && !m.seeking)videoTransport.ready();
        }).catch(err => {
          if (!live() || err.name === 'AbortError') return;
          if(videoTransport?.m===m)videoTransport.failed();
          if (err.name === 'NotAllowedError') hint.textContent = '点击播放';
          else warn('媒体播放失败，请检查浏览器是否支持此编码。');
        });
      }
      if(a.type==='video')attachVideo(m,live,resume,audioSave,firstClip,rail,updateTime);
      clipOn(seek,'input',()=>{
        if (live() && !seek.disabled) {
          cutFinished=false;
          m.currentTime = inPoint+Number(seek.value)*(outPoint()-inPoint)/1000;
          if(videoTransport?.m===m)videoTransport.sync(true);
          refreshZones?.();updateTime();
        }
      });
      for (const event of ['play','pause','volumechange']) clipOn(m,event,updateButtons);
      for (const event of ['timeupdate','durationchange','loadedmetadata']) clipOn(m,event,updateTime);
      // Absolute source time is shared by the image, speech, hotspots and
      // captions. A cut only narrows the playable range; it is not a new node.
      if(cut){
        let id=null;
        const stopAtCut=()=>{
          if(!live()||pendingSeek||m.seeking||cutFinished||session.pendingResult)return;
          const end=outPoint();
          if(!Number.isFinite(end))return;
          if(end<=inPoint){m.pause();warn('视频切点超出当前素材，请返回工作台调整。');return}
          if(m.currentTime<inPoint-.002){m.currentTime=inPoint;return}
          if(cut.end===null||m.currentTime<end-.0005||m.paused&&!m.ended)return;
          cutFinished=true;
          if(index+1<clipIds.length){move(1);return}
          m.pause();
          if(Math.abs(m.currentTime-end)>.001)m.currentTime=end;
          videoTransport?.sync(true);refreshZones?.();captionClock?.refresh?.();updateTime();
        };
        const pulse=()=>{
          id=null;stopAtCut();
          if(live()&&!m.paused&&!m.ended&&!cutFinished)id=requestAnimationFrame(pulse);
        };
        clipOn(m,'playing',()=>{if(id===null)pulse()});
        clipOn(m,'timeupdate',stopAtCut);
        clipOn(m,'seeked',stopAtCut);
        clipListeners.push(()=>{if(id!==null)cancelAnimationFrame(id)});
      }
      clipOn(m,'ended',()=>{if(!cutFinished&&!session.pendingResult&&index+1<clipIds.length)move(1)});
      if (resume?.time > 0) {
        pendingSeek = resume;
        clipOn(m,'loadedmetadata',()=>{
          if (!live()) return;
          pendingSeek = null;
          try {
            m.currentTime = Number.isFinite(m.duration) ? Math.min(outPoint(), Math.max(inPoint,resume.time)) : resume.time;
          } catch { warn('无法定位到已存媒体时间，改从片段开头播放。'); }
          if(videoTransport?.m===m)videoTransport.sync(true);
          refreshZones?.();
          if (!resume.paused) tryPlay();
        },{once:true});
      }
      updateButtons();
      updateTime();
      m.src = options.assetURL ? options.assetURL(a) : a.data;
      if (!resume?.time && !resume?.paused) tryPlay();
    }
    function changes(previous) {
      const list = el('div', 'fp-changes');
      for (const d of variables) {
        const old = previous ? previous[d.id] : d.initial;
        const current = session.state[d.id];
        if (old === current) continue;
        const label = d.name + '  ' + (d.kind === 'stat' ? old + ' → ' : '') + display(d, current);
        list.append(el('span', 'fp-change', label));
      }
      return list;
    }
    function requirements(exit) {
      return exit.conditions.map(c => {
        const d = defs.get(c.ref);
        if (!d) return '未知设定';
        if (typeof c.value === 'boolean') {
          const expected = c.op === '!=' ? !c.value : c.value;
          if (d.kind === 'item') return (expected ? '持有' : '未持有') + '「' + d.name + '」';
          if (d.kind === 'clue') return (expected ? '已发现' : '尚未发现') + '「' + d.name + '」';
          return '「' + d.name + '」为' + display(d, expected);
        }
        const op = ({ '==': '=', '!=': '≠', '>=': '≥', '<=': '≤' })[c.op] || c.op;
        return d.name + ' ' + op + ' ' + display(d, c.value);
      }).join('，');
    }
    const hitSpots=[[50,47],[29,36],[70,55],[63,31],[34,58],[49,39],[72,42],[40,29]];
    function qteUI(panel,node,token) {
      const field=el('div','fp-qte-field');
      const top=el('div','fp-qte-status');
      const progress=el('span','fp-hit-count');
      const errors=el('span','fp-mistakes');
      const feedback=el('span','fp-feedback');
      feedback.setAttribute('role','status');
      const key=core.keyLabel?core.keyLabel(node.key):(node.key==='Space'?'空格':node.key);
      const clock=el('span','fp-qte-clock');
      const target=button('fp-qte','',e=>{
        e?.stopPropagation?.();
        attempt(token,node.key);
      });
      target.dataset.qteKey=node.key;
      if(node.actionIcon)target.dataset.actionIcon=node.actionIcon;
      target.setAttribute('aria-keyshortcuts',node.key);
      target.setAttribute('aria-label','点击目标或按'+key);
      const qteIcon=actionVisual(node.actionIcon);
      if(qteIcon)target.append(qteIcon);
      target.append(el('kbd','',key),clock);
      const center=el('span','fp-qte-instruction','点亮圈或按 '+key);
      sceneButtons.push(target);
      field.append(target);
      top.append(progress,errors,feedback,center);
      panel.append(field,top);
      if(node.qte)sceneOn(field,'click',event=>{
        if(event.target===field)attempt(token,'!miss');
      });
      challenge={target,clock,field,progress,errors,feedback};
      drawChallenge(node,'');
    }
    function drawChallenge(node,result){
      const q=session.qte||{hits:0,mistakes:0};
      const goal=node.qte?.hits||1,allowed=node.qte?.mistakes||0;
      const [x,y]=hitSpots[q.hits%hitSpots.length];
      const {target,field,progress,errors,feedback}=challenge;
      target.style.left=x+'%';target.style.top=y+'%';
      target.dataset.index=String(q.hits);
      field.dataset.result=result;
      progress.textContent='命中 '+q.hits+' / '+goal;
      errors.hidden=!node.qte;
      errors.textContent='可再失误 '+Math.max(0,allowed-q.mistakes)+' 次';
      feedback.textContent=result==='hit'?'命中':result==='miss'?'未命中':'';
      feedback.dataset.result=result;
    }
    function attempt(token,key){
      if (disposed||token!==revision||!challenge||!drawer.hidden||debug)return;
      const n=session.node, before=session.qte?.mistakes;
      transition(token,()=>session.press(key));
      if (token!==revision || !challenge)return;
      if(key===n.key || before!==session.qte?.mistakes){
        drawChallenge(n,key===n.key?'hit':'miss');
        stage.focus({preventScroll:true});
      }
    }
    function actions(node, token) {
      const panel = el('div', 'fp-actions');
      if (node.type==='qte' && !debug) {
        if(node.combat){
          if (!globalThis.FilmCombat?.mount)panel.append(el('div','fp-caution','战斗模块未载入。'));
          return panel;
        }
        qteUI(panel,node,token);
      }
      if (session.deadline) countdown(panel, node, token);
      const make = (exit, cls, label) => {
        const b = button(cls, label, () => transition(token, () => session.choose(exit.id,playhead())));
        sceneButtons.push(b);
        b.dataset.exit = exit.id;
        b.dataset.kind = exit.kind;
        return b;
      };
      if (node.type === 'ending') {
        const b = button('fp-next fp-again', '再看一次', () => {if(token===revision)start(project.start)});
        sceneButtons.push(b);
        b.prepend(icon('restart'));
        b.dataset.action = 'replay';
        panel.append(b);
      } else if (node.type === 'choice' || node.type === 'explore') {
        const exits = node.exits.filter(e => e.kind === 'option');
        panel.dataset.scroll=exits.length>3||exits.some(e=>e.label.length>22||e.conditions.length>1)?'true':'false';
        let open = 0;
        exits.forEach((exit, i) => {
          const allowed = optionConditions(exit);
          if (allowed) open++;
          const b = make(exit, 'fp-option', '');
          optionButtons.set(exit.id,b);
          linkHover(b,exit.id,sceneOn);
          const copy = el('span', 'fp-option-copy');
          copy.append(el('span', '', exit.label || '选项 ' + (i + 1)));
          if (!allowed) {
            b.disabled = !debug;
            b.classList.add('fp-locked');
            copy.append(el('small', '', (debug ? '调试可越过 · ' : '条件 · ') + requirements(exit)));
          }
          if (exit.hotspots?.length) {
            const why=el('small','fp-zone-hint');
            if (!allowed) copy.replaceChildren(el('span','',exit.label || '选项 '+(i+1)));
            copy.append(why);
            investigationRows.push({exit,button:b,allowed,why});
          }
          const ordinal=el('span','fp-index',String(i+1).padStart(2,'0'));
          if(node.type==='explore' && allowed)ordinal.style.color=core.targetColor(exit.id,exits);
          b.append(ordinal);
          const customVisual=actionVisual(exit.actionIcon);
          if(customVisual){b.dataset.actionIcon=exit.actionIcon;b.append(customVisual)}
          keycap(b,exit.actionKey);
          b.append(copy,icon(!allowed ? 'lock' : 'next'));
          panel.append(b);
        });
        updateOptions();
        if (!open && !debug) panel.append(el('div', 'fp-caution', session.deadline ?
          '没有可选项，倒计时结束后自动继续。' : '没有可选项。请从头重播，尝试其他路径。'));
        const timeout = node.exits.find(e => e.kind === 'timeout');
        if (debug && timeout) panel.append(make(timeout, 'fp-simulate', '模拟超时'));
      } else if (node.type === 'qte') {
        if (debug) {
          for (const e of node.exits) panel.append(make(e, 'fp-simulate', e.kind === 'success' ? '模拟成功' : '模拟失败'));
        }
      } else if (node.exits.length) {
        const next = node.exits[0];
        const b = make(next, 'fp-next', next.label || '继续');
        const nextVisual=actionVisual(next.actionIcon);
        if(nextVisual){b.dataset.actionIcon=next.actionIcon;b.prepend(nextVisual)}
        keycap(b,next.actionKey);
        b.append(icon('next'));
        panel.append(b);
      }
      return panel;
    }

    function clearScene() {
      revision++;
      stage.dataset.resolving='false';
      if(saveButton)saveButton.disabled=false;
      if(challenge){
        challenge.field.hidden=true;challenge.field.style.visibility='hidden';
        challenge.target.disabled=true;
        for(const el of [challenge.progress,challenge.errors,challenge.feedback,challenge.clock]){
          el.hidden=true;el.textContent='';
        }
      }
      disposeFight?.();disposeFight=null;
      unbind(sceneListeners);
      optionButtons.clear();
      for(const b of sceneButtons.splice(0))retireButton(b);
      investigationRows=[];
      challenge=null;
      clearTimeout(alarm);
      cancelAnimationFrame(frame);
      // Retire every old overlay BEFORE muting, detaching or resetting the
      // surface. Capture the actual terminal shot, never the idle below it.
      main.replaceChildren();
      clearClip(!disposed&&reel?snapshotFrame(reel.picture()):null);
      reel?.close();reel=null;
      notice.textContent = '';
    }
    function render(previous, resume, audioSave) {
      clearScene();
      const node = session.node;
      stage.dataset.node = node?.id || '';
      stage.dataset.type = session.error ? 'error' : node?.type || 'error';
      chapter.textContent = chapters.get(node?.chapter)?.title || '';
      stage.dataset.combat=node?.type==='qte'&&node.combat&&!debug?'true':'false';
      minimal.hidden=node?.type!=='explore';
      changeView(false);
      if (session.error || !node) {
        releaseHeld();
        mixer?.reset();
        const fault = el('section', 'fp-fault');
        fault.setAttribute('role', 'alert');
        fault.append(el('h2', '', '无法继续播放'), el('p', '', session.error || '找不到当前节点'),
          button('fp-next', '从头重播', () => start(project.start)));
        main.append(fault);
      } else {
        if (mixer) {
          if (resume && audioSave) mixer.restore(audioSave);
          else {
            if (resume) mixer.reset();
            mixer.enter(node);
          }
        }
        loadMedia(node, revision, resume, audioSave);
        const scene = el('div', 'fp-scene');
        const prose = el('div', 'fp-prose');
        prose.dataset.empty=String(!node.text);
        prose.setAttribute('aria-live', 'polite');
        prose.setAttribute('aria-atomic', 'true');
        const speaker = node.type === 'dialogue' && defs.get(node.character)?.name;
        const label = ({ ending: '结局', chapter: '章节', explore: '探索', choice: '抉择', qte: '即时行动' })[node.type];
        if (label) prose.append(el('span', 'fp-kicker', label));
        prose.append(el('h2', 'fp-title', speaker || node.title));
        if (node.text) {
          prose.dataset.long=node.text.length>90?'true':'false';
          prose.append(el('p', 'fp-copy', node.text));
        }
        if (!resume) prose.append(changes(previous));
        if(stage.dataset.combat!=='true')scene.append(prose);
        scene.append(actions(node, revision));
        main.append(scene);
      }
      main.scrollTop = 0;
      renderState();
      if (drawer.hidden) stage.focus({ preventScroll: true });
      if (!session.error&&stage.dataset.combat==='true'&&globalThis.FilmCombat?.mount) {
        const token=revision;
        const prior={...session.state};
        const clips=node.combat.clips,live=()=>!disposed&&revision===token;
        const ownsIdle=!!clips?.idle&&!clipIds.length;
        if(ownsIdle)gatePicture(true);
        if(clips&&Object.keys(clips).length){
          reel=FilmCombat.createReel({
            stage,config:node.combat,warn,
            resolve:id=>{
              const a=assets.get(id);
              if(a?.type!=='video')return '';
              if(options.assetURL&&core.localMedia(a))return options.assetURL(a);
              if(typeof a.data!=='string'||!/^data:video\/[\w.+-]+;base64,/i.test(a.data))return '';
              return options.assetURL?options.assetURL(a):a.data;
            },
            visible:()=>{if(live()&&ownsIdle){releaseHeld();gatePicture(false)}}
          });
        }
        const mounted=globalThis.FilmCombat.mount(stage,session,cue=>{
          if (!live())return;
          if(!drawer.hidden)showState(false);
          if(session.pendingResult&&reel){
            stage.dataset.resolving='true';
            if(saveButton)saveButton.disabled=true;
            stage.focus({preventScroll:true});
            reel.finish(cue,session.pendingResult,()=>{
              if(!live())return;
              session.finishBattle();
              render(prior);
            });
          }else render(prior);
        },()=>live()&&drawer.hidden,cue=>reel?.play(cue));
        if(live())disposeFight=mounted;else mounted();
      }
      if (!debug && typeof options.onProgress === 'function') options.onProgress(session.coverage);
    }
    function transition(token, act) {
      if (disposed || token !== revision || session.error) return;
      const previous = { ...session.state };
      if (act() || session.error) {
        if (!drawer.hidden) showState(false);
        render(previous);
      }
    }
    function start(startId) {
      if (disposed) return;
      lastImage = '';videoRate=1;
      videoTransport?.release();
      mixer?.reset();
      showState(false);
      session = core.create(project, { start: startId, debug, coverage, deferBattle:true });
      render(null);
    }
    function keydown(event) {
      if (disposed || event.isComposing || event.keyCode===229) return;
      wake();
      event.stopPropagation();
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      if (key === 'Escape') {
        if (!drawer.hidden) showState(false);
        else if (stage.dataset.minimal==='true') changeView(false);
        else if (editor && document.fullscreenElement !== stage) close();
        return;
      }
      if (key === 'Tab' && editor) {
        const tabs = [...stage.querySelectorAll('button:enabled,input:enabled,select:enabled')].filter(b => b.getClientRects().length);
        const first = tabs[0], last = tabs.at(-1);
        if (event.shiftKey && (event.target === first || event.target === stage)) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && event.target === last) {
          event.preventDefault();
          first?.focus();
        }
        return;
      }
      if (session.error || session.pendingResult || !drawer.hidden || event.shiftKey) return;
      const node=session.node, target=event.target;
      if (stage.dataset.combat==='true')return;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName||'') ||
          target?.closest?.('input,textarea,select,[contenteditable=true]') ||
          bar.contains?.(target)||playback.contains?.(target)||drawer.contains?.(target))return;
      const arrow=core.arrowKeys&&(Object.hasOwn(core.arrowKeys,key||'')?key:Object.hasOwn(core.arrowKeys,event.code||'')?event.code:'')||'';
      const physical=/^Key[A-Z]$/.test(event.code||'')?event.code.slice(-1):'';
      const letter=arrow||physical||(/^[a-z]$/i.test(key||'')?key.toUpperCase():'');
      const space=key===' '||event.code==='Space';
      const number=/^[1-9]$/.test(key||'');
      if(event.repeat){
        if(letter||number||space||key==='Enter')event.preventDefault();
        return;
      }
      if(node.type==='qte'&&!debug){
        if(space||letter||number){
          event.preventDefault();
          attempt(revision,space?'Space':letter||key);
        }
        return;
      }
      if(letter) {
        const e=node.exits.find(e=>e.actionKey===letter&&(e.kind==='next'||e.kind==='option'));
        if(!e)return;
        event.preventDefault();
        // One path for mouse, physical keys and numeric shortcuts, including
        // a final effective-window check at the actual event timestamp.
        updateOptions();
        if(e.kind==='option')optionButtons.get(e.id)?.click();
        else main.querySelector('[data-kind="next"]')?.click();
      } else if(number){
        const b=main.querySelectorAll('.fp-option')[Number(key)-1];
        if(b){event.preventDefault();updateOptions();b.click();}
      } else if((space||key==='Enter')&&target===stage){
        event.preventDefault();
        main.querySelector('[data-kind="next"]')?.click();
      }
    }
    function close() {
      if (disposed) return;
      teardown();
      options.onClose?.();
    }
    function teardown() {
      if (disposed) return;
      disposed = true;
      if(quietTimer!==null)clearTimeout(quietTimer);
      fileRequest++;
      clearScene();
      mixer?.dispose();
      stage.remove();
      before?.focus?.({ preventScroll: true });
    }
    stage.addEventListener('keydown', keydown);
    for (const event of ['keyup', 'wheel', 'pointerdown', 'click']) {
      stage.addEventListener(event, e => e.stopPropagation());
    }
    start(options.start || project.start);
    return teardown;
  }

  globalThis.FilmPlayer = { mount, containFrame };
})();

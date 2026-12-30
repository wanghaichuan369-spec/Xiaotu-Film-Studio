function options(list,value,empty){
  const missing=value!==''&&!list.some(([k])=>String(k)===String(value));
  return (empty!==undefined?`<option value="">${h(empty)}</option>`:'')+
    (missing?`<option selected value="${h(value)}">失效引用 · ${h(value).slice(0,10)}</option>`:'')+
    list.map(([k,t])=>`<option value="${h(k)}" ${String(k)===String(value)?'selected':''}>${h(t)}</option>`).join('');
}
function selectField(bind,list,value,empty,aria='请选择'){
  return `<select data-field="${bind}" aria-label="${aria}">${options(list,value,empty)}</select>`;
}
const row=(label,field)=>`<label class="field"><span>${label}</span>${field}</label>`;
const availableDefs=()=>p.defs.filter(d=>!['scene','character'].includes(d.kind));
function boolLabels(k,effect){
  if(k==='item')return effect?[[true,'获得'],[false,'移除']]:[[true,'持有'],[false,'未持有']];
  if(k==='clue')return effect?[[true,'发现'],[false,'移除']]:[[true,'已发现'],[false,'未发现']];
  return [[true,'是'],[false,'否']];
}
function rulesHTML(arr,section,eid){
  const effect=section==='effects',key=eid+'|'+section;
  const rules=arr.map((r,i)=>{
    const def=byId(p.defs,r.ref),num=def?.kind==='stat',prefix=key+'|'+i+'|';
    const ref=selectField(prefix+'ref',availableDefs().map(d=>[d.id,d.name]),r.ref,undefined,'引用设定');
    const ops=effect?[['set','设为'],...(num?[['add','加上']]:[])]:[['==','等于'],['!=','不等'],...(num?['>','>=','<','<='].map(op=>[op,op]):[])];
    const op=selectField(prefix+'op',ops,r.op,undefined,'运算');
    const value=num?`<input type="number" step="any" data-field="${prefix}value" aria-label="数值" value="${h(r.value)}">`:selectField(prefix+'value',boolLabels(def?.kind,effect),r.value,undefined,'目标值');
    return `<div class="rule">${ref}${op}${value}${btn('removeRule','x','','移除此条',key+'|'+i,'tiny')}</div>`;
  }).join('');
  return `<div class="rules"><div class="row sub">${!eid?'进入效果':effect?'出口效果':'全部条件成立'}${arr.length?'<small>'+arr.length+'</small>':''}<span class="spacer"></span>${btn('addRule','plus','添加',!eid?'添加进入效果':effect?'添加出口效果':'添加条件',key,'text-btn')}</div>${rules}</div>`;
}
function targetSelect(e){
  return `<div class="target-line">${selectField(e.id+'|target',p.nodes.map(n=>[n.id,(n.chapter!==chapter?'['+chapterTitle(n.chapter)+'] ':'')+(n.title||'未命名')]),e.target,'未连线 · 选择目标','目标节点')}${byId(p.nodes,e.target)?btn('locate','target','','定位目标',e.target,'tiny'):''}</div>`;
}
function hasRegion(e){return !!(e.hotspot||e.hotspots?.length)}
function allActionKeys(allowSpace=false){
  const arrows=[['ArrowUp','↑ 上方向键'],['ArrowDown','↓ 下方向键'],['ArrowLeft','← 左方向键'],['ArrowRight','→ 右方向键']];
  const letters=Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',k=>[k,k]);
  return [...(allowSpace?[['Space','空格']]:[]),...arrows,...letters];
}
function actionIconChoices(includeDefault=false){
  const presets=Object.entries(C.actionIcons||{
    up:'向上',down:'向下',left:'向左',right:'向右',
    attack:'攻击',guard:'格挡',burst:'重击',dodge:'闪避',
    escape:'逃跑',search:'调查',talk:'交谈',use:'互动'
  });
  return [...(includeDefault?[['','默认图标'],['none','无图标']]:[['','不显示图标']]),...presets];
}
function actionIconField(fieldId,currentIcon,includeDefault=false){
  const presets=C.actionIcons||{};
  const isCustom=!!currentIcon&&currentIcon!=='none'&&!Object.hasOwn(presets,currentIcon);
  const selectedVal=isCustom?'!custom':(currentIcon||'');
  const opts=[...actionIconChoices(includeDefault),['!custom','自定义符号 / Emoji…']]
    .map(([v,t])=>`<option value="${h(v)}" ${selectedVal===v?'selected':''}>${h(t)}</option>`).join('');
  return `<div class="icon-picker-row"><select data-field="${h(fieldId)}" aria-label="按钮图标">${opts}</select>${
    isCustom?`<input class="icon-custom-input" maxlength="4" data-field="${h(fieldId+'Custom')}" value="${h(currentIcon)}" placeholder="1-4字或图标" aria-label="自定义按钮符号">`:''
  }</div>`;
}
function actionOptions(list,active){
  const used=new Set(list.filter(e=>e!==active).map(e=>e.actionKey));
  return '<option value="">不额外绑定</option>'+allActionKeys(false).map(([k,label])=>
    `<option value="${k}" ${active.actionKey===k?'selected':''} ${used.has(k)?'disabled':''}>${label}${used.has(k)?' · 已用':''}</option>`).join('');
}
function setActionKey(list,active,key){
  const okKey=C.validActionKey?C.validActionKey(key):/^[A-Z]$/.test(key);
  if(!active||key&&(!okKey||list.some(e=>e!==active&&e.actionKey===key)))return false;
  if(key)active.actionKey=key;else delete active.actionKey;
  return true;
}
// A battle and its inactive ring-mode copy are the same editable settings.
// No field below touches the node's main media sequence or sound lanes.
// The picker grid swaps one full-width set of controls in place. Keep all
// nine underlying selects in the DOM for diagnostics, and decode only the
// currently visible poster through the canvas' existing queue.
function studioPoster(asset,action,id,label,small=false){
  const thumb=asset.type==='image'?`<img loading="lazy" alt="" src="${assetURL(asset)}">`:'<img alt="" hidden>';
  const request=asset.type==='video'?`data-studio-poster="${asset.id}"`:'';
  return `<button type="button" data-do="${action}" data-id="${id}" class="still studio-poster${small?' slot-poster':''}"
    title="${h(label)}" aria-label="${h(label)}" ${request}>
    ${thumb}<span>${icon(asset.type==='video'?'play':'fit',15)}${small?'原片':''}</span></button>`;
}
function requestStudioPosters(root){
  if(typeof canvasPosters==='undefined'||!canvasPosters.requestVisible)return;
  for(const cell of root.querySelectorAll?.('[data-studio-poster]')||[]){
    if(cell.closest('[hidden], details:not([open])')||cell.classList.contains('has-frame'))continue;
    const asset=byId(p.assets,cell.dataset.studioPoster);
    if(asset)canvasPosters.requestVisible(cell,asset);
  }
}
function selectBattleRole(role,focus=false){
  const section=$('#inspector .battle-sources');
  if(!section?.querySelectorAll||!Object.hasOwn(battleLabels(),role))return;
  section.dataset.activeRole=role;
  for(const tab of section.querySelectorAll('[data-role-tab]')){
    const selected=tab.dataset.roleTab===role;
    tab.setAttribute('aria-pressed',String(selected));
    if(selected&&focus)tab.focus({preventScroll:true});
  }
  for(const field of section.querySelectorAll('[data-battle-role]')){
    field.hidden=field.dataset.battleRole!==role;
  }
  requestStudioPosters(section);
}
function battleVideoFields(n,chosen){
  const config=battleConfig(n);
  if(!config)return '';
  const saved=!n.combat,labels=battleLabels(),roles=Object.keys(labels);
  const videos=p.assets.filter(isActionVideo);
  const sources=new Map(videos.map(a=>[a.id,a]));
  const choices=videos.map(a=>[a.id,a.name+(a.duration?' · '+Number(a.duration.toFixed(2))+' 秒':'')]);
  const slots=roles.map(role=>{
    const label=labels[role],id=config.clips?.[role]||'',source=sources.get(id);
    const cut=config.cuts?.[role],length=(cut?.end??source?.duration)-(cut?.start??0);
    const invalid=!!id&&!source;
    const over=length>battleLimit(role)+.001;
    const outside=source?.duration>0&&cut&&(cut.start>=source.duration||cut.end>source.duration+.001);
    const status=invalid?'失效':outside?'越界':over?'较长':id?'已绑定':'空位';
    return {role,label,id,source,cut,length,invalid,over,outside,status};
  });
  const count=slots.filter(s=>s.source).length;
  const selected=roles.includes(chosen)?chosen:
    slots.find(s=>s.invalid||s.outside)?.role||slots.find(s=>s.source)?.role||roles[0];
  const buttons=slots.map(({role,label,source,length,status})=>{
    const key=config.keys[role],name=source?.name||status;
    const shownLabel=config.names?.[role]?.trim()||label;
    const keyTag=C.keyLabel?C.keyLabel(key):key;
    const lengthTag=status==='已绑定'&&length>0?length.toFixed(2)+' s':status;
    return `<button type="button" data-role-tab="${role}" data-binding="${status}"
      aria-pressed="${role===selected}" aria-controls="slot-${role}" aria-label="${h(shownLabel+' · '+status+' · '+name)}"
      title="${h(shownLabel+' · '+name)}">
      <b>${h(shownLabel)}</b>${keyTag?`<kbd>${h(keyTag)}</kbd>`:''}
      <small><i></i>${lengthTag}</small></button>`;
  }).join('');
  const fields=slots.map(({role,label,id,source,cut,invalid,over,outside})=>{
    const input=selectField('battle/clip/'+role,[['!import','导入视频并绑定…'],...choices],id,'选择视频…',label+'动作视频');
    const range=cut?cut.start.toFixed(3)+' → '+(cut.end===null?'片尾':cut.end.toFixed(3)+' 秒'):'';
    const readout=invalid?'失效引用':outside?'切点越界':!id?'可选 · 空位自动跳过':range||
      (source?.duration?'全片 · '+source.duration.toFixed(3)+' 秒':'使用全片');
    return `<div id="slot-${role}" class="battle-source${invalid||outside?' invalid':over?' too-long':''}" data-battle-role="${role}" ${selected===role?'':'hidden'}>
      <div class="slot-title"><b>${label}</b><small class="battle-cut-time">${readout}</small></div>
      <div class="slot-pick">${input}
        ${btn('battleImport','upload','',id?'导入并替换'+label:'导入并绑定'+label+'视频',role,'tiny')}
        ${id?btn('battleClear','x','','清空'+label+'，保留素材',role,'tiny'):''}
      </div>
      ${source?`<div class="slot-tools">${studioPoster(source,'battlePreview',role,'预览'+label+'原片 · '+source.name,true)}
        ${btn('battleCut','sliders',cut?'调整切点 · 试播':'设置切点 · 试播','设置'+label+'的入点和出点并试播',role,'slot-cut'+(cut?' cut-set':''))}
      </div>`:''}
      ${over?'<small class="slot-warning">当前选段较长，建议控制在 '+battleLimit(role)+' 秒内。</small>':''}
    </div>`;
  }).join('');
  const unboundActions=!saved&&count>0?Object.keys(FilmCombat.labels).filter(k=>!config.clips?.[k]).map(k=>config.names?.[k]?.trim()||FilmCombat.labels[k]):[];
  return `<details class="battle-sources" data-mode="${saved?'ring':'battle'}" data-active-role="${selected}" ${saved?'':'open'}>
    <summary>${icon('right',14)}<strong>${saved?'已保留的战斗动作':'动作视频'}</strong><span class="spacer"></span><small>已绑定 ${count} / ${roles.length}</small></summary>
    ${saved?'<small>切回视频战斗后启用，当前圆环模式不播放。</small>':''}
    ${unboundActions.length?`<small class="slot-warning">提示：${h(unboundActions.join('、'))} 尚未绑定独立动作视频，实战中按数值结算、不插播镜头。</small>`:''}
    <div class="row">${btn('battleImport','upload','批量导入','按动作名填补空位，不覆盖已有绑定','','text-btn')}<span class="spacer"></span>${btn('mediaTab','film','视频素材库','从素材库指定动作','video','text-btn')}</div>
    <div class="role-grid" role="group" aria-label="选择要编辑的动作">${buttons}</div>
    <div class="battle-source-list">${fields}</div>
    <details class="battle-play-notes" data-inspect-group="battleHelp"><summary>批量匹配与播放规则</summary>
      <small>同名文件只填空位，如「攻击.mp4」或「strike.mp4」。重名素材请手动选用。</small>
      <small>静音覆盖画面，主片和分轨继续。攻击或重击后播放怪物受击，再回待机。空位跳过。</small>
      <small>普通动作建议在 4 秒内，新操作可打断。致命一击后播怪物死亡，战败直接播我方战败。结尾建议在 8 秒内，播完再走出口。</small>
    </details>
  </details>`;
}
function combatFields(n){
  const c=n.combat,items={hp:'我方生命',enemy:'敌方生命',damage:'攻击伤害',power:'来袭伤害',interval:'来袭间隔 · 秒'};
  const fields=Object.entries(items).map(([key,label])=>{
    const [min,max]=FilmCombat.limits[key];
    return row(label,`<input type="number" min="${min}" max="${max}" step="${key==='interval'?'.1':'1'}" data-field="battle/${key}" value="${c[key]}">`);
  });
  const keyOpts=allActionKeys(false);
  const bindings=Object.entries(FilmCombat.labels).map(([key,label])=>{
    const customName=c.names?.[key]||'';
    const customIcon=c.icons?.[key]||'';
    return `<div class="combat-btn-custom">
      <div class="combat-btn-grid">
        <input data-field="battle/name/${key}" maxlength="12" value="${h(customName)}" placeholder="${h(label)}（可改名）" aria-label="${label}按钮文字">
        ${selectField('battle/key/'+key,keyOpts,c.keys[key],undefined,label+'操作键')}
      </div>
      ${actionIconField('battle/icon/'+key,customIcon,true)}
    </div>`;
  });
  return `<details class="studio-fold" data-inspect-group="combat">
    <summary>${icon('right',14)}<strong>战斗参数、按钮文字与图标</strong><span class="spacer"></span>
      <small>${Object.keys(FilmCombat.labels).map(k=>h(C.keyLabel?C.keyLabel(c.keys[k]):c.keys[k])).join(' · ')}</small></summary>
    <section class="reaction-settings"><div>${fields.join('')}</div>
      <strong>画面操作键与自定义图标</strong><div class="combat-keys">${bindings.join('')}</div>
      <small>可自定义按钮名称（如逃跑、左闪）、方向键 ↑↓←→ 或 A–Z，以及预设或自定义符号图标。</small>
      <small>建议至少 12 秒。敌方生命归零即胜，我方生命归零或超时即败。</small>
    </section></details>`;
}
function setBattle(n,key,value){
  if(n.type!=='qte')return;
  if(key.startsWith('clip/'))return bindBattleVideo(n,key.slice(5),value);
  if(key==='mode'){
    if(value==='battle'&&!n.combat){
      commit(()=>{
        n.combat=FilmCombat.defaults();
        if(n.qte){n.savedTarget=n.qte;delete n.qte}
        if(n.savedBattle&&FilmCombat.valid(n.savedBattle)){n.combat=n.savedBattle;delete n.savedBattle}
      });
    }else if(value==='ring'&&n.combat){
      commit(()=>{
        n.savedBattle=n.combat;delete n.combat;
        if(C.validQTE(n.savedTarget)){n.qte=n.savedTarget;delete n.savedTarget}
      });
    }
    return;
  }
  if(!n.combat)return;
  const config=structuredClone(n.combat);
  if(key.startsWith('key/')){
    const action=key.slice(4);
    const okKey=FilmCombat.validKey?FilmCombat.validKey(value):/^[A-Z]$/.test(value);
    if(!Object.hasOwn(FilmCombat.labels,action)||!okKey)return;
    const other=Object.keys(FilmCombat.labels).find(k=>config.keys[k]===value);
    if(other)config.keys[other]=config.keys[action];
    config.keys[action]=value;
  }else if(key.startsWith('name/')){
    const action=key.slice(5);
    if(!Object.hasOwn(FilmCombat.labels,action))return;
    const trimmed=value.trim();
    if(!trimmed){if(config.names){delete config.names[action];if(!Object.keys(config.names).length)delete config.names}}
    else{(config.names??={})[action]=trimmed.slice(0,12)}
  }else if(key.startsWith('icon/')){
    const raw=key.slice(5),isCustom=raw.endsWith('Custom'),action=isCustom?raw.slice(0,-6):raw;
    if(!Object.hasOwn(FilmCombat.labels,action))return;
    const nextVal=value==='!custom'?'★':value.trim();
    if(!nextVal){if(config.icons){delete config.icons[action];if(!Object.keys(config.icons).length)delete config.icons}}
    else if(nextVal==='none'||C.validActionIcon?.(nextVal)){(config.icons??={})[action]=nextVal}
    else{inspect();toast('自定义图标最多 4 个字符');return}
  }else if(Object.hasOwn(FilmCombat.limits,key)){
    config[key]=Number(value);
  }else return;
  if(!FilmCombat.valid(config)){inspect();toast('数值不在可用范围，已保留原设置');return}
  // Updating a numeric combat setting does not change the field layout.
  commit(()=>n.combat=config,true,/^(key|icon)\//.test(key)?'all':'canvas');
}
function exitHTML(e,i){
  const option=e.kind==='option',test=option||e.kind==='yes';
  return `<section class="exit-config" data-exit-id="${e.id}">
    <div class="row"><b>${h(M.labels[e.kind]==='新选项'?'选项 '+(i+1):M.labels[e.kind])}</b><span class="spacer"></span>
    ${option&&current()?.type==='explore'?btn('hotspots','target',hasRegion(e)?'调整热区':'框选热区',undefined,e.id,'text-btn'):''}
    ${option?btn('removeOption','trash','','删除选项',e.id,'tiny'):''}</div>
    ${option?`<input data-field="${e.id}|label" value="${h(e.label)}" aria-label="选项文字" placeholder="选项文字">`:''}
    ${C.keyAllowed(current(),e)?`<div class="exit-controls-grid"><label class="screen-key">画面操作键<select data-field="${e.id}|actionKey" aria-label="画面操作键">${actionOptions(current().exits,e)}</select></label><label class="screen-key">按钮图标${actionIconField(e.id+'|actionIcon',e.actionIcon,false)}</label></div>`:''}
    ${targetSelect(e)}
    ${test?rulesHTML(e.conditions,'conditions',e.id):''}
    ${rulesHTML(e.effects,'effects',e.id)}
    </section>`;
}

// n.asset remains the first slot of the timeline, including for legacy projects.
// Use positions rather than IDs here so the same asset can occur repeatedly.
function clipMove(code){
  const n=current();
  if(!acceptsClips(n))return;
  const [from,to]=code.split('/').map(Number),ids=[...C.mediaIds(n)];
  if(!Number.isInteger(from)||!Number.isInteger(to)||!ids[from]||!ids[to]||from===to)return;
  const order=ids.map((_,i)=>i);
  ids.splice(to,0,ids.splice(from,1)[0]);
  order.splice(to,0,order.splice(from,1)[0]);
  commit(()=>M.setMediaIds(n,ids,order));
  $('#inspector [data-clip-index="'+to+'"]')?.scrollIntoView({block:'nearest'});
}
function clipRemove(index){setClip(Number(index),'')}
function setClip(index,id){
  const n=current();
  if(!acceptsClips(n)||!Number.isInteger(index)||index<0||(id&&!byId(p.assets,id)))return;
  const ids=[...C.mediaIds(n)];
  if(index>ids.length||(index===ids.length&&!id)||ids[index]===id)return;
  const order=ids.map((_,i)=>i);
  if(id){
    if(index===ids.length)order.push(null);
    ids[index]=id;
  }else{
    const affected=n.exits.filter(e=>e.hotspots?.some(area=>area.clip===index));
    const cues=n.captions?.filter(c=>c.clip===index).length||0;
    if(affected.length||cues){
      const last=affected.filter(e=>e.hotspots.length===1).length;
      const note=last?'其中 '+last+' 个选项将失去最后一个热区，恢复为不受片段和时间限制的列表选项。':'';
      if(!confirm('移除第 '+(index+1)+' 段将同时移除 '+affected.length+' 个热区和相关关键帧。'+(cues?'同时移除 '+cues+' 句字幕。':'')+note+'确认移除吗？'))return;
    }
    ids.splice(index,1);order.splice(index,1);
  }
  commit(()=>M.setMediaIds(n,ids,order));
}
function mediaFields(n){
  const ids=C.mediaIds(n),multi=ids.length>1,first=byId(p.assets,ids[0]);
  const choices=p.assets.map(a=>[a.id,a.name]);
  const img=first&&['image','video'].includes(first.type)?studioPoster(first,'viewMedia',first.id,'查看首段素材 · '+first.name):'';
  const clips=(ids.length?ids:['']).map((id,i)=>{
    const a=byId(p.assets,id);
    const position=String(i+1).padStart(2,'0');
    const label=i===0?'关联素材':'第 '+(i+1)+' 段素材';
    const field=selectField(i===0?'asset':'clip/'+i,choices,id,multi?undefined:'无素材',label);
    const art=a&&a.type!=='image';
    const cut=n.cuts?.find(q=>q.clip===i);
    const trim=a?.type==='video'?btn('cuts','time',cut?cut.start+' – '+(cut.end??'片尾')+' 秒':'设置切点','调整第 '+(i+1)+' 段视频切点和预看接缝',String(i),'text-btn clip-trim'):'';
    if(!multi)return `<div data-clip-index="0" class="seq-clip">${field}${art?btn('viewMedia','play','','预览素材',a.id,'tiny'):''}</div>${trim}`;
    const badge=a?btn('viewMedia','',position,'预览第 '+(i+1)+' 段 · '+mediaTypes[a.type]+' · '+a.name,id,'seq-index'):`<span class="seq-index bad">${position}</span>`;
    return `<div data-clip-index="${i}" class="seq-clip">
      ${badge}${field}
      ${i?btn('clipMove','left','','上移第 '+(i+1)+' 段',i+'/'+(i-1),'tiny seq-shift'):'<span class="seq-space"></span>'}
      ${i<ids.length-1?btn('clipMove','right','','下移第 '+(i+1)+' 段',i+'/'+(i+1),'tiny seq-shift'):'<span class="seq-space"></span>'}
      ${btn('clipRemove','x','','移除第 '+(i+1)+' 段，保留素材',String(i),'tiny')}
    </div>${trim}`;
  }).join('');
  const zones=n.exits.filter(hasRegion).length;
  return `<div class="field seq-editor">
    <div class="row"><span>${ids.length?'媒体序列 · '+ids.length+' 段':'关联素材'}</span><span class="spacer"></span>
      ${btn('attach','upload',ids.length?'替换首段':'导入','导入单个文件并绑定首段','','text-btn')}</div>
    ${img}${clips}
    <div class="seq-add">
      ${ids.length?selectField('appendClip',choices,'','从库中追加…','追加已有素材'):''}
      ${btn('importSequence','plus',ids.length?'导入追加':'批量导入序列','按文件选择器返回的顺序追加素材','','text-btn')}
    </div>
    ${multi?'<small>点序号预览。图片手动切段，音视频结束后自动切段。</small>':''}
    ${n.type==='explore'?`<div class="seq-hotspots">${btn('hotspots','target','编辑画面热区',undefined,'','seq-hotspot-btn')}<span title="已框选的选项数 / 全部选项数">${zones} / ${n.exits.length}</span></div>
    <small>每段可单独设热区。视频支持时段与关键帧。</small>`:''}
  </div>`;
}
function duckFields(lane){
  const duck=lane.duck,pct=duck?Math.round(duck.amount*100):0;
  return `<div class="lane-duck">
    <label class="duck-switch"><input type="checkbox" data-field="track/music/duck" ${duck?'checked':''}>对白响起时自动压低配乐</label>
    ${duck?`<label class="lane-level">降低<input type="range" aria-label="对白时配乐降低百分比" data-field="track/music/amount" min="0" max="100" step="1" value="${pct}"><output>${pct}%</output></label>
      <div class="lane-fades">
        <label>压低（秒）<input type="number" data-field="track/music/attack" step="0.01" min="0" max="60" value="${h(duck.attack)}"></label>
        <label>恢复（秒）<input type="number" data-field="track/music/release" step="0.01" min="0" max="60" value="${h(duck.release)}"></label>
      </div>
      <small>按对白素材的语音区间压低配乐。停顿时恢复，降低 65% 即保留原音量的 35%。</small>`:''}
  </div>`;
}
function laneFields(n,opened){
  const sources=p.assets.filter(a=>a.type==='audio').map(a=>[a.id,a.name]);
  const lanes=Object.entries(laneNames).map(([kind,name])=>{
    const lane=n.tracks?.[kind],active=!!lane?.asset&&!lane.stop;
    const source=active?byId(p.assets,lane.asset):null;
    const valid=source?.type==='audio';
    const count=lane?.segments?.length||(active?1:0);
    const timeline=lane?.layout==='timeline';
    const state=lane?.stop?'停止前轨':active?(valid?(timeline?'自由 · ':'')+(count>1?count+' 段 · ':'')+source.name:'失效引用'):'沿用或静音';
    const key='track/'+kind+'/';
    const field=selectField(key+'asset',[['!stop','停止上一节点的本轨'],...sources],lane?.stop?'!stop':lane?.asset||'','沿用可延续的声音，否则静音',name+(lane?.segments?'首段':'')+'素材');
    const pct=active?Math.round(lane.volume*100):0;
    const fade=(id,label)=>`<label>${label}（秒）<input type="number" data-field="${key+id}" aria-label="${name+label}秒" min="0" max="120" step="0.1" value="${h(lane[id])}"></label>`;
    const toggle=(id,label)=>`<label><input type="checkbox" data-field="${key+id}" aria-label="${name+label}" ${lane[id]?'checked':''}>${label}</label>`;
    return `<details class="lane" data-audio-lane="${kind}" ${opened.has(kind)?'open':''}>
      <summary>${icon('right',14)}<b>${name}</b><span class="truncate ${active&&!valid?'bad':''}" title="${h(state)}">${h(state)}</span>${active?`<small class="lane-pct">${pct}%</small>`:''}</summary>
      <div class="lane-settings">
        ${timeline?'<small>替换首段素材会保留位置、裁剪和交叉淡化。请复核素材时长。</small>':lane?.segments?'<small>下方仅替换首段，换源后首段裁剪会重置。</small>':''}
        <div class="row">${field}${valid?btn('viewMedia','play','','试听原始音频',source.id,'tiny'):''}</div>
        ${btn('audioEditor','sliders','波形裁剪与编排'+(count?' · '+count+' 段':''),'编辑'+name+'波形与片段顺序',kind,'lane-edit')}
        ${active&&kind==='voice'?'<small>在波形编辑器中检测或校正语音区间。重复使用同一音频时共用校正结果。</small>':''}
        ${active?`<label class="lane-level">音量<input aria-label="${name}音量百分比" type="range" min="0" max="100" step="1" data-field="${key}volume" value="${pct}"><output>${pct}%</output></label>
          <div class="lane-fades">${fade('fadeIn','淡入')}${fade('fadeOut','淡出')}</div>
          <div class="lane-toggles">${toggle('loop','循环')}${toggle('carry','跨节点续播')}</div>
          ${kind==='music'?duckFields(lane):''}`:
          `<small>${lane?.stop?'进入此节点时，按上一段声音的淡出时间停止本轨。':sources.length?'上一节点开启跨节点续播时，保持原播放位置。':'先在音频库导入本地音频。'}</small>`}
      </div>
    </details>`;
  }).join('');
  return `<section class="audio-lanes">
    <div class="row"><strong>声音分轨</strong><span class="spacer"></span>${btn('mediaTab','sound','音频库','打开音频素材库','audio','text-btn')}</div>
    ${lanes}
    <small>可按顺序播放，或在「波形裁剪与编排」切换到自由时间线，拖动片段叠放。开启续播后，下个节点沿用本轨时保持进度。</small>
  </section>`;
}
function changeLane(el){
  const n=current(),[,kind,field]=el.dataset.field.split('/');
  if(!acceptsClips(n)||!Object.hasOwn(laneNames,kind))return;
  if(field==='asset'){
    if(!setLaneSource(n,kind,el.value))el.value=n.tracks?.[kind]?.stop?'!stop':n.tracks?.[kind]?.asset||'';
    return;
  }
  const lane=n.tracks?.[kind];
  if(!lane?.asset)return;
  if(field==='duck'&&kind==='music'){
    if(!!lane.duck!==el.checked)commit(()=>{
      if(el.checked)lane.duck={amount:.65,attack:.15,release:.5};
      else delete lane.duck;
    });
    return;
  }
  if(['amount','attack','release'].includes(field)&&kind==='music'&&lane.duck){
    const scale=field==='amount'?100:1;
    const input=Number(el.value);
    const value=el.value!==''&&Number.isFinite(input)?Math.max(0,Math.min(field==='amount'?100:60,input))/scale:lane.duck[field];
    el.value=String(scale===100?Math.round(value*100):value);
    if(lane.duck[field]!==value)commit(()=>lane.duck[field]=value,true,'canvas');
    return;
  }
  let value;
  if(field==='carry'||field==='loop')value=el.checked;
  else if(['volume','fadeIn','fadeOut'].includes(field)){
    const volume=field==='volume',scale=volume?100:1;
    const input=Number(el.value);
    value=el.value!==''&&Number.isFinite(input)?Math.min(volume?100:120,Math.max(0,input))/scale:lane[field];
    el.value=String(volume?Math.round(value*100):value);
  }else return;
  // Keep the editing control focused. The copy in the main canvas only
  // needs refreshing for diagnostics, history, coverage and persistence.
  if(lane[field]!==value)commit(()=>lane[field]=value,true,'audio');
}
function showProperty(which){
  const root=$('#inspector');
  if(!root?.querySelectorAll||!['content','rules','audio'].includes(which))return;
  const panels=[...root.querySelectorAll('[data-pane]')];
  if(!panels.some(el=>el.dataset.pane===which))return;
  const positions=root.studioScroll??={};
  const old=root.dataset.paneName;
  if(old)positions[old]=root.scrollTop;
  root.dataset.paneName=which;
  for(const el of panels){
    el.hidden=el.dataset.pane!==which;
    if(!el.hidden&&el.dataset.deferred==='rules'){
      el.innerHTML=rulePanel(current());
      delete el.dataset.deferred;
    }
  }
  for(const el of root.querySelectorAll('.property-tabs button'))el.setAttribute('aria-pressed',String(el.dataset.id===which));
  root.scrollTop=old===which?0:positions[which]||0;
  if(which==='content')requestStudioPosters(root);
}
function rulePanel(n){
  const opts=['choice','explore'].includes(n.type);
  return `${rulesHTML(n.effects,'effects','')}
    <div class="divider"></div>
    <div class="row"><strong>${n.type==='ending'?'结局 · 播放结束':'出口与连线'}</strong><span class="spacer"></span>${opts?btn('addOption','plus','添加选项',undefined,'','text-btn'):''}</div>
    ${n.exits.map(exitHTML).join('')}`;
}
function reactionFields(n,chosen){
  const timer=['choice','qte'].includes(n.type);
  if(!timer)return '';
  const limit=row(n.type==='choice'?'选择时限 · 秒（0 不限时）':'时限 · 秒',`<input type="number" data-field="seconds" min="${n.type==='choice'?0:0.1}" step=".1" max="86400" value="${n.seconds}">`);
  if(n.type==='choice')return limit;
  const mode=row('互动方式',selectField('battle/mode',[['ring','圆环命中'],['battle','视频战斗']],n.combat?'battle':'ring',undefined,'互动方式'));
  if(n.combat)return `<div class="battle-mode">${mode}${limit}</div>`+battleVideoFields(n,chosen)+combatFields(n);
  return mode+`<section class="reaction-settings">
    <strong>圆环命中</strong>
    <div>${limit}${row('指定按键',selectField('key',allActionKeys(true),n.key,undefined,'指定按键'))}
    ${row('按钮图标',actionIconField('qteIcon',n.actionIcon,false))}
    ${row('目标次数',`<input type="number" min="1" max="30" step="1" data-field="hits" value="${n.qte?.hits??1}">`)}
    ${row('允许失误',`<input type="number" min="0" max="30" step="1" data-field="mistakes" value="${n.qte?.mistakes??0}">`)}</div>
    <label class="qte-enable"><input type="checkbox" data-field="scoring" ${n.qte?'checked':''}>启用命中计数与失误判定</label>
    <small>${n.qte?'同一轮倒计时内达到目标即成功。失误超限或超时即失败。':'单次按对即成功，忽略误按。调整次数会自动开启计数。'}</small>
  </section>`+battleVideoFields(n,chosen);
}
// Use stable data-field IDs, not document-wide selectors. Rebinding a clip
// or changing a rule rebuilds only this pane and may reorder repeated rows.
function rememberInspectorFocus(el){
  const control=globalThis.document?.activeElement;
  if(!control?.dataset?.field||!el.contains?.(control))return null;
  return {id:control.dataset.field,from:control.selectionStart,to:control.selectionEnd,
    direction:control.selectionDirection,top:control.scrollTop};
}
function restoreInspectorFocus(el,prior){
  if(!prior)return;
  const target=Array.from(el.querySelectorAll('[data-field]')).find(t=>t.dataset.field===prior.id);
  if(!target||target.disabled||target.closest('[hidden],details:not([open])'))return;
  target.focus({preventScroll:true});
  if(typeof prior.from==='number')target.setSelectionRange?.(prior.from,prior.to,prior.direction);
  if(prior.top)target.scrollTop=prior.top;
}
function inspect(){
  const el=$('#inspector'),n=current();
  const same=el.dataset.current===selected,pos=same?el.scrollTop:0;
  const opened=new Set(same?Array.from(el.querySelectorAll?.('[data-audio-lane][open]')||[],e=>e.dataset.audioLane):[]);
  const priorBattle=same?el.querySelector?.('.battle-sources'):null;
  const focus=same?rememberInspectorFocus(el):null;
  const openGroups=new Set(same?Array.from(el.querySelectorAll?.('[data-inspect-group][open]')||[],g=>g.dataset.inspectGroup):[]);
  if(!same)el.studioScroll={};
  el.dataset.current=selected;
  if(!n){el.innerHTML='<p class="hint">在大纲或画布中选中一个节点，编辑它的内容与出口。</p>';return}
  const [type,ic,tone]=M.types[n.type],auto=['jump','condition'].includes(n.type);
  const defs=k=>p.defs.filter(d=>d.kind===k).map(d=>[d.id,d.name]);
  const tabs=[['content','内容'],['rules',n.exits.length?'出口 · '+n.exits.length:'效果']];
  if(!auto)tabs.push(['audio','声音']);
  const active=same&&tabs.some(([key])=>key===el.dataset.paneName)?el.dataset.paneName:auto?'rules':'content';
  el.dataset.paneName=active;
  const lazy=active!=='rules'&&p.nodes.length*n.exits.length>100;
  const tab=([key,title])=>`<button type="button" data-do="property" data-id="${key}" aria-pressed="${active===key}">${icon(({content:'film',rules:'fork',audio:'sound'})[key],15)}${title}</button>`;
  el.innerHTML=`<nav class="property-tabs" aria-label="节点详情">${tabs.map(tab).join('')}</nav>
    <div class="node-info row" style="--tone:${tone}"><b>${icon(ic)}${n.combat?'视频战斗':type}</b><span class="spacer"></span>${n.id===p.start?'<span class="start-label">项目起点</span>':btn('start','flag','设为起点','设为起点',n.id,'text-btn')}</div>
    <div data-pane="content" ${active==='content'?'':'hidden'}>
    <label class="node-title-line"><span>节点名称</span><input id="nodeTitle" data-field="title" value="${h(n.title)}" placeholder="输入名称"></label>
    ${auto?'<p class="hint">该节点自动执行，处理进入效果后立即跳转。</p>':`
      ${reactionFields(n,priorBattle?.dataset.activeRole)}
      ${mediaFields(n)}
      ${n.type==='dialogue'?row('发言角色',selectField('character',defs('character'),n.character,'旁白','发言角色')):''}
      ${row(n.type==='dialogue'?'台词':'剧情文本',`<textarea data-field="text" rows="3" placeholder="写下这一刻发生的故事…">${h(n.text)}</textarea>`)}
      <div class="caption-launch row">${btn('captions','time','编辑字幕','按秒定时、自动分句','','text-btn')}<span class="spacer"></span><small>${n.captions?.length?n.captions.length+' 句':'按秒定时 · 自动分句'}</small></div>
      `}
    <div class="inspector-location${auto?' single':''}">
    ${auto?'':row('所属场景',selectField('scene',defs('scene'),n.scene,'未设定','所属场景'))}
    ${row('所在章节',selectField('chapter',p.chapters.map(c=>[c.id,c.title]),n.chapter,undefined,'所在章节'))}
    </div>
    <div class="divider"></div><div class="row">${btn('duplicate','copy','复制节点',undefined,n.id)}<span class="spacer"></span>${btn('removeNode','trash','删除节点',undefined,n.id,'danger')}</div></div>
    <div data-pane="rules" ${active==='rules'?'':'hidden'} ${lazy?'data-deferred="rules"':''}>${lazy?'':rulePanel(n)}</div>
    ${auto?'':`<div data-pane="audio" ${active==='audio'?'':'hidden'}>${laneFields(n,opened)}</div>`}`;
  const battle=el.querySelector?.('.battle-sources');
  if(battle){
    if(priorBattle?.dataset.mode===battle.dataset.mode)battle.open=priorBattle.open;
    battle.ontoggle=()=>{if(battle.open)requestStudioPosters(battle)};
  }
  for(const group of el.querySelectorAll?.('[data-inspect-group]')||[])group.open=openGroups.has(group.dataset.inspectGroup);
  restoreInspectorFocus(el,focus);
  el.scrollTop=pos;
  if(active==='content')requestStudioPosters(el);
}
function ruleArray(code){
  const [eid,what]=code.split('|');
  return (eid?byId(current().exits,eid):current())[what];
}
function addRule(code){
  const d=availableDefs()[0];
  if(!d){toast('请先在设定库新建道具、线索、数值或变量');library('item');return}
  const val=d.kind==='stat'?0:true;
  commit(()=>ruleArray(code).push(code.endsWith('effects')?M.effect(d.id,val):M.condition(d.id,val)));
}
function removeRule(code){commit(()=>ruleArray(code).splice(Number(code.split('|')[2]),1))}
function addOption(){
  const n=current(),at=n.exits.findIndex(e=>e.kind==='timeout');
  commit(()=>n.exits.splice(at<0?n.exits.length:at,0,M.exit('option')));
}
function removeOption(id){
  const n=current();
  if(n.exits.filter(e=>e.kind==='option').length===1){toast('至少保留一个选项');return}
  commit(()=>n.exits=n.exits.filter(e=>e.id!==id));
}
function changeField(el){
  const path=el.dataset.field.split('|'),k=path.at(-1),n=current();
  if(!n)return;
  const val=el.value;
  if(path.length===1&&k.startsWith('battle/')){
    if(k.startsWith('battle/clip/')&&val==='!import'){
      const role=k.slice('battle/clip/'.length);
      el.value=battleConfig(n)?.clips?.[role]||'';
      battleImport(role);
      return;
    }
    setBattle(n,k.slice(7),val);
  }else if(path.length===2&&k==='actionKey'){
    const e=byId(n.exits,path[0]);
    if(!e||!C.keyAllowed(n,e))return;
    const okKey=C.validActionKey?C.validActionKey(val):/^[A-Z]$/.test(val);
    if(val&&(!okKey||n.exits.some(other=>other!==e&&other.actionKey===val))){inspect();toast('按键已被占用');return}
    commit(()=>setActionKey(n.exits,e,val));
  }else if(path.length===2&&(k==='actionIcon'||k==='actionIconCustom')){
    const e=byId(n.exits,path[0]);
    if(!e||!C.keyAllowed(n,e))return;
    const nextVal=val==='!custom'?'★':val.trim();
    if(nextVal&&!C.validActionIcon?.(nextVal)){inspect();toast('自定义图标最多 4 个字符');return}
    commit(()=>{if(nextVal)e.actionIcon=nextVal;else delete e.actionIcon});
  }else if(path.length===1&&(k==='qteIcon'||k==='qteIconCustom')){
    if(n.type!=='qte')return;
    const nextVal=val==='!custom'?'★':val.trim();
    if(nextVal&&!C.validActionIcon?.(nextVal)){inspect();toast('自定义图标最多 4 个字符');return}
    commit(()=>{if(nextVal)n.actionIcon=nextVal;else delete n.actionIcon});
  }else if(path.length===1&&k.startsWith('track/')){
    changeLane(el);
  }else if(path.length===1&&(k==='asset'||k==='appendClip'||k.startsWith('clip/'))){
    setClip(k==='asset'?0:k==='appendClip'?C.mediaIds(n).length:Number(k.slice(5)),val);
  }else if(path.length===4){
    const r=ruleArray(el.dataset.field)[Number(path[2])];
    commit(()=>{
      if(k==='ref'){
        r.ref=val;r.value=byId(p.defs,val)?.kind==='stat'?0:true;r.op=path[1]==='effects'?'set':'==';
      }else if(k==='op')r.op=val;
      else r.value=el.tagName==='INPUT'?Number(val):val==='true';
    },true,k==='ref'?'all':'canvas');
  }else if(n.type==='qte'&&['hits','mistakes','scoring'].includes(k)){
    const q={hits:1,mistakes:0,...n.qte};
    if(k!=='scoring'){
      if(val===''||!Number.isFinite(Number(val))){inspect();return}
      q[k]=Math.max(k==='hits'?1:0,Math.min(30,Math.round(Number(val))));
    }
    if(k!=='scoring')el.value=String(q[k]);
    commit(()=>{if(k==='scoring'&&!el.checked)delete n.qte;else n.qte=q},true,k!=='scoring'&&n.qte?'canvas':'all');
  }else if(k==='seconds'){
    const sec=Math.max(0,Math.min(86400,Number(val)||0));
    const timeout=n.exits.find(e=>e.kind==='timeout');
    if(timeout&&sec===0&&(timeout.target||timeout.effects.length)&&!confirm('关闭计时将移除超时出口及其效果，确定继续吗？')){inspect();return}
    el.value=String(sec);
    const layoutChange=n.type==='choice'&&!!timeout!==(sec>0);
    commit(()=>{
      n.seconds=sec;
      if(n.type!=='choice')return;
      if(sec>0&&!timeout)n.exits.push(M.exit('timeout'));
      if(sec===0&&timeout)n.exits=n.exits.filter(e=>e!==timeout);
    },true,layoutChange?'all':'canvas');
  }else if(k==='chapter'){
    commit(()=>{chapter=n.chapter=val;collapsed.delete(val);delete views[chapterKey()]},false);
  }else{
    const obj=path.length===2?byId(n.exits,path[0]):n;
    commit(()=>obj[k]=val);
  }
}
function inspectorEvents(){
  const el=$('#inspector');
  const isText=t=>(t.tagName==='TEXTAREA'||t.type==='text')&&/^(title|text|[^|]+\|label)$/.test(t.dataset.field||'');
  el.onclick=e=>{
    const tab=e.target.closest?.('[data-role-tab]');
    if(tab)selectBattleRole(tab.dataset.roleTab);
  };
  el.onkeydown=e=>{
    const tab=e.target.closest?.('[data-role-tab]');
    if(!tab||e.metaKey||e.ctrlKey||e.altKey||e.isComposing)return;
    const roles=Object.keys(battleLabels()),i=roles.indexOf(tab.dataset.roleTab);
    const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-3,ArrowDown:3,Home:-i,End:roles.length-i-1}[e.key];
    if(i===-1||!Number.isInteger(step))return;
    e.preventDefault();e.stopPropagation();
    selectBattleRole(roles[(i+step+roles.length)%roles.length],true);
  };
  el.oninput=e=>{
    const t=e.target;
    if(t.type==='range'&&t.dataset.field?.startsWith('track/')){
      const lane=t.closest('[data-audio-lane]');
      const targets=t.dataset.field==='track/music/amount'?'.lane-duck output':'.lane-pct,.lane-settings>.lane-level output';
      for(const label of lane.querySelectorAll(targets))label.textContent=t.value+'%';
      return;
    }
    if(!t.dataset.field||!isText(t))return;
    const path=t.dataset.field.split('|'),n=current(),obj=path.length===1?n:byId(n.exits,path[0]);
    if(!t.dataset.editing){
      t.dataset.editing='1';
      commit(()=>obj[path.at(-1)]=t.value,true,'card');
    }else{
      obj[path.at(-1)]=t.value;refresh('card');deferSave();
    }
  };
  el.onfocusout=e=>{
    if(!e.target.dataset.editing)return;
    delete e.target.dataset.editing;
    flushEdit();
    if(typeof outline==='function'&&query)outline();
  };
  el.onchange=e=>{if(e.target.dataset.field&&!isText(e.target))changeField(e.target)};
}

// Cut times are absolute seconds in the original source. Each role can reuse
// the same file with different cuts, without changing the main clip sequence.
function battleCut(role){
  const n=current(),config=battleConfig(n);
  if(!config||!Object.hasOwn(battleLabels(),role))return;
  const asset=byId(p.assets,config.clips?.[role]);
  if(!isActionVideo(asset))return toast('请先为该动作绑定可用的本地视频');
  const name=battleLabels()[role],limit=battleLimit(role),prior=config.cuts?.[role]||{start:0,end:null};
  const button=(cls,label)=>`<button type="button" class="bc-${cls}">${label}</button>`;
  modal(name+' · 动作切点',`<section class="battle-trim">
    <div class="row"><b class="truncate">${h(asset.name)}</b><span class="spacer"></span><small class="bc-total"></small></div>
    <video muted playsinline controls preload="auto" class="bc-video"></video>
    <div class="bc-window" role="group" aria-label="选段范围，拖动两端调整切点">
      <i></i><span class="bc-head"></span>
      <span data-handle="start" title="拖动入点"></span><span data-handle="end" title="拖动出点"></span>
    </div>
    <div class="row bc-scrub">
      ${button('back','−0.1')}
      <input class="bc-seek" type="range" step="0.001" min="0" value="0" aria-label="动作视频定位">
      ${button('forward','+0.1')}
      <output class="bc-position"></output>
    </div>
    <div class="bc-fields">
      <label>原片入点（秒）<input type="number" class="bc-start" min="0" step="0.001"></label>
      <label>原片出点（秒）<input type="number" class="bc-end" min="0" step="0.001" placeholder="留空至片尾"></label>
      ${button('in','当前位置设入点')}${button('out','当前位置设出点')}
    </div>
    <p class="bc-note" role="status"></p>
    <small>拖动琥珀色区间两端，或在原片上用 I、O 标记入点与出点。仅调整本动作，换源重置。</small>
    <div class="row wrap bc-footer">${button('reset','恢复全段')}${button('test','试播选段')}<span class="spacer"></span>
      ${btn('close','','取消')}<button type="button" class="primary bc-apply">应用切点</button></div>
    </section>`,675);
  const dialog=$('#modal'),root=$('.battle-trim',dialog),get=key=>$('.bc-'+key,root);
  const video=get('video'),start=get('start'),end=get('end'),seek=get('seek'),note=get('note');
  const band=$('.bc-window i',root),rail=get('window');
  const left=$('.bc-window [data-handle="start"]',root),right=$('.bc-window [data-handle="end"]',root);
  const sec=t=>Number(t.toFixed(3)),shown=t=>t.toFixed(3)+' 秒';
  let duration=Number.isFinite(asset.duration)?asset.duration:0,until=null,frame=null,closed=false,ready=false;
  let trimDrag=null;
  const live=()=>!closed&&root.isConnected&&dialog.open;
  const read=()=>({start:start.value===''||start.validity?.badInput?NaN:Number(start.value),
    end:end.validity?.badInput?NaN:end.value===''?null:Number(end.value)});
  function update(){
    const cut=read(),rawEnd=cut.end??duration;
    const valid=FilmCombat.validCut(cut)&&(!duration||(cut.start<duration&&rawEnd<=duration+.001));
    const last=duration?Math.min(duration,rawEnd):null;
    note.classList.toggle('bad',!valid);
    note.textContent=!valid?'入点须在片长内，出点须晚于入点且不能超出片尾。':
      duration?'实际播放 '+shown(cut.start)+' – '+shown(last)+'　·　'+
        (role==='idle'?'循环此范围':rawEnd-cut.start>limit+.001?'动作较长，建议不超过 '+limit+' 秒':'共 '+shown(last-cut.start)):
        '等待本地视频时长，切点按原片秒数记录。';
    get('total').textContent=duration?'片长 '+shown(duration):'正在读取片长';
    seek.max=duration||1;
    get('apply').disabled=!valid;
    get('test').disabled=!ready||!valid;
    seek.disabled=get('in').disabled=get('out').disabled=!ready;
    get('back').disabled=get('forward').disabled=!ready;
    band.style.left=valid&&duration?(cut.start/duration*100)+'%':'0%';
    band.style.width=valid&&duration?((last-cut.start)/duration*100)+'%':'0%';
    left.hidden=right.hidden=!(valid&&duration&&ready);
    left.style.left=band.style.left;
    right.style.left=valid&&duration?(last/duration*100)+'%':'100%';
    return valid;
  }
  function stop(){
    until=null;
    get('test').textContent='试播选段';
    if(frame!==null)cancelAnimationFrame(frame);
    frame=null;
  }
  function position(){
    if(!live())return;
    if(until!==null&&video.currentTime>=until){
      const target=until;
      stop();video.pause();
      if(video.currentTime>target+.001)video.currentTime=target;
    }
    seek.value=String(video.currentTime||0);
    get('head').style.left=duration?Math.min(100,(video.currentTime||0)*100/duration)+'%':'0%';
    get('position').textContent=shown(video.currentTime||0);
  }
  function tick(){
    frame=null;position();
    if(live()&&until!==null&&!video.paused)frame=requestAnimationFrame(tick);
  }
  function go(t){
    stop();video.pause();
    if(ready&&Number.isFinite(t))video.currentTime=Math.max(0,Math.min(t,duration));
    position();
  }
  function dispose(){
    if(closed||live())return;
    closed=true;stop();dialog.removeEventListener('close',dispose);
    dialog.removeEventListener('cancel',cancel);
    video.pause();video.removeAttribute('src');video.load();
  }
  dialog.addEventListener('close',dispose);
  start.value=String(prior.start);end.value=prior.end===null?'':String(prior.end);
  for(const input of [start,end]){
    input.oninput=()=>{stop();video.pause();update()};
    input.onchange=()=>{if(update())go(input===start?read().start:read().end??duration)};
  }
  get('reset').onclick=()=>{start.value='0';end.value='';update();go(0)};
  get('in').onclick=()=>{const t=sec(video.currentTime);go(t);start.value=String(t);update()};
  get('out').onclick=()=>{const t=sec(video.currentTime);go(t);end.value=String(t);update()};
  seek.oninput=()=>go(Number(seek.value));
  get('back').onclick=()=>go(sec(video.currentTime-.1));
  get('forward').onclick=()=>go(sec(video.currentTime+.1));
  root.onkeydown=e=>{
    if(!ready||e.repeat||e.metaKey||e.ctrlKey||e.altKey||e.isComposing||e.target?.matches?.('input,textarea,select'))return;
    const action=e.code==='KeyI'?'in':e.code==='KeyO'?'out':'';
    if(action){e.preventDefault();get(action).onclick()}
  };
  function dragTo(e){
    const box=rail.getBoundingClientRect();
    if(!box.width)return;
    const t=Math.max(0,Math.min(duration,sec((e.clientX-box.left)*duration/box.width)));
    if(trimDrag.side==='start'){
      const boundary=(read().end??duration)-.001;
      start.value=String(Math.max(0,Math.min(t,sec(boundary))));
      go(Number(start.value));
    }else if(trimDrag.side==='end'){
      const mark=Math.min(duration,Math.max(t,sec(read().start+.001)));
      end.value=mark>=duration?'':String(mark);
      go(mark);
    }else go(t);
    update();
  }
  function cancel(e){
    if(!trimDrag)return;
    e?.preventDefault?.();
    const saved=trimDrag;trimDrag=null;
    if(rail.hasPointerCapture(saved.id))rail.releasePointerCapture(saved.id);
    start.value=saved.start;end.value=saved.end;go(saved.head);update();
  }
  dialog.addEventListener('cancel',cancel);
  rail.onpointerdown=e=>{
    if(!live()||!ready||e.button!==0||trimDrag)return;
    e.preventDefault();rail.setPointerCapture(e.pointerId);
    trimDrag={id:e.pointerId,start:start.value,end:end.value,head:video.currentTime,side:e.target.dataset.handle};
    dragTo(e);
  };
  rail.onpointermove=e=>{if(trimDrag?.id===e.pointerId)dragTo(e)};
  rail.onpointerup=e=>{if(trimDrag?.id===e.pointerId){dragTo(e);trimDrag=null}};
  rail.onpointercancel=rail.onlostpointercapture=e=>{if(trimDrag&&trimDrag.id===e.pointerId)cancel()};
  get('test').onclick=async()=>{
    if(!live()||!ready||!update())return;
    if(until!==null&&!video.paused){video.pause();stop();return}
    const cut=read();go(cut.start);
    until=Math.min(cut.end??duration,duration);
    get('test').textContent='暂停试播';
    try{
      await video.play();
      if(live()&&until!==null&&frame===null)tick();
    }catch{if(live()){stop();note.textContent='试播失败。请检查视频格式或改用原片预览。'}}
  };
  get('apply').onclick=()=>{
    if(!live()||trimDrag||!update())return;
    if(current()!==n||battleConfig(n)!==config||config.clips[role]!==asset.id){
      note.textContent='动作绑定已变化。请取消后重新打开。';return;
    }
    const next=read();
    closeModal();dispose();
    if(prior.start!==next.start||prior.end!==next.end)commit(()=>writeBattleCut(config,role,next));
    focusBattleVideo(role);
  };
  video.onloadedmetadata=video.ondurationchange=()=>{
    if(!live()||!Number.isFinite(video.duration)||video.duration<=0)return;
    const initial=!ready;
    duration=video.duration;ready=true;
    update();if(initial)go(prior.start);
  };
  video.onplay=()=>{if(live()&&until!==null&&frame===null)tick()};
  video.onpause=()=>{if(live()&&video.paused&&until!==null)stop()};
  video.ontimeupdate=video.onseeked=position;
  video.onended=()=>{stop();position()};
  video.onerror=()=>{
    if(!live())return;
    stop();ready=false;update();
    note.textContent='无法解码视频。可输入切点，交付前请先更换可用的素材。';
  };
  update();position();
  video.muted=true;video.onvolumechange=()=>{if(live()&&!video.muted)video.muted=true};
  video.src=assetURL(asset);
}

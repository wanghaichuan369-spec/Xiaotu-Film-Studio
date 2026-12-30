'use strict';
globalThis.StoryModel = (() => {
  const types = {
    story:['剧情 / 视频','film','#c7c4bc'], dialogue:['对话','speech','#c9bad4'],
    choice:['选择','fork','#e5c38a'], condition:['条件分支','diamond','#ceafb8'],
    explore:['探索','search','#9ec9bf'], qte:['QTE','bolt','#d99878'],
    jump:['跳转','jump','#a6b9c8'], chapter:['章节','book','#c0bcb1'], ending:['结局','flag','#caa39a']
  };
  const kinds = {character:'角色',scene:'场景',item:'道具',clue:'线索',stat:'数值',variable:'变量'};
  const labels = {next:'继续', option:'新选项', timeout:'超时', yes:'条件成立',no:'否则',success:'成功',failure:'失败'};
  const id = () => 'u' + crypto.randomUUID().replaceAll('-','');
  const effect = (ref,value=true,op='set') => ({ref,value,op});
  const condition = (ref,value=true,op='==') => ({ref,value,op});
  function setMediaIds(n,ids,order) {
    if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!id))throw Error('媒体序列不能留空位');
    if(order!==undefined) {
      if(!Array.isArray(order)||order.length!==ids.length||order.some(i=>i!==null&&(!Number.isInteger(i)||i<0)))
        throw Error('媒体片段的重排索引无效');
      // An occurrence, not its asset ID, owns the animation. Two adjacent
      // uses of the exact same footage can carry different keys.
      if(n.cuts?.length){
        const previous=[n.asset,...(n.sequence||[])];
        const cuts=order.flatMap((old,clip)=>old!==null&&ids[clip]===previous[old]?
          n.cuts.filter(q=>q.clip===old).map(q=>({...q,clip})):[]);
        if(cuts.length)n.cuts=cuts;else delete n.cuts;
      }
      if(n.captions?.length&&(n.asset||n.sequence?.length)){
        const cues=order.flatMap((old,clip)=>n.captions.filter(c=>c.clip===old).map(c=>({...c,clip})));
        if(cues.length)n.captions=cues;
        else delete n.captions;
      }
      for(const e of n.exits||[]) if(Array.isArray(e.hotspots)){
        const prev=new Map(e.hotspots.map(t=>[t.clip,t]));
        const next=order.flatMap((old,clip)=>prev.has(old)?[{...structuredClone(prev.get(old)),clip}]:[]);
        if(next.length)e.hotspots=next;
        else delete e.hotspots;
      }
    }
    n.asset=ids[0]||'';
    if(ids.length>1)n.sequence=ids.slice(1);
    else delete n.sequence;
  }
  function exit(kind='next',target='',label=labels[kind],effects=[],conditions=[]) {
    return {id:id(),kind,target,label,effects,conditions};
  }
  function node(type,chapter,x=0,y=0) {
    const defaults = {ending:[],choice:['option','option'],explore:['option'],condition:['yes','no'],qte:['success','failure']};
    return {id:id(),chapter,type,title:'新'+types[type][0].split(' /')[0],text:'',x,y,asset:'',scene:'',character:'',
      seconds:type==='qte'?4:0,key:'Space',effects:[],exits:(defaults[type]||['next']).map((k,i)=>exit(k,'',k==='option'?'选项 '+(i+1):labels[k]))};
  }
  function fresh(title) {
    const ch = {id:id(),title:'启程'}, first = node('story',ch.id);
    first.title = '开场';
    return {version:1,id:id(),title,start:first.id,chapters:[ch],nodes:[first],defs:[],assets:[]};
  }
  // Every call creates a new graph with fresh project, node and exit IDs.
  function sample() {
    const project=fresh('最后一张票'), chapter=project.chapters[0];
    chapter.title='开场前';
    const intro=project.nodes[0];
    Object.assign(intro,{title:'检票口',x:36,y:168,
      text:'小剧场即将开场。你在检票口捡到一张票，背面写着：第二排，靠过道。'});
    const choice=node('choice',chapter.id,370,156);
    choice.title='你会把票交给谁？';
    choice.text='一位老人正在翻找口袋。售票窗口的灯还亮着。';
    const seat=node('ending',chapter.id,712,18);
    seat.title='第二排';
    seat.text='老人说出了座位号。你把票递给他。落座时，他朝你挥了挥手。';
    const stage=node('ending',chapter.id,712,334);
    stage.title='幕布后';
    stage.text='售票员收下票，转身朝后台喊了一声：“道具找到了！”';
    intro.exits[0].target=choice.id;
    Object.assign(choice.exits[0],{label:'问问老人',target:seat.id});
    Object.assign(choice.exits[1],{label:'交给售票员',target:stage.id});
    project.nodes.push(choice,seat,stage);
    return project;
  }
  function check(p) {
    const core=globalThis.FilmCore || (typeof require==='function' ? require('./core.js') : null);
    const assert=(ok,what)=>{if(!ok) throw Error('项目格式错误 · '+what)};
    const str=x=>typeof x==='string';
    const valid=x=>str(x)&&/^[A-Za-z0-9_-]{1,120}$/.test(x)&&!(x in Object.prototype);
    const ref=x=>x===''||valid(x);
    const collection=(a,label)=>{
      assert(Array.isArray(a)&&a.every(o=>o&&valid(o.id))&&new Set(a.map(o=>o.id)).size===a.length,label+' ID 缺失、非法或重复');
    };
    const rules=(arr,ops)=>assert(Array.isArray(arr)&&arr.every(r=>r&&ref(r.ref)&&ops.includes(r.op)&&(typeof r.value==='boolean'||Number.isFinite(r.value))),'条件或效果');
    assert(p&&valid(p.id)&&p.version===1&&str(p.title)&&ref(p.start),'仅支持洗小土互动影游 v1 项目');
    for(const prop of ['nodes','defs','chapters','assets']) collection(p[prop],prop);
    assert(p.chapters.length&&p.chapters.every(c=>str(c.title)),'需至少一个章节');
    for(const d of p.defs) assert(str(d.kind)&&Object.hasOwn(kinds,d.kind)&&str(d.name)&&str(d.description)&&(d.initial===null||typeof d.initial==='boolean'||Number.isFinite(d.initial)),'设定');
    for(const a of p.assets) assert(str(a.name)&&['image','video','audio'].includes(a.type)&&
      (core?.localMedia?.(a)||str(a.data)&&/^data:(?:audio|video|image)\/[a-z0-9.+-]+;base64,[a-z0-9+/=]*$/i.test(a.data)),'只允许内嵌音视频与图片数据');
    for(const a of p.assets) if(a.vad!==undefined)assert(a.type==='audio'&&core.validVAD(a.vad),'人声区间的时间、顺序或版本无效');
    for(const a of p.assets) if(a.duration!==undefined)
      assert(Number.isFinite(a.duration)&&a.duration>0,'素材时长应为正数');
    for(const n of p.nodes) {
      if(n.savedBattle!==undefined)assert(n.type==='qte'&&!n.combat&&globalThis.FilmCombat?.valid(n.savedBattle),'已保留的战斗配置无效');
      if(n.combat!==undefined)assert(n.type==='qte'&&!n.qte&&globalThis.FilmCombat?.valid(n.combat),'战斗配置参数或按键无效');
      if(n.qte!==undefined)assert(n.type==='qte'&&core.validQTE(n.qte),'QTE 命中目标或容错设置无效');
      if(n.cuts!==undefined)assert(Array.isArray(n.cuts)&&n.cuts.every(core.validVideoCut)&&new Set(n.cuts.map(q=>q.clip)).size===n.cuts.length,'主视频片段切点有误');
      if(n.captions!==undefined)assert(!['jump','condition'].includes(n.type)&&Array.isArray(n.captions)&&
        n.captions.every(c=>globalThis.FilmCaptions?.validCue(c)),'请检查字幕片段、文本与起止秒数');
      if(n.tracks!==undefined)assert(n.tracks&&typeof n.tracks==='object'&&!Array.isArray(n.tracks)&&
        !['condition','jump'].includes(n.type)&&Object.entries(n.tracks).every(([k,v])=>
          ['music','voice','sfx'].includes(k)&&core.validTrack(v,k)),'分轨音频、时间线位置、交叉淡化或压低参数有误');
      assert(str(n.title)&&str(n.text)&&str(n.type)&&Object.hasOwn(types,n.type)&&ref(n.chapter)&&[n.x,n.y,n.seconds].every(Number.isFinite)&&Math.max(Math.abs(n.x),Math.abs(n.y))<=1e7&&str(n.key)&&(!core?.validActionKey||n.type!=='qte'||core.validActionKey(n.key,true))&&(n.actionIcon===undefined||n.type==='qte'&&core?.validActionIcon?.(n.actionIcon))&&[n.scene,n.asset,n.character].every(ref),'节点属性');
      if(n.sequence!==undefined)assert(Array.isArray(n.sequence)&&n.sequence.every(valid)&&
        (!n.sequence.length||(valid(n.asset)&&!['jump','condition'].includes(n.type))),'媒体序列需要有序的素材编号和首段素材');
      collection(n.exits,'出口');
      rules(n.effects,['add','set']);
      for(const e of n.exits) {
        if(e.actionKey!==undefined)assert(str(e.actionKey)&&(core?.validActionKey?core.validActionKey(e.actionKey):/^[A-Z]$/.test(e.actionKey))&&core.keyAllowed(n,e),'画面操作键无效');
        if(e.actionIcon!==undefined)assert(core?.validActionIcon?.(e.actionIcon)&&core.keyAllowed(n,e),'按钮图标无效');
        assert(ref(e.target)&&str(e.label)&&str(e.kind)&&Object.hasOwn(labels,e.kind),'出口属性');
        if(e.hotspots!==undefined)assert(n.type==='explore'&&e.kind==='option'&&e.hotspot===undefined&&
          Array.isArray(e.hotspots)&&e.hotspots.length>0&&e.hotspots.every(core.validHotspotTrack)&&
          new Set(e.hotspots.map(r=>r.clip)).size===e.hotspots.length,'片段热区、时段、轮廓顶点或关键帧数据无效');
        if(e.hotspot!==undefined){
          const r=e.hotspot;
          assert(n.type==='explore'&&e.kind==='option'&&r&&typeof r==='object'&&!Array.isArray(r)&&r.points===undefined&&core.validHotspot(r)&&
            [r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&
            r.x+r.w<=1+1e-10&&r.y+r.h<=1+1e-10,'探索热区须位于画面内且具有非零面积');
        }
        rules(e.effects,['add','set']);rules(e.conditions,['==','!=','>','>=','<','<=']);
      }
    }
    return p;
  }
  return {types,kinds,labels,id,node,exit,condition,effect,fresh,sample,check,setMediaIds};
})();

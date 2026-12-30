'use strict';
window.MediaNodeSurface=(()=>{
 const make=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e;};
 function create(host){
  const {stage}=host,bar=make('div',null,'media-node-bar'),palette=make('section',null,'media-node-palette'),composer=make('section',null,'media-node-composer');
  const head=make('header'),name=make('strong'),fields=make('div',null,'mn-fields');
  for(const el of [bar,palette,composer]){el.hidden=true;el.setAttribute('data-node-surface','');stage.append(el);}
  bar.setAttribute('role','toolbar');palette.setAttribute('aria-label','节点全部工具');composer.setAttribute('aria-label','节点生成器');
  let key='',pid='',type='',api=null,ctx=null,all=[],pane='',lastAsset='',expanded=false;
  function control(label,cmd,cls=''){const b=make('button',label,cls);b.type='button';b.dataset.nodeCmd=cmd;return b;}
  head.append(name,control('收起','generator-close'));composer.append(head,fields);
  function clearPanel(){window.CanvasTools?.clear?.(fields);fields.replaceChildren();palette.replaceChildren();composer.hidden=palette.hidden=true;pane='';}
  function setPane(next){
   clearPanel();pane=next;
   if(next==='generator'){
    name.textContent=(ctx.node.type==='image'?'图片':'视频')+'生成器';composer.hidden=false;
    window.CanvasTools.renderGenerator(fields,ctx);
   }else if(next==='menu'){renderMenu();palette.hidden=false;}
   bar.querySelector('[data-node-cmd="menu"]').setAttribute('aria-expanded',String(pane==='menu'));
   place();
  }
  function renderMenu(){
   palette.replaceChildren();const title=make('header');title.append(make('strong',(type==='image'?'图片':'视频')+'节点工具'),control('收起','menu-close'));palette.append(title);
   const groups=new Map();for(const item of all){const cat=item.section||'节点';if(!groups.has(cat))groups.set(cat,[]);groups.get(cat).push(item);}
   for(const [cat,items] of groups){const group=make('section'),row=make('div');group.append(make('h4',cat),row);
    for(const item of items)row.append(control(item.label,item.id));palette.append(group);}
  }
  function sync(n,projectId,options={}){
   if(!n||!['image','video'].includes(n.type)){
    if(key)clearPanel();key='';pid='';ctx=null;bar.hidden=true;document.body.classList.remove('has-media-node','mn-properties');return;
   }
   const changed=key!==n.id||pid!==projectId||type!==n.type;
   const before=pane;
   if(changed){clearPanel();document.body.classList.remove('mn-properties');expanded=false;}
   key=n.id;pid=projectId;type=n.type;
   api=type==='image'?window.ImageNodeActions:window.VideoNodeActions;ctx=host.context(n);
   const currentAsset=ctx.asset?.id||'';
   if(changed||options.force||currentAsset!==lastAsset){
    const own=api?.items?.()||[];const media=type==='image'?'图片':'视频';
    const general=[{id:'attach',label:currentAsset?'更换素材':'添加素材',section:'素材与输出'},{id:'generator',label:media+'生成器',section:'创作'},{id:'references',label:'管理参考素材',section:'创作'}];
    if(type==='image')general.push({id:'derived-video',label:'图生视频',section:'创作',needsAsset:true},{id:'derived-image',label:'作为参考生图',section:'创作',needsAsset:true},{id:'shortcut',label:'/ 快捷操作',section:'创作'});
    general.push({id:'preview',label:'预览',section:'素材与输出',needsAsset:true},{id:'download',label:'下载原素材',section:'素材与输出',needsAsset:true},{id:'properties',label:'节点属性',section:'节点'});
    all=[...own,...general.filter(item=>!own.some(v=>v.id===item.id))];lastAsset=currentAsset;
    const caption=make('span',media+'工具','mn-kind');
    bar.replaceChildren(caption);
    for(const item of own.filter(v=>v.primary))bar.append(control(item.label,item.id,'mn-main'));
    bar.append(control('全部工具','menu','mn-more'));bar.setAttribute('aria-label',media+'节点工具栏');bar.dataset.forNode=key;
    const next=changed?(options.showGenerator?'generator':''):before;
    setPane(next);document.body.classList.add('has-media-node');
   }
   place();
  }
  function place(){
   if(!key)return;
   const card=document.getElementById('node-'+key);if(!card)return;
   const r=card.getBoundingClientRect(),s=stage.getBoundingClientRect();
   const visible=r.right>s.left&&r.left<s.right&&r.bottom>s.top&&r.top<s.bottom;
   bar.hidden=!visible;composer.hidden=!visible||pane!=='generator';palette.hidden=!visible||pane!=='menu';
   if(!visible)return;
   const gap=7,w=s.width,h=s.height,cx=(r.left+r.right)/2-s.left,top=r.top-s.top,bottom=r.bottom-s.top;
   const clamp=(v,lo,hi)=>Math.max(lo,Math.min(Math.max(lo,hi),v));
   const align=(el,x,y)=>{el.style.left=Math.round(x)+'px';el.style.top=Math.round(y)+'px';};
   const barY=clamp(top-bar.offsetHeight-gap,4,h-bar.offsetHeight-4);
   align(bar,clamp(cx-bar.offsetWidth/2,gap,w-bar.offsetWidth-gap),barY);
   const panel=pane==='menu'?palette:pane==='generator'?composer:null;
   if(!panel)return;
   const maxHeight=pane==='generator'?Math.min(380,Math.max(145,h*.5)):h-18;
   panel.style.maxHeight=Math.max(90,Math.min(h-18,maxHeight))+'px';const pw=panel.offsetWidth,ph=panel.offsetHeight;
   let y=pane==='menu'?barY+bar.offsetHeight+4:bottom+gap;
   let x=clamp(cx-pw/2,gap,w-pw-gap);
   if(pane==='generator'&&y+ph>h-gap){
    const spaceRight=s.right-r.right,spaceLeft=r.left-s.left;
    if(spaceRight>=pw+gap*2){x=r.right-s.left+gap;y=top;}
    else if(spaceLeft>=pw+gap*2){x=r.left-s.left-gap-pw;y=top;}
    else if(top>ph+bar.offsetHeight+gap*2){y=barY-gap-ph;}
   }
   align(panel,x,clamp(y,gap,h-ph-gap));
  }
  function open(id,cmd){
   const n=host.getNode(id);if(!n)return;
   host.activate(id);sync(n,host.getProjectId());
   return run(cmd);
  }
  async function run(id){
   if(!ctx)return;
   if(id==='menu'||id==='menu-close'){setPane(pane==='menu'?'':'menu');return;}
   if(id==='generator-close'){setPane('');return;}
   if(id==='generator'){if(pane!=='generator')setPane('generator');else fields.querySelector('textarea')?.focus();return;}
   if(id==='references'){
    setPane('generator');const ref=fields.querySelector('.ct-refs');
    if(ref){ref.open=true;requestAnimationFrame(()=>{ref.scrollIntoView({block:'nearest'});ref.querySelector('summary')?.focus({preventScroll:true});});}
    return;
   }
   if(id==='properties'){setPane('');expanded=!expanded;document.body.classList.toggle('mn-properties',expanded);host.properties(ctx.node.id,expanded);place();return;}
   const item=all.find(v=>v.id===id);if(!item)return;
   const source=ctx.node.id,project=pid,actionApi=api;let target=host.context(ctx.node);
   clearPanel();place();host.start();
   try{
    if(id==='attach'){await target.chooseAsset();return;}
    if((item.needsAsset||(id==='shortcut'&&window.CanvasTools.shortcutNeedsAsset?.(target)))&&!target.asset){
     const a=await target.chooseAsset(item.label);if(!a)return;
    }
    if(host.getProjectId()!==project||!host.getNode(source))return;
    target=host.context(host.getNode(source));
    if(id==='preview')return target.preview();
    if(id==='download')return target.download();
    if(id==='shortcut')return await target.shortcut();
    if(id==='derived-video'||id==='derived-image'){const video=id==='derived-video';return target.newLinked(video?'video':'image',{title:target.node.title+(video?' · 图生视频':' · 参考生图'),params:{modeType:video?'singleImage2video':'image2image'}});}
    await actionApi.run(id,target);
   }finally{host.end();place();}
  }
  function escape(){if(!pane)return false;setPane('');return true;}
  function outside(el){if(pane==='menu'&&!el.closest('[data-node-surface],[data-node-cmd]'))setPane('');}
  const watch=new ResizeObserver(()=>place());watch.observe(stage);watch.observe(bar);watch.observe(composer);watch.observe(palette);
  return {sync,open,run,place,escape,outside,source:()=>key,showGenerator:id=>open(id,'generator')};
 }
 return {create};
})();

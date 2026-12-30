'use strict';
// Keep preview state separate from saved preferences. Native language selection is
// shared with the desktop menu. No agent receives permission through this dialog.
window.homeSettings = (() => {
 const byId = id => document.getElementById(id);
 const palettes = [
   ['月白','Moonlight','#a5cbff','#060910'],
   ['苔青','Jade','#77e7c2','#041614'],
   ['琥珀','Amber','#ffbf79','#1b0e09'],
   ['鸢尾','Iris','#c4a6ff','#110d22']
 ];
 const language = () => window.__studioLang === 'en' ? 'en' : 'zh';
 const t = (zh, en) => language()==='en' ? en : zh;
 const reduced = matchMedia('(prefers-reduced-motion: reduce)');
 const page = document.createElement('dialog');
 page.id='preferences';
 page.dataset.noI18n='';
 page.setAttribute('aria-labelledby','prefHeading');
 document.body.append(page);
 const trigger = byId('settings');
 let draft, saved, defaults, api, bridge, icon, report, busy=false;
 let section='appearance', sequence=0, checking=0;
 const tabDefs = [
   ['appearance','palette','外观','Appearance'],
   ['agent','plug-connected','Agent','Agents'],
   ['general','adjustments-horizontal','通用','General'],
   ['language','books','语言','Language']
 ];
 function apply(value){
   const s=document.body.style;
   s.setProperty('--pref-accent',value.accent);
   s.setProperty('--pref-haze',value.accent+'25');
   // Only rotate the particle canvas. Never recolor a photo or a movie.
   const [r,g,b]=value.accent.slice(1).match(/../g).map(hex=>parseInt(hex,16));
   const hue=Math.atan2(Math.sqrt(3)*(g-b),2*r-g-b)*180/Math.PI;
   s.setProperty('--pref-hue',Math.round(hue+145)+'deg');
   document.body.dataset.motion=value.motion==='on'||(value.motion==='system'&&!reduced.matches)?'on':'off';
   s.setProperty('--pref-surface',value.background);
   s.setProperty('--pref-strength',String(value.intensity/100));
   document.body.dataset.skinned='true';
   document.body.dataset.videoHover=String(value.hoverVideo);
   document.body.dataset.audioHover=String(value.hoverAudio);
   window.__studioAppearance={accent:value.accent,background:value.background,motion:value.motion};
   window.dispatchEvent(new Event('studio-appearance'));
   window.studioStage.motion(value.motion==='on'||(value.motion==='system'&&!reduced.matches));
 }
 function make(tag, cls, text){
   const n=document.createElement(tag);
   if(cls)n.className=cls;
   if(text!=null)n.textContent=text;
   return n;
 }
 function button(text,action,cls='',glyph=''){
   const n=make('button',cls,text);
   n.type='button';
   if(glyph)n.prepend(icon(glyph));
   n.onclick=action;
   return n;
 }
 function row(label,node,help){
   const wrap=make('label','pref-row');
   const text=make('span','pref-label',label);
   if(help)text.append(make('small','',help));
   wrap.append(text,node);
   return wrap;
 }
 function select(key, options, action){
   const s=make('select');
   s.id='pref-'+key;
   for(const [id,name] of options)s.add(new Option(name,id));
   s.value=draft[key];
   s.onchange=()=>{draft[key]=s.value;action?.()};
   return s;
 }
 function toggle(key,label){
   const c=make('input');
   c.id='pref-'+key;c.type='checkbox';c.checked=draft[key];
   c.onchange=()=>{draft[key]=c.checked};
   return row(label,c);
 }
 function output(text='',error=false){
   byId('prefMessage').textContent=text;
   byId('prefMessage').classList.toggle('pref-error',error);
 }
 function appearance(panel){
   const group=make('div','pref-palettes');
   const pickers={};
   function paint(){
     [...group.children].forEach((n,i)=>{
       const [, ,a,b]=palettes[i];
       n.setAttribute('aria-pressed',String(a===draft.accent && b===draft.background));
     });
     for(const k in pickers){
       pickers[k].value=draft[k];
       pickers[k].previousSibling.textContent=draft[k].toUpperCase();
     }
     apply(draft);
   }
   for(const [zh,en,a,b] of palettes){
     const btt=button(t(zh,en),()=>{draft.accent=a;draft.background=b;paint()},'pref-palette');
     btt.style.setProperty('--swatch',a);btt.style.setProperty('--base',b);
     const sky=make('span','pref-sky');
     sky.append(icon('check'));btt.prepend(sky);
     group.append(btt);
   }
   panel.append(group);
   for(const [key,label] of [['accent',t('强调色','Accent')],['background',t('背景色','Background')]]){
     const p=make('input');p.type='color';p.id='pref-'+key;
     p.oninput=()=>{draft[key]=p.value;paint()};pickers[key]=p;
     const wrap=make('span','pref-color');wrap.append(make('code'),p);
     panel.append(row(label,wrap));
   }
   const slider=make('input');slider.type='range';slider.min=0;slider.max=100;slider.value=draft.intensity;
   const count=make('span','pref-number',draft.intensity+'%');
   const control=make('span','pref-color');control.append(slider,count);
   slider.oninput=()=>{draft.intensity=Number(slider.value);count.textContent=draft.intensity+'%';apply(draft)};
   panel.append(row(t('首页光轨亮度','Home light trails'),control),
     make('p','pref-note',t('配色用于首页和工作区背景光效，保留画布与素材原色。','Colors apply to the library and ambient lighting. A dark overlay keeps text legible. Canvas and media colors stay unchanged.')));
   paint();
 }
 function general(panel){
   panel.append(row(t('打开本地素材时','Library opens to'),select('start',[
     ['stage',t('创作足迹','Home')],['home',t('总览','Overview')],['list',t('素材库','Media library')],
     ['favorites',t('收藏','Favorites')],['tags',t('标签','Tags')]])),
     row(t('鼠标跟随动效','Pointer effects'),select('motion',[
      ['system',t('跟随系统','Follow system')],['on',t('开启','On')],['off',t('关闭','Off')]],()=>apply(draft))),
     toggle('hoverVideo',t('悬停时自动播放视频','Play videos on hover')),
     toggle('hoverAudio',t('悬停声音波形时随机试听','Shuffle music on hover')),
     make('p','pref-note',t('关闭自动播放后，仍可点击预览。素材检索范围可在首页的「管理授权」中调整。','Click to preview when hover playback is off. Manage indexed folders from the home screen.')));
 }
 function languages(panel){
   for(const [key,name] of [['zh','简体中文'],['en','English']]){
     const btn=button(name,()=>{
       draft.language=key;
       for(const n of panel.querySelectorAll('button'))n.setAttribute('aria-pressed',String(n===btn));
     },'pref-language');
     btn.setAttribute('aria-pressed',String(draft.language===key));
     btn.append(icon('check'));panel.append(btn);
   }
   panel.append(make('p','pref-note',t('保存后切换整个工作台的界面语言，项目文字、文件名和字幕保持原样。','Save to change the interface language. Project text, filenames and subtitles stay unchanged.')));
 }
 function agents(panel){
   const custom=make('input');custom.type='text';custom.id='pref-agentName';custom.maxLength=40;
   custom.placeholder=t('例如 我的剪辑助手','e.g. My editor');custom.value=draft.agentName;
   custom.oninput=()=>draft.agentName=custom.value;
   const alias=row(t('自定义名称','Display name'),custom);
   const client=select('agentClient',[
     ['custom',t('自定义 Agent','Custom Agent')],['codex','Codex'],['antigravity','Antigravity'],
     ['claude','Claude'],['workbuddy','WorkBuddy'],['deepseek','DeepSeek Harness']],refresh);
   const mode=select('agentMode',[['read',t('仅读取','Read only')],['review',t('编辑前逐次确认','Review each edit')]]);
   const config=make('textarea','pref-config');
   config.readOnly=true;config.spellcheck=false;config.rows=4;
   config.setAttribute('aria-label',t('本机 MCP 配置','Local MCP configuration'));
   const copy=button(t('复制配置','Copy config'),async()=>{
     if(!config.value)return;
     config.focus();config.select();
     try{
       if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(config.value);
       else if(!document.execCommand('copy'))throw Error();
       output(t('已复制配置','Copied'));
     }catch{output(t('已选中，请按 ⌘C 或 Ctrl+C','Press ⌘C or Ctrl+C'))}
   },'','copy');
   const test=button(t('连接自检','Test adapter'),async()=>{
     const turn=++checking;
     test.disabled=true;output(t('正在检查本机适配器…','Checking the local adapter…'));
     try{
       const result=await api('/api/preferences/check',{client:client.value});
       if(turn===checking)output(result.tools===9?t('自检通过 · 9 项工具可用','Local adapter OK · 9 tools'):t('本机适配器未就绪','Adapter unavailable'),result.tools!==9);
     }catch{if(turn===checking)output(t('自检失败','Check failed'),true)}
     finally{if(turn===checking)test.disabled=false}
   },'','activity');
   async function refresh(){
     const turn=++sequence;++checking;
     alias.hidden=client.value!=='custom';
     config.value='';test.disabled=false;copy.disabled=true;output();
     try{
       const r=await api('/api/preferences/config',{client:client.value});
       if(turn!==sequence)return;
       config.value=JSON.stringify(r,null,2);copy.disabled=false;
     }catch{if(turn===sequence)output(t('无法读取本机配置','Config unavailable'),true)}
   }
   const actions=make('div','pref-actions');actions.append(copy,test);
   panel.append(row(t('默认客户端','Default client'),client),alias,row(t('画布权限偏好','Canvas access'),mode),
     make('p','pref-note',t('将下方配置添加到支持 stdio MCP 的客户端。保存后，打开本地画布或 Atelier，在 Agent 面板中单独授权。自检只检查本机适配器。','Add this configuration to a stdio MCP client. After saving, open Canvas or Atelier and grant access in its Agent panel. The test checks the local adapter only.')),
     config,actions);
   refresh();
 }
 function render(){
   ++sequence;++checking;
   page.replaceChildren();
   const left=make('div','pref-sidebar'),title=make('h2','',t('设置','Settings'));
   title.id='prefHeading';
   left.append(title);
   for(const [key,glyph,zh,en] of tabDefs){
     const n=button(t(zh,en),()=>{section=key;render();byId('pref-'+key+'-tab').focus()},'',glyph);
     n.id='pref-'+key+'-tab';
     n.setAttribute('aria-pressed',String(key===section));left.append(n);
   }
   const stamp=make('small','pref-version','XIAOTU   /   2.7');
   left.append(stamp);
   const area=make('div','pref-area'),head=make('header','pref-head');
   const [, ,zh,en]=tabDefs.find(tab=>tab[0]===section);
   const close=button('',()=>page.close(),'pref-dismiss','x');
   close.setAttribute('aria-label',t('关闭','Close'));
   head.append(make('h3','',t(zh,en)),close);
   const body=make('div','pref-body');
   const foot=make('footer','pref-actions');
   const msg=make('span');msg.id='prefMessage';msg.setAttribute('role','status');
   const reset=button(t('恢复默认','Reset'),()=>{
     draft={...defaults,language:'zh'};apply(draft);render();
     output(t('保存后恢复全部偏好','Save to reset all preferences'));
   },'pref-reset');
   const done=button(t('保存','Save'),commit,'pref-save');
   foot.append(reset,msg,button(t('取消','Cancel'),()=>page.close()),done);
   area.append(head,body,foot);
   page.append(left,area);
   ({appearance,agent:agents,general,language:languages})[section](body);
 }
 async function commit(){
   if(busy)return;
   const lang=draft.language;
   if(lang!==language()&&!bridge?.studioLanguage){
     output(t('请在桌面应用中切换语言','Use the desktop app to change language'),true);return;
   }
   busy=true;
   page.querySelectorAll('button,select,input').forEach(n=>n.disabled=true);
   try{
     const {language:ignore,...fields}=draft;
     saved=await api('/api/preferences',fields);
     apply(saved);
     if(lang!==language())await bridge.studioLanguage.postMessage(lang);
     page.close();
   }catch{
     render();output(t('未能完成保存，请重试。','Could not finish saving. Try again.'),true);
   }finally{busy=false}
 }
 function open(){
   if(!saved||page.open||busy)return;
   window.workReel.stop();document.dispatchEvent(new Event('studio-hide-preview'));
   draft={...saved,language:language()};section='appearance';
   render();page.showModal();
 }
 function localize(){
   const label=t('设置','Settings');
   trigger.title=label;trigger.setAttribute('aria-label',label);
   trigger.querySelector('span').textContent=label;
   if(page.open&&!busy){draft.language=language();render()}
 }
 page.oncancel=e=>{if(busy)e.preventDefault()};
 page.onclose=()=>{++sequence;++checking;draft=null;apply(saved);trigger.focus()};
 async function init(hooks){
   ({api,bridge,icon,report}=hooks);
   localize();
   window.addEventListener('studio-language',localize);
   trigger.onclick=open;
   reduced.addEventListener('change',()=>{if(saved)apply(draft||saved)});
   trigger.disabled=true;
   try{
     const r=await api('/api/preferences');
     defaults=r.defaults;saved=r.values;apply(saved);
     byId('motion').onclick=async()=>{
       if(busy||page.open)return;
       busy=true;
       try{
         saved=await api('/api/preferences',{motion:document.body.dataset.motion==='on'?'off':'on'});
         apply(saved);
       }catch(e){report(e)}finally{busy=false}
     };
     if(saved.start!=='stage'&&document.body.dataset.view==='stage')await hooks.view(saved.start);
   }catch(e){report(e);if(!saved)trigger.onclick=()=>init(hooks).then(open)}
   finally{trigger.disabled=false}
 }
 return {init};
})();

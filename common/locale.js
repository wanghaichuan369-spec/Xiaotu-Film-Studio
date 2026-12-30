// Only loaded by the desktop host for local, trusted workspaces.
(() => {
 'use strict';
 if(window.top!==window||window.__studioLocaleReady)return;
 window.__studioLocaleReady=true;
 const words=window.__studioStrings||{};
 const ignored='script,style,noscript,template,pre,code,[contenteditable]:not([contenteditable=false]),[data-no-i18n],textarea,.rowTitle,.recentFile b,#deckName,#ddSource,#note,.wf-poster,#wf-grid strong,#meta h2,.file-path,.item-name,.item-title,.filename,.note-body,.note-text,.card-text,.markdown-body,.node-text,.node-content .previewText,.studio-project-name,#projectName,.subtitle-line,.study-local-caption,.story-body,#projectTitle,.node-picture,.node-body,.exit-label,.node-title,.truncate,.ddLCD .ddTiny #ddIndex,#wf-grid strong';
 const attrs=['title','aria-label','placeholder','data-tooltip','data-tip','alt'];
 const memory=new WeakMap();
 let english=window.__studioLang==='en',observing=false;
 const patterns=[
   [/^本机已收录 ([\d,]+) 项素材$/, '$1 local assets'],
   [/^本机索引 · ([\d,]+) 项$/, '$1 assets indexed'],
   [/^正在检索 · ([\d,]+) 项$/, 'Indexing · $1 assets'],
   [/^([\d,]+) 项$/, '$1 items'],
   [/^已选 ([\d,]+) 项$/, '$1 selected'],
   [/^([\d,]+) 个节点$/, '$1 nodes'],
   [/^第 (\d+) 章$/, 'Chapter $1'],
   [/^(\d+) 月$/, 'Month $1'],
   [/^片头采样 · (.+) 秒$/, 'Intro · $1 s'],
   [/^没有匹配的素材。.*$/, 'No matching assets. Reset filters or add media.'],
   [/^选择一项素材即可添加标签.*$/, 'Choose a file to add tags.'],
   [/^(\d+) 节点 · (\d+) 连线$/, '$1 nodes · $2 links']
 ];
 function translate(s){
    if(!s||s.length>360||!/[\u3400-\u9fff]/.test(s))return s;
    const key=s.trim();
    let next=words[key];
    if(!next)for(const [re,out] of patterns)if(re.test(key)){next=key.replace(re,out);break}
    if(!next){
      const parts=key.match(/^([＋+↑· ]*)(.+?)(\s*(?:…|[（(]?[0-9,.]+[)）]?|[·•] [0-9,.]+|[↗→↓]|⌘.*))$/);
      if(parts&&words[parts[2]])next=parts[1]+words[parts[2]]+parts[3];
    }
    return next?s.replace(key,next):s
 }
 const read=(node,prop)=>prop?node.getAttribute(prop):node.nodeValue;
 function change(node,prop=''){
    const original=read(node,prop);if(!original)return;
    const item=memory.get(node)?.[prop];
    if(item&&original===item.value)return;
    const value=translate(original);
    if(value===original)return;
    const was=memory.get(node)||Object.create(null);was[prop]={original,value};memory.set(node,was);
    if(!prop){
       const parent=node.parentElement;
       if(parent?.tagName==='OPTION'&&!parent.hasAttribute('value'))parent.value=parent.textContent;
       node.nodeValue=value;
    }else node.setAttribute(prop,value);
 }
 function scan(root){
    if(root.nodeType===Node.TEXT_NODE){
       if(root.parentElement&&!root.parentElement.closest(ignored))change(root);
       return;
    }
    if(!root.matches||root.closest(ignored))return;
    const handle=el=>{for(const attr of attrs)if(el.hasAttribute(attr))change(el,attr)};
    handle(root);
    const tree=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
       acceptNode(node){return node.nodeType===1&&node.matches(ignored)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}
    });
    for(let n=tree.nextNode();n;n=tree.nextNode())n.nodeType===3?change(n):handle(n)
 }
 const observe=()=>{
   if(!document.body||!english)return;
   observer.observe(document.body,{attributes:true,attributeFilter:attrs,characterData:true,childList:true,subtree:true});
   observing=true;
 };
 const observer=new MutationObserver(records=>{
   if(!english)return;
   observer.disconnect();
   try{
      for(const row of records){
         if(row.type==='childList'){for(const n of row.addedNodes)if(n.isConnected)scan(n)}
         else if(row.type==='characterData'){if(row.target.isConnected)scan(row.target)}
         else if(!row.target.closest(ignored))change(row.target,row.attributeName);
      }
   }finally{observe()}
 });
 function restore(){
   const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
   for(let n=document.body;n;n=walker.nextNode()){
     const items=memory.get(n);if(!items)continue;
     for(const [key,item] of Object.entries(items)){
       if(read(n,key)!==item.value)continue;
       if(key)n.setAttribute(key,item.original);else n.nodeValue=item.original;
     }
     memory.delete(n)
   }
 }
 function apply(code){
    const next=code==='en';
    window.__studioLang=next?'en':'zh';
    if(!document.body){english=next;return}
    if(observing)observer.disconnect();
    document.documentElement.lang=next?'en':'zh-CN';
    document.documentElement.dataset.studioLanguage=next?'en':'zh';
    english=next;
    if(english){scan(document.body);observe()}else if(observing){restore();observing=false}
 }
 window.addEventListener('studio-language',event=>apply(event.detail));
 const start=()=>apply(window.__studioLang);
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();

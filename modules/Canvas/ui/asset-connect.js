'use strict';
(()=>{
 if(document.getElementById('wb-folders'))return;
 const q=s=>document.querySelector(s),el=(tag,label)=>{const e=document.createElement(tag);if(label!=null)e.textContent=label;return e};
 const prefix='/api/canvas-folders/',isLocal=!!q('#stage');
 const panel=el('dialog');panel.id='wb-folders';panel.setAttribute('aria-label','文件夹资产');
 panel.innerHTML='<header><b>本地资产</b><button id="wf-choose">＋ 连接文件夹</button><button id="wf-close" aria-label="关闭资产库">×</button></header>'+
 '<div class="wf-top"><select id="wf-root" aria-label="来源文件夹"></select><input type="search" id="wf-filter" placeholder="搜索名称、子目录或标签" aria-label="搜索资产"><button id="wf-refresh">刷新</button></div>'+
 '<div id="wf-types"></div><div id="wf-grid"></div><div id="wf-tip" role="status"></div>'+
 '<footer><button id="wf-all">全选本页</button><button id="wf-prev">上一页</button><small id="wf-page"></small><button id="wf-next">下一页</button><button id="wf-add">导入画布</button></footer>';
 document.body.append(panel);
 const id=n=>document.getElementById('wf-'+n);
 const grid=id('grid'),kinds={image:'图片',video:'视频',audio:'音频',document:'文档'};
 const files=new Map();let rescan=0;let kind='image',root='',skip=0,total=0,turn=0,poll=0,locked=false,projectId='',page=[],first=true;
 const info=t=>id('tip').textContent=t;
 const error=e=>info(e.message||'操作失败');
 async function api(path,body){
   const res=await fetch(prefix+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
   const data=await res.json();
   if(!res.ok||data.error)throw Error(data.error||'本机素材不可用');
   return data;
 }
 function release(){
   for(const v of grid.querySelectorAll('video,audio')){v.pause();v.removeAttribute('src');v.load()}
   grid.replaceChildren()
 }
 function update(){
   id('add').textContent=locked?'正在复制…':'导入画布'+(files.size?' · '+files.size:'');
   id('add').disabled=locked||!files.size;
   id('all').disabled=!page.length||locked;
   id('all').textContent=page.length&&page.every(f=>files.has(f.id))?'取消本页':'全选本页';
   for(const entry of grid.querySelectorAll('[data-wf-item]'))entry.setAttribute('aria-pressed',String(files.has(entry.dataset.wfItem)));
   id('page').textContent=(total?1+skip/36:0)+' / '+Math.ceil(total/36);
   id('prev').disabled=locked||!skip;id('next').disabled=locked||skip+page.length>=total
 }
 function card(f){
   const b=el('button'),box=el('div'),title=el('strong',f.name),sub=el('small',[f.category,...f.tags].filter(Boolean).join(' · '));
   b.title=f.name+' · '+f.category;b.dataset.wfItem=f.id;
   box.textContent=kinds[f.kind];box.className='wf-poster';
   if(f.kind==='image'&&f.size<12*1024**2){
     const img=el('img');img.loading='lazy';img.alt=f.name;img.src=prefix+f.id;img.onerror=()=>box.replaceChildren(el('span','图片'));box.replaceChildren(img);
   }else if(f.kind==='video'||f.kind==='audio'){
     const tag=el('span',f.kind==='video'?'▶  视频':'♫  音频');box.replaceChildren(tag);
     if(f.kind==='video'){
       const v=el('video');v.muted=true;v.playsInline=true;v.loop=true;v.preload='none';
       b.onpointerenter=()=>{v.src=prefix+f.id;box.replaceChildren(v);v.play().catch(()=>{if(v.isConnected)box.replaceChildren(tag)})};
       b.onpointerleave=()=>{v.pause();v.removeAttribute('src');v.load();box.replaceChildren(tag)}
     }
   }
   b.append(box,title,sub);
   b.onclick=()=>{if(locked)return;if(files.has(f.id))files.delete(f.id);else files.set(f.id,f);update()};
   return b
 }
 async function load(){
   clearTimeout(poll);const ticket=++turn;
   const data=await api('list?'+new URLSearchParams({folder:root,kind,offset:skip,q:id('filter').value}));
   if(ticket!==turn||!panel.open||locked)return;
   id('root').replaceChildren(new Option('全部已授权来源',''),...data.sources.map(s=>new Option(s.name+(s.paused?' · 已暂停':''),s.id)));
   if(root&&!data.sources.some(s=>s.id===root)){root='';files.clear();return load()}
   id('root').value=root;
   if(first&&!data.working){
     first=false;
     if(!data.total){const yes=Object.keys(kinds).find(k=>data.counts[k]);if(yes){kind=yes;return load()}}
   }
   id('types').replaceChildren(...Object.entries(kinds).map(([k,label])=>{
     const b=el('button',label+' '+(data.counts[k]||0));
     b.setAttribute('aria-pressed',String(k===kind));b.onclick=()=>{kind=k;skip=0;load().catch(error)};return b
   }));
   release();total=data.total;page=data.items;grid.append(...page.map(card));grid.scrollTop=0;
   if(!page.length)grid.append(el('p',data.working?'正在检索本地资产…':data.sources.length?'当前分类没有匹配的资产。':'点「连接文件夹」选择本机资产目录。'));
   info(data.working?'正在检索…':'仅检索已授权的文件夹。导入会复制所选资产，原件保留。');
   update();if(data.working||rescan>0){if(!data.working)rescan--;poll=setTimeout(()=>load().catch(error),data.working?750:500)}
 }
 async function open(){
   if(panel.open)return;
   const doc=await window.studioCanvasControl({op:'snapshot'});
   projectId=doc.projectId;first=true;files.clear();skip=0;kind='image';root='';id('filter').value='';panel.showModal();info('正在读取已授权目录…');await load()
 }
 id('root').onchange=()=>{root=id('root').value;skip=0;first=true;load().catch(error)};
 id('filter').oninput=()=>{skip=0;clearTimeout(poll);poll=setTimeout(()=>load().catch(error),180)};
 id('choose').onclick=async()=>{
   if(locked)return;
   try{
     const apple=window.webkit?.messageHandlers?.studioFolders;
     const val=apple?await apple.postMessage(null):await window.studioFolders?.choose();
     if(val?.error)throw Error(val.error);
     if(val?.id){root=val.id;rescan=2;skip=0;first=true;id('filter').value='';await load()}
     else if(val===undefined)throw Error('请从桌面工作台打开此功能。')
   }catch(e){error(e)}
 };
 id('refresh').onclick=()=>api('refresh',{id:root==='picked'?'':root}).then(load).catch(error);
 id('prev').onclick=()=>{skip=Math.max(0,skip-36);load().catch(error)};
 id('next').onclick=()=>{skip+=36;load().catch(error)};
 id('all').onclick=()=>{const remove=page.every(f=>files.has(f.id));for(const f of page)if(remove)files.delete(f.id);else files.set(f.id,f);update()};
 id('close').onclick=()=>{if(!locked)panel.close()};
 panel.oncancel=e=>{if(locked)e.preventDefault()};
 panel.onclose=()=>{clearTimeout(poll);turn++;release();files.clear()};
 id('add').onclick=async()=>{
   if(locked||!files.size)return;
   const selected=[...files.values()].sort((a,b)=>(a.kind+a.category).localeCompare(b.kind+b.category,'zh'));
   const prepared=[];
   locked=true;window.studioImportBusy=true;clearTimeout(poll);update();
   try{
     if((await window.studioCanvasControl({op:'snapshot'})).projectId!==projectId)throw Error('画布已切换，请重新选择。');
     if(isLocal){
       for(const f of selected){
         info('复制 '+(prepared.length+1)+' / '+selected.length+' · '+f.name);
         if(f.kind==='document'&&/\.(md|txt|srt|vtt|fountain)$/i.test(f.name))prepared.push({text:(await api(f.id)).text,file:f});
         else prepared.push({asset:await api('import',{id:f.id}),file:f});
       }
       await window.studioAddLocal(projectId,prepared);
     }else{
       if(!window.workbenchAddFiles)throw Error('请等待 Atelier 就绪。');
       if(selected.some(f=>f.kind==='document'&&!/\.(md|txt|srt|vtt|fountain)$/i.test(f.name)))throw Error('Atelier 可直接导入图片、视频、音频和纯文本文档。请在本地画布添加其他文件。');
       panel.close();
       for(const f of selected){
         if((await window.studioCanvasControl({op:'snapshot'})).projectId!==projectId)throw Error('画布已切换，已停止导入。');
         if(f.kind==='document'){
           const note=await api(f.id);
           if(note.text.length>8000)throw Error('较长文档请在本地画布导入。');
           await window.studioCanvasControl({op:'create',expectedProjectId:projectId,kind:'text',title:f.name.slice(0,120),text:note.text});
         }else{
           const r=await fetch(prefix+f.id);
           if(!r.ok)throw Error('文件已离线或不支持此格式。');
           const data=await r.blob();
           if((await window.studioCanvasControl({op:'snapshot'})).projectId!==projectId)throw Error('画布已切换，已停止导入。');
           await window.workbenchAddFiles([new File([data],f.name,{type:data.type})]);
         }
       }
       window.studioImportBusy=false;await window.workbenchFlush?.();
     }
     if(panel.open)panel.close()
   }catch(e){if(panel.open)error(e);else window.alert(e.message)}
   finally{locked=false;window.studioImportBusy=false;update()}
 };
 window.addEventListener('open-studio-folders',()=>open().catch(e=>window.alert(e.message)));
 if(isLocal){
    const link=el('button');link.id='studioFoldersButton';link.title='连接文件夹';link.setAttribute('aria-label','连接文件夹');
    link.innerHTML='<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 7V5c0-1 .5-1.5 1.5-1.5h6l2.7 3H21c.7 0 1 .6 1 1.3v10.7c0 1-.5 1.5-1.5 1.5h-17C2.5 20 2 19.5 2 18.5Z"/><path d="M12 10v7M8.5 13.5h7"/></svg><span class="tap-label">连接文件夹</span>';
    link.onclick=()=>open().catch(e=>window.alert(e.message));q('.tap-quick')?.append(link)
 }
})();

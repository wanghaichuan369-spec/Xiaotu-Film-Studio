'use strict';
window.StudioStudy=(()=>{
 const make=(name,content,cls)=>{const node=document.createElement(name);if(cls)node.className=cls;if(content!=null)node.textContent=content;return node};
 const modes={off:'原字幕',zh:'自动译成中文',en:'自动译成英文',dual:'中英双语'};
 let mode='off';
 const setting=json('/api/subtitles/mode').then(v=>{if(Object.hasOwn(modes,v.mode))mode=v.mode}).catch(()=>{});
 function selector(onchange){
    const sel=make('select',null,'study-caption-mode');
    sel.setAttribute('aria-label','字幕翻译');
    for(const [key,name] of Object.entries(modes))sel.append(new Option(name,key));
    sel.value=mode;
    setting.then(()=>{if(sel.isConnected)sel.value=mode});
    sel.onchange=()=>{
      mode=sel.value;json('/api/subtitles/mode',{mode}).catch(e=>notify(e.message));onchange?.();
    };
    return sel
 }
 function draw(main,sites){
   main.innerHTML=title('在线学习','影视课程与创作参考')+
   '<div class="online-tools"><label>字幕翻译</label><input type="search" id="onlineQuery" placeholder="搜索平台或学习主题" aria-label="搜索平台或学习主题"></div>'+
   '<p class="online-help">在网站播放器里先开启字幕。支持读取的字幕会在本机翻译，不会上传视频。部分站点需要登录或订阅。</p>'+
   '<div id="onlineFilter"></div><section id="onlineSites"></section>';
   const filter=$('#onlineFilter'),box=$('#onlineSites'),input=$('#onlineQuery');
   $('.online-tools label').append(selector());
   let category='全部';
   const labels=[...new Set(sites.map(s=>s.group))];
   function render(){
     for(const b of filter.children)b.setAttribute('aria-pressed',String(b.dataset.group===category));
     const text=input.value.trim().toLowerCase();
     box.replaceChildren();
     let index=0;
     for(const group of labels){
       if(category!=='全部'&&group!==category)continue;
       const rows=sites.filter(s=>s.group===group&&[s.title,s.desc,s.url,s.group].join(' ').toLowerCase().includes(text));
       if(!rows.length)continue;
       const h=make('h2',group);h.append(make('small',String(rows.length).padStart(2,'0')));
       const grid=make('div',null,'study-links');box.append(h,grid);
       for(const item of rows){
        const card=make('button',null,'study-site');
        card.type='button';card.title=item.url;
        card.dataset.site=new URL(item.url).hostname;
        const top=make('span',null,'study-site-header');
        top.append(make('b',item.title));
        const go=make('i');go.innerHTML=icons('arrow-up-right');top.append(go);
        card.append(top,make('span',item.desc),make('small',new URL(item.url).hostname.replace(/^www\./,'')));
        card.onclick=async()=>{
           const data={url:item.url,mode};
           const handler=window.webkit?.messageHandlers?.studyWeb;
           try{
              let result;
              if(handler)result=await handler.postMessage(data);
              else if(window.studyWeb?.open)result=await window.studyWeb.open(data);
              else throw Error('请从桌面版学习窗口访问。');
              if(result?.error)throw Error(result.error);
           }catch(err){notify(err.message)}
        };
        grid.append(card);index++;
       }
     }
     if(!index)box.append(make('p','没有找到匹配的网站，试试其他关键词。'))
   }
   for(const type of ['全部',...labels]){
     const b=make('button',type);b.type='button';b.dataset.group=type;b.onclick=()=>{category=type;render()};filter.append(b);
   }
   input.oninput=render;render()
 }
 function parse(input){
   const sec=token=>{
      const parts=token.replace(',','.').split(':').map(Number);
      return parts.reduce((s,n)=>s*60+n,0)
   };
   return input.replace(/^\uFEFF/,'').replace(/\r/g,'').trim().split(/\n\s*\n/).flatMap(block=>{
     const lines=block.split('\n'),i=lines.findIndex(l=>l.includes('-->'));
     if(i<0)return [];
     const match=lines[i].match(/((?:\d+:)?\d{1,2}:\d{2}[.,]\d+)\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d+)/);
     if(!match)return [];
     const a=sec(match[1]),b=sec(match[2]),s=lines.slice(i+1).join(' ').replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
     return s&&s.length<=1600&&b>a?[{a,b,s}]:[];
   }).sort((a,b)=>a.a-b.a);
 }
 function attach(player){
   if(!player||!player.closest('.mediaPanel'))return;
   const bar=make('div',null,'study-subtitle-tools');
   const file=make('input');file.type='file';file.accept='.srt,.vtt';file.hidden=true;
   const btn=make('button','导入字幕','smallbtn');btn.type='button';btn.onclick=()=>file.click();
   const cue=make('div','可选择本地 SRT 或 VTT 字幕文件','study-local-caption');cue.setAttribute('data-no-i18n','true');
   let cues=[],index=0,token=0,shown='',next=null,loading=false;
   const cache=new Map();
   async function pump(){
     if(loading||!next||!player.isConnected)return;
     loading=true;
     const {line,dest,seq}=next;next=null;
     const key=dest+'\n'+line;
     try{
       let result=cache.get(key);
       if(!result){
         const reply=await json('/api/subtitles/translate',{target:dest,text:line});
         result=reply.text;cache.set(key,result);if(cache.size>180)cache.delete(cache.keys().next().value)
       }
       if(seq===token&&player.isConnected)cue.textContent=mode==='dual'&&result!==line?line+'\n'+result:result;
     }catch{if(seq===token)cue.textContent=line+'\n本机翻译暂不可用'}
     finally{loading=false;if(next)pump()}
   }
   function update(){
     if(!cues.length)return;
     const time=player.currentTime;
     if(index>0&&time<cues[index-1].b)index=0;
     while(index<cues.length&&time>=cues[index].b)index++;
     const line=cues[index]&&time>=cues[index].a?cues[index].s:'';
     const ref=mode+'|'+line;if(shown===ref)return;shown=ref;token++;next=null;
     cue.textContent=line;
     if(line&&mode!=='off'){
       const dest=mode==='dual'?(/[\u3400-\u9fff]/.test(line)?'en':'zh'):mode;
       next={line,dest,seq:token};pump()
     }
   }
   const picker=selector(update);bar.append(btn,picker,file);
   const screen=player.closest('.mediascreen');screen.after(cue,bar);
   file.onchange=async()=>{
     const f=file.files[0];file.value='';
     if(!f)return;
     if(f.size>8*1024*1024){notify('请使用小于 8 MB 的文本字幕。');return}
     try{
       const rows=parse(await f.text());
       if(!rows.length)throw Error('未识别到带时间码的字幕。');
       cues=rows;index=0;shown='';btn.textContent='更换字幕';btn.title=f.name;update();notify('已读取 '+rows.length+' 条字幕');
     }catch(err){notify(err.message)}
   };
   player.addEventListener('timeupdate',update);player.addEventListener('seeked',update)
 }
 return {draw,attach,parse};
})();

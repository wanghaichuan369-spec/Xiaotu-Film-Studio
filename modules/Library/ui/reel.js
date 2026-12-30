'use strict';
window.workReel=(()=>{
 const $=id=>document.getElementById(id);
 const make=(name,cls,label)=>{const node=document.createElement(name);if(cls)node.className=cls;if(label!=null)node.textContent=label;return node};
 const english=()=>window.__studioLang==='en';
 const label=(zh,en)=>english()?en:zh;
 const day=(s)=>s?new Date(1000*s).toLocaleDateString(english()?'en-GB':'zh-CN',{year:'numeric',month:'short',day:'numeric'}):'';
 const types=['image','video','audio','covers'],limits={image:12,video:12,audio:200,covers:3};
 const assetType=k=>k==='covers'?'image':k;
 const kindName=k=>({image:'画面',video:'镜头',audio:'音乐',covers:'入口封面'})[k];
 const choices={image:'图片',video:'视频',audio:'音乐',covers:'入口封面'};
 const base={lanes:{image:[],video:[],audio:[],covers:[]},mute:false,volume:25,auto:[...types]};
 const state={item:null,timer:0,stamp:0,animation:0,video:null,audio:null,song:null,track:null,lastSong:null};
 let studio=base,api,bridge,report,preview,icon,refresh,busy=false,loading=0,anim=true,tick=0,lastWidth=0,signature='';
 const thumb=(r,wide=false)=>'/poster/'+r.id+(wide?'?wide=1':'');
 const src=r=>'/preview/'+r.id;
 const front=()=>document.body.dataset.view==='stage'&&!document.hidden&&!document.querySelector('dialog[open]');
 function silence(el){if(!el)return;el.pause();el.removeAttribute('src');el.load();el.remove()}
 function quiet(){
   cancelAnimationFrame(state.animation);state.animation=0;state.song=null;state.track=null;
   silence(state.audio);state.audio=null;
   $('musicLine').classList.remove('playing');
   $('audioTrail').textContent=studio.mute||!studio.volume?label('已静音','Muted'):studio.lanes.audio.length?(document.body.dataset.audioHover==='false'?label('点击随机试听','Click to shuffle'):label('悬停随机试听','Hover to shuffle')):label('添加音乐，悬停试听','Add music to preview');
   drawWave()
 }
 function stop(){
   clearTimeout(state.timer);state.stamp++;
   state.item?.classList.remove('inFocus');state.item=null;
   silence(state.video);state.video=null;
   const box=$('reelPreview');box.hidden=true;box.replaceChildren();
   quiet()
 }
 function fadeError(node){
   if(!node?.isConnected)return;
   const parent=node.parentElement;node.remove();
   if(!parent.querySelector('.reelFrame')){
     const link=make('button','reelAdd','重新选择素材');
     link.onclick=()=>editor(parent.id==='imageReel'?'image':'video');parent.prepend(link)
   }
 }
 function drawWave(now=0){
   cancelAnimationFrame(state.animation);state.animation=0;
   const c=$('musicWave');if(!c.offsetWidth)return;
   const w=c.offsetWidth,h=c.offsetHeight,ratio=Math.min(window.devicePixelRatio||1,2);
   if(c.width!==Math.round(w*ratio)||c.height!==Math.round(h*ratio)){c.width=Math.round(w*ratio);c.height=Math.round(h*ratio)}
   const b=c.getContext('2d');b.setTransform(ratio,0,0,ratio,0,0);b.clearRect(0,0,w,h);
   const time=state.audio?.currentTime||0,playing=state.audio&&!state.audio.paused;
   const pos=state.audio?.duration?time/state.audio.duration:0;
   const n=Math.round(w/2.6);
   const gradient=b.createLinearGradient(0,0,w,0);
   gradient.addColorStop(0,'#96b4d984');gradient.addColorStop(.23,'#e1eeff');gradient.addColorStop(.66,'#c6dbfb');gradient.addColorStop(1,'#87b4ff39');
   for(let i=0;i<n;i++){
     const k=i/n,peak=(a,d)=>Math.exp(-((k-a)**2)/(d**2));
     const shape=.045+.73*peak(.12,.04)+.51*peak(.23,.045)+.94*peak(.355,.042)+.70*peak(.44,.034)+.43*peak(.55,.08)+.86*peak(.68,.03)+.41*peak(.8,.08);
     const amp=.14+.85*Math.abs(Math.sin(i*11.372+time*1.4)*Math.cos(i*7.521+time*1.82));
     const y=Math.min(.48*h,Math.max(.6,.46*shape*amp*h));
     b.fillStyle=k<=pos&&playing?'#80c5ff':gradient;
     b.fillRect(w*k,h*.5-y,1.4,y*2)
   }
   if(playing&&anim){
      state.animation=requestAnimationFrame(stamp=>{if(!state.audio||state.audio.paused||!anim)return;if(stamp-tick>48){tick=stamp;drawWave(stamp)}else state.animation=requestAnimationFrame(drawWave)})
   }
 }
 function startMusic(fromClick=false){
   if(!front()||studio.mute||studio.volume<=0||(!fromClick&&document.body.dataset.audioHover==='false'))return;
   const list=studio.lanes.audio;
   if(!list.length){if(fromClick)editor('audio');return}
   stop();
   const generation=state.stamp;
   const order=list.slice();
   for(let i=order.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[order[i],order[j]]=[order[j],order[i]]}
   if(order[0]?.id===state.lastSong&&order.length>1)order.push(order.shift());
   function play(){
     if(generation!==state.stamp||!front())return;
     if(!order.length){quiet();$('audioTrail').textContent=label('无法播放，点按重新选择','Cannot play. Choose another track.');return}
     const song=order.shift();
     const a=make('audio');a.preload='none';a.setAttribute('aria-hidden','true');a.volume=studio.volume/100;
     state.audio=a;state.song=song;
     $('musicLine').append(a);
     a.src=src(song);
     const valid=()=>state.audio===a&&generation===state.stamp&&front();
     a.onplaying=()=>{
        if(!valid()){silence(a);return}
        state.lastSong=song.id;
        $('audioTrail').textContent=song.name.replace(/\.[^.]+$/,'');
        $('musicLine').classList.add('playing');cancelAnimationFrame(state.animation);drawWave()
     };
     a.onended=()=>{if(valid())quiet()};
     a.play().catch(e=>{
       if(!valid())return;
       silence(a);state.audio=null;
       if(e.name==='NotAllowedError')$('audioTrail').textContent=label('点按声波开始试听','Click the waveform to play');
       else if(order.length>=Math.max(1,list.length-4))play();
       else{quiet();$('audioTrail').textContent=label('歌曲不可用，请更换','Choose another track')}
     });
   }
   if(fromClick)play();else state.timer=setTimeout(play,330);
 }
 function hover(item,tile){
   if(state.item===tile||!front())return;
   stop();
   state.item=tile;tile.classList.add('inFocus');
   const version=state.stamp;
   state.timer=setTimeout(()=>{
     if(!front()||state.stamp!==version||!tile.isConnected)return;
     const panel=$('reelPreview'),info=make('div','rpInfo'),file=make('strong','',item.name.replace(/\.[^.]+$/,''));
     file.dataset.noI18n='';info.append(file,make('small','',day(item.mtime)));
     const video=item.kind==='video';
     const player=make(video?'video':'img');
     panel.replaceChildren(player,info);panel.hidden=false;
     player.onerror=()=>{if(state.stamp===version){file.textContent=label('此素材无法直接预览','Preview unavailable');if(!video){player.onerror=null;player.removeAttribute('src')}}};
     if(video){
       player.muted=player.defaultMuted=true;player.playsInline=true;player.loop=true;player.preload='auto';
       player.poster=thumb(item);
       state.video=player;
       if(document.body.dataset.videoHover==='false'){player.preload='none';return}
       player.src=src(item);
       player.play().catch(()=>{if(state.stamp===version)file.textContent=label('点按片段打开播放器','Click to open the player')});
     }else{player.src=thumb(item,true);player.alt=''}
   },190)
 }
 async function see(item,tile){
    stop();
    try{
      const found=await api('/api/search?id='+encodeURIComponent(item.id));
      if(!found.items[0])throw Error('素材已离线。');
      preview(found.items[0]);
    }catch(e){report(e)}
 }
 function strip(kind){
   const rail=$(kind+'Reel');rail.replaceChildren();
   const list=studio.lanes[kind];
   const count=Math.min(list.length,innerWidth<1070?5:innerWidth<1510?6:7);
   const head=$(kind+'Trail');
   head.textContent=list.length?String(list.length).padStart(2,'0'):'';
   if(!count){
     const pick=make('button','reelAdd',kind==='image'?'＋ 选择图片':'＋ 选择视频');pick.onclick=()=>editor(kind);rail.append(pick);return
   }
   const more=make('button','trailCycle');more.replaceChildren(icon('arrow-right'));more.title='换一组';more.setAttribute('aria-label','换一组');more.hidden=count===list.length;
   let offset=0;
   function repaint(){
      stop();rail.replaceChildren();
      for(let i=0;i<count;i++){
         const item=list[(offset+i)%list.length],tile=make('button','reelFrame');
         tile.dataset.asset=item.id;tile.setAttribute('aria-label',item.name);
         const image=make('img');image.alt='';image.draggable=false;image.decoding='async';
         image.onerror=()=>{if(kind==='image'&&image.dataset.retry!=='1'){image.dataset.retry='1';image.src=src(item)}else fadeError(tile)};
         image.src=thumb(item);
         const k=i/Math.max(1,count-1);
         tile.style.setProperty('--rank',k);tile.style.setProperty('--fl',String(1.15-k*k*.56));
         tile.style.setProperty('--drift',String((-1+2*Math.sin(i*3.45+(kind==='video'?1.5:0)))*1.5)+'px');
         tile.append(image);
         if(kind==='video'){const mark=make('i');mark.replaceChildren(icon('player-play'));tile.append(mark)}
         tile.onpointerenter=e=>{if(e.pointerType!=='touch')hover(item,tile)};
         tile.onpointerleave=()=>{if(state.item===tile)stop()};
         tile.onblur=()=>{if(state.item===tile)stop()};
         tile.onclick=()=>see(item,tile);rail.append(tile);
      }
      rail.append(more)
   }
   more.onclick=()=>{offset=(offset+count)%list.length;repaint()};repaint();
 }
 function paint(){
   stop();strip('image');strip('video');
   document.querySelectorAll('.entryCover').forEach((img,i)=>{
      const file=studio.lanes.covers[i];
      img.hidden=!file;
      img.onerror=()=>{img.hidden=true};
      if(file)img.src=thumb(file,true);
      else img.removeAttribute('src');
   });
   const mute=$('musicMute');
   mute.replaceChildren(icon(studio.mute||!studio.volume?'volume-off':'volume'));
   mute.setAttribute('aria-pressed',String(studio.mute||!studio.volume));
   mute.title=studio.mute||!studio.volume?'启用试听':'静音';
   mute.setAttribute('aria-label',mute.title);
   quiet()
 }
 async function reload(){
    const request=++loading;
    try{
      const result=await api('/api/reel');
      if(request!==loading)return;
      const next=JSON.stringify(result);
      if(signature===next){drawWave();return}
      studio=result;signature=next;paint();
    }catch(e){if(request===loading)report(e)}
 }
 async function persist(model){
    const lanes={};for(const key of types)lanes[key]=model.auto.includes(key)?[]:model.lanes[key].map(v=>v.id);
    await api('/api/reel',{lanes,volume:model.volume,mute:model.mute,auto:model.auto});
    signature='';await reload()
 }
 function init(hooks){
    ({api,bridge,report,preview,icon,updateState:refresh}=hooks);
    $('editReel').onclick=()=>editor('image');
    const line=$('musicLine');
    line.onpointerenter=e=>{if(e.pointerType!=='touch')startMusic()};
    line.onpointerleave=stop;line.onclick=()=>{
      if(!studio.lanes.audio.length){editor('audio');return}
      if(studio.mute||!studio.volume){$('musicMute').click();return}
      startMusic(true)
    };
    $('musicMute').onclick=async()=>{
       if(busy)return;
       stop();busy=true;
       const next=structuredClone(studio);next.mute=!studio.mute&&studio.volume>0;next.volume=next.volume||25;
       try{await api('/api/reel/volume',{mute:next.mute,volume:next.volume});signature='';await reload()}catch(e){report(e)}finally{busy=false}
    };
    document.addEventListener('visibilitychange',stop);
    window.addEventListener('studio-appearance',()=>{if(!state.audio)quiet()});
    document.addEventListener('reel-motion',e=>{anim=e.detail;cancelAnimationFrame(state.animation);drawWave()});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')stop()});
    window.addEventListener('studio-language',()=>{if(front())paint()});
    window.addEventListener('blur',stop);window.addEventListener('pagehide',stop);
    new MutationObserver(()=>{if(!front())stop()}).observe($('sheet'),{attributes:true,attributeFilter:['open']});
    new ResizeObserver(()=>{const n=line.offsetWidth;if(lastWidth!==n){lastWidth=n;drawWave()}}).observe(line);
    let size=0;
    window.addEventListener('resize',()=>{clearTimeout(size);size=setTimeout(()=>{if(front())paint()},180)});
 }

 function editor(start){
   stop();
   const modal=make('dialog','');modal.id='reelEditor';modal.setAttribute('aria-label','自定义首页展示');
   modal.innerHTML='<div class="editHead"><strong>自定义展示</strong><button id="reelFiles">＋ 从电脑添加</button><button aria-label="关闭" id="leaveReel">×</button></div>'+
   '<p class="editNote">从电脑添加会替换对应栏的展示。也可点选下方素材，按加入顺序展示。原文件不变。</p>'+
   '<nav id="reelTabs"></nav><div class="editLine"><label><input id="reelAuto" type="checkbox"> 自动挑选</label><button id="reelEmpty">清空本栏</button><span id="reelGuide"></span></div>'+
   '<div id="reelVolume"><label>试听音量</label><input id="reelLevel" type="range" min="0" max="100" step="1" aria-label="试听音量"><output id="reelGain"></output></div>'+
   '<div id="reelSelection"></div>'+
   '<div class="editLine"><input id="reelFilter" type="search" placeholder="搜索已授权素材或标签" autocomplete="off"><button id="prevReel" aria-label="上一页">‹</button><small id="reelPage"></small><button id="nextReel" aria-label="下一页">›</button></div>'+
   '<div id="reelChoices"></div><footer><span id="reelMessage" role="status"></span><button id="cancelReel">取消</button><button id="saveReel">保存展示</button></footer>';
   document.body.append(modal);modal.showModal();
   let current=start,model=structuredClone(studio),turn=0,offset=0,delay=0,waiting=false;
   const msg=s=>{$('reelMessage').textContent=s};
   const auto=k=>model.auto.includes(k);
   const manual=k=>model.auto=model.auto.filter(v=>v!==k);
   function card(f,chosen,idx){
      const b=make('button','reelChoice');
      b.type='button';b.title=f.name;b.dataset.pick=f.id;b.dataset.noI18n='';
      if(f.kind==='audio')b.replaceChildren(icon('music'));
      else{
        const img=make('img');img.alt='';img.loading='lazy';img.src=thumb(f);
        img.onerror=()=>img.replaceWith(make('small','',choices[f.kind]||''));b.append(img)
      }
      const tag=make('span','choiceName',f.name);b.append(tag);
      if(chosen){
        b.append(make('small','order',current==='covers'?[label('画布','Canvas'),label('分镜','Boards'),label('音效','Sound')][idx]:String(idx+1).padStart(2,'0')),make('i','removeMark','×'));
        b.onclick=()=>{manual(current);model.lanes[current].splice(idx,1);show()}
      }else{
        b.onclick=()=>{const picked=model.lanes[current],i=picked.findIndex(x=>x.id===f.id);
          if(auto(current)&&i<0){manual(current);picked.length=0}
          if(i>=0){manual(current);picked.splice(i,1)}
          else{
            if(picked.length>=limits[current])return msg(label('请先移除一项，再添加新作品。','Remove an item to make room.'));
            manual(current);picked.push(f);
            const opposite=current==='covers'?'image':current==='image'?'covers':'';
            if(opposite&&model.lanes[opposite].some(x=>x.id===f.id)){manual(opposite);model.lanes[opposite]=model.lanes[opposite].filter(x=>x.id!==f.id)}
          }
          show()
        }
      }
      return b
   }
   function show(){
     $('reelTabs').replaceChildren(...types.map(k=>{
        const b=make('button','',choices[k]);b.dataset.kind=k;b.setAttribute('aria-pressed',String(k===current));
        b.onclick=()=>{current=k;offset=0;$('reelFilter').value='';show();load()};return b
     }));
     $('reelAuto').checked=auto(current);
     const picked=model.lanes[current];$('reelSelection').replaceChildren(...picked.map((f,i)=>card(f,true,i)));
     if(!picked.length)$('reelSelection').append(make('p','',auto(current)?'将从已授权素材中挑选':'点击下方素材加入展示，留空可隐藏此栏内容。'));
     $('reelGuide').textContent=current==='covers'?label('依次为画布、分镜、音效','Canvas, Boards, Sound'):picked.length+' / '+limits[current];
     $('reelVolume').hidden=current!=='audio';
     $('reelLevel').value=model.volume;$('reelGain').textContent=model.volume+'%';
     for(const b of $('reelChoices').children)if(b.dataset.pick)b.setAttribute('aria-pressed',String(picked.some(f=>f.id===b.dataset.pick)));
     msg('')
   }
   async function load(){
     const ticket=++turn;
     try{
       const r=await api('/api/search?'+new URLSearchParams({kind:assetType(current),offset,q:$('reelFilter').value.trim()}));
       if(!modal.open||ticket!==turn)return;
       const list=$('reelChoices');list.replaceChildren();
       for(const f of r.items){
         const b=card(f,false);b.setAttribute('aria-pressed',String(model.lanes[current].some(x=>x.id===f.id)));list.append(b)
       }
       if(!r.items.length)list.append(make('p','','还没有匹配的素材。可以从电脑添加。'));
       $('reelPage').textContent=(r.total?offset/48+1:0)+' / '+Math.ceil(r.total/48);
       $('prevReel').disabled=!offset;$('nextReel').disabled=offset+48>=r.total;list.scrollTop=0;
     }catch(e){if(modal.open)msg(e.message)}
   }
   $('prevReel').onclick=()=>{offset=Math.max(0,offset-48);load()};
   $('nextReel').onclick=()=>{offset+=48;load()};
   $('reelFilter').oninput=()=>{clearTimeout(delay);offset=0;delay=setTimeout(load,200)};
   $('reelAuto').onchange=e=>{
      if(e.target.checked){
        if(!auto(current))model.auto.push(current);
        model.lanes[current]=[];show()
      }else{manual(current);show()}
   };
   $('reelEmpty').onclick=()=>{manual(current);model.lanes[current]=[];show()};
   $('reelLevel').oninput=e=>{model.volume=Number(e.target.value);model.mute=model.volume===0;$('reelGain').textContent=model.volume+'%'};
   $('reelFiles').onclick=async()=>{
      if(waiting)return;waiting=true;$('reelFiles').disabled=true;
      try{
         if(!bridge?.authorizeFiles)throw Error('请在桌面版选择文件。');
         const result=await bridge.authorizeFiles.postMessage(null);
         if(!result||!modal.open)return;
         if(result.error)throw Error(result.error);
         const accepted=await api('/api/reel/files',{ids:result.ids||[result.id]});
         const touched=new Set();
         let added=0;
         for(const item of accepted.items){
           const k=current==='covers'&&item.kind==='image'?'covers':item.kind;
           if(!types.includes(k))continue;
           if(auto(k))manual(k)
           if(!touched.has(k))model.lanes[k]=[];
           if(model.lanes[k].some(x=>x.id===item.id))continue;
           if(model.lanes[k].length>=limits[k])continue;
           if(k==='image'||k==='covers'){
             const o=k==='image'?'covers':'image';
             model.lanes[o]=model.lanes[o].filter(x=>x.id!==item.id)
           }
           model.lanes[k].push(item);touched.add(k);added++;
         }
         if(touched.size&&!touched.has(current))current=[...touched][0];
         offset=0;$('reelFilter').value='';show();await load();
         msg(added?label('已加入 '+added+' 项，点保存展示生效。',added+' added. Save to apply.'):label('没有新增可展示的文件。','No new items to show.'));
      }catch(e){if(modal.open)msg(e.message)}
      finally{waiting=false;if(modal.open)$('reelFiles').disabled=false}
   };
   const close=()=>{if(!waiting)modal.close()};
   $('leaveReel').onclick=$('cancelReel').onclick=close;
   modal.oncancel=e=>{if(waiting)e.preventDefault()};
   modal.onclose=()=>{clearTimeout(delay);turn++;modal.remove();refresh(true).catch(report)};
   $('saveReel').onclick=async()=>{
      if(waiting)return;waiting=true;$('saveReel').disabled=true;
      try{await persist(model);modal.close();report(label('已保存首页展示','Showcase saved'))}
      catch(e){msg(e.message)}
      finally{waiting=false;if(modal.open)$('saveReel').disabled=false}
   };
   show();load()
 }
 return {init,reload,stop};
})();

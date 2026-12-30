(bridge)=>{
  'use strict';
  // Only the isolated player world sees bridge. No page message or global callback exposes it.
  let mode='off',host=null,output=null,clock=0,last='',sequence=0,inFlight=false,pending=null;
  const cache=new Map();
  const visible=el=>el&&el.isConnected&&el.getClientRects().length&&!el.hidden;
  function hide(){host?.remove();host=output=null}
  function render(line){
    if(!line||mode==='off')return hide();
    const base=document.fullscreenElement||document.body;
    if(!base)return;
    if(!host){
      host=document.createElement('div');
      host.setAttribute('aria-hidden','true');
      Object.assign(host.style,{position:'fixed',zIndex:'2147483647',inset:'auto 3% 8% 3%',display:'flex',justifyContent:'center',pointerEvents:'none',textAlign:'center'});
      output=document.createElement('div');
      Object.assign(output.style,{background:'rgba(0,0,0,.82)',color:'white',maxWidth:'85%',borderRadius:'8px',padding:'6px 14px',font:'500 clamp(15px,1.7vw,28px)/1.45 -apple-system,Segoe UI,sans-serif',whiteSpace:'pre-line',overflowWrap:'anywhere',textShadow:'0 1px 2px black'});
      host.attachShadow({mode:'closed'}).append(output);
    }
    if(host.parentElement!==base)base.append(host);
    output.textContent=line;
  }
  function caption(video){
    for(const track of Array.from(video.textTracks||[])){
      if(!['subtitles','captions'].includes(track.kind)||track.mode==='disabled')continue;
      const texts=Array.from(track.activeCues||[]).map(c=>c.getCueAsHTML?.().textContent||c.text||'').join(' ').trim();
      if(texts)return texts;
    }
    for(const selector of ['.ytp-caption-window-container .ytp-caption-segment','.bpx-player-subtitle-panel-text','.bilibili-player-video-subtitle-panel-text','.vjs-text-track-display .vjs-text-track-cue','.dplayer-subtitle p','.plyr__captions .plyr__caption','.shaka-text-container span']){
       const text=[...document.querySelectorAll(selector)].filter(visible).map(el=>el.textContent.trim()).join(' ').trim();
       if(text)return text;
    }
    return '';
  }
  async function translate(){
    if(!pending||inFlight||mode==='off')return;
    const {n,line,target}=pending;pending=null;inFlight=true;
    const key=target+'\n'+line;
    try{
      let text=cache.get(key);
      if(!text){
        const data=await bridge(line,target);
        text=typeof data==='string'?data:data?.text;
        if(!text)throw Error('翻译不可用');
        cache.set(key,text);if(cache.size>160)cache.delete(cache.keys().next().value)
      }
      if(n===sequence&&mode!=='off')render(mode==='dual'&&text!==line?line+'\n'+text:text)
    }catch{if(n===sequence&&mode!=='off')render(line+'\n'+'当前字幕暂时无法翻译')}
    finally{inFlight=false;if(pending)translate()}
  }
  function scan(){
    if(document.hidden||mode==='off'){hide();last='';return}
    const video=Array.from(document.querySelectorAll('video')).filter(v=>visible(v)&&!v.ended)
      .sort((a,b)=>Number(a.paused)-Number(b.paused)||b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
    const line=(video?caption(video):'').replace(/\s+/g,' ').trim().slice(0,1300);
    if(last===line)return;
    last=line;sequence++;pending=null;
    if(!line){hide();return}
    const target=mode==='dual'?(/[\u3400-\u9fff]/.test(line)?'en':'zh'):mode;
    render(line);pending={n:sequence,line,target};translate();
  }
  globalThis.studioCaptionMode=value=>{
    mode=['zh','en','dual'].includes(value)?value:'off';sequence++;last='';pending=null;
    clearInterval(clock);hide();
    if(mode!=='off'){scan();clock=setInterval(scan,190)}
  };
  window.addEventListener('pagehide',()=>globalThis.studioCaptionMode('off'));
}

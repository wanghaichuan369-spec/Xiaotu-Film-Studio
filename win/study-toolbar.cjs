'use strict';
const {ipcRenderer}=require('electron');
if(process.isMainFrame){
  window.addEventListener('DOMContentLoaded',()=>{
    const mode=document.getElementById('mode');
    const buttons=Array.from(document.querySelectorAll('[data-study]'));
    const labels={back:'Back',forward:'Forward',browser:'Open in browser',close:'Back to learning',refresh:'Refresh'};
    const titles=buttons.map(b=>b.textContent),options=[...mode.options].map(o=>o.textContent);
    mode.addEventListener('change',()=>ipcRenderer.send('study:control','mode',mode.value));
    for(const b of buttons)b.addEventListener('click',()=>ipcRenderer.send('study:control',b.dataset.study));
    ipcRenderer.on('study:status',(_ev,s)=>{
      const en=s.language==='en';
      document.documentElement.lang=en?'en':'zh-CN';
      mode.title=en?'Enable CC to translate available captions':'只翻译当前网页可读取的字幕，需先打开网站字幕';
      mode.setAttribute('aria-label',en?'Caption language':'字幕翻译');
      [...mode.options].forEach((o,i)=>o.textContent=en?['Original','Chinese','English','Bilingual'][i]:options[i]);
      buttons.forEach((b,i)=>b.textContent=en?labels[b.dataset.study]:titles[i]);
      document.querySelector('#site b').textContent=s.title;
      document.querySelector('#site small').textContent=s.status;
      document.getElementById('notice').textContent=s.notice;
      mode.value=s.mode;
      for(const b of buttons){
        if(b.dataset.study==='back')b.disabled=!s.back;
        if(b.dataset.study==='forward')b.disabled=!s.forward;
        if(b.dataset.study==='refresh'&&s.failure)b.textContent=en?'Retry':'重试';
      }
    });
  });
}

'use strict';
const {ipcRenderer} = require('electron');
if (process.isMainFrame) {
  window.addEventListener('DOMContentLoaded',()=>{
    const buttons = [...document.querySelectorAll('button[data-room]')];
    const canvasBar=document.getElementById('canvasBar');
    const tools=[...canvasBar.querySelectorAll('button[data-canvas]')];
    const selector=document.getElementById('language');
    const en={Sound:'Sound',Study:'Study',Board:'Storyboards',Canvas:'Canvas',Film:'Film Analysis',Library:'Local Media',
      Atelier:'Atelier',Interactive:'Interactive',home:'Back to home',local:'Local canvas',libtv:'LibTV',neowow:'NeoWoW',jimeng:'Jimeng',
      tapnow:'TapNow',higgsfield:'Higgsfield',workrally:'WorkRally',moke:'MOKE AIGC',
      back:'Back',refresh:'Refresh',browser:'Open in browser'};
    const original=new Map([...buttons,...tools].map(el=>[el,[el.textContent,el.title]]));
    let language='';
    function localize(lang){
      if(language===lang)return;
      language=lang;
      const english=lang==='en';
      selector.value=lang;
      document.documentElement.lang=english?'en':'zh-CN';
      for(const [el,[label,title]] of original){
        const id=el.dataset.room||el.dataset.canvas;
        el.textContent=english?en[id]:label;
        if(title)el.title=english?(id==='back'?'Back, or return to local canvas':en[id]+(title.match(/\s+Ctrl\+\d/)?.[0]||'')):title;
        if(id==='home')el.setAttribute('aria-label',english?en[id]:'返回工作台');
      }
      document.querySelector('#retry').textContent=english?'Reload':'重新载入';
    }
    selector.addEventListener('change',()=>ipcRenderer.send('studio:language',selector.value));
    for(const control of tools)control.addEventListener('click',()=>{
      ipcRenderer.send('studio:canvas',control.dataset.canvas);
    });
    for (const button of buttons) button.addEventListener('click',()=>{
      ipcRenderer.send('studio:switch',button.dataset.room);
    });
    document.querySelector('#retry').addEventListener('click',()=>ipcRenderer.send('studio:switch','retry'));
    ipcRenderer.on('studio:state',(_event,state)=>{
      localize(state.language||'zh');
      canvasBar.hidden=state.room!=='Canvas';
      canvasBar.querySelector('.trail').hidden=!state.site||state.site==='local';
      for(const control of tools){
        control.disabled=state.busy;
        if(['local','libtv','neowow','jimeng','tapnow','higgsfield','workrally','moke'].includes(control.dataset.canvas)){
          const selected=state.site===control.dataset.canvas;
          control.setAttribute('aria-pressed',String(selected));
          if(selected&&!canvasBar.hidden)control.scrollIntoView?.({block:'nearest',inline:'nearest'});
        }
      }
      buttons.forEach(b=>{
        b.setAttribute('aria-pressed',String(state.room===b.dataset.room));
        b.disabled=state.busy;
      });
      document.querySelector('#status').textContent=state.message || '';
      document.querySelector('#retry').hidden=!state.error;
    });
  });
}

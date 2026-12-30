'use strict';
// Sandboxed isolated world only. No contextBridge exports or renderer-controlled URLs.
const {ipcRenderer}=require('electron');
if(process.isMainFrame&&location.protocol==='https:'){
  let started=false;
  const boot=/*STUDY_OVERLAY*/null;
  const translate=async(text,target)=>{
    if(typeof text!=='string'||!['zh','en'].includes(target))throw Error('无效的字幕。');
    const r=await ipcRenderer.invoke('study:translate',text,target);
    if(!r||typeof r.text!=='string')throw Error(r?.error||'当前字幕不可用。');
    return r.text;
  };
  ipcRenderer.on('study:mode',(_event,value)=>{
    if(!['off','zh','en','dual'].includes(value))return;
    if(!started&&value!=='off'){
      boot(translate);
      started=true;
    }
    if(started)globalThis.studioCaptionMode?.(value);
  });
  window.addEventListener('pagehide',()=>globalThis.studioCaptionMode?.('off'));
  window.addEventListener('drop',e=>{if(e.dataTransfer?.files?.length)e.preventDefault();},true);
  window.addEventListener('click',e=>{if(e.target?.matches?.('input[type=file]'))e.preventDefault();},true);
}

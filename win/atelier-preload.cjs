'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const origin=process.argv.find(item=>item.startsWith('--studio-origin='))?.split('=').slice(1).join('=');

if(process.isMainFrame&&location.origin===origin&&location.pathname==='/'){
  contextBridge.exposeInMainWorld('studioFolders',{choose:()=>ipcRenderer.invoke('studio:native','canvasFolder')});
  const interaction=event=>{
    if(!event.isTrusted||event.repeat||event.isComposing)return;
    ipcRenderer.send('atelier:interaction');
  };
  window.addEventListener('pointerdown',interaction,true);
  window.addEventListener('keydown',interaction,true);
  contextBridge.exposeInMainWorld('atelierDialogs',{
    prompt:(message,value)=>ipcRenderer.sendSync('atelier:prompt',String(message??'').slice(0,2048),String(value??'').slice(0,65536)),
    confirm:message=>ipcRenderer.sendSync('atelier:confirm',String(message??'').slice(0,4096))
  });
  contextBridge.executeInMainWorld({func:()=>{
    window.prompt=(message='',value='')=>window.atelierDialogs.prompt(String(message),String(value));
    window.confirm=(message='')=>window.atelierDialogs.confirm(String(message));
  }});
}

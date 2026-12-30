'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const option = name => process.argv.find(x => x.startsWith('--'+name+'='))?.split('=').slice(1).join('=');
const room = option('studio-room');
const channel = (action, data) => ipcRenderer.invoke('studio:native', action, data);
if (process.isMainFrame && location.origin === option('studio-origin')) {
  const handlers = {openLibrary:{postMessage:() => channel('openLibrary')}};
  if (room==='Library') {
    if(location.pathname==='/'&&/^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin)){
      const initial=option('studio-language')==='en'?'en':'zh';
      // The home page can read the saved language before its deferred scripts run.
      // This property remains writable for the subsequent studio-language event.
      contextBridge.executeInMainWorld({func:value=>{window.__studioLang=value},args:[initial]});
      handlers.studioLanguage={postMessage:value=>
        value==='en'||value==='zh'?channel('studioLanguage',value):Promise.resolve(null)};
    }
    handlers.authorizeFolder = {postMessage:() => channel('authorizeFolder')};
    handlers.authorizeFiles = {postMessage:() => channel('authorizeFiles')};
    handlers.openModule = {postMessage:key => channel('openModule',key)};
  }
  if (room==='Study') handlers.studyPractice = {postMessage:path => channel('handoff', path)};
  if(room==='Study'&&location.pathname==='/'){
    contextBridge.exposeInMainWorld('studyWeb',{open:request=>channel('studyWeb',{url:request?.url,mode:request?.mode??'off'})});
  }
  if (room==='Film') handlers.filmBridge = {postMessage:message => channel('film', message)};
  if (room==='Board') handlers.external = {postMessage:href => channel('external', href)};
  if (room==='Canvas') {
    if(location.pathname==='/')contextBridge.exposeInMainWorld('studioFolders',{choose:()=>channel('canvasFolder')});
    handlers.storyboardProject = {postMessage:name => channel('handoff', name)};
    handlers.officialCanvas = {postMessage:url => channel('official', url)};
  }
  if (room==='Sound') {
    const stemFolder=()=>channel('stemFolder');
    handlers.stemFolder={postMessage:stemFolder};
    contextBridge.exposeInMainWorld('soundRevisionDrafts',ipcRenderer.sendSync('studio:drafts'));
    contextBridge.exposeInMainWorld('soundDesk', {chooseFolder:()=>channel('openLibrary'),stemFolder});
    for (const kind of ['pointerdown','dragstart']) document.addEventListener(kind,event => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const data = event.target.closest('[data-native-drag]')?.dataset;
      const id = Number(data?.assetId || data?.nativeId);
      if (!Number.isSafeInteger(id) || !id || event.button > 0) return;
      if (kind==='dragstart') event.preventDefault();
      ipcRenderer.send('studio:drag',kind,id);
    }, true);
    ipcRenderer.on('studio:drag-error',()=>{
      const status = document.getElementById('toast');
      if (!status) return;
      status.textContent='文件不可用，请检查授权和素材位置。';
      status.hidden=false;
      setTimeout(()=>{if(status.textContent.startsWith('文件不可用'))status.hidden=true;},3000);
    });
  }
  contextBridge.exposeInMainWorld('webkit', { messageHandlers:handlers });
}

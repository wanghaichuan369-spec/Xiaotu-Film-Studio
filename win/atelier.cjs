'use strict';

const {BrowserWindow,dialog:systemDialog,ipcMain,shell}=require('electron');
const nativeStrings=require('./native-strings.cjs');
const dialog=nativeStrings.wrapped(systemDialog);
const path=require('node:path');
const {isIP}=require('node:net');
const {pathToFileURL}=require('node:url');

function remoteAddress(value){
  try{
    const url=new URL(value);
    const host=url.hostname.replace(/\.$/,'').toLowerCase();
    if(url.protocol!=='https:'||url.username||url.password||!host.includes('.')||
       isIP(host)||/(?:^|\.)(?:localhost|local|internal|localdomain|lan)$/.test(host))return null;
    return url;
  }catch{return null;}
}

// One consent decision per HTTPS origin in this canvas session. Reject on first load,
// when no user event has occurred, and never grant permission for scripts or remote frames.
async function allowRequest(current,details,owner){
  const uri=remoteAddress(details.url);
  const contents=current.view?.webContents;
  if(!uri||current.stopped||!current.loaded||!current.lastInteraction||!contents||
     (details.webContentsId!==undefined&&details.webContentsId!==contents.id)||
     (details.frame&&details.frame!==contents.mainFrame)||
     !['xhr','image','media'].includes(details.resourceType))return false;
  const {origin}=uri;
  const decisions=current.remoteDecisions;
  if(!decisions.has(origin)){
    if(Date.now()-current.lastInteraction>30000 || current.picking)return false;
    current.picking=true;
    const approval=dialog.showMessageBox(owner,{
      type:'question',title:'洗小土影视工作台 · Atelier',message:'允许画布连接此服务？',
      detail:origin+'\n\n请求可能包含你选择的素材、提示词或接口凭据。只在本次打开 Atelier 期间允许这个地址。',
      buttons:['取消','允许连接'],defaultId:0,cancelId:0,noLink:true
    }).then(result=>{
      if(result.response!==1)decisions.delete(origin);
      return result.response===1;
    }).catch(()=>{decisions.delete(origin);return false;}).finally(()=>{current.picking=false;});
    decisions.set(origin,approval);
  }
  return (await decisions.get(origin))&&!current.stopped;
}

function openLink(current,href){
  const url=remoteAddress(href);
  if(!url||!current.lastInteraction||Date.now()-current.lastInteraction>1800||current.openedLink)return;
  current.openedLink=true;
  shell.openExternal(url.href).catch(()=>{});
}

function registerDialogs(context,preferences){
  ipcMain.on('atelier:interaction',event=>{
    const current=context(event)?.current;
    if(!current)return;
    current.lastInteraction=Date.now();
    current.openedLink=false;
  });
  ipcMain.on('atelier:confirm',(event,text)=>{
    const owner=context(event);
    if(!owner||owner.current.picking||typeof text!=='string'){event.returnValue=false;return;}
    event.returnValue=dialog.showMessageBoxSync(owner.main,{
      title:'洗小土影视工作台 · Atelier',type:'question',message:text.slice(0,4096),
      buttons:['取消','确定'],defaultId:0,cancelId:0,noLink:true
    })===1;
  });
  ipcMain.on('atelier:prompt',(event,message,initial)=>{
    const owner=context(event);
    if(!owner||owner.current.picking||typeof message!=='string'||typeof initial!=='string'){
      event.returnValue=null;
      return;
    }
    const {current,main}=owner;
    const page=path.join(__dirname,'prompt.html');
    const input=new BrowserWindow({
      title:nativeStrings.text('洗小土影视工作台 · Atelier'),parent:main,modal:true,show:false,resizable:false,useContentSize:true,
      width:520,height:246,autoHideMenuBar:true,backgroundColor:'#191919',
      webPreferences:{...preferences,preload:path.join(__dirname,'prompt.cjs')}
    });
    current.picking=true;
    current.prompt=input;
    let finished=false;
    function finish(answer=null){
      if(finished)return;
      finished=true;
      ipcMain.removeListener('atelier:answer',receive);
      current.picking=false;
      current.prompt=null;
      event.returnValue=answer;
      if(!input.isDestroyed())input.destroy();
    }
    function receive(reply,value){
      if(reply.sender!==input.webContents||reply.senderFrame!==input.webContents.mainFrame||
        reply.senderFrame.url!==pathToFileURL(page).href)return;
      finish(typeof value==='string'?value.slice(0,65536):null);
    }
    input.on('closed',()=>finish());
    input.webContents.once('render-process-gone',()=>finish());
    input.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    input.webContents.on('will-navigate',event=>event.preventDefault());
    ipcMain.on('atelier:answer',receive);
    input.loadFile(page).then(()=>{
      if(finished)return;
      input.show();
      input.webContents.send('atelier:input',message.slice(0,2048),initial.slice(0,65536),nativeStrings.isEnglish());
    }).catch(()=>finish());
  });
}

module.exports={registerDialogs,allowRequest,openLink};

'use strict';
const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {BrowserWindow,WebContentsView,ipcMain,screen,session,shell}=require('electron');
const {remote,networkRules}=require('./cloud.cjs');
const modes=new Set(['off','zh','en','dual']);
const toolbar=path.join(__dirname,'study-browser.html');
const installed=path.join(__dirname,'../../modules/Study/ui/sites.json');

function initial(request,sites=installed){
  if(!request||typeof request.url!=='string'||!modes.has(request.mode))return null;
  const item=JSON.parse(fs.readFileSync(sites,'utf8')).find(s=>s.url===request.url);
  if(!item||!remote(item.url))return null;
  return {url:item.url,title:String(item.title),mode:request.mode};
}
async function open(current,owner,request,{preferences,secureSession,language}){
  const start=initial(request);
  if(!start)return {error:'请通过学习页面选择已收录的 HTTPS 站点。'};
  current.closeStudy?.();
  const available=screen.getPrimaryDisplay().workAreaSize;
  const win=new BrowserWindow({
    title:'学习 · 洗小土影视工作台',parent:owner,icon:path.join(__dirname,'studio.png'),show:false,
    width:Math.min(1370,available.width),height:Math.min(890,available.height),
    minWidth:720,minHeight:500,backgroundColor:'#111216',
    webPreferences:{...preferences,preload:path.join(__dirname,'study-toolbar.cjs')}
  });
  const local=win.webContents;
  const partition=session.fromPartition('persist:xx-studio-learning');
  secureSession(partition);
  let closing=false,mode=start.mode,href=start.url,failed=false,loaded=false,pending;
  const alive=()=>!closing&&!current.stopped&&!win.isDestroyed();
  const publicHost=networkRules(partition,alive);
  const view=new WebContentsView({webPreferences:{...preferences,session:partition,
    navigateOnDragDrop:false,disableDialogs:true,preload:path.join(__dirname,'study-preload.cjs')}});
  const page=view.webContents,history=page.navigationHistory;
  view.setVisible(false);
  win.contentView.addChildView(view);
  function size(){
    if(!alive())return;
    const [width,height]=win.getContentSize();
    view.setBounds({x:0,y:64,width,height:Math.max(1,height-64)});
  }
  function report(){
    if(!alive())return;
    const host=remote(href)?.hostname||'';
    const english=language==='en';
    const status=english?(mode==='off'?'Original':'Local translation · Turn on CC for this video'):
      (mode==='off'?'原文字幕':'本机翻译 · 请开启网页 CC 字幕');
    local.send('study:status',{title:host,status,mode,language,failure:failed,
      back:history.canGoBack(),forward:history.canGoForward(),
      notice:english?(failed?'Could not load this page. Retry or open it in your browser.':'Loading…'):
        (failed?'暂时无法打开该学习页面。可点「重试」或「在浏览器打开」。':'正在连接学习网站…')});
  }
  function valid(event,contents){return alive()&&!contents.isDestroyed()&&
    event.sender===contents&&event.senderFrame===contents.mainFrame;}
  function sendMode(){
    if(alive()&&loaded&&!page.isDestroyed()&&remote(page.getURL()))page.send('study:mode',mode);
    report();
  }
  function hidePage(failure=false){
    pending?.abort();pending=null;loaded=false;failed=failure;
    view.setVisible(false);
    report();
  }
  function show(){
    if(!alive()||page.isDestroyed()||!remote(page.getURL()))return;
    const first=!loaded;
    href=page.getURL();failed=false;loaded=true;
    view.setVisible(true);
    if(first)sendMode();else report();
  }
  function load(value){
    if(!alive()||!remote(value))return;
    href=value;hidePage();
    page.loadURL(value).catch(e=>{if(alive()&&e.code!=='ERR_ABORTED'&&e.errno!==-3)hidePage(true)});
  }
  function control(e,action,value){
    if(!valid(e,local)||e.senderFrame.url!==pathToFileURL(toolbar).href)return;
    if(action==='mode'&&modes.has(value)){
      if(value!==mode){pending?.abort();pending=null;mode=value;sendMode();}
    }else if(action==='refresh'){
      if(!loaded||failed)load(href);
      else page.reload();
    }else if(action==='back'&&history.canGoBack())history.goBack();
    else if(action==='forward'&&history.canGoForward())history.goForward();
    else if(action==='browser'){
      const safe=remote(href);
      if(safe)publicHost(safe.hostname).then(ok=>{
        if(ok&&alive())return shell.openExternal(safe.href);
      }).catch(()=>{});
    }else if(action==='close')close();
  }
  async function translate(e,text,target){
    if(!valid(e,page)||!loaded||!remote(e.senderFrame.url)||!remote(page.getURL())||
      mode==='off'||!['en','zh'].includes(target)||(mode!=='dual'&&mode!==target)||
      typeof text!=='string'||!text.trim()||text.length>1600||pending)return {error:'当前字幕暂不可用。'};
    const request=new AbortController();
    pending=request;
    const timer=setTimeout(()=>request.abort(),45000);
    try{
      const response=await fetch(current.origin+'/api/subtitles/translate',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json','X-Studio-Captions':current.captionGrant},
        body:JSON.stringify({text,target}),signal:request.signal});
      const result=await response.json();
      if(valid(e,page)&&pending===request&&response.ok&&typeof result.text==='string')return {text:result.text};
    }catch{}finally{
      clearTimeout(timer);if(pending===request)pending=null;
    }
    return {error:'本机字幕翻译暂不可用。'};
  }
  const deny=e=>e.preventDefault();
  function cleanup(){
    if(closing)return;
    closing=true;
    current.closeStudy=null;
    current.changeStudyLanguage=null;
    pending?.abort();
    ipcMain.removeListener('study:control',control);
    ipcMain.removeHandler('study:translate');
    partition.removeListener('will-download',deny);
    partition.webRequest.onBeforeRequest((_r,cb)=>cb({cancel:true}));
    if(!page.isDestroyed())page.close({waitForBeforeUnload:false});
    partition.flushStorageData();
    partition.cookies.flushStore().catch(()=>{});
  }
  function close(){
    cleanup();
    if(!win.isDestroyed())win.destroy();
  }
  current.closeStudy=close;
  current.changeStudyLanguage=value=>{language=value;report();};
  win.on('resize',size);win.on('close',cleanup);win.on('closed',cleanup);
  size();
  local.setWindowOpenHandler(()=>({action:'deny'}));
  local.on('will-navigate',deny);
  local.on('page-title-updated',deny);
  partition.on('will-download',deny);
  ipcMain.on('study:control',control);
  ipcMain.handle('study:translate',translate);
  page.setWindowOpenHandler(({url})=>{
    if(remote(url))setImmediate(()=>load(url));
    return {action:'deny'};
  });
  page.on('will-navigate',(e,url)=>{if(!remote(url))e.preventDefault()});
  page.on('will-redirect',(e,url,_inPlace,top)=>{if(top&&!remote(url))e.preventDefault()});
  page.on('did-start-navigation',(_e,_url,inPage,top)=>{if(top&&!inPage&&alive())hidePage()});
  page.on('dom-ready',show);page.on('did-finish-load',show);
  page.on('did-navigate-in-page',(_e,_url,top)=>{if(top)show()});
  page.on('did-fail-load',(_e,code,_message,_url,top)=>{if(top&&code!==-3&&alive())hidePage(true)});
  page.on('render-process-gone',()=>{if(alive())hidePage(true)});
  try{
    await win.loadFile(toolbar);
    if(!alive())return null;
    win.show();load(href);
    return {ok:true};
  }catch(e){close();throw e;}
}
module.exports={open,initial};

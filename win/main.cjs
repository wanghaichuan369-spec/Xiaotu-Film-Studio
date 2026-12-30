'use strict';
const {app,BrowserWindow,WebContentsView,ipcMain,Menu,dialog:systemDialog,shell,session,screen,nativeImage,clipboard}=require('electron');
const nativeStrings=require('./native-strings.cjs');
const dialog=nativeStrings.wrapped(systemDialog);
const {spawn}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
const path=require('node:path');
const {startRenderer}=require('./render.cjs');
const atelier=require('./atelier.cjs');
const cloud=require('./cloud.cjs');
const learning=require('./study-browser.cjs');
const ambientRooms=new Set(['Sound','Study','Board','Film']);

const brand='洗小土影视工作台';
const root=path.resolve(__dirname,'../..');
const runtime=path.join(root,'runtime','python.exe');
const tools=path.join(root,'tools');
const common=path.join(root,'common');
const profile=path.join(process.env.LOCALAPPDATA || app.getPath('appData'),'XiXiaoTuStudio','Profile');
const dataRoot=path.join(path.dirname(profile),'Studio');
const labels={Sound:'音效',Study:'学习',Board:'分镜',Canvas:'画布',Film:'拉片',Library:'本地素材',Atelier:'Atelier',Interactive:'互动影游'};
const shortcuts=Object.keys(labels);
const token=()=>randomBytes(32).toString('hex');
const toolbar=path.join(__dirname,'index.html');
const draftsFile=path.join(dataRoot,'Sound','workspace-revision-drafts.json');
const toolbarHeight=52;
const canvasToolbarHeight=46;
app.setName(brand);
app.setAppUserModelId('cn.xixiaotu.filmstudio.share');
fs.mkdirSync(profile,{recursive:true});
const languagePath=path.join(profile,'interface-language.json');
let language='zh';
try{if(JSON.parse(fs.readFileSync(languagePath,'utf8')).language==='en')language='en';}catch{}
nativeStrings.set(language);
const tr=(zh,en)=>language==='en'?en:zh;
const englishModules={Sound:'Sound',Study:'Study',Board:'Storyboards',Canvas:'Canvas',Film:'Film Analysis',Library:'Local Media',Atelier:'Atelier',Interactive:'Interactive'};
const moduleName=room=>tr(labels[room],englishModules[room]);
app.setPath('userData',profile);
app.commandLine.appendSwitch('lang','zh-CN');
app.commandLine.appendSwitch('disable-background-networking');
let main,active,changing=false,closing=false,waitingToClose=false;
let shellReady=false,pendingLaunch=null;
let lastRoom='Library';
const dragFiles=new Map();
const basePreferences={contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,
  spellcheck:false,devTools:false,webviewTag:false,webgl:true,allowRunningInsecureContent:false};

function isModule(id) {
  return typeof id==='string' && Object.hasOwn(labels,id);
}
function setBar(room,message='',error=false) {
  const site=room==='Canvas'?(active?.site||'local'):'';
  if(main&&!main.isDestroyed())main.webContents.send('studio:state',{
    room,site,language,busy:changing,message:nativeStrings.text(message||active?.notice||''),error:error||!!active?.failed
  });
}
function info(message) {
  if(!main||main.isDestroyed())return;
  return dialog.showMessageBox(main,{type:'info',message,buttons:['知道了']});
}
async function confirmDiscard(details) {
  const answer=await dialog.showMessageBox(main,{type:'warning',message:'离开会中止操作或放弃未保存的内容。',
    detail:details,buttons:['留在当前模块','放弃并离开'],defaultId:0,cancelId:0});
  return answer.response===1;
}
function localPage(current,href) {
  try {const u=new URL(href);return u.protocol==='http:' && u.origin===current.origin && !u.username && !u.password;}
  catch{return false;}
}
function trusted(event,current=active) {
  return !!(current && !current.site && !current.stopped && current.view && !current.view.webContents.isDestroyed()
    && current.view.webContents===event.sender && event.senderFrame===event.sender.mainFrame
    && localPage(current,event.senderFrame.url) && new URL(event.senderFrame.url).pathname==='/');
}
atelier.registerDialogs(event=>{
  if(!trusted(event)||active.room!=='Atelier'||closing)return null;
  return {main,current:active};
},basePreferences);
function sendShortcut(contents) {
  contents.on('before-input-event',(event,key)=>{
    if(!key.control||key.alt||key.shift||key.type!=='keyDown'||key.isAutoRepeat)return;
    const room=shortcuts[Number(key.key)-1];
    if(room){event.preventDefault();switchRoom(room);}
    if(key.key.toLowerCase()==='o'){event.preventDefault();chooseProject();}
  });
}
function secureSession(partition) {
  partition.setPermissionRequestHandler((_wc,_type,callback)=>callback(false));
  partition.setPermissionCheckHandler(()=>false);
  partition.setDevicePermissionHandler(()=>false);
}
function startService(current) {
  return new Promise((resolve,reject)=>{
    const id=current.room;
    const folder=path.join(root,'modules',id);
    const args=id==='Sound'?['--state',current.data,'--parent-pid',String(process.pid)]:['--data',current.data,'--parent',String(process.pid)];
    const env={...process.env,STUDIO_DATA_ROOT:dataRoot,STUDIO_COMMON:common,
      STUDIO_TOOLS:tools,STUDIO_GRANT_KEY:current.grant,STUDIO_FFMPEG:path.join(tools,'ffmpeg.exe'),
      STUDIO_FFPROBE:path.join(tools,'ffprobe.exe'),PATH:tools+';'+process.env.PATH,...current.render?.env};
    if(id!=='Library')delete env.STUDIO_GRANT_KEY;
    if(id==='Study'){
      current.captionGrant=token();
      env.STUDIO_CAPTION_KEY=current.captionGrant;
    }else delete env.STUDIO_CAPTION_KEY;
    if(id==='Canvas'||id==='Atelier'){
      current.folderGrant=token();
      env.STUDIO_CANVAS_FOLDER=current.folderGrant;
    }else delete env.STUDIO_CANVAS_FOLDER;
    if(id==='Sound'){
      current.stemGrant=token();
      env.STUDIO_STEM_GRANT=current.stemGrant;
    }else delete env.STUDIO_STEM_GRANT;
    const child=spawn(runtime,['-I','-B','-u','-X','utf8',path.join(tools,'launch.py'),id,...args],
      {cwd:folder,windowsHide:true,env,stdio:['pipe','pipe','pipe']});
    current.child=child;
    child.stdin.on('error',()=>{});
    let settled=false,warning='';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',s=>{warning=(warning+s).slice(-900);});
    const timer=setTimeout(()=>{
      reject(Error('打开模块超时，请检查磁盘空间和程序文件。'));
      child.kill();
    },75000);
    const lines=createInterface({input:child.stdout});
    lines.on('line',value=>{
      if(settled) return;
      try {
        const u=new URL(value.trim());
        if (u.protocol!=='http:' || u.hostname!=='127.0.0.1'||!u.port||u.username||u.password
          ||u.pathname!=='/launch'||!(u.searchParams.get('k')||u.searchParams.get('key')))return;
        settled=true;clearTimeout(timer);current.origin=u.origin;resolve(u.href);
      } catch{}
    });
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('exit',()=>{
      clearTimeout(timer);
      if(current.stopped)return;
      const reason='本地'+labels[id]+'服务已退出。'+(warning.trim()?'\n'+warning.trim().slice(-270):'');
      if(!settled)reject(Error(reason));
      else if (active===current) failRoom(current,reason);
    });
  });
}
async function stop(current) {
  if(!current||current.stopped)return;
  current.stopped=true;
  current.closeStudy?.();
  if(active===current)active=null;
  current.render?.close();
  current.prompt?.destroy();
  dragFiles.clear();
  const child=current.child;
  if(current.view){
    if(main&&!main.isDestroyed())main.contentView.removeChildView(current.view);
    const wc=current.view.webContents;
    if(wc&&!wc.isDestroyed())wc.close({waitForBeforeUnload:false});
    if(current.site)current.detachOnline?.();
    else if(current.room==='Interactive')current.detachInteractive?.();
    else{
      current.session.removeAllListeners('will-download');
      current.session.webRequest.onBeforeRequest(null);
      current.session.closeAllConnections().catch(()=>{});
      current.session.clearStorageData().catch(()=>{});
    }
  }
  if(child&&child.exitCode===null&&child.signalCode===null){
    const closed=once(child,'exit').catch(()=>{});
    child.stdin.end();
    const timer=setTimeout(()=>child.kill(),1600);
    await closed;
    clearTimeout(timer);
  }
}
async function failRoom(current,message) {
  if(active!==current)return;
  await stop(current);
  if(!active)setBar(current.room,message,true);
}
async function canLeave(current) {
  if(!current?.loaded || current.stopped)return true;
  if(current.picking || current.downloads){
    await info('请先完成文件选择或下载。');
    return false;
  }
  if(current.site)return cloud.mayClose(current,main);
  const run=js=>current.view.webContents.executeJavaScript(js);
  try {
    let message;
    if(current.room==='Interactive'){
      const state=await run(`(async()=>{
        if(typeof window.yingzhiHostFlush!=='function')return 'unsaved';
        const saved=await window.yingzhiHostFlush(false);
        if(!saved)return 'unsaved';
        return document.querySelector('#modal')?.open?'draft':'saved';
      })()`);
      if(state!=='saved')return confirmDiscard(state==='draft'?
        tr('互动影游仍有编辑面板打开，请先提交修改。','An edit panel is still open. Apply your changes before leaving.'):
        tr('无法确认互动影游工程已保存。','The interactive project may not have been saved.'));
    }
    if(current.room==='Atelier'){
      const saved=await run("typeof window.workbenchFlush==='function'?window.workbenchFlush():true");
      if(saved!==true)message='Atelier 的修改尚未写入。请检查磁盘空间并重试。';
    }
    if(current.room==='Canvas')message=await run('window.canvasPrepareToLeave?.()');
    if(current.room==='Sound'){
      message=await run('typeof prepareSoundToLeave === "function" ? prepareSoundToLeave() : null');
      if(!message){
        const drafts=await run('typeof revisionDrafts === "undefined" ? [] : Array.from(revisionDrafts.entries())');
        const tmp=draftsFile+'.partial';
        await fs.promises.writeFile(tmp,JSON.stringify(drafts));
        await fs.promises.rename(tmp,draftsFile);
      }
    }
    if(current.room==='Board'){
      const state=await run('window.jingxuPrepareToLeave?.()');
      if(state==='busy')message='分镜正在处理文件，请在操作完成后再切换。';
      else if (state!=='saved')return confirmDiscard(state==='draft'?'剧本或工程名称尚未提交。':'分镜保存失败。');
    }
    if(current.room==='Study'||current.room==='Film'){
      const prefix=current.room==='Study'?'yingke':'film';
      const warnings=await run('window.'+prefix+'LeaveStatus?.()');
      if(warnings?.length&&!await confirmDiscard(warnings.join('\n')))return false;
      await run('window.'+prefix+'Flush?.()');
    }
    if(message){await info(String(message));return false;}
    return true;
  }catch(error){
    if(current.stopped)return true;
    if(current.room==='Atelier'){
      await info('Atelier 保存失败，已保留当前画布。\n'+error.message.slice(0,250));
      return false;
    }
    return confirmDiscard('无法确认最近一次保存。\n'+error.message.slice(0,250));
  }
}
function resizeView(){
  if (!active?.view||!main||main.isDestroyed())return;
  const [width,height]=main.getContentSize();
  const offset=toolbarHeight+(active.room==='Canvas'?canvasToolbarHeight:0);
  active.view.setBounds({x:0,y:offset,width,height:Math.max(1,height-offset)});
}
function openWeb(url,official=false){
  if(typeof url!=='string')return;
  try{
    const u=new URL(url);
    if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.hostname==='localhost'||u.hostname==='127.0.0.1')return;
    if(official && (u.protocol!=='https:'||u.port||!(u.hostname==='liblib.tv'||u.hostname.endsWith('.liblib.tv'))))return;
    return shell.openExternal(u.href);
  }catch{}
}
function readAppearance(){
  try{
    const raw=JSON.parse(fs.readFileSync(path.join(dataRoot,'Library','preferences.json'),'utf8'));
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
    const prefs=Object.hasOwn(raw,'appearance')?raw.appearance:raw;
    if(!prefs||typeof prefs!=='object'||Array.isArray(prefs))return null;
    const appearance={};
    for(const key of ['accent','background']){
      const value=prefs[key];
      if(typeof value==='string'&&value.length===7&&/^#[0-9a-f]{6}$/i.test(value))appearance[key]=value;
    }
    if(['on','off','system'].includes(prefs.motion))appearance.motion=prefs.motion;
    return Object.keys(appearance).length?appearance:null;
  }catch{return null;}
}
function attachAmbient(current,contents){
  // Only the module's own top document renders this effect. The home page loads its
  // copy through the local service. Canvas and online views have independent input.
  if(!ambientRooms.has(current.room))return;
  const script=fs.readFileSync(path.join(common,'ambient.js'),'utf8');
  contents.on('dom-ready',()=>{
    if(current!==active||current.stopped||contents.isDestroyed())return;
    const address=contents.mainFrame.url;
    if(!localPage(current,address)||!['/','/index.html'].includes(new URL(address).pathname))return;
    const appearance=readAppearance();
    const guard='if(window!==window.top||location.origin!=='+JSON.stringify(current.origin)+'||!["/","/index.html"].includes(location.pathname))return;';
    const opts=appearance?'window.__studioAppearance='+JSON.stringify(appearance)+';':'';
    contents.executeJavaScript('(()=>{'+guard+opts+'\n'+script+'\n})()').catch(()=>{
      if(!current.stopped)console.warn('未能加载鼠标动效。');
    });
  });
}
function localizeDocument(current,initial=false){
  if(!current||current!==active||current.stopped||current.site||!current.view)return;
  const wc=current.view.webContents;
  if(!wc||wc.isDestroyed())return;
  const address=wc.mainFrame.url;
  const single=current.room==='Interactive';
  if(single?address!==current.localURL:!localPage(current,address)||!['/','/index.html'].includes(new URL(address).pathname))return;
  try{
    const strings=JSON.parse(fs.readFileSync(path.join(common,'locale-en.json'),'utf8'));
    const setup=initial?fs.readFileSync(path.join(common,'locale.js'),'utf8'):'';
    const guard=single?'if(window!==window.top||location.href!=='+JSON.stringify(current.localURL)+')return;':
      'if(window!==window.top||location.origin!=='+JSON.stringify(current.origin)+'||!["/","/index.html"].includes(location.pathname))return;';
    const state='window.__studioLang='+JSON.stringify(language)+';window.__studioStrings=JSON.parse('+JSON.stringify(JSON.stringify(strings))+');';
    const event='window.dispatchEvent(new CustomEvent("studio-language",{detail:window.__studioLang}));';
    return wc.executeJavaScript('(()=>{'+guard+state+'\n'+setup+'\n;'+event+'})()').catch(()=>{});
  }catch{}
}
async function mountInteractive(current){
  const base=path.join(root,'modules','Interactive','ui');
  const document=path.join(base,'index.html');
  const url=current.localURL=pathToFileURL(document).href;
  const recovery=fs.readFileSync(path.join(base,'ExportRecovery.js'),'utf8');
  const sessionData=current.session=session.fromPartition('persist:xx-studio-interactive');
  secureSession(sessionData);
  sessionData.webRequest.onBeforeRequest((details,done)=>{
    const media=details.resourceType!=='subFrame'&&/^(blob:|data:)/.test(details.url);
    done({cancel:current.stopped||!(details.url===url||media)});
  });
  const view=current.view=new WebContentsView({webPreferences:{...basePreferences,session:sessionData,navigateOnDragDrop:false}});
  const wc=view.webContents;
  const download=(e,item,source)=>{
    if(current.stopped||source!==wc||wc.mainFrame.url!==url||!item.getURL().startsWith('blob:')){
      e.preventDefault();return;
    }
    current.downloads++;
    item.once('done',(_e,state)=>{
      current.downloads--;
      if(state==='interrupted'&&!current.stopped)info(tr('互动影游导出中断，请重新导出。','Export interrupted. Please try again.'));
    });
  };
  sessionData.on('will-download',download);
  current.detachInteractive=()=>{
    sessionData.removeListener('will-download',download);
    sessionData.flushStorageData();
    sessionData.webRequest.onBeforeRequest((_r,done)=>done({cancel:true}));
  };
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',(e,href)=>{if(href!==url)e.preventDefault()});
  wc.on('will-redirect',e=>e.preventDefault());
  wc.on('render-process-gone',()=>failRoom(current,tr('互动影游已停止，请重新载入。','Interactive stopped. Reload to continue.')));
  wc.on('dom-ready',()=>{
    if(current.stopped||current!==active||wc.mainFrame.url!==url)return;
    wc.executeJavaScript(recovery).catch(()=>{});
    localizeDocument(current,true);
  });
  main.contentView.addChildView(view);
  sendShortcut(wc);resizeView();
  await wc.loadFile(document);
  if(wc.mainFrame.url!==url)throw Error('互动影游的入口不正确。');
  current.loaded=true;wc.focus();
}
function mountView(current){
  const isAtelier=current.room==='Atelier';
  if(isAtelier)current.remoteDecisions=new Map();
  const partition=session.fromPartition('studio-'+token(),{cache:false});
  current.session=partition;
  secureSession(partition);
  partition.webRequest.onBeforeRequest((details,callback)=>{
    const url=details.url;
    const allowed=localPage(current,url)||url.startsWith('data:')||url.startsWith('blob:'+current.origin+'/');
    if(!allowed&&isAtelier){
      atelier.allowRequest(current,details,main).then(ok=>callback({cancel:!ok}),()=>callback({cancel:true}));
      return;
    }
    callback({cancel:!allowed});
  });
  partition.on('will-download',(event,item,contents)=>{
    if(!current.view || contents!==current.view.webContents || current.stopped){event.preventDefault();return;}
    current.downloads++;
    item.once('done',(_event,state)=>{
      current.downloads--;
      if(state==='interrupted'&&!current.stopped)info('下载中断，请重新导出。');
    });
  });
  const view=new WebContentsView({webPreferences:{...basePreferences,session:partition,
    preload:path.join(__dirname,isAtelier?'atelier-preload.cjs':'bridge.cjs'),
    additionalArguments:['--studio-room='+current.room,'--studio-origin='+current.origin,
      ...(current.room==='Library'?['--studio-language='+language]:[])]}});
  current.view=view;
  const wc=view.webContents;
  wc.on('dom-ready',()=>localizeDocument(current,true));
  attachAmbient(current,wc);
  wc.setWindowOpenHandler(({url})=>{
    if(isAtelier)atelier.openLink(current,url);
    if(current.room==='Board'||current.room==='Canvas')openWeb(url,current.room==='Canvas');
    return {action:'deny'};
  });
  wc.on('will-navigate',(event,href)=>{
    if(isAtelier){
      if(!localPage(current,href)||new URL(href).pathname!=='/'){
        event.preventDefault();
        atelier.openLink(current,href);
      }
      return;
    }
    if(!localPage(current,href) && !href.startsWith('blob:'+current.origin+'/'))event.preventDefault();
  });
  wc.on('will-redirect',(event,href)=>{if(!localPage(current,href))event.preventDefault();});
  wc.on('render-process-gone',()=>{if(!current.stopped)failRoom(current,'该模块的界面已退出，请重新载入。');});
  sendShortcut(wc);
  main.contentView.addChildView(view);
  resizeView();
}
async function switchRoom(id,project,site='',remoteURL=''){
  if(id==='retry')id=lastRoom;
  if(!isModule(id)||changing||closing||!main||main.isDestroyed())return;
  if(active?.room===id&&!project&&(active.site||'')===site)return;
  const targetURL=site?cloud.linkFor(site,remoteURL):null;
  if(site&&(id!=='Canvas'||!targetURL))return;
  changing=true;
  setBar(active?.room);
  let current,failure;
  try{
    if(!await canLeave(active))return;
    await stop(active);
    lastRoom=id;
    setBar(id,tr('正在打开','Opening ')+moduleName(id)+'…');
    current={room:id,site,targetURL,grant:token(),data:path.join(dataRoot,id),picking:false,downloads:0};
    active=current;
    if(site){
      cloud.mount(current,main,{preferences:basePreferences,secureSession,shortcut:sendShortcut,
        resize:resizeView,report:()=>{if(active===current)setBar(id);}});
      return;
    }
    if(id==='Interactive'){await mountInteractive(current);return;}
    await fs.promises.mkdir(current.data,{recursive:true});
    if(id==='Board')current.render=await startRenderer(current.data);
    const url=await startService(current);
    if(current.stopped)return;
    mountView(current);
    const contents=current.view.webContents;
    await contents.loadURL(url);
    current.loaded=true;
    contents.focus();
    if(project)await loadProject(current,project);
  }catch(error){
    if(current)await stop(current);
    failure=tr('无法打开','Unable to open ')+moduleName(id)+tr('。\n','.\n')+error.message.slice(-360);
  }finally{
    changing=false;
    if(active)setBar(active.room);
    else if(current)setBar(id,failure||'无法打开'+labels[id]+'。请检查磁盘空间或重新载入。',true);
    if(waitingToClose){waitingToClose=false;main?.close();}
    else if(pendingLaunch)setImmediate(resumeLaunch);
  }
}
async function closeStudio(event) {
  if(closing)return;
  event.preventDefault();
  if(changing){waitingToClose=true;return;}
  changing=true;
  if(!await canLeave(active)){changing=false;return;}
  closing=true;
  await stop(active);
  main.destroy();
}
function projectFor(args) {
  return args.find(value=>typeof value==='string'&&path.isAbsolute(value)&&/\.(jingxu|suncanvas)$/i.test(value));
}
function openProject(filename){
  return switchRoom(/\.suncanvas$/i.test(filename)?'Canvas':'Board',filename);
}
function resumeLaunch(){
  if(!pendingLaunch||!shellReady||changing||closing||!main||main.isDestroyed())return;
  const {file}=pendingLaunch;
  pendingLaunch=null;
  if(main.isMinimized())main.restore();
  main.show();main.focus();
  if(file)return openProject(file);
  if(active?.room!=='Library')return switchRoom('Library');
  const current=active;
  const wc=current.view?.webContents;
  if(!current.loaded||current.picking||!wc||wc.isDestroyed()||!localPage(current,wc.mainFrame.url))return;
  wc.executeJavaScript(`(()=>{
    if(window!==window.top||location.pathname!=='/')return;
    const sheet=document.querySelector('#sheet[open]');
    if(sheet)document.querySelector('#close:not(:disabled)')?.click();
    document.querySelector('[data-tab="stage"]')?.click();
  })()`).catch(()=>{});
}
async function chooseProject(){
  if(changing||closing)return;
  const result=await dialog.showOpenDialog(main,{title:'打开洗小土影视工作台工程',properties:['openFile'],
    filters:[{name:'分镜或画布工程',extensions:['jingxu','suncanvas']}]});
  if(!result.canceled)await openProject(result.filePaths[0]);
}
async function loadProject(current,project) {
  const stat=await fs.promises.stat(project);
  if(!stat.isFile())throw Error('请选择工程文件。');
  const wc=current.view.webContents;
  if(current.room==='Board'){
    await wc.executeJavaScript('window.boardPicked('+JSON.stringify(project)+',"script")');
    return;
  }
  const cookies=await current.session.cookies.get({url:current.origin});
  const cookie=cookies.map(v=>v.name+'='+v.value).join('; ');
  const result=await fetch(current.origin+'/api/import',{method:'POST',headers:{
    'Content-Type':'application/octet-stream','Content-Length':String(stat.size),Cookie:cookie},
    body:fs.createReadStream(project),duplex:'half',redirect:'error'});
  const body=await result.json();
  if(!result.ok||!body.id)throw Error(body.error||'无法读取画布工程。');
  await wc.executeJavaScript('window.canvasOpenProject('+JSON.stringify(body.id)+')');
}
async function handoff(current,value){
  if(typeof value!=='string'||!/\.jingxu$/i.test(value))return;
  const folder={Study:'研习练习',Canvas:'镜序交接',Film:'导出'}[current.room];
  if(!folder)return;
  if(current.room==='Canvas'&&!/^[a-f0-9-]{32,36}\.jingxu$/i.test(value))return;
  const parent=await fs.promises.realpath(path.join(current.data,folder));
  const file=await fs.promises.realpath(path.resolve(parent,value));
  if(path.relative(parent,path.dirname(file))!==''||!/\.jingxu$/i.test(file)||current!==active)return;
  setImmediate(()=>openProject(file));
}
async function submitSelection(current,endpoint,payload){
  const response=await fetch(current.origin+endpoint,{method:'POST',redirect:'error',
    headers:{'X-Studio-Grant':current.grant,'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});
  const result=await response.json();
  return response.ok&&result.ok?result:{error:result.error||'无法完成本地素材授权。'};
}
async function pickFiles(current){
  const choice=await dialog.showOpenDialog(main,{
    properties:['openFile','multiSelections','dontAddToRecent'],
    title:'选择本机素材文件',buttonLabel:'核对所选文件'
  });
  if(choice.canceled||current!==active||!choice.filePaths.length)return null;
  const paths=[...new Set(choice.filePaths)];
  if(paths.length>200)return {error:'每次最多添加 200 个文件，请分批添加。'};
  if(paths.some(file=>!path.isAbsolute(file)))return {error:'请选择本机文件。'};
  const pages=Math.ceil(paths.length/10);
  for(let page=0;page<pages;page++){
    const files=paths.slice(page*10,(page+1)*10);
    const last=page===pages-1;
    const decision=await dialog.showMessageBox(main,{
      type:'question',title:'确认本机文件',message:'共 '+paths.length+' 个文件，核对第 '+(page+1)+' / '+pages+' 页',
      detail:files.join('\n')+'\n\n只添加以上选中的文件，不自动检索所在文件夹。索引仅保存在本机，不会自动上传。取消将放弃整批添加。',
      buttons:['取消整批',last?'允许添加所选文件':'核对下一页'],defaultId:0,cancelId:0,noLink:true
    });
    if(decision.response!==1||current!==active||current.stopped)return null;
  }
  return submitSelection(current,'/native/files',{paths});
}
async function pickFolder(current){
  const choice=await dialog.showOpenDialog(main,{
    properties:['openDirectory','dontAddToRecent'],
    title:'选择要自动检索的本地素材文件夹',
    buttonLabel:'选择此文件夹'
  });
  if (choice.canceled||current!==active||!choice.filePaths.length)return null;
  const selected=choice.filePaths[0];
  if (!path.isAbsolute(selected))return {error:'请选择本机文件夹。'};
  const approval=await dialog.showMessageBox(main,{
    type:'question',title:'确认素材检索范围',message:'允许自动检索以下文件夹和子文件夹？',
    detail:selected+'\n\n仅在本机检索和保存索引，不会自动上传文件。你可以在「本地素材」中暂停或移除授权。',
    buttons:['取消','允许自动检索'],defaultId:0,cancelId:0,noLink:true
  });
  if(approval.response!==1 || current!==active || current.stopped)return null;
  return submitSelection(current,'/native/grant',{path:selected});
}
async function pickStemFolder(current,event){
  const pick=await dialog.showOpenDialog(main,{
    properties:['openDirectory','dontAddToRecent'],
    title:'选择分轨结果的保存位置',
    buttonLabel:'保存到此文件夹'
  });
  if(pick.canceled||pick.filePaths.length!==1||current!==active||!trusted(event,current))return null;
  const folder=pick.filePaths[0];
  if(!path.isAbsolute(folder))return {error:'请选择本机文件夹。'};
  const reply=await fetch(current.origin+'/api/stems/grant',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{'X-Studio-Stems':current.stemGrant,'Content-Type':'application/json'},
    body:JSON.stringify({path:folder})
  });
  const result=await reply.json();
  if(!reply.ok||!result.ticket||typeof result.path!=='string')return {error:result.error||'暂时无法使用该目录。'};
  return {ticket:result.ticket,path:result.path};
}
async function pickCanvasFolder(current,event){
  const valid=()=>current===active&&!closing&&trusted(event,current)&&!!current.folderGrant;
  const choice=await dialog.showOpenDialog(main,{
    properties:['openDirectory','dontAddToRecent'],title:'添加本地素材文件夹',buttonLabel:'核对所选文件夹'
  });
  if(choice.canceled||choice.filePaths.length!==1||!valid())return null;
  const selected=choice.filePaths[0];
  if(!path.isAbsolute(selected))return {error:'请选择本机文件夹。'};
  const decision=await dialog.showMessageBox(main,{
    type:'question',title:'确认素材检索范围',message:'允许自动检索此文件夹及子文件夹？',
    detail:selected+'\n\n原件不会移动或上传，可在本地素材→管理授权撤销。',
    buttons:['取消','允许自动检索'],defaultId:0,cancelId:0,noLink:true
  });
  if(decision.response!==1||!valid())return null;
  const response=await fetch(current.origin+'/api/canvas-folders/grant',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'X-Studio-Folders':current.folderGrant,'Content-Type':'application/json'},
    body:JSON.stringify({path:selected})
  });
  const data=await response.json();
  if(!response.ok||typeof data.id!=='string'||!data.id)return {error:data.error||'无法添加该素材文件夹。'};
  return {id:data.id};
}
async function filmAction(current,value){
  if(typeof value!=='string')return;
  if(value==='choose'){setImmediate(()=>switchRoom('Library'));return;}
  if(value==='cineviz')return openWeb('https://cineviz.top/');
  if(value.startsWith('copy:'))return clipboard.writeText(value.slice(5));
  const folder=path.join(current.data,'导出');
  if(value==='folder'){await fs.promises.mkdir(folder,{recursive:true});return shell.openPath(folder);}
  if(value.startsWith('show:')){
    const name=value.slice(5);
    if(!name||name!==path.basename(name))return;
    const item=await fs.promises.realpath(path.join(folder,name));
    if(path.relative(await fs.promises.realpath(folder),path.dirname(item))==='')shell.showItemInFolder(item);
    return;
  }
  return handoff(current,value);
}
ipcMain.handle('studio:native',async(event,action,value)=>{
  const current=active;
  if(!trusted(event,current)||current.picking||closing)return null;
  const room=current.room;
  if(action==='studioLanguage')return room==='Library'?setStudioLanguage(value):null;
  if(room==='Atelier'&&action!=='canvasFolder')return null;
  if(action==='canvasFolder'&&room!=='Canvas'&&room!=='Atelier')return null;
  if(action==='stemFolder'&&room!=='Sound')return null;
  if(action==='studyWeb'&&room!=='Study')return null;
  try {
    if(action==='openLibrary'){setImmediate(()=>switchRoom('Library'));return;}
    if(action==='openModule'&&room==='Library'&&isModule(value)){setImmediate(()=>switchRoom(value));return;}
    if(action==='official'&&room==='Canvas'){
      if(cloud.linkFor('libtv',value))setImmediate(()=>switchRoom('Canvas',null,'libtv',value));
      return;
    }
    if(action==='external'&&room==='Board')return openWeb(value);
    if(action==='handoff')return await handoff(current,value);
    current.picking=true;
    if(action==='studyWeb')return await learning.open(current,main,value,{preferences:basePreferences,secureSession,language});
    if(action==='canvasFolder')return await pickCanvasFolder(current,event);
    if(action==='stemFolder')return await pickStemFolder(current,event);
    if(action==='film'&&room==='Film')return await filmAction(current,value);
    if(action==='authorizeFolder'&&room==='Library')return await pickFolder(current);
    if(action==='authorizeFiles'&&room==='Library')return await pickFiles(current);
  }catch(error){
    if(room==='Library'||action==='studyWeb'||action==='canvasFolder'||(room==='Sound'&&action==='stemFolder'))return {error:error.message};
    await info('无法完成操作。'+error.message.slice(0,180));
    return null;
  }finally{current.picking=false;}
});
ipcMain.on('studio:drafts',event=>{
  let result=[];
  try{
    if(trusted(event)&&active.room==='Sound'){
      const drafts=JSON.parse(fs.readFileSync(draftsFile,'utf8'));
      if(Array.isArray(drafts))result=drafts;
    }
  }catch{}
  event.returnValue=result;
});
ipcMain.on('studio:drag',async(event,kind,id)=>{
  if(!trusted(event)||active.room!=='Sound'||!Number.isSafeInteger(id))return;
  const current=active;
  if(!dragFiles.has(id)){
    const promise=(async()=>{
      const data=await current.session.fetch(current.origin+'/api/items/'+id,{redirect:'error'});
      if(!data.ok)throw Error('找不到已索引的文件。');
      const row=await data.json();
      if(row.id!==id||!path.isAbsolute(row.path)||!(await fs.promises.stat(row.path)).isFile())throw Error('找不到文件。');
      return row.path;
    })();
    dragFiles.set(id,promise);
    setTimeout(()=>{if(dragFiles.get(id)===promise)dragFiles.delete(id);},3500).unref();
  }
  try{
    const file=await dragFiles.get(id);
    if(kind==='dragstart'&&trusted(event,current)&&active===current){
      event.sender.startDrag({file,icon:nativeImage.createFromPath(path.join(__dirname,'drag.png'))});
    }
  }catch{
    if(kind==='dragstart'&&trusted(event,current))event.sender.send('studio:drag-error');
  }
});
function fromToolbar(event){
  return event.sender===main?.webContents&&event.senderFrame===main.webContents.mainFrame&&
    event.senderFrame.url===pathToFileURL(toolbar).href;
}
async function setStudioLanguage(value){
  if(!['zh','en'].includes(value)||closing||!main||main.isDestroyed())return null;
  if(value===language)return {ok:true,language};
  language=value;nativeStrings.set(value);main.setTitle(nativeStrings.text(brand));
  try{fs.writeFileSync(languagePath,JSON.stringify({language}),{encoding:'utf8'});}
  catch{info(tr('无法保存界面语言。','Unable to save the selected language.'));}
  setBar(active?.room);
  const updated=localizeDocument(active);
  active?.changeStudyLanguage?.(value);
  await updated;
  return {ok:true,language:value};
}
ipcMain.on('studio:language',(event,value)=>{
  if(fromToolbar(event))void setStudioLanguage(value);
});
ipcMain.on('studio:switch',(event,room)=>{
  if(!fromToolbar(event))return;
  if(room==='retry'&&active?.site)active.reload();
  else switchRoom(room);
});
ipcMain.on('studio:canvas',(event,action)=>{
  if(!fromToolbar(event)||active?.room!=='Canvas'||changing||closing)return;
  if(action==='home')return switchRoom('Library');
  if(action==='local')return switchRoom('Canvas');
  if(cloud.sites.has(action))return switchRoom('Canvas',null,action);
  if(!active.site)return;
  if(action==='back'&&!active.goBack())return switchRoom('Canvas');
  if(action==='refresh')return active.reload();
  if(action==='browser')active.openBrowser().catch(()=>info('无法打开系统浏览器。'));
});
async function createWindow(){
  Menu.setApplicationMenu(null);
  secureSession(session.defaultSession);
  const area=screen.getPrimaryDisplay().workAreaSize;
  main=new BrowserWindow({title:nativeStrings.text(brand),icon:path.join(__dirname,'studio.png'),minWidth:900,minHeight:640,
    width:Math.min(1470,area.width),height:Math.min(958,area.height),backgroundColor:'#111111',
    webPreferences:{...basePreferences,preload:path.join(__dirname,'toolbar.cjs')}});
  main.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  main.webContents.on('will-navigate',event=>event.preventDefault());
  main.on('page-title-updated',event=>event.preventDefault());
  main.on('resize',resizeView);
  main.on('close',closeStudio);
  sendShortcut(main.webContents);
  await main.loadFile(toolbar);
  shellReady=true;
  const project=projectFor(process.argv.slice(1));
  if(!project&&pendingLaunch)return resumeLaunch();
  await (project?openProject(project):switchRoom('Library'));
}
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',(_event,args)=>{
    const file=projectFor(args);
    if(!pendingLaunch||file)pendingLaunch={file};
    resumeLaunch();
  });
  app.on('window-all-closed',()=>app.quit());
  app.whenReady().then(createWindow).catch(error=>{dialog.showErrorBox(brand,error.message);app.exit(1);});
}

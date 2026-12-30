'use strict';
// These tests exercise the native IPC contract without launching any web engine.
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const actions=new Map();
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'studio-qa-'));
const pick=path.join(profile,'媒体');
const emit=new EventEmitter();
let activeChildCount=0,peak=0,activeView,grant,allowSelection=false,allowGrant=false;
let pickedFiles=[],filePage=0,stopAt=-1;
let flushTimes=0,failSave=false,errorsShown=0,remoteAllowed=false,modal;
let stemGrant='',folderGrant='',captionGrant='',studyWin,studyView;
let hostWindow,localCanvasFlushes=0,interactiveFlushes=0,interactiveState='saved';
let homeResets=0,boardLaunch='',canvasLaunch='';
const persistent=new Map();
const loadedSites=[];
const openedLinks=[];
let studioMessages=[];
const once=delay=>new Promise(res=>setTimeout(res,delay));
async function until(check) {
  for(let i=0;i<100;i++){if(check())return;await once(10);}
  throw Error('等待桌面宿主超时');
}
const app=Object.assign(new EventEmitter(),{
  setName(){},setPath(){},setAppUserModelId(){},commandLine:{appendSwitch(){}},whenReady:async()=>{},
  requestSingleInstanceLock:()=>true,quit(){},exit(){throw Error('unexpected quit');}
});
function spawnService(runtime,args,opts){
  const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.exitCode=child.signalCode=null;
  const module=args[6];
  if(module==='Library')assert.match(opts.env.STUDIO_GRANT_KEY,/^[a-f0-9]{64}$/);
  else assert.equal(opts.env.STUDIO_GRANT_KEY,undefined);
  if(module==='Study'){
    assert.match(opts.env.STUDIO_CAPTION_KEY,/^[a-f0-9]{64}$/);
    captionGrant=opts.env.STUDIO_CAPTION_KEY;
  }else assert.equal(opts.env.STUDIO_CAPTION_KEY,undefined);
  if(module==='Canvas'||module==='Atelier'){
    assert.match(opts.env.STUDIO_CANVAS_FOLDER,/^[a-f0-9]{64}$/);
    assert.notEqual(folderGrant,opts.env.STUDIO_CANVAS_FOLDER);
    folderGrant=opts.env.STUDIO_CANVAS_FOLDER;
  }else assert.equal(opts.env.STUDIO_CANVAS_FOLDER,undefined);
  if(module==='Sound'){
    assert.match(opts.env.STUDIO_STEM_GRANT,/^[a-f0-9]{64}$/);
    stemGrant=opts.env.STUDIO_STEM_GRANT;
  }else assert.equal(opts.env.STUDIO_STEM_GRANT,undefined);
  assert.equal(path.basename(args[8]),module);
  assert(!opts.env.STUDIO_COMMON.includes('undefined'));
  activeChildCount++;peak=Math.max(peak,activeChildCount);
  child.stdin.on('finish',()=>{activeChildCount--;child.exitCode=0;child.emit('exit',0);});
  child.kill=()=>child.stdin.end();
  setImmediate(()=>child.stdout.write('http://127.0.0.1:8178/launch?k=LOCAL\n'));
  return child;
}
class Contents extends EventEmitter {
  constructor(){
    super();this.mainFrame={url:''};this.closed=false;this.id=8;
    this.ambientCount=0;this.localized=[];
    this.history=[];
    this.navigationHistory={canGoForward:()=>false,canGoBack:()=>this.history.length>1,goBack:()=>{
      this.history.pop();this.mainFrame.url=this.history.at(-1);this.emit('did-finish-load');
    }};
  }
  async loadURL(value){
    if(value.startsWith('https://')){
      loadedSites.push(value);this.mainFrame.url=value;this.history.push(value);this.emit('did-finish-load');
    }else this.mainFrame.url=new URL(value).origin+'/';
    this.emit('dom-ready');
  }
  async loadFile(file){
    assert.equal(path.basename(file),'index.html');
    assert(fs.readFileSync(file,'utf8').includes('yingzhiHostFlush'));
    this.mainFrame.url=require('node:url').pathToFileURL(file).href;
    this.emit('dom-ready');
  }
  getURL(){return this.mainFrame.url;}
  reload(){this.reloads=(this.reloads||0)+1;this.emit('did-finish-load');}
  setWindowOpenHandler(fn){this.winOpen=fn;}
  isDestroyed(){return this.closed;}
  focus(){}
  close(options){
    if(options?.waitForBeforeUnload&&this.unsaved){
      let leave=false;
      this.emit('will-prevent-unload',{preventDefault(){leave=true;}});
      if(!leave)return;
    }
    this.closed=true;this.emit('destroyed');
  }
  send(key,value){studioMessages.push([key,value]);}
  async executeJavaScript(code){
    if(code.includes('[data-tab="stage"]')){
      let clicked=false;
      const w={};w.top=w;
      vm.runInNewContext(code,{location:new URL(this.mainFrame.url),window:w,document:{
        querySelector:selector=>selector==='[data-tab="stage"]'?{click(){clicked=true}}:null}});
      assert(clicked);homeResets++;return;
    }
    if(code.startsWith('window.boardPicked(')){boardLaunch=code;return;}
    if(code.startsWith('window.canvasOpenProject(')){canvasLaunch=code;return;}
    assert(!this.mainFrame.url.startsWith('https:'),'No local scripts in remote page');
    if(code.includes(ambientSource)){
      this.ambientCount++;
      const init=code.slice(0,code.indexOf(ambientSource));
      assert(!init.includes('private-fixture'));
      const fields=init.match(/window\.__studioAppearance=(\{[^;]+\});/);
      this.appearance=fields?JSON.parse(fields[1]):null;
      return;
    }
    if(code.includes('__studioLang')){
      this.localized.push(code);
      if(!this.languageContext){
        const body={matches:()=>false,closest:()=>null,hasAttribute:()=>false};
        const node={nodeType:3,nodeValue:'洗小土影视工作台',parentElement:body};
        const listeners={};
        const window={addEventListener:(n,f)=>listeners[n]=f,dispatchEvent:e=>listeners[e.type](e)};
        window.top=window;
        const document={documentElement:{dataset:{}},readyState:'complete',body,createTreeWalker(){
          let visited=false;
          return {nextNode:()=>visited?null:(visited=true,node)};
        }};
        const location=new URL(this.mainFrame.url);
        this.languageContext=vm.createContext({window,document,location,node,Node:{TEXT_NODE:3},NodeFilter:{SHOW_ELEMENT:1,SHOW_TEXT:4},
          MutationObserver:class{observe(){}disconnect(){}},CustomEvent:class{constructor(type,option){this.type=type;this.detail=option.detail;}}});
      }
      vm.runInContext(code,this.languageContext);
      return null;
    }
    if(code.includes('window.yingzhiHostFlush(false)')){
      await once(27);interactiveFlushes++;return interactiveState;
    }
    if(code.includes('canvasPrepareToLeave')){
      localCanvasFlushes++;
      await once(20);
      return null;
    }
    if(code.includes('workbenchFlush')){
      flushTimes++;
      await once(40);
      if(failSave)throw Error('测试写入失败');
      return true;
    }
    if(code.includes('jingxuPrepareToLeave'))return 'saved';
    if(code.includes('revisionDrafts'))return [];
    if(code.includes('LeaveStatus'))return [];
    if(code.includes('renderFrame'))return Buffer.alloc(280,7).toString('base64');
    return null;
  }
}
class BrowserWindow extends EventEmitter {
  constructor(opts){super();this.webContents=new Contents();if(opts.modal)modal=this;else if(opts.parent)studyWin=this;else if(opts.minWidth)hostWindow=this;this.contentView={
    addChildView:view=>{if(opts.parent)studyView=view;else activeView=view;},removeChildView:()=>{activeView=null;}
  };}
  getContentSize(){return [1250,740];}
  show(){}
  focus(){}
  isMinimized(){return false;}
  setTitle(value){this.caption=value;}
  async loadFile(file){this.webContents.mainFrame.url=require('node:url').pathToFileURL(file).href;}
  isDestroyed(){return this.webContents.isDestroyed();}
  destroy(){this.webContents.close();}
}
class WebContentsView {
  constructor({webPreferences}){this.prefs=webPreferences;this.webContents=new Contents();}
  setVisible(value){this.visible=value;}
  setBounds(bounds){assert.equal(bounds.y,this.prefs.preload?.endsWith('study-preload.cjs')?64:this.prefs.session.persistent==='persist:xx-studio-interactive'?52:this.prefs.session.persistent||this.prefs.additionalArguments?.[0].endsWith('=Canvas')?98:52);}
}
const makeSession=()=>Object.assign(new EventEmitter(),{setPermissionRequestHandler(){},setPermissionCheckHandler(){},
  setDevicePermissionHandler(){},webRequest:{onBeforeRequest(fn){this.request=fn;}},async closeAllConnections(){},
  async resolveHost(host){return {endpoints:[{address:host==='private.invalid'?'10.2.3.4':'93.184.216.34'}]};},
  flushStorageData(){this.persisted=true;},cookies:{async flushStore(){},async get(){return [{name:'fixture',value:'test'}]}},
  async clearStorageData(){assert(!this.persistent);}});
const electron={app,BrowserWindow,WebContentsView,ipcMain:Object.assign(emit,{handle:(name,fn)=>actions.set(name,fn),removeHandler:name=>actions.delete(name)}),
  Menu:{setApplicationMenu(){}},screen:{getPrimaryDisplay:()=>({workAreaSize:{width:1600,height:1000}})},
  session:{fromPartition:key=>{
    if(!key.startsWith('persist:'))return makeSession();
    if(!persistent.has(key))persistent.set(key,Object.assign(makeSession(),{persistent:key}));
    return persistent.get(key);
  },defaultSession:makeSession()},
  shell:{openExternal:async href=>openedLinks.push(href)},
  dialog:{showErrorBox:console.error,showMessageBoxSync:()=>1,showOpenDialog:async(_window,options)=>allowSelection?{canceled:false,filePaths:options.properties.includes('openFile')?pickedFiles:[pick]}:{canceled:true},showMessageBox:async(_window,opts)=>{
    if(opts.message.startsWith('离开会中止'))return {response:0};
    if(opts.message.startsWith('Atelier 保存失败')){errorsShown++;return {response:0};}
    if(opts.message==='允许画布连接此服务？')return {response:remoteAllowed?1:0};
    assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,0);
    if(opts.title==='确认本机文件'){
      const expected=pickedFiles.slice(10*filePage,10*filePage+10);
      assert.equal(opts.detail.split('\n\n')[0],expected.join('\n'));
      assert.equal(opts.buttons[0],'取消整批');
      return {response:filePage++===stopAt ? 0 : 1};
    }
    assert.equal(opts.buttons[0],'取消');assert.equal(opts.buttons[1],'允许自动检索');
    assert(opts.detail.startsWith(pick+'\n'));
    if(room()==='Canvas'||room()==='Atelier'){
      assert.equal(opts.message,'允许自动检索此文件夹及子文件夹？');
      assert.equal(opts.detail,pick+'\n\n原件不会移动或上传，可在本地素材→管理授权撤销。');
    }
    return {response:allowGrant ? 1 : 0};
  }}};
const source=process.argv.includes('--source')?__dirname:path.resolve(__dirname,'release','resources','app');
const offlineSites=process.argv.includes('--offline-sites');
const assets=source===__dirname?path.resolve(__dirname,'..'):path.resolve(source,'../..');
const cloudEntries=[
  ['libtv','https://www.liblib.tv/'],
  ['neowow','https://xwow.neodomain.cn/neo-tv'],
  ['jimeng','https://jimeng.jianying.com/ai-tool/home?type=image'],
  ['tapnow','https://tapnow.ai/canvas/projects'],
  ['higgsfield','https://higgsfield.ai/canvas'],
  ['workrally','https://workrally.qq.com/'],
  ['moke','https://www.mokeaigc.ai/']
];
const ambientFile=path.join(__dirname,source===__dirname?'../common/ambient.js':'release/common/ambient.js');
const ambientSource=fs.readFileSync(ambientFile,'utf8');
function evaluate(name){
  const mod={exports:{}};
  const custom=id=>{
    if(id==='electron')return electron;
    if(id==='./native-strings.cjs')return require(path.join(source,id));
    if(id==='node:fs'&&source===__dirname)return {...fs,readFileSync:(file,...args)=>
      fs.readFileSync(path.basename(file)==='ambient.js'?ambientFile:file,...args)};
    if(id==='./atelier.cjs')return evaluate('atelier.cjs');
    if(id==='./cloud.cjs')return evaluate('cloud.cjs');
    if(id==='./study-browser.cjs')return evaluate('study-browser.cjs');
    if(id==='node:child_process')return {spawn:spawnService};
    if(id==='./render.cjs')return {startRenderer:async()=>({env:{},close(){}})};
    return require(id);
  };
  vm.runInNewContext(fs.readFileSync(path.join(source,name),'utf8'),{
    require:custom,__dirname:path.join(assets,'resources','app'),process:{argv:['qa'],pid:23,env:{LOCALAPPDATA:profile,PATH:''}},
    URL,Buffer,setTimeout,setImmediate,clearTimeout,AbortSignal,AbortController,console,module:mod,
    fetch:async(url,options)=>{
      grant={url,options};
      if(url.endsWith('/native/files')){
        const ids=JSON.parse(options.body).paths.map((_,i)=>'fixture-'+i);
        return {ok:true,json:async()=>({ok:true,id:ids[0],ids,count:ids.length,skipped:0})};
      }
      if(url.endsWith('/api/import')){
        for await(const _ of options.body){}
        return {ok:true,json:async()=>({id:'fixture-project'})};
      }
      if(url.endsWith('/api/subtitles/translate'))return {ok:true,json:async()=>({text:'本地模拟字幕'})};
      if(url.endsWith('/api/stems/grant'))return {ok:true,json:async()=>({ticket:'fixture',path:pick})};
      return {ok:true,json:async()=>({ok:true,id:'a'})};
    }
  });
  return mod.exports;
}
function room(){return activeView?.prefs.additionalArguments?.[0]?.split('=')[1];}
async function call(action,value,current=activeView.webContents,frame=current.mainFrame){
  return actions.get('studio:native')({sender:current,senderFrame:frame},action,value);
}
async function checkAtelierPreload(){
  const run=(origin,top=true)=>{
    const calls=[],listeners={};
    const context={window:{addEventListener:(name,fn)=>listeners[name]=fn},location:{origin,pathname:'/'},
      process:{argv:['--studio-origin=http://127.0.0.1:8178'],isMainFrame:top}};
    context.require=id=>{
      assert.equal(id,'electron');
      return {contextBridge:{exposeInMainWorld:(key,api)=>context.window[key]=api,executeInMainWorld:script=>script.func()},
        ipcRenderer:{invoke:async(...args)=>{
          assert.deepEqual(args,['studio:native','canvasFolder']);return {id:'native'};
        },send:key=>calls.push(key),sendSync:(key,...args)=>{
          calls.push(key);return key==='atelier:confirm'?true:args[1];
        }}};
    };
    vm.runInNewContext(fs.readFileSync(path.join(source,'atelier-preload.cjs'),'utf8'),context);
    return {page:context.window,calls,listeners};
  };
  assert(!run('https://external.invalid').page.atelierDialogs);
  assert(!run('http://127.0.0.1:8178',false).page.atelierDialogs);
  assert(!run('https://external.invalid').page.studioFolders);
  assert(!run('http://127.0.0.1:8178',false).page.studioFolders);
  const {page,calls,listeners}=run('http://127.0.0.1:8178');
  assert(!page.webkit);
  assert(!page.require);
  assert.equal((await page.studioFolders.choose('ignored')).id,'native');
  assert.equal(page.prompt('名称','测试一'),'测试一');
  assert(page.confirm('提交？'));
  listeners.pointerdown({isTrusted:false});
  let prevented=false;
  listeners.pointerdown({isTrusted:true,button:2,preventDefault(){prevented=true;},stopPropagation(){prevented=true;}});
  assert(!prevented && !listeners.contextmenu);
  listeners.keydown({isTrusted:true});
  assert.deepEqual(calls,['atelier:prompt','atelier:confirm','atelier:interaction','atelier:interaction']);
  console.log('PASS isolated preload, native picker only, trusted gesture, synchronous prompt and confirm');
}
async function checkStemPreload(){
  const load=(room,top=true,pathname='/',origin='http://127.0.0.1:9876')=>{
    const exposed={};
    const bridge={contextBridge:{exposeInMainWorld:(name,value)=>exposed[name]=value,
        executeInMainWorld:call=>call.func(...call.args)},
      ipcRenderer:{sendSync:()=>[],on:()=>{},invoke:async(name,action,data)=>{
        assert.equal(name,'studio:native');
        if(room==='Library'){
          assert.equal(action,'studioLanguage');assert.equal(data,'zh');
          return {ok:true,language:data};
        }
        if(room==='Canvas'){
          assert.equal(action,'canvasFolder');assert.equal(data,undefined);return {id:'native'};
        }
        assert.equal(action,'stemFolder');
        assert.equal(data,undefined);
        return {ticket:'test',path:pick};
      }}};
    vm.runInNewContext(fs.readFileSync(path.join(source,'bridge.cjs'),'utf8'),{
      require:()=>bridge,document:{addEventListener(){}},window:exposed,location:{origin,pathname},
      process:{isMainFrame:top,argv:['--studio-room='+room,'--studio-origin=http://127.0.0.1:9876','--studio-language=en']}
    });
    return exposed;
  };
  const bindings=load('Sound');
  const home=load('Library');
  assert.equal(home.__studioLang,'en');
  assert.equal((await home.webkit.messageHandlers.studioLanguage.postMessage('zh')).language,'zh');
  assert.equal(await home.webkit.messageHandlers.studioLanguage.postMessage('invalid'),null);
  assert(!load('Library',false).webkit&&!load('Library',true,'/','https://external.invalid').webkit);
  assert(!load('Library',true,'/other').webkit.messageHandlers.studioLanguage);
  assert(!bindings.webkit.messageHandlers.studioLanguage);
  assert.equal((await bindings.webkit.messageHandlers.stemFolder.postMessage('ignored')).ticket,'test');
  assert.equal((await bindings.soundDesk.stemFolder('ignored')).path,pick);
  assert(!load('Library').webkit.messageHandlers.stemFolder);
  assert(!load('Sound',false).soundDesk);
  assert.equal((await load('Canvas').studioFolders.choose('ignored')).id,'native');
  assert(!load('Sound').studioFolders&&!load('Library').studioFolders&&!load('Canvas',false).studioFolders);
  console.log('PASS sound-only native picker via both bridges; no renderer-supplied export paths');
}
function checkToolbar(){
  const html=fs.readFileSync(path.join(source,'index.html'),'utf8');
  const element=dataset=>({
    dataset,attrs:{},hidden:false,disabled:false,
    scrollIntoView(opts){this.scrolled=opts.inline;},
    addEventListener(name,fn){this[name]=fn;},
    setAttribute(k,v){this.attrs[k]=v;}
  });
  const buttons=key=>Array.from(html.matchAll(new RegExp('data-'+key+'="([a-zA-Z]+)"','g')),m=>element({[key]:m[1]}));
  const modules=buttons('room'),tools=buttons('canvas'),trail=element({}),retry=element({}),status=element({});
  const bar={querySelectorAll:()=>tools,querySelector:()=>trail};
  const language=element({});
  const messages=[];
  const renderer=new EventEmitter();
  renderer.send=(...args)=>messages.push(args);
  vm.runInNewContext(fs.readFileSync(path.join(source,'toolbar.cjs'),'utf8'),{
    process:{isMainFrame:true},require:()=>({ipcRenderer:renderer}),window:{addEventListener:(_key,fn)=>fn()},
    document:{documentElement:{},querySelectorAll:()=>modules,getElementById:id=>id==='language'?language:bar,querySelector:name=>name==='#retry'?retry:status}
  });
  assert.equal(modules.length,8);
  renderer.emit('studio:state',{}, {room:'Study',language:'en',site:'',busy:false});
  assert.equal(modules.find(el=>el.dataset.room==='Study').textContent,'Study');
  assert.equal(tools.find(el=>el.dataset.canvas==='browser').textContent,'Open in browser');
  language.value='zh';language.change();assert.deepEqual(messages.at(-1),['studio:language','zh']);
  assert.equal(tools.find(b=>b.dataset.canvas==='workrally').textContent,'WorkRally');
  assert.equal(tools.find(b=>b.dataset.canvas==='moke').textContent,'MOKE AIGC');
  assert(html.includes('data-canvas="workrally">WorkRally 在线')&&html.includes('data-canvas="moke">MOKE 在线'));
  assert.match(html,/\.canvas-sites\{[^}]*min-width:0[^}]*overflow-x:auto/);
  const names=cloudEntries.map(([id])=>id);
  assert.deepEqual(tools.map(b=>b.dataset.canvas),['home','local',...names,'back','refresh','browser']);
  for(const site of ['local',...names]){
    renderer.emit('studio:state',{}, {room:'Canvas',site,busy:false});
    assert(!bar.hidden && trail.hidden===(site==='local'));
    const active=tools.find(b=>b.attrs['aria-pressed']==='true');
    assert.equal(active.scrolled,'nearest');
    active.click();
    assert.deepEqual(messages.at(-1),['studio:canvas',site]);
  }
  renderer.emit('studio:state',{}, {room:'Library',site:'',busy:false});
  assert(bar.hidden);
  console.log('PASS actual toolbar markup, eight modules, language and canvas controls');
}
async function testLearning(sender,toolbarEvent){
  const sites=JSON.parse(fs.readFileSync(path.join(assets,'modules/Study/ui/sites.json'),'utf8'));
  const api=evaluate('study-browser.cjs');
  for(const [,url] of cloudEntries.slice(-2))assert.equal(sites.filter(item=>item.url===url).length,1);
  for(const url of ['https://qq.com/','https://other.qq.com/','https://mokeaigc.ai/','https://www.mokeaigc.ai.other.invalid/']){
    assert.equal(api.initial({url,mode:'off'}),null);
  }
  console.log('PASS Study catalog',sites.length,'URLs, including both new services exactly once');
  for(const item of sites)assert.equal(api.initial({url:item.url,mode:'off'}).url,item.url);
  assert((await call('studyWeb',{url:'https://unlisted.invalid/',mode:'zh'})).error);
  assert((await call('studyWeb',{url:'file:///private/',mode:'en'})).error);
  assert((await call('studyWeb',{url:sites[0].url,mode:'unsafe'})).error);
  assert.equal(await call('studyWeb',{url:sites[0].url,mode:'zh'},sender,{url:sender.mainFrame.url}),null);
  const request={url:sites[0].url,mode:'off'};
  assert((await call('studyWeb',request)).ok);
  assert.equal(loadedSites.at(-1),request.url);
  assert.equal(studyView.prefs.sandbox,true);
  assert.equal(studyView.prefs.contextIsolation,true);
  assert.equal(studyView.prefs.nodeIntegration,false);
  const remote=studyView.webContents,local=studyWin.webContents;
  const event={sender:remote,senderFrame:remote.mainFrame};
  const ctl=(op,value)=>emit.emit('study:control',{sender:local,senderFrame:local.mainFrame},op,value);
  const translate=actions.get('study:translate');
  const check=(url,type='xhr')=>new Promise(resolve=>studyView.prefs.session.webRequest.request({url,resourceType:type},r=>resolve(!r.cancel)));
  assert(await check(request.url,'mainFrame'));
  for(const value of ['http://127.0.0.1/','file:///X:/clip.mp4','https://localhost/','https://private.invalid/'])assert(!await check(value));
  assert((await translate(event,'Test','zh')).error);
  emit.emit('study:control',event,'mode','zh');
  assert((await translate(event,'Test','zh')).error);
  ctl('mode','zh');
  assert((await translate(event,'Test','en')).error);
  assert((await translate({sender:remote,senderFrame:{url:request.url}},'Test','zh')).error);
  assert((await translate(event,'Test','zh')).text);
  assert.equal(grant.url,'http://127.0.0.1:8178/api/subtitles/translate');
  assert.equal(grant.options.headers['X-Studio-Captions'],captionGrant);
  assert.deepEqual(JSON.parse(grant.options.body),{text:'Test',target:'zh'});
  assert.equal(grant.options.redirect,'error');
  ctl('mode','dual');
  assert((await translate(event,'标记','en')).text);
  ctl('mode','off');grant=null;
  assert((await translate(event,'Test','zh')).error);
  ctl('refresh');assert.equal(remote.reloads,1);
  ctl('browser');await until(()=>openedLinks.at(-1)===request.url);openedLinks.pop();
  emit.emit('studio:language',toolbarEvent,'en');
  assert.equal(remote.localized.length,0);
  emit.emit('studio:language',toolbarEvent,'zh');
  ctl('close');assert(remote.isDestroyed());assert(!actions.has('study:translate'));
  console.log('PASS curated Study URLs, isolated HTTPS and CC, on/off, bilingual, forgery rejection, no locale injection');
}

async function test(){
  checkToolbar();
  await checkAtelierPreload();
  await checkStemPreload();
  evaluate('main.cjs');
  await until(()=>room()==='Library');
  assert.equal(activeView.webContents.ambientCount,0);
  const localEvent={sender:hostWindow.webContents,senderFrame:hostWindow.webContents.mainFrame};
  const setting=path.join(profile,'XiXiaoTuStudio','Profile','interface-language.json');
  const languageRoundtrip=wc=>{
    assert(wc.languageContext?.window.__studioLocaleReady);
    assert.equal(wc.languageContext.node.nodeValue,'洗小土影视工作台');
    emit.emit('studio:language',localEvent,'en');
    assert.equal(wc.languageContext.node.nodeValue,wc.languageContext.window.__studioStrings['洗小土影视工作台']);
    assert.equal(wc.languageContext.document.documentElement.lang,'en');
    emit.emit('studio:language',localEvent,'zh');
    assert.equal(wc.languageContext.document.documentElement.lang,'zh-CN');
    assert.equal(wc.languageContext.node.nodeValue,'洗小土影视工作台');
  };
  assert(!fs.existsSync(setting));
  emit.emit('studio:language',{sender:activeView.webContents,senderFrame:activeView.webContents.mainFrame},'en');
  assert(!fs.existsSync(setting));
  emit.emit('studio:language',localEvent,'en');
  assert.equal(JSON.parse(fs.readFileSync(setting)).language,'en');
  if(fs.existsSync(path.join(source,'../../common/locale.js')))assert(activeView.webContents.localized.at(-1).includes('__studioLang="en"'));
  emit.emit('studio:language',localEvent,'zh');
  assert.equal(JSON.parse(fs.readFileSync(setting)).language,'zh');
  languageRoundtrip(activeView.webContents);
  const frame=activeView.webContents.mainFrame;
  const libraryPage=activeView.webContents;
  assert.equal(await call('studioLanguage','en',libraryPage,{url:frame.url}),null);
  assert.equal(await call('studioLanguage','bad'),null);
  assert.equal((await call('studioLanguage','en')).language,'en');
  assert.equal(activeView.webContents,libraryPage);
  assert.equal(JSON.parse(fs.readFileSync(setting)).language,'en');
  assert.equal(libraryPage.languageContext.window.__studioLang,'en');
  assert.equal(studioMessages.at(-1)[1].language,'en');
  emit.emit('studio:language',localEvent,'zh');
  assert.equal(libraryPage.languageContext.window.__studioLang,'zh');
  const look=path.join(profile,'XiXiaoTuStudio','Studio','Library','preferences.json');
  fs.writeFileSync(look,JSON.stringify({accent:'#ABCdef',background:'#101012',motion:'off',proxy:'private-fixture',root:'private-fixture'}));
  assert.equal(await call('authorizeFolder','C:\\unsafe'),null);
  assert.equal(grant,undefined);
  allowSelection=true;
  const first=activeView.webContents;
  assert.equal(await call('authorizeFolder','C:\\unsafe'),null);
  assert.equal(grant,undefined);
  allowGrant=true;
  const result=await call('authorizeFolder','C:\\unsafe');
  assert.equal(result.ok,true);assert.equal(result.id,'a');
  assert.equal(JSON.parse(grant.options.body).path,pick);
  grant=null;
  pickedFiles=Array.from({length:23},(_,i)=>path.join(profile,'同文件夹',i+'.mp4'));
  filePage=0;stopAt=1;
  assert.equal(await call('authorizeFiles',['injected']),null);
  assert.equal(grant,null);assert.equal(filePage,2);
  filePage=0;stopAt=-1;
  const authorized=await call('authorizeFiles',['injected']);
  assert(authorized.ok);
  assert.equal(authorized.ids.length,23);assert.equal(authorized.id,authorized.ids[0]);
  assert.equal(authorized.ids[22],'fixture-22');assert.equal(authorized.count,23);
  assert.equal(filePage,3);
  assert.equal(grant.url,'http://127.0.0.1:8178/native/files');
  assert.deepEqual(JSON.parse(grant.options.body).paths,pickedFiles);
  grant=null;
  pickedFiles=Array.from({length:201},(_,i)=>path.join(profile,'资料',i+'.txt'));
  assert.match((await call('authorizeFiles')).error,/200/);
  assert.equal(grant,null);
  console.log('PASS single-file scope, multi-page path verification, cancel whole batch, reject >200 and ignore renderer paths');
  const previous=frame.url;
  async function checkCanvasFolder(contents){
    grant=null;allowSelection=false;allowGrant=true;
    assert.equal(await call('canvasFolder','injected'),null);
    allowSelection=true;allowGrant=false;
    assert.equal(await call('canvasFolder','injected'),null);
    allowGrant=true;
    assert.equal(await call('canvasFolder',null,contents,{url:contents.mainFrame.url}),null);
    const savedURL=contents.mainFrame.url;
    contents.mainFrame.url='https://external.invalid/';
    assert.equal(await call('canvasFolder'),null);
    contents.mainFrame.url=savedURL;
    assert.equal(grant,null);
    const folder=await call('canvasFolder','injected');
    assert.equal(folder.id,'a');assert.deepEqual(Object.keys(folder),['id']);
    assert.equal(grant.url,'http://127.0.0.1:8178/api/canvas-folders/grant');
    assert.equal(grant.options.method,'POST');assert.equal(grant.options.redirect,'error');
    assert.equal(grant.options.headers['X-Studio-Folders'],folderGrant);
    assert.equal(grant.options.headers.Cookie,undefined);
    assert.deepEqual(JSON.parse(grant.options.body),{path:pick});
    grant=null;
    console.log('PASS '+room()+' folder selection, explicit path confirmation, cancellation and iframe denial');
  }
  assert.equal(await call('canvasFolder'),null);
  frame.url='https://example.org/';
  assert.equal(await call('authorizeFolder'),null);assert.equal(grant,null);
  frame.url=previous;
  assert.equal(await call('authorizeFolder',null,first,{url:frame.url}),null);assert.equal(grant,null);
  for(const id of ['Sound','Study','Board','Canvas','Film']){
    await call('openModule',id);
    await until(()=>room()===id);
    const contents=activeView.webContents;
    const expected=id==='Canvas'?0:1;
    assert.equal(await call('studioLanguage','en'),null);
    if(expected)assert.deepEqual(contents.appearance,{accent:'#ABCdef',background:'#101012',motion:'off'});
    else assert.equal(contents.appearance,undefined);
    languageRoundtrip(contents);
    if(id==='Study')await testLearning(contents,localEvent);
    else assert.equal(await call('studyWeb',{url:'https://www.youtube.com/',mode:'zh'}),null);
    if(id==='Canvas')await checkCanvasFolder(contents);
    else assert.equal(await call('canvasFolder'),null);
    assert.equal(contents.ambientCount,expected,id);
    if(id==='Sound'){
      allowSelection=false;
      assert.equal(await call('stemFolder','C:\\unsafe'),null);
      allowSelection=true;
      const result=await call('stemFolder','C:\\unsafe');
      assert.equal(result.ticket,'fixture');
      assert.equal(result.path,pick);
      assert.equal(grant.url,'http://127.0.0.1:8178/api/stems/grant');
      assert.equal(grant.options.headers['X-Studio-Stems'],stemGrant);
      assert.equal(JSON.parse(grant.options.body).path,pick);
      assert.equal(grant.options.redirect,'error');
      grant=null;
      assert.equal(await call('stemFolder',null,contents,{url:contents.mainFrame.url}),null);
    }else assert.equal(await call('stemFolder'),null);
    const origin=contents.mainFrame.url;
    contents.mainFrame.url='https://untrusted.invalid/';
    contents.emit('dom-ready');assert.equal(contents.ambientCount,expected);
    assert.equal(await call('stemFolder','C:\\unsafe'),null);
    contents.mainFrame.url=origin;
    assert((await call('authorizeFolder'))==null);
    assert.equal(await call('authorizeFolder',null,first),null);
    assert.equal(grant,null);
    await call('openLibrary');
    await until(()=>room()==='Library');
  }
  const key=number=>activeView.webContents.emit('before-input-event',{preventDefault(){}},{control:true,type:'keyDown',key:String(number)});
  key(7);await until(()=>room()==='Atelier');
  const atelier=activeView.webContents;
  languageRoundtrip(atelier);
  await checkCanvasFolder(atelier);
  assert.equal(atelier.ambientCount,0);
  console.log('PASS ambient script only injected into Sound, Study, Board and Film local main documents');
  assert.match(activeView.prefs.preload,/atelier-preload\.cjs$/);
  assert.equal(await call('openLibrary'),null);
  assert.equal(await call('authorizeFiles'),null);
  assert.equal(await call('authorizeFolder'),null);
  const makeEvent=()=>({sender:atelier,senderFrame:atelier.mainFrame});
  const request=(url,resourceType='xhr')=>new Promise(resolve=>{
    activeView.prefs.session.webRequest.request({url,resourceType,webContentsId:atelier.id,frame:atelier.mainFrame},r=>resolve(!r.cancel));
  });
  assert(await request('blob:http://127.0.0.1:8178/clip','media'));
  assert(!await request('https://example.org/ai'));
  atelier.winOpen({url:'https://example.org/docs'});
  assert.equal(openedLinks.length,0);
  emit.emit('atelier:interaction',makeEvent());
  assert(!await request('https://example.org/ai'));
  remoteAllowed=true;
  assert(await request('https://example.org/ai'));
  assert(!await request('https://example.org/api.js','script'));
  assert(!await request('https://127.0.0.1/test'));
  assert(!await request('file:///C:/secrets'));
  assert(!await request('https://example.org/frame','subFrame'));
  atelier.winOpen({url:'https://example.org/docs'});
  assert.deepEqual(openedLinks,['https://example.org/docs']);
  const answer=makeEvent();
  emit.emit('atelier:confirm',answer,'保存？');
  assert.equal(answer.returnValue,true);
  const prompt=makeEvent();
  emit.emit('atelier:prompt',prompt,'工作流名称','项目一');
  await until(()=>modal&&modal.webContents.mainFrame.url.includes('prompt.html'));
  emit.emit('atelier:answer',{sender:modal.webContents,senderFrame:modal.webContents.mainFrame},'城市夜景');
  assert.equal(prompt.returnValue,'城市夜景');
  failSave=true;
  key(6);await until(()=>errorsShown===1);await once(10);
  assert.equal(room(),'Atelier');
  failSave=false;key(6);await once(5);
  assert.equal(room(),'Atelier');
  await until(()=>room()==='Library');
  assert.equal(flushTimes,2);
  assert.equal(peak,1);
  console.log('PASS service-backed rooms, Ctrl+7, Atelier dialogs, external links, provider consent, Blob, awaited autosave and failed save retention, one worker');
  const barEvent={sender:hostWindow.webContents,senderFrame:hostWindow.webContents.mainFrame};
  const toolbar=cmd=>emit.emit('studio:canvas',barEvent,cmd);
  const cloudSite=()=>studioMessages.filter(([event])=>event==='studio:state').at(-1)[1];
  key(4);await until(()=>room()==='Canvas');
  const flushBefore=localCanvasFlushes;
  const cloud=evaluate('cloud.cjs');
  for(const [site,entry] of cloudEntries.slice(-2)){
    const host=new URL(entry).hostname;
    assert.equal(cloud.linkFor(site,entry),entry);
    for(const url of ['https://qq.com/','https://other.qq.com/','https://mokeaigc.ai/',
        'https://sub.'+host+'/',entry.replace('https:','http:'),'https://'+host+':8443/',
        'https://'+host+'.example.invalid/','https://user@'+host+'/']){
      assert.equal(cloud.linkFor(site,url),null,url);
    }
  }
  for(const [site,url] of cloudEntries){
    toolbar(site);
    await until(()=>cloudSite().site===site&&!cloudSite().busy);
    const remote=activeView;
    const browser=remote.webContents;
    assert.equal(loadedSites.at(-1),url);
    assert.equal(browser.getURL(),url);
    assert(remote.visible && !remote.prefs.preload && remote.prefs.sandbox && !remote.prefs.nodeIntegration);
    assert.equal(browser.ambientCount,0);
    assert.equal(activeChildCount,0);
    assert.equal(await call('authorizeFolder'),null);
    assert((await request(url,'mainFrame')));
    assert((await request('https://login.example.org/auth','mainFrame')));
    for(const blocked of ['http://127.0.0.1:6787/','https://192.168.2.4/','https://private.invalid/','file:///C:/Users/test','https://localhost/','http://[::1]/','https://x.example.local/']){
      assert(!await request(blocked,'xhr'),blocked);
    }
    toolbar('refresh');assert.equal(browser.reloads,1);
    toolbar('browser');await until(()=>openedLinks.at(-1)===url);
    await browser.loadURL('https://login.example.org/auth');
    toolbar('back');assert.equal(browser.getURL(),url);
    browser.emit('did-fail-load',{},-105,'offline',url,true);
    assert(!remote.visible && cloudSite().error);
    emit.emit('studio:switch',barEvent,'retry');
    assert(remote.visible && !cloudSite().error);
    browser.history=[url];
    toolbar('back');await until(()=>room()==='Canvas');
    assert(remote.prefs.session.persisted);
  }
  assert.equal(localCanvasFlushes-flushBefore,cloudEntries.length);
  assert.equal(persistent.size,cloudEntries.length+1);
  toolbar('workrally');await until(()=>cloudSite().site==='workrally'&&!cloudSite().busy);
  const firstOnline=activeView;
  toolbar('moke');await until(()=>cloudSite().site==='moke'&&!cloudSite().busy);
  assert(firstOnline.webContents.isDestroyed());
  assert.notEqual(firstOnline.prefs.session,activeView.prefs.session);
  toolbar('back');await until(()=>room()==='Canvas');
  toolbar('jimeng');await until(()=>cloudSite().site==='jimeng'&&!cloudSite().busy);
  assert.equal(activeView.prefs.session,persistent.get('persist:workbench-online-jimeng'));
  toolbar('local');await until(()=>room()==='Canvas');
  toolbar('home');await until(()=>room()==='Library');
  key(4);await until(()=>room()==='Canvas');toolbar('neowow');
  await until(()=>cloudSite().site==='neowow'&&!cloudSite().busy);
  toolbar('home');await until(()=>room()==='Library');
  assert.equal(peak,1);
  console.log('PASS seven URL entries, exact host rules, separate sessions, no native bridge, private addresses denied, history, retry, browser target, saved canvas and return home');
  if(offlineSites)return;
  key(8);
  await until(()=>activeView?.prefs.session.persistent==='persist:xx-studio-interactive');
  assert.equal(activeChildCount,0);
  assert.equal(activeView.prefs.preload,undefined);
  const film=activeView.webContents,filmSession=activeView.prefs.session;
  languageRoundtrip(film);
  const visible=(url,resourceType='media')=>new Promise(resolve=>filmSession.webRequest.request({url,resourceType},r=>resolve(!r.cancel)));
  assert(await visible(film.mainFrame.url,'mainFrame'));
  assert(await visible('blob:null/fixture'));
  assert(!await visible('file:///C:/external.txt'));
  assert(!await visible('https://untrusted.invalid/'));
  assert.equal(await call('canvasFolder'),null);
  emit.emit('studio:language',localEvent,'en');
  if(fs.existsSync(path.join(source,'../../common/locale.js')))assert(film.localized.at(-1).includes('__studioLang="en"'));
  emit.emit('studio:language',localEvent,'zh');
  interactiveState='draft';key(6);await until(()=>interactiveFlushes===1);assert(!film.isDestroyed());
  interactiveState='saved';key(6);await until(()=>room()==='Library');
  assert.equal(interactiveFlushes,2);assert(film.isDestroyed()&&filmSession.persisted);
  key(8);await until(()=>activeView?.prefs.session===filmSession);
  key(6);await until(()=>room()==='Library');
  console.log('PASS Ctrl+8 Interactive, persistent local-only view, draft cancellation, awaited save and restore');
  const launch=(...args)=>app.emit('second-instance',{},['studio.exe',...args]);
  launch();await until(()=>homeResets===1);
  const projectA=path.join(profile,'临时 分镜.JINGXU'),projectB=path.join(profile,'临时 画布.suncanvas');
  fs.writeFileSync(projectA,'{}');fs.writeFileSync(projectB,'fixture');
  launch(projectA);await until(()=>room()==='Board'&&boardLaunch);
  assert(boardLaunch.includes(JSON.stringify(projectA)));
  launch();await until(()=>room()==='Library');
  launch(projectB);await until(()=>room()==='Canvas'&&canvasLaunch);
  assert(canvasLaunch.includes('fixture-project'));
  const prior=localCanvasFlushes;
  launch();await until(()=>room()==='Library');
  assert(localCanvasFlushes===prior+1);
  key(7);launch();await until(()=>room()==='Library'&&!studioMessages.at(-1)[1].busy);
  await once(110);assert.equal(room(),'Library');
  console.log('PASS repeated normal launch returns home, explicit projects open Board and Canvas, custom selection IDs retained');
  const job=path.join(profile,'Board','exports','.board-export-abc');
  fs.mkdirSync(job,{recursive:true});fs.writeFileSync(path.join(job,'shot.json'),'{}');
  const worker=await evaluate('render.cjs').startRenderer(path.join(profile,'Board'));
  try{
    const result=await fetch('http://127.0.0.1:'+worker.env.STUDIO_RENDER_PORT+'/render',{method:'POST'});
    assert.equal(result.status,403);
    const relay=path.join(__dirname,source===__dirname?'BoardFrameWorker.py':'release/tools/BoardFrameWorker.py');
    const python=spawn('python3',['-I','-B',relay,job,'320','180','3'],{env:{...process.env,...worker.env}});
    const buffers=[];
    python.stdout.on('data',b=>buffers.push(b));python.stderr.pipe(process.stderr);
    const code=await new Promise(res=>python.on('close',res));
    assert.equal(code,0);
    const stream=Buffer.concat(buffers);
    assert.equal(stream.length,3*(280+4));
    for(let i=0;i<3;i++)assert.equal(stream.readUInt32BE(i*284),280);
    console.log('PASS board helper authenticated stream, frame length prefix and order (simulated JPEG bytes)');
  }finally{worker.close();}
}
test().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}));

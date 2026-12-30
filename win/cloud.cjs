'use strict';
const {BlockList,isIP}=require('node:net');
const {dialog:systemDialog,session,shell,WebContentsView}=require('electron');
const nativeStrings=require('./native-strings.cjs');
const dialog=nativeStrings.wrapped(systemDialog);

const sites=new Map([
  ['libtv',{label:'LibTV',home:'https://www.liblib.tv/',domain:'liblib.tv'}],
  ['neowow',{label:'NeoWoW',home:'https://xwow.neodomain.cn/neo-tv',domain:'xwow.neodomain.cn'}],
  ['jimeng',{label:'即梦',home:'https://jimeng.jianying.com/ai-tool/home?type=image',domain:'jimeng.jianying.com'}],
  ['tapnow',{label:'TapNow',home:'https://tapnow.ai/canvas/projects',domain:'tapnow.ai'}],
  ['higgsfield',{label:'Higgsfield',home:'https://higgsfield.ai/canvas',domain:'higgsfield.ai'}],
  ['workrally',{label:'WorkRally',home:'https://workrally.qq.com/',domain:'workrally.qq.com',exact:true}],
  ['moke',{label:'MOKE AIGC',home:'https://www.mokeaigc.ai/',domain:'www.mokeaigc.ai',exact:true}]
]);

const blocked=new BlockList();
for(const block of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.168.0.0/16','198.18.0.0/15',
  '198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4','::/96',
  '64:ff9b::/96','64:ff9b:1::/48','100::/64','2001:db8::/32','fc00::/7','fe80::/10','fec0::/10','ff00::/8']){
  const [address,bits]=block.split('/');
  blocked.addSubnet(address,Number(bits),isIP(address)===6?'ipv6':'ipv4');
}
function publicIP(value){
  const addr=value.split('%')[0];
  const version=isIP(addr);
  return !!version&&!blocked.check(addr,version===6?'ipv6':'ipv4');
}
function remote(value,socket=false){
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'&&!(socket&&u.protocol==='wss:'))return null;
    const host=u.hostname.toLowerCase().replace(/\.$/,'').replace(/^\[|\]$/g,'');
    if(u.username||u.password||!host||isIP(host)||!host.includes('.')||
       /(?:^|\.)(?:localhost|local|internal|localdomain|lan|home\.arpa)$/.test(host))return null;
    return u;
  }catch{return null;}
}
function linkFor(site,value){
  const provider=sites.get(site);
  if(!provider)return null;
  if(!value||value==='open')return provider.home;
  const u=remote(value);
  if(!u||u.port)return null;
  if(u.hostname===provider.domain)return u.href;
  return !provider.exact&&u.hostname.endsWith('.'+provider.domain)?u.href:null;
}
function networkRules(partition,active){
  const pending=new Map();
  async function publicHost(host){
    if(!pending.has(host)){
      const check=partition.resolveHost(host).then(result=>
        result.endpoints.length>0&&result.endpoints.every(e=>publicIP(e.address))
      ).catch(()=>false).finally(()=>pending.delete(host));
      pending.set(host,check);
    }
    return pending.get(host);
  }
  async function allowed(details){
    if(!active())return false;
    const top=details.resourceType==='mainFrame';
    if(!top && (details.url.startsWith('data:')||details.url.startsWith('blob:https://')||details.url==='about:blank'))return true;
    const url=remote(details.url,details.resourceType==='webSocket');
    return !!url&&await publicHost(url.hostname)&&active();
  }
  partition.webRequest.onBeforeRequest((details,callback)=>{
    allowed(details).then(ok=>callback({cancel:!ok}),()=>callback({cancel:true}));
  });
  return publicHost;
}

// Each site gets a persistent cookie jar. No page preload, filesystem IPC or local service
// is installed in these views. Approval of an ordinary file upload stays with the OS picker.
function mount(current,owner,{preferences,secureSession,shortcut,resize,report}){
  const site=sites.get(current.site);
  const partition=session.fromPartition('persist:workbench-online-'+current.site);
  current.session=partition;
  secureSession(partition);
  const isActive=()=>!current.stopped;
  const publicHost=networkRules(partition,isActive);
  const view=new WebContentsView({webPreferences:{...preferences,session:partition,
    navigateOnDragDrop:false,safeDialogs:true,disableDialogs:false}});
  current.view=view;
  const wc=view.webContents;
  view.setVisible(false);
  owner.contentView.addChildView(view);
  resize();shortcut(wc);
  const history=wc.navigationHistory;
  const notice=(message='',error=false)=>{
    if(!isActive())return;
    current.notice=message;current.failed=error;
    report();
  };
  const offline=()=>{
    if(!isActive())return;
    view.setVisible(false);
    notice('暂时无法载入 '+site.label+' 在线画布。请检查网络后重试，或在浏览器中打开。',true);
  };
  const show=()=>{
    if(!isActive()||wc.isDestroyed()||!remote(wc.getURL()))return;
    current.loaded=true;
    current.targetURL=wc.getURL();
    view.setVisible(true);wc.focus();notice();
  };
  function navigate(href){
    const url=remote(href);
    if(!isActive()||!url)return;
    current.targetURL=url.href;
    view.setVisible(false);
    notice('正在连接 '+site.label+'…');
    wc.loadURL(url.href).catch(error=>{if(error.errno!==-3&&error.code!=='ERR_ABORTED')offline();});
  }
  wc.on('did-finish-load',show);
  wc.on('did-fail-load',(_event,code,_message,_url,top)=>{if(top&&code!==-3)offline();});
  wc.on('render-process-gone',offline);
  wc.on('will-navigate',(event,url)=>{if(!remote(url))event.preventDefault();});
  wc.on('will-redirect',(event,url,_isInPlace,isMainFrame)=>{
    if(isMainFrame&&!remote(url))event.preventDefault();
  });
  wc.setWindowOpenHandler(({url})=>{
    if(remote(url))setImmediate(()=>navigate(url));
    return {action:'deny'};
  });
  const download=(event,item,contents)=>{
    const href=item.getURL();
    if(!isActive()||contents!==wc||!(remote(href)||href.startsWith('blob:https://')||href.startsWith('data:'))){
      event.preventDefault();return;
    }
    current.downloads++;
    item.once('done',(_event,state)=>{
      current.downloads--;
      if(state==='interrupted'&&isActive())dialog.showMessageBox(owner,{message:'在线文件下载中断，请重试。',buttons:['知道了']});
    });
  };
  partition.on('will-download',download);
  current.detachOnline=()=>{
    partition.removeListener('will-download',download);
    partition.flushStorageData();
    partition.cookies.flushStore().catch(()=>{});
    partition.webRequest.onBeforeRequest((_request,callback)=>callback({cancel:true}));
  };
  current.goBack=()=>{
    if(wc.isDestroyed()||!history.canGoBack())return false;
    history.goBack();return true;
  };
  current.reload=()=>{
    if(current.failed||!current.loaded||!remote(wc.getURL()))navigate(current.targetURL);
    else wc.reload();
  };
  current.openBrowser=async()=>{
    const target=remote(!current.failed&&wc.getURL())||remote(current.targetURL)||remote(site.home);
    if(target&&await publicHost(target.hostname)&&isActive())await shell.openExternal(target.href);
    else if(isActive())await shell.openExternal(site.home);
  };
  navigate(current.targetURL);
}
async function mayClose(current,owner){
  const wc=current.view.webContents;
  if(wc.isDestroyed())return true;
  return new Promise(resolve=>{
    const done=ok=>{
      wc.removeListener('destroyed',destroyed);
      wc.removeListener('will-prevent-unload',prevent);
      resolve(ok);
    };
    const destroyed=()=>done(true);
    const prevent=event=>{
      const leave=dialog.showMessageBoxSync(owner,{type:'question',title:'洗小土影视工作台',
        message:'在线画布提示有内容尚未保存，是否离开？',buttons:['留在画布','仍然离开'],
        defaultId:0,cancelId:0,noLink:true});
      if(leave===1)event.preventDefault();
      else done(false);
    };
    wc.once('destroyed',destroyed);
    wc.once('will-prevent-unload',prevent);
    wc.close({waitForBeforeUnload:true});
  });
}
module.exports={sites,linkFor,mount,mayClose,networkRules,remote};

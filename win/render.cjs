'use strict';
const {BrowserWindow, session} = require('electron');
const {randomBytes} = require('node:crypto');
const {createServer} = require('node:http');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {Buffer} = require('node:buffer');

const framePage = path.join(__dirname,'worker.html');
const ui = path.resolve(__dirname,'../../modules/Board/ui');
const allowed = new Set([framePage,path.join(__dirname,'worker.js'),
  ...['stage-anim','stage-paths','stage-pose','stage-models','gait-cycles','gait','motion','renderer']
    .map(file=>path.join(ui,file+'.js'))].map(file=>pathToFileURL(file).href));

async function readFile(folder,name,limit) {
  const file=path.join(folder,name);
  const stat=await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size>limit) throw Error('分镜素材格式或大小不符合要求。');
  return fs.readFile(file);
}

async function parseRequest(req,folder) {
  const parts=[];
  let length=0;
  for await(const bytes of req){
    length+=bytes.length;
    if (length>16384) throw Error('任务信息过长。');
    parts.push(bytes);
  }
  const {root,width,height,count}=JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (typeof root!=='string' || !path.isAbsolute(root) ||
      !/^\.board-export-[a-z0-9_-]+$/i.test(path.basename(root)) ||
      ![width,height,count].every(Number.isSafeInteger) ||
      width<64 || width>3840 || height<64 || height>3840 || count<1 || count>216000) {
    throw Error('无效的分镜导出任务。');
  }
  const base=await fs.realpath(path.join(folder,'exports'));
  const job=await fs.realpath(root);
  if (path.relative(base,path.dirname(job))!=='' || !/^\.board-export-[a-z0-9_-]+$/i.test(path.basename(job))) {
    throw Error('任务目录无效。');
  }
  const shot=JSON.parse(await readFile(job,'shot.json',16*1024*1024));
  const file=(await fs.readdir(job)).find(name=>/^reference\.(jpg|png|webp|gif|jpeg)$/i.test(name));
  let picture='';
  if (file) {
    const ext=path.extname(file).slice(1).toLowerCase();
    picture='data:image/'+(ext==='jpg'?'jpeg':ext)+';base64,'+(await readFile(job,file,64*1024*1024)).toString('base64');
  }
  return {shot,width,height,count,picture};
}

async function startRenderer(folder) {
  const key=randomBytes(32).toString('hex');
  const pages=new Set();
  const partition=session.fromPartition('render-'+randomBytes(12).toString('hex'),{cache:false});
  partition.setPermissionRequestHandler((_wc,_perm,callback)=>callback(false));
  partition.webRequest.onBeforeRequest((details,callback)=>callback({
    cancel:!allowed.has(details.url) && !details.url.startsWith('data:image/')
  }));
  const service=createServer(async(req,res)=>{
    let win;
    try {
      if (req.url!=='/render'||req.method!=='POST'||req.headers.origin!==undefined||
          req.headers['x-studio-render']!==key||req.headers.host!=='127.0.0.1:'+service.address()?.port) {
        res.writeHead(403).end();
        return;
      }
      const {shot,width,height,count,picture}=await parseRequest(req,folder);
      if (res.destroyed) return;
      win=new BrowserWindow({show:false,width:640,height:360,webPreferences:{
        session:partition,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,
        backgroundThrottling:false,devTools:false,webviewTag:false,spellcheck:false
      }});
      pages.add(win);
      win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      win.webContents.on('will-navigate',event=>event.preventDefault());
      res.once('close',()=>{ if(!win.isDestroyed())win.destroy(); });
      await win.loadFile(framePage);
      const run=code=>win.webContents.executeJavaScript(code);
      await run('window.prepare(...JSON.parse('+JSON.stringify(JSON.stringify([shot,width,height,picture]))+'))');
      res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});
      for(let i=0;i<count&&!res.destroyed;i++){
        const progress=count===1 ? 0 : i/(count-1);
        const frame=Buffer.from(await run('window.renderFrame('+progress+')'),'base64');
        if(frame.length<200||frame.length>32*1024*1024)throw Error('分镜帧数据无效。');
        const header=Buffer.alloc(4);
        header.writeUInt32BE(frame.length);
        res.write(header);
        if(!res.write(frame))await new Promise(resolve=>{
          const resume=()=>{res.off('drain',resume);res.off('close',resume);resolve();};
          res.once('drain',resume);res.once('close',resume);
        });
      }
      if(!res.destroyed)res.end();
    } catch(error){
      if(!res.headersSent)res.writeHead(400).end('分镜导出失败。'+error.message.slice(0,200));
      else res.destroy();
    } finally{
      if(win){pages.delete(win);if(!win.isDestroyed())win.destroy();}
    }
  });
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  return {
    env:{STUDIO_RENDER_KEY:key,STUDIO_RENDER_PORT:String(service.address().port)},
    close(){service.close();service.closeAllConnections();for(const page of pages)if(!page.isDestroyed())page.destroy();}
  };
}
module.exports={startRenderer};

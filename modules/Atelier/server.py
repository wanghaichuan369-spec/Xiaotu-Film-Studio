"""Atelier Canvas for Workbench. Static assets and private, per-user project storage."""
import argparse
import contextlib
import hashlib
import http.cookies
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import json
import mimetypes
import model_transport
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import stat
import subprocess
import tempfile
import threading
from urllib.parse import urlsplit,parse_qs,unquote

import sys as _ccsys
_ccroot=Path(__file__).resolve().parent.parent
_ccsys.path.insert(0,str(_ccroot/'common' if (_ccroot/'common/canvas_agent.py').is_file() else _ccroot.parent/'common'))
from canvas_agent import Bridge as CanvasBridge
from canvas_folders import Folders
import sys as _ccsys
_ccroot=Path(__file__).resolve().parent.parent
_ccsys.path.insert(0,str(_ccroot/'common' if (_ccroot/'common/canvas_agent.py').is_file() else _ccroot.parent/'common'))
from canvas_agent import Bridge as CanvasBridge
UI=Path(__file__).resolve().with_name('ui')
MIMES={'.js':'application/javascript','.mjs':'application/javascript','.wasm':'application/wasm',
       '.json':'application/json','.html':'text/html','.css':'text/css','.svg':'image/svg+xml',
       '.woff2':'font/woff2','.webp':'image/webp','.glb':'model/gltf-binary','.mp4':'video/mp4',
       '.hdr':'application/octet-stream','.x-wav':'audio/wav','.wave':'audio/wav','.wav':'audio/wav',
       '.quicktime':'video/quicktime','.mpeg':'audio/mpeg','.m4a':'audio/mp4','.mov':'video/quicktime','.webm':'video/webm'}
CSP=("default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; object-src 'none'; "
     "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; "
     "font-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' data: blob: https:; "
     "frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'none'")

def local_path(base,raw):
    if not raw or len(raw)>4096 or '\\' in raw or ':' in raw or '\x00' in raw:
        raise ValueError('位置无效。')
    path=base
    for part in raw.split('/'):
        if part in ('','.','..') or len(part)>255 or part.endswith((' ','.')) or (os.name=='nt' and os.path.isreserved(part)):
            raise ValueError('名称无效。')
        path/=part
        try:info=path.lstat()
        except FileNotFoundError:continue
        if stat.S_ISLNK(info.st_mode) or getattr(info,'st_file_attributes',0)&0x400:
            raise ValueError('无法读写链接。')
    if not path.resolve().is_relative_to(base):raise ValueError('位置无效。')
    return path

class Server(ThreadingHTTPServer):
    daemon_threads=True
    request_queue_size=96
    def __init__(self,data):
        self.data=data.resolve()
        self.canvasBridge=CanvasBridge(self,self.data.parent)
        self.studioFolders=Folders(self)
        self.canvasBridge=CanvasBridge(self,self.data.parent)
        self.files=self.data/'projects'
        self.files.mkdir(parents=True,exist_ok=True,mode=0o700)
        self.config=self.data/'preferences.json'
        self.scratch=self.data/'staging'
        self.scratch.mkdir(exist_ok=True,mode=0o700)
        for p in self.scratch.glob('upload-*.tmp'):
            with contextlib.suppress(OSError):p.unlink()
        self.lock=threading.RLock()
        self.posters=threading.BoundedSemaphore(2)
        self.token=secrets.token_hex(32)
        self.session=secrets.token_hex(32)
        self.model_grants={}
        super().__init__(('127.0.0.1',0),Handler)
        self.host='127.0.0.1:'+str(self.server_port)
        self.cookie='atelier_'+str(self.server_port)
        self.origin='http://'+self.host

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def begin(self,status,mime,n,extra=None,csp=None):
        self.send_response(status)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(n))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('Content-Security-Policy',csp or "default-src 'none'; sandbox")
        for k,v in (extra or {}).items():self.send_header(k,v)
        self.end_headers()

    def json(self,data,code=200):
        buf=json.dumps(data,ensure_ascii=False,separators=(',',':')).encode('utf8')
        self.begin(code,'application/json; charset=utf-8',len(buf))
        if self.command!='HEAD':self.wfile.write(buf)

    def file(self,path,public=False):
        if not path.is_file():raise FileNotFoundError()
        mime=MIMES.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
        if not public and not (mime.startswith(('audio/','video/','image/')) and mime!='image/svg+xml'):
            mime='application/octet-stream'
        with path.open('rb') as f:
            size=os.fstat(f.fileno()).st_size
            start,stop,code=0,size-1,200
            hdr={'Accept-Ranges':'bytes'}
            req=self.headers.get('Range')
            if req:
                m=re.fullmatch(r'bytes=(\d*)-(\d*)',req)
                if m and (m[1] or m[2]):
                    start=int(m[1]) if m[1] else max(0,size-int(m[2]))
                    if m[1] and m[2]:stop=min(stop,int(m[2]))
                else:start=size
                if start>stop:return self.begin(416,mime,0,{'Content-Range':f'bytes */{size}'})
                code=206;hdr['Content-Range']=f'bytes {start}-{stop}/{size}'
            left=stop-start+1
            policy=CSP if public else None
            if public and path.suffix=='.html' and path.parent!=UI:
                policy=CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'")
            self.begin(code,mime,left,hdr,policy)
            if self.command=='HEAD':return
            f.seek(start)
            while left:
                data=f.read(min(left,1024**2))
                if not data:break
                self.wfile.write(data)
                left-=len(data)

    def write(self,path,preferences=False):
        size=int(self.headers.get('Content-Length','0'))
        if 'Transfer-Encoding' in self.headers or not 0<=size<=(16*1024**2 if preferences else 16*1024**3):
            raise ValueError('写入大小无效。')
        if not path.parent.is_dir():raise FileNotFoundError()
        tmp=None
        try:
            with tempfile.NamedTemporaryFile(prefix='upload-',suffix='.tmp',dir=self.server.scratch,delete=False) as stream:
                tmp=Path(stream.name)
                while size:
                    block=self.rfile.read(min(size,1024**2))
                    if not block:raise ValueError('内容接收中断。')
                    stream.write(block)
                    size-=len(block)
                stream.flush();os.fsync(stream.fileno())
            if preferences:
                prefs=json.loads(tmp.read_bytes())
                if not isinstance(prefs,dict) or any(not isinstance(v,str) for v in prefs.values()):
                    raise ValueError('设置格式无效。')
            with self.server.lock:os.replace(tmp,path)
        finally:
            if tmp:tmp.unlink(missing_ok=True)
        return self.json({'ok':True})

    def poster(self,path):
        if path.suffix.lower() not in {'.mp4','.mov','.quicktime','.webm','.mkv','.m4v','.avi','.mpg','.mpeg','.mxf'}:
            raise ValueError('请选择视频文件。')
        status=path.stat()
        identity=hashlib.sha256(os.fsencode(path)+str((status.st_size,status.st_mtime_ns)).encode()).hexdigest()
        executable=os.environ.get('STUDIO_FFMPEG') or shutil.which('ffmpeg')
        if not executable:raise ValueError('本机视频解码器不可用。')
        with self.server.posters:
            directory=self.server.data/'poster-cache'
            directory.mkdir(mode=0o700,exist_ok=True)
            out=directory/(identity+'.jpg')
            if not out.exists():
                with tempfile.TemporaryDirectory(dir=directory) as tmp:
                    frame=Path(tmp)/'preview.jpg'
                    try:
                        subprocess.run([executable,'-hide_banner','-loglevel','error','-nostdin',
                            '-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,avi,mpeg,mxf',
                            '-i',str(path),'-map','0:V:0','-frames:v','1','-vf',
                            'scale=512:512:force_original_aspect_ratio=decrease','-threads','2',
                            '-q:v','4',str(frame)],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),
                            timeout=40,check=True)
                    except subprocess.SubprocessError as e:raise ValueError('视频封面生成失败。') from e
                    if not frame.exists():raise ValueError('无法提取视频封面。')
                    os.replace(frame,out)
                cached=sorted(directory.glob('*.jpg'),key=lambda f:f.stat().st_mtime,reverse=True)
                for stale in cached[400:]:
                    with contextlib.suppress(OSError):stale.unlink()
            return self.file(out)

    def filesystem(self,args,post):
        app=self.server
        raw=args.get('path','')
        if raw!='Atelier' and not raw.startswith('Atelier/'):raise ValueError('只能访问画布工作目录。')
        path=local_path(app.files,raw)
        op=args.get('op','')
        if not post:
            if op=='read':return self.file(path)
            if op=='poster':return self.poster(path)
            if op=='stat':
                info=path.stat()
                return self.json({'kind':'directory' if path.is_dir() else 'file','size':info.st_size,'mtime':info.st_mtime_ns//1000000})
            if op=='list':
                with os.scandir(path) as listing:
                    rows=[{'name':item.name,'kind':'directory' if item.is_dir(follow_symlinks=False) else 'file'}
                          for item in listing if not item.is_symlink() and item.name!='.DS_Store']
                return self.json({'entries':rows})
            raise ValueError('读取参数无效。')
        if op=='write':
            if path.is_dir():raise FileExistsError()
            return self.write(path)
        with app.lock:
            if op=='mkdir':path.mkdir(mode=0o700,exist_ok=True)
            elif op=='touch':
                if path.is_dir():raise FileExistsError()
                if not path.exists():path.touch(mode=0o600,exist_ok=False)
            elif op=='delete' and raw!='Atelier':
                if path.is_dir():
                    if args.get('recursive')=='1':shutil.rmtree(path)
                    else:path.rmdir()
                else:path.unlink()
            else:raise ValueError('写入参数无效。')
        return self.json({'ok':True})

    def route(self):
        app=self.server
        url=urlsplit(self.path)
        if url.scheme or url.netloc or self.headers.get_all('Host')!=[app.host]:
            return self.json({'error':'仅供本地工作台使用。'},403)
        post=self.command=='POST'
        source=self.headers.get('Origin')
        if url.path=='/api/canvas-folders/grant':return app.studioFolders.handle(self,'grant')
        if url.path=='/api/canvas-agent/call':return app.canvasBridge.handle(self,'call',True)
        if source and source!=app.origin or post and source!=app.origin:
            return self.json({'error':'请求来源无效。'},403)
        args={k:v[-1] for k,v in parse_qs(url.query).items()}
        if url.path=='/launch' and self.command=='GET':
            with app.lock:
                token=args.get('k','')
                if token and token.isascii() and secrets.compare_digest(token,app.token):
                    app.token=''
                    return self.begin(303,'text/plain',0,{'Location':'/','Set-Cookie':
                          app.cookie+'='+app.session+'; Path=/; HttpOnly; SameSite=Strict'})
        cookies=http.cookies.SimpleCookie(self.headers.get('Cookie',''))
        c=cookies.get(app.cookie)
        if not c or not secrets.compare_digest(c.value,app.session):
            return self.json({'error':'请重新打开 Atelier。'},403)
        if url.path.startswith('/api/canvas-folders/'):return app.studioFolders.handle(self,url.path.split('/')[-1],args)
        if url.path.startswith('/api/canvas-agent/'):return app.canvasBridge.handle(self,url.path.split('/')[-1])
        if post and url.path in ('/workbench/model/allow','/workbench/model/send'):
            return model_transport.handle(self,url.path)
        if url.path=='/workbench/fs':return self.filesystem(args,post)
        if url.path=='/workbench/settings':
            if post:return self.write(app.config,True)
            return self.json(json.loads(app.config.read_bytes()) if app.config.exists() else {})
        if not post and url.path=='/workbench/library':
            from studio_index import search
            kind=args.get('kind','image')
            if kind not in ('video','image','audio'):raise ValueError('素材类型无效。')
            result=search(args.get('q',''),kind,offset=int(args.get('offset','0')),limit=30)
            return self.json({'total':result['total'],'items':[{k:item[k] for k in ('id','name','size','kind','tags')} for item in result['items']]})
        if not post and re.fullmatch('/workbench/media/[a-f0-9]{32}',url.path):
            from studio_index import lookup
            item=lookup(url.path.split('/')[-1])
            if item['kind'] not in ('image','audio','video'):raise ValueError('请使用已授权的媒体文件。')
            return self.file(Path(item['path']))
        if post:raise ValueError('不支持该请求。')
        sub=unquote(url.path[1:]) or 'index.html'
        return self.file(local_path(UI,sub),True)

    def do_GET(self):
        try:self.route()
        except (BrokenPipeError,ConnectionResetError):pass
        except FileNotFoundError:self.json({'error':'文件不存在。'},404)
        except (NotADirectoryError,IsADirectoryError,FileExistsError):self.json({'error':'路径类型不匹配。'},409)
        except (TypeError,ValueError,http.cookies.CookieError):self.json({'error':'所选路径或请求无效。'},400)
        except OSError:self.json({'error':'请检查存储位置和剩余空间。'},500)
    do_HEAD=do_POST=do_GET

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--data',type=Path,required=True)
    p.add_argument('--parent',type=int)
    opts=p.parse_args()
    done=threading.Event()
    signal.signal(signal.SIGTERM,lambda *_:done.set())
    signal.signal(signal.SIGINT,lambda *_:done.set())
    with Server(opts.data) as service:
        print(service.origin+'/launch?k='+service.token,flush=True)
        threading.Thread(target=service.serve_forever,kwargs={'poll_interval':.12},daemon=True).start()
        while not done.wait(.4):
            if opts.parent and os.getppid()!=opts.parent:break
        service.shutdown()

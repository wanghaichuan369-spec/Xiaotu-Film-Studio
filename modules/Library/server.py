"""Loopback-only library, with separate native authorization and scoped browser sessions."""
import argparse
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.cookies import SimpleCookie
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import signal
import threading
from urllib.parse import parse_qs, urlsplit
from studio_index import Scanner, lookup, open_media, register, register_files, annotate, dashboard, reveal, search

UI=Path(__file__).with_name('ui')
FILES={'/':'index.html','/library.js':'library.js','/library.css':'library.css','/icons.svg':'icons.svg'}
FILES['/studio-mark.png']='studio-mark.png'
FILES.update({'/stage.js':'stage.js', '/stage.css':'stage.css'})
import studio_index
import showcase
import preferences
from skill_scan import SkillScan
FILES.update({'/settings.js':'settings.js','/settings.css':'settings.css'})
FILES.update({'/reel.js':'reel.js','/reel.css':'reel.css'})
motion=Path(studio_index.__file__).resolve().with_name('ambient.js')
if motion.is_file():FILES['/ambient.js']=motion
TYPES={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif',
       '.webp':'image/webp','.avif':'image/avif','.mp4':'video/mp4','.mov':'video/quicktime',
       '.webm':'video/webm','.m4v':'video/mp4','.mp3':'audio/mpeg','.wav':'audio/wav',
       '.m4a':'audio/mp4','.flac':'audio/flac','.ogg':'audio/ogg','.aac':'audio/aac'}

class LibraryHTTP(ThreadingHTTPServer):
    daemon_threads=True
    def __init__(self):
        super().__init__(('127.0.0.1',0),Handler)
        self.origin='http://127.0.0.1:'+str(self.server_port)
        self.handshake=secrets.token_hex(32)
        self.session=secrets.token_hex(32)
        self.name='sst_media_'+str(self.server_port)
        self.check_lock=threading.Lock()
        self.scanner=Scanner()
        self.skills=SkillScan()
        showcase.configure()
        self.grant=os.environ.pop('STUDIO_GRANT_KEY','')
        self.guard=threading.Lock()

    def server_close(self):
        if hasattr(self,'scanner'):self.scanner.close()
        super().server_close()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass

    def headers_for(self,code,mime,size,extra=None):
        self.send_response(code)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(size))
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Cache-Control','no-store')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        for k,v in (extra or {}).items():self.send_header(k,v)
        self.end_headers()

    def json(self,obj,status=200):
        data=json.dumps(obj,ensure_ascii=False).encode()
        self.headers_for(status,'application/json; charset=utf-8',len(data))
        if self.command!='HEAD':self.wfile.write(data)

    def body(self):
        n=int(self.headers.get('Content-Length','0'))
        if self.headers.get_content_type()!='application/json' or not 0<n<2*1024*1024:
            raise ValueError('请求无效。')
        value=json.loads(self.rfile.read(n))
        if not isinstance(value,dict):raise ValueError('请求无效。')
        return value

    def preview(self,key):
        row=lookup(key)
        file=Path(row['path'])
        mime=TYPES.get(file.suffix.lower())
        if not mime:return self.json({'error':'请用系统播放器打开此格式。'},415)
        with file.open('rb') as source:
            size=os.fstat(source.fileno()).st_size
            first,last,code=0,size-1,200
            extra={'Accept-Ranges':'bytes'}
            spec=self.headers.get('Range')
            if spec:
                parts=re.fullmatch(r'bytes=(\d*)-(\d*)',spec)
                if parts and any(parts.groups()):
                    first=int(parts[1]) if parts[1] else max(0,size-int(parts[2]))
                    if parts[1] and parts[2]:last=min(last,int(parts[2]))
                else:first=size
                if first>last:return self.headers_for(416,mime,0,{'Content-Range':f'bytes */{size}'})
                code=206
                extra['Content-Range']=f'bytes {first}-{last}/{size}'
            remaining=last-first+1
            self.headers_for(code,mime,remaining,extra)
            if self.command=='HEAD':return
            source.seek(first)
            while remaining:
                part=source.read(min(256*1024,remaining))
                if not part:break
                self.wfile.write(part)
                remaining-=len(part)

    def route(self):
        app=self.server
        loc=urlsplit(self.path)
        q=parse_qs(loc.query)
        get=lambda name,default='':q.get(name,[default])[0]
        post=self.command=='POST'
        if self.headers.get('Host')!=app.origin[7:]:
            return self.json({'error':'地址无效。'},403)
        if post and loc.path in ('/native/grant','/native/files'):
            token=self.headers.get('X-Studio-Grant','')
            if not app.grant or not hmac.compare_digest(token,app.grant):
                return self.json({'error':'请从系统对话框选择文件夹。'},403)
            data=self.body()
            if loc.path=='/native/files':
                with app.scanner.lock:return self.json(register_files(data.get('paths')))
            if not isinstance(data.get('path'),str):raise ValueError('请选择文件夹。')
            with app.scanner.lock:
                key=register(data['path'])
                app.scanner.refresh(key)
            return self.json({'ok':True,'id':key})
        if loc.path=='/launch' and not post:
            with app.guard:
                if app.handshake and get('k').isascii() and hmac.compare_digest(get('k'),app.handshake):
                    app.handshake=''
                    return self.headers_for(303,'text/plain',0,{'Location':'/','Set-Cookie':
                        f'{app.name}={app.session}; HttpOnly; SameSite=Strict; Path=/'})
        cookies=SimpleCookie(self.headers.get('Cookie',''))
        current=cookies.get(app.name)
        if not current or not hmac.compare_digest(current.value,app.session) or (post and self.headers.get('Origin')!=app.origin):
            return self.json({'error':'请重新打开本地素材。'},403)
        if post:
            data=self.body()
            key=data.get('id','')
            if not isinstance(key,str):raise ValueError('编号无效。')
            if loc.path=='/api/skills/scan':
                return self.json(app.skills.start(data))
            if loc.path=='/api/preferences':
                return self.json(preferences.save(data))
            if loc.path in ('/api/preferences/config','/api/preferences/check'):
                from canvas_agent import home_agent_config, home_agent_check
                client=data.get('client')
                if loc.path.endswith('/config'):
                    return self.json({'mcpServers':{'workbench_canvas':home_agent_config(client)}})
                if not app.check_lock.acquire(blocking=False):
                    return self.json({'error':'正在自检。'},409)
                try:
                    return self.json({'tools':home_agent_check(client)})
                finally:
                    app.check_lock.release()
            if loc.path=='/api/reel/volume':
                if type(data.get('mute'))!=bool or type(data.get('volume'))!=int or not 0<=data['volume']<=100:raise ValueError('音量无效')
                with studio_index.connect() as db:
                    db.executemany('INSERT OR REPLACE INTO home_options(key,value) VALUES(?,?)',[('mute',int(data['mute'])),('volume',data['volume'])])
                return self.json({'ok':True})
            if loc.path=='/api/reel':
                with app.scanner.lock:showcase.save(data)
                return self.json({'ok':True})
            if loc.path=='/api/reel/files':return self.json({'items':showcase.metadata(data.get('ids'))})
            if loc.path=='/api/organize':return self.json(annotate(data))
            if loc.path=='/api/clear':
                if data.get('confirm') is not True or not isinstance(data.get('ids'),list):
                    raise ValueError('请先确认清除全部检索结果。')
                result=app.scanner.clear_all(data['ids'])
                showcase.clear()
                return self.json(result)
            if loc.path=='/api/refresh':app.scanner.refresh(key)
            elif loc.path in ('/api/remove','/api/pause','/api/resume'):app.scanner.change(key,loc.path.split('/')[-1])
            elif loc.path=='/api/reveal':reveal(lookup(key)['path'])
            elif loc.path=='/api/open':open_media(lookup(key)['path'])
            else:return self.json({'error':'操作无效。'},404)
            return self.json({'ok':True})
        if loc.path=='/api/skills/scan':return self.json(app.skills.status())
        if loc.path=='/api/preferences':
            return self.json({'values':preferences.load(),'defaults':preferences.DEFAULTS})
        if loc.path=='/api/reel':return self.json(showcase.catalog())
        if re.fullmatch('/poster/[a-f0-9]{32}',loc.path):
            body=showcase.poster(loc.path.split('/')[-1],get('wide')=='1')
            self.headers_for(200,'image/jpeg',len(body))
            if self.command!='HEAD':self.wfile.write(body)
            return
        if loc.path in FILES:
            file=UI/FILES[loc.path]
            content=file.read_bytes()
            media={'.png':'image/png','.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.jpg':'image/jpeg'}
            self.headers_for(200,media[file.suffix]+('' if file.suffix=='.png' else '; charset=utf-8'),len(content))
            if self.command!='HEAD':self.wfile.write(content)
            return
        if loc.path=='/api/state':return self.json({'folders':app.scanner.state()})
        if loc.path=='/api/dashboard':return self.json(dashboard(get('month')))
        if loc.path=='/api/search':
            return self.json(search(get('q'),get('kind'),get('folder'),int(get('offset',0)),
                                    star=get('star')=='1',tag=get('tag'),day=get('day'),sort=get('sort'),ident=get('id')))
        if re.fullmatch(r'/preview/[0-9a-f]{32}',loc.path):return self.preview(loc.path.split('/')[-1])
        return self.json({'error':'未找到资源。'},404)

    def do_GET(self):
        try:self.route()
        except (ConnectionResetError,BrokenPipeError):pass
        except (ValueError,TypeError) as error:self.json({'error':str(error)},400)
        except (OSError,RuntimeError):self.json({'error':'无法读取，请检查目录权限及磁盘连接。'},409)
        except Exception:self.json({'error':'检索服务暂不可用，请重新打开本地素材。'},500)
    do_HEAD=do_POST=do_GET

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--data',required=True)
    parser.add_argument('--parent',type=int)
    opts=parser.parse_args()
    done=threading.Event()
    signal.signal(signal.SIGTERM,lambda *_:done.set())
    signal.signal(signal.SIGINT,lambda *_:done.set())
    with LibraryHTTP() as app:
        print(app.origin+'/launch?k='+app.handshake,flush=True)
        threading.Thread(target=app.serve_forever,kwargs={'poll_interval':.2},daemon=True).start()
        while not done.wait(.5):
            if opts.parent and os.getppid()!=opts.parent:break
        app.shutdown()

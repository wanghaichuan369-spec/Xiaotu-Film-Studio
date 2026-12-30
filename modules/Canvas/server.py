"""Authenticated loopback service for the native workspace's canvas module."""
import argparse
import base64
import http.client
import importlib.util
import io
import contextlib
import hmac
import http.cookies
import http.server
import json
import mimetypes
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sqlite3
import sys
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path
from store import Fault, MAX_ARCHIVE, MAX_DOC, MAX_FILE, Store
from media_ops import Media
from workflow_presets import workflows
from storyboard import handoff
from cloud_projects import ProjectReader
from agent_session import AgentDesk
from timeline import timeline_request
from official_tools import OfficialTools
from foreground import cutout
from av_finish import av_request
from review import Screening, pack as review_package
from shot_analysis import ShotAnalysis

import sys as _ccsys
_ccroot=Path(__file__).resolve().parent.parent
_ccsys.path.insert(0,str(_ccroot/'common' if (_ccroot/'common/canvas_agent.py').is_file() else _ccroot.parent/'common'))
from canvas_agent import Bridge as CanvasBridge
from canvas_folders import Folders
import sys as _ccsys
_ccroot=Path(__file__).resolve().parent.parent
_ccsys.path.insert(0,str(_ccroot/'common' if (_ccroot/'common/canvas_agent.py').is_file() else _ccroot.parent/'common'))
from canvas_agent import Bridge as CanvasBridge
UI=Path(__file__).resolve().parent/'ui'
COOKIE='sun_canvas_session_'
PROJECT=r'([0-9a-f]{32})'
ASSET=r'([0-9a-f]{64})'


def param_int(value, label, minimum=0, maximum=2**53):
    try:
        result=int(value)
        if not minimum<=result<=maximum:raise ValueError
        return result
    except (TypeError,ValueError,OverflowError):raise Fault(label+'无效。')


def disposition(name, attach=True):
    return ('attachment' if attach else 'inline')+"; filename*=UTF-8''"+urllib.parse.quote(name,safe='')



# Profiles are private to this installation, outside all project and asset records.
# Only a reviewed, short-lived ticket can submit a single generation request.
class CanvasModels:
    PATHS={'text':'chat/completions','script':'chat/completions','image':'images/generations',
           'video':'videos','audio':'audio/speech'}
    AUTH={'bearer':'Authorization','raw':'Authorization','x-api-key':'x-api-key','api-key':'api-key'}
    FIELDS=('name','modelId','url','protocol','auth','voice','template','result','poll','taskId','state','download')
    TEXT='choices.0.message.content,output_text,output.0.content.0.text,choices.0.text,data.text,text,result.text,result'
    MEDIA=('data.0.b64_json,data.0.url,video_url,image_url,audio_url,url,b64_json,output.url,result.url,'
           'data.url,data.image_url,data.video_url,data.audio_url,data.b64_json,data.audio,data.0,'
           'output.0.url,output.0,images.0.url,images.0,image,video,audio,output,result,data')
    def __init__(self,app):
        self.app=app
        self.path=app.store.root/'custom-api.json'
        self.lock=threading.Lock()
        self.tickets={}
        self.running={}
        self.transport=None

    def relay(self):
        if self.transport is None:
            src=Path(__file__).resolve().parent.parent/'Atelier'/'model_transport.py'
            if not src.is_file():raise Fault('未安装模型连接组件，请更新工作台。',503)
            spec=importlib.util.spec_from_file_location('canvas_model_transport',src)
            self.transport=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.transport)
        return self.transport

    def read(self):
        if not self.path.exists():return {}
        with self.path.open(encoding='utf-8') as f:return json.load(f)

    def write(self,models):
        # NamedTemporaryFile is private (0600 on macOS), even before the atomic rename.
        with tempfile.NamedTemporaryFile('w',dir=self.path.parent,encoding='utf-8',delete=False) as f:
            tmp=Path(f.name)
            try:json.dump(models,f,ensure_ascii=False)
            except Exception:
                f.close()
                tmp.unlink(missing_ok=True)
                raise
        try:os.replace(tmp,self.path)
        finally:tmp.unlink(missing_ok=True)

    def address(self,url):
        if not url.isascii():raise Fault('地址中请使用 URL 编码。')
        return self.relay().address(url,self.app.server_port)

    def save(self,items,data,kind,key):
        prev=items.get(key,{})
        m={k:str(data.get(k) or '').strip() for k in self.FIELDS}
        if not m['modelId'] or not m['url']:raise Fault('请填写接口地址及模型 ID。')
        if len(m['template'])>65536 or any(len(v)>4096 for k,v in m.items() if k!='template'):
            raise Fault('模型配置过长。')
        m['name']=m['name'] or m['modelId']
        m['protocol']=m['protocol'] or 'openai'
        m['auth']=m['auth'] or 'bearer'
        if m['protocol'] not in ('openai','json') or m['auth'] not in self.AUTH:raise Fault('请选择协议和认证方式。')
        parsed,origin=self.address(m['url'])
        if m['protocol']=='openai' and parsed.path.rstrip('/') in ('','/v1'):
            m['url']=parsed._replace(path='/v1/'+self.PATHS[kind]).geturl()
        secret=str(data.get('key') or '').strip()
        if not secret and not data.get('clearKey') and prev.get('key'):
            if self.address(prev['url'])[1]!=origin:raise Fault('服务地址已变更，请重新填写密钥或选择清除密钥。')
            secret=prev['key']
        if secret and (len(secret)>8192 or not re.fullmatch(r'[!-~][ -~]*',secret)):raise Fault('密钥包含不支持的字符。')
        if m['template']:
            try:body=json.loads(m['template'])
            except ValueError:raise Fault('请求模板需要有效的 JSON 对象。')
            if not isinstance(body,dict):raise Fault('请用 JSON 对象填写请求模板。')
        for field in ('poll','download'):
            if m[field]:self.task_url(m,m[field],'preview')
        m.update(key=secret,kind=kind,id=key or secrets.token_hex(12))
        items[m['id']]=m
        self.write(items)
        return m['id']

    def task_url(self,m,pattern,task):
        if '{id}' not in pattern:raise Fault('任务查询和下载地址须包含 {id}。')
        url=urllib.parse.urljoin(m['url'],pattern.replace('{id}',urllib.parse.quote(task,safe='')))
        if self.address(url)[1]!=self.address(m['url'])[1]:raise Fault('任务查询和下载地址须与模型接口同源。')
        return url

    @staticmethod
    def pick(data,paths):
        for path in paths.split(','):
            item=data
            for field in re.sub(r'\[(\d+)\]',r'.\1',path.strip()).strip('$.').split('.'):
                if isinstance(item,dict):item=item.get(field)
                elif isinstance(item,list) and field.isdigit() and len(field)<8 and int(field)<len(item):item=item[int(field)]
                else:
                    item=None
                    break
            if isinstance(item,(int,float,str)) and not isinstance(item,bool) and str(item).strip():return str(item).strip()
        return ''

    def payload(self,m,prompt,images):
        kind=m['kind']
        body={'model':m['modelId']}
        voice=m['voice'] or 'alloy'
        if m['template']:
            fields={'$model':m['modelId'],'$prompt':prompt,'$voice':voice,'$images':images,'$image':images[0] if images else None}
            def expand(v):
                if isinstance(v,list):return [expand(val) for val in v]
                if isinstance(v,dict):return {k:expand(val) for k,val in v.items()}
                if isinstance(v,str) and v in fields:
                    if v in ('$image','$images') and not images:raise Fault('请求模板需要选择参考图。')
                    return fields[v]
                return v
            body=expand(json.loads(m['template']))
        elif m['protocol']=='json':body.update(prompt=prompt)
        elif kind in ('text','script'):body.update(messages=[dict(role='user',content=prompt)])
        elif kind=='audio':body.update(input=prompt,voice=voice)
        else:body.update(prompt=prompt)
        if m['protocol']=='openai' and kind=='video':
            boundary='canvas'+secrets.token_hex(16)
            parts=[]
            for k,v in body.items():
                if not re.fullmatch('[A-Za-z0-9_.-]+',k):raise Fault('视频表单字段名称无效。')
                if not isinstance(v,str):v=json.dumps(v,ensure_ascii=False,allow_nan=False)
                parts.append('--'+boundary+'\r\nContent-Disposition: form-data; name="'+k+'"\r\n\r\n'+v+'\r\n')
            return (''.join(parts)+'--'+boundary+'--\r\n').encode(),'multipart/form-data; boundary='+boundary
        return json.dumps(body,ensure_ascii=False,allow_nan=False).encode(),'application/json'

    def prepare(self,m,data):
        prompt=str(data.get('prompt') or '').strip()
        if not prompt or len(prompt)>200000:raise Fault('提示词应为 1 至 20 万字。')
        images=data.get('images',[])
        if not isinstance(images,list) or len(images)>8:raise Fault('一次最多使用 8 张参考图。')
        names=[]
        total=0
        for ident in images:
            if not isinstance(ident,str) or not re.fullmatch('[0-9a-f]{64}',ident):raise Fault('参考图无效。')
            info=self.app.store.resolve_asset(ident,metadata=True)
            if not info['type'].startswith('image/'):raise Fault('请选择图片作为参考。')
            total+=info['size']
            names.append(info['name'])
        if total>32*1024**2:raise Fault('参考图合计不能超过 32 MiB。')
        self.payload(m,prompt,['preview']*len(images))
        token=secrets.token_hex(24)
        self.tickets[token]=(time.monotonic()+180,m,prompt,images)
        return dict(ticket=token,url=m['url'],modelId=m['modelId'],kind=m['kind'],images=names)

    def handle(self,action,data):
        with self.lock:
            self.tickets={k:v for k,v in self.tickets.items() if v[0]>time.monotonic()}
            token=str(data.get('ticket',''))
            if action=='cancel':
                self.tickets.pop(token,None)
                if token in self.running:self.running[token].set()
                return {'ok':True}
            items=self.read()
            if action=='run':
                saved=self.tickets.pop(token,None)
                if not saved:raise Fault('确认已过期或用过，请重新查看本次请求。',409)
                _,m,prompt,images=saved
                if m!=items.get(m['id']):raise Fault('配置已变更，请重新确认。',409)
                cancel=self.running[token]=threading.Event()
            else:
                kind=str(data.get('kind'))
                if kind not in self.PATHS:raise Fault('生成器类型无效。')
                key=str(data.get('id') or '')
                if action=='list':
                    return {'items':[dict({k:v for k,v in m.items() if k!='key'},hasKey=bool(m['key']))
                                     for m in items.values() if m['kind']==kind]}
                if key and items.get(key,{}).get('kind')!=kind:raise Fault('模型配置不存在。',404)
                if action=='save':return {'id':self.save(items,data,kind,key)}
                if key and action=='delete':
                    del items[key]
                    self.write(items)
                    return {'ok':True}
                if key and action=='preview':
                    if len(self.tickets)>24:raise Fault('待确认请求过多，请稍后再试。',429)
                    return self.prepare(items[key],data)
                raise Fault('请选择本机模型配置。')
        try:
            with self.app.file_work():return self.generate(m,prompt,images,cancel)
        except Fault:raise
        except (OSError,http.client.HTTPException,ValueError,RecursionError):
            raise Fault('模型连接或结果读取失败。请向服务方核实任务状态，工作台不会自动重试提交。',502)
        finally:
            with self.lock:self.running.pop(token,None)

    @staticmethod
    def check(cancel):
        if cancel.is_set():raise Fault('已停止在本机等待。服务端可能仍会执行。',409)

    def publish(self,kind,stream,cancel):
        header=stream.read(32)
        self.check(cancel)
        ext=None
        if kind=='image':
            if header.startswith(b'\x89PNG\r\n\x1a\n'):ext='png'
            elif header.startswith(b'\xff\xd8\xff'):ext='jpg'
            elif header.startswith((b'GIF87a',b'GIF89a')):ext='gif'
            elif header[8:12]==b'WEBP':ext='webp'
            elif header[8:12] in (b'avif',b'avis'):ext='avif'
        elif kind=='audio':
            if header[8:12]==b'WAVE':ext='wav'
            elif header.startswith(b'OggS'):ext='ogg'
            elif header.startswith(b'fLaC'):ext='flac'
            elif header[4:8]==b'ftyp':ext='m4a'
            elif header.startswith((b'\xff\xf1',b'\xff\xf9')):ext='aac'
            elif header.startswith(b'ID3') or (len(header)>1 and header[0]==255 and header[1]&224==224):ext='mp3'
        elif kind=='video':
            if header[4:8]==b'ftyp':ext='mov' if header[8:12]==b'qt  ' else 'mp4'
            elif header.startswith(b'\x1aE\xdf\xa3'):ext='webm'
        if not ext:raise Fault('返回的数据与节点素材类型不符，请核对结果路径和输出格式。')
        with tempfile.TemporaryFile(dir=self.app.store.scratch) as tmp:
            tmp.write(header)
            while True:
                self.check(cancel)
                chunk=stream.read(256*1024)
                if not chunk:break
                tmp.write(chunk)
                if tmp.tell()>self.relay().LIMIT:raise Fault('生成素材超过 512 MiB。')
            size=tmp.tell()
            tmp.seek(0)
            self.check(cancel)
            name='API-'+time.strftime('%Y%m%d-%H%M%S')+'.'+ext
            return {'asset':self.app.store.upload(tmp,name,size)}

    def request(self,m,url,cancel,body=None,mime=None,download=False):
        self.check(cancel)
        parsed,origin=self.address(url)
        same=origin==self.address(m['url'])[1]
        if not same and (not download or origin[1] in self.relay().LOCAL):
            raise Fault('已阻止跨站提交或非授权本机下载。')
        headers={}
        if same and m['key']:
            headers[self.AUTH[m['auth']]]=('Bearer ' if m['auth']=='bearer' else '')+m['key']
        if mime:headers['Content-Type']=mime
        path=parsed.path or '/'
        if parsed.query:path+='?'+parsed.query
        with contextlib.closing(self.relay().connection(*origin)) as conn:
            conn.connect()
            conn.sock.settimeout(480)
            self.check(cancel)
            conn.request('POST' if body is not None else 'GET',path,body=body,headers=self.relay().clean(headers))
            with conn.getresponse() as res:
                self.check(cancel)
                if res.status in (301,302,303,307,308):raise Fault('服务返回重定向，请改用最终接口地址。',502)
                if not 200<=res.status<300:
                    raise Fault('模型服务返回 HTTP '+str(res.status)+'，请核对权限、请求模板和任务状态。',502)
                if res.length is not None and res.length>self.relay().LIMIT:raise Fault('结果超过 512 MiB。')
                content=res.getheader('Content-Type','').lower()
                text=m['kind'] in ('text','script')
                if download or (not text and (content.startswith(('audio/','video/','image/')) or
                                                'application/octet-stream' in content)):
                    return self.publish(m['kind'],res,cancel),None
                limit=12*1024**2 if text else 128*1024**2
                raw=res.read(limit+1)
                if len(raw)>limit:raise Fault('模型 JSON 结果过大，请将输出改为媒体文件地址。')
                if not text and not raw.lstrip().startswith((b'{',b'[',b'"')):
                    return self.publish(m['kind'],io.BytesIO(raw),cancel),None
                if text and content.startswith('text/plain') and not raw.lstrip().startswith((b'{',b'[')):
                    return None,raw.decode()
                return None,json.loads(raw)

    def generate(self,m,prompt,images,cancel):
        refs=[]
        for ident in images:
            info=self.app.store.resolve_asset(ident,metadata=True)
            raw=self.app.store.resolve_asset(ident).read_bytes()
            refs.append('data:'+info['type']+';base64,'+base64.b64encode(raw).decode())
        body,mime=self.payload(m,prompt,refs)
        done,data=self.request(m,m['url'],cancel,body,mime)
        kind=m['kind']
        text=kind in ('text','script')
        poll,download=m['poll'],m['download']
        if kind=='video' and m['protocol']=='openai':
            base=urllib.parse.urlsplit(m['url']).path.rstrip('/')
            poll=poll or base+'/{id}'
            download=download or base+'/{id}/content'
        task=''
        for attempt in range(301):
            self.check(cancel)
            if done:return done
            status=self.pick(data,m['state'] or 'status,state,data.status,data.state').lower()
            if status in ('failed','error','cancelled','canceled','expired','rejected','failure') or (isinstance(data,dict) and data.get('error')):
                raise Fault('模型服务未完成任务，请检查该服务的任务记录。',502)
            result=data if isinstance(data,str) else self.pick(data,m['result'] or (self.TEXT if text else self.MEDIA))
            busy=status in ('queued','pending','processing','in_progress','running','submitted','starting','generating')
            if result and not busy:
                if text:
                    if m['key'] and len(m['key'])>=6 and m['key'] in result:raise Fault('返回内容包含密钥，已阻止写入工程。')
                    return {'text':result}
                if result.startswith(('http://','https://','/','./')):
                    target=urllib.parse.urljoin(m['url'],result)
                    return self.request(m,target,cancel,download=True)[0]
                if result.startswith('data:') and ';base64,' in result:result=result.split(';base64,',1)[1]
                try:content=base64.b64decode(''.join(result.split()),validate=True)
                except ValueError:raise Fault('返回字段不是媒体地址或 Base64，请核对结果路径。')
                return self.publish(kind,io.BytesIO(content),cancel)
            task=task or self.pick(data,m['taskId'] or 'id,task_id,taskId,data.id,data.task_id,data.taskId')
            if not task or task in ('.','..') or len(task)>1024:raise Fault('未取得可用结果，请检查结果路径及异步任务 ID 路径。')
            if download and status in ('done','success','succeeded','completed','complete','finished'):
                return self.request(m,self.task_url(m,download,task),cancel,download=True)[0]
            if not poll:raise Fault('收到异步任务 ID，请配置查询地址并到服务方查看本次结果。')
            if attempt==300:raise Fault('等待超时，请在服务方查看任务，请勿重复提交。')
            cancel.wait(3)
            done,data=self.request(m,self.task_url(m,poll,task),cancel)


class Host(http.server.ThreadingHTTPServer):
    daemon_threads=True
    request_queue_size=40
    def __init__(self,store):
        super().__init__(('127.0.0.1',0),Request)
        self.store=store
        self.canvasBridge=CanvasBridge(self,store.root.parent)
        self.studioFolders=Folders(self)
        self.canvasBridge=CanvasBridge(self,store.root.parent)
        self.media=Media(store)
        self.launch_key=secrets.token_urlsafe(32)
        self.cookie_key=COOKIE+secrets.token_hex(6)
        self.session=secrets.token_urlsafe(32)
        self.origin='http://127.0.0.1:'+str(self.server_port)
        self.lock=threading.Lock()
        self.files_in_progress=0
        self.models=CanvasModels(self)
        self.cloud=None
        try:
            from cloud import Cloud
        except ModuleNotFoundError as e:
            if e.name!='cloud':raise
        else:
            self.cloud=Cloud(store.root,store.resolve_asset,store.import_result)
        self.reader=ProjectReader(store,self.cloud)
        self.agent=AgentDesk(store,self.cloud)
        self.review=Screening(store)
        self.review_tickets={}
        self.analysis=ShotAnalysis(store,self.media)
        self.official=OfficialTools(store.root,self.origin,store)

    @contextlib.contextmanager
    def file_work(self):
        with self.lock:self.files_in_progress+=1
        try:yield
        finally:
            with self.lock:self.files_in_progress-=1

    def activity(self):
        cloud=bool(self.cloud and self.cloud.busy()) or self.agent.busy() or self.official.busy()
        media=self.media.busy() or self.analysis.busy()
        with self.lock:files=bool(self.files_in_progress)
        return dict(busy=cloud or media or files,cloud=cloud,processing=media,files=files)

    def stop_workers(self):
        self.analysis.close()
        self.review.close()
        self.agent.close()
        self.official.close()
        self.media.close()
        if self.cloud:self.cloud.close()


class Request(http.server.BaseHTTPRequestHandler):
    server_version='SunCanvas'
    def log_message(self,*unused):pass  # Launch URLs carry credentials.

    def headers_for(self,status,mime,length,extra=None,security="default-src 'none'; sandbox"):
        self.send_response(status)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(length))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('Content-Security-Policy',security)
        for k,v in (extra or {}).items():self.send_header(k,v)
        self.end_headers()

    def json(self,data,status=200):
        b=json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()
        self.headers_for(status,'application/json; charset=utf-8',len(b))
        if self.command!='HEAD':self.wfile.write(b)

    def length(self,limit):
        if self.headers.get('Transfer-Encoding'):raise Fault('请使用带长度的上传。',411)
        length=self.headers.get('Content-Length')
        if length is None:raise Fault('上传缺少文件长度。',411)
        n=param_int(length,'上传长度')
        if n>limit:raise Fault('上传内容过大。',413)
        return n

    def body(self):
        if self.headers.get_content_type()!='application/json':raise Fault('请求需要 JSON。',415)
        n=self.length(MAX_DOC+65536)
        b=self.rfile.read(n)
        if len(b)!=n:raise Fault('请求未完整传输。')
        value=json.loads(b)
        if not isinstance(value,dict):raise Fault('请求内容必须是对象。')
        return value

    def send_file(self,p,mime,name=None,ranges=False):
        with p.open('rb') as f:
            length=os.fstat(f.fileno()).st_size
            start,end,status=0,length-1,200
            hdr={'Content-Disposition':disposition(name)} if name else {}
            if ranges:
                hdr['Accept-Ranges']='bytes'
                raw=self.headers.get('Range')
                if raw:
                    m=re.fullmatch(r'bytes=(\d*)-(\d*)',raw.strip())
                    if m and (m[1] or m[2]):
                        if m[1]:start=int(m[1]);end=min(int(m[2]),end) if m[2] else end
                        else:start=max(0,length-int(m[2]))
                    else:start=length
                    if start>end or start>=length:
                        hdr['Content-Range']='bytes */'+str(length)
                        self.headers_for(416,mime,0,hdr)
                        return
                    status=206
                    hdr['Content-Range']='bytes %d-%d/%d'%(start,end,length)
            self.headers_for(status,mime,end-start+1,hdr)
            if self.command=='HEAD':return
            f.seek(start)
            left=end-start+1
            while left:
                chunk=f.read(min(1024*1024,left))
                if not chunk:break
                self.wfile.write(chunk)
                left-=len(chunk)

    def serve_ui(self,path):
        name=path.lstrip('/') or 'index.html'
        # The UI directory contains only built-in application resources.
        if not re.fullmatch(r'[A-Za-z0-9_./-]+',name) or any(k in ('','.','..') for k in name.split('/')):raise Fault('页面不存在。',404)
        file=(UI/name).resolve()
        if UI.resolve() not in file.parents or not file.is_file():raise Fault('页面不存在。',404)
        mime=mimetypes.guess_type(name)[0] or 'application/octet-stream'
        if file.suffix in ('.html','.js','.css'):mime+='; charset=utf-8'
        csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        self.headers_for(200,mime,file.stat().st_size,security=csp)
        if self.command!='HEAD':
            with file.open('rb') as raw:shutil.copyfileobj(raw,self.wfile,length=128*1024)

    def authorized(self):
        parsed=http.cookies.SimpleCookie()
        try:parsed.load(self.headers.get('Cookie',''))
        except http.cookies.CookieError:return False
        cookie=parsed.get(self.server.cookie_key)
        return bool(cookie and hmac.compare_digest(cookie.value,self.server.session))

    def route(self):
        s=self.server
        if self.headers.get_all('Host')!=['127.0.0.1:'+str(s.server_port)]:raise Fault('仅接受本机工作室连接。',403)
        callback=urllib.parse.urlsplit(self.path)
        if callback.path=='/oauth/callback' and self.command=='GET' and not callback.netloc:
            args=urllib.parse.parse_qs(callback.query)
            message=s.official.callback({k:v[-1] for k,v in args.items()}).encode()
            self.headers_for(200,'text/plain; charset=utf-8',len(message))
            self.wfile.write(message)
            return
        origin=self.headers.get('Origin')
        if origin is not None and origin!=s.origin:raise Fault('请求来源不匹配。',403)
        ref=self.headers.get('Referer')
        if ref and not ref.startswith(s.origin+'/'):raise Fault('请求来源不匹配。',403)
        url=urllib.parse.urlsplit(self.path)
        if url.scheme or url.netloc:raise Fault('请求地址无效。')
        path=urllib.parse.unquote(url.path)
        args={k:v[-1] for k,v in urllib.parse.parse_qs(url.query,keep_blank_values=True).items()}
        verb=self.command
        read=verb in ('GET','HEAD')
        if path=='/launch' and verb=='GET':
            with s.lock:
                supplied=args.get('k','')
                key_ok=bool(s.launch_key and supplied.isascii() and hmac.compare_digest(s.launch_key,supplied))
                if not key_ok and not self.authorized():raise Fault('请从工作室打开画布。',403)
                if key_ok:s.launch_key=None
            self.headers_for(303,'text/plain',0,{'Location':'/','Set-Cookie':s.cookie_key+'='+s.session+'; HttpOnly; SameSite=Strict; Path=/'})
            return
        if path=='/api/canvas-folders/grant':return s.studioFolders.handle(self,'grant')
        if path=='/api/canvas-agent/call':return s.canvasBridge.handle(self,'call',True)
        if not self.authorized():raise Fault('请从工作室重新打开画布。',403)
        if path.startswith('/api/canvas-folders/'):return s.studioFolders.handle(self,path.split('/')[-1],args)
        if path.startswith('/api/canvas-agent/'):return s.canvasBridge.handle(self,path.split('/')[-1])
        if path.startswith('/api/custom-api/') and verb=='POST':
            if origin!=s.origin:raise Fault('请从工作台本地画布打开。',403)
            return self.json(s.models.handle(path.split('/')[-1],self.body()))
        if path=='/api/appearance':
            if read:return self.json(s.store.appearance())
            if verb=='PUT':return self.json(s.store.appearance(self.body()))
        if path=='/api/capabilities' and read:return self.json(s.media.capabilities())
        if path=='/api/activity' and read:return self.json(s.activity())
        preset=re.fullmatch('/api/workflows(?:/'+PROJECT+')?',path)
        if preset:
            return self.json(workflows(s.store,verb,preset[1],self.body() if verb=='POST' else None),201 if verb=='POST' else 200)
        if path=='/api/projects':
            if read:return self.json(s.store.list_projects())
            if verb=='POST':return self.json(s.store.save(None,self.body()),201)
        m=re.fullmatch('/api/projects/'+PROJECT+'(?:/(history|restore|export))?',path)
        if m:
            identity,route=m.groups()
            if not route:
                if read:return self.json(s.store.read(identity))
                if verb=='PUT':return self.json(s.store.save(identity,self.body()))
                if verb=='DELETE':return self.json(s.store.delete(identity,param_int(args.get('revision'),'版本',1)))
            if route=='history' and read:return self.json(s.store.history(identity))
            if route=='restore' and verb=='POST':return self.json(s.store.restore(identity,self.body()))
            if route=='export' and read:
                with s.file_work(), tempfile.TemporaryDirectory(dir=s.store.scratch) as tmp:
                    out=Path(tmp)/'package.suncanvas'
                    name=s.store.export(identity,out)
                    return self.send_file(out,'application/octet-stream',name)
        if path=='/api/local' and read:
            from studio_index import search
            kind=args.get('kind','image')
            if kind not in ('audio','video','image','document'):raise Fault('请选择素材类型。')
            return self.json(search(args.get('q',''),kind,offset=param_int(args.get('offset',0),'偏移'),limit=36))
        if path=='/api/local/import' and verb=='POST':
            from studio_index import lookup
            record=lookup(self.body().get('id',''))
            if record['kind'] not in ('image','audio','video','document'):raise Fault('该文件类型不支持导入画布。')
            if record['size']>MAX_FILE:raise Fault('文件超出容量上限。',413)
            with s.file_work():return self.json(s.store.import_result(Path(record['path']),record['name']),201)
        if path=='/api/assets':
            if read:return self.json(s.store.assets(args.get('q',''),param_int(args.get('offset',0),'偏移'),param_int(args.get('limit',150),'数量',1,500),args.get('kind',''),args.get('star')=='1',args.get('media','')))
            if verb=='POST':
                with s.file_work():return self.json(s.store.upload(self.rfile,args.get('name'),self.length(MAX_FILE)),201)
        m=re.fullmatch('/api/assets/'+ASSET+'(/content)?',path)
        if m and not m[2] and verb=='PUT':return self.json(s.store.label_asset(m[1],self.body()))
        if m and read:
            info=s.store.resolve_asset(m[1],metadata=True)
            if not m[2]:return self.json(info)
            return self.send_file(s.store.resolve_asset(m[1]), info['type'],
                                  info['name'] if args.get('download')=='1' or info['type']=='application/octet-stream' else None,True)
        if path=='/api/import' and verb=='POST':
            n=self.length(MAX_ARCHIVE)
            with s.file_work(),tempfile.TemporaryDirectory(dir=s.store.scratch) as tmp:
                p=Path(tmp)/'upload.suncanvas'
                with p.open('wb') as raw:
                    while n:
                        b=self.rfile.read(min(n,1024*1024))
                        if not b:raise Fault('工程包上传中断。')
                        raw.write(b);n-=len(b)
                return self.json(s.store.import_bundle(p),201)
        if path=='/api/storyboard' and verb=='POST':
            with s.file_work():return self.json(handoff(s.store,s.media,self.body()),201)
        if path=='/api/review/package' and verb=='POST':
            payload=self.body();pid=payload.get('projectId');ids=payload.get('nodeIds',[])
            s.store.read(pid)
            if not isinstance(ids,list) or any(not isinstance(k,str) for k in ids):raise Fault('节点选择无效。')
            ticket=secrets.token_hex(16)
            with s.lock:
                s.review_tickets={k:v for k,v in s.review_tickets.items() if v[0]>time.time()}
                s.review_tickets[ticket]=(time.time()+120,pid,ids)
            return self.json({'ticket':ticket})
        package=re.fullmatch('/api/review/package/([0-9a-f]{32})',path)
        if package and read:
            with s.lock: data=s.review_tickets.get(package[1])
            if not data or data[0]<time.time():raise Fault('审阅下载已过期，请重新导出。',410)
            with s.file_work(),tempfile.TemporaryDirectory(dir=s.store.scratch) as tmp:
                out=Path(tmp)/'review.zip'
                return self.send_file(out,'application/zip',review_package(s.store,data[1],data[2],out))
        action=re.fullmatch(r'/api/(timeline|av|agent|official|analysis|review)/([a-zA-Z_-]+)',path)
        if action and verb=='POST':
            area,key=action.groups()
            if area=='av':return self.json(av_request(s.store,s.media,key,self.body()))
            if area=='timeline':return self.json(timeline_request(s.store,s.media,key,self.body()))
            return self.json({'agent':s.agent,'official':s.official,'review':s.review,'analysis':s.analysis}[area].request(key,self.body()))
        if path=='/api/foreground' and verb=='POST':return self.json(cutout(s.store,s.media,self.body()),201)
        if path=='/api/process' and verb=='POST':return self.json(s.media.process(self.body()),201)
        if path.startswith('/api/remote/') and verb=='POST':
            routes={'projects':s.reader.projects,'nodes':s.reader.nodes,'import':s.reader.import_nodes}
            method=routes.get(path.split('/')[-1])
            if method and path.count('/')==3:
                with s.file_work():return self.json(method(self.body()))
        m=re.fullmatch(r'/api/cloud/([A-Za-z0-9_-]+)',path)
        if m and verb=='POST':
            if not s.cloud:raise Fault('云端生成组件未安装。',503)
            return self.json(s.cloud.request(m[1],self.body()))
        if not path.startswith('/api/') and read:return self.serve_ui(path)
        raise Fault('接口不存在。',404)

    def safe(self):
        try:self.route()
        except (BrokenPipeError,ConnectionResetError,socket.timeout):return
        except (ValueError,RecursionError) as exc:
            self.json({'error':str(exc) if isinstance(exc,Fault) else (str(exc)[:400] or '请求内容无效。')},getattr(exc,'status',400))
        except (OSError,sqlite3.Error) as exc:
            print('canvas storage:',type(exc).__name__,str(exc),file=sys.stderr,flush=True)
            self.json({'error':'本地文件读写失败，请检查磁盘可用空间和素材文件。'},500)
        except Exception as exc:
            print('canvas:',type(exc).__name__,str(exc),file=sys.stderr,flush=True)
            self.json({'error':'画布处理失败。'},500)
    do_GET=do_HEAD=do_POST=do_PUT=do_DELETE=safe


def reap_worker_group():
    # Python, its transient media tools and CLI grandchildren share a group isolated
    # from the Swift app. Reap tools even when an external CLI spawned a helper.
    group=os.getpid()
    if os.getpgrp()!=group:return
    signal.signal(signal.SIGTERM,signal.SIG_IGN)
    with contextlib.suppress(ProcessLookupError):os.killpg(group,signal.SIGTERM)
    time.sleep(.15)
    try:
        rows=subprocess.check_output(['/bin/ps','-axo','pid=,pgid='],timeout=2,text=True).splitlines()
        for line in rows:
            pid,pgid=map(int,line.split())
            if pgid==group and pid!=group:
                with contextlib.suppress(ProcessLookupError):
                    if os.getpgid(pid)==group:os.kill(pid,signal.SIGKILL)
    except (OSError,subprocess.SubprocessError):
        pass


def main():
    args=argparse.ArgumentParser()
    args.add_argument('--data',required=True,type=Path)
    args.add_argument('--parent',type=int)
    opts=args.parse_args()
    if os.name!='nt' and opts.parent and os.getpgrp()!=os.getpid():os.setpgid(0,0)
    data=opts.data.resolve()
    data.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.canvas-run-',dir=data) as tmp:
        store=Store(data,tmp)
        with Host(store) as server:
            stopping=threading.Event()
            def stop(*_):
                if not stopping.is_set():
                    stopping.set()
                    threading.Thread(target=server.shutdown,daemon=True).start()
            signal.signal(signal.SIGTERM,stop)
            signal.signal(signal.SIGINT,stop)
            if opts.parent:
                def watch():
                    while not stopping.wait(0.5):
                        if os.getppid()!=opts.parent:
                            stop()
                            return
                threading.Thread(target=watch,daemon=True).start()
            print(server.origin+'/launch?k='+server.launch_key,flush=True)
            try:server.serve_forever(poll_interval=.1)
            finally:
                server.stop_workers()
                if os.name!='nt' and opts.parent:reap_worker_group()


if __name__=='__main__':
    main()

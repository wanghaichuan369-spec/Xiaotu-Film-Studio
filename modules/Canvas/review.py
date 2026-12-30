"""Portable screening packages and opt-in project-only local network screenings."""
import hashlib
import hmac
import http.cookies
import http.server
import ipaddress
import json
import os
import re
import secrets
import socket
import subprocess
import threading
import time
import urllib.parse
import uuid
import zipfile
from pathlib import Path
from store import Fault, MAX_ARCHIVE

UI=Path(__file__).parent/'ui'
PUBLIC={'index.html':'review-player.html','review-player.js':'review-player.js','review-player.css':'review-player.css'}
MIMES={'.js':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8'}


def snapshot(store,pid,ids):
    p=store.read(pid)
    if not isinstance(ids,list) or any(not isinstance(i,str) for i in ids):raise Fault('节点选择无效。')
    wanted=set(ids)
    nodes=[];assets={}
    for n in p['document'].get('nodes',[]):
        if not isinstance(n,dict) or not n.get('id') or (wanted and n['id'] not in wanted):continue
        row={k:n.get(k,'') for k in ('id','title','type','text')}
        aid=n.get('assetId') or (n.get('asset') or {}).get('id')
        if aid:
            a=store.resolve_asset(aid,metadata=True)
            ext=Path(a['name']).suffix.lower()
            if not re.fullmatch(r'\.[a-z0-9]{1,8}',ext):ext='.bin'
            row['asset']={k:a[k] for k in ('name','type','size')}
            key='media/'+aid+ext
            row['asset']['src']=key
            assets[key]=(aid,a['type'])
        if n.get('type')=='script':
            shots=n.get('rows') or (n.get('result') or {}).get('rows') or []
            row['rows']=shots if isinstance(shots,list) else []
        nodes.append(row)
    if not nodes:raise Fault('请先在画布添加要审阅的节点。')
    if wanted-set(n['id'] for n in nodes):raise Fault('所选节点已经变更。',409)
    return {'projectId':pid,'name':p['name'],'revision':p['revision'],'nodes':nodes},assets


def js_data(data):
    return ('window.screeningData='+json.dumps(data,ensure_ascii=False,separators=(',',':'))+';').encode()


def pack(store,pid,ids,dest):
    data,assets=snapshot(store,pid,ids)
    if sum(store.resolve_asset(i).stat().st_size for i,_ in assets.values())>MAX_ARCHIVE-16777216:raise Fault('审阅包超过 64 GiB。',413)
    with zipfile.ZipFile(dest,'w',allowZip64=True) as out:
        for public,local in PUBLIC.items():out.write(UI/local,public)
        out.writestr('project-data.js',js_data(data),compress_type=zipfile.ZIP_DEFLATED)
        for key,(idx,_) in assets.items():out.write(store.resolve_asset(idx),key)
    return data['name']+'-审阅.zip'


class Guest(http.server.BaseHTTPRequestHandler):
    server_version='SunScreening'
    def log_message(self,*args):pass
    def send(self,status,data=b'',mime='text/plain; charset=utf-8',extra=None):
        self.send_response(status);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store');self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; media-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        for k,v in (extra or {}).items():self.send_header(k,v)
        self.end_headers()
        if self.command!='HEAD' and data:self.wfile.write(data)
    def route(self):
        s=self.server
        if time.time()>s.expires:return self.send(410)
        path=urllib.parse.urlsplit(self.path).path
        host=self.headers.get('Host','')
        if host not in s.hosts:return self.send(403)
        origin=self.headers.get('Origin')
        if origin and origin!='http://'+host:return self.send(403)
        if self.command=='POST':
            if self.headers.get_content_type()!='application/json':return self.send(415)
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<32768:return self.send(413)
            data=json.loads(self.rfile.read(size))
            if not isinstance(data,dict):return self.send(400)
            if path=='/session':
                token=data.get('token','')
                if not isinstance(token,str) or not token.isascii() or not hmac.compare_digest(s.token,token):return self.send(403)
                return self.send(200,b'{}','application/json',{'Set-Cookie':s.cookie+'='+s.secret+'; HttpOnly; SameSite=Strict; Path=/'})
        if self.command in ('GET','HEAD') and path in ('/','/index.html','/review-player.js','/review-player.css'):
            key=path.lstrip('/') or 'index.html';p=UI/PUBLIC[key];return self.send(200,p.read_bytes(),MIMES[p.suffix])
        jar=http.cookies.SimpleCookie();jar.load(self.headers.get('Cookie',''))
        value=jar[s.cookie].value if s.cookie in jar else ''
        if not value.isascii() or not hmac.compare_digest(value,s.secret):return self.send(403)
        if path=='/project-data.js' and self.command in ('GET','HEAD'):
            return self.send(200,js_data(s.data),'text/javascript; charset=utf-8')
        if path=='/comments' and self.command=='POST':
            node=data.get('nodeId');body=data.get('text')
            if node not in s.ids or not isinstance(body,str) or not 1<=len(body.strip())<=4000:return self.send(400)
            with s.store.connect() as db:
                db.execute('BEGIN IMMEDIATE')
                if db.execute('SELECT count(*) FROM screening_notes WHERE project=?',(s.data['projectId'],)).fetchone()[0]>=3000:return self.send(429)
                # A repeated send of the same comment is idempotent for this screening.
                key=data.get('id','')
                if not isinstance(key,str) or not re.fullmatch('[a-zA-Z0-9_-]{8,90}',key):return self.send(400)
                ident=hashlib.sha256((s.token+key).encode()).hexdigest()
                note={'id':ident,'nodeId':node,'text':body.strip(),'author':str(data.get('author',''))[:80] or '审阅者','time':int(time.time()*1000)}
                db.execute('INSERT OR IGNORE INTO screening_notes VALUES(?,?,?)',(s.data['projectId'],ident,json.dumps(note,ensure_ascii=False)))
            return self.send(201,b'{}','application/json')
        resource=path.lstrip('/')
        if self.command in ('GET','HEAD') and resource in s.assets:
            idx,mime=s.assets[resource];f=s.store.resolve_asset(idx);size=f.stat().st_size
            a,b=0,size-1;r=self.headers.get('Range')
            if r:
                m=re.fullmatch(r'bytes=(\d*)-(\d*)',r)
                if not m or not any(m.groups()):return self.send(416)
                if m[1]:a=int(m[1]);b=min(b,int(m[2])) if m[2] else b
                else:a=max(0,size-int(m[2]))
                if a>b:return self.send(416)
            # Never render guest-controlled active documents at this origin.
            if mime.split('/')[0] not in ('image','video','audio') or mime in ('image/svg+xml','image/svg'):mime='application/octet-stream'
            self.send_response(206 if r else 200);self.send_header('Content-Type',mime);self.send_header('X-Content-Type-Options','nosniff');self.send_header('Accept-Ranges','bytes');self.send_header('Content-Security-Policy',"sandbox; default-src 'none'");self.send_header('Cache-Control','no-store')
            if mime=='application/octet-stream':self.send_header('Content-Disposition','attachment')
            if r:self.send_header('Content-Range',f'bytes {a}-{b}/{size}')
            self.send_header('Content-Length',str(b-a+1));self.end_headers()
            if self.command!='HEAD':
                with f.open('rb') as fp:
                    fp.seek(a);remaining=b-a+1
                    while remaining>0:
                        chunk=fp.read(min(256*1024,remaining))
                        if not chunk:break
                        self.wfile.write(chunk);remaining-=len(chunk)
            return
        self.send(404)
    def safe(self):
        try:self.route()
        except (BrokenPipeError,ConnectionResetError,socket.timeout):pass
        except (ValueError,OSError,http.cookies.CookieError):self.send(400)
    do_GET=do_HEAD=do_POST=safe


def lan_address():
    try:
        views=subprocess.check_output(['/sbin/ifconfig','-a'],text=True,timeout=4)
        route=subprocess.run(['/sbin/route','-n','get','default'],text=True,capture_output=True,timeout=4)
    except (OSError,subprocess.SubprocessError):
        raise Fault('无法读取局域网接口，请检查网络设置。',503)
    default=re.search(r'^\s*interface:\s*(\S+)',route.stdout,re.M)
    candidates=[]
    for section in re.split(r'\n(?=[A-Za-z0-9]+: flags=)',views):
        interface=section.partition(':')[0].strip()
        if not re.fullmatch(r'(?:en|bridge)\d+',interface) or 'status: active' not in section:continue
        for ip in re.findall(r'^\s*inet (\d+\.\d+\.\d+\.\d+)\s',section,re.M):
            address=ipaddress.ip_address(ip)
            if not (address.is_loopback or address.is_multicast or address.is_unspecified):
                candidates.append((0 if default and default[1]==interface else 1,interface,ip))
    if not candidates:raise Fault('未发现活动的局域网网卡，请连接 Wi-Fi 或以太网后重试。',503)
    return sorted(candidates)[0][2]


class Screening:
    def __init__(self,store):
        self.store=store;self.lock=threading.RLock();self.http=None;self.timer=None
        with store.connect() as db:db.execute('CREATE TABLE IF NOT EXISTS screening_notes(project TEXT,id TEXT,body TEXT,PRIMARY KEY(project,id))')
    def close(self):
        with self.lock:
            if self.timer:self.timer.cancel();self.timer=None
            if self.http:self.http.shutdown();self.http.server_close();self.http=None
    def request(self,action,p):
        pid=p.get('projectId')
        self.store.read(pid)
        with self.lock:
            if action=='notes':
                with self.store.connect() as db:return {'notes':[json.loads(r[0]) for r in db.execute('SELECT body FROM screening_notes WHERE project=? ORDER BY rowid',(pid,))]}
            if action=='stop' and self.http and self.http.data['projectId']==pid:self.close()
            if action=='start':
                if self.http:raise Fault('已有审阅会话，请先在对应工程结束共享。',409)
                data,assets=snapshot(self.store,pid,p.get('nodeIds',[]))
                loopback=p.get('scope')=='loopback'
                if not loopback and p.get('scope')!='lan':raise Fault('请选择共享范围。')
                addr='127.0.0.1'
                if not loopback:
                    addr=lan_address()
                srv=http.server.ThreadingHTTPServer((addr,0),Guest);srv.daemon_threads=True
                host=addr+':'+str(srv.server_port);srv.hosts={host};srv.token=secrets.token_urlsafe(30);srv.secret=secrets.token_urlsafe(32);srv.cookie='screen_'+secrets.token_hex(5)
                srv.data=data;srv.assets=assets;srv.ids={n['id'] for n in data['nodes']};srv.store=self.store;srv.expires=time.time()+3600
                srv.url='http://'+host+'/#'+srv.token;self.http=srv
                threading.Thread(target=srv.serve_forever,kwargs={'poll_interval':0.1},daemon=True).start()
                def expire():
                    with self.lock:
                        if self.http is srv:self.close()
                self.timer=threading.Timer(3600,expire);self.timer.daemon=True;self.timer.start()
            if action not in ('start','stop','status'):raise Fault('找不到审阅操作。',404)
            if self.http and self.http.data['projectId']==pid:return {'active':True,'url':self.http.url,'expires':self.http.expires,'revision':self.http.data['revision']}
            return {'active':False}

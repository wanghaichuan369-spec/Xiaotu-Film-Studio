"""One-session model connections. No stored secrets, implicit forwarding or POST retry."""
import contextlib
import http.client
import ipaddress
import json
import re
import secrets
import socket
import ssl
import tempfile
from urllib.parse import urlsplit, unquote

BLOCKED={'host','connection','content-length','transfer-encoding','keep-alive','proxy-authorization',
         'proxy-authenticate','cookie','cookie2','origin','referer','te','trailer','upgrade','accept-encoding'}
LOCAL={'localhost','127.0.0.1','::1'}
LIMIT=512*1024*1024

def address(value,own_port):
    if not isinstance(value,str) or len(value)>16384 or any(ord(c)<33 or c=='\\' for c in value):
        raise ValueError('接口地址格式无效。')
    parsed=urlsplit(value)
    host=parsed.hostname
    if not host or parsed.username is not None or parsed.password is not None or parsed.fragment:
        raise ValueError('请在密钥栏填写凭据。')
    if parsed.scheme!='https' and not(parsed.scheme=='http' and host in LOCAL):
        raise ValueError('远程服务请使用 HTTPS，本机服务请使用 localhost 或 127.0.0.1。')
    port=parsed.port or (443 if parsed.scheme=='https' else 80)
    if host in LOCAL and (port==own_port or not parsed.port):
        raise ValueError('请输入本机模型服务的独立端口。')
    return parsed,(parsed.scheme,host,port)

def body_length(handler,maximum):
    length=int(handler.headers.get('Content-Length','0'))
    if 'Transfer-Encoding' in handler.headers or not 0<=length<=maximum:
        raise ValueError('请求大小超出限制。')
    return length

def clean(headers):
    if not isinstance(headers,dict) or len(headers)>80:raise ValueError('请求头格式无效。')
    safe={}
    for name,value in headers.items():
        if not re.fullmatch(r"[!#$%&'*+.^_A-Za-z0-9|~-]+",name) or not isinstance(value,str) or not value.isascii() or re.search(r'[\x00-\x1f\x7f]',value):
            raise ValueError('请检查模型服务的请求头。')
        low=name.lower()
        if low not in BLOCKED and not low.startswith(('proxy-','sec-','x-workbench-')):
            safe[low]=value
    safe['accept-encoding']='identity'
    return safe

def connection(scheme,host,port):
    allowed=[]
    for family,_,_,_,target in socket.getaddrinfo(host,port,type=socket.SOCK_STREAM):
        ip=ipaddress.ip_address(target[0])
        if host in LOCAL:
            if not ip.is_loopback:continue
        elif not ip.is_global or ip.is_multicast:continue
        allowed.append((family,target))
    if not allowed:raise ValueError('请选择公网 HTTPS 地址或明确指定本机模型端口。')
    conn=(http.client.HTTPSConnection(host,port,timeout=20,context=ssl.create_default_context())
          if scheme=='https' else http.client.HTTPConnection(host,port,timeout=20))
    # Connect only to an address that was checked, keeping the original name for TLS.
    def connect(*args,**kwargs):
        failure=None
        for family,target in allowed:
            sock=socket.socket(family,socket.SOCK_STREAM)
            try:
                sock.settimeout(20)
                sock.connect(target)
                return sock
            except OSError as exc:
                failure=exc
                sock.close()
        raise failure
    conn._create_connection=connect
    return conn

def handle(handler,route):
    app=handler.server
    if handler.headers.get('Origin')!=app.origin:
        return handler.json({'error':'请从工作台内访问。'},403)
    if route=='/workbench/model/allow':
        request=json.loads(handler.rfile.read(body_length(handler,32768)))
        if not isinstance(request,dict):raise ValueError()
        parsed,origin=address(request.get('origin'),app.server_port)
        if parsed.path not in ('','/') or parsed.query:raise ValueError()
        with app.lock:
            key=app.model_grants.setdefault(origin,secrets.token_hex(32))
        return handler.json({'token':key})
    meta=json.loads(unquote(handler.headers.get('X-Workbench-Request','')))
    if not isinstance(meta,dict):raise ValueError()
    parsed,origin=address(meta.get('url'),app.server_port)
    token=handler.headers.get('X-Workbench-Grant','')
    if not token or not secrets.compare_digest(token,app.model_grants.get(origin,'')):
        return handler.json({'error':'请重新确认模型服务地址。'},403)
    method=meta.get('method')
    if method not in ('GET','HEAD','POST','PUT','PATCH','DELETE'):raise ValueError()
    headers=clean(meta.get('headers',{}))
    count=body_length(handler,LIMIT)
    if method in ('GET','HEAD') and count:raise ValueError()
    path=(parsed.path or '/')+('?' + parsed.query if parsed.query else '')
    started=False
    try:
        with tempfile.SpooledTemporaryFile(max_size=4*1024**2,dir=app.scratch) as payload:
            if method not in ('GET','HEAD'):headers['content-length']=str(count)
            while count:
                chunk=handler.rfile.read(min(256*1024,count))
                if not chunk:raise ValueError()
                payload.write(chunk)
                count-=len(chunk)
            payload.seek(0)
            with contextlib.closing(connection(*origin)) as conn:
                conn.connect()
                conn.sock.settimeout(480)
                conn.request(method,path,body=payload if method not in ('GET','HEAD') else None,headers=headers)
                with conn.getresponse() as upstream:
                    if upstream.status in (301,302,303,307,308):
                        return handler.json({'error':{'message':'服务返回了重定向，请将最终接口地址直接填入配置。'}},502)
                    handler.send_response(upstream.status)
                    for field in ('Content-Type','Content-Length','Content-Encoding','Retry-After','Content-Range','X-Request-ID'):
                        value=upstream.getheader(field)
                        if value and '\r' not in value and '\n' not in value:handler.send_header(field,value)
                    handler.send_header('Cache-Control','no-store')
                    handler.send_header('Content-Security-Policy',"default-src 'none'; sandbox")
                    handler.send_header('X-Content-Type-Options','nosniff')
                    handler.send_header('Connection','close')
                    handler.close_connection=True
                    handler.end_headers()
                    started=True
                    if method=='HEAD':return
                    while True:
                        part=upstream.read1(128*1024)
                        if not part:break
                        handler.wfile.write(part)
                        handler.wfile.flush()
    except (OSError,http.client.HTTPException,ValueError):
        if started:
            handler.close_connection=True
            return
        return handler.json({'error':{'message':'连接模型服务失败，请检查地址、证书和网络。提交结果不明时请先查任务记录。'}},502)

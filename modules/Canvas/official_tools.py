"""Account-scoped LibTV tools discovered from the production remote MCP service."""
import base64
import contextlib
import hashlib
import hmac
import json
import mimetypes
import re
import sqlite3
import os
import secrets
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from store import Fault

BASE = 'https://mcp.liblib.tv'
RESOURCE = BASE + '/mcp'
LIMIT = 12 * 1024 * 1024
PROTOCOL = '2025-06-18'
STREAM = threading.local()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def exchange(url, data=None, headers=None, timeout=25):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != 'https' or parsed.netloc != 'mcp.liblib.tv' or parsed.fragment:
        raise Fault('LibTV 返回了无法验证的服务地址。',502)
    request = urllib.request.Request(url, data=data, headers=headers or {})
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=timeout) as response:
            return decode_response(response)
    except urllib.error.HTTPError as error:
        if error.code == 401:raise Fault('LibTV 授权已失效，请重新连接。',401)
        if error.code == 403:raise Fault('LibTV 拒绝执行，请检查当前账户的权限。',403)
        raise Fault('LibTV 服务返回 HTTP '+str(error.code)+'。',502)
    except (OSError,TimeoutError):
        raise Fault('LibTV 连接中断。已提交的操作请先查询云端结果。',502)


def decode_response(response):
    headers = response.headers
    if headers.get_content_type() == 'text/event-stream':
        size = 0
        lines = []
        for raw in response:
            size += len(raw)
            if size > LIMIT:raise Fault('LibTV 的单次响应过大。',502)
            line = raw.decode().rstrip('\r\n')
            if line.startswith('data:'):lines.append(line[5:].lstrip())
            elif not line and lines:
                body = json.loads('\n'.join(lines))
                if 'result' in body or 'error' in body:return body,headers
                if body.get('method')=='notifications/progress' and getattr(STREAM,'progress',None):
                    STREAM.progress(body.get('params',{}))
                lines = []
        if lines:return json.loads('\n'.join(lines)),headers
        return {},headers
    raw = response.read(LIMIT+1)
    if len(raw)>LIMIT:raise Fault('LibTV 的单次响应过大。',502)
    return (json.loads(raw) if raw.strip() else {}),headers


def post_json(path, payload):
    return exchange(path,json.dumps(payload).encode(),{'Content-Type':'application/json','Accept':'application/json'})[0]


class OfficialTools:
    def __init__(self, root, origin, store=None):
        self.redirect = origin+'/oauth/callback'
        self.path = Path(root)/'LibTV'/'工作室官方连接.json'
        self.store=store
        self.path.parent.mkdir(parents=True,mode=0o700,exist_ok=True)
        self.journal=self.path.parent/'official-jobs.sqlite3'
        self.closing=False
        self.jobs_lock=threading.RLock()
        with self.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, project TEXT, account TEXT, sig TEXT, state TEXT, created REAL, body TEXT)')
            for row in db.execute("SELECT body FROM calls WHERE state IN ('queued','calling','checking')"):
                job=json.loads(row[0]);job.update(state='uncertain',message='上次连接已结束。请使用原任务编号或原幂等键查询云端状态。');self.save_job(db,job)
        self.journal.chmod(0o600)
        self.io = threading.RLock()
        self.state_lock = threading.Lock()
        self.active = 0
        self.account = {}
        self.pending = None
        self.session = None
        self.version = PROTOCOL
        self.catalog = {}
        self.instructions = ''
        self.initialized=False
        self.needs_auth=False
        self.supports_resources=False
        try:self.account = json.loads(self.path.read_text())
        except (OSError,ValueError):pass

    def busy(self):
        with self.state_lock:return self.active>0

    def close(self):
        self.pending = None
        self.closing=True

    def status(self):
        return {'connected':bool(self.account.get('access_token')) and not self.needs_auth,'pending':bool(self.pending and self.pending['until']>time.time())}

    def request(self, action, data):
        if action=='status':return self.status()
        if action in ('submit','job','history','recover','deliver','upload','read-resource'):return self.job_request(action,data)
        if action=='disconnect' and self.busy():raise Fault('正在调用官方工具，请等待当前请求返回。',409)
        with self.state_lock:self.active+=1
        try:
            with self.io:
                if action=='connect':return self.connect()
                if action=='disconnect':
                    self.pending=None
                    self.account={};self.catalog={};self.session=None;self.initialized=False
                    self.path.unlink(missing_ok=True)
                    return self.status()
                if action=='list':return self.list_tools()
                if action=='run':
                    if data.get('confirmed') is not True:raise Fault('请先确认工具和输入参数。')
                    name=data.get('name');args=data.get('arguments')
                    if not self.catalog:self.list_tools()
                    if not isinstance(name,str) or name not in self.catalog or not isinstance(args,dict):raise Fault('所选工具或参数无效。')
                    # Compatibility for the previous synchronous UI. The job remains recoverable.
                    return self.job_request('submit',dict(data,requestId=data.get('requestId') or uuid.uuid4().hex))
                raise Fault('不支持的官方工具操作。',404)
        finally:
            with self.state_lock:self.active-=1

    def connect(self):
        metadata=exchange(BASE+'/.well-known/oauth-authorization-server')[0]
        expected={'registration_endpoint':BASE+'/register','token_endpoint':BASE+'/token','authorization_endpoint':BASE+'/authorize'}
        if any(metadata.get(k)!=v for k,v in expected.items()) or 'S256' not in metadata.get('code_challenge_methods_supported',[]):
            raise Fault('LibTV 的授权配置已变更，请更新工作室。',502)
        client=post_json(expected['registration_endpoint'],{'client_name':'工作台','redirect_uris':[self.redirect],
            'grant_types':['authorization_code','refresh_token'],'response_types':['code'],'token_endpoint_auth_method':'none'})
        if not client.get('client_id'):raise Fault('LibTV 没有返回客户端注册信息。',502)
        verifier=secrets.token_urlsafe(64)
        state=secrets.token_urlsafe(32)
        challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
        query={'response_type':'code','client_id':client['client_id'],'redirect_uri':self.redirect,'resource':RESOURCE,
               'state':state,'code_challenge':challenge,'code_challenge_method':'S256','scope':' '.join(metadata.get('scopes_supported',[]))}
        self.pending={'client':client['client_id'],'state':state,'verifier':verifier,'until':time.time()+600}
        address=BASE+'/authorize?'+urllib.parse.urlencode(query)
        if os.name=='nt':os.startfile(address)
        else:subprocess.run(['/usr/bin/open',address],check=True)
        return self.status()

    def callback(self, args):
        with self.io:
            p=self.pending
            state=args.get('state','')
            if not p or not isinstance(state,str) or not state.isascii() or not hmac.compare_digest(p['state'],state) or p['until']<time.time():
                raise Fault('本次授权已过期，请在工作室重新发起连接。',403)
            self.pending=None
            if args.get('error') or not args.get('code'):return '您已取消授权。可以关闭窗口并回到工作室。'
            self.token({'grant_type':'authorization_code','code':args['code'],'redirect_uri':self.redirect,
                        'code_verifier':p['verifier'],'client_id':p['client'],'resource':RESOURCE})
            self.session=None;self.catalog={};self.initialized=False
            return 'LibTV 已连接。可以关闭此窗口，回到工作台。'

    def token(self, params):
        token=exchange(BASE+'/token',urllib.parse.urlencode(params).encode(),{'Content-Type':'application/x-www-form-urlencoded'})[0]
        if not token.get('access_token'):raise Fault('LibTV 未返回授权凭据。',401)
        record={'client_id':params['client_id'],'access_token':token['access_token'],'refresh_token':token.get('refresh_token') or params.get('refresh_token'),
                'expires':time.time()+int(token.get('expires_in',3600))}
        self.path.parent.mkdir(parents=True,exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.path.parent,mode='w',delete=False) as f:
            json.dump(record,f);tmp=f.name
        try:os.replace(tmp,self.path)
        finally:Path(tmp).unlink(missing_ok=True)
        self.account=record
        self.needs_auth=False

    def rpc(self, method, params, timeout=30, notification=False):
        if not self.account.get('access_token'):raise Fault('请先连接 LibTV 账户。',401)
        if self.account['expires']<=time.time()+30:
            refresh=self.account.get('refresh_token')
            if not refresh:raise Fault('授权已过期，请重新连接。',401)
            self.token({'grant_type':'refresh_token','refresh_token':refresh,'client_id':self.account['client_id'],'resource':RESOURCE})
        headers={'Authorization':'Bearer '+self.account['access_token'],'Content-Type':'application/json',
                 'Accept':'application/json, text/event-stream','MCP-Protocol-Version':self.version}
        if self.session:headers['Mcp-Session-Id']=self.session
        payload={'jsonrpc':'2.0','method':method,'params':params}
        if not notification:payload['id']=uuid.uuid4().hex
        if method=='tools/call' and getattr(STREAM,'token',None):
            payload['params']={**params,'_meta':{'progressToken':STREAM.token}}
        try:reply,rh=exchange(RESOURCE,json.dumps(payload).encode(),headers,timeout)
        except Fault as exc:
            if getattr(exc,'status',0)==401:self.needs_auth=True
            if 'HTTP 404' in str(exc):
                self.initialized=False;self.session=None;self.catalog={}
            raise
        if rh.get('Mcp-Session-Id'):self.session=rh['Mcp-Session-Id']
        if notification:return {}
        if reply.get('id')!=payload['id']:raise Fault('LibTV 返回了不同请求的响应。',502)
        if reply.get('error'):raise Fault(str(reply['error'].get('message','LibTV 工具返回错误。'))[:900],422)
        return reply.get('result',{})

    def list_tools(self):
        if not self.initialized:
            self.session=None
            info=self.rpc('initialize',{'protocolVersion':PROTOCOL,'capabilities':{},'clientInfo':{'name':'sundao-studio','version':'1.3'}})
            self.version=info.get('protocolVersion',PROTOCOL)
            self.instructions=str(info.get('instructions',''))[:45000]
            self.supports_resources='resources' in (info.get('capabilities') or {})
            self.rpc('notifications/initialized',{},notification=True)
            self.initialized=True
        cursor=None;tools={};seen=set()
        for _ in range(256):
            page=self.rpc('tools/list',{'cursor':cursor} if cursor else {})
            for tool in page.get('tools',[]):
                if isinstance(tool,dict) and isinstance(tool.get('name'),str):tools[tool['name']]=tool
            cursor=page.get('nextCursor')
            if not cursor:break
            if cursor in seen:raise Fault('LibTV 工具分页重复，请刷新目录。',502)
            seen.add(cursor)
        else:raise Fault('LibTV 工具目录页数超出限制。',502)
        self.catalog=tools
        return {'tools':list(tools.values()),'instructions':self.instructions}

    @contextlib.contextmanager
    def db(self):
        conn=sqlite3.connect(self.journal,timeout=15)
        try:
            with conn:yield conn
        finally:conn.close()

    @staticmethod
    def save_job(db,j):
        db.execute('INSERT OR REPLACE INTO calls VALUES (?,?,?,?,?,?,?)',(j['id'],j['project'],j['account'],j['sig'],j['state'],j['created'],json.dumps(j,ensure_ascii=False,separators=(',',':'))))

    def account_id(self):
        return hashlib.sha256(str(self.account.get('client_id','')).encode()).hexdigest()

    def find_job(self,db,key,project):
        row=db.execute('SELECT body FROM calls WHERE id=? AND project=? AND account=?',(key,project,self.account_id())).fetchone()
        if not row:raise Fault('当前工程或账户中没有此调用。',404)
        return json.loads(row[0])

    @staticmethod
    def public(j,full=True):
        out={k:v for k,v in j.items() if k not in ('account','sig','args','result','recoveryResult')}
        if full:
            out['arguments']=j.get('args',{})
            result=current_result(j)
            out['links']=resource_links(result)
            out['result']=safe_display(result)
            out['assets']=[dict(index=i,name=x['name'],kind=x['kind']) for i,x in enumerate(artifacts(result))]
            out['uploadPossible']=bool(upload_ticket(result)) and j['name']=='upload_ticket'
        return out

    def job_request(self,action,p):
        if not isinstance(p,dict):raise Fault('请求无效。')
        project=p.get('projectId') or ''
        if self.store:self.store.read(project)
        account=self.account_id()
        if action=='history':
            with self.db() as db:
                return {'jobs':[self.public(json.loads(row[0]),False) for row in db.execute('SELECT body FROM calls WHERE account=? AND project=? ORDER BY created DESC LIMIT 100',(account,project))]}
        if not self.account.get('access_token'):raise Fault('请先连接 LibTV 账户。',401)
        if action=='submit':
            name=p.get('name');args=p.get('arguments');key=p.get('requestId')
            if p.get('confirmed') is not True:raise Fault('请先确认本次工具调用。')
            if not isinstance(key,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{16,80}',key):raise Fault('缺少稳定的调用编号，请重新预览。')
            if not isinstance(name,str) or not isinstance(args,dict):raise Fault('请选择官方工具并填写参数。')
            canonical={k:v for k,v in args.items() if not (k in ('idempotency_key','idempotencyKey') and v==key)}
            sig=hashlib.sha256(json.dumps([name,canonical],ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
            with self.jobs_lock,self.db() as db:
                old=db.execute('SELECT body FROM calls WHERE id=?',(key,)).fetchone()
                if old:
                    j=self.find_job(db,key,project)
                    if j['sig']!=sig:raise Fault('该调用编号已绑定其他参数。',409)
                    return self.public(j)
                prior=db.execute("SELECT body FROM calls WHERE account=? AND project=? AND sig=? AND state IN ('queued','calling','checking','uncertain','waiting') ORDER BY created DESC LIMIT 1",(account,project,sig)).fetchone()
                if prior:return self.public(json.loads(prior[0]))
                if name not in self.catalog:raise Fault('请刷新官方目录，再选择有权限的工具。',409)
                schema=self.catalog[name].get('inputSchema') or {};props=schema.get('properties') or {}
                args=dict(args)
                id_key=next((k for k in ('idempotency_key','idempotencyKey') if k in props),None)
                if id_key and not args.get(id_key):args[id_key]=key
                for k in schema.get('required',[]):
                    if k not in args:raise Fault('缺少工具要求的参数 '+k)
                j=dict(id=key,account=account,project=project,sig=sig,name=name,args=args,created=time.time(),state='queued',message='排队中')
                if id_key:j['idempotencyKey']=args[id_key]
                self.save_job(db,j);db.commit()
                self.launch(key,project)
                return self.public(j)
        with self.jobs_lock,self.db() as db:
            j=self.find_job(db,p.get('id'),project)
            if action=='job':return self.public(j)
            if action=='recover':
                if j['state'] in ('queued','calling','checking'):return self.public(j)
                if j['state'] not in ('uncertain','waiting','reported_error'):raise Fault('此调用已结束。')
                recover=self.lookup(j)
                j.update(state='checking',message='正在查询原任务状态');self.save_job(db,j);db.commit()
                self.launch(j['id'],project,recover)
                return self.public(j)
        if action=='read-resource':
            if not self.supports_resources:raise Fault('当前官方服务未公布 resources/read。')
            links=resource_links(current_result(j));index=p.get('index')
            if type(index) is not int or not 0<=index<len(links):raise Fault('无此资源链接。')
            uri=links[index]['uri']
            with self.state_lock:self.active+=1
            try:
                with self.io:
                    extra=self.rpc('resources/read',{'uri':uri},timeout=120)
                    with self.jobs_lock,self.db() as db:
                        j=self.find_job(db,j['id'],project)
                        j.setdefault('resources',{})[uri]=extra;self.save_job(db,j)
                return self.public(j)
            finally:
                with self.state_lock:self.active-=1
        if action in ('deliver','upload'):
            if self.store is None:raise Fault('本地素材服务未连接。',503)
            if p.get('confirmed') is not True:raise Fault('请确认文件传输。')
            with self.state_lock:self.active+=1
            try:
                result=current_result(j)
                if action=='upload':
                    if j['name']!='upload_ticket':raise Fault('请选择官方上传凭证。')
                    ticket=upload_ticket(result)
                    if not ticket:raise Fault('此凭证未提供受支持的 HTTPS 签名地址或表单。')
                    node=next((n for n in self.store.read(project)['document'].get('nodes',[]) if n.get('id')==p.get('nodeId') and n.get('assetId')),None)
                    if not node:raise Fault('当前工程中没有此素材。')
                    path=self.store.resolve_asset(node['assetId'])
                    method,url,headers,fields,file_field=ticket
                    meta=self.store.resolve_asset(node['assetId'],metadata=True)
                    with path.open('rb') as f:
                        stream,headers=upload_body(method,f,meta,headers,fields,file_field)
                        req=urllib.request.Request(url,data=stream,method=method,headers=headers)
                        try:
                            with urllib.request.build_opener(NoRedirect).open(req,timeout=1800) as r:
                                return dict(size=path.stat().st_size,etag=r.headers.get('ETag',''))
                        except OSError:raise Fault('直传没有确认成功。请使用原上传凭证核对状态。',502)
                candidates=artifacts(result);index=p.get('index')
                if type(index) is not int or not 0<=index<len(candidates):raise Fault('无此交付文件。')
                return self.import_artifact(candidates[index])
            finally:
                with self.state_lock:self.active-=1
        raise Fault('未知调用。')

    def lookup(self,j):
        # Never repeat the original generating tool, even after a connection drop.
        names=('export_status','task_status') if j['name']=='export_video' else ('task_status',)
        for name in names:
            if name not in self.catalog:continue
            schema=self.catalog[name].get('inputSchema') or {};props=schema.get('properties',{})
            args={k:j['args'][k] for k in props if k in j['args'] and k in ('projectId','project_id','projectUuid','project_uuid')}
            accepts_id=any(k in props for k in ('task_id','taskId','export_id','exportId'))
            for k in props:
                if k in ('task_id','taskId','export_id','exportId') and j.get('taskId'):args[k]=j['taskId']
                if k in ('idempotency_key','idempotencyKey') and j.get('idempotencyKey') and not (accepts_id and j.get('taskId')):args[k]=j['idempotencyKey']
            if any(k not in ('projectId','project_id','projectUuid','project_uuid') for k in args) and all(k in args for k in schema.get('required',[])):
                return name,args
        raise Fault('当前目录或回执未提供可自动匹配的查询参数。请使用原任务编号或幂等键在官方目录查询。',409)

    def launch(self,key,project,recovery=None):
        with self.state_lock:self.active+=1
        def work():
            j=None
            try:
                with self.io:
                    with self.db() as db:j=self.find_job(db,key,project)
                    if self.closing:raise Fault('工作室已退出，未继续调用。')
                    name,args=recovery or (j['name'],j['args'])
                    j.update(state='checking' if recovery else 'calling',message='正在查询云端进展' if recovery else '正在等待官方工具')
                    with self.db() as db:self.save_job(db,j)
                    def progress(v):
                        if str(v.get('progressToken',''))!=key:return
                        msg=str(v.get('message') or '')[:250]
                        if v.get('progress') is not None:msg+=' '+str(v['progress'])+('/'+str(v['total']) if v.get('total') is not None else '')
                        if msg.strip():
                            j['message']=msg.strip()
                            with self.db() as db:self.save_job(db,j)
                    STREAM.token=key;STREAM.progress=progress
                    result=self.rpc('tools/call',{'name':name,'arguments':args},timeout=1800)
                    j['recoveryResult' if recovery else 'result']=result
                    task=scalar(result,('taskId','task_id','exportId','export_id'))
                    if task:j['taskId']=task
                    state=str(scalar(result,('taskStatus','task_status','exportStatus','status','state')) or '').lower()
                    running=state in ('queued','pending','running','processing','in_progress','submitted','generating','waiting')
                    terminal=state in ('done','succeeded','completed','success','finished','failed','cancelled','canceled','error')
                    failed=bool(result.get('isError')) or state in ('failed','cancelled','canceled','error')
                    pending=running or (not terminal and (j['name'] in ('generation_submit','export_video') or recovery) and bool(j.get('taskId') or j.get('idempotencyKey')))
                    j.update(state='reported_error' if failed else 'waiting' if pending else 'returned',
                             message='官方工具报告错误，请核对返回内容。' if failed else '已受理，可查询原任务进度。' if pending else '已收到官方响应。')
            except Exception as exc:
                if j:j.update(state='uncertain',message=(str(exc)[:400] if isinstance(exc,Fault) else '连接中断。')+' 请先回读原请求，避免重复提交。')
            finally:
                STREAM.token=None;STREAM.progress=None
                try:
                    if j:
                        with self.db() as db:self.save_job(db,j)
                finally:
                    with self.state_lock:self.active-=1
        threading.Thread(target=work,daemon=True).start()

    def import_artifact(self,item):
        name=item['name']
        max_file=16*1024**3
        with tempfile.TemporaryDirectory(dir=self.store.scratch) as tmp:
            dest=Path(tmp)/'delivery'
            checksum=hashlib.sha256();size=0
            if 'data' in item:
                try:raw=base64.b64decode(item['data'],validate=True)
                except ValueError:raise Fault('官方返回的媒体编码不完整。',422)
                dest.write_bytes(raw);checksum.update(raw);size=len(raw)
            else:
                req=urllib.request.Request(item['url'],headers={'Accept':'*/*'})
                try:
                    with urllib.request.build_opener(NoRedirect).open(req,timeout=180) as resp,dest.open('wb') as f:
                        if resp.headers.get_content_type()=='text/html':raise Fault('链接返回网页，请刷新官方交付清单。',422)
                        expected=resp.headers.get('Content-Length')
                        if expected and int(expected)>max_file:raise Fault('交付文件超过本地素材上限。',413)
                        while True:
                            part=resp.read(1024*1024)
                            if not part:break
                            size+=len(part)
                            if size>max_file:raise Fault('交付文件超过本地素材上限。',413)
                            checksum.update(part);f.write(part)
                        if expected and size!=int(expected):raise Fault('交付文件未完整下载。',422)
                except OSError:raise Fault('下载中断或链接过期，请重新获取交付清单。',502)
            if not size or (item.get('size') is not None and item['size']!=size) or (item.get('sha256') and item['sha256']!=checksum.hexdigest()):
                raise Fault('交付文件的长度或校验值不匹配。',422)
            return self.store.import_result(dest,name=name)


def current_result(j):
    result=j.get('recoveryResult') or j.get('result') or {}
    return {**result,'readResources':list(j['resources'].values())} if j.get('resources') else result


def resource_links(result):
    out=[];seen=set()
    for r in walk(result):
        uri=r.get('uri')
        if r.get('type')=='resource_link' and isinstance(uri,str) and 0<len(uri)<=4096 and uri not in seen:
            seen.add(uri);out.append(dict(uri=uri,name=str(r.get('name') or uri)[:180]))
    return out


def walk(value,depth=0):
    if depth>35:return
    if isinstance(value,dict):
        yield value
        for k,v in value.items():
            if k in ('text','content') and isinstance(v,str) and v.lstrip().startswith(('{','[')):
                try:v=json.loads(v)
                except ValueError:pass
            yield from walk(v,depth+1)
    elif isinstance(value,list):
        for v in value:yield from walk(v,depth+1)


def scalar(obj,keys):
    rows=list(walk(obj))
    for k in keys:
        for row in rows:
            v=row.get(k)
            if type(v) in (int,str) and v and len(str(v))<300:return v


def safe_url(url):
    if not isinstance(url,str) or len(url)>16384:return False
    try:
        u=urllib.parse.urlsplit(url);host=(u.hostname or '').lower()
        if u.scheme!='https' or u.port not in (None,443) or u.username or u.password:return False
    except ValueError:return False
    return any(host==d or host.endswith('.'+d) for d in ('liblib.tv','liblib.art','liblib.cloud')) or bool(re.fullmatch(r'[a-z0-9-]*liblib[a-z0-9-]*\.(?:oss[-.][a-z0-9-]+\.aliyuncs\.com|cos\.[a-z0-9-]+\.myqcloud\.com)',host))


def upload_ticket(result):
    for row in walk(result):
        method=str(row.get('method') or row.get('httpMethod') or ('PUT' if row.get('putUrl') else '')).upper()
        url=next((row.get(k) for k in ('uploadUrl','upload_url','presignedUrl','signedUrl','putUrl','url','action') if safe_url(row.get(k))),None)
        if not url or method not in ('PUT','POST'):continue
        headers=row.get('headers') or {}
        if not isinstance(headers,dict) or any(not isinstance(k,str) or not isinstance(v,str) or '\r' in v or '\n' in v or k.lower() in ('host','connection','content-length','transfer-encoding','cookie','proxy-authorization','authorization') for k,v in headers.items()):continue
        fields=row.get('fields') or row.get('formFields') or row.get('form_fields') or {}
        if not isinstance(fields,dict) or len(fields)>100:continue
        if method=='POST' and not fields:continue
        if any(not isinstance(k,str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,180}',k) or not isinstance(v,(str,int)) or len(str(v))>32000 for k,v in fields.items()):continue
        file_field=row.get('fileField') or 'file'
        if not isinstance(file_field,str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,100}',file_field):continue
        return method,url,headers,fields,file_field
    return None


def upload_body(method,source,metadata,headers,fields,file_field):
    size=metadata['size']
    if method=='PUT':return source,{**headers,'Content-Length':str(size)}
    boundary='Studio'+secrets.token_hex(20)
    preamble=[]
    for k,v in fields.items():
        preamble.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n')
    name=re.sub(r'[\x00-\x1f"\\/]','_',metadata['name'])
    preamble.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{name}"\r\nContent-Type: {metadata["type"]}\r\n\r\n')
    head=''.join(preamble).encode();tail=f'\r\n--{boundary}--\r\n'.encode()
    def chunks():
        yield head
        yield from iter(lambda:source.read(1024*1024),b'')
        yield tail
    headers={k:v for k,v in headers.items() if k.lower()!='content-type'}
    return chunks(),{**headers,'Content-Type':'multipart/form-data; boundary='+boundary,'Content-Length':str(size+len(head)+len(tail))}


def artifacts(result):
    found=[];seen=set()
    for row in walk(result):
        mime=str(row.get('mimeType') or row.get('mime_type') or row.get('contentType') or '')
        raw=row.get('blob') or (row.get('data') if row.get('type') in ('image','audio') else None)
        url=next((row[k] for k in ('downloadUrl','download_url','downloadURL','assetUrl','mediaUrl','signedUrl','url','uri') if safe_url(row.get(k))),None)
        if not (url or isinstance(raw,str) and mime):continue
        parsed=urllib.parse.urlsplit(url) if url else None
        fullname=row.get('filename') or row.get('fileName') or row.get('name') or (urllib.parse.unquote(parsed.path.rsplit('/',1)[-1]) if parsed else '') or 'LibTV交付'
        name=re.sub(r'[\x00-\x1f/\\:]','_',str(fullname))[:200]
        suffix=Path(name).suffix.lower()
        if not suffix and mime:name+=mimetypes.guess_extension(mime) or ''
        mime=mime or mimetypes.guess_type(name)[0] or ''
        if not mime and not any(k in row for k in ('downloadUrl','download_url','downloadURL')):continue
        if mime.startswith('text/html') or (url and str(row.get('method','')).upper() in ('POST','PUT')):continue
        identity=url or hashlib.sha256(raw.encode()).hexdigest()
        if identity in seen:continue
        seen.add(identity)
        item=dict(name=name,kind=mime.split('/')[0],**({'url':url} if url else {'data':raw}))
        for k in ('sha256','sha256sum'):
            if isinstance(row.get(k),str) and re.fullmatch('[0-9a-fA-F]{64}',row[k]):item['sha256']=row[k].lower()
        for k in ('sizeBytes','size_bytes','size'):
            if type(row.get(k))==int and row[k]>=0:item['size']=row[k];break
        found.append(item)
    return found


def safe_display(result):
    # The panel shows receipt metadata while binary chunks are available through "deliver".
    if isinstance(result,list):return [safe_display(v) for v in result]
    if isinstance(result,dict):
        return {k:('[媒体数据]' if k in ('blob','data') and isinstance(v,str) and len(v)>100 else safe_display(v)) for k,v in result.items()}
    return result

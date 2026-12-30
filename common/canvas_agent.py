"""Ephemeral, scoped bridge between the foreground local canvas and the stdio adapter."""
from pathlib import Path
import subprocess
import contextlib, hmac, json, math, os, re, secrets, sys, threading, time, tempfile
from canvas_mcp import CLIENTS,SPECS,KINDS
HERE=Path(__file__).resolve().parent
WIN=os.name=='nt'
def config(client,state):
    if not isinstance(client,str) or client not in CLIENTS:raise ValueError('请选择客户端。')
    runtime=HERE.parent/'runtime'/('python.exe' if WIN else 'bin/python3.12')
    return {'command':str(runtime if runtime.is_file() else Path(sys.executable).resolve()),
           'args':['-I','-B','-u','-X','utf8',str(HERE/'canvas_mcp.py'),'--client',client,'--state',str(state)]}
def checked(op,args):
    if op not in SPECS or not isinstance(args,dict):raise ValueError('未开放这个画布操作。')
    _,fields,required=SPECS[op]
    if any(k not in fields for k in args) or any(k not in args for k in required):raise ValueError('请按工具定义填写参数。')
    for k,v in args.items():
        spec=fields[k]
        if k in ('x','y'):
            if type(v) not in (int,float) or not -100000<=v<=100000:raise ValueError('坐标超出范围。')
        elif type(v)!=str or len(v)>spec.get('maxLength',120) or '\x00' in v:raise ValueError('画布参数无效或过长。')
        elif k=='kind' and v not in KINDS:raise ValueError('不支持的节点类型。')
        elif k in ('from','to','id') and not v.strip():raise ValueError('需要节点或连线编号。')
    if op=='update' and len(args)==1:raise ValueError('请至少提供一个需要修改的字段。')
    return dict(args,op=op)

def process_options():
    # Do not pass inherited tokens, provider credentials or interpreter search paths.
    return dict(stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                cwd=str(HERE),env={k:v for k,v in os.environ.items()
                    if k.upper() in ('SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','LANG')},
                creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),timeout=7)

def adapter_check(client,state):
    # Accept only a known client enum. The interpreter, script and all messages are
    # selected locally. Never call tools or read a profile/session during this check.
    adapter=config(client,state)
    script=HERE/'canvas_mcp.py'
    if not script.is_file() or script.is_symlink():return 0
    init={'protocolVersion':'2025-11-25','capabilities':{},
          'clientInfo':{'name':'studio-local-check','version':'1'}}
    calls=[(1,'initialize',init),(None,'notifications/initialized',{}),(2,'ping',{}),(3,'tools/list',{})]
    request=b''.join((json.dumps({'jsonrpc':'2.0','method':method,'params':params,
                     **({'id':ident} if ident else {})})+'\n').encode() for ident,method,params in calls)
    options=process_options()
    del options['stdin']
    try:
        reply=subprocess.run([adapter['command'],*adapter['args']],input=request,**options)
        if reply.returncode:return 0
        rows=[json.loads(line) for line in reply.stdout.splitlines()]
        if len(rows)!=3 or [row.get('id') for row in rows]!=[1,2,3]:return 0
        if rows[0]['result']['serverInfo']['name']!='studio-canvas' or rows[1]['result']!={}:return 0
        names=[tool['name'] for tool in rows[2]['result']['tools']]
        if len(names)==len(SPECS) and set(names)=={'canvas_'+op for op in SPECS}:return len(names)
    except (OSError,subprocess.SubprocessError,KeyError,TypeError,AttributeError,ValueError):
        pass
    return 0


def home_agent_root():
    root=os.environ.get('STUDIO_DATA_ROOT','')
    if not root or not Path(root).is_absolute():raise ValueError('本地设置目录不可用。')
    return Path(root)

def home_agent_config(client):
    """Return only the studio-owned stdio launch specification, never a grant."""
    return config(client,home_agent_root()/'CanvasAgents')

def _probe_tools(client,state):
    total=adapter_check(client,state)
    if WIN and total==0:total=adapter_check(client,state)
    return total

_HOME_CHECK=threading.Lock()
def home_agent_check(client):
    """Exercise initialize/ping/tools-list locally. Leave account and canvas state alone."""
    if not _HOME_CHECK.acquire(blocking=False):raise ValueError('正在检测，请稍后重试。')
    try:return _probe_tools(client,home_agent_root()/'CanvasAgents')
    finally:_HOME_CHECK.release()

def agent_defaults(fallback_root):
    """Only display preferences may cross this boundary. No permissions are granted."""
    try:
        root=home_agent_root() if os.environ.get('STUDIO_DATA_ROOT') else fallback_root
        prefs=root/'Library'/'preferences.json'
        if prefs.parent.is_symlink() or prefs.is_symlink() or not prefs.is_file():return {}
        with prefs.open('rb') as f:raw=f.read(262145)
        if len(raw)>262144:return {}
        saved=json.loads(raw.decode('utf-8-sig'))
        if not isinstance(saved,dict):return {}
    except (OSError,ValueError,RecursionError):return {}
    result={}
    client=saved.get('agentClient')
    mode=saved.get('agentMode')
    name=saved.get('agentName')
    if isinstance(client,str) and client in CLIENTS:result['agentClient']=client
    if mode in ('read','review'):result['agentMode']=mode
    if isinstance(name,str):
        name=re.sub(r'[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]', ' ',name)
        name=' '.join(name.split())[:64].strip()
        if name:result['agentName']=name
    return result

def has_client_config(client):
    # An existing file is only a setup hint. It does not prove an entry is loaded.
    locations={'codex':'.codex/config.toml','antigravity':'.gemini/antigravity/mcp_config.json',
               'claude':'AppData/Roaming/Claude/claude_desktop_config.json' if WIN else 'Library/Application Support/Claude/claude_desktop_config.json',
               'workbuddy':'.workbuddy/mcp.json','deepseek':'.dsh/profiles/desktop/cordis.patch.yml'}
    if client not in locations:return None
    try:
        path=Path.home()/locations[client]
        if client=='antigravity' and not path.is_file():path=Path.home()/'.gemini/config/mcp_config.json'
        return path.is_file() and path.stat().st_size>0
    except (RuntimeError,OSError):
        return None

def computer_use_config():
    # This does not invoke DSH or its computer-use helper, read any account config,
    # or inspect other apps. Only offer a command from a standard install location.
    result={'status':'missing','platform':'windows' if WIN else 'mac'}
    if WIN:
        # Windows releases and the official CLI use different installation roots.
        bases=[Path.home()/'AppData/Local/Programs/DeepSeek Harness',Path('C:/Program Files/DeepSeek Harness')]
        candidates=[base/'resources/runtime/cli/bin'/entry for base in bases for entry in ('dsh.exe','dsh.cmd')]
        candidates.append(Path.home()/'AppData/Roaming/npm/dsh.cmd')
        for path in candidates:
            if path.is_file() and not path.is_symlink() and path.resolve()==path:
                return dict(result,status='found',command=str(path))
    elif sys.platform=='darwin':
        requirement='-R=anchor apple generic and identifier "com.deepseek.dsh" and certificate leaf[subject.OU] = "NAN929V4UM"'
        for apps in (Path('/Applications'),Path.home()/'Applications'):
            bundle=apps/'DeepSeek Harness.app'
            path=bundle/'Contents/Resources/runtime/cli/bin/dsh'
            if not path.is_file() or not os.access(path,os.X_OK):continue
            result['status']='unverified'
            if path.is_symlink() or path.resolve()!=path:continue
            try:
                check=subprocess.run(['/usr/bin/codesign','--verify','--strict',requirement,str(bundle)],**process_options())
            except (OSError,subprocess.SubprocessError):continue
            if check.returncode==0:return dict(result,status='verified',command=str(path))
    return result

class Bridge:
    def __init__(self,server,root):
        self.path=Path(root)/'CanvasAgents'
        self.server=server
        self.monitor=threading.Condition()
        self.testing=threading.Lock()
        self.live=None
        self.task=None
    def disable(self):
        if self.live:
            f=self.path/(self.live['client']+'.json')
            with contextlib.suppress(OSError,ValueError):
                if json.loads(f.read_text(encoding='utf-8')).get('token')==self.live['token']:f.unlink()
        self.live=None
        if self.task:
            self.task['reply']={'error':'此次画布授权已断开。'}
            self.task=None
        self.monitor.notify_all()
    def open(self,body):
        client=body.get('client');mode=body.get('mode');doc=body.get('projectId')
        if client not in CLIENTS or mode not in ('read','review','edit') or not isinstance(doc,str) or not doc or len(doc)>240:
            raise ValueError('请先打开本地画布并选择授权方式。')
        self.disable()
        self.path.mkdir(mode=0o700,exist_ok=True,parents=True)
        if self.path.is_symlink():raise ValueError('授权目录不可用。')
        if not WIN:self.path.chmod(0o700)
        state={'client':client,'mode':mode,'projectId':doc,'expires':time.time()+1800,'token':secrets.token_urlsafe(32)}
        target=self.path/(client+'.json')
        with tempfile.NamedTemporaryFile('w',encoding='utf-8',delete=False,dir=self.path) as f:
            json.dump({'token':state['token'],'port':self.server.server_port,'expires':state['expires']},f)
        os.replace(f.name,target)
        self.live=state
        return {'client':client,'mode':mode,'expires':state['expires']}
    def tick(self):
        if self.live and time.time()>=self.live['expires']:self.disable()
    def call(self,header,body):
        with self.monitor:
            self.tick()
            if not self.live or not header or not header.isascii() or not hmac.compare_digest(header,self.live['token']) or body.get('client')!=self.live['client']:
                return {'error':'未连接，请从当前画布重新授权。'}
            cmd=checked(body.get('op'),body.get('args'))
            if self.live['mode']=='read' and cmd['op']!='snapshot':return {'error':'本次仅授权读取。'}
            if self.task:return {'error':'前一个操作还在等待工作台回应，请稍后再试。'}
            cmd['expectedProjectId']=self.live['projectId']
            task={'key':secrets.token_urlsafe(15),'command':cmd,'deadline':time.time()+40}
            self.live['seen']=True
            self.task=task
            self.monitor.notify_all()
            self.monitor.wait_for(lambda:'reply' in task,timeout=43)
            if self.task is task:self.task=None
            return task.get('reply',{'error':'操作超时，未自动重试。请先读取当前画布确认状态。'})
    def screen(self,action,body):
        if action=='defaults':
            if body:raise ValueError('无需指定命令或路径。')
            return agent_defaults(self.path.parent)
        if action in ('check','computer'):
            if not self.testing.acquire(blocking=False):raise ValueError('正在检测，请稍后重试。')
            try:
                if action=='computer':
                    if body:raise ValueError('无需指定命令或路径。')
                    return computer_use_config()
                client=body.get('client')
                if set(body)!={'client'} or not isinstance(client,str) or client not in CLIENTS:
                    raise ValueError('请选择客户端。')
                total=_probe_tools(client,self.path)
                exists=has_client_config(client)
                with self.monitor:
                    authorized=bool(self.live and self.live['expires']>time.time() and self.live['client']==client)
                    return dict(client=client,tools=total,configFile=exists,authorized=authorized,
                                received=bool(authorized and self.live.get('seen')))
            finally:self.testing.release()
        with self.monitor:
            self.tick()
            if action=='config':return config(body.get('client'),self.path)
            if action=='enable':return self.open(body)
            if action=='disable':self.disable();return {'ok':True}
            if not self.live:return {'closed':True}
            if action=='next':
                self.monitor.wait_for(lambda:self.task or not self.live,timeout=4)
                self.tick()
                if not self.live:return {'closed':True}
                if self.task and not self.task.get('sent'):
                    self.task['sent']=True
                    return {k:self.task[k] for k in ('command','key','deadline')}
                return {}
            if not self.task or body.get('key')!=self.task['key']:return {'closed':True}
            if action=='ready':
                return {'ok':time.time()<self.task['deadline']}
            if action=='reply':
                self.task['reply']=({'error':str(body['error'])[:260]} if 'error' in body else {'result':body.get('result')})
                self.task=None;self.monitor.notify_all()
                return {'ok':True}
            raise ValueError('未知请求。')
    def handle(self,h,action,external=False):
        try:
            if h.command!='POST' or h.headers.get_content_type()!='application/json' or h.headers.get('Transfer-Encoding'):
                raise ValueError('请求无效。')
            if external:
                if h.headers.get('Origin') or h.headers.get('Cookie') or h.headers.get('Sec-Fetch-Site'):raise ValueError('只允许本机连接器。')
            elif h.headers.get('Origin')!=self.server.origin:raise ValueError('请从本地画布操作。')
            length=int(h.headers.get('Content-Length','0'))
            if length<2 or length>(2200000 if action=='reply' else 64000):raise ValueError('请求大小无效。')
            data=json.loads(h.rfile.read(length))
            if not isinstance(data,dict):raise ValueError('参数必须是对象。')
            result=self.call(h.headers.get('X-Canvas-Session',''),data) if external else self.screen(action,data)
            return h.json(result,403 if external and 'error' in result else 200)
        except (ValueError,TypeError,OSError,KeyError):
            return h.json({'error':'画布连接无效或操作参数不符合要求。'},400)


"""On-demand caption translation. ONNX memory is released when captions stop."""
from pathlib import Path
import atexit,contextlib,hmac,json,os,subprocess as sp,sys,threading
BASE=Path(__file__).resolve().parent
SECRET=os.environ.pop('STUDIO_CAPTION_KEY','')
lock=threading.Lock()
worker=None
timer=None
def shutdown():
    global worker
    with lock:
        if worker is not None:
            with contextlib.suppress(OSError,sp.TimeoutExpired):
                worker.stdin.close()
                worker.wait(timeout=1)
            if worker.poll() is None:worker.kill()
            worker=None
atexit.register(shutdown)
def translate(text,target):
    global worker,timer
    if not isinstance(text,str) or not text.strip() or len(text)>1600 or target not in ('en','zh'):
        raise ValueError('字幕需要 1 至 1600 个字符，请选择中文或英文。')
    if not lock.acquire(timeout=12):raise ValueError('翻译繁忙，请稍后再试。')
    try:
        if timer:timer.cancel()
        if worker is None or worker.poll()!=None:
            exe=BASE.parent/'runtime/bin/python3.12'
            command=[str(exe if exe.is_file() else Path(sys.executable)),'-I','-B','-u','-X','utf8',str(BASE/'subtitle_worker.py')]
            env={k:v for k,v in os.environ.items() if not k.startswith(('STUDIO_','PYTHON','DYLD_'))}
            worker=sp.Popen(command,cwd=BASE,env=env,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.DEVNULL,creationflags=getattr(sp,'CREATE_NO_WINDOW',0))
        this=worker
        fail=threading.Timer(32,this.kill);fail.daemon=True;fail.start()
        try:
            this.stdin.write((json.dumps({'text':text,'target':target})+'\n').encode())
            this.stdin.flush()
            answer=json.loads(this.stdout.readline(65536))
            if answer.get('error'):raise ValueError(answer['error'])
            return {'text':answer['text']}
        finally:fail.cancel()
    except (OSError,json.JSONDecodeError,KeyError):
        raise ValueError('本机字幕翻译组件暂不可用，请重新载入。') from None
    finally:
        timer=threading.Timer(75,shutdown);timer.daemon=True;timer.start()
        lock.release()
def handle(h,local):
    if not local:
        key=h.headers.get('X-Studio-Captions','')
        if not SECRET or not key.isascii() or not hmac.compare_digest(key,SECRET):return h.json({'error':'仅供学习字幕使用。'},403)
    elif h.headers.get('Origin')!='http://127.0.0.1:'+str(h.server.server_port):return h.json({'error':'无效来源。'},403)
    size=int(h.headers.get('Content-Length','0'))
    if not 0<size<=20000 or h.headers.get_content_type()!='application/json':return h.json({'error':'字幕请求格式不正确。'},400)
    data=json.loads(h.rfile.read(size))
    if not isinstance(data,dict):return h.json({'error':'字幕无效。'},400)
    return h.json(translate(data.get('text'),data.get('target')))

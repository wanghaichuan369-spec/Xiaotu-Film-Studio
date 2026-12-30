"""One local six-stem job. Only the native folder picker can mint destination tickets."""
import contextlib, hashlib, hmac, json, math, os, re, secrets, shutil, subprocess, sys, tempfile, threading, time
from pathlib import Path

HERE=Path(__file__).resolve().parent
MODEL=HERE/'models'/'htdemucs_6s_fp16weights.onnx'
DIGEST='7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869'
KEY=os.environ.pop('STUDIO_STEM_GRANT','')
WIN=os.name=='nt'
OPTIONS={'creationflags':getattr(subprocess,'CREATE_NO_WINDOW',0)}
GUARD=threading.Lock()
TICKETS={}
JOB={'state':'idle'}
LABELS={'vocals':'人声','drums':'鼓','bass':'贝斯','guitar':'吉他','piano':'钢琴','other':'其他'}
class Cancelled(Exception):pass

def grant(body):
    raw=body.get('path')
    if not isinstance(raw,str) or not raw or not Path(raw).is_absolute():raise ValueError('请选择保存位置。')
    path=Path(raw).resolve(strict=True)
    if not path.is_dir():raise ValueError('请选择文件夹。')
    ticket=secrets.token_urlsafe(32)
    with GUARD:
        TICKETS.clear()
        TICKETS[ticket]=(path,time.monotonic()+240)
    return {'ticket':ticket,'path':str(path)}

class Task:
    def __init__(self,src,parent,ffmpeg,opts,duration):
        self.src=src
        self.parent=parent
        self.ffmpeg=ffmpeg
        self.opts=opts
        self.duration=duration
        self.abort=threading.Event()
        self.cancel_file=None
        self.result=None
        self.lock=threading.Lock()
        self.data={'id':secrets.token_urlsafe(24),'state':'running','progress':0,'name':src.name,'message':'正在准备分轨'}
    def status(self):
        with self.lock:return self.data.copy()
    def report(self,**fields):
        with self.lock:self.data.update(fields)
    def cancel(self):
        with self.lock:
            if self.data['state']=='running':
                self.abort.set()
                self.data['message']='正在取消并清理临时文件'
                if self.cancel_file:
                    with contextlib.suppress(OSError):self.cancel_file.touch()
    def check(self):
        if self.abort.is_set():raise Cancelled()
    def run(self):
        try:
            self.process()
        except Cancelled:self.report(state='cancelled',message='已取消分轨，原文件保留。')
        except ValueError as error:self.report(state='failed',message=str(error))
        except PermissionError:self.report(state='failed',message='无法写入所选位置，请选择有写入权限的本地文件夹。')
        except OSError:self.report(state='failed',message='请检查文件、可用空间和分轨运行组件。')
        except Exception:self.report(state='failed',message='分轨未完成，请检查素材格式和运行组件。')
    def process(self):
        if not MODEL.is_file() or not self.ffmpeg:raise ValueError('未找到分轨组件，请使用完整的工作台安装包。')
        self.check()
        digest=hashlib.sha256()
        with MODEL.open('rb') as f:
            for part in iter(lambda:f.read(1024**2),b''):digest.update(part)
        if digest.hexdigest()!=DIGEST:raise ValueError('分轨模型校验未通过，请重新安装。')
        py=HERE.parent/'runtime'/'bin'/'python3.12'
        if WIN or not py.is_file():py=Path(sys.executable)
        name=re.sub(r'[\\/:*?"<>|\x00-\x1f]','_',self.src.stem).strip(' .')[:48] or '音频'
        name=name.encode('utf-8')[:114].decode('utf-8','ignore')
        if self.parent.resolve()!=self.parent or not self.parent.is_dir():raise ValueError('保存位置已改变，请重新选择。')
        budget=shutil.disk_usage(self.parent).free-64*1024**2
        if budget<=0 or (self.duration>0 and budget<self.duration*44100*8*7):
            raise ValueError('空间不足。每分钟音频需约 142 MB 临时及导出空间。')
        with tempfile.TemporaryDirectory(prefix='.studio-stems-',dir=self.parent) as tmp:
            root=Path(tmp)
            pcm=root/'audio.raw'
            self.cancel_file=root/'cancel'
            out=root/'stems'
            out.mkdir()
            self.check()
            self.report(progress=.025,message='正在解码本地音频')
            maximum=min(budget//7,4294960000)
            cmd=[str(self.ffmpeg),'-nostdin','-hide_banner','-v','error','-xerror','-protocol_whitelist','file,pipe',
                 *self.opts,'-i',str(self.src),'-map','0:a:0','-vn','-ar','44100','-ac','2','-c:a','pcm_f32le',
                 '-f','f32le','-fs',str(maximum),str(pcm)]
            with subprocess.Popen(cmd,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,**OPTIONS) as proc:
                while proc.poll() is None:
                    if self.abort.wait(.15):
                        proc.terminate();raise Cancelled()
                if proc.returncode or not pcm.exists() or pcm.stat().st_size<8:
                    raise ValueError('此文件没有可解码的音频，请换用 WAV、MP3、M4A 或 FLAC。')
            self.check()
            if pcm.stat().st_size>=maximum or shutil.disk_usage(root).free<pcm.stat().st_size*6+16*1024**2:
                raise ValueError('可用磁盘空间不足，或单轨超出了 WAV 容量。请选择空间更大的目录或缩短素材。')
            self.report(progress=.05,message='正在加载本机六轨模型')
            cmd=[str(py),'-I','-B','-u','-X','utf8',str(HERE/'stem_worker.py'),'--pcm',str(pcm),
                 '--out',str(out),'--model',str(MODEL),'--cancel',str(self.cancel_file)]
            env={k:v for k,v in os.environ.items() if not k.startswith(('STUDIO_','PYTHON','DYLD_'))}
            env.update(OMP_NUM_THREADS='2',OPENBLAS_NUM_THREADS='1',VECLIB_MAXIMUM_THREADS='2')
            done=False;failure=None
            with subprocess.Popen(cmd,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                                  cwd=tmp,env=env,encoding='utf-8',errors='replace',**OPTIONS) as proc:
                try:
                    for line in proc.stdout:
                        if self.abort.is_set():continue
                        try:msg=json.loads(line)
                        except ValueError:continue
                        if 'error' in msg:failure=str(msg['error'])[:220]
                        if msg.get('done'):done=True
                        if 'progress' in msg:
                            self.report(progress=.06+.91*min(1,max(0,float(msg['progress']))),message='正在本机分离六个声部')
                    code=proc.wait()
                finally:
                    if proc.poll() is None:proc.terminate()
            self.check()
            if code or not done:raise ValueError(failure or '本地分轨组件启动失败，请检查系统版本及可用内存。')
            paths=[]
            for stem,lab in LABELS.items():
                file=out/(stem+'.wav')
                if not file.is_file() or file.stat().st_size<44:raise ValueError('分轨输出不完整，已停止导出。')
                with file.open('rb') as f:
                    hdr=f.read(12)
                    if hdr[:4]!=b'RIFF' or hdr[8:]!=b'WAVE':raise ValueError('分轨音频格式校验失败。')
                pretty=lab+' - '+stem+'.wav'
                file.rename(out/pretty)
                paths.append(pretty)
            self.check()
            target=self.parent/(name+' - 六轨 '+time.strftime('%Y%m%d-%H%M%S')+'-'+secrets.token_hex(3))
            with self.lock:
                if self.abort.is_set():raise Cancelled()
                if target.exists() or target.is_symlink():raise ValueError('导出路径冲突，请重试。')
                out.rename(target)
                self.result=target
                self.data.update(state='done',progress=1,message='已保存 6 个 WAV 文件',files=paths,path=str(target))

def dispatch(handler,path,read_source):
    global JOB
    if handler.command!='POST':return handler.json({'error':'仅允许本地操作'},405)
    size=int(handler.headers.get('Content-Length','0'))
    if size<=0 or size>30000 or handler.headers.get_content_type()!='application/json':
        return handler.json({'error':'无效请求'},400)
    body=json.loads(handler.rfile.read(size))
    if not isinstance(body,dict):raise ValueError('参数无效。')
    if path=='/api/stems/grant':
        supplied=handler.headers.get('X-Studio-Stems','')
        if not KEY or not supplied.isascii() or not hmac.compare_digest(supplied,KEY):
            return handler.json({'error':'请使用系统目录选择器。'},403)
        return handler.json(grant(body))
    if handler.headers.get('Origin')!='http://127.0.0.1:'+str(handler.server.server_port):
        return handler.json({'error':'请从音效库访问。'},403)
    if path=='/api/stems/start':
        ticket=body.get('ticket')
        if not isinstance(ticket,str):raise ValueError('请选择保存位置。')
        with GUARD:
            entry=TICKETS.pop(ticket,None)
            if not entry or time.monotonic()>entry[1]:return handler.json({'error':'请重新确认保存位置。'},403)
            if isinstance(JOB,Task) and JOB.status()['state']=='running':
                return handler.json({'error':'已有分轨任务正在运行。'},409)
            src,ffmpeg,opts,duration=read_source(int(body['id']))
            if src.suffix.lower() in {'.mid','.midi'}:raise ValueError('MIDI 不是混音音频，请先导出为 WAV。')
            JOB=job=Task(src,entry[0],ffmpeg,opts,float(duration or 0))
            threading.Thread(target=job.run,name='studio-stems',daemon=True).start()
            return handler.json(job.status(),202)
    job=JOB
    if not isinstance(job,Task) or job.data['id']!=body.get('job'):
        return handler.json({'error':'任务已结束或不存在。'},404)
    if path=='/api/stems/cancel':job.cancel()
    elif path=='/api/stems/show':
        if job.result is None or not job.result.is_dir() or job.result.is_symlink():raise ValueError('未找到导出目录。')
        if WIN:os.startfile(str(job.result))
        else:subprocess.Popen(['/usr/bin/open',str(job.result)])
    elif path!='/api/stems/status':return handler.json({'error':'无此操作。'},404)
    return handler.json(job.status())


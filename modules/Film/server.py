"""Local-only film bench. No media is submitted without an explicit agent request."""
import argparse, base64, csv, hashlib, hmac, html, io, json, math, mimetypes, os, re, secrets, signal, subprocess, sys, tempfile, threading, time, uuid, zipfile
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit, parse_qs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from fractions import Fraction
from concurrent.futures import ThreadPoolExecutor
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/'vendor'))
from studio_index import records, permitted
FF=os.environ['STUDIO_FFMPEG']
PROBE=os.environ['STUDIO_FFPROBE']
LOCK=threading.RLock()
io_gate=threading.Semaphore(3)
def read(p,default):
    try:return json.loads(p.read_bytes())
    except (OSError,ValueError):return default
def save(p,x):
    tmp=p.with_name('.'+uuid.uuid4().hex)
    tmp.write_text(json.dumps(x,ensure_ascii=False,allow_nan=False),encoding='utf-8')
    tmp.replace(p)
def num(x,low=0,high=1):
    v=float(x)
    if not math.isfinite(v):raise ValueError('时间无效')
    return max(low,min(v,high))
def run(args,timeout=100):
    try:
        with io_gate:
            r=subprocess.run(args,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
        if r.returncode:raise ValueError('解码或写入失败，请检查原片、选区及可用空间。')
        return r.stdout
    except subprocess.TimeoutExpired:raise ValueError('解码超时，请缩小选区再试。')
def meta(p):
    a=json.loads(run([PROBE,'-v','error','-protocol_whitelist','file,pipe','-show_entries','stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration:stream_disposition=attached_pic:format=duration','-of','json',str(p)],20))
    vid=next((x for x in a['streams'] if x.get('codec_type')=='video' and not x.get('disposition',{}).get('attached_pic')),None)
    if not vid:raise ValueError('没有可读取的视频轨道')
    try:fps=float(Fraction(vid['avg_frame_rate']))
    except Exception:fps=0
    try:fps=fps or float(Fraction(vid['r_frame_rate']))
    except Exception:fps=24
    duration=float(vid.get('duration') or a.get('format',{}).get('duration',0))
    if duration<=0:raise ValueError('无法识别时长')
    audio=next((x.get('codec_name') for x in a['streams'] if x.get('codec_type')=='audio'),None)
    return dict(w=vid['width'],h=vid['height'],codec=vid['codec_name'],audio=audio,dur=duration,fps=round(num(fps or 24,1,240),6),native=p.suffix.lower() in ['.mov','.mp4','.m4v'] and vid['codec_name'] in ('h264','hevc') and audio in (None,'aac','mp3','alac'))
def ff(p,t):
    return [FF,'-nostdin','-loglevel','error','-y','-threads','4','-ss',f'{t:.7f}','-protocol_whitelist','file,pipe','-i',str(p),'-map','0:V:0','-sn','-dn']
def still(p,t,w=0):
    return run(ff(p,t)+['-frames:v','1','-an']+(['-vf',f'scale={w}:-2'] if w else [])+['-f','image2pipe','-vcodec','mjpeg' if w else 'png','-q:v','3','pipe:1'])
def clock(t):
    m,s=divmod(round(t,3),60);h,m=divmod(int(m),60);return f'{h:02d}:{m:02d}:{s:06.3f}'
def label(v):return re.sub(r'[^\w .·-]','_',v)[:50].strip('. ') or '镜头'
def span(a,r):
    i=num(a['i'],0,r['dur']);o=num(a['o'],0,r['dur'])
    if o-i<.01:raise ValueError('请先设置入点和出点')
    return i,o
class Library:
    def __init__(self,data):
        self.data=data;self.out=data/'导出';self.cache=data/'缓存';self.books=data/'笔记'
        for p in [self.out,self.cache,self.books]:p.mkdir(parents=True,exist_ok=True)
        self.cachemap={};self.job={};self.stop=threading.Event()
        self.index=data/'片库.json';self.opts=data/'设置.json'
        self.settings=read(self.opts,{})
        self.db=read(self.index,{})
        self.labels=self.settings.setdefault('labels',{})
        for key,row in self.db.items():
            if row.get('favorite') or row.get('alias'):
                self.labels[key]={name:row[name] for name in ('favorite','alias') if name in row}
        save(self.opts,self.settings)
        self.examples={}
        self.scan()
        self.trim()
    def trim(self):
        files=sorted(self.cache.glob('*.mp4'),key=lambda p:p.stat().st_mtime,reverse=True)
        for p in files[10:]:
            try:p.unlink()
            except OSError:pass
        for p in self.cache.glob('*.part*'):
            if time.time()-p.stat().st_mtime>3600:p.unlink(missing_ok=True)
    def scan(self):
        with LOCK:
            current = {}
            for entry in records('video'):
                path = Path(entry['path'])
                key = entry['id']
                tag = f"{entry['size']}-{int(entry['mtime']*1e9)}"
                row = self.db.get(key,self.labels.get(key,{}).copy())
                if row.get('tag') != tag:
                    row = {k:v for k,v in row.items() if k in ('alias','favorite')}
                row.update(id=key, path=str(path), group=path.parent.name or '视频',
                           name=path.stem, year='', license='', source='', size=entry['size'], tag=tag)
                current[key] = row
            self.db = current
            save(self.index,self.db)
            return self.list()
    def list(self):
        return dict(items=[dict(r,example=(self.examples.get(r['id']) or {}).get('tags',''),online=True) for r in self.db.copy().values()],last=self.settings.get('last',''),endpoint=self.settings.get('endpoint',''),model=self.settings.get('model',''))
    def item(self,k):
        r=self.db[k];p=Path(r['path'])
        if not permitted(p):raise FileNotFoundError
        if 'dur' not in r:
            x=meta(p)
            with LOCK:r.update(x);save(self.index,self.db)
        return r,p
    def thumb(self,k,t=None):
        r,p=self.item(k)
        if t is not None:return still(p,num(t,0,r['dur']-1/r['fps']),480)
        out=self.cache/(k+r['tag']+'.jpg')
        if not out.exists():
            buf=still(p,r['dur']*.37,336)
            if not buf:raise ValueError('封面不可用')
            out.write_bytes(buf)
        return out.read_bytes()
    def proxy(self,k,t):
        r,p=self.item(k);t=int(num(t,0,r['dur'])//40)*40
        out=self.cache/f"{k}-{r['tag']}-{t}.mp4"
        with LOCK:guard=self.cachemap.setdefault(out.name,threading.Lock())
        with guard:
            if not out.exists():
                tmp=out.with_suffix('.part.mp4')
                run(ff(p,t)+['-map','0:a:0?','-t','40.15','-vf',"scale='min(1280,iw)':-2,format=yuv420p",'-c:v','libx264','-preset','ultrafast','-threads','4','-crf','19','-c:a','aac','-ac','2','-movflags','faststart',str(tmp)],180)
                tmp.replace(out)
                with LOCK:self.trim()
        return out
    def dest(self,r,t,name,ext):
        return self.out/(label(r.get('alias') or r['name'])+'_'+clock(t).replace(':','-')+'_'+name+'_'+uuid.uuid4().hex[:6]+'.'+ext)
    def capture(self,r,p,a):
        t=num(a['t'],0,max(0,r['dur']-1/r['fps']))
        out=self.dest(r,t,'原帧','png');buf=still(p,t)
        if not buf:raise ValueError('没有读到画面，请回退一帧。')
        out.write_bytes(buf);return dict(file=out.name)
    def gif(self,r,p,a):
        i,o=span(a,r);width=int(num(a['width'],240,1280));fps=int(num(a['fps'],4,24))
        if o-i>30.001:raise ValueError('GIF 选区最长 30 秒')
        out=self.dest(r,i,'循环','gif')
        vf=f'fps={fps},scale={width}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff:max_colors=224[pal];[b][pal]paletteuse=dither=sierra2_4a'
        tmp=self.cache/(out.stem+'.part.gif')
        run(ff(p,i)+['-an','-t',str(o-i),'-vf',f'trim=duration={o-i},'+vf,'-loop','0',str(tmp)],180)
        if tmp.stat().st_size<50:raise ValueError('选区太短，无法生成 GIF')
        tmp.replace(out);return dict(file=out.name)
    def savebook(self,k,b):
        if k not in self.db or not isinstance(b,dict):raise ValueError('笔记无效')
        with LOCK:
            save(self.books/(k+'.json'),b)
            self.settings['last']=k;save(self.opts,self.settings)
        return {'ok':True}
    def cut(self,r,p,a):
        i,o=span(a,r)
        threshold=num(a.get('threshold',.25),.03,.9)
        with LOCK:
            if self.job.get('running'):raise ValueError('已有拆镜任务')
            self.stop.clear()
            job=self.job=dict(id=r['id'],running=True,i=i,o=o,progress=0,cuts=[],error='')
        def worker():
            try:
                vf=f"scale=256:-2,select=gt(scene\\,{threshold}),metadata=print:key=lavfi.scene_score:file=-:direct=1"
                args=ff(p,i)+['-an','-t',str(o-i),'-vf',f'trim=duration={o-i},'+vf,'-progress','pipe:1','-nostats','-fps_mode','vfr','-f','null','-']
                with subprocess.Popen(args,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True) as proc:
                    job['_proc']=proc
                    for line in proc.stdout:
                        if self.stop.is_set():proc.terminate();break
                        m=re.search(r'pts_time:([\d.]+)',line)
                        if m:
                            pos=i+float(m[1]);cuts=job['cuts']
                            if pos-(cuts[-1] if cuts else i)>.16 and o-pos>.12:cuts.append(round(pos,5))
                            job['progress']=min(.999,(pos-i)/(o-i))
                    if proc.wait() and not self.stop.is_set():raise ValueError('拆镜解码失败')
                job['progress']=1
            except Exception as e:job['error']=str(e)
            finally:
                job.pop('_proc',None)
                if self.stop.is_set():job['error']='已取消拆镜'
                job['running']=False
        threading.Thread(target=worker,daemon=True).start()
        return {'ok':True}
    def status(self,cancel=False):
        if cancel:
            self.stop.set()
            if proc:=self.job.get('_proc'):proc.terminate()
        return {k:v for k,v in self.job.copy().items() if not k.startswith('_')}

    def export(self,r,p,a):
        b=read(self.books/(r['id']+'.json'),{})
        cards=b.get('cards',[])
        if not cards:raise ValueError('请先保存一张拉片卡')
        name=r.get('alias') or r['name']
        out=self.dest(r,0,'拉片表',a['type'] if a['type'] in ['csv','html'] else 'html')
        rows=[['片名','入点','出点','秒数','标签','笔记','运镜','构图','色彩','迁移提示词','智能体']]
        body=[]
        for c in sorted(cards,key=lambda c:c['i']):
            i,o=span(c,r);parts=c.get('parts',{})
            row=[name,clock(i),clock(o),round(o-i,3),c.get('tags',''),c.get('note',''),*[parts.get(k,'') for k in ['运镜','构图','色彩']],c.get('prompt',''),c.get('reply','')]
            rows.append(row)
            if out.suffix=='.html':
                esc=lambda x:html.escape(str(x))
                fields=''.join(f'<p><b>{k}</b> {esc(v)}</p>' for k,v in zip(rows[0][4:],row[4:]) if v)
                frames=''
                for t in [i,(i+o)/2,max(i,o-1/r['fps'])]:
                    try:frames+='<img src="data:image/jpeg;base64,'+base64.b64encode(still(p,t,480)).decode()+'">'
                    except ValueError:pass
                body.append(f'<section><h2>{clock(i)} → {clock(o)} · {o-i:.2f} s</h2><div>{frames}</div>{fields}</section>')
        if out.suffix=='.csv':
            with out.open('w',encoding='utf-8-sig',newline='') as f:
                csv.writer(f).writerows([[("'"+x if isinstance(x,str) and x.lstrip().startswith(('=','+','-','@')) else x) for x in row] for row in rows])
        else:
            out.write_text('<!doctype html><meta charset="utf-8"><title>拉片手记</title><style>body{max-width:1120px;margin:5vw auto;padding:16px;font:16px/1.7 system-ui;background:#191b1f;color:#eeeeed}h2,b{color:#eabc76}img{width:33%}section{border-top:1px solid #575757;break-inside:avoid;margin:30px 0}p{white-space:pre-wrap;overflow-wrap:anywhere}b{margin-right:12px}@media print{body,h2,b{color:#111;background:white}}</style><h1>'+html.escape(name)+' · 拉片手记</h1>'+''.join(body))
        return {'file':out.name}
    def board(self,r,a):
        i,o=span(a,r);dur=o-i
        if not .25<=dur<=120.01:raise ValueError('分镜练习镜头需 0.25 至 120 秒')
        d=a['analysis']
        if not d['canTrack']:raise ValueError('该段跟踪信息不足或包含切点，请选取单镜头重试')
        keys=[];last=-1
        for t,x,y,z,roll in d['track'][:20]:
            fr=round(num(t)*(round(dur*24)-1))
            if fr<=last:continue
            last=fr
            keys.append(dict(time=fr/24,ease='linear',yaw=num(-math.degrees(math.atan(x*24*1.778/35)),-80,80),pitch=num(math.degrees(math.atan(y*24/35)),-65,65),roll=num(-roll*180/math.pi,-80,80),focal=num(35*math.exp(num(z,-2,2)),12,180)))
        title='拉片练习 · '+(r.get('alias') or r['name'])
        objects=[dict(id='actorA',model='actor',name='演员',x=0,z=0,action='idle',color='#B66B47'),dict(id='tree1',model='tree',name='树',x=-1.8,z=2),dict(id='lamp1',model='streetlight',name='路灯',x=1.6,z=1.5)]
        shot=dict(title=title,script=a['prompt'][:12000],scene='拉片练习',duration=dur,size='full',angle='eye',position='front',motion='static',focal=35,subjects=[],props=[],moves=[],reason='由屏幕运动估算的摇俯、旋转及变焦练习。机位深度与真实焦距未知。',stage=dict(objects=objects,background='studio',hideSubjects=True,camera=dict(keys=keys)))
        doc=dict(format='jingxu',version=2,project=dict(name=title,script=shot['script'],aspect='16:9',shots=[shot]))
        out=self.dest(r,i,'运镜练习','jingxu')
        with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:z.writestr('project.json',json.dumps(doc,ensure_ascii=False))
        return {'file':out.name,'path':str(out)}
    def act(self,action,a):
        if action=='writing':
            import writing
            return writing.handle(self,a,still)
        if action=='scan':return self.scan()
        if action in ('status','cancel'):return self.status(action=='cancel')
        k=a['id']
        if action=='save':return self.savebook(k,a['book'])
        if action=='edit':
            with LOCK:
                r=self.db[k]
                if 'alias' in a:r['alias']=str(a['alias']).strip()[:180]
                if 'favorite' in a:r['favorite']=bool(a['favorite'])
                self.labels[k]={name:r[name] for name in ('favorite','alias') if name in r}
                save(self.opts,self.settings)
                save(self.index,self.db)
                return r
        r,p=self.item(k)
        if action=='metrics':
            import metrics
            return metrics.handle(self,r,p,a,ff,run,span)
        if action=='open':
            book=read(self.books/(k+'.json'),{})
            return dict(item=r,book=book,example=self.examples.get(k))
        if action=='png':return self.capture(r,p,a)
        if action=='gif':return self.gif(r,p,a)
        if action=='cut':return self.cut(r,p,a)
        if action=='shotcsv':
            cuts=read(self.books/(k+'.json'),{}).get('cuts',[])
            if len(cuts)<2:raise ValueError('请先拆镜')
            out=self.dest(r,0,'镜头表','csv')
            with out.open('w',encoding='utf-8-sig',newline='') as fp:
                writer=csv.writer(fp);writer.writerow(['镜号','入点','出点','时长（秒）','起始帧估计','结束帧估计'])
                for j,(i,o) in enumerate(zip(cuts,cuts[1:]),1):writer.writerow([j,clock(i),clock(o),round(o-i,4),round(i*r['fps']),round(o*r['fps'])-1])
            return {'file':out.name}
        if action=='report':return self.export(r,p,a)
        if action=='board':return self.board(r,a)
        if action in ('analyse','agent'):
            import vision
            i,o=span(a,r)
            if action=='analyse':return vision.sample(p,i,o,run,ff,str(a.get('goal',''))[:800])
            if a.get('confirmed')!=True or o-i>120.01:raise ValueError('请确认本次发送范围')
            cfg=a['cfg']
            frames=[vision.jpeg(p,min(i+(o-i)*x,max(0,r["dur"]-1/r["fps"])),still) for x in (.03,.25,.5,.75,.97)]
            answer=vision.agent(cfg,frames,a['question'][:6000])
            with LOCK:
                self.settings.update(endpoint=cfg['endpoint'],model=cfg['model']);save(self.opts,self.settings)
            return dict(reply=answer)
        raise ValueError('未知动作')


class Handler(BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def log_message(self,*args): pass

    def sendbody(self,status,body=b'',ctype='text/plain; charset=utf-8',headers=()):
        self.send_response(status)
        self.send_header('Content-Type',ctype)
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        for k,v in headers: self.send_header(k,v)
        self.end_headers()
        if self.command!='HEAD': self.wfile.write(body)

    def json(self,value,status=200):
        self.sendbody(status,json.dumps(value,ensure_ascii=False).encode(),'application/json; charset=utf-8')

    def file(self,p,ctype=None,cache=False,download=False):
        if not p.is_file(): raise FileNotFoundError
        with open(p,'rb') as f:
            size=os.fstat(f.fileno()).st_size
            span=self.headers.get('Range','')
            start,end=0,size-1
            if span:
                match=re.fullmatch(r'bytes=(\d*)-(\d*)',span)
                if match and any(match.groups()):
                    left,right=match.groups()
                    start=int(left) if left else max(0,size-int(right))
                    end=min(size-1,int(right)) if left and right else size-1
                else: start=size
                if start> end or start>=size:
                    return self.sendbody(416,headers=[('Content-Range',f'bytes */{size}')])
            self.send_response(206 if span else 200)
            self.send_header('Content-Type',ctype or {'.js':'application/javascript','.css':'text/css'}.get(p.suffix.lower()) or mimetypes.guess_type(str(p))[0] or 'application/octet-stream')
            if download:
                self.send_header('Content-Disposition',"attachment; filename=book-audio.m4a; filename*=UTF-8''"+quote(p.name,safe=''))
            self.send_header('Content-Length',str(max(0,end-start+1)))
            self.send_header('Accept-Ranges','bytes')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Cache-Control','private, max-age=3600' if cache else 'no-store')
            self.send_header('Content-Security-Policy',"default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'")
            if span: self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
            self.end_headers()
            if self.command=='HEAD': return
            f.seek(start)
            remaining=end-start+1
            while remaining>0:
                chunk=f.read(min(remaining,256*1024))
                if not chunk: break
                self.wfile.write(chunk)
                remaining-=len(chunk)

    def do_HEAD(self): self.run(False)
    def do_GET(self): self.run(False)
    def do_POST(self): self.run(True)

    def run(self,post):
        try:
            self.route(post)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError): pass
        except (FileNotFoundError,NotADirectoryError): self.json({'error':'未找到原件，请检查资料盘是否已连接。'},404)
        except KeyError as e: self.json({'error':str(e).strip("'")},404)
        except (ValueError,TypeError,OverflowError) as e: self.json({'error':str(e)},400)
        except PermissionError: self.json({'error':'系统未授权读取这份资料。'},403)
        except Exception as e:
            print('Request failed:',type(e).__name__,file=sys.stderr,flush=True)
            self.json({'error':'读取失败，请重试或打开原件。'},500)

    def route(self,post):
        s=self.server
        loc=urlsplit(self.path)
        path=unquote(loc.path)
        host='127.0.0.1:'+str(s.server_port)
        if self.headers.get('Host')!=host: return self.sendbody(403)
        if not post and path=='/launch' and hmac.compare_digest(parse_qs(loc.query).get('key',[''])[0],s.token):
            return self.sendbody(303,headers=[('Location','/'),('Set-Cookie',f'sundaoFilm={s.token}; HttpOnly; SameSite=Strict; Path=/')])
        if not any(hmac.compare_digest(v.strip(),'sundaoFilm='+s.token) for v in self.headers.get('Cookie','').split(';')): return self.sendbody(403)
        lib=s.lib
        if post:
            if self.headers.get('Origin','http://'+host)!='http://'+host or self.headers.get('Content-Type','').split(';')[0]!='application/json': return self.sendbody(403)
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=(46 if path in ('/api/writing','/api/metrics','/api/save') else 8)*1024*1024: return self.sendbody(413)
            a=json.loads(self.rfile.read(length))

            if path.startswith('/api/'):return self.json(lib.act(path[5:],a))
        if path=='/list':return self.json(lib.list())
        if path in ['/','/film.css','/film.js','/writing.js','/writing.css','/cv.js','/cv.css']:return self.file(ROOT/'ui'/('index.html' if path=='/' else path[1:]))
        key=path.split('/')[-1];q=parse_qs(loc.query)
        if path.startswith('/cover/'):return self.sendbody(200,lib.thumb(key),'image/jpeg')
        if path.startswith('/still/'):return self.sendbody(200,lib.thumb(key,q['t'][0]),'image/jpeg')
        if path.startswith('/movie/'):
            r,p=lib.item(key)
            if not r['native']:raise ValueError('请使用兼容模式')
            return self.file(p,'video/quicktime' if p.suffix.lower()=='.mov' else 'video/mp4')
        if path.startswith('/proxy/'):return self.file(lib.proxy(key,q['t'][0]),'video/mp4')
        return self.sendbody(404)


class Server(ThreadingHTTPServer):
    daemon_threads=True
    request_queue_size=64
    def handle_error(self,request,client_address):
        if not isinstance(sys.exc_info()[1],(ConnectionResetError,BrokenPipeError,ConnectionAbortedError)):
            super().handle_error(request,client_address)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--data',type=Path,required=True)
    ap.add_argument('--assets',type=Path,default=ROOT)
    ap.add_argument('--audio-dir',type=Path)
    ap.add_argument('--parent',type=int)
    args=ap.parse_args()
    if args.parent and os.name!='nt':
        # Scope the scanner, thumbnail tools and conversions to this workspace.
        if os.getpgrp() != os.getpid():
            os.setpgid(0, 0)
        def stop_workers(signum, frame):
            signal.signal(signal.SIGTERM, signal.SIG_IGN)
            os.killpg(os.getpid(), signal.SIGTERM)
            # Give active conversions time to close their temporary files.
            time.sleep(0.35)
            os.killpg(os.getpid(), signal.SIGKILL)
        signal.signal(signal.SIGTERM, stop_workers)
        def watch():
            while os.getppid() == args.parent:
                time.sleep(0.5)
            os.kill(os.getpid(), signal.SIGTERM)
        threading.Thread(target=watch, daemon=True).start()
    s=Server(('127.0.0.1',0),Handler)
    s.lib=Library(args.data)
    s.token=secrets.token_urlsafe(32)
    print(f'http://127.0.0.1:{s.server_port}/launch?key={s.token}',flush=True)
    s.serve_forever()
if __name__=='__main__':
    main()

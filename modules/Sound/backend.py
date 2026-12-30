import stem_jobs
"""Loopback-only media server for the desktop library."""
import signal, hmac, secrets
import argparse,array,contextlib,functools,hashlib,http.server,json,math,os,re,shutil,sqlite3,subprocess,sys,tempfile,threading,time,urllib.parse,uuid
from pathlib import Path
from library_location import copy_path
from studio_index import permitted, reveal, DATA
from build_library import SCHEMA, IDX
from library_index import LibraryIndex
from import_jobs import ImportJobs, Busy, save_sound
from importer import init_db, probe_file
HERE=Path(__file__).resolve().parent
WIN=os.name=='nt'
RUN_OPTIONS={'creationflags':getattr(subprocess,'CREATE_NO_WINDOW',0)}
AUDIO_ROOT=DATA/'Sound'
PLAY_MODES=('sequential','repeat-list','repeat-one','shuffle','single')
local=threading.local()
lockpool=[threading.Lock() for _ in range(97)]
converts=threading.BoundedSemaphore(3)
active_previews=set()
MIMES={'mp3':'audio/mpeg','wav':'audio/wav','flac':'audio/flac','m4a':'audio/mp4','aac':'audio/aac','aif':'audio/aiff','aiff':'audio/aiff'}
def js(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':'))
def db():
    con=getattr(local,'con',None)
    if con is None:
        con=sqlite3.connect(CATALOG.as_uri()+'?mode=ro&immutable=1',uri=True,timeout=10)
        con.row_factory=sqlite3.Row
        con.execute("ATTACH DATABASE ? AS userdb",(str(USERDB),))
        con.execute("ATTACH DATABASE ? AS extra",(str(IMPORTDB),))
        con.execute('pragma cache_size=-10000')
        local.con=con
    return con
def diskpath(r):
    return Path(r['root_path'])/r['subpath']
def one(i):
    r=LIBRARY.one(db(),i)
    path=source(r)
    if json.loads(r['payload']).get('unprobed'):
        with lockpool[i%len(lockpool)]:
            r=LIBRARY.one(db(),i)
            if json.loads(r['payload']).get('unprobed'):
                current=path.stat()
                meta=probe_file(path,path.suffix[1:].lower(),current.st_size)
                if meta:
                    with contextlib.closing(sqlite3.connect(IMPORTDB,timeout=15)) as conn,conn:
                        save_sound(conn,i,r['rel'],r['source_id'],r['subpath'],round(current.st_mtime*1e9),current.st_size,meta)
                    LIBRARY.invalidate()
                    r=LIBRARY.one(db(),i)
    return r
def public(r):
    m=json.loads(r['payload'])
    p=diskpath(r)
    root=Path(r['root_path'] or AUDIO_ROOT)
    m.update(id=r['id'],rel=r['rel'],path=str(p),sourceId=r['source_id'],sourceOnline=p.is_file(),sourcePath=str(root),subpath=r['subpath'],filename=p.name,title=r['title'],duration=r['duration'],kind=r['kind'],category=r['category'],subcategory=r['subcategory'],confidence=r['confidence'],favorite=bool(r['favorite']),note=r['note'] or '',customUse=r['custom_use'] or '',customMethod=r['custom_method'] or '',customTags=json.loads(r['custom_tags'] or '[]'))
    return m
def source(r):
    p=diskpath(r)
    if not permitted(p):raise FileNotFoundError('找不到原文件，请接回素材盘并检查原路径。')
    return p
def decode_opts(m):
    if m.get('audioOffset') and m.get('demuxInput'):
        return ['-f',str(m['demuxInput']),'-skip_initial_bytes',str(m['audioOffset'])]
    return []
def prepared(r,force=False):
    p=source(r); m=json.loads(r['payload'])
    ext=p.suffix.lower().lstrip('.')
    codec=(m.get('codec') or '').lower()
    raw=(ext=='mp3' and codec in ('mp3','mp3float','mp3adu')) or (ext=='wav' and codec in ('pcm_s16le','pcm_s24le','pcm_s32le','pcm_f32le','pcm_u8')) or (ext=='flac' and codec=='flac') or (ext=='m4a' and codec in ('aac','alac')) or (ext=='aac' and codec=='aac')
    if raw and not force and not m.get('audioOffset'):return p,MIMES[ext]
    sig=hashlib.blake2s((str(p)+str(p.stat().st_size)+str(p.stat().st_mtime_ns)).encode(),digest_size=12).hexdigest()
    midi=(m.get('status')=='midi' or ext in {'mid','midi'})
    final=CACHE/(sig+('.wav' if midi else '.m4a'))
    with lockpool[r['id']%len(lockpool)]:
        if final.exists() and final.stat().st_size>44:
            os.utime(final,None)
            return final,('audio/wav' if midi else 'audio/mp4')
        with converts:
            temp=CACHE/(sig+'-'+uuid.uuid4().hex+'.part'+final.suffix)
            if midi:cmd=[str(MIDI_RENDER),str(p),str(temp)]
            else:
                if not FFMPEG:raise RuntimeError('播放此格式需要本机 FFmpeg。')
                cmd=[FFMPEG,'-nostdin','-v','error','-y','-protocol_whitelist','file,pipe',*decode_opts(m),'-i',str(p),'-map','0:a:0','-vn','-ac','2','-ar','44100','-c:a','aac','-b:a','192k','-movflags','+faststart',str(temp)]
            active_previews.add(temp)
            try:
                res=subprocess.run(cmd,**RUN_OPTIONS,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=360)
                if res.returncode or not temp.is_file() or temp.stat().st_size<45:
                    raise ValueError('这条素材未能解码，请定位文件并核查原文件。')
                temp.replace(final)
            finally:
                with contextlib.suppress(FileNotFoundError):temp.unlink()
                active_previews.discard(temp)
            prune_cache(final)
    return final,('audio/wav' if midi else 'audio/mp4')
cache_lock=threading.Lock()
def prune_cache(keep):
    with cache_lock:
        files=[]
        for p in CACHE.iterdir():
            if p==keep or '.part' in p.suffixes:continue
            try:
                s=p.stat();files.append((s.st_mtime,s.st_size,p))
            except OSError:pass
        used=sum(x[1] for x in files)+keep.stat().st_size
        for _,size,path in sorted(files):
            if used<=2*1024**3:break
            with contextlib.suppress(OSError):path.unlink();used-=size
@functools.lru_cache(maxsize=512)
def fullwave(i,mtime):
    r=one(i);m=json.loads(r['payload'])
    if m.get('waveMode')=='full' and m.get('waveform'):return {'waveform':m['waveform'],'wave_mode':'full','wave_seconds':r['duration']}
    dur=r['duration'] or 0
    if not FFMPEG or not dur or dur>3600:return {'waveform':m.get('waveform',[]),'wave_mode':m.get('waveMode',''),'wave_seconds':m.get('waveSeconds')}
    p=source(r)
    if m.get('status')=='midi' or p.suffix.lower() in {'.mid','.midi'}:p,_=prepared(r)
    n=144
    # Reset timestamps only by decoding the entire stream. Use native-rate peak
    # envelopes, so short high-frequency transients are retained in the overview.
    frame=max(1,round(dur*(m.get('sampleRate') or 44100)/n))
    cmd=[FFMPEG,'-hide_banner','-nostdin','-v','error','-protocol_whitelist','file,pipe',*decode_opts(m),'-i',str(p),'-map','0:a:0','-vn','-af',f'asetnsamples=n={min(frame,1048576)}:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-','-f','null','-']
    with converts:
        res=subprocess.run(cmd,**RUN_OPTIONS,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=120)
    vals=[float(v) for v in re.findall(rb'Peak_level=(-?(?:inf|[0-9.]+))',res.stdout)]
    if not vals or res.returncode:return {'waveform':m.get('waveform',[]),'wave_mode':m.get('waveMode',''),'wave_seconds':m.get('waveSeconds')}
    amps=[min(100,round(100*10**(v/20))) for v in vals]
    if len(amps)>n:amps=[max(amps[j*len(amps)//n:(j+1)*len(amps)//n]) for j in range(n)]
    return {'waveform':amps,'wave_mode':'full','wave_seconds':dur}
def list_items(q):
    rows,total,page,size=LIBRARY.page(db(),q)
    return dict(items=[public(r) for r in rows],page=page,pageSize=size,total=total)
class Server(http.server.ThreadingHTTPServer):
    daemon_threads=True
    request_queue_size=40
class Handler(http.server.BaseHTTPRequestHandler):
    server_version='SoundDesk'
    def log_message(self,*args):pass
    def json(self,obj,code=200):
        self.data(js(obj).encode(),'application/json; charset=utf-8',code)
    def data(self,data,mime,code=200):
        self.send_response(code);self.send_header('Content-Type',mime); self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'")
        self.end_headers()
        if self.command!='HEAD':self.wfile.write(data)
    def media(self,i,q):
        r=one(i);p,mime=prepared(r,q.get('transcode')=='1');f=p.open('rb')
        with f:
            n=os.fstat(f.fileno()).st_size; lo,hi=0,n-1; partial=False
            req=self.headers.get('Range')
            if req:
                m=re.fullmatch(r'bytes=(\d*)-(\d*)',req.strip())
                if m and any(m.groups()):
                    a,b=m.groups()
                    if not a:lo=max(0,n-int(b))
                    else:lo=int(a);hi=min(hi,int(b)) if b else hi
                    partial=True
                if not partial or hi<lo or lo>=n:
                    self.send_response(416);self.send_header('Content-Range',f'bytes */{n}');self.end_headers();return
            self.send_response(206 if partial else 200);self.send_header('Accept-Ranges','bytes');self.send_header('Content-Length',str(hi-lo+1));self.send_header('Content-Type',mime)
            if partial:self.send_header('Content-Range',f'bytes {lo}-{hi}/{n}')
            self.end_headers()
            if self.command=='HEAD':return
            f.seek(lo);remaining=hi-lo+1
            while remaining:
                part=f.read(min(128*1024,remaining))
                if not part:break
                self.wfile.write(part);remaining-=len(part)
    def route(self):
        expected='127.0.0.1:'+str(self.server.server_port)
        if self.headers.get('Host')!=expected or (self.headers.get('Origin') and self.headers['Origin']!='http://'+expected):
            return self.json({'error':'仅支持本地应用访问'},403)
        path,_,query=self.path.partition('?')
        args={k:v[-1] for k,v in urllib.parse.parse_qs(query).items()}
        if path=='/api/stems/grant':return stem_jobs.dispatch(self,path,None)
        if self.command=='GET' and path=='/launch' and hmac.compare_digest(args.get('key',''),self.server.token):
            self.send_response(303)
            self.send_header('Location','/')
            self.send_header('Set-Cookie','studioSound='+self.server.token+'; HttpOnly; SameSite=Strict; Path=/')
            self.send_header('Cache-Control','no-store')
            self.send_header('Content-Length','0')
            self.end_headers()
            return
        if not any(hmac.compare_digest(cookie.strip(),'studioSound='+self.server.token) for cookie in self.headers.get('Cookie','').split(';')):
            return self.json({'error':'请从工作室进入音效库。'},403)
        if path=='/api/player-skin':
            con=db()
            if self.command=='GET':
                row=con.execute("SELECT value FROM userdb.settings WHERE key='player_skin'").fetchone()
                return self.json(json.loads(row[0]) if row else {})
            if self.command!='POST' or self.headers.get('Origin')!='http://'+expected or self.headers.get_content_type()!='application/json':
                return self.json({'error':'请在播放器中操作。'},403)
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<2048:raise ValueError('皮肤数据过长。')
            data=json.loads(self.rfile.read(size))
            def colors(v):
                return isinstance(v,list) and len(v)==4 and all(isinstance(s,str) and re.fullmatch('#[a-fA-F0-9]{6}',s) for s in v)
            if not isinstance(data,dict) or not colors(data.get('colors')) or (data.get('mine') is not None and not colors(data.get('mine'))):
                raise ValueError('请设置四项有效颜色。')
            skin={'colors':data['colors'],'mine':data.get('mine')}
            with con:
                con.execute("INSERT OR REPLACE INTO userdb.settings(key,value) VALUES('player_skin',?)",(js(skin),))
            return self.json({'ok':True})

        if path.startswith('/api/stems/'):
            def stem_source(i):
                row=one(i)
                return source(row),FFMPEG,decode_opts(json.loads(row['payload'])),row['duration']
            return stem_jobs.dispatch(self,path,stem_source)
        if self.command=='POST':
            if self.headers.get('Content-Type','').split(';')[0]!='application/json':return self.json({'error':'请使用 JSON'},415)
            match=re.fullmatch(r'/api/items/(\d+)/(state|reveal|copy)',path)
            if not match and path not in ('/api/playmode','/api/import','/api/import/cancel'):return self.json({'error':'未知操作'},404)
            size=int(self.headers.get('Content-Length','0'))
            if size<0 or size>65536:return self.json({'error':'标注太长'},413)
            body=json.loads(self.rfile.read(size) or b'{}')
            if not isinstance(body,dict):raise ValueError('数据格式不正确')
            if path=='/api/import':return self.json(JOBS.start(),202)
            if path=='/api/import/cancel':return self.json(JOBS.cancel())
            if path=='/api/playmode':
                mode=body.get('mode')
                if mode not in PLAY_MODES:raise ValueError('未识别的播放模式')
                con=db()
                with con:
                    con.execute("INSERT OR REPLACE INTO userdb.settings(key,value) VALUES('play_mode',?)",(mode,))
                return self.json({'mode':mode})
            idn,op=match.groups();r=one(int(idn))
            if op=='state':
                con=db()
                with con:
                    con.execute('INSERT OR IGNORE INTO userdb.picks(rel) VALUES(?)',(r['rel'],))
                    if 'favorite' in body:con.execute('UPDATE userdb.picks SET favorite=? WHERE rel=?',(int(bool(body['favorite'])),r['rel']))
                    if 'note' in body:
                        if not isinstance(body['note'],str) or len(body['note'])>12000:raise ValueError('备注不能超过 12000 个字符')
                        con.execute('UPDATE userdb.picks SET note=? WHERE rel=?',(body['note'],r['rel']))
                    for field,column in [('customUse','custom_use'),('customMethod','custom_method')]:
                        if field in body:
                            if not isinstance(body[field],str) or len(body[field])>4000:raise ValueError('副本标注每项最多4000字')
                            con.execute('UPDATE userdb.picks SET '+column+'=? WHERE rel=?',(body[field].strip(),r['rel']))
                    if 'customTags' in body:
                        tags=body['customTags']
                        if not isinstance(tags,list) or len(tags)>30 or any(not isinstance(v,str) or len(v)>80 for v in tags):raise ValueError('每条最多30个标签，每个标签最多80字')
                        con.execute('UPDATE userdb.picks SET custom_tags=? WHERE rel=?',(js(list(dict.fromkeys(v.strip() for v in tags if v.strip()))),r['rel']))
                return self.json(public(one(int(idn))))
            if op=='reveal':reveal(source(r))
            if op=='copy':copy_path(diskpath(r))
            return self.json({'ok':True})
        if path in ('/','/index.html','/style.css','/app.js','/icons.svg','/icons-LICENSE.txt'):
            name=path.strip('/') or 'index.html'
            mime={'html':'text/html; charset=utf-8','css':'text/css; charset=utf-8','js':'text/javascript; charset=utf-8','svg':'image/svg+xml','txt':'text/plain; charset=utf-8'}[name.rsplit('.',1)[1]]
            return self.data((HERE/'ui'/name).read_bytes(),mime)
        if path=='/api/import/status':return self.json(JOBS.status())
        if path in ('/api/stats','/api/sources','/api/folders','/api/items'):
            con=db()
            status=JOBS.status()
            with con:
                con.execute('BEGIN')
                if path=='/api/sources':
                    result=LIBRARY.sources(con)
                elif path=='/api/folders':
                    result=LIBRARY.folders(con,args.get('source',''),args.get('folder',''))
                elif path=='/api/items':
                    result=list_items(args)
                else:
                    saved=con.execute("SELECT value FROM userdb.settings WHERE key='play_mode'").fetchone()
                    mode=saved[0] if saved and saved[0] in PLAY_MODES else 'sequential'
                    result=dict(LIBRARY.stats(con,args.get('source','')),globalTotal=LIBRARY.stats(con)['total'],root='',rootOnline=True,playMode=mode,revision=status['revision'],favoriteCount=con.execute('SELECT COUNT(*) FROM userdb.picks p JOIN extra.assets a ON a.rel=p.rel WHERE p.favorite=1').fetchone()[0])
            return self.json(result)
        m=re.fullmatch(r'/api/items/(\d+)(/waveform)?',path)
        if m:
            i=int(m[1])
            if m[2]:
                p=source(one(i));return self.json(fullwave(i,p.stat().st_mtime_ns))
            return self.json(public(one(i)))
        m=re.fullmatch(r'/media/(\d+)',path)
        if m:return self.media(int(m[1]),args)
        return self.json({'error':'找不到页面'},404)
    def safe(self):
        try:self.route()
        except (BrokenPipeError,ConnectionResetError):pass
        except Busy as e:self.json({'error':str(e)},409)
        except (LookupError,FileNotFoundError) as e:self.json({'error':str(e)},404)
        except (ValueError,TypeError) as e:self.json({'error':str(e)},400)
        except Exception as e:
            print('Request error:',type(e).__name__,str(e),file=sys.stderr,flush=True)
            self.json({'error':'操作失败，请检查本机磁盘、播放组件或稍后重试。'},500)
    do_GET=safe
    do_HEAD=safe
    do_POST=safe
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=0);parser.add_argument('--state','--data',type=Path)
    parser.add_argument('--parent-pid',type=int)
    options=parser.parse_args()
    if options.parent_pid and not WIN:
        # The native workspace owns this worker and every decoder it starts.
        # Its dedicated process group also allows cleanup if the host crashes.
        if os.getpgrp() != os.getpid():
            os.setpgid(0, 0)
        def stop_native_worker(*_):
            for preview in active_previews.copy():
                with contextlib.suppress(OSError):
                    preview.unlink()
            os.killpg(os.getpid(), signal.SIGKILL)
        signal.signal(signal.SIGTERM, stop_native_worker)
    prefs=options.state or DATA/'Sound'
    prefs.mkdir(parents=True,exist_ok=True)
    USERDB=prefs/'picks.sqlite'
    CATALOG=(prefs/'empty.sqlite').resolve()
    with contextlib.closing(sqlite3.connect(CATALOG)) as empty:
        empty.executescript(SCHEMA+IDX)
    CACHE=prefs/'cache'
    CACHE.mkdir(exist_ok=True,parents=True)
    MIDI_RENDER=Path(os.environ['STUDIO_TOOLS'])/'midi_render.exe' if WIN else HERE/'midi_render'
    FFMPEG=os.environ['STUDIO_FFMPEG']
    with sqlite3.connect(USERDB) as c:
        c.execute('PRAGMA journal_mode=WAL')
        c.execute('CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)')
        c.execute("CREATE TABLE IF NOT EXISTS picks(rel TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '')")
        existing={v[1] for v in c.execute('pragma table_info(picks)')}
        for name,default in [('custom_use',"''"),('custom_method',"''"),('custom_tags',"'[]'")]:
            if name not in existing:c.execute('ALTER TABLE picks ADD COLUMN '+name+' TEXT NOT NULL DEFAULT '+default)
    IMPORTDB=prefs/'imports.sqlite'
    init_db(IMPORTDB)
    STATS=dict(total=0,kinds=[],scenes=[],tree=[])
    LIBRARY=LibraryIndex(STATS,AUDIO_ROOT,HERE)
    JOBS=ImportJobs(IMPORTDB,LIBRARY.invalidate)
    server=Server(('127.0.0.1',options.port),Handler)
    server.token=secrets.token_urlsafe(32)
    print(f'http://127.0.0.1:{server.server_port}/launch?key={server.token}',flush=True)
    if options.parent_pid:
        def stop_orphan():
            if WIN:
                sys.stdin.buffer.read(1)
                os._exit(0)
            while True:
                time.sleep(4)
                if os.getppid()!=options.parent_pid:
                    stop_native_worker()
        threading.Thread(target=stop_orphan,daemon=True).start()
    server.serve_forever()

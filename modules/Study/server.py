#!/usr/bin/env python3
"""Local library and learning records for 学习."""
import argparse
import subtitle_service
import datetime as dt
import hashlib
import hmac
import json
import mimetypes
import math
import os
import re
import secrets
import shutil
import signal
import sqlite3
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
import film_teaching
from studio_index import records, permitted, reveal, open_media
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

ROOT = Path(__file__).absolute().parent
BLOCK = ('别动', '別動', '別动', '别動')
MEDIA_EXTS = set('ogv oga mp4 m4v mov mkv webm flv avi mxf mpg mpeg ts mts m2ts vob rm rmvb wmv asf 3gp 3g2 m4a mp3 wav aac flac opus ogg aif aiff m4b wma f4v'.split())
BOOK_EXTS = set('html htm caj pdg pdf epub mobi azw azw3 djvu djv cbz cbr fb2 doc docx rtf txt md markdown ppt pptx key pages odt odp chm kfx kepub csv fdx fountain xlsx xls srt vtt ass'.split())
IMAGE_EXTS=set('jpg jpeg jpe png webp heic heif tif tiff bmp gif avif'.split())
ARCHIVE_EXTS=set('zip rar 7z iso dmg tar gz bz2'.split())
FFMPEG = os.environ['STUDIO_FFMPEG']
FFPROBE = os.environ['STUDIO_FFPROBE']

def safe_source(raw):
    p = Path(raw)
    if not p.is_absolute() or '..' in p.parts or any(any(s in unicodedata.normalize('NFKC', x) for s in BLOCK) for x in p.parts):
        raise ValueError('此路径已跳过')
    if p.suffix.lower().lstrip('.') not in MEDIA_EXTS | BOOK_EXTS | ARCHIVE_EXTS | IMAGE_EXTS:
        raise ValueError('此格式请在资料库中核对')
    if not permitted(p):
        raise ValueError('此文件当前未获授权，请在「本地素材」中添加此文件或其所在的文件夹。')
    return p, p.stat()

def today():
    return dt.datetime.now().astimezone().date().isoformat()

def initial():
    tasks = ['观看一节导演视听课，在镜头变化处记一条笔记', '阅读一组书卡，用自己的话写下一个知识点', '合上原文复述今天的一个知识点，再回到出处核对']
    return dict(goal=90, learningGoal='看完一节课，读一段书，用一个具体例子解释今天学到的手法。', progress={}, audioProgress={}, notes=[], tasks=[dict(id='start'+str(i),title=v,done=False) for i,v in enumerate(tasks)], days={},checkins={},reviews={})

class Library:
    def __init__(self, data, assets, audio_dir=None):
        self.data, self.assets = data, assets
        for sub in ['cards','thumbs','compatible']:
            (data/sub).mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.guard = threading.BoundedSemaphore(3)
        self.media_jobs = {}
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.scan = dict(running=False,completed=None,report={},error='')
        self.last_tick = time.monotonic()
        self.load()
        with self.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS store (id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
            db.execute('INSERT OR IGNORE INTO store VALUES (1, ?)',(json.dumps(initial(),ensure_ascii=False),))

    def db(self):
        return sqlite3.connect(str(self.data/'学习记录.sqlite3'),timeout=15)

    def load(self):
        import scanner
        rows = {}
        recordings = {}
        counts = defaultdict(int)
        albums = defaultdict(list)
        roots = set()
        for kind in ('document','video','audio','image'):
            for entry in records(kind):
                path = Path(entry['path'])
                ext = path.suffix[1:].lower()
                roots.add(entry['root'])
                if kind == 'image':
                    if ext in IMAGE_EXTS:
                        albums[path.parent].append(path)
                    continue
                if kind == 'document':
                    if ext not in BOOK_EXTS:
                        continue
                    media = 'text' if ext in ('txt','md','markdown','rtf','csv','fdx','fountain','srt','vtt','ass') else 'book'
                else:
                    if ext not in MEDIA_EXTS:
                        continue
                    if kind == 'audio' and ext in ('mp3','m4a','m4b','wav','aac','flac','ogg','opus'):
                        recordings[path.with_suffix('')] = path
                    media = kind
                row = dict(id=entry['id'],path=str(path),kind=media,title=scanner.display(path.stem),
                           format=ext,section=scanner.section_for(path.as_posix()),
                           collection=scanner.collection_for(path.as_posix(),media))
                rows[row['id']] = row
                counts[media] += 1
        for folder,paths in albums.items():
            pages = [str(p) for p in sorted(paths,key=lambda p:p.name.casefold())]
            key = hashlib.sha256(('gallery:'+str(folder)).encode()).hexdigest()[:32]
            title = folder.name if len(pages)>1 else Path(pages[0]).stem
            rows[key] = dict(id=key,path=pages[0],pages=pages,kind='book',title=title,
                             format='gallery',section='aesthetics',collection='图册')
            counts['book'] += 1
        visible = []
        pairs = {}
        title_counts = defaultdict(int)
        for r in rows.values():
            title_counts[(r['title'].casefold(),r['format'])] += 1
        for r in rows.values():
            row = {k:r[k] for k in ('id','title','kind','section','format','collection')}
            if title_counts[(r['title'].casefold(),r['format'])] > 1:
                row['collection'] = str(Path(r['path']).parent)
            audio = recordings.get(Path(r['path']).with_suffix(''))
            if audio and r['kind'] in ('book','text') and r['format'] != 'gallery':
                pairs[r['id']] = audio
                row['bookAudio'] = dict(status='ready',label='听书',source=audio.name,format=audio.suffix[1:].upper())
            visible.append(row)
        visible.sort(key=lambda r:(r['collection'].casefold(),r['title'].casefold()))
        with self.lock:
            self.rows = rows
            self.book_audio = pairs
            self.payload = json.dumps(dict(items=visible),ensure_ascii=False,separators=(',',':')).encode()
            self.scan['report'] = dict(roots=sorted(roots),by_kind=counts)
            self.scan['completed'] = dt.datetime.now().astimezone().isoformat()
    def item(self,key):
        if key not in self.rows:
            raise KeyError('这份资料未在当前索引中')
        return self.rows[key]

    def source(self,r):
        missing = None
        for raw in [r['path']] + r.get('alternatePaths',[]):
            try:
                return safe_source(raw)
            except (FileNotFoundError,NotADirectoryError,PermissionError,ValueError) as e:
                missing = missing or e
        raise missing or FileNotFoundError()

    def state(self):
        with self.db() as db:
            state=json.loads(db.execute('SELECT body FROM store WHERE id=1').fetchone()[0])
            state.setdefault('audioProgress',{})
            return state

    def book_recording(self,key):
        path=self.book_audio.get(key)
        if path is None:
            raise KeyError('此书的录音暂不可用')
        return safe_source(path)[0]

    def act(self,a):
        kind = a['type']
        def value(key,limit):
            v = str(a.get(key,'')).strip()[:limit]
            if not v:
                raise ValueError('请先填写内容')
            return v
        def pos():
            v = float(a.get('position',0))
            if not math.isfinite(v) or v < 0 or v > 1e15:
                raise ValueError('位置超出范围')
            return v
        day = today()
        now = int(time.time()*1000)
        with self.lock, self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            s = json.loads(db.execute('SELECT body FROM store WHERE id=1').fetchone()[0])
            s.setdefault('audioProgress',{})
            if kind == 'goal':
                g = int(a['goal'])
                if not 60 <= g <= 120:
                    raise ValueError('每日目标为 60 至 120 分钟')
                s['goal'] = g
            elif kind == 'learningGoal':
                s['learningGoal'] = value('body',2000)
            elif kind == 'audioProgress':
                key = self.item(a['itemId'])['id']
                if key not in self.book_audio:
                    raise KeyError('此书的录音暂不可用')
                s['audioProgress'][key] = dict(position=pos(), updated=now)
            elif kind in ('progress','note'):
                key = self.item(a['itemId'])['id']
                if kind == 'progress':
                    s['progress'][key] = dict(position=pos(), updated=now)
                else:
                    note=dict(id=uuid.uuid4().hex,itemId=key,body=value('body',20000),position=pos(),created=now)
                    card=a.get('cardId')
                    if card:
                        if not isinstance(card,str) or not card.startswith(key+':') or len(card)>128: raise ValueError('无效的知识卡编号')
                        note['cardId']=card
                    if not card or not any(n.get('cardId')==card and n['itemId']==key for n in s['notes']):
                        s['notes'].insert(0,note)
            elif kind == 'deleteNote':
                s['notes'] = [n for n in s['notes'] if n['id']!=a['id']]
                s['reviews'].pop(a['id'],None)
            elif kind == 'reviewNote':
                if any(n['id']==a['id'] for n in s['notes']):
                    s['reviews'][a['id']] = day
            elif kind == 'task':
                s['tasks'].append(dict(id=uuid.uuid4().hex,title=value('title',500),done=False))
            elif kind == 'toggleTask':
                for task in s['tasks']:
                    if task['id'] == a['id']:
                        task['done'] = not task['done']
            elif kind == 'deleteTask':
                s['tasks'] = [t for t in s['tasks'] if t['id']!=a['id']]
            elif kind == 'tick':
                clock = time.monotonic()
                seconds = min(max(int(a.get('seconds',0)),0),60,int(clock-self.last_tick+0.2))
                self.last_tick = clock
                # A tick straddling local midnight belongs to both study days.
                midnight = dt.datetime.combine(dt.date.today(),dt.time()).timestamp()
                same_day = min(seconds,max(0,int(time.time()-midnight)))
                previous = (dt.date.today()-dt.timedelta(days=1)).isoformat()
                for d,count in ((previous,seconds-same_day),(day,same_day)):
                    if count:
                        s['days'][d] = s['days'].get(d,0)+count
                        if s['days'][d] >= s['goal']*60:
                            s['checkins'][d] = True
            else:
                raise ValueError('未知操作')
            if s['days'].get(day,0) >= s['goal']*60:
                s['checkins'][day] = True
            db.execute('UPDATE store SET body=? WHERE id=1',(json.dumps(s,ensure_ascii=False,separators=(',',':')),))
            return s

    def gallery(self,r,cursor):
        pages=r['pages']
        film='镜头' in r['title']
        studies = [
            ('视觉重心','先看三秒，记住目光第一次停在哪里。找出让那一处突出的明暗、颜色或线条。'),
            ('画面空间','从近到远找出两层空间。观察遮挡、大小和边缘的变化，它们怎样拉开距离？'),
            ('明暗分组','眯眼看画面，找出最大的亮部和暗部。两组形状在哪里相接，又把注意力送向哪里？'),
            ('色彩关系','选出画面里面积最大的颜色和最醒目的一小块颜色。记录它们的冷暖和明度关系。'),
            ('视线方向','顺着人物视线或景物轮廓在画面上走一遍，写下这条路线从哪里开始，又在哪里停住。'),
            ('取景与裁切','想象裁掉画面左右各十分之一。写下会丢失的一条人物关系或空间线索。')
        ]
        cards=[]
        for idx in range(cursor,min(cursor+3,len(pages))):
            path=Path(pages[idx])
            topic,prompt=studies[idx%len(studies)]
            if film and idx%3==1: topic,prompt='人物调度','观察画面中人物的朝向、间距和遮挡。画一个简易平面图，标出摄影机与人物的位置。'
            metadata = r.get('pageMeta') or []
            meta = metadata[idx] if idx<len(metadata) else {}
            details = ' · '.join(str(meta[k]) for k in ('author','year') if meta.get(k))
            note=str(meta.get('note') or '')
            cards.append(dict(id=f"{r['id']}:{idx+1}",title=meta.get('title') or topic,
                              text=note or prompt,tip=prompt if note else '',source=f"图 {idx+1} · {details or path.stem}",
                              page=idx+1,method='原图册看点' if note else '读图练习',imageLabel='图册原图',
                              image=f"/gallery/{r['id']}/{idx}",location=f"图 {idx+1}"))

        return dict(status='ready',cards=cards,nextCursor=cursor+3 if cursor+3<len(pages) else None,totalUnits=len(pages),cursor=cursor,message='')

    def cards(self,key,cursor):
        import bookcards
        r=self.item(key)
        if r.get('format')=='gallery': return self.gallery(r,cursor)
        path, st=self.source(r)
        r=dict(r,path=str(path))
        if r['kind'] not in ('book','text'):
            raise ValueError('此资料不是书籍')
        with self.guard:
            v = bookcards.get_cards(r,self.data/'cards',cursor)
        for card in v.get('cards',[]):
            card['source']=card.get('location','')
            if card.get('image'):
                from urllib.parse import quote
                card['image']='/card-assets/'+quote(str(card['image']))
        return v

    def thumb(self,key):
        r = self.item(key)
        p, st = self.source(r)
        suffix = p.suffix.lower()
        picture=r.get('format')=='gallery'
        tag = hashlib.sha256(f"{key}-{st.st_size}-{st.st_mtime_ns}".encode()).hexdigest()[:32]
        dst = self.data/'thumbs'/(tag+'.jpg')
        if dst.exists():
            return dst
        if r['kind'] != 'video' and suffix != '.pdf' and not picture:
            raise KeyError('无缩略图')
        with self.guard, tempfile.TemporaryDirectory(dir=self.data/'thumbs') as wd:
            if dst.exists():
                return dst
            tmp = Path(wd)/'cover.jpg'
            if sys.platform=='darwin' and (suffix=='.pdf' or picture):
                cmd=['/usr/bin/sips','-s','format','jpeg','-Z','580',str(p),'--out',str(tmp)]
            elif suffix=='.pdf':
                raise KeyError('PDF 缩略图需要本机 PDF 渲染组件')
            else:
                cmd=[FFMPEG,'-nostdin','-loglevel' ,'error','-protocol_whitelist','file,pipe','-i',str(p),'-frames:v','1','-threads','1','-vf','scale=640:360:force_original_aspect_ratio=decrease','-q:v','5',str(tmp)]
            subprocess.run(cmd,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=22)
            if not tmp.is_file() or tmp.stat().st_size==0:
                raise KeyError('无缩略图')
            tmp.replace(dst)
        return dst

    def compatible(self,key):
        r=self.item(key)
        if r['kind'] not in ('video','audio'):
            raise ValueError('此资料没有音视频轨道')
        p,st=self.source(r)
        tag=hashlib.sha256(f"{key}-{st.st_size}-{st.st_mtime_ns}".encode()).hexdigest()[:32]
        out=self.data/'compatible'/(tag+'.mp4')
        with self.lock:
            if out.is_file():
                return dict(status='ready',url='/compatible/'+key)
            if tag in self.media_jobs:
                return self.media_jobs[tag]
            self.media_jobs[tag]=dict(status='working',message='正在准备兼容播放，原文件保留在原位。')
            self.pool.submit(self.convert,tag,p,out)
            return self.media_jobs[tag]

    def convert(self,tag,p,out):
        tmp=out.with_suffix('.working.mp4')
        try:
            # Remove only old, reproducible playback copies.
            old=sorted(out.parent.glob('*.mp4'),key=lambda f:f.stat().st_mtime)
            size=sum(f.stat().st_size for f in old)
            for f in old:
                if size < 6*1024**3: break
                size-=f.stat().st_size
                f.unlink(missing_ok=True)
            if shutil.disk_usage(out.parent).free < 2*1024**3:
                raise ValueError('本地剩余空间不足 2 GB，可打开原件学习')
            probe=subprocess.run([FFPROBE,'-v','error','-protocol_whitelist','file,pipe','-show_streams','-of','json',str(p)],creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),capture_output=True,timeout=15)
            streams=json.loads(probe.stdout)['streams']
            vids=[s for s in streams if s.get('codec_type')=='video' and not s.get('disposition',{}).get('attached_pic')]
            aud=[s for s in streams if s.get('codec_type')=='audio']
            if not vids and not aud: raise ValueError('未读到可播放轨道')
            cmd=[FFMPEG,'-y','-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',str(p)]
            if vids:
                cmd+=['-map',f"0:{vids[0]['index']}"]
                if vids[0].get('codec_name')=='h264' and vids[0].get('pix_fmt') in ('yuv420p','yuvj420p'):
                    cmd+=['-c:v','copy']
                else:
                    cmd+=['-vf',"scale=w='min(1280,iw)':h=-2:force_divisible_by=2,format=yuv420p",'-c:v','libx264','-preset','veryfast','-crf','24','-threads','3']
            if aud:
                cmd+=['-map',f"0:{aud[0]['index']}"]
                cmd+=['-c:a','copy'] if aud[0].get('codec_name')=='aac' else ['-c:a','aac','-b:a','128k']
            subprocess.run(cmd+['-movflags','+faststart',str(tmp)],creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=3*3600,check=True)
            tmp.replace(out)
            with self.lock:
                self.media_jobs.pop(tag, None)
        except Exception as e:
            with self.lock:
                self.media_jobs[tag]=dict(status='error',message=str(e) if isinstance(e,ValueError) else '该文件暂时无法转换，可打开原件。')
        finally:
            tmp.unlink(missing_ok=True)

    def compatible_file(self,key):
        p,st=self.source(self.item(key))
        tag=hashlib.sha256(f"{key}-{st.st_size}-{st.st_mtime_ns}".encode()).hexdigest()[:32]
        return self.data/'compatible'/(tag+'.mp4')

    def rescan(self):
        with self.lock:
            if not self.scan['running']:
                self.scan.update(running=True,error='')
                threading.Thread(target=self.scan_worker,daemon=True).start()
            return dict(self.scan)

    def scan_worker(self):
        try:
            self.load()
        except Exception:
            with self.lock: self.scan['error']='更新失败，请重新打开「本地素材」检查授权。'
        finally:
            with self.lock: self.scan['running']=False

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
            self.send_header('Content-Type',ctype or {'.js':'application/javascript', '.css':'text/css', '.svg':'image/svg+xml'}.get(p.suffix.lower()) or mimetypes.guess_type(str(p))[0] or 'application/octet-stream')
            if download:
                self.send_header('Content-Disposition',"attachment; filename=book-audio.m4a; filename*=UTF-8''"+quote(p.name,safe=''))
            self.send_header('Content-Length',str(max(0,end-start+1)))
            self.send_header('Accept-Ranges','bytes')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Cache-Control','private, max-age=3600' if cache else 'no-store')
            self.send_header('Content-Security-Policy',"default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'")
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
            print('Request failed:',repr(e),file=sys.stderr,flush=True)
            self.json({'error':'读取失败，请重试或打开原件。'},500)

    def route(self,post):
        s=self.server
        loc=urlsplit(self.path)
        path=unquote(loc.path)
        host='127.0.0.1:'+str(s.server_port)
        if self.headers.get('Host')!=host: return self.sendbody(403)
        if post and path=='/api/subtitles/translate' and self.headers.get('X-Studio-Captions'):
            return subtitle_service.handle(self,False)
        if not post and path=='/launch' and hmac.compare_digest(parse_qs(loc.query).get('key',[''])[0],s.token):
            return self.sendbody(303,headers=[('Location','/'),('Set-Cookie',f'yingke={s.token}; HttpOnly; SameSite=Strict; Path=/')])
        if not any(hmac.compare_digest(v.strip(),'yingke='+s.token) for v in self.headers.get('Cookie','').split(';')): return self.sendbody(403)
        lib=s.lib
        if post and path=='/api/subtitles/translate':
            return subtitle_service.handle(self,True)
        if path=='/api/subtitles/mode':
            pref=lib.data/'subtitle-mode.txt'
            if post:
                if self.headers.get('Origin')!='http://'+host or self.headers.get_content_type()!='application/json':return self.sendbody(403)
                size=int(self.headers.get('Content-Length','0'))
                if not 0<size<200:return self.sendbody(400)
                value=json.loads(self.rfile.read(size)).get('mode')
                if value not in ('off','zh','en','dual'):raise ValueError('字幕模式无效。')
                pref.write_text(value,encoding='utf-8')
            val=pref.read_text(encoding='utf-8') if pref.is_file() else 'off'
            return self.json({'mode':val if val in ('off','zh','en','dual') else 'off'})
        if post:
            if self.headers.get('Origin','http://'+host)!='http://'+host or self.headers.get('Content-Type','').split(';')[0]!='application/json': return self.sendbody(403)
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=128*1024: return self.sendbody(413)
            a=json.loads(self.rfile.read(length))
            if path=='/api/teaching-practice':return self.json(film_teaching.launch_practice(lib.assets,lib.data,a['id']))
            if path=='/api/teaching-open':return self.json(film_teaching.open_source(lib.assets,a['id']))
            if path=='/api/action': return self.json(lib.act(a))
            if path=='/api/rescan': return self.json(lib.rescan())
            if path=='/api/reveal-book-audio':
                p=lib.book_recording(a['itemId'])
                reveal(p)
                return self.json({'ok':True})
            if path=='/api/open':
                p,_=lib.source(lib.item(a['itemId']))
                if p.suffix.lower() in ('.html','.htm','.chm') or lib.item(a['itemId'])['kind']=='archive':
                    reveal(p)
                else:
                    open_media(p)
                return self.json({'ok':True})
            return self.sendbody(404)
        if path=='/api/teaching':return self.json(film_teaching.curriculum(lib.assets))
        if path=='/api/catalog': return self.sendbody(200,lib.payload,'application/json; charset=utf-8')
        if path=='/api/state': return self.json(lib.state())
        if path=='/api/activity':
            with lib.lock:
                return self.json({'scanning': lib.scan['running'],
                                  'converting': any(job['status'] == 'working' for job in lib.media_jobs.values())})
        if path=='/api/scan':
            with lib.lock: return self.json(lib.scan)
        if path.startswith('/book-audio/'):
            p=lib.book_recording(path[len('/book-audio/'):])
            return self.file(p,{'m4b':'audio/mp4','m4a':'audio/mp4'}.get(p.suffix.lower()[1:]),download=parse_qs(loc.query).get('download')==['1'])
        for prefix in ('/api/cards/','/api/compatible/','/compatible/','/thumb/','/media/'):
            if path.startswith(prefix):
                key=path[len(prefix):]
                r=lib.item(key)
                if prefix=='/api/cards/':
                    cursor=max(0,int(parse_qs(loc.query).get('cursor',['0'])[0]))
                    return self.json(lib.cards(key,cursor))
                if prefix=='/api/compatible/': return self.json(lib.compatible(key))
                if prefix=='/compatible/': return self.file(lib.compatible_file(key),'video/mp4')
                if prefix=='/thumb/': return self.file(lib.thumb(key),'image/jpeg',True)
                p,_=lib.source(r)
                if r['kind'] not in ('video','audio') and p.suffix.lower()!='.pdf': return self.sendbody(404)
                return self.file(p,{'m4v':'video/mp4','mov':'video/quicktime','m4b':'audio/mp4','ts':'video/mp2t'}.get(p.suffix[1:].lower()))
        if path.startswith('/gallery/'):
            _,_,key,page=path.split('/')
            r=lib.item(key)
            ix=int(page)
            if r.get('format')!='gallery' or not (0<=ix<len(r['pages'])): return self.sendbody(404)
            p,_=safe_source(r['pages'][ix])
            if p.suffix[1:].lower() not in IMAGE_EXTS: return self.sendbody(404)
            return self.file(p,cache=True)
        if path.startswith('/card-assets/'):
            sub=path[len('/card-assets/'):]
            if '..' in Path(sub).parts or sub.startswith('/') or Path(sub).suffix.lower() not in ('.jpeg','.jpg','.png','.webp','.svg'): return self.sendbody(404)
            img=lib.data/'cards'/sub
            if Path(sub).anchor or len(Path(sub).parts)!=3:return self.sendbody(404)
            lib.source(lib.item(Path(sub).parts[0]))
            return self.file(img,cache=True)
        sub=path.lstrip('/') or 'index.html'
        if '..' in Path(sub).parts or Path(sub).anchor: return self.sendbody(404)
        return self.file(lib.assets/'ui'/sub)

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
    s.lib=Library(args.data,args.assets,args.audio_dir)
    s.token=secrets.token_urlsafe(32)
    print(f'http://127.0.0.1:{s.server_port}/launch?key={s.token}',flush=True)
    s.serve_forever()
if __name__=='__main__':
    main()

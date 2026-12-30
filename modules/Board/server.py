#!/usr/bin/env python3
"""Offline single-user storyboard studio service."""
import argparse
import base64
import datetime
from functools import lru_cache
import hashlib
import hmac
import json
import math
import mimetypes
import os
from pathlib import Path
import re
import secrets
import signal
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlsplit

import engine
import refs
import studio_skills
from studio_index import checked, reveal
import exporter
import stage_data
import cine_export
import film_teaching

ROOT = Path(__file__).absolute().parent
DEMO = """第1场 外景 老影院门口 夜
雨停了。招牌上只剩一个「影」字亮着。阿宁跑到售票窗口，玻璃后已经没人。
阿宁从口袋里掏出一张折过的电影票，票面上的日期是今天。

第2场 内景 放映室 夜
老周俯身擦拭放映机。门外的脚步声停了，他抬起头。
阿宁把旧电影票贴在门玻璃上。
阿宁：最后一场，还放吗？
老周看了一眼票，又望向空荡荡的影厅。他把门打开。
老周：就等你了。
胶片盘缓缓转动。一束光越过两个人，落在银幕上。"""
BLOCK = re.compile(r"别[\s_-]*动|別[\s_-]*動|別[\s_-]*动|别[\s_-]*動|不要[\s_-]*[动動]|勿[\s_-]*[动動]|do[\s_-]*not[\s_-]*touch",re.I)
DOCS={'.txt','.md','.markdown','.doc','.docx','.pdf','.rtf','.fdx','.fountain'}
IMAGES={'.png','.jpg','.jpeg','.webp','.heic','.heif','.tif','.tiff','.bmp','.avif'}
ID=re.compile('^[a-zA-Z0-9_-]{1,100}$')

def checked_location(raw):
    path=Path(raw)
    checked(path)
    return path

def safe_external(raw,extensions):
    p=checked_location(raw)
    if p.suffix.lower() not in extensions:raise ValueError('不支持此文件格式。')
    if not p.is_file():raise ValueError('请选择普通文件。')
    return p

def uid():return uuid.uuid4().hex
def text_json(o):return json.dumps(o,ensure_ascii=False,separators=(',',':'))
def named(s):
    return re.sub(r'[\x00-\x1f/\\:*?"<>|]+',' ',str(s)).strip(' .')[:60] or '分镜'
def ident(key):
    if not isinstance(key,str) or not ID.fullmatch(key):raise ValueError('记录编号无效')
    return key

def convert_image(src,dst,width):
    try:
        from PIL import Image,ImageOps
        with Image.open(src) as im:
            im.thumbnail((width,width))
            im=ImageOps.exif_transpose(im).convert('RGB')
            im.save(dst,'JPEG',quality=89,optimize=True)
    except Exception:
        subprocess.run(['/usr/bin/sips','-s','format','jpeg','-Z',str(width),str(src),'--out',str(dst)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=45)
    if not dst.is_file() or dst.stat().st_size<64:raise ValueError('此图像无法读取。')

def validate_doc(body):
    shots=body.get('shots')
    if not isinstance(shots,list) or not shots or len(shots)>30000:raise ValueError('工程须有 1 至 30000 个镜头。')
    seen=set()
    for shot in shots:
        if not isinstance(shot,dict):raise ValueError('镜头格式异常。')
        key=shot.get('id')
        if not isinstance(key,str) or not ID.fullmatch(key) or key in seen:shot['id']=uid()
        seen.add(shot['id'])
        dur=float(shot.get('duration',4))
        if not math.isfinite(dur) or not .25<=dur<=3600:raise ValueError('镜头时长须在 0.25 到 3600 秒之间。')
        if 'cineMesh' in shot:cine_export.validate_mesh(shot['cineMesh'])
        shot.pop('_ai',None);shot.pop('_wide',None)
        if shot.get('stage') is not None:shot['stage']=stage_data.normalize(shot['stage'])
        shot['duration']=dur
        for k,lo,hi in (('intensity',.2,2),('focal',12,240),('subjectOffset',-1,1)):
            if k in shot:
                value=float(shot[k])
                if not math.isfinite(value):raise ValueError('镜头参数无效。')
                shot[k]=min(hi,max(lo,value))
        for k in ('props','references','palette','cues'):
            if k in shot and not isinstance(shot[k],list):raise ValueError('镜头列表格式异常。')
        for step in shot.get('moves',[]) if isinstance(shot.get('moves',[]),list) else []:
            if not isinstance(step,dict) or not isinstance(step.get('id'),str):raise ValueError('组合运镜格式异常。')
            weight=float(step.get('weight',1))
            if not math.isfinite(weight):raise ValueError('运镜权重无效。')
            step['weight']=max(.1,min(99,weight))
        for field in ('suggestedMethods','methodNotes','sourceExercises'):
            if field in shot and (not isinstance(shot[field],list) or not all(isinstance(x,str) for x in shot[field])):raise ValueError('研习来源记录无效。')
        if any(not isinstance(ref,dict) for ref in shot.get('references',[])):raise ValueError('参考记录格式异常。')
        if not isinstance(shot.get('subjects',[]),list) or not isinstance(shot.get('moves',[]),list):raise ValueError('主体或运镜列表无效。')
    entry=body.get('entryShotId')
    return {**({'entryShotId':entry} if entry in seen else {}),'name':str(body.get('name') or '未命名分镜')[:180],'script':str(body.get('script','')),'shots':shots,'aspect':body.get('aspect','16:9') if body.get('aspect') in ('16:9','2.39:1','4:3','9:16','1:1') else '16:9'}

class Conflict(Exception):pass

class Studio:
    def __init__(self,data,root):
        self.data,self.root=data,root
        self.motion_dir=root/'ui'
        self.jobs={}
        self.joblock=threading.RLock()
        self.pool=ThreadPoolExecutor(max_workers=1)
        for d in ('media','thumbs','exports'): (data/d).mkdir(parents=True,exist_ok=True)
        self.path=data/'镜序工程.sqlite3'
        with self.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT,updated REAL,rev INTEGER,body TEXT)')
            if not db.execute('SELECT 1 FROM projects LIMIT 1').fetchone():
                self.insert(db,{'name':'末场放映','script':DEMO,'shots':engine.generate(DEMO),'aspect':'2.39:1'})
        self.templates=engine.templates()
        self.history=json.loads((root/'history.json').read_bytes())
        self.history=self.history if isinstance(self.history,list) else self.history.get('items',[])
    def db(self):return sqlite3.connect(self.path,timeout=20)
    def insert(self,db,doc):
        doc=validate_doc(doc)
        key=uid()
        db.execute('INSERT INTO projects VALUES (?,?,?,?,?)',(key,doc['name'],time.time(),1,text_json(doc)))
        return dict(doc,id=key,rev=1)
    def get(self,key):
        with self.db() as db:
            r=db.execute('SELECT rev,body FROM projects WHERE id=?',(key,)).fetchone()
        if not r:raise KeyError('未找到工程')
        doc=dict(json.loads(r[1]),id=key,rev=r[0])
        methods=film_teaching.curriculum(self.root)['methods']
        for shot in doc['shots']:
            if 'suggestedMethods' not in shot:shot['suggestedMethods']=[m['id'] for m in film_teaching.rank(shot,methods)]
        return doc
    def projects(self):
        with self.db() as db:
            return [dict(id=r[0],name=r[1],updated=r[2],shotCount=r[3]) for r in db.execute("SELECT id,name,updated,json_array_length(body,'$.shots') FROM projects ORDER BY updated DESC")]
    def make(self,text,name,teaching=True):
        text=str(text or '').strip()
        if not text:raise ValueError('请拖入剧本或粘贴正文。')
        shots=engine.generate(text)
        if teaching:
            library=film_teaching.curriculum(self.root)['methods']
            for shot in shots:film_teaching.teach(shot,library)
        with self.db() as db:
            return self.insert(db,dict(name=name or '新分镜',script=text,shots=shots,aspect='16:9'))
    def save(self,body):
        key=ident(body['id']);doc=validate_doc(body);rev=int(body['rev'])
        with self.db() as db:
            cursor=db.execute('UPDATE projects SET name=?,updated=?,rev=rev+1,body=? WHERE id=? AND rev=?',(doc['name'],time.time(),text_json(doc),key,rev))
            if not cursor.rowcount:raise Conflict('工程在另一个窗口已更新。请将当前修改另存为新工程。')
        return dict(id=key,rev=rev+1)
    def media_for(self,shot):
        if shot.get('media'):
            key=ident(shot['media'])
            if not re.fullmatch(r'[a-f0-9]{32,64}',key):raise ValueError('画稿编号无效')
            return self.data/'media'/(key+'.jpg')
        if shot.get('visualRef'):
            return self.ref_image(str(shot['visualRef']),False)
        return None
    def media_import(self,p):
        with tempfile.TemporaryDirectory(dir=self.data) as tmp:
            dst=Path(tmp)/'page.jpg'
            convert_image(p,dst,2560)
            key=hashlib.sha256(dst.read_bytes()).hexdigest()
            dst.replace(self.data/'media'/(key+'.jpg'))
        return {'id':key,'title':p.stem}
    def ref_image(self,key,small):
        row=refs.get(key)
        if not row:raise KeyError('参考资料不存在')
        raw=row.get('imagePath') or row.get('thumbPath') or row.get('path')
        if not raw:raise KeyError('没有可用的参考图')
        src=safe_external(raw,IMAGES|{'.pdf'})
        st=src.stat()
        if not small and src.suffix.lower() in ('.png','.jpg','.jpeg','.webp') and st.st_size<8*1024**2:return src
        tag=hashlib.sha256((str(src)+str(st.st_mtime_ns)+str(small)).encode()).hexdigest()
        folder=self.data/'thumbs';dst=folder/(tag+'.jpg')
        if not dst.is_file():
            with tempfile.TemporaryDirectory(dir=folder) as tmp:
                jpg=Path(tmp)/'a.jpg'
                convert_image(src,jpg,480 if small else 2300)
                jpg.replace(dst)
        return dst
    def text_ref(self,key):
        r=refs.get(key)
        if not r or r.get('hasImage') or not r.get('path'):raise ValueError('此资料没有可显示的文稿。')
        raw=r['path']
        ext=Path(raw).suffix.lower()
        p=safe_external(raw,DOCS|{'.csv','.tsv','.json','.xlsx'})
        if ext in {'.tsv','.csv','.json'}:
            with p.open('rb') as source:raw=source.read(35000)
            for enc in ('utf-8-sig','gb18030','utf-16'):
                try:body=raw.decode(enc);break
                except UnicodeError:pass
            else:body=raw.decode('utf-8',errors='replace')
        elif ext=='.xlsx':
            import xml.etree.ElementTree as ET
            with zipfile.ZipFile(p) as arc:
                ns='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
                shared=[]
                if 'xl/sharedStrings.xml' in arc.namelist():
                    with arc.open('xl/sharedStrings.xml') as f:
                        for _,n in ET.iterparse(f,events=('end',)):
                            if n.tag==ns+'si':shared.append(''.join(t.text or '' for t in n.iter(ns+'t')));n.clear()
                lines=[]
                for member in sorted(k for k in arc.namelist() if re.fullmatch(r'xl/worksheets/sheet[0-9]+\.xml',k)):
                    with arc.open(member) as f:
                        for _,row in ET.iterparse(f,events=('end',)):
                            if row.tag!=ns+'row':continue
                            vals=[]
                            for cell in row.iter(ns+'c'):
                                val=cell.findtext(ns+'v','')
                                if cell.get('t')=='s' and val.isdigit() and int(val)<len(shared):val=shared[int(val)]
                                if cell.get('t')=='inlineStr':val=''.join(t.text or '' for t in cell.iter(ns+'t'))
                                if val:vals.append(val)
                            lines.append('　｜　'.join(vals));row.clear()
                            if len(lines)>=110:break
                    if len(lines)>=110:break
                body='\n'.join(lines)
        else:body=engine.extract(p)
        if not body.strip():raise ValueError('没有提取到文字。')
        return {'text':body[:12000],'excerpt':len(body)>12000 or ext in {'.xlsx','.tsv','.csv','.json'}}
    def open_ref(self,key):
        r=refs.get(key)
        if not r or not r.get('path'):raise KeyError('没有可定位的原件。')
        p=safe_external(r['path'],DOCS|IMAGES|{'.csv','.tsv','.xlsx','.html','.json','.mp4','.mov','.zip','.pptx','.jpg','.blend'})
        reveal(p)
        return {'ok':True}
    def package(self,doc,file):
        doc=json.loads(text_json(doc))
        with zipfile.ZipFile(file,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
            added=set()
            for sh in doc['shots']:
                src=self.media_for(sh)
                if not src:continue
                if not src.is_file():raise ValueError('参考画稿离线，请连接资料盘或解除该镜头的画稿后重试。')
                image=self.media_import(src)['id'] if not sh.get('media') else sh['media']
                if image not in added:
                    z.write(self.data/'media'/(image+'.jpg'),'media/'+image+'.jpg')
                    added.add(image)
                sh['media']=image
            has_paths=any(
                'path' in track for shot in doc['shots'] for stage in [shot.get('stage') or {}]
                for track in [stage.get('camera') or {},*stage.get('objects',[])]
            )
            z.writestr('project.json',text_json({'format':'jingxu','version':2 if has_paths else 1,'project':doc}))
    def unpack(self,p):
        with zipfile.ZipFile(p) as z:
            info=z.getinfo('project.json')
            if info.file_size>90*1024**2:raise ValueError('工程数据过大。')
            d=json.loads(z.read(info))
            if d.get('format')!='jingxu' or d.get('version') not in (1,2):raise ValueError('不是支持的分镜工程版本。')
            doc=validate_doc(d['project'])
            seen=set()
            for s in doc['shots']:
                key=s.get('media')
                if not key or key in seen:continue
                if not re.fullmatch(r'[a-f0-9]{64}',key):raise ValueError('画稿编号无效。')
                info=z.getinfo('media/'+key+'.jpg')
                if info.file_size>32*1024**2:raise ValueError('内嵌画稿过大。')
                data=z.read(info)
                if hashlib.sha256(data).hexdigest()!=key or not data.startswith(b'\xff\xd8'):raise ValueError('画稿校验失败。')
                dst=self.data/'media'/(key+'.jpg')
                if not dst.exists():
                    with tempfile.NamedTemporaryFile(dir=dst.parent,delete=False) as f:f.write(data);tmp=Path(f.name)
                    tmp.replace(dst)
                seen.add(key)
        with self.db() as db:return self.insert(db,doc)
    def ingest(self,p,name,kind):
        if name.lower().endswith('.jingxu'):return {'project':self.unpack(p)}
        if kind=='image':return {'media':self.media_import(p)}
        try:t=engine.extract(p)
        except Exception as ex:raise ValueError(str(ex)) from ex
        if not t.strip():raise ValueError('没有提取到剧本正文。')
        return {'script':t,'name':Path(name).stem}
    def job(self,key):
        with self.joblock:
            if key not in self.jobs:raise KeyError('导出记录不存在。')
            return {k:v for k,v in self.jobs[key].items() if k!='path'}
    def create_export(self,a):
        project=self.get(a['projectId']);kind=a['kind']
        if kind not in ('reference','blend','mp4','shot','project','png','plan'):raise ValueError('导出格式无效。')
        if kind!='project':
            target=next((s for s in project['shots'] if s['id']==a['shotId']),None)
            if not target:raise ValueError('请选择一个分镜。')
            number=project['shots'].index(target)+1
            individual=f"{project['name']} · {number:03d} {target['title']}"
            project=dict(project,name=individual,shots=[target],script=target.get('script',''))
        if kind=='reference':
            opts=a.get('reference')
            if not isinstance(opts,dict) or opts.get('camera') not in ('original','locked','wide') or opts.get('people') not in ('off','full','marks') or not isinstance(opts.get('clean'),bool):raise ValueError('参考视频设置无效')
            frame=float(opts.get('frame',0))
            if not 0<=frame<=1:raise ValueError('机位时间超出镜头范围')
            actor=str(opts.get('actor',''))
            if actor and not re.fullmatch('[a-zA-Z0-9_-]{1,120}',actor):raise ValueError('出镜人物无效')
            project['shots'][0]['_ai']=dict(people=opts['people'],camera=opts['camera'],frame=frame,clean=opts['clean'],actor=actor)
            project['name']+=' · AI '+dict(camera='纯运镜',acting='人物动作',positions='人物走位',full='完整预演').get(opts.get('preset'),'自定义参考')
        ext={'reference':'.mp4','blend':'.blend','mp4':'.mp4','png':'.png','plan':'.png','shot':'.jingxu','project':'.jingxu'}[kind]
        key=uid();file=self.data/'exports'/(key+ext);name=named(project['name'])+(' · 调度轨迹图' if kind=='plan' else '')+ext
        self.jobs[key]=dict(id=key,status='working',progress=0,name=name,path=str(file))
        def progress(p,*unused):
            with self.joblock:self.jobs[key]['progress']=min(1,max(0,float(p)))
        def run():
            try:
                if kind=='blend':
                    cine_export.blend(self.root,file,a.get('rig'),progress)
                elif kind in ('mp4','reference'):
                    shot=project['shots'][0];width,height={'16:9':(1280,720),'4:3':(960,720),'2.39:1':(1280,536),'9:16':(720,1280),'1:1':(900,900)}[project['aspect']]
                    try:img=None if shot.get('_ai',{}).get('clean') else self.media_for(shot)
                    except (FileNotFoundError,KeyError) as ex:raise ValueError('镜头参考图未连接。') from ex
                    exporter.render_mp4(shot,file,self.motion_dir,image_path=img,fps=24,width=width,height=height,progress=progress)
                elif kind in ('png','plan'):
                    raw=base64.b64decode(a['png'],validate=True)
                    if not raw.startswith(b'\x89PNG\r\n\x1a\n') or len(raw)>20*1024**2:raise ValueError('无效的分镜图。')
                    file.write_bytes(raw)
                else:self.package(project,file)
                with self.joblock:self.jobs[key].update(status='ready',progress=1)
            except Exception as ex:
                file.unlink(missing_ok=True)
                with self.joblock:self.jobs[key].update(status='error',error=str(ex)[:500])
        self.pool.submit(run)
        return self.job(key)

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def body(self,status,data=b'',ctype='application/json; charset=utf-8',extra=()):
        self.send_response(status);self.send_header('Content-Type',ctype);self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
        for k,v in extra:self.send_header(k,v)
        self.end_headers()
        if self.command!='HEAD':self.wfile.write(data)
    def json(self,d,status=200):return self.body(status,text_json(d).encode())
    def file(self,p,name=None):
        if not p.is_file():raise FileNotFoundError()
        self.send_response(200)
        ct=mimetypes.guess_type(p.name)[0] or 'application/octet-stream'
        self.send_header('Content-Type',ct);self.send_header('Content-Length',str(p.stat().st_size))
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'")
        if name:self.send_header('Content-Disposition',"attachment; filename=storyboard"+p.suffix+"; filename*=UTF-8''"+quote(name,safe=''))
        self.end_headers()
        if self.command!='HEAD':
            with p.open('rb') as f:shutil.copyfileobj(f,self.wfile,256*1024)
    def do_GET(self): self.run(False)
    def do_HEAD(self): self.run(False)
    def do_POST(self): self.run(True)
    def run(self,post):
        try:self.route(post)
        except (BrokenPipeError,ConnectionResetError):pass
        except Conflict as ex:self.json({'error':str(ex)},409)
        except (KeyError,FileNotFoundError):self.json({'error':'文件或记录不可用，请检查资料盘。'},404)
        except (ValueError,TypeError,zipfile.BadZipFile) as ex:self.json({'error':str(ex)},400)
        except Exception as ex:
            print('分镜',repr(ex),file=sys.stderr,flush=True)
            self.json({'error':str(ex)[:400] or '操作失败'},500)
    def route(self,post):
        s=self.server;studio=s.studio
        url=urlsplit(self.path);path=unquote(url.path);query=parse_qs(url.query)
        host='127.0.0.1:'+str(s.server_port)
        if self.headers.get('Host')!=host:return self.body(403)
        if not post and path=='/launch' and hmac.compare_digest(query.get('k',[''])[0],s.token):
            return self.body(303,b'','text/plain',[('Location','/'),('Set-Cookie','jx='+s.token+'; HttpOnly; SameSite=Strict; Path=/')])
        if not any(hmac.compare_digest(x.strip(),'jx='+s.token) for x in self.headers.get('Cookie','').split(';')):return self.body(403)
        one=lambda k,default='':query.get(k,[default])[0]
        if post:
            if self.headers.get('Origin','http://'+host)!='http://'+host:return self.body(403)
            length=int(self.headers.get('Content-Length','0'))
            if length<=0 or length>256*1024**2:return self.body(413)
            if path=='/api/upload':
                name=one('name');kind=one('kind');ext=Path(name).suffix.lower()
                if BLOCK.search(name) or ext not in (IMAGES if kind=='image' else DOCS|{'.jingxu'}):raise ValueError('请选择支持的文件。')
                with tempfile.TemporaryDirectory(dir=studio.data) as tmp:
                    p=Path(tmp)/('input'+ext)
                    with p.open('wb') as f:
                        remaining=length
                        while remaining:
                            data=self.rfile.read(min(remaining,262144))
                            if not data:raise ValueError('文件上传中断。')
                            f.write(data);remaining-=len(data)
                    return self.json(studio.ingest(p,name,kind))
            if self.headers.get('Content-Type','').split(';')[0]!='application/json':return self.body(415)
            a=json.loads(self.rfile.read(length))
            if path=='/api/skills/scan':
                if self.headers.get('Origin')!='http://'+host:return self.body(403)
                return self.json(studio_skills.scanner.start(a))
            if path=='/api/skills/reveal':return self.json(studio_skills.locate(a))
            if path=='/api/teaching-open':return self.json(film_teaching.open_source(studio.root,a['id']))
            if path=='/api/teaching-practice':
                with studio.db() as db:return self.json(studio.insert(db,film_teaching.practice(studio.root,a['id'])))
            if path=='/api/generate':return self.json(studio.make(a['script'],a['name'],a.get('teaching',True)))
            if path=='/api/import-path':
                kind=a['kind'];p=safe_external(a['path'],IMAGES if kind=='image' else DOCS|{'.jingxu'})
                return self.json(studio.ingest(p,p.name,kind))
            if path=='/api/cine-model':return self.json(cine_export.model(studio.root,a))
            if path=='/api/save':return self.json(studio.save(a))
            if path=='/api/copy':
                with studio.db() as db:return self.json(studio.insert(db,a))
            if path=='/api/export':return self.json(studio.create_export(a))
            if path=='/api/reveal':
                key=ident(a['id']);j=studio.jobs[key]
                if j['status']!='ready':raise ValueError('文件尚未完成。')
                reveal(j['path']);return self.json({'ok':True})
            if path=='/api/ref-open':return self.json(studio.open_ref(a['id']))
            return self.body(404)
        if path=='/api/skills/scan':return self.json(studio_skills.scanner.status())
        if path=='/api/skills':return self.json(studio_skills.catalog())
        if path=='/api/teaching':return self.json(film_teaching.curriculum(studio.root))
        if path=='/api/bootstrap':return self.json({'projects':studio.projects(),'templates':studio.templates,'history':studio.history})
        if path=='/api/projects':return self.json(studio.projects())
        if path.startswith('/api/project/'):return self.json(studio.get(path.split('/')[-1]))
        if path=='/api/refs':
            return self.json(refs.search(one('group'),one('q'),max(0,int(one('offset','0'))),min(80,max(1,int(one('limit','36'))))))
        if path.startswith('/api/ref-text/'):return self.json(studio.text_ref(path.split('/')[-1]))
        if path.startswith('/api/ref/'):
            r=refs.get(path.split('/')[-1])
            if not r:raise KeyError()
            return self.json({k:v for k,v in r.items() if k not in ('path','imagePath','thumbPath')})
        if path.startswith('/ref-img/'):return self.file(studio.ref_image(path.split('/')[-1],one('size')=='thumb'))
        if path.startswith('/media/'):return self.file(studio.data/'media'/(ident(path.split('/')[-1])+'.jpg'))
        if path.startswith('/api/job/'):return self.json(studio.job(path.split('/')[-1]))
        if path.startswith('/download/'):
            j=studio.jobs[ident(path.split('/')[-1])]
            if j['status']!='ready':raise ValueError('导出尚未完成')
            return self.file(Path(j['path']),j['name'])
        sub=path.lstrip('/') or 'index.html'
        if '/' in sub or sub.startswith('.') or Path(sub).suffix not in {'.html','.js','.css','.svg','.jpg','.woff2','.png'}:return self.body(404)
        return self.file(studio.root/'ui'/sub)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--data',required=True,type=Path);parser.add_argument('--parent',type=int)
    args=parser.parse_args()
    # Only this service and the helper processes it launches belong to its group.
    if os.name != 'nt' and os.getpgrp() != os.getpid():
        os.setpgid(0, 0)
    stopping = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stopping.set())
    signal.signal(signal.SIGINT, lambda *_: stopping.set())
    s = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    s.token = secrets.token_urlsafe(32)
    s.studio = Studio(args.data, ROOT)
    print(f'http://127.0.0.1:{s.server_port}/launch?k={s.token}', flush=True)
    threading.Thread(target=s.serve_forever, kwargs={'poll_interval': 0.1}, daemon=True).start()
    while not stopping.wait(0.25):
        if args.parent and os.getppid() != args.parent:
            break
    s.shutdown()
    s.server_close()
    drained = threading.Event()
    def drain_exports():
        s.studio.pool.shutdown(wait=True, cancel_futures=True)
        drained.set()
    threading.Thread(target=drain_exports, daemon=True).start()
    if os.name=='nt':
        drained.wait(2)
        return
    deadline = time.monotonic() + 2
    while True:
        # ffmpeg and BoardFrameWorker inherit the private group. Signalling it also
        # wakes the export thread so it can discard the partial render and reap both.
        os.killpg(os.getpid(), signal.SIGTERM)
        if drained.wait(0.1):
            return
        if time.monotonic() >= deadline:
            os.killpg(os.getpid(), signal.SIGKILL)
if __name__=='__main__':main()

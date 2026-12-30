"""The front page is a view of the local index, never a second copy of it."""
from pathlib import Path
import collections, hashlib, os, re, shutil, subprocess, threading
from studio_index import connect,lookup,checked,online

CATEGORIES={'image':'image','video':'video','audio':'audio','covers':'image'}
LIMITS={'image':12,'video':12,'audio':200,'covers':3}
EXT={'image':{'.png','.jpeg','.jpg','.webp','.avif','.heic','.heif','.bmp','.tif','.tiff'},
     'video':{'.mp4','.m4v','.mov','.webm'},
     'audio':{'.mp3','.m4a','.wav','.ogg','.flac','.aac','.aif','.aiff'}}
MUSIC=re.compile(r'音乐|配乐|片头曲|片尾曲|主题曲|原声|歌曲|插曲|纯乐|伴奏|\bbgm\b|soundtrack|instrumental|music|score',re.I)
NOISE=re.compile(r'配音包|音效库|知识库|语料|人声采样|台词|课程资料|技能包|麦克风|语音包|voiceover|sound effects',re.I)
EXCLUDE=re.compile(r'缩略图|教程|录屏|_cache|课件|[／/]test[／/]|教学|sprite|样张水印|微信图片|screenshots?|图标|[／/]icons?[／/]|[／/]\\.\\w+',re.I)
def supported(row):
    return row['kind'] in EXT and Path(row['name']).suffix.lower() in EXT[row['kind']]
def public(row):
    return {k:row[k] for k in ('id','name','mtime','kind','size')}
def configure():
    with connect() as db:
        db.executescript("""
           CREATE TABLE IF NOT EXISTS home_reel (
              lane TEXT NOT NULL, pos INTEGER NOT NULL, file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
              PRIMARY KEY(lane,pos), UNIQUE(lane,file_id));
           CREATE TABLE IF NOT EXISTS home_options (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
           """)
def read(db):
    prefs=dict(db.execute('SELECT key,value FROM home_options'))
    ids={lane:[] for lane in CATEGORIES}
    for lane,key in db.execute('SELECT lane,file_id FROM home_reel ORDER BY lane,pos'):
        if lane in ids:ids[lane].append(key)
    return prefs,ids
def save(data):
    rows=data.get('lanes')
    if not isinstance(rows,dict) or set(rows)!=set(CATEGORIES):raise ValueError('请从本地素材选择展示内容。')
    volume=data.get('volume',27)
    if type(volume)!=int or not 0<=volume<=100:raise ValueError('音量范围为 0–100。')
    auto=data.get('auto',[])
    if not isinstance(auto,list) or any(k not in CATEGORIES for k in auto):raise ValueError('无效的自动选择。')
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('DELETE FROM home_reel')
        for lane,keys in rows.items():
            if not isinstance(keys,list) or len(keys)>LIMITS[lane]:raise ValueError('该栏的展示数量已达上限。')
            for i,key in enumerate(keys):
                if not isinstance(key,str) or not re.fullmatch('[a-f0-9]{32}',key):raise ValueError('未识别的素材编号。')
                f=db.execute('SELECT id,name,kind FROM files WHERE id=?',(key,)).fetchone()
                if not f or f['kind']!=CATEGORIES[lane] or not supported(f):raise ValueError('类型不符或授权已撤销，请重新选择。')
                db.execute('INSERT OR IGNORE INTO home_reel VALUES(?,?,?)',(lane,i,key))
        options={'volume':volume,'mute':int(bool(data.get('mute',False)))}
        for k in CATEGORIES:options['auto_'+k]=int(k in auto)
        db.executemany('INSERT OR REPLACE INTO home_options(key,value) VALUES(?,?)',options.items())
def metadata(keys):
    if not isinstance(keys,list) or len(keys)>250:raise ValueError('素材数量无效。')
    result=[]
    with connect() as db:
        for k in keys:
            if not isinstance(k,str):raise ValueError('无效的素材编号。')
            row=db.execute('SELECT id,name,kind,size,mtime FROM files WHERE id=?',(k,)).fetchone()
            if row and supported(row):result.append(public(row))
    return result
def sample_id(path,n):
    # Bound reads even for camera originals. Resolve the grant before opening.
    h=hashlib.sha256(str(n).encode())
    with path.open('rb') as src:
        if n<=192*1024:h.update(src.read())
        else:
            for at in [0,n//2,n-65536]:
                src.seek(at);h.update(src.read(65536))
    return h.digest()
def catalog():
    with connect() as db:
        prefs,ids=read(db)
        sources={r['id'] for r in db.execute('SELECT * FROM folders') if online(r)}
        auto=[k for k in CATEGORIES if prefs.get('auto_'+k,1)]
        result=dict(lanes={k:[] for k in CATEGORIES},auto=auto,mute=bool(prefs.get('mute',0)),volume=prefs.get('volume',27))
        if not sources:return result
        used=set();seen=set()
        def add(lane,row):
            if not row or row['folder'] not in sources or not supported(row) or row['id'] in used:return
            if row['kind']!=CATEGORIES[lane]:return
            try:
                path=Path(row['path'])
                if checked(path).st_size!=row['size']:return
                if row['kind']!='audio':
                    token=sample_id(path,row['size'])
                    if token in seen:return
                    seen.add(token)
            except (ValueError,OSError):return
            used.add(row['id']);result['lanes'][lane].append(public(row))
        # Explicit choices have priority, including when a file was moved between lanes.
        for lane in ['covers','image','video','audio']:
            if lane not in auto:
                for key in ids[lane]:
                    add(lane,db.execute('SELECT * FROM files WHERE id=?',(key,)).fetchone())
        for lane in ['image','video','audio','covers']:
            if lane not in auto:continue
            kind=CATEGORIES[lane]
            sql="""SELECT f.*,coalesce(l.star,0) as star,coalesce(l.tags,'') as tags FROM files f
                   LEFT JOIN labels l ON f.id=l.id WHERE f.kind=? ORDER BY star DESC,
                   (instr(f.path,'好图')>0) DESC,(f.size>250000) DESC, f.mtime DESC LIMIT 2500"""
            choices=[];counts=collections.Counter()
            for row in db.execute(sql,(kind,)):
                if row['folder'] not in sources or not supported(row):continue
                if kind=='audio':
                    if row['size']<500000 or NOISE.search(row['path']) or not MUSIC.search(row['path']+' '+row['tags']):continue
                elif not row['star'] and (EXCLUDE.search(row['path']) or row['size']<(55000 if kind=='image' else 190000)):continue
                # Spread film strips across folders and prompt families.
                fn=re.sub(r'\d+|[_\-. ]+$','',row['name'].casefold().split('--')[0])[:23]
                group=(str(Path(row['path']).parent),fn)
                rank=counts[group];counts[group]+=1
                choices.append((rank+int(not row['star'])*2+int('好图' not in row['path'])*2,row))
            for _,row in sorted(choices,key=lambda item:item[0])[:350]:
                add(lane,row)
                if len(result['lanes'][lane])>=LIMITS[lane]:break
        return result

# Session-only, bounded thumbnail cache. Never retain a thumbnail after revocation.
cache=collections.OrderedDict()
lock=threading.Lock()
slots=threading.BoundedSemaphore(3)
def clear():
    with lock:cache.clear()
def poster(identity,wide=False):
    row=lookup(identity)
    if row['kind'] not in ('image','video') or not supported(row):raise ValueError('无法预览该格式。')
    path=Path(row['path']);st=checked(path)
    key=(identity,st.st_size,st.st_mtime_ns,wide)
    with lock:
        if key in cache:
            cache.move_to_end(key)
            return cache[key]
    ff=os.environ.get('STUDIO_FFMPEG') or shutil.which('ffmpeg')
    if not ff:raise ValueError('未找到预览组件。')
    width,height=(864,492) if wide else (336,228)
    args=[ff,'-v','error','-nostdin','-protocol_whitelist','file,pipe','-threads','1','-max_pixels','90000000']
    after=['-i',str(path),'-map','0:v:0','-an','-vf',f'scale={width}:{height}:force_original_aspect_ratio=decrease:flags=lanczos',
       '-frames:v','1','-threads','1','-c:v','mjpeg','-q:v','3','-f','image2pipe','pipe:1']
    with slots:
        for pos in ([['-ss','1.7'],['-ss','0.2'],[]] if row['kind']=='video' else [[]]):
            try:
                res=subprocess.run(args+pos+after,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                         timeout=12,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            except (OSError,subprocess.TimeoutExpired):break
            if res.returncode==0 and res.stdout.startswith(b'\xff\xd8'):
                lookup(identity)
                with lock:
                    cache[key]=res.stdout
                    while len(cache)>68:cache.popitem(last=False)
                return res.stdout
    raise ValueError('无法制作预览。')


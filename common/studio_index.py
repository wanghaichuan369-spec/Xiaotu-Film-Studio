"""Local directory grants and catalog. Only the native chooser may create a grant."""
import contextlib
import hashlib
import os
import json
import re
import sqlite3
import stat
import subprocess
import threading
import time
import unicodedata
import uuid
from pathlib import Path

DATA = Path(os.environ['STUDIO_DATA_ROOT']).absolute()
DB = DATA/'Library'/'material-index.sqlite3'
EXTENSIONS = {
    'image': 'png jpg jpeg jpe gif webp heic heif tiff tif bmp avif dng cr2 cr3 nef arw raf exr psd',
    'audio': 'wav wave mp3 ogg aiff aif aifc flac m4a aac caf wma opus mid midi ac3 amr mp2 wv ape mka m4b',
    'video': 'mp4 m4v mov mkv mts m2ts avi webm wmv flv mxf mpg mpeg ts vob 3gp ogv rm rmvb',
    'document': 'txt md markdown pdf doc docx rtf epub fdx fountain ppt pptx key pages xls xlsx csv srt vtt ass mobi azw3 azw fb2 kepub odt',
    'skill': 'skill',
}
TYPES = {'.'+s:k for k,ext in EXTENSIONS.items() for s in ext.split()}
SKIP = {'node_modules','site-packages','__pycache__','$recycle.bin','system volume information','__macosx',
        'windows','program files','program files (x86)','programdata','appdata','library','system','applications'}
PROTECTED = re.compile(r'别[\s_-]*[动動]|別[\s_-]*[動动]|不要[\s_-]*[动動]|勿[\s_-]*[动動]|不要打[开開]|do[\s_-]*not[\s_-]*touch', re.I)

def kind(path):
    ext=path.suffix.lower()
    if ext in {'.zip','.skill'} or (ext in {'.md','.markdown','.txt','.docx'} and
            re.search(r'skill|技能',path.name,re.I)):
        # Never restore a README, sidecar note or example as a skill just
        # because the filename contains "skill". No archive is extracted.
        from skill_files import discover
        try:
            if discover(path,checked(path)):return 'skill'
        except (ValueError,OSError,OverflowError):
            pass
        if ext in {'.skill','.zip'}:return None
    return TYPES.get(ext)

def blocked(name):
    return bool(PROTECTED.search(unicodedata.normalize('NFKC',name)))

def link(info):
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info,'st_file_attributes',0) & 0x400)

def checked(path,folder=False):
    path=Path(path)
    if not path.is_absolute() or '..' in path.parts or str(path).startswith('\\\\'):
        raise ValueError('请在此电脑选择本地文件夹。')
    pos=Path(path.anchor)
    if len(path.parts)<2:
        raise ValueError('请选择一个素材文件夹。')
    for part in path.parts[1:]:
        if blocked(part):
            raise ValueError('已跳过受保护的文件夹。')
        pos/=part
        info=pos.lstat()
        if link(info):
            raise ValueError('请直接选择源文件夹，系统会跳过链接和联接点。')
    valid=stat.S_ISDIR(info.st_mode) if folder else stat.S_ISREG(info.st_mode)
    if not valid:
        raise ValueError('所选位置的类型已改变。')
    return info

@contextlib.contextmanager
def connect():
    DB.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    db=sqlite3.connect(DB,timeout=12)
    db.row_factory=sqlite3.Row
    try:
        db.create_function('parent_dir',1,lambda text:str(Path(text).parent))
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA secure_delete=ON')
        with db:yield db
    finally:db.close()

def setup():
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS folders (
          id TEXT PRIMARY KEY, path TEXT UNIQUE, identity TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0,
          last_scan REAL NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS files (
          id TEXT PRIMARY KEY, folder TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
          path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL, size INTEGER, mtime REAL, needle TEXT);
        CREATE INDEX IF NOT EXISTS searchable ON files(folder,kind);
        CREATE INDEX IF NOT EXISTS by_kind ON files(kind);
        CREATE TABLE IF NOT EXISTS skill_details(
          id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
          size INTEGER,mtime REAL,entries TEXT NOT NULL,terms TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS skill_extra(
          root TEXT NOT NULL,path TEXT PRIMARY KEY,entries TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS skill_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        INSERT OR IGNORE INTO skill_state VALUES('generation','0');
        CREATE TABLE IF NOT EXISTS labels (
          id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
          star INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT '[]', normalized TEXT NOT NULL DEFAULT '');
        CREATE INDEX IF NOT EXISTS starred ON labels(star);
        -- Annotations retained after clearing carry only the opaque, path-derived ID.
        -- They do not constitute a grant and are never returned by material queries.
        CREATE TABLE IF NOT EXISTS retained_labels (
          id TEXT PRIMARY KEY, star INTEGER NOT NULL, tags TEXT NOT NULL, normalized TEXT NOT NULL);
        CREATE TRIGGER IF NOT EXISTS restore_retained_labels AFTER INSERT ON files
        WHEN EXISTS (SELECT 1 FROM retained_labels WHERE id=NEW.id)
        BEGIN
          INSERT INTO labels(id,star,tags,normalized)
            SELECT id,star,tags,normalized FROM retained_labels WHERE id=NEW.id;
          DELETE FROM retained_labels WHERE id=NEW.id;
        END;
        """)
        if 'scope' not in {col[1] for col in db.execute('PRAGMA table_info(folders)')}:
            db.execute("ALTER TABLE folders ADD COLUMN scope TEXT NOT NULL DEFAULT 'folder'")

def fingerprint(info):
    return str(info.st_dev)+':'+str(info.st_ino)

def online(row):
    try:return fingerprint(checked(row['path'],row['scope']=='folder'))==row['identity']
    except (OSError,ValueError):return False

SELECT = """SELECT f.id, f.kind, f.name, f.path, f.size, f.mtime, f.folder, r.scope,
            CASE WHEN r.scope='file' THEN parent_dir(r.path) ELSE r.path END AS root
            FROM files f JOIN folders r ON r.id=f.folder"""
def records(kind=None):
    if not DB.exists():return []
    with connect() as db:
        active={r['id'] for r in db.execute('SELECT * FROM folders') if online(r)}
        if not active:return []
        sql=SELECT+' WHERE 1=1'
        args=[]
        if kind:
            sql+=' AND f.kind=?'
            args.append(kind)
        return [dict(r) for r in db.execute(sql+' ORDER BY f.path COLLATE NOCASE',args) if r['folder'] in active]

def permitted(path):
    if not DB.exists():return False
    p=Path(path)
    with connect() as db:
        row=db.execute('SELECT r.* FROM folders r JOIN files f ON f.folder=r.id WHERE f.path=?',(str(p),)).fetchone()
    if not row or not p.is_relative_to(row['path']) or not online(row):return False
    try:checked(p)
    except (OSError,ValueError):return False
    return True

def lookup(key):
    if DB.exists():
        with connect() as db:
            row=db.execute(SELECT+' WHERE f.id=?',(key,)).fetchone()
        if row and permitted(row['path']):return dict(row)
    raise ValueError('文件已移动、磁盘未连接或授权已撤销。请回到本地素材重新检索。')

def reveal(path):
    if os.name=='nt':
        subprocess.Popen([str(Path(os.environ['SystemRoot'])/'explorer.exe'),'/select,',str(path)])
    else:
        subprocess.run(['/usr/bin/open','-R',str(path)],check=True,timeout=12)

def open_media(path):
    p=Path(path)
    if not permitted(p) or kind(p) not in ('image','audio','video','document'):
        raise ValueError('请选择已授权的本地媒体或文档。')
    if os.name=='nt':os.startfile(str(p))
    else:subprocess.run(['/usr/bin/open',str(p)],check=True,timeout=12)

def register(raw):
    path=Path(raw)
    info=checked(path,True)
    if path==Path.home() or DATA==path or DATA in path.parents or path.name.startswith('.') or path.name.lower() in SKIP:
        raise ValueError('请选择具体的素材文件夹。')
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        for row in db.execute("SELECT * FROM folders WHERE scope='folder'"):
            parent=Path(row['path'])
            if path==parent:
                if row['identity']!=fingerprint(info):
                    db.execute('DELETE FROM files WHERE folder=?',(row['id'],))
                db.execute("UPDATE folders SET paused=0,identity=?,note='' WHERE id=?",(fingerprint(info),row['id']))
                return row['id']
            if path in parent.parents or parent in path.parents:
                raise ValueError('所选目录与已授权目录重叠，请先移除原授权或选择其他目录。')
        key=uuid.uuid4().hex
        db.execute('INSERT INTO folders(id,path,identity) VALUES(?,?,?)',(key,str(path),fingerprint(info)))
        for file in db.execute("SELECT id,path FROM folders WHERE scope='file'").fetchall():
            if path in Path(file['path']).parents:
                db.execute('UPDATE files SET folder=? WHERE folder=?',(key,file['id']))
                db.execute('DELETE FROM folders WHERE id=?',(file['id'],))
    return key

def key_for(path):
    return hashlib.sha256(os.fsencode(os.path.normcase(str(path)))).hexdigest()[:32]

def token(value):
    return unicodedata.normalize('NFKC',value).casefold()

def walk_files(row, cancelled, on_error, candidate=None, exclude=()):
    """Walk a validated grant on one volume. Never follow symlinks or junctions."""
    root=Path(row['path'])
    device=int(row['identity'].split(':')[0])
    stack=[root]
    while stack:
        if cancelled():return
        folder=stack.pop()
        try:
            if checked(folder,True).st_dev!=device:raise ValueError('目录所在磁盘已改变。')
            with os.scandir(folder) as source:
                for item in source:
                    if cancelled():return
                    name=item.name
                    if name.startswith('.') or blocked(name) or name.lower() in SKIP:continue
                    try:
                        if candidate and not candidate(name) and not item.is_dir(follow_symlinks=False):continue
                        info=item.stat(follow_symlinks=False)
                        if link(info) or getattr(info,'st_file_attributes',0)&0x1006 or getattr(info,'st_flags',0)&0x8000:continue
                        p=Path(item.path)
                        if stat.S_ISDIR(info.st_mode):
                            # On Windows DirEntry.stat may report device zero.
                            if os.name=='nt':
                                info=p.lstat()
                                if not stat.S_ISDIR(info.st_mode) or link(info) or info.st_file_attributes&0x1006:continue
                            if info.st_dev==device and p!=DATA and p not in exclude and p.suffix.lower() not in ('.app','.bundle','.photoslibrary','.framework'):
                                stack.append(p)
                        elif stat.S_ISREG(info.st_mode) and (not candidate or candidate(name)):
                            yield p,info
                    except InterruptedError:raise
                    except (OSError,UnicodeError):on_error(Path(item.path))
        except InterruptedError:raise
        except (ValueError,OSError):
            if folder==root:raise
            on_error(folder)

class Scanner:
    def __init__(self):
        setup()
        self.lock=threading.RLock()
        self.stop=threading.Event()
        self.wake=threading.Event()
        self.progress={}
        self.queue={}
        self.current=None
        self.thread=threading.Thread(target=self.worker,daemon=True)
        self.thread.start()
        self.refresh()

    def refresh(self,folder=None):
        with self.lock,connect() as db:
            for row in db.execute("SELECT * FROM folders WHERE paused=0 AND scope='folder'"):
                k=row['id']
                if (not folder or folder==k) and (not self.current or self.current[0]!=k or self.current[1].is_set()):
                    self.queue[k]=dict(row)
                    self.progress[k]='等待检索'
            if self.queue:self.wake.set()

    def change(self,key,action):
        with self.lock:
            if self.current and self.current[0]==key:self.current[1].set()
            self.queue.pop(key,None)
            self.progress.pop(key,None)
            with connect() as db:
                if action=='remove':
                    db.execute('DELETE FROM folders WHERE id=?',(key,))
                elif action in ('pause','resume'):
                    db.execute('UPDATE folders SET paused=?,note=? WHERE id=?',(int(action=='pause'),'',key))
                else:raise ValueError('未知操作。')
            if action=='resume':self.refresh(key)

    def clear_all(self,expected=None):
        """Revoke all library grants without opening, moving or modifying the sources."""
        with self.lock, connect() as db:
            db.execute('BEGIN IMMEDIATE')
            grants={row[0] for row in db.execute('SELECT id FROM folders')}
            if expected is not None and (not isinstance(expected,list) or
                    not all(isinstance(key,str) for key in expected) or set(expected)!=grants):
                raise ValueError('授权列表已变化，请返回管理授权重新确认。')
            if self.current:self.current[1].set()
            self.queue.clear()
            self.progress.clear()
            self.wake.clear()
            count=db.execute('SELECT COUNT(*) FROM files').fetchone()[0]
            db.execute("""INSERT OR REPLACE INTO retained_labels(id,star,tags,normalized)
                          SELECT id,star,tags,normalized FROM labels WHERE star=1 OR tags!='[]'""")
            # Both folder grants and individually picked files live in folders.
            # Foreign-key cascades clear only material-index.sqlite3's files/labels.
            db.execute('DELETE FROM folders')
            db.execute("DELETE FROM skill_extra")
            db.execute("DELETE FROM skill_state WHERE key='latest'")
            db.execute("UPDATE skill_state SET value=CAST(value AS INTEGER)+1 WHERE key='generation'")
            return {'ok':True,'grants':len(grants),'count':count}

    def worker(self):
        while not self.stop.is_set():
            if not self.wake.wait(600):
                self.refresh()
                continue
            with self.lock:
                if not self.queue:
                    self.wake.clear()
                    continue
                k=next(iter(self.queue))
                row=self.queue.pop(k)
                cancel=threading.Event()
                self.current=(k,cancel)
            try:self.scan(row,cancel)
            except (OSError,sqlite3.Error,UnicodeError,ValueError) as e:
                if cancel.is_set() or self.stop.is_set():continue
                with connect() as db:
                    note='目录未连接或已被替换，请检查后重选。' if not online(row) else '读取失败，请检查目录权限和可用空间后重试。'
                    db.execute('UPDATE folders SET note=? WHERE id=?',(note,k))
            finally:
                with self.lock:
                    if not cancel.is_set():self.progress.pop(k,None)
                    self.current=None

    def scan(self,row,cancel):
        if not online(row):raise ValueError('目录不可用')
        key=row['id']
        count=errors=0
        with connect() as db:
            db.execute('PRAGMA temp_store=FILE')
            db.execute('CREATE TEMP TABLE pending AS SELECT * FROM files WHERE 0')
            def note_error(_):
                nonlocal errors
                errors+=1
            def cancelled():
                return cancel.is_set() or self.stop.is_set()
            for p,info in walk_files(row,cancelled,note_error):
                try:
                    category=kind(p)
                    if not category and p.suffix.lower()=='.zip':
                        # An ordinary ZIP may contain named skill documents
                        # without a literal SKILL.md entry. Respect a prior scan.
                        if db.execute('SELECT 1 FROM skill_details WHERE id=? AND size=? AND mtime=?',
                                      (key_for(p),info.st_size,info.st_mtime)).fetchone():
                            category='skill'
                    if not category:continue
                    db.execute('INSERT INTO pending VALUES (?,?,?,?,?,?,?,?)',
                               (key_for(p),key,str(p),p.name,category,info.st_size,info.st_mtime,token(str(p))))
                    count+=1
                    if count==1 or count%100==0:
                        with self.lock:
                            if not cancel.is_set():self.progress[key]=f'检索中 · {count:,} 项'
                except (OSError,UnicodeError):errors+=1
            db.commit()
            if cancel.is_set() or self.stop.is_set() or not online(row):return
            db.execute('BEGIN IMMEDIATE')
            current=db.execute('SELECT * FROM folders WHERE id=? AND paused=0',(key,)).fetchone()
            if not current or cancel.is_set() or current['identity']!=row['identity']:return
            db.execute('CREATE UNIQUE INDEX pending_ids ON pending(id)')
            # A normal media refresh should not reclassify a previously parsed
            # skill document or lose the search terms of unchanged archives.
            db.execute("""UPDATE pending SET kind='skill',
                          needle=needle||' '||(SELECT terms FROM skill_details d WHERE d.id=pending.id)
                          WHERE id IN (SELECT id FROM skill_details)
                          AND EXISTS(SELECT 1 FROM skill_details d WHERE d.id=pending.id
                              AND d.size=pending.size AND d.mtime=pending.mtime)""")
            db.execute('DELETE FROM files WHERE folder=? AND id NOT IN (SELECT id FROM pending)',(key,))
            db.execute('''INSERT INTO files SELECT * FROM pending WHERE 1
                          ON CONFLICT(id) DO UPDATE SET folder=excluded.folder, name=excluded.name,
                          path=excluded.path, kind=excluded.kind, size=excluded.size,
                          mtime=excluded.mtime, needle=excluded.needle''')
            db.execute('UPDATE folders SET last_scan=?,note=? WHERE id=?',
                       (time.time(),f'跳过 {errors} 个无法读取的位置' if errors else '',key))

    def close(self):
        self.stop.set()
        self.wake.set()
        self.thread.join(timeout=3)

    def state(self):
        with self.lock,connect() as db:
            folders=[]
            for row in db.execute('SELECT * FROM folders ORDER BY rowid'):
                item=dict(row)
                item['working']=self.progress.get(row['id'],'')
                item['count']=db.execute('SELECT count(*) FROM files WHERE folder=?',(row['id'],)).fetchone()[0]
                item['online']=online(row)
                folders.append(item)
            return folders


def register_files(values):
    if not isinstance(values,list) or not 1<=len(values)<=200:
        raise ValueError('一次请选择 1 至 200 个文件。')
    if any(not isinstance(p,str) for p in values):raise ValueError('文件选择无效。')
    selected=[]
    for raw in dict.fromkeys(values):
        path=Path(raw)
        info=checked(path)
        category=kind(path)
        if not category or path.name.startswith('.') or DATA in path.parents:continue
        selected.append((path,info,category))
    if not selected:raise ValueError('所选文件没有可用的图片、视频、音频、文档或技能。')
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        roots=[r for r in db.execute("SELECT * FROM folders WHERE scope='folder'") if online(r)]
        for path,info,category in selected:
            source=next((r['id'] for r in roots if Path(r['path']) in path.parents),None)
            if not source:
                source='picked-'+key_for(path)
                db.execute("""INSERT INTO folders(id,path,identity,scope,last_scan) VALUES(?,?,?,'file',?)
                              ON CONFLICT(id) DO UPDATE SET identity=excluded.identity,last_scan=excluded.last_scan,path=excluded.path""",
                           (source,str(path),fingerprint(info),time.time()))
            db.execute("""INSERT INTO files VALUES(?,?,?,?,?,?,?,?)
                          ON CONFLICT(id) DO UPDATE SET folder=excluded.folder,kind=excluded.kind,
                          name=excluded.name,path=excluded.path,size=excluded.size,mtime=excluded.mtime,needle=excluded.needle""",
                       (key_for(path),source,str(path),path.name,category,info.st_size,info.st_mtime,token(str(path))))
    return dict(ok=True,id=key_for(selected[0][0]),ids=[key_for(entry[0]) for entry in selected],count=len(selected),skipped=len(values)-len(selected))

def annotate(body):
    keys=body.get('ids')
    if not isinstance(keys,list) or not 0<len(keys)<=200 or any(not isinstance(k,str) for k in keys):
        raise ValueError('请选择 1 至 200 项素材。')
    star=body.get('star')
    tags=body.get('tags')
    if star is not None and type(star)!=bool:raise ValueError('收藏状态无效。')
    if tags is not None:
        if not isinstance(tags,list) or len(tags)>20 or any(not isinstance(v,str) or not 0<len(v.strip())<=32 for v in tags):
            raise ValueError('每项最多 20 个标签，每个标签最多 32 个字。')
        tags=list(dict.fromkeys(v.strip() for v in tags))
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        for key in set(keys):
            if not db.execute('SELECT 1 FROM files WHERE id=?',(key,)).fetchone():raise ValueError('素材已不在库中，请刷新。')
            prev=db.execute('SELECT * FROM labels WHERE id=?',(key,)).fetchone()
            saved=json.loads(prev['tags']) if prev else []
            flag=bool(prev and prev['star']) if star is None else star
            if tags is not None:
                saved=list(dict.fromkeys(saved+tags)) if body.get('append') else tags
            if len(saved)>20:raise ValueError('单项素材最多设置 20 个标签。')
            db.execute('INSERT OR REPLACE INTO labels VALUES(?,?,?,?)',
                       (key,int(flag),json.dumps(saved,ensure_ascii=False),token(' '.join(saved))))
    return {'ok':True}

def dashboard(month):
    if not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',month):raise ValueError('请指定年月。')
    with connect() as db:
        counts=dict(db.execute('SELECT kind,count(*) FROM files GROUP BY kind'))
        days=dict(db.execute("""SELECT strftime('%Y-%m-%d',mtime,'unixepoch','localtime') d,count(*)
                            FROM files WHERE d LIKE ? GROUP BY d""",(month+'-%',)))
        trend=dict(db.execute("""SELECT strftime('%Y-%m-%d',mtime,'unixepoch','localtime') d,count(*)
                             FROM files WHERE mtime>=? GROUP BY d""",(time.time()-8*86400,)))
        stars=db.execute('SELECT count(*) FROM labels WHERE star=1').fetchone()[0]
        tags={}
        for row in db.execute("SELECT tags FROM labels WHERE tags!='[]'"):
            for tag in json.loads(row[0]):tags[tag]=tags.get(tag,0)+1
        return dict(counts=counts,days=days,stars=stars,tags=tags,trend=trend,total=sum(counts.values()))

def search(query='',kind='',folder='',offset=0,limit=48,star=False,tag='',day='',sort='recent',ident=''):
    if not DB.exists():return {'counts':{},'items':[],'total':0}
    setup_legacy=False
    with connect() as db:
        setup_legacy='scope' not in {r[1] for r in db.execute('PRAGMA table_info(folders)')}
    if setup_legacy:setup()
    with connect() as db:
        params=[]
        rules=[]
        if folder=='picked':rules.append("r.scope='file'")
        elif folder:
            rules.append('f.folder=?')
            params.append(folder)
        if ident:
            rules.append('f.id=?')
            params.append(ident)
        if star:rules.append('l.star=1')
        if tag:
            rules.append("EXISTS(SELECT 1 FROM json_each(l.tags) WHERE value=?)")
            params.append(tag)
        if day:
            rules.append("strftime('%Y-%m-%d',f.mtime,'unixepoch','localtime')=?")
            params.append(day)
        for word in token(query[:300]).split()[:12]:
            rules.append("instr(f.needle||' '||coalesce(l.normalized,''),?)>0")
            params.append(word)
        condition=' WHERE '+' AND '.join(rules) if rules else ''
        joins=' FROM files f JOIN folders r ON r.id=f.folder LEFT JOIN labels l ON f.id=l.id'
        counts=dict(db.execute('SELECT f.kind,count(*)'+joins+condition+' GROUP BY f.kind',params))
        if kind:
            condition+=(' AND ' if condition else ' WHERE ')+'f.kind=?'
            params.append(kind)
        order={'name':'f.name COLLATE NOCASE','size':'f.size DESC','recent':'f.mtime DESC'}.get(sort,'f.mtime DESC')
        cols=SELECT.split('FROM files')[0]+",coalesce(l.star,0) AS star,coalesce(l.tags,'[]') AS tags"
        sql=cols+joins+condition+' ORDER BY '+order+', f.path COLLATE NOCASE LIMIT ? OFFSET ?'
        items=[dict(r) for r in db.execute(sql,params+[limit,max(offset,0)])]
        for item in items:
            item['tags']=json.loads(item['tags'])
            item['star']=bool(item['star'])
        return {'counts':counts,'items':items,'total':counts.get(kind,0) if kind else sum(counts.values())}

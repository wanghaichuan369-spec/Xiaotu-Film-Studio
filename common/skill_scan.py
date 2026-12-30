"""Manual, local-only skill scan for the media library and storyboard workspace.

A request never supplies a path. The native library owns folder grants. An optional
fixed collection, supplied by the desktop installation, is kept out of media grants.
"""
import json
from pathlib import Path
import threading
import time

import studio_index as idx
from skill_files import discover, is_candidate


def _blank(state):
    return dict(state=state, visited=0, found=0, added=0, skipped=0, offline=0, folders=0)


def _entry_key(path, member):
    return (idx.token(str(path)), idx.token(member.replace('\\','/')))


def _serialize(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))


def _terms(entries):
    return idx.token(' '.join(x['title']+' '+x['member']+' '+' '.join(x['aliases'])
                              for x in entries))[:16384]


def _state(db, key):
    row=db.execute('SELECT value FROM skill_state WHERE key=?',(key,)).fetchone()
    return None if row is None else row[0]


def _active(db):
    return [dict(r) for r in db.execute("SELECT * FROM folders WHERE paused=0 AND scope='folder'")]


def _available(db, extra):
    # A scan does not grant access. Removed, cleared and disconnected library
    # sources are excluded here as well as at reveal time.
    online={row['id'] for row in db.execute('SELECT * FROM folders') if idx.online(row)}
    sql="""SELECT f.id,f.folder,f.path,d.entries FROM files f
           LEFT JOIN skill_details d ON d.id=f.id AND d.size=f.size AND d.mtime=f.mtime
           WHERE f.kind='skill' ORDER BY f.path COLLATE NOCASE"""
    seen=set()
    if extra:
        for row in db.execute('SELECT path,entries FROM skill_extra WHERE root=? ORDER BY path',(str(extra),)):
            seen.add(row['path'])
            yield row['path'], json.loads(row['entries'])
    for row in db.execute(sql):
        if row['folder'] not in online or row['path'] in seen:continue
        path=Path(row['path'])
        if row['entries'] is not None:
            yield str(path), json.loads(row['entries'])
        else:
            # Existing library results remain accessible before the first scan.
            title=path.parent.name if path.name.lower()=='skill.md' else path.stem
            yield str(path),[dict(member='',title=title,purpose='',aliases=[path.name],digest='')]


def _catalog(db, guide, extra):
    doc=json.loads(guide.read_bytes())
    originals={_entry_key(s['path'],s.get('member','')):item for item in doc['items'] for s in item['sources']}
    # Keep the authored titles, instructions, IDs and combinations intact.
    # Match the known path first, then collapse identical copies by content.
    scanned=[]
    known={}
    for path,entries in _available(db,extra):
        for e in entries:
            original=originals.get(_entry_key(path,e['member']))
            if original is not None:
                if e['digest']:known[e['digest']]=original
            else:scanned.append((path,e))
    additions=[]
    for path,e in scanned:
        digest=e['digest']
        item=known.get(digest) if digest else None
        source=dict(path=path,member=e['member'])
        if item is not None:
            if source not in item['sources']:item['sources'].append(source)
            continue
        title=e['title']
        key=idx.key_for(Path(path)) if not e['member'] else idx.key_for(path+'\0'+e['member'])
        item=dict(id='local_'+key,kind='single',title=title,category='本地技能',
                  purpose=e['purpose'] or '来自本机的技能文件。可按名称搜索并定位入口文件。',
                  aliases=list(dict.fromkeys([Path(path).name]+e['aliases'])),
                  usage=['定位文件，核对来源及适用工具。','按技能说明准备素材。扫描不会安装或执行技能。'],
                  status='本机文件',members=[],memberIds=[],sources=[source])
        if digest:known[digest]=item
        additions.append(item)
    if additions and '本地技能' not in doc['categories']:doc['categories'].insert(0,'本地技能')
    doc['items'][:0]=additions
    doc['stats']['single']+=len(additions)
    doc['stats']['total']=len(doc['items'])
    doc['stats']['sources']=sum(len(i['sources']) for i in doc['items'])
    doc['localCount']=len(additions)
    latest=_state(db,'latest')
    if latest is not None:
        live={i['id'] for i in additions}
        doc['newIds']=[k for k in json.loads(latest) if k in live]
    return doc


class SkillScan:
    def __init__(self,guide=None,extra=None):
        self.guide=guide
        self.extra=extra
        self._lock=threading.Lock()
        self._info=_blank('idle')
        self._ready=False

    def _setup(self):
        with self._lock:
            if not self._ready:
                idx.setup()
                self._ready=True

    def catalog(self):
        self._setup()
        with idx.connect() as db:
            return _catalog(db,self.guide,self.extra)

    def locate(self,request,original=None):
        key=request.get('id')
        n=request.get('sourceIndex',0)
        if type(n)!=int or n<0 or not isinstance(key,str):raise ValueError('请选择本机技能。')
        item=next((i for i in self.catalog()['items'] if i['id']==key),None)
        if not item or n>=len(item['sources']):raise ValueError('技能来源已变化，请刷新。')
        if original is not None and not key.startswith('local_'):
            base=json.loads(self.guide.read_bytes())
            if any(i['id']==key and n<len(i['sources']) for i in base['items']):
                return original(request)
        path=Path(item['sources'][n]['path'])
        if self.extra is not None and self.extra in path.parents:
            idx.checked(path)
        else:
            row=idx.lookup(idx.key_for(path))
            if row['path']!=str(path) or row['kind']!='skill':raise ValueError('请重新检索技能。')
        idx.reveal(str(path))
        return {'ok':True}

    def status(self):
        with self._lock:return self._info.copy()

    def start(self,body):
        if body!={}:raise ValueError('扫描仅使用已授权的目录。')
        self._setup()
        with self._lock:
            if self._info['state']!='running':
                self._info=_blank('running')
                threading.Thread(target=self._run,name='skill-index',daemon=True).start()
            return self._info.copy()

    def _progress(self,values):
        with self._lock:self._info=values.copy()

    def _run(self):
        info=_blank('running')
        try:
            self._scan(info)
        except Exception:
            # Never return file names, partial skill contents or exception details
            # over the progress endpoint. Transactions roll back on interruption.
            info.update(state='error',errorText='未完成扫描，请检查文件夹授权和磁盘后重试。')
        self._progress(info)

    def _scan(self,info):
        with idx.connect() as db:
            generation=_state(db,'generation')
            grants=_active(db)
            managed=[Path(row[0]) for row in db.execute("SELECT path FROM folders WHERE scope='folder'")]
            if self.guide:
                previous={i['id'] for i in _catalog(db,self.guide,self.extra)['items']}
            else:
                previous={r[0] for r in db.execute("SELECT id FROM files WHERE kind='skill'")}
        # Honor paused/replaced folder grants even if a personal collection
        # overlaps them. A grant covering the whole collection is walked once.
        if self.extra is not None and not any(r==self.extra or r in self.extra.parents for r in managed):
            try:
                extra=dict(id='',path=str(self.extra),scope='folder',
                           identity=idx.fingerprint(idx.checked(self.extra,True)))
                grants.append(extra)
            except (ValueError,OSError):info['offline']+=1
        # Folders may be paused/removed while a large scan is in progress.
        # Stage in memory. Commit once, only if the grant and volume still match.
        staged=[]
        last=0
        bytes_used=0
        found_paths=set()
        for grant in grants:
            if not idx.online(grant):
                info['offline']+=1
                continue
            start_skips=info['skipped']
            results={}
            def skip(_):info['skipped']+=1
            def cancelled():
                nonlocal last
                now=time.monotonic()
                if now-last<0.20:return False
                last=now
                self._progress(info)
                with idx.connect() as check:
                    if _state(check,'generation')!=generation:raise InterruptedError()
                    if grant['id'] and not check.execute(
                            'SELECT 1 FROM folders WHERE id=? AND paused=0 AND identity=?',
                            (grant['id'],grant['identity'])).fetchone():
                        raise InterruptedError()
                return False
            try:
                exclude={p for p in managed if self.extra in p.parents} if not grant['id'] else ()
                for p,info_stat in idx.walk_files(grant,cancelled,skip,is_candidate,exclude):
                    info['visited']+=1
                    try:
                        current=idx.checked(p)
                        if (current.st_size,current.st_mtime_ns)!=(info_stat.st_size,info_stat.st_mtime_ns):
                            raise ValueError('changed')
                        entries=discover(p,current)
                        if not entries:continue
                        text=_serialize(entries)
                        terms=_terms(entries)
                        size=len(text.encode('utf8'))+len(terms.encode('utf8'))
                        str(p).encode('utf8')
                    except (OSError,ValueError,UnicodeError,OverflowError):
                        skip(p)
                        continue
                    bytes_used+=size
                    if bytes_used>96*1024*1024:raise RuntimeError('index capacity exceeded')
                    results[str(p)]=(current.st_size,current.st_mtime,text,terms)
                    if str(p) not in found_paths:
                        found_paths.add(str(p))
                        info['found']+=len(entries) if self.guide else 1
            except InterruptedError:
                info.update(state='error',errorText='授权已变化，请重新扫描。')
                return
            except (ValueError,OSError):
                info['offline']+=1
                continue
            staged.append((grant,results,start_skips==info['skipped']))
        if not staged:
            info.update(state='empty',found=0)
            return
        self._progress(info)
        with idx.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if _state(db,'generation')!=generation:
                info.update(state='error',errorText='授权已变化，请重新扫描。')
                return
            found_paths.clear()
            info['found']=0
            for grant,results,complete in staged:
                key=grant['id']
                if not idx.online(grant) or (key and not db.execute(
                        "SELECT 1 FROM folders WHERE id=? AND path=? AND paused=0 AND identity=?",
                        (key,grant['path'],grant['identity'])).fetchone()):
                    info['offline']+=1
                    continue
                info['folders']+=1
                if key:self._save_grant(db,key,results,complete)
                else:self._save_extra(db,grant['path'],results,complete)
                for path,(_,_,data,_) in results.items():
                    if path not in found_paths:
                        found_paths.add(path)
                        info['found']+=len(json.loads(data)) if self.guide else 1
            if not info['folders']:
                info.update(state='empty',found=0)
                return
            if self.guide:
                doc=_catalog(db,self.guide,self.extra)
                new=[i['id'] for i in doc['items'] if i['id'] not in previous]
                db.execute("INSERT OR REPLACE INTO skill_state VALUES('latest',?)",(_serialize(new),))
                info['added']=len(new)
            else:
                info['added']=sum(idx.key_for(Path(p)) not in previous for p in found_paths)
        info['state']='done'

    @staticmethod
    def _save_extra(db,root,results,complete):
        if complete:
            stale=[(r[0],) for r in db.execute('SELECT path FROM skill_extra WHERE root=?',(root,))
                   if r[0] not in results]
            db.executemany('DELETE FROM skill_extra WHERE path=?',stale)
        db.executemany('INSERT OR REPLACE INTO skill_extra VALUES(?,?,?)',
                       ((root,p,value[2]) for p,value in results.items()))

    @staticmethod
    def _save_grant(db,key,results,complete):
        if complete:
            stale=[(r[0],) for r in db.execute("SELECT id,path FROM files WHERE folder=? AND kind='skill'",(key,))
                   if r[1] not in results]
            # Leave ordinary media, favorites, and tagged documents alone.
            for (ident,) in stale:
                old=db.execute("SELECT path FROM files WHERE id=?",(ident,)).fetchone()
                if not old:continue
                p=Path(old[0])
                try:
                    idx.checked(p)
                    exists=True
                except FileNotFoundError:
                    exists=False
                except (ValueError,OSError):
                    continue
                if exists:
                    fallback=idx.TYPES.get(p.suffix.lower(),'document')
                    db.execute('UPDATE files SET kind=?,needle=? WHERE id=?',(fallback,idx.token(str(p)),ident))
                    db.execute('DELETE FROM skill_details WHERE id=?',(ident,))
                else:
                    db.execute("""INSERT OR REPLACE INTO retained_labels SELECT * FROM labels WHERE id=?
                               AND (star=1 OR tags!='[]')""",(ident,))
                    db.execute("DELETE FROM files WHERE id=?",(ident,))
        for path,(size,mtime,text,terms) in results.items():
            p=Path(path)
            ident=idx.key_for(p)
            db.execute("""INSERT INTO files VALUES(?,?,?,?,'skill',?,?,?)
                ON CONFLICT(id) DO UPDATE SET kind='skill',size=excluded.size,mtime=excluded.mtime,
                needle=excluded.needle WHERE files.folder=excluded.folder""",
                (ident,key,path,p.name,size,mtime,idx.token(path)+' '+terms))
            db.execute("""INSERT OR REPLACE INTO skill_details
                SELECT id,?,?,?,? FROM files WHERE id=? AND folder=?""",
                       (size,mtime,text,terms,ident,key))

"""Versioned canvases and content-addressed media stored on this Mac."""
import contextlib
import datetime
import hashlib
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import tempfile
import uuid
import zipfile
from pathlib import Path

MAX_FILE = 16 * 1024**3
MAX_ARCHIVE = 64 * 1024**3
MAX_DOC = 16 * 1024**2
DIGEST = re.compile(r'[a-f0-9]{64}\Z')
ASSET_URL = re.compile(r'/api/assets/([a-f0-9]{64})/content(?:\?.*)?\Z')
SAFE_TYPES = {'image/png', 'image/jpeg', 'image/gif', 'image/bmp', 'image/tiff', 'image/webp',
              'image/avif', 'image/heic', 'image/heif', 'application/pdf',
              'application/octet-stream', 'text/plain'}
MIME_OVERRIDES = {'.m4a':'audio/mp4', '.m4v':'video/mp4', '.mov':'video/quicktime', '.aif':'audio/aiff',
                  '.aiff':'audio/aiff', '.wav':'audio/wav', '.heic':'image/heic', '.webm':'video/webm',
                  '.mkv':'video/x-matroska', '.jpg':'image/jpeg', '.md':'text/plain', '.json':'text/plain'}


class Fault(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds')


def title(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 250:
        raise Fault('名称应为 1 至 250 个字符。')
    return value.strip()


def filename(value):
    if not isinstance(value, str):
        raise Fault('素材名称无效。')
    value = re.split(r'[/\\]', value)[-1]
    value = ''.join(c for c in value if ord(c) >= 32 and ord(c) != 127)
    if value in ('', '.', '..'):
        raise Fault('素材名称无效。')
    return title(value)


def media_type(name):
    candidate = MIME_OVERRIDES.get(Path(name).suffix.lower()) or mimetypes.guess_type(name)[0] or 'application/octet-stream'
    return candidate if candidate in SAFE_TYPES or candidate.startswith(('audio/', 'video/')) else 'application/octet-stream'


def encoded(document):
    if not isinstance(document, dict):
        raise Fault('工程内容必须是对象。')
    for field in ('nodes', 'edges', 'groups'):
        if field in document and not isinstance(document[field], list):
            raise Fault('工程的节点、连接和分组必须是列表。')
    try:
        result = json.dumps(document, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
        if len(result.encode()) > MAX_DOC:
            raise Fault('工程文本超过 16 MiB，请将大型文件作为素材导入。')
    except (RecursionError, OverflowError, UnicodeError):
        raise Fault('工程文本无效或嵌套过深。')
    return result


def required_revision(value):
    if type(value) is not int or value < 1:
        raise Fault('缺少有效的工程版本号。')
    return value


def referenced(document):
    # Only explicit asset slots and canonical local asset URLs are references.
    # Preserve cloud job IDs, hashes in prompt text and unrelated node properties.
    pending = [document]
    assets = set()
    while pending:
        value = pending.pop()
        if isinstance(value, list):
            pending.extend(value)
        elif isinstance(value, dict):
            for key, item in value.items():
                if key in ('assetId', 'asset_id') and isinstance(item, str) and item:
                    if not DIGEST.fullmatch(item):raise Fault('工程中包含无效的素材编号。')
                    assets.add(item)
                elif key == 'assetIds' and isinstance(item, list):
                    assets.update(s for s in item if isinstance(s, str) and DIGEST.fullmatch(s))
                elif key == 'asset' and isinstance(item, dict) and isinstance(item.get('id'), str) and DIGEST.fullmatch(item['id']):
                    assets.add(item['id'])
                pending.append(item)
        elif isinstance(value, str) and value.startswith('/api/assets/'):
            match = ASSET_URL.fullmatch(value)
            if match:assets.add(match[1])
    return assets


LIBRARY_KINDS=('角色','声音','场景','道具','服装','风格','参考','成片')
ASSET_JOIN=" FROM assets a LEFT JOIN asset_labels l ON l.asset=a.id"
ASSET_FIELDS="a.*,l.kind,l.tags,l.star"

def label_values(data):
    if not isinstance(data,dict):raise Fault('素材分类无效。')
    kind=data.get('kind','')
    tags=data.get('tags','')
    if kind and kind not in LIBRARY_KINDS:raise Fault('不支持该素材分类。')
    if not isinstance(tags,str) or len(tags)>400:raise Fault('标签最多 400 字。')
    return kind,tags.strip(),int(data.get('star') is True)

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS versions(project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, name TEXT NOT NULL, updated TEXT NOT NULL, doc TEXT NOT NULL,
    PRIMARY KEY(project,revision));
CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
    size INTEGER NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS canvas_preferences(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS asset_labels(asset TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,kind TEXT,tags TEXT,star INTEGER);
"""


class Store:
    def __init__(self, directory, scratch):
        self.root = Path(directory)
        self.root.mkdir(parents=True, exist_ok=True)
        self.scratch = Path(scratch)
        self.blobs = self.root / 'media'
        self.blobs.mkdir(exist_ok=True)
        self.db = self.root / 'canvas.sqlite3'
        with self.connect() as con:
            con.execute('PRAGMA journal_mode=WAL')
            con.executescript(SCHEMA)

    @contextlib.contextmanager
    def connect(self):
        con = sqlite3.connect(self.db, timeout=20)
        con.row_factory = sqlite3.Row
        con.execute('PRAGMA foreign_keys=ON')
        try:
            with con:yield con
        finally:
            con.close()

    @staticmethod
    def project_row(con, identity):
        row = con.execute('SELECT p.id,v.* FROM projects p JOIN versions v ON v.project=p.id AND v.revision=p.revision WHERE p.id=?',
                          (identity,)).fetchone()
        if not row:raise Fault('工程不存在。', 404)
        return row

    def project_info(self, row, with_document=True, connection=None):
        result = {'id':row['project'], 'name':row['name'], 'revision':row['revision'], 'updatedAt':row['updated']}
        if with_document:
            result['document'] = json.loads(row['doc'])
            missing = set()
            for node in result['document'].get('nodes', []):
                if not isinstance(node, dict):continue
                key = node.get('assetId')
                meta = node.get('asset')
                if isinstance(key, str) and DIGEST.fullmatch(key) and (not isinstance(meta, dict) or meta.get('id') != key or not meta.get('url')):
                    missing.add(key)
            if missing and connection is not None:
                result['assets'] = [self.asset_info(self.asset_row(connection, key)) for key in sorted(missing)]
        return result

    def list_projects(self):
        with self.connect() as con:
            rows = con.execute('SELECT p.id AS project,v.name,p.revision,v.updated FROM projects p JOIN versions v ON v.project=p.id AND v.revision=p.revision ORDER BY v.updated DESC,p.id')
            return {'projects':[self.project_info(r, False) for r in rows]}

    def read(self, identity):
        with self.connect() as con:return self.project_info(self.project_row(con, identity), connection=con)

    def save(self, identity, body):
        name = title(body.get('name', '未命名画布'))
        document = body.get('document', {'nodes':[], 'edges':[]}) if identity is None else body.get('document')
        payload = encoded(document)
        references = referenced(document)
        with self.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            for asset in references:self.asset_row(con, asset)
            if identity is None:
                identity = uuid.uuid4().hex
                revision = 1
                con.execute('INSERT INTO projects VALUES (?,?)', (identity, revision))
            else:
                current = self.project_row(con, identity)
                if current['revision'] != required_revision(body.get('revision')):
                    raise Fault('工程已由其他窗口更新，请重新载入。', 409)
                if current['name'] == name and current['doc'] == payload:return self.project_info(current, connection=con)
                revision = current['revision'] + 1
                con.execute('UPDATE projects SET revision=? WHERE id=?', (revision, identity))
            con.execute('INSERT INTO versions VALUES (?,?,?,?,?)', (identity, revision, name, now(), payload))
            return self.project_info(self.project_row(con, identity), connection=con)

    def history(self, identity):
        with self.connect() as con:
            self.project_row(con, identity)
            rows=con.execute('SELECT project,revision,name,updated FROM versions WHERE project=? ORDER BY revision DESC',(identity,))
            return {'history':[self.project_info(row, False) for row in rows]}

    def restore(self, identity, body):
        revision = required_revision(body.get('revision'))
        target = required_revision(body.get('targetRevision'))
        with self.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            current = self.project_row(con, identity)
            if current['revision'] != revision:raise Fault('工程已更新，请重新载入。', 409)
            old = con.execute('SELECT name,doc FROM versions WHERE project=? AND revision=?', (identity,target)).fetchone()
            if not old:raise Fault('找不到这个历史版本。',404)
            revision += 1
            con.execute('INSERT INTO versions VALUES (?,?,?,?,?)',(identity,revision,old['name'],now(),old['doc']))
            con.execute('UPDATE projects SET revision=? WHERE id=?',(revision,identity))
            return self.project_info(self.project_row(con, identity), connection=con)

    def delete(self, identity, revision):
        with self.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            if self.project_row(con, identity)['revision'] != revision:raise Fault('工程已更新，请重新载入。',409)
            con.execute('DELETE FROM projects WHERE id=?',(identity,))
        return {'ok':True}

    @staticmethod
    def asset_row(con, identity):
        if not isinstance(identity,str) or not DIGEST.fullmatch(identity):raise Fault('素材编号无效。')
        row = con.execute('SELECT '+ASSET_FIELDS+ASSET_JOIN+' WHERE a.id=?',(identity,)).fetchone()
        if not row:raise Fault('找不到工程引用的素材。',404)
        return row

    @staticmethod
    def asset_info(row):
        return dict(id=row['id'],name=row['name'],type=row['type'],size=row['size'],createdAt=row['created'],
                    url='/api/assets/'+row['id']+'/content',library={'kind':row['kind'] or '', 'tags':row['tags'] or '', 'star':bool(row['star'])})

    def resolve_asset(self, identity, metadata=False):
        with self.connect() as con:r=self.asset_info(self.asset_row(con, identity))
        p=self.blobs/identity
        if not p.is_file() or p.stat().st_size!=r['size']:raise Fault('素材文件不完整。',404)
        return r if metadata else p

    def appearance(self, body=None):
        with self.connect() as con:
            if body is not None:
                theme=body.get('theme')
                if theme not in ('dark','light'):raise Fault('外观选项无效。')
                con.execute("INSERT OR REPLACE INTO canvas_preferences VALUES('theme',?)",(theme,))
            row=con.execute("SELECT value FROM canvas_preferences WHERE key='theme'").fetchone()
            return {'theme':row['value'] if row else 'dark'}

    def label_asset(self, identity, data):
        values=label_values(data)
        with self.connect() as con:
            self.asset_row(con,identity)
            con.execute('INSERT OR REPLACE INTO asset_labels VALUES (?,?,?,?)',(identity,*values))
            return self.asset_info(self.asset_row(con,identity))

    def assets(self, query, offset, limit, kind='', starred=False, media=''):
        conditions=[];args=[]
        if query:
            conditions.append("instr(lower(a.name || ' ' || coalesce(l.tags,'') || ' ' || coalesce(l.kind,'')),lower(?))>0")
            args.append(query)
        if media:
            if media not in ('image','audio','video'):raise Fault('未知媒体类型。')
            conditions.append("a.type LIKE ?");args.append(media+'/%')
        if kind:conditions.append("l.kind=?");args.append(kind)
        if starred:conditions.append("l.star=1")
        clause=ASSET_JOIN+(' WHERE '+' AND '.join(conditions) if conditions else '')
        with self.connect() as con:
            total=con.execute('SELECT count(*)'+clause,args).fetchone()[0]
            rows=con.execute('SELECT '+ASSET_FIELDS+clause+' ORDER BY a.created DESC,a.id LIMIT ? OFFSET ?',args+[limit,offset])
            return {'assets':[self.asset_info(r) for r in rows], 'total':total}

    def stage(self, source, length, directory=None):
        if length < 0 or length > MAX_FILE:raise Fault('单项素材超过 16 GiB。',413)
        digest=hashlib.sha256()
        with tempfile.NamedTemporaryFile(dir=directory or self.scratch,delete=False) as f:
            p=Path(f.name)
            try:
                remaining=length
                while remaining:
                    chunk=source.read(min(1024*1024,remaining))
                    if not chunk:raise Fault('上传中断，素材未保存。')
                    f.write(chunk);digest.update(chunk);remaining-=len(chunk)
            except BaseException:
                p.unlink(missing_ok=True)
                raise
        return p, digest.hexdigest()

    def publish(self, con, staged, identity, name, length):
        destination = self.blobs/identity
        try:os.link(staged,destination)
        except FileExistsError:
            if destination.stat().st_size!=length:raise Fault('已有素材文件不完整。',500)
        con.execute('INSERT OR IGNORE INTO assets VALUES(?,?,?,?,?)',(identity,name,media_type(name),length,now()))
        return self.asset_info(self.asset_row(con,identity))

    def upload(self, source, name, length):
        name=filename(name)
        p,identity=self.stage(source,length)
        try:
            with self.connect() as con:return self.publish(con,p,identity,name,length)
        finally:p.unlink(missing_ok=True)

    def import_result(self, path, name=None):
        p=Path(path)
        with p.open('rb') as raw:return self.upload(raw,name or p.name,p.stat().st_size)

    def export(self, identity, target):
        project=self.read(identity)
        # Unsaved composer inputs are local to this project. Exclude their asset
        # references too, before deriving the archive's media list.
        project['document'].pop('tapDraft',None)
        assets=[self.resolve_asset(key,metadata=True) for key in sorted(referenced(project['document']))]
        if sum(a['size'] for a in assets) > MAX_ARCHIVE-MAX_DOC:raise Fault('工程包超过 64 GiB。',413)
        manifest={'format':'suncanvas','version':1,'name':project['name'],'document':project['document'],'assets':assets}
        with zipfile.ZipFile(target,'w',allowZip64=True) as bundle:
            bundle.writestr('project.json',json.dumps(manifest,ensure_ascii=False,allow_nan=False).encode(),compress_type=zipfile.ZIP_DEFLATED)
            for asset in assets:bundle.write(self.blobs/asset['id'],'assets/'+asset['id'])
        return project['name']+'.suncanvas'

    def import_bundle(self, path):
        try:
            with zipfile.ZipFile(path) as bundle, tempfile.TemporaryDirectory(dir=self.scratch) as tmp:
                entries=bundle.infolist()
                members={e.filename:e for e in entries}
                if len(entries)>20001 or len(members)!=len(entries) or 'project.json' not in members:raise Fault('无效的画布工程包。')
                if sum(e.file_size for e in entries)>MAX_ARCHIVE or members['project.json'].file_size>MAX_DOC+4*1024**2:raise Fault('工程包过大。',413)
                manifest=json.loads(bundle.read('project.json'))
                if not isinstance(manifest,dict) or manifest.get('format')!='suncanvas' or manifest.get('version')!=1:raise Fault('不支持的工程格式。')
                doc=manifest.get('document')
                payload=encoded(doc)
                name=title(manifest.get('name'))
                expected=referenced(doc)
                meta=manifest.get('assets')
                if not isinstance(meta,list) or len(meta)>20000:raise Fault('工程素材清单无效。')
                files={}
                for item in meta:
                    if not isinstance(item,dict):raise Fault('素材清单无效。')
                    identity=item.get('id')
                    if not isinstance(identity,str) or not DIGEST.fullmatch(identity) or identity in files:raise Fault('素材编号无效或重复。')
                    files[identity]=filename(item.get('name'))
                if set(files)!=expected or set(members)!={'project.json',*('assets/'+i for i in expected)}:raise Fault('工程素材清单与包内文件不一致。')
                staged=[]
                with self.connect() as con:
                    for identity,asset_name in files.items():
                        member=members['assets/'+identity]
                        if member.file_size>MAX_FILE:raise Fault('单项素材超过 16 GiB。',413)
                        # Recheck even existing blobs so a damaged archive cannot claim a verified import.
                        with bundle.open(member) as raw:temp,digest=self.stage(raw,member.file_size,tmp)
                        if digest!=identity:raise Fault('素材校验失败，未导入工程。')
                        staged.append((temp,identity,asset_name,member.file_size))
                    con.execute('BEGIN IMMEDIATE')
                    for args in staged:self.publish(con,*args)
                    for item in meta:
                        if item.get('library'):
                            values=label_values(item['library'])
                            con.execute('INSERT OR IGNORE INTO asset_labels VALUES(?,?,?,?)',(item['id'],*values))
                    project=uuid.uuid4().hex
                    con.execute('INSERT INTO projects VALUES (?,1)',(project,))
                    con.execute('INSERT INTO versions VALUES (?,1,?,?,?)',(project,name,now(),payload))
                    return self.project_info(self.project_row(con,project), connection=con)
        except (zipfile.BadZipFile,UnicodeError,RuntimeError,NotImplementedError,RecursionError):
            raise Fault('工程包已损坏、加密或使用了不支持的压缩格式。')

"""Read one caller-authorized skill document or ZIP container. No directory traversal."""
from contextlib import contextmanager
import hashlib
import io
import os
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
import zlib

MB = 1024 * 1024
TEXT_LIMIT = 4 * MB
ZIP_LIMIT = 256 * MB
DOCX_LIMIT = 32 * MB
READ_BUDGET = 40 * MB
CENTRAL_LIMIT = 2 * MB
ENTRY_LIMIT = 4096
FRONT_LIMIT = 16384
MARKDOWN = {'.md', '.markdown'}
EXTENSIONS = MARKDOWN | {'.txt', '.docx', '.skill', '.zip'}
SUPPORT = {'assets', 'scripts', 'reference', 'references', 'docs', 'doc', 'examples', 'examples_data',
           'samples', 'templates', 'template', 'fixtures', 'tests', 'test', 'agents', '__macosx', '__pycache__',
           'node_modules', 'site-packages', '模板', '示例', '案例', '参考资料', '参考文档', '测试'}
CONTROL = re.compile(
    r'(?:^|[\W_])(?:readme|changelog|license|licence|agents|templates?|examples?|samples?|'
    r'install(?:ation)?|tests?|index|manifest|instructions?[-_ ]guide|release[-_ ]notes)(?:$|[\W_])'
    r'|参考手册|技能设定|技能特效|技能视效|技能商城|技能[总總]表|(?:^|[_ -])skills$|用途效果[说說]明|使用介[绍紹]|新手速用手册|技能中文[说說]明书|回归测试|'
    r'模板|使用说明|安装说明|更新说明|操作说明|使用手册|使用指南|示例|样例|样本|清单|测试报告|'
    r'技能汇总|技能合集说明|技能(?:分类)?(?:总)?目录|别动|別動|勿动|不要动|不要打开|do[\s_-]*not[\s_-]*touch', re.I)
NAMED = re.compile(r'(?<![A-Za-z])skills?(?![A-Za-z])|技能(?:包|合集|模块|集$|$|[ _.-])', re.I)
GENERIC = re.compile(r'^(?:skills?|技能|技能包)(?:\s*[\[(]?\d+[\])]?)?$', re.I)
HEADING = re.compile(r'^[ \t]{0,3}#{1,3}[ \t]+([^\n]+)', re.M)
HEADER_END = re.compile(r'^(?:---|\.\.\.)[ \t]*$', re.M)
PRIVATE = re.compile(r'(?i)\b(?:api[_ -]?key|access[_ -]?token|password|authorization|secret[_ -]?key)\s*[:=]'
                     r'|\b(?:sk|rk)-[a-z0-9_-]{12,}|(?:https?|file)://\S+|(?:^|\s)(?:[a-z]:[\\/]|/[\w.-]+/)')
HIDDEN = re.compile(r'[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ud800-\udfff]')


def _filename(value):
    return unicodedata.normalize('NFKC', value.replace('\\', '/').rsplit('/', 1)[-1])


def _named(stem):
    return bool(NAMED.search(stem) or re.search(r'[a-z0-9]Skills?(?:\b|_)', stem)
                or re.search(r'(?:^|_)Skill[A-Z]', stem))


def is_candidate(name: str) -> bool:
    """Cheap name-only filter. Markdown may contain a skill declaration in front matter."""
    if not isinstance(name, str) or not name:
        return False
    base = _filename(name)
    stem, ext = os.path.splitext(base)
    ext = ext.lower()
    if ext not in EXTENSIONS or base.startswith(('.', '~$', '~lock.')) or not stem.strip():
        return False
    if ext == '.zip':
        return True
    if CONTROL.search(stem) or stem.lower() == 'skills':
        return False
    return ext in MARKDOWN or ext == '.skill' or _named(stem)


def _clean(value, limit):
    value = ' '.join(HIDDEN.sub(' ', value[:1024]).split()).strip(' #*_')
    if PRIVATE.search(value) or re.search(r'<[/!a-zA-Z][^>]*>', value):
        return ''
    return value[:limit]


def _frontmatter(text):
    """Recognize a few string fields only. No YAML tags, aliases, expansion or imports."""
    if not text.startswith('---'):
        return {}, text
    first = text.find('\n', 0, 64)
    if first < 0 or text[:first].rstrip() != '---':
        return {}, text
    end = HEADER_END.search(text, first + 1, FRONT_LIMIT)
    if not end:
        return {}, text
    lines = text[first+1:end.start()].splitlines()
    values = {}
    for i, line in enumerate(lines):
        match = re.fullmatch(r'(name|description|title|purpose|aliases)\s*:\s*(.*)', line, re.I)
        if not match:
            continue
        key, value = match[1].lower(), match[2].strip()
        if not value or re.fullmatch(r'[|>][+-]?[0-9]?(?:\s+#.*)?', value):
            block = []
            for sub in lines[i+1:]:
                if sub and not sub[0].isspace():
                    break
                block.append(sub.strip())
            value = ('\n' if key == 'aliases' else ' ').join(block).strip()
        elif value.startswith(('!', '&', '*', '{')):
            continue
        elif value.startswith(("'", '"')) and value.endswith(value[0]):
            value = value[1:-1]
        else:
            value = re.split(r'\s+#', value, maxsplit=1)[0].strip().strip('"\'' )
        if value and value.lower() not in ('null', '~', 'todo', 'tbd'):
            values[key] = value
    return values, text[end.end():].lstrip()


def _text(raw):
    if raw.startswith((b'\xff\xfe', b'\xfe\xff')):
        return raw.decode('utf-16')
    if b'\x00' in raw:
        raise ValueError('技能文档含无效的二进制内容。')
    try:
        return raw.decode('utf-8-sig')
    except UnicodeError:
        return raw.decode('gb18030')


def _record(name, text, fallback, member=''):
    text = text.lstrip('\ufeff').replace('\r\n','\n').replace('\r','\n').strip()
    if not text:
        return None
    filename = PurePosixPath(name)
    stem, ext = filename.stem, filename.suffix.lower()
    meta, body = _frontmatter(text[:32768])
    name_field = _clean(meta.get('name',''), 120)
    description = _clean(meta.get('description',''), 320)
    if ext!='.skill' and not _named(stem) and not (ext in MARKDOWN and name_field and description):
        return None
    if name_field.lower() in ('skill-name', 'your-skill-name', 'example-skill', 'template-skill'):
        return None
    heading = HEADING.search(body[:8192])
    heading = _clean(heading[1], 120) if heading else ''
    if heading and GENERIC.fullmatch(heading):
        heading = ''
    original = _clean(stem, 120) if not GENERIC.fullmatch(stem) else ''
    title = name_field or _clean(meta.get('title',''),120) or heading or original or _clean(fallback,120) or 'Skill'
    purpose = description or _clean(meta.get('purpose',''),320)
    if not purpose:
        fence = False
        for row in body.splitlines()[:100]:
            row = row.strip()
            if row.startswith(('~~~','```')):
                fence = not fence
                continue
            if not row or fence or row.startswith(('#','---','<','![')):
                continue
            candidate = re.sub(r'^(?:[-*>]\s+|(?:用途|简介|描述|说明|purpose|description)\s*[:：]\s*)','',row,flags=re.I)
            purpose = _clean(candidate,320)
            if purpose and purpose != title:
                break
            purpose = ''
    if not purpose:
        purpose = '本地技能文档'
    aliases = []
    options = [heading, original]
    options += re.split(r'[,\n，]',meta.get('aliases','').strip('[]'))[:10]
    seen = {title.casefold()}
    for value in options:
        alias = _clean(value.strip().lstrip('- ').strip('"\''),120)
        if alias and alias.casefold() not in seen and not GENERIC.fullmatch(alias):
            aliases.append(alias)
            seen.add(alias.casefold())
    return dict(member=member,title=title,purpose=purpose,
                digest=hashlib.sha256(text.encode('utf-8')).hexdigest(),aliases=aliases)


def _zip_check(stream):
    # Bound the central directory before ZipFile builds its in-memory list. Reject
    # multi-disk/ZIP64/split containers; a valid small skill needs none of them.
    stream.seek(0,2)
    length = stream.tell()
    if length > ZIP_LIMIT:
        raise ValueError('压缩包超过 256 MiB。')
    stream.seek(max(0,length-65577))
    tail = stream.read(65577)
    pos = tail.rfind(b'PK\x05\x06')
    if pos < 0 or len(tail)-pos < 22:
        raise ValueError('无法读取技能压缩包。')
    _, disk, first, local, count, size, offset, comment = struct.unpack_from('<4s4H2LH',tail,pos)
    if (disk or first or count!=local or count>ENTRY_LIMIT or size>CENTRAL_LIMIT or
            offset+size+22+comment!=length or len(tail)!=pos+22+comment or
            (pos>=20 and tail[pos-20:pos-16]==b'PK\x06\x07')):
        raise ValueError('压缩包结构不受支持，或条目过多。')
    stream.seek(0)


def _member(info):
    name = info.orig_filename
    # Some ZIP writers use legacy byte names even for Chinese file paths.
    # Only normalize the display name. The ZipInfo object is used for access.
    if not info.flag_bits & 0x800 and not name.isascii():
        raw=name.encode('cp437')
        for codec in ('utf-8','gb18030'):
            try:
                name=raw.decode(codec)
                break
            except UnicodeDecodeError:
                pass
    name=name.replace('\\','/')
    safe = unicodedata.normalize('NFKC',name).replace('\\','/')
    mode = stat.S_IFMT(info.external_attr >> 16)
    if (len(name)>1024 or HIDDEN.search(safe) or ':' in safe or safe.startswith('/') or
            any(part.rstrip(' ')=='..' for part in safe.split('/')) or
            mode not in (0,stat.S_IFREG,stat.S_IFDIR) or info.external_attr & 0x400 or info.flag_bits & 1):
        raise ValueError('压缩包含链接、异常路径或加密条目。')
    return str(PurePosixPath(name))


@contextmanager
def _entries(stream):
    _zip_check(stream)
    with zipfile.ZipFile(stream) as archive:
        entries=archive.infolist()
        if len(entries)>ENTRY_LIMIT:
            raise ValueError('压缩包条目过多。')
        found=set()
        total=0
        safe=[]
        for info in entries:
            name=_member(info)
            if info.is_dir() or stat.S_ISDIR(info.external_attr>>16):
                continue
            total+=info.file_size
            if total>512*MB or info.file_size>max(256*1024,info.compress_size*250):
                raise ValueError('压缩包展开大小或压缩比超出限制。')
            key=unicodedata.normalize('NFC',name).casefold()
            if key in found:
                raise ValueError('压缩包中存在重复路径。')
            found.add(key)
            safe.append((name,info))
        yield archive,safe


def _read_member(archive,info,limit,budget):
    if info.file_size>min(limit,budget[0]) or info.compress_type not in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED):
        raise ValueError('技能文档过大或压缩方式不受支持。')
    budget[0]-=info.file_size
    with archive.open(info) as src:
        data=src.read(info.file_size+1)
    if len(data)!=info.file_size:
        raise ValueError('压缩包中的技能文档不完整。')
    return data


def _docx(stream, budget):
    with _entries(stream) as (archive,rows):
        info=next((entry for name,entry in rows if name=='word/document.xml'),None)
        if not info:
            raise ValueError('DOCX 缺少正文。')
        raw=_read_member(archive,info,TEXT_LIMIT,budget)
    if b'\x00' in raw or re.search(br'<!\s*(?:DOCTYPE|ENTITY)',raw,re.I):
        raise ValueError('不支持含外部声明的文档。')
    parts=[]
    depth=0
    for event,el in ET.iterparse(io.BytesIO(raw),events=('start','end')):
        tag=el.tag.rsplit('}',1)[-1]
        if event=='start':
            depth+=1
            if depth>100 or depth==1 and tag!='document':
                raise ValueError('DOCX 正文结构无效。')
        else:
            if tag=='t':parts.append(el.text or '')
            if tag in ('br','p'):parts.append('\n')
            if tag=='tab':parts.append(' ')
            depth-=1
            el.clear()
    return ''.join(parts)


def _needs_header(filename):
    return filename.suffix.lower() in MARKDOWN and not _named(filename.stem)


def _has_header(raw):
    # Unrelated Markdown is very common in an authorized directory. Read only
    # its first few bytes unless it starts with a possible declaration.
    return raw.startswith((b'\xff\xfe',b'\xfe\xff')) or raw.removeprefix(b'\xef\xbb\xbf').lstrip().startswith(b'---')


def _archive(stream,path,budget):
    results=[]
    with _entries(stream) as (archive,rows):
        for name,entry in rows:
            part=PurePosixPath(name)
            if (any(s.startswith('.') or s.casefold() in SUPPORT or CONTROL.search(s) for s in part.parts[:-1])
                    or not is_candidate(part.name) or part.suffix.lower()=='.zip'):
                continue
            docx=part.suffix.lower()=='.docx'
            if _needs_header(part):
                if entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    continue
                with archive.open(entry) as src:
                    if not _has_header(src.read(128)):continue
            data=_read_member(archive,entry,DOCX_LIMIT if docx else TEXT_LIMIT,budget)
            if not docx and data.startswith(b'PK\x03\x04'):
                continue  # No recursive traversal of archives.
            content=_docx(io.BytesIO(data),budget) if docx else _text(data)
            item=_record(part.name,content,part.parent.name or path.stem,name)
            if item:results.append(item)
    return results


def discover(path: Path, info: os.stat_result) -> list[dict]:
    """Inspect exactly one pre-authorized regular file, without executing its contents."""
    path=Path(path)
    if not is_candidate(path.name):return []
    if path.parent.name.casefold() in SUPPORT:return []
    ext=path.suffix.lower()
    limit=ZIP_LIMIT if ext in ('.zip','.skill') else DOCX_LIMIT if ext=='.docx' else TEXT_LIMIT
    if not stat.S_ISREG(info.st_mode) or info.st_size>limit:
        raise ValueError('请选择符合大小限制的普通技能文件。')
    flags=os.O_RDONLY|getattr(os,'O_BINARY',0)|getattr(os,'O_NOFOLLOW',0)|getattr(os,'O_NONBLOCK',0)
    def verify(current):
        if (not stat.S_ISREG(current.st_mode) or getattr(current,'st_file_attributes',0)&0x400 or
                not os.path.samestat(info,current) or current.st_size!=info.st_size or
                current.st_mtime_ns!=info.st_mtime_ns):
            raise ValueError('文件位置或内容已变化，请重新检索。')
    verify(path.lstat())
    budget=[READ_BUDGET]
    try:
        with os.fdopen(os.open(path,flags),'rb') as source:
            verify(os.fstat(source.fileno()))
            head=source.read(128)
            if _needs_header(path) and not _has_header(head):
                return []
            source.seek(0)
            if ext=='.docx':
                text=_docx(source,budget)
            elif ext=='.zip' or ext=='.skill' and head.startswith((b'PK\x03\x04', b'PK\x05\x06')):
                result=_archive(source,path,budget)
                verify(os.fstat(source.fileno()))
                return result
            else:
                if info.st_size>TEXT_LIMIT:raise ValueError('单份技能正文不能超过 4 MiB。')
                raw=source.read(TEXT_LIMIT+1)
                if len(raw)!=info.st_size:raise ValueError('文件长度已变化，请重新检索。')
                text=_text(raw)
            verify(os.fstat(source.fileno()))
            item=_record(path.name,text,path.parent.name)
            return [item] if item else []
    except (zipfile.BadZipFile,zipfile.LargeZipFile,RuntimeError,NotImplementedError,ET.ParseError,
            EOFError,zlib.error,struct.error,OverflowError,LookupError) as exc:
        raise ValueError('无法读取技能文档或压缩包结构。') from exc

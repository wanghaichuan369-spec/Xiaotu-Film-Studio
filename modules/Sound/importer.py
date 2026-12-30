"""Read explicitly indexed audio for playback and acoustic measurements."""
import ctypes
import json
import math
import os
import re
import shutil
import sqlite3
import stat
import struct
import subprocess
import sys
import time
import uuid
import unicodedata
import wave
from contextlib import closing
from functools import lru_cache
from pathlib import Path

from build_library import record
from probe import midi

HERE = Path(__file__).resolve().parent
WINDOWS = os.name == 'nt'
FIRST_ID = 1_000_000_000
AUDIO = set('wav wave bwf w64 rf64 mp3 mpa mp2 wma asf flac mid midi kar rmi rmid ogg oga ogv opus m4a m4b m4r aac alac ape wv aif aiff aifc caf ac3 eac3 dts amr mpc mka mkv webm mov mp4 m4v avi rm ra mpg mpeg au snd adts tak tta dsf dff 3gp 3g2'.split())
AMBIGUOUS = {'', 'partial'}
SYSTEM_DIRECTORIES = {'.git','.svn','.fseventsd','.spotlight-v100','.trashes','.temporaryitems','$recycle.bin','system volume information'}
SYSTEM_FILES = {'.ds_store','thumbs.db','desktop.ini'}
SCHEMA = """
CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY,root TEXT UNIQUE NOT NULL,name TEXT NOT NULL,last_scan REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS base_hidden(asset_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS assets(id INTEGER PRIMARY KEY,rel TEXT UNIQUE NOT NULL,title TEXT NOT NULL,kind TEXT NOT NULL,category TEXT NOT NULL,subcategory TEXT NOT NULL,confidence TEXT NOT NULL,duration REAL,priority INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS imp_kind ON assets(kind,priority);
CREATE INDEX IF NOT EXISTS imp_cat ON assets(category,subcategory,priority);
CREATE INDEX IF NOT EXISTS imp_priority ON assets(priority);
CREATE TABLE IF NOT EXISTS payloads(id INTEGER PRIMARY KEY,payload TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(terms,columnsize=0,detail=none);
CREATE TABLE IF NOT EXISTS asset_scenes(scene TEXT NOT NULL,asset INTEGER NOT NULL,PRIMARY KEY(scene,asset)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS imp_asset_scene ON asset_scenes(asset);
CREATE TABLE IF NOT EXISTS identities(id INTEGER PRIMARY KEY AUTOINCREMENT,physical TEXT UNIQUE NOT NULL,rel TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS files(asset_id INTEGER PRIMARY KEY,source_id TEXT NOT NULL,subpath TEXT NOT NULL,mtime_ns INTEGER NOT NULL,size INTEGER NOT NULL,physical TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS source_map(source_id TEXT NOT NULL,asset_id INTEGER NOT NULL,subpath TEXT NOT NULL,mtime_ns INTEGER NOT NULL,size INTEGER NOT NULL,PRIMARY KEY(source_id,subpath)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS imp_member ON source_map(asset_id);
CREATE VIEW IF NOT EXISTS source_entries AS SELECT source_id,asset_id,subpath FROM source_map;
CREATE VIEW IF NOT EXISTS builtin_files AS SELECT m.source_id,m.asset_id,m.subpath FROM source_map m WHERE NOT EXISTS(SELECT 1 FROM files f WHERE f.source_id=m.source_id AND f.asset_id=m.asset_id);
"""
def init_db(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=60)) as db:
        # An app window may start while another window holds a long scan transaction.
        # Reading the version in WAL mode keeps the existing committed library usable.
        if db.execute('PRAGMA user_version').fetchone()[0] == 1:
            return
        db.execute('PRAGMA journal_mode=WAL')
        db.executescript(SCHEMA)
        # Reserve the low ID range for rows in the bundled catalogue.
        db.execute("INSERT INTO sqlite_sequence(name,seq) SELECT 'identities',? WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='identities')", (FIRST_ID-1,))
        db.execute('PRAGMA user_version=1')
        db.commit()


@lru_cache(maxsize=1)
def native_probe():
    if sys.platform == 'darwin':
        try:
            native = ctypes.CDLL(str(HERE / 'probe_deep.dylib'))
            native.quiet_audio()
            fn = native.inspect_audio_deep
            fn.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int]
            fn.restype = ctypes.c_char_p
            return fn
        except (AttributeError, OSError):
            pass
    return None


@lru_cache(maxsize=None)
def tool(name):
    filename = name + ('.exe' if os.name == 'nt' else '')
    configured=os.environ.get('STUDIO_'+name.upper())
    if configured: return configured
    for folder in (HERE, Path(os.environ['STUDIO_TOOLS'])):
        if (folder / filename).is_file():
            return str(folder / filename)
    return shutil.which(filename)


def run_program(args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=30,
                          creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


def number(value, convert=float):
    try:
        n = convert(value)
        return n if math.isfinite(n) else None
    except (ValueError, OverflowError, TypeError):
        return None


def external_probe(path):
    ffprobe = tool('ffprobe')
    if ffprobe:
        r = run_program([ffprobe, '-v','error','-protocol_whitelist','file,pipe','-show_format','-show_streams','-of','json',str(path)])
        if r.returncode:
            return dict(status='error', error=r.stderr.decode('utf-8','replace')[-300:])
        data = json.loads(r.stdout)
        fmt = data.get('format') or {}
        streams = data.get('streams') or []
        sound = next((s for s in streams if s.get('codec_type') == 'audio'), None)
        if not sound:
            return dict(status='no_audio')
        tags = {k.lower(): v for block in (fmt,sound) for k,v in (block.get('tags') or {}).items()}
        return dict(status='ok', codec=sound.get('codec_name'), format=fmt.get('format_name',''),
                    sample_rate=number(sound.get('sample_rate'), int), channels=number(sound.get('channels'), int),
                    bits=number(sound.get('bits_per_sample'),int),
                    duration=number(fmt.get('duration')) or number(sound.get('duration')), tags=tags,
                    has_video=any(s.get('codec_type')=='video' and not (s.get('disposition') or {}).get('attached_pic') for s in streams))
    if path.suffix.lower() in ('.wav', '.wave', '.bwf'):
        try:
            with wave.open(str(path),'rb') as w:
                codec = {1:'pcm_u8',2:'pcm_s16le',3:'pcm_s24le',4:'pcm_s32le'}.get(w.getsampwidth(),'PCM')
                return dict(status='ok', format='wav',codec=codec,duration=w.getnframes()/w.getframerate(),
                            sample_rate=w.getframerate(),channels=w.getnchannels(),bits=w.getsampwidth()*8)
        except (wave.Error, EOFError):
            pass
    ffmpeg = tool('ffmpeg')
    if not ffmpeg:
        return dict(status='error', error='此格式需要本机音频解码器')
    r = run_program([ffmpeg,'-hide_banner','-nostdin','-protocol_whitelist','file,pipe','-i',str(path),'-map','0:a:0','-t','0.05','-f','null','-'])
    log = r.stderr.decode('utf-8','replace')
    input_log = log.split('Stream mapping:',1)[0]
    audio = re.search(r'Stream #\d+:\d+[^\n]*?: Audio: ([^ ,\n]+)[^\n]*', input_log)
    if r.returncode or not audio:
        if 'Video:' in input_log and not audio:
            return dict(status='no_audio')
        return dict(status='error', error=log[-300:])
    t = re.search(r'Duration: (\d+):(\d+):([\d.]+)', input_log)
    rate = re.search(r'(\d+) Hz',audio.group())
    chans = re.search(r'\b(mono|stereo|\d+(?:\.\d+)? channels?)\b', audio.group())
    channels = None
    if chans:
        channels = {'mono':1,'stereo':2}.get(chans[1]) or number(chans[1].split()[0], int)
    tags = {m[1].strip().lower():m[2].strip()[:512] for m in re.finditer(r'^\s+(title|artist|album|description|genre)\s*:\s*(.+)$',input_log,re.M|re.I)}
    return dict(status='ok', format=path.suffix[1:], codec=audio[1], duration=int(t[1])*3600+int(t[2])*60+float(t[3]) if t else None,
                sample_rate=int(rate[1]) if rate else None,channels=channels,has_video='Video:' in input_log,tags=tags)


def signature(header):
    return (header.startswith((b'ID3', b'MThd', b'RIFF', b'RF64', b'BW64', b'FORM', b'fLaC', b'OggS', b'caff', b'FLV', b'.snd', b'.RMF', b'MAC ', b'wvpk', b'\x30\x26\xb2\x75', b'\x1a\x45\xdf\xa3')) or header[4:8] == b'ftyp'
            or len(header)>=2 and header[0]==255 and header[1]&224==224)


def probe_file(path, ext, size):
    with path.open('rb') as f:
        head = f.read(128)
        if '.zpa.' in path.name.lower() and head.startswith(b'zpl\x00'):
            return None
        if head.lower().lstrip().startswith((b'<!doctype html',b'<html')) or head.startswith(b'SFPK'):
            return None
        if ext in AMBIGUOUS and not signature(head):
            return None
        offset, forced = 0, None
        if head[:3]==b'ID3' and len(head)>=10:
            offset = 10+sum((head[6+i]&127)<<((3-i)*7) for i in range(4))+(10 if head[5]&16 else 0)
            f.seek(offset)
            inner = f.read(16)
            if inner.startswith(b'RIFF') and inner[8:12]==b'WAVE':
                forced = 'wav'
            elif inner.startswith(b'\x30\x26\xb2\x75'):
                forced = 'asf'
            elif inner.startswith(b'fLaC'):
                forced = 'flac'
            elif inner.startswith(b'OggS'):
                forced = 'ogg'
    try:
        if head.startswith(b'MThd'):
            meta = midi(path)
            if meta is None:
                raise ValueError('MIDI 文件头不完整')
        elif head[:4]==b'RIFF' and head[8:12]==b'RMID' and tool('midi_render'):
            r = run_program([tool('midi_render'),'--info',str(path)])
            if r.returncode or number(r.stdout) is None:
                raise ValueError('无法读取 MIDI 音序')
            meta = dict(status='midi',format='midi',codec='MIDI',duration=number(r.stdout),wave_mode='sequence')
        elif native_probe():
            raw = native_probe()(os.fsencode(path),forced.encode() if forced else None,offset if forced else 0)
            meta = json.loads(raw.decode('utf-8','replace'),strict=False)
            if forced and meta.get('status')=='ok':
                meta.update(audio_offset=offset,demux_input=forced)
        else:
            meta = external_probe(path)
    except (ValueError, TypeError, IndexError, EOFError, struct.error, ArithmeticError, subprocess.TimeoutExpired) as err:
        meta = dict(status='error',error=str(err)[:300])
    if meta.get('status')=='no_audio':
        return None
    meta.update(ext=ext,size=size)
    if ext=='partial':
        meta['partial_source']=True
    return meta



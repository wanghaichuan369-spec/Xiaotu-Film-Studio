"""Turn audited media records into a searchable, read-only distribution catalogue."""
from pathlib import Path
from collections import Counter
import argparse,contextlib,csv,io,json,math,os,re,sqlite3,sys,time,zipfile
from search_terms import tokens
from sound_names import NAMES
from classify import classify
from acoustic_use import shape
from recognition_use import candidate_fields
W=Path(__file__).resolve().parent
def compact(obj):return json.dumps(obj,ensure_ascii=False,separators=(',',':'),allow_nan=False)
def facts(value):
    return value if isinstance(value,(int,float)) and math.isfinite(value) else None
def source_label(rel,m):
    fmt=m.get('ext','').upper()
    if fmt in ('','PARTIAL'):fmt=m.get('format','').upper()
    return fmt
def record(rel,meta,hint):
    embedded=meta.get('embeddedSource')
    c=classify(rel,{**meta,**(meta.get('tags') or {})})
    src=meta.get('tags') or {};audiohit=''
    evidence=c['evidence']
    orig=src.get('title')
    if orig and isinstance(orig,str) and orig.strip() and len(orig)<180 and re.search(r'^(?:KPM_|[0-9._ -]+$)',Path(rel).stem,re.I) and re.search(r'[a-zA-Z㐀-鿿]{2,}',orig):
        c['title']=orig.strip()+' · '+Path(rel).stem
    if hint:
        code,score=hint
        if code in NAMES and score>=0.82 and code!='silence':
            audiohit=NAMES[code];uncertain=c['confidence']=='低'
            if uncertain and score>=0.90 and c['kind']=='待辨识':
                candidate=classify('试听候选/'+audiohit+'.wav',{})
                if code!='music' and candidate['confidence']!='低' and candidate['kind']!='待辨识':
                    for field in ['kind','category','subcategory','scenes','use','method']:c[field]=candidate[field]
                else:
                    fields=['kind','category','subcategory','scenes','use','method']
                    c.update(zip(fields,candidate_fields(code)))
                c['detail']=audiohit+'（试听候选）'
                c['title']=audiohit+'（候选） · '+Path(rel).stem
                c['tags']=['建议试听确认']
                c['confidence']='中'
            c['tags']=list(dict.fromkeys([*c['tags'],'片段候选·'+audiohit]))
            evidence+=' 系统分析最多约4.5秒的声音片段，候选为“'+audiohit+'”，请试听确认。'
    measurement=shape(meta)
    if measurement:
        sub,tag,scene,finding,guide=measurement
        c['tags']=list(dict.fromkeys([*c['tags'],tag]))
        if c['kind']=='待辨识':
            c['subcategory']=sub;c['detail']=tag+' · 声源待听'
            c['scenes']=list(dict.fromkeys([scene,*c['scenes']]))
            c['use']='可先在“'+scene+'”镜头中试配。'+finding
            c['method']=guide
            evidence+=' 剪辑建议取自实测波形；具体声源待确认。'
        elif c['confidence']=='低' or (sub in ('短促落点候选','带前导的起音') and c['kind'] in ('音效','人声')):
            c['method']+=' '+finding
    if meta.get('partial_source'):
        evidence+=' 原文件名有 partial 标记，建议使用前检查结尾是否完整。'
    if meta.get('status')=='error':
        evidence+=' 文件探测异常，声音内容待核查。'
    obj={k:c[k] for k in ('detail','tags','scenes','use','method')}
    obj.update(unprobed=bool(meta.get("unprobed")),evidence=evidence,status=meta.get('status'),playable=meta.get('status') in ('ok','midi'),format=source_label(rel,meta),codec=meta.get('codec'),channels=meta.get('channels'),sampleRate=meta.get('sample_rate'),bits=meta.get('bits'),bytes=meta.get('size'),hasVideo=bool(meta.get('has_video')),waveform=meta.get('waveform') or [],waveMode=meta.get('wave_mode'),waveSeconds=meta.get('wave_seconds'),peakDbfs=facts(meta.get('peak_dbfs')),rmsDbfs=facts(meta.get('rms_dbfs')),audioOffset=meta.get('audio_offset'),demuxInput=meta.get('demux_input'),artist=src.get('artist'),album=src.get('album'),originalTitle=src.get('title'),embeddedSource=embedded,technicalError=meta.get('error') if meta.get('status')=='error' else None)
    dest=(rel,c['title'],c['kind'],c['category'],c['subcategory'],c['confidence'],facts(meta.get('duration')),compact(obj))
    parts=(*rel.split('/'),c['title'],c['kind'],c['category'],c['subcategory'],obj['detail'],*obj['tags'],*obj['scenes'],obj['use'],*(str(src.get(k) or '')[:300] for k in ['title','artist','album','description']))
    terms=' '.join(dict.fromkeys(t for p in parts for t in tokens(str(p)).split()))
    return dest,terms,obj['scenes']
SCHEMA="""
PRAGMA journal_mode=DELETE;
PRAGMA synchronous=OFF;
PRAGMA temp_store=MEMORY;
PRAGMA cache_size=-120000;
CREATE TABLE IF NOT EXISTS assets(id INTEGER PRIMARY KEY,rel TEXT UNIQUE NOT NULL,title TEXT NOT NULL,kind TEXT NOT NULL,category TEXT NOT NULL,subcategory TEXT NOT NULL,confidence TEXT NOT NULL,duration REAL,priority INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS payloads(id INTEGER PRIMARY KEY,payload TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(terms,content='',columnsize=0,detail=none);
CREATE TABLE IF NOT EXISTS asset_scenes(scene TEXT NOT NULL,asset INTEGER NOT NULL,PRIMARY KEY(scene,asset)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS info(key TEXT PRIMARY KEY,value TEXT NOT NULL) WITHOUT ROWID;
"""
IDX="""

CREATE INDEX IF NOT EXISTS library_type ON assets(kind,priority);
CREATE INDEX IF NOT EXISTS library_cat ON assets(category,priority);
CREATE INDEX IF NOT EXISTS library_subcat ON assets(category,subcategory,priority);
CREATE INDEX IF NOT EXISTS library_conf ON assets(confidence,priority);
CREATE INDEX IF NOT EXISTS library_priority ON assets(priority);
CREATE INDEX IF NOT EXISTS library_title ON assets(title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS library_time ON assets(duration,id);
CREATE INDEX IF NOT EXISTS library_time_asc ON assets((duration IS NULL),duration,id);
"""

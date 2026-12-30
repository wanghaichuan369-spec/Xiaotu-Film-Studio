"""Derive the sound catalog from the studio's explicit grants, never from typed paths."""
import hashlib
import json
import os
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path

from build_library import record
from studio_index import records, permitted
from importer import probe_file


class Busy(Exception):
    pass


def save_sound(db, asset_id, key, source, sub, mtime, size, meta):
    row, terms, scenes = record(sub, meta, None)
    priority = {'高':1, '中':10001, '低':30001}.get(row[5],30001) + asset_id % 997
    db.execute('INSERT OR REPLACE INTO assets VALUES(?,?,?,?,?,?,?,?,?)',(asset_id,key,*row[1:-1],priority))
    db.execute('INSERT OR REPLACE INTO payloads VALUES(?,?)',(asset_id,row[-1]))
    db.execute('INSERT OR REPLACE INTO words(rowid,terms) VALUES(?,?)',(asset_id,terms))
    db.execute('DELETE FROM asset_scenes WHERE asset=?',(asset_id,))
    db.executemany('INSERT OR IGNORE INTO asset_scenes VALUES(?,?)',((scene,asset_id) for scene in scenes))
    db.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?,?)',(asset_id,source,sub,mtime,size,key))
    db.execute('INSERT OR REPLACE INTO source_map VALUES(?,?,?,?,?)',(source,asset_id,sub,mtime,size))


class ImportJobs:
    def __init__(self, path, invalidate):
        self.path = path
        self.invalidate = invalidate
        self.cancelled = threading.Event()
        self.lock = threading.Lock()
        self.current = dict(running=False,phase='idle',revision=0,total=0,processed=0)
        self.start()

    def status(self):
        with self.lock:
            return dict(self.current)

    def cancel(self):
        self.cancelled.set()
        return self.status()

    def start(self):
        with self.lock:
            if self.current['running']:
                raise Busy('正在更新音效索引。')
            self.cancelled.clear()
            self.current.update(running=True,phase='indexing',message='',processed=0,total=0)
        try:
            rows=records('audio')
            with closing(sqlite3.connect(self.path,timeout=30)) as db, db:
                db.execute('PRAGMA secure_delete=ON')
                db.execute('CREATE TEMP TABLE keep(id TEXT PRIMARY KEY, root TEXT, sub TEXT, stamp INTEGER, bytes INTEGER)')
                def values():
                    for r in rows:
                        rel = Path(r['path']).relative_to(r['root']).as_posix()
                        yield r['id'],r['root'],rel,round(r['mtime']*1e9),r['size']
                db.executemany('INSERT INTO keep VALUES(?,?,?,?,?)',values())
                db.execute('CREATE TEMP TABLE removed AS SELECT asset_id FROM files f LEFT JOIN keep k ON f.physical=k.id LEFT JOIN sources s ON f.source_id=s.id WHERE k.id IS NULL OR k.stamp!=f.mtime_ns OR k.bytes!=f.size OR k.root!=s.root')
                for table,key in [('words','rowid'),('asset_scenes','asset'),('payloads','id'),('assets','id'),('source_map','asset_id'),('files','asset_id')]:
                    db.execute(f'DELETE FROM {table} WHERE {key} IN (SELECT asset_id FROM removed)')
                db.execute('DELETE FROM sources WHERE root NOT IN (SELECT DISTINCT root FROM keep)')
                for root, in db.execute('SELECT DISTINCT root FROM keep'):
                    source=hashlib.sha256(os.fsencode(root)).hexdigest()[:24]
                    db.execute('INSERT OR REPLACE INTO sources VALUES(?,?,?,?)',(source,root,Path(root).name,time.time()))
                fresh=db.execute('SELECT k.id,s.id,k.root,k.sub,k.stamp,k.bytes FROM keep k JOIN sources s ON k.root=s.root LEFT JOIN files f ON k.id=f.physical WHERE f.asset_id IS NULL').fetchall()
            self.invalidate()
            self.current.update(total=len(fresh),unchanged=len(rows)-len(fresh))
        except Exception:
            self.current.update(running=False,phase='failed',message='读取授权目录失败，请回到「本地素材」刷新。')
            raise
        if len(fresh)>35:
            threading.Thread(target=self._run,args=(fresh,),daemon=True).start()
        else:
            self._run(fresh)
        return self.status()

    def _run(self, rows):
        try:
            with closing(sqlite3.connect(self.path,timeout=30)) as db:
                for start in range(0,len(rows),150):
                    batch=[]
                    for key,source,root,sub,mtime,size in rows[start:start+150]:
                        if self.cancelled.is_set():
                            self.current.update(phase='cancelled',message='已停止归类。下次打开音效时继续读取授权索引。')
                            return
                        path = Path(root)/sub
                        ext=path.suffix.lower()[1:]
                        meta=dict(status='ok',ext=ext,size=size,unprobed=True)
                        if len(rows)<=35 and permitted(path):
                            try: meta=probe_file(path,ext,size) or meta
                            except OSError: continue
                        batch.append((key,source,sub,mtime,size,meta))
                    with db:
                        for key,source,sub,mtime,size,meta in batch:
                            db.execute('INSERT OR IGNORE INTO identities(physical,rel) VALUES(?,?)',(key,key))
                            asset_id=db.execute('SELECT id FROM identities WHERE physical=?',(key,)).fetchone()[0]
                            save_sound(db,asset_id,key,source,sub,mtime,size,meta)
                        db.execute('UPDATE sources SET last_scan=?',(time.time(),))
                    self.current.update(processed=start+len(batch),revision=time.time_ns()//1_000_000)
                    self.invalidate()
            self.current.update(phase='done' if rows else 'idle',added=len(rows),message='')
        except (OSError, sqlite3.Error, ValueError, TypeError) as error:
            self.current.update(phase='failed',message='音效归类未完成。'+str(error)[:150])
        finally:
            self.current.update(running=False,revision=time.time_ns()//1_000_000)
            self.invalidate()

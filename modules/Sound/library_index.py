"""Read the bundled catalogue together with locally imported recordings."""
import gzip
import json
import math
import threading
from collections import Counter
from pathlib import Path
from search_terms import query_expr

BASE = 'original'
HIGH_ID = 1_000_000_000
HIDDEN = 'SELECT asset_id FROM extra.base_hidden UNION ALL SELECT id FROM extra.assets WHERE id<1000000000'
ORDER_INDEX = {
    'recommended':'library_priority','name':'library_title','durationAsc':'library_time_asc','durationDesc':'library_time',
}
FILTER_KEYS=('favorite','kind','category','subcategory','q','scene','durationMin','durationMax','confidence')
SORT = {
    'name': ('a.title', 'key COLLATE NOCASE,id'),
    'path': ('a.rel', 'key,id'),
    'durationAsc': ('a.duration','missing,key,id'),
    'durationDesc': ('a.duration','key DESC,id'),
    'recommended': ('a.priority','key,id'),
}
def validated_folder(folder):
    if not folder:return ''
    if any(segment in ('','.','..') for segment in folder.split('/')):
        raise ValueError('无效的目录路径')
    return folder
def bounds(folder):
    return (folder+'/',folder+'0')

def tree_counts(rels):
    counts=Counter()
    # Count each direct parent first. Propagate once per distinct folder.
    for rel in rels:
        counts[rel.rpartition('/')[0]]+=1
    return propagate(counts)
def propagate(direct):
    sums=Counter()
    for folder,count in direct.items():
        while True:
            sums[folder]+=count
            if not folder:break
            folder=folder.rpartition('/')[0]
    return sums

class LibraryIndex:
    def __init__(self,base_stats,base_root,resources):
        self.base_stats=base_stats
        self.root=Path(base_root)
        self.resources=Path(resources)
        self.lock=threading.RLock()
        self.cache={}
    def invalidate(self):
        with self.lock:self.cache.clear()
    def cached(self,con,key,fn):
        # The transaction snapshot may predate the latest committed scan.
        revision=con.execute('SELECT MAX(last_scan) FROM extra.sources').fetchone()[0]
        key=(revision,*key)
        with self.lock:
            if key not in self.cache:self.cache[key]=fn()
            return self.cache[key]
    def root_for(self,con,source_id):
        if source_id==BASE:return self.root
        row=con.execute('SELECT root FROM extra.sources WHERE id=?',(source_id,)).fetchone()
        if row is None:raise LookupError('此素材来源尚未导入')
        return Path(row[0])
    def _paths(self,con,src):
        if src==BASE:
            # Base tree is built once when packaging. Keep a fallback for small
            # test catalogues and packages created before the tree was added.
            packaged=self.resources/'builtin-folders.json.gz'
            cut=None
            if packaged.is_file():
                with gzip.open(packaged,'rt',encoding='utf-8') as f:cut=Counter(json.load(f))
            if cut is None or cut['']!=self.base_stats['total']:
                cut=tree_counts(x[0] for x in con.execute('SELECT rel FROM main.assets'))
            gone=tree_counts(x[0] for x in con.execute('SELECT rel FROM main.assets WHERE id IN (SELECT asset_id FROM extra.base_hidden)'))
            added=tree_counts(x[0] for x in con.execute('SELECT subpath FROM extra.source_entries WHERE source_id=? AND asset_id IN (SELECT id FROM extra.assets WHERE id>=?)',(BASE,HIGH_ID)))
            cut.subtract(gone);cut.update(added)
            return cut
        return tree_counts(r[0] for r in con.execute('SELECT subpath FROM extra.source_entries WHERE source_id=?',(src,)))
    def folders(self,con,source_id,folder):
        if not source_id:raise ValueError('请选择素材来源')
        self.root_for(con,source_id)
        folder=validated_folder(folder)
        totals=self.folder_totals(con,source_id)
        children=[]
        for path,n in totals.items():
            parent,_,name=path.rpartition('/')
            if n>0 and path and parent==folder:children.append(dict(name=name,path=path,count=n))
        children.sort(key=lambda f:f['name'].casefold())
        return dict(folders=children,sourceId=source_id,folder=folder,count=totals.get(folder,0))
    def folder_totals(self,con,source):
        return self.cached(con,('folders',source),lambda:self._paths(con,source))
    def sources(self,con):
        extra_counts=self.cached(con,('counts',),lambda:dict(con.execute("SELECT source_id,COUNT(*) FROM extra.source_entries WHERE source_id<>? GROUP BY source_id",(BASE,))))
        listing=[]
        for r in con.execute("SELECT id,name,root FROM extra.sources WHERE id<>? ORDER BY name,id",(BASE,)):
            listing.append(dict(id=r['id'],name=r['name'],path=r['root'],online=bool(extra_counts.get(r['id'])),builtIn=False,count=extra_counts.get(r['id'],0)))
        return dict(sources=listing)
    def _count_original(self,con):
        return self.base_stats['total']-con.execute('SELECT COUNT(*) FROM extra.base_hidden').fetchone()[0]+con.execute('SELECT COUNT(*) FROM extra.source_entries WHERE source_id=? AND asset_id IN (SELECT id FROM extra.assets WHERE id>=?)',(BASE,HIGH_ID)).fetchone()[0]
    def _facets(self,con,source_id):
        kinds=Counter();subs=Counter();scenes=Counter()
        include_base=not source_id or source_id==BASE
        if include_base:
            kinds.update({v['name']:v['count'] for v in self.base_stats['kinds']})
            scenes.update({v['name']:v['count'] for v in self.base_stats['scenes']})
            for c in self.base_stats['tree']:subs.update({(c['name'],v['name']):v['count'] for v in c['children']})
        def collect(schema,ids,args,sign):
            where=f' WHERE id IN ({ids})' if ids else ''
            for kind,cat,sub,n in con.execute(f'SELECT kind,category,subcategory,count(*) FROM {schema}.assets'+where+' GROUP BY 1,2,3',args):
                kinds[kind]+=sign*n;subs[cat,sub]+=sign*n
            where=f' WHERE asset IN ({ids})' if ids else ''
            for scene,n in con.execute(f'SELECT scene,count(*) FROM {schema}.asset_scenes'+where+' GROUP BY scene',args):
                scenes[scene]+=sign*n
        if include_base:collect('main',HIDDEN,(),-1)
        membership='SELECT asset_id FROM extra.source_entries WHERE source_id=?'
        if source_id and source_id!=BASE:
            collect('main',membership+' EXCEPT '+ 'SELECT id FROM extra.assets EXCEPT SELECT asset_id FROM extra.base_hidden',(source_id,),1)
        if con.execute('SELECT EXISTS(SELECT 1 FROM extra.assets)').fetchone()[0]:
            collect('extra',membership if source_id else '',(source_id,) if source_id else (),1)
        def facet(counter):
            return [dict(name=k,count=v) for k,v in sorted(counter.items(),key=lambda x:(-x[1],x[0])) if v>0]
        groups={}
        for (c,s),n in subs.items():
            if n>0:groups.setdefault(c,{})[s]=n
        tree=facet({c:sum(ds.values()) for c,ds in groups.items()})
        for c in tree:c['children']=facet(groups[c['name']])
        return dict(total=sum(kinds.values()),tree=tree,kinds=facet(kinds),scenes=facet(scenes))
    def stats(self,con,source_id=''):
        if source_id:self.root_for(con,source_id)
        return self.cached(con,('stats',source_id),lambda:self._facets(con,source_id))
    def _visible_parts(self,con,q):
        source_id=q.get('source','');folder=validated_folder(q.get('folder',''))
        if folder and not source_id:raise ValueError('请先选择来源再选择子目录')
        if source_id:self.root_for(con,source_id)
        extra=con.execute('SELECT EXISTS(SELECT 1 FROM extra.assets)').fetchone()[0]
        shadow=con.execute(f'SELECT EXISTS({HIDDEN})').fetchone()[0]
        expr=query_expr(q.get('q','')[:180])
        for schema in ('main','extra'):
            if schema=='extra' and not extra:continue
            conditions=[];args=[]
            def cond(clause,*values):
                conditions.append(clause);args.extend(values)
            if schema=='main' and shadow:cond(f'a.id NOT IN ({HIDDEN})')
            if source_id==BASE and schema=='main':
                if folder:cond('a.rel>=? AND a.rel<?',*bounds(folder))
            elif source_id:
                if source_id==BASE:
                    # Base membership can span the whole disk while the overlay has only a few rows.
                    check='EXISTS (SELECT 1 FROM extra.source_entries m WHERE m.asset_id=a.id AND m.source_id=?'
                    if folder:cond(check+' AND m.subpath>=? AND m.subpath<?)',source_id,*bounds(folder))
                    else:cond(check+')',source_id)
                else:
                    membership='SELECT asset_id FROM extra.source_entries WHERE source_id=?'
                    if schema=='main':membership+=' AND asset_id<1000000000'
                    if folder:cond('a.id IN ('+membership+' AND subpath>=? AND subpath<?)',source_id,*bounds(folder))
                    else:cond('a.id IN ('+membership+')',source_id)
            if expr:
                needle=q['q'].strip().replace('!', '!!').replace('%','!%').replace('_','!_')
                cond(f"a.id IN (SELECT rowid FROM {schema}.words WHERE words MATCH ? UNION SELECT t.id FROM userdb.picks p JOIN {schema}.assets t ON t.rel=p.rel WHERE (p.note||' '||p.custom_use||' '||p.custom_method||' '||p.custom_tags) LIKE ? ESCAPE '!')",expr,'%'+needle+'%')
            elif q.get('q','').strip():cond('0')
            for col in ('kind','category','subcategory','confidence'):
                if q.get(col):cond('a.'+col+'=?',q[col])
            if q.get('scene'):cond(f'a.id IN (SELECT asset FROM {schema}.asset_scenes WHERE scene=?)',q['scene'])
            for k,op in [('durationMin','>='),('durationMax','<=')]:
                if q.get(k):
                    value=float(q[k])
                    if math.isfinite(value):cond('a.duration'+op+'?',value)
            source=f'{schema}.assets a'
            if q.get('favorite')=='1':source+=' JOIN userdb.picks saved ON saved.rel=a.rel AND saved.favorite=1'
            yield schema,' FROM '+source+(' WHERE '+' AND '.join(conditions) if conditions else ''),args
    def rows(self,con,ids,schema):
        if not ids:return []
        # Only the displayed page needs the longer JSON and personal annotations.
        extra=schema=='extra'
        src="f.source_id AS source_id,f.subpath AS subpath,s.root AS root_path" if extra else "'original' AS source_id,a.rel AS subpath,NULL AS root_path"
        join=' LEFT JOIN extra.files f ON f.asset_id=a.id LEFT JOIN extra.sources s ON s.id=f.source_id' if extra else ''
        return con.execute(f'SELECT a.*,x.payload,{src},p.favorite,p.note,p.custom_use,p.custom_method,p.custom_tags FROM {schema}.assets a JOIN {schema}.payloads x ON a.id=x.id'+join+' LEFT JOIN userdb.picks p ON p.rel=a.rel WHERE a.id IN ('+','.join('?' for _ in ids)+')',ids).fetchall()
    def one(self,con,i):
        for schema in ('extra','main'):
            if schema=='main' and con.execute('SELECT 1 FROM extra.base_hidden WHERE asset_id=?',(i,)).fetchone():break
            rows=self.rows(con,[i],schema)
            if rows:return rows[0]
        raise LookupError('未找到这条素材')
    def page(self,con,q):
        source_id=q.get('source','')
        branches=list(self._visible_parts(con,q))
        total=0
        plain=not any(q.get(k) for k in FILTER_KEYS)
        if plain and q.get('folder'):
            total=self.folder_totals(con,source_id).get(q['folder'],0)
        elif plain:
            total=self.stats(con,source_id)['total']
        else:
            total=sum(con.execute('SELECT count(*)'+tail,args).fetchone()[0] for _,tail,args in branches)
        size=max(1,min(120,int(q.get('pageSize') or 60)))
        page=min(max(1,(total+size-1)//size),max(1,int(q.get('page') or 1)))
        key,order=SORT.get(q.get('sort'),SORT['recommended'])
        sql=[];values=[]
        wide_folder=plain and source_id==BASE and q.get('folder') and total>self.base_stats['total']*0.15
        for schema,tail,args in branches:
            if schema=='main' and wide_folder:
                order_index=ORDER_INDEX.get(q.get('sort') or 'recommended')
                names=self.cached(con,('indexes',),lambda:{r[1] for r in con.execute("PRAGMA main.index_list('assets')")})
                if order_index in names:
                    tail=tail.replace(' FROM main.assets a ',f' FROM main.assets a INDEXED BY {order_index} ',1)
            sql.append(f"SELECT a.id AS id,{key} AS key,a.duration IS NULL AS missing,'{schema}' AS dbname"+tail)
            values.extend(args)
        result=con.execute(' UNION ALL '.join(sql)+' ORDER BY '+order+' LIMIT ? OFFSET ?',values+[size,(page-1)*size]).fetchall()
        indexed={}
        for schema,_,_ in branches:
            ids=[r['id'] for r in result if r['dbname']==schema]
            indexed.update({r['id']:r for r in self.rows(con,ids,schema)})
        return [indexed[r['id']] for r in result if r['id'] in indexed],total,page,size

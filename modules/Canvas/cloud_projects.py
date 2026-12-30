"""Read LibTV project listings, graph snapshots and explicitly selected node assets via its CLI."""
import json
import math
import re
import tempfile
import threading
import time
import uuid
from pathlib import Path
from store import Fault

ID=re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,149}\Z')
RESERVED={'project','node','list','ls','create','update','use','unuse','delete','help','__projectUuid'}
PROJECT_URL='https://www.liblib.tv/canvas?projectId='
PAGE_SIZE=20
TYPES={'text','script','image','video','audio'}
PRESENTATION_LIMIT='本地草稿保留选中节点的可读取内容、布局及相互连线。云端生成历史、批注与未选节点不随工程导入。'


def identifier(v):
    if not isinstance(v,str) or not ID.fullmatch(v) or v in RESERVED:raise Fault('云端记录编号无效。')
    return v


def numeric(v):
    return type(v) in (int,float) and math.isfinite(v) and abs(v)<1e8


def rows_from_listing(raw):
    if isinstance(raw,list):return raw
    for key in ('list','projects','projectList','items','records','data'):
        if isinstance(raw,dict) and isinstance(raw.get(key),list):return raw[key]
        if key=='data' and isinstance(raw,dict) and isinstance(raw.get(key),dict):
            return rows_from_listing(raw[key])
    raise Fault('官方 CLI 返回了未识别的项目列表格式，请在官方画布查看。',502)


def text_value(content):
    if isinstance(content,str):return content
    if isinstance(content,list):
        return '\n'.join(text_value(v) if isinstance(v,str) else str(v.get('text') or v.get('content') or '') for v in content if isinstance(v,(str,dict)))
    return ''


def usable_parameter(key,value):
    if not isinstance(key,str) or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_.]{0,63}',key):return False
    if any(t in key.lower() for t in ('token','url','resource','secret','auth','password','credential','signature','header','cookie','constructor','prototype')):return False
    if key in ('model','prompt'):return False
    if value is None or type(value) in (bool,int,float):return True
    return isinstance(value,str) and len(value)<=250 and not value.startswith(('https:','http:','data:','file:'))


class ProjectReader:
    def __init__(self,store,cloud):
        self.store=store
        self.cloud=cloud
        self.import_lock=threading.Lock()

    def call(self,argv,timeout=30):
        if not self.cloud:raise Fault('未安装官方 CLI 服务。',503)
        # Cloud.call uses DEVNULL as stdin. A node read receives no modification
        # flags or piped edges. All argv here are list, read or download commands.
        return self.cloud.call(argv,timeout=timeout)

    def projects(self,p):
        page=p.get('page',1)
        if type(page)is not int or not 1<=page<=10000:raise Fault('页码无效。')
        cmd=['project','list','--page',str(page),'--page-size',str(PAGE_SIZE)]
        q=p.get('q','')
        if not isinstance(q,str) or len(q)>120:raise Fault('搜索文字无效。')
        if q:cmd+=['--name='+q]
        raw=self.call(cmd)
        items=rows_from_listing(raw)
        if len(items)>500:raise Fault('官方列表超过页大小，请缩小搜索范围。',502)
        projects=[]
        for item in items:
            if not isinstance(item,dict):continue
            rec=item.get('projectMeta') if isinstance(item.get('projectMeta'),dict) else item
            key=rec.get('uuid') or rec.get('projectUuid') or rec.get('projectId')
            try:key=identifier(key)
            except Fault:continue
            projects.append({'id':key,'name':str(rec.get('name') or rec.get('projectName') or key)[:250],'url':PROJECT_URL+key})
        if items and not projects:raise Fault('官方列表缺少可识别的工程 UUID，请在官方画布打开。',502)
        total=raw.get('total') if isinstance(raw,dict) else None
        return {'projects':projects,'page':page,'hasMore':page*PAGE_SIZE<total if type(total)is int else len(items)==PAGE_SIZE}

    def snapshot(self,key):
        summary=self.call(['project',key])
        if isinstance(summary,dict) and summary.get('projectUuid')==key and isinstance(summary.get('nodes'),list):
            if len(summary['nodes'])>10000 or len(summary.get('edges') or [])>30000:raise Fault('此项目过大，请在官方画布打开。')
            return summary
        raise Fault('官方 CLI 未返回该项目的节点布局。',502)

    def nodes(self,p):
        project=identifier(p.get('projectId'))
        listing=self.call(['node','list','-p',project])
        if not isinstance(listing,dict) or listing.get('projectUuid')!=project or not isinstance(listing.get('nodes'),list):raise Fault('官方 CLI 未返回节点列表。',502)
        if len(listing['nodes'])>10000:raise Fault('此项目超过一万个节点，请在官方画布打开。')
        nodes=[]
        for n in listing['nodes']:
            if isinstance(n,dict) and isinstance(n.get('id'),str) and ID.fullmatch(n['id']) and n['id'] not in RESERVED:
                nodes.append(dict(id=n['id'],name=str(n.get('name') or n['id'])[:250],type=str(n.get('type') or 'file')[:50]))
        return {'nodes':nodes,'edgeCount':None,'notice':PRESENTATION_LIMIT}

    def import_nodes(self,p):
        project=identifier(p.get('projectId'))
        ids=p.get('nodeIds')
        if not isinstance(ids,list) or not 1<=len(ids)<=100:raise Fault('请选择 1 至 100 个云端节点。')
        ids=list(dict.fromkeys(identifier(i) for i in ids))
        media=p.get('includeMedia',False)
        if type(media)is not bool:raise Fault('请选择是否下载素材。')
        if not self.import_lock.acquire(blocking=False):raise Fault('另一个云工程正在导入。',409)
        try:return self._read_selected(project,ids,media,p)
        finally:self.import_lock.release()

    def _read_selected(self,project,ids,media,p):
        warnings=[]
        try:snapshot=self.snapshot(project)
        except ValueError as e:
            listing=self.nodes({'projectId':project})
            snapshot={'nodes':listing['nodes'],'edges':[]}
            warnings.append('当前 CLI 未提供完整布局和连线，将使用本地排列。')
        by_id={n['id']:n for n in snapshot['nodes'] if isinstance(n,dict) and isinstance(n.get('id'),str)}
        if not set(ids)<=set(by_id):raise Fault('选中的云节点已不存在，请刷新列表。',409)
        nodes=[];recorded=set();groups=[];group_ids=set();asset_count=0;size=0
        deadline=time.monotonic()+600
        def point(key,i):
            x,y=0,0;seen=set()
            while key:
                if key in seen or key not in by_id:return {'x':(i%5)*310,'y':(i//5)*220}
                n=by_id[key];seen.add(key);pos=n.get('position') or {}
                if not isinstance(pos,dict) or not numeric(pos.get('x')) or not numeric(pos.get('y')):
                    return {'x':(i%5)*310,'y':(i//5)*220}
                x+=pos['x'];y+=pos['y'];key=n.get('parentId')
            return {'x':x,'y':y}
        for index,key in enumerate(ids):
            if time.monotonic()>=deadline:raise Fault('云工程读取超过十分钟，请减少每批节点数。',408)
            summary=by_id[key];label=str(summary.get('name') or key)[:250]
            exact=self.call(['node',key,'-p',project],timeout=min(30,max(1,deadline-time.monotonic())))
            if not isinstance(exact,dict) or exact.get('nodeKey')!=key or not isinstance(exact.get('data'),dict):
                raise Fault('节点「'+label+'」的当前结构无法读取，未建立工程。',502)
            data=exact['data'];kind=exact.get('nodeType') or data.get('type') or summary.get('type')
            if kind=='group' or (isinstance(data.get('childNodeIds'),list) and kind not in TYPES):
                group_ids.add(key)
                groups.append(dict(id=key,name=label,nodeIds=[i for i in (data.get('childNodeIds') or []) if isinstance(i,str) and i in ids]))
                continue
            dest=kind if kind in TYPES else 'file'
            if kind not in TYPES:warnings.append('「'+label+'」的云节点类型不支持本地编辑，保留节点名称。')
            params=data.get('params') if isinstance(data.get('params'),dict) else {}
            settings=params.get('settings') if isinstance(params.get('settings'),dict) else {}
            scalar={k:v for k,v in params.items() if usable_parameter(k,v)}
            for k,v in settings.items():
                if usable_parameter(k,v):scalar['settings.'+k]=v
            node=dict(id=key,type=dest,title=label,**point(key,index),text=text_value(data.get('content')),
                      prompt=str(params.get('prompt') or '')[:100000],model=str(params.get('model') or '')[:150],params=scalar,
                      remoteOrigin={'projectId':project,'nodeId':key})
            if isinstance(data.get('rows'),list) and kind=='script':node['rows']=data['rows']
            for k in ('width','height'):
                if numeric(summary.get(k)) and summary[k]>0:node[k]=summary[k]
            recorded.add(key);nodes.append(node)
            if media and dest in ('image','video','audio'):
                try:
                    with tempfile.TemporaryDirectory(dir=self.store.scratch) as tmp:
                        self.call(['download','-n',key,'-p',project,'-o',tmp],timeout=min(180,max(1,deadline-time.monotonic())))
                        # Never trust CLI-returned absolute paths. Inspect only the dedicated destination.
                        direct=[f for f in Path(tmp).rglob('*') if f.is_file() and not f.is_symlink()]
                        if not direct:raise Fault('没有可下载的资源。')
                        if len(direct)>100 or sum(f.stat().st_size for f in direct)>4*1024**3:raise Fault('下载节点超过 4 GiB 或 100 个文件。')
                        outputs=self.cloud.collect_files(Path(tmp))
                        if not outputs:raise Fault('下载结果不含可导入的媒体文件。')
                        for a in outputs:
                            size+=a['size']
                        if size>8*1024**3:raise Fault('本批下载超过 8 GiB，请减少节点数量。',413)
                    node.update(assetId=outputs[0]['id'],asset=outputs[0])
                    asset_count+=len(outputs)
                    for j,a in enumerate(outputs[1:],1):
                        attached=dict(id=uuid.uuid4().hex,type=a['type'].split('/')[0],title=a['name'],
                                      x=node['x']+j*45,y=node['y']+j*220,text='',assetId=a['id'],asset=a)
                        nodes.append(attached)
                except (ValueError,OSError) as exc:
                    if getattr(exc,'status',0)==413:raise
                    warnings.append('「'+label+'」的媒体未能下载，已保留节点。 '+str(exc)[:160])
        if not nodes:raise Fault('请至少选择一个有内容的节点。选择分组时也需要选中其子节点。')
        groups=[dict(g,nodeIds=[i for i in g['nodeIds'] if i in recorded]) for g in groups]
        groups=[g for g in groups if g['nodeIds']]
        edges=[dict(id=uuid.uuid4().hex,**{'from':e['source'],'to':e['target']})
               for e in snapshot.get('edges') or [] if isinstance(e,dict) and isinstance(e.get('source'),str)
               and isinstance(e.get('target'),str) and e['source'] in recorded and e['target'] in recorded]
        name=p.get('name') or 'LibTV 云端工程'
        if not isinstance(name,str):raise Fault('工程名称无效。')
        result=self.store.save(None,{'name':name[:230]+' · 本地草稿','document':{'nodes':nodes,'edges':edges,'groups':groups,
                              'viewport':{'x':48-min(n['x'] for n in nodes),'y':100-min(n['y'] for n in nodes),'zoom':1},
                              'remoteOrigin':{'projectId':project,'url':PROJECT_URL+project}}})
        return {'project':result,'warnings':warnings,'notice':PRESENTATION_LIMIT,'importedNodes':len(ids),'importedAssets':asset_count}

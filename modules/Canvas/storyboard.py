"""Create a portable Jingxu project from a saved selection."""
import hashlib
import heapq
import json
import math
import tempfile
import uuid
import zipfile
from pathlib import Path
from media_ops import INPUT_OPTIONS
from store import Fault

MAX_SHOTS=300
MAX_TOTAL=512*1024**2


def sort_selection(document, ids):
    if not isinstance(ids,list) or not all(isinstance(i,str) for i in ids):raise Fault('节点选择无效。')
    nodes=document.get('nodes',[])
    by_id={n['id']:n for n in nodes if isinstance(n,dict) and isinstance(n.get('id'),str)}
    wanted=set(ids) or set(by_id)
    if not wanted<=set(by_id):raise Fault('选中的节点已变更，请重新选择。',409)
    selected=[n for n in by_id.values() if n['id'] in wanted and n.get('type') in ('image','video','script','text')]
    if not selected:raise Fault('请先选中图片、视频、剧本或文字节点。')
    if len(selected)>MAX_SHOTS:raise Fault('一次最多交接 300 个节点，请分批选择。',413)
    # Include ancestors so ordering still respects a path through an unselected node.
    parents={k:set() for k in by_id};children={k:set() for k in by_id}
    for e in document.get('edges',[]):
        if not isinstance(e,dict):continue
        start,end=e.get('from'),e.get('to')
        if isinstance(start,str) and isinstance(end,str) and start in by_id and end in by_id:
            children[start].add(end);parents[end].add(start)
    needed=set(n['id'] for n in selected)
    queue=list(needed)
    while queue:
        parent_set=parents[queue.pop()]-needed
        needed.update(parent_set);queue.extend(parent_set)
    def coord(v):
        return float(v) if type(v) in (int,float) and abs(v)<1e30 else 0
    def priority(key):
        node=by_id[key]
        return coord(node.get('x')),coord(node.get('y')),key
    count={k:len(parents[k]) for k in needed}
    ready=[priority(k) for k in needed if not count[k]]
    heapq.heapify(ready)
    ordered=[]
    while ready:
        *_,key=heapq.heappop(ready)
        if key in wanted and by_id[key].get('type') in ('image','video','script','text'):ordered.append(by_id[key])
        for child in children[key]&needed:
            count[child]-=1
            if count[child]==0:heapq.heappush(ready,priority(child))
    if len(ordered)!=len(selected):raise Fault('连线中存在循环，无法确定镜头顺序。请断开循环后再交接。')
    return ordered,len(wanted)-len(selected)


def first_text(*values):
    return next((v.strip() for v in values if isinstance(v,str) and v.strip()),'')


def shot(name, body, scene, duration, media_id=None):
    result={'id':uuid.uuid4().hex,'title':name,'scene':scene,'script':body,'action':body,'duration':duration,
            'size':'medium','position':'front','angle':'eye','space':'open','composition':'center','lens':'normal',
            'focal':35,'motion':'static','subjects':[],'props':[],'references':[],'moves':[],'sound':''}
    if media_id:result['media']=media_id
    return result


def sketch(store,media,asset,tmp,asset_type):
    source=store.resolve_asset(asset);destination=tmp/(asset+'.jpg')
    if destination.exists():return destination
    if asset_type=='video':
        if not media.capabilities()['ffmpeg']:raise Fault('此视频节点需要本机 FFmpeg 提取首帧。',503)
        meta=media.probe(source)
        if not meta['video']:raise Fault('视频中没有画面。')
        cmd=[media.ffmpeg,'-nostdin','-v','error','-y',*INPUT_OPTIONS,'-i',str(source),'-map','0:'+str(meta['video']['index']),
             '-vf','scale=2560:2560:force_original_aspect_ratio=decrease:force_divisible_by=2', '-frames:v','1','-threads','2','-q:v','3',str(destination)]
        media.run(cmd,60)
    else:
        from PIL import Image,ImageOps
        try:
            with Image.open(source) as original:
                original.thumbnail((2560,2560))
                ImageOps.exif_transpose(original).convert('RGB').save(destination,'JPEG',quality=89)
        except OSError:
            if not Path('/usr/bin/sips').is_file():raise Fault('该图像不能解码，请使用 PNG 或 JPEG。',422)
            media.run(['/usr/bin/sips','-s','format','jpeg','-Z','2560',str(source),'--out',str(destination)],45)
    if not destination.is_file() or not 64<=destination.stat().st_size<=32*1024**2:raise Fault('画稿无法转换为分镜可读取的 JPEG。',422)
    with destination.open('rb') as f:
        if f.read(2)!=b'\xff\xd8':raise Fault('画稿转换失败。',422)
    return destination


def handoff(store,media,body):
    project_id=body.get('projectId')
    if not isinstance(project_id,str):raise Fault('请先保存画布工程。')
    project=store.read(project_id)
    if 'revision' in body and body['revision']!=project['revision']:raise Fault('工程已更新，请重新载入再交接。',409)
    ordered,skipped=sort_selection(project['document'],body.get('nodeIds',[]))
    dest=store.root/'镜序交接';dest.mkdir(exist_ok=True)
    if dest.is_symlink():raise Fault('分镜交接目录无效。')
    name=uuid.uuid4().hex+'.jingxu'
    with tempfile.TemporaryDirectory(dir=store.scratch) as tmp:
        tmp=Path(tmp);package=tmp/'draft.jingxu'
        pictures={};shots=[];script=[]
        for node in ordered:
            kind=node['type']
            result=node.get('result') if isinstance(node.get('result'),dict) else {}
            text=first_text(node.get('text'),result.get('text'),node.get('prompt'))
            heading=first_text(node.get('title')) or {'text':'文字','script':'剧本','image':'图片','video':'视频'}[kind]
            asset_id=node.get('assetId') or ((node.get('asset') or {}).get('id') if isinstance(node.get('asset'),dict) else '')
            jpg=None
            if asset_id and kind in ('image','video'):
                meta=store.resolve_asset(asset_id,metadata=True)
                actual=meta['type'].split('/')[0]
                if actual not in ('image','video'):raise Fault('节点「'+heading+'」没有可读取的画面。')
                image=sketch(store,media,asset_id,tmp,actual)
                jpg=hashlib.sha256(image.read_bytes()).hexdigest()
                pictures[jpg]=image
                if sum(p.stat().st_size for p in pictures.values())>MAX_TOTAL:raise Fault('交接画稿超过 512 MiB，请分批选择。',413)
            elif asset_id and not text and kind in ('text','script'):
                meta=store.resolve_asset(asset_id,metadata=True)
                if meta['type']=='text/plain':
                    if meta['size']>2*1024**2:raise Fault('单个文本素材超过 2 MiB，请分段交接。',413)
                    try:text=store.resolve_asset(asset_id).read_text(encoding='utf-8-sig')
                    except UnicodeError:raise Fault('请将文本素材转为 UTF-8 后交接。')
            if text:script.append(heading+'\n'+text)
            rows=(node.get('rows') or result.get('rows')) if kind=='script' else None
            if not isinstance(rows,list) or not rows:rows=[None]
            for index,row in enumerate(rows,1):
                row_name=heading
                content=text
                duration=4
                if isinstance(row,dict):
                    row_name=first_text(row.get('title'),row.get('shotName'),row.get('镜头名')) or heading+' '+str(index)
                    content='\n'.join(str(k)+' · '+str(v) for k,v in row.items() if type(v) in (str,int,float) and str(v).strip())
                    d=row.get('duration',row.get('时长',4))
                    if isinstance(d,(float,int)) and math.isfinite(d) and .25<=d<=3600:duration=d
                elif isinstance(row,str):content=row
                shots.append(shot(row_name,content or heading,project['name'],duration,jpg))
                if len(shots)>MAX_SHOTS:raise Fault('一次最多交接 300 个镜头，请分批选择节点或剧本行。',413)
        document=dict(name=project['name'],aspect='16:9',script='\n\n'.join(script),shots=shots)
        with zipfile.ZipFile(package,'w',allowZip64=True) as archive:
            for key,image in pictures.items():archive.write(image,'media/'+key+'.jpg')
            archive.writestr('project.json',json.dumps({'format':'jingxu','version':1,'project':document},ensure_ascii=False).encode(),compress_type=zipfile.ZIP_DEFLATED)
        package.replace(dest/name)
    return {'filename':name,'shots':len(shots),'skipped':skipped,'revision':project['revision']}

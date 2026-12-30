"""Shared local study catalogue and storyboard exercises for Yingke and Jingxu."""
import copy
import json
import math
import os
from pathlib import Path
import re
import stat
import subprocess
import uuid
import zipfile
from functools import lru_cache

@lru_cache(maxsize=4)
def curriculum(root):
    return json.loads((Path(root)/'ui'/'curriculum.json').read_bytes())

def get_method(root,ident):
    method=next((m for m in curriculum(root)['methods'] if m['id']==ident),None)
    if method is None:raise ValueError('未找到这条研习方法。')
    return method

def rank(shot,methods):
    words=' '.join(str(shot.get(k,'') or '') for k in ('script','title','scene'))
    people=len(shot.get('subjects') or [])
    def score(m):
        general={'镜头','空间','动作','人物','电影','故事','画面','关系','调度','事件','时长','机位','角度'}
        context=sum(min(5,len(t)) for t in m.get('tags',[]) if len(t)>1 and t not in general and t in words)
        if not context:return 0
        affinity=sum(1 for k,v in m.get('patch',{}).items() if v==shot.get(k))
        return context*3+min(4,affinity)+(1 if people>=2 and '两人' in m.get('tags',[]) else 0)
    ranked=sorted(((score(m),m) for m in methods),key=lambda r:-r[0])
    return [m for points,m in ranked if points>0][:3]

def apply(shot,method):
    patch=method.get('patch',{})
    for key,value in patch.items():
        shot[key]=value
    if 'motion' in patch:shot['moves']=[]
    if 'lens' in patch:
        shot['focal']={'ultrawide':18,'wide':24,'normal':40,'portrait':75,'tele':100,'macro':70,'deep_focus':28,'shallow_focus':65,'split_diopter':38}.get(patch['lens'],35)
    ids=shot.setdefault('methodNotes',[])
    if method['id'] not in ids:ids.append(method['id'])
    return shot

def teach(shot,methods):
    found=rank(shot,methods)
    shot['suggestedMethods']=[m['id'] for m in found]
    if found:
        # Preserve the dramatic shot decision. Automatic teaching adds a single
        # compatible composition/space/cut choice. The full study is opt-in.
        chosen=found[0];patch=chosen.get('patch',{})
        for key in ('cutType','composition','space'):
            if key in patch:
                shot[key]=patch[key]
                shot['teachingApplied']={'id':chosen['id'],'field':key,'value':patch[key]}
                break

def practice(root,ident):
    method=get_method(root,ident)
    shelf=json.loads((Path(root)/'practice-scenes.json').read_bytes())
    setting=method.get('practiceScene')
    doc=copy.deepcopy(shelf.get(setting,shelf['greeting']))
    base=doc['shots'][0];base['id']=uuid.uuid4().hex
    doc['name']='研习 · '+method['title'];base['title']='对照 · 原始调度';base['scene']=method['title']
    base['reason']=method['insight'];base['script']=method['exercise']
    nextshot=copy.deepcopy(base);nextshot['id']=uuid.uuid4().hex;nextshot['title']='练习 · '+method['title']
    for sh in (base,nextshot):
        # Camera offsets from the demonstration are removed to expose changes
        # in field of view or framing immediately when applying a new method.
        sh['stage']['camera']={'keys':[]}
    nextshot['action']=method['exercise'];nextshot['reason']=method['check']
    apply(nextshot,method)
    doc['script']=method['exercise'];doc['shots']=[base,nextshot]
    doc['entryShotId']=nextshot['id']
    from practice_designs import design
    design(method,doc)
    return doc

def open_source(root,ident):
    raise ValueError('请在「本地素材」授权自己的资料目录，在学习中打开对应原书。')

def launch_practice(root,directory,ident):
    doc=practice(root,ident)
    folder=Path(directory)/'研习练习';folder.mkdir(parents=True,exist_ok=True)
    title=re.sub(r'[/\\:\x00-\x1f]',' ',doc['name'])
    path=folder/(title+' '+uuid.uuid4().hex[:8]+'.jingxu')
    with zipfile.ZipFile(path,'x',compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('project.json',json.dumps({'format':'jingxu','version':1,'project':doc},ensure_ascii=False))
    return {'ok': True, 'path': str(path)}

"""The reference room is backed by the directories the current user approved."""
from pathlib import Path
from studio_index import search as local_search, lookup

def item(row,with_path=False):
    p=Path(row['path'])
    d=dict(id=row['id'], title=p.name, subtitle=p.parent.name, description='来自已授权的本地素材目录。',
           group='director' if row['kind']=='image' else 'storyboard', sourceUrl='',
           hasImage=row['kind']=='image', palette=[])
    if with_path:d['path']=row['path']
    return d

def search(group='',q='',offset=0,limit=40):
    kind='document' if group=='storyboard' else 'image'
    page=local_search(q,kind,offset=offset,limit=limit)
    return {'total':page['total'],'items':[item(r) for r in page['items']],'offset':offset,'limit':limit}

def get(id):
    try:row=lookup(id)
    except ValueError:return None
    if row['kind'] in ('image','document'):return item(row,True)
    return None

"""Ship descriptions only. The current user's authorized SKILL files remain local."""
import json
from pathlib import Path
from studio_index import records, lookup, reveal

def catalog():
    doc=json.loads(Path(__file__).with_name('skill-guide.json').read_bytes())
    additions=[]
    for row in records('skill'):
        path=Path(row['path'])
        name=path.parent.name if path.name.lower()=='skill.md' else path.stem
        additions.append(dict(id='local_'+row['id'],kind='single',title=name,category='本地技能',
            purpose='来自你授权的文件夹。可按名称搜索并定位入口文件。',aliases=[path.name],
            usage=['定位文件，核对来源及适用工具。','按文件中的使用说明准备素材。工作室仅登记文件位置。'],
            status='本机文件',members=[],memberIds=[],sources=[dict(path=str(path),member='')]))
    if additions:
        doc['categories'].insert(0,'本地技能')
        doc['items'][:0]=additions
        doc['stats']['single']+=len(additions)
        doc['stats']['total']+=len(additions)
    doc['localCount']=len(additions)
    return doc

def locate(request):
    key=request.get('id','')
    if not isinstance(key,str) or not key.startswith('local_') or request.get('sourceIndex')!=0:
        raise ValueError('请选择本机技能。')
    info=lookup(key[6:])
    if info['kind']!='skill':raise ValueError('请重新检索技能。')
    reveal(info['path'])
    return {'ok':True}

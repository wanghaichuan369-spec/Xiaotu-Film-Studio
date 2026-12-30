"""Validate the editable model and camera tracks before persisting an imported shot."""
import math
import re

NUMBER_CHANNELS=set("x y z rx ry rz scale speed phase yaw pitch roll focal armL armR elbowL elbowR kneeL kneeR headTilt bodyLean".split())
TRANSFORM=NUMBER_CHANNELS|{'color','action'}
IDENT=re.compile(r'^[a-zA-Z0-9_-]{1,120}$')
COLOR=re.compile(r'^#[0-9a-fA-F]{6}$')

def number(raw):
    try:value=float(raw)
    except (TypeError,ValueError,OverflowError) as ex:raise ValueError('场景参数需要填写数字。') from ex
    if not math.isfinite(value):raise ValueError('场景参数包含无效数字。')
    return value

def field_values(row):
    out={}
    for field in TRANSFORM.intersection(row):
        raw=row[field]
        if field=='color':
            if not isinstance(raw,str) or not COLOR.fullmatch(raw):raise ValueError('模型颜色须为六位十六进制色值。')
        elif field=='action':
            if not isinstance(raw,str) or not IDENT.fullmatch(raw):raise ValueError('动作预设编号无效。')
        else:
            raw=number(raw)
            if field=='scale' and raw<=0:raise ValueError('模型缩放必须大于零。')
        out[field]=raw
    return out

def path_vector(value):
    if not isinstance(value,dict) or not all(c in value for c in ('x','y','z')):
        raise ValueError('轨迹节点或曲线手柄缺少三维坐标。')
    return {axis:number(value[axis]) for axis in ('x','y','z')}

def motion_path(raw):
    if not isinstance(raw,dict):raise ValueError('轨迹数据无效。')
    out={'enabled':raw.get('enabled',True)}
    if not isinstance(out['enabled'],bool):raise ValueError('轨迹开关格式无效。')
    for field,values in (('curve',('smooth','linear')),('timing',('uniform','ease_in','ease_out','ease_in_out')),('heading',('manual','tangent','target'))):
        val=raw.get(field,values[0])
        if val not in values:raise ValueError('轨迹曲线、速度或朝向选项无效。')
        out[field]=val
    for field in ('startFrame','endFrame'):
        value=number(raw.get(field,0))
        if not value.is_integer() or value<0 or value>=3600*24:raise ValueError('轨迹起止帧须为有效的帧号。')
        out[field]=int(value)
    if out['endFrame']<=out['startFrame']:raise ValueError('轨迹终止帧需要晚于起始帧。')
    points=raw.get('points')
    if not isinstance(points,list) or (out['enabled'] and len(points)<2):raise ValueError('一条可播放的轨迹至少需要两个节点。')
    out['points']=[]
    for point in points:
        node=path_vector(point)
        for side in ('in','out'):
            if point.get(side) is not None:node[side]=path_vector(point[side])
        out['points'].append(node)
    if raw.get('targetId'):
        target=raw['targetId']
        if not isinstance(target,str) or not IDENT.fullmatch(target):raise ValueError('轨迹的注视目标编号无效。')
        out['targetId']=target
    if raw.get('aimHeight') is not None:out['aimHeight']=number(raw['aimHeight'])
    marks=raw.get('marks',[])
    if not isinstance(marks,list):raise ValueError('轨迹节奏标记格式无效。')
    if marks:
        result=[]
        for mark in marks:
            if not isinstance(mark,dict):raise ValueError('轨迹节奏标记缺少帧号或进度。')
            frame=number(mark.get('frame'));at=number(mark.get('at'))
            if not frame.is_integer() or not out['startFrame']<frame<out['endFrame'] or not 0<=at<=1:
                raise ValueError('到点帧须在轨迹起止帧之间，路程须在 0% 至 100% 之间。')
            result.append({'frame':int(frame),'at':at})
        result.sort(key=lambda m:m['frame'])
        if any(b['frame']==a['frame'] or b['at']<a['at'] for a,b in zip(result,result[1:])):
            raise ValueError('到点帧不可重复，路程需沿绘制方向递增或停留。')
        out['marks']=result
    return out

def track(row):
    if not isinstance(row,dict):raise ValueError('轨道格式无效。')
    out=field_values(row)
    if row.get('path') is not None:out['path']=motion_path(row['path'])
    keys=row.get('keys',[])
    if not isinstance(keys,list):raise ValueError('关键帧需要按帧列出。')
    frames={}
    for key in keys:
        if not isinstance(key,dict) or 'time' not in key:raise ValueError('关键帧缺少时间。')
        sec=number(key['time'])
        if sec<0 or sec>3600:raise ValueError('关键帧时间超出支持的镜头长度。')
        frame=math.floor(sec*24+.5)
        entry=frames.setdefault(frame,{'time':frame/24,'ease':'linear'})
        ease=key.get('ease')
        if ease is not None:
            if ease not in ('linear','smooth','hold'):raise ValueError('关键帧插值方式无效。')
            entry['ease']=ease
        entry.update(field_values(key))
    out['keys']=[frames[k] for k in sorted(frames)]
    return out

def normalize(stage):
    if not isinstance(stage,dict) or not isinstance(stage.get('objects',[]),list):
        raise ValueError('场景的模型列表格式无效。')
    background=stage.get('background','scene')
    if background not in ('scene','studio'):raise ValueError('场景背景无效。')
    objects=[]
    seen=set()
    for obj in stage.get('objects',[]):
        item=track(obj)
        for fld in ('id','model'):
            val=obj.get(fld)
            if not isinstance(val,str) or not IDENT.fullmatch(val):raise ValueError('场景模型编号无效。')
            item[fld]=val
        if item['id'] in seen:raise ValueError('场景中出现重复的模型编号。')
        seen.add(item['id'])
        item['name']=str(obj.get('name') or obj['model'])[:200]
        for key,choices in (('gait',('auto','legacy')),('facing',('auto','manual','travel'))):
            if key in obj:
                if obj[key] not in choices:raise ValueError('步态模式无效')
                item[key]=obj[key]
        if 'stride' in obj:item['stride']=min(1.35,max(.6,number(obj['stride'])))
        objects.append(item)
    return {'background':background,'hideSubjects':bool(stage.get('hideSubjects',False)),
            'objects':objects,'camera':track(stage.get('camera',{}))}

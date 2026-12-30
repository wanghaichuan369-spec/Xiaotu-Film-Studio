"""Local video finishing, plaster relief rendering and audio edits."""
import contextlib
import json
import math
import os
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

from media_ops import INPUT_OPTIONS
from store import Fault
from timeline import RenderMedia, number, prefix, tempo

_lock=threading.Lock()
_jobs={}
MODES=('upscale','interpolate','audio','clay')
HERE=Path(__file__).resolve().parent


def media_info(store,media,asset):
    if not media.capabilities()['ffmpeg']:raise Fault('本机找不到 FFmpeg 和 FFprobe。',503)
    meta=store.resolve_asset(asset,metadata=True)
    if not meta['type'].startswith(('audio/','video/')):raise Fault('请先选择视频或音频。')
    info=media.probe(store.resolve_asset(asset))
    video=info['video']
    return dict(name=meta['name'],hasVideo=bool(video),hasAudio=bool(info['audio']),duration=info['duration'],
                width=(video or {}).get('width'),height=(video or {}).get('height'),kind=meta['type'].split('/')[0])


def render_clay(store,media,p,tmp,start,length,job):
    edge=p.get('longEdge',1080)
    if type(edge) is not int or edge not in (720,1080,1440,1920):
        raise Fault('白模视频长边应选择 720、1080、1440 或 1920 像素。')
    worker=HERE/'clay_worker.py'
    if not worker.is_file() or not (HERE/'models/depth-small.onnx').is_file():
        raise Fault('未找到白模转换组件或模型，请检查工作台安装包。',503)
    bundled=HERE.parent/'runtime/bin/python3.12'
    python=os.environ.get('STUDIO_CLAY_PYTHON') or (str(bundled) if bundled.is_file() else sys.executable)
    output=tmp/'result.mp4'
    cancel=tmp/'cancel'
    command=[python,'-I','-B','-u','-X','utf8',str(worker),
             '--input',str(store.resolve_asset(p['assetId'])),'--output',str(output),
             '--start',str(start),'--duration',str(length),'--long-edge',str(edge),'--cancel',str(cancel)]
    env={k:v for k,v in os.environ.items() if not k.startswith(('PYTHON','STUDIO_','DYLD_'))}
    env.update(STUDIO_FFMPEG=str(media.ffmpeg),STUDIO_FFPROBE=str(media.ffprobe),
               OPENBLAS_NUM_THREADS='1',OMP_NUM_THREADS='2',VECLIB_MAXIMUM_THREADS='2')
    with _lock,media.lock:
        if media.closed:raise Fault('已取消白模转换。')
        process=subprocess.Popen(command,cwd=tmp,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL,encoding='utf-8',errors='replace',
                                 creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        media.jobs.add(process)
        job.update(cancelFile=cancel,progress=0,message='正在准备白模转换')
    error=None
    complete=False
    try:
        for line in process.stdout:
            try:message=json.loads(line)
            except ValueError:continue
            if not isinstance(message,dict):continue
            if message.get('error'):error=str(message['error'])[:240]
            if message.get('done') is True:complete=True
            percent=message.get('progress')
            if isinstance(percent,(float,int)) and math.isfinite(percent):
                with _lock:
                    if not media.cancelled:
                        job['progress']=max(job['progress'],min(.99,percent))
                        job['message']=str(message.get('message') or '正在本地渲染白模')[:180]
        process.wait()
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        process.stdout.close()
        with _lock,media.lock:
            job.pop('cancelFile',None)
            timer=job.pop('cancelTimer',None)
            if timer:timer.cancel()
            media.jobs.discard(process)
    if media.closed:raise Fault('已取消白模转换。')
    if process.returncode or not complete or not output.is_file() or output.stat().st_size<128:
        raise Fault(error or '白模转换失败，请检查视频、运行组件及可用空间。',422)
    if not media.probe(output)['video']:
        raise Fault('白模结果没有可用的视频轨道，请重试。',422)
    return output


def finish(store,media,p,tmp,job=None):
    asset=p.get('assetId');mode=p.get('mode')
    if mode not in MODES:raise Fault('请选择可用的处理工具。')
    info=media_info(store,media,asset)
    start=number(p.get('start',0),'入点',0,31*86400)
    end=number(p.get('end',info['duration']),'出点',0,31*86400)
    length=end-start
    if end>info['duration']+.06 or start>=end:raise Fault('入出点超出素材时长。')
    stem=Path(info['name']).stem[:150]
    if mode=='clay':
        if not info['hasVideo']:raise Fault('请选择带有画面的视频。')
        file=render_clay(store,media,p,tmp,start,length,job if job is not None else {})
        return file,stem+'-白模.mp4'
    cmd=prefix(media)+INPUT_OPTIONS+['-ss',str(start),'-t',str(length),'-i',str(store.resolve_asset(asset))]
    speed=1
    if mode=='audio':
        if not info['hasAudio']:raise Fault('素材不包含可编辑的音轨。')
        speed=number(p.get('speed',1),'速度',.25,4)
        gain=number(p.get('gainDb',0),'增益',-60,18)
        fade_in=number(p.get('fadeIn',0),'淡入时长',0,3600)
        fade_out=number(p.get('fadeOut',0),'淡出时长',0,3600)
        duration=length/speed
        if fade_in+fade_out>duration+.000001:raise Fault('淡入和淡出的总时长不能超过处理后的片段长度。')
        filters=['aresample=48000',tempo(speed),f'volume={gain}dB','apad',f'atrim=duration={duration}']
        if fade_in:filters.append(f'afade=t=in:st=0:d={fade_in}')
        if fade_out:filters.append(f'afade=t=out:st={max(0,duration-fade_out)}:d={fade_out}')
        filters.append('alimiter=limit=.99:level=0:latency=1')
        fmt=p.get('format','wav')
        if fmt not in ('wav','m4a'):raise Fault('请选择 WAV 或 M4A。')
        path=tmp/('audio.'+fmt)
        codec=['-c:a','pcm_s24le'] if fmt=='wav' else ['-c:a','aac','-b:a','256k','-movflags','+faststart']
        cmd+=['-map','0:a:0','-vn','-af',','.join(filters),'-ar','48000',*codec]
        name=stem+'-音频精修.'+fmt
    else:
        if not info['hasVideo']:raise Fault('请选择带有画面的视频。')
        path=tmp/'result.mp4'
        if mode=='upscale':
            long_edge=p.get('longEdge',1920)
            if type(long_edge)is not int or long_edge not in (1280,1920,2560,3840):raise Fault('支持的输出长边为 1280、1920、2560 或 3840。')
            sharp=number(p.get('sharpness',.55),'锐化',0,1.5)
            # Evaluate after FFmpeg applies source rotation and pixel aspect metadata.
            vf=f"scale=w='if(gte(iw,ih),{long_edge},-2)':h='if(gte(iw,ih),-2,{long_edge})':flags=lanczos,setsar=1"
            if sharp:vf+=f',unsharp=5:5:{sharp}:3:3:0'
            name=stem+'-'+str(long_edge)+'高清.mp4'
        else:
            speed=number(p.get('speed',.5),'慢放速度',.25,1)
            fps=p.get('fps',30)
            if fps not in (24,30,60):raise Fault('请选择 24、30 或 60 帧。')
            if length>600:raise Fault('单次运动补偿插帧最多处理 10 分钟源素材，请按入出点分段。')
            if min(info['width'] or 0,info['height'] or 0)<32:raise Fault('画面边长不足 32 像素，无法计算运动插帧。')
            vf="scale=w='min(iw,1920)':h='min(ih,1920)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1"
            vf+=f',setpts=(PTS-STARTPTS)/{speed},tpad=stop_mode=clone:stop_duration=1,minterpolate=fps={fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1'
            name=stem+'-插帧慢放.mp4'
        cmd+=['-map','0:V:0','-vf',vf,'-c:v','libx264','-pix_fmt','yuv420p','-threads','4','-crf','18','-preset','veryfast']
        if info['hasAudio']:
            cmd+=['-map','0:a:0','-af','aresample=48000,'+tempo(speed)+',apad','-c:a','aac','-b:a','192k']
        cmd+=['-movflags','+faststart']
    media.run(cmd+['-t',str(length/speed),str(path)],7200)
    return path,name


def state(j):
    return {k:j[k] for k in ('id','state','message','asset','progress') if k in j}


def run(store,j,params):
    media=j['media']
    try:
        with tempfile.TemporaryDirectory(dir=store.scratch) as folder:
            file,name=finish(store,media,params,Path(folder),j)
            with _lock:
                if media.cancelled:raise Fault('已取消任务。')
                j['committing']=True;j['message']='正在写入素材库'
            asset=store.import_result(file,name)
        with _lock:j.update(state='done',asset=asset,message='已写入素材库',progress=1)
    except Exception as e:
        with _lock:j.update(state='cancelled' if media.cancelled else 'failed',message='已取消' if media.cancelled else str(e)[:400])
    finally:
        with media.lock:media.owner.active-=1
        with _lock:j['ended']=time.monotonic()


def av_request(store,media,action,p):
    if action=='probe':return media_info(store,media,p.get('assetId'))
    if action=='render':
        if p.get('mode') not in MODES:raise Fault('请选择一个处理工具。')
        store.resolve_asset(p.get('assetId'))
        with _lock:
            if p['mode']=='clay' and any(j.get('mode')=='clay' and j['state']=='running' for j in _jobs.values()):
                raise Fault('已有白模转换任务正在运行，请完成或取消后再试。',429)
            for key in list(_jobs):
                if time.monotonic()-_jobs[key].get('ended',time.monotonic())>3600:del _jobs[key]
            with media.lock:
                if media.closed or media.active>=2:raise Fault('当前媒体任务已满，请稍后再试。',429)
                media.active+=1
            key=uuid.uuid4().hex
            j=dict(id=key,state='running',mode=p['mode'],message='正在本机处理',media=RenderMedia(media),store=str(store.db))
            _jobs[key]=j
            threading.Thread(target=run,args=(store,j,dict(p)),daemon=True).start()
            return state(j)
    if action not in ('status','cancel'):raise Fault('未知的媒体精修请求。',404)
    key=p.get('id')
    with _lock:
        j=_jobs.get(key) if isinstance(key,str) else None
        if not j or j['store']!=str(store.db):raise Fault('找不到媒体处理任务。',404)
        if action=='cancel' and j['state']=='running' and not j.get('committing'):
            task=j['media']
            marker=j.get('cancelFile')
            if marker and not task.cancelled:
                # Let the worker stop its decoder and encoder before removing the scratch directory.
                with task.lock:task.cancelled=True
                with contextlib.suppress(OSError):marker.touch()
                fallback=threading.Timer(12,task.cancel)
                fallback.daemon=True
                j['cancelTimer']=fallback
                fallback.start()
            elif not marker:
                task.cancel()
            j['message']='正在取消'
        return state(j)

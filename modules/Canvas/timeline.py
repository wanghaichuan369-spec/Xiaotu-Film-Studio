"""Local, frame-aligned multitrack movie export for saved canvas timelines."""
import contextlib
import json
import math
import os
import re
import signal
import tempfile
import threading
import time
import uuid
from pathlib import Path

from media_ops import INPUT_OPTIONS, Media
from store import Fault

FPS = 24
MAX_SECONDS = 3600
# User-facing output presets. Height is the short edge for portrait renders.
ASPECTS = {'16:9': (16, 9), '9:16': (9, 16), '1:1': (1, 1), '2.39:1': (239, 100)}
_job_lock = threading.Lock()
_jobs = {}


def number(value, field, minimum=0, maximum=MAX_SECONDS):
    if type(value) not in (int, float) or not math.isfinite(value) or not minimum <= value <= maximum:
        raise Fault(field + '超出有效范围。')
    return float(value)


def frame(t):
    return int(math.floor(t * FPS + .5))


def sec(frames):
    return f'{frames/FPS:.8f}'


def safe_list(timeline, key, limit):
    values = timeline.get(key, [])
    if not isinstance(values, list) or len(values) > limit or not all(isinstance(v, dict) for v in values):
        raise Fault('时间线含有过多或无效的片段。')
    return values


def probe(store, media, asset_id):
    meta = store.resolve_asset(asset_id, metadata=True)
    kind = meta['type'].split('/')[0]
    if kind == 'image':
        return dict(kind=kind, duration=None, hasAudio=False, name=meta['name'])
    if kind not in ('audio', 'video'):
        raise Fault('请选择图片、视频或音频素材。')
    inspected = media.probe(store.resolve_asset(asset_id))
    if inspected['duration'] <= 0:
        raise Fault('素材时长无法读取。', 422)
    return dict(kind=kind, duration=inspected['duration'], hasAudio=bool(inspected['audio']),
                hasVideo=bool(inspected['video']), name=meta['name'])


def plan(store, media, timeline):
    if not isinstance(timeline, dict):
        raise Fault('没有可导出的时间线。')
    settings = timeline.get('settings', {})
    if not isinstance(settings, dict):
        raise Fault('导出设置无效。')
    aspect = settings.get('aspect','16:9')
    quality = settings.get('resolution',720)
    if not isinstance(aspect,str) or aspect not in ASPECTS or quality not in (720,1080):
        raise Fault('请选择有效的画幅和分辨率。')
    a,b = ASPECTS[aspect]
    # 2.39 widescreen fits within the selected 16:9 delivery frame width.
    if a >= b:
        width = round(quality*16/9/2)*2 if aspect!='1:1' else quality
        height = round(width*b/a/2)*2
    else:
        width,height = quality, round(quality*b/a/2)*2
    source_cache={}
    result={'visual':[], 'audio':[], 'captions':[], 'width':width, 'height':height, 'frames':0}
    visual_frames=0
    for lane,limit in [('visual',240),('audio',96)]:
        for item in safe_list(timeline,lane,limit):
            asset=item.get('assetId')
            if not isinstance(asset,str):raise Fault('时间线片段缺少素材。')
            if asset not in source_cache:
                source_cache[asset]=probe(store,media,asset)
            meta=source_cache[asset]
            if lane=='visual' and meta['kind'] not in ('video','image') or lane=='audio' and not meta['hasAudio']:
                raise Fault('素材与所选轨道不匹配。')
            start=number(item.get('in',0),'素材入点',0,31*86400)
            end=number(item.get('out'),'素材出点',0,31*86400)
            if meta['duration'] and (start>=meta['duration'] or end>meta['duration']+.055):
                raise Fault('片段「'+meta['name']+'」的入出点超出素材时长。')
            speed=number(item.get('speed',1),'播放速度',.25,4)
            length=frame((end-start)/speed)
            if length<1:raise Fault('每个片段至少需要一帧。')
            effect=item.get('transition','cut') if lane=='visual' else 'cut'
            if not isinstance(effect,str) or effect not in ('cut','dissolve','fadeblack','wipeleft'):
                raise Fault('未知的转场类型。')
            overlap=0
            if lane=='visual' and effect!='cut' and result['visual']:
                requested=frame(number(item.get('transitionDuration',.5),'转场时长',1/FPS,5))
                overlap=min(requested,result['visual'][-1]['frames']//2,length//2)
            position=visual_frames-overlap if lane=='visual' else frame(number(item.get('start',0),'音频位置'))
            if lane=='visual':visual_frames=position+length
            result['frames']=max(result['frames'], position+length)
            result[lane].append(dict(path=store.resolve_asset(asset), info=meta, begin=start, frames=length,
                                     pos=position, speed=speed, source=end-start, effect=effect, overlap=overlap,
                                     volume=number(item.get('volume',1),'音量',0,1)))
    for caption in safe_list(timeline,'captions',400):
        text=caption.get('text')
        if not isinstance(text,str) or not text.strip() or len(text)>600:raise Fault('字幕需包含 1 至 600 个字符。')
        a,b=frame(number(caption.get('start'),'字幕入点')),frame(number(caption.get('end'),'字幕出点'))
        if b<=a:raise Fault('字幕出点应晚于入点。')
        result['captions'].append(dict(start=a,end=b,text=text.strip()))
        result['frames']=max(result['frames'],b)
    if not 0<result['frames']<=MAX_SECONDS*FPS:
        raise Fault('时间线须有内容，总长最多 60 分钟。')
    return result


class ProcessSet:
    """Register each render child both with its task and the module lifetime."""
    def __init__(self, owner):
        self.owner=owner
        self.own=set()
    def add(self, process):
        self.owner.jobs.add(process)
        self.own.add(process)
    def discard(self, process):
        self.owner.jobs.discard(process)
        self.own.discard(process)


class RenderMedia(Media):
    def __init__(self, owner):
        self.owner=owner
        self.store=owner.store
        self.lock=owner.lock
        self.jobs=ProcessSet(owner)
        self.ffmpeg=owner.ffmpeg
        self.ffprobe=owner.ffprobe
        self.cancelled=False
    @property
    def closed(self):
        return self.owner.closed or self.cancelled
    def cancel(self):
        with self.lock:
            self.cancelled=True
            for child in self.jobs.own:
                with contextlib.suppress(ProcessLookupError):child.kill()


def prefix(media):
    return [media.ffmpeg,'-hide_banner','-nostdin','-loglevel','error','-y','-filter_threads','2','-filter_complex_threads','2']


def tempo(speed):
    pieces=[]
    while speed<.5:
        pieces.append('atempo=0.5');speed/=.5
    while speed>2:
        pieces.append('atempo=2');speed/=2
    pieces.append('atempo='+str(speed))
    return ','.join(pieces)


def write_segment(media, root, index, clip, width, height):
    path=root/f'clip-{index:04}.mkv'
    duration=sec(clip['frames']); kind=clip['info']['kind']
    cmd=prefix(media)
    if kind=='image':
        picture=root/'still.png'
        from PIL import Image,ImageOps
        try:
            with Image.open(clip['path']) as raw:
                raw.thumbnail((max(width,height),)*2)
                ImageOps.exif_transpose(raw).convert('RGBA').save(picture)
        except OSError:
            if os.name=='nt':raise Fault('图片格式不支持，请改用 PNG 或 JPEG。',422)
            media.run(['/usr/bin/sips','-s','format','png','-Z',str(max(width,height)),str(clip['path']),'--out',str(picture)],60)
        cmd+=['-loop','1','-framerate',str(FPS),'-i',str(picture)]
    elif kind=='black':
        cmd+=['-f','lavfi','-i',f'color=c=black:s={width}x{height}:r={FPS}']
    else:
        cmd+=INPUT_OPTIONS+['-ss',str(clip['begin']),'-t',str(clip['source']),'-i',str(clip['path'])]
    if not clip['info'].get('hasAudio') or clip['volume']==0:
        cmd+=['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']
        audio='1:a:0'
    else:
        audio='0:a:0'
    speed=clip.get('speed',1) if kind=='video' else 1
    image_filter=f'setpts=(PTS-STARTPTS)/{speed},fps={FPS},scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration=1'
    cmd+=['-map','0:V:0','-map',audio,'-vf',image_filter,'-af',f'aresample=48000,aformat=channel_layouts=stereo,{tempo(speed)},volume={clip["volume"]},apad',
          '-t',duration,'-c:v','libx264','-threads','4','-pix_fmt','yuv420p','-preset','veryfast','-crf','18','-c:a','pcm_s16le','-ar','48000','-ac','2',str(path)]
    media.run(cmd,7200)
    return path


def ffconcat(root,name,entries):
    p=root/name
    lines=['ffconcat version 1.0']
    for file,duration in entries:
        # All basenames are generated locally, never taken from imported filenames.
        lines.append("file '"+file.name+"'")
        if duration is not None:lines.append('duration '+duration)
    p.write_text('\n'.join(lines)+'\n',encoding='ascii')
    return p


def caption_track(root,captions,total,width,height,media):
    if not captions:return None
    blank_h=max(96,round(height*.36))
    points=sorted({0,total,*[v for c in captions for v in (c['start'],c['end'])]})
    entries=[];stored={}
    for left,right in zip(points,points[1:]):
        if media.closed:raise Fault('导出已取消。')
        active='\n'.join(c['text'] for c in captions if c['start']<=left<c['end'])
        if active not in stored:
            stored[active]=root/f'caption-{len(stored):04}.png'
        entries.append((stored[active],sec(right-left)))
    renderer=Path(__file__).with_name('native_captions.js')
    manifest=root/'captions.json'
    items=[{'text':text,'path':str(path)} for text,path in stored.items()]
    # Bound native drawing memory on long edits with many distinct captions.
    for offset in range(0,len(items),12):
        manifest.write_text(json.dumps({
            'width':width, 'height':blank_h, 'bottom':round(height*.052),
            'fontSize':max(18,round(min(width,height)*.05)),
            'items':items[offset:offset+12],
        },ensure_ascii=False),encoding='utf-8')
        if os.name=='nt':
            from PIL import Image,ImageDraw,ImageFont
            spec=json.loads(manifest.read_bytes())
            folder=Path(os.environ['SystemRoot'])/'Fonts'
            fonts=[folder/n for n in ('msyh.ttc','msyhbd.ttc','simsun.ttc','segoeui.ttf')]
            font=ImageFont.truetype(str(next(f for f in fonts if f.exists())),spec['fontSize'])
            for entry in spec['items']:
                canvas=Image.new('RGBA',(width,blank_h))
                text=entry['text']
                draw=ImageDraw.Draw(canvas)
                wrapped=[]
                for line in text.splitlines():
                    run=''
                    for char in line:
                        if draw.textlength(run+char,font=font)>width*.93:
                            wrapped.append(run)
                            run=''
                        run+=char
                    wrapped.append(run)
                if wrapped:
                    words='\n'.join(wrapped)
                    box=draw.multiline_textbbox((0,0),words,font=font,align='center')
                    draw.multiline_text(((width-box[2]+box[0])/2,blank_h-spec['bottom']-box[3]),words,
                                        font=font,align='center',fill='white',stroke_width=2,stroke_fill='black')
                canvas.save(entry['path'])
        else:
            media.run(['/usr/bin/osascript','-l','JavaScript',str(renderer),str(manifest)],300)
    entries.append((entries[-1][0],None))
    return ffconcat(root,'captions.ffconcat',entries)


def transitions(media,root,visuals,paths,progress):
    parts=[]
    for i,(clip,path) in enumerate(zip(visuals,paths)):
        head=clip.get('overlap',0)
        tail=visuals[i+1].get('overlap',0) if i+1<len(visuals) else 0
        if head:
            progress(.47+.1*i/len(visuals),'处理转场 '+str(i))
            p=root/f'fx-{i:04}.mkv';d=sec(head)
            mode={'dissolve':'fade','fadeblack':'fadeblack','wipeleft':'wipeleft'}[clip['effect']]
            vf='[0:v]settb=AVTB,setpts=PTS-STARTPTS[v0];[1:v]settb=AVTB,setpts=PTS-STARTPTS[v1];'
            vf+=f'[v0][v1]xfade=transition={mode}:duration={d}:offset=0[v];'
            vf+=f'[0:a]atrim=duration={d},asetpts=PTS-STARTPTS[a0];[1:a]atrim=duration={d},asetpts=PTS-STARTPTS[a1];[a0][a1]acrossfade=d={d}:c1=tri:c2=tri[a]'
            media.run(prefix(media)+['-ss',sec(visuals[i-1]['frames']-head),'-i',str(paths[i-1]),'-i',str(path),'-filter_complex',vf,'-map','[v]','-map','[a]','-t',d,
                    '-c:v','libx264','-threads','4','-pix_fmt','yuv420p','-preset','veryfast','-crf','18','-c:a','pcm_s16le',str(p)],7200)
            parts.append((p,d))
        middle=clip['frames']-head-tail
        if middle and (head or tail):
            p=root/f'body-{i:04}.mkv'
            media.run(prefix(media)+['-ss',sec(head),'-i',str(path),'-t',sec(middle),'-map','0:v:0','-map','0:a:0','-c:v','libx264','-threads','4',
                    '-pix_fmt','yuv420p','-preset','veryfast','-crf','18','-c:a','pcm_s16le',str(p)],7200)
            parts.append((p,sec(middle)))
        elif middle:parts.append((path,sec(middle)))
    return parts


def render_file(media,root,plan,progress):
    full=plan['frames'];w,h=plan['width'],plan['height']
    visuals=list(plan['visual']);used=sum(x['frames']-x.get('overlap',0) for x in visuals)
    if used<full:visuals.append(dict(info={'kind':'black','hasAudio':False},frames=full-used,volume=0))
    paths=[]
    for i,clip in enumerate(visuals):
        progress(.05+.40*i/len(visuals),f'画面 {i+1} / {len(visuals)}')
        paths.append(write_segment(media,root,i,clip,w,h))
    clips=ffconcat(root,'edit.ffconcat',transitions(media,root,visuals,paths,progress))
    progress(.62,'合成声音与字幕')
    captions=caption_track(root,plan['captions'],full,w,h,media)
    cmd=prefix(media)+['-f','concat','-safe','1','-i',str(clips)]
    for a in plan['audio']:
        cmd+=INPUT_OPTIONS+['-ss',str(a['begin']),'-t',str(a['source']),'-i',str(a['path'])]
    filters=[];audio=['[0:a:0]']
    for i,a in enumerate(plan['audio'],1):
        pos=a['pos']*2000  # 48000 samples/s divided by 24 fps
        filters.append(f'[{i}:a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,volume={a["volume"]},{tempo(a["speed"])},adelay={pos}S:all=1[a{i}]')
        audio.append(f'[a{i}]')
    if len(audio)>1:
        filters.append(''.join(audio)+f'amix=inputs={len(audio)}:duration=first:normalize=0,alimiter=limit=.98:latency=1[aout]')
    if captions:
        idx=1+len(plan['audio'])
        cmd+=['-f','concat','-safe','1','-i',str(captions)]
        filters.append(f'[0:v:0][{idx}:v:0]overlay=x=0:y=main_h-overlay_h:eof_action=repeat[vout]')
    if filters:cmd+=['-filter_complex',';'.join(filters)]
    cmd+=['-map','[vout]' if captions else '0:v:0','-map','[aout]' if len(audio)>1 else '0:a:0']
    cmd+=['-c:v','libx264','-threads','4','-pix_fmt','yuv420p','-preset','veryfast','-crf','18'] if captions else ['-c:v','copy']
    out=root/'movie.mp4'
    media.run(cmd+['-c:a','aac','-b:a','192k','-ar','48000','-t',sec(full),'-movflags','+faststart',str(out)],7200)
    return out


def _state(job):
    return {key:job[key] for key in ('id','state','progress','message','asset') if key in job}


def worker(store,job,project):
    media=job['media']
    def update(progress,message):
        with _job_lock:
            if media.cancelled:raise Fault('导出已取消。')
            job.update(progress=progress,message=message)
    try:
        layout=plan(store,media,(project['document'].get('studio') or {}).get('timeline'))
        with tempfile.TemporaryDirectory(dir=store.scratch) as tmp:
            result=render_file(media,Path(tmp),layout,update)
            update(.96,'写入本地素材库')
            name=re.sub(r'[/\\:\x00-\x1f]',' ',project['name'])[:160]+'-时间线.mp4'
            with _job_lock:
                if media.cancelled:raise Fault('导出已取消。')
                job['committing']=True
            asset=store.import_result(result,name)
        with _job_lock:job.update(asset=asset,state='done',progress=1,message='成片已生成')
    except Exception as exc:
        with _job_lock:
            job.update(state='cancelled' if media.cancelled else 'failed',
                       message='导出已取消' if media.cancelled else str(exc)[:360])
    finally:
        with media.lock:media.owner.active-=1
        with _job_lock:job['finished']=time.monotonic()


def timeline_request(store,media,action,body):
    if action=='probe':return probe(store,media,body.get('assetId'))
    if action=='render':
        if not media.capabilities()['ffmpeg']:raise Fault('本机未安装 FFmpeg 或 FFprobe。',503)
        identity=body.get('projectId')
        if not isinstance(identity,str):raise Fault('请先保存当前画布。')
        project=store.read(identity)
        if type(body.get('revision')) is not int or body['revision']!=project['revision']:raise Fault('画布已更新，请保存后再导出。',409)
        if not isinstance((project['document'].get('studio') or {}).get('timeline'),dict):raise Fault('当前画布没有时间线。')
        key=uuid.uuid4().hex
        with _job_lock:
            for old in list(_jobs):
                if time.monotonic()-_jobs[old].get('finished',time.monotonic())>3600:del _jobs[old]
            if any(j['store']==str(store.db) and j['state']=='running' for j in _jobs.values()):raise Fault('已有时间线正在导出。',409)
            with media.lock:
                if media.closed or media.active>=2:raise Fault('现有媒体任务正在运行。',429)
                media.active+=1
            job=dict(id=key,store=str(store.db),media=RenderMedia(media),state='running',progress=0,message='检查时间线素材')
            _jobs[key]=job
            threading.Thread(target=worker,args=(store,job,project),daemon=True).start()
            return _state(job)
    if action not in ('status','cancel'):raise Fault('未知时间线操作。',404)
    key=body.get('id')
    with _job_lock:
        job=_jobs.get(key) if isinstance(key,str) else None
        if not job or job['store']!=str(store.db):raise Fault('找不到导出任务。',404)
        if action=='cancel' and job['state']=='running' and not job.get('committing'):
            job['media'].cancel()
            job['message']='正在取消'
        return _state(job)

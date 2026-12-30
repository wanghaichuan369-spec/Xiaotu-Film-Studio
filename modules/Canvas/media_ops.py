"""Fixed local FFmpeg editing operations for registered canvas assets."""
import contextlib
import json
import math
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from store import Fault

ACTIONS=('first','last','frame','audio','trim','concat','mux')
# Demuxers which can dereference external playlists and arbitrary input protocols are excluded.
FORMATS='mov,matroska,webm,avi,mp3,wav,w64,ogg,flac,aac,aiff,m4v,h264,hevc,gif,apng,mpeg,mpegts,asf,caf,amr,ac3,au,mpc,ape,mjpeg,flv'
INPUT_OPTIONS=['-protocol_whitelist','file,pipe','-format_whitelist',FORMATS]


def executable(name):
    provided=os.environ.get('STUDIO_'+name.upper())
    if provided and Path(provided).is_file():return provided
    for directory in ('/opt/homebrew/bin','/usr/local/bin','/usr/bin'):
        p=Path(directory)/name
        if p.is_file() and os.access(p,os.X_OK):return str(p)
    return None


def duration_number(value):
    try:number=float(value)
    except (ValueError,TypeError):return 0.0
    return number if math.isfinite(number) and number>0 else 0.0


def seconds(value):
    if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or not 0<=value<=31*86400:
        raise Fault('时间需为有效的秒数。')
    return float(value)


class Media:
    def __init__(self, store):
        self.store=store
        self.ffmpeg=executable('ffmpeg')
        self.ffprobe=executable('ffprobe')
        self.lock=threading.Lock()
        self.jobs=set()
        self.active=0
        self.closed=False

    def capabilities(self):
        ready=bool(self.ffmpeg and self.ffprobe)
        return {'ffmpeg':ready,'actions':list(ACTIONS) if ready else []}

    def busy(self):
        with self.lock:return bool(self.active)

    def close(self):
        with self.lock:
            self.closed=True
            for process in self.jobs:
                with contextlib.suppress(ProcessLookupError):process.kill()

    def run(self, command, timeout=900):
        with self.lock:
            if self.closed:raise Fault('画布工具已关闭。',503)
            process=subprocess.Popen(command,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            self.jobs.add(process)
        try:
            try:output,err=process.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                process.kill();process.communicate()
                raise Fault('媒体处理超时。',422)
            if process.returncode:
                # The stderr can include real local paths. Keep details in the local log only.
                raise Fault('无法解码或输出该素材。请确认文件完整、编码受支持且磁盘空间充足。',422)
            return output
        finally:
            with self.lock:self.jobs.discard(process)

    def probe(self, path):
        data=self.run([self.ffprobe,'-v','error',*INPUT_OPTIONS,'-show_entries',
                       'format=duration:stream=index,codec_type,width,height,duration:stream_disposition=attached_pic',
                       '-of','json',str(path)],30)
        info=json.loads(data)
        streams=info.get('streams',[])
        v=next((s for s in streams if s.get('codec_type')=='video' and not s.get('disposition',{}).get('attached_pic')),None)
        a=next((s for s in streams if s.get('codec_type')=='audio'),None)
        length=duration_number(info.get('format',{}).get('duration')) or max([duration_number(s.get('duration')) for s in streams]+[0])
        return {'video':v,'audio':a,'duration':length}

    def process(self, body):
        if not self.capabilities()['ffmpeg']:raise Fault('本机未安装 FFmpeg 与 FFprobe。',503)
        action=body.get('action')
        identities=body.get('assetIds')
        if not isinstance(action,str) or action not in ACTIONS:raise Fault('不支持的媒体操作。')
        limits={'concat':(2,16),'mux':(2,2)}
        minimum,maximum=limits.get(action,(1,1))
        if not isinstance(identities,list) or not minimum<=len(identities)<=maximum:
            raise Fault('素材数量不符合操作要求。拼接需 2 至 16 段视频，声画合成需一段视频和一段音频。')
        with self.lock:
            if self.closed or self.active>=2:raise Fault('已有媒体操作在运行，请稍后重试。',429)
            self.active+=1
        try:
            paths=[self.store.resolve_asset(i) for i in identities]
            metadata=[self.probe(p) for p in paths]
            first=metadata[0]
            original=self.store.resolve_asset(identities[0],metadata=True)['name']
            stem=Path(original).stem[:128]
            prefix=[self.ffmpeg,'-hide_banner','-nostdin','-loglevel','error','-y','-filter_complex_threads','2']
            cmd=prefix[:]
            video=['-c:v','libx264','-threads','4','-pix_fmt','yuv420p','-preset','veryfast']
            audio=['-c:a','aac','-b:a','192k']
            with tempfile.TemporaryDirectory(dir=self.store.scratch) as tmp:
                if action in ('first','last','frame'):
                    if not first['video']:raise Fault('提取画面需要视频素材。')
                    label={'first':'首帧','last':'尾帧','frame':'取帧'}[action]
                    output=Path(tmp)/(stem+'-'+label+'.png')
                    t=seconds(body.get('time',0)) if action=='frame' else 0
                    if t and first['duration'] and t>=first['duration']:raise Fault('取帧时间超出素材范围。')
                    cmd += INPUT_OPTIONS
                    if action=='last' and first['duration']>3:cmd+=['-sseof','-3']
                    elif t:cmd+=['-ss',str(t)]
                    cmd+=['-i',str(paths[0]),'-map','0:'+str(first['video']['index']),'-an','-sn','-dn']
                    cmd+=['-fps_mode','passthrough','-update','1'] if action=='last' else ['-frames:v','1']
                    cmd+=['-threads','2',str(output)]
                    self.run(cmd)
                    if not output.exists() and action=='last' and '-sseof' in cmd:
                        index=cmd.index('-sseof')
                        self.run(cmd[:index]+cmd[index+2:])
                elif action=='audio':
                    if not first['audio']:raise Fault('素材没有音轨。')
                    output=Path(tmp)/(stem+'-音轨.m4a')
                    self.run(cmd+INPUT_OPTIONS+['-i',str(paths[0]),'-map','0:a:0','-vn',*audio,'-movflags','+faststart',str(output)])
                elif action=='trim':
                    start,end=seconds(body.get('start')),seconds(body.get('end'))
                    if end<=start or first['duration'] and (start>=first['duration'] or end>first['duration']+0.05):raise Fault('裁剪范围超出素材时长。')
                    ext='.mp4' if first['video'] else '.m4a'
                    output=Path(tmp)/(stem+'-裁剪'+ext)
                    cmd+=INPUT_OPTIONS+['-ss',str(start),'-i',str(paths[0]),'-t',str(end-start)]
                    if first['video']:
                        cmd+=['-map','0:'+str(first['video']['index']),'-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2',*video]
                    if first['audio']:cmd+=['-map','0:a:0',*audio]
                    if not first['audio'] and not first['video']:raise Fault('素材缺少可裁剪的音视频流。')
                    self.run(cmd+['-movflags','+faststart',str(output)])
                elif action=='mux':
                    if not first['video'] or first['duration']<=0 or not metadata[1]['audio']:
                        raise Fault('声画合成需要有时长的视频和一条可读取的音轨。')
                    output=Path(tmp)/(stem+'-声画合成.mp4')
                    for p in paths:cmd+=INPUT_OPTIONS+['-i',str(p)]
                    cmd+=['-map','0:'+str(first['video']['index']),'-map','1:a:0',
                          '-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-af','apad','-t',str(first['duration']),
                          *video,*audio,'-movflags','+faststart',str(output)]
                    self.run(cmd)
                else:
                    if any(not m['video'] or m['duration']<=0 for m in metadata):raise Fault('请使用有可读取时长的视频进行拼接。')
                    output=Path(tmp)/(stem+'-拼接.mp4')
                    # Use one common frame size, frame rate and sample layout; preserve aspect ratio.
                    width,height=int(first['video']['width']),int(first['video']['height'])
                    factor=min(1,1920/max(width,height))
                    w,h=max(2,int(width*factor)//2*2),max(2,int(height*factor)//2*2)
                    sound=any(m['audio'] for m in metadata)
                    filters=[];labels=[]
                    for i,(path,m) in enumerate(zip(paths,metadata)):
                        cmd+=INPUT_OPTIONS+['-i',str(path)]
                        filters.append('[%d:%d]setpts=PTS-STARTPTS,scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v%d]'%(i,m['video']['index'],w,h,w,h,i))
                        labels.append('[v%d]'%i)
                        if sound:
                            length='%.6f'%m['duration']
                            af='[%d:%d]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,apad'%(i,m['audio']['index']) if m['audio'] else 'anullsrc=r=48000:cl=stereo'
                            filters.append(af+',atrim=duration='+length+'[a%d]'%i)
                            labels.append('[a%d]'%i)
                    filters.append(''.join(labels)+'concat=n=%d:v=1:a=%d[outv]'%(len(paths),int(sound))+('[outa]' if sound else ''))
                    cmd+=['-filter_complex',';'.join(filters),'-map','[outv]',*video]
                    if sound:cmd+=['-map','[outa]',*audio]
                    self.run(cmd+['-movflags','+faststart',str(output)],3600)
                if not output.is_file() or not output.stat().st_size:raise Fault('该时间点没有可输出的画面。',422)
                return self.store.import_result(output)
        finally:
            with self.lock:self.active-=1

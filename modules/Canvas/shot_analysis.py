"""Local scene-change detection and representative video frames for shot review."""
import math
from pathlib import Path
import re
import tempfile
import threading

from media_ops import INPUT_OPTIONS, seconds
from store import Fault


class ShotAnalysis:
    def __init__(self,store,media):
        self.store=store
        self.media=media
        self.lock=threading.Lock()
        self.running=False
        self.closed=False

    def busy(self):
        with self.lock:return self.running

    def close(self):
        with self.lock:self.closed=True

    def request(self,action,p):
        if action!='detect':raise Fault('未知拉片操作。',404)
        if not isinstance(p,dict):raise Fault('请求无效。')
        if not self.media.capabilities()['ffmpeg']:raise Fault('镜头检测需要本机 FFmpeg 和 FFprobe。',503)
        project=self.store.read(p.get('projectId'))
        ident=p.get('nodeId')
        n=next((v for v in project['document'].get('nodes',[]) if v.get('id')==ident),None)
        if not n or n.get('type')!='video' or not n.get('assetId'):raise Fault('请选择已保存了本地素材的视频节点。')
        key=n['assetId'];path=self.store.resolve_asset(key)
        threshold=p.get('threshold',.25)
        if type(threshold) not in (int,float) or not math.isfinite(threshold) or not .01<=threshold<=.99:raise Fault('阈值应在 0.01 至 0.99 之间。')
        gap=seconds(p.get('minLength',.25))
        if gap>10:raise Fault('请把最短镜头设为 0 至 10 秒。')
        with self.lock:
            if self.closed:raise Fault('拉片工具已退出。',503)
            if self.running:raise Fault('已有镜头检测正在进行。',409)
            self.running=True
        taken=False
        try:
            with self.media.lock:
                if self.media.closed or self.media.active>=2:raise Fault('已有媒体操作在运行，请稍后重试。',429)
                self.media.active+=1;taken=True
            info=self.media.probe(path)
            if not info['video'] or not info['duration']:raise Fault('未检测到有时长的视频轨道。',422)
            length=info['duration']
            start=seconds(p.get('start',0))
            end=length if p.get('end') is None else min(seconds(p['end']),length)
            if start>=end:raise Fault('起点须早于终点且在素材范围内。')
            stream='0:'+str(info['video']['index'])
            prefix=[self.media.ffmpeg,'-nostdin','-hide_banner','-loglevel','error','-threads','2',*INPUT_OPTIONS]
            # FFmpeg's scene score compares adjacent decoded frames. Keep fractional PTS.
            detector=("setpts=PTS-STARTPTS,scale=w='min(320,iw)':h=-2,"
                      "select='gt(scene,"+str(float(threshold))+")',metadata=mode=print:file=-")
            raw=self.media.run(prefix+['-ss',str(start),'-t',str(end-start),'-i',str(path),'-map',stream,'-an','-sn','-dn',
                                      '-vf',detector,'-f','null','-'],3600)
            matches=re.finditer(rb'pts_time:([0-9.eE+\-]+)\s+lavfi\.scene_score=([0-9.eE+\-]+)',raw)
            boundaries=[(start,None)]
            for match in matches:
                t=float(match[1])+start;score=float(match[2])
                if not math.isfinite(t) or not math.isfinite(score):continue
                if t-boundaries[-1][0]>=max(.0001,gap) and end-t>=max(.0001,gap):boundaries.append((t,score))
                if len(boundaries)>300:raise Fault('此范围含超过 300 个候选镜头。请缩短时间范围或提高阈值。',422)
            shots=[]
            stem=Path(self.store.resolve_asset(key,metadata=True)['name']).stem[:70]
            with tempfile.TemporaryDirectory(dir=self.store.scratch) as directory:
                for index,(a,score) in enumerate(boundaries):
                    with self.lock:
                        if self.closed:raise Fault('拉片工具已退出。',503)
                    b=boundaries[index+1][0] if index+1<len(boundaries) else end
                    point=(a+b)/2
                    out=Path(directory)/f'{index+1}.jpg'
                    cmd=['-map',stream,'-an','-sn','-dn','-frames:v','1','-vf',"scale=w='min(448,iw)':h=-2",
                         '-threads','2','-q:v','4','-update','1','-y',str(out)]
                    self.media.run(prefix+['-ss',str(point),'-i',str(path),*cmd],90)
                    if not out.exists() or not out.stat().st_size:
                        point=a
                        self.media.run(prefix+['-ss',str(point),'-i',str(path),*cmd],90)
                    shot=dict(number=index+1,start=round(a,6),end=round(b,6),duration=round(b-a,6),score=score,
                              sampleTime=round(point,6),shotSize='',camera='',dialogue='',visual='')
                    if out.exists() and out.stat().st_size:
                        asset=self.store.import_result(out,name=f'{stem}-镜{index+1:03d}-{point:.2f}s.jpg')
                        shot.update(assetId=asset['id'],asset=asset)
                    shots.append(shot)
            return dict(version=1,nodeId=ident,sourceId=key,title=n.get('title') or stem,duration=length,start=start,end=end,
                        threshold=threshold,minLength=gap,hasAudio=bool(info['audio']),shots=shots)
        finally:
            if taken:
                with self.media.lock:self.media.active-=1
            with self.lock:self.running=False

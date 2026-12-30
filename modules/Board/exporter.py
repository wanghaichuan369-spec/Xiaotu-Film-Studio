"""Storyboard H.264 export using the editor's drawing code and native WebKit."""
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import sys
import subprocess
import tempfile
import unicodedata

PROTECTED = re.compile(r'别[\s_-]*动|別[\s_-]*動|別[\s_-]*动|别[\s_-]*動|勿[\s_-]*动|不要[\s_-]*动|請勿[\s_-]*動|do[\s_-]*not[\s_-]*touch',re.I)
def _check_image(path):
    if not path.is_absolute() or '..' in path.parts or any(PROTECTED.search(unicodedata.normalize('NFKC',s)) for s in path.parts):
        raise ValueError('参考图位于已跳过的目录')
    parent=Path(path.anchor)
    for name in path.parts[1:]:
        parent=parent/name
        if parent.is_symlink():
            raise ValueError('参考图路径包含链接，请选择原始图片')
    if not path.is_file(): raise FileNotFoundError('参考图暂不可用')
    if path.suffix.lower() not in {'.png','.jpg','.jpeg','.webp','.gif','.tif','.tiff','.heic','.heif','.avif','.bmp'}:
        raise ValueError('不支持的参考图格式')

def _read_exact(stream,count):
    data=bytearray()
    while len(data)<count:
        value=stream.read(count-len(data))
        if not value: break
        data.extend(value)
    return bytes(data)

def render_mp4(shot,output_path,assets_dir,image_path=None,fps=24,width=1280,height=720,progress=None):
    """Encode one shot into output_path. progress(fraction) is optional; errors preserve earlier output."""
    width,height,fps=int(width),int(height),int(fps)
    if min(width,height)<64 or max(width,height)>3840 or width%2 or height%2 or not 1<=fps<=60:
        raise ValueError('输出尺寸须为 64 至 3840 间的偶数，帧率须为 1 至 60')
    duration=float(shot.get('duration',4))
    if not math.isfinite(duration) or not .25<=duration<=3600: raise ValueError('单镜头时长须在 0.25 至 3600 秒间')
    n=max(1,math.floor(duration*fps+0.5))
    output_path=Path(output_path).absolute()
    assets_dir=Path(assets_dir)
    ffmpeg=os.environ.get('STUDIO_FFMPEG') or next((str(p) for p in (Path('/opt/homebrew/bin/ffmpeg'),Path('/usr/local/bin/ffmpeg'),assets_dir/'ffmpeg') if p.is_file()),None) or shutil.which('ffmpeg')
    if not ffmpeg: raise RuntimeError('缺少本机 H.264 编码器 ffmpeg')
    def asset(name):
        for folder in (assets_dir,assets_dir/'ui',assets_dir/'static',Path(__file__).absolute().parent):
            p=folder/name
            if p.is_file():return p.absolute()
        raise FileNotFoundError('缺少导出资源 '+name)
    output_path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.board-export-',dir=output_path.parent) as tmp:
        root=Path(tmp).absolute()
        scripts=['motion.js','renderer.js']
        scripts=['stage-anim.js','stage-paths.js','stage-pose.js','stage-models.js','gait-cycles.js','gait.js']+scripts
        for name in scripts:
            shutil.copyfile(asset(name),root/name)
        head='<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; img-src \'self\' data:">'
        tags=''.join('<script src="'+name+'"></script>' for name in scripts)
        (root/'frames.html').write_text('<!doctype html>'+head+'<canvas></canvas>'+tags,encoding='utf-8')
        (root/'shot.json').write_text(json.dumps(shot,ensure_ascii=False,allow_nan=False),encoding='utf-8')
        if image_path:
            image_path=Path(image_path).absolute()
            _check_image(image_path)
            ext=image_path.suffix.lower()
            if ext in ('.heic','.heif','.avif','.bmp'):
                result=subprocess.run([ffmpeg,'-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',str(image_path),'-frames:v','1',str(root/'reference.png')],capture_output=True,timeout=90)
                if result.returncode:raise ValueError('无法读取参考图')
            else:
                dest=root/('reference'+('.tiff' if ext=='.tif' else ext));shutil.copyfile(image_path,dest)
        encoded=root/'encoded.mp4'
        command=[ffmpeg,'-hide_banner','-loglevel','error','-nostdin','-y','-framerate',str(fps),'-f','image2pipe','-c:v','mjpeg','-i','pipe:0','-an','-vf','scale=in_range=full:out_range=tv','-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-preset','veryfast','-threads','3','-movflags','+faststart',str(encoded)]
        with (root/'webkit.log').open('wb') as wklog,(root/'encode.log').open('wb') as enclog:
            wk=None;encoder=None
            try:
                worker=([sys.executable,'-I','-B',str(Path(os.environ['STUDIO_TOOLS'])/'BoardFrameWorker.py')]
                        if os.name=='nt' else [str(asset('BoardFrameWorker'))])
                wk=subprocess.Popen([*worker,str(root),str(width),str(height),str(n)],stdout=subprocess.PIPE,stderr=wklog)
                encoder=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=enclog)
                for i in range(n):
                    header=_read_exact(wk.stdout,4)
                    if len(header)!=4: raise RuntimeError('WebKit 未能完成分镜帧渲染')
                    length=struct.unpack('>I',header)[0]
                    if not 200<=length<=32*1024*1024: raise RuntimeError('收到无效的视频帧')
                    frame=_read_exact(wk.stdout,length)
                    if len(frame)!=length:raise RuntimeError('视频帧传输中断')
                    encoder.stdin.write(frame)
                    if progress:progress((i+1)/(n+1))
                encoder.stdin.close()
                if wk.wait(timeout=30) or encoder.wait(timeout=max(180,round(duration*.35))):raise RuntimeError('视频编码未完成')
                if not encoded.is_file() or encoded.stat().st_size<500:raise RuntimeError('视频导出文件为空')
                os.replace(encoded,output_path)
                if progress:progress(1.0)
            except Exception as exc:
                tail=' '.join((root/s).read_text(encoding='utf8',errors='replace')[-400:] for s in ('webkit.log','encode.log')).strip()
                if tail:raise RuntimeError(str(exc)+' '+tail) from exc
                raise
            finally:
                for proc in (wk,encoder):
                    if proc and proc.poll() is None:
                        proc.kill()
                        proc.wait()
                if wk and wk.stdout:wk.stdout.close()
                if encoder and encoder.stdin and not encoder.stdin.closed:
                    try:encoder.stdin.close()
                    except BrokenPipeError:pass
    return output_path

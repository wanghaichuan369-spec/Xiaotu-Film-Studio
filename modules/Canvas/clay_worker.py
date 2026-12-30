"""Offline depth, motion-compensated stabilization, relief shading and H.264 output."""
import argparse,contextlib,hashlib,json,math,os,shutil,subprocess,sys,tempfile,threading
from fractions import Fraction
from pathlib import Path
import cv2 as cv
import numpy as np
import onnxruntime as ort

MODEL=Path(__file__).resolve().with_name('models')/'depth-small.onnx'
FLAGS=getattr(subprocess,'CREATE_NO_WINDOW',0)
BASE=['-hide_banner','-nostdin','-v','error']
LOCAL=['-protocol_whitelist','file,pipe']
F32=np.float32
class Problem(Exception):pass
def log(**items):
    print(json.dumps(items,ensure_ascii=False),flush=True)
def program(name):
    configured=os.getenv('STUDIO_'+name.upper())
    for exe in [configured,Path(__file__).resolve().parents[1]/'tools'/(name+('.exe' if os.name=='nt' else '')),Path('/opt/homebrew/bin')/name,shutil.which(name)]:
        if exe and Path(exe).is_file():return str(exe)
    raise Problem('本地视频处理组件缺失。')
def check(cancel):
    if cancel.exists():raise Problem('已取消白模转换。')
def fit(w,h,limit,multiple):
    ratio=limit/max(w,h)
    return tuple(max(multiple,int(round(x*ratio/multiple))*multiple) for x in (w,h))
def inspect(path,edge):
    msg=subprocess.check_output([program('ffprobe'),'-v','error',*LOCAL,'-show_streams','-show_format','-of','json',str(path)],
         stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=40,creationflags=FLAGS)
    data=json.loads(msg)
    v=next((s for s in data['streams'] if s['codec_type']=='video' and not s.get('disposition',{}).get('attached_pic')),None)
    if not v:raise Problem('此素材没有可用的视频轨。')
    w,h=int(v['width']),int(v['height'])
    try:w=round(w*float(Fraction(v['sample_aspect_ratio'].replace(':','/')))) or w
    except (KeyError,ValueError,ZeroDivisionError):pass
    turn=next((s.get('rotation') for s in v.get('side_data_list',[]) if 'rotation'in s),v.get('tags',{}).get('rotate',0))
    if round(float(turn)/90)%2:w,h=h,w
    for tag in ('avg_frame_rate','r_frame_rate'):
        try:
            fps=Fraction(v[tag])
            if 0<fps<=240:break
        except (KeyError,ValueError,ZeroDivisionError):pass
    else:raise Problem('视频帧率不可用。')
    if min(w,h)<2 or max(w/h,h/w)>16:raise Problem('不支持此画面比例。')
    return fit(w,h,min(edge,max(w,h)),2),fps,any(s['codec_type']=='audio' for s in data['streams']),v['index']

def resize(img,shape,how=cv.INTER_LINEAR):
    return cv.resize(img,shape,interpolation=how)
def blur(mat,r):
    return cv.GaussianBlur(mat,(0,0),r)
class Clay:
    def __init__(self,w,h):
        with MODEL.open('rb') as f:
            digest=hashlib.sha256()
            for data in iter(lambda:f.read(2**20),b''):digest.update(data)
        if digest.hexdigest()!='afb6a5c28f3b6bf1618c6e43f02073ef9dfdc70e937502d51603e57b0a1df10c':
            raise Problem('深度模型校验未通过，请重新安装。')
        cv.setNumThreads(2)
        ort.disable_telemetry_events()
        opt=ort.SessionOptions();opt.intra_op_num_threads=min(5,os.cpu_count() or 2);opt.inter_op_num_threads=1
        opt.add_session_config_entry('session.intra_op.allow_spinning','0')
        self.session=ort.InferenceSession(str(MODEL),sess_options=opt,providers=['CPUExecutionProvider'])
        self.params=ort.RunOptions()
        self.net=fit(w,h,518 if max(w,h)>1080 else 392,14)
        self.flow=fit(w,h,256,2)
        self.shade=fit(w,h,min(780,max(w,h)),2)
        self.shape=(w,h)
        self.y,self.x=np.indices(self.flow[::-1],dtype=F32)
        self.prev=None
        self.mean=np.array([.485,.456,.406],F32)
        self.scale=np.array([.229,.224,.225],F32)
    def paint(self,frame):
        rgb=resize(frame,self.net,cv.INTER_AREA).astype(F32)
        feed=np.ascontiguousarray(((rgb/255.-self.mean)/self.scale).transpose(2,0,1)[None])
        pred=self.session.run(None,{'pixel_values':feed},self.params)[0][0]
        if not np.isfinite(pred).all():raise Problem('无法估算画面深度。')
        a,b=np.percentile(pred,[1,99])
        z=np.clip((pred-F32(a))/F32(max(b-a,.15)),0,1)
        small=cv.cvtColor(resize(frame,self.flow,cv.INTER_AREA),cv.COLOR_RGB2GRAY)
        # Reverse flow reprojects the previous depth onto the current frame.
        # Texture mismatch and disocclusion suppress history, as do cuts.
        if self.prev is not None and cv.absdiff(self.prev,small).mean()<46:
            flow=cv.calcOpticalFlowFarneback(small,self.prev,None,.5,3,15,3,5,1.1,0)
            x=self.x+flow[:,:,0];y=self.y+flow[:,:,1]
            warped=cv.remap(self.prev,x,y,cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE)
            err=cv.absdiff(small,warped)
            if err.mean()<24:
                cu=resize(flow,self.net)
                mx=self.grid[0]+cu[:,:,0]*(self.net[0]/self.flow[0])
                my=self.grid[1]+cu[:,:,1]*(self.net[1]/self.flow[1])
                old=cv.remap(self.depth,mx,my,cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE)
                reliable=np.maximum(0,1-resize(err,self.net).astype(F32)/44)
                # Align relative depth scale between frames, in well tracked areas.
                region=(reliable>.8)&(np.abs(old-z)<.16)
                if region.sum()>z.size*.25:
                    off=np.median((old-z)[region])
                    z=z+F32(np.clip(off,-.035,.035)*.58)
                weight=np.clip(1-np.abs(old-z)*6,0,1)*reliable
                z+=weight*(old-z)*.72
        if self.prev is None:
            yy,xx=np.indices(z.shape,dtype=F32);self.grid=(xx,yy)
        self.prev=small;self.depth=z
        # Diffuse plaster, soft occlusion at recesses and a broad overhead key.
        Z=resize(cv.bilateralFilter(z,5,.055,2.),self.shade,cv.INTER_CUBIC)
        gray=cv.cvtColor(frame,cv.COLOR_RGB2GRAY)
        lum=resize(gray,self.shade,cv.INTER_AREA).astype(F32)/255.
        guide=cv.bilateralFilter(lum,5,.10,2)
        norm=blur(Z,1.45)+.0038*guide
        k=max(self.shade)*.050
        gx=cv.Sobel(norm,cv.CV_32F,1,0,ksize=3,scale=k)
        gy=cv.Sobel(norm,cv.CV_32F,0,1,ksize=3,scale=k)
        slope=gx*gx+gy*gy
        # Occluding silhouettes are depth steps. Treating those steps as surfaces
        # creates an artificial dark outline. Shade each side separately.
        reject=1/(1+(slope/2.5)**2)
        gx*=reject;gy*=reject
        length=np.sqrt(1+gx*gx+gy*gy)
        key=(.45*gx+.62*gy+.64)/length
        fill=np.clip((-.48*gx-.12*gy+.46)/length,0,1)
        ao=np.maximum(0,resize(blur(resize(Z,(max(3,self.shade[0]//5),max(3,self.shade[1]//5))),2.8),self.shade)-Z)
        relief=guide-blur(guide,2.4)
        # Most source albedo is removed; retain broad illumination and limited local form cues.
        coarse=resize(blur(resize(guide,(max(4,self.shade[0]//8),max(4,self.shade[1]//8))),5.6),self.shade)
        form=36*np.tanh((guide-coarse)*3.1)
        light=112+np.clip(key,-.18,1)*79+fill*29+Z*42+np.clip(guide-.45,-.45,.55)*48+form
        light-=np.minimum(ao*162,24)
        light+=np.clip(relief*33,-10,9)
        light=resize(blur(light,.81),self.shape,cv.INTER_CUBIC)
        detail=cv.subtract(gray,blur(gray,1.4),dtype=cv.CV_32F)
        return np.clip(light+np.clip(detail*.16,-8,7),23,248).astype(np.uint8)

def convert(args):
    source=args.input.resolve(strict=True)
    destination=args.output
    if destination.exists() or destination.is_symlink():raise Problem('输出位置已有文件。')
    if not all(map(math.isfinite,(args.duration,args.start))) or args.duration<=0 or args.start<0:raise Problem('入点或时长无效。')
    check(args.cancel)
    (w,h),fps,hasAudio,index=inspect(source,args.long_edge)
    ff=program('ffmpeg')
    seconds=str(args.duration);rate=str(fps)
    count=max(1,round(float(fps)*args.duration))
    log(progress=.01,message='正在载入白模光照组件')
    render=Clay(w,h)
    check(args.cancel)
    source_args=[*LOCAL,'-ss',str(args.start),'-t',seconds,'-i',str(source)]
    dec=[ff,*BASE,'-xerror',*source_args,'-map',f'0:{index}','-an','-vf',f'fps={rate}:round=near,scale={w}:{h}:flags=bicubic,setsar=1','-pix_fmt','rgb24','-threads','2','-f','rawvideo','pipe:1']
    enc=[ff,*BASE,'-f','rawvideo','-pix_fmt','gray','-s',f'{w}x{h}','-framerate',rate,'-i','pipe:0']
    if hasAudio:enc.extend(source_args)
    enc+=['-map','0:v:0']
    if hasAudio:enc+=['-map','1:a:0','-c:a','aac','-b:a','192k']
    enc+=['-c:v','libx264','-preset','veryfast','-crf','17','-threads','3','-pix_fmt','yuv420p','-movflags','+faststart','-t',seconds,'-n',str(destination)]
    children=[];finished=threading.Event()
    def stop():
        render.params.terminate=True
        for p in children:
            if p.poll() is None:
                with contextlib.suppress(OSError):p.terminate()
    def monitor():
        while not finished.wait(.17):
            if args.cancel.exists():stop();return
    try:
        flags={'stderr':subprocess.DEVNULL,'creationflags':FLAGS}
        decoder=subprocess.Popen(dec,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,**flags);children.append(decoder)
        encoder=subprocess.Popen(enc,stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,**flags);children.append(encoder)
        threading.Thread(target=monitor,daemon=True).start()
        i=0
        while True:
            check(args.cancel)
            data=decoder.stdout.read(w*h*3)
            if not data:break
            if len(data)!=w*h*3:raise Problem('读取视频帧不完整。')
            frame=np.frombuffer(data,np.uint8).reshape(h,w,3)
            result=render.paint(frame)
            check(args.cancel)
            encoder.stdin.write(result.tobytes());i+=1
            if i==1 or i%3==0:log(progress=min(.985,.03+.95*i/count),message='白模渲染 · 已处理 '+str(i)+' 帧')
        decoder.stdout.close()
        encoder.stdin.close()
        if decoder.wait(timeout=25) or encoder.wait(timeout=60) or not i or not destination.is_file():
            raise Problem('视频解码或导出失败，请检查可用磁盘空间和格式。')
        check(args.cancel)
        log(progress=1,message='白模视频已生成',frames=i,done=True)
    finally:
        finished.set();stop()
        for proc in children:
            try:proc.wait(timeout=3)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()

def main():
    sys.stdout.reconfigure(encoding='utf-8',errors='replace')
    p=argparse.ArgumentParser()
    for n in ['input','output','cancel']:p.add_argument('--'+n,type=Path,required=True)
    p.add_argument('--long-edge',type=int,choices=[720,1080,1440,1920],default=1080)
    p.add_argument('--start',type=float,default=0)
    p.add_argument('--duration',type=float,required=True)
    a=p.parse_args()
    existed=a.output.exists() or a.output.is_symlink()
    try:convert(a);return 0
    except Exception as exc:
        if not existed and a.output.parent==a.cancel.parent:
            with contextlib.suppress(OSError):a.output.unlink()
        error='已取消白模转换。' if a.cancel.exists() else (str(exc) if isinstance(exc,Problem) else '本地白模转换失败，请检查视频格式及处理组件。')
        log(error=error)
        return 1
if __name__=='__main__':sys.exit(main())


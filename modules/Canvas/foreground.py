"""Use Vision where available, with a local edge-segmentation fallback."""
from pathlib import Path
import os
import tempfile
from store import Fault

def segment(source,output):
    import cv2
    import numpy as np
    from PIL import Image,ImageOps
    with Image.open(source) as im:
        if im.width*im.height>36000000 or min(im.size)<12:
            raise Fault('请选择至少 12 像素且不超过 3600 万像素的图像。',422)
        full=ImageOps.exif_transpose(im).convert('RGBA')
    small=full.convert('RGB')
    small.thumbnail((1120,1120))
    w,h=small.size
    if min(w,h)<10:raise Fault('图像过窄，请使用手动选区。',422)
    edge=max(2,round(min(w,h)*.025))
    rect=(edge,edge,w-edge*2,h-edge*2)
    mask=np.zeros((h,w),np.uint8)
    pixels=cv2.cvtColor(np.asarray(small),cv2.COLOR_RGB2BGR)
    cv2.grabCut(pixels,mask,rect,np.zeros((1,65),np.float64),np.zeros((1,65),np.float64),4,cv2.GC_INIT_WITH_RECT)
    matte=np.isin(mask,[cv2.GC_FGD,cv2.GC_PR_FGD]).astype(np.uint8)*255
    if not matte.any():raise Fault('主体与背景过于接近，请在焦点编辑中使用选区抠图。',422)
    alpha=Image.fromarray(cv2.GaussianBlur(matte,(3,3),.65)).resize(full.size,Image.Resampling.LANCZOS)
    full.putalpha(Image.fromarray(np.minimum(np.asarray(full.getchannel('A')),np.asarray(alpha))))
    full.save(output)

def cutout(store,media,body):
    aid=body.get('assetId')
    info=store.resolve_asset(aid,metadata=True)
    if not info['type'].startswith('image/'):raise Fault('请使用图片素材。')
    tool=Path(__file__).with_name('foreground-mask')
    with media.lock:
        if media.closed or media.active>=2:raise Fault('已有素材在处理中。',429)
        media.active+=1
    try:
        with tempfile.TemporaryDirectory(dir=store.scratch) as directory:
            output=Path(directory)/'subject.png'
            source=store.resolve_asset(aid)
            if os.name!='nt' and tool.is_file():
                try:media.run([str(tool),str(source),str(output)],120)
                except (OSError,Fault):segment(source,output)
            else:segment(source,output)
            return store.import_result(output,Path(info['name']).stem+'-主体.png')
    finally:
        with media.lock:media.active-=1

"""Fixed local modeling recipes and a data-only handoff to Blender."""
import json, math, subprocess, tempfile, os
from pathlib import Path

def validate_mesh(m):
    if not isinstance(m,dict):raise ValueError('模型格式无效')
    p=m.get('points');f=m.get('faces')
    if not isinstance(p,list) or not isinstance(f,list) or not 1<=len(p)<=6000 or not 1<=len(f)<=8000:raise ValueError('模型规模超出支持范围')
    for v in p:
        if not isinstance(v,list) or len(v)!=3 or not all(type(n) in (float,int) and -1000<n<1000 for n in v):raise ValueError('模型坐标无效')
    for v in f:
        if not isinstance(v,list) or len(v)!=3 or not all(type(n)==int and 0<=n<len(p) for n in v):raise ValueError('模型三角面无效')

def model(root,a):
    kind=a.get('kind')
    if kind not in ('plate','arch'):raise ValueError('请选择内置布景')
    mesh=json.loads((root/(kind+'.mesh.json')).read_bytes())
    validate_mesh(mesh)
    return mesh

def blend(root,out,rig,progress):
    binary=Path('/Applications/Blender.app/Contents/MacOS/Blender')
    if os.name=='nt':
        folder=Path(os.environ.get('ProgramFiles','C:/Program Files'))/'Blender Foundation'
        binary=next(iter(sorted(folder.glob('Blender */blender.exe'),reverse=True)),None)
    if not binary or not binary.is_file():raise ValueError('请先在系统默认位置安装 Blender。')
    if not isinstance(rig,dict) or not 1<=len(rig.get('frames',[]))<=14400 or len(rig.get('mesh',[]))>60000:raise ValueError('单次导出支持 10 分钟内的镜头和 6 万面以内的布景')
    progress(.12)
    with tempfile.TemporaryDirectory() as d:
        data=Path(d)/'motion.json'
        data.write_text(json.dumps(rig,allow_nan=False))
        env={'PATH':'/usr/bin:/bin','HOME':d,'BLENDER_USER_RESOURCES':d,'TMPDIR':d}
        if os.name=='nt':
            env.update({k:v for k,v in os.environ.items() if k in ('SystemRoot','APPDATA','LOCALAPPDATA','TEMP','TMP','WINDIR')})
        p=subprocess.run([str(binary),'-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',str(root/'cine_blender.py'),'--',str(data),str(out)],cwd=d,env=env,capture_output=True,timeout=180)
        if p.returncode or not out.is_file():raise ValueError('Blender 未能生成工程，请检查镜头长度、场景数据和应用版本')
        progress(.98)

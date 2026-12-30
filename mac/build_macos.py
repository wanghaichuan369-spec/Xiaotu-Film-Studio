"""Rebuild the Apple silicon app from mac/, common/ and modules/. Python 3.11+."""
from pathlib import Path
import argparse,hashlib,json,os,platform,plistlib,shutil,subprocess,sys,tempfile
from concurrent.futures import ThreadPoolExecutor
from runtime import BASE,BUILD,CACHE,PY,run,fetch,sha256,cache,prepare,check,machos,sign
NAME='洗小土影视工作台'
TARGET='arm64-apple-macos13.0'
MODULES=['Library','Sound','Study','Board','Film','Canvas','Atelier','Interactive']
NATIVE={'Sound':['midi_render','probe_deep.dylib'],'Study':['bookpdf'],'Film':['ScriptText'],
        'Canvas':['foreground-mask'],'Board':['scriptpdf','BoardFrameWorker']}
HELPERS=BUILD/'helpers'
VIDEO=BUILD/'media-build'
STAGE=BUILD/'image'
APP=STAGE/(NAME+'.app')
BUNDLE='cn.xixiaotu.studio.share'
SWIFT=BASE/'host'
ORIGINAL=BASE/'native'
X264='x264-b35605ace3ddf7c1a5d67a2eb553f034aef41d55'
FFMPEG='ffmpeg-9.0.3'

def native():
    HELPERS.mkdir(exist_ok=True,parents=True)
    flags=['/usr/bin/swiftc','-O','-module-cache-path',BUILD/'swift-cache','-target',TARGET]
    for file,exe in [('bookpdf','bookpdf'),('scriptpdf','scriptpdf'),('NativeRender','BoardFrameWorker'),
                     ('ScriptText','ScriptText'),('foreground','foreground-mask')]:
        run(*flags,ORIGINAL/(file+'.swift'),'-o',HELPERS/exe)
    run('/usr/bin/clang++','-O2','-target',TARGET,'-std=c++17',ORIGINAL/'midi_render.cpp','-framework',
        'AudioToolbox','-framework','CoreFoundation','-o',HELPERS/'midi_render')
    run(*flags,*sorted(SWIFT.glob('*.swift')),'-o',HELPERS/'Studio')

def media():
    cache()
    run(sys.executable,'-B',BASE/'build_media.py',env={**os.environ,'STUDIO_MAC_BUILD':str(BUILD)})

def model_files(src):
    yield ('Canvas/models/depth-small.onnx','afb6a5c28f3b6bf1618c6e43f02073ef9dfdc70e937502d51603e57b0a1df10c',
           'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model.onnx')
    yield ('Sound/models/htdemucs_6s_fp16weights.onnx','7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869',
           'https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/49df9b6989cf2150840ea65b0bef77a2e471b678/htdemucs_6s_fp16weights.onnx')
    for obj in json.loads((src/'modules/Study/subtitle_models/manifest.json').read_text()):
        path=Path(obj['name'])
        if path.is_absolute() or '..' in path.parts or not obj['source'].startswith('https://huggingface.co/Xenova/opus-mt-'):
            raise ValueError("Invalid subtitle model manifest")
        yield ('Study/subtitle_models/'+path.as_posix(),obj['sha256'],obj['source'])

def models(src,dest=None):
    for name,expected,url in model_files(src):
        file=src/'modules'/name
        if not file.is_file() or sha256(file)!=expected:
            file=fetch('model-'+expected,expected,url)
        if dest:
            target=dest/name
            target.parent.mkdir(exist_ok=True,parents=True)
            if not target.exists() or sha256(target)!=expected:shutil.copyfile(file,target)

def notices(res):
    folder=res/'OpenSource';folder.mkdir()
    ff=BUILD/'source'/FFMPEG
    x264=BUILD/'source'/X264
    for filename in ['LICENSE.md','COPYING.GPLv2','COPYING.GPLv3','COPYING.LGPLv2.1','COPYING.LGPLv3']:
        shutil.copyfile(ff/filename,folder/('FFmpeg-'+filename))
    shutil.copyfile(x264/'COPYING',folder/'x264-COPYING.txt')
    (folder/'native').mkdir()
    shutil.copyfile(ORIGINAL/'probe_native.cpp',folder/'native/probe_native.cpp')
    buildcache=folder/'build/cache';buildcache.mkdir(parents=True)
    for name in ['x264.tar.gz',FFMPEG+'.tar.xz']:shutil.copyfile(CACHE/name,buildcache/name)
    for name in ['build_media.py','lock.json']:shutil.copyfile(BASE/name,folder/name)
    (folder/'说明.txt').write_text('本目录含 FFmpeg、x264 和媒体探测库源码。复制到可写位置后用 Xcode 命令行工具和 Python 3 执行 python3 build_media.py。Python 与扩展的许可文件在 runtime 内，离线模型的来源和许可见 Canvas/models、Sound/models 和 Study/subtitle_models。\n',encoding='utf-8')

def verify(app,src):
    res=app/'Contents/Resources'
    meta=plistlib.loads((app/'Contents/Info.plist').read_bytes())
    assert meta['CFBundleIdentifier']==BUNDLE and meta['CFBundleShortVersionString']=='2.7'
    assert meta['CFBundleVersion']=='31'
    assert meta.get('CFBundleIconFile')=='Studio.icns'
    assert sha256(res/'Studio.icns')==sha256(SWIFT/'Studio.icns')
    assert (res/'Studio.icns').read_bytes()[:4]==b'icns'
    run('/usr/bin/codesign','--verify','--deep','--strict',app)
    check(res/'runtime')
    for f in machos(app):
        if not os.access(f,os.X_OK):raise ValueError('Missing executable permission: '+str(f))
    for name,expected,_ in model_files(src):
        if sha256(res/name)!=expected:raise ValueError('Incomplete model: '+name)
    sites=json.loads((res/'Study/ui/sites.json').read_text(encoding='utf-8'))
    host=(app/'Contents/MacOS/XiaoTuStudio').read_bytes()
    for title,url in [('WorkRally','https://workrally.qq.com/'),('MOKE AIGC','https://www.mokeaigc.ai/')]:
        if sum(site['title']==title and site['url']==url for site in sites)!=1 or url.encode('ascii') not in host:
            raise ValueError('Website entry does not match: '+title)
    mark=(res/'Library/ui/studio-mark.png').read_bytes()
    assert mark.startswith(bytes.fromhex('89504e470d0a1a0a')) and mark[16:24]==bytes.fromhex('0000008000000080')
    assert 'src="/studio-mark.png"' in (res/'Library/ui/index.html').read_text(encoding='utf-8')
    assert '/studio-mark.png' in (res/'Library/server.py').read_text(encoding='utf-8')
    for name in ['Library/server.py','Library/ui/library.js','Board/server.py','Board/ui/skill-library.js']:
        if '/api/skills/scan' not in (res/name).read_text(encoding='utf-8'):
            raise ValueError('Missing skill scan endpoint: '+name)
    for name in ['common/skill_scan.py','common/skill_files.py','Board/studio_skills.py','Library/ui/studio-mark.png','common/locale.js','common/locale-en.json','common/ambient.js','common/canvas_mcp.py','Interactive/ui/ExportRecovery.js',
                 'Interactive/ui/index.html','Atelier/ui/index.html','Atelier/LICENSE','Study/ui/sites.json','Study/ui/caption-overlay.js',
                 'Sound/models/NOTICE.txt','Canvas/models/NOTICE.txt','Study/subtitle_models/NOTICE.txt','Study/subtitle_models/LICENSE-Apache-2.0.txt']:
        if not (res/name).is_file() or sha256(res/name)!=sha256((src if name.startswith('common/') else src/'modules')/name):
            raise ValueError('Missing or changed: '+name)
    for module in MODULES:
        entry={'Interactive':'ui/index.html','Sound':'backend.py'}.get(module,'server.py')
        if not (res/module/entry).is_file():raise ValueError('Missing entry: '+module)
    with tempfile.TemporaryDirectory(dir=BUILD) as t:
        sample=Path(t)/'test.mp4'
        run(res/'tools/ffmpeg','-v','error','-f','lavfi','-i','color=c=teal:s=160x90:d=0.5:r=24',
            '-pix_fmt','yuv420p','-c:v','libx264',sample)
        run(res/'tools/ffprobe','-v','error','-select_streams','v','-show_entries','stream=codec_name,nb_frames,width,height',sample)

def assemble(src):
    if not (src/'modules/Atelier/ui/index.html').is_file():raise ValueError('Build the bundled Atelier frontend first.')
    if STAGE.is_symlink() or (STAGE.exists() and not APP.is_dir()):raise ValueError('Unexpected staging directory')
    if STAGE.exists():shutil.rmtree(STAGE)
    contents=APP/'Contents';res=contents/'Resources'
    res.mkdir(parents=True);(contents/'MacOS').mkdir()
    shutil.copy(HELPERS/'Studio',contents/'MacOS/XiaoTuStudio')
    shutil.copyfile(SWIFT/'Info.template.plist',contents/'Info.plist')
    shutil.copyfile(SWIFT/'Studio.icns',res/'Studio.icns')
    for name in [*MODULES,'common']:
        folder=src/'common' if name=='common' else src/'modules'/name
        exclusions=['.git','.DS_Store','__pycache__','*.pyc','*.pyo','.env*','*.sqlite*','*.log','*.map','node_modules','*.db','*.bak','*~']
        if name!='Atelier':exclusions+=['vendor','catalog.json','seed','refcards','covers','*.onnx','*.spm']
        exclusions+=NATIVE.get(name,[])
        def ignore(directory,files):
            result=shutil.ignore_patterns(*exclusions)(directory,files)
            for f in files:
                if f not in result and (Path(directory)/f).is_symlink():raise ValueError('Unexpected symlink: '+f)
            return result
        if folder.is_symlink():raise ValueError('Use a real source directory for '+name)
        shutil.copytree(folder,res/name,ignore=ignore,copy_function=shutil.copyfile)
        for exe in NATIVE.get(name,[]):
            source=(VIDEO if exe=='probe_deep.dylib' else HELPERS)/exe
            shutil.copy(source,res/name/exe)
    models(src,res)
    (res/'tools').mkdir()
    for exe in ['ffmpeg','ffprobe']:shutil.copy(VIDEO/exe,res/'tools'/exe)
    notices(res)
    with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(sign,machos(res)))
    shutil.copytree(BUILD/'runtime',res/'runtime',copy_function=shutil.copy)
    for f in res.rglob('*'):
        if f.is_symlink():raise ValueError('Unexpected link in app')
        if f.is_file() and not os.access(f,os.X_OK):f.chmod(0o644)
    run('/usr/bin/codesign','--force','--sign','-','--identifier',BUNDLE,APP)
    verify(APP,src)
    (STAGE/'Applications').symlink_to('/Applications',target_is_directory=True)
    shutil.copyfile(BASE/'INSTALL.txt',STAGE/'安装说明.txt')
    print('App verified',APP)

def disk(src):
    verify(APP,src)
    with tempfile.TemporaryDirectory(dir=BUILD) as t:
        folder=Path(t)
        dmg=folder/'tmp.dmg'
        run('/usr/bin/hdiutil','create','-quiet','-fs','HFS+','-format','UDZO','-imagekey','zlib-level=6',
            '-volname',NAME+' 2.7','-srcfolder',STAGE,dmg)
        run('/usr/bin/hdiutil','verify','-quiet',dmg)
        details=plistlib.loads(subprocess.check_output(['/usr/bin/hdiutil','attach','-readonly','-nobrowse','-noautoopen','-plist',dmg]))
        mount=Path(next(e['mount-point'] for e in details['system-entities'] if e.get('mount-point')))
        try:
            assert os.readlink(mount/'Applications')=='/Applications'
            verify(mount/APP.name,src)
        finally:run('/usr/bin/hdiutil','detach',mount)
        target=BUILD/(NAME+'-Mac-Apple芯片.dmg')
        dmg.replace(target)
        print(target,sha256(target))

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('task',choices=['download','runtime','media','native','app','verify','dmg','all'],nargs='?',default='all')
    ap.add_argument('--source-root',type=Path,default=BASE.parent,help='Directory containing common/ and modules/')
    ap.add_argument('--offline',action='store_true',help='Require existing local cache')
    args=ap.parse_args()
    if sys.version_info<(3,11) or not __debug__:raise RuntimeError('Use Python 3.11+ without -O')
    if (sys.platform,platform.machine())!=('darwin','arm64'):raise RuntimeError('Build on Apple silicon in native mode.')
    if args.offline:os.environ['STUDIO_OFFLINE']='1'
    if not (BASE/'host').is_dir():raise RuntimeError('Missing Mac sources')
    BUILD.mkdir(exist_ok=True,parents=True)
    src=args.source_root.resolve()
    task=args.task
    if task=='download':cache();models(src)
    if task in ('runtime','all'):prepare()
    if task in ('media','all'):media()
    if task in ('native','all'):native()
    if task in ('app','all'):assemble(src)
    if task=='verify':verify(APP,src)
    if task in ('dmg','all'):disk(src)
if __name__=='__main__':main()


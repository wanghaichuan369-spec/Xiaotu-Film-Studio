"""Assemble a self-contained x64 installer from the clean share modules and pinned runtimes."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import zipfile

HERE=Path(__file__).resolve().parent
BASE=Path(os.environ.get('STUDIO_WIN_DEPS',HERE/'dependencies')).resolve()
ICONS=HERE/'icons'
DEST=HERE/'release'
_out=HERE.parents[2]/'outputs' if HERE.parent.name=='distribution' and HERE.parents[1].name=='work' else HERE.parent/'outputs'
OUTPUT=Path(os.environ.get('STUDIO_OUTPUT',_out)).resolve()
NAME='洗小土影视工作台'
EXE=NAME+'.exe'
SETUP=NAME+'-Windows-x64-安装.exe'
TEMPLATES=['bridge.cjs','main.cjs','render.cjs','index.html','package.json','toolbar.cjs','worker.html','worker.js']
TEMPLATES.extend(['atelier.cjs','atelier-preload.cjs','prompt.cjs','prompt.html','cloud.cjs'])
TEMPLATES.extend(['native-strings.cjs','study-browser.cjs','study-browser.html','study-toolbar.cjs'])
MAC_ONLY={'Sculta','BoardFrameWorker','foreground-mask','ScriptText','bookpdf','scriptpdf','midi_render','probe_deep.dylib','__pycache__','.DS_Store','vendor'}
RUNTIME_EXCLUDES=shutil.ignore_patterns(*MAC_ONLY,'*.pyc','*.pyo','*.dylib','*.so','.git','*.DS_Store',
    '*.map','*~','*.log','*.sqlite*','*.db','*.bak','seed','refcards','covers','mac8-skills.json','node_modules')

def distribution_exclusions(folder,names):
    excluded=RUNTIME_EXCLUDES(folder,names)
    if Path(folder)==HERE.parent/'modules/Study':
        excluded.add('catalog.json')
    return excluded

def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def copy(src,dest):
    dest.parent.mkdir(exist_ok=True,parents=True)
    shutil.copyfile(src,dest)

def make_icon():
    images=[]
    for width in [16,24,32,48,64,96,128,256]:
        data=(ICONS/f'icon_{width}x{width}.png').read_bytes()
        if (data[:8]!=b'\x89PNG\r\n\x1a\n' or struct.unpack_from('>II',data,16)!=(width,width)
                or data[24:26]!=bytes((8,6))):
            raise ValueError(f'Expected {width}px RGBA PNG')
        images.append((width,data))
    offset=6+16*len(images)
    data=bytearray(struct.pack('<HHH',0,1,len(images)))
    for side,image in images:
        data.extend(struct.pack('<BBBBHHII',side%256,side%256,0,0,1,32,len(image),offset))
        offset+=len(image)
    (HERE/'studio.ico').write_bytes(data+b''.join(image for _,image in images))

def files(root):
    return sorted(p for p in root.rglob('*') if p.is_file())

def refresh_hosts():
    app=DEST/'resources/app'
    (DEST/'使用说明.txt').write_text((HERE/'使用说明.txt').read_text(),encoding='utf-8-sig',newline='\r\n')
    for name in TEMPLATES:
        if name.endswith(('.js','.cjs')):
            subprocess.run(['node','--check',str(HERE/name)],check=True)
        copy(HERE/name,app/name)
    overlay=(HERE.parent/'modules/Study/ui/caption-overlay.js').read_text(encoding='utf-8').strip().rstrip(';')
    loader=(HERE/'study-preload.cjs').read_text(encoding='utf-8')
    assert loader.count('/*STUDY_OVERLAY*/null')==1
    (app/'study-preload.cjs').write_text(loader.replace('/*STUDY_OVERLAY*/null','('+overlay+')'),encoding='utf-8')
    subprocess.run(['node','--check',str(app/'study-preload.cjs')],check=True)
    copy(ICONS/'icon_256x256.png',app/'studio.png')
    copy(ICONS/'drag.png',app/'drag.png')
    for f in ('launch.py','BoardFrameWorker.py'):
        copy(HERE/f,DEST/'tools'/f)
    for f in ('LICENSE','THIRD_PARTY_NOTICES.md'):
        copy(HERE/'licenses'/('Atelier-'+f),DEST/'licenses'/('Atelier-'+f))
    for source in ['common','modules']:
        target=DEST/source
        if target.exists():shutil.rmtree(target)
        shutil.copytree(HERE.parent/source,target,ignore=distribution_exclusions,symlinks=True)
    for f in [*(DEST/'modules').rglob('*.py'),*(DEST/'common').rglob('*.py'),*(DEST/'tools').glob('*.py')]:
        compile(f.read_bytes(),str(f),'exec')
    for section in ('modules','common','resources/app'):
        for f in (DEST/section).rglob('*'):
            if f.is_symlink():raise ValueError('Unexpected symbolic link: '+str(f))
            if not f.is_file():continue
            content=f.read_bytes()
            if content[:4] in (b'\xcf\xfa\xed\xfe',b'\xca\xfe\xba\xbe'):
                raise ValueError('Unexpected platform helper: '+str(f))
            if any(token.encode() in content for token in (str(Path.home()),str(HERE.parent.parent),'洗小土影视工作室')):
                raise ValueError('Release contains a development path or a stale product name: '+str(f))
    guide=json.loads((DEST/'modules/Board/skill-guide.json').read_bytes())
    assert all(not row['sources'] for row in guide['items'])
    for name in ['Study','Board','Canvas','Film','Library','Sound','Atelier','Interactive']:
        assert (DEST/'modules'/name/'ui/index.html').is_file()
    assert (DEST/'modules/Atelier/server.py').is_file()
    effect=DEST/'common/ambient.js'
    assert effect.is_file() and digest(effect)==digest(HERE.parent/'common/ambient.js')
    subprocess.run(['node','--check',str(effect)],check=True)
    ui=HERE.parent/'modules/Atelier/ui'
    for src in files(ui):
        if src.name=='.DS_Store' or src.suffix=='.map':continue
        installed=DEST/'modules/Atelier/ui'/src.relative_to(ui)
        assert installed.is_file() and digest(src)==digest(installed),src

def extract_ffmpeg():
    ffmpeg=HERE/'ffmpeg-essentials.zip'
    expected=(HERE/'ffmpeg-essentials.sha256').read_text().strip()
    assert digest(ffmpeg)==expected=='b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'
    with zipfile.ZipFile(ffmpeg) as archive:
        for entry in ['bin/ffmpeg.exe','bin/ffprobe.exe','README.txt','LICENSE']:
            path=next(i for i in archive.namelist() if i.endswith('/'+entry))
            target=DEST/'tools'/Path(entry).name if entry.startswith('bin/') else DEST/'licenses'/('FFmpeg-'+entry)
            target.parent.mkdir(parents=True,exist_ok=True)
            with archive.open(path) as source,target.open('wb') as dst:shutil.copyfileobj(source,dst)
        assert b'--enable-libx264' in (DEST/'tools/ffmpeg.exe').read_bytes()
    (DEST/'licenses/FFmpeg-source.txt').write_text(
        'FFmpeg 9.1 essentials_build, GPLv3. Unmodified standalone command-line tools.\n'
        'Binary and corresponding source/build information: https://www.gyan.dev/ffmpeg/builds/\n'
        'https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz\n'
        'https://github.com/FFmpeg/FFmpeg/tree/n9.1\n'
        'https://code.videolan.org/videolan/x264\n'
        'Archive SHA-256 '+expected+'\n')

def assemble_runtime():
    if DEST.exists():shutil.rmtree(DEST)
    DEST.mkdir(exist_ok=True,parents=True)
    make_icon()
    electron=BASE/'crosswin/electron-win64.zip'
    assert digest(electron)=='20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd'
    with zipfile.ZipFile(electron) as z:
        for entry in z.namelist():
            if entry=='resources/default_app.asar' or entry.startswith('resources/default_app.asar/'):continue
            z.extract(entry,DEST)
    original=DEST/'electron.exe'
    subprocess.run(['node',str(HERE/'brand.mjs'),str(BASE/'crosswin/buildtools/node_modules/resedit'),
                    str(original),str(DEST/EXE),str(HERE/'studio.ico')],check=True)
    original.unlink()
    shutil.copytree(BASE/'win_payload/runtime',DEST/'runtime')
    (DEST/'runtime/python313._pth').write_text('python313.zip\n.\n../vendor\n',encoding='ascii')
    wheels=json.loads((HERE/'dependencies.json').read_bytes())['wheels']
    for name,expected in wheels.items():
        wheel=HERE/'wheels'/name
        assert digest(wheel)==expected,name
        with zipfile.ZipFile(wheel) as z:
            for item in z.namelist():
                if '__pycache__' in item or '/tests/' in item or item.endswith('.pyc'):continue
                if wheel.name.startswith('msvc_runtime-') and '.data/data/' in item:
                    # Windows loads native Python extension dependencies from the
                    # executable directory. Do not change System32 or the system PATH.
                    name=Path(item).name
                    if Path(item).parent.name=='data' and name.startswith(('msvcp140','vcruntime140_threads')):
                        (DEST/'runtime'/name).write_bytes(z.read(item))
                    continue
                z.extract(item,DEST/'vendor')
        print('验证 Windows 依赖',wheel.name,digest(wheel),flush=True)
    for name in ('cv2','numpy','PIL','pypdf','onnxruntime','sentencepiece','flatbuffers','packaging','google/protobuf'):
        assert (DEST/'vendor'/name/'__init__.py').is_file()
    for dll in ('msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll'):
        assert (DEST/'runtime'/dll).is_file()
    for name in ['GeneralUser-GS.sf2','midi_render.exe']:
        copy(BASE/'win_payload/tools'/name,DEST/'tools'/name)
    for name in ['TinyMidiLoader-Zlib.txt','TinySoundFont-MIT.txt','GeneralUser-GS.txt']:
        copy(BASE/'win_payload/licenses'/name,DEST/'licenses'/name)
    copy(HERE/'SentencePiece-LICENSE.txt',DEST/'licenses/SentencePiece-LICENSE.txt')
    extract_ffmpeg()
    for exe in [EXE,'runtime/python.exe','tools/ffmpeg.exe','tools/ffprobe.exe','tools/midi_render.exe']:
        with (DEST/exe).open('rb') as f:
            assert f.read(2)==b'MZ',exe
            f.seek(60)
            f.seek(struct.unpack('<I',f.read(4))[0])
            assert f.read(6)==b'PE\x00\x00\x64\x86',exe
    print('Windows x64 桌面宿主、嵌入式 Python 和媒体工具已就绪',flush=True)

def uninstall_list():
    lines=[]
    for f in files(DEST):
        name=str(f.relative_to(DEST)).replace('/','\\').replace('$','$$')
        lines.append('Delete "$INSTDIR\\'+name+'"')
    for folder in sorted((p for p in DEST.rglob('*') if p.is_dir()),key=lambda p:len(p.parts),reverse=True):
        name=str(folder.relative_to(DEST)).replace('/','\\').replace('$','$$')
        lines.append('RMDir "$INSTDIR\\'+name+'"')
    (HERE/'installed-files.nsh').write_text('\n'.join(lines)+'\n',encoding='utf-8-sig')

def package():
    OUTPUT.mkdir(parents=True,exist_ok=True)
    uninstall_list()
    assets=Path('modules/Atelier/ui/assets')
    obsolete={}
    for version in ('2.2','2.3'):
        baseline=json.loads((HERE/f'baseline-{version}.json').read_bytes())
        obsolete[version+'.0']={'binary':baseline['工作台.exe'],'assets':{Path(name).name:checksum for name,checksum in baseline.items()
            if Path(name).parent==assets and Path(name).suffix in ('.js','.css') and not (DEST/name).exists()}}
    obsolete['2.3.0']['uninstaller']='5803a898cd4323a4bc17c660bbc4e071ab69df353cfc473838cdc0ddb7792aaf'
    (HERE/'obsolete.json').write_text(json.dumps(obsolete,ensure_ascii=False),encoding='utf-8')
    size=sum(p.stat().st_size for p in files(DEST))
    partial=HERE/'XiXiaoTu-Setup.exe'
    subprocess.run(['makensis','-V2','-DAPP_KB='+str((size+1023)//1024),'setup.nsi'],cwd=HERE,check=True)
    assert partial.stat().st_size>100_000_000
    os.replace(partial,OUTPUT/SETUP)
    print('Windows 安装器',OUTPUT/SETUP, (OUTPUT/SETUP).stat().st_size, digest(OUTPUT/SETUP),flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--prepare',action='store_true')
    parser.add_argument('--runtime-only',action='store_true')
    parser.add_argument('--package',action='store_true')
    options=parser.parse_args()
    if options.prepare or options.runtime_only:assemble_runtime()
    if options.runtime_only:sys.exit(0)
    refresh_hosts()
    if options.package:package()

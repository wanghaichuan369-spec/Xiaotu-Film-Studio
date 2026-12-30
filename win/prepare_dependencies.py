"""Prepare an isolated Windows x64 build. Local files are checked before use.
Run with --download to fetch missing dependencies and --compile-midi to build
the provided MIDI renderer. The SoundFont must always be supplied locally.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile
from build import BASE,HERE,copy,digest

manifest=json.loads((HERE/'dependencies.json').read_bytes())
def obtain(path,expected,url,download):
    if path.is_file():
        if digest(path)!=expected:raise ValueError('SHA-256 mismatch: '+str(path))
        return
    if not download:raise FileNotFoundError('Missing dependency: '+str(path))
    path.parent.mkdir(parents=True,exist_ok=True)
    address=url() if callable(url) else url
    print('Downloading',address,flush=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        source=Path(tmp)/path.name
        with urllib.request.urlopen(address,timeout=150) as reply,source.open('xb') as sink:
            if not reply.geturl().startswith('https://'):raise ValueError('Expected HTTPS')
            shutil.copyfileobj(reply,sink)
        if digest(source)!=expected:raise ValueError('SHA-256 mismatch: '+str(path))
        os.replace(source,path)
def wheel_url(name,expected):
    project,version=name.split('-')[:2]
    with urllib.request.urlopen('https://pypi.org/pypi/'+project+'/'+version+'/json',timeout=30) as data:
        info=json.load(data)
    entry=next(o for o in info['urls'] if o['filename']==name and not o.get('yanked'))
    if not entry['url'].startswith('https://files.pythonhosted.org/') or entry['digests']['sha256']!=expected:
        raise ValueError('PyPI metadata mismatch: '+name)
    return entry['url']
def prepare(args):
    payload=BASE/'win_payload'
    tools=payload/'tools'
    tools.mkdir(parents=True,exist_ok=True)
    font=manifest['soundfont']
    dest=tools/font['name']
    if args.soundfont:
        if digest(args.soundfont)!=font['sha256']:raise ValueError('Expected GeneralUser GS 2.0.3')
        if args.soundfont.resolve()!=dest.resolve():copy(args.soundfont,dest)
    if not dest.is_file() or digest(dest)!=font['sha256']:
        raise ValueError('Provide GeneralUser-GS.sf2 v2.0.3 via --soundfont, see BUILD.md')
    for file in ('GeneralUser-GS.txt','TinyMidiLoader-Zlib.txt','TinySoundFont-MIT.txt'):
        copy(HERE/'licenses'/file,payload/'licenses'/file)
    for key,path in [('electron',BASE/'crosswin/electron-win64.zip'),('python',BASE/'python.zip'),('ffmpeg',HERE/'ffmpeg-essentials.zip')]:
        item=manifest[key];obtain(path,item['sha256'],item['url'],args.download)
    for name,check in manifest['wheels'].items():
        obtain(HERE/'wheels'/name,check,lambda:wheel_url(name,check),args.download)
    with zipfile.ZipFile(BASE/'python.zip') as archive:
        for member in archive.namelist():
            if Path(member).name!=member:raise ValueError('Unexpected Python archive layout')
            target=payload/'runtime'/member
            target.parent.mkdir(parents=True,exist_ok=True)
            content=archive.read(member)
            if not target.exists():target.write_bytes(content)
            elif target.name!='python313._pth' and target.read_bytes()!=content:raise ValueError('Unexpected runtime file: '+member)
    npm=BASE/'crosswin/buildtools'
    if args.download and not (npm/'node_modules/resedit/dist/index.js').exists():
        npm.mkdir(parents=True,exist_ok=True)
        subprocess.run([shutil.which('npm') or 'npm','install','--prefix',str(npm),'--no-save','--ignore-scripts',
            '--no-fund','--no-audit','resedit@3.1.1','pe-library@2.0.3'],check=True)
    for name,version in [('resedit','3.1.1'),('pe-library','2.0.3')]:
        actual=json.loads((npm/'node_modules'/name/'package.json').read_bytes())['version']
        if actual!=version:raise ValueError(name+' should be '+version)
    exe=tools/'midi_render.exe'
    if args.compile_midi:
        if args.compiler=='zig':cc=['zig','cc','-target','x86_64-windows-gnu']
        else:cc=[args.compiler]
        subprocess.run([*cc,'-O2','-municode','-s','-o',str(exe),str(HERE/'midi/midi_render.c'),'-lm'],check=True)
    if not exe.is_file():raise FileNotFoundError('Missing '+str(exe)+'; compile with --compile-midi')
    with exe.open('rb') as f:
        f.seek(60);f.seek(int.from_bytes(f.read(4),'little'))
        if f.read(6)!=b'PE\0\0\x64\x86':raise ValueError('Expected x64 MIDI renderer')
    print('Ready: Windows x64 dependencies checked.')
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--download',action='store_true')
    parser.add_argument('--compile-midi',action='store_true')
    parser.add_argument('--compiler',default='zig',help='zig or x86_64-w64-mingw32-gcc')
    parser.add_argument('--soundfont',type=Path)
    prepare(parser.parse_args())

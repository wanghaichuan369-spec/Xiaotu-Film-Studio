"""Recreate app resources locally without accessing a user's settings or media."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess as sp
import tempfile
import urllib.request
ROOT=Path(__file__).resolve().parents[1]
REV='29e7300564350b62578f5f2e89611ba20fe450f4'
REPO='https://github.com/zhengxinlan1995-code/Atelier-Canvas.git'
A=ROOT/'atelier-upstream'

# Existing license files in public/ are copied as static assets by Vite.
# Third-party notices outside public/ need explicit copies in both desktop builds.
AUDIO={'.mp3','.ogg','.oga','.wav','.aac','.flac','.m4a','.mid','.midi','.wma','.aif','.aiff','.opus','.weba'}
EXCLUDED=AUDIO|{'.exe','.dll','.dylib'}
PROVIDER_NOTICES=('CHERRY-STUDIO-LICENSE','LOBE-ICONS-LICENSE','SOURCES.md')
CUTOUT_NOTICES=('LICENSE.md','ThirdPartyLicenses.json')
STATIC_NOTICES=(
    'photocraft/LICENSE-APACHE','photocraft/LICENSE-MIT','photocraft/NOTICE','photocraft/ATTRIBUTION.md',
    'tools/procedural-terrains/LICENSE.txt','tools/procedural-terrains/textures/terrain/pbr/ATTRIBUTION.md',
    'third-party/ds-bot/LICENSE.txt','third-party/ds-bot/NOTICE.txt',
)
# Check actual production chunks. Merely finding "Spine" in a JS filename is
# insufficient: several ordinary layer-editing components still use that name.
BUILD_UI=r"""
import { build } from 'vite';
const guard = () => ({
  name: 'workbench-distribution-notices',
  enforce: 'post',
  generateBundle(_, files) {
    for (const file of Object.values(files)) {
      if (file.type !== 'chunk') continue;
      for (const id of Object.keys(file.modules)) {
        if (id.replaceAll('\\', '/').includes('@esotericsoftware/spine-')) {
          this.error('Spine runtime found in a production chunk. Check the workbench overlay.');
        }
      }
    }
  }
});
await build({logLevel: 'error', plugins: [guard()], worker: {plugins: () => [guard()]}});
"""

def notices(stage):
    logos=A/'src/features/apiAccess/logos'
    cutout=A/'node_modules/@imgly/background-removal'
    version=json.loads((cutout/'package.json').read_text(encoding='utf-8'))['version']
    if version!='1.7.0':
        raise ValueError('IMG.LY 版本已变化，请重新核对许可声明。')
    for source,folder,files in (
        (logos,'provider-icons',PROVIDER_NOTICES),
        (cutout,'imgly-background-removal',CUTOUT_NOTICES),
        (ROOT,'workbench',('THIRD_PARTY.md','LICENSE')),
    ):
        dest=stage/'licenses'/folder
        dest.mkdir(parents=True,exist_ok=True)
        for name in files:
            file=source/name
            if file.is_symlink() or not file.is_file() or not file.stat().st_size:
                raise ValueError('缺少组件声明 '+name)
            shutil.copyfile(file,dest/name)
    for name in STATIC_NOTICES:
        file=stage/name
        if not file.is_file() or not file.stat().st_size:
            raise ValueError('未能保留上游许可或署名 '+name)
    for name in ('licenses/provider-icons/CHERRY-STUDIO-LICENSE','licenses/imgly-background-removal/LICENSE.md'):
        if b'GNU AFFERO GENERAL PUBLIC LICENSE' not in (stage/name).read_bytes().upper():
            raise ValueError('许可文件已变化，请核对 '+name)

def check_assets(folder):
    for f in folder.rglob('*'):
        rel=f.relative_to(folder)
        if f.is_symlink() or f.suffix.lower() in EXCLUDED or '@esotericsoftware' in rel.parts:
            raise ValueError('Unexpected resource: '+rel.as_posix())

def git(*args,cwd=A,**opts):
    return sp.run(['git',*args],cwd=cwd,check=True,**opts)
def prepare(repo):
    if A.exists():
        raise SystemExit('atelier-upstream 已存在。请使用 --build-ui，或先自行备份这个工作目录。')
    A.mkdir()
    git('init','-q')
    git('remote','add','origin',repo)
    git('fetch','--depth=1','--filter=blob:none','origin',REV)
    assert git('rev-parse','FETCH_HEAD',stdout=sp.PIPE).stdout.decode().strip()==REV
    files=git('ls-tree','-rz','--name-only',REV,stdout=sp.PIPE).stdout.split(b'\0')
    names=[]
    for raw in files:
        if not raw:continue
        s=raw.decode('utf8')
        if not (s.startswith(('public/','src/','scripts/','logo/','third_party/','tools/','src-tauri/resources/','src-tauri/icons/','cli/')) or '/' not in s and s.endswith(('.ts','.json','.html','.js','.mjs','.cjs','.css','.md','.txt','LICENSE'))):continue
        if s.startswith('public/audio/') or Path(s).suffix.lower() in AUDIO or Path(s).name.startswith('.env'):continue
        names.append(raw)
    git('--literal-pathspecs','restore','--source='+REV,'--worktree','--pathspec-from-file=-','--pathspec-file-nul',input=b'\0'.join(names)+b'\0')
    shutil.copytree(ROOT/'atelier-changes',A,dirs_exist_ok=True)
    (A/'.studio-revision').write_text(REV)
def ui():
    if (A/'.studio-revision').read_text()!=REV:raise SystemExit('请先执行 --prepare-ui')
    if not (A/'node_modules/vite/bin/vite.js').exists():
        sp.run(['npm.cmd' if os.name=='nt' else 'npm','ci','--legacy-peer-deps','--ignore-scripts','--no-audit','--no-fund'],cwd=A,check=True)
    sp.run(['node','--max-old-space-size=6464','--input-type=module','-e',BUILD_UI],cwd=A,check=True)
    source=A/'dist'
    if not (source/'index.html').is_file():raise ValueError('Atelier build failed')
    check_assets(source)
    dest=ROOT/'modules/Atelier/ui'
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage=Path(tmp)/'new'
        shutil.copytree(source,stage)
        for folder in ('textures','cursors','downloads'):
            rel=Path('tools/procedural-terrains')/folder
            if (A/'public'/rel).exists():
                check_assets(A/'public'/rel)
                shutil.copytree(A/'public'/rel,stage/rel,dirs_exist_ok=True)
        notices(stage)
        head=''
        for name in ['studio-agent','asset-connect']:
            for ext in ['css','js']:
                leaf=name+'.'+ext
                shutil.copyfile(ROOT/'modules/Canvas/ui'/leaf, stage/leaf)
            head+='<link rel="stylesheet" href="/'+name+'.css"><script defer src="/'+name+'.js"></script>\n'
        page=stage/'index.html'
        page.write_text(page.read_text(encoding='utf-8').replace('</head>',head+'</head>'),encoding='utf-8')
        check_assets(stage)
        if dest.is_symlink():raise ValueError('Refusing symlink')
        old=Path(tmp)/'old'
        if dest.exists():dest.rename(old)
        try:stage.rename(dest)
        except BaseException:
            if old.exists():old.rename(dest)
            raise
def weights():
    plan=[
      ('Canvas/models/depth-small.onnx','afb6a5c28f3b6bf1618c6e43f02073ef9dfdc70e937502d51603e57b0a1df10c','https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model.onnx'),
      ('Sound/models/htdemucs_6s_fp16weights.onnx','7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869','https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/49df9b6989cf2150840ea65b0bef77a2e471b678/htdemucs_6s_fp16weights.onnx')]
    sub=ROOT/'modules/Study/subtitle_models'
    for item in json.loads((sub/'manifest.json').read_text(encoding='utf-8')):
        p=Path(item['name'])
        assert not p.is_absolute() and '..' not in p.parts and item['source'].startswith('https://huggingface.co/Xenova/opus-mt-')
        plan.append(('Study/subtitle_models/'+p.as_posix(),item['sha256'],item['source']))
    def get(one):
        rel,digest,url=one
        path=ROOT/'modules'/rel
        path.parent.mkdir(exist_ok=True,parents=True)
        def verify(f):
            with f.open('rb') as r:return hashlib.file_digest(r,'sha256').hexdigest()==digest
        if path.is_file() and verify(path):return
        with tempfile.TemporaryDirectory(dir=path.parent) as d:
            temp=Path(d)/'download'
            with urllib.request.urlopen(url,timeout=180) as response,temp.open('wb') as f:shutil.copyfileobj(response,f)
            if not verify(temp):raise ValueError('SHA-256 mismatch: '+rel)
            temp.replace(path)
        print('Ready',rel)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:list(pool.map(get,plan))
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for option in ('prepare-ui','build-ui','interactive','models','all'):parser.add_argument('--'+option,action='store_true')
    parser.add_argument('--atelier-repo',default=REPO)
    args=parser.parse_args()
    if args.prepare_ui or (args.all and not A.exists()):prepare(args.atelier_repo)
    if args.build_ui or args.all:ui()
    if args.interactive or args.all:sp.run(['node',ROOT/'interactive/build.js'],cwd=ROOT,check=True)
    if args.models or args.all:weights()
    if len(os.sys.argv)==1:parser.print_help()


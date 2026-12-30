"""Assemble a private, arm64-only Python distribution from pinned public files."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib,json,os,shutil,subprocess,tarfile,tempfile,zipfile
BASE=Path(__file__).resolve().parent
BUILD=Path(os.environ.get('STUDIO_MAC_BUILD',BASE/'build')).absolute()
CACHE=BUILD/'cache'
LOCK=json.loads((BASE/'lock.json').read_text(encoding='utf-8'))
PY='python3.12'

def run(*args,**kwargs):
    subprocess.run([str(v) for v in args],check=True,**kwargs)

def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()

def fetch(name,sha,url=None,package=None):
    file=CACHE/name
    if file.is_file() and sha256(file)==sha:return file
    if os.environ.get("STUDIO_OFFLINE")=="1":raise ValueError('离线缓存缺少文件或校验失败 '+name)
    CACHE.mkdir(parents=True,exist_ok=True)
    if package:
        query='https://pypi.org/pypi/{}/{}/json'.format(package['name'],package['version'])
        meta=json.loads(subprocess.check_output(['/usr/bin/curl','-q','-fLsS','--proto','=https','--retry','3',query]))
        url=next(x['url'] for x in meta['urls'] if x['filename']==name and x['digests']['sha256']==sha)
        if not url.startswith('https://files.pythonhosted.org/'):raise ValueError('Unexpected wheel host')
    if not url or not url.startswith('https://'):raise ValueError('Expected HTTPS download URL')
    with tempfile.TemporaryDirectory(dir=CACHE) as directory:
        target=Path(directory)/name
        run('/usr/bin/curl','-q','-fLsS','--proto','=https','--proto-redir','=https','--retry','3','--max-time','900','-o',target,url)
        if sha256(target)!=sha:raise ValueError('SHA-256 mismatch for '+name)
        target.replace(file)
    return file

def cache():
    for name,v in LOCK['sources'].items():fetch(name,v['sha256'],v['url'])
    for p in LOCK['packages']:fetch(p['filename'],p['sha256'],package=p)

def machos(folder):
    for file in folder.rglob('*'):
        if not file.is_file():continue
        with file.open('rb') as stream:head=stream.read(4)
        if head in [b'\xcf\xfa\xed\xfe',b'\xca\xfe\xba\xbe',b'\xca\xfe\xba\xbf']:yield file

def sign(file):
    archs=subprocess.check_output(['/usr/bin/lipo','-archs',file],text=True).split()
    if 'arm64' not in archs:raise ValueError('Not Apple silicon: '+str(file))
    if len(archs)>1:
        slim=file.with_name(file.name+'.arm')
        run('/usr/bin/lipo','-thin','arm64',file,'-output',slim)
        slim.replace(file)
    linked=subprocess.check_output(['/usr/bin/otool','-L',file],text=True)
    for item in linked.splitlines()[2 if file.suffix=='.dylib' else 1:]:
        dep=item.strip().split(' (compatibility version')[0]
        if dep.startswith('/usr/lib/') or dep.startswith('/System/Library/') or dep.startswith('@rpath/'):continue
        if dep.startswith('@loader_path/') and (file.parent/dep[len('@loader_path/'):]).is_file():continue
        if dep.startswith('@executable_path/') or dep==file.name:continue
        if dep.startswith('/'):raise ValueError('Unbundled library reference '+dep)
    file.chmod(0o755)
    run('/usr/bin/codesign','--force','--sign','-',file,stderr=subprocess.PIPE)

def check(runtime):
    code="""
import sys,cv2,ssl,sqlite3,certifi,pypdf,PIL.Image,numpy,onnxruntime,sentencepiece
onnxruntime.disable_telemetry_events()
assert "CPUExecutionProvider" in onnxruntime.get_available_providers()
assert all(p.startswith(sys.prefix) for p in sys.path)
assert cv2.imencode('.jpg',numpy.zeros((12,12,3),dtype=numpy.uint8))[0]
print('Python OK',sys.version.split()[0],onnxruntime.__version__,sentencepiece.__version__)
"""
    run(runtime/'bin'/PY,'-I','-B','-c',code,cwd=runtime)

def prepare():
    cache()
    with tempfile.TemporaryDirectory(dir=BUILD) as folder:
        runtime=Path(folder)/'runtime'
        with tarfile.open(CACHE/'python-arm64.tar.gz') as tar:
            for entry in tar:
                rel=Path(entry.name)
                if not entry.isfile() or rel.is_absolute() or '..' in rel.parts or rel.parts[0]!='python':continue
                name=rel.relative_to('python')
                if name.as_posix() not in ('bin/python3.12','lib/libpython3.12.dylib') and not name.as_posix().startswith('lib/python3.12/'):continue
                if {'test','tests','__pycache__','testdata','tkinter','idlelib','turtledemo','venv','ensurepip','site-packages','config-3.12-darwin'} & set(name.parts):continue
                if name.suffix in ['.a','.pyc','.pyo'] or name.name.startswith('_tkinter'):continue
                output=runtime/name;output.parent.mkdir(exist_ok=True,parents=True)
                with tar.extractfile(entry) as inp,output.open('wb') as out:shutil.copyfileobj(inp,out)
        site=runtime/'lib'/PY/'site-packages'
        for pkg in LOCK['packages']:
            with zipfile.ZipFile(CACHE/pkg['filename']) as archive:
                for entry in archive.infolist():
                    name=Path(entry.filename)
                    if entry.is_dir() or name.is_absolute() or '..' in name.parts:continue
                    if {'tests','test','__pycache__','benchmarks'} & set(name.parts) or name.parts[0].endswith('.data'):continue
                    if name.name in ['RECORD','direct_url.json','isympy.py'] or name.suffix in ['.a','.pth','.pyc','.pyo','.cxx','.i']:continue
                    archive.extract(entry,site)
        shutil.copyfile(CACHE/'SentencePiece-LICENSE.txt',site/'sentencepiece-0.2.1.dist-info/LICENSE')
        with ThreadPoolExecutor(max_workers=5) as pool:list(pool.map(sign,machos(runtime)))
        check(runtime)
        out=BUILD/'runtime'
        if out.exists():
            if out.is_symlink() or not (out/'bin'/PY).is_file():raise ValueError('Unexpected runtime output')
            out.rename(Path(folder)/'previous')
        runtime.rename(out)
if __name__=='__main__':prepare()


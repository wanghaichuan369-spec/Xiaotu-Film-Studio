"""Remove only exact, retired package artifacts and unchanged app shortcuts."""
from pathlib import Path
import hashlib
import json
import stat
import sys

def plain(path, directory=False):
    info=path.lstat()
    if getattr(info,'st_file_attributes',0)&0x400 or stat.S_ISLNK(info.st_mode):return False
    return stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)

def matches(path,expected):
    if not expected or not plain(path):return False
    with path.open('rb') as source:
        return hashlib.file_digest(source,'sha256').hexdigest()==expected

def prune(root,previous):
    folder=root
    for part in ('modules','Atelier','ui','assets'):
        folder=folder/part
        if not plain(folder,directory=True):return
    for name,expected in previous.items():
        if Path(name).name!=name or Path(name).suffix not in {'.js','.css'}:continue
        path=folder/name
        try:
            if matches(path,expected):path.unlink()
        except OSError:
            continue

def points_to(shortcut,exe):
    # Read the raw IShellLinkW target and arguments, without resolving or running it.
    from ctypes import OleDLL,c_void_p,c_wchar_p,c_int,c_long,c_ulong,byref,create_unicode_buffer,cast,POINTER,WINFUNCTYPE
    import uuid
    ole=OleDLL('ole32')
    clsid=uuid.UUID('00021401-0000-0000-C000-000000000046').bytes_le
    link_iid=uuid.UUID('000214F9-0000-0000-C000-000000000046').bytes_le
    file_iid=uuid.UUID('0000010B-0000-0000-C000-000000000046').bytes_le
    link,store=c_void_p(),c_void_p()
    def method(obj,index,*args):
        addr=cast(obj,POINTER(POINTER(c_void_p)))[0][index]
        return WINFUNCTYPE(c_long,c_void_p,*args)(addr)
    ole.CoInitialize(None)
    try:
        ole.CoCreateInstance(clsid,None,1,link_iid,byref(link))
        if method(link,0,c_void_p,c_void_p)(link,file_iid,byref(store))!=0:return False
        if method(store,5,c_wchar_p,c_ulong)(store,str(shortcut),0)!=0:return False
        path=create_unicode_buffer(32768);args=create_unicode_buffer(32768)
        if method(link,3,c_wchar_p,c_int,c_void_p,c_ulong)(link,path,len(path),None,4)!=0:return False
        if method(link,10,c_wchar_p,c_int)(link,args,len(args))!=0:return False
        if args.value:return False
        if Path(path.value)==exe:return True
        # A legacy shortcut can store an ANSI raw path but retain the full
        # Unicode target in its shell item ID list. Require that exact path.
        if '?' not in path.value:return False
        from ctypes import WinDLL
        pidl=c_void_p()
        if method(link,4,c_void_p)(link,byref(pidl))!=0 or not pidl:return False
        try:
            return bool(WinDLL('shell32').SHGetPathFromIDListW(pidl,path)) and Path(path.value)==exe
        finally:
            WinDLL('ole32').CoTaskMemFree(pidl)
    finally:
        if store:method(store,2)(store)
        if link:method(link,2)(link)
        from ctypes import WinDLL
        WinDLL('ole32').CoUninitialize()

def shortcuts(exe,locations):
    for directory in locations:
        path=Path(directory)
        link=path/(exe.stem+'.lnk')
        try:
            if (path.is_absolute() and plain(path,True) and plain(link) and points_to(link,exe)):link.unlink()
        except (OSError,ValueError):continue

def main():
    target=Path(sys.argv[1])
    if not target.is_absolute() or not plain(target,directory=True):return
    version=sys.argv[2]
    if version=='uninstall':
        shortcuts(target/'洗小土影视工作台.exe',sys.argv[3:]);return
    baseline=json.loads(Path(__file__).with_name('obsolete.json').read_bytes()).get(version)
    exe=target/'工作台.exe'
    if not baseline or not matches(exe,baseline['binary']):return
    prune(target,baseline['assets'])
    shortcuts(exe,sys.argv[3:])
    exe.unlink()
    old=target/'卸载工作台.exe'
    if matches(old,baseline.get('uninstaller')):old.unlink()

if __name__=='__main__':main()

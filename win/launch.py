"""Start one bundled Python service and bind its decoders to the Windows job."""
from pathlib import Path
import ctypes
from ctypes import wintypes as w
import mimetypes
import os
import runpy
import sys
import threading

ROOT = Path(__file__).resolve().parent.parent
ROOMS = {'Sound','Study','Board','Canvas','Film','Library','Atelier'}

def track_process_tree():
    # ExtendedLimitInformation has no pointer-sized members before LimitFlags.
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateJobObjectW.argtypes = [w.LPVOID, w.LPCWSTR]
    kernel.CreateJobObjectW.restype = w.HANDLE
    kernel.GetCurrentProcess.restype = w.HANDLE
    kernel.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, w.LPVOID, w.DWORD]
    kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    job = kernel.CreateJobObjectW(None, None)
    if not job:
        raise ctypes.WinError(ctypes.get_last_error())
    # Windows x64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    limits = ctypes.create_string_buffer(144)
    w.DWORD.from_buffer(limits,16).value = 0x2000
    if not kernel.SetInformationJobObject(job,9,limits,len(limits)):
        raise ctypes.WinError(ctypes.get_last_error())
    if not kernel.AssignProcessToJobObject(job,kernel.GetCurrentProcess()):
        raise ctypes.WinError(ctypes.get_last_error())
    return job


def watch_input():
    try:
        sys.stdin.buffer.read(1)
    finally:
        os._exit(0)


if __name__=='__main__':
    room=sys.argv[1]
    if room not in ROOMS:
        raise SystemExit('Unknown studio module')
    module=ROOT/'modules'/room
    script=module/('backend.py' if room=='Sound' else 'server.py')
    sys.path[:0]=[str(module),str(ROOT/'common')]
    sys.argv=[str(script),*sys.argv[2:]]
    # File associations vary by PC. Always serve the application's own scripts as JavaScript.
    for ext,mime in {'.js':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'}.items():
        mimetypes.add_type(mime,ext)
    job=track_process_tree()
    if room!='Sound':
        threading.Thread(target=watch_input, daemon=True).start()
    runpy.run_path(str(script),run_name='__main__')

"""Copying a user-selected local file path."""
import os
from pathlib import Path

def copy_path(path):
    import subprocess
    if os.name=='nt':
        # clip.exe accepts UTF-16 input on Windows, including Chinese file paths.
        subprocess.run([str(Path(os.environ['WINDIR'])/'System32/clip.exe')],input=str(path).encode('utf-16le'),check=True,creationflags=subprocess.CREATE_NO_WINDOW)
    else:
        subprocess.run(['/usr/bin/pbcopy'],input=str(path).encode('utf-8'),check=True,env={**os.environ,'LC_CTYPE':'UTF-8'})

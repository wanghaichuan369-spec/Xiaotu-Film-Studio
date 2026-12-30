"""Relay the authenticated, length-prefixed image stream from the desktop's board view."""
import http.client
import json
import os
import shutil
import sys

root,width,height,count=sys.argv[1:]
body=json.dumps(dict(root=root,width=int(width),height=int(height),count=int(count))).encode()
connection=http.client.HTTPConnection('127.0.0.1',int(os.environ['STUDIO_RENDER_PORT']),timeout=100)
try:
    connection.request('POST','/render',body,{'X-Studio-Render':os.environ['STUDIO_RENDER_KEY'],
                                            'Content-Type':'application/json'})
    response=connection.getresponse()
    if response.status!=200:
        raise RuntimeError(response.read(1024).decode('utf-8','replace'))
    shutil.copyfileobj(response,sys.stdout.buffer,length=64*1024)
    sys.stdout.buffer.flush()
finally:
    connection.close()

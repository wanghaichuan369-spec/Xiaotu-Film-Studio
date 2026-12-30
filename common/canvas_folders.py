"""The native folder picker is the only source of new media permissions."""
import hmac,json,mimetypes,os,re,threading
from pathlib import Path

class Folders:
    def __init__(self,server):
        self.server=server
        self.grant=os.environ.pop('STUDIO_CANVAS_FOLDER','')
        self.scanner=None
        self.lock=threading.Lock()
    def index(self):
        with self.lock:
            if not self.scanner:
                from studio_index import Scanner
                self.scanner=Scanner()
            return self.scanner
    def close(self):
        if self.scanner:self.scanner.close()
    def handle(self,req,action,args=None):
        try:return self.route(req,action,args or {})
        except (LookupError,FileNotFoundError):return req.json({'error':'素材已离线或授权已移除。'},404)
        except (OSError,ValueError,TypeError) as e:
            return req.json({'error':str(e) if isinstance(e,ValueError) else '授权目录或素材不可用。'},400)
    def route(self,req,action,args):
        from studio_index import lookup,register,search
        post=req.command=='POST'
        if action=='grant':
            key=req.headers.get('X-Studio-Folders','')
            if not post or not self.grant or not key.isascii() or not hmac.compare_digest(self.grant,key) or req.headers.get('Origin'):
                return req.json({'error':'请通过系统窗口选择目录。'},403)
        elif post and req.headers.get('Origin')!=self.server.origin:
            return req.json({'error':'请从本机画布操作。'},403)
        if post:
            size=int(req.headers.get('Content-Length','0'))
            if not 0<size<32768 or req.headers.get_content_type()!='application/json':raise ValueError('请求格式无效。')
            data=json.loads(req.rfile.read(size))
            if not isinstance(data,dict):raise ValueError('请选择有效目录。')
            if action=='grant':
                scanner=self.index()
                with scanner.lock:
                    ident=register(data['path'])
                    scanner.refresh(ident)
                return req.json({'id':ident})
            if action=='refresh':
                self.index().refresh(data.get('id') or None)
                return req.json({'ok':True})
            if action=='import' and hasattr(self.server,'store'):
                item=lookup(data['id'])
                if item['kind'] not in ('image','video','audio','document'):raise ValueError('请选择媒体或文档。')
                return req.json(self.server.store.import_result(Path(item['path']),item['name']))
        if req.command!='GET':raise ValueError('不支持的操作。')
        if action=='list':
            scanner=self.index()
            source=args.get('folder','')
            kind=args.get('kind','image')
            if kind not in ('image','video','audio','document'):raise ValueError('请选择资产类型。')
            rows=scanner.state()
            data=search(args.get('q',''),kind,folder=source,offset=max(0,int(args.get('offset','0'))),limit=36)
            sources=[{'id':r['id'],'name':Path(r['path']).name,'count':r['count'],'paused':r['paused']} for r in rows if r['scope']=='folder']
            if any(r['scope']=='file' for r in rows):sources.append({'id':'picked','name':'单独添加的文件'})
            def project(row):
                rel=Path(row['path']).relative_to(Path(row['root']))
                return dict(id=row['id'],name=row['name'],kind=row['kind'],size=row['size'],tags=row['tags'],
                   category=rel.parts[0] if len(rel.parts)>1 else Path(row['root']).name)
            return req.json(dict(items=[project(r) for r in data['items']],sources=sources,
                 working=any(r.get('working') for r in rows),counts=data['counts'],total=data['total']))
        if re.fullmatch('[a-f0-9]{32}',action):
            item=lookup(action)
            file=Path(item['path'])
            if item['kind']=='document' and file.suffix.lower() in ('.txt','.md','.srt','.vtt','.fountain'):
                if item['size']>200000:raise ValueError('文档过长，请先按场次拆分。')
                return req.json({'text':file.read_text(encoding='utf-8-sig',errors='replace')})
            mime=mimetypes.guess_type(item['name'])[0] or ''
            if item['kind'] not in ('image','video','audio') or not mime.startswith(('audio/','image/','video/')) or mime=='image/svg+xml':
                raise ValueError('此格式暂不支持预览。')
            if hasattr(req,'send_file'):return req.send_file(file,mime,ranges=True)
            return req.file(file)
        return req.json({'error':'未知资产操作。'},404)


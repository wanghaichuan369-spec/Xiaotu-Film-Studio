"""LibTV CLI integration. All cloud writes follow an accepted local preview."""
import copy
import contextlib
import json
import math
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
import uuid
import zipfile
from pathlib import Path

KINDS = {'text', 'script', 'image', 'video', 'audio'}
MEDIA = {'image', 'video', 'audio'}
EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.mp4', '.mov', '.webm', '.m4v', '.m4a', '.mp3', '.aac', '.ogg', '.flac', '.wav'}
PARAMETER = re.compile(r'[A-Za-z][A-Za-z0-9_]{0,63}(?:\.[A-Za-z][A-Za-z0-9_]{0,63})?\Z')


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def output_json(raw):
    raw = raw.strip()
    if not raw:
        return {}
    try:
        return json.loads(raw)
    except ValueError:
        pass
    for line in reversed(raw.splitlines()):
        try:
            return json.loads(line)
        except ValueError:
            continue
    return {}


def nested(value, fields):
    if isinstance(value, dict):
        for key in fields:
            if value.get(key) not in (None, '', [], {}):
                yield value[key]
        for child in value.values():
            yield from nested(child, fields)
    elif isinstance(value, list):
        for child in value:
            yield from nested(child, fields)


def safe_error(raw):
    if re.search(r'未登录|unauthorized|not logged in|\b401\b', raw, re.I):
        return 'LibTV 账户尚未授权或登录已过期。请连接账户后重试。'
    line = next((v.strip() for v in reversed(raw.splitlines()) if v.strip() and v.strip() != '}'), '')
    if not line or re.search(r'token|cookie|bearer|secret|password|callback|signature|access.?key', line, re.I):
        return 'LibTV 未完成请求，请检查网络或在官方画布中查看任务。'
    return re.sub(r'https?://\S+', '官方页面', line)[:350]


def project_uuid(result):
    for val in nested(result, ['projectUuid', 'uuid', 'projectId', 'id']):
        if isinstance(val, str) and re.fullmatch(r'(?:[a-zA-Z0-9_-]{16,100})', val):
            return val
    raise ValueError('LibTV 未返回可识别的画布编号。请在官网检查新建画布。')


def extract_text(result, kind):
    if kind == 'script':
        for rows in nested(result, ['rows']):
            if isinstance(rows, list) and rows:
                return {'rows': rows, 'text': '\n'.join(' · '.join(str(v) for v in r.values() if isinstance(v, (str, int, float)) and v != '') if isinstance(r, dict) else str(r) for r in rows)}
    for content in nested(result, ['content', 'outputText', 'generatedText', 'resultText', 'finalText']):
        if isinstance(content, str) and content.strip():
            return {'text': content}
        if isinstance(content, list):
            body = '\n'.join(str(v if isinstance(v, str) else v.get('text') or v.get('content') or '') for v in content if isinstance(v, (str, dict))).strip()
            if body:
                return {'text': body}
    return {}


def contract_params(schema,values):
    options=schema.get('properties') or {}
    config=schema.get('config') or {}
    mode=values.get('modeType')
    groups=[d for d in (config.get('settings'),config.get('advancedSettings')) if isinstance(d,dict)]
    groups_by_field={}
    def matches(test):
        for field,choices in test.items():
            spec=options.get(field)
            if not isinstance(spec,dict):return False
            value=values.get(spec.get('originalField') or field,spec.get('default'))
            if value not in (choices if isinstance(choices,list) else [choices]):return False
        return True
    for field,spec in options.items():
        if not isinstance(spec,dict) or not spec.get('displayName'):continue
        key=spec.get('originalField') or field
        active=not spec.get('activeWhen') or matches(spec['activeWhen'])
        locked=bool(spec.get('lockedWhen') and matches(spec['lockedWhen']))
        mode_ok=not mode or not any(isinstance(fields,list) and field in fields for g in groups for fields in g.values()) or any(field in g.get(mode,[]) for g in groups)
        groups_by_field.setdefault(key,[]).append(spec if active and mode_ok and not locked else None)
    clean=dict(values)
    for key,specs in groups_by_field.items():
        if key not in clean:continue
        allowed=[s for s in specs if s is not None]
        if not allowed:
            clean.pop(key);continue
        enums=[item.get('value') if isinstance(item,dict) else item for s in allowed for item in (s.get('enum') or [])]
        if enums and clean[key] not in enums:raise ValueError('当前模式下的「'+key+'」取值不可用，请重新选择。')
    return clean


def plan_graph(payload):
    nodes = payload.get('nodes', [])
    edges = payload.get('edges', [])
    if not isinstance(nodes, list) or not isinstance(edges, list) or len(nodes) > 10000 or len(edges) > 30000:
        raise ValueError('画布节点或连线数据不正确。')
    by_id = {n['id']: n for n in nodes if isinstance(n, dict) and isinstance(n.get('id'), str)}
    target = payload.get('target')
    targets=payload.get('targets',[target])
    if not isinstance(targets,list) or not targets or len(targets)>100 or any(not isinstance(k,str) or k not in by_id for k in targets):
        raise ValueError('请选择 1 至 100 个可运行的输出节点。')
    target_set=set(targets)
    inputs = {}
    for e in edges:
        if isinstance(e, dict) and e.get('from') in by_id and e.get('to') in by_id:
            links = inputs.setdefault(e['to'], [])
            if e['from'] not in links:
                links.append(e['from'])
    ordered, pending, seen = [], set(), set()

    def visit(key):
        if key in seen:
            return
        if key in pending:
            raise ValueError('上游连线构成循环，请断开循环后再次预览。')
        if len(ordered) + len(pending) > 100:
            raise ValueError('单次运行最多支持 100 个关联节点。')
        n = by_id[key]
        kind = n.get('type')
        if kind not in KINDS:
            raise ValueError('当前上游包含暂不支持的节点类型，请检查连线。')
        title = str(n.get('title') or kind)[:120]
        text = str(n.get('text') or '')[:100000]
        prompt = str(n.get('prompt') or '').strip()
        asset = n.get('assetId') or (n.get('asset') or {}).get('id')
        result = n.get('cloud') if isinstance(n.get('cloud'), dict) else {}
        if key not in target_set and kind in MEDIA and asset:
            action, sources = 'upload', []
        elif key not in target_set and kind in ('text', 'script') and (n.get('rows') or result.get('rows') or text) and (result.get('jobId') or not prompt):
            action, sources = 'source', []
        else:
            action, sources = 'generate', list(inputs.get(key, []))
            prompt = prompt or text
            if kind in ('image','video'):
                brief=n.get('cameraPrompt') or {}
                if not isinstance(brief,dict):raise ValueError('摄影提示格式无效。')
                parts=[]
                for field,label in [('style','画面风格'),('camera','摄影机'),('focal','焦距'),('aperture','光圈'),('motion','运镜')]:
                    value=brief.get(field)
                    if value:
                        if not isinstance(value,str) or len(value)>180:raise ValueError('摄影提示过长。')
                        parts.append(label+'：'+value)
                if parts:prompt='\n'.join(x for x in (prompt,'；'.join(parts)) if x)
                attached=n.get('generatorReferences') or []
                if not isinstance(attached,list) or len(attached)>20:raise ValueError('每个生成器最多附加 20 个参考素材。')
                if n.get('referenceOwnAsset') and asset:
                    attached=[{'assetId':asset,'type':kind,'name':title},*attached]
                used={by_id[src].get('assetId') for src in sources if src in by_id}
                for index,entry in enumerate(attached):
                    if not isinstance(entry,dict) or entry.get('type') not in MEDIA or not isinstance(entry.get('assetId'),str):
                        raise ValueError('参考素材无效。')
                    media_id=entry['assetId']
                    if media_id in used:continue
                    used.add(media_id)
                    ref='reference@'+key+'/'+str(index)
                    while ref in by_id:ref+='-'
                    by_id[ref]={'id':ref,'type':entry['type'],'assetId':media_id,'title':entry.get('name') or '参考素材'}
                    sources.append(ref)
            if not (sources or prompt):
                raise ValueError('「'+title+'」需要提示词或上游输入。')
        model = str(n.get('model') or '').strip()
        if action == 'generate' and (not model or model.startswith('-') or len(model)>150):
            raise ValueError('请为「'+title+'」选择生成模型。')
        params = n.get('params') or {}
        if not isinstance(params, dict) or len(params) > 70:
            raise ValueError('节点模型参数超出范围。')
        for field, v in params.items():
            if (not isinstance(field,str) or not PARAMETER.fullmatch(field) or
                any(k in ('constructor','prototype','model','prompt','__proto__') for k in field.split('.')) or
                len(compact(v))>12000):
                raise ValueError('节点模型参数无效。')
        pending.add(key)
        for upstream in sources:
            visit(upstream)
        pending.remove(key)
        seen.add(key)
        ordered.append(dict(id=key,title=title,kind=kind,action=action,inputs=sources,assetId=asset,
                            text=text,prompt=prompt[:100000],model=model,params=params,
                            rows=n.get('rows') or result.get('rows') or [],x=n.get('x',0),y=n.get('y',0),
                            rate=n.get('estimateRate'),unit=n.get('estimateUnit')))
    for key in targets:visit(key)
    return ordered


class Cloud:
    def __init__(self, data_dir, resolve_asset, import_result):
        self.root = Path(data_dir)/'LibTV'
        self.root.mkdir(parents=True, mode=0o700, exist_ok=True)
        self.config = self.root/'account'
        self.config.mkdir(mode=0o700, exist_ok=True)
        self.resolve_asset = resolve_asset
        self.import_result = import_result
        paths = [shutil.which('libtv'), Path.home()/'.libtv/libtv', '/opt/homebrew/bin/libtv', '/usr/local/bin/libtv']
        self.cli = next((str(p) for p in paths if p and Path(p).is_file() and os.access(p,os.X_OK)), None)
        self.env = {k:v for k,v in os.environ.items() if not k.startswith('LIBTV_')}
        self.env['LIBTV_CONFIG_DIR'] = str(self.config)
        self.lock = threading.RLock()
        self.previews = {}
        self.cache = {}
        self.active = set()
        self.processes = set()
        self.login = None
        self.closed = False
        with self.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,project TEXT,created REAL,body TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS mappings(local TEXT PRIMARY KEY,remote TEXT)')
            for ident, body in db.execute('SELECT id,body FROM jobs'):
                row = json.loads(body)
                if row['state'] in ('queued','running'):
                    row.update(state='interrupted',message='上次进程已结束。请在官方画布检查任务，避免重复扣费。')
                    db.execute('UPDATE jobs SET body=? WHERE id=?',(compact(row),ident))

    @contextlib.contextmanager
    def db(self):
        with contextlib.closing(sqlite3.connect(self.root/'jobs.sqlite3',timeout=12)) as connection:
            with connection:yield connection

    def busy(self):
        with self.lock:
            return bool(self.active)

    def close(self):
        with self.lock:
            self.closed = True
            procs = list(self.processes)
            if self.login:
                procs.append(self.login)
        for p in procs:
            if p.poll() is None:
                try:p.terminate()
                except OSError:pass

    def call(self, args, timeout=35):
        if not self.cli:
            raise ValueError('未找到 LibTV CLI，可在官方画布使用在线工具。')
        with self.lock:
            if self.closed:raise ValueError('画布服务已退出。')
            p = subprocess.Popen([self.cli,*args],cwd=self.root,env=self.env,stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,errors='replace')
            self.processes.add(p)
        try:
            try:out, err = p.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                p.kill();p.communicate()
                raise ValueError('LibTV 连接超时，请检查网络。')
            if p.returncode:
                raise ValueError(safe_error(err or out))
            return output_json(out)
        finally:
            with self.lock:self.processes.discard(p)

    def cached(self,key,command):
        if key in self.cache and time.monotonic()-self.cache[key][0]<1800:
            return self.cache[key][1]
        value = self.call(command)
        if not isinstance(value,dict) or not value:raise ValueError('LibTV 模型服务未返回可用数据。')
        self.cache[key] = (time.monotonic(),value)
        return value

    def request(self, action, p):
        p = p or {}
        if action == 'status':
            if not self.cli:return {'installed':False,'authorized':False,'message':'未安装 LibTV CLI'}
            try:
                self.call(['account','info'],timeout=10)
                return {'installed':True,'authorized':True,'message':'LibTV 已连接'}
            except ValueError as e:
                return {'installed':True,'authorized':False,'message':str(e),'loggingIn':bool(self.login and self.login.poll() is None)}
        if action == 'login':
            if not self.cli:raise ValueError('未找到 LibTV CLI，请先打开官方画布。')
            with self.lock:
                if not self.login or self.login.poll() is not None:
                    self.login = subprocess.Popen([self.cli,'login','web','--open'],cwd=self.root,env=self.env,
                        stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            return {'message':'已请求在浏览器打开 LibTV 授权页。授权完成后点击检查连接。'}
        if action == 'models':
            kind=p.get('type')
            if kind not in KINDS:raise ValueError('不支持该节点类型。')
            doc=self.cached('list:'+kind,['model','search','-t',kind])
            return {'models':[{'name':r['modelName'],'key':r.get('modelKey',''),'description':r.get('description','')} for r in doc.get('matches',[]) if isinstance(r,dict) and r.get('modelName')]}
        if action == 'schema':
            name=str(p.get('model') or '').strip()
            if not name or name.startswith('-') or len(name)>150:raise ValueError('模型名称无效。')
            doc=self.cached('schema:'+name,['model',name])
            return {'schema':doc.get('schema',{}),'model':name}
        if action == 'preview':
            project=str(p.get('projectId') or '')
            if not project or len(project)>150:raise ValueError('请先保存当前工程。')
            steps=plan_graph(p)
            summary=[]
            for s in steps:
                item={k:s[k] for k in ('id','title','kind','action','model','inputs')}
                if s['action'] in ('generate','source'):item['excerpt']=(s['prompt'] if s['action']=='generate' else s['text'])[:180]
                if s['action']=='upload':
                    meta=self.resolve_asset(s['assetId'],metadata=True)
                    if meta.get('type','').split('/')[0]!=s['kind']:raise ValueError('参考素材的类型与节点类型不一致。')
                    item.update(file=meta['name'],size=meta.get('size',0))
                if s['action']=='generate':
                    spec=self.cache.get('schema:'+s['model'])
                    if spec and isinstance(spec[1].get('schema'),dict):s['params']=contract_params(spec[1]['schema'],s['params'])
                    settings=s['params']
                    item['parameters']=settings
                    count=settings.get('count',1)
                    duration=settings.get('duration',settings.get('settings.duration'))
                    rate=s['rate']
                    if not isinstance(count,int) or isinstance(count,bool) or count<1 or count>100: raise ValueError('生成数量无效。')
                    item.update(count=count,duration=duration,estimate=None)
                    if isinstance(rate,(float,int)) and not isinstance(rate,bool) and math.isfinite(rate) and rate>=0:
                        units=(duration if isinstance(duration,(float,int)) and duration>0 else None) if s['unit']=='second' else 1
                        if units is not None:item['estimate']=round(rate*units*count,3)
                summary.append(item)
            return self.remember(project, steps, str(p.get('name') or '创作画布')[:90], summary)
        if action == 'shortcuts':
            items=self.cached('shortcuts',['image','shortcut','list']).get('items',[])
            return {'items':[{'scene':i['scene'],'label':i['label'],'explain':i.get('explain','')} for i in items
                             if isinstance(i,dict) and i.get('scene') and i.get('label')]}
        if action == 'shortcut-preview':
            return self.shortcut_preview(p)
        if action=='run':return self.start(p)
        if action=='job':return self.load_job(str(p.get('id','')))
        if action=='history':
            with self.db() as db:
                return {'jobs':[json.loads(r[0]) for r in db.execute('SELECT body FROM jobs WHERE project=? ORDER BY created DESC LIMIT 12',(str(p.get('projectId')),))]}
        raise ValueError('未知的 LibTV 操作。')

    def remember(self, project, steps, title, summary):
        token=uuid.uuid4().hex
        with self.lock:
            self.previews={k:v for k,v in self.previews.items() if v[0]>time.time()}
            if len(self.previews)>100:self.previews.pop(next(iter(self.previews)))
            self.previews[token]=(time.time()+600, project, steps, title)
        return {'token':token,'steps':summary}

    def shortcut_preview(self,p):
        project=p.get('projectId')
        variant=p.get('variant',0)
        if not isinstance(variant,int) or not 0<=variant<100:raise ValueError('图片版本无效。')
        local=p.get('assetId')
        meta=None;remote=None;ref=None
        if local:
            meta=self.resolve_asset(local,metadata=True)
            if not meta.get('type','').startswith('image/') or Path(meta['name']).suffix.lower() not in EXTENSIONS:
                raise ValueError('请选择受支持的图片文件。')
        source={}
        if p.get('sourceJob'):
            try:record=self.load_job(str(p['sourceJob']))
            except ValueError:
                if not meta:raise
                record={}
            if record.get('projectId')==project and record.get('projectUuid'):
                source=(record.get('results') or {}).get(p.get('sourceId') or p.get('target')) or {}
            if source:
                remote=record['projectUuid']
                ref=source.get('nodeKey') or source.get('cloudName')
                if meta:
                    matched=next((i for i,a in enumerate(source.get('assets',[])) if a.get('id')==local),None)
                    if matched is None:source={};remote=None;ref=None
                    else:
                        if source.get('resultKeys'):ref=source['resultKeys'][matched];variant=0
                        else:variant=matched
                        meta=None
                elif source.get('resultKeys'):
                    ix=p.get('index',0)
                    if not isinstance(ix,int) or not 0<=ix<len(source['resultKeys']):raise ValueError('未找到对应的云图。')
                    ref=source['resultKeys'][ix]
            elif not meta:raise ValueError('此工程没有对应的云端生成记录，请导入参考图片。')
        elif p.get('origin') and not meta:
            origin=p.get('origin')
            if not isinstance(origin,dict):raise ValueError('此节点没有对应的官方项目。')
            remote,ref=origin.get('projectId'),origin.get('nodeId')
            if not all(isinstance(v,str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{15,149}',v) for v in (remote,ref)):
                raise ValueError('云端节点标识无效，请打开原工程检查。')
            exact=self.call(['node',ref,'-p',remote])
            if not isinstance(exact,dict) or exact.get('nodeKey')!=ref or not isinstance(exact.get('data'),dict):
                raise ValueError('官方项目中找不到对应节点。')
            data=exact['data']
            kind=exact.get('nodeType') or data.get('type')
            source={'assets':kind=='image' and bool(data.get('url')),'rows':kind=='script' and data.get('rows')}
        if meta or source.get('assets'):
            scene=p.get('scene')
            item=next((v for v in self.request('shortcuts',{})['items'] if v['scene']==scene),None)
            if not item:raise ValueError('该快捷操作已更新，请重新读取列表。')
            label,count=item['label'],1
        elif source.get('rows') and p.get('scene')=='storyboard':
            scene,label='storyboard','剧本生成分镜图组'
            rows=self.remote_rows(remote,ref)
            count=len(rows)
        else:
            raise ValueError('该结果暂不支持此官方操作。')
        title=str(p.get('title') or '')[:120]
        step={'id':str(p.get('target') or ''),'title':title,'kind':'image','action':'shortcut','source':ref,'remote':remote,
              'scene':scene,'count':count,'label':label,'variant':variant,'inputs':[],'x':0,'y':0}
        summary=[{'id':step['id'],'title':label,'kind':'image','action':'generate','model':'官方快捷操作','count':count,'estimate':None}]
        if meta:
            step.update(localAsset=local,variant=0)
            summary.insert(0,{'id':step['id']+'-local','title':'上传参考图','kind':'image','action':'upload','file':meta['name'],'size':meta['size']})
        return self.remember(project,[step],str(p.get('projectName') or title)[:90],summary)

    def upload_asset(self,asset_id,name,remote,kind,xy):
        src=Path(self.resolve_asset(asset_id))
        meta=self.resolve_asset(asset_id,metadata=True)
        suffix=Path(meta['name']).suffix.lower()
        if suffix not in EXTENSIONS or meta['type'].split('/')[0]!=kind:raise ValueError('该素材格式无法经 CLI 上传。')
        with tempfile.TemporaryDirectory(dir=self.root) as tmp:
            local=Path(tmp)/('input'+suffix)
            try:os.link(src,local)
            except OSError:shutil.copyfile(src,local)
            return self.call(['upload',name,'-p',remote,'-f',str(local),'-t',kind,'--x',xy[0],'--y',xy[1]],timeout=None)

    def remote_rows(self, project, ref):
        detail=self.call(['node',ref,'-p',project])
        rows=next((v for v in nested(detail,['rows']) if isinstance(v,list) and v),None)
        if not rows:raise ValueError('云端脚本没有可生成分镜的行。')
        if len(rows)>100:raise ValueError('分镜超过 100 行，请在官方画布分批操作。')
        return rows

    def shortcut(self,job,s,title):
        remote,ref=s['remote'],s['source']
        local=s.get('localAsset')
        if local:
            remote=self.remote(job['projectId'],title)
            ref='参考 · '+job['id'][:12]
            job.update(projectUuid=remote,state='running',nodeName=ref,message='正在上传确认的参考图');self.save_job(job)
            uploaded=self.upload_asset(local,ref,remote,'image',['0','0'])
            if isinstance(uploaded,dict) and isinstance(uploaded.get('nodeKey'),str):
                ref=uploaded['nodeKey']
        job.update(projectUuid=remote,state='running',nodeName=ref,message=s['label'])
        self.save_job(job)
        if s['scene']=='storyboard':
            if len(self.remote_rows(remote,ref))!=s['count']:raise ValueError('云端分镜行数已变化，请重新确认运行预览。')
            result=self.call(['script','storyboard',ref,'-p',remote],timeout=None)
            keys=result.get('imageNodeKeys') or []
        elif local:
            result=self.call(['image','shortcut',s['scene'],'-n',ref,'-p',remote],timeout=None)
            keys=[result.get('nodeKey')]
        else:
            original=self.call(['node',ref,'-p',remote])
            urls=[]
            for found in nested(original,['url']):
                candidates=found if isinstance(found,list) else [found]
                urls=[v for v in candidates if isinstance(v,str) and v.startswith('https://')]
                if urls:break
            if len(urls)<=s['variant']:raise ValueError('原图节点暂时没有对应版本的云端图片。')
            # Some official shortcuts modify their input. Keep the original cloud node intact.
            stage='派生 · '+job['id'][:12]
            self.call(['node','create',stage,'-t','image','-p',remote,'--left',ref,'-u','url='+compact([urls[s['variant']]])])
            result=self.call(['image','shortcut',s['scene'],'-n',stage,'-p',remote],timeout=None)
            keys=[result.get('nodeKey')]
        if not keys or any(not isinstance(k,str) or not k or k.startswith('-') for k in keys):
            raise ValueError('快捷操作已返回，请在官方画布检查生成结果。')
        assets,result_keys=[],[]
        for key in keys:
            with tempfile.TemporaryDirectory(dir=self.root) as tmp:
                self.call(['download','-n',key,'-p',remote,'-o',tmp],timeout=None)
                files=self.collect_files(Path(tmp))
                if not files:raise ValueError('部分云端结果无法下载，请在官方画布核查。')
                assets.extend(files);result_keys.extend([key]*len(files))
            job['results'][s['id']]={'derived':True,'kind':'image','label':s['label'],'cloudName':ref,'assets':assets,'resultKeys':result_keys}
            self.save_job(job)

    def load_job(self, ident):
        with self.db() as db:
            item=db.execute('SELECT body FROM jobs WHERE id=?',(ident,)).fetchone()
        if not item:raise ValueError('未找到该任务。')
        return json.loads(item[0])

    def save_job(self, job):
        with self.db() as db:
            db.execute('INSERT OR REPLACE INTO jobs VALUES (?,?,?,?)',(job['id'],job['projectId'],job['created'],compact(job)))

    def start(self,p):
        token=str(p.get('token') or '')
        if p.get('confirmed') is not True:raise ValueError('请先确认要提交的节点与费用。')
        with self.lock:
            try:return self.load_job(token)
            except ValueError:pass
            matched=self.previews.get(token)
            if not matched or matched[0]<time.time():raise ValueError('本次预览已过期，请重新预览。')
            if self.active:raise ValueError('已有生成正在进行，请在完成后提交。')
            self.call(['account','info'],timeout=10)
            _,project,steps,title=self.previews.pop(token)
            job={'id':token,'projectId':project,'target':steps[-1]['id'],'created':time.time(),'state':'queued','message':'已加入队列','results':{},'projectUuid':'','nodeName':''}
            self.active.add(token)
            self.save_job(job)
            threading.Thread(target=self.work,args=(copy.deepcopy(job),steps,title),daemon=True).start()
            return job

    def remote(self, project, title):
        with self.db() as db:
            existing=db.execute('SELECT remote FROM mappings WHERE local=?',(project,)).fetchone()
            if existing:return existing[0]
            new=project_uuid(self.call(['project','create','工作台 · '+title]))
            db.execute('INSERT OR REPLACE INTO mappings VALUES (?,?)',(project,new))
            return new

    def collect_files(self, path):
        files=[]
        for item in sorted(path.rglob('*')):
            if item.is_symlink() or not item.is_file():continue
            if item.suffix.lower() in EXTENSIONS:files.append(item)
            elif item.suffix.lower()=='.zip':
                with zipfile.ZipFile(item) as z:
                    entries=[f for f in z.infolist() if not f.is_dir() and Path(f.filename).suffix.lower() in EXTENSIONS]
                    if len(entries)>100 or sum(f.file_size for f in entries)>4*1024**3:raise ValueError('下载结果超过本地导入上限。请在官方画布下载。')
                    for index,entry in enumerate(entries):
                        dest=path/(str(index)+'-'+Path(entry.filename).name)
                        with z.open(entry) as source, dest.open('xb') as out:shutil.copyfileobj(source,out)
                        files.append(dest)
        unique=list(dict.fromkeys(files))
        return [self.import_result(p) for p in unique]

    def work(self,job,steps,title):
        try:
            if steps[0]['action']=='shortcut':
                self.shortcut(job,steps[0],title);job.update(state='done',message='快捷操作完成');return
            remote=self.remote(job['projectId'],title)
            job.update(projectUuid=remote,state='running')
            self.save_job(job)
            linked={}
            for index,s in enumerate(steps):
                name='工作室-'+job['id'][:8]+'-'+str(index+1)+' '+s['title']
                linked[s['id']]=name
                job.update(nodeName=name,message=f"{index+1}/{len(steps)} · {s['title']}")
                self.save_job(job)
                xy=[str(round(v)) if isinstance(v,(float,int)) and math.isfinite(v) else '0' for v in [s['x'],s['y']]]
                if s['action']=='upload':
                    self.upload_asset(s['assetId'],name,remote,s['kind'],xy)
                    continue
                kind=s['kind']
                if s['action']=='source' and kind=='script' and not s['rows']:kind='text'
                cmd=['node','--x',xy[0],'--y',xy[1],'create',name,'-p',remote,'-t',kind]
                for parent in s['inputs']:cmd+=['--left',linked[parent]]
                if s['action']=='source':
                    field,content=('rows',s['rows']) if kind=='script' else ('content',[s['text']])
                    self.call(cmd+['-u',field+'='+compact(content)])
                    continue
                cmd+=['-s','model='+s['model']]
                if s['prompt']:cmd.append('--prompt='+s['prompt'])
                for k,v in s['params'].items():
                    cmd+=['-s',k+'='+(v if isinstance(v,str) else compact(v))]
                self.call(cmd)
                result=self.call(['node',name,'-p',remote,'--run'],timeout=None)
                state_values=list(nested(result,['status','state','taskStatus','generateStatus']))
                if any(isinstance(v,str) and v.lower() in ('failed','failure','error','cancelled','canceled') for v in state_values):raise ValueError('LibTV 报告生成失败。请在官方画布核查。')
                out={'cloudName':name,'nodeKey':result.get('nodeKey') if isinstance(result,dict) else None,'kind':kind}
                if kind in MEDIA:
                    with tempfile.TemporaryDirectory(dir=self.root) as tmp:
                        self.call(['download','-n',name,'-p',remote,'-o',tmp],timeout=None)
                        assets=self.collect_files(Path(tmp))
                    if not assets:raise ValueError('LibTV 未返回可导入的媒体文件。结果可在官方画布中核查。')
                    out['assets']=assets
                else:
                    text=extract_text(result,kind) or extract_text(self.call(['node',name,'-p',remote]),kind)
                    if not text:raise ValueError('LibTV 已返回，但未提供可导入的正文。请在官方画布检查结果。')
                    out.update(text)
                job['results'][s['id']]=out
                self.save_job(job)
            job.update(state='done',message='生成完成')
        except Exception as e:
            job.update(state='failed',message=str(e)[:400] if isinstance(e,ValueError) else '生成或结果导入未完成。可打开官方画布查看已提交的节点。')
        finally:
            try:self.save_job(job)
            finally:
                with self.lock:self.active.discard(job['id'])

"""Project conversations, offline découpage and confirmed LibTV CLI generation."""
import collections
import json
import math
import re
import threading
import time
import uuid

from store import Fault

TABLES = """
CREATE TABLE IF NOT EXISTS agent_chats(
  id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, created REAL NOT NULL);
CREATE INDEX IF NOT EXISTS agent_chat_project ON agent_chats(project,created);
CREATE TABLE IF NOT EXISTS agent_turns(
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES agent_chats(id) ON DELETE CASCADE,
  created REAL NOT NULL, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS agent_turn_chat ON agent_turns(chat,created);
"""
KINDS = {'text':'文字答复','script':'剧本分镜','image':'图片','video':'视频','audio':'音频'}
RECIPES = dict(text=['text'], script=['script'], image=['image'], video=['video'], audio=['audio'],
               image_video=['image','video'], script_image_video=['script','image','video'])
HEAD = re.compile(r'^(?:第[零〇一二三四五六七八九十百\d]+[场幕景]|(?:INT\.?\s*[/.-]?\s*EXT|INT|EXT|I/E)\b\.?|(?:场景|场次|场号|SCENE)\s*[:：#\d]|(?:\d+(?:[-.]\d+)*[.、)）\s]+)?(?:内景|外景|内外景|内外|内|外)(?=[\s.·／/｜|，,：:—-]))',re.I)
SPEECH = re.compile(r'^([\w·•（）() -]{1,22})[：:]\s*(\S.*)$')
MOTION = re.compile('走进|走出|跑|驶|追|穿过|冲向|穿行|起身|转身离|walks?|runs?|chases?',re.I)
DETAIL = re.compile('指尖|手指|捏|按下|钥匙|纸条|表盘|屏幕|戒指|落款|裂纹|按钮|keycard|ring|button',re.I)
REACTION = re.compile('沉默|望着|盯着|眼泪|抬眼|微笑|皱眉|愣住|点头|犹豫|stares?|smiles?|hesitat',re.I)


def pack(v):
    return json.dumps(v, ensure_ascii=False, separators=(',',':'), allow_nan=False)


def valid_text(value):
    if not isinstance(value,str) or not value.strip() or len(value)>30000:
        raise Fault('请输入 1 至 30000 个字符。')
    return value.strip()


def scenes(text):
    result, name, beats, speaker = [], '', [], ''
    for line in text.splitlines():
        line=line.strip()
        if not line:
            speaker=''
            continue
        if HEAD.match(line):
            if beats:result.append((name,beats))
            name, beats, speaker=line, [], ''
            continue
        if re.fullmatch(r"[A-Z][A-Z '\-]{0,24}",line):
            speaker=line
            continue
        if speaker:
            line=speaker+'：'+line
            speaker=''
        if SPEECH.match(line):
            beats.append(line)
        else:
            beats.extend(x.strip() for x in re.findall(r'.+?(?:[。！？!?]+[”’」]?|\.(?=\s|$)|$)',line) if x.strip())
    if speaker:beats.append(speaker)
    if beats:result.append((name,beats))
    if not result:raise Fault('请在场次标题下增加动作或对白，再进行拆镜。')
    return result


def offline_plan(script,density):
    parsed=scenes(script)
    if density not in ('standard','detail','compact'):raise Fault('拆镜密度无效。')
    total=sum(len(lines) for _,lines in parsed)
    if len(parsed)>100:raise Fault('请分段处理，每次最多拆解 100 个场次。')
    base={'detail':1,'standard':2,'compact':4}[density]
    group=max(base, math.ceil(total/max(1,100-len(parsed)+1)))
    shots=[]
    for scene_no,(scene,lines) in enumerate(parsed,1):
        heading=scene or '场次 '+str(scene_no)
        for i in range(0,len(lines),group):
            segment=lines[i:i+group]
            beat='\n'.join(segment)
            voices=[m.group(1).strip() for l in segment if (m:=SPEECH.match(l))]
            if voices:
                framing='过肩中近景' if len(set(voices))>1 else '人物中近景'
                camera='保留说话与聆听的视线方向，停到句尾。'
            elif i==0 and scene:
                framing,camera='环境全景','先交代空间与主体的位置，再让动作进入画面。'
            elif DETAIL.search(beat):framing,camera='细节特写','让关键动作完整进入画面，再切向结果。'
            elif MOTION.search(beat):framing,camera='跟随中景','沿主要动作方向跟拍，保留起点与落点。'
            elif REACTION.search(beat):framing,camera='面部近景','固定机位，等到人物反应成立。'
            else:framing,camera='人物中景','固定机位交代动作，保留前后镜头的视线关系。'
            seconds=max(3, min(60,round(sum(max(2.5,len(l)/4 if SPEECH.match(l) else 2.5) for l in segment))))
            shots.append(dict(number=len(shots)+1,scene=heading,sceneNo=scene_no,body=beat,
                              framing=framing,camera=camera,seconds=seconds))
    return dict(shots=shots,sceneCount=len(parsed),seconds=sum(s['seconds'] for s in shots),density=density)


def source_nodes(project, ids):
    if not isinstance(ids,list) or len(ids)>12 or any(not isinstance(k,str) for k in ids):
        raise Fault('每次最多引用 12 个本工程节点。')
    wanted=list(dict.fromkeys(ids))
    lookup={n.get('id'):n for n in project['document'].get('nodes',[]) if isinstance(n,dict)}
    selected=[]
    for k in wanted:
        n=lookup.get(k) or {}
        kind=n.get('type')
        if kind in ('script','text') and (n.get('text') or n.get('rows')):
            selected.append(dict(id=k,type=kind,title=n.get('title') or KINDS[kind],text=n.get('text',''),rows=n.get('rows',[])))
        elif kind in ('image','video','audio') and n.get('assetId'):
            selected.append(dict(id=k,type=kind,title=n.get('title') or KINDS[kind],assetId=n['assetId']))
        else:raise Fault('部分引用已移除或没有可用正文或媒体。请保存画布并重新选择。')
    return selected


class AgentDesk:
    def __init__(self,store,cloud=None):
        self.store,self.cloud=store,cloud
        self.lock=threading.RLock()
        self.pending=collections.deque()
        self.active=False
        self.stopped=threading.Event()
        self.worker=None
        with store.connect() as db:
            db.executescript(TABLES)
            for row in db.execute('SELECT id,body FROM agent_turns'):
                turn=json.loads(row['body'])
                if turn['state'] in ('queued','starting'):
                    turn.update(state='interrupted',message='工作室已重新打开。请先核对运行记录，新的提交需要再次确认。')
                    self.put(db,turn)

    @staticmethod
    def put(db,turn):
        db.execute('INSERT OR REPLACE INTO agent_turns VALUES (?,?,?,?)',
                   (turn['id'],turn['chatId'],turn['created'],pack(turn)))

    def busy(self):
        with self.lock:return bool(self.pending or self.active)

    def close(self):
        self.stopped.set()

    def chat(self,db,project,chat_id):
        row=db.execute('SELECT * FROM agent_chats WHERE id=? AND project=?',(chat_id,project)).fetchone()
        if not row:raise Fault('会话不属于当前工程。',404)
        return dict(row)

    @staticmethod
    def clean(turn):
        return {k:v for k,v in turn.items() if k not in ('blueprint','previewToken','context')}

    def snapshot(self,turn):
        if not self.cloud or not turn.get('jobId') or turn.get('state') not in ('submitted','starting','interrupted'):return turn
        try:job=self.cloud.load_job(turn['jobId'])
        except ValueError:return turn
        result=dict(turn)
        result.update(jobState=job['state'],message=job['message'],projectUuid=job.get('projectUuid',''),
                      results=job.get('results',{}))
        if job['state'] not in ('running','queued'):
            result['state']=job['state']
        return result

    def rows(self,db,chat_id):
        return [self.snapshot(json.loads(row['body'])) for row in
                db.execute('SELECT body FROM agent_turns WHERE chat=? ORDER BY created,id',(chat_id,))]

    @staticmethod
    def conversation(turns):
        parts=[]
        for t in turns[-12:]:
            if t['state']!='done':continue
            reply='\n'.join(str(r.get('text','')) for r in t.get('results',{}).values() if isinstance(r,dict)).strip()
            if not reply and t.get('plan'):reply='\n'.join(f"{s['number']} {s['scene']} {s['framing']} {s['body']}" for s in t['plan']['shots'])
            if not reply and t.get('results'):reply='已生成 '+str(len(t['results']))+' 项结果'
            parts.append('用户：'+t['messageText'][:1600]+'\n答复：'+reply[:3600])
        return '\n\n'.join(parts)[-10000:]

    def request(self,action,p):
        if not isinstance(p,dict):raise Fault('请求无效。')
        pid=p.get('projectId')
        if not isinstance(pid,str):raise Fault('请先打开一个工程。')
        project=self.store.read(pid)
        with self.store.connect() as db:
            if action in ('open','new'):
                db.execute('BEGIN IMMEDIATE')
                chats=[dict(x) for x in db.execute('SELECT id,name FROM agent_chats WHERE project=? ORDER BY created DESC',(pid,))]
                if action=='new' or not chats:
                    chat_id=uuid.uuid4().hex
                    name='新对话'
                    db.execute('INSERT INTO agent_chats VALUES (?,?,?,?)',(chat_id,pid,name,time.time()))
                    chats.insert(0,dict(id=chat_id,name=name))
                selected=p.get('chatId') if action=='open' and p.get('chatId') else chats[0]['id']
                self.chat(db,pid,selected)
                return dict(chats=chats,chatId=selected,turns=[self.clean(t) for t in self.rows(db,selected)])
            chat=self.chat(db,pid,p.get('chatId'))
            cid=chat['id']
            if action=='poll':
                return dict(turns=[self.clean(t) for t in self.rows(db,cid)])
            if action in ('preview','local'):
                prompt=valid_text(p.get('message'))
                refs=source_nodes(project,p.get('refs',[]))
                turns=self.rows(db,cid)
                turn=dict(id=uuid.uuid4().hex,chatId=cid,created=time.time(),messageText=prompt,
                          refIds=[n['id'] for n in refs],refNames=[n['title'] for n in refs],mode=action)
                if action=='local':
                    script=prompt
                    text_refs=[n['text'] or '\n'.join(pack(r) for r in n['rows']) for n in refs if n['type'] in ('text','script')]
                    if text_refs:script='\n\n'.join(text_refs)
                    if p.get('reuseSource') is True:
                        source=next((t.get('source') for t in reversed(turns) if t.get('source')),None)
                        if not source:raise Fault('此会话还没有可以继续拆解的原稿。')
                        script=source
                    turn.update(state='done',source=valid_text(script),plan=offline_plan(script,p.get('density','standard')),
                                message='本地分镜草案')
                else:
                    if not self.cloud:raise Fault('此工作室中未安装 LibTV CLI 接入。',503)
                    recipe=p.get('recipe')
                    if recipe not in RECIPES:raise Fault('请选择要生成的内容。')
                    chain=RECIPES[recipe]
                    models=p.get('models')
                    if not isinstance(models,dict):raise Fault('请先选择各步骤的模型。')
                    nodes=list(refs)
                    edges=[]
                    upstream=[n['id'] for n in refs]
                    history=self.conversation(turns) if p.get('useHistory',True) else ''
                    stages=[]
                    for i,kind in enumerate(chain):
                        model=models.get(kind)
                        if not isinstance(model,str) or not model.strip() or len(model)>150 or model.startswith('-'):
                            raise Fault('请先选择「'+KINDS[kind]+'」模型。')
                        step='agent-'+uuid.uuid4().hex
                        title=KINDS[kind]
                        direction=prompt
                        if len(chain)>1:
                            direction={'script':'将要求整理成便于拍摄的剧本与镜头表。','image':'依据输入制作一幅关键画面。','video':'依据输入生成目标镜头，保持主体和动作连续。'}[kind]+'\n'+direction
                        if i==0 and history:direction='本次任务：\n'+direction+'\n\n此前对话（参考）：\n'+history
                        nodes.append(dict(id=step,type=kind,title=title,model=model,prompt=direction,x=(i+1)*310,y=0))
                        edges.extend({'from':parent,'to':step} for parent in upstream)
                        upstream=[step]
                        stages.append(dict(id=step,type=kind,title=title))
                    blueprint=dict(projectId=pid,name=project['name'],target=stages[-1]['id'],nodes=nodes,edges=edges)
                    preview=self.cloud.request('preview',blueprint)
                    turn.update(state='preview',recipe=recipe,stages=stages,blueprint=blueprint,summary=preview['steps'],
                                contextUsed=bool(history),previewToken=preview['token'],message='待确认')
                self.put(db,turn)
                if chat['name']=='新对话':db.execute('UPDATE agent_chats SET name=? WHERE id=?',(prompt.replace('\n',' ')[:30],cid))
                return self.clean(turn)
            if action=='edit':
                row=db.execute('SELECT body FROM agent_turns WHERE id=? AND chat=?',(p.get('turnId'),cid)).fetchone()
                if not row:raise Fault('没有找到这份分镜。',404)
                turn=json.loads(row['body'])
                if not turn.get('plan'):raise Fault('仅可修改本地分镜草案。')
                shots=p.get('shots')
                original=turn['plan']['shots']
                if not isinstance(shots,list) or len(shots)!=len(original):raise Fault('分镜数目已变化。')
                for old,new in zip(original,shots):
                    if not isinstance(new,dict):raise Fault('分镜输入无效。')
                    for k,limit in [('framing',80),('camera',800),('body',30000)]:
                        value=new.get(k)
                        if not isinstance(value,str) or not value.strip() or len(value)>limit:raise Fault('请检查景别、运镜和原文。')
                        old[k]=value.strip()
                    if type(new.get('seconds')) is not int or not 1<=new['seconds']<=240:raise Fault('每镜时长可设为 1 至 240 秒。')
                    old['seconds']=new['seconds']
                turn['plan']['seconds']=sum(s['seconds'] for s in original)
                self.put(db,turn)
                return self.clean(turn)
            if action=='run':
                if p.get('confirmed') is not True:raise Fault('请先核对生成步骤、素材、账户扣费并确认。')
                if not self.cloud:raise Fault('LibTV 接入不可用。',503)
                with self.lock:
                    db.execute('BEGIN IMMEDIATE')
                    row=db.execute('SELECT body FROM agent_turns WHERE id=? AND chat=?',(p.get('turnId'),cid)).fetchone()
                    if not row:raise Fault('没有找到本次预览。',404)
                    turn=json.loads(row['body'])
                    if turn['state']!='preview':return self.clean(self.snapshot(turn))
                    status=self.cloud.request('status',{})
                    if not status.get('authorized'):raise Fault(status.get('message') or '请先连接 LibTV 账户。',409)
                    turn.update(state='queued',message='已确认，等待生成')
                    self.put(db,turn)
                    db.commit()
                    self.pending.append(turn['id'])
                    if not self.worker or not self.worker.is_alive():
                        self.worker=threading.Thread(target=self.drain,daemon=True)
                        self.worker.start()
                    return self.clean(turn)
        raise Fault('未知会话操作。',404)

    def drain(self):
        while not self.stopped.is_set():
            with self.lock:
                if not self.pending:
                    self.worker=None
                    return
                if self.cloud.busy():key=None
                else:key=self.pending.popleft();self.active=True
            if key is None:
                self.stopped.wait(.4)
                continue
            turn=None
            try:
                with self.store.connect() as db:
                    row=db.execute('SELECT body FROM agent_turns WHERE id=?',(key,)).fetchone()
                    if not row:continue
                    turn=json.loads(row['body'])
                preview=self.cloud.request('preview',turn['blueprint'])
                if preview['steps']!=turn['summary']:raise ValueError('生成计划已发生变化，请重新预览。')
                turn.update(jobId=preview['token'],state='starting',message='正在提交')
                with self.store.connect() as db:self.put(db,turn)
                if self.stopped.is_set():raise ValueError('工作室已退出，请核对任务。')
                self.cloud.request('run',dict(token=turn['jobId'],confirmed=True))
                turn.update(state='submitted',message='已提交至 LibTV')
            except (ValueError,OSError) as e:
                if turn:turn.update(state='failed',message=str(e)[:350] or '提交未完成。')
            finally:
                try:
                    if turn:
                        with self.store.connect() as db:
                            if db.execute('SELECT 1 FROM agent_chats WHERE id=?',(turn['chatId'],)).fetchone():self.put(db,turn)
                finally:
                    with self.lock:self.active=False

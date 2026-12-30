"""Classify the local records authorized through the shared library."""
import os
import re
import unicodedata
from pathlib import Path

VIDEO = set('mp4 mov m4v mkv avi wmv webm mpeg mpg flv ts m2ts vob 3gp rm rmvb mts ogv'.split())
AUDIO = set('mp3 m4a m4b wav flac aac oga ogg wma aiff'.split())
MEDIA = VIDEO | AUDIO
COURSE = re.compile(r'大师课|付费课|入门课|实战课|专业课|线上课|系统课|编剧课|摄影课|剪辑课|基础课|小清新/(?:\d+[ ._])|课程|课[堂件程表]|视听课|錄播課|录屏课|[大实战付自习专系统剪辑编剧编写故事音效微精网修基础入门公开直播听首]课|第\s*[0-9一二三四五六七八九十百零〇]{1,5}\s*[课讲技节]|教学|教[程材案]|训练营|训练班|进修班|实战班|就业班|考研网课|大师班|创作班|系统班|认证班|讲座|讲义|拉片|学历班|电影自习室|电影摄影线上|杨超.*看电影|摄影眼养成|摄影技法|编剧学习|学习剪辑|导演进修|剪辑学习|masterclass|course\b|tutorial|lecture|workshop', re.I)
FICTION = re.compile(r'小说下载|番茄下载|原著|四大名著|文学名著|经典剧本|编剧书籍|/小说/|/漫画/|/真人剧/[^/]+/[^/]+\.txt$', re.I)
WRITING=re.compile(r'编剧|編劇|剧作|戲劇|戏剧|寫作|写作|经典人物原型|创编|编创|小说|台词|臺詞|对白|對白|情节|敘事|叙事|剧本|劇本|救猫咪|创意写作|故事|人物弧|文学|修辞|故事板以外|四大名著|三国演义|水浒传|西游记|红楼梦|screenwrit|writers? guide|scriptwrit|story structure|番茄下载|原著|情感共鸣',re.I)
DIR=re.compile(r'导演|導演|视听|視聽|镜头|鏡頭|电影摄影|攝影|摄影|摄像|摄影机|摄影师|影像|视频制作|影片制作|影视|电影|分镜|拉片|布光|拍摄|调度|剪辑|剪接|蒙太奇|后期|FCPX|达芬奇|达文西|After Effects|Premiere|media composer|acting|actor|表演|演技|场面调度|cinematogr|directing|film|音效|声音设计|好莱坞|movie',re.I)
ART=re.compile(r'审美|美学|美術|美术|色彩|调色|艺术与错觉|艺术史|艺术的故事|艺术哲学|艺境|画论|绘画|设计史|视觉|视觉传达|绘画|素描|名画|构图|漫画|美感|绘本|插画|油画|画漫画|设计美学|造型艺术|艺术鉴赏|服饰|装饰艺术|midjourney|framed ink|drawing|composition|color theory|art history|design theory|艺术修养|艺术概论|艺术理论|摄影批评|速写|原动画基础|彩墨',re.I)
OTHER=re.compile(r'英文小酒馆|英语视听|咱们裸熊|英语课|英文课|英语第\d+季|Suno|音乐教程|音乐制作',re.I)

def display(name):
    # Some archived course names contain literal Unicode escape fragments.
    replacements={'2014':'—','2013':'–','3000':' ','3001':'、','ff1a':'：','ff0c':'，'}
    name=re.sub(r'(?:\\?u)(2014|2013|3000|3001|ff1a|ff0c)',lambda m:replacements[m.group(1).lower()],name,flags=re.I)
    name=re.sub(r'^【课时(\d+)】视听语言部分\d+[—–-]+',lambda m:f'第{int(m.group(1))}课 · ',name)
    lesson=re.match(r'^(\d+)\.第(\d+)课[_ -]+(.+)$',name)
    if lesson and int(lesson.group(1))==int(lesson.group(2)):name=f'第{int(lesson.group(1))}课 · {lesson.group(3)}'
    if re.search(r'[╣╢╖╡│░▒╕╛┤ΘΣπµ]{1}', name):
        try: return name.encode('cp437').decode('utf-8')
        except (UnicodeEncodeError,UnicodeDecodeError): pass
    return name

def normalized(path):
    return unicodedata.normalize('NFKC',display(path))

def section_for(path):
    parts=[normalized(s) for s in path.split('/')]
    if OTHER.search(path):return 'other'
    if '/漫画/' in path: return 'aesthetics'
    if '/番茄下载/' in path or '/番茄小说下载/' in path or FICTION.search(path) and not ('编剧书籍' in path or '/漫画/' in path):return 'writing'
    # An identifiable course decides the discipline of its lessons.
    filename=parts[-1]
    if Path(path).suffix.lower()[1:] in MEDIA:
        for part in reversed(parts[:-1]):
            if any(w in part for w in ('视听语言','视觉导演','达芬奇','影视剪辑')):return 'directing'
            if '编剧' in part or '创编' in part or '剧本' in part or '故事课' in part or '故事创作' in part:return 'writing'
            if ART.search(part):return 'aesthetics'
            if DIR.search(part):return 'directing'
            if part=='小清新':return 'directing'
    if re.search(r'编剧|編劇|写作|寫作|剧作|劇作|救猫咪|剧本写|剧本结构|经典人物原型',filename):return 'writing'
    if re.search(r'镜头的语法|镜头设计|电影镜头|摄影机|大师镜头|分镜头|导演|视听语言|电影艺术.*形式与风格|电影的形式与风格',filename):return 'directing'
    for part in reversed(parts):
        if ART.search(part):return 'aesthetics'
        if WRITING.search(part):return 'writing'
        if DIR.search(part):return 'directing'
    return 'other'

def collection_for(path,kind):
    pieces=[display(x) for x in Path(path).parent.parts]
    if pieces and pieces[-1]=='漫画' and len(pieces)>1:return pieces[-2]+' · 漫画'
    if len(pieces)<=3:return '独立书籍' if kind=='book' else '单项资料'
    if kind in ('video','audio'):
        for p in pieces:
            if 'Suno+Suno' in p or '310审美专项' in p:return p
        for p in reversed(pieces):
            if len(p)>2 and not re.fullmatch(r'[\s{\[\d}\]\-_.]*课程|视频教程|补充学习',p) and (COURSE.search(p) or '审美专项' in p or '中影华龙' in p or p in ('影视美学','好莱坞摄影技法','咱们裸熊','老白分镜')): return p
    if re.fullmatch(r'T\d+',pieces[-1]):return '影视全链路原始资料'
    if pieces[-1] in ('Downloads','Desktop','Documents'):return '独立书籍' if kind=='book' else '单项资料'
    return pieces[-1]


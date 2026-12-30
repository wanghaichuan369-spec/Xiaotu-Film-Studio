"""Offline screenplay parsing and motivated coverage for a storyboard workspace."""
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
import codecs
import os
import json
import re
import stat
import subprocess
import unicodedata
import uuid
import xml.etree.ElementTree as ET
import zipfile

BASE = Path(__file__).absolute().parent
PROTECTED = re.compile(r"别[\s_-]*动|別[\s_-]*動|别[\s_-]*動|別[\s_-]*动|不要[\s_-]*动|勿[\s_-]*动|請勿[\s_-]*動|do[\s_-]*not[\s_-]*touch", re.I)


@lru_cache(maxsize=1)
def templates():
    return json.loads((BASE / "templates.json").read_bytes())


def checked_file(path):
    path = Path(path).absolute()
    if ".." in path.parts or any(PROTECTED.search(unicodedata.normalize("NFKC", v)) for v in path.parts):
        raise ValueError("这个路径受保护。")
    # These are the two standard system spellings used by macOS file upload staging.
    if os.name!="nt" and path.parts[1:2] in (("var",), ("tmp",)):
        path = Path("/private").joinpath(*path.parts[1:])
    for p in (*reversed(path.parents), path):
        if p.is_symlink():
            raise ValueError("请选择实际剧本文件，不能读取替身或链接。")
    if not stat.S_ISREG(path.stat().st_mode):
        raise ValueError("请选择一份剧本文件。")
    return path


def norm(s):
    return re.sub(r"[ \t]+", " ", s.strip())


def short(s, length):
    return s if len(s) <= length else s[:length].rstrip()+"…"


def _xml_docx(path):
    with zipfile.ZipFile(path) as archive:
        member = archive.getinfo("word/document.xml")
        if member.file_size > 128 * 1024**2:
            raise ValueError("这份 Word 文档的正文 XML 超过 128 MB，请按幕导入。")
        root = ET.fromstring(archive.read(member))
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    lines = []
    for p in root.iter(ns+"p"):
        words = []
        for node in p.iter():
            if node.tag in (ns+"t", ns+"tab", ns+"br", ns+"cr"):
                words.append(node.text or "" if node.tag==ns+"t" else "\t" if node.tag==ns+"tab" else "\n")
        text = "".join(words)
        style = p.find(ns+"pPr/"+ns+"pStyle")
        kind = style.get(ns+"val","").casefold() if style is not None else ""
        if "sceneheading" in kind and text and not heading(text):
            text = "场景："+text
        elif kind=="character" and text and not text.endswith(("：",":")):
            text += "："
        lines.append(text)
    return "\n".join(lines)


def _xml_fdx(path):
    root=ET.parse(path).getroot()
    if root.tag.rsplit("}",1)[-1]!="FinalDraft":
        raise ValueError("此文件不含 Final Draft 剧本正文。")
    content=next((n for n in root if n.tag.rsplit("}",1)[-1]=="Content"), None)
    if content is None:
        raise ValueError("FDX 缺少剧本正文。")
    out=[]
    for p in content.iter():
        if p.tag.rsplit("}",1)[-1]!="Paragraph":
            continue
        t="".join(n.text or "" for n in p.iter() if n.tag.rsplit("}",1)[-1]=="Text")
        kind=p.get("Type","")
        if kind=="Character" and t:
            t=t.rstrip("：:")+"："
        if kind=="Scene Heading" and t and not heading(t):
            t="场景："+t
        out.append(t)
    return "\n".join(out)


def _text(path):
    raw=path.read_bytes()
    if raw.startswith((codecs.BOM_UTF32_LE,codecs.BOM_UTF32_BE)):
        return raw.decode("utf-32")
    if raw.startswith((codecs.BOM_UTF16_LE,codecs.BOM_UTF16_BE)):
        return raw.decode("utf-16")
    if len(raw)>8 and raw[:200].count(0) > min(30,len(raw)//5):
        for enc in ("utf-16-le","utf-16-be"):
            try:
                data=raw.decode(enc)
                if re.search(r"[A-Za-z]{3}|[\u4e00-\u9fff]{3}",data) and "\x00" not in data:
                    return data
            except UnicodeError:
                pass
    for enc in ("utf-8-sig","gb18030","big5","cp1252"):
        try:
            data=raw.decode(enc)
            if "\x00" not in data:
                return data
        except UnicodeError:
            pass
    raise ValueError("未能识别文本编码，请另存为 UTF-8 文本。")


def extract(path):
    source=checked_file(path)
    ext=source.suffix.lower()
    try:
        if ext==".docx":
            text=_xml_docx(source)
        elif ext==".fdx":
            text=_xml_fdx(source)
        elif ext in (".txt",".md",".markdown",".fountain",".text"):
            text=_text(source)
        elif ext==".pdf":
            helper=BASE/"scriptpdf"
            if helper.is_file() and os.name!="nt":
                p=subprocess.run([str(helper),str(source)],capture_output=True)
                if p.returncode:
                    raise ValueError(p.stderr.decode(errors="replace").strip().splitlines()[-1] if p.stderr.strip() else "PDF 读取失败。")
                text=p.stdout.decode("utf-8")
            else:
                from pypdf import PdfReader
                try:
                    doc=PdfReader(str(source))
                    if doc.is_encrypted:raise ValueError("该 PDF 需要密码，请提供可读版本。")
                    text="\n\n".join(p.extract_text() or "" for p in doc.pages)
                except Exception as exc:
                    raise ValueError("无法提取 PDF 文字，请使用未加密的文字版 PDF。") from exc
        elif ext in (".doc",".rtf",".odt"):
            if os.name=="nt":
                raise ValueError("请将此文档另存为 DOCX、文字版 PDF 或 TXT 后再导入。")
            p=subprocess.run(["/usr/bin/textutil","-convert","txt","-encoding","UTF-8","-stdout",str(source)],capture_output=True,timeout=180)
            if p.returncode:
                raise ValueError("系统未能读取文档，请另存为 DOCX 或纯文本。")
            text=p.stdout.decode("utf-8-sig")
        else:
            raise ValueError("支持 TXT、Markdown、Fountain、DOCX、DOC、RTF、ODT、FDX 和 PDF。")
    except (ET.ParseError, KeyError, zipfile.BadZipFile) as ex:
        raise ValueError("文件内部结构不完整，无法读出剧本。") from ex
    if not text.strip():
        raise ValueError("这份文件没有可读取的剧本文字。")
    return text.strip()


SLUG = re.compile(r"^(?:第[〇零一二三四五六七八九十百千\d]+[场場幕集]|(?:场景|場景|场次|場次|场|場|镜号|SCENE)\s*[：:#\d一二三四五六七八九]|(?:INT(?:\.?\s*/\s*EXT)?|EXT(?:\.?\s*/\s*INT)?|I/E|E/I)(?:\.|\s|$)|[内外內]景(?:\s|[.。·:：/—－-]|$)|\d{1,3}[-－.]\d{1,3}(?:[ .、:：-]|$)|(?:\d{1,3}|[一二三四五六七八九十百]+)[、.．]\s*(?=.{0,45}(?:[内外內]景|[日夜晨昏]\s*[/· ]\s*[内外內]|[内外內]\s*[/· ]\s*[日夜晨昏]|[ \t·/—－-][日夜晨昏]$)))",re.I)
SLUG_END=re.compile(r"(?:^|[\s/·—－-])(?:[日夜晨昏]|黄昏|清晨|傍晚|深夜|黎明|白天|日出|日落)(?:[\s/·—－-]+[内外內]景?)?$|[\s/·—－-][内外內]景?$")
SPEAKER=re.compile(r"^(?:@)?(?P<name>[A-Za-z][A-Za-z0-9 .’'\-]{0,33}|[\u3400-\u9fff·]{1,10})(?P<aside>\s*[（(][^）)\n]{1,35}[）)])?\s*[：:]\s*(?P<words>.*)$")
CAPS=re.compile(r"^@?(?:[A-Z][A-Z0-9'’\-.]*(?: [A-Z][A-Z0-9'’\-.]*){0,3})(?:\s*\((?:V\.?O\.?|O\.?S\.?|CONT.?D|OFF|ON RADIO)\))?$")
CUE_NAMES={"内景","外景","日","夜","晨","场景","场次","角色","人物","出场人物","字幕","注","场记","动作","画面","镜头","特写","蒙太奇","旁注","音效","环境音","音响","音樂","声音","音乐","转场","SCENE","CUT","SFX","ACTION","CAMERA","MUSIC","TITLE","TITLES","TIME","LOCATION","场面","道具"}
DIRECTION=re.compile(r"^(?:CUT TO|FADE (?:IN|OUT)|DISSOLVE TO|SMASH CUT TO|MATCH CUT TO|INTERCUT|MONTAGE|CONTINUED|切至|切到|淡入|淡出|叠化|黑场|转场|蒙太奇)(?:\b|\s|[。：:，,]|$)",re.I)
ASIDE=re.compile(r"^(?:\([^)]*\)|（[^）]*）)$")
NARR_LABEL=re.compile(r"^(旁白|内心独白|画外音|画外声|獨白|VO|V\.?O\.?|NARRATOR)\s*[：:]",re.I)


def heading(line):
    t=line.strip().strip("*").strip()
    if t.startswith("#") and re.match(r"^#{1,5}\s+.",t):
        return norm(t.lstrip("#"))
    clean=t.strip("【】[]")
    if not clean: return ""
    if len(clean)<=130 and (SLUG.match(clean) or (len(clean)<=55 and not re.search(r"[。！？!?，,]",clean) and SLUG_END.search(clean))):
        return clean
    if t.startswith(".") and len(t)>1 and t[1]!=".":
        return t[1:].strip()
    return ""


@dataclass
class Beat:
    text:str
    cue:str=""
    speaker:str=""
    spoken:str=""
    people:list=field(default_factory=list)
    start:int=0
    end:int=0


@dataclass
class Scene:
    name:str
    blocks:list=field(default_factory=list)


def is_cue_name(name):
    name=name.strip()
    return (name.upper() not in CUE_NAMES and not re.search(r"摄像|摄影机|镜头|远景|全景|中景|近景|特写|光线|灯光|说明|备注|大全景",name)
            and not re.search(r"^(?:他|她|他们|她们).{2,}(?:说|问|道|喊|想)$",name))


def speaker_line(line):
    match=SPEAKER.match(line)
    if match and is_cue_name(match["name"]):
        return match["name"].strip(), match["words"].strip()
    return "", ""


EVENT_PATTERNS = (
    ("titlecard", r"^(?:字幕|片名|题字|黑屏字幕|TITLE CARD|SUPER\s*:|INTERTITLE)"),
    ("projection",r"一束光.{0,24}(?:银幕|幕布)|光束.{0,20}(?:越过|穿过|投在)|画面投在|project(?:ed|ion) (?:onto|across)|beam.{0,22}screen"),
    ("empty_reveal",r"(?:玻璃|窗口|门口|帘子|柜台|房间|街上|门|座位|床)[后里面内外边上前旁]{0,4}(?:已经|早已|竟|却|仍然)?(?:没人|没有人|空无一人|空了)|no one (?:there|inside|behind)|nobody (?:there|inside|behind)"),
    ("mechanism",r"胶片盘.{0,8}转动|卷盘.{0,8}(?:转动|停下)|胶片.{0,12}滑下|齿轮.{0,8}转|reels? (?:turn|spin)|gears? (?:turn|stop)"),
    ("sound",r"^(?:环境音|音效|声音|SFX|SOUND)\s*[：:]|敲门声|脚步声|铃声|吱呀|咔哒|嘀嗒|响起|传来|隐约听到|电话响|忽然安静|滴答|轰鸣|鸣笛|\b(?:ringtone|footsteps|doorbell|a knock|sounds? of|we hear|rings? out|rings?|rumble[sd]?)\b"),
    ("exchange",r"递(?:给|出|过|来|上)|交(?:给|到|还)|接(?:过|住|下)|夺(?:过|走)|传递|松开.{0,5}手|\b(?:hands? (?:over|him|her|the)|passes? (?:the|him|her)|takes? (?:it|the .+?) from|receives?)\b"),
    ("reveal",r"原来|竟是|赫然|映出|显现|显出|露出|亮出|才发现|看清|终于看到|浮现|出现|\b(?:reveal[sed]*|emerges?|appears?|discovers?|comes? into view)\b"),
    ("light",r"灯.{0,4}(?:熄|灭|暗|亮)|光束|开灯|关灯|忽明忽暗|火光|投影.*亮|\b(?:lights? (?:up|go out|flicker)|beam of light|projector flickers?|goes dark)\b"),
    ("contact",r"放(?:下|在|到)|按下|合上|撕开|掀开|扣上|插(?:入|进)|贴在|取出|拧开|摊开|伸手|捡起|拿起|拿出|掏出|拭去|擦拭|装进|\b(?:sets? (?:down|it)|press(?:es)?|unfolds?|opens? the letter|picks? up|places? (?:it|the)|unlocks?)\b"),
    ("threshold",r"推(?:开|门)|穿过.{0,6}门|门.{0,5}(?:开了|关上)|走进|闯入|进入|跨过|踏进|门槛|把门打开|推开了?门|开了门|走出.{0,4}门|\b(?:enters?|steps? (?:in|inside|out)|walks? (?:in|into|out)|through the door|opens? the door|cross(?:es)? the threshold)\b"),
    ("detail",r"写着|刻着|字迹|读到|看清.{0,6}字|屏幕上|照片上|票根上|票面上|日期是|招牌上|字亮着|信上|微距|特写|\b(?:reads?|inscription|insert shot|close[- ]up|on the screen|written on|engraved)\b"),
    ("departure",r"离开|渐行渐远|走远|远去|消失在|退出|走掉|离去|\b(?:leaves?|exits?|walks? away|disappears? into|fades? into the distance)\b"),
    ("gaze",r"抬(?:头|眼)|望(?:向|着|见)|看(?:向|着|见)|盯(?:住|着)|目光|循声|回头|对视|瞥|凝视|\b(?:looks? (?:at|up|away|back)|stares?|glances?|gazes?|watches?)\b"),
    ("vertical",r"爬上|攀上|上楼|下楼|升起|坠下|落到地|抬升|\b(?:climbs?|ascends?|descends?|rises?|falls? (?:down|from))\b"),
    ("travel",r"穿过|走过|疾步|跑向|跑到|冲到|奔向|追上|划过|横穿|绕过|走向|冲向|穿行|奔跑|驶过|驶向|一路|沿着|踱步|\b(?:walks?|runs?|strides?|follows?|drives?|cross(?:es)?|rush(?:es)?|races?|moves? across)\b"),
    ("pause",r"停(?:住|下|顿)|沉默|静默|没有回答|没有说话|僵住|低下头|垂下眼|咽下|犹豫|怔住|沉吟|\b(?:hesitates?|silent|silence|pauses?|freezes?|stops?|does not answer)\b"),
    ("ensemble",r"人群|众人|所有人|挤满|齐刷刷|四散|\b(?:crowd|everyone|gathered|the group)\b"),
    ("ambience",r"雨(?:落|水|丝|声|夜|下|停)|空荡|空无一人|夜色|暮色|雾气|风(?:起|吹)|天际|灯火|远山|海浪|\b(?:rain|empty|distant|dawn|mist|skyline|wind|sunset|waves)\b")
)
EVENTS=tuple((k,re.compile(x,re.I)) for k,x in EVENT_PATTERNS)


def cue_for(text):
    if re.search(r"^(?:雨水|雨滴|雨丝|海浪|风声|雾气|树影|雨声|Raindrops?|Rainwater)",text,re.I) and re.search(r"沿着|落[到下]|划过|流过|drips?|falls?",text,re.I):
        return "ambience"
    return next((k for k,rg in EVENTS if rg.search(text)),"observe")


def sentences(text):
    # Closing quotation marks travel with their sentence; unmatched final words survive.
    return [s.strip() for s in re.findall(r"[^。！？!?\n]+(?:[。！？!?]+[”’」』\"]*|$)|[。！？!?]+",text) if s.strip()]


def action_units(text):
    s=sentences(text)
    if not re.search(r"[。！？!?]",text):
        s=re.split(r'(?<=[.])\s+(?=[A-Z“"])',text)
    if not s:
        return [text]
    pieces=[]
    for sentence in s:
        # A physical action and its separately readable consequence can need two views.
        chunks=re.split(r"(?<=[，,])\s*(?=(?:票面上|信上写|屏幕上|照片背面|玻璃后|窗口后|门后却|这时才|这才发现|原来是|上面写着|却发现))", sentence)
        pieces.extend(chunks)
    out=[]
    for unit in pieces:
        unit=unit.strip()
        if not unit: continue
        cue=cue_for(unit)
        if out and len(unit)+len(out[-1])<140 and cue==cue_for(out[-1]):
            out[-1] += (" " if out[-1][-1:].isascii() else "") + unit
        else:
            out.append(unit)
    return out


def long_parts(text,limit=1000):
    while len(text)>limit:
        # Prefer a natural break late in the window. This bound is for extremely
        # long unformatted input; it keeps every character and source sequence.
        m=list(re.finditer(r"[。！？，；;.!?、\s]",text[limit//2:limit]))
        at=limit//2+m[-1].end() if m else limit
        yield text[:at]
        text=text[at:]
    if text:yield text


def parse(text):
    raw=text.replace("\r\n","\n").replace("\r","\n").replace("\f","\n\n").splitlines()
    scenes=[]
    cur=Scene("未标场景")
    i=0
    while i<len(raw):
        start=i+1
        t=raw[i].strip()
        i+=1
        if not t: continue
        slug=heading(t)
        if slug:
            if cur.blocks or cur.name!="未标场景":
                scenes.append(cur)
            cur=Scene(slug)
            continue
        if DIRECTION.match(t) and len(t)<60:
            cur.blocks.append(Beat(t,"transition",start=start,end=i))
            continue
        name,words=speaker_line(t)
        if not name and NARR_LABEL.match(t):
            name,words=re.split("[:：]",t,maxsplit=1)
        if not name and CAPS.match(t) and i<len(raw) and raw[i].strip() and not heading(raw[i].strip()) and not DIRECTION.match(t):
            name=t.lstrip("@").strip()
        if not name and t.startswith("@") and len(t)<18:
            name=t.lstrip("@").strip()
        if not name and re.fullmatch(r"[\u3400-\u9fff·]{1,5}(?:[（(][^）)]{1,8}[）)])?",t) and i<len(raw):
            follow=raw[i].strip()
            if follow.startswith(("“","「","『","（","(")) or (i>1 and raw[i-2].strip()=="" and (i+1==len(raw) or not raw[i+1].strip()) and follow.endswith(("？","！","。"))):
                if is_cue_name(t):name=t
        if name:
            lines=[t]
            if not words:
                while i<len(raw) and raw[i].strip() and not heading(raw[i].strip()):
                    following=raw[i].strip()
                    if speaker_line(following)[0] or DIRECTION.match(following) or (CAPS.match(following) and not ASIDE.match(following)): break
                    if words and re.search(r"[\u4e00-\u9fff]",following) and not ASIDE.match(following) and not following.startswith(("“","「","『")):break
                    lines.append(following)
                    if not ASIDE.fullmatch(following):
                        words=norm(words+" "+following)
                    i+=1
            if words or len(lines)>1:
                dialog_style="narration" if NARR_LABEL.match(name+"：") or re.search(r"(?:V\.O\.|旁白|画外音)",name,re.I) else "dialogue"
                source="\n".join(lines)
                if len(source)<=1000:cur.blocks.append(Beat(source,dialog_style,name,words,start=start,end=i))
                else:
                    for segment in long_parts(source):
                        cur.blocks.append(Beat(segment,dialog_style,name,segment,start=start,end=i))
                continue
        if re.fullmatch(r"[【\[].*[】\]]",t) and len(t)<60 and not heading(t):
            cur.blocks.append(Beat(t,cue_for(t),start=start,end=i))
        else:
            for unit in action_units(t):
                for segment in long_parts(unit):
                    cur.blocks.append(Beat(segment,cue_for(segment),start=start,end=i))
    if cur.blocks or cur.name!="未标场景":scenes.append(cur)
    return scenes


PROPS={
 "招牌":r"招牌|霓虹字|neon sign|cinema sign", "电影票":r"电影票|票根|票面|旧票|ticket stub|cinema ticket", "放映机":r"放映机|投影机|projector", "胶片":r"胶片|胶卷|卷盘|拷贝罐|film reel|celluloid",
 "信件":r"信封|信纸|(?:一封|这封|那封|封)(?:旧)?信|信件|\bletter\b|envelope", "照片":r"照片|相片|拍立得|photograph|snapshot",
 "钥匙":r"钥匙|鑰匙|\bkeys?\b","电话":r"电话|手機|手机|对讲机|\b(?:phone|cellphone|telephone|walkie-talkie)\b",
 "行李箱":r"行李|旅行箱|皮箱|suitcase|luggage","手表":r"手表|怀表|腕表|手錶|wristwatch|pocket watch",
 "书":r"书页|书本|笔记本|本子|\b(?:book|notebook)\b","玻璃杯":r"水杯|杯子|玻璃杯|酒杯|\b(?:glass|cup)\b",
 "伞":r"雨伞|傘|撑伞|umbrella","纸张":r"纸条|纸张|纸片|清单|账单|纸上|note on|sheet of paper",
 "椅子":r"座椅|椅背|椅子|空座位|\bchairs?\b","门":r"门口|门框|门把|推门|推开门|打开门|门打开|房门|门扇|door",
 "窗":r"窗台|窗户|窗口|玻璃窗|window","灯":r"台灯|壁灯|路灯|灯泡|荧光灯|lantern|\blamp\b",
 "显示屏":r"屏幕|显示器|monitor|screen","镜子":r"镜子|镜面|梳妆镜|\bmirror\b","时钟":r"钟表|挂钟|钟面|\bclock\b",
 "车":r"汽车|车辆|轿车|面包车|\b(?:car|vehicle|taxi)\b","船":r"小船|海船|渔船|轮船|\b(?:boat|ship)\b","门票":r"车票|门票|\bticket\b",
}
PROPS={name:re.compile(pattern,re.I) for name,pattern in PROPS.items()}
SETTINGS=(
 ("放映室",r"放映(?:室|间)|projection (?:room|booth)"),
 ("售票窗口",r"售票(?:窗|亭|处|厅)|票房|ticket (?:window|booth|office)|box office"),
 ("电影院",r"影院|电影院|影厅|放映厅|cinema|movie (?:theater|theatre)"),
 ("站台",r"月台|站台|火车站|地铁站|train station|platform"),
 ("海岸", r"海岸|海边|码头|河边|岸边|海面|beach|coast|pier|harbou?r|river"),
 ("树林",r"树林|林中|森林|forest|woods"),("街道",r"街道|街口|街边|巷子|街巷|街上|街头|马路|大街|alley|\bstreet\b"),
 ("走廊",r"走廊|通道|长廊|corridor|hallway"),("楼梯",r"楼梯|台阶|stair"),("办公室",r"办公室|会议室|office"),
 ("医院",r"医院|病房|hospital|ward"),("车厢",r"车内|车厢|车里|inside the car|coach|car interior"),
 ("教室",r"教室|课堂|classroom"),("厨房",r"厨房|kitchen"),("房间",r"客厅|卧室|房间|屋内|公寓|apartment|bedroom|living room"),
 ("广场",r"广场|操场|旷野|沙漠|荒原|square|prairie|desert"),("田野",r"田野|田间|草甸|\bfields?\b|meadow"),("舞台",r"舞台|剧场|stage|theatre"),
)
SETTING_RG=[(name,re.compile(x,re.I)) for name,x in SETTINGS]
TIMES=(("雨夜",r"雨夜|雨中.{0,4}夜|rainy night"),("夜",r"深夜|夜幕|黑夜|夜景|\bnight\b|(?:^|[/ ·—-])夜(?:$|[/ ·—-])"),("黄昏",r"黄昏|傍晚|暮色|dusk|sunset"),("清晨",r"黎明|晨光|清晨|dawn"),("日",r"白天|日光|morning|afternoon|\bday\b|(?:^|[/ ·—-])日(?:$|[/ ·—-])"))


def environment(scene):
    intro=" ".join(b.text for b in scene.blocks[:3] if b.cue not in ("dialogue","narration"))
    locs=[name for name,rg in SETTING_RG if rg.search(scene.name)] or [name for name,rg in SETTING_RG if rg.search(intro)]
    time=next((name for name,rg in TIMES if re.search(rg,scene.name+" "+intro,re.I)),"")
    if not locs and scene.name!="未标场景":
        locs=[scene.name]
    return " · ".join([*locs[:2],*([time] if time else [])]) or (scene.name if scene.name!="未标场景" else "中性场地")


ACTION_PREFIX=re.compile(r"(?:^|[。！？；，、\s])([\u3400-\u9fff·]{1,5}?)(?=拿着|握着|抱着|举着|提着|站定|走到|快步|盯住|抬起|抬头|抬眼|拿起|拿出|掏出|俯身|举起|垂下|把|将|走进|走向|走过|走到|推开|推门|低头|低声|轻声|迟疑|停住|停下|转身|回过头|回头|沉默|没有回答|没说话|看向|看着|望向|望着|躲进|伸手|递给|接过|盯着|转过|站在|站起|坐在|坐下|跑向|跑进|跑到|从口袋|问道|说道|看见)")
NOT_PERSON={"他","她","它","两人","几人","他们","她们","一只","人们","大家","忽然","突然","这时","随即","然后","只见","镜头","摄影机","摄影师","观众","视线","目光","双手","有人","手","转身","又","门","风","雨","列车","汽车","雨水","灯光","影子","声音","画面","字幕","此时","黑暗中","这","那","一束光","一只手","所有人","之后","一边","缓缓","慢慢","轻轻"}
OCCUPATION=re.compile(r"妈妈|爸爸|女孩|男孩|青年|老人|少女|少年|男人|女人|孩子|小孩|小贩|母亲|父亲|女儿|儿子|姐姐|妹妹|弟弟|哥哥|老师|学生|乘客|司机|售票员|放映员|管理员|医生|护士|警察|警官|记者|老板|店员|服务员|客人|旅人|船长|水手|店主|守门人")
EN_ACTOR=re.compile(r"(?:^|[.!?]\s+)([A-Z][a-z]+(?: [A-Z][a-z]+)?|[A-Z]{2,})(?=\s+(?:walks?|opens?|enters?|steps?|sets?|turns?|takes?|goes|looks?|sits?|stands?|glances?|pushes|runs?|listens?|smiles?|closes?|hands?|clutches|catches|picks?|raises?|drops?|waits?))")
def people_in(text,declared):
    matches=[]
    for name in declared:
        if not name or name in NOT_PERSON:continue
        if re.search(re.escape(name),text,re.I):
            matches.append((text.casefold().find(name.casefold()), name))
    for m in ACTION_PREFIX.finditer(text):
        name=re.sub(r"^(?:随后|这时|突然|忽然|接着|很快|然后)","",m[1])
        name=re.sub(r"(?:缓缓地?|轻轻地?|慢慢地?|猛地|又|才|正|也)$","",name)
        if not name or name in NOT_PERSON or any(term in name for term in ("窗","墙","镜","只手","钥匙","信封","楼梯","一位","一个","盏灯","雨水","不再","向前","伸手","仍然","终于","走廊")):continue
        if not any(name in d or d in name for d in declared):
            matches.append((m.start(1),name))
    for rg in (OCCUPATION,EN_ACTOR):
        for m in rg.finditer(text):
            name=m[1] if rg is EN_ACTOR else m[0]
            if name.casefold() not in {"she","he","the","someone","it","they"} and not any(name.casefold() in d.casefold() or d.casefold() in name.casefold() for d in declared):
                matches.append((m.start(),name))
    out=[]
    for _,name in sorted(matches,key=lambda item:item[0]):
        if all(name.casefold()!=v.casefold() for v in out):out.append(name)
    return out


def unique(seq):
    return list(dict.fromkeys(v for v in seq if v))


def identify(scene):
    declared=unique(re.sub(r"\s*[（(].*$","",b.speaker).strip() for b in scene.blocks if b.cue=="dialogue")
    for b in scene.blocks:
        if b.speaker:
            who=re.sub(r"\s*[（(].*$","",b.speaker).strip()
            b.people=[who] if b.cue=="dialogue" else []
        else:
            b.people=people_in(b.text,declared)
    return declared


def runs(scene):
    beats=scene.blocks
    groups=[]
    i=0
    while i<len(beats):
        b=beats[i];group=[b];i+=1
        # A punctuation-only formatting cue stays attached to the action it introduces.
        if b.cue=="transition" and i<len(beats):
            group.append(beats[i]);i+=1;b=group[-1]
        # Leave uncomplicated exchanges in a common frame; interruptions, questions and held reactions can motivate a new view.
        if b.cue=="dialogue" and i<len(beats) and beats[i].cue=="dialogue" and b.speaker!=beats[i].speaker:
            if len(b.spoken)+len(beats[i].spoken)<=80 and not re.search(r"[?!？！]|打断|喝止|shouts?|interrupt",b.text,re.I):
                group.append(beats[i]);i+=1
        elif b.cue in ("observe","travel","exchange","contact","ambience") and i<len(beats) and beats[i].cue==b.cue:
            if len(b.text)+len(beats[i].text)<160:
                group.append(beats[i]);i+=1
        groups.append(group)
    return groups

# Choices are recommendations, not claims that the author wrote the proposed staging.
# size, camera position, angle, room layout, composition, optics, move, staging, motivation, edit
PLANS={
 "projection":("wide","rear_three_quarter","eye","depth","leading","wide","pan_right","从投影的出发处向光线落点摇摄，把前景和银幕组织在一条观看路径里。","同一束光联系两个空间层次，镜头跟随它的去向，能说明画面最终在哪里出现。","光线落到目标处停止摇摄，保留画面可辨的时间。"),
 "empty_reveal":("medium","pov","eye","offscreen","frame","normal","push","视线越过边缘，缓慢推进，留出足够时间看清原本期待出现的位置。","空位本身回答了上一步的寻找，推进停止于可以确认无人之处。","保持空位一拍，再回到观看者。"),
 "mechanism":("detail","side","eye","single","diagonal","macro","static","在近距离观察装置从静止到运转的具体变化，保证工作部件和方向清楚。","这个细小变化交代了事件已开始或停止，是进入下一幅画面的依据。","机械动作清楚后，接它产生的视觉或听觉结果。"),
 "ambience":("wide","observer","eye","open","horizon","wide","static","先从环境本身入画，让可见的空间线索有时间被辨认。","本段首先描述环境。先找准人将从哪里出现，后面的靠近才有参照。","在新的动作或声源进入时切近。"),
 "open":("full","three_quarter","eye","depth","depth","wide","static","同框保留人物、站位与活动范围，完整呈现开场动作。","观众第一次进入这一场，需要看见人物与场地的关系。","待一个人物或物件取得注意后再收紧。"),
 "observe":("medium","three_quarter","eye","single","thirds","normal","static","选一个看得清主体动作的机位，保持到动作产生结果。","这段信息可在一次观察中读完，为表演留下连续的时间。","接下一次注意转移或动作结果。"),
 "exchange":("medium","side","eye","two_shot","balance","normal","static","侧向保留发起者的手、接收者和交接位置，看到物件转移到哪一侧。","物件归属是这段动作的变化。把接触、接住和松手放在同一可读区域。","确定交接后的持有状态，再接人物反应。"),
 "contact":("medium_close","three_quarter","slight_high","tabletop","thirds","normal","static","顺着原有手部动作构图，保住起手、接触点和动作落点。","观众需要把动作和结果连在一起；画面距离应足以同时看清两者。","动作停稳、道具位置明确时接下一镜。"),
 "detail":("detail","pov","slight_high","tabletop","center","macro","static","让原文点出的物件或文字占据视野中心并保持稳定。","这一处细节将提供可以核对的信息，先给观众看清与阅读的时间。","在细节能够辨认后接回观看者或后续动作。"),
 "gaze":("medium_close","three_quarter","eye","offscreen","eyeroom","portrait","static","维持视线方向的留白，记录目光开始或转移的瞬间。","这一镜先交代谁在看。下一镜出现的对象有了可接续的高度与方位。","在目光落定后，按下一句原文决定是否反打。"),
 "reveal":("medium","rear_three_quarter","eye","foreground","layer","normal","push","保留遮挡和视线关系；当原文首次揭示对象时，再让它进入清楚的位置。","观众的认知在这里改变，移动的终点应恰好交代新增的信息。","揭示物清楚以后停机，接收下一反应。"),
 "light":("medium","observer","eye","depth","silhouette","normal","static","给光源或被照亮的区域留位置，在同一画框里观察明暗前后的变化。","固定参照能让新出现或消失的细节更明显。","等亮暗改变后的对象有足够辨识时间。"),
 "threshold":("full","doorframe","eye","threshold","frame","wide","static","把入口的边缘和人物行进路线放在同一画框，记录完整的跨入或跨出。","通过门槛会改变人物所属空间，观众需要知道他从哪边来、到了哪边。","借门框或最后一步接入新空间的方向。"),
 "travel":("full","side","eye","axis_path","eyeroom","wide","track_right","摄影机从同一侧随主体平移，保持起点与前进方向清楚。","主体的位移改变了空间关系，跟随可以同时看见行动和经过的地标。","以停点、转弯或到达地标结束这段随行。"),
 "vertical":("full","three_quarter","low","vertical","diagonal","wide","tilt_up","先让起点可读，再随垂直动作改变视线高度，最后看到终点。","主体的高度发生变化，观众需要把原来的位置与新的位置连起来。","在动作顶点或落点处稳定画面。"),
 "departure":("wide","rear","eye","reestablish","negative","normal","static","让离去者在画内改变与地点的距离；保留原位置形成参照。","离场改变了在场关系，用同一画面给出离开前后的差别。","人物离开后为原地状态留一拍。"),
 "pause":("close","three_quarter","eye","single","eyeroom","portrait","static","留在人物停止动作的一刻，让反应在下一句之前完整发生。","停顿本身承担了表演变化。过早切走会失去观众读取这个变化的机会。","等下一动作真正发起，或将沉默延续至下一视点。"),
 "sound":("medium","observer","eye","offscreen","negative","normal","static","画内保持当前可见对象，把原文的声音放到准确的方位。","听见某件事与看见声源可以分开。先按剧本确定观众能否知道它来自哪里。","声音可延续至下镜；原文揭示前保留声源的未知。"),
 "ensemble":("wide","high_mount","slight_high","group","triangle","wide","static","给群体动作和关键人物各留一个可辨的位置，观察队形怎样改变。","多人的同一反应或分歧，需要先有可比较的空间关系。","在人群中出现清楚的新关注点时切换。"),
 "dialogue":("medium_close","three_quarter","eye","single","eyeroom","portrait","static","沿人物视线布置机位，给这句台词及其停顿留出完整时间。","这句对白改变观众听到的信息，保持足够的表演空间。","在对方开始回应或出现新的可见动作时换视点。"),
 "pair":("medium","side","eye","two_shot","balance","normal","static","让说话者和听者同时可见，在同一画面中完成这次问答或接话。","两人的节奏可以一起观察，普通轮换发言可以在这一镜连续完成。","在态度、位置或谈话目标改变时离开双人镜。"),
 "answer":("medium_close","ots_left","eye","axis_pair","layer","portrait","static","越过对手肩部拍回答者，给回答之前的倾听留下时间。","前一句已建立问题，这个视点把注意移到接收者如何回应。","接续对方相反方向的眼线，保留同一边轴线。"),
 "question":("medium_close","ots_right","eye","axis_pair","eyeroom","portrait","static","保留对方的肩线或画外位置，让问题朝一个具体的人发出。","问句把注意力移到对方可能怎样回答，需明确两人之间的方向。","问题末尾先听，再按原文决定留在谁身上。"),
 "narration":("wide","observer","eye","depth","thirds","normal","static","画面承接本场已经出现的环境或行为，让画外声音覆盖可确认的画面。","旁白提供听觉信息，镜内无需补写尚未出现的人物或事件。","在旁白语义停顿处承接下一项可见事实。"),
 "titlecard":("detail","front","eye","single","center","normal","static","文字独占主要阅读区，保留原文中的字句和顺序。","观众在这里接收书面信息，需要保持到正常速度能读完。","读完最后一行后再显出下一画面。"),
 "transition":("wide","observer","eye","reestablish","thirds","normal","static","预留剧本所写的转场位置；检查前后场的衔接。","原文在此改变了时间、地点或叙述方式。","依剧本注明的转场进入下一场。"),
}

def select_plan(group,prev,first,known):
    beat=next((b for b in group if b.cue!="transition"),group[0])
    cue=beat.cue
    if sum(1 for b in group if b.cue=="dialogue")>=2:return "pair"
    if cue=="dialogue":
        if len(known)>=2 and prev and any(b.cue=="dialogue" for b in prev):
            return "answer" if not re.search(r"[?？]",beat.spoken) else "question"
        if len(known)>=2 and re.search(r"[?？]",beat.spoken):return "question"
    if cue=="observe" and first:return "open"
    return cue


EXPLICIT=(
 ("size",[(r"大远景|extreme wide shot","extreme_wide"),(r"大特写|极近特写|extreme close[- ]up","extreme_close"),(r"远景|wide shot","wide"),(r"中全景|牛仔景|cowboy shot","cowboy"),(r"全景|full shot","full"),(r"中近景|medium close[- ]up","medium_close"),(r"中景|medium shot","medium"),(r"近景|面部特写|close[- ]up","close"),(r"特写|细节插入|insert shot","detail")]),
 ("position",[(r"左侧过肩|左肩后","ots_left"),(r"右侧过肩|右肩后|过肩|over.the.shoulder","ots_right"),(r"主观镜头|主观机位|point.of.view shot|\bPOV\b","pov"),(r"贴地机位|贴地拍","low"),(r"背面机位|背面拍摄","rear"),(r"侧面机位|侧拍","side"),(r"正面机位|正面拍摄","front")]),
 ("angle",[(r"正顶拍|顶拍|垂直俯拍|鸟瞰|bird.?s.eye","top"),(r"倾斜构图|荷兰角|dutch angle","dutch"),(r"俯拍|俯视镜头|high.angle","high"),(r"仰拍|仰视镜头|low.angle","low"),(r"平拍|平视机位|eye.level","eye")]),
 ("motion",[(r"固定镜头|摄影机不动|锁定机位|locked.off|fixed camera","static"),(r"镜头推近|缓推|推镜头|push.in|doll(?:y|ies) in","push"),(r"镜头拉远|缓拉|拉镜头|pull.back|doll(?:y|ies) out","pull"),(r"向左摇|左摇|pan(?:s)? left","pan_left"),(r"向右摇|右摇|pan(?:s)? right","pan_right"),(r"摇上|向上摇|tilt(?:s)? up","tilt_up"),(r"摇下|向下摇|tilt(?:s)? down","tilt_down"),(r"左移镜头|向左横移|track(?:s)? left","track_left"),(r"右移镜头|向右横移|track(?:s)? right","track_right"),(r"环绕镜头|环拍|orbit shot","orbit"),(r"移焦|焦点转移|rack focus","rack")]),
)

def duration(group,cue):
    spoken=" ".join(b.spoken for b in group if b.spoken)
    if cue=="titlecard": spoken=group[-1].text
    han=len(re.findall(r"[\u3400-\u9fff]",spoken))
    words=len(re.findall(r"[A-Za-z]+(?:['’][A-Za-z]+)?|\d+",spoken))
    natural=(han/4.1+words/2.5+len(re.findall(r"[，,。！？!?;；]",spoken))*.18+.75) if spoken else 0
    visible={"exchange":4.2,"travel":4.8,"vertical":4,"threshold":4.4,"departure":4.5,"pause":3.2,"detail":3.3,"open":4.3,"ensemble":4.2,"ambience":4.5,"light":3.8,"gaze":2.8,"sound":3.0,"transition":1.2}.get(cue,3.4)
    return round(max(natural,visible+max(0,len(group)-1)*.8),1)


def human_title(cue,focus,prop,place,text):
    title={
      "open":"交代"+(place or "场内位置"),"ambience":(place or "环境")+"的初貌","observe":"观察"+(focus or "眼前动作"),
      "exchange":(prop or "物件")+"的交接","contact":"手部与"+(prop or "动作落点"),
      "detail":"看清"+(prop or "细节"),"gaze":(focus or "人物")+"的视线","reveal":"揭示"+(prop or "新信息"),
      "light":(place or "场中")+"的光线变化","threshold":(focus or "人物")+"穿越边界","travel":"跟随"+(focus or "移动主体"),
      "vertical":(focus or "主体")+"的高度变化","departure":(focus or "主体")+"离场","pause":(focus or "人物")+"的停顿",
      "sound":"先听见声音","ensemble":"人群的关系","dialogue":(focus or "人物")+"开口","answer":(focus or "人物")+"回应",
      "question":(focus or "人物")+"发问","projection":"循光到银幕","empty_reveal":"确认空位","mechanism":"运转的"+(prop or "部件"),"pair":"同框的交谈","narration":"画外叙述","titlecard":"文字入画","transition":"场次衔接"}
    return title.get(cue,"观察动作")


def generate(text):
    if not isinstance(text,str) or not text.strip():
        raise ValueError("请先粘贴剧本，或拖入一份剧本文件。")
    scenes=parse(text)
    shots=[]
    for number,scene in enumerate(scenes,1):
        identify(scene)
        env=environment(scene)
        groups=runs(scene)
        if not groups:  # Keep empty slugs visible for the author to fill in.
            groups=[[Beat(scene.name,"open")]]
        seen=[]
        last_subject=""
        previous=None
        for idx,group in enumerate(groups):
            src="\n".join(b.text for b in group)
            names=unique(name for b in group for name in b.people)
            uncued=not names and re.search(r"(?:^|[，。 ])(?:他|她)|\b(?:he|she|they)\b",src,re.I)
            if uncued and last_subject:names=[last_subject]
            known=unique(seen+names)
            cue=select_plan(group,previous,idx==0,known)
            people=names[:4]
            if cue in ("answer","question","exchange") and len(people)<2:
                people += [p for p in reversed(seen) if p not in people][:2-len(people)]
            if not people and cue in ("dialogue","pause","gaze") and last_subject:people=[last_subject]
            if not people and re.search(r"两(?:个)?人|二人|the two|both of them",src,re.I) and len(seen)>=2:people=seen[-2:]
            props=[p for p,rg in PROPS.items() if rg.search(src)]
            if "电影票" in props and "门票" in props:props.remove("门票")
            size,pos,angle,space,comp,lens,motion,direct,why,cut=PLANS.get(cue,PLANS["observe"])
            world=env.split(" · ")[0] if env!="中性场地" else ""
            if cue=="open" and len(people)>1:space="two_shot" if len(people)==2 else "group"
            if cue in ("open","ambience") and world in ("走廊","街道","车厢"):space="corridor";comp="leading"
            if cue=="vertical" and re.search(r"下楼|坠|落下|下落|descend|falls?",src,re.I):motion="tilt_down"
            if cue=="travel" and re.search(r"向左|右向左|从右到左|leftwar|toward the left",src,re.I):motion="track_left"
            if cue=="answer" and people and seen and people[0]==seen[0]:pos="ots_right"
            if cue=="threshold" and re.search(r"窗口|窗前|窗台",src):pos="three_quarter"
            previous_cue=previous[-1].cue if previous else ""
            if previous_cue=="gaze" and cue in ("detail","reveal"):
                pos="pov";why="上一镜已经给出目光方向；此处转到所见对象，让观众和观看者同时获得线索。"
            selections=dict(size=size,position=pos,angle=angle,space=space,composition=comp,lens=lens,motion=motion)
            explicit=[]
            # Dialogue mentioning a close-up should not accidentally become a camera instruction.
            directions=" ".join(b.text for b in group if b.cue not in ("dialogue","narration"))
            for field,options in EXPLICIT:
                value=next((v for regex,v in options if re.search(regex,directions,re.I)),None)
                if value:
                    selections[field]=value;explicit.append(field)
            focus=names[0] if names else ""
            point=props[0] if props else ""
            if cue in ("pair","dialogue","answer","question"):
                who="、".join(people) if people else "说话的人"
                visible=f"{who}的对白。{direct}"
            elif cue=="transition":
                visible=direct
            else:
                clean_excerpt=short(norm(src.replace("\n"," ")),84)
                visible=f"{clean_excerpt}\n{direct}"
            if explicit: why += " 保留剧本明示的摄影要求。"
            if len(known)>=2 and cue in ("pair","dialogue","answer","question","exchange"):
                axis=f"沿{known[0]}与{known[1]}的连线保持同侧，反打中目光方向相对。"
            elif cue in ("travel","departure","threshold","vertical"):
                axis="沿本镜路线记录进入、离开和停点；下一镜从同一运动方向接续。"
            elif previous:
                axis="延续上一镜的角色位置、道具归属和当前场景方位；换侧前重新交代。"
            else:
                axis="本场首次取景，先标出人物与画内可辨地标的关系。"
            sound=""
            if cue in ("dialogue","pair","answer","question","narration"):sound="保留原对白与停顿；画外声音依剧本标注。"
            elif cue=="sound":sound="先按原文定位声音，保留源头与反应之间的时间。"
            row=dict(id=uuid.uuid4().hex,scene=scene.name,sceneIndex=number,index=len(shots)+1,
                     title=human_title(cue,focus,point,world,src),script=src,action=visible,reason=why,cut=cut,
                     continuity=axis,sound=sound,environment=env,props=props,subjects=people,
                     cues=unique(b.cue for b in group),duration=duration(group,cue),lineStart=group[0].start,lineEnd=group[-1].end)
            if cue in ("empty_reveal","ambience") and not people:
                row["subjectType"]="empty"
            elif cue in ("detail","mechanism"):
                row["subjectType"]="object"
            row.update(selections)
            shots.append(row)
            seen=known
            if names:last_subject=names[-1]
            previous=group
    return shots

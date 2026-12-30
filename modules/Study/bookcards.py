"""Local, source-attributed book cards. get_cards(record, cache_dir, cursor=0)."""
import concurrent.futures
import threading
card_locks = [threading.Lock() for _ in range(32)]
import hashlib
import html
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import posixpath
import re
import stat
import subprocess
import tempfile
import unicodedata
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET
from zipfile import ZipFile


BASE = Path(__file__).parent
VERSION = "8"
BATCH = 3
BLOCKED = ("别动", "別動", "不要动", "不要動")
MAX_ENTRY = 32 * 1024 * 1024
TOPICS = ("场面调度", "戏剧冲突", "人物塑造", "镜头语言", "叙事结构", "视觉重心",
          "景深", "镜头", "视点", "构图", "焦距", "调度", "剪辑", "场景", "场面",
          "声音", "空间", "动作", "光线", "色彩", "节奏", "冲突", "叙事", "人物", "角色",
          "故事", "对白", "视角", "画面", "情感", "造型", "线条", "肌理", "形式",
          "screenplay", "dialogue", "character", "lighting", "camera", "composition", "editing")
TEACHING = re.compile(r"意味着|指的是|之所以|取决于|因此|从而|以便|首先|例如|区别|原则|可以通过|"
                      r"通过.{1,22}(?:来|使)|只有|才能|应该|必须|当.{2,22}时|关键|为了|"
                      r"\b(?:means|because|therefore|allows|creates|depends|for example|instead|requires)\b", re.I)
FRONT = re.compile(r"ISBN|版权所有|电子书下载|著作权|扫描二维码|责任编辑|印刷厂|出版社地址|"
                   r"All rights reserved|Table of Contents|https?://|www\.|z-lib|图书在版编目|"
                   r"…….{0,7}\d+|\.{3,}\s*\d+", re.I)
TITLEISH = re.compile(r"^(?:第[一二三四五六七八九十百千\d]{1,7}[章节部篇卷讲]|Chapter\s+[0-9IVX]+)", re.I)


class Unreadable(Exception):
    pass


def denied_name(name):
    folded = re.sub(r"[\s_-]+","",unicodedata.normalize("NFKC", name)).casefold()
    return any(x in folded for x in BLOCKED + ("別动","别動","勿动","請勿動","donottouch","don'ttouch","don’ttouch"))


def safe_source(raw):
    path = Path(raw)
    if not path.is_absolute() or ".." in path.parts or any(denied_name(p) for p in path.parts):
        raise Unreadable("原件路径不可用。")
    parent = Path(path.anchor)
    for name in path.parts[1:]:
        parent = parent / name
        st = parent.lstat()
        if stat.S_ISLNK(st.st_mode):
            raise Unreadable("该位置为链接，请从原件所在目录建立索引。")
    if not stat.S_ISREG(st.st_mode) or path.name.startswith("._"):
        raise Unreadable("原件不是可读取的普通文件。")
    return path, st


def xmlname(name):
    return name.rsplit("}", 1)[-1]


def norm(text):
    s = unicodedata.normalize("NFC", text).replace("\u00ad", "").replace("\x00", "").replace("\ufeff", "")
    s = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff，。？！、：；）”])", "", s)
    s = re.sub(r"(?<=[，。！？；、：『「（])\s+(?=[\u3400-\u9fff])", "", s)
    return re.sub(r"\s+", " ", s).strip()


def clip(text, limit):
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def content_score(sentence):
    if FRONT.search(sentence) or len(sentence) < 14 or not any(c.isalpha() for c in sentence):
        return -100
    letters = sum(c.isalpha() for c in sentence)
    if letters / len(sentence) < .43 or sentence.count("�") >= 3:
        return -90
    topic_score = sum(1 for topic in TOPICS if topic.casefold() in sentence.casefold())
    return min(len(sentence), 86) / 34 + min(topic_score, 3) * .95 + min(3, len(TEACHING.findall(sentence))) * 2.8


def choose_excerpt(raw):
    lines = [x.strip() for x in raw.splitlines() if x.strip()]
    paragraphs = [norm(re.sub(r"(?<=[A-Za-z])-\n(?=[a-z])", "", raw))]
    sentences = [s.strip() for s in re.split(r"(?<=[。！？!?])(?=[^”’」』])|(?<=[.])\s+(?=[A-Z])", paragraphs[0]) if s.strip()]
    if len(sentences) == 1 and len(sentences[0]) > 300:
        sentences += [norm(s) for s in lines if 18 < len(s) < 380]
    candidates = []
    for n, sentence in enumerate(sentences):
        # On OCR pages, a repeated running footer can precede the first complete sentence.
        sentence = re.sub(r"^\s*(?:[|丨]|第?\s*\d{1,4}\s*页?[|丨])\s*", "", sentence)
        score = content_score(sentence)
        if len(sentence) > 480: score -= 8
        candidates.append((score, -n, sentence))
    best = max(candidates, default=(-100, 0, ""))[2]
    if not best or content_score(best) < 0:
        return "", ""
    return clip(best, 370), norm(raw)


def topic_title(excerpt, section):
    if not excerpt:
        return "观察原页"
    hits = [s for s in TOPICS if s.casefold() in excerpt.casefold()]
    if hits:
        return hits[0] + ("与" + hits[1] if len(hits) > 1 and hits[1] not in hits[0] and hits[0] not in hits[1] else "")
    head = re.split(r"[，,。.!！？?；;：:\-—]", excerpt)[0].strip("“”•")
    return clip(head or "原文选读", 28)


def order(count):
    anchors = list(dict.fromkeys(min(count - 1, max(2, int(count * f))) for f in (.16, .43, .73))) if count >= 12 else []
    return anchors + [i for i in range(count) if i not in anchors]


def make_units(parts):
    """Each unit preserves its paragraph ordinals and chapter label."""
    result = []
    for chapter, paragraphs in parts:
        chunks, bucket, start, last, length, art = [], [], 0, 0, 0, None
        for i, (s, inline_image) in enumerate(paragraphs, 1):
            s = norm(s)
            if not s and not inline_image:
                continue
            sections = [s[j:j + 950] for j in range(0, len(s), 950)] or [""]
            for piece in sections:
                if bucket and length + len(piece) > 1250:
                    chunks.append((chapter, start, last, "\n".join(bucket), art))
                    bucket, length, art = [], 0, None
                if not bucket: start = i
                last = i
                bucket.append(piece)
                length += len(piece)
                art = art or inline_image
        if bucket: chunks.append((chapter, start, last, "\n".join(bucket), art))
        result.extend(chunks)
    return result


def file_bytes(path):
    if path.stat().st_size > 128 * 1024 * 1024:
        raise Unreadable("文档过大，暂请打开原件阅读。")
    return path.read_bytes()


def decode(data):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")): return data.decode("utf-16")
    for enc in ("utf-8-sig", "gb18030", "big5", "cp1252"):
        try: return data.decode(enc)
        except UnicodeError: pass
    return data.decode("utf-8", "replace")


def member(z, name, cap=MAX_ENTRY):
    if name.startswith("/") or ".." in name.split("/") or any(denied_name(n) for n in name.split("/")):
        raise Unreadable("文档内部路径不可读取。")
    info = z.getinfo(name)
    if info.file_size > cap or stat.S_ISLNK(info.external_attr >> 16):
        raise Unreadable("内嵌资源过大或为链接。")
    return z.read(info)


def relative(base, name):
    url = urlsplit(name)
    if url.scheme or url.netloc or name.startswith(("/", "\\")): return ""
    path = posixpath.normpath(posixpath.join(posixpath.dirname(base), unquote(url.path)))
    if path == ".." or path.startswith("../"): return ""
    return path


class Paragraphs(HTMLParser):
    blocks = {"p", "div", "section", "article", "li", "h1", "h2", "h3", "h4", "h5", "h6", "br", "tr", "figure", "figcaption", "blockquote"}
    ignored = {"style", "script", "head", "svg", "nav", "noscript"}

    def __init__(self, base=""):
        super().__init__(convert_charrefs=True)
        self.base, self.parts, self.buf, self.img, self.silent = base, [], [], None, []

    def flush(self):
        s = norm("".join(self.buf))
        if s or self.img: self.parts.append((s, self.img))
        self.buf, self.img = [], None

    def handle_starttag(self, tag, attrs):
        if tag in self.ignored: self.silent.append(tag)
        if self.silent: return
        if tag in self.blocks: self.flush()
        if tag == "img" and self.base: self.img = relative(self.base, dict(attrs).get("src", ""))

    def handle_endtag(self, tag):
        if self.silent:
            if self.silent[-1] == tag: self.silent.pop()
            return
        if tag in self.blocks: self.flush()

    def handle_data(self, s):
        if not self.silent: self.buf.append(s)


def chapter_parts(z):
    root = ET.fromstring(member(z, "META-INF/container.xml"))
    opf = next(x.attrib["full-path"] for x in root.iter() if xmlname(x.tag) == "rootfile")
    manifest_bytes = member(z, opf)
    try:
        tree = ET.fromstring(manifest_bytes)
    except ET.ParseError:
        # Some otherwise readable EPUB2 books use undeclared metadata prefixes.
        clean = re.sub(rb"(<(?:/)?)[a-zA-Z_][\w.-]*:", rb"\1", manifest_bytes)
        tree = ET.fromstring(clean)
    manifest = {x.get("id"):relative(opf, x.get("href", "")) for x in tree.iter() if xmlname(x.tag) == "item"}
    for seq, node in enumerate((x for x in tree.iter() if xmlname(x.tag) == "itemref" and x.get("linear") != "no"), 1):
        key = manifest.get(node.get("idref"))
        if not key: continue
        p = Paragraphs(key)
        p.feed(decode(member(z, key))); p.flush()
        if not p.parts: continue
        head = next((s for s, _ in p.parts if s), "")
        label = clip(head, 36) if 1 < len(head) < 70 and not FRONT.search(head) else "书内章节 " + str(seq)
        yield label, p.parts


def office_parts(z, suffix):
    if suffix == ".docx":
        keys = [("正文", "word/document.xml")]
    else:
        keys = sorted(((f"幻灯片 {int(m[1])}", key) for key in z.namelist() if (m := re.fullmatch(r"ppt/slides/slide(\d+)\.xml", key))), key=lambda v: int(v[0].split()[-1]))
    for label, key in keys:
        tree = ET.fromstring(member(z, key))
        relkey = posixpath.join(posixpath.dirname(key), "_rels", posixpath.basename(key) + ".rels")
        rels = {}
        if relkey in z.namelist():
            rels = {r.get("Id"):relative(key,r.get("Target","")) for r in ET.fromstring(member(z, relkey))
                    if r.get("TargetMode", "") != "External"}
        pars = []
        for p in tree.iter():
            if xmlname(p.tag) != "p": continue
            s = "".join(n.text or "" for n in p.iter() if xmlname(n.tag) == "t")
            pic = next((rels.get(val) for n in p.iter() if xmlname(n.tag) == "blip" for k,val in n.attrib.items() if xmlname(k) == "embed"), None)
            pars.append((s,pic))
        yield label, pars


def paragraphs(s):
    return [(line, None) for line in s.splitlines() if line.strip()]


def system_text(path):
    # Test mode asks Apple's local importer to return extracted text without indexing the file.
    with tempfile.TemporaryDirectory() as tmp:
        metadata = Path(tmp) / "metadata"
        subprocess.run(["/usr/bin/mdimport","-t","-o",str(metadata),str(path)], capture_output=True, timeout=35)
        if not metadata.is_file() or metadata.stat().st_size > 128 * 1024 * 1024: return ""
        data = subprocess.run(["/usr/bin/plutil","-convert","binary1","-o","-",str(metadata)],
                              capture_output=True,timeout=25)
        if data.returncode: return ""
        import plistlib
        return plistlib.loads(data.stdout).get("kMDItemTextContent","")


def palm_units(path):
    import struct
    raw = file_bytes(path)
    if raw[60:68] != b"BOOKMOBI": raise Unreadable("此电子书的文件头无法识别。")
    n = struct.unpack_from(">H",raw,76)[0]
    offsets = [struct.unpack_from(">I",raw,78 + 8*i)[0] for i in range(n)] + [len(raw)]
    hdr = raw[offsets[0]:offsets[1]]
    compression,length,records,recsize,encrypted = struct.unpack_from(">H2xIHHH", hdr)
    if encrypted: raise Unreadable("此电子书有阅读保护，请用原阅读器打开。")
    if compression not in (1,2): raise Unreadable("该 Kindle 版本采用字典压缩，请打开原件或同书的 EPUB 版。")
    if not (0 < length <= 76_000_000 and 0 < recsize <= 65536 and 0 < records < n):
        raise Unreadable("正文索引无法识别。")
    result = bytearray()
    for i in range(1,1+records):
        block = raw[offsets[i]:offsets[i+1]]
        if compression == 1: result.extend(block[:recsize]); continue
        out = bytearray()
        pos = 0
        while pos < len(block) and len(out) < recsize:
            a = block[pos]; pos += 1
            if a == 0 or 9 <= a <= 127: out.append(a)
            elif a <= 8: out.extend(block[pos:pos+a]); pos += a
            elif a >= 192: out.extend((32,a ^ 0x80))
            else:
                if pos >= len(block): break
                pair = ((a & 0x3f) << 8) | block[pos]; pos += 1
                offset = pair >> 3
                if not 0 < offset <= len(out): break
                for _ in range(3 + (pair&7)): out.append(out[-offset])
        result.extend(out[:recsize])
    encoding = "utf-8" if struct.unpack_from(">I",hdr,28)[0] == 65001 else "cp1252"
    s = bytes(result[:length]).decode(encoding,"replace")
    # KF8 stores raw markup and auxiliary style flows together. Only visible text from the document is used.
    p = Paragraphs()
    p.feed(s);p.flush()
    pars = [(s,i) for s,i in p.parts if not ("{" in s and "}" in s) and "<" not in s[:8]]
    return make_units([("电子书正文",pars)])


def source_units(path):
    suffix = path.suffix.lower()
    if suffix in {".epub", ".kepub", ".docx", ".pptx", ".odt", ".xlsx"}:
        with ZipFile(path) as z:
            if sum(x.file_size for x in z.infolist() if x.filename.endswith((".xml",".html",".xhtml",".htm"))) > 150 * 1024 * 1024:
                raise Unreadable("文档正文过大，暂请打开原件阅读。")
            if suffix == ".xlsx":
                shared=[]
                if "xl/sharedStrings.xml" in z.namelist():
                    strings=ET.fromstring(member(z,"xl/sharedStrings.xml"))
                    shared=["".join(n.itertext()) for n in strings if xmlname(n.tag)=="si"]
                sheets=[]
                for filename in sorted(f for f in z.namelist() if re.fullmatch(r"xl/worksheets/sheet[0-9]+[.]xml",f)):
                    root=ET.fromstring(member(z,filename))
                    rows=[]
                    for row in root.iter():
                        if xmlname(row.tag)!="row":continue
                        values=[]
                        for cell in row:
                            if xmlname(cell.tag)!="c":continue
                            value="".join(n.text or "" for n in cell.iter() if xmlname(n.tag) in {"t","v"})
                            if cell.get("t")=="s" and value.isdigit() and int(value)<len(shared):
                                value=shared[int(value)]
                            if value:values.append(value)
                        rows.append((" · ".join(values),None))
                    sheets.append(("工作表 "+str(len(sheets)+1),rows))
                return make_units(sheets)
            if suffix == ".odt":
                tree = ET.fromstring(member(z,"content.xml"))
                return make_units([("正文", [("".join(p.itertext()),None) for p in tree.iter() if xmlname(p.tag) in {"p","h"}])])
            return make_units(chapter_parts(z) if suffix in {".epub",".kepub"} else office_parts(z, suffix))
    if suffix == ".fdx":
        tree = ET.fromstring(file_bytes(path))
        return make_units([("剧本正文", [("".join(n.itertext()),None) for n in tree.iter() if xmlname(n.tag) == "Paragraph"])])
    if suffix in {".txt", ".md", ".markdown", ".html", ".htm", ".fb2", ".fountain", ".csv", ".srt", ".vtt", ".ass"}:
        data = file_bytes(path)
        if suffix == ".fb2":
            tree = ET.fromstring(data)
            pars = [("".join(p.itertext()), None) for p in tree.iter() if xmlname(p.tag) == "p"]
        elif suffix in {".html",".htm"}:
            p = Paragraphs(); p.feed(decode(data)); p.flush()
            pars = p.parts
        else: pars = paragraphs(decode(data))
        return make_units([("正文", pars)])
    if suffix in {".mobi",".azw3",".azw"}:
        return palm_units(path)
    if suffix in {".ppt",".pages"}:
        return make_units([("文档正文", paragraphs(system_text(path)))])
    if suffix in {".rtf", ".doc"}:
        cmd = ["/usr/bin/textutil", "-convert", "txt", "-stdout", "-noload", str(path)]
        data = subprocess.run(cmd, capture_output=True, timeout=25)
        if data.returncode: raise Unreadable("系统无法解码此文档，请打开原件阅读。")
        raw = decode(data.stdout)
        if len(re.sub(r"\s","",raw)) < 45 and suffix == ".doc":
            raw = system_text(path) or raw
        return make_units([("正文", paragraphs(raw))])
    raise Unreadable("此格式暂支持从原件阅读，可手动添加知识笔记。")


def art_from_book(path, ref, output):
    if not ref: return None
    try:
        with ZipFile(path) as z:
            image = member(z, ref, 6 * 1024 * 1024)
        for magic, ext in ((b"\xff\xd8\xff", ".jpg"), (b"\x89PNG\r\n\x1a\n", ".png")):
            if image.startswith(magic):
                img = output.with_suffix(ext)
                img.write_bytes(image)
                return img.name
    except (KeyError, Unreadable, OSError): pass
    return None


def wrap(text, width=51):
    lines, line, w = [], "", 0
    for char in text:
        add = 2 if unicodedata.east_asian_width(char) in {"W","F","A"} else 1
        if w + add > width:
            lines.append(line.rstrip()); line, w = "", 0
        line += char; w += add
    if line.strip(): lines.append(line.rstrip())
    return lines


def original_context_image(dest, location, raw, focus):
    # A reading facsimile for reflowable formats, built only from the linked passage.
    esc = lambda s: html.escape(re.sub(r"[\u0000-\u0008\u000b-\u000c\u000e-\u001f\ud800-\udfff]", "", s), quote=True)
    text = norm(raw)
    pos = text.find(focus.rstrip("…")) if focus else -1
    prefix = text[max(0, pos - 46):pos] if pos > 0 else ""
    if prefix and pos > len(prefix): prefix = "…" + prefix
    main = focus or text[:160]
    suffix = text[pos + len(focus.rstrip("…")):][:84] if pos >= 0 else ""
    entries = [(line, False) for line in wrap(prefix)[-2:]]
    entries += [(line, True) for line in wrap(main)[:7]]
    entries += [(line, False) for line in wrap(suffix)[:2]]
    height = 140 + len(entries) * 52
    elements = [f'<svg xmlns="http://www.w3.org/2000/svg" width="860" height="{height}" viewBox="0 0 860 {height}">',
                f'<rect width="860" height="{height}" fill="#f7f4ed"/>',
                '<path d="M42 87h776" stroke="#d8d0bd"/>',
                '<g font-family="PingFang SC,Helvetica,Arial,sans-serif">',
                f'<text x="46" y="59" font-size="22" fill="#726943">原文定位　{esc(clip(location, 32))}</text>']
    for i,(line, active) in enumerate(entries):
        y = 138 + i * 52
        if active: elements.append(f'<rect x="40" y="{y-32}" width="780" height="44" rx="4" fill="#ede3bf"/>')
        elements.append(f'<text x="50" y="{y}" font-size="28" fill="{("#242820" if active else "#686b64")}">{esc(line)}</text>')
    elements.append('</g></svg>')
    dest.write_text("".join(elements), encoding="utf-8")
    return dest.name


def standard_response(cursor, total, cards):
    nxt = cursor + BATCH
    return {"cards": cards, "nextCursor": nxt if nxt < total else None, "totalUnits":total,
            "status":"ready" if cards else "empty", "message":"" if cards else "此处没有可提取的正文。", "cursor":cursor}


# Excerpts and study exercises verified against these particular editions and PDF pages.
# A source stamp prevents reuse for a replacement document with the same catalogue ID.
GUIDES = {
    ("e8c1e2515654059806ce","c8cabcf46461",83): (
        "剧本规模与投资人的预期",
        "但是，如果你想给好莱坞写作，一个低预算的本子就不是什么优点。",
        "麦基把这句话放在特定的制作环境中讨论。作品需要多少投资、可能吸引多少观众，会影响制片人如何读一个外部动作很少的剧本。",
        "写出同一故事的低成本版和大制作版。分别指出哪一种观赏体验值得观众买票。"),
    ("e8c1e2515654059806ce","c8cabcf46461",223): (
        "用同一件事区分群像",
        "没有两个人物会作出同样的反应，因为没有两个人物会对任何事情持有同样的态度。",
        "这页用餐桌上的意外检验人物设置。给每个人相同的刺激，比较他们想保护什么、先采取什么行动，就能看出哪些角色在故事里承担了相同的工作。",
        "一家人吃饭时，有人宣布明天就离家。给三人各写一个动作，遮住人名，看同伴能否凭动作分辨角色。"),
    ("9f2bcd4ecb23814ef846","41666e4ebf6e",13): (
        "急摇怎样改变观众的注意方向",
        "無論是開場音樂的快速轉換、浴室場景的情節轉折，還是爵士樂廳中的角色切換，急搖鏡頭都為故事的流暢性和節奏感增添了層次",
        "这篇《乐来越爱你》片例分析把浴室里的急摇与角色是否赴约的犹豫联系起来。观察摇镜起点与终点，才能说明一次快速运动具体交代了哪种关系。",
        "用手机拍两人劝说的十秒戏。录一版让急摇落在发问者，另一版落在迟疑者，比较哪个版本更能读出决定。"),
    ("9f2bcd4ecb23814ef846","41666e4ebf6e",22): (
        "同一旋律怎样随人物境遇改色",
        "例如男主角在海邊散步時，使用到吉他、鋼琴，使整體樂曲聽起來較為抒情、溫柔，口哨聲在此處也使曲子變得慵懶。",
        "作者比较《City of Stars》在不同场景里的乐器与演唱方式。旋律让人认出同一首歌，配器和唱法则提示人物此刻的心境。",
        "用同一个四拍旋律为独行和重逢配声。只改变一种乐器或发声力度，记录听感差异。"),
    ("f1be0b87cc8bd65ccc25","268d51ceee53",23): (
        "从连续剧照读出站位变化",
        "图版由四幅连续剧照构成。画面里亮门、深色室内和前后不同位置的人物可以作为定位参照。",
        "把门当成固定参照，依次观察四张剧照。记录谁遮住了谁、谁占据前景，再判断注意力何时转移。上面的文字是对图版的观察。",
        "用四个矩形框重画站位，每框只保留门和人物圆点。把目光最先落到的圆点涂黑，再对照原图检查。"),
    ("f1be0b87cc8bd65ccc25","268d51ceee53",61): (
        "镜面如何让一次构图容纳两种信息",
        "观众可以看到他的肢体语言，同时通过玻璃的反射能看到他的脸。",
        "这一页分析《被解救的姜戈》的车内对话。角色的姿态和玻璃上的脸同时可见，观众能在同一个镜头里比较身体动作和表情。",
        "在室内用窗或镜子取一个双人画面。确保观众既看得清一个人的动作，也辨得出倒影中的表情。"),
    ("f1be0b87cc8bd65ccc25","268d51ceee53",103): (
        "用门交代两个空间的连接",
        "当角色正准备进入一个新的空间时，要让观众看到空间转移的要素——往往是一个门，越清楚越好。",
        "两人边走边说时，下一句对白和新空间会同时争夺注意力。提前交代门或通道的位置，可以让观众跟着人物进入下一个房间。",
        "用三个画格画出两人从走廊进门，选一格交代门的位置。遮去这一格，检查其余两格能否说明他们从哪来。"),
    ("9ea7cf2e903650c0f9e3","c522718c3724",91): (
        "环境如何呈现人物的心情",
        "光明与昏暗都是他自己心情的反射。",
        "本页写少年如何以自身的情绪体验自然。描写光线和周围事物时，选择哪些细节，已经在透露观察者的眼光。",
        "同一扇窗，分别让期待重逢的人和等待判决的人观察。各写两句可见细节，删去直接说心情的词。"),
    ("9ea7cf2e903650c0f9e3","c522718c3724",245): (
        "游记里的实景如何进入诗",
        "我游了一趟谢安的东山，山上有谢公祠、蔷薇洞、洗屐池、棋亭等名胜，我写了几首纪游诗。",
        "页面先列东山实地名胜，随后改用诗句写所见所感。比较地名清单和诗的取景次序，可以辨认作者怎样把沿途观察组织成画面。",
        "为熟悉的一段路列四个地点，再从中挑两处写两行诗。让其中一个声音或动作连接两行。"),
    ("9ea7cf2e903650c0f9e3","c522718c3724",415): (
        "从可见的形象走向想象中的声音",
        "在这里艺术家创造的形象是“实”，引起我们的想象是“虚”。",
        "宗白华以钟磬及其架座的造型说明虚实。观者眼前有可见的器架，听到的声响和动物形象又会互相激发联想。",
        "找一张没有声音的物体照片。分两栏写“确实可见”和“由它想到的声响”，再指出哪个形状或材质触发了联想。"),
    ("a04db6d4d63c570f6de8","0fe628effc1b",151): (
        "把回应接到真正的触发词上",
        "无论如何，角色的反应——其实应该说是所有的反应——都要有行动去触发。",
        "麦基讨论对话中一方领会意图的时刻。若触发反应的内容已经说出，听者却必须等一大串无关词句结束才行动，表演的节奏就会失准。",
        "写两句争执，圈出第一句里使对方改变动作的词。读到那个词时让听者立刻做动作，再删改余下的对白。"),
}


def add_study(card, rec, stamp):
    note = GUIDES.get((rec["id"],stamp,card["page"]))
    if note:
        card["title"],card["text"],card["lesson"],card["practice"] = note
        card["method"] = "图版观察" if (rec["id"],card["page"]) == ("f1be0b87cc8bd65ccc25",23) else "原页校读"
        return card
    section = rec.get("section","")
    text = card["text"]
    questions = (
        (r"镜头|鏡頭|剪辑|剪接|攝影機|摄影机", "从这一页圈出一个拍摄或剪辑的选择。画两格说明它怎样影响观众看见信息的顺序。"),
        (r"构图|色彩|光线|線條|線条|造型|構圖", "按原页提到的形式因素找一个实例。只改变其中一处，比较视线或感受如何变化。"),
        (r"声音|配乐|音樂|聲音|节奏", "用十秒的画面或声音做一次对照。保留其他条件，只改变文中谈到的特征，写下感受差异。"),
        (r"人物|角色|对白|對白|冲突|衝突|场景|情節|情节", "把这段话变成一个可表演的瞬间。写下谁想做什么、遇到什么阻力，再用一个具体动作验证。"),
    )
    for pattern, task in questions:
        if re.search(pattern,text):
            card["practice"] = task
            break
    else:
        card["practice"] = {"aesthetics":"从原页选一处最先吸引你注意的细节。描述你看见了什么，再写它怎样引导你的感受。",
                            "directing":"找出这段里能被拍到或听到的一项内容。用三个草图或一段录音把它讲清楚。",
                            "writing":"暂时遮住原文，用一句话记下本段的判断或事件。回看原页，补上支持它的一个细节。"
                           }.get(section,"遮住原文，用自己的话复述一条新认识。再与原页核对，补上一个具体例子。")
    return card


def construct(path, rec, folder, prefix, cursor):
    is_pdf = path.suffix.lower() == ".pdf"
    if is_pdf and os.name=='nt':
        from pypdf import PdfReader
        reader = PdfReader(str(path))
        count = len(reader.pages)
        rows = []
        for n in order(count)[cursor:cursor+BATCH]:
            text = reader.pages[n].extract_text() or ''
            rows.append(dict(page=n+1, text=text, location=f'PDF 第 {n+1} 页'))
        if rows and not any(r['text'].strip() for r in rows):
            raise Unreadable('这些页面没有可读文字，请打开原件查看。')
    elif is_pdf:
        out = subprocess.run([str(BASE / "bookpdf"),str(path),str(cursor),str(BATCH),str(folder)],
                             capture_output=True, timeout=100)
        try: data = json.loads(out.stdout)
        except (UnicodeError, ValueError): raise Unreadable("系统未能解析此 PDF，请打开原件阅读。")
        if "error" in data: raise Unreadable(data["error"])
        count, rows = data["total"], data["pages"]
        for r in rows: r["location"] = "PDF 第 %s 页" % r["page"]
    else:
        units = source_units(path)
        count, rows = len(units), []
        for index in order(count)[cursor:cursor+BATCH]:
            chapter, start, last, raw, ref = units[index]
            location = chapter + (f" · 第 {start} 段" if start == last else f" · 第 {start}–{last} 段")
            pic = art_from_book(path, ref, folder / f"u{index+1}")
            rows.append({"page":index+1, "text":raw, "location":location, "method":"原文摘录", "image":pic})
    cards = []
    for r in rows:
        if r.get("blank"):
            continue
        n = r["page"]
        raw = r.get("text","")
        quote, body = choose_excerpt(raw)
        method, pic = r.get("method","原文摘录"), r.get("image")
        location = r["location"]
        labels = norm(raw)
        if is_pdf and not quote and len(labels) <= 55 and sum(c.isalpha() for c in labels) >= 3:
            quote = labels
            method = "本机文字识别" if method == "本机文字识别" else "原页短标签"
        if not is_pdf and not body:
            body = norm(raw)
            if not any(c.isalnum() for c in body): body = ""
        if not pic and body:
            pic = original_context_image(folder / f"u{n}.svg", location, body, quote)
        if not quote:
            if not pic: continue
            method = "原页观察" if is_pdf else "原文观察" if pic.endswith(".svg") else "插图观察"
        label = "原页影像" if is_pdf and pic and pic.endswith(".jpg") else "原文定位图" if pic and pic.endswith(".svg") else "原书插图"
        cards.append({"id": f"{rec['id']}:{n}", "page":n, "title":topic_title(quote,rec.get("section","")),
            "text":quote or ("本页以图像或版面为主。可对照原图，记录自己的观察。" if is_pdf else "本段主要由表格、索引或短标签组成。可放大定位图，记录其中可用的信息。" if pic.endswith(".svg") else "本段含原书插图，可放大观察并记录细节。"),
            "image":prefix + "/" + pic if pic else None, "location":location, "method":method, "imageLabel":label})
    return standard_response(cursor,count,[add_study(c,rec,prefix.rsplit("/",1)[-1]) for c in cards])


def unavailable(reason, cursor=0):
    return {"cards":[],"nextCursor":None,"totalUnits":0,"status":"unavailable","message":reason,"cursor":cursor}


def get_cards(record, cache_dir, cursor=0):
    """Return a JSON-safe batch. Image names are relative to the caller's cache root."""
    try:
        cursor = int(cursor)
        if cursor < 0 or cursor > 2_000_000: raise Unreadable("页组位置超出范围。")
        path, st = safe_source(record["path"])
        ident = record["id"]
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,96}", ident): raise Unreadable("书目编号无效。")
        version = hashlib.sha256(f"{VERSION}:{st.st_size}:{st.st_mtime_ns}".encode()).hexdigest()[:12]
        prefix = f"{ident}/{version}"
        folder = Path(cache_dir) / prefix
        folder.mkdir(parents=True, exist_ok=True)
        cached = folder / f"batch-{cursor}.json"
        with card_locks[hash(ident) % len(card_locks)]:
            if cached.exists():
                try:
                    d = json.loads(cached.read_bytes())
                    if all(not c.get("image") or (Path(cache_dir) / c["image"]).is_file() for c in d["cards"]):
                        return d
                except (OSError,ValueError,KeyError): pass
            with tempfile.TemporaryDirectory(dir=folder) as tmp:
                temp = Path(tmp)
                d = construct(path,record,temp,prefix,cursor)
                for f in temp.iterdir(): os.replace(f, folder / f.name)
                manifest = temp / "batch.json"
                manifest.write_text(json.dumps(d,ensure_ascii=False),encoding="utf-8")
                os.replace(manifest,cached)
                return d
    except Unreadable as error: return unavailable(str(error),cursor)
    except (FileNotFoundError,PermissionError): return unavailable("原件、资料盘或本机解析工具当前不可访问。",cursor)
    except subprocess.TimeoutExpired: return unavailable("此文档解析超时，可打开原件或稍后重试。",cursor)
    except Exception as error:
        return unavailable("文档解析失败（%s），可打开原件阅读。" % type(error).__name__, cursor)


def main():
    import argparse
    p = argparse.ArgumentParser(description="生成本地书籍图文学习卡")
    p.add_argument("--catalog",type=Path,required=True)
    p.add_argument("--cache",type=Path,required=True)
    p.add_argument("--limit",type=int,default=0)
    p.add_argument("--jobs",type=int,default=2)
    args = p.parse_args()
    entries = json.loads(args.catalog.read_bytes())
    books = [r for r in entries if r.get("kind") in {"book","text"}]
    if args.limit > 0: books = books[:args.limit]
    def run(r):
        d = get_cards(r,args.cache)
        return (d["status"], len(d["cards"]))
    counts = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1,min(6,args.jobs))) as pool:
        for i,(status,n) in enumerate(pool.map(run,books),1):
            counts[status] = counts.get(status,0)+1
            counts["cards"] = counts.get("cards",0)+n
            if i % 50 == 0: print(i,counts,flush=True)
    print(json.dumps(counts,ensure_ascii=False))
if __name__ == "__main__": main()

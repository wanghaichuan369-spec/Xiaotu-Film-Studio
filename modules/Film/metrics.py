"""Local measurements. Each batch covers at most one minute of source time."""
import json, math, re, zipfile, html

def sample(r,p,i,o,ff,run):
    from array import array
    if o-i>60.001:raise ValueError('单批最长 60 秒')
    dur = o-i
    raw=run(ff(p,i)+['-an','-vf',f'trim=duration={dur},fps=2:round=up,scale=96:54:flags=area','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],160)
    frame_size = 96*54*3
    if len(raw)<frame_size:raise ValueError('未读取到画面，请检查选区')
    audio=array('f')
    if r.get('audio'):
        args=ff(p,i)
        args[args.index('0:V:0')]='0:a:0'
        try:
            audio.frombytes(run(args+['-vn','-t',str(dur),'-ac','1','-ar','16000','-f','f32le','pipe:1']))
        except ValueError:pass
    def db(x):return round(20*math.log10(max(1.e-5,x)),1)
    rows=[]
    for j in range(len(raw)//frame_size):
        if j*.5>=dur:break
        frame=raw[j*frame_size:(j+1)*frame_size]
        channels=[frame[k::3] for k in range(3)]
        n=len(channels[0])
        rgb='#%02x%02x%02x'%tuple(round(sum(c)/n) for c in channels)
        luminance=[r*.2126+g*.7152+b*.0722 for r,g,b in zip(*channels)]
        level=sum(luminance)/n
        deviation=math.sqrt(sum((x-level)**2 for x in luminance)/n)
        sound=audio[j*8000:(j+1)*8000]
        rows.append([round(i+j*.5,6),rgb,round(level/2.55,1),round(deviation/2.55,1),
                     db(math.sqrt(sum(x*x for x in sound)/len(sound))) if sound else None,
                     db(max(map(abs,sound))) if sound else None])
    return rows

def workbook(out,sheets):
    # Inline strings keep imported text, including formulas, inert.
    ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    types='application/vnd.openxmlformats-officedocument.spreadsheetml.'
    wrap=lambda x:'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+x+'</Relationships>'
    def cell(v):
        if type(v) in (int,float) and math.isfinite(v):return f'<c><v>{v}</v></c>'
        val=html.escape(re.sub(r'[\x00-\x08\x0b-\x0c\x0e-\x1f\ufffe\uffff]','',str(v if v is not None else ''))[:16000])
        return '<c t="inlineStr"><is><t xml:space="preserve">'+val+'</t></is></c>'
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        spec=f'<Override PartName="/xl/workbook.xml" ContentType="{types}sheet.main+xml"/>'
        book=links=''
        for n,(title,rows) in enumerate(sheets,1):
            part=f'worksheets/sheet{n}.xml'
            spec+=f'<Override PartName="/xl/{part}" ContentType="{types}worksheet+xml"/>'
            links+=f'<Relationship Id="rId{n}" Type="{rel}/worksheet" Target="{part}"/>'
            book+=f'<sheet name="{title}" sheetId="{n}" r:id="rId{n}"/>'
            cols=''.join(f'<col min="{j}" max="{j}" width="{w}" customWidth="1"/>' for j,w in enumerate([18,18,18,20,20,20,20,44,60],1))
            head=f'<worksheet xmlns="{ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>{cols}</cols><sheetData>'
            with z.open('xl/'+part,'w') as f:
                f.write(head.encode())
                for row in rows:f.write(('<row>'+''.join(cell(v) for v in row)+'</row>').encode())
                f.write(b'</sheetData></worksheet>')
        z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+spec+'</Types>')
        z.writestr('_rels/.rels',wrap(f'<Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/>'))
        z.writestr('xl/workbook.xml',f'<workbook xmlns="{ns}" xmlns:r="{rel}"><sheets>{book}</sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels',wrap(links))

def handle(lib,r,p,a,ff,run,span):
    op=a['op']
    if op=='sample':return sample(r,p,*span(a,r),ff,run)
    if op in ('frame','sketch'):
        import base64
        t=float(a['t'])
        if not 0<=t<=r['dur']+.0001:raise ValueError('批注时间无效')
        t=min(t,max(0,r['dur']-1/r['fps']))
        if op=='frame':
            jpg=run(ff(p,t)+['-frames:v','1','-an','-vf',"scale='min(1600,iw)':-2",'-f','image2pipe','-vcodec','mjpeg','-q:v','2','pipe:1'])
            if not jpg:raise ValueError('未读到画面，请回退一帧')
            return dict(jpg=base64.b64encode(jpg).decode())
        out=lib.dest(r,t,'静帧圈画','png')
        png=base64.b64decode(a['png'],validate=True)
        if not png.startswith(b'\x89PNG\r\n\x1a\n'):raise ValueError('画面格式错误')
        out.write_bytes(png)
        return dict(file=out.name)
    if op=='scripts':
        result=[]
        for path in (lib.data/'剧本拉片').glob('*.json'):
            try:
                doc=json.loads(path.read_text())
                if doc.get('film')!=r['id']:continue
                for s in doc['scenes']:
                    if s.get('i') is not None and s.get('o') is not None:
                        result.append(dict(start=s['i'],end=s['o'],label=s['title'],track='剧本分场',note=doc['title']))
            except (ValueError,KeyError,OSError):continue
        return result
    if op=='json':
        out=lib.dest(r,0,'CineViz','json')
        out.write_text(json.dumps(a['project'],ensure_ascii=False,allow_nan=False))
    elif op=='xlsx':
        out=lib.dest(r,0,'拉片研究','xlsx')
        workbook(out,zip(['概览','逐镜数据','多轨标注','色光与声音'],a['sheets']))
    else:raise ValueError('未知操作')
    return {'file':out.name}

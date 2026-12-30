"""Original, editable comparison studies for individual teaching methods."""
from copy import deepcopy
from math import atan2, degrees, hypot
from uuid import uuid4

TEAL='#638d89'; RED='#ae765a'; INK='#48575a'; OCHRE='#cbab76'; SAGE='#839579'; LIGHT='#c3c6b6'; WOOD='#ac8b67'
ACTORS={'actor','actor_b','senior','child','figure'}
def key(t,**attrs):return dict(time=t,ease='smooth',**attrs)
def obj(model,name,x=0,z=0,*,y=0,ry=0,scale=1,color=None,action='idle',keys=None,**extra):
    item=dict(id=uuid4().hex,model=model,name=name,x=x,y=y,z=z,rx=0,ry=ry,rz=0,scale=scale,keys=keys or []);item.update(extra)
    if color:item['color']=color
    if model in ACTORS:item.update(action=action,speed=1,phase=0)
    return item
def person(name,x=0,z=0,action='idle',ry=0,other=False,**kw):
    kw.setdefault('color',TEAL if other else RED)
    return obj('actor_b' if other else 'actor',name,x,z,action=action,ry=ry,**kw)
def frame(position=(0,1.22,-4.8),look=(0,.94,0),mm=34,keys=()):
    return dict(position=position,look=look,mm=mm,keys=keys)
def view(label,items,camera=None,*,note='',sound='',duration=4,**fields):
    return dict(label=label,items=items,camera=camera or frame(),note=note,sound=sound,duration=duration,fields=fields)
def door(x=0,z=1,scale=1):return obj('door','门框',x,z,scale=scale)
def chair(x=0,z=0,ry=0):return obj('chair','椅子',x,z,ry=ry)
def table(x=0,z=0,ry=0):return obj('table','桌子',x,z,ry=ry)
def wall(x,z,scale=1,ry=0):return obj('wall','遮挡墙板',x,z,scale=scale,ry=ry,color=LIGHT)
def gaze(name,x,z,other=False):return person(name,x,z,'listen',85 if other else -85,other)
def station():return [obj('bench','站台长椅',-.65,1.28),obj('column','站台立柱',-1.46,1.19,scale=.85),door(1.55,1.84)]
def contrasting(label,items,cam,**kw):return view(label,deepcopy(items),cam,**kw)
def entry(i):
    wide=frame((0,1.35,-5.05),(0,1.04,.25),32)
    if i in ('featured-board-1','zip-entrance'):
        env=[door(.18,1.12),person('门后等候者',.22,1.63,'listen',-16,True),person('收信人',-.74,.45,'receive',-50),
             obj('book','待收的信件',-.55,-.03,y=1.1,scale=.50,color=OCHRE)]
        if i=='featured-board-1':
            env.extend([obj('wall','走廊左壁',-1.72,.18,scale=1.15,ry=90,color='#a8b3ac'),
                        obj('wall','走廊右壁',1.79,.18,scale=1.15,ry=90,color='#beb4a4'),
                        obj('wall','门洞左侧端墙',-1.59,1.18,scale=.97,color='#b6beaf'),
                        obj('wall','门洞右侧端墙',2.00,1.18,scale=.97,color='#b6beaf')])
        cam=frame((.05,1.38,-4.7),(0,1.05,.65),39)
        front=person('前景送信人',.15,-1.05,'idle',162,scale=1.10)
        leave=deepcopy(front);leave['keys']=[key(1,x=.15,action='sidestep'),key(2.75,x=1.23,action='idle',ry=115)]
        if i=='zip-entrance':
            env=[door(0,.38),person('屋里等候者',.12,1.15,'listen',5,True)]
            front=person('先经过门口的人',.10,-.5,'idle',120);leave=deepcopy(front)
            leave['keys']=[key(.6,x=.10,z=-.5,action='walk'),key(2.8,x=.90,z=.68,ry=125,action='idle')]
        return view('前景停留，后面的人继续受挡',env+[front],cam),view('人物让出视线，后景显现',deepcopy(env)+[leave],cam)
    if i in ('featured-board-2','zip-axis'):
        pair=[gaze('甲 · 棕外套',-.61,0),gaze('乙 · 青外套',.61,0,True),table(0,.83,90)]
        if i=='zip-axis':
            return view('双人全景建立方向',pair,wide),contrasting('同侧机位收紧，给甲留视线空间',pair,frame((.20,1.52,-1.76),(-.37,1.48,.05),36))
        return view('越过人物轴线，左右交换',pair,frame((.25,1.39,2.65),(0,1.28,0),37)),contrasting('保持在建立镜头一侧',pair,frame((.25,1.39,-2.65),(0,1.28,0),37))
    if i=='featured-board-3':
        cam=frame((2.95,1.03,-1.04),(0,.96,0),31)
        a=person('演员 · 直立起落',0,0,'idle',-18,keys=[key(.8,y=0),key(1.32,y=.34),key(1.95,y=0)])
        b=person('演员 · 预备、起跳、落地',0,0,'idle',-18,keys=[key(.48,action='jump'),key(2.45,action='idle')])
        return view('直立平移，缺少重心预备', [a],cam),view('用跳跃动作表现蹲、伸、落',[b],cam)
    if i=='featured-board-4':
        items=[table(),obj('book','推向杯子的书',-.51,-.09,y=.797,ry=15,color=RED,
              keys=[key(.45,x=-.51),key(1.4,x=-.10),key(2.2,x=-.06)]),
              obj('mug','桌上的杯',.125,-.082,y=.80,color=TEAL,keys=[key(1.3,rz=0),key(1.9,rz=-85,x=.17,y=.88)]),
              obj('ticket','承接水迹的纸票',.31,-.15,y=.795,scale=1.5)]
        return view('远处观察，接触点很小',items,wide),contrasting('特写书角、杯沿和纸面',items,frame((.05,1.16,-.92),(.04,.85,-.10),43))
    if i=='featured-av-1':
        env=[table(0,-.11),obj('book','近处书本',-.36,-.40,y=.80,ry=32,color=RED),person('中景人物',.12,.69,'think'),door(.86,2.52)]
        return view('前后关系同框',env,frame((-.27,1.40,-3.0),(.11,1.12,.19),29)),contrasting('收窄人物取景再核对环境线索',env,frame((.17,1.50,-1.20),(.14,1.46,.70),44),note='预演比较画幅、角度与遮挡；光圈和实际虚化需在摄影机上试验。')
    if i=='featured-av-2':
        env=[door(.48,.49),person('门内接物者',1.14,.80,'receive',75,True),
             person('来访者',-1.52,.30,'walk',-90,keys=[key(.05,x=-1.52),key(2.5,x=.40,action='give'),key(3.6,action='idle')]),
             obj('book','交接文件',-1.18,.42,y=1.13,scale=.77,color=OCHRE,keys=[key(0,x=-1.18),key(2.55,x=.63),key(3.4,x=.89)])]
        return view('摄影机留在起点',env,frame((-1.1,1.4,-3.6),(-.65,1,.3),34)),contrasting('侧跟到门口，交接前稳住',env,
            frame((-1.37,1.35,-2.70),(-1.2,1,.4),33,[(2.55,(.31,1.33,-2.70),(.60,1.05,.58),33)]),motion='static')
    if i=='featured-av-3':
        a=[chair(x,0) for x in [-1.05,-.35,.35,1.05]]+[door(0,2.05)]
        b=[door(-.37,.66),wall(1.91,.68,.94)]+[person(n,x,z,'weight_shift',r,other=j%2==1,scale=.9+j*.045)
          for j,(n,x,z,r) in enumerate([('候场人一',-.85,-.1,-25),('候场人二',-.38,.20,25),('候场人三',.12,-.10,-20),('候场人四',.48,.44,25)])]
        return view('镜一 · 排列整齐的空椅',a,wide),view('镜二 · 门外拥挤的等候者',b,wide)
    if i=='featured-prop-1':
        cam=frame((2.63,1.08,-1.34),(0,.80,.02),30)
        env=[chair(0,.14),obj('column','固定的尺度参照',-.79,.64,scale=.57)]
        a=person('用缩放冒充坐下',keys=[key(.45,scale=1),key(2,scale=.66)])
        b=person('保持身高，移动髋膝坐下',action='idle',keys=[key(.45,action='sit_down'),key(2.65,action='sit')])
        return view('缩小整个人，头和腿也变小',env+[a],cam),view('保持模型比例，让髋膝折叠',deepcopy(env)+[b],cam)
    if i=='featured-prop-2':
        a=person('演员',action='idle',keys=[key(.3,ry=0),key(3,ry=-85,headTilt=35)])
        b=person('演员',action='idle',keys=[key(.3,ry=0),key(3,ry=-85)])
        cam=frame((0,1.57,-1.0),(0,1.58,0),47)
        return view('同时低头，眼高随之改变',[a],cam),view('只转向侧面，核对眼线',[b],cam)
    if i=='featured-prop-3':
        cam=frame((0,1.26,-2.00),(0,1.02,0),33)
        env=[table(.43,.11),obj('book','需要触到的书',-.02,-.03,y=.795,scale=.90,color=RED)]
        a=person('够不到书的演员',-1.18,-.03,'give',-90)
        b=person('走近后伸手',-1.18,-.03,'walk',-90,keys=[key(0,x=-1.18),key(1.25,x=-.56,action='give',bodyLean=18),key(2.15,bodyLean=38),key(3,bodyLean=29)])
        return view('站位过远，手与书始终有空隙',env+[a],cam),view('走到桌边再伸手',deepcopy(env)+[b],cam)
    if i=='featured-art-1':
        def trees(colors):
            return [obj('tree','近树',-1.42,-.09,scale=.87,color=colors[0]),obj('tree','中树',.23,1.9,scale=.88,color=colors[1]),obj('tree','远树',1.58,5.12,scale=1.06,color=colors[2])]
        cam=frame((0,1.5,-5.2),(0,1.35,1.2),34)
        return view('三层树使用同一深色',trees([INK]*3),cam),view('沿景深递减色差',trees([INK,'#80948a','#b6bbb0']),cam)
    if i=='featured-art-2':
        env=[door(0,0),obj('coat','挂在门外的外套',-.42,.13,y=.83,color=TEAL),obj('suitcase','刚被放下的行李',-.10,-.01,y=.49,
           keys=[key(.35,y=.49),key(1.50,y=0)]),obj('umbrella','收起的湿伞',.39,.07,rz=-8,color=INK)]
        return view('全貌 · 交代归来者',env+[person('归来者',.47,.45,'set_down',32)],wide),view('局部 · 外套、雨伞和落地的箱子',deepcopy(env),frame((.14,.78,-1.64),(0,.61,.03),37))
    if i=='featured-aesth-1':
        env=[door(.48,.08),chair(-.69,.18,61),obj('suitcase','行李',.79,-.18,color=WOOD)]
        a=person('守在门边的人',-.21,-.01,'give',65,keys=[key(1.05,action='think',headTilt=13)])
        b=person('留下并坐下的人',-.17,.12,'idle',40,keys=[key(.4,action='sidestep'),key(1.2,x=-.73,z=.12,ry=61,action='sit_down'),key(3.35,action='sit')])
        cam=frame((.23,1.25,-3.26),(-.12,1.0,.12),35)
        return view('仍握着椅背',env+[a],cam),view('放下行李后坐回去',deepcopy(env)+[b],cam)
    if i=='featured-aesth-2':
        cam=frame((0,1.32,-4.8),(0,.94,.5),34)
        return view('沉寂 · 单椅压在边缘',[chair(1.83,.38,8)],cam),view('缺席 · 椅子队列断开',[chair(x,.38,8) for x in [-1.42,-.75,.63,1.30]],cam)
    if i in ('featured-story-1','zip-purpose'):
        env=[table(),person('来取钥匙的人',-.92,.27,'receive',-67),person('保管人',.92,.26,'give',60,True),person('第三人',.42,1.09,'listen',18,True,color=SAGE)]
        a=obj('key','原本期待归还的钥匙',.32,-.12,y=.797,scale=2.0,color=INK,keys=[key(.6,x=.32),key(2.1,x=-.50)])
        b=obj('key','移到第三人一侧的钥匙',.32,-.12,y=.797,scale=2.0,color=INK,keys=[key(.35,x=.32),key(1.15,x=-.05),key(2.25,x=.32,z=.29),key(2.90,x=.45)])
        cam=frame((.13,1.64,-2.08),(0,.96,.22),32)
        return view('预期 · 钥匙推向请求者',env+[a],cam),view('转折 · 钥匙改变方向',deepcopy(env)+[b],cam,note='谁得到钥匙，谁取得开门的决定权。')
    if i=='featured-story-2':
        env=[person('准备离开的人',.52,.07,'listen',95,True),obj('suitcase','被留下的箱子',-.03,-.17,y=.52)]
        a=person('说“你走吧”的人',-.48,-.10,'give',-90,keys=[key(1.1,action='idle')])
        b=person('手仍留在提柄附近的人',-.48,-.10,'give',-90,bodyLean=10,keys=[key(1.45,action='give',speed=.30),key(2.90,headTilt=18)])
        cam=frame((0,1.19,-2.36),(0,1.04,0),31)
        return view('同一句话，她松手',env+[a],cam),view('同一句话，她仍挽留',deepcopy(env)+[b],cam)
    if i=='featured-tarA-1':
        env=station()+[person('等车的人',-1.05,.48,'search',-54)]
        return view('站台全貌建立出口和椅背',env,frame((-.14,1.33,-4.83),(0,1.04,.61),30)),contrasting('近处的脸保留相同椅背和立柱',env,frame((-.63,1.45,-1.21),(-1.05,1.37,.53),38))
    if i=='featured-tarA-2':
        env=[chair(-.47,-.08),person('保持坐姿的等候者',-.47,-.23,'sit',-20),table(.62,1.59)]
        cam=frame((-.12,1.22,-3.20),(0,.94,.53),34)
        a=person('静止的助手',.14,1.44,'idle',-78,True)
        b=person('忙着收拾的助手',.14,1.44,'walk',-78,True,keys=[key(.1,x=.14),key(1.65,x=1.31,z=1.33,action='pick_up'),key(2.8,ry=91,action='walk'),key(3.85,x=.65)])
        return view('前后景都停着',env+[a],cam),view('坐住的人和忙碌的助手',deepcopy(env)+[b],cam)
    if i=='featured-tarA-3':
        env=[obj('stairs','通向前台的楼梯',0,.52),table(.81,-.59),person('前台等候者',1.48,-.48,'listen',70,True),
             person('下楼的人',0,1.15,'stairs_down',0,y=.85,keys=[key(0,y=.85,z=1.15),key(2.95,y=0,z=-.50,action='idle')])]
        start=(0,1.95,-3.01)
        return view('高处定格，脚下空间难见',env,frame(start,(0,2,1.1),39)),contrasting('随人向下摇，终幅见前台',env,
          frame(start,(0,2.0,1.1),39,[(2.92,start,(.47,.97,-.16),30)]),motion='static')
    if i=='featured-m1-1':
        near=[gaze('交谈者甲',-.76,.10),gaze('交谈者乙',.46,-.38,True),person('后景等候者',.53,1.72,'listen',23,color=SAGE)]
        near[1]['keys']=[key(.6,x=.46),key(2.55,x=1.22,action='turn',ry=40)]
        a=deepcopy(near);a[-1]['x']=-.08
        pos=(.45,1.30,-3.22);start=(.17,1.18,.30)
        return view('第三人从一开始就露出',a,frame(pos,start,37)),view('前景让开后第三人才亮相',near,frame(pos,start,37,[(2.6,(.73,1.30,-3.22),(.43,1.18,.74),37)]),motion='static')
    if i=='featured-m1-2':
        env=[obj('stairs','乙离场的台阶',.78,.87),person('留在原处的甲',-.57,-.05,'listen',-75),
             person('走上楼的乙',.25,.12,'walk',-110,True,keys=[key(.12,x=.25,z=.12),key(1.2,x=.78,z=.20,ry=175,action='stairs_up'),key(3.2,x=.78,z=1.49,y=.85,action='idle')])]
        a=person('从相反方向闯入的丙',-2.72,.85,'walk',-90,color=SAGE,keys=[key(1.25,x=-2.72),key(3.50,x=-1.3,action='idle')])
        b=person('接到甲视线的丙',2.65,1.53,'walk',87,color=SAGE,keys=[key(1.40,x=2.65),key(3.45,x=1.24,z=.70,action='idle')])
        cam=frame((-.14,1.38,-4.13),(.18,1.10,.5),33)
        return view('新来者与注视方向分离',env+[a],cam),view('沿离场路线接上新来者',deepcopy(env)+[b],cam,motion='static')
    if i=='featured-m2-1':
        env=[door(.60,.35),person('突然进门的人',.64,1.22,'walk',20,keys=[key(0,z=1.22),key(1.8,z=-.05,action='stop')]),
             person('门内守候的人',-.55,.05,'listen',-52,True,keys=[key(1.35,action='startle'),key(2.42,action='think')]),
             person('前景同伴',.68,-.70,'idle',152,color=SAGE)]
        return view('主镜 · 门与三人',env,wide),contrasting('门开后的反应留在房间里的人身上',env,frame((.51,1.38,-1.71),(-.37,1.42,.13),38))
    if i=='featured-m2-2':
        env=[table(0,.12),person('另一侧的接书人',.92,.08,'receive',85,True),person('递书人',-.93,.0,'give',-89),obj('book','要传递的书',-.48,-.03,y=.98,color=OCHRE)]
        b=deepcopy(env);b[2]['action']='walk'
        b[2]['keys']=[key(0,x=-.93,z=0),key(1.1,x=-.82,z=-.60,ry=-86),key(2.72,x=.39,z=-.62),key(3.35,x=.63,z=-.36,ry=-142,action='give')]
        b[3]['keys']=[key(0,x=-.59,z=.09),key(1.1,x=-.47,z=-.6),key(2.72,x=.68,z=-.61),key(3.48,x=.78,z=-.07)]
        cam=frame((-.91,2.05,-3.61),(-.05,1.0,.04),34)
        return view('留在原地隔桌递书',env,cam),view('绕过桌端再递到手边',b,cam)
    if i=='featured-m3-1':
        env=station()+[person('候车人',-.39,.66,'think',-11),obj('slate','椅旁的标记板',-1.02,.52,y=.47,scale=.92,color=INK)]
        return view('人物与站台标记同时入镜',env,frame((.16,1.37,-3.71),(-.30,1.09,.72),32)),contrasting('长焦近景隔离人物',env,frame((-.25,1.55,-1.58),(-.40,1.46,.65),68))
    if i in ('featured-m3-2','zip-space'):
        env=[wall(-.62,-.83,1),person('墙后的来访者',-.12,1.19,'listen',19),obj('platform','开阔平台',1.45,2.60,scale=1.10),
             obj('car','远处的车',2.12,3.60,scale=.67,ry=65,color=TEAL)]
        pos=(-.29,1.39,-4.20);aim=(-.10,1.09,.90);mm=30 if i.startswith('featured') else 37
        return view('从原位置看，前景遮住人物',env,frame(pos,aim,mm)),contrasting('绕出墙板边缘，显出人物和场地',env,
            frame(pos,aim,mm,[(.55,pos,aim,mm),(3.20,(2.15,1.39,-3.68),(.40,1.10,1.10),mm)]),motion='static')
    if i=='featured-m3-3':
        env=[]
        for j,(name,x,z) in enumerate([('先开口的人',-.55,.85),('应答的人',.05,1.29),('作决定的人',.68,1.04)]):
            env.append(person(name,x,z,'walk',0,j==1,color=[RED,TEAL,OCHRE][j],
                keys=[key(.1,z=z),key(2.45,z=z-1.18,action='talk' if j!=2 else 'point'),key(3.12,action='walk'),key(3.95,z=z-2.07)]))
        return view('平视全组接近',env,frame((0,1.50,-4.19),(0,1.13,.60),34)),contrasting('地面低机位迎接三人',env,
           frame((0,.22,-3.46),(0,1.09,.65),33,[(2.6,(0,.22,-3.46),(0,1.35,-.12),33)]),motion='static')
    if i=='zip-master':
        env=[table(),gaze('甲 · 推杯',-.91,-.02),gaze('乙 · 接杯',.93,.04,True),obj('mug','交接的杯子',-.41,-.10,y=.79,color=OCHRE,keys=[key(.8,x=-.41),key(2.25,x=.40)])]
        env[1]['keys']=[key(.45,action='give'),key(2.69,action='idle')];env[2]['keys']=[key(1.65,action='receive'),key(3.15,action='nod')]
        return view('局部中只看见杯移动',env,frame((0,1.21,-1.35),(0,.86,0),45)),contrasting('用双人主镜看清递和接',env,frame((0,1.43,-3.39),(0,1.04,0),32))
    if i=='zip-attention':
        env=[person('低头看票的人',0,.01,'read'),
             obj('ticket','手持纸票',0,-.421,y=1.19,rx=-58,scale=1.55,color=OCHRE)]
        return view('人物的视线落向票',env,frame((.10,1.49,-1.69),(0,1.33,-.14),41)),contrasting('顺着目光看票面',env,frame((.015,1.39,-.94),(0,1.18,-.35),50))
    if i=='zip-sound':
        env=[person('门内听者',0,0,'idle',-10),door(2.25,1.21)]
        b=deepcopy(env);b[0]['keys']=[key(1.55,action='listen_close',ry=-10),key(2.32,ry=-61,headTilt=5,action='listen')]
        cam=frame((0,1.47,-1.63),(0,1.40,0),41)
        return view('无提示，演员保持原朝向',env,cam),view('画外声的提示带动转身',b,cam,
             sound='01.50 秒：画外右侧第一次敲门；01.55 秒：开始听；02.32 秒：转向门。此处为声音场记，视频预演为无声画面。')
    if i=='zip-style':
        env=[wall(.01,1.46,1.16),obj('suitcase','背景前的箱子',-.25,-.05,scale=1.42,color=LIGHT)]
        b=deepcopy(env);b[1]['color']='#63483c'
        cam=frame((.17,.70,-2.34),(-.12,.51,.12),38)
        return view('箱子和墙的明度接近',env,cam),view('只将箱子压暗以分离轮廓',b,cam)
    if i=='zip-lonely':
        env=[obj('bench','空座旁的长椅',-.75,.41),person('独自等候的人',-.99,.22,'sit',-12),door(1.67,2.50)]
        return view('收紧到人物，空座退到画外',env,frame((-.83,1.15,-1.60),(-.91,1.09,.26),38)),contrasting('留出空座和与下一道门的距离',env,frame((-.04,1.22,-4.55),(0,.96,.64),31))
    if i=='zip-parallax':
        env=[person('横向行走的人',-1.02,.44,'walk',-90,keys=[key(0,x=-1.02),key(3.8,x=1.30)]),obj('tree','后景的树',.32,3.97,scale=.83)]
        cam=frame((-1.15,1.27,-3.10),(-1.0,1.04,.44),34,[(3.80,(1.15,1.27,-3.10),(1.30,1.04,.44),34)])
        return view('同速跟随，只有远处树木',env,cam,motion='static'),view('近处立柱划过画面',deepcopy(env)+[obj('column','近景参照柱',-.52,-1.37,scale=.86)],cam,motion='static')
    if i=='zip-eyetrace':
        env=[person('递出的人',-.46,0,'give',-85),person('接住的人',.54,.03,'receive',84,True),
             obj('ticket','交到另一只手的纸票',-.09,-.10,y=1.12,rx=-12,scale=1.15,color=OCHRE,keys=[key(.65,x=-.09),key(1.8,x=.13)])]
        return view('镜一 · 递出的手位于画幅偏右',env,frame((-.52,1.28,-1.38),(-.29,1.16,0),43)),contrasting('镜二 · 接住的手保持邻近落点',env,frame((.40,1.29,-1.33),(-.12,1.16,0),43))
    if i=='zip-push':
        env=[person('决定开口的人',0,.15,'think',8,keys=[key(2.12,action='talk')])]
        pos=(0,1.40,-2.05);look=(0,1.42,.15)
        return view('决定发生时固定取景',env,frame(pos,look,39)),contrasting('先等待，开口前缓缓推近',env,
            frame(pos,look,39,[(1.25,pos,look,39),(2.58,(0,1.42,-1.37),look,39)]),motion='static')
    if i=='zip-distance':
        choice=person('作选择的人',.15,-.08,'open_door',-73)
        choice.update(speed=0,phase=.36)
        env=[door(-.73,-.29),door(1.16,-.29),choice,
            obj('key','握在手中指向右门的钥匙',.59,-.403,y=1.05,ry=10,scale=1.18,color=INK)]
        return view('先看两扇门与人物',env,wide),contrasting('钥匙和手只指向其中一扇门',env,frame((.62,1.23,-1.36),(.52,1.06,-.36),45))
    if i=='collection-method-1':
        env=[obj('platform','讲台地台',.95,1.35,scale=.65),obj('cabinet','讲桌',1.23,1.46,scale=.72),chair(-1.02,-.32),chair(.53,1.0),
             person('学生',-1.63,-.34,'walk',-92,keys=[key(.18,x=-1.63),key(1.3,x=-.62,z=-.20),key(2.76,x=.30,z=.49,ry=-26,action='read')]),
             obj('ticket','写好的纸',-1.60,-.31,y=.79,scale=1.34,color=LIGHT,keys=[key(.18,x=-1.60),key(1.3,x=-.57,z=-.20),key(2.93,x=.46,z=.16,y=1.17,rx=-65)])]
        return view('只取讲台旁的座位',env,frame((1.19,1.39,-1.84),(.61,1,1.04),42)),contrasting('同时交代学生经过和选择的座位',env,frame((-.29,1.61,-4.36),(0,.87,.47),31))
    if i=='collection-method-2':
        env=[table(0,.28),door(-1.38,-.18),person('留在桌边的甲',.03,.80,'listen',0),
             person('绕桌的乙',-1.05,.25,'explain',-91,True,keys=[key(.72,action='walk'),key(1.52,x=-.87,z=-.5,ry=-75),key(2.38,x=.73,z=-.62,ry=-95),key(3.35,x=1.03,z=.61,ry=75,action='explain')])]
        a=frame((-.67,1.5,-3.47),(-.19,1.09,.31),32)
        b=frame((-.67,1.5,-3.47),(-.19,1.09,.31),32,[(.67,(-.67,1.5,-3.47),(-.19,1.09,.31),32),(1.84,(1.30,1.58,-2.52),(.35,1.06,.13),32),(2.6,(2.85,1.58,-.35),(.40,1.04,.05),32),(3.42,(2.78,1.55,2.3),(.31,1.06,.55),32)])
        return view('固定门口的机位',env,a),contrasting('先看清起点，沿桌角绕到新侧面',env,b)
    if i=='collection-method-3':
        env=[door(-.89,1.40),chair(-.19,.10,-35),chair(1.03,.16,65),
             person('门口的第三人',-.89,1.39,'listen',-38,True,color=SAGE,keys=[key(1.32,ry=-56,action='startle')]),
             person('交谈者甲',-.11,-.02,'explain',-58),person('交谈者乙',.86,.06,'head_shake',64,True)]
        return view('门边先露出第三人的反应',env,frame((-.90,1.39,-.31),(-.89,1.44,1.40),43)),contrasting('揭示她望向谁，并保住三人方位',env,frame((.13,1.49,-3.73),(-.08,1.06,.54),33),note='继续练习：复制一镜，先把屋内争执独立成镜，再接三人全景。')
    if i=='collection-method-4':
        env=[chair(0,.24),table(.18,-.33),person('参加面试的人',0,.08,'sit',0),obj('slate','桌上的号码牌',.034,-.33,y=.803,ry=31,scale=.52,color=OCHRE)]
        b=deepcopy(env);b[-1]['keys']=[key(.48,ry=31),key(1.62,ry=0),key(2,ry=0)]
        b[2]['keys']=[key(.48,armR=0,elbowR=0),key(1.11,armR=43,elbowR=19,headTilt=18,bodyLean=16),key(1.63,armR=36),key(2.12,armR=0,bodyLean=0,headTilt=0),key(2.86,x=-.07),key(3.65,x=0)]
        b[0]['x']=-.085;b[0]['keys']=[key(2.61,x=-.085),key(3.64,x=0)]
        cam=frame((-.48,1.38,-2.20),(0,1.05,.01),37)
        return view('落座后一直等候',env,cam),view('先调正号码牌，再把座位移正',b,cam)
    if i=='collection-method-5':
        boxes=[obj('crate','同批货箱',-.78,.58,color=TEAL),obj('crate','叠放货箱',-.78,.58,y=.648,color=TEAL),obj('crate','第三层货箱',-.78,.58,y=1.29,color=TEAL),
               obj('crate','第二列货箱',.01,.55,color=TEAL),obj('crate','第二列上层',.01,.55,y=.648,color=TEAL),obj('table','贴折扣标记的陈列台',.93,.37),
               obj('slate','折扣告示牌的位置',.89,.18,y=.79,color=OCHRE,scale=.88)]
        a=[door(-.63,.63),obj('crate','门边唯一的同批货箱',.04,.27,color=TEAL),gaze('想进货的人',-.93,-.08),gaze('犹豫的同伴',.83,.02,True)]
        cam=frame((.19,1.46,-4.35),(0,.96,.40),34)
        return view('上一段悬问 · 仓门旁只有一箱',a,cam),view('下一段回答 · 同色货箱堆到肩高',boxes,cam,note='折扣牌以道具标出位置；练习者可在分镜说明中标注具体促销内容。')
    if i=='collection-method-6':
        def reading(hold):
            return [person('读信的接收者',0,0,'read',0,keys=[key(.7,headTilt=18),key(1.55+hold,headTilt=18),key(2.05+hold,headTilt=-25,action='read')]),
                    obj('ticket','带署名的纸',0,-.405,y=1.18,rx=-63,scale=1.6,color=LIGHT)]
        cam=frame((.02,1.38,-1.7),(0,1.33,-.10),42)
        return view('较早抬头 · 签名停留较短',reading(0),cam,duration=4),view('晚 12 帧抬头 · 相同镜长',reading(.5),cam,duration=4,note='两版本镜均 96 帧；继续练习时拆出递信和抬头两镜，保持整组三镜总帧数一致。')
    if i=='collection-method-7':
        env=[door(-.63,.73),obj('chair','异色椅背 · 空间地标',.23,.30,ry=10,color='#688d90'),
             person('绕椅取信的人',-.76,.64,'walk',-20,keys=[key(.05,x=-.76,z=.64),key(1.27,x=-.57,z=-.30,ry=-83),key(2.30,x=-.14,z=-.21,ry=-130,action='give',bodyLean=16),key(3.15,bodyLean=52,headTilt=15),key(3.85,bodyLean=57)]),
             obj('crate','放信的小箱',.29,-.07,scale=1.14,color=WOOD),obj('ticket','异色椅旁的信',.27,-.24,y=.742,scale=1.5,color=LIGHT)]
        return view('从门边绕过异色椅子',env,frame((.36,1.42,-3.07),(-.12,.96,.27),34)),contrasting('近处保留同一张椅子的颜色与靠背',env,frame((.73,1.29,-1.64),(.10,.86,-.11),37),note='可另复制本镜，删去异色椅背后，再比较过切点时能否定位。')
    if i=='collection-method-8':
        for_color=lambda c:[obj('window','固定的窗框',-1.19,.24,y=.71,ry=55,color=TEAL),wall(.76,1.37,.78),obj('wall','侧面反射板',1.32,.13,ry=68,scale=.77,color=c),person('窗侧的人物',0,.21,'listen',30)]
        cam=frame((.24,1.39,-3.2),(0,1.18,.35),34)
        return view('同一窗位 · 白色侧墙',for_color('#e4e1d4'),cam),view('只替换反射面的布景色',for_color('#c89368'),cam,note='颜色仅标记反光面的位置。此预演未模拟墙面的间接照明；脸部反光方向及色偏须另做灯光试验。')
    if i=='collection-method-9':
        def costume(radius):
            actor=person('转身的试装人物',0,.02,'idle',72,keys=[key(.4,ry=72),key(2.87,ry=0)])
            lower=obj('cone','裙摆占位体 · 半径对照',0,.02,y=.02,scale=radius,color=TEAL)
            # A cone is wider at the floor, so the two variants expose lateral clearance directly.
            return [actor,lower,chair(.69,.20,14)]
        cam=frame((.14,1.17,-2.97),(0,.89,.1),33)
        return view('窄裙摆占位体',costume(.63),cam),view('相同转身下比较宽裙摆与椅子的净距',costume(1.02),cam)
    if i=='collection-method-10':
        a=[door(1.69,.90),person('先听到节拍的人',-.23,.13,'idle',-1,keys=[key(1.5,action='listen_close'),key(2.43,ry=-50)])]
        b=[door(-.74,.65),person('门外排练者 · 声源',.64,.41,'clap',-7,True),person('和拍的同伴',1.36,1.08,'mark_beat',25,color=SAGE)]
        return view('门内 · 节拍先进入',a,frame((-.28,1.4,-2.17),(-.17,1.31,.22),36),
          sound='第36帧（01.50秒）：门外右侧节拍开始，逐渐接近，过切点延续。声音场记，预演不生成音轨。'),view('门外 · 右侧排练者是声源',b,frame((-.35,1.37,-3.67),(.23,1.02,.50),32),
          sound='承接上一镜第36帧开始的节拍；画面右侧演员拍手。预演为无声视频。')
    return None

# World-space cameras are authored above. The calibration for each starting shot is
# measured from BoardRender.stageProjection with its own optics, angle, and composition.
# Only offsets go into the project, exactly like dragging the camera in the stage UI.
CALIBRATION={
    ('featured-board-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-board-1',1):(0, 0.93, -3.7142857, 0, 0),
    ('featured-board-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-board-2',1):(-0.3814153, 1.43, -1.1738755, 18, 0),
    ('featured-board-3',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-board-3',1):(3.5877245, 0.93, -0.9613279, -75, 0),
    ('featured-board-4',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-board-4',1):(0.3079826, 1.6454744, -0.4928751, -32, -48),
    ('featured-av-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-av-1',1):(0, 1.27, -1.408, 0, 0),
    ('featured-av-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-av-2',1):(0, 0.93, -3.7142857, 0, 0),
    ('featured-av-3',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-av-3',1):(0, 1, -9.6411429, 0, 0),
    ('featured-prop-1',0):(0, 0.52, -4.1228571, 0, 0),
    ('featured-prop-1',1):(3.9823742, 0.52, -1.0670739, -75, 0),
    ('featured-prop-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-prop-2',1):(0, 1.56, -0.8626286, 0, 0),
    ('featured-prop-3',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-prop-3',1):(1.0527718, 1.6546568, -1.6847871, -32, -9),
    ('featured-art-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-art-1',1):(0, 1, -8.6857143, 0, 0),
    ('featured-art-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-art-2',1):(0.1930848, 1.43, -1.2190896, -9, 0),
    ('featured-aesth-1',0):(0, 0.52, -4.1228571, 0, 0),
    ('featured-aesth-1',1):(1.0658947, 0.86, -1.7057882, -32, 0),
    ('featured-aesth-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-aesth-2',1):(0, 1, -9.6411429, 0, 0),
    ('featured-story-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-story-1',1):(0, 1.43, -1.2342857, 0, 0),
    ('featured-story-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-story-2',1):(1.0658947, 1.27, -1.7057882, -32, 0),
    ('featured-tarA-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-tarA-1',1):(0, 1.2393249, -1.3567238, 0, 8),
    ('featured-tarA-2',0):(0, 0.52, -4.1228571, 0, 0),
    ('featured-tarA-2',1):(0, 0.52, -3.7142857, 0, 0),
    ('featured-tarA-3',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-tarA-3',1):(0, 0.93, -3.7142857, 0, 0),
    ('featured-m1-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-m1-1',1):(0, 1.27, -2.0114286, 0, 0),
    ('featured-m1-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-m1-2',1):(0.898567, 0.93, -3.6039556, -14, 0),
    ('featured-m2-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-m2-1',1):(0.3777034, 1.2582206, -1.1624514, -18, 8),
    ('featured-m2-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-m2-2',1):(0, 1.27, -2.0114286, 0, 0),
    ('featured-m3-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-m3-1',1):(0, 1.56, -1.9428571, 0, 0),
    ('featured-m3-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-m3-2',1):(0, 1, -5.7846857, 0, 0),
    ('featured-m3-3',0):(0, 0.93, -4.1228571, 0, 0),
    ('featured-m3-3',1):(0, 0.4130713, -3.6781385, 0, 8),
    ('zip-master',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-master',1):(0, 0.93, -3.7142857, 0, 0),
    ('zip-axis',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-axis',1):(-0.7087191, 0.93, -3.6460438, 11, 0),
    ('zip-attention',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-attention',1):(0, 1, -0.8685714, 0, 0),
    ('zip-entrance',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-entrance',1):(0.5810423, 0.93, -3.6685567, -9, 0),
    ('zip-space',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-space',1):(0, 0.93, -3.7142857, 0, 0),
    ('zip-sound',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-sound',1):(0, 1.43, -1.2342857, 0, 0),
    ('zip-style',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-style',1):(0, 0.93, -4.1228571, 0, 0),
    ('zip-purpose',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-purpose',1):(0, 0.93, -4.1228571, 0, 0),
    ('zip-lonely',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-lonely',1):(0, 1, -9.6411429, 0, 0),
    ('zip-parallax',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-parallax',1):(3.5877245, 0.93, -0.9613279, -75, 0),
    ('zip-eyetrace',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-eyetrace',1):(0, 0.93, -4.1228571, 0, 0),
    ('zip-push',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-push',1):(0, 1.43, -1.3700571, 0, 0),
    ('zip-distance',0):(0, 0.93, -4.1228571, 0, 0),
    ('zip-distance',1):(0, 1, -0.8685714, 0, 0),
    ('collection-method-1',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-1',1):(0.898567, 0.93, -3.6039556, -14, 0),
    ('collection-method-2',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-2',1):(-0.3837987, 1.27, -1.974473, 11, 0),
    ('collection-method-3',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-3',1):(0, 1.27, -2.0114286, 0, 0),
    ('collection-method-4',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-4',1):(0.6460191, 1.6380848, -1.0338466, -32, -9),
    ('collection-method-5',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-5',1):(0.898567, 0.93, -3.6039556, -14, 0),
    ('collection-method-6',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-6',1):(0, 1.43, -1.2342857, 0, 0),
    ('collection-method-7',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-7',1):(1.0658947, 1.27, -1.7057882, -32, 0),
    ('collection-method-8',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-8',1):(1.0658947, 1.27, -1.7057882, -32, 0),
    ('collection-method-9',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-9',1):(1.9682716, 0.93, -3.1498929, -32, 0),
    ('collection-method-10',0):(0, 0.93, -4.1228571, 0, 0),
    ('collection-method-10',1):(0.898567, 0.93, -3.6039556, -14, 0),
}
def angles(position,look):
    x,y,z=(b-a for a,b in zip(position,look))
    return degrees(atan2(x,z)),degrees(atan2(y,hypot(x,z)))

def design(method,doc):
    ident=method['id'];pair=entry(ident)
    if pair is None or len(doc.get('shots',[]))!=2:return doc
    for idx,(shot,v) in enumerate(zip(doc['shots'],pair)):
        target=idx==1
        # Initialize the template predictably before deriving the camera's offsets.
        shot.update(size='full',position='front',angle='eye',space='open',composition='center',lens='normal',focal=35,
            motion='static',moves=[],subjectType='empty',subjects=[],props=[],subjectOffset=0,intensity=1)
        if target:
            for field,value in method.get('patch',{}).items():
                if field in ('size','position','angle','space','composition','lens','motion','cutType'):shot[field]=value
        shot.update(v['fields'])
        shot['title']=('练习 · ' if target else '对照 · ')+v['label'];shot['scene']='原创练习 · '+method['title']
        shot['script']=method.get('exercise','');shot['duration']=v['duration']
        shot['action']=v['label']+'。'+(v['note'] or (method.get('exercise','') if target else '先观察这一版，再与第二镜比较。'))
        shot['sound']=v['sound']
        shot['reason']=method.get('check','') if target else method.get('insight','')
        shot['stage']={'background':'studio','hideSubjects':True,'objects':v['items'],'camera':{}}
        cal=CALIBRATION.get((ident,idx),(0,0,0,0,0))
        cam=v['camera']
        def offset(pos,look,mm):
            yaw,pitch=angles(pos,look)
            return {k:round(x-base,5) for k,x,base in zip(('x','y','z','yaw','pitch'),(*pos,yaw,pitch),cal)}|{'roll':0,'focal':mm}
        tr=offset(cam['position'],cam['look'],cam['mm'])
        samples=[key(0,**tr)] if cam['keys'] else []
        for t,pos,look,mm in cam['keys']:
            samples.append(key(t,**offset(pos,look,mm)))
        tr['keys']=samples
        shot['stage']['camera']=tr
    return doc

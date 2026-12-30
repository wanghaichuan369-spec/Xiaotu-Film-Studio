"""Local semantic catalogue. Evidence comes from the library's names and metadata."""
import re
import unicodedata
from functools import lru_cache

# Per-family suggestions are editorial suggestions, not measurements of the files.
# key, kind, category, family, scene suggestions, use, cutting method
FAMILIES = {}
def _families(s):
    for line in s.strip().splitlines():
        key, kind, cat, family, scenes, use, method = line.split('|')
        FAMILIES[key] = (kind, cat, family, scenes.split('、'), use, method)
_families("""
AIRCRAFT|音效|交通运输|飞行器|机场、空中追逐|交代飞行器的位置变化或座舱视点|找出飞近、掠过、远离三个阶段，让响度最高处对齐最近的画面位置。
AIR|音效|气体与液体|气流|机械特写、空间转换|表现空气释放、抽走或穿过狭口|取压力变化最清楚的一段，起音贴阀门或运动开始点。
ALARMS|音效|信号与界面|警报|险情、紧急通知|让角色或观众注意到警讯|首个清晰脉冲贴触发画面，台词出现时给间歇留空间。
AMBIENCE|环境声|环境底景|空间底声|空间建立、对白衔接|交代场所，维持同一场戏各镜头的空间连续性|从声音分布较均匀处铺底，剪切处交叉淡化，避开重复突出的单次事件。
ANIMALS|音效|动物与生物|动物|自然观察、画外动静|提示动物的位置、动作或回应|选一声与口部或动作相符的叫声，按远近控制直达声和混响。
BEEPS|音效|信号与界面|电子提示|屏幕特写、操作反馈|确认设备状态或画面上的操作|将提示音起点贴状态变化帧，给下一个提示留出间隔。
BELLS|音效|信号与界面|钟铃|空间提示、时间提示|用清晰的起音提示人物、地点或时刻|让敲击起音对应触发动作，切镜后仍可保留自然余响。
BIRDS|音效|动物与生物|鸟类|林地、户外建立|提供可定位的鸟鸣或鸟类动作细节|把清晰的一声放在对白间隙，用声像与距离区别前后景。
BOATS|音效|交通运输|船舶|码头、水上行进|交代船只靠近、离开或船内外视点|把运动段跟随船体方向移动，切进船舱时调整高频和空间感。
BULLETS|音效|影视动作|弹道与落点|动作场面、危险逼近|让画面中的掠过、落点或碎屑有明确节奏|逐个画面动作匹配瞬态，掠过和落点分轨处理并控制峰值。
CARTOON|音效|喜剧与卡通|卡通拟声|动作夸张、喜剧反应|突出反应、弹性运动或动作反差|选最具辨识度的一次音头贴动作峰值，保留笑点后的停顿。
CERAMICS|音效|材质拟音|陶瓷|生活特写、碰撞细节|表现瓷器的碰触、破裂或碎屑|第一下对接触帧，后段细碎声随物体停稳自然衰减。
CHAINS|音效|材质拟音|链条|道具特写、机械运动|表现链节受力、晃动和停下|按画面受力方向剪短或延长连续响动，给停止动作保留尾声。
CLOCKS|音效|生活与道具|钟表|等待、时间流逝|用可辨节拍或报时声交代时间|选均匀节拍铺于空镜，剪切时保持相邻脉冲间距。
CLOTH|音效|材质拟音|布料|人物近景、服装动作|补足肢体动作时的衣料质感|将摩擦的速度和长度匹配手臂或身体的运动，起音略早于接触点。
CREATURES|音效|动物与生物|幻想生物|奇幻生物、画外威胁|为虚构生物的动作、呼吸或情绪提供声音|选与张口或用力时间相符的片段，分开处理发力与收尾。
CROWDS|人声|人声与群杂|人群反应|公共场所、观众反应|为特定人群的活动和集体反应建立层次|先定人群远近与规模，再将最清楚的反应放在事件发生之后。
DESIGNED|音效|电影声音设计|设计元素|预告片、叙事强调|强调镜头、情绪或段落的变化|找到声势最高点放在叙事转折，按对白和环境底声调整前后余量。
DESTRUCTION|音效|影视动作|破坏与坍塌|灾难场面、场景破坏|表现重物破裂和结构垮落的连续性|先贴首个断裂瞬间，再让主体崩塌和碎屑依次消散。
DIRT & SAND|音效|材质拟音|沙土|野外、动作细节|交代地表颗粒、摩擦或落地质感|将颗粒最密集处贴接触动作，保留细碎声自然落下。
DOORS|音效|生活与道具|门与锁|房间出入、悬疑画外|表现出入、阻隔或画外来人|分别定位把手、门轴和锁舌的声音，让闭合瞬间贴门扇到位帧。
ELECTRICITY|音效|工业与机械|电流|设备异常、通电特写|表现导通、电弧或电气故障|让第一下脉冲贴电光或指示灯变化，持续段在镜头转回对白时收低。
EQUIPMENT|音效|生活与道具|器材装备|道具特写、人物操作|让装备的操作与人物手部动作一致|分解拿起、接触、放下三段，选材质与画面相近的片段。
EXPLOSIONS|音效|影视动作|爆裂与轰响|灾难场面、预告重音|表现画面中的突发冲击和空间余响|将主瞬态与视觉爆点同步，按远近保留合适的低频与尾声。
FIGHT|音效|影视动作|身体接触|动作戏、身体失衡|表现画面中的碰撞、抓握或跌落|分开贴接触点和落地动作，减去遮住对白的重复重击。
FIREWORKS|音效|自然与天气|烟花爆竹|庆典、节日空镜|交代庆典或远处焰火|在闪光镜头之后按远近放置响声，多次出现时交替选择不同片段。
FIRE|音效|自然与天气|火焰|炉边、灾情现场|表现火源、燃烧状态和空间距离|稳定燃烧作连续层，突出的噼啪或喷发贴对应画面动作。
FOLEY|音效|人物拟音|动作与道具|人物近景、动作衔接|补足镜头里看得到的动作声|定位动作开始、接触和结束三帧，截取长度与运动相符的一次。
FOOD & DRINK|音效|生活与道具|饮食烹调|厨房、美食特写|补足烹调、餐具或进食的近景细节|选最清晰的一次接触贴手部动作，把环境底声另轨铺设。
FOOTSTEPS|音效|人物拟音|脚步|人物走位、画外接近|交代步态、地面和距离|每脚主要瞬态贴鞋底承重帧，相邻步交替选取不同采样。
GEOTHERMAL|音效|自然与天气|地热|地貌空镜、地下空间|提示热气、间歇泉或岩浆活动|用持续段铺空间，把喷涌峰值放在画面出现变化时。
GLASS|音效|材质拟音|玻璃|道具特写、意外破碎|交代玻璃的硬质触感或碎裂细节|主体接触贴动作，碎屑尾声可跨到反应镜头。
GORE|音效|影视动作|身体质感|惊悚、动作近景|为风格化画面补充身体接触的材质层|取短促细节叠在已有动作声下，控制相对响度。
GUNS|音效|影视动作|枪炮与机构|动作场面、历史场景|为影视画面的动作、机构或远景回响提供声音|按镜头景别选对应声距，将音头贴画面事件，余响接回场景底声。
HORNS|音效|信号与界面|号角|召集、交通提示|表现远近可辨的召集或警示信号|把第一次发声贴画面线索，间隔和衰减服从镜头距离。
HUMAN|音效|人物拟音|身体生理|人物主观、人物特写|表现人物身体状态和主观注意力|按可见的动作或呼吸周期对位，在台词间隙留出细节。
ICE|音效|材质拟音|冰面|寒冷场景、地表细节|表现冰面的摩擦或断裂|把细小裂纹置于主受力点前后，远镜头减少细碎高频。
LEATHER|音效|材质拟音|皮革|穿戴、道具特写|呈现皮革弯折、摩擦或碰撞的质地|按人物动作的时长剪出单次起伏，避免遮住主动作。
LIQUID & MUD|音效|气体与液体|液体与泥浆|湿地、液态近景|交代黏稠液体或泥浆的运动|把黏附与分离两个阶段对应画面，适当保留吸脱尾声。
MACHINES|音效|工业与机械|机器设备|车间、设备运行|表现设备运行、启停或空间里的机械层|选稳定运转段作底，启停声单独贴设备的状态变化。
MAGIC|音效|电影声音设计|魔法奇幻|奇幻、超自然转折|表现能量出现、聚集或消散|根据特效动画剪出准备、亮点和消散，避免所有层同时达到峰值。
MECHANICAL|音效|工业与机械|机械机构|机械特写、工业装置|交代齿轮、液压或机械连动|用清晰卡位声标出行程终点，连续部分追随运动速度。
METAL|音效|材质拟音|金属|机械特写、金属道具|建立金属接触、摩擦和共振的质感|把最硬的接触声贴受力帧，再依场景大小调整余振长度。
MOTORS|音效|工业与机械|马达|设备运转、机器人动作|表现电机或马达的启停与动力变化|按转速上升和下降剪辑，运动停下时保留惯性尾声。
MOVEMENT|音效|人物拟音|运动细节|移动、动作补录|补足人物、生物或物件的运动轨迹|选方向和节奏相符的一段，固定接触点后再调前后长度。
MUSICAL|音效|音乐性音效|乐器与短句|分段标点、音乐过门|用短乐句或乐器单音提示动作、段落或情绪|先听音高与节奏，再将起音或收束点贴节拍，检查与配乐是否协调。
NATURAL DISASTER|音效|自然与天气|地质与灾害|自然灾变、远景建立|交代环境中的大尺度变化|先铺空间，再让主冲击逐步出现，过镜后按距离延长尾响。
OBJECTS|音效|生活与道具|日用物件|道具特写、生活动作|让物件的重量和操作过程听得见|把接触点贴手部动作，按物件大小选择尾声长度。
PAPER|音效|材质拟音|纸张|阅读、办公室|呈现纸张的翻动、揉搓或撕裂|动作起点贴手指接触，翻页结束时缩短多余的摩擦声。
PLASTIC|音效|材质拟音|塑料|道具特写、包装操作|提供塑料物件弯折、破裂和轻碰质感|先对位单次主要动作，再补与画面一致的细小响动。
RAIN|环境声|自然与天气|降雨|雨景、室内听雨|建立降雨的强度、遮蔽物和空间视点|用稳定段保持跨镜连续，进出室内时用交叉淡化切换听感。
ROCKS|音效|材质拟音|岩石|洞穴、地面接触|表现石质碰撞、摩擦或落石|大块撞击贴主事件，把细碎尾声分布到其后的时间。
RUBBER|音效|材质拟音|橡胶|道具特写、运动摩擦|表现代步、受力或物件摩擦的弹性|取与摩擦行程相符的部分，让尖锐处对齐受力峰值。
SCIFI|音效|电影声音设计|科幻科技|未来装置、科幻空间|为虚构设备的状态和画面变化建立声纹|按设备的触发、持续、复位安排声音，避开盖住对白的频段。
SNOW|音效|材质拟音|雪面|雪地、冬季行动|提供雪面受压、滑动或松落的细节|主要压实声贴落点，松散颗粒尾声贴离开动作。
SPORTS|音效|生活与道具|体育运动|赛事、运动训练|交代动作节奏、器械接触或比赛空间|优先对齐球、器材或身体接触的画面帧，观众声另轨铺设。
SWOOSHES|音效|转场与节奏|掠过与挥动|镜头转场、快速运动|连接镜头方向或强调快速移位|将掠过声峰值压在切点或最近点，按画面运动方向调整声像。
TOOLS|音效|工业与机械|手持与动力工具|作业特写、车间|表现工具运行及与材质接触|把接触瞬态贴工作动作，长运转声只留在工具实际工作区间。
TOYS|音效|生活与道具|玩具|儿童活动、生活特写|让玩具的运动、发声或操作可辨|选单次操作贴画面，反复使用时交替不同段落。
TRAINS|音效|交通运输|轨道交通|车站、车厢|表现列车行驶、进站或车内视点|以节奏稳定的行车层接镜，停车和开门按画面单独定位。
USER INTERFACE|音效|信号与界面|界面交互|屏幕操作、界面反馈|标记点击、数据刷新或系统状态|将起音紧贴视觉反馈，让重要提示与普通操作在响度上分层。
VEGETATION|音效|材质拟音|植被|森林、植物近景|表现枝叶的掠动、受压或断裂|将最清楚的擦动贴植物运动，持续风声另作底层。
VEHICLES|音效|交通运输|道路车辆|街景、车内与路边|交代车辆速度、经过方向和内外视点|将最近点与车辆经过画面对应，保持接近与远离段的连续性。
VOICES|人声|人声与群杂|人物发声|人物反应、画外声音|交代情绪、发力或画外交流|以口型或动作呼吸点为基准，调整句头和尾气，兼顾对白清晰度。
WATER|音效|气体与液体|水体运动|水边、液体特写|描写水流、水滴或水面运动|在画面接触点放置主要水声，保留自然回落或流动的尾段。
WEAPONS|音效|影视动作|古装兵器与护具|古装动作、道具碰撞|为虚构或表演动作增加材质与运动细节|将挥动和接触分开对位，金属余响留到动作结束之后。
WEATHER|环境声|自然与天气|雷与天气|天气转折、远景建立|交代天气活动的距离与变化|按声源距离安排到达时刻，选择与空间尺度一致的滚动尾音。
WINDOWS|音效|生活与道具|窗户|室内、空间出入|表现窗框、窗扇或遮挡物的位置变化|分别对位启动、滑动和闭合，开窗后再带入室外底声。
WIND|环境声|自然与天气|风|荒野、天气转折|建立风力和风经过物体的变化|底风跨切点铺设，突出的阵风跟随可见摆动错落进入。
WINGS|音效|动物与生物|振翅|飞行生物、空中掠过|交代振翅节奏和空间移动|用每次扑动对齐可见翅膀行程，配合距离衰减。
COMMS|音效|信号与界面|通讯与媒体|电话、播报|建立通讯设备正在发声的画面信息|先贴接通或按键，再用频带和空间将通讯声与现场声区分。
GAME|音效|信号与界面|游戏交互|游戏界面、奖励反馈|确认游戏事件、奖励或操作结果|把音头贴状态改变，用尾巴长度区分连续操作与完成提示。
HUMOR|音效|喜剧与卡通|综艺标点|综艺反应、喜剧停顿|强调人物的迟疑、失误或反转|先找表情成立的那一帧，再试同帧或稍后的声音落点。
MUSIC|音乐|影视配乐|情绪配乐|场景配乐、段落衔接|连接画面与人物情绪|从乐句起点入场，转折对齐乐句变化，推进对白时压低伴奏。
UNKNOWN|待辨识|待辨识|需试听|试听判断|先辨认主要声源和叙事位置，再确定用途|试听开头、中段与结尾，确认声源、是否持续和画面同步点后再选用。
""")
# Each line provides ordered keyword sets. Longer, more specific terms win ties.
SEMANTIC = """
AMBIENCE|室内底噪=room tone,roomtone,底噪,房间底,室内底;森林=森林环境,森林氛围,forest ambience;街市=集市环境,街道环境,街市环境,城市环境,urban ambience,city ambience;室内空间=室内环境,房间环境,室内氛围,房间基调;工地=工地环境;校园=校园环境;海岸=海边环境;自然声景=自然环境,大自然,风景声;场所底声=环境声,环境音,场景环境,环境背景,环境氛围,ambience,ambiance,atmosphere,ambient sound,roomtone
CROWDS|鼓掌=鼓掌,拍手,掌声,applause,clapping;欢呼=欢呼,喝彩,cheering,cheers,yay;人群笑声=观众笑,群众笑,集体笑,群笑,哄堂大笑,crowd laugh,audience laugh;人群嘘声=嘘声,booing;议论与聊天=人群交谈,群杂,人群对话,众人议论,嘈杂人声,walla,murmur,mumble;人群反应=人群,观众,人声嘈杂,人山人海,crowd,crowds,audience,人声鼎沸
VOICES|笑声=笑声,大笑,爆笑,轻笑,傻笑,笑场,奸笑,嘻嘻,呵呵,laugh,laughs,laughter,giggle,chuckle;哭泣=哭泣,抽泣,啜泣,哭声,大哭,呜咽,crying,sobbing,weeping;尖叫与呼喊=尖叫,惊叫,大喊,呼喊,喊叫,scream,screams,shout,yell;对白与喊话=对白,说话,对话,喊话,念白,报幕,说书,朗读,演讲,播报,voiceover,dialog,dialogue,speech,talking,voice,voices,人声;发力与呻吟=呻吟,低吟,喘息,grunt,groan;婴儿=婴儿,baby;歌唱=清唱,吟唱,歌声,singing
HUMAN|心跳=心跳,heartbeat,heart beat;呼吸=呼吸,喘气,喘息,喘鸣,breathing,breath,inhale,exhale;咳嗽=咳嗽,cough,coughing;喷嚏=喷嚏,sneeze;亲吻=亲吻,接吻,kiss;吞咽=吞咽,swallow;打鼾=打鼾,呼噜,snoring;打嗝=打嗝,burp,hiccup;肠胃与人体=人体,生理,放屁,fart;拍击身体=拍脸,拍手臂,body slap
FOOTSTEPS|马蹄=马蹄,hoof,hooves;奔跑脚步=跑步声,奔跑脚步,跑步脚步,跑步声,foot run;高跟鞋步声=高跟鞋,high heel;步伐=脚步,足音,走路声,步行声,赤脚走,踱步,footsteps,footstep,footfalls,footfall,foot steps;落脚=踩踏,踩在,践踏,stomp
CARTOON|弹簧跳音=弹簧音,弹跳音,boing;滑哨=滑哨,slide whistle;卡通短音=卡通,动画音效,cartoon,looney tunes,warner bros,hanna barbera;弹拨=twang,pluck;夸张弹响=pop out,bonk
HUMOR|尴尬冷场=尴尬,冷场,乌鸦飞过,无语;疑问反应=疑问,懵逼,问号,懵圈;笑点=搞笑,滑稽,喜剧音效,搞怪,打脸,尬笑,逗趣音效,综艺,sitcom;抖包袱=反转音效,包袱
DESIGNED|上升铺垫=上升音,上扬音,渐强,riser,rise,build up,build-up,uplifter;低频下坠=下潜,低频下坠,downer,downlifter,bass drop;悬停氛围=氛围音,悬疑氛围,恐怖氛围,诡异氛围,氛围气氛,drone,drones,atmospheric bed;短促重音=短奏,重音,落版,标版,stinger,stingers,sting,ident,logo hit;低频轰鸣=低频轰鸣,隆隆声,轰隆,轰鸣,rumble,braam,boom hit;冲击重音=震撼冲击,冲击音,电影打击,impact hit,cinematic hit,cinematic impact;声纹与纹理=声纹,音色设计,texture,granular,声效设计;反向效果=反向音,倒放,逆向音,reverse,reversed;恐怖点缀=恐怖气氛,诡异,毛骨悚然,eerie,惊吓音,恐怖音效
SWOOSHES|呼啸过场=呼啸,嗖嗖,咻咻,风切,whoosh,whooshes,swoosh,swooshes,woosh,passby whoosh;挥动=挥啸,挥舞,挥动,swish,swishes,whip by;过渡转场=转场,过场,过渡音,transition,sweep,sweeps,过渡
USER INTERFACE|故障噪点=故障音,glitch,glitches,数据故障;点击=点击,按钮,按键反馈,界面选择,menu select,mouse click,ui click;通知提醒=消息提示,提示音,通知音,notification,alert tone;数据传输=数据流,数据传输,界面数据;界面操作=用户界面,界面,ui,界面反馈,hud,user interface
GAME|奖励拾取=拾取,拾音器,奖励,获得物品,领金币,金币音,pickup,powerup,collect item;升级=升级,过关,晋级,level up,victory;失败=失败音,游戏结束,game over;游戏反馈=游戏反馈,游戏音效,网游音效,菜单操作,arcade
SCIFI|飞船=飞船,太空船,spaceship,spacecraft;激光=激光,镭射,laser,blaster;机器人=机器人,robot,robotic;未来装置=科幻,未来科技,赛博,电子科技,sci fi,scifi,science fiction;传送=传送,teleport;能量=能量枪,能量束,能量场,力场,energy beam
MAGIC|法术=法术,施法,魔法,法阵,魔咒,咒语,幻术,spell,casting,magic,enchanted,巫术;能量闪烁=魔法闪烁,能量闪耀,shimmer,sparkle;灵异=鬼魂,幽灵,妖气,神力,幽魂;元素法术=火球,冰魔法,法器,fireball
EXPLOSIONS|爆炸=爆炸,引爆,爆破,explosion,explosions,detonation,explode,bomb blast
DESTRUCTION|结构垮塌=倒塌,坍塌,垮塌,collapse,collapsing,demolition;碎屑=碎屑,残骸,debris,rubble
GUNS|手枪=手枪,左轮,pistol,revolver;步枪=步枪,rifle;自动枪声=冲锋枪,机枪,机关枪,machine gun,submachine,突击步枪;霰弹枪=霰弹枪,散弹枪,shotgun;炮声=炮声,炮击,火炮,大炮,cannon,artillery;影视枪声=枪声,开枪,枪响,射击声,枪械,开火,gunshot,gunshots,gun fire,gunfire,firearms;机构动作=枪机,弹匣,子弹上膛,扳机,reload,dryfire
BULLETS|飞过=子弹飞过,子弹掠过,bullet flyby;跳弹=跳弹,ricochet;弹壳=弹壳,弹夹落地,shell casing;弹着=子弹,弹着,bullet,bullets
WEAPONS|剑与刀=刀剑,拔剑,出鞘,入鞘,剑刃,剑鸣,佩剑,长剑,砍刀,匕首,刀刃,刀锋,冷兵器,sword,sabre,dagger,knife,blade;弓箭=弓箭,弓弦,箭矢,arrow,crossbow;盔甲=盔甲,铠甲,护甲,armor,armour;鞭子=鞭子,长鞭,whip crack;长兵器=长矛,长枪,戟刀,战斧,spear,halberd,axe
FIGHT|跌落=倒地,摔倒,跌倒,身体坠落,bodyfall,body fall;抓握=抓住,抓握,扭打,grapple;身体撞击=拳击,拳打,打斗,格斗,掌掴,踢中,踢打,耳光,肉搏,重拳,punch,punches,body hit,combat,kick;动作接触=攻击音,攻击声,attack sound
GORE|身体质感=血浆,血腥,骨裂,刺入,血肉,gore,viscera,guts,flesh
FOOD & DRINK|烹饪=烹饪,煎炸,煎炒,炒菜,烧菜,切菜,厨房,煮沸,cook,cooking,frying,sizzle,切肉;进食=进食,咀嚼,吃东西,咬碎,chew,chewing,eating;饮用=喝水,饮用,啜饮,sipping;餐具=碗碟,筷子,餐具,杯盏,碗盘,cutlery,tableware;食材=蔬菜,面团,面包,糕点,水果,vegetable,spaghetti,lettuce,pasta
DOORS|敲门=敲门,敲击门,knock on door,door knock;锁与门栓=门锁,锁门,开锁,插销,门闩,door latch,padlock;滑动门=推拉门,滑动门,sliding door;木门=木门,wooden door;金属门=铁门,金属门,metal door;门轴=门轴,门吱呀,door creak;开关门=开门,关门,推门,开关门,撞门,门声,门扇,doors,door,hatch,房门,大门;箱柜门=柜门,橱门,cabinet
CLOCKS|钟表走时=钟表,秒针,滴答,嘀嗒,嘀哒,clock,ticking,clockwork
BELLS|门铃=门铃,doorbell;风铃=风铃,wind chime;寺钟=寺钟,钟楼,钟鸣,church bell;钟铃=铃铛,铃声,铃响,钟响,敲钟,bells,bell,chime
ALARMS|闹钟=闹钟,alarm clock;警笛=警笛,警报器,鸣笛警报,siren,sirens;警报信号=警报,报警,alarm,alarms,buzzer
COMMS|电话与手机=来电,手机,电话,通话,telephone,phone,ringtone,cellphone;无线电=无线电,对讲机,电台,radio,walkie talkie;媒介播放=唱片机,电视机,收音机,磁带机,phonograph,television
OBJECTS|写字与办公=写字,书写,铅笔,钢笔,打印机,办公,打字机,打字,办公用品,stapler,pencil,typewriter,printer;钥匙=钥匙,钥匙串,keys,keyring;硬币=硬币,铜钱,钱币,coins,coin;包袋行李=行李,背包,皮包,包袋,backpack,suitcase;家具桌椅=桌子,椅子,家具,抽屉,沙发,furniture,drawer,chair;包装容器=箱子,箱盒,瓶盖,盒子,货箱,罐子,容器,crate,container,carton;生活物件=日常生活,生活音效,日常动作,家居,家用,日用品,家务;玩用杂件=日常用具,通用物件
PAPER|撕纸=撕纸,撕开纸,paper rip;翻页=翻书,翻页,page turn;纸张=纸张,纸团,信纸,纸袋,paper,papers,parchment
CLOTH|布料与衣物=布料,衣料,布匹,衣服,布条,衣袖,衣物,衣裳,披风,fabric,cloth,clothing,cotton;布料撕裂=撕布,撕衣
LEATHER|皮具摩擦=皮革,皮具,leather
METAL|金属材料=金属,铁片,钢板,铁棍,铁桶,铁条,金属棒,metal,metallic,iron,steel,aluminum
GLASS|玻璃器物=玻璃,琉璃,glass,glassware
CERAMICS|陶瓷器物=陶瓷,瓷器,陶器,瓷碗,陶罐,ceramic,ceramics,pottery,porcelain
PLASTIC|塑料制品=塑料,塑胶,plastic
RUBBER|橡胶=橡胶,rubber
DIRT & SAND|沙土碎粒=沙土,沙粒,泥土,砂石,沙砾,沙子,sand,dirt,gravel
ROCKS|石质材料=石头,岩石,石块,岩块,石板,岩壁,stone,rock,rocks,boulder
WOOD|木质材料=木头,木材,木板,木条,木块,原木,木棍,wood,wooden,timber
CHAINS|链节运动=铁链,链条,锁链,铁索,chain,chains
ICE|冰面冰块=冰块,冰层,冰裂,薄冰,碎冰,ice,icy
SNOW|积雪=雪地,积雪,踩雪,snow,snowfield
WINDOWS|窗户窗扇=窗户,开窗,关窗,窗帘,窗扇,百叶窗,window,windows,blinds
TOOLS|动力工具=电钻,电锯,钻机,切割机,砂轮,chainsaw,drill;手工具=扳手,锤子,螺丝刀,钳子,工具,hammer,tool,tools,wrench
MECHANICAL|齿轮棘轮=齿轮,棘轮,齿条,gear,gears,ratchet;液压=液压,气动,hydraulic,pneumatic;连动机构=连杆,操纵杆,杠杆,滑轮,机构,mechanism,lever,pulley
MACHINES|风机与通风=风扇,通风机,空调,ventilation,ventilator,fan;泵=水泵,抽水机,pump;工厂设备=工业设备,机械设备,设备运转,机械,机器,车床,工厂,machine,machinery,industrial;家电=家电,洗衣机,烘干机,微波炉,冰箱,washer,dryer,appliance;升降梯=电梯,升降机,elevator
MOTORS|马达运转=马达,电动机,伺服,电机,motor,servo
ELECTRICITY|电弧放电=电弧,电火花,火花放电,spark,arcing,zap;电流与嗡鸣=电流,电力,电源,通电,电击,electricity,electrical hum
BEEPS|蜂鸣提示=蜂鸣,哔声,哔哔,电子哔,beep,beeps,bleep
BOATS|船艇=船舶,船只,汽艇,游艇,渔船,轮船,帆船,划船,渡轮,军舰,潜艇,船舱,行船,boat,boats,ship,ships,ferry,submarine,yacht,rowing
TRAINS|地铁=地铁,subway,metro;列车=火车,列车,高铁,铁轨,铁路,蒸汽机车,train,trains,railway,railroad,locomotive
AIRCRAFT|直升机=直升机,直升飞机,helicopter,chopper;喷气飞机=喷气机,喷气式,jet engine;飞机=飞机,航空器,客机,战机,战斗机,螺旋桨,airplane,aircraft,aeroplane;火箭=火箭,rocket
VEHICLES|摩托车=摩托,机车声,motorcycle,motorbike,dirt bike;自行车=自行车,脚踏车,单车,bicycle;赛车=赛车,跑车,法拉利,方程式,racecar,ferrari;卡车=卡车,大货车,货车,厢式车,truck,lorry;巴士=巴士,公交车,公共汽车,bus;马车=马车,horse carriage,wagon;车辆鸣笛=汽车喇叭,车喇叭,车鸣笛,car horn;道路车辆=汽车,轿车,车内,行车,车辆,车流,车轮,车厢,轮胎,发动机,引擎,交通工具,停驶,车门,行驶,车辆经过,赛车,car,cars,vehicle,vehicles,tire,automobile,engine,mustang,traffic
RAIN|雨滴与降雨=雨声,下雨,大雨,小雨,暴雨,雨滴,雨点,骤雨,降雨,细雨,rain,raining,downpour,drizzle
WEATHER|雷电=雷声,打雷,雷鸣,雷雨,闪雷,霹雳,thunder,thunderstorm,lightning;风暴=暴风雨,风暴,storm
WIND|阵风=阵风,狂风,山风,大风,风声,风沙,风吹,寒风,暴风,强风,wind,gust,gusts,breeze
FIRE|篝火与炉火=篝火,炉火,壁炉,营火,campfire,fireplace;点燃=点火,点燃,火柴,ignite,ignition,matchstick;燃烧=燃烧,火焰,着火,焚烧,火苗,火势,火舌,燃着,火堆,fire,burning,flame,flames;火势喷发=喷火,爆燃,火喷
FIREWORKS|烟火鞭炮=礼花,礼炮,烟花,烟火,爆竹,鞭炮,firework,fireworks,firecracker
NATURAL DISASTER|地震=地震,震动灾害,earthquake;火山=火山,岩浆,volcano,lava;山崩雪崩=雪崩,泥石流,山崩,avalanche,landslide
WATER|海浪拍岸=海浪,浪花,浪涛,拍岸,海潮,潮汐,waves,surf,ocean waves;流水=溪流,溪水,水流,河流,江河,流水,河水,stream,river,waterfall,瀑布;滴水=水滴,滴水,滴落,drip,dripping;泼溅=泼水,溅水,水花,落水,splash,splashes;水下=水下,水底,海底,水中,underwater,hydrophone;倒水=倒水,注水,放水,灌水,pouring water;排水=排水,冲水,马桶,下水道,drain,flush;水体=泉水,喷泉,清水,水声,water,water movement
LIQUID & MUD|冒泡=冒泡,气泡,水泡,泡沫,bubble,bubbles,bubbling,gurgle;泥浆=泥浆,沼泥,湿泥,黏液,液体,mud,slime,liquid
AIR|空气喷射=喷气,气流,放气,空气释放,气体,air release,air burst;抽吸=抽吸,吸气泵,suction
ANIMALS|犬类=狗叫,狗吠,犬吠,小狗,猎犬,狗,犬科,dog,dogs,bark,barking,hound;猫类=猫叫,喵,猫科,家猫,小猫,狮子,老虎,豹,cat,cats,meow,lion,tiger;马科=马匹,马叫,嘶马,马嘶,骏马,母马,小马,horse,mare,stallion,pony,neigh;昆虫=昆虫,蝗虫,蝉,蟋蟀,蚊子,苍蝇,蜜蜂,蛐蛐,虫鸣,虫叫,insect,bee,cricket,mosquito,fly buzzing;两栖爬行=青蛙,蛙鸣,蛙叫,鳄鱼,蜥蜴,响尾蛇,frog,toad,lizard,snake,alligator;水生动物=海豹,鲸鱼,海豚,海象,whale,dolphin,seal,walrus;牲畜=山羊,绵羊,牛叫,奶牛,猪叫,猪群,cow,sheep,goat,pig,cattle;野生动物=动物,野兽,狼嚎,狐狸,熊叫,猴子,animal,animals,wolf,bear,monkey
BIRDS|家禽=公鸡,母鸡,鸡叫,打鸣,鸭子,大鹅,rooster,chicken,duck,goose;乌鸦=乌鸦,crow,crows,raven;猛禽=老鹰,鹰啸,鸮,猫头鹰,eagle,owl,hawk;水鸟=海鸥,海鸟,水鸟,鹭鸶,seagull,gull;鸣鸟=鸟鸣,鸟叫,鸟类,小鸟,麻雀,燕子,画眉,百灵,鸣禽,啁啾,鹦鹉,鸟儿,bird,birds,birdsong,chirping,canary,sparrow
CREATURES|龙与巨兽=巨龙,龙吼,龙吟,怪兽,恐龙,dragon,monster,dinosaur,beast;幻想生物=异形,外星生物,妖兽,怪物,丧尸,僵尸,生物吼叫,creature,creatures,zombie,alien creature
WINGS|振翅与扑翼=翅膀,振翅,扑翼,扇翅,wings,wing flap
VEGETATION|枝叶=树叶,树枝,植被,落叶,草叶,灌木,leaves,foliage,twig
SPORTS|篮球=篮球,basketball;足球=足球,soccer,football;网球=网球,tennis;滑雪滑板=滑雪,单板,滑板,ski,snowboard,skateboard;体育项目=体育,运动场,赛事,田径,球场,健身,sports,sport,gym,baseball,golf,棒球
TOYS|玩具=玩具,陀螺,玩偶,toy,toys
MUSICAL|鼓与打击乐=鼓声,鼓点,敲鼓,打击乐,架子鼓,军鼓,锣鼓,木鱼,大鼓,鼓槌,drum,drums,snare,percussion,gong;管弦弹拨=乐器,琴弦,和弦音,琵琶,古筝,竖琴,instrument,instruments
"""
_families("""
WOOD|音效|材质拟音|木材|木制道具、受力细节|表现木制物件的撞击、移动或弯折|把主要受力声贴接触画面，余下的吱嘎或碎裂声随动作收尾。
""")
import json
from collections import deque
from pathlib import Path
_NOTES=json.loads(Path(__file__).with_name('class_notes.json').read_text(encoding='utf-8'))
UCS=_NOTES['ucs']
for _code,_label in {
'OBJFurn':'家具','MUSCSong':'歌曲与乐句','MUSCKeyd':'键盘乐器','MUSCInst':'乐器','MUSCSynth':'合成器','FGHTBf':'身体跌落','CREASrce':'生物拟声源','METLFric':'金属摩擦','GLASFric':'玻璃摩擦','ICEFric':'冰面摩擦','PAPRFric':'纸张摩擦','ROCKFric':'岩石摩擦','RUBRFric':'橡胶摩擦','SNOWFric':'雪面摩擦','WOODFric':'木材摩擦','VEHMech':'车辆机构','VEHJalop':'老旧车辆','TRNClak':'车轮轨道节响','CRWDApls':'鼓掌','CRWDConv':'人群交谈','DSGNMorph':'变形过渡','DSGNRmbl':'低沉轰鸣','BOATRow':'划桨船','GUNAuto':'自动枪械','EXPLReal':'实录类爆炸','WEHWndw':'车窗','PAPRFltr':'纸张飘动','MOVEPres':'在场动静','DSGNDron':'持续氛围','DSGNErie':'诡异气氛','CRWDWalla':'人群杂声'
}.items():
    if _code in UCS:UCS[_code][1]=_label
EXTRACODES="""
BOATS|BOATMotr 动力船;BOATRace 赛艇;BOATFish 渔船;BOATShip 轮船;BOATInt 船内;BOATAir 气垫船;BOATMech 船舶机构;BOATDoor 舱门;BOATHorn 船笛;BOATSail 帆船;BOATStm 蒸汽船;BOATSub 潜艇;BOATWash 船尾水流
FOOTSTEPS|FEETHmn 人类脚步
VEHICLES|VEHSkid 车辆打滑;VEHBus 公交巴士;VEHSirn 警笛;VEHCnst 工程车辆;VEHWndw 车窗;VEHEmrg 应急车辆;VEHTire 轮胎;VEHUtil 工程用车;VEHElec 电动车;VEHSusp 悬挂
VOICES|VOXAlien 外星拟声;VOXEfrt 发力;VOXScrm 尖叫;VOXFutz 处理人声;VOXCheer 欢呼;VOXSing 歌唱
COMMS|COMTelph 电话;COMStatic 通讯静电;COMType 打字设备;COMCam 相机;COMCell 手机;COMAv 视听设备;COMTelm 通讯设备;COMRadio 无线电;COMTran 通讯传输;COMPhono 留声机;COMMic 麦克风;COMTv 电视机;COMMisc 通讯杂项
WEAPONS|WEAPBlnt 钝器
AMBIENCE|AMBSci 科幻环境;AMBUndwtr 水下环境;AMBWar 战争环境;AMBHist 历史环境;AMBDsgn 设计环境;AMBEmrg 应急现场;AMBHosp 医院;AMBAlpn 高山;AMBTndra 苔原;AMBFant 幻想空间;AMBTech 技术空间
MUSICAL|MUSCMisc 音乐元素;MUSCChim 钟铃乐句;MUSCWind 管乐;MUSCPluck 弹拨;MUSCTnprc 有调打击乐;MUSCStngr 短乐句;MUSCPrfm 演奏;MUSCShake 摇奏乐器;MUSCSyuth 合成乐器;MUSCLoop 音乐循环;MUSCExpr 音乐装饰
AIRCRAFT|AEROMil 军用飞机;AEROInt 舱内;AEROMech 飞行器部件;AERODoor 舱门
SPORTS|SPRTField 田野与球场运动;SPRTCourt 球场运动;SPRTIndor 室内运动;SPRTGym 体操与健身;SPRTMisc 运动项目;SPRTTrck 田径
WIND|WINDInt 室内听风
OBJECTS|DRWRWood 木抽屉;DRWRMetl 金属抽屉;DRWRMisc 抽屉;DRWRPlas 塑料抽屉;OBJPack 包装;OBJBook 书本;OBJHsehld 家用物件;OBJCoin 硬币;OBJLug 行李;OBJMed 医疗物件;OBJGym 健身器材;OBJFash 服饰配件;OBJGrdn 园艺物件
TRAINS|TRNSbwy 地铁;TRNTram 有轨电车
CROWDS|CRWDSprt 赛事观众;CRWDWalla 人群杂声;CRWDChld 儿童人群;CRWDCele 庆祝人群;CRWDPanic 惊慌人群;CRWDBatl 战斗人群
BELLS|BELLDoor 门铃;BELLGong 铜锣
MECHANICAL|MECHSwtch 开关;MECHMisc 机械机构;MECHLock 门锁机构;MECHClik 卡嗒;MECHPuly 滑轮;MECHRolr 滚轮;MECHRelay 继电器
SCIFI|LASRGun 激光装置;LASRMisc 激光效果;LASRImpt 激光冲击;LASRBeam 激光束;SCIRetro 复古科幻;ROBTMvmt 机器人移动;ROBTVox 机器人声音;ROBTMisc 机器人
FOLEY|FOLYMisc 综合拟音;ROPEMvmt 绳索移动;ROPECreak 绳索吱嘎;ROPEMisc 绳索;ROPEImpt 绳索敲击
VEGETATION|VEGETree 树木;VEGEGras 草地
ELECTRICITY|ELECMisc 电气效果;ELECZap 电击;ELECArc 电弧;ELECEmf 电磁场
RAIN|RAINConc 水泥地面降雨;RAINMetl 金属表面降雨;RAINGlas 玻璃上降雨;RAINPlas 塑料上降雨;RAINClth 布料上降雨;RAINWood 木面上降雨
GLASS|GLASMisc 玻璃材质
ICE|ICEFmpt 冰层撞击;ICEBrsh 冰屑
HORNS|WHSTMech 机械哨音;HORNAir 气喇叭;HORNMisc 号角;HORNCele 庆典号角;WHSTHmn 人吹哨;WHSTMisc 哨声
DOORS|DOORMech 机械门;DOORGlas 玻璃门;DOORDungn 地牢门;DOORPrisn 牢门;DOORComp 复合材质门;DOORSwng 摆门;DOORPlas 塑料门;DOORRevl 旋转门;DOORTech 技术门;DOORSton 石门
WINGS|WINGCrea 幻想生物振翅
MACHINES|MACHOffc 办公设备;MACHElev 升降机;MACHCnst 施工机械;MACHFan 风扇;MACHMed 医疗设备;MACHGym 健身机械;MACHAmus 游乐设施;MACHHvac 通风空调;MACHOffi 办公设备;MACHMech 机器机构;MACHEscl 自动扶梯
TOYS|RCCopter 遥控飞行器;TOYMisc 玩具
CLOCKS|CLOCKChim 钟表报时;CLOCKMech 钟表机构;CLOCKMisc 钟表
CARTOON|TOONClang 卡通锵响;TOONPop 卡通啵声;TOONTwang 弹拨颤音;TOONVeh 卡通车辆;TOONStrch 卡通拉伸
MOTORS|MOTRComb 内燃马达;MOTRTurb 涡轮;MOTRAntq 老式马达
USER INTERFACE|CMPTKey 电脑键盘;CMPTMisc 电脑;CMPTDriv 磁盘驱动器
ALARMS|ALRMElec 电子警报;ALRMBell 警铃;ALRMSirn 警笛
BEEPS|BEEPMed 医疗提示;BEEPTimer 计时提示;BEEPAppl 家电提示;BEEPVeh 车载提示;BEEPLofi 低保真提示
GAME|GAMEMisc 游戏元素;GAMEArcd 街机;GAMECas 娱乐场;GAMEVideo 电子游戏;GAMEBoard 桌游
HUMAN|HMNCough 咳嗽;HMNBrth 呼吸;HMNBurp 打嗝;HMNSpit 吐口水;HMNKiss 亲吻;HMNSniff 吸鼻;HMNSkin 皮肤接触;HMNSneez 喷嚏;HMNBlow 吹气;HMNSnor 打鼾;FARTReal 身体排气;FARTDsgn 风格化排气声
FOOD & DRINK|FOODPour 倾倒;FOODDrnk 饮用
TOOLS|TOOLPneu 气动工具
EQUIPMENT|EQUIPTact 随身装备;EQUIPSprt 运动装备;EQUIPRec 休闲装备;EQUIPBridle 马具
PLASTIC|PLASHndl 塑料操作;PLASCrsh 塑料碎屑
MOVEMENT|MOVECrwd 人群移动;MOVEHmn 人体移动;MOVEActv 活动
AIR|AIRMisc 空气与喷流
WOOD|WOODTonl 木质共鸣;WOODHndl 木料操作
SNOW|SNOWImpt 雪地撞击;SNOWMisc 积雪;SNOWMvmt 雪层移动;SNOWCrsh 雪块碎裂
NATURAL DISASTER|NATDAval 雪崩;NATDQuak 地震;NATDTorn 龙卷风;NATDThyp 台风;NATDMisc 自然灾变
RUBBER|RUBRImpt 橡胶碰撞;RUBRHndl 橡胶操作;RUBRCrsh 橡胶碎裂
DESIGNED|DSGNEthr 空灵氛围
CLOTH|CLOTHHndl 衣料操作
WINDOWS|WNDWHdwr 窗部件;WNDWPlas 塑料窗
CREATURES|CREABlob 软体生物;CREASmall 小型生物
METAL|METLHndl 金属操作
CERAMICS|CERMFric 陶瓷摩擦;CERMHndl 陶瓷操作;CERMImpt 陶瓷碰撞;CERMMvmt 陶瓷移动;CERMBrk 陶瓷打碎
FIGHT|FGHTMisc 动作接触
GORE|GOREOoze 渗流
CHAINS|CHAINHndl 链条操作;CHAINBrk 链条断裂
DIRT & SAND|DIRTDust 尘土
"""
for _line in EXTRACODES.strip().splitlines():
    _fam,_vals=_line.split('|')
    for _chunk in _vals.split(';'):
        _code,_label=_chunk.split(' ',1); UCS[_code]=[_fam,_label]
UCS.update({'CHEMAcid':['LIQUID & MUD','酸液'],'CHEMReac':['LIQUID & MUD','化学反应'],'BOATElec':['BOATS','电动船'],'TOYEIec':['TOYS','电动玩具'],'THUN':['WEATHER','雷声']})
UCS={k.lower(): (group,sub) for k,(group,sub) in UCS.items() if group in FAMILIES}
CH=re.compile(r'[\u3400-\u9fff]')
_CODE=re.compile(r'(?<![a-zA-Z])([A-Za-z]{2,14})(?![A-Za-z])')
def _ucs(text):
    for m in _CODE.finditer(text):
        raw=m[1]; k=raw.lower()
        # These English words are also legitimate bare UCS codes. Require actual code casing.
        if k in UCS and (raw==raw.upper() or any(c.isupper() for c in raw[1:])):
            return (*UCS[k],raw)

# Readable labels with cross-language synonyms. Long phrases override a shorter
# overlapping word. English terms are bounded so "car" never matches "scar".
class Matcher:
    def __init__(self, pairs):
        self.go=[{}]; self.fail=[0];self.outputs=[[]]
        for word,val in pairs:
            word=word.lower()
            if not word:continue
            node=0
            for c in word:
                nxt=self.go[node].get(c)
                if nxt is None:
                    nxt=len(self.go); self.go[node][c]=nxt;self.go.append({});self.fail.append(0);self.outputs.append([])
                node=nxt
            self.outputs[node].append((word,val))
        q=deque(self.go[0].values())
        while q:
            i=q.popleft()
            for c,nxt in self.go[i].items():
                q.append(nxt)
                f=self.fail[i]
                while f and c not in self.go[f]:f=self.fail[f]
                self.fail[nxt]=self.go[f].get(c,0)
                self.outputs[nxt].extend(self.outputs[self.fail[nxt]])
    def matches(self,text):
        state=0;result=[];last=0;go=self.go;fail=self.fail;outputs=self.outputs
        for i,c in enumerate(text):
            while state and c not in go[state]:state=fail[state]
            state=go[state].get(c,0)
            for word, val in outputs[state]:
                pos=i-len(word)+1
                if ('a'<=word[0]<='z' and pos and 'a'<=text[pos-1]<='z') or ('a'<=word[-1]<='z' and i+1<len(text) and 'a'<=text[i+1]<='z'):continue
                result.append((pos,word,val))
        return result

def _pairs(s):
    for line in s.strip().splitlines():
        key,sets=line.split('|',1)
        for item in sets.split(';'):
            label,words=item.split('=',1)
            for word in words.split(','):yield word,(key,label)
SEMM=Matcher(_pairs(SEMANTIC))
SEM_MORE="""
MUSICAL|吉他=吉他,guitar;钢琴=钢琴,piano;贝斯=贝斯,贝司,贝丝,bassline,snthbass,synthbass;笛箫=笛子,长笛,竹笛,洞箫,flute;大型合奏=管弦乐洗涤,管弦乐,orchestral wash;音阶琶音=音阶,play scale,arpeggio;钟磬与金石=三角铁,编钟,编磬;铜钹=铙钹,镲片,低驾钹,镲,钹,cymbal;鼓点=手鼓,底鼓,桶鼓,低音鼓,小堂鼓,板鼓,定音鼓,手碟,打击节奏,鼓组,drumloop,percloop;管乐=萨克司,萨克斯,大号,长号,小号,单簧管,双簧管,saxophone,trumpet,trombone;电子琴与合成=合成器,电子琴,电子音符,synthesizer,synthpad,synth;管风琴=风琴,organ;弦乐=弦乐,小提琴,大提琴,violin,strings;节拍器=节拍器,metronome,metronomes;乐器键盘=琴键,钢琴键,键盘乐器
FOLEY|人物动作=人类抓取,抓取艺术,人物动作,动作拟音,人体动作,foley;衣饰动作=手套,服装,gloves,clothes
HUMAN|骨骼=骨折,bone break,bones break;鼾声=鼾声,鼾;擤鼻=擤鼻,吸鼻涕
ANIMALS|昆虫=黄蜂,蜜蜂,知了,蜜蜂,蝈蝈,苍蝇,蝴蝶,蛾子,甲虫,蟑螂,蝗虫,蚂蚁,蜘蛛,wasp,beetle,grasshopper;鹿科=长颈鹿,麋鹿,驯鹿,鹿群,giraffe,deer,elk;哺乳动物=驴,野猪,刺猬,山猫,犀牛,大象,黑熊,河马,斑马,猩猩,狒狒,美洲狮,水獭,豚鼠,蝙蝠,boar,elephant,rhinoceros,hippopotamus,gorilla,baboon,otter,raccoon,zebra;啮齿类=老鼠,松鼠,耗子,仓鼠,mouse squeak,squirrel,rodent;犬类=犬吠,群狗,狗群,豺狼,胡狼,coyote,fox;家畜=羊群,猪群,牛群,牲畜,牛犊,小羊,骡子,donkey,lamb,calf;两栖爬行=蟾蜍,龟,蝾螈,rattlesnake,crocodile,gecko
BIRDS|鸣禽=金丝雀,鹦鹉,孔雀,喜鹊,啄木鸟,知更鸟,鸽子,鸽群,鹌鹑,火鸡,鹈鹕,鸬鹚,鹳,隼,文鸟,乱鸣,鸟群,woodpecker,parrot,peacock,pigeon,turkey
GAME|街机弹球=弹球,pinball;游戏菜单=游戏菜单,menu select;牌局=洗牌,poker
CREATURES|奇幻生物=巨魔,触手,巨蚁,小精灵,神兽,魔兽,妖怪,兽人,骷髅怪,troll,trolls,orc,goblin,ghoul
SPORTS|冰球=冰球,冰棍球,曲棍球,hockey;台球=台球,桌球,撞球,billiards,billiard;乒乓球=乒乓球,乓乓球,ping pong;桌上足球=桌上足球,foosball;其他球类=保龄球,羽毛球,排球,bowling,volleyball,badminton
VEHICLES|轿车=automobiles,firebird,mustang,corvette,viper,acceleration skid;车辆事故=撞车,车祸,car crash;车辆鸣笛=车铃,car honk
SCIFI|太空声景=太空宇宙,太空舱,宇宙空间,深邃空间,深邃低频;科幻能量=能量爆裂,未来武器,future weapons,电磁脉冲;光效=光效音,光速,光束音效,闪白音效
DESIGNED|电子故障=信号干扰,模拟故障,合成器故障,混合故障,信号故障,噪音毛刺;冲击重音=冲击撞击,预告片击打,碰撞音效,定版音,冲击波;悬停氛围=环绕嗡鸣,黑暗铺垫,低鸣,恐怖类音效,紧张惊悚,惊悚号角,铺垫音,嗡鸣声,atmospheres,cinematic drone;声纹与纹理=声音设计,纹理,噪音脉冲,pulses;顿停=骤停,骤停静音,刹停音;慢动作=慢动作音效,慢动作眩晕,慢镜头;光效标点=闪白,光效音,光速类;片头短音=片头音效,定版,字幕音效
USER INTERFACE|菜单选择=菜单,menu;界面确认=按钮音效,钮扣音效,界面反馈
AMBIENCE|图书馆声景=咖啡厅图书馆,图书馆（空旷,library ambience;林间声景=森林录音,丛林自然,tropical forests,forest ambience;场所底声=底噪声景,野外环境
FIGHT|动作接触=打架,拳脚,功夫战斗,武功特效,肉搏战
MAGIC|法术=玄幻元素,武功音效,天龙武功,魔术音效
COMMS|相机快门=快门,相机,摄影机,camera shutter;话筒=麦克风,microphone
GUNS|影视枪声=枪支,枪炮,gun handling
ICE|冰面=结冰,冰碎,破冰,冰上
OBJECTS|家用物品=居家生活,居家用品
"""
GENERIC="""
DESIGNED|冲击与强调=打击,击打,冲击,撞击,击中,碰撞,impact,hit,smash,smashes;合成纹理=电子音效,电子效果,环绕音,音波设计,故障;恐怖标点=惊悚,黑暗恐怖,恐怖瞬间;悬念铺垫=铺垫,神秘;开场标点=片头,开场,标识音,结束音
SWOOSHES|掠过=飞过,掠过,穿梭
DOORS|门与门体=门声,门 knocks,doors opening
AMBIENCE|林间环境=森林,丛林,自然场景
FIGHT|影视动作=功夫,战斗,格斗声
FOLEY|拟音=拟音,拟声,佛利
MUSICAL|器乐音色=电子乐,乐器,摇滚音效,键盘,低环,drums loop;节奏循环=打击节奏声,节奏声,超酷循环音效;单音采样=电子音符,单音音效
VEHICLES|道路交通=交通,喇叭
USER INTERFACE|按钮反馈候选=钮扣
CROWDS|群体反应=群众,群声
BIRDS|鸟类=鸟
MAGIC|幻想音效=魔术,法术
SCIFI|科幻声纹=科幻,太空,未来科技
GUNS|影视枪声=武器开枪,枪炮音效
HORNS|号角=号角
"""
SEM2=Matcher(_pairs(SEM_MORE))
GENM=Matcher(_pairs(GENERIC))

FACETS="""
动作|接近=接近,靠近,驶近,approach,approaching;远离=远离,离开,驶离,away,recede;经过=经过,掠过,驶过,飞过,pass by,flyby,driveby,passing;启动=启动,发动,起动,start,startup;停止=停止,停下,熄火,stop,shutdown;怠速=怠速,空转,idle,idles,idling;加速=加速,提速,accelerate,acceleration,rev,revs;刹车=刹车,制动,brake,brakes;倒车=倒车,reverse gear;打开=打开,开启,open,opening;闭合=关闭,关上,合上,close door,closing,shut;旋转=旋转,转动,spin,rotating,rotation;落下=掉落,坠落,落地,drop,dropping,falling;弹跳=弹跳,回弹,bounce,bouncing;撞击=碰撞,撞击,敲击,击中,敲打,打击,impact,hit,knock,clunk;摩擦=摩擦,刮擦,磨擦,蹭擦,scrape,friction,rub;断裂=断裂,折断,撕裂,破碎,碎裂,裂开,break,crack,shatter,rip;摇晃=摇晃,抖动,颤动,shake,rattle;拖动=拖动,拖拽,drag;抓取=抓取,抓住,拿起,grab;呼吸=吸气,呼气,吸入,inhale,exhale;咆哮=咆哮,低吼,嘶吼,growl,roar,snarl;轻叫=啁啾,呜咽,chirp,whimper;鸣叫=鸣叫,嘶鸣,啼鸣,howl,call,neigh;脚跟=后跟,脚跟,heel;脚尖=脚尖,鞋尖,tiptoe;奔跑=奔跑,跑步,run,running;行走=走路,行走,行人,walk,walking;装载=装填,装载,loading;鸣笛=警笛,鸣笛,喇叭,siren,honk;音阶下行=音阶 向下,scale down;音阶上行=音阶 向上,scale up;关机=关机,power down,shutdown;单次=单发,单下,单次,single,oneshot,one shot;连续多次=多次,多下,连发,多发,multiple,burst fire;释放=释放,放出,release;锁定=锁定,锁上,locking;尖叫=尖叫,尖啸,screech,scream;抽吸=抽吸,suck,suction;颤响=颤响,振动,vibration,vibrations;点燃=点燃,点火,ignite;燃烧=燃烧,burning;拍打=拍打,flap,flapping
视点|近处=近距离,近处,近景,近录,特写,close up,close perspective,close mic;远处=远距离,远处,远景,远方,distant,distance,far away;室内=室内,屋内,indoor,indoors;室外=室外,户外,露天,outdoor,outdoors;内部=内部,车内,船内,舱内,interior,internal,int;外部=外部,外景,exterior,external,ext;前排=前排,front;后排=后排,rear;机载=车载,机载,onboard;水下=水下,水底,underwater;近距离=close range,close shot
形态|循环=循环,loop,looping;连续=连续,持续,恒定,continuous,constant,steady;短促=短版,短促,短暂,short;长音=长版,长音,长时间,long;渐强=渐强,渐起,crescendo;渐弱=渐弱,fade out,decrescendo;尾响=尾音,尾响,余响,余音,混响,tail,reverb,reverberant,ringout;干声=干声,无混响,dry;低频=低频,低沉,bass,sub bass,low frequency;高频=高频,高音,高亢,high pitch,high frequency;尖锐=尖锐,刺耳,sharp,piercing,shrill;沉闷=沉闷,闷响,dull,muffled;柔和=柔和,柔软,轻柔,soft,gentle;强烈=强烈,猛烈,用力,剧烈,heavy,hard,loud;轻微=轻微,轻声,微弱,subtle,lightly,quiet;快速=快速,高速,急速,fast,rapid;慢速=慢速,缓慢,slow;反向=反向,倒放,reverse,reversed;立体声标记=立体声,stereo;单声道标记=单声道,mono;环绕标记=环绕,surround;前奏=前奏,intro;无主唱=无声乐,无人声,纯音乐,instrumental,no vocals
材质|金属=金属,铁制,铁片,铁块,铁棒,铁链,铁桶,铁棍,钢材,钢板,钢制,钢铁,钢管,metal,steel,iron;木质=木头,木质,木板,木块,木地板,wood,wooden;玻璃=玻璃,glass;皮革=皮革,皮鞋,leather;布料=布料,布匹,布面,cloth,fabric;石质=石头,石块,石板,岩石,stone,rock;砂砾=砂砾,碎石,砾石,沙地,sand,gravel;土地=泥土,泥地,dirt,mud;草地=草地,草坪,grass;雪地=雪地,积雪,snow;水泥=水泥,混凝土,concrete;塑料=塑料,plastic;陶瓷=陶瓷,瓷器,ceramic;水面=水面,水坑,puddle;橡胶=橡胶,rubber;纸面=纸张,纸板,paper,cardboard;地毯=地毯,carpet;沥青=沥青,asphalt
场景|森林=森林,林间,树林,forest,woods;山野=山谷,山间,荒野,valley;街道=街道,街头,马路,街区,street;市集=集市,菜市场,市集,市场,market;住宅=住宅,居家,卧室,公寓,bedroom,apartment;医院=医院,急诊,hospital;办公室=办公室,办公区,office;校园=校园,学校,school;厨房=厨房,kitchen;餐厅=餐厅,餐馆,restaurant;剧场=剧场,剧院,theater,theatre;演唱会=音乐厅,演唱会,concert;海边=海边,海岸,海滩,beach,seaside,coast;码头=码头,港口,pier,dock,harbor;工厂=工厂,车间,factory;车站=车站,站台,railway station;机场=机场,airport;体育场=体育场,球赛,球场,stadium;夜间=夜间,夜晚,深夜,夜景,night;晨间=清晨,晨间,dawn;宫廷=宫廷,皇宫,朝堂;古装=古风,古代,武侠,仙侠,古装;民国=民国;水下=水下,海底,underwater;地下=地牢,地下室,洞穴,cavern,cave;公园=公园,park;办公室内=录音室,摄影棚,studio;公共空间=商场,超市,商店,mall;喜剧反应=尴尬,懵圈,搞笑,冷场;战争场景=战争,战场,军用,world war,battlefield;冰雪=冰川,冰层,雪原,glacier;外太空=外太空,太空,宇宙,spacecraft;乡村=农场,乡村,村庄,farm,village
乐器|钢琴=钢琴,piano;弦乐=弦乐,小提琴,大提琴,violin,cello,strings;吉他=吉他,guitar;铜管=铜管,brass;打击乐=打击乐,鼓点,percussion,drums;合唱=合唱,choir,choral;合成器=合成器,synth,synthesizer;古筝=古筝,guzheng;琵琶=琵琶,pipa;笛箫=竹笛,笛子,洞箫,flute;二胡=二胡,erhu;管弦乐=管弦,交响,orchestra,orchestral;人声=人声版,vocal version,女声演唱,男声演唱
"""
FACEM=Matcher(_pairs(FACETS))
# Label, search aliases, scene suggestion, dramatic function, editing approach.
_MOODS="""
悬疑探查|悬疑,悬念,侦探,迷雾,疑云,神秘,阴谋,mystery,suspense,mysterious|线索揭露、潜行|让观众在信息揭示前保持注意。|先在角色发现异常前轻入，关键线索出现时给画面留出空隙。
惊悚恐怖|惊悚,恐怖,惊吓,阴森,诡异,寒意,鬼魅,horror,terror,eerie,haunted|惊悚、未知威胁|累积不安，延迟对威胁的确认。|持续段置于空镜或走位下，先试听突出的强音再与揭示点对位。
紧张对峙|紧张,危险,压迫,焦虑,危机,急促,不安,tense,tension,threat|对峙、限时行动|维持压力并暗示事情仍在发展。|从较疏的乐句起铺，压力升高时推进到更密的段落。
动作推进|战斗,打斗,追逐,动作,action,chase,battle,搏斗|追逐、动作蒙太奇|串联连续动作和攻守节奏。|先定动作段落的高潮，再向前回推乐句，落点服务主动作。
史诗壮阔|史诗,震撼,宏大,宏伟,恢弘,磅礴,大气,壮阔,辉煌,epic,majestic,heroic|大场面、英雄登场|衬托规模和角色的决定性时刻。|把最饱满的一段留给全景或揭示，独白下使用更疏的部分。
浪漫亲密|浪漫,爱情,恋爱,甜蜜,甜美,心动,情愫,柔情,romance,romantic,love|相遇、关系靠近|突出两个人关系发生细微变化的瞬间。|让音乐在对视或停顿后进入，避开表白等关键台词的字头。
悲伤离别|悲伤,悲情,悲剧,悲凉,哀伤,悲痛,心酸,伤感,难过,虐心,挽歌,离别,sad,sorrow,tragic,elegy|离别、失去|延长失落和告别后的情绪。|等表演先成立，让第一句旋律进入停顿，收尾可延至下一镜。
温情抒情|温情,温暖,温馨,温柔,抒情,治愈,感动,亲情,家庭,warm,tender,heartfelt|家庭、和解|为安慰、和解或亲密交流提供柔和背景。|让旋律避开关键信息句，在动作或无词反应处抬起。
喜剧俏皮|喜剧,滑稽,幽默,逗趣,搞笑,俏皮,调皮,喜感,诙谐,comedy,comedic,funny,quirky,playful|喜剧误会、轻松反应|提示幽默语气或拱起一个包袱。|把乐句的停顿与人物反应对齐，包袱出现时可短时抽空配乐。
轻快愉悦|轻松,轻快,欢快,轻盈,愉快,活泼,清新,小清新,欢乐,happy,upbeat,cheerful|日常、轻松蒙太奇|给日常切片和转场提供轻快的前进感。|用主拍衔接动作，连续剪切时每个乐句保留一个视觉重点。
平静舒缓|安静,舒缓,平静,安宁,宁静,惬意,舒心,慵懒,放松,calm,peaceful,relax,serene|静景、生活观察|给缓慢的动作和停顿留出空间。|从纹理疏朗的乐句低声起铺，让环境声保留在前景。
节奏动感|动感,快节奏,嘻哈,劲爆,快剪,卡点,电子舞曲,节奏感,节奏,groove,energetic,hip hop,dance|快剪、运动展示|建立剪辑脉冲，连接跨空间的动作。|先标出重拍和乐句转折，将主要动作或景别变化放在这些位置。
旅途探索|旅程,旅行,探险,冒险,远行,探索,travel,journey,adventure|旅行、探索蒙太奇|推动空间转换，维持旅程的方向感。|让第一个地标落在乐句开头，目的地揭示放在乐句完成处。
沉思回忆|反省,反思,沉思,回忆,怀旧,思念,追忆,惆怅,reflective,nostalgic,memories|回忆、内心独白|给角色回想和主观视点一个连续的情绪层。|用尾音连接现实和回忆，保留主观对白中的呼吸停顿。
阴郁低沉|黑暗,低鸣,阴郁,沉重,压抑,dark,brooding|内心冲突、阴影场景|压低场景的情绪亮度并延续疑虑。|在镜头切换时维持底层，避开与低沉对白争夺同一频段。
奇幻想象|幻想,奇幻,仙境,梦幻,神话,fantasy,dreamy,magical|梦境、奇幻世界|帮助观众进入与现实不同的空间。|先听音色转折，把新世界首次出现的画面对齐乐句变化。
时尚都市|时尚,摩登,优雅,citywalk,fashion,lounge|都市街景、时装展示|让城市和人物出场带有统一的节奏和姿态。|用步伐或物件细节对齐节拍，场景转换时保留一段连贯乐句。
童趣日常|童趣,童真,儿童,童年,童话,childlike,kids|儿童、家庭日常|陪衬好奇、游戏和轻快的动作。|让短句回应动作，不要在每个小动作都放同样重的音乐标点。
鼓舞昂扬|励志,希望,昂扬,胜利,凯旋,激情,奋进,激昂,uplifting,hopeful,triumph|突破、胜利时刻|把人物做出决定到达成目标的过程连起来。|先保留表演的决定瞬间，再让音乐走向峰值。
"""
MOODS={}
_mood_words=[]
for _line in _MOODS.strip().splitlines():
    _m,_aliases,_sc,_use,_method=_line.split('|');MOODS[_m]=(_sc.split('、'),_use,_method)
    _mood_words.extend((w,_m) for w in _aliases.split(','))
MOODM=Matcher(_mood_words)
STYLES=Matcher(_pairs("""
曲风|古典=古典,classical,baroque;爵士=爵士,jazz;摇滚=摇滚,rock music,rock band;民谣乡村=民谣,乡村,country,folk;嘻哈=嘻哈,hiphop,hip hop,rap;电子=电音,电子音乐,电子舞曲,electronic,edm;国风民乐=古风,中国风,民乐,古言,江湖,古装,中国古典;管弦史诗=管弦乐,交响,orchestral;节庆=年味,新年,圣诞,婚礼,christmas,wedding;极简=极简,minimal,minimalist;戏曲=戏曲,京剧,越剧,昆曲;歌剧=歌剧,opera;布鲁斯=布鲁斯,蓝调,blues;雷鬼=雷鬼,reggae;拉丁=拉丁,latin,bossa nova;流行=流行乐,pop music
"""))
_SECTION=re.compile(r'^0[1-8] ')
_CONTAINER_WORDS=re.compile(r'分类音效库|音效 Ideas UCS|音效大全分类素材|音频 FX音效|Sound Ideas 字母系列|轰响 One 综合全套|轰响图书馆影视109套|常用散件音效|常用音效合集|常用音效素材库|特酷音效系列|精选音效|电影电视音效全集|电影音效包 YQ|零散音乐音效福利|主播必备音效资料包|素材合集|RITY音效包',re.I)
_MUSICDIR=re.compile(r'背景音乐|[Bb][Gg][Mm]|配乐|纯音乐|片头音乐|古风(?:悬疑|恐怖|幽默|打斗|紧张)$|中国风 0[1-3]|中频背景音乐|搞笑音乐|原声|影视音乐|片头曲|插曲|片尾曲|歌曲|摇滚音乐|史诗民乐|电子音乐风民乐')
_EFFECTDIR=re.compile(r'音效|拟音|音频特效|特效音|群杂|古风场景|玄幻元素|恐怖氛围加油包|古风氛围加油包|黑暗恐怖（电影预告片）|乐器采样|打击乐|效果片段|施工套件|effects|sfx',re.I)
_HINT=re.compile(r'(?<![A-Za-z])(?:[0-9]{2,3}\s*bpm|bpm\s*[0-9]{2,3})(?![0-9])',re.I)
def _norm(s):
    s=re.sub(r'([a-z])([A-Z])',r'\1 \2',s)
    return re.sub(r'[_/\-,，。：;；:()【】（）]+',' ',s).lower()

def _rule(hits):
    if not hits:return None
    # Earlier source words and specific names dominate late descriptive materials.
    scores={};items={}
    for pos,key,(fam,sub) in hits:
        if fam not in items:items[fam]=[]
        items[fam].append((pos,key,sub))
        ch=2 if CH.search(key) else 1
        length=min(len(key)*ch,13)
        score=13+length-min(pos,100)/9
        if fam in {'METAL','WOOD','GLASS','PLASTIC','CLOTH','LEATHER','ROCKS','DIRT & SAND','ICE','SNOW'}:score-=7
        if fam in {'FOOTSTEPS','CARTOON','CROWDS'}:score+=3
        if key in {'环境音','环境声','自然环境','ambient sound','ambience','ambiance'}:score+=5
        if key in {'foley','拟音','声音设计','服装','手套'}:score-=10
        if key in {'音效','人声','日常动作','日常生活','机械','动物','voice','animal'}:score-=4
        scores[fam]=max(scores.get(fam,-999),score)
    fam=max(scores,key=lambda f:scores[f]+min(max(len({v[2] for v in items[f]})-1,0),2)*1.2)
    best=min(items[fam], key=lambda x:(x[0],-len(x[1])))
    return fam,best[2],best[1]
def _bag(hits):
    out={}
    for _,_,(axis,label) in hits:
        vals=out.setdefault(axis,[])
        if label not in vals:vals.append(label)
    return out

def _unique(items,lim=None):
    x=list(dict.fromkeys(v for v in items if v))
    return x[:lim] if lim else x
def _music_ctx(section, segs):
    if section.startswith(('01 ','02 ')):return True
    # Inspect nearest explicit source heading first. Broad "影视配乐" contains many effects.
    for s in reversed(segs):
        if s.startswith('0') and _SECTION.match(s):continue
        if re.search('婚礼音乐|软音乐|钢琴曲|婚礼歌曲|高品质音乐素材|配乐合集第|场景背景乐',s):return True
        if re.search('铺垫[：:]低鸣|乐器采样|单音采样|打击节奏',s):return False
        if '背景音乐特效1200种' in s or '零散音乐音效福利' in s:continue
        if _MUSICDIR.search(s) and not re.search('(?:配乐|歌曲).*音效(?:素材)?包|音效与配乐|音乐音效',s):return True
        if _EFFECTDIR.search(s):return False
    return False

@lru_cache(maxsize=16000)
def _folder(parent):
    parts=parent.split('/')
    section=next((x for x in parts if _SECTION.match(x)),'')
    segs=parts[parts.index(section)+1:] if section else parts[-5:]
    context=[s for s in segs if not _CONTAINER_WORDS.search(s)]
    music=_music_ctx(section,segs)
    forcode=next((co for s in reversed(segs) if (co:=_ucs(s))),None) if '轰响 One 综合全套' in parent else None
    processed=[_norm(s) for s in reversed(context)]
    rules=[]
    for raw,txt in zip(reversed(context),processed):
        sem=_rule(SEMM.matches(txt)+SEM2.matches(txt)) or _rule(GENM.matches(txt))
        if sem:rules.append((sem,raw))
    mood=next((m[2] for txt in processed if (h:=MOODM.matches(txt)) for m in [min(h,key=lambda x:(x[0],-len(x[1])))]),None)
    facets=_bag(FACEM.matches(' '.join(processed[:2])))
    styles=_unique(v[2][1] for t in processed[:3] for v in STYLES.matches(t))
    if '04 古风' in section and '民国' not in '/'.join(segs) and not any(w in parent for w in ('现代','末日','抗战','近代')):
        if '古装' not in facets.get('场景',[]):facets.setdefault('场景',[]).append('古装')
    return section,music,forcode,rules,mood,facets,styles

def _music_main(section,parent):
    parent=parent.replace('04 古风与民国配乐','')
    if section.startswith('01 '):return '日常与 Vlog'
    if '预告片' in parent:return '预告片音乐'
    if '民国' in parent:return '年代剧音乐'
    if '古风' in parent or '古言' in parent or '中国风' in parent:return '古装与国风'
    if '言情' in parent:return '现代言情'
    if '恐怖' in parent:return '悬疑惊悚音乐'
    if '片头' in parent:return '片头音乐'
    return '影视配乐'
def _name(stem,fam,detail,number=None):
    if number:return number+' · '+stem
    bracket=re.search(r'【([^】]{2,200})】',stem)
    if bracket and CH.search(bracket[1]) and len(bracket[1])>=5 and (bracket.start()<25 or re.match(r'[A-Z]{2}',stem)) and fam!='MUSIC':
        return bracket[1].strip(' -_')
    if CH.search(stem):return stem
    if fam!='UNKNOWN' and detail and detail not in ('具体内容待试听','用途待试听'):
        return detail+' · '+stem
    return stem
def _numbered(parent,stem):
    if not stem.isdecimal() or '会声会影' not in parent:return None
    return _NOTES['numbered'].get(parent.rsplit('/',1)[-1],{}).get(str(int(stem)))
def _clip(s,n):
    return s if len(s)<=n else s[:n-1]+'…'
_CUTS={
 '接近':'将逐渐清楚的一段放在入画前，最近点对齐主体靠近镜头的时刻。',
 '经过':'以声源离镜头最近的一刻为锚点，进、出画两侧分别保留来去的声势。',
 '远离':'从离开画框处逐渐收低直达声，尾段接回现场底声。',
 '启动':'将首次机械响应贴启动动作，让速度稳定后再进入运行底层。',
 '停止':'将动力衰减贴关闭动作，等惯性消退后再让房间底声占据前景。',
 '加速':'把速度变化最清楚的部分放在动作变快处，避免拉长匀速段。',
 '怠速':'取转速稳定的一段作底，相邻镜头换接时保持发动节律连续。',
 '闭合':'把闭合卡住或落座的最后一下贴到物体停止帧。',
 '打开':'先贴松开卡位的一下，再按开启行程保留运动声。',
 '刹车':'让制动声随减速过程发展，停止帧前后留出摩擦衰减。',
 '摇晃':'每次方向反转对齐一次可听的重音，停止后保留最后一次回摆。',
 '旋转':'使声音的起伏跟随画面转速，选一个完整旋转周期作为接点。',
 '落下':'最重的落点贴第一次触地，轻响跟随回弹和滚动。',
 '弹跳':'首下贴着地或撞墙，后续弹跳按画面逐次缩短间隔。',
 '摩擦':'让声响持续时间对应接触行程，在手或物件离开时停止。',
 '断裂':'第一道清楚裂响贴受力断点，散落余声留在它之后。',
 '撞击':'对准物体第一次接触的画面帧，再决定是否保留反弹和共振。',
 '抽吸':'吸附声贴接触，脱离时留出释放声，分清两个动作。',
 '释放':'起音贴外形、阀门或状态改变的第一帧，让尾部自然泄去。',
 '锁定':'将卡住的短响对齐位置锁定的画面，让静止阶段回到空间底声。',
 '抓取':'从指尖接触的瞬间入声，到受力稳定后结束。',
 '拖动':'贴住物体开始移动的瞬间，拖行声长度跟随路程。',
}

_POLICIES={
 '马蹄':('表现马的步态和地面反馈','把蹄声逐个贴蹄部着地帧，按步态核对节奏，远景减少高频细节。'),
 '马匹步态':('表现马的步态和地面反馈','按可见蹄部触地时刻和步态剪切，远景减少细部瞬态。'),
 '警笛':('提示附近的应急车辆或画外险情','将首次警讯放在人物察觉前；声源固定时维持方位，移动时才跟随镜头调整声像。'),
 '地铁站内底声':('维持地下站厅的反射和机械底噪','取稳定的站内声铺过对白剪口，进站列车或广播作为独立事件单独加入。'),
 '器械操作拟音':('给画面的道具操作配上机械质感','根据手部动作定位接触和机构归位声，保留操作之间的间距。'),
 '电影号角':('用带音高的强音标记预告片揭示点','将主音起点对齐片名或全景揭示，先试听音高再与配乐叠加。'),
 '调性低鸣':('给一段戏维持持续的音高与压力','核对文件名标注的调性是否与配乐相容，再用交叉淡化衔接长音。'),
 '调性上升':('以逐渐上扬的设计乐句连接情节转折','让上升段末端贴到画面转折，若与配乐叠加则试听音高关系。'),
 '脚步':('穿行、接近或离开的脚步拟音','把承重瞬间贴脚底落地帧，左右脚交替换样，先定步距再调音量。'),
 '室内底噪':('维持同房间不同镜头的底声连续','取无突出事件的稳定区间，检查循环接缝，用短交叉淡化填补对白剪口。'),
 '雨':('维持雨景跨镜头的空间连续性','寻找一段雨势均匀的主体，进室内时交叉淡化到更闷、更远的听感。'),
 '上升':('为下一个揭示点倒计时蓄势','倒推最明确的峰值至切点前，转折后接另一轨余响或留白。'),
 '渐强':('为下一个揭示点倒计时蓄势','倒推最明确的峰值至切点前，转折后接另一轨余响或留白。'),
 '鼓掌':('补足观众对刚刚发生的事件作出的反应','把第一轮掌声放在触发事件之后，根据画面人群规模选持续长度，再淡出到场馆底声。'),
 '人群交谈':('铺设可辨距离的人群交流底景','把语义最清楚的一句避开主对白，按景别增减高频与空间反射。'),
 '敲门':('让画外来人或门外请求被人物听见','首下敲击清楚落在人物反应之前，保留敲击间距和室内尾响。'),
 '持续氛围':('把多个镜头维系在同一种主观气氛里','选择没有明显突发声的持续部分，在对白下减弱与人声重叠的中频。'),
 '单发':('给动作画面提供单次清晰落点','选单个瞬态贴画面事件，尾部回响随景别保留。'),
 '循环':('支撑一段连续的画面动作','先找可反复衔接的区段，戴耳机检查接点并用短交叉淡化处理。')
}
def _source_specific(parent, txt, original, rule):
    """Narrow ambiguous event words using explicit scene, source and pack labels."""
    if '城市环境音（BOOM）' in parent:
        return None
    if 'Melodic 上升音' in parent or re.search(r'/[^/]*(?:Risers?|上升音效|渐强音效)[^/]*/', parent,re.I):
        return 'DESIGNED','调性上升过渡','原目录 · 上升过渡乐句'
    if '低鸣' in parent and '电影配乐' in parent:
        return 'DESIGNED','调性低鸣铺底','原目录 · 铺垫／低鸣'
    if ('动物音效' in parent or '猫' in txt or '狗' in txt or '马' in txt) and rule and rule[0] in ('VOICES','HUMAN'):
        animal=next((v for _,_,v in SEMM.matches(txt)+SEM2.matches(txt) if v[0] in ('ANIMALS','BIRDS')),None)
        if animal:return (*animal,'动物名称与发声动作 · '+animal[1])
    if re.search(r'web[ _-]*stream',original,re.I):
        return 'SCIFI','风格化发射设计','文件名复合词 · Web Stream；具体声源待试听'
    if '海-交通-舰艇船舶' in parent and (not rule or rule[0]=='VEHICLES'):
        return 'BOATS','船行水声' if '水' in parent.rsplit('/',1)[-1] else '船舶活动','目录 · 海上交通／舰艇船舶'
    if ('Tropical Forests' in parent or 'Tropical Forests' in original) and 'QP' in original:
        return 'AMBIENCE','热带森林声景','森林实录专辑和录音编号'
    if ('station' in txt or '车站' in txt or '站台' in txt) and re.search('metro|subway|地铁|站台',txt) and re.search('ambience|hum|atmos|room|环境|底噪|机器嗡鸣',txt):
        return 'AMBIENCE','地铁站内底声','地点、空间与环境声标记'
    if re.search('【?(?:枪支|枪械|武器)操作|gun handling|weapon handling',txt):
        return 'GUNS','器械操作拟音','文件名 · 机构操作'
    if rule and rule[0] in ('ANIMALS','BIRDS') and re.search('振翅|翅膀煽动|wing flap',txt):
        return 'WINGS','鸟翼扑动','文件名 · 振翅动作'
    if '口播配乐' in parent and txt.strip() in ('叮','叮咚'):
        return 'BEEPS','短提示音','文件名 · 叮声'
    return None

def classify(relpath: str, meta: dict) -> dict:
    """Derive descriptive metadata. Suggestions are conditional and editable by the user."""
    parent,_,fname=relpath.replace('\\','/').rpartition('/')
    stem,_,ext=fname.rpartition('.')
    if not stem:stem=fname
    stem=unicodedata.normalize('NFC',stem)
    base=parent.rsplit('/',1)[-1]
    section,music,folder_code,dir_rules,dmood,dfac,dstyles=_folder(parent)
    number=_numbered(parent,stem)
    urban=re.search(r'3DS01\s+(\d{4})',stem,re.I) if ('城市环境音（BOOM）' in parent or 'Boom Library Urban USA 3D Stereo Edition' in parent) else None
    urbantext=_NOTES['urban'].get(urban[1],'') if urban else ''
    embedded=''
    if meta:
        meta={**(meta.get('tags') or {}),**meta} if isinstance(meta.get('tags'),dict) else meta
        embedded=next((meta[k].strip() for k in ('description','track_title','title','comment') if isinstance(meta.get(k),str) and meta[k].strip() and meta[k].strip().casefold()!=stem.casefold()),'')[:240]
        if re.search('http[s]?://|www[.]|copyright|all rights reserved|^track[ _-]*[0-9]+$|^曲目[ _-]*[0-9]+$',embedded,re.I):embedded=''
    source=number or stem
    txt=_norm(source)
    fc=_ucs(stem)
    hits=SEMM.matches(txt)+SEM2.matches(txt)
    rule=_rule(hits)
    if not rule and embedded:rule=_rule(SEMM.matches(_norm(embedded))+SEM2.matches(_norm(embedded)))
    if not rule:
        fallback=_rule(GENM.matches(txt))
        if fallback and (not dir_rules or dir_rules[0][0][0] in (fallback[0],"DESIGNED","FOLEY")):
            rule=fallback;hits=GENM.matches(txt)
    fac=_bag(FACEM.matches(txt))
    mood_hits=MOODM.matches(txt)
    moods=_unique(m[2] for m in sorted(mood_hits,key=lambda x:(x[0],-len(x[1]))))
    styles=_unique([*(v[2][1] for v in STYLES.matches(txt)),*dstyles])
    for absent,label in (('没有合唱','合唱'),('无合唱','合唱'),('no choir','合唱'),('没有钢琴','钢琴'),('no piano','钢琴'),('without piano','钢琴'),('无钢琴','钢琴'),('piano removed','钢琴'),('无鼓','打击乐'),('no drums','打击乐')):
        if absent in txt:
            fac['乐器']=[v for v in fac.get('乐器',[]) if v!=label]
            dfac={**dfac,'乐器':[v for v in dfac.get('乐器',[]) if v!=label]}
            fac.setdefault('形态',[]).append('无'+label)
    showmood=moods[0] if moods else dmood
    is_music=music or ext.lower() in ('mid','midi') or bool(re.search(r'(?:^|[^a-z])(bgm|ost|soundtrack)(?:[^a-z]|$)|背景音乐|配乐曲|片尾曲|插曲|片头曲',txt))
    if is_music and not music and ext.lower() not in ('mid','midi') and (fc or (rule and 'bgm' not in txt and '背景音乐' not in txt)):
        is_music=False
    if is_music and '口播配乐' in parent and rule and '配乐' not in txt and 'bgm' not in txt:is_music=False
    if music and section.startswith('01 ') and '/效果片段' in parent and rule:is_music=False
    family='UNKNOWN'; sub='具体内容待试听';evidence='文件名和目录未提供足够的声源线索';conf='低';specific=False
    special=_source_specific(parent,txt,source,rule)
    if number:
        family,sub=(rule[:2] if rule else ({'动物':'ANIMALS','家居':'OBJECTS','滑稽':'HUMOR','工具':'TOOLS','卡通':'CARTOON','办公':'OBJECTS','交通':'VEHICLES'}[next(k for k in ('动物','家居','滑稽','工具','卡通','办公','交通') if k+'类音效' in base)],number))
        sub=number
        evidence='原附《会声会影音效.xls》按目录、工作表和编号匹配';conf='高';specific=True
    elif urbantext:
        family='AMBIENCE';sub='城市声景';evidence='随库城市环境 Metadata 表 · 3DS01 '+urban[1]+' · '+urbantext;conf='高';specific=True
    elif '《触耳群杂》' in parent:
        family='CROWDS';sub='场景群杂';evidence='群杂明细附表所在子库；文件名标出场景与角色';conf='高';specific=True
    elif special and (not (fc or folder_code) or special[1]=='地铁站内底声'):
        family,sub,evidence=special
        conf='低' if ('待试听' in evidence or (not rule and not fc and not urban and not CH.search(stem))) else '中'
        specific=conf!='低'
    elif fc or folder_code:
        family,sub,code=fc or folder_code
        evidence=('文件名' if fc else '原素材目录')+'类码 '+code+' · '+FAMILIES[family][2]+' / '+sub
        conf='高' if fc else '中';specific=bool(fc)
    elif is_music:
        family='MUSIC';sub=showmood or (styles[0] if styles else _music_main(section,parent))
        evidence=('文件名情绪词 · '+(mood_hits[0][1] if mood_hits else '')) if moods else ('目录情绪分类 · '+dmood if dmood else ('MIDI 文件类型' if ext.lower() in ('mid','midi') else '音乐目录 · '+_clip(base,45)))
        conf='高' if moods and bool(re.match(r'【',stem)) else ('中' if moods or dmood or styles else '低');specific=bool(moods)
    elif rule:
        family,sub,word=rule;evidence=('文件名' if hits else '嵌入元数据')+'关键词 · '+word;conf='中';specific=True
    elif dir_rules:
        (family,sub,word),source_dir=dir_rules[0];evidence='仅据原目录 · '+_clip(source_dir,55)+'；具体声音待试听';conf='低'
    elif section.startswith('05 '):
        family='HUMOR';sub='综艺／卡通候选';evidence='仅据综艺与卡通分库，具体内容待试听'
    elif '快剪音效' in parent or '转场音效' in base:
        family='SWOOSHES';sub='转场候选';evidence='仅据转场素材目录，具体内容待试听'
    if sub in {'其他','其它','杂项','通用'}:
        sub=next((d for _,_,(f,d) in hits if f==family),FAMILIES[family][2]+'综合')
    kind,category,famname,default_scenes,usage,guide=FAMILIES[family]
    actions=fac.get('动作',[]); mats=fac.get('材质',[]); views=fac.get('视点',[]); forms=fac.get('形态',[])
    scenes=_unique([*fac.get('场景',[]),*dfac.get('场景',[])])
    tags=[]
    if family=='MUSIC':
        category=_music_main(section,parent)
        if showmood:
            moodsc,usage,guide=MOODS[showmood];scenes=_unique([*scenes,*moodsc])
        else:
            usage='可作为'+category+'候选，先听乐句密度与情绪走向。'
            if ext.lower() in ('mid','midi'):guide='先选择音源渲染 MIDI，再试听编配和重拍，把乐句转折对到剪辑点。'
        tags=[*moods,*([dmood] if dmood else []),*styles,*fac.get('乐器',[]),*dfac.get('乐器',[]),*forms]
        timing=_HINT.search(txt)
        if timing:tags.append('标注 '+timing.group().upper())
        if ext.lower() in ('mid','midi'):tags.append('MIDI 演奏数据')
        subcategory=showmood or (styles[0] if styles else '情绪待试听')
        detail=' · '.join(_unique([*fac.get('乐器',[]),*styles,*forms],3)) or (showmood if showmood else '编配待试听')
    else:
        subcategory=famname
        descriptor=[sub,*actions[:2],*mats[:1],*views[:1]]
        detail=' · '.join(_unique(descriptor,4))
        tags=[sub,*actions,*mats,*views,*forms,*fac.get('乐器',[])]
        if (fc or folder_code) and (fc or folder_code)[2]=='FEETHors':
            sub='马蹄步态';detail=' · '.join(_unique([sub,*actions[:2],*mats[:1]],4));tags.insert(0,sub)
        if '电影号角' in txt:
            sub='电影号角';detail='电影号角';tags.insert(0,sub);category='电影声音设计';subcategory='设计元素'
        if fc or folder_code:tags.append((fc or folder_code)[2])
        if family!='UNKNOWN':
            rule_method=next(((use,method) for cue,(use,method) in _POLICIES.items() if cue in sub),None)
            if rule_method:usage,guide=rule_method
            elif family in ('VEHICLES','AIRCRAFT','BOATS','MOTORS','MACHINES','MECHANICAL','OBJECTS','METAL','WOOD','DOORS','WINDOWS','PLASTIC','GLASS','RUBBER','CLOTH','LEATHER','PAPER','ICE','DIRT & SAND','ROCKS','CERAMICS','CHAINS','EQUIPMENT','TOOLS'):
                precise=next((_CUTS[a] for a in actions if a in _CUTS),None)
                if precise:guide=precise
            if '远处' in views and family in ('VEHICLES','BOATS','AIRCRAFT','TRAINS','CROWDS','ANIMALS','VOICES','EXPLOSIONS','GUNS'):guide+=' 远景可降低直达声比例，让空间尾声保留距离感。'
            if family=='CROWDS' and '前排' in views:guide+=' 前排素材优先作靠近观众席的声层。'
            if family=='CROWDS' and '后排' in views:guide+=' 后排素材可放在较远的观众声层。'
            scenelead=scenes[0] if scenes else None
            if specific:
                specifics=_unique([a for a in [*actions[:2],*views[:1],*mats[:1]] if a not in sub],3)
                usage=(('用于'+scenelead+'镜头，' if scenelead else '')+usage.rstrip('。')+'。')
                if specifics:usage+='可按「'+'、'.join(specifics)+'」筛选匹配镜头。'
            elif conf=='低':
                usage='依目录可先作「'+sub+'」候选，试听确认声源与动作后使用。'
    if '循环' in forms and family not in ('MUSIC','UNKNOWN') and '循环' not in guide:guide+=' 若需循环，先检查首尾衔接。'
    elif '尾响' in forms and '尾' not in guide:guide+=' 切镜时保留可用的尾响。'
    if '《触耳群杂》' in parent:guide+=' 使用前请对照同目录群杂明细表中的用途和署名条件。'
    if ('percloop' in txt or 'drumloop' in txt or ('第10' in parent and ('d+b' in txt or 'hphop' in txt))) and family=='MUSICAL':
        nominal=re.search(r'(?:d\+b|hphop)\s+(\d{2,3})\b',txt)
        if nominal:tags.append('文件名速度 '+nominal[1]+' BPM')
        if 'loop' in txt:
            tags.append('节奏循环');guide='先对齐第一个完整拍，按文件名提示试配工程速度，试听尾拍与下一小节接点。'
    if family=='UNKNOWN':
        tags=['待辨识'];scenes=['试听判断']
    elif not specific and conf=='低':
        tags.append('待试听细分')
    scenes=_unique([*scenes,*default_scenes],5)
    title=_name(stem,family,sub,number)
    if kind=='音乐' and not CH.search(stem) and not showmood and not styles:title=stem
    return {'kind':kind,'category':category,'subcategory':subcategory,'detail':detail,'title':title,
            'tags':_unique(tags,20),'scenes':scenes,'use':usage.rstrip('。')+'。','method':guide.rstrip('。')+'。',
            'evidence':evidence,'confidence':conf}

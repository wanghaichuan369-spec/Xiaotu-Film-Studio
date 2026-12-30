from sound_names import NAMES
def candidate_fields(code):
    names=list(NAMES);pos=names.index(code)
    if pos<=names.index('babble'):
        return '人声','人声与群杂','人声候选',['人物反应','对白衔接'],'可尝试用作画外人物或群体的反应。','先分清人声是否有明确语义，保留呼吸空间，并给主对白让位。'
    if pos<=names.index('elk_bugle'):
        return '音效','动物与生物','动物声音候选',['自然观察','画外动静'],'可尝试在环境中提示画外生物或补充动物动作。','先确认物种与情绪，再将明确的一声放到角色听见它的前一刻。'
    if pos<=names.index('disc_scratching'):
        return '音乐' if code=='music' else '音效','音乐性素材','音乐性片段候选',['段落衔接','节奏剪辑'],'可试听寻找配乐短句、转场节奏或字幕标点。','先分辨它是完整乐段还是单个音色，再听重拍和余音，用乐句边界试剪。'
    if pos<=names.index('fire_crackle'):
        return '环境声','自然与天气','自然声候选',['空间建立','户外建立'],'可试作自然环境底声或画外的天气提示。','听中段是否持续、近景是否有突出事件，选择稳定区间并淡入淡出。'
    if pos<=names.index('engine_accelerating_revving'):
        return '音效','交通运输','交通与机械候选',['空间建立','移动镜头'],'可试听用于交代交通环境、接近或远离的运动。','先确认声源与运动方向，再将最清楚的声音变化与画面最近点对位。'
    return '音效','生活与道具','动作声音候选',['动作细节','画外动静'],'可试听选取动作落点，或用作画外道具细节。','确认具体物件和动作后，以起音贴接触画面，试听尾部决定切出位置。'

"""Editorial cues based on measured levels; no source is inferred from loudness."""
def shape(meta):
    levels=meta.get('waveform') or []
    sec=meta.get('wave_seconds') or 0
    duration=meta.get('duration') or 0
    if len(levels)<3 or not sec:return None
    mx=max(levels)
    scope='全段' if meta.get('wave_mode')=='full' else '片头'
    where=f'{scope}{sec:.2f}秒'
    if mx==0:return ('所测段极弱','低电平片段','试听核查',f'{where}的峰值概览接近零。','先检查中后段是否有声，再决定可用范围。')
    peak=levels.index(mx)*sec/len(levels)
    width=sec/len(levels)
    above=[v>mx*.3 for v in levels]
    density=sum(above)/len(levels)
    # A peak's timestamp is only resolved to one envelope bin.
    cue=f'{where}的最高峰落在约{peak:.2f}–{min(sec,peak+width):.2f}秒。'
    if duration<=1.5 and density<.55:
        return ('短促落点候选','短促峰值','动作细节',cue,'在这个区间内找最清楚的起音，试听与接触帧或字幕落点是否吻合，保留需要的尾音。')
    if past:=next((i for i,v in enumerate(above) if v),None):
        if past*width>=.32 and density>.22:
            return ('带前导的起音','前段由弱转强','段落入场',f'{where}在约{past*width:.2f}秒首次超过本段峰值的30%。','从此处前一点开始试听，比较保留前导与从起音切入的效果。')
    if density>=.78:
        return ('持续段候选','所测段电平持续','对白间隙',f'{where}有{round(density*100)}%的采样窗超过该段峰值的30%。','先试听是否有突出的语音或动作，再试铺在相邻镜头下，逐个检查剪接处。')
    if sum(v and (i==0 or not above[i-1]) for i,v in enumerate(above))>=3:
        return ('多落点候选','所测段峰值多次起伏','节奏剪辑',cue,'逐个听辨起落，挑一个与动作节奏相合的落点；不同峰之间的间隔可用于比对剪点。')
    if duration<=5:
        return ('短句与动作候选','短段能量变化','镜头标点',cue,'从这个区间前一小段试听，比较落点前后的响度与尾声，再确定画面同步点。')
    return ('长段节选候选','所测段能量变化','段落衔接',cue,'用片头确定第一处可用起音，再试听中段和结尾，单独标记适合进场和退场的位置。')

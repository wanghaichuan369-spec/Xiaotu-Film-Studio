"""Read a selected MIDI file to compute its duration."""
import struct

def read_vlq(data, p, end):
    result = 0
    for _ in range(4):
        if p >= end: raise ValueError('MIDI variable number extends beyond track')
        b = data[p]; p += 1
        result = (result << 7) | (b & 127)
        if b < 128: return result, p
    raise ValueError('invalid MIDI VLQ')

def midi(path):
    data=path.read_bytes()
    if data[:4] != b'MThd' or len(data)<14: return None
    hsize,kind,ntracks,division=struct.unpack_from('>IHHH',data,4)
    if not division or ntracks<1 or hsize<6: raise ValueError('invalid MIDI header')
    p=8+hsize; parsed=[]
    for index in range(ntracks):
        if data[p:p+4]!=b'MTrk': raise ValueError('missing MIDI track')
        end=p+8+struct.unpack_from('>I',data,p+4)[0];p+=8
        if end>len(data): raise ValueError('truncated MIDI track')
        tick=0; running=0;tempos=[]
        while p<end:
            dt,p=read_vlq(data,p,end);tick+=dt
            b=data[p]
            if b&128: p+=1
            else:
                if running==0: raise ValueError('invalid running status')
                b=running
            if b==255:
                t=data[p];p+=1;length,p=read_vlq(data,p,end)
                if t==81 and length==3:tempos.append((tick,int.from_bytes(data[p:p+3],'big')))
                p+=length
                if t==47: p=end;break
            elif b in (240,247):
                length,p=read_vlq(data,p,end);p+=length;running=0
            elif b<240:
                running=b;p+=1 if b>>4 in (12,13) else 2
            else:raise ValueError('unsupported MIDI event')
        if p!=end:raise ValueError('MIDI event crosses track end')
        parsed.append((tick,tempos))
    def duration(ticks, changes):
        if division&0x8000:
            fps=256-(division>>8)
            if fps==29:fps=30000/1001
            return ticks/(fps*(division&255))
        total=0;prev=0;tempo=500000
        for tick,new in sorted(changes,key=lambda x:x[0]):
            if tick>ticks:break
            total+=(tick-prev)*tempo;prev=tick;tempo=new
        return (total+(ticks-prev)*tempo)/(1e6*division)
    if kind==2: seconds=max(duration(t,changes) for t,changes in parsed)
    else:seconds=duration(max(t for t,_ in parsed),[change for _,changes in parsed for change in changes])
    return dict(status='midi',codec='MIDI',format='midi',duration=round(seconds,4),midi_tracks=ntracks,has_video=False,wave_mode='sequence')


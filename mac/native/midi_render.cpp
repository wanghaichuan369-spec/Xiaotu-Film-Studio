#include <AudioToolbox/AudioToolbox.h>
#include <CoreFoundation/CoreFoundation.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <vector>

struct Event { long long sample; unsigned char status, first, second; };
static const int rate = 32000;
static const int blockSize = 512;

static void check(OSStatus err, const char *op) {
    if (err) throw std::runtime_error(std::string(op) + ": " + std::to_string(err));
}

class Sequence {
public:
    MusicSequence seq = nullptr;
    std::vector<Event> events;
    long long length = 0;

    ~Sequence() { if (seq) DisposeMusicSequence(seq); }
    long long toFrame(MusicTimeStamp beat) {
        Float64 seconds = 0;
        check(MusicSequenceGetSecondsForBeats(seq, beat, &seconds), "tempo map");
        if (!std::isfinite(seconds) || seconds < 0 || seconds > 43200)
            throw std::runtime_error("sequence outside supported time range");
        return std::llround(rate * seconds);
    }
    void read(const char *filename) {
        check(NewMusicSequence(&seq), "music sequence");
        std::ifstream input(filename, std::ios::binary | std::ios::ate);
        const auto size=input.tellg();
        if(size<14||size>64*1024*1024)throw std::runtime_error("invalid MIDI size");
        input.seekg(0);std::vector<UInt8> bytes(static_cast<size_t>(size));
        if(!input.read(reinterpret_cast<char*>(bytes.data()),size))throw std::runtime_error("read MIDI");
        size_t start=0,end=bytes.size();
        if(!memcmp(bytes.data(),"RIFF",4)&&!memcmp(bytes.data()+8,"RMID",4)){
            size_t p=12;bool found=false;
            while(p+8<=end){
                uint32_t len=0;memcpy(&len,bytes.data()+p+4,4);
                if(len>end-(p+8))break;
                if(!memcmp(bytes.data()+p,"data",4)){start=p+8;end=start+len;found=true;break;}
                p+=8+len+(len&1u);
            }
            if(!found)throw std::runtime_error("missing RIFF MIDI data");
        }
        auto buffer=CFDataCreateWithBytesNoCopy(nullptr,bytes.data()+start,end-start,kCFAllocatorNull);
        const OSStatus load=MusicSequenceFileLoadData(seq,buffer,kMusicSequenceFile_MIDIType,0);
        CFRelease(buffer);
        check(load, "open MIDI");
        UInt32 count = 0;
        check(MusicSequenceGetTrackCount(seq, &count), "track count");
        for (UInt32 i = 0; i < count; ++i) {
            MusicTrack track = nullptr;
            check(MusicSequenceGetIndTrack(seq, i, &track), "MIDI track");
            MusicTimeStamp beats = 0; UInt32 sz = sizeof(beats);
            if (!MusicTrackGetProperty(track, kSequenceTrackProperty_TrackLength, &beats, &sz))
                length = std::max(length, toFrame(beats));
            MusicEventIterator it = nullptr;
            check(NewMusicEventIterator(track, &it), "track iterator");
            Boolean next = false;
            while (!MusicEventIteratorHasCurrentEvent(it, &next) && next) {
                MusicEventType type;
                const void* data = nullptr;
                UInt32 size = 0;
                check(MusicEventIteratorGetEventInfo(it, &beats, &type, &data, &size), "MIDI event");
                if (type == kMusicEventType_MIDINoteMessage && size >= sizeof(MIDINoteMessage)) {
                    auto& note = *static_cast<const MIDINoteMessage*>(data);
                    events.push_back({toFrame(beats), (UInt8)(0x90 | note.channel), note.note, note.velocity});
                    events.push_back({toFrame(beats + note.duration), (UInt8)(0x80 | note.channel), note.note, note.releaseVelocity});
                } else if (type == kMusicEventType_MIDIChannelMessage && size >= sizeof(MIDIChannelMessage)) {
                    auto& msg = *static_cast<const MIDIChannelMessage*>(data);
                    events.push_back({toFrame(beats), msg.status, msg.data1, msg.data2});
                }
                if (events.size() > 1500000) throw std::runtime_error("MIDI event limit");
                check(MusicEventIteratorNextEvent(it), "next MIDI event");
            }
            DisposeMusicEventIterator(it);
        }
        std::stable_sort(events.begin(), events.end(), [](auto& a, auto& b) { return a.sample < b.sample; });
        if (events.empty()) throw std::runtime_error("no playable channel events");
        length = std::max(length, events.back().sample) + rate / 2;
        if (length * 4 > 0xfffffff0u) throw std::runtime_error("render exceeds WAV size limit");
    }
};

struct AudioUnitOwner {
    AudioUnit au = nullptr;
    ~AudioUnitOwner() { if (au) { AudioUnitUninitialize(au); AudioComponentInstanceDispose(au); } }
};
static void le16(FILE *out, uint16_t n) {
    unsigned char bytes[] = {(unsigned char)n,(unsigned char)(n>>8)};
    if (fwrite(bytes,1,2,out)!=2) throw std::runtime_error("WAV write error");
}
static void le32(FILE *out, uint32_t n) {
    le16(out,n);le16(out,n>>16);
}
static void render(const Sequence& seq,FILE* out) {
    AudioComponentDescription desc = {kAudioUnitType_MusicDevice, kAudioUnitSubType_DLSSynth, kAudioUnitManufacturer_Apple, 0, 0};
    auto component = AudioComponentFindNext(nullptr,&desc);
    if(!component) throw std::runtime_error("system General MIDI synth unavailable");
    AudioUnitOwner synth;
    check(AudioComponentInstanceNew(component,&synth.au),"open system synthesizer");
    AudioStreamBasicDescription fmt {};
    fmt.mSampleRate = rate;fmt.mFormatID = kAudioFormatLinearPCM;
    fmt.mFormatFlags = kAudioFormatFlagsNativeFloatPacked | kAudioFormatFlagIsNonInterleaved;
    fmt.mBytesPerPacket = fmt.mBytesPerFrame = 4;fmt.mFramesPerPacket=1;fmt.mBitsPerChannel=32;fmt.mChannelsPerFrame=2;
    check(AudioUnitSetProperty(synth.au,kAudioUnitProperty_StreamFormat,kAudioUnitScope_Output,0,&fmt,sizeof(fmt)),"sampler output format");
    check(AudioUnitInitialize(synth.au),"initialize system synth");
    const uint32_t bytes=(uint32_t)seq.length*4;
    fputs("RIFF",out);le32(out,36u+bytes);fputs("WAVEfmt ",out);le32(out,16);le16(out,1);le16(out,2);
    le32(out,rate);le32(out,rate*4);le16(out,4);le16(out,16);fputs("data",out);le32(out,bytes);
    struct {UInt32 n;AudioBuffer b[2];} buffers {};
    std::array<float,blockSize> left {}, right {};
    std::array<int16_t,blockSize*2> packed {};
    buffers.n=2;size_t event=0;
    for(long long i=0;i<seq.length;i+=blockSize) {
        UInt32 n=(UInt32)std::min<long long>(blockSize,seq.length-i);
        while(event<seq.events.size() && seq.events[event].sample<i+n){
            const auto& e=seq.events[event++];
            check(MusicDeviceMIDIEvent(synth.au,e.status,e.first,e.second,(UInt32)std::max(0LL,e.sample-i)),"synthesize event");
        }
        buffers.b[0]={1,(UInt32)(n*sizeof(float)),left.data()};buffers.b[1]={1,(UInt32)(n*sizeof(float)),right.data()};
        AudioTimeStamp time {};time.mSampleTime=i;time.mFlags=kAudioTimeStampSampleTimeValid;
        AudioUnitRenderActionFlags flags=0;
        check(AudioUnitRender(synth.au,&flags,&time,0,n,(AudioBufferList*)&buffers),"render audio");
        for(size_t j=0;j<n;j++){
            packed[2*j]=(int16_t)std::round(std::clamp(left[j],-1.f,1.f)*32767);
            packed[2*j+1]=(int16_t)std::round(std::clamp(right[j],-1.f,1.f)*32767);
        }
        if(fwrite(packed.data(),sizeof(int16_t)*2,n,out)!=n) throw std::runtime_error("write PCM");
    }
}

int main(int argc,char**argv){
    if(argc!=3){std::cerr<<"usage: midi-render INPUT.mid OUTPUT.wav\n";return 2;}
    FILE *out=nullptr;bool opened=false;
    try {
        Sequence seq;
        if(!strcmp(argv[1],"--info")){seq.read(argv[2]);std::cout<<std::setprecision(9)<<(seq.length-rate/2)/(double)rate<<"\n";return 0;}
        seq.read(argv[1]);
        out=fopen(argv[2],"wbx");if(!out)throw std::runtime_error("cannot create new output file");opened=true;
        render(seq,out);
        if(fclose(out)){out=nullptr;throw std::runtime_error("finish WAV");}out=nullptr;
        return 0;
    } catch(const std::exception& e){std::cerr<<e.what()<<"\n"; if(out)fclose(out);if(opened)remove(argv[2]);return 1;}
}

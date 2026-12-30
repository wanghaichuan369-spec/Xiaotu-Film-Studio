/* Offline SMF/RMID preview for the film sound catalogue. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define TSF_IMPLEMENTATION
#include "tsf.h"
#define TML_IMPLEMENTATION
#include "tml.h"

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
typedef wchar_t PathChar;
#define LIT(x) L##x
#define OPEN _wfopen
#define UNLINK _wremove
#define CMP wcscmp
#else
typedef char PathChar;
#define LIT(x) x
#define OPEN fopen
#define UNLINK remove
#define CMP strcmp
#endif

static int read_all(const PathChar *name, size_t limit, unsigned char **bytes, size_t *length) {
    FILE *f = OPEN(name, LIT("rb"));
    if (!f) return 0;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return 0; }
    long n = ftell(f);
    if (n < 1 || (unsigned long)n > limit || fseek(f, 0, SEEK_SET) != 0) { fclose(f); return 0; }
    *bytes = malloc(n);
    if (!*bytes || fread(*bytes,1,n,f) != (size_t)n) {free(*bytes); *bytes = NULL; fclose(f);return 0;}
    fclose(f);
    *length = (size_t)n;
    return 1;
}

static uint32_t read32(const unsigned char *p) {
    return p[0] | (uint32_t)p[1]<<8 | (uint32_t)p[2]<<16 | (uint32_t)p[3]<<24;
}

static tml_message *parse_sequence(unsigned char *p, size_t n) {
    if (n < 14) return NULL;
    if (!memcmp(p,"RIFF",4) && !memcmp(p+8,"RMID",4)) {
        size_t end=n, index=12;
        while(index+8<=end) {
            uint32_t size=read32(p+index+4);
            if(size>end-index-8) return NULL;
            if(!memcmp(p+index,"data",4)){p+=index+8;n=size;break;}
            index+=8+size+(size&1u);
        }
    }
    if(n<14 || memcmp(p,"MThd",4) || (!p[10] && !p[11]) || (!p[12] && !p[13])) return NULL;
    return tml_load_memory(p,(int)n);
}

static tsf *load_bank(void) {
#ifdef _WIN32
    wchar_t file[32768];
    DWORD n=GetModuleFileNameW(NULL,file,32768);
    if(!n || n>=32768) return NULL;
    wchar_t *slash=wcsrchr(file,L'\\');
    if (!slash || (slash-file)+1+wcslen(L"GeneralUser-GS.sf2")>=32768) return NULL;
    wcscpy(slash+1,L"GeneralUser-GS.sf2");
#else
    const char *file=getenv("MIDI_PREVIEW_FONT");
    if(!file) file="GeneralUser-GS.sf2";
#endif
    unsigned char *bytes=NULL; size_t size=0;
    if(!read_all(file,128*1024*1024,&bytes,&size)) return NULL;
    tsf *font=tsf_load_memory(bytes,(int)size);
    free(bytes);
    return font;
}

static void put16(unsigned char *p,uint16_t value) {p[0]=value&255;p[1]=(value>>8)&255;}
static void put32(unsigned char *p,uint32_t value) {put16(p,value&65535);put16(p+2,value>>16);}

static int wave_header(FILE *out, uint32_t frames, int rate) {
    unsigned char header[44]={0};
    memcpy(header,"RIFF",4);put32(header+4,frames*4+36);memcpy(header+8,"WAVEfmt ",8);
    put32(header+16,16);put16(header+20,1);put16(header+22,2);put32(header+24,rate);
    put32(header+28,rate*4);put16(header+32,4);put16(header+34,16);
    memcpy(header+36,"data",4);put32(header+40,frames*4);
    return fwrite(header,1,44,out)==44;
}

static void dispatch(tsf *font,const tml_message *m) {
    switch(m->type) {
        case TML_PROGRAM_CHANGE:tsf_channel_set_presetnumber(font,m->channel,m->program,m->channel==9);break;
        case TML_NOTE_ON:
            if(m->velocity) tsf_channel_note_on(font,m->channel,m->key,m->velocity/127.0f);
            else tsf_channel_note_off(font,m->channel,m->key);
            break;
        case TML_NOTE_OFF:tsf_channel_note_off(font,m->channel,m->key);break;
        case TML_PITCH_BEND:tsf_channel_set_pitchwheel(font,m->channel,m->pitch_bend);break;
        case TML_CONTROL_CHANGE:tsf_channel_midi_control(font,m->channel,m->control,m->control_value);break;
    }
}

static int render(FILE *out, tml_message *m, uint64_t total_ms, tsf *font) {
    const int rate=32000, max_block=1024;
    uint64_t frames=(total_ms+550)*rate/1000;
    if(frames>0x3ffffff0 || !wave_header(out,(uint32_t)frames,rate))return 0;
    tsf_set_output(font,TSF_STEREO_INTERLEAVED,rate,-5.0f);
    tsf_set_max_voices(font,256);
    for(int ch=0;ch<16;ch++) tsf_channel_set_presetnumber(font,ch,0,ch==9);
    short samples[2048]; uint64_t frame=0; int released=0;
    while(frame<frames){
        while(m && ((uint64_t)m->time)*rate/1000<=frame){dispatch(font,m);m=m->next;}
        if(!m && !released){tsf_note_off_all(font);released=1;}
        uint64_t next=m?((uint64_t)m->time)*rate/1000:frames;
        uint64_t count=next-frame;
        int block=(int)(count>max_block?max_block:count);
        if(block==0) continue;
        tsf_render_short(font,samples,block,0);
        if(fwrite(samples,4,(size_t)block,out)!=(size_t)block)return 0;
        frame+=block;
    }
    return 1;
}

#ifdef _WIN32
int wmain(int argc,wchar_t **argv)
#else
int main(int argc,char **argv)
#endif
{
    if(argc!=3){fputs("Usage: midi_render INPUT.mid NEW_OUTPUT.wav\n",stderr);return 2;}
    int info=!CMP(argv[1],LIT("--info"));
    unsigned char *buffer=NULL;size_t n=0;
    if(!read_all(argv[info?2:1],64*1024*1024,&buffer,&n))return 3;
    tml_message *messages=parse_sequence(buffer,n);free(buffer);
    if(!messages){fputs("Unable to load SMF/RMID\n",stderr);return 4;}
    unsigned long last=0;int notes=0;
    for(tml_message *m=messages;m;m=m->next){if(m->time>last) last=m->time; if(m->type==TML_NOTE_ON && m->velocity)notes++;}
    if(!notes || last>6*3600*1000){tml_free(messages);return 5;}
    if(info){printf("%.3f\n",last/1000.0);tml_free(messages);return 0;}
    tsf *font=load_bank();if(!font){tml_free(messages);return 6;}
    FILE *out=OPEN(argv[2],LIT("wbx"));if(!out){tml_free(messages);tsf_close(font);return 7;}
    int result=render(out,messages,last,font);
    if(fclose(out)) result=0;
    if(!result)UNLINK(argv[2]);
    tml_free(messages);tsf_close(font);
    return result?0:8;
}

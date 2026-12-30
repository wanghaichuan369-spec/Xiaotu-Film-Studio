#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>
extern "C" {
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/avutil.h>
#include <libavutil/dict.h>
#include <libavutil/samplefmt.h>
}
using S=std::string;
static S quote(const char *p,size_t cap=16384) {
 S out="\""; if (!p) return "\"\"";
 for(size_t i=0;p[i]&&i<cap;i++){
   unsigned char c=p[i]; if(c=='"'||c=='\\'){out+='\\';out+=c;}
   else if(c<32){char b[8];snprintf(b,sizeof(b),"\\u%04x",c);out+=b;}
   else out+=c;
 }
 return out+'"';
}
struct Object {
 S json="{";
 void add(const S& key,const S& raw){if(json.size()>1)json+=',';json+=quote(key.c_str())+":"+raw;}
 void str(const S& k,const char* v){add(k,quote(v));}
 void num(const S& k,double v){if(std::isfinite(v)){char b[64];snprintf(b,sizeof(b),"%.7g",v);add(k,b);}}
 S done()const{return json+"}";}
};
static void tags(AVDictionary *dict,Object& o,std::vector<S>& keys){
 const AVDictionaryEntry* v=nullptr;
 while((v=av_dict_iterate(dict,v))&&keys.size()<40){
   S k=v->key;std::transform(k.begin(),k.end(),k.begin(),[](unsigned char c){return std::tolower(c);});
   if(k=="title"||k=="artist"||k=="album"||k=="genre"||k=="comment"||k=="description"||k=="composer"||k=="keywords"||k=="subject"||k=="bpm"||k=="tbpm"||k=="grouping"||k=="copyright"||k=="isrc"||k=="originator"){
      if(std::find(keys.begin(),keys.end(),k)==keys.end()){o.add(k,quote(v->value,2048));keys.push_back(k);}
   }
 }
}
struct Media {
 AVFormatContext *fmt=nullptr;
 AVCodecContext *dec=nullptr;AVPacket *pkt=nullptr;AVFrame *frame=nullptr;
 ~Media(){av_frame_free(&frame);av_packet_free(&pkt);avcodec_free_context(&dec);avformat_close_input(&fmt);}
};
struct Sound {
 std::array<double,48> peaks{};
 double sum=0,max=0;long long count=0,frames=0,limit=0;int rate=0;
 template<class T> void add(AVFrame *f,bool planar,double scale,double shift,int take,int channels){
  for(int c=0;c<channels;c++) {
   auto *p=(const T*)f->extended_data[planar?c:0]; int stride=planar?1:channels;
   if(!p)continue; if(!planar)p+=c;
   for(int i=0;i<take;i++) {
    double x=((double)p[i*stride]-shift)*scale;
    if(!std::isfinite(x))continue;
    double a=std::abs(x);size_t j=std::min<long long>(47,(frames+i)*48/limit);
    peaks[j]=std::max(peaks[j],a); max=std::max(max,a);sum+=x*x;count++;
   }
  }
  frames+=take;
 }
 bool load(AVFrame *f,double secs){
  if(!f->sample_rate||f->ch_layout.nb_channels<1||f->ch_layout.nb_channels>64)return false;
  rate=f->sample_rate;limit=std::max(1LL,(long long)std::ceil(secs*rate));
  int take=(int)std::min<long long>(f->nb_samples,limit-frames),n=f->ch_layout.nb_channels;
  AVSampleFormat fmt=(AVSampleFormat)f->format;bool planar=av_sample_fmt_is_planar(fmt);
  switch(av_get_packed_sample_fmt(fmt)){
   case AV_SAMPLE_FMT_U8: add<uint8_t>(f,planar,1./128,128,take,n);break;
   case AV_SAMPLE_FMT_S16: add<int16_t>(f,planar,1./32768,0,take,n);break;
   case AV_SAMPLE_FMT_S32:add<int32_t>(f,planar,1./2147483648.,0,take,n);break;
   case AV_SAMPLE_FMT_S64:add<int64_t>(f,planar,1./9223372036854775808.,0,take,n);break;
   case AV_SAMPLE_FMT_FLT:add<float>(f,planar,1,0,take,n);break;
   case AV_SAMPLE_FMT_DBL:add<double>(f,planar,1,0,take,n);break;
   default:return false;
  }
  return frames<limit;
 }
};
static S inspect(const char *path,bool deep=false,const char *override_format=nullptr,int offset=0){
 Media m;Object o;AVDictionary* opts=nullptr;
 av_dict_set(&opts,"protocol_whitelist","file",0);
 av_dict_set(&opts,"probesize",deep?"16777216":"262144",0);av_dict_set(&opts,"analyzeduration",deep?"5000000":"300000",0);
 if(offset>0)av_dict_set_int(&opts,"skip_initial_bytes",offset,0);
 int res=avformat_open_input(&m.fmt,path,override_format?av_find_input_format(override_format):nullptr,&opts);av_dict_free(&opts);
 if(res<0){char e[128];av_strerror(res,e,sizeof(e));o.str("status","error");o.str("error",e);return o.done();}
 avformat_find_stream_info(m.fmt,nullptr);
 o.str("format",m.fmt->iformat->name);
 bool video=false; for(unsigned i=0;i<m.fmt->nb_streams;i++){auto st=m.fmt->streams[i];if(st->codecpar->codec_type==AVMEDIA_TYPE_VIDEO&&!(st->disposition&AV_DISPOSITION_ATTACHED_PIC))video=true;}
 o.add("has_video",video?"true":"false");
 int idx=av_find_best_stream(m.fmt,AVMEDIA_TYPE_AUDIO,-1,-1,nullptr,0);
 if(idx<0){o.str("status","no_audio");return o.done();}
 auto st=m.fmt->streams[idx];auto par=st->codecpar;
 double dur=st->duration>0?st->duration*av_q2d(st->time_base):m.fmt->duration/(double)AV_TIME_BASE;
 if(dur>0&&dur<31536000)o.num("duration",dur);else dur=0;
 o.str("codec",avcodec_get_name(par->codec_id));if(par->sample_rate>0)o.num("sample_rate",par->sample_rate);
 o.num("channels",par->ch_layout.nb_channels);int bits=par->bits_per_raw_sample?par->bits_per_raw_sample:av_get_bits_per_sample(par->codec_id);if(bits)o.num("bits",bits);
 if(par->bit_rate>0)o.num("bit_rate",par->bit_rate);
 Object t;std::vector<S> keys;tags(m.fmt->metadata,t,keys);tags(st->metadata,t,keys);if(!keys.empty())o.add("tags",t.done());
 auto codec=avcodec_find_decoder(par->codec_id);
 if(!codec){o.str("status","error");o.str("error","decoder unavailable");return o.done();}
 m.dec=avcodec_alloc_context3(codec);avcodec_parameters_to_context(m.dec,par);m.dec->thread_count=1;
 if(avcodec_open2(m.dec,codec,nullptr)<0){o.str("status","error");o.str("error","decoder open failed");return o.done();}
 m.pkt=av_packet_alloc();m.frame=av_frame_alloc();Sound snd;double secs=dur>0?std::min(2.,dur):2.;bool more=true,end=false;
 auto drain=[&](){while(more&&avcodec_receive_frame(m.dec,m.frame)>=0){more=snd.load(m.frame,secs);av_frame_unref(m.frame);}};
 for(int i=0;more&&i<8000;i++){
  if(av_read_frame(m.fmt,m.pkt)<0){avcodec_send_packet(m.dec,nullptr);drain();end=true;break;}
  if(m.pkt->stream_index==idx&&avcodec_send_packet(m.dec,m.pkt)>=0)drain();av_packet_unref(m.pkt);
 }
 if(!snd.count){o.str("status","error");o.str("error","no PCM samples decoded");return o.done();}
 o.str("status","ok");double analyzed=snd.frames/(double)snd.rate;
 if(dur<=0&&end)o.num("duration",analyzed);
 o.num("wave_seconds",analyzed);o.str("wave_mode",end||(dur>0&&analyzed+0.015>=dur)?"full":"intro");
 auto db=[](double x){return round(std::max(-120.,20*log10(std::max(0.000001,x)))*10)/10.;};
 o.num("peak_dbfs",db(snd.max));o.num("rms_dbfs",db(sqrt(snd.sum/snd.count)));
 // Absolute linear full-scale peaks. Trim empty trailing bins when demux duration exceeds decoded samples.
 S wave="[";size_t used=std::min<long long>(48,(snd.frames*48+snd.limit-1)/snd.limit);
 for(size_t i=0;i<used;i++){if(i)wave+=',';wave+=std::to_string((int)round(std::min(1.,snd.peaks[i])*100));}
 o.add("waveform",wave+"]");return o.done();
}
extern "C" const char* inspect_audio(const char *path){static thread_local S result; try{result=inspect(path);}catch(...){result="{\"status\":\"error\",\"error\":\"native decoder exception\"}";}return result.c_str();}
extern "C" void quiet_audio(){av_log_set_level(AV_LOG_QUIET);}

extern "C" const char* inspect_audio_deep(const char *path,const char *fmt,int offset){static thread_local S result;try{result=inspect(path,true,fmt,offset);}catch(...){result="{\"status\":\"error\",\"error\":\"native decoder exception\"}";}return result.c_str();}

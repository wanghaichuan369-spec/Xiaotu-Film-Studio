// Signal-only voice activity detector. No transcription, network, or model data.
// Analyze each channel separately so polarity cancellation cannot hide speech.
(() => {
  'use strict';
  const rate=8000, size=256, hop=80;
  const windowFn=Float64Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(size-1)));
  const reverse=Uint8Array.from({length:size},(_,i)=>{
    let j=0;for(let k=0;k<8;k++){j=(j<<1)|(i&1);i>>=1}return j;
  });
  const cos=Float64Array.from({length:size/2},(_,i)=>Math.cos(2*Math.PI*i/size));
  const sin=Float64Array.from({length:size/2},(_,i)=>-Math.sin(2*Math.PI*i/size));
  function fft(x,re,im){
    for(let i=0;i<size;i++)re[reverse[i]]=x[i]*windowFn[i];
    im.fill(0);
    for(let width=2;width<=size;width*=2){
      const half=width/2,step=size/width;
      for(let i=0;i<size;i+=width){
        for(let k=0;k<half;k++){
          const a=i+k,b=a+half,c=cos[k*step],s=sin[k*step];
          const r=c*re[b]-s*im[b],j=c*im[b]+s*re[b];
          re[b]=re[a]-r;im[b]=im[a]-j;re[a]+=r;im[a]+=j;
        }
      }
    }
  }
  // Average into fractional 8 kHz cells before filtering DC and low rumble.
  function downsample(samples,ratio){
    const out=new Float32Array(Math.floor(samples.length/ratio));
    let prev=0,filtered=0;
    for(let i=0;i<out.length;i++){
      const lo=i*ratio,hi=Math.min(samples.length,(i+1)*ratio);
      let v=0;
      for(let k=Math.floor(lo);k<hi;k++)v+=(samples[k]||0)*(Math.min(k+1,hi)-Math.max(k,lo));
      v/=ratio;
      filtered=v-prev+.94*filtered;
      prev=v;out[i]=filtered;
    }
    return out;
  }
  function features(samples){
    const x=new Float64Array(size),re=new Float64Array(size),im=new Float64Array(size);
    const spec=new Float64Array(size/2),prefix=new Float64Array(size+1);
    const frames=Math.ceil(samples.length/hop);
    const levels=new Float32Array(frames),voiced=new Uint8Array(frames),edge=new Uint8Array(frames);
    const pitchHistory=new Float64Array(6);
    const hist=Array.from({length:6},()=>new Float64Array(8));
    for(let f=0;f<frames;f++){
      const left=f*hop-size/2;
      for(let i=0;i<size;i++){
        const s=samples[left+i]||0;
        x[i]=s;
        prefix[i+1]=prefix[i]+s*s;
      }
      const energy=prefix[size]/size;
      levels[f]=10*Math.log10(energy+1e-12);
      const bands=hist[f%hist.length],past=hist[(f+1)%hist.length];
      bands.fill(0);pitchHistory[f%6]=0;
      if(energy<1e-8)continue;
      fft(x,re,im);
      let total=0,peak=0,largest=0,logSum=0;
      // 94 to 3750 Hz (speech band). The spectral flatness test rejects
      // broadband noise, the three-bin peak test rejects single tones.
      for(let k=3;k<=120;k++){
        const a=spec[k]=re[k]*re[k]+im[k]*im[k]+1e-18;
        total+=a;logSum+=Math.log(a);
        if(a>peak){peak=a;largest=k}
        const band=k<9?0:k<15?1:k<21?2:k<28?3:k<38?4:k<52?5:k<78?6:7;
        bands[band]+=a;
      }
      const focus=(spec[largest-1]+peak+spec[largest+1])/total;
      const flat=Math.exp(logSum/118)*118/total;
      let movement=0;
      for(let k=0;k<8;k++){
        bands[k]/=total;
        movement+=Math.abs(bands[k]-past[k]);
      }
      const a=Math.log(spec[largest-1]||1e-18),b=Math.log(peak),c=Math.log(spec[largest+1]||1e-18);
      const pitch=largest+.5*(a-c)/(a-2*b+c||1);
      const prevPitch=pitchHistory[(f+1)%6];
      pitchHistory[f%6]=pitch;
      if(focus>.955&&largest>12)continue;
      edge[f]=1;
      if(flat>.29||bands[6]+bands[7]>.82)continue;
      // Normalized autocorrelation over plausible human pitch periods.
      // Require multiple occupied harmonics: a very periodic siren or carrier
      // alone should not be considered voiced speech.
      let corr=0;
      for(let lag=19;lag<=106;lag++){
        let dot=0;
        for(let i=lag;i<size;i++)dot+=x[i]*x[i-lag];
        const norm=Math.sqrt((prefix[size]-prefix[lag])*prefix[size-lag]);
        if(norm>1e-12)corr=Math.max(corr,dot/norm);
      }
      let peaks=0;
      for(let k=4;k<120;k++){
        if(spec[k]>.002*total&&spec[k]>spec[k-1]&&spec[k]>spec[k+1])peaks++;
      }
      const body=bands[2]+bands[3]+bands[4]+bands[5]+bands[6];
      // A rounded vowel may concentrate almost all energy near its
      // fundamental. Only accept such a narrow peak as a nucleus if it
      // actually changes pitch, not when a steady tone is switched on.
      const harmonic=peaks>=3&&body>.04&&focus<.92;
      const pitched=largest>=4&&largest<=12&&corr>.85;
      if(corr>.63&&(harmonic||pitched)&&flat<.22){
        const moving=prevPitch>0&&Math.abs(pitch-prevPitch)>.28;
        const speechBand=largest<=12||bands[0]>.04;
        const rich=harmonic&&movement>.35&&(corr>.82||bands[5]+bands[6]+bands[7]>.03);
        voiced[f]=speechBand&&(rich||(pitched&&moving))?2:1;
      }
    }
    return {levels,voiced,edge};
  }
  function detect(samples,ratio){
    const {levels,voiced,edge}=features(downsample(samples,ratio));
    const threshold=new Float32Array(levels.length);
    // Estimate the quiet floor and foreground in a moving 2 s neighborhood.
    // Limit the floor in continuously voiced speech with no clean pauses.
    for(let center=0;center<levels.length;center+=25){
      const local=levels.slice(Math.max(0,center-90),center+110).sort();
      const floor=local[Math.floor(local.length*.16)],peak=local[Math.floor(local.length*.96)];
      const db=Math.max(-73,peak-36,Math.min(floor+7,peak-18));
      threshold.fill(db,center,center+25);
    }
    // Require a sustained voiced nucleus plus change in the spectral shape.
    // Include adjacent consonants but not a carrier that fails the peak test.
    const result=[];
    const active=i=>voiced[i]&&levels[i]>=threshold[i];
    for(let i=0;i<levels.length;i++){
      if(!active(i))continue;
      const start=i;
      let last=i,count=0,moving=0;
      while(i<levels.length&&i-last<=10){
        if(active(i)){last=i;count++;if(voiced[i]===2)moving++}
        i++;
      }
      i=last;
      if(count<4||moving<Math.max(3,count*.1))continue;
      let a=start,b=last;
      for(let j=0;j<7&&edge[a-1]&&levels[a-1]>=threshold[a-1];j++)a--;
      for(let j=0;j<6&&edge[b+1]&&levels[b+1]>=threshold[b+1];j++)b++;
      result.push({start:Math.max(0,a-2)/100,end:(b+3)/100});
    }
    return result;
  }
  function analyze(buffer){
    const {sampleRate,duration,length,numberOfChannels}=buffer;
    if(!Number.isFinite(sampleRate)||sampleRate<8000||!Number.isSafeInteger(length)||length<1||
       !Number.isSafeInteger(numberOfChannels)||numberOfChannels<1||!Number.isFinite(duration)||duration<=0||
       Math.abs(length/sampleRate-duration)>1/sampleRate)throw Error('请提供采样率至少 8 kHz 的有效解码音频。');
    const raw=[];
    for(let c=0;c<numberOfChannels;c++){
      const samples=buffer.getChannelData(c);
      if(samples?.length!==length)throw Error('声道长度不一致。');
      for(const interval of detect(samples,sampleRate/rate))raw.push(interval);
    }
    raw.sort((a,b)=>a.start-b.start);
    const intervals=[];
    for(const interval of raw){
      const start=interval.start,end=Math.min(duration,interval.end);
      if(start>=end)continue;
      const last=intervals.at(-1);
      if(last&&start<=last.end+.08)last.end=Math.max(last.end,end);
      else intervals.push({start,end});
    }
    return {version:1,duration,intervals};
  }
  globalThis.FilmVAD=Object.freeze({analyze});
})();

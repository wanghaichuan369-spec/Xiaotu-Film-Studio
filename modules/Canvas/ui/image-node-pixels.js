export const surface=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
export const png=c=>new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('PNG 编码失败。')),'image/png'));
export async function decode(asset){
 const url=new URL(asset?.url||('/api/assets/'+encodeURIComponent(asset?.id||'')+'/content'),location.href);
 if(url.origin!==location.origin)throw Error('请先导入本机素材库。');
 const img=new Image();img.src=url.href;await img.decode();if(!img.naturalWidth)throw Error('无法解码图片。');return img;
}
const tick=()=>new Promise(r=>setTimeout(r,0));
export async function upscale(img,w,h,amount){
 const out=surface(w,h),g=out.getContext('2d',{willReadFrequently:amount>0});
 g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.drawImage(img,0,0,w,h);
 if(amount){
  let prior=null;const coeff=amount/100*.60;
  for(let top=0;top<h;top+=128){
   const rows=Math.min(128,h-top),chunk=g.getImageData(0,top,w,Math.min(h-top,rows+1)),original=chunk.data.slice(),pitch=w*4;
   for(let y=0;y<rows;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4,left=x?i-4:i,right=x<w-1?i+4:i,up=y?i-pitch:i,down=top+y<h-1?i+pitch:i;
    if(!original[i+3])continue;
    for(let k=0;k<3;k++){
     const center=original[i+k],read=(j,src)=>src[j+3]?src[j+k]:center;
     const above=y||!prior?read(up,original):read(x*4,prior);
     const around=(above+read(down,original)+read(left,original)+read(right,original))/4;
     chunk.data[i+k]=center+coeff*(center-around);
    }
   }
   prior=original.slice((rows-1)*pitch,rows*pitch);g.putImageData(chunk,0,top,0,0,w,rows);await tick();
  }
 }return out;
}
function gridOwnership(alpha,w,h,multiple){
 const scale=Math.min(1,440/Math.max(w,h)),gw=Math.max(1,Math.round(w*scale)),gh=Math.max(1,Math.round(h*scale)),n=gw*gh;
 const tags=new Int32Array(n),queue=new Int32Array(n),seeds=[];
 const alphaAt=i=>{const x=i%gw,y=Math.floor(i/gw);return alpha[(Math.min(h-1,Math.floor((y+.5)*h/gh))*w+Math.min(w-1,Math.floor((x+.5)*w/gw)))]};
 if(multiple){
  let label=0;for(let i=0;i<n;i++){if(tags[i]||alphaAt(i)<40)continue;label++;let head=0,end=1;queue[0]=i;tags[i]=label;
   while(head<end){const j=queue[head++],x=j%gw,y=Math.floor(j/gw);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const u=x+dx,v=y+dy;if(u<0||u>=gw||v<0||v>=gh)continue;const k=v*gw+u;if(!tags[k]&&alphaAt(k)>=40){tags[k]=label;queue[end++]=k;}
   }}seeds.push({id:label,area:end});}
 }
 const keep=seeds.filter(x=>x.area>=Math.max(5,n*.0008)).sort((a,b)=>b.area-a.area).slice(0,10);
 if(keep.length<2)return {count:1,owner:()=>0};
 const remap=new Map(keep.map((v,i)=>[v.id,i+1]));let head=0,end=0;for(let i=0;i<n;i++){tags[i]=remap.get(tags[i])||0;if(tags[i])queue[end++]=i;}
 while(head<end){const j=queue[head++],x=j%gw;const add=k=>{if(!tags[k]){tags[k]=tags[j];queue[end++]=k;}};if(x)add(j-1);if(x+1<gw)add(j+1);if(j>=gw)add(j-gw);if(j+gw<n)add(j+gw);}
 return {count:keep.length,owner:(x,y)=>tags[Math.min(gh-1,Math.floor(y*gh/h))*gw+Math.min(gw-1,Math.floor(x*gw/w))]-1};
}
async function part(mask,orig,w,h,box,owner,index,name){
 const {x0,y0,x1,y1}=box,bw=x1-x0+1,bh=y1-y0+1,cc=surface(bw,bh),gg=cc.getContext('2d'),px=gg.createImageData(bw,bh);
 for(let y=0;y<bh;y++)for(let x=0;x<bw;x++){
  const X=x+x0,Y=y+y0,j=Y*w+X,i=j*4,k=(y*bw+x)*4;
  let alpha;if(index===-1){const a=orig[i+3],f=mask[j];alpha=f>=a?0:Math.round((a-f)*255/(255-f));}
  else alpha=owner(X,Y)===index?mask[j]:0;
  if(alpha){px.data[k]=orig[i];px.data[k+1]=orig[i+1];px.data[k+2]=orig[i+2];px.data[k+3]=Math.min(255,alpha);}
 }
 gg.putImageData(px,0,0);const blob=await png(cc);cc.width=cc.height=1;return {name,x:x0,y:y0,width:bw,height:bh,blob};
}
export async function separate({img,maskImage,method,key='#ffffff',tolerance=20,softness=4,multiple=true}){
 const w=img.naturalWidth,h=img.naturalHeight;if(w*h>18000000||Math.max(w,h)>10000)throw Error('分层支持最长边 10000 像素、总面积 1800 万像素以内的图片。请先在图片编辑中缩小尺寸。');
 const c=surface(w,h),g=c.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0,w,h);
 const orig=g.getImageData(0,0,w,h).data,alpha=new Uint8Array(w*h);let mask;
 if(maskImage){g.clearRect(0,0,w,h);g.drawImage(maskImage,0,0,w,h);mask=g.getImageData(0,0,w,h).data;}
 const r=parseInt(key.slice(1,3),16),green=parseInt(key.slice(3,5),16),b=parseInt(key.slice(5),16);let fg=0,bg=0;
 for(let j=0,i=0;j<w*h;j++,i+=4){const a=orig[i+3];let v;
  if(method==='vision')v=Math.min(a,mask[i+3]);else if(method==='mask')v=Math.round(a*(.2126*mask[i]+.7152*mask[i+1]+.0722*mask[i+2])*mask[i+3]/65025);
  else if(method==='alpha')v=a;
  else{const d=Math.hypot(orig[i]-r,orig[i+1]-green,orig[i+2]-b)/4.416;v=Math.round(a*Math.max(0,Math.min(1,(d-tolerance)/Math.max(.1,softness))));}
  alpha[j]=v;if(v>0)fg++;if(v<a)bg++;
 }
 c.width=c.height=1;if(!fg)throw Error('未找到前景像素，请调整蒙版或背景取样。');if(method==='key'&&!bg)throw Error('没有移除背景像素，请点击原图取样或增大容差。');
 const grid=gridOwnership(alpha,w,h,multiple),boxes=Array.from({length:grid.count},()=>({x0:w,y0:h,x1:-1,y1:-1}));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(alpha[y*w+x]){const b=boxes[grid.owner(x,y)];b.x0=Math.min(b.x0,x);b.x1=Math.max(b.x1,x);b.y0=Math.min(b.y0,y);b.y1=Math.max(b.y1,y);}
 const parts=[];if(bg)parts.push(await part(alpha,orig,w,h,{x0:0,y0:0,x1:w-1,y1:h-1},grid.owner,-1,'背景'));
 for(let i=0;i<boxes.length;i++){if(boxes[i].x1<0)continue;parts.push(await part(alpha,orig,w,h,boxes[i],grid.owner,i,grid.count>1?'元素 '+(i+1):'主体'));await tick();}
 return {width:w,height:h,parts};
}
const crcTable=Array.from({length:256},(_,n)=>{let x=n;for(let i=0;i<8;i++)x=(x>>>1)^((x&1)?0xedb88320:0);return x>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const b of bytes)crc=(crc>>>8)^crcTable[(crc^b)&255];return (crc^0xffffffff)>>>0;}
async function zip(entries){
 const enc=new TextEncoder(),chunks=[],central=[];let pos=0,cs=0;
 for(const [path,body] of entries){const name=enc.encode(path),data=typeof body==='string'?enc.encode(body):new Uint8Array(await body.arrayBuffer()),c=crc32(data);
  const local=new Uint8Array(30+name.length),l=new DataView(local.buffer);l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,0x800,true);l.setUint16(12,0x21,true);l.setUint32(14,c,true);l.setUint32(18,data.length,true);l.setUint32(22,data.length,true);l.setUint16(26,name.length,true);local.set(name,30);
  const dir=new Uint8Array(46+name.length),d=new DataView(dir.buffer);d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);d.setUint16(14,0x21,true);d.setUint32(16,c,true);d.setUint32(20,data.length,true);d.setUint32(24,data.length,true);d.setUint16(28,name.length,true);d.setUint32(42,pos,true);dir.set(name,46);
  chunks.push(local,data);central.push(dir);pos+=local.length+data.length;cs+=dir.length;
 }
 const end=new Uint8Array(22),d=new DataView(end.buffer);d.setUint32(0,0x06054b50,true);d.setUint16(8,entries.length,true);d.setUint16(10,entries.length,true);d.setUint32(12,cs,true);d.setUint32(16,pos,true);
 return new Blob([...chunks,...central,end],{type:'image/openraster'});
}
export async function openRaster(result,img){
 const {width:w,height:h,parts}=result,entries=[['mimetype','image/openraster']],layers=[];
 for(const [i,p] of parts.entries()){const name='data/layer'+i+'.png';entries.push([name,p.blob]);layers.unshift('<layer name="'+p.name+'" src="'+name+'" x="'+p.x+'" y="'+p.y+'" opacity="1.0" visibility="visible" composite-op="svg:src-over" />');}
 entries.push(['stack.xml','<?xml version="1.0" encoding="UTF-8"?><image version="0.0.3" w="'+w+'" h="'+h+'"><stack>'+layers.join('')+'</stack></image>']);
 const flat=surface(w,h);flat.getContext('2d').drawImage(img,0,0);entries.push(['mergedimage.png',await png(flat)]);const k=Math.min(1,256/Math.max(w,h)),thumb=surface(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)));thumb.getContext('2d').drawImage(flat,0,0,thumb.width,thumb.height);entries.push(['Thumbnails/thumbnail.png',await png(thumb)]);flat.width=flat.height=thumb.width=thumb.height=1;return zip(entries);
}

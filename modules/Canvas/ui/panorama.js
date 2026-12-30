'use strict';
window.StudioPanorama={async open(ctx){
 const {el,sheet,field,action,select}=StudioKit,s=sheet('720° 全景取景');
 const images=ctx.nodes.filter(n=>ctx.assetOf(n)?.type?.startsWith('image/'));
 if(!images.length){s.msg.textContent='请先将一张等距柱状全景图导入画布，再打开取景器。';return s.done;}
 const source=select(images.map(n=>[n.id,n.title])),view=el('canvas'),row=el('div',null,'pano-controls');view.width=640;view.height=360;view.className='pano-view';
 const prompt=el('p','拖动画面环视，滚轮调整视野。完整环视适用于 2∶1 等距柱状全景图。');
 const range=(min,max,val)=>{const i=el('input');i.type='range';i.min=min;i.max=max;i.value=val;return i;};
 const yaw=range(-180,180,0),pitch=range(-89,89,0),fov=range(25,120,80),read=el('output');
 const recent=ctx.getState();source.value=(images.some(n=>n.id===ctx.options?.sourceNodeId)?ctx.options.sourceNodeId:null)||ctx.selectedIds.find(id=>images.some(n=>n.id===id))||(images.some(n=>n.id===recent.node)?recent.node:images[0].id);
 if(source.value===recent.node){yaw.value=recent.yaw??0;pitch.value=recent.pitch??0;fov.value=recent.fov??80;}
 let pixels=null,serial=0,frame=0,drag=null,writing=false;
 const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
 function draw(canvas){
  if(!pixels)return;const w=canvas.width,h=canvas.height,context=canvas.getContext('2d'),out=context.createImageData(w,h),dest=out.data,src=pixels.data,sw=pixels.width,sh=pixels.height;
  const rad=Math.PI/180,a=yaw.value*rad,b=pitch.value*rad,cy=Math.cos(a),sy=Math.sin(a),cp=Math.cos(b),sp=Math.sin(b),scale=2*Math.tan(fov.value*rad/2)/w;
  for(let j=0;j<h;j++){const y=(h/2-j-.5)*scale,z=cp-y*sp,up=sp+y*cp;
   for(let i=0;i<w;i++){const x=(i+.5-w/2)*scale,xw=cy*x+sy*z,zw=cy*z-sy*x;
    const col=Math.floor((Math.atan2(xw,zw)/(2*Math.PI)+.5)*sw)%sw,line=clamp(Math.floor((.5-Math.atan2(up,Math.hypot(xw,zw))/Math.PI)*sh),0,sh-1);
    const from=(line*sw+col)*4,to=(j*w+i)*4;dest[to]=src[from];dest[to+1]=src[from+1];dest[to+2]=src[from+2];dest[to+3]=255;
   }
  }context.putImageData(out,0,0);
 }
 function refresh(){read.value='水平 '+yaw.value+'°　俯仰 '+pitch.value+'°　视野 '+fov.value+'°';cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>draw(view));}
 async function load(){const seq=++serial;pixels=null;save.disabled=true;s.msg.textContent='正在读取全景图…';const n=images.find(n=>n.id===source.value),image=new Image();image.src=ctx.assetOf(n).url;try{await image.decode();if(seq!==serial||!s.d.open)return;
  const scale=Math.min(1,4096/image.naturalWidth,2048/image.naturalHeight),buffer=el('canvas');buffer.width=Math.max(1,Math.round(image.naturalWidth*scale));buffer.height=Math.max(1,Math.round(image.naturalHeight*scale));
  const ctx2=buffer.getContext('2d',{willReadFrequently:true});ctx2.drawImage(image,0,0,buffer.width,buffer.height);pixels=ctx2.getImageData(0,0,buffer.width,buffer.height);buffer.width=1;save.disabled=false;
  s.msg.textContent=Math.abs(image.naturalWidth/image.naturalHeight-2)>.15?'当前素材并非 2∶1 全景图，环视接缝和上下边缘可能变形。':'';refresh();
 }catch(e){if(seq===serial)s.msg.textContent='图片解码失败，请更换素材。';}}
 function remember(){return ctx.saveState({node:source.value,yaw:+yaw.value,pitch:+pitch.value,fov:+fov.value});}
 const save=action('截取此机位到画布',async()=>{if(writing||!pixels)return;writing=true;s.body.inert=true;s.close.disabled=true;try{
  const output=el('canvas');output.width=1600;output.height=900;draw(output);const blob=await new Promise(resolve=>output.toBlob(resolve,'image/png'));
  if(!blob)throw Error('保存画面失败。');const n=images.find(n=>n.id===source.value),name=n.title.slice(0,100)+' · 取景 '+yaw.value+'°';
  const asset=await ctx.api('/api/assets?name='+encodeURIComponent(name+'.png'),'POST',blob,true);
  ctx.addNode('image',{title:name,asset,assetId:asset.id,panoramaView:{yaw:+yaw.value,pitch:+pitch.value,fov:+fov.value}},[n.id]);await remember();await ctx.flush();s.msg.textContent='已将 1600 × 900 机位图连接到全景原图。';
 }catch(e){s.msg.textContent=e.message;}finally{writing=false;s.body.inert=false;s.close.disabled=false;}},'accent');
 source.onchange=load;for(const i of [yaw,pitch,fov])i.oninput=refresh;
 view.onpointerdown=e=>{drag=[e.clientX,e.clientY,+yaw.value,+pitch.value];view.setPointerCapture(e.pointerId);};
 view.onpointermove=e=>{if(!drag)return;const speed=fov.value/view.clientWidth;yaw.value=((drag[2]+(drag[0]-e.clientX)*speed+540)%360)-180;pitch.value=clamp(drag[3]+(e.clientY-drag[1])*speed,-89,89);refresh();};
 view.onpointerup=view.onpointercancel=()=>drag=null;view.onwheel=e=>{e.preventDefault();fov.value=clamp(+fov.value+Math.sign(e.deltaY)*4,25,120);refresh();};
 s.d.addEventListener('cancel',e=>{if(writing)e.preventDefault();});row.append(field('水平',yaw),field('俯仰',pitch),field('视野',fov));
 s.body.append(field('全景素材',source),view,prompt,row,read);s.foot.append(save);await load();await s.done;cancelAnimationFrame(frame);pixels=null;await remember();await ctx.flush();
}};

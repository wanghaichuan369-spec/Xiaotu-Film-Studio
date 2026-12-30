/* Local, nondestructive edits. All drawing coordinates refer to the current full-resolution image. */
(() => {
  "use strict";
  const sheet = document.createElement("link");
  sheet.rel = "stylesheet";
  sheet.href = "/image-editor.css";
  document.head.append(sheet);
  const make = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  function surface(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    return canvas;
  }
  function line(ctx, points, color, size, arrow) {
    if (!points.length) return;
    ctx.save(); ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = size; ctx.lineCap = ctx.lineJoin = "round";
    const start = points[0], end = points[points.length-1];
    ctx.beginPath(); ctx.moveTo(...start);
    if (arrow) ctx.lineTo(...end);
    else for (const p of points.slice(1)) ctx.lineTo(...p);
    ctx.stroke();
    if (points.length === 1) { ctx.beginPath(); ctx.arc(...start, size/2, 0, 2*Math.PI); ctx.fill(); }
    if (arrow && points.length > 1) {
      const a = Math.atan2(end[1]-start[1],end[0]-start[0]), len = Math.min(size*4+6, Math.hypot(end[0]-start[0],end[1]-start[1])/2);
      ctx.beginPath(); ctx.moveTo(...end);
      ctx.lineTo(end[0]-len*Math.cos(a-0.55),end[1]-len*Math.sin(a-0.55));
      ctx.lineTo(end[0]-len*Math.cos(a+0.55),end[1]-len*Math.sin(a+0.55));
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  function apply(input, op) {
    if (op.kind === "pen" || op.kind === "arrow") {
      line(input.getContext("2d"),op.points,op.color,op.size,op.kind === "arrow");
      return input;
    }
    if (op.kind === "caption") {
      const ctx = input.getContext("2d"); ctx.save();
      ctx.fillStyle = op.color; ctx.font = op.size+"px -apple-system, sans-serif";
      ctx.textBaseline="top"; ctx.fillText(op.text, ...op.at); ctx.restore();
      return input;
    }
    if (op.kind === "crop" || op.kind === "resize") {
      const result = surface(op.w,op.h), ctx = result.getContext("2d");
      ctx.imageSmoothingQuality="high";
      if (op.kind === "resize") ctx.drawImage(input, 0,0,op.w,op.h);
      else ctx.drawImage(input,op.x,op.y,op.w,op.h,0,0,op.w,op.h);
      return result;
    }
    const rotate = ["rotate","rotateLeft"].includes(op.kind), result = surface(rotate?input.height:input.width, rotate?input.width:input.height);
    const ctx = result.getContext("2d");
    if (op.kind==="rotate") { ctx.translate(result.width,0); ctx.rotate(Math.PI/2); }
    if(op.kind==="rotateLeft"){ctx.translate(0,result.height);ctx.rotate(-Math.PI/2);}
    if(op.kind==="flipY"){ctx.translate(0,result.height);ctx.scale(1,-1);}
    if (op.kind === "flip") { ctx.translate(result.width,0); ctx.scale(-1,1); }
    ctx.drawImage(input,0,0);
    return result;
  }
  async function open({asset,node,onSave,onSaveGroup,mode:entry='pen'}) {
    if (!asset?.url) throw Error("请先选择已有素材的图片节点。");
    const url = new URL(asset.url,location.href);
    if (url.origin !== location.origin) throw Error("请先将图片导入本地素材库。");
    const image = new Image(); image.src = url.href; await image.decode();
    if (!image.naturalWidth || image.naturalWidth*image.naturalHeight > 48000000) throw Error("图片超过 4800 万像素，请先导入较小版本。");
    const dlg = make("dialog",null,"sun-photo"), header = make("header"), heading = make("strong",({crop:"裁剪",rotate:"旋转翻转",annotate:"标注",grid:"拆分宫格"})[entry]||"编辑图片"), name = make("span",asset.name || node?.title || "图片");
    header.append(heading,name);
    const strip = make("div",null,"sun-photo-tools"), stage = make("div",null,"sun-photo-stage");
    const box = make("div",null,"sun-photo-box"), display = surface(1,1), overlay = surface(1,1);
    box.append(display,overlay); stage.append(box);
    const footer = make("footer"), info = make("span"), tip = make("span",null,"sun-photo-tip");
    footer.append(info,tip); dlg.append(header,strip, stage,footer); document.body.append(dlg);
    let mode="pen", gridSelect=null, ops=[], cursor=0, raster, pointer=null, saving=false, ended=false;
    let resolveClose;
    const closed = new Promise(resolve=>{resolveClose=resolve});
    function button(parent,label,fn) {
      const el=make("button",label); el.type="button"; el.addEventListener("click",fn); parent.append(el); return el;
    }
    const choices = [["pen","画笔"],["arrow","箭头"],["crop","裁切"],["caption","文字"]];
    const modeButtons = new Map(choices.map(([key,label])=>[key,button(strip,label,()=>select(key))]));
    const color=make("input"); color.type="color"; color.value="#f6a35f"; color.title="标注颜色";color.setAttribute("aria-label",color.title);strip.append(color);
    const size=make("input"); size.type="number"; size.min="1";size.max="200";size.value=String(Math.max(3,Math.round(image.naturalWidth/230)));size.title="笔宽（像素）";size.setAttribute("aria-label",size.title);strip.append(size);
    const caption=make("input");caption.placeholder="标注文字";caption.setAttribute("aria-label","标注文字");strip.append(caption);
    const rotateButton=button(strip,"右转 90°",()=>commit({kind:"rotate"}));button(strip,"左转 90°",()=>commit({kind:"rotateLeft"}));button(strip,"水平翻转",()=>commit({kind:"flip"}));button(strip,"垂直翻转",()=>commit({kind:"flipY"}));
    const resizeGroup=make("span",null,"sun-photo-resize"), width=make("input");
    width.type="number";width.min="1";width.max="16000";width.setAttribute("aria-label","缩放后宽度");width.title="保持比例的输出宽度";
    strip.append(resizeGroup);resizeGroup.append(width);
    button(resizeGroup,"改宽",()=>{
      const w=Math.round(Number(width.value)), h=Math.round(raster.height*w/raster.width);
      if (!(w>0 && h>0 && w<=16000 && h<=16000 && w*h<=48000000)) { tip.textContent="请输入有效宽度（最多 4800 万像素）。"; return; }
      commit({kind:"resize",w,h});
    });
    async function storeImage(canvas, fileName) {
      const blob = await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("图片编码失败")),"image/png"));
      const response = await fetch("/api/assets?name="+encodeURIComponent(fileName),{method:"POST",headers:{"Content-Type":"image/png"},body:blob});
      const payload = await response.json();
      if (!response.ok) throw Error(payload.error || "无法保存图片素材");
      return payload.asset || payload;
    }
    const stem = (asset.name || "画布图片").replace(/\.[^.]+$/,"");
    if (onSaveGroup) {
      const split = make("select");gridSelect=split;split.addEventListener("change",()=>{select("grid");preview();});split.setAttribute("aria-label","宫格规格");
      for(const count of [3,2,5]){const o=make("option",count+" × "+count);o.value=count;split.append(o)}
      strip.append(split);
      const splitButton=button(strip,"拆成节点",async()=>{
        const count=Number(split.value);
        if(saving || !raster)return;
        if(raster.width<count || raster.height<count){tip.textContent="原图尺寸不足以拆出所选宫格。";return}
        saving=true;splitButton.disabled=true;save.disabled=true;
        try {
          const assets=[];
          for(let r=0;r<count;r++)for(let c=0;c<count;c++){
            const x=Math.floor(raster.width*c/count),y=Math.floor(raster.height*r/count);
            const w=Math.floor(raster.width*(c+1)/count)-x,h=Math.floor(raster.height*(r+1)/count)-y;
            const part=surface(w,h);part.getContext("2d").drawImage(raster,x,y,w,h,0,0,w,h);
            tip.textContent="正在拆分 "+(assets.length+1)+" / "+count*count;
            assets.push(await storeImage(part,stem+"-"+String(assets.length+1).padStart(2,"0")+".png"));
            part.width=part.height=1;
          }
          await onSaveGroup(assets,count);
          saving=false;close();
        }catch(e){tip.textContent=e.message;saving=false;splitButton.disabled=false;save.disabled=false}
      });
    }
    const undo=button(footer,"撤销",()=>{if(cursor>0){cursor--;rebuild()}}), redo=button(footer,"重做",()=>{if(cursor<ops.length){cursor++;rebuild()}}); 
    function close(){if(saving||ended)return; ended=true; watch.disconnect();dlg.close();dlg.remove(); raster=null; resolveClose();}
    function requestClose() { if(!saving && (!cursor || window.confirm("放弃这次图片编辑？")))close(); }
    button(footer,"取消",requestClose);
    const save=button(footer,"保存为新节点",async()=>{
      if(saving)return;saving=true;save.disabled=true;
      try {
        await onSave(await storeImage(raster,stem+"-编辑.png"));
        saving=false;close();
      }catch(e){tip.textContent=e.message;saving=false;save.disabled=false}
    });
    save.className="sun-photo-primary";
    function select(key){
      mode=key;caption.hidden=mode!=="caption";
      for(const [k,b] of modeButtons)b.setAttribute("aria-pressed",String(k===key));
      tip.textContent=({pen:"在图片上拖动画线",arrow:"拖动以标记方向",crop:"拖出需要保留的区域",caption:"输入文字后点选图片位置",grid:"选择规格后将宫格拆成图片节点。",rotate:"选择旋转或翻转方向，再保存为新节点。"})[key];preview();
    }
    function fit(){
      if(!raster)return;
      const scale=Math.min((stage.clientWidth-28)/raster.width,(stage.clientHeight-26)/raster.height);
      const w=Math.max(1,Math.round(raster.width*scale)),h=Math.max(1,Math.round(raster.height*scale));
      box.style.width=w+"px";box.style.height=h+"px";
      display.width=overlay.width=w;display.height=overlay.height=h;
      display.getContext("2d").drawImage(raster,0,0,w,h);preview();
    }
    function rebuild(){
      let c=surface(image.naturalWidth,image.naturalHeight);c.getContext("2d").drawImage(image,0,0);
      for(let i=0;i<cursor;i++)c=apply(c,ops[i]);
      raster=c;width.value=String(c.width);info.textContent=c.width+" × "+c.height;undo.disabled=!cursor;redo.disabled=cursor>=ops.length;fit();
    }
    function commit(op){if(saving)return;ops=ops.slice(0,cursor);ops.push(op);cursor++;rebuild()}
    function point(e){const b=overlay.getBoundingClientRect();return [Math.max(0,Math.min(raster.width,(e.clientX-b.left)*raster.width/b.width)),Math.max(0,Math.min(raster.height,(e.clientY-b.top)*raster.height/b.height))];}
    function preview(){
      overlay.width=overlay.width;
      if(mode==="grid"&&gridSelect){const n=Number(gridSelect.value),g=overlay.getContext("2d");g.strokeStyle="#ffffffdd";g.shadowColor="#111";g.shadowBlur=2;g.lineWidth=1;g.beginPath();for(let i=1;i<n;i++){const x=overlay.width*i/n,y=overlay.height*i/n;g.moveTo(x,0);g.lineTo(x,overlay.height);g.moveTo(0,y);g.lineTo(overlay.width,y);}g.stroke();return;}
      if(!pointer)return;
      const sx=overlay.width/raster.width,sy=overlay.height/raster.height,ctx=overlay.getContext("2d");
      if(mode==="crop"){
        const a=pointer[0],b=pointer.at(-1);ctx.fillStyle="#e9f3ff30";ctx.strokeStyle="#fff";ctx.setLineDash([6,4]);
        ctx.fillRect(a[0]*sx,a[1]*sy,(b[0]-a[0])*sx,(b[1]-a[1])*sy);ctx.strokeRect(a[0]*sx,a[1]*sy,(b[0]-a[0])*sx,(b[1]-a[1])*sy);
      }else{ctx.scale(sx,sy);line(ctx,pointer,color.value,Math.max(1,Number(size.value)),mode==="arrow")}
    }
    overlay.onpointerdown=e=>{
      if(e.button!==0||saving||["grid","rotate"].includes(mode))return;e.preventDefault();
      if(mode==="caption"){if(caption.value.trim())commit({kind:"caption",text:caption.value,at:point(e),size:Math.max(12,Number(size.value)*4),color:color.value});else caption.focus();return}
      overlay.setPointerCapture(e.pointerId);pointer=[point(e)];preview();
    };
    overlay.onpointermove=e=>{if(!pointer)return;pointer.push(point(e));preview()};
    overlay.onpointerup=e=>{
      if(!pointer)return;
      const pts=pointer;pts.push(point(e));pointer=null;preview();
      if(mode==="crop"){
        const a=pts[0],b=pts.at(-1),x=Math.floor(Math.min(a[0],b[0])),y=Math.floor(Math.min(a[1],b[1])),w=Math.round(Math.abs(b[0]-a[0])),h=Math.round(Math.abs(b[1]-a[1]));
        if(w>1&&h>1)commit({kind:"crop",x,y,w:Math.min(w,raster.width-x),h:Math.min(h,raster.height-y)});
      }else commit({kind:mode,points:pts,size:Math.max(1,Math.min(200,Number(size.value)||1)),color:color.value});
    };
    overlay.onpointercancel=()=>{pointer=null;preview()};
    dlg.addEventListener("cancel",e=>{e.preventDefault();requestClose()});
    dlg.addEventListener("keydown",e=>{e.stopPropagation();if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="z"&&!["INPUT","TEXTAREA"].includes(e.target.tagName)){e.preventDefault();(e.shiftKey?redo:undo).click()}});
    const watch=new ResizeObserver(fit); watch.observe(stage);
    dlg.showModal();select(["crop","rotate","grid"].includes(entry)?entry:"pen");rebuild();
    dlg.dataset.entry=entry;
    if(entry==="rotate"){tip.textContent="选择旋转或翻转方向，再将结果保存为新节点。";rotateButton.focus();}
    if(entry==="grid"){tip.textContent="选择宫格规格后拆成节点，裁切边界将覆盖整张源图。";strip.querySelector('[aria-label="宫格规格"]')?.focus();}
    return closed;
  }
  window.CanvasImageEditor={open};
})();

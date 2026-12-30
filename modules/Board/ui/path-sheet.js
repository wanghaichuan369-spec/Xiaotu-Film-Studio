/* Printable blocking plan using the same space and path sampler as the camera. */
(() => {
  "use strict";
  const cameraColor="#bc5438";
  const ink="#283835", muted="#5b6b65", line="#d4d8ca", paper="#f6f4e9";
  const colors=["#167b77","#495daa","#985b88","#778633","#367b9a","#a96732"];
  const timings={uniform:"匀速",ease_in:"缓入",ease_out:"缓出",ease_in_out:"缓入缓出"};
  function routes(shot){
    const stage=shot.stage||{};
    const paths=[{name:"摄影机",o:stage.camera,color:cameraColor,camera:true}];
    for(const [i,o] of (stage.objects||[]).entries())paths.push({name:o.name||"模型",o,color:colors[i%colors.length],camera:false});
    return paths.filter(r=>r.o?.path?.enabled!==false&&r.o?.path?.points?.length>=2);
  }
  function gridStep(unit){
    const base=10**Math.floor(Math.log10(unit));
    return ([1,2,5,10].find(n=>n*base>=unit)||10)*base;
  }
  function draw(canvas,shot,phase,meta={}){
    const rows=routes(shot);
    if(!rows.length)throw new Error("当前镜头还没有启用的运动路线。");
    const objects=shot.stage.objects||[],frame=Math.round(StageAnim.largestFrame(shot.duration)*phase);
    const W=1600,H=1040,ctx=canvas.getContext("2d");
    canvas.width=W;canvas.height=H;ctx.fillStyle=paper;ctx.fillRect(0,0,W,H);
    function text(value,x,y,size,color=ink,weight=450,max=undefined){
      ctx.fillStyle=color;ctx.font=weight+" "+size+"px -apple-system, BlinkMacSystemFont, PingFang SC, sans-serif";
      const str=String(value??"");let label=str;
      if(max&&ctx.measureText(str).width>max){
        while(label.length&&ctx.measureText(label+"…").width>max)label=label.slice(0,-1);
        label+="…";
      }
      ctx.fillText(label,x,y);
    }
    function stroke(points,color,width=2,dash=[]){
      if(points.length<2)return;
      ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);
      points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke();ctx.setLineDash([]);
    }
    function dot(x,y,r,fill,edge,width=2){
      ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);if(fill){ctx.fillStyle=fill;ctx.fill();}
      if(edge){ctx.strokeStyle=edge;ctx.lineWidth=width;ctx.stroke();}
    }
    function arrow(p,q,color,k=7){
      const a=Math.atan2(q.y-p.y,q.x-p.x);
      ctx.beginPath();ctx.moveTo(q.x,q.y);
      ctx.lineTo(q.x-k*Math.cos(a-.65),q.y-k*Math.sin(a-.65));
      ctx.lineTo(q.x-k*Math.cos(a+.65),q.y-k*Math.sin(a+.65));
      ctx.closePath();ctx.fillStyle=color;ctx.fill();
    }
    const map={x:44,y:152,w:1052,h:790};
    const paths=rows.map(r=>StagePaths.polyline(r.o.path,120));
    const points=paths.flat();let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for(const p of points){
      minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);minZ=Math.min(minZ,p.z);maxZ=Math.max(maxZ,p.z);
    }
    const defs=new Map(StageModels.models.map(m=>[m.id,m]));
    const moving=new Set(rows.map(r=>r.o));
    const props=objects.filter(o=>!moving.has(o)).map(o=>({o,m:defs.get(o.model),v:StagePaths.object(o,frame/24)})).filter(p=>p.m&&p.v);
    const padding=Math.max(2,Math.max(maxX-minX,maxZ-minZ)*.6);
    const context={left:minX-padding,right:maxX+padding,near:minZ-padding,far:maxZ+padding};
    for(const {v,m} of props){
      if(v.x<context.left||v.x>context.right||v.z<context.near||v.z>context.far)continue;
      const margin=Math.min(padding*.5,Math.hypot(m.width||0,m.depth||0)*(v.scale||1)/2);
      minX=Math.min(minX,v.x-margin);maxX=Math.max(maxX,v.x+margin);
      minZ=Math.min(minZ,v.z-margin);maxZ=Math.max(maxZ,v.z+margin);
    }
    const midX=(minX+maxX)/2,midZ=(minZ+maxZ)/2;
    const scale=Math.min((map.w-175)/Math.max(3,maxX-minX),(map.h-155)/Math.max(2.5,maxZ-minZ));
    const X=x=>map.x+map.w/2+(x-midX)*scale,Y=z=>map.y+map.h/2-(z-midZ)*scale;
    const plane=p=>({x:X(p.x),y:Y(p.z)});
    const n=String(meta.number||1).padStart(3,"0");
    text("分镜   /   场面调度",48,49,18,muted,600);
    text(n+"    "+(shot.title||"分镜"),46,113,43,ink,620,1040);
    text("运动与机位轨迹",1145,78,32,ink,600);text((meta.project||shot.scene||"")+"   ·   "+shot.duration+" 秒   ·   24 fps",1147,115,18,muted,450,414);
    ctx.fillStyle="#fbfaf3";ctx.fillRect(map.x,map.y,map.w,map.h);
    ctx.save();ctx.beginPath();ctx.rect(map.x,map.y,map.w,map.h);ctx.clip();
    const unit=gridStep(88/scale),gridPixels=unit*scale;
    const offset=value=>((value%gridPixels)+gridPixels)%gridPixels;
    const gridX=map.x+offset(map.w/2-(midX%unit)*scale);
    const gridY=map.y+offset(map.h/2+(midZ%unit)*scale);
    for(let x=gridX;x<=map.x+map.w;x+=gridPixels)stroke([{x,y:map.y},{x,y:map.y+map.h}],line,1);
    for(let y=gridY;y<=map.y+map.h;y+=gridPixels)stroke([{x:map.x,y},{x:map.x+map.w,y}],line,1);
    for(const {o,m,v} of props){
      const x=X(v.x||0),y=Y(v.z||0),w=Math.max(7,(m.width||.5)*(v.scale||1)*scale),h=Math.max(6,(m.depth||.5)*(v.scale||1)*scale);
      ctx.save();ctx.translate(x,y);ctx.rotate((v.ry||0)*Math.PI/180);ctx.fillStyle="#dde1d5";ctx.strokeStyle="#a2aea0";ctx.lineWidth=1;
      ctx.beginPath();if(m.actor)ctx.ellipse(0,0,w/2,h/2,0,0,Math.PI*2);else ctx.rect(-w/2,-h/2,w,h);ctx.fill();ctx.stroke();ctx.restore();
      if(w>25&&x>map.x+4&&x<map.x+map.w-12&&y>map.y+15&&y<map.y+map.h-12)text(o.name||m.label,x+4,y-6,13,"#65726b",450,110);
    }
    // Ground footprints first, then routes and position markers.
    for(const [i,r] of rows.entries()){
      const dots=paths[i].map(plane);if(!dots.length)continue;
      stroke(dots,"#fbfaf3",8);stroke(dots,r.color,4,r.camera?[]:[10,5]);
      for(const f of [.22,.53,.80]){
        const idx=Math.min(dots.length-1,Math.max(1,Math.round(f*(dots.length-1))));
        let j=idx-1;while(j>0&&Math.hypot(dots[idx].x-dots[j].x,dots[idx].y-dots[j].y)<7)j--;
        if(Math.hypot(dots[idx].x-dots[j].x,dots[idx].y-dots[j].y)>1)arrow(dots[j],dots[idx],r.color,13);
      }
      const lo=dots[0],hi=dots[dots.length-1];
      dot(lo.x,lo.y,7,"#fbfaf3",r.color,3);
      ctx.fillStyle=r.color;ctx.fillRect(hi.x-6,hi.y-6,12,12);
      const p=StagePaths.sample(r.o.path,frame);
      if(p){const v=plane(p);dot(v.x,v.y,4,"#fbfaf3",r.color);}
    }
    for(const r of rows.filter(r=>r.camera)){
      const segments=[r.o.path.startFrame,Math.round((r.o.path.startFrame+r.o.path.endFrame)/2),r.o.path.endFrame];
      for(const mark of segments){
        const a=BoardRender.stageProjection(shot,Math.min(1,mark/Math.max(1,StageAnim.largestFrame(shot.duration))),800,450),p=plane(a.camera);
        const d=a.direction,mag=Math.hypot(d.x,d.z);if(mag<1e-4)continue;
        const k=27/mag,tip={x:p.x+d.x*k,y:p.y-d.z*k};
        stroke([p,tip],cameraColor,1.8);arrow(p,tip,cameraColor,7);
      }
    }
    ctx.restore();ctx.lineWidth=1;ctx.strokeStyle=line;ctx.strokeRect(map.x,map.y,map.w,map.h);
    text("俯视图",map.x+16,map.y+30,16,muted,650);
    const gx=map.x+map.w-44,gy=map.y+49;stroke([{x:gx,y:gy+10},{x:gx,y:gy-14}],muted,1.5);arrow({x:gx,y:gy+10},{x:gx,y:gy-14},muted,7);text("+Z",gx-12,gy-20,13,muted,600);
    let y=178;
    text("轨迹清单",1145,y,26,ink,650);y+=36;
    const maxRows=8,count=Math.min(maxRows,rows.length);
    for(let i=0;i<count;i++){
      const r=rows[i],p=r.o.path,dist=StagePaths.length(p),elapsed=(p.endFrame-p.startFrame)/24;
      stroke([{x:1146,y:y+1},{x:1548,y:y+1}],line,1);y+=28;
      dot(1154,y-6,6,r.color);text(r.name,1172,y,20,ink,620,350);y+=24;
      text("F"+p.startFrame+"–"+p.endFrame+"   ·   "+dist.toFixed(2)+" m   ·   均速 "+(dist/elapsed).toFixed(2)+" m/s",1147,y,15,muted);y+=21;
      const target=objects.find(o=>o.id===p.targetId)?.name;
      const aim=p.heading==="target"&&target?"注视 "+target:p.heading==="tangent"?"沿线朝向":"手动朝向";
      text((timings[p.timing]||"匀速")+"   ·   "+aim+(p.marks?.length?"   ·   "+p.marks.length+" 个到点标记":""),1147,y,15,muted,450,408);y+=18;
    }
    if(count<rows.length){text("另有 "+(rows.length-count)+" 条路线，详见可编辑工程。",1147,y+15,15,muted);y+=34;}
    if(rows.length<=4){
      const marks=rows.flatMap(r=>(r.o.path.marks||[]).map(m=>({name:r.name,...m}))).sort((a,b)=>a.frame-b.frame);
      if(marks.length){
        y+=27;text("到点表",1147,y,21,ink,630);y+=28;
        for(const m of marks.slice(0,Math.min(7,Math.floor((907-y)/25)))){text("F"+m.frame+"    "+m.name+"    "+Math.round(m.at*100)+"% 路程",1147,y,16,muted,450,398);y+=25;}
      }
    }
    const cam=rows.find(r=>r.camera);
    if(cam&&y<740){
      const p=cam.o.path,hx=1147,hw=365,hh=75;
      const heights=Array.from({length:97},(_,i)=>StagePaths.sample(p,p.startFrame+(p.endFrame-p.startFrame)*i/96).y);
      const low=Math.floor(Math.min(...heights)*2)/2,high=Math.max(low+.5,Math.ceil(Math.max(...heights)*2)/2);
      y+=36;text("摄影机高度",hx,y,21,ink,630);y+=30;
      text(high+" m",hx+hw+7,y+5,13,muted);text(low+" m",hx+hw+7,y+hh,13,muted);
      for(const level of [y,y+hh])stroke([{x:hx,y:level},{x:hx+hw,y:level}],line,1);
      stroke(heights.map((h,i)=>({x:hx+i/96*hw,y:y+(high-h)/(high-low)*hh})),cameraColor,2.5);
      text("F"+p.startFrame,hx,y+hh+21,14,muted);text("F"+p.endFrame,hx+hw-33,y+hh+21,14,muted);
    }
    const base=map.y+map.h+41,bar=unit*scale;
    stroke([{x:map.x,y:base},{x:map.x+bar,y:base}],ink,3);
    text(Number(unit.toPrecision(3))+" m",map.x,base+23,14,muted,500);
    text("○  起点      ■  终点       ›  行进方向",296,base+3,16,muted,500);
    text("实线  摄影机      虚线  模型      细箭头  镜头朝向",678,base+3,16,muted,500);
    text("布景位置    F"+frame,1147,base+3,16,muted,500);
    return canvas;
  }
  window.PathSheet={draw,hasRoutes:shot=>routes(shot).length>0};
})();

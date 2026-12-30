// Local template tracker. This is the same pixel matcher for the editor's
// Canvas frames and the optional command-line FFmpeg decoder. No model files.
(() => {
  'use strict';
  const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
  const round=x=>Number(x.toFixed(7));
  function inspectFrame(frame){
    const {width:w,height:h,data}=frame||{};
    if(!Number.isInteger(w)||!Number.isInteger(h)||w<4||h<4||!data||data.length!==w*h*4)
      throw Error('无法读取完整的视频画面');
  }
  const validRect=r=>r&&[r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.x>=0&&r.y>=0&&
    r.w>0&&r.h>0&&r.x+r.w<=1+1e-8&&r.y+r.h<=1+1e-8;
  function pixels(frame,r){
    return {cx:(r.x+r.w/2)*frame.width,cy:(r.y+r.h/2)*frame.height,w:r.w*frame.width,h:r.h*frame.height};
  }
  function normalized(f,b){
    const w=round(b.w/f.width),h=round(b.h/f.height);
    return {x:clamp(round((b.cx-b.w/2)/f.width),0,1-w),y:clamp(round((b.cy-b.h/2)/f.height),0,1-h),w,h};
  }
  // Include a narrow context rim to locate a flat but distinct coloured object.
  // The inner samples outnumber the rim, reducing dependence on the background.
  function sampler(size){
    const cols=new Int32Array(size),parts=new Float32Array(size);
    const result=new Float32Array(size*size*3);
    return (f,cx,cy,w,h)=>{
      const pitch=f.width*4,D=f.data;
      for(let i=0;i<size;i++){
        const x=clamp(cx+w*1.10*(i/(size-1)-.5)-.5,0,f.width-1.0001);
        cols[i]=4*(x|0);parts[i]=x-(x|0);
      }
      let at=0;
      for(let j=0;j<size;j++){
        const y=clamp(cy+h*1.10*(j/(size-1)-.5)-.5,0,f.height-1.0001);
        const ty=y-(y|0),first=(y|0)*pitch;
        for(let i=0;i<size;i++){
          const tx=parts[i],k=first+cols[i];
          for(let c=k;c<k+3;c++){
            const top=D[c]+tx*(D[c+4]-D[c]);
            const bottom=D[c+pitch]+tx*(D[c+pitch+4]-D[c+pitch]);
            result[at++]=top+ty*(bottom-top);
          }
        }
      }
      return result;
    };
  }
  function template(patch){
    const centered=new Float32Array(patch.length);
    let sum=0,norm=0;
    for(const v of patch)sum+=v;
    const mean=sum/patch.length;
    for(let i=0;i<patch.length;i++){
      const d=patch[i]-mean;centered[i]=d;norm+=d*d;
    }
    return {centered,mean,norm,sd:Math.sqrt(norm/patch.length)};
  }
  function texture(patch){
    // Distinguish spatial variation from a solid saturated patch.
    let energy=0;
    for(let c=0;c<3;c++){
      let total=0,sq=0;
      for(let i=c;i<patch.length;i+=3){total+=patch[i];sq+=patch[i]*patch[i]}
      energy+=sq-3*total*total/patch.length;
    }
    return Math.sqrt(Math.max(0,energy/patch.length));
  }
  function score(patch,ref){
    let sum=0,sq=0,dot=0;
    for(let i=0;i<patch.length;i++){
      const v=patch[i];sum+=v;sq+=v*v;dot+=v*ref.centered[i];
    }
    const n=patch.length,energy=Math.max(0,sq-sum*sum/n);
    if(energy<n*9)return 0;
    const rho=clamp(dot/Math.sqrt(energy*ref.norm),-1,1);
    const contrast=Math.sqrt(energy/ref.norm);
    const tone=Math.abs(sum/n-ref.mean);
    return Math.max(0,rho) * (.68+.19*Math.min(contrast,1/contrast)+.13*Math.exp(-tone/55));
  }
  function create(frame,rect){
    inspectFrame(frame);
    if(!validRect(rect))throw Error('请先在画面内框选目标');
    let box=pixels(frame,rect),vx=0,vy=0,stopped=false;
    const initial={...box},W=frame.width,H=frame.height;
    if(Math.min(box.w,box.h)<7)throw Error('目标太小，请框大一些，保留有辨识度的边缘');
    const coarse=sampler(10),fine=sampler(18);
    const first=fine(frame,box.cx,box.cy,box.w,box.h);
    if(texture(first)<7)throw Error('所选目标缺少纹理或边缘，请重新框选');
    const anchor=template(first);
    const recent=new Float32Array(first);
    let adaptive=anchor;
    const low=template(coarse(frame,box.cx,box.cy,box.w,box.h));
    function lost(reason,confidence=0){
      stopped=true;
      return {lost:true,reason,confidence:round(clamp(confidence,0,1))};
    }
    function update(f){
      if(stopped)throw Error('跟踪已经停止，请重新框选后继续');
      inspectFrame(f);
      if(f.width!==W||f.height!==H)throw Error('视频尺寸已改变，请重新开始跟踪');
      const px=box.cx+vx,py=box.cy+vy;
      const stride=clamp(Math.round(Math.min(box.w,box.h)*.105),2,7);
      const rx=Math.min(86,Math.max(19,W*.052,box.w*.75,Math.abs(vx)*1.25));
      const ry=Math.min(74,Math.max(16,H*.055,box.h*.75,Math.abs(vy)*1.25));
      const choices=[];
      const fits=(x,y,w,h)=>x>=w/2&&x<=W-w/2&&y>=h/2&&y<=H-h/2&&
        w>=Math.max(6,initial.w*.48)&&w<=initial.w*2.1;
      // Search several scales around the velocity prediction. Keep separate
      // local maxima so that two similar objects cause an explicit warning.
      for(const factor of [1,.92,1.08]){
        const w=box.w*factor,h=box.h*factor;
        for(let j=-Math.ceil(ry/stride);j<=Math.ceil(ry/stride);j++){
          const y=py+j*stride;
          for(let i=-Math.ceil(rx/stride);i<=Math.ceil(rx/stride);i++){
            const x=px+i*stride;
            if(!fits(x,y,w,h))continue;
            const s=score(coarse(f,x,y,w,h),low);
            if(s>.27)choices.push({cx:x,cy:y,w,h,rank:s-.025*Math.hypot(i*stride/rx,j*stride/ry)});
          }
        }
      }
      choices.sort((a,b)=>b.rank-a.rank);
      const distance=(a,b)=>Math.hypot((a.cx-b.cx)/box.w,(a.cy-b.cy)/box.h);
      const candidates=[];
      for(const v of choices){
        if(!candidates.some(o=>distance(o,v)<.38))candidates.push(v);
        if(candidates.length===4)break;
      }
      if(!candidates.length)return lost('目标离开搜索范围，或已被遮挡');
      function refine(seed,step,scales){
        let best=null;
        for(const factor of scales){
          const w=seed.w*factor,h=seed.h*factor;
          for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++){
            const x=seed.cx+i*step,y=seed.cy+j*step;
            if(!fits(x,y,w,h))continue;
            const sample=fine(f,x,y,w,h),base=score(sample,anchor);
            const match=.7*base+.3*score(sample,adaptive);
            const rank=match-.028*Math.hypot((x-px)/rx,(y-py)/ry)-.05*Math.abs(w/box.w-1);
            if(!best||rank>best.rank)best={cx:x,cy:y,w,h,base,match,rank};
          }
        }
        return best;
      }
      const results=candidates.map(v=>refine(v,stride/2,[1,.94,1.06])).filter(Boolean)
        .map(v=>refine(v,Math.max(.45,stride/6),[1,.975,1.025])).filter(Boolean)
        .sort((a,b)=>b.rank-a.rank);
      const best=results[0];
      if(!best)return lost('目标可能已离开画面');
      const patch=fine(f,best.cx,best.cy,best.w,best.h);
      if(best.match<.64||best.base<.55||texture(patch)<5)
        return lost('目标外观变化过大或被遮挡',best.match);
      const alternative=results.find(v=>distance(v,best)>.62);
      if(alternative&&best.rank-alternative.rank<.035&&alternative.match>.62)
        return lost('出现多个相似目标，无法可靠区分',best.match);
      if(best.match>.77){
        for(let i=0;i<recent.length;i++)recent[i]=.84*recent[i]+.16*patch[i];
        adaptive=template(recent);
      }
      vx=.3*vx+.7*(best.cx-box.cx);vy=.3*vy+.7*(best.cy-box.cy);
      box=best;
      return {lost:false,rect:normalized(f,box),confidence:round(best.match)};
    }
    return {update};
  }
  // Rotation is estimated in pixel space. The reference patch never learns
  // from a missing or ambiguous frame. Angles are unwrapped across turns.
  const radians=Math.PI/180;
  const angleDelta=(a,b)=>((a-b+540)%360+360)%360-180;
  function orientedSampler(side){
    const patch=new Float32Array(3*side*side);
    return (frame,cx,cy,w,h,deg)=>{
      const c=Math.cos(deg*radians),s=Math.sin(deg*radians),step=1.06/(side-1);
      const D=frame.data,W=frame.width,L=4*W;
      const sx=c*w*step,sy=s*w*step;
      let k=0;
      for(let j=0;j<side;j++){
        const v=(j*step-.53)*h;
        let u=cx-.53*c*w-s*v-.5,vv=cy-.53*s*w+c*v-.5;
        for(let i=0;i<side;i++,u+=sx,vv+=sy){
          const x=clamp(u,0,W-1.0001),y=clamp(vv,0,frame.height-1.0001);
          const dx=x-(x|0),dy=y-(y|0),start=(y|0)*L+4*(x|0);
          for(let at=start;at<start+3;at++){
            const a=D[at]+dx*(D[at+4]-D[at]),b=D[at+L]+dx*(D[at+L+4]-D[at+L]);
            patch[k++]=a+dy*(b-a);
          }
        }
      }
      return patch;
    };
  }
  const perimeter=()=>Array.from({length:24},(_,i)=>{
    const t=(i%6)/6;
    return [{x:t,y:0},{x:1,y:t},{x:1-t,y:1},{x:0,y:1-t}][Math.floor(i/6)];
  });
  // Trace local edges along fixed directions in object coordinates. Preserve
  // vertex correspondence across time and use the caller's contour as a prior.
  function outlineModel(frame,box,points,core){
    const auto=!points, contour=points||perimeter();
    if(!core.validPolygon(contour))throw Error('初始轮廓无效，请先调整顶点');
    const rays=contour.map(({x,y})=>({x:x-.5,y:y-.5,r:1,ref:null}));
    function trace(f,b,initial,recovered){
      const c=Math.cos(b.rot*radians),s=Math.sin(b.rot*radians),data=f.data;
      // Estimate local foreground vs background colour distributions from
      // the centre and an outside rim. A full radial profile is much less
      // likely than a single gradient to latch on to a painted interior edge.
      const fg=new Float32Array(4096),bg=new Float32Array(4096);
      const bin=(v)=>Math.max(0,Math.min(15,v>>4));
      for(let i=-17;i<=17;i++)for(let j=-17;j<=17;j++){
        const x=i/26,y=j/26;
        const hist=(x*x+y*y<.09)?fg:Math.max(Math.abs(x),Math.abs(y))>.53?bg:null;
        if(!hist)continue;
        const px=clamp(Math.floor(b.cx+c*x*b.w-s*y*b.h),0,f.width-1);
        const py=clamp(Math.floor(b.cy+s*x*b.w+c*y*b.h),0,f.height-1);
        const idx=4*(py*f.width+px),r=bin(data[idx]),g=bin(data[idx+1]),v=bin(data[idx+2]);
        for(let p=-1;p<=1;p++)for(let q=-1;q<=1;q++)for(let u=-1;u<=1;u++){
          if(r+p<0||r+p>15||g+q<0||g+q>15||v+u<0||v+u>15)continue;
          hist[(r+p)*256+(g+q)*16+v+u]+=1/(1+2*(p*p+q*q+u*u));
        }
      }
      const odds=([r,g,v])=>{
        const id=256*bin(r)+16*bin(g)+bin(v);
        return (fg[id]-bg[id])/(fg[id]+bg[id]+1);
      };
      const samples=rays.map(ray=>{
        const dx=ray.x*b.w*c-ray.y*b.h*s,dy=ray.y*b.h*c+ray.x*b.w*s;
        const len=Math.hypot(dx,dy);
        if(len<3)return {r:1,trust:0};
        // Average three samples across the normal to reject individual pixels.
        function colour(t){
          let r=0,g=0,blue=0;
          for(let i=-1;i<=1;i++){
            const x=clamp((b.cx+t*dx+i*dy/len)|0,0,f.width-1);
            const y=clamp((b.cy+t*dy-i*dx/len)|0,0,f.height-1);
            const a=(y*f.width+x)*4;
            r+=data[a];g+=data[a+1];blue+=data[a+2];
          }
          return [r/3,g/3,blue/3];
        }
        const dist=(x,y)=>Math.hypot(x[0]-y[0],x[1]-y[1],x[2]-y[2]);
        const width=clamp(1.45/len,.026,.12);
        const prior=recovered?ray.original:ray.r;
        const span=(initial||recovered) ? .56 : .29;
        const limit=Math.min(1.3,.5/Math.max(Math.abs(ray.x),Math.abs(ray.y)));
        let best=-Infinity,r=prior,edge=0;
        const outside=colour(1.14);
        let profile=0;
        for(let i=0;i<=48;i++){
          const t=limit-i*.016;
          if(t<.36)break;
          profile-=odds(colour(t+.008));
          if(Math.abs(t-prior)>span+.02)continue;
          const inside=colour(t-width),beyond=colour(t+width);
          const gradient=dist(inside,beyond);
          const reference=ray.ref?dist(ray.ref[0],inside)+dist(ray.ref[1],beyond):dist(beyond,outside);
          const value=Math.min(gradient,170)*.55-reference*(ray.ref ? .17 : .20)+profile*13-
            Math.abs(t-prior)*(initial?50:85)-Math.abs(t-1)*16;
          if(value>best){best=value;r=t;edge=gradient}
        }
        if(initial&&!auto)r=1;
        else if(best<3||edge<8)r=prior;
        else if(!initial&&!recovered)r=.13*prior+.87*r;
        if(initial){
          ray.ref=[colour(r-width),colour(r+width)];
          ray.original=r;
        }
        return {r:Math.min(limit,r),trust:best>12&&edge>23?1:0};
      });
      const make=(factor)=>rays.map((q,i)=>{
        const r=q.r+(samples[i].r-q.r)*factor;
        return {x:round(clamp(.5+q.x*r,0,1)),y:round(clamp(.5+q.y*r,0,1))};
      });
      let factor=1,shape=make(1);
      while(factor>.05&&!core.validPolygon(shape)){factor*=.5;shape=make(factor)}
      if(!core.validPolygon(shape)){shape=make(0);factor=0}
      rays.forEach((q,i)=>q.r+=(samples[i].r-q.r)*factor);
      return {shape,trust:samples.reduce((v,a)=>v+a.trust,0)/samples.length};
    }
    const seed=trace(frame,box,true,false);
    return {points:auto?seed.shape:contour.map(p=>({...p})),trace};
  }

  // Reduce background leakage: the changing outline and the rectangular
  // crop corners are less stable than the central surface of the object.
  function weightedRef(patch){
    const side=Math.sqrt(patch.length/3),weights=new Float32Array(patch.length);
    const factors=new Float32Array(patch.length);
    let mass=0,total=0,norm=0;
    for(let i=0;i<patch.length;i++){
      const k=Math.floor(i/3),x=(k%side)/(side-1)-.5,y=Math.floor(k/side)/(side-1)-.5;
      const w=.045+.955*Math.exp(-20*(x*x+y*y)**1.60);
      weights[i]=w;mass+=w;total+=w*patch[i];
    }
    const mean=total/mass;
    for(let i=0;i<patch.length;i++){
      factors[i]=weights[i]*(patch[i]-mean);
      norm+=factors[i]*(patch[i]-mean);
    }
    return {weights,factors,mass,mean,norm};
  }
  function fitScore(patch,ref){
    let sum=0,sq=0,dot=0;
    for(let i=0;i<patch.length;i++){
      const v=patch[i],s=v*ref.weights[i];
      sum+=s;sq+=v*s;dot+=v*ref.factors[i];
    }
    const energy=sq-sum*sum/ref.mass;
    if(energy<=ref.mass*9||ref.norm<1)return 0;
    const similarity=clamp(dot/Math.sqrt(energy*ref.norm),0,1);
    const ratio=Math.sqrt(energy/ref.norm);
    return similarity*(.68+.19*Math.min(ratio,1/ratio)+.13*Math.exp(-Math.abs(sum/ref.mass-ref.mean)/55));
  }
  // Exclusive association. A spatial cluster is one physical observation
  // even if it was proposed by several independent templates. With at most
  // eight identities, exact subset DP is small; an unassigned row scores 0.
  function assignExclusive(matrix, forbidRow=-1, forbidColumn=-1){
    const n=matrix.length,m=matrix[0]?.length||0;
    if(n>8||matrix.some(r=>r.length!==m))throw Error('跟踪关联矩阵无效');
    const size=1<<n;
    const best=new Float64Array(size);best.fill(-Infinity);best[0]=0;
    const paths=new Array(size);paths[0]=new Array(n).fill(-1);
    for(let col=0;col<m;col++){
      // Descending order prevents consuming the same column twice.
      for(let mask=size-1;mask>=0;mask--){
        if(!paths[mask])continue;
        for(let row=0;row<n;row++){
          if((mask&(1<<row))||(row===forbidRow&&col===forbidColumn))continue;
          const gain=matrix[row][col];
          if(!(gain>0)||!Number.isFinite(gain))continue;
          const next=mask|(1<<row),v=best[mask]+gain;
          if(v>best[next]){
            best[next]=v;
            paths[next]=paths[mask].slice();
            paths[next][row]=col;
          }
        }
      }
    }
    let winner=0;
    for(let i=1;i<size;i++)if(best[i]>best[winner])winner=i;
    return {score:best[winner],columns:paths[winner]};
  }

  function separation(a,b){
    return Math.hypot((a.cx-b.cx)/Math.max(1,(a.w+b.w)/2),(a.cy-b.cy)/Math.max(1,(a.h+b.h)/2));
  }
  function overlap(a,b){
    const w=Math.max(0,Math.min(a.cx+a.w/2,b.cx+b.w/2)-Math.max(a.cx-a.w/2,b.cx-b.w/2));
    const h=Math.max(0,Math.min(a.cy+a.h/2,b.cy+b.h/2)-Math.max(a.cy-a.h/2,b.cy-b.h/2));
    return w*h/(a.w*a.h+b.w*b.h-w*h);
  }
  const sameSpot=(a,b)=>separation(a,b)<.38||overlap(a,b)>.48;
  // An immutable seed colour distribution complements oriented texture.
  // Each identity retains its own template and motion history across gaps.
  function colourSignature(data){
    const h=new Float32Array(216);
    let count=0;
    for(let j=2;j<16;j++)for(let i=2;i<16;i++){
      const k=(j*18+i)*3;
      const idx=Math.floor(data[k]/43)*36+Math.floor(data[k+1]/43)*6+Math.floor(data[k+2]/43);
      h[idx]++;count++;
    }
    for(let i=0;i<h.length;i++)h[i]=Math.sqrt(h[i]/count);
    return h;
  }
  function affinity(a,b){
    let s=0;
    for(let i=0;i<a.length;i++)s+=a[i]*b[i];
    return Math.min(1,s);
  }
  // A 6x6 map of local colour/detail in object coordinates distinguishes
  // targets with similar silhouettes. Retain spatial information which would
  // disappear in a global histogram. All references are local to this run.
  function identityCells(patch){
    const cells=new Float32Array(108);
    for(let y=0;y<18;y++)for(let x=0;x<18;x++){
      const at=3*(Math.floor(y/3)*6+Math.floor(x/3)),src=(18*y+x)*3;
      for(let c=0;c<3;c++)cells[at+c]+=patch[src+c]/9;
    }
    return cells;
  }
  function identityView(frame,rect){
    const b=pixels(frame,rect),angle=rect.rotation||0;
    const read=size=>orientedSampler(size)(frame,b.cx,b.cy,b.w,b.h,angle);
    const data=read(18);
    if(Math.min(b.w,b.h)<7||texture(data)<7)return null;
    return {low:weightedRef(read(8)),fine:weightedRef(data),colour:colourSignature(data),
      cells:identityCells(data),rot:angle};
  }
  function distinction(own,other,observed){
    // Project only onto the parts that differ in the two seed views.
    // Ignore the outside rim, where motion tends to expose new background.
    let energy=0,delta=0;
    for(let y=1;y<5;y++)for(let x=1;x<5;x++){
      const i=(6*y+x)*3;
      const u=own[i]-other[i],v=own[i+1]-other[i+1],w=own[i+2]-other[i+2];
      const mid=(u+v+w)/3;
      const residual=(observed[i]+observed[i+1]+observed[i+2]-
        (own[i]+own[i+1]+own[i+2]+other[i]+other[i+1]+other[i+2])/2)/3;
      // Chromatic contrast is more repeatable than exposure at a moving edge.
      const e=(u-mid)**2+(v-mid)**2+(w-mid)**2;
      if(e<625)continue;
      const weight=Math.min(1,e/3200);
      for(let c=i;c<i+3;c++){
        const d=own[c]-other[c]-mid;
        energy+=d*d*weight;
        delta+=(2*(observed[c]-residual)-own[c]-other[c])*d*weight;
      }
    }
    return {contrast:Math.sqrt(energy),evidence:energy?clamp(delta/energy,-1,1):0};
  }
  function identityCost(rows,i,edge){
    const r=rows[i];
    let evidence=0,similar=false,indistinguishable=false;
    for(let j=0;j<rows.length;j++){
      if(i===j)continue;
      const other=rows[j];
      const related=affinity(r.model.reference.colour,other.model.reference.colour);
      if(related<.66)continue;
      const d=distinction(r.model.reference.cells,other.model.reference.cells,edge.cells);
      similar=true;
      if(d.contrast<48){indistinguishable=true;continue}
      if(!evidence||d.evidence<evidence)evidence=d.evidence;
    }
    if(!similar)return edge;
    // A long gap destroys the reliability of the velocity prior. If two
    // templates look identical, wait for a manual lock instead of guessing.
    if(r.longGap&&indistinguishable)return null;
    // Negative colour evidence on its own may be a one-frame illumination
    // change. Require weak texture as well before excluding the hypothesis.
    if(evidence<-.58 && r.missing && edge.appearance<.79)return null;
    const bonus=Math.max(-.022,(r.missing ? .082 : .035)*evidence);
    return {...edge,score:edge.score+bonus,uncertain:evidence!==0&&evidence<.02};
  }

  function decideMany(frame,rows,candidates,occupied){
    const groups=[];
    for(const box of candidates.sort((a,b)=>b.rank-a.rank)){
      if(occupied.some(other=>sameSpot(box,other)))continue;
      let group=groups.find(g=>sameSpot(g[0],box));
      if(!group){group=[];groups.push(group)}
      group.push(box);
    }
    // Compare each identity with all pooled proposals, not just its own
    // winner. Trim motion extrapolation after a long period out of sight.
    const links=rows.map((r,i)=>groups.map(group=>{
      let edge=null;
      for(const box of group){
        const candidate=r.model.evaluate(frame,box,r.missing,r.proposal,r.longGap);
        const c=candidate&&identityCost(rows,i,candidate);
        if(c&&(!edge||edge.score<c.score))edge=c;
      }
      return edge;
    }));
    const weights=links.map((edges,i)=>edges.map(e=>e?Math.max(0,e.score-(rows[i].missing ? .65 : .58)):0));
    const optimum=assignExclusive(weights);
    const choices=rows.map((r,i)=>{
      const j=optimum.columns[i],weakest=r.longGap ? .062 : r.missing ? .052 : .025;
      if(j<0){
        const contested=weights[i].some(v=>v>0);
        return {lost:true,conflict:contested,confidence:0,reason:contested?
          '多个目标争用同一位置，等待身份确认':'未找到可靠目标，可能被遮挡或离开画面'};
      }
      const choice=links[i][j];
      const next=assignExclusive(weights,i,j);
      const margin=optimum.score-next.score;
      const rival=links[i].some((candidate,col)=>col!==j && candidate &&
        separation(candidate.box,choice.box)>.52&&candidate.appearance>choice.appearance-.035);
      const competing=links.some((other,k)=>k!==i&&other[j]&&other[j].appearance>choice.appearance-.035);
      if(margin<weakest || (r.missing && rival && margin<.085) ||
         (competing && margin<.065))
        return {lost:true,conflict:true,confidence:choice.confidence,reason:'身份关联不明确，已暂停此目标以免串位'};
      return {...choice,margin,conflict:false};
    });
    // Guard against split peaks in the same object and avoid updating the
    // long-lived appearance model with pixels of a crossing neighbour.
    const conflicts=new Set();
    for(let i=0;i<choices.length;i++)for(let j=i+1;j<choices.length;j++){
      const a=choices[i],b=choices[j];
      if(!a.box||!b.box)continue;
      if(overlap(a.box,b.box)>.08)a.near=b.near=true;
      if(sameSpot(a.box,b.box)){
        if(a.appearance-b.appearance<.085)conflicts.add(i);
        if(b.appearance-a.appearance<.085)conflicts.add(j);
      }
    }
    for(const i of conflicts){
      choices[i]={lost:true,conflict:true,confidence:choices[i].confidence,reason:'目标交叉，无法确认独立位置'};
    }
    return choices;
  }
  async function followManyFrames(opts){
    const {frameAt,targets,start,end,fps=6,signal,onProgress,reidentify=true,reserved=[]}=opts;
    if(!Array.isArray(targets)||targets.length<1||targets.length>8||
        new Set(targets.map(t=>t?.id)).size!==targets.length||targets.some(t=>!t||typeof t.id!=='string'||!t.id))
      throw Error('请为 1 至 8 个不同的目标指定独立编号');
    if(![start,end,fps].every(Number.isFinite)||start<0||end<=start||fps<1||fps>12)
      throw Error('请设置有效的跟踪范围和采样频率');
    const count=Math.ceil((end-start)*fps-1e-9);
    if(count<1||count>3600)throw Error('每次最多 3600 个采样间隔，请分段处理');
    const C=globalThis.FilmCore||(typeof require==='function'?require('./core.js'):null);
    const timeline=new Set(Array.from({length:count+1},(_,i)=>i===count?end:start+i/fps));
    const regular=new Set(timeline);
    const rows=targets.map(t=>{
      const anchors=t.anchors||[];
      if(!Array.isArray(anchors)||!anchors.every((a,i)=>C.validIdentityAnchor(a,t.points)&&(!i||a.time>anchors[i-1].time)))
        throw Error('身份参考帧格式、顶点数或时间顺序无效');
      if(t.seedMissing&&!anchors.length)throw Error('停用时段内重算需要先锁定一个清晰参考帧');
      for(const a of anchors)if(a.time>=start&&a.time<=end)timeline.add(a.time);
      return {id:t.id,seed:t,anchors,at:new Map(anchors.map(a=>[a.time,a])),references:[],
        missing:0,proposal:null,loss:null,out:{id:t.id,keys:[],gaps:[],warnings:[],recovered:[]}};
    });
    // Only explicit, nearby reference frames are read outside a local pass.
    // The pass never changes these frames, nor learns from unconfirmed poses.
    const lookups=new Map();
    for(const r of rows){
      const near=r.anchors.filter(a=>a.time<start||a.time>end||r.seed.seedMissing)
        .sort((a,b)=>Math.abs(a.time-start)-Math.abs(b.time-start)).slice(0,4);
      for(const a of near){
        if(!lookups.has(a.time))lookups.set(a.time,[]);
        lookups.get(a.time).push({a,r});
      }
    }
    for(const [time,requests] of [...lookups].sort(([a],[b])=>a-b)){
      check(signal);
      const f=await frameAt(time,signal);check(signal);inspectFrame(f);
      for(const {a,r} of requests){
        const ref=identityView(f,a);
        if(!ref)continue;
        r.references.push({a,ref});
        if(r.seed.seedMissing&&(!r.bootstrap||Math.abs(a.time-start)<Math.abs(r.bootstrap.a.time-start)))
          r.bootstrap={a,f};
      }
    }
    function referenceSet(r,time){
      const last=r.anchors.filter(a=>a.kind==='relink'&&a.time<=time).at(-1)?.time??-Infinity;
      return r.references.filter(({a})=>a.time>=last&&(a.kind==='lock'||a.time<=time)).slice(-4).map(x=>x.ref);
    }
    function confirm(r,frame,time,anchor){
      const {x,y,w,h,rotation=0}=anchor;
      const points=anchor.points||r.out.keys.at(-1)?.points||r.out.points;
      // An explicit point wins over any appearance or motion estimate.
      // Relaunching the motion model also discards stale extrapolation.
      try{
        r.model=motionModel(frame,anchor,points);
        r.references.push({a:anchor,ref:r.model.reference});
        r.model.setLocks(referenceSet(r,time));
        r.stopped=false;
      }catch(e){
        // Exact geometry remains available even for a low-texture manual key.
        r.out.warnings.push({time,reason:'参考帧纹理不足，仅锁定位置，请在后续清晰帧重新关联',confidence:0});
      }
      if(r.loss&&r.loss.time<time)r.out.gaps.push({start:r.loss.time,end:time});
      r.loss=r.proposal=null;r.missing=0;r.longGap=r.exited=false;
      r.state='tracking';r.confidence=1;r.streak=0;
      r.out.keys.push({time,x,y,w,h,rotation,points});
    }
    for(const time of [...timeline].sort((a,b)=>a-b)){
      check(signal);
      const f=await frameAt(time,signal);
      check(signal);inspectFrame(f);
      if(time===start){
        for(const r of rows){
          try{
            const fixed=r.at.get(time);
            const rect=fixed||r.seed.rect,points=fixed?.points||r.seed.points;
            const missing=r.seed.seedMissing&&!fixed;
            if(missing&&!r.bootstrap)throw Error('身份参考帧缺少纹理，请选清晰位置重新关联');
            const source=missing?r.bootstrap.f:f,roi=missing?r.bootstrap.a:rect;
            r.model=motionModel(source,roi,points);
            if(fixed)r.references.push({a:fixed,ref:r.model.reference});
            r.model.setLocks(referenceSet(r,time));
            delete r.bootstrap;
            r.out.points=r.model.points;
            const {x,y,w,h,rotation=0}=rect;
            r.out.keys.push({time,x,y,w,h,rotation,points:points||r.out.points});
            r.state=missing?'lost':'tracking';r.confidence=missing?0:1;
            if(missing){
              r.missing=1;r.longGap=true;
              r.loss={time,reason:'从停用区间开始，用锁定帧搜索',confidence:0};
              r.out.warnings.push({...r.loss});
            }
          }catch(e){r.out={id:r.id,error:e.message};r.state='error';r.confidence=0}
        }
        const usable=rows.filter(r=>r.model&&!r.missing);
        if(!rows.some(r=>r.model))return {results:rows.map(r=>r.out)};
        for(const [i,r] of usable.entries())for(const o of usable.slice(i+1)){
          if(overlap(pixels(f,r.out.keys[0]),pixels(f,o.out.keys[0]))>.66)
            throw Error('起始框重合过多，请在目标分开时分别框选后跟踪');
        }
      }else{
        const occupied=reserved.filter(t=>C.hotspotActive(t.track,time)).map(t=>pixels(f,C.hotspotRect(t.track,time)));
        const active=[],pool=[];
        for(const r of rows){
          if(!r.model)continue;
          const anchor=r.at.get(time);
          if(anchor){
            const b=pixels(f,anchor);
            if(occupied.some(other=>overlap(b,other)>.75))throw Error('同一时刻的身份参考位置冲突，请先复核锁定帧');
            occupied.push(b);confirm(r,f,time,anchor);
          }else if(regular.has(time)&&!r.stopped)active.push(r);
        }
        for(const row of active){
          const hits=row.model.match(f,row.missing,row.proposal,true,row.longGap);
          pool.push(...hits);
          if(row.missing&&typeof setTimeout==='function')await new Promise(resolve=>setTimeout(resolve,0));
          check(signal);
        }
        const choices=decideMany(f,active,pool,occupied);
        for(let i=0;i<active.length;i++){
          const r=active[i],out=r.out,hit=choices[i];
          const confirmations=r.longGap?3:2;
          if(hit.lost || (r.missing&&(r.streak||0)+1<confirmations)){
            if(!r.missing){
              r.exited=r.model.nearBoundary();
              const reason=hit.conflict?hit.reason:r.exited?'接近画面边缘后失去目标，等待重新入画':hit.reason;
              r.loss={time,reason,confidence:hit.confidence};
              out.warnings.push({...r.loss});
            }
            r.confidence=hit.confidence;r.missing++;
            r.longGap=r.longGap||r.exited||time-r.loss.time>=1.5;
            r.streak=hit.lost?0:(r.streak||0)+1;
            r.state=hit.conflict?'conflict':'lost';
            r.proposal=hit.lost?null:hit.box;
            if(!reidentify)r.stopped=true;
            continue;
          }
          r.confidence=hit.confidence;
          const resumed=!!r.missing;
          if(resumed){
            out.gaps.push({start:r.loss.time,end:time});
            out.recovered.push({time,confidence:hit.confidence,reason:r.exited?'重新入画后连续确认':r.longGap?'长期遮挡后连续确认':'交叉后连续确认'});
            r.proposal=r.loss=null;r.missing=r.streak=0;r.longGap=r.exited=false;
          }
          const clean=!hit.near&&!hit.uncertain&&hit.margin>.09&&
            !occupied.some(b=>overlap(hit.box,b)>.06);
          const d=r.model.accept(f,hit,resumed,clean);
          const weak=hit.uncertain||hit.confidence<.74||d.trust<.30||hit.margin<.065;
          if(weak)out.warnings.push({time,confidence:hit.confidence,reason:hit.uncertain||hit.margin<.065?'交叉位置接近，请核对身份':
            d.trust<.30?'部分轮廓边缘不清':'外观匹配偏低'});
          out.keys.push({time,...d.rect,points:d.points});
          r.state=resumed?'recovered':weak?'weak':'tracking';
        }
      }
      onProgress?.({time,progress:(time-start)/(end-start),targets:rows.map(r=>{
        const last=r.out.keys?.at(-1);
        return {id:r.id,state:r.state,rect:last||r.seed.rect,points:last?.points,confidence:r.confidence,error:r.out.error};
      })});
      check(signal);
    }
    for(const r of rows)if(!r.out.error){
      if(r.seed.seedMissing&&r.out.keys.length===1){r.out={id:r.id,error:'区间内身份未恢复，保留原轨迹'};continue}
      if(r.loss&&r.loss.time<end)r.out.gaps.push({start:r.loss.time,end});
      r.out.lastTime=r.out.keys.at(-1).time;
      r.out.lost=r.loss;
    }
    return {results:rows.map(r=>r.out)};
  }

  function motionModel(frame,rect,points){
    inspectFrame(frame);
    const core=globalThis.FilmCore||(typeof require==='function'?require('./core.js'):null);
    if(!core||!validRect(rect)||!Number.isFinite(rect.rotation??0))throw Error('起始框无效，请重新框选');
    const W=frame.width,H=frame.height;
    let box={...pixels(frame,rect),rot:rect.rotation||0},vx=0,vy=0,spin=0;
    const first={...box};
    if(Math.min(first.w,first.h)<7)throw Error('目标太小，请框大一些，保留有辨识度的边缘');
    const coarse=orientedSampler(8),fine=orientedSampler(18);
    const patch=(sample,f,b)=>sample(f,b.cx,b.cy,b.w,b.h,b.rot);
    const base=patch(fine,frame,box);
    if(texture(base)<7)throw Error('所选目标缺少纹理或边缘，请重新框选');
    const seedColour=colourSignature(base);
    const anchor=weightedRef(base),recent=new Float32Array(base);
    const low=weightedRef(patch(coarse,frame,box)),outline=outlineModel(frame,box,points,core);
    // Lock views are immutable. Distinct well-separated high quality views
    // form a small bounded memory; never update it during crossings.
    const reference={fine:anchor,low,colour:seedColour,cells:identityCells(base),rot:box.rot};
    let adaptive=anchor,locks=[],memory=[],cleanSteps=0;
    function setLocks(refs){locks=refs.filter(Boolean).slice(-4)}
    function nearBoundary(){
      const edge=Math.min(box.cx-box.w/2,W-box.cx-box.w/2,box.cy-box.h/2,H-box.cy-box.h/2);
      return edge<Math.max(4,Math.hypot(box.w,box.h)*.12);
    }
    const fits=(x,y,w,h)=>x>=w/2&&y>=h/2&&x<=W-w/2&&y<=H-h/2&&
      Math.min(w,h)>=6&&w>=first.w*.45&&w<=first.w*2.15;
    function match(f,missing,proposal,collect=false,longGap=false){
      inspectFrame(f);
      if(f.width!==W||f.height!==H)throw Error('视频尺寸已改变，请从新镜头重新跟踪');
      const global=missing>0;
      const ref=proposal||box;
      const px=ref.cx+vx,py=ref.cy+vy,angle=ref.rot+spin;
      const stride=global?Math.max(6,Math.round(Math.min(ref.w,ref.h)*.15)):
        clamp(Math.round(Math.min(ref.w,ref.h)*.10),2,8);
      const rx=Math.min(100,Math.max(18,W*.055,ref.w*.77,Math.abs(vx)*1.5));
      const ry=Math.min(90,Math.max(16,H*.055,ref.h*.8,Math.abs(vy)*1.5));
      const support=[];
      // Re-identification searches the whole frame, including locations far
      // outside the local motion gate, over multiple orientations and scales.
      const views=collect?[...locks,...(longGap?memory:[])]:[];
      const angles=global&&longGap&&proposal?[0,-14,14,-30,30,-50,50]:global?[0,-15,15,-30,30,-50,50,-75,75,-105,105,-135,135,160,180,-160]:[0,-12,12,-24,24];
      if(global&&collect){
        for(const d of locks){
          const diff=angleDelta(d.rot,angle);
          if(!angles.some(a=>Math.abs(angleDelta(a,diff))<6))angles.push(diff);
        }
      }
      for (const scale of (global?(longGap&&!proposal?[1,.8,1.25,.63,1.55]:[1,.8,1.25]):[1,.91,1.10])){
        const w=ref.w*scale,h=ref.h*scale;
        const x0=global?w/2:px-Math.ceil(rx/stride)*stride;
        const y0=global?h/2:py-Math.ceil(ry/stride)*stride;
        const x1=global?W-w/2:px+rx,y1=global?H-h/2:py+ry;
        for(const delta of angles){
          const rot=angle+delta;
          for(let cy=y0;cy<=y1;cy+=stride)for(let cx=x0;cx<=x1;cx+=stride){
            if(!fits(cx,cy,w,h))continue;
            const sample=coarse(f,cx,cy,w,h,rot);
            let similarity=fitScore(sample,low);
            if(collect && (global||locks.length) && similarity>.24 && similarity<.72){
              for(const view of views)similarity=Math.max(similarity,fitScore(sample,view.low));
            }
            if(similarity<.36)continue;
            if(!global)similarity-=.032*Math.hypot((cx-px)/rx,(cy-py)/ry)+.001*Math.abs(delta);
            support.push({cx,cy,w,h,rot,rank:similarity});
          }
        }
      }
      const distance=(a,b)=>Math.hypot((a.cx-b.cx)/ref.w,(a.cy-b.cy)/ref.h);
      const seeds=[];
      for(const v of support.sort((a,b)=>b.rank-a.rank)){
        if(!seeds.some(o=>distance(v,o)<.32&&Math.abs(angleDelta(v.rot,o.rot))<35))seeds.push(v);
        if(seeds.length===(global?10:5))break;
      }
      if(!global&&fits(px,py,ref.w,ref.h))seeds.push({cx:px,cy:py,w:ref.w,h:ref.h,rot:angle});
      function refine(seed){
        let best=null;
        function consider(cx,cy,w,h,rot){
          if(!fits(cx,cy,w,h))return;
          const data=fine(f,cx,cy,w,h,rot);
          let base=fitScore(data,anchor);
          for(const ref of views)base=Math.max(base,fitScore(data,ref.fine));
          const sim=.76*base+.24*fitScore(data,adaptive);
          const rank=sim-(global?0:.027*Math.hypot((cx-px)/rx,(cy-py)/ry)+
            .0008*Math.abs(angleDelta(rot,angle))+.04*Math.abs(w/ref.w-1));
          if(!best||rank>best.rank)best={cx,cy,w,h,rot,base,sim,rank};
        }
        consider(seed.cx,seed.cy,seed.w,seed.h,seed.rot);
        for(const step of [1,.5,.25,.12]){
          let b=best;
          if(!b)break;
          for(const q of [-1,0,1])for(const z of [-1,0,1])
            consider(b.cx,b.cy,b.w*(1+z*.095*step),b.h*(1+z*.095*step),b.rot+q*step*10);
          b=best;
          for(const i of [-1,0,1])for(const j of [-1,0,1])
            consider(b.cx+i*step*stride*.7,b.cy+j*step*stride*.7,b.w,b.h,b.rot);
        }
        return best;
      }
      const results=seeds.map(refine).filter(Boolean).sort((a,b)=>b.rank-a.rank);
      if(collect)return results.filter(v=>v.sim>=.52&&v.base>=.45);
      const best=results[0],similarity=best?.sim||0;
      const fail=reason=>({lost:true,reason,confidence:round(similarity)});
      if(!best||best.sim<(missing ? .73 : .635)||best.base<(missing ? .69 : .54)||
        texture(patch(fine,f,best))<5)return fail('目标被遮挡或外观匹配不足');
      const rival=results.find(v=>distance(v,best)>.56);
      if(rival&&rival.sim>.61){
        // Don't let the coarse grid favour a duplicate merely because its
        // centre landed nearer a sample. Refit the other position with the
        // winner's scale and rotation, also during the confirmation search.
        const other=missing?refine({...best,cx:rival.cx,cy:rival.cy}):null;
        const second=other&&distance(other,best)>.56&&other.rank>rival.rank?other:rival;
        if(best.rank-second.rank<(missing ? .10 : .04)||(missing&&second.sim>.90))
          return fail('相似目标无法区分');
      }
      if(proposal&&distance(proposal,best)>1.05)return fail('重现位置不连续');
      best.rot=box.rot+angleDelta(best.rot,box.rot);
      return {box:best,confidence:round(similarity),lost:false};
    }
    function evaluate(f,candidate,missing,proposal,longGap=false){
      const horizon=Math.min(10,missing+1);
      const {cx,cy,w,h}=candidate;
      const scale=w/box.w,rot=box.rot+angleDelta(candidate.rot,box.rot);
      if(!fits(cx,cy,w,h)||Math.abs(Math.log((w/h)/(first.w/first.h)))>.55)return null;
      const dist=Math.hypot((cx-box.cx-vx*horizon)/box.w,(cy-box.cy-vy*horizon)/box.h);
      if((!missing && (dist>1.45||scale<.66||scale>1.48)) ||
        (proposal && (separation(proposal,candidate)>1.12||Math.abs(angleDelta(rot,proposal.rot))>50)))return null;
      const data=patch(fine,f,candidate);
      const original=fitScore(data,anchor);
      let anchorSim=original;
      const signature=colourSignature(data);
      let colour=affinity(seedColour,signature);
      for(const ref of locks){
        anchorSim=Math.max(anchorSim,fitScore(data,ref.fine));
        colour=Math.max(colour,affinity(ref.colour,signature));
      }
      const lockedSim=anchorSim;
      if(longGap)for(const ref of memory)anchorSim=Math.max(anchorSim,.96*fitScore(data,ref.fine));
      if(longGap&&lockedSim<.59)return null;
      const sim=.76*anchorSim+.24*fitScore(data,adaptive);
      if(sim<(missing ? .72:.62)||anchorSim<(missing ? .675:.54)||texture(data)<5)return null;
      if(colour<(missing ? .50:.34))return null;
      const appearance=.70*sim+.30*colour;
      const motion=Math.exp(-1.8*dist/(1+missing*.32)-Math.abs(Math.log(scale))-.009*Math.abs(angleDelta(rot,box.rot+spin)));
      const prior=longGap ? .014 : missing ? .09:.19;
      const score=(1-prior)*appearance+prior*motion;
      return {box:{cx,cy,w,h,rot},appearance,score,confidence:round(appearance),cells:identityCells(data)};
    }
    function accept(f,hit,recovered,learn=true){
      const next=hit.box;
      if(recovered)vx=vy=spin=0;
      else{
        vx=.25*vx+.75*(next.cx-box.cx);vy=.25*vy+.75*(next.cy-box.cy);
        spin=clamp(.35*spin+.65*(next.rot-box.rot),-30,30);
      }
      if(learn&&hit.confidence>.78){
        const data=patch(fine,f,next);
        for(let i=0;i<data.length;i++)recent[i]=.86*recent[i]+.14*data[i];
        adaptive=weightedRef(recent);
      }
      if(learn&&!recovered&&hit.cells&&hit.confidence>.805&&++cleanSteps%4===0){
        const ref=identityView(f,{...normalized(f,next),rotation:next.rot});
        if(ref){memory.push(ref);if(memory.length>3)memory.shift()}
      }
      box=next;
      const {shape,trust}=outline.trace(f,box,false,recovered);
      return {rect:{...normalized(f,box),rotation:round(box.rot)},points:shape,trust};
    }
    return {points:outline.points,match,accept,evaluate,nearBoundary,setLocks,reference,hasLocks:()=>locks.length>0};
  }

  async function enhanced({frameAt,rect,points,start,end,signal,onProgress,fps=5,reidentify=true},count){
    const keys=[],warnings=[],recovered=[],gaps=[];
    let model,loss=null,missing=0,proposal=null;
    const emit=(time,r,p,confidence,state)=>{
      onProgress?.({time,progress:(time-start)/(end-start),rect:r,points:p,confidence,state});
      check(signal);
    };
    for(let i=0;i<=count;i++){
      check(signal);
      const time=i===count?end:Math.min(end,start+i/fps),f=await frameAt(time,signal);
      check(signal);
      if(!i){
        model=motionModel(f,rect,points);
        const {x,y,w,h}=rect;
        const r={x,y,w,h,rotation:rect.rotation||0};
        keys.push({time,...r,points:model.points});emit(time,r,model.points,1,'tracking');continue;
      }
      const result=model.match(f,missing,proposal?.box);
      if(result.lost||missing&&!proposal){
        if(!missing){
          loss={time,reason:result.reason,confidence:result.confidence};
          warnings.push({...loss});
        }
        missing++;
        proposal=result.lost?null:{...result,time};
        const last=keys.at(-1);
        emit(time,last,last.points,result.confidence,'lost');
        if(!reidentify)break;
        continue;
      }
      const resumed=missing>0;
      if(resumed){
        // A candidate becomes live only on a second, consistent observation.
        // No synthetic trusted frame is emitted during the occlusion.
        gaps.push({start:loss.time,end:time});
        recovered.push({time,confidence:result.confidence});
        missing=0;proposal=loss=null;
      }
      const detected=model.accept(f,result,resumed);
      const weak=result.confidence<.735||detected.trust<.30;
      if(weak)warnings.push({time,confidence:result.confidence,reason:detected.trust<.30?'部分轮廓缺少清晰边缘':'外观匹配偏低'});
      keys.push({time,...detected.rect,points:detected.points});
      emit(time,detected.rect,detected.points,result.confidence,resumed?'recovered':weak?'weak':'tracking');
    }
    if(loss&&loss.time<end)gaps.push({start:loss.time,end});
    return {keys,lost:loss,lastTime:keys.at(-1).time,points:model.points,gaps,warnings,recovered};
  }

  function abortError(){const e=Error('已取消跟踪');e.name='AbortError';return e}
  function check(signal){if(signal?.aborted)throw abortError()}
  async function followFrames(opts){
    const {frameAt,rect,start,end,fps=5,signal,onProgress}=opts;
    if(![start,end,fps].every(Number.isFinite)||start<0||end<=start||fps<1||fps>12)
      throw Error('请指定有效的跟踪范围和每秒 1 至 12 次采样');
    const count=Math.ceil((end-start)*fps-1e-9);
    if(count<1||count>3600)throw Error('请分段跟踪，每次最多 3600 个采样间隔');
    if(opts.anchors?.length||opts.advanced&&opts.reserved?.length){
      const batch=await followManyFrames({...opts,targets:[{id:opts.id||'repair',rect,points:opts.points,anchors:opts.anchors,seedMissing:opts.seedMissing}],
        onProgress:e=>onProgress?.({time:e.time,progress:e.progress,...e.targets[0]})});
      if(batch.results[0].error)throw Error(batch.results[0].error);
      return batch.results[0];
    }
    if(opts.advanced)return enhanced(opts,count);
    let matcher;const keys=[];
    for(let i=0;i<=count;i++){
      check(signal);
      const time=i===count?end:Math.min(end,start+i/fps);
      const frame=await frameAt(time,signal);
      check(signal);
      if(!i)matcher=create(frame,rect);
      const hit=i?matcher.update(frame):{rect,confidence:1};
      if(hit.lost)return {keys,lastTime:keys.at(-1).time,lost:{time,reason:hit.reason,confidence:hit.confidence}};
      const {x,y,w,h}=hit.rect;
      keys.push({time,x,y,w,h});
      onProgress?.({time,progress:(time-start)/(end-start),rect:{x,y,w,h},confidence:hit.confidence});
      check(signal);
    }
    return {keys,lastTime:end,lost:null};
  }
  function seek(video,time,signal){
    return new Promise((resolve,reject)=>{
      check(signal);
      const finish=err=>{
        clearTimeout(timer);
        for(const event of ['seeked','loadeddata','error'])video.removeEventListener(event,ready);
        signal?.removeEventListener('abort',cancel);
        if(err)reject(err);else resolve();
      };
      const cancel=()=>finish(abortError());
      const ready=()=>{
        if(video.error)return finish(Error('视频解码失败，无法继续跟踪'));
        if(!video.seeking&&video.readyState>=2&&Math.abs(video.currentTime-time)<.06)finish();
      };
      const timer=setTimeout(()=>finish(Error('定位视频超时，请检查编码或缩短区间')),10000);
      for(const event of ['seeked','loadeddata','error'])video.addEventListener(event,ready);
      signal?.addEventListener('abort',cancel,{once:true});
      if(Math.abs(video.currentTime-time)<.0001&&!video.seeking&&video.readyState>=2)return finish();
      try{video.currentTime=time}catch(error){finish(error)}
    });
  }
  async function readVideo(opts,run){
    const {video,start,end,signal}=opts;
    if(!(video?.videoWidth>0&&video.videoHeight>0&&video.duration>0&&Number.isFinite(video.duration))||
        end>video.duration+.001||start>=video.duration)throw Error('等待视频加载完成，并选择片长以内的跟踪时段');
    video.pause();
    const canvas=document.createElement('canvas');
    const k=Math.min(1,576/Math.max(video.videoWidth,video.videoHeight));
    const width=canvas.width=Math.max(1,Math.round(video.videoWidth*k));
    const height=canvas.height=Math.max(1,Math.round(video.videoHeight*k));
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    if(!ctx)throw Error('无法使用本地画面读取功能');
    const frameAt=async time=>{
      await seek(video,Math.min(time,Math.max(0,video.duration-.001)),signal);
      check(signal);
      ctx.drawImage(video,0,0,width,height);
      return ctx.getImageData(0,0,width,height);
    };
    try{return await run({...opts,frameAt})}
    finally{canvas.width=canvas.height=0}
  }
  const follow=opts=>readVideo(opts,followFrames);
  const followMany=opts=>readVideo(opts,followManyFrames);
  globalThis.FilmTracker=Object.freeze({create,follow,followFrames,followMany,followManyFrames,assignExclusive});
  if(typeof module!=='undefined'&&module.exports)module.exports=globalThis.FilmTracker;
})();

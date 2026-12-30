(()=>{
'use strict';
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const rnd=n=>Math.round(n*1000)/1000;
const roundPercent=v=>Math.round(v*1000)/10;
const copy=v=>JSON.parse(JSON.stringify(v));
const esc=v=>String(v??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const opts=(v,rows)=>rows.map(([n,l])=>`<option value="${esc(n)}"${v===n?' selected':''}>${esc(l)}</option>`).join('');
const button=(id,label,more='')=>`<button type="button" data-path-command="${id}" ${more}>${label}</button>`;
const cameraColor='#ffc283',objectColor='#69dfce';
const vector=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const pointLineDistance=(p,a,b)=>{
  const x=b.x-a.x,z=b.z-a.z;
  const u=clamp(((p.x-a.x)*x+(p.z-a.z)*z)/(x*x+z*z||1),0,1);
  return Math.hypot(p.x-a.x-u*x,p.z-a.z-u*z);
};
// Keep corners in a freehand stroke while dropping small pointer jitters.
function simplify(points,tolerance){
  if(points.length<3)return points.slice();
  const keep=new Set([0,points.length-1]),stack=[[0,points.length-1]];
  while(stack.length){
    const [a,b]=stack.pop();
    let index=-1,max=tolerance;
    for(let i=a+1;i<b;i++){const d=pointLineDistance(points[i],points[a],points[b]);if(d>max){index=i;max=d;}}
    if(index>=0){keep.add(index);stack.push([a,index],[index,b]);}
  }
  return [...keep].sort((a,b)=>a-b).map(i=>points[i]);
}
class PathEditor{
  constructor(editor){
    this.e=editor;this.draft=null;this.mode='pen';this.pending=null;this.node=0;this.gesture=null;this.history=[];this.future=[];this.setup='';
  }
  get owner(){return this.pending||this.e.selected;}
  get path(){return this.draft||this.owner?.path;}
  get cam(){return this.e.chosen==='camera'&&!this.pending;}
  get tint(){return this.cam?cameraColor:objectColor;}
  blank(){
    const e=this.e;const actor=e.stage.objects.find(o=>e.byId.get(o.model)?.actor);
    return {enabled:true,curve:'smooth',timing:'uniform',startFrame:0,endFrame:Math.max(1,e.last),
      heading:this.cam?(actor?'target':'manual'):'tangent',...(this.cam&&actor?{targetId:actor.id,aimHeight:rnd((e.byId.get(actor.model)?.height||1.7)*(actor.scale||1)*.73)}:{}),points:[]};
  }
  begin(kind){
    const e=this.e;
    this.save();e.stop();e.placement=false;
    if(kind==='camera')e.chosen='camera';
    else{
      const obj=!e.isCam&&e.selected?e.selected:e.stage.objects.find(o=>e.byId.get(o.model)?.actor)||e.stage.objects[0];
      if(obj)e.chosen=obj.id;
      else{
        const model=e.models.find(m=>m.actor);if(!model)return;
        this.pending=e.makeObject(model.id,{x:0,z:0});
        e.chosen='camera';
      }
    }
    this.draft=copy(this.owner?.path||this.blank());this.draft.enabled=true;
    this.node=0;this.mode=this.draft.points.length?'edit':'pen';this.history=[];this.future=[];this.gesture=null;
    e.mode='map';e.refresh();
    if(this.draft.points.length)this.fit();
    else {
      const pt=this.cam?e.projection()?.camera:e.sample(this.owner);
      if(pt){const r=e.mapToPixel(pt.x,pt.z),{w,h}=e.mapGeometry();if(r.x<14||r.y<14||r.x>w-14||r.y>h-14){e.mapCenter={x:pt.x,z:pt.z};e.draw();}}
    }
  }
  setDraft(p){
    this.draft=p;
    if(this.gesture?.kind!=='free')this.node=clamp(this.node,0,Math.max(0,p.points.length-1));
  }
  mutate(fn){
    if(this.draft){
      this.history.push(copy(this.draft));if(this.history.length>60)this.history.shift();this.future=[];
      const p=copy(this.draft);fn(p);this.setDraft(p);this.e.refresh();return;
    }
    if(this.owner?.path)this.e.edit(()=>{const p=copy(this.owner.path);fn(p);this.owner.path=p;});
  }
  undo(redo){
    if(!this.draft)return false;
    const from=redo?this.future:this.history,to=redo?this.history:this.future;
    if(from.length){to.push(this.draft);this.setDraft(from.pop());this.e.refresh();}
    return true;
  }
  clear(){this.draft=null;this.pending=null;this.gesture=null;this.history=[];this.future=[];this.node=0;}
  save(){
    if(!this.draft)return false;
    if(this.gesture?.kind==='free')this.endGesture(true);
    const p=this.draft,obj=this.pending,e=this.e;
    this.clear();
    if(p.points.length<2)return false;
    if(!obj&&JSON.stringify(e.selected?.path)===JSON.stringify(p))return true;
    const before=e.snapshot();e.ensure();if(obj){e.stage.objects.push(obj);e.chosen=obj.id;}
    const o=e.selected;if(!o)return false;
    o.path=p;e.remember(before);return true;
  }
  finish(){
    if(!this.draft||this.draft.points.length<2){this.e.bridge.toast('请至少放置两个节点。');return;}
    const cam=this.cam;
    this.save();this.e.refresh();this.e.bridge.toast(cam?'运镜轨迹已保存':'运动轨迹已保存');
  }
  cancel(){this.clear();this.e.refresh();}
  locked(field){
    const path=this.e.selected?.path;
    if(!path?.enabled||path.points?.length<2)return false;
    if(['x','y','z'].includes(field))return true;
    if(this.e.isCam&&['tangent','target'].includes(path.heading))return field==='yaw'||field==='pitch';
    const o=this.e.selected;
    return !this.e.isCam&&field==='ry'&&(o?.gait!=='legacy'&&o?.facing==='travel'||path.heading==='tangent'&&(o?.facing!=='manual'||o?.gait==='legacy'));
  }
  control(id,label,html){return `<label class="spr-field"><span>${label}</span>${html}</label>`;}
  select(id,label,value,rows){return this.control(id,label,`<select data-path-field="${id}" aria-label="${label}">${opts(value,rows)}</select>`);}
  number(id,label,value,min,max,step){return this.control(id,label,`<input type="number" data-path-field="${id}" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${rnd(value)}">`);}
  panel(){
    const e=this.e,p=this.path,cam=this.cam,editing=!!this.draft;
    const bar=e.el('#spr-tools'),panel=e.el('#spr-panel');if(!bar||!panel)return;
    e.root.classList.toggle('spr-editing',editing);
    for(const b of e.all('.spr-entry'))b.classList.toggle('on',editing&&(b.dataset.pathCommand===(cam?'camera':'object')));
    bar.hidden=!editing;
    if(editing){
      bar.innerHTML=`<div class="spr-brushes" role="group" aria-label="绘制工具">${[['pen','点绘'],['free','自由手绘'],['edit','编辑节点']].map(([id,label])=>button(id,label,`aria-pressed="${this.mode===id}"`)).join('')}</div><span class="sx-flex"></span>${button('cancel','取消')}${button('finish','完成轨迹',`class="spr-done" ${p.points.length<2?'disabled':''}`)}`;
    }
    const color=cam?cameraColor:objectColor;
    panel.classList.toggle('spr-live',!!p);panel.style.setProperty('--spr-color',color);
    let content='';
    const marksOpen=panel.querySelector('.spr-mark')?.open;
    if(p){
      const rows=[['manual',cam?'手动摇俯':'保持旋转 K 帧'],['tangent','沿轨迹朝向']];
      if(cam&&e.stage.objects.length)rows.push(['target','锁定场景对象']);
      content=`<div class="spr-title"><i></i><b>${cam?'摄影机轨道':esc(this.owner?.name||'人物')+' · 运动轨迹'}</b><small>${p.points.length} 节点</small></div>`;
      if(!editing)content+=`<div class="spr-actions">${button('editPath','编辑轨迹')}${button('toggle',p.enabled?'暂停轨迹':'启用轨迹')}${button('remove','移除')}</div>`;
      const motionTarget=p.heading==='target'?e.stage.objects.find(o=>o.id===p.targetId):null;
      if(p.heading==='target'&&!motionTarget)rows.push(...(rows.some(q=>q[0]==='target')?[]:[['target','锁定场景对象']]));
      content+='<div class="spr-grid">'+this.select('curve','路径',p.curve,[['smooth','平滑曲线'],['linear','直线分段']])+this.select('timing','速度曲线',p.timing,[['uniform','匀速'],['ease_in','缓入'],['ease_out','缓出'],['ease_in_out','缓入缓出']])+this.number('startFrame','开始帧',p.startFrame,0,Math.max(0,e.last-1),1)+this.number('endFrame','结束帧',p.endFrame,1,Math.max(1,e.last),1)+'</div>';
      content+=this.select('heading',cam?'摄影机朝向':'模型朝向',p.heading,rows);
      if(cam&&p.heading==='target'){
        const ts=e.stage.objects.map(o=>[o.id,o.name]);if(!motionTarget)ts.unshift(['','选择场景对象']);
        content+=this.select('targetId','注视对象',motionTarget?.id||'',ts)+this.number('aimHeight','注视点离地偏移（米）',p.aimHeight??1.3,-100,100,.05);
      }
      const marks=p.marks||[];
      content+=`<details class="spr-mark" ${marksOpen?'open':''}><summary>节奏标记 · ${marks.length}</summary><p class="spr-note">选中节点，在时间轴定位，再记录到达帧。相同路程的两个标记之间会停留。</p>
        ${marks.map((m,i)=>`<div class="spr-mark-row">${button('jumpMark','第 '+m.frame+' 帧　·　'+roundPercent(m.at)+'%',`data-path-index="${i}"`)}${button('deleteMark','移除',`data-path-index="${i}" aria-label="移除第 ${m.frame} 帧节奏标记"`)}</div>`).join('')}
        ${editing?button('mark','本帧到此',p.points.length<2?'disabled':''):button('editPath','选节点并打标记')}</details>`;
      if(editing){
        if(p.points.length){
          this.node=clamp(this.node,0,p.points.length-1);const pt=p.points[this.node];
          content+=`<div class="spr-nodes"><b>节点</b><select data-path-field="node" aria-label="选择节点">${opts(String(this.node),p.points.map((_,i)=>[String(i),`${String(i+1).padStart(2,'0')} / ${p.points.length}`]))}</select>${button('insert','插入节点')}${button('delete','删除节点')}</div><div class="spr-xyz">${this.number('nodeX','水平 X',pt.x,-100,100,.1)}${this.number('nodeY','高度 Y',pt.y,-100,100,.1)}${this.number('nodeZ','纵深 Z',pt.z,-100,100,.1)}</div>`;
          if(p.curve==='smooth'&&(pt.in||pt.out))content+=button('autoHandles','恢复自动切线','class="spr-subtle"');
          content+=`<div class="spr-actions">${button('redraw','重新画线')}${button('fit','适配轨迹')}</div>`;
        }
      }else if(p.enabled)content+=`<p class="spr-note">位置由世界轨迹控制${p.heading==='manual'?'':'，朝向随轨迹设置'}。暂停轨迹可恢复位置 K 帧。</p>`;
    }
    if(cam&&window.DollySetups?.items?.length){
      const items=DollySetups.items;
      if(!items.some(i=>i.id===this.setup))this.setup=items[0].id;
      const item=items.find(i=>i.id===this.setup);
      content+=`<div class="spr-setup"><div class="spr-title"><b>专业轨道</b></div>${this.select('setup','运镜方案',this.setup,items.map(r=>[r.id,r.label]))}<p class="spr-note">${esc(item.description)}</p>${button('useSetup','套用轨道')}</div>`;
    }
    panel.innerHTML=content;panel.hidden=!content;
    if(editing){
      const hint=this.mode==='free'?'按住并拖动绘制一段路线，松手生成可编辑节点。':this.mode==='edit'?'拖动圆点改走位，拖动方形切柄调整曲线。':p.points.length?'继续点击添加节点，或拖动已有节点。':'在俯视图点击落下起点，再点击终点。';
      e.el('#sx-view-hint').textContent=this.pending?'完成时自动放入一个演员。'+hint:hint;
    }
    const status=e.el('#sx-editmode');
    if(status&&!editing&&p?.enabled)status.textContent='位置由轨迹控制，其他通道可继续打 K。';
  }
  execute(cmd,control){
    const e=this.e,p=this.path;
    switch(cmd){
      case 'object':case 'camera':this.begin(cmd);break;
      case 'editPath':this.begin(e.isCam?'camera':'object');break;
      case 'cancel':this.cancel();break;
      case 'finish':this.finish();break;
      case 'pen':case 'free':case 'edit':this.mode=cmd;e.refresh();break;
      case 'toggle':this.mutate(q=>q.enabled=!q.enabled);break;
      case 'remove':e.edit(()=>delete e.selected.path);break;
      case 'redraw':this.mode='pen';this.mutate(q=>{q.points=[];delete q.marks;});break;
      case 'jumpMark':{const m=p?.marks?.[Number(control?.dataset.pathIndex)];if(m){e.stop();e.frameAt(m.frame);}break;}
      case 'deleteMark':{const i=Number(control?.dataset.pathIndex);this.mutate(q=>q.marks.splice(i,1));break;}
      case 'mark':{
        if(!this.draft||p.points.length<2)break;
        const frame=e.frame,at=StagePaths.fractionAtNode(p,this.node);
        if(frame<=p.startFrame||frame>=p.endFrame){e.bridge.toast('把播放头放到轨迹起止帧之间，再记录到达帧。');break;}
        const marks=(p.marks||[]).filter(m=>m.frame!==frame);
        if(marks.some(m=>m.frame<frame?m.at>at+1e-8:m.at<at-1e-8)){e.bridge.toast('路程需要按节点顺序前进。请先调整前后的节奏标记。');break;}
        this.mutate(q=>q.marks=[...marks,{frame,at}].sort((a,b)=>a.frame-b.frame));break;
      }
      case 'delete':this.mutate(q=>q.points.splice(this.node,1));break;
      case 'autoHandles':this.mutate(q=>{delete q.points[this.node].in;delete q.points[this.node].out;});break;
      case 'insert':{
        if(!p?.points.length)break;
        const start=this.node===p.points.length-1?Math.max(0,this.node-1):this.node;
        const a=p.points[start],b=p.points[start+1];if(!b){this.mode='pen';e.refresh();break;}
        const h=StagePaths.handles(p,start),j=StagePaths.handles(p,start+1);
        const mid={};for(const k of ['x','y','z'])mid[k]=rnd((a[k]+b[k])/2+(p.curve==='smooth'?(h.out[k]+j.in[k])*3/8:0));
        this.mutate(q=>{q.points.splice(start+1,0,mid);this.node=start+1;});this.mode='edit';e.refresh();break;
      }
      case 'fit':this.fit();break;
      case 'useSetup':{
        try{
          const proposed=window.DollySetups.build(this.setup,e.shot,e.phase,p?.targetId);
          if(!proposed?.points?.length)throw Error('当前场景无法生成此轨道。');
          if(this.draft){this.mode='edit';this.mutate(q=>{for(const k of Object.keys(q))delete q[k];Object.assign(q,copy(proposed));this.node=0;});}
          else e.edit(()=>{e.stage.camera.path=copy(proposed);});
          e.mode='map';e.refresh();this.fit();
        }catch(err){e.bridge.toast(err.message);}
        break;
      }
    }
  }
  change(el){
    const f=el.dataset.pathField,raw=el.value,p=this.path;
    if(f==='setup'){this.setup=raw;this.panel();return;}
    if(!p)return;
    if(f==='node'){this.node=Number(raw);this.mode='edit';this.e.refresh();return;}
    if(el.type==='number'&&(raw===''||!Number.isFinite(el.valueAsNumber))){this.panel();return;}
    if((f==='startFrame'||f==='endFrame')&&(p.marks||[]).some(m=>f==='startFrame'?m.frame<=Math.round(+raw):m.frame>=Math.round(+raw))){
      this.e.bridge.toast('时间范围内已有节奏标记。请先移除范围外的标记。');this.panel();return;
    }
    this.mutate(q=>{
      if(f==='startFrame')q.startFrame=clamp(Math.round(+raw),0,Math.min(this.e.last-1,q.endFrame-1));
      else if(f==='endFrame')q.endFrame=clamp(Math.round(+raw),q.startFrame+1,this.e.last);
      else if(f==='aimHeight')q[f]=rnd(clamp(+raw,-100,100));
      else if(f.startsWith('node'))q.points[this.node][f.slice(4).toLowerCase()]=rnd(clamp(+raw,-100,100));
      else q[f]=raw;
      if(f==='heading'&&raw==='target'&&!this.e.stage.objects.some(o=>o.id===q.targetId)){
        const obj=this.e.stage.objects.find(o=>this.e.byId.get(o.model)?.actor)||this.e.stage.objects[0];
        if(obj){q.targetId=obj.id;q.aimHeight=rnd((this.e.byId.get(obj.model)?.height||1.7)*(obj.scale||1)*.73);}
      }
    });
  }
  fit(){
    const p=this.path;if(!p?.points?.length)return;
    const points=p.points;
    const xs=points.map(v=>v.x),zs=points.map(v=>v.z),loX=Math.min(...xs),hiX=Math.max(...xs),loZ=Math.min(...zs),hiZ=Math.max(...zs);
    const e=this.e,{w,h}=e.mapGeometry();e.mapCenter={x:(loX+hiX)/2,z:(loZ+hiZ)/2};
    e.mapSpan=clamp(Math.max(4,(hiX-loX)*Math.min(w,h)/Math.max(1,w-100),(hiZ-loZ)*Math.min(w,h)/Math.max(1,h-76))*1.16,3,220);e.draw();
  }
  height(){
    const pts=this.draft.points;
    if(pts.length)return pts[pts.length-1].y;
    return this.cam?(this.e.projection()?.camera.y??1.55):(this.e.sample(this.owner).y||0);
  }
  pAt(ev){
    const {x,z}=this.e.floorAt(ev);return {x:rnd(clamp(x,-100,100)),y:rnd(this.height()),z:rnd(clamp(z,-100,100))};
  }
  nearest(ev){
    const e=this.e,p=e.localPoint(ev,e.el('#sx-map'));let choice=null,best=11;
    const check=(pt,hit)=>{const q=e.mapToPixel(pt.x,pt.z),d=Math.hypot(q.x-p.x,q.y-p.y);if(d<best){best=d;choice=hit;}};
    const points=this.draft.points;
    points.forEach((pt,index)=>check(pt,{index,part:'point'}));
    if(this.mode==='edit'&&this.draft.curve==='smooth'&&points.length>1&&points[this.node]){
      const h=StagePaths.handles(this.draft,this.node);
      for(const side of ['in','out'])if(side==='in'?this.node>0:this.node<points.length-1)check(vector(points[this.node],h[side]),{index:this.node,part:side});
    }
    return choice;
  }
  down(ev){
    if(!this.draft||this.e.mode!=='map'||ev.target.id!=='sx-map'||ev.button!==0)return false;
    ev.preventDefault();ev.target.setPointerCapture(ev.pointerId);this.e.stop();
    const p=this.pAt(ev),g={pid:ev.pointerId,start:this.draft,kind:this.mode,changed:false};
    if(this.mode==='free'){this.gesture={...g,stroke:[p]};this.e.draw();return true;}
    const h=this.nearest(ev);
    if(h){this.node=h.index;this.gesture={...g,kind:'drag',hit:h};this.e.refresh();return true;}
    if(this.mode==='pen'){
      this.gesture={...g,kind:'new',hit:{index:this.draft.points.length,part:'point'},changed:true};
      this.node=this.draft.points.length;this.draft={...this.draft,points:[...this.draft.points,p]};this.e.refresh();return true;
    }
    const e=this.e;this.gesture={...g,kind:'pan',client:[ev.clientX,ev.clientY],center:{...e.mapCenter}};return true;
  }
  move(ev){
    const g=this.gesture;if(!g||g.pid!==ev.pointerId)return false;
    if(g.kind==='pan'){const e=this.e,{k}=e.mapGeometry();e.mapCenter={x:g.center.x-(ev.clientX-g.client[0])/k,z:g.center.z+(ev.clientY-g.client[1])/k};e.draw();return true;}
    const pt=this.pAt(ev);
    if(g.kind==='free'){const {k}=this.e.mapGeometry();if(distance(g.stroke.at(-1),pt)*k>2.5){g.stroke.push(pt);this.e.draw();}return true;}
    const i=g.hit.index,original=this.draft.points[i],part=g.hit.part,points=this.draft.points.slice();
    if(part==='point')points[i]={...original,x:pt.x,z:pt.z};
    else{
      const h=StagePaths.handles(this.draft,i)[part];
      points[i]={...original,[part]:{x:rnd(pt.x-original.x),y:h.y,z:rnd(pt.z-original.z)}};
    }
    this.draft={...this.draft,points};g.changed=true;this.e.draw();this.syncFields();return true;
  }
  syncFields(){
    const p=this.draft?.points[this.node];if(!p)return;
    for(const axis of ['x','y','z']){const el=this.e.el(`[data-path-field="node${axis.toUpperCase()}"]`);if(el)el.value=p[axis];}
  }
  endGesture(accept,ev){
    const g=this.gesture;if(!g||(ev&&g.pid!==ev.pointerId))return false;
    this.gesture=null;
    if(!accept){this.draft=g.start;this.e.refresh();return true;}
    if(g.kind==='free'){
      if(ev)g.stroke.push(this.pAt(ev));
      const {k}=this.e.mapGeometry();let tol=3/k,seq=simplify(g.stroke,tol);
      if(seq.length<2||(seq.length===2&&distance(seq[0],seq[1])*k<4)){this.e.draw();return true;}
      // A second stroke continues the current path.
      const old=this.draft.points;
      if(old.length&&distance(seq[0],old.at(-1))*k<10)seq.shift();
      this.draft={...this.draft,points:[...old,...seq]};this.node=this.draft.points.length-1;g.changed=true;
    }
    if(g.changed){this.history.push(g.start);if(this.history.length>60)this.history.shift();this.future=[];}
    this.e.refresh();return true;
  }
  keyboard(e){
    if(!this.draft)return false;
    if(e.key==='Escape'){this.cancel();return true;}
    if(e.key==='Enter'){this.finish();return true;}
    if(e.key==='Delete'||e.key==='Backspace'){if(this.draft.points.length)this.execute('delete');return true;}
    return false;
  }
  lane(range){
    const e=this.e,p=this.path,box=e.el('#spr-span');if(!box)return;
    const start=Math.max(p?.startFrame??0,range.start),end=Math.min(p?.endFrame??0,range.end);
    box.hidden=!p||end<start;
    if(box.hidden)return;
    const scale=100/Math.max(1,range.span);box.style.left=(start-range.start)*scale+'%';box.style.width=(end-start)*scale+'%';
    box.style.background=this.tint;box.style.opacity=p.enabled===false?.25:.8;
    box.innerHTML=(p.marks||[]).filter(m=>m.frame>=start&&m.frame<=end).map(m=>`<i style="left:${(m.frame-start)*100/Math.max(1,end-start)}%"></i>`).join('');
  }
  lines(ctx){
    const e=this.e;
    const tracks=[...e.stage.objects.map(o=>({obj:o,cam:false})),{obj:e.stage.camera,cam:true}];
    if(this.pending)tracks.push({obj:this.pending,cam:false});
    ctx.save();
    for(const {obj,cam} of tracks){
      const selected=this.pending?obj===this.pending:obj===e.selected;
      const p=selected&&this.draft?this.draft:obj?.path;
      if(!p||p.points?.length<2)continue;
      const pts=p.curve==='linear'?p.points:StagePaths.polyline(p,90);if(pts.length<2)continue;
      const color=cam?cameraColor:objectColor,px=pts.map(q=>e.mapToPixel(q.x,q.z));ctx.globalAlpha=p.enabled===false?.4:selected?1:.82;
      this.stroke(ctx,px,'#122524',selected?5:4);
      if(p.enabled===false)ctx.setLineDash([5,4]);
      this.stroke(ctx,px,color,selected?2.6:2.1);ctx.setLineDash([]);
      ctx.strokeStyle=color;ctx.lineWidth=1.9;
      for(const n of [.23,.5,.77]){
        const i=Math.round((px.length-1)*n),a=px[Math.max(0,i-1)],b=px[Math.min(px.length-1,i+1)],l=Math.hypot(b.x-a.x,b.y-a.y);if(l<.5)continue;
        const u=(b.x-a.x)/l,v=(b.y-a.y)/l,c=px[i];ctx.beginPath();ctx.moveTo(c.x-u*4-v*4,c.y-v*4+u*4);
        ctx.lineTo(c.x+u*3,c.y+v*3);ctx.lineTo(c.x-u*4+v*4,c.y-v*4-u*4);ctx.stroke();
      }
      for(const [i,text] of [[0,'起'],[px.length-1,'终']]){
        const q=px[i];ctx.fillStyle=color;ctx.beginPath();ctx.arc(q.x,q.y,3.5,0,Math.PI*2);ctx.fill();
        ctx.font='bold 10px -apple-system,sans-serif';ctx.textAlign='left';ctx.lineWidth=3;ctx.strokeStyle='#172222';ctx.strokeText(text,q.x+6,q.y-7);ctx.fillText(text,q.x+6,q.y-7);
      }
    }
    ctx.restore();
  }
  stroke(ctx,px,color,width){ctx.beginPath();px.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();}
  overlay(ctx){
    const e=this.e;
    if(!this.draft)return;
    const path=this.draft,points=path.points;
    ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
    if(this.gesture?.kind==='free'){
      const s=this.gesture.stroke,joined=points.length?[points.at(-1),...s]:s;
      this.stroke(ctx,joined.map(p=>e.mapToPixel(p.x,p.z)),this.tint,2);
    }
    const pt=points[this.node];
    if(pt&&path.curve==='smooth'&&this.mode==='edit'&&points.length>1){
      const a=e.mapToPixel(pt.x,pt.z),h=StagePaths.handles(path,this.node);
      for(const side of ['in','out']){
        if(side==='in'?this.node===0:this.node===points.length-1)continue;
        const hp=vector(pt,h[side]),b=e.mapToPixel(hp.x,hp.z);ctx.setLineDash([3,3]);this.stroke(ctx,[a,b],'#dbe7df',1.2);ctx.setLineDash([]);
        ctx.fillStyle='#172726';ctx.fillRect(b.x-4,b.y-4,8,8);ctx.strokeStyle='#e8f6ec';ctx.lineWidth=1.5;ctx.strokeRect(b.x-4,b.y-4,8,8);
      }
    }
    points.forEach((pt,i)=>{
      const q=e.mapToPixel(pt.x,pt.z),sel=i===this.node;
      ctx.beginPath();ctx.arc(q.x,q.y,sel?6.7:4.4,0,Math.PI*2);ctx.fillStyle=sel?this.tint:'#1b2928';ctx.fill();ctx.lineWidth=sel?1.8:1.6;ctx.strokeStyle=sel?'#fff3d8':this.tint;ctx.stroke();
    });
    ctx.restore();
  }
}
window.StagePathEditor=PathEditor;
})();

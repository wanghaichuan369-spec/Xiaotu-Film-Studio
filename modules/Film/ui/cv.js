'use strict';
(()=>{
const root=$('#cv'), $c=k=>$('#cv'+k), button=(key,t,active='')=>'<button data-cv="'+key+'" class="'+active+'">'+t+'</button>';
const request=(op,x={})=>api('metrics',{id:r.id,op,...x});
const color=x=>/^#[a-f0-9]{6}$/i.test(x)?x:null;
const fix=x=>x.toFixed(2), uid=()=>crypto.randomUUID(), stamp=()=>new Date().toISOString();
let slot,watch,observer,working=false,stop=false,view,segments=[],tracks=[],scripts=[],stats,offset=0,group='',dragStart,hover='';
const size=24, left=70;
const project=()=>b.cv??={id:uid(),created:stamp(),notes:[],data:[]};
const extent=()=>b.cuts.length>=2?[b.cuts[0],b.cuts.at(-1)]:[0,r.dur];
const state=x=>{$c('State').textContent=x;$c('State').title=x};
const warning=async()=>{
 if(await modal('打开 CineViz 在线工作台？','<p>网页由 cineviz.top 提供。按其使用指南，原片在本机处理，项目 JSON 会自动留存在平台的私有 Google Drive，可能含分析、标注和预览图。删除本地项目后，云端副本仍会保留。</p><p class="sub">工作室不会自动传入任何文件。敏感素材请留在本地，打开影片后选择「拉片图表」。</p>','打开在线版','留在本地'))bridge('cineviz')
};
$c('Online').onclick=warning;
$c('Launch').onclick=()=>launch().catch(fail);
async function launch(){
 if(!root.hidden||!r||busy||cutJob)throw Error('请先结束当前任务');
 v.pause();await task("保存",()=>save());
 root.innerHTML='<div class="cvbar cvtop">'+button('exit','‹ 播放器')+'<strong>拉片图表</strong><span id="cvTitle"></span><i></i>'+button('write','剧本拉片')+button('ai','智能拉片')+button('import','导入 JSON')+button('export','导出')+button('online','CineViz 在线 ↗')+'<input id="cvFile" type="file" accept=".json" hidden></div>'+
 '<div class="cvbar cvtools"><select id="cvScope"><option value="minute">从此处起 1 分钟</option><option value="range">当前选区</option><option value="all">整部影片</option></select><select id="cvSense" title="切镜灵敏度">'+$('#sensitivity').innerHTML+'</select>'+button('run','一键拉片','accent')+button('measure','沿用切点测色光声音')+'<small id="cvState"></small><button id="cvCancel" data-cv="stop" hidden>取消</button>'+button('help','说明')+'</div>'+
 '<div id="cvMain"><div id="cvPlayer"><input type="range" min="0" step="any" id="cvSeek"><div class="cvbar">'+button('before','‹ 镜')+button('play','播放')+button('after','镜 ›')+button('loop','循环')+button('draw','圈画')+'<i></i><span id="cvTime"></span></div><div class="cvbar">'+button('in','入 I')+button('out','出 O')+button('range','选区')+'<i></i>'+button('split','加切点')+button('merge','删切点')+'</div></div>'+
 '<div id="cvData"><div id="cvStats"></div><div id="cvPlot"><canvas id="cvChart"></canvas><div id="cvHead"></div></div><div class="cvbar"><small id="cvTip"></small>'+button('closer','＋')+button('farther','－')+button('fit','全览')+'</div></div></div>'+
 '<div id="cvLow"><div id="cvList"><div class="cvbar"><strong>分镜表</strong><small id="cvCount"></small><i></i>'+button('prevPage','‹')+button('locate','定位当前')+button('nextPage','›')+'</div><div id="cvStrip"></div></div>'+
 '<div id="cvNotes"><div class="cvbar"><strong>标注轨道</strong><select id="cvFilter"></select><i></i>'+button('point','＋ 点')+button('add','＋ 选区','accent')+'</div><div id="cvTags"></div></div></div>';
 root.hidden=false;slot=document.createComment('local player');$('#screen').before(slot);$c('Player').prepend($('#screen'));
 $c('Title').textContent=name(r);$c('Seek').max=r.dur;$c('Sense').value=project().sense||'.12';
 $c('Seek').oninput=e=>go(+e.target.value);
 $c('Filter').onchange=e=>{group=e.target.value;listNotes();draw()};
 $c('File').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(file)try{if(file.size>96*1024**2)throw Error('项目过大，请先导出不含缩略图的版本');const id=r.id,d=JSON.parse(await file.text());if(id===r?.id&&!root.hidden&&!working)await importData(d)}catch(err){fail(err)}};
 offset=0;group='';hover='';view=extent();scripts=[];dragStart=null;
 bindChart();refresh();watch=setInterval(tick,100);observer=new ResizeObserver(draw);observer.observe($c('Plot'));
 const target=r.id;
 request('scripts').then(data=>{if(!root.hidden&&r?.id===target){scripts=data;notes();draw()}}).catch(fail)
}
async function leave(){
 v.pause();await save();observer.disconnect();clearInterval(watch);slot.replaceWith($('#screen'));root.hidden=true;root.replaceChildren();paint()
}
function index(t){return b.cuts.findLastIndex(x=>x<=t+.0001)}
function aggregate(){
 const data=project().data;let k=0;
 segments=b.cuts.slice(1).map((end,j)=>{
  const start=b.cuts[j],mid=(start+end)/2;
  while(k<data.length&&data[k][0]<start-.00001)k++;
  let n=0,y=0,c=0,amp=0,a=0,sample=null;
  for(let q=k;q<data.length&&data[q][0]<end-.00001;q++){
   const d=data[q];if(!sample||Math.abs(d[0]-mid)<Math.abs(sample[0]-mid))sample=d;
   n++;y+=d[2];c+=d[3];if(d[4]!=null){amp+=10**(d[4]/10);a++}
  }
  return {start,end,len:end-start,hex:sample?.[1]||null,y:n?+(y/n).toFixed(1):null,c:n?+(c/n).toFixed(1):null,db:a?+(10*Math.log10(amp/a)).toFixed(1):null}
 });
 const sorted=segments.map(s=>s.len).sort((x,y)=>x-y),n=sorted.length,[a,z]=extent();
 stats={n,asl:n?(z-a)/n:0,msl:n?(sorted[(n-1)>>1]+sorted[n>>1])/2:0,long:sorted.at(-1)||0,density:n?60*(n-1)/(z-a):0};
 const bins=[1,2,4,8,Infinity],counts=bins.map((h,j)=>sorted.filter(x=>x>=(bins[j-1]||0)&&x<h).length);
 $c('Stats').innerHTML=[['镜头',n],['均长 · 秒',fix(stats.asl)],['中位 · 秒',fix(stats.msl)],['最长 · 秒',fix(stats.long)],['切点 / 分',stats.density.toFixed(1)]].map(([t,x])=>'<div><small>'+t+'</small><b>'+x+'</b></div>').join('')+'<div id="cvHist" title="镜头时长分布（秒）">'+counts.map((x,j)=>'<span><b style="height:'+(12+20*x/Math.max(1,...counts))+'px">'+x+'</b>'+['&lt;1','1–2','2–4','4–8','8+'][j]+'</span>').join('')+'</div>'
}
function refresh(){
 aggregate();strip();notes();draw();tick();
 const [a,z]=extent(),n=project().data.length;
 state(!stats.n?'选择范围后点「一键拉片」':tc(a,false)+' – '+tc(z,false)+' · '+(n?n+' 个色光采样'+(project().data.some(x=>x[4]!=null)?' · 含声音':' · 无音频采样'):'待测色光声音'))
}
function strip(){
 offset=clamp(offset,0,Math.max(0,Math.ceil(segments.length/size)-1));
 $c('Count').textContent=segments.length?(offset+1)+' / '+Math.ceil(segments.length/size)+' 页':'';
 $c('Strip').innerHTML=segments.slice(offset*size,(offset+1)*size).map((s,j)=>{
 const n=offset*size+j;
 return '<button data-cv="pick" data-n="'+n+'" title="'+tc(s.start)+' → '+tc(s.end)+' · 亮度 '+(s.y??'—')+' · RMS '+(s.db??'—')+' dBFS"><img loading="lazy" src="'+still((s.start+s.end)/2)+'"><span style="border-color:'+(s.hex||'transparent')+'"><strong># '+String(n+1).padStart(3,'0')+'</strong>'+fix(s.len)+' s</span></button>'
 }).join('')||'<p>先从一分钟开始。拆镜后，点击任一缩略图选择整镜，按 L 循环，按空格暂停。<br>已有切点可直接测量，保留手工修正。</p>';
 $c('Strip').scrollTop=0
}
function notes(){
 tracks=[...project().notes,...scripts,...b.marks.map(t=>({start:t,end:t,label:'播放标记',track:'标记'}))];
 const kinds=[...new Set(tracks.map(x=>x.track))];if(!kinds.includes(group))group='';
 $c('Filter').innerHTML='<option value="">全部 · '+tracks.length+'</option>'+kinds.map(x=>'<option>'+esc(x)+'</option>').join('');$c('Filter').value=group;listNotes()
}
function listNotes(){
 $c('Tags').innerHTML=tracks.map((x,j)=>({...x,j})).filter(x=>!group||group===x.track).sort((x,y)=>x.start-y.start).map(x=>'<div><button data-cv="seekTag" data-n="'+x.j+'"><b>'+esc(x.track)+'</b>'+esc(x.label)+'<small>'+tc(x.start)+(x.end>x.start?' – '+tc(x.end):'')+'　'+esc(x.note)+'</small></button>'+(x.j<project().notes.length?'<button data-cv="edit" data-n="'+x.j+'">编辑</button>':'')+'</div>').join('')||'<p>用 I、O 选一段戏，记下谁想要什么、谁在阻拦、哪句话改变了局面。关联剧本的分场时间也会出现在这里。</p>'
}
function tick(){
 if(root.hidden)return;
 const t=now(),n=index(t),x=(t-view[0])/(view[1]-view[0]);
 $c('Time').textContent=tc(t);$c('Seek').value=t;
 $c('Head').hidden=x<0||x>1;$c('Head').style.left=left+x*($c('Plot').clientWidth-left)+'px';
 root.querySelector('[data-cv=play]').textContent=v.paused?'▶ 播放':'暂停';root.querySelector('[data-cv=loop]').classList.toggle('on',loop);
 root.querySelector('[data-cv=range]').textContent=tc(b.i,false)+' – '+tc(b.o,false);
 all('#cvStrip button').forEach(el=>el.classList.toggle('current',+el.dataset.n===n));
 $c('Tip').textContent=hover||'点击定位 · 拖动选区 · '+fix(b.o-b.i)+' 秒'
}


function draw(){
 if(root.hidden)return;
 const el=$c('Chart'),w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;
 el.width=w*2;el.height=h*2;
 const g=el.getContext('2d'),[a,z]=view,W=w-left,x=t=>left+W*(t-a)/(z-a),rows=6,H=(h-21)/rows;
 g.scale(2,2);g.font='11px -apple-system,sans-serif';g.textBaseline='middle';
 function rect(col,l,y,width,height){g.fillStyle=col;g.fillRect(l,y,width,height)}
 function line(col,l,y,u,vv){g.strokeStyle=col;g.beginPath();g.moveTo(l,y);g.lineTo(u,vv);g.stroke()}
 function label(s,l,y,col='#a5b6bb'){g.fillStyle=col;g.fillText(s,l,y)}
 const y=k=>21+H*k;
 ['镜长 / 秒','切点 / 10s','色彩','亮度 · 反差','音量 / 峰值',group||'标注'].forEach((s,j)=>{label(s.slice(0,8),0,y(j+.5));rect('#101517',left,y(j),W,H-4)});
 const ticks=Math.max(2,Math.floor(W/106));
 for(let j=0;j<=ticks;j++){
  const t=a+(z-a)*j/ticks,l=x(t);line('#ffffff14',l,18,l,h);const s=tc(t,z-a<30);label(s,clamp(l-g.measureText(s).width/2,left,w-g.measureText(s).width),9)
 }
 g.save();g.beginPath();g.rect(left,18,W,h);g.clip();
 const bins=new Array(Math.ceil((z-a)/10)).fill(0);
 for(const [j,s] of segments.entries()){
  if(s.end<=a||s.start>=z)continue;
  const l=x(s.start),u=x(s.end),bar=(H-7)*s.len/stats.long;
  rect('#83cab3',l,y(1)-4-bar,Math.max(1,u-l-1),bar);
  if(Math.min(w,u)-Math.max(left,l)>45)label(fix(s.len),Math.max(left,l)+4,bar>=18?y(1)-13:y(.24),bar>=18?'#0a3127':'#deeeee');
  if(j&&s.start>=a)bins[Math.floor((s.start-a)/10)]++;
 }
 const max=Math.max(1,...bins);
 bins.forEach((n,j)=>{const l=x(a+j*10),u=x(Math.min(z,a+j*10+10)),bar=(H-7)*n/max;
 rect('#9476b8',l,y(2)-4-bar,Math.max(1,u-l-1),bar);if(u-l>20)label(n,l+5,y(1.5),'#eae1fa')});
 const data=project().data;
 for(const [j,d] of data.entries()){
  const [t,hex,lum,c,db,peak]=d,end=Math.min(t+.5,project().until??r.dur,data[j+1]?.[0]??r.dur);
  if(end<=a||t>=z)continue;
  const l=x(t),u=x(end),ww=Math.max(1,u-l+.3);
  rect(hex,l,y(2),ww,H-4);
  for(const [m,col] of [[lum,'#e6c58e'],[c,'#ba835a']]){const bar=m*(H-5)/100;rect(col,l,y(4)-4-bar,ww,bar)}
  if(db!=null)for(const [m,col] of [[peak,'#335773'],[db,'#84c6ef']]){const bar=clamp(1+m/70,0,1)*(H-5);rect(col,l,y(5)-4-bar,ww,bar)}
 }
 if(!data.length)label('用「一键拉片」或沿用切点测量',left+10,y(2.5));
 const visible=tracks.filter(m=>!group||m.track===group),kinds=[...new Set(visible.map(m=>m.track))];
 const step=(H-4)/Math.max(1,kinds.length);
 for(const m of visible){
  const j=kinds.indexOf(m.track),l=x(m.start),u=x(m.end),top=y(5)+step*j;
  rect(['#77cdb5','#d9a677','#7ab4dd','#cf839e'][j%4],l,top,Math.max(2,u-l-1),Math.max(1,step-1));
  if(step>=14&&u-l>45){g.save();g.beginPath();g.rect(l,top,u-l,step);g.clip();label(m.label,l+3,top+step/2,'#111');g.restore()}
 }
 if(!tracks.length)label('添加点或区间标注',left+10,y(5.5));
 const i=dragStart?.time??b.i,o=dragStart?.end??b.o;
 rect('#fff4ca17',x(i),18,x(o)-x(i),h);for(const at of [i,o])line('#f5b871',x(at),18,x(at),h);
 g.restore()
}
function bindChart(){
 const c=$c('Chart'),time=e=>view[0]+clamp((e.clientX-c.getBoundingClientRect().left-left)/(c.clientWidth-left),0,1)*(view[1]-view[0]);
 c.onpointerdown=e=>{if(working||e.offsetX<left)return;v.pause();c.setPointerCapture(e.pointerId);dragStart={time:time(e),end:time(e),x:e.clientX}};
 c.onpointermove=e=>{
  const t=time(e),j=index(t),s=segments[j],d=project().data.findLast(d=>d[0]<=t);
  hover=tc(t)+(s?'　#'+(j+1)+' · '+fix(s.len)+' s':'')+(d&&t-d[0]<.5?'　'+d[1]+' · 亮度 '+d[2]+' · 反差 '+d[3]+(d[4]==null?'':' · '+d[4]+' dBFS'):'');
  if(dragStart){dragStart.end=t;draw()}
 };
 c.onpointerleave=()=>hover='';
 c.onpointercancel=()=>{dragStart=null;draw()};
 c.onpointerup=e=>{
  if(!dragStart)return;const {time:t,x}=dragStart,u=time(e);dragStart=null;
  if(working)return;loop=false;toggle('loop',false);
  if(Math.abs(x-e.clientX)>4){setRange(Math.min(t,u),Math.max(t,u));go(b.i)}else go(u);
  draw();tick()
 };
 c.onwheel=e=>{
  if(Math.abs(e.deltaX)>Math.abs(e.deltaY)){e.preventDefault();zoomAt((view[0]+view[1])/2+e.deltaX/c.clientWidth*(view[1]-view[0]),1)}
  else if(e.ctrlKey||e.metaKey){e.preventDefault();zoomAt(time(e),e.deltaY>0?1.2:.8)}
 }
}
function zoomAt(t,factor){
 const [a,z]=extent(),len=Math.min(z-a,Math.max(.5,(view[1]-view[0])*factor)),i=clamp(t-len/2,a,z-len);
 view=[i,i+len];draw();tick()
}
async function sketch(n){
 v.pause();
 const old=project().notes[n],t=old?.start??sec(now()),strokes=structuredClone(old?.strokes||[]),pic=new Image();
 await task('读取原帧',async()=>{
  const {jpg}=await request('frame',{t});pic.src='data:image/jpeg;base64,'+jpg;await pic.decode()
 });
 let active=null;
 const response=modal('静帧批注 · '+tc(t),'<div class="cvpenbar"><select id="cvTool"><option>画笔</option><option>箭头</option><option>方框</option><option>椭圆</option></select><input type="color" id="cvInk" value="#ffca68"><button id="cvUndo">撤销</button><button id="cvClean">清空</button><i></i><label><input type="checkbox" id="cvPrint">同时导出 PNG</label></div><canvas id="cvPic"></canvas><input id="cvCaption" placeholder="记下这里的构图、视线或动作" maxlength="140" value="'+esc(old?.label||'')+'">'+(old?'<label><input type="checkbox" id="cvDelete">删除批注</label>':''),'保存批注');
 $('#dialog').classList.add('cvWide');
 const c=$c('Pic'),w=c.width=pic.naturalWidth,h=c.height=pic.naturalHeight,g=c.getContext('2d');
 const pos=e=>{const rect=c.getBoundingClientRect();return [Math.round(clamp((e.clientX-rect.left)/rect.width,0,1)*w),Math.round(clamp((e.clientY-rect.top)/rect.height,0,1)*h)]};
 function render(){
  g.drawImage(pic,0,0);g.lineCap=g.lineJoin='round';g.lineWidth=Math.max(2,w/380);
  for(const {color,mode,points} of strokes){
   const [x,y]=points[0],[u,vv]=points.at(-1),a=Math.atan2(vv-y,u-x),len=w/52;
   g.strokeStyle=color;g.beginPath();
   if(mode===2)g.rect(x,y,u-x,vv-y);
   else if(mode===3)g.ellipse((x+u)/2,(y+vv)/2,Math.abs(x-u)/2,Math.abs(y-vv)/2,0,0,Math.PI*2);
   else{
    g.moveTo(x,y);for(const pt of points)g.lineTo(...pt);
    if(mode===1)for(const side of [-.52,.52]){g.moveTo(u,vv);g.lineTo(u-len*Math.cos(a+side),vv-len*Math.sin(a+side))}
   }
   g.stroke()
  }
 }
 c.onpointerdown=e=>{if(strokes.length>=180)return;c.setPointerCapture(e.pointerId);active={color:$c('Ink').value,mode:$c('Tool').selectedIndex,points:[pos(e)]};strokes.push(active);render()};
 c.onpointermove=e=>{if(active){if(active.mode)active.points[1]=pos(e);else if(active.points.length<3000)active.points.push(pos(e));render()}};
 c.onpointerup=c.onpointercancel=()=>active=null;
 $c('Undo').onclick=()=>{strokes.pop();render()};$c('Clean').onclick=()=>{strokes.length=0;render()};render();
 const ok=await response;$('#dialog').classList.remove('cvWide');if(!ok)return;
 if(old&&$c('Delete').checked)project().notes.splice(n,1);
 else {
  const row={id:old?.id||uid(),start:t,end:t,track:'静帧批注',label:$c('Caption').value.trim()||'画面观察',note:'',strokes};
  if(old)project().notes[n]=row;else project().notes.push(row);
 }
 group='';notes();draw();await save();
 if($c('Print').checked&&!$c('Delete')?.checked){
  const result=await task('导出标注',()=>request('sketch',{t,png:c.toDataURL('image/png').split(',')[1]}));done(result);
  if(await modal('已保存静帧批注','<p>'+esc(result.file)+'</p>','定位文件','留在工作台'))bridge('show:'+result.file)
 }else toast('已保存静帧批注 · 在标注轨道中点编辑可重看')
}

async function annotate(n,point){
 v.pause();const prev=project().notes[n],start=prev?.start??(point?sec(now()):b.i),end=prev?.end??(point?start:b.o);
 const kinds=[...new Set(['剧情节拍','人物目标','冲突','转折','情绪','伏笔回收','对白','景别','运镜','构图','声音','色彩',...tracks.map(x=>x.track)])];
 const dialog=modal(prev?'编辑标注':'标注 '+tc(start)+(start===end?'':' – '+tc(end)),
 '<label>轨道 · 可自定义<input id="cvTrack" maxlength="38" list="cvKinds" value="'+esc(prev?.track||group||kinds[0])+'"><datalist id="cvKinds">'+kinds.map(k=>'<option>'+esc(k)+'</option>').join('')+'</datalist></label><label>标题<input id="cvLabel" maxlength="140" placeholder="例如，角色第一次改口" value="'+esc(prev?.label||'')+'"></label><label>观察与证据<textarea rows="4" maxlength="2400" id="cvText" placeholder="哪一句话或哪个动作让关系发生变化？">'+esc(prev?.note||'')+'</textarea></label>'+(prev?'<label><input type="checkbox" id="cvDelete">删除这条标注</label>':''),'保存');
 $c('Label').focus();if(!await dialog)return;
 const row={id:prev?.id||uid(),start,end,track:$c('Track').value.trim()||'其他',label:$c('Label').value.trim(),note:$c('Text').value.trim()};
 if(prev&&$c('Delete').checked)project().notes.splice(n,1);
 else{if(!row.label)row.label=row.note.slice(0,36)||row.track;if(prev)project().notes[n]=row;else project().notes.push(row);group=''}
 notes();draw();await save();toast('标注已保存到本机')
}
async function run(recut){
 if(!recut&&!stats.n)throw Error('请先一键拉片或导入切点');
 working=true;stop=false;$c('Cancel').hidden=false;
 try{
  if(recut){
   const prevScope=$('#scope').value,prevSense=$('#sensitivity').value;$('#scope').value=$c('Scope').value;$('#sensitivity').value=project().sense=$c('Sense').value;
   const update=setInterval(()=>state($('#job').textContent||'拆镜中…'),250);
   try{if(!await cut())return}finally{clearInterval(update);$('#scope').value=prevScope;$('#sensitivity').value=prevSense}
   project().data=[];view=extent();offset=0;refresh()
  }
  const [a,z]=extent(),rows=[];v.pause();
  await task('测量画面与声音',async()=>{
   for(let i=a;i<z-.00001;i+=60){
    if(stop)throw Error('已停止测量，切点已保留');
    state('测量色光和声音 · '+Math.floor(100*(i-a)/(z-a))+'%　'+tc(i,false)+' / '+tc(z,false));
    const o=Math.min(z,i+60);
    if(o-i>=.01)rows.push(...await request('sample',{i,o}));
   }
   if(stop)throw Error('已停止测量，切点已保留');
   project().data=rows;project().until=z;await save()
  });
  refresh();toast('拉片完成 · 点击图表定位，拖动选择片段')
 }catch(e){state(e.message);throw e}finally{working=false;$c('Cancel').hidden=true}
}

const schema='cineviz.research-project.v1';
function frameColor([time,hex,brightness,contrast]){
 const [a,b1,c]=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255),max=Math.max(a,b1,c),min=Math.min(a,b1,c),d=max-min;
 const hue=d?Math.round((360+60*(max===a?(b1-c)/d:max===b1?2+(c-a)/d:4+(a-b1)/d))%360):0;
 return {time,hex,hue,saturation:max?sec(d/max*100):0,brightness,contrast}
}
function exportData(){
 const cv=project(),[i,o]=extent(),fileName=r.path.split('/').at(-1),updatedAt=stamp();
 const frames=cv.data.map(frameColor),points=cv.data.filter(x=>x[4]!=null).map(([time,,,,rmsDb,peakDb])=>({time,duration:Math.min(.5,o-time),rmsDb,peakDb}));
 const shots=segments.map((s,j)=>({id:j+1,startTime:s.start,endTime:s.end,duration:sec(s.len),thumbnail:'',dominantColor:s.hex||''}));
 const cuttingDensity=[];let lo=1,hi=1;
 for(let time=i;time<o;time+=2){
  const a=Math.max(i,time-5),z=Math.min(o,time+5);
  while(lo<stats.n&&b.cuts[lo]<a)lo++;
  while(hi<stats.n&&b.cuts[hi]<z)hi++;
  cuttingDensity.push({time,density:sec(60*(hi-lo)/(z-a))})
 }
 const notes=cv.notes.map(x=>({id:x.id,start:x.start,end:x.end,label:x.label,note:x.note,dimension:'other',track:x.track,layer:'human_annotation',author:'工作室',createdAt:cv.created,updatedAt,status:'draft',relatedIds:[]}));
 const semanticTracks={};
 for(const [j,label] of [...new Set(cv.notes.map(x=>x.track))].entries()){
  const key='sundao-'+j;
  semanticTracks[key]={trackId:'coding:'+key,label,valueType:'tags',items:cv.notes.filter(x=>x.track===label).map(x=>({id:x.id,start:x.start,end:x.end,startShot:clamp(index(x.start)+1,1,stats.n),endShot:clamp(index(Math.max(x.start,x.end-.001))+1,1,stats.n),label:x.label,tags:[x.label],detail:x.note}))}
 }
 const method='工作台 · 原片时间轴 · '+tc(i)+' – '+tc(o)+' · FFmpeg 候选切点或手动修订，画面每 0.5 秒采样';
 return {schema,id:cv.id,title:name(r),question:'',createdAt:cv.created,updatedAt,media:{fileName,duration:r.dur,origin:'本机片库',needsRelink:true},
  analysis:{fileName,duration:r.dur,shots,frames,asl:stats.asl,msl:stats.msl,cuttingDensity,palette:frames.filter((x,j)=>j%Math.max(1,Math.ceil(frames.length/12))===0).map(x=>({color:x.hex,thumbnail:''})),polarData:frames.map(x=>({time:x.time,hue:x.hue,saturation:x.saturation,color:x.hex})),analysisMethod:method,analysisStatus:'experimental',analysisNote:method},
  audio:{points,windowSeconds:.5,unit:'dBFS',channelPolicy:'单声道 16 kHz',status:points.length?'measured':'unavailable',note:'每半秒统计 RMS 和峰值'},
  notes,methodIds:[],paperIds:[],revision:1,semanticTracks,characters:[],scenes:[],audioTracks:{dialogue:[],ambience:[],bgm:[],sfx:[]}}
}
function parseProject(d){
 if(d?.schema!==schema||!Array.isArray(d.analysis?.shots)||!d.analysis.shots.length)throw Error('请选择包含镜头的 CineViz v1 项目 JSON');
 const shots=d.analysis.shots,dur=Number(d.media?.duration??d.analysis.duration);
 if(!Number.isFinite(dur)||Math.abs(dur-r.dur)>Math.max(.1,2*frame()))throw Error('项目与原片时长不一致，请先打开对应版本的影片');
 const cuts=[Number(shots[0].startTime)],notes=[],seen=new Set();
 if(!Number.isFinite(cuts[0])||cuts[0]<0)throw Error('无效入点');
 function add(track,x){
  const start=Number(x.start),end=Number(x.end??x.start);
  if(!(start>=0&&end>=start&&end<=r.dur+.1))return;
  const id=String(x.id||uid()).slice(0,160);if(seen.has(id))return;seen.add(id);
  notes.push({id,start:Math.min(start,r.dur),end:Math.min(end,r.dur),label:String(x.label||track).slice(0,140),note:String(x.note||x.detail||'').slice(0,2400),track:String(track||'其他').slice(0,38)})
 }
 for(const s of shots){
  const start=Number(s.startTime),end=Number(s.endTime);
  if(!Number.isFinite(start)||start<0||Math.abs(start-cuts.at(-1))>.05||!(end>cuts.at(-1)&&end<=r.dur+.1&&end>start&&cuts.at(-1)<r.dur))throw Error('镜头不连续或越界，未更改本机数据');
  cuts.push(Math.min(end,r.dur));
  if(s.description||s.scale||s.motion?.label)add('镜头描述',{id:'shot-'+s.id,start,end,label:[s.scale,s.motion?.label].filter(Boolean).join(' · ')||'镜 '+s.id,note:s.description});
 }
 for(const [k,t] of Object.entries(d.semanticTracks||{}))for(const x of t.items||[])add(t.label||k,x);
 for(const [k,t] of Object.entries(d.audioTracks||{}))for(const x of t||[])add(({dialogue:'对白',ambience:'环境声',bgm:'配乐',sfx:'音效'})[k]||k,x);
 for(const x of d.notes||[])add(x.track||x.dimension||'标注',x);
 if(JSON.stringify(notes).length>6e6)throw Error('标注内容过大，请精简项目后再试');
 return {cuts,notes}
}
async function importData(d){
 const {cuts,notes:rows}=parseProject(d);
 if(!await modal('与当前原片关联？','<p>'+esc(d.media?.fileName||d.title)+' → '+esc(r.path.split('/').at(-1))+'</p><p>请核对片名及剪辑版本。将用 '+(cuts.length-1)+' 镜替换本片切点，合并 '+rows.length+' 条候选标注，保留已有笔记。旧采样会清除，可从原片重新测量。人物关系等扩展数据请用在线版查看。</p>','确认导入'))return;
 const old=structuredClone({cuts:b.cuts,cv:project()});
 const ids=new Set(project().notes.map(x=>x.id));
 b.cuts=cuts;project().data=[];project().notes.push(...rows.filter(x=>!ids.has(x.id)));
 try{await save()}catch(e){Object.assign(b,old);throw e}
 page=offset=0;view=extent();shots();paint();refresh();toast('已导入 · 可沿用切点测量')
}
async function output(){
 if(!stats.n)throw Error('请先拆镜或导入项目');
 const [a,z]=extent();
 if(!await modal('导出拉片研究','<select id="cvFormat"><option value="xlsx">Excel · 概览、逐镜数据、多轨标注、色光与声音</option><option value="json">CineViz v1 JSON · 基础交换</option></select><p>范围 '+tc(a)+' – '+tc(z)+'，保留原片时间码。'+(a||z<r.dur-.001?'当前只拆了部分影片，建议整片分析后再与外部交换。':'')+'</p><p class="sub">JSON 含文件名、切点、测量和本页手工或导入标注，不含原片、预览图、圈画笔迹、剧本文本和播放标记。Excel 含关联分场和播放标记。均保存到本机。</p>','导出'))return;
 const op=$c('Format').value;
 const sheets=[
 [['指标','结果'],['片名',name(r)],['开始',tc(a)],['结束',tc(z)],['镜头数',stats.n],['均长（秒）',stats.asl],['中位（秒）',stats.msl],['最长（秒）',stats.long],['每分钟切点数',stats.density],['画面采样','0.5 秒，缩略帧均色与亮度标准差，未采样留空'],['声音','单声道 RMS / 峰值，dBFS']],
 [['镜号','入点','出点','时长（秒）','中段均色','平均亮度 %','平均反差 %','RMS dBFS'],...segments.map((s,j)=>[j+1,tc(s.start),tc(s.end),sec(s.len),s.hex,s.y,s.c,s.db])],
 [['轨道','入点','出点','标题','记录'],...tracks.map(x=>[x.track,tc(x.start),tc(x.end),x.label,x.note])],
 [['原片秒数','均色','亮度 %','反差 %','RMS dBFS','峰值 dBFS'],...project().data]];
 const result=await task('导出研究',()=>request(op,op==='xlsx'?{sheets}:{project:exportData()}));
 done(result);if(await modal('已保存到导出文件夹','<p>'+esc(result.file)+'</p>','定位文件','留在工作台'))bridge('show:'+result.file)
}
async function handle(k,n){
 if(k==='stop'){stop=true;if(cutJob)await api('cancel',{});state('正在停止…');return}
 if(working||busy||cutJob)throw Error('请等待当前分析，或先点取消');
 switch(k){
 case 'exit':return leave();
 case 'write':await leave();$('#bench .writerLaunch').click();return;
 case 'ai':await leave();showTab('ai');return;
 case 'online':v.pause();return warning();
 case 'help':return modal('怎样读这张图','<p>从当前播放头起试拆一分钟。点图定位，拖动框选，＋ / － 以播放头为中心缩放，触控板横滑平移。点分镜选中整镜，I / O 调整范围，L 循环，← / → 逐帧。</p><p>绿柱是镜长，紫柱是每 10 秒内切点数，最后一格可能不足 10 秒。色条是缩小画面的均色。浅黄为亮度，深黄为亮度标准差。浅蓝为单声道 RMS，深蓝为峰值。悬停查看数值。</p><p class="sub">测量每半秒采样，极短镜头可能没有采样。切点是候选位置，可暂停后手动增删。选中一段，添加标注或转去剧本拉片，选择从当前选区反写。</p>','知道了','');
 case 'run':return run(true);
 case 'measure':return run(false);
 case 'split':case 'merge':editCut(k==='merge');await save();refresh();return;
 case 'import':$c('File').click();return;
 case 'export':return output();
 case 'draw':return sketch();
 case 'point':case 'edit':case 'add':return project().notes[n]?.strokes?sketch(n):annotate(n,k==='point');
 case 'seekTag':{const m=tracks[n];if(m.strokes){go(m.start);return sketch(n)}if(m.end>m.start)setRange(m.start,m.end);else{loop=false;toggle('loop',false)}go(m.start);break}
 case 'pick':case 'before':case 'after':{
  const j=k==='pick'?n:clamp(index(now())+(k==='before'?-1:1),0,segments.length-1);
  if(!stats.n)throw Error('请先拆镜');selectShot(j,true);if(offset!==Math.floor(j/size)){offset=Math.floor(j/size);strip()}break}
 case 'prevPage':case 'nextPage':case 'locate':offset=k==='locate'?Math.floor(index(now())/size):offset+(k==='nextPage'?1:-1);strip();if(k==='locate')root.querySelector('[data-n="'+index(now())+'"][data-cv="pick"]')?.scrollIntoView({block:'nearest'});break;
 case 'closer':case 'farther':return zoomAt(now(),k==='closer'?.5:2);
 case 'fit':view=extent();break;
 default:await action(k)
 }
 draw();tick()
}
root.onclick=e=>{const el=e.target.closest('[data-cv]');if(el)handle(el.dataset.cv,Number(el.dataset.n)).catch(fail)};
document.addEventListener('keydown',e=>{
 if(root.hidden||$('#dialog').open||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('textarea,select,input:not([type=range])'))return;
 const k=({' ':'play',arrowleft:'prev',arrowright:'next',i:'in',o:'out',l:'loop',j:'before',k:'after',escape:'exit'})[e.key.toLowerCase()];
 if(k){e.preventDefault();if(!e.repeat||k==='prev'||k==='next')handle(k).catch(fail)}
})
})();

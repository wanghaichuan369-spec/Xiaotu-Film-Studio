'use strict';
const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s)),v=$('#v'),btn=k=>$('[data-do="'+k+'"]');
const esc=x=>String(x??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const bridge=s=>window.webkit.messageHandlers.filmBridge.postMessage(s);
const clamp=(x,l,h)=>Math.min(h,Math.max(l,x)), sec=t=>Math.round(t*100000)/100000;
function tc(t,ms=true){t=Math.round(Math.max(0,t||0)*1000);return [Math.floor(t/3600000),Math.floor(t/60000)%60,Math.floor(t/1000)%60].map(x=>('0'+x).slice(-2)).join(':')+(ms?'.'+String(t%1000).padStart(3,'0'):'')}
function parseT(s){if(!/^\d+(:\d+){0,2}(\.\d+)?$/.test(s.trim()))throw Error('请输入 01:23:45.000 或秒数');return s.split(':').reduce((a,x)=>a*60+Number(x),0)}
let db,r,b,cat='',active='ai',base=0,proxy=false,loop=false,zoom=false,ready=false,pending=null,autoPlay=false,lastFile='',busy=0,toastTimer,saveTimer,chain=Promise.resolve(),cutJob=false,token=0,editVersion=0,playing=0;
const name=x=>x.alias||x.name,frame=()=>1/r.fps,now=()=>pending??(base+(v.currentTime||0)), payload=()=>({id:r?.id,i:b?.i,o:b?.o});
const msg=t=>$('#status').textContent=t;
function toast(t){clearTimeout(toastTimer);$('#toast').textContent=t;$('#toast').hidden=false;toastTimer=setTimeout(()=>$('#toast').hidden=true,3600)}
function fail(e){const t=e?.message||String(e);toast(t);msg(t)}
async function api(k,body){
 const u=await fetch(body?'/api/'+k:'/'+k,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 const o=await u.json().catch(()=>({error:'服务暂时不可用'}));if(!u.ok||o.error&&k!=='status'&&k!=='cancel')throw Error(o.error||'操作失败');return o
}
async function task(title,fn){if(busy)throw Error('请等待当前任务完成');busy++;msg(title+'…');try{const x=await fn();msg(title+'完成');return x}finally{busy--}}
function done(o){lastFile=o.file;$('#reveal').hidden=false;$('#reveal').textContent='定位 '+lastFile+' ↗';toast('已保存到导出文件夹')}
function modal(title,content,yes='确定',cancel='取消'){
 return new Promise(resolve=>{
 const d=$('#dialog');$('#dialogBody').innerHTML='<h3>'+esc(title)+'</h3>'+content+'<div class="row"><i></i>'+(cancel?'<button id="no">'+esc(cancel)+'</button>':'')+'<button id="yes" class="accent">'+esc(yes)+'</button></div>';
 if($('#no'))$('#no').onclick=()=>d.close('no');$('#yes').onclick=()=>d.close('yes');d.returnValue='no';d.onclose=()=>resolve(d.returnValue==='yes');d.showModal()})
}
function library(){
 const items=db.items,query=$('#search').value.toLowerCase().trim();
 $('#stats').textContent=items.length+' 个文件 · '+(items.reduce((s,x)=>s+x.size,0)/1e9).toFixed(1)+' GB';
 const cats=[['','全部'],['fav','★ 收藏'],...Array.from(new Set(items.map(x=>x.group))).map(g=>[g,g])];
 $('#cats').innerHTML=cats.map(([k,t])=>'<button data-cat="'+esc(k)+'" class="'+(cat===k?'on':'')+'">'+esc(t)+'</button>').join('');
 const show=items.filter(x=>(!cat||(cat==='examples'?x.example:cat==='fav'?x.favorite:x.group===cat))&&[x.name,x.alias,x.path,x.year].join(' ').toLowerCase().includes(query));
 show.sort((a,b)=>Number(b.id===db.last)-Number(a.id===db.last)||Number(!!b.favorite)-Number(!!a.favorite));
 $('#grid').innerHTML=show.map(x=>'<button class="tile" data-film="'+x.id+'" title="'+esc(x.path)+'" '+(!x.online?'disabled':'')+'><div class="poster">'+(x.online?'<img loading="lazy" src="/cover/'+x.id+'">':'')+'<span>'+(!x.online?'原片离线':x.dur?tc(x.dur,false):'待载入')+'</span><b>'+(x.favorite?'★ ':'')+(x.id===db.last?'最近观看':'')+'</b></div><strong>'+esc(name(x))+'</strong><small>'+esc([cat==='examples'?x.example:x.group,x.year,x.h?x.h+'p':'',x.path.split('.').pop().toUpperCase()].filter(Boolean).join(' · '))+'</small></button>').join('')||'<p class="sub">暂无匹配影片。请在「本地素材」添加视频文件或文件夹，或更换筛选条件。</p>';
}
async function addFilms(paths){const n=db.items.length;db=await task('扫描片库',()=>api('scan',{paths}));cat='';$('#search').value='';library();toast('片库已刷新，共 '+db.items.length+' 个文件')}
window.addFilms=paths=>addFilms(paths).catch(fail);
function collect(){
 if(!r)return;
 Object.assign(b,{time:sec(now()),goal:$('#goal').value,note:$('#note').value,tags:$('#tags').value,prompt:$('#prompt').value,checks:all('.checks input:checked').map(e=>e.value)})
}
function save(){
 clearTimeout(saveTimer);if(!r)return chain;collect();const body={id:r.id,book:structuredClone(b)},ver=++editVersion;$('#saved').textContent='保存中';
 chain=chain.catch(()=>{}).then(()=>api('save',body)).then(()=>{if(ver===editVersion)$('#saved').textContent='已保存到本机'}).catch(e=>{$('#saved').textContent='保存失败';throw e});return chain
}
function later(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(fail),550)}
window.filmFlush=async()=>{v.pause();await save()};window.filmLeaveStatus=async()=>[...(busy?['正在处理选区']:[]),...(cutJob?['正在拆镜']:[])];
async function openFilm(id){
 if(busy)return;
 const x=await task('载入影片',()=>api('open',{id}));r=x.item;db.last=id;
 let item=db.items.find(f=>f.id===id);Object.assign(item,r);
 b={time:0,i:0,o:Math.min(5,r.dur),marks:[],cuts:[],cards:[],...x.book};
 if(cat==='examples'&&x.example){
 const sample=structuredClone(x.example);
 const match=b.cards.findIndex(c=>c.i===sample.i&&c.o===sample.o&&c.example);
 if(match<0&&!b.cards.some(c=>c.i===sample.i&&c.o===sample.o))b.cards.push(sample);
 if(!b.note&&!b.prompt||b.example&&b.note===sample.note&&b.prompt===sample.prompt){
 Object.assign(b,sample,{time:sample.i});
 }else if(!b.cards.some(c=>c.note===b.note&&c.prompt===b.prompt)){
 toast('已保留上次草稿，示范可在拉片卡中查看')
 }else Object.assign(b,sample,{time:sample.i});
 }
 b.i=clamp(b.i,0,r.dur-frame());b.o=clamp(b.o,b.i+frame(),r.dur);
 $('#shelf').hidden=true;$('#bench').hidden=false;$('main').classList.remove('wide');$('#pin').hidden=true;toggle('freeze',false);
 $('#filmTitle').textContent=name(r);$('#filmTitle').title=r.path;$('#info').title=[r.license,r.source].filter(Boolean).join('  ');$('#info').textContent=r.w+' × '+r.h+'  ·  '+(+r.fps.toFixed(3))+' fps  ·  '+r.codec.toUpperCase()+'  ·  '+tc(r.dur,false);
 $('#star').textContent=r.favorite?'★':'☆';$('#star').classList.toggle('on',!!r.favorite);
 for(const k of ['goal','prompt','note','tags'])$('#'+k).value=b[k]||'';
 for(const el of all('.checks input'))el.checked=!b.checks||b.checks.includes(el.value);
 $('#dur').textContent='/ '+tc(r.dur,false);
 $('#findnote').value='';$('#reveal').hidden=true;$('#job').textContent='';loop=zoom=false;btn('loop').classList.remove('on');btn('zoom').classList.remove('on');
 proxy=!r.native||!!b.compat;ready=false;pending=clamp(b.time,0,r.dur-frame());active='ai';showTab('ai');renderRange();loadSource(pending,false);
 msg('空格播放 · ← → 逐帧 · I / O 选区 · M 标记 · S 截图');later()
}
function loadSource(t,play){
 token++;pending=t;ready=false;autoPlay=play;v.pause();base=proxy?Math.floor(t/40)*40:0;
 $('#busy').hidden=false;$('#busy').textContent=proxy?'正在解码当前 40 秒…':'载入原片…';btn('compat').classList.toggle('on',proxy);btn('compat').title='按需解码 40 秒预览，跨段时可能短暂停顿。截图与 GIF 使用原片。';
 v.src=proxy?'/proxy/'+r.id+'?t='+base:'/movie/'+r.id;v.load();paint()
}
v.onloadedmetadata=()=>{if(!r)return;ready=true;const t=pending??base;pending=null;v.currentTime=Math.max(0,t-base);v.playbackRate=parseFloat($('#speed').value);$('#busy').hidden=true;paint();if(autoPlay)v.play().catch(fail)};
v.onerror=()=>{if(!r||!v.getAttribute('src'))return;if(!proxy){proxy=true;loadSource(pending??b.time,autoPlay)}else{$('#busy').hidden=false;$('#busy').textContent='片段解码失败，请换一个时间点或检查原片';ready=false}};
function go(t,play=false){
 if(!r||!Number.isFinite(t))return;
 t=clamp(t,0,Math.max(0,r.dur-frame()));
 if(proxy&&(t<base||t>=base+40)){loadSource(t,play);return}
 if(!ready){pending=t;autoPlay=play;paint();return}
 if(!play)v.pause();pending=null;v.currentTime=t-base;if(play)v.play().catch(fail);paint();later()
}
function step(sign){const at=Math.round(now()*r.fps)+sign;go(at/r.fps)}
function playback(){
 if(!ready){autoPlay=!autoPlay;return}
 if(!v.paused){v.pause();return}
 if(loop&&(now()>=b.o-.005||now()<b.i))go(b.i,true);else if(now()>=r.dur-frame())go(0,true);else v.play().catch(fail)
}
function tick(){
 if(!r||v.paused)return;
 if(loop&&now()>=b.o-.005)go(b.i,true);
 else if(proxy&&v.currentTime>=40&&base+40<r.dur)loadSource(base+40,true);
 paint();if(!v.paused)playing=requestAnimationFrame(tick)
}
v.onplay=()=>{$('#play').textContent='Ⅱ';cancelAnimationFrame(playing);playing=requestAnimationFrame(tick)};
v.onpause=()=>{$('#play').textContent='▶';cancelAnimationFrame(playing);if(r)later()};
v.onended=()=>{if(!r)return;if(loop)go(b.i,true);else if(proxy&&base+40<r.dur-.05)loadSource(base+40,true)};
v.onseeked=()=>{paint();guide()};v.onclick=playback;
$('#speed').onchange=()=>v.playbackRate=parseFloat($('#speed').value);$('#guides').onchange=()=>guide();
$('#tc').onkeydown=e=>{if(e.key==='Enter')try{go(parseT(e.target.value));e.target.blur()}catch(err){fail(err)}};
function guide(){
 const c=$('#overlay'),W=c.clientWidth,H=c.clientHeight;if(!r||!W||!H)return;
 c.width=W*2;c.height=H*2;const g=c.getContext('2d'),a=(v.videoWidth||r.w)/(v.videoHeight||r.h),w=Math.min(W,H*a),h=w/a;g.scale(2,2);g.translate((W-w)/2,(H-h)/2);
 g.strokeStyle='#ffdb98d9';g.lineWidth=.85;g.shadowBlur=2;g.shadowColor='black';
 const k=$('#guides').selectedIndex;
 function line(x,y,u,z){g.beginPath();g.moveTo(w*x,h*y);g.lineTo(w*u,h*z);g.stroke()}
 if([1,2,3,7].includes(k))for(const t of k===3?[.5]:k===2?[.382,.618]:[1/3,2/3]){line(t,0,t,1);line(0,t,1,t)}
 if(k===4||k===7){line(0,0,1,1);line(0,1,1,0)}
 if(k===5)for(const p of [.05,.1])g.strokeRect(w*p,h*p,w*(1-2*p),h*(1-2*p));
 if(k===6){const q=Math.max(0,(h-w/2.39)/2);g.fillStyle='#000c';g.fillRect(0,0,w,q);g.fillRect(0,h-q,w,q)}
}
let bounds=[0,1],drag=null;
function paint(){
 if(!r)return;const t=now();if(document.activeElement!==$('#tc'))$('#tc').value=tc(t);
 const c=$('#track'),w=c.clientWidth,h=c.clientHeight;if(!w||!h)return;
 if(c.width!==w*2||c.height!==h*2){c.width=w*2;c.height=h*2}
 const g=c.getContext('2d');g.setTransform(2,0,0,2,0,0);g.fillStyle='#202629';g.fillRect(0,0,w,h);
 let span=zoom?Math.min(r.dur,Math.max(12,Math.min(120,(b.o-b.i)*2))):r.dur,start=clamp(t-span/2,0,r.dur-span);
 if(drag)[start,span]=drag;bounds=[start,span];
 const x=a=>(a-start)*w/span;
 g.fillStyle='#31564f';g.fillRect(x(b.i),17,Math.max(2,x(b.o)-x(b.i)),h-17);
 g.font='10px ui-monospace,monospace';g.fillStyle='#94a2a6';
 const n=Math.max(2,Math.floor(w/100));
 for(let j=0;j<n;j++){g.fillText(tc(start+j*span/n,false),j*w/n+4,12);g.fillRect(j*w/n,16,1,6)}
 g.fillStyle='#85a1a6';for(const a of b.cuts)if(a>=start&&a<=start+span)g.fillRect(x(a),h-15,1,15);
 g.fillStyle='#f0b270';for(const a of b.marks)g.fillRect(x(a)-2,18,4,9);
 g.fillStyle='#87d8c1';for(const a of [b.i,b.o])g.fillRect(x(a)-1,17,2,h-17);
 g.fillStyle='#ffcc8e';g.fillRect(x(t)-1,0,2,h)
}
const track=$('#track'),pointer=e=>bounds[0]+clamp((e.clientX-track.getBoundingClientRect().left)/track.clientWidth,0,1)*bounds[1];
track.onpointerdown=e=>{drag=bounds.slice();track.setPointerCapture(e.pointerId);v.pause();pending=pointer(e);paint()};
track.onpointermove=e=>{const t=pointer(e);if(drag){pending=t;paint()}const a=$('#readout');a.style.display='block';a.style.left=clamp(e.offsetX-42,0,track.clientWidth-100)+'px';a.textContent=tc(t)};
track.onpointerup=e=>{const t=pointer(e);drag=null;pending=null;go(t)};track.onpointercancel=()=>{drag=null;pending=null};track.onpointerleave=()=>$('#readout').style.display='none';
new ResizeObserver(()=>{guide();paint()}).observe($('#live'));
function showTab(k){active=k;$('main').classList.remove('wide');for(const el of all('nav button'))el.classList.toggle('on',el.dataset.tab===k);for(const el of all('#right>section'))el.hidden=el.id!==k;$('#right').scrollTop=0;if(k==='notes')cards();if(k==='shots')shots()}
function setRange(i,o,reset=true){
 if(busy)throw Error("请等待当前分析或导出完成");
 i=clamp(i,0,r.dur-frame());o=clamp(o,i+frame(),r.dur);
 if(reset&&(Math.abs(b.i-i)>.0001||Math.abs(b.o-o)>.0001)){delete b.analysis;delete b.reply;delete b.example;$('#prompt').value='';b.prompt=''}
 b.i=i;b.o=o;renderRange();later()
}
function still(t){return '/still/'+r.id+'?t='+sec(t)}
function renderRange(){
 const text=tc(b.i)+' → '+tc(b.o)+'　'+(b.o-b.i).toFixed(2)+' s';$('#range').textContent=text;$('#range').title=text+' · 点击精确编辑时间';
 $('#triplet').innerHTML=[b.i,(b.i+b.o)/2,Math.max(b.i,b.o-frame())].map((t,j)=>'<button data-jump="'+t+'"><img src="'+still(t)+'"><span>'+['起幅','中段','落幅'][j]+'</span></button>').join('');
 $('#num').textContent=b.cards.length||'';result();paint()
}
function result(){
 const a=b.analysis;$('#prompts').hidden=!a;
 if(!a){$('#result').innerHTML='<p class="sub">用 I / O 框选一个连续镜头，点击「分析选区」。可单独勾选要迁移的摄影手法。建议 3 至 10 秒，最多 120 秒。</p>';return}
 $('#result').innerHTML='<p class="sub">'+esc(a.detail)+'</p>'+Object.entries(a.parts).map(([k,p])=>'<div class="panel"><div class="row"><b>'+k+'</b><i></i><button data-part="'+k+'">复制</button></div><p>'+esc(p)+'</p></div>').join('')+'<div id="swatches">'+a.colors.map(c=>'<button title="'+esc(c.hex)+' · '+c.pct+'%" data-color="'+esc(c.hex)+'" style="background:'+esc(c.hex)+'"></button>').join('')+'</div><small>亮度中值 '+a.median+'/255　反差跨度 '+a.contrast+'　饱和度 '+a.sat+'%</small>';
 $('#toBoard').disabled=!a.canTrack;$('#toBoard').title=a.canTrack?'生成近似摇俯、旋转及变焦关键帧':'有疑似切点或有效跟踪不足，请缩短选区';
 $('#reply').innerHTML=b.reply?'<div class="row"><strong>智能体批注</strong><i></i><button data-do="copyreply">复制</button></div>'+esc(b.reply):''
}
function compose(){
 if(!b.analysis)return;const keys=all('.checks input:checked').map(e=>e.value);
 $('#prompt').value=($('#goal').value.trim()||'原创人物与场景')+'，单镜头 '+(b.o-b.i).toFixed(2)+' 秒。\n'+keys.map(k=>'【'+k+'】'+b.analysis.parts[k]+'。').join('\n');later()
}
async function analyse(){
 const a=payload();v.pause();showTab('ai');
 const data=await task('正在跟踪背景、分析构图和提取色板',()=>api('analyse',{...a,goal:$('#goal').value}));
 if(r?.id!==a.id||b.i!==a.i||b.o!==a.o)throw Error('选区已改变，请重新分析');
 b.analysis=data;delete b.reply;delete b.example;result();compose();await save()
}

function cards(){
 const q=$('#findnote').value.trim().toLowerCase();
 $('#cards').innerHTML=b.cards.map((c,j)=>[c,j]).filter(([c])=>[c.tags,c.note,c.prompt,c.reply].join(' ').toLowerCase().includes(q)).sort(([c],[d])=>c.i-d.i).map(([c,j])=>'<div class="clip"><img loading="lazy" src="'+still(c.i)+'"><button data-card="'+j+'"><b>'+esc(c.tags||tc(c.i))+'</b><small>'+tc(c.i,false)+' · '+(c.o-c.i).toFixed(2)+' s</small>'+esc((c.note||c.prompt||'选区').slice(0,54))+'</button><button data-remove="'+j+'">×</button></div>').join('')||'<p class="sub">没有匹配的拉片卡。点击「存入当前选区」可保存笔记、提示词和智能体批注。</p>';
 $('#num').textContent=b.cards.length||''
}
async function savecard(){
 if(busy)throw Error('请等待当前分析完成');
 collect();let card={};for(const k of ['i','o','goal','prompt','analysis','note','tags','checks','reply','example'])card[k]=b[k];
 card.parts=b.analysis?.parts||{};let ix=b.cards.findIndex(c=>Math.abs(b.i-c.i)<.001&&Math.abs(b.o-c.o)<.001);
 if(ix>=0){if(!await modal('更新这段拉片卡？','<p>入点和出点相同。确认后用当前内容更新已存卡片。</p>','更新'))return;b.cards[ix]=card}else b.cards.push(card);
 await save();cards();toast('已存入本片拉片卡')
}
async function recall(j){
 if(busy)throw Error('请等待当前分析或导出完成');
 const c=b.cards[j];if(!c)return;
 Object.assign(b,{analysis:null,reply:null,example:false},c);for(const k of ['goal','prompt','note','tags'])$('#'+k).value=c[k]||'';
 for(const el of all('.checks input'))el.checked=!c.checks||c.checks.includes(el.value);
 setRange(c.i,c.o,false);go(c.i);showTab(c.analysis?'ai':'notes')
}
let page=0;
function shots(){
 $('#marks').innerHTML=b.marks.length?'<div class="panel"><b>时间标记</b><div>'+b.marks.map((t,j)=>'<button data-jump="'+t+'">'+tc(t)+'</button><button data-unmark="'+j+'">×</button>').join(' ')+'</div></div>':'';
 const n=b.cuts.length-1,el=$('#shotlist');if(n<=0){el.innerHTML='';return}
 page=clamp(page,0,Math.floor((n-1)/25));
 const lens=b.cuts.slice(1).map((t,j)=>t-b.cuts[j]).sort((x,y)=>x-y);
 el.innerHTML='<div class="panel"><b>'+n+' 镜 · 平均 '+((b.cuts[n]-b.cuts[0])/n).toFixed(2)+' s</b><small>　中位 '+((lens[Math.floor(n/2)]+lens[Math.floor((n-1)/2)])/2).toFixed(2)+' s</small></div><div class="row"><button data-page="-1">‹ 上页</button><span>'+(page+1)+' / '+Math.ceil(n/25)+'</span><button data-page="1">下页 ›</button><button data-do="locate">定位当前</button></div>'+b.cuts.slice(page*25,Math.min(n,page*25+25)).map((t,k)=>{
 const j=page*25+k,o=b.cuts[j+1];return '<div class="clip"><img loading="lazy" src="'+still((t+o)/2)+'"><button data-shot="'+j+'" class="'+(b.i===t?'on':'')+'">镜 '+String(j+1).padStart(3,'0')+'　'+(o-t).toFixed(2)+' s<small>'+tc(t)+' → '+tc(o)+'</small></button></div>'}).join('')
}
async function cut(){
 if(cutJob)return;const scope=$('#scope').value,a=payload();
 if(scope==='all'){a.i=0;a.o=r.dur}if(scope==='minute'){a.i=now();a.o=Math.min(a.i+60,r.dur)}
 if(b.cuts.length&&!await modal('重新拆镜？','<p>本片已有的切点将被替换。你的笔记与标记会保留。</p>','开始'))return;
 v.pause();cutJob=true;btn('cut').disabled=true;
 try{
 await api('cut',{...a,threshold:+$('#sensitivity').value});
 while(true){
 const j=await api('status',{});if(j.error)throw Error(j.error);
 if(!j.running){
 b.cuts=[j.i,...j.cuts,j.o];if(b.cv)b.cv.data=[];page=0;shots();paint();await save();$('#job').textContent='已完成 · '+(b.cuts.length-1)+' 个候选镜头';msg('拆镜完成');return true}
 $('#job').innerHTML='拆镜中 '+(j.progress*100).toFixed(0)+'% · 已识别 '+j.cuts.length+' 个切点 <button data-do="cancel">取消</button>';
 await new Promise(res=>setTimeout(res,550))
 }
 }catch(e){$('#job').textContent=e.message;throw e}finally{cutJob=false;btn('cut').disabled=false}
}
function editCut(remove){
 if(cutJob||busy)throw Error('请等待当前任务完成');const t=sec(now());
 if(!b.cuts.length)b.cuts=[0,r.dur];
 if(remove){if(b.cuts.length<3)return;const pos=b.cuts.slice(1,-1).reduce((a,x)=>Math.abs(x-t)<Math.abs(a-t)?x:a);if(Math.abs(pos-t)>1)throw Error('先将播放头移到切点前后 1 秒内');b.cuts.splice(b.cuts.indexOf(pos),1)}
 else{if(b.cuts.some(x=>Math.abs(x-t)<frame()*.9)||t<b.cuts[0]||t>b.cuts.at(-1))throw Error('请在已拆镜范围内选择新的切点');b.cuts.push(t);b.cuts.sort((a,b)=>a-b)}
 page=Math.floor(Math.max(0,b.cuts.findLastIndex(x=>x<=t))/25);shots();paint();later()
}
let secret='',endpoint='',model='';
async function settings(){
 const ok=await modal('连接视觉智能体','<p class="sub">可用当前 Mac 的 Codex 登录，也可接入兼容 Chat Completions 的多模态服务。填写 HTTPS 地址或本机服务，如 http://127.0.0.1:11434/v1。地址与模型在成功调用后记住，密钥只在本次拉片窗口内使用。</p><label>分析方式<select id="via"><option value="codex">Codex · 本机登录，联网分析</option><option value="api">自定义视觉接口</option></select></label><div id="custom"><label>服务地址<input id="ep" autocomplete="off" placeholder="https://…/v1"></label><label>视觉模型 ID<input id="model" autocomplete="off"></label><label>API 密钥（本机服务可留空）<input id="key" autocomplete="off" type="password"></label></div><p class="sub">默认只用本机分析。选择视觉智能体后仍需逐次确认，第三方可能收费。</p>','本次使用');return ok
}
async function config(){
 const waiting=settings();const current=endpoint||db.endpoint||'codex';$('#via').value=current==='codex'?'codex':'api';$('#via').onchange=()=>$('#custom').hidden=$('#via').value==='codex';$('#via').onchange();$('#ep').value=current==='codex'?'':current;$('#model').value=model||db.model||'';$('#key').value=secret;
 if(!await waiting)return false;
 if($('#via').value==='codex'){endpoint='codex';model='本机 Codex 默认视觉模型';secret='';toast('已选 Codex，精拉时确认发送');return true}
 const target=$('#ep').value.trim();if(endpoint&&target!==endpoint&&secret&&$('#key').value===secret){secret='';throw Error('已清空原服务密钥。请重新填写新地址和对应密钥。')}
 endpoint=target;model=$('#model').value.trim();secret=$('#key').value;return !!(endpoint&&model)
}
async function agent(){
 if(!endpoint){endpoint=db.endpoint||'codex';model=db.model||'本机 Codex 默认视觉模型'}
 if(!(model&&endpoint)&&!await config())return;
 const a=payload();v.pause();
 if(!await modal('确认这一次视觉分析','<p>接收服务　<em>'+esc(endpoint==='codex'?'Codex · 使用本机登录，联网分析':endpoint)+'</em><br>模型　'+esc(model)+'<br>范围　'+tc(a.i)+' → '+tc(a.o)+'</p><p>发送五张 720 像素宽的选区画面、选区长度、画面测量、当前提示词与下方任务。不会发送整部电影、文件路径、声音或笔记。请确认可将画面提供给该服务，可能产生费用。</p><textarea id="question" rows="3" style="width:100%">请分解镜头调度与剪辑意图，并转写成新场景的拍摄指令。</textarea>','发送这五帧'))return;
 const question=$('#question').value+'\n'+$('#prompt').value+'\n'+b.analysis.detail+'\n选区 '+(a.o-a.i).toFixed(2)+' 秒';
 const x=await task('视觉智能体分析',()=>api('agent',{...a,question,cfg:{endpoint,model,key:secret},confirmed:true}));
 if(b.i!==a.i||b.o!==a.o)throw Error('选区已改变，回复未写入');b.reply=x.reply;result();await save();$('#reply').scrollIntoView({block:'start'})
}
async function gif(){
 v.pause();if(b.o-b.i>30.001)throw Error('GIF 最长 30 秒，请调整入点和出点');
 if(!await modal('制作循环 GIF','<p>'+tc(b.i)+' → '+tc(b.o)+'　'+(b.o-b.i).toFixed(2)+' 秒</p><label>宽度<select id="width"><option>320</option><option>480</option><option selected>640</option><option>960</option><option>1280</option></select></label><label>每秒帧数<select id="rate"><option>6</option><option>8</option><option selected>12</option><option>15</option><option>20</option><option>24</option></select></label><p class="sub">自动生成选区调色板，使用原片画面，无辅助线、无声音。较长或大尺寸 GIF 会占用更多空间。</p>','导出 GIF'))return;
 done(await task('GIF 导出',()=>api('gif',{...payload(),fps:+$('#rate').value,width:+$('#width').value})))
}
async function report(type){
 if(!b.cards.length)throw Error('请先存一张拉片卡');await save();done(await task('导出拉片报告',()=>api('report',{id:r.id,type})))
}
async function board(){
 if(!await modal('带到分镜练习','<p>将本段的背景运动拟合成可编辑的摇、俯仰、旋转和变焦关键帧。使用中性人物与布景，提示词写入剧本。二维画面不能唯一确定摄影机位移、焦距或景深。</p>','生成并打开'))return;
 if(cutJob)throw Error('请先等待拆镜完成');await save();const out=await api('board',{...payload(),analysis:b.analysis,prompt:$('#prompt').value});done(out);bridge(out.path)
}
function copy(t){bridge('copy:'+t);toast('已复制到剪贴板')}
function toggle(k,force){return btn(k).classList.toggle('on',force)}
async function action(k){
 switch(k){
 case 'add':{
  const handler=window.webkit?.messageHandlers?.openLibrary;
  if(handler)handler.postMessage(null);
  else toast('请点击上方「本地素材」添加文件或文件夹。');
  return;
 }
 case 'refresh':return addFilms([]);
 case 'folder':return bridge('folder');
 case 'reveal':return bridge('show:'+lastFile);
 case 'settings':return config();
 case 'back':
 if(busy||cutJob)throw Error('请先完成或取消当前任务');v.pause();await save();r=null;ready=false;v.removeAttribute('src');v.load();$('#shelf').hidden=false;$('#bench').hidden=true;library();return;
 case 'star':case 'rename':{
 const a={id:r.id};if(k==='star')a.favorite=!r.favorite;else{if(!await modal('编辑片名','<p class="sub">'+esc(r.path)+'</p><input id="alias" value="'+esc(name(r))+'"><p class="sub">只改片库显示名，原文件名保持不变。</p>','保存'))return;a.alias=$('#alias').value}
 const x=await api('edit',a);Object.assign(r,x);Object.assign(db.items.find(y=>y.id===r.id),x);$('#filmTitle').textContent=name(r);$('#star').textContent=r.favorite?'★':'☆';toggle('star',!!r.favorite);return}
 case 'keys':return modal('拉片快捷键','<p>空格　播放 / 暂停<br>← / →　前后逐帧　　Shift + ← / →　前后 5 秒<br>I / O　入点 / 出点　　L　循环选区<br>M　标记　　S　截图　　G　制作 GIF<br>F　专注视图　　A　分析选区<br>J / K　上一镜 / 下一镜<br>点击时间码输入秒数或时分秒，回车跳转。</p><p class="sub">逐帧按影片平均帧率换算。可变帧率或兼容播放时，预览时刻与原片取帧可能有偏差。</p>','知道了','');
 case 'play':return playback();
 case 'prev':return step(-1);
 case 'next':return step(1);
 case 'in':{const t=now();setRange(t,t>=b.o?Math.min(r.dur,t+5):b.o);return}
 case 'out':{const t=now();setRange(t<=b.i?Math.max(0,t-5):b.i,t);return}
 case 'range':{
 const choice=await modal('精确选区','<p class="sub">输入时分秒或总秒数。出点不包含在选区内。</p><label>入点<input id="from" value="'+tc(b.i)+'"></label><label>出点<input id="to" value="'+tc(b.o)+'"></label>','应用并跳转');
 if(!choice)return;const i=parseT($('#from').value),o=parseT($('#to').value);if(!(o>i&&i<r.dur&&o<=r.dur+.001))throw Error('请检查起止时间');setRange(i,o);go(i);return}
 case 'short':return setRange(now(),now()+5);
 case 'loop':loop=!loop;toggle('loop',loop);if(loop)go(b.i,true);return;
 case 'zoom':zoom=!zoom;toggle('zoom',zoom);paint();return;
 case 'mute':v.muted=!v.muted;toggle('mute',v.muted);return;
 case 'mono':toggle('mono',$('#screen').classList.toggle('mono'));return;
 case 'wide':$('main').classList.toggle('wide');return;
 case 'full':return document.fullscreenElement?document.exitFullscreen():$('#screen').requestFullscreen();
 case 'compat':if(!r.native)throw Error('此格式需要兼容播放，截图和 GIF 仍读取原片');proxy=!proxy;b.compat=proxy;loadSource(now(),!v.paused);later();return;
 case 'freeze':{const pin=$('#pin');pin.hidden=!pin.hidden;toggle('freeze',!pin.hidden);if(!pin.hidden){$('#pin img').src=still(now());$('#pin small').textContent=tc(now())}return}
 case 'mark':if(!b.marks.some(x=>Math.abs(x-now())<frame()/2))b.marks.push(sec(now()));b.marks.sort((x,y)=>x-y);paint();showTab('shots');later();return;
 case 'snap':v.pause();done(await task('原帧截图',()=>api('png',{...payload(),t:now()})));return;
 case 'gif':return gif();
 case 'detect':showTab('shots');return;
 case 'analyse':return analyse();
 case 'agent':return agent();
 case 'cut':if(busy)throw Error('请等当前任务完成');return cut();
 case 'batch':return batch();
 case 'stopbatch':stopping=true;return;
 case 'cancel':return api('cancel',{});
 case 'split':return editCut(false);
 case 'merge':return editCut(true);
 case 'locate':page=Math.floor(Math.max(0,b.cuts.findLastIndex(x=>x<=now()))/25);shots();return;
 case 'shotcsv':if(b.cuts.length<2)throw Error('请先拆镜');await save();done(await api('shotcsv',{id:r.id}));return;
 case 'board':return board();
 case 'copy':return copy($('#prompt').value);
 case 'copyreply':return copy(b.reply);
 case 'newnote':$('#note').value='';$('#tags').value='';later();return;
 case 'savecard':return savecard();
 case 'html':case 'csv':return report(k);
 }
}

let stopping=false;
async function batch(){
 if(busy||cutJob)throw Error('请等当前任务完成');
 if(b.cuts.length<2)throw Error('请先自动拆镜或手动添加切点');
 const start=clamp(b.cuts.findLastIndex(x=>x<=now()+.001),0,b.cuts.length-2);
 const left=b.cuts.length-1-start;
 if(!await modal('从镜 '+(start+1)+' 开始连续拉片','<p>按镜头分别生成本地测量和提示词，写入拉片卡。沿用「智能拉片」中的新场景与勾选项。已保存的相同选区、短于 0.25 秒或长于 120 秒的镜头会跳过。不会调用外部智能体。</p><label>处理镜头数<input type="number" id="batchN" min="1" max="'+Math.min(100,left)+'" value="'+Math.min(8,left)+'"></label>','开始本地分析'))return;
 const count=clamp(Math.floor(+$('#batchN').value),1,Math.min(100,left));
 const keys=all('.checks input:checked').map(e=>e.value),goal=$('#goal').value.trim(),times=b.cuts.slice(start,start+count+1);
 let made=0,skip=0,errors=0;stopping=false;v.pause();
 await task('连续拉片',async()=>{
 try{
 for(let n=0;n<count&&!stopping;n++){
 const i=times[n],o=times[n+1];
 if(o-i<.25||o-i>120||b.cards.some(c=>Math.abs(i-c.i)<.001&&Math.abs(o-c.o)<.001)){skip++;continue}
 $('#job').innerHTML='正在分析 '+(n+1)+' / '+count+' <button data-do="stopbatch">本镜后停止</button>';
 let a;try{a=await api('analyse',{id:r.id,i,o,goal})}catch(e){errors++;continue}
 const prompt=(goal||'原创人物与场景')+'，单镜头 '+(o-i).toFixed(2)+' 秒。\n'+keys.map(k=>'【'+k+'】'+a.parts[k]+'。').join('\n');
 b.cards.push({i,o,goal,prompt,tags:'镜 '+String(start+n+1).padStart(3,'0'),note:'',analysis:a,parts:a.parts,checks:keys});
 made++;await save();$('#num').textContent=b.cards.length;
 }
 }finally{$('#job').textContent='已存 '+made+' 张卡 · 跳过 '+skip+' 镜 · 失败 '+errors+' 镜';if(active==='notes')cards()}
 })
}

function selectShot(j,preview=false){if(j<0||j>=b.cuts.length-1)return;setRange(b.cuts[j],b.cuts[j+1]);go(b.i+(preview?Math.min(frame()*.25,(b.o-b.i)/2):0));page=Math.floor(j/25);shots()}
async function click(e){
 const el=e.target.closest('button');if(!el||el.disabled)return;const d=el.dataset;
 if(d.do)return action(d.do);
 if(d.cat!==undefined){cat=d.cat;library();return}
 if(d.film)return openFilm(d.film);
 if(d.tab)return showTab(d.tab);
 if(d.part)return copy(b.analysis.parts[d.part]);
 if(d.color)return copy(d.color);
 if(d.card!==undefined)return recall(+d.card);
 if(d.remove!==undefined){if(await modal('移除这张拉片卡？','<p>原片和已经导出的文件会保留。</p>','移除')){b.cards.splice(+d.remove,1);cards();await save()}return}
 if(d.jump!==undefined)return go(+d.jump);
 if(d.unmark!==undefined){b.marks.splice(+d.unmark,1);shots();paint();later();return}
 if(d.page){page+=Number(d.page);shots();return}
 if(d.shot!==undefined)return selectShot(+d.shot)
}
document.addEventListener('click',e=>click(e).catch(fail));
document.addEventListener('keydown',e=>{
 if(!$('#cv').hidden||!$('#writer').hidden||!r||$('#dialog').open||e.metaKey||e.altKey||e.ctrlKey||e.target.matches('input,textarea,select'))return;
 const k=e.key.toLowerCase();
 if(k==='j'||k==='k'){e.preventDefault();const pos=b.cuts.findLastIndex(t=>t<=now()+.001);return selectShot(pos+(k==='j'?-1:1))}
 const act={' ':'play',arrowleft:'prev',arrowright:'next',i:'in',o:'out',l:'loop',m:'mark',s:'snap',g:'gif',f:'wide',a:'analyse'}[k];
 if(!act)return;e.preventDefault();
 if(e.shiftKey&&['prev','next'].includes(act))return go(now()+(act==='prev'?-5:5));
 if(e.repeat&&!['prev','next'].includes(act))return;
 action(act).catch(fail)
});
$('#search').oninput=library;$('#findnote').oninput=cards;
for(const el of all('#note,#tags,#prompt'))el.oninput=later;
$('#goal').oninput=()=>{compose();later()};
for(const el of all('.checks input'))el.onchange=compose;
setInterval(()=>{if(r&&!v.paused)save().catch(fail)},12000);
api('list').then(x=>{db=x;library()}).catch(fail);

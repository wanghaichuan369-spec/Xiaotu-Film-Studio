/* Screenwriting room. Source text, observations, practice, and tutor responses stay separate. */
window.Writer=(()=>{
'use strict';
const root=$('#writer'),q=s=>root.querySelector(s),request=(op,o={})=>api('writing',{op,...o}),button=(k,t,cls='')=>'<button data-write="'+k+'" class="'+cls+'">'+t+'</button>';
const fields=[['what','发生了什么？','只写看得见、听得见的行为，暂不解释。'],['want','谁想从谁那里得到什么？','把“他很孤独”写成他此刻想要对方做的一件事。'],['block','什么挡住了他？','对方也有目标吗？失败会失去什么？'],['turn','哪一拍改变了局面？','圈出一句台词、一次选择、一个动作或一次沉默。'],['before','入场时','关系、信息或情绪'],['after','离场时','发生变化了吗？'],['next','为什么接下一场？','因为本场发生了……所以下一场……'],['question','观众在等什么？','开场时的问题得到回答了吗？又留下什么新问题？'],['under','台词底下还有什么？','表面在说什么？想要什么回应？哪一处反应支持你的判断？'],['entry','从哪儿进，到哪儿出？','晚进一句或早出一拍会失去什么？这段停顿有什么用？']];
let cueRow=-1,oldLoop=false;
let doc=null,tab='scene',index=-1,hide=false,filter='',disclose=false,queue=Promise.resolve(),version=0,stored=0,tm=null,working=false,rangeLoop=false,fromFilm=false,panel=false,stampEl=null,homeScreen=null,pinParent=null,pageKind='home',inflight=0;
const scene=()=>doc?.scenes[doc.current],hasFilm=()=>!!(r&&doc?.film===r.id),active=()=>!root.hidden,uid=()=>crypto.randomUUID().replaceAll('-','');
const textLine=x=>x.text||'',source=s=>s.lines.map(textLine).join('\n'),short=(t,n=36)=>t.length>n?t.slice(0,n)+'…':t;
function speaker(t){
 if(/^@?[A-Z][A-Z.' -]{1,27}$/.test(t.trim())&&!/^(?:CUT TO|FADE IN|FADE OUT|END|CONTINUED)$/.test(t.trim()))return t.trim().replace(/^@/,'');
 const m=t.trim().match(/^@?([\u3400-\u9fff·]{1,9}|[a-zA-Z][a-zA-Z .'-]{0,28})(?:[（(][^）)]{1,30}[）)])?\s*[:：]/);
 return m&&!/^(动作|画面|旁白说明|音效|音乐|镜头|人物|场景|地点|时间|字幕|转场|特写|内景|外景|场次|道具|日|夜)$/.test(m[1])?m[1]:''
}
function voices(s){const a=Object.create(null);for(const x of s.lines){let n=speaker(x.text);if(n)a[n]=(a[n]||0)+1}return Object.entries(a)}
const hasNotes=s=>fields.some(([k])=>s[k]?.trim())||s.practice?.trim()||s.beats.length||s.reflection?.trim();
function savedMsg(t){const e=q('#wsaved');if(e)e.textContent=t}
function change(){
 version++;savedMsg('正在记录…');clearTimeout(tm);tm=setTimeout(()=>flush().catch(fail),520)
}
async function flush(){
 clearTimeout(tm);if(!doc||version===stored)return queue;
 const d=doc;
 queue=queue.catch(()=>{}).then(async()=>{
 if(stored===version||doc!==d)return;
 const n=version;const reply=await request('save',{id:d.id,doc:d});
 d.rev=reply.rev;stored=n;if(version===stored)savedMsg('已保存在本机')
 }).catch(e=>{savedMsg('未保存 · '+e.message);throw e});return queue
}
const oldFlush=window.filmFlush,oldStatus=window.filmLeaveStatus;
window.filmFlush=async()=>{await flush();if(version!==stored)await flush();await oldFlush()};
window.filmLeaveStatus=async()=>[...await oldStatus(),...(working?['剧本导入或编剧点评']:[])];
function status(t){if(q('#wstatus'))q('#wstatus').textContent=t}
async function job(t,fn){
 if(working)throw Error('当前任务还在进行');working=true;root.classList.add('working');status(t+'…');
 try{return await fn()}finally{working=false;root.classList.remove('working');status('')}
}
function park(){
 rangeLoop=false;
 if(homeScreen){v.pause();homeScreen.insertBefore($('#screen'),pinParent);homeScreen=null;pinParent=null}
}
function mount(){
 if(!hasFilm()||!q('#wmovie'))return;
 const screen=$('#screen');homeScreen=screen.parentElement;pinParent=screen.nextSibling;q('#wmovie').prepend(screen);
 requestAnimationFrame(guide);
}
function shell(title,actions,inside){
 park();
 root.innerHTML='<div class="whead">'+button('return',fromFilm&&r?'‹ 影片':'‹ 片库')+'<b>剧本拉片</b>'+(doc?'<button data-write="rename" class="wtitle" title="给本次练习改名">'+esc(title)+' ✎</button>':'<span class="wtitle">'+esc(title)+'</span>')+'<i></i>'+actions+'</div>'+inside+'<div class="wfoot"><span id="wstatus"></span><i></i><span id="wsaved"></span>'+button('folder','导出文件夹 ↗')+'</div>'
}
async function home(){
 if(busy||cutJob)throw Error('请先完成当前影片任务');
 await flush();if(r){v.pause();loop=false;toggle('loop',false)}
 const list=await request('list');doc=null;root.hidden=false;pageKind='home';
 const rows=list.sort((a,b)=>Number(!!r&&b.film===r.id)-Number(!!r&&a.film===r.id)).map(x=>'<button class="wbook" data-write="read" data-id="'+x.id+'"><div><b>'+esc(x.title)+'</b><small>'+esc(x.kind)+' · '+x.count+' 场'+(x.film?' · '+esc(db.items.find(n=>n.id===x.film)?.name||'已关联影片'):'')+'</small></div><i></i><small>'+new Date(x.at*1000).toLocaleDateString()+'</small> ›</button>').join('');
 shell('编剧练习室',button('config','智能体设置'),'<div class="whome"><div class="wintro"><small>观片　／　拆场　／　改写</small><h1>这场戏结束时，什么变了？</h1><p>先写下人物做了什么。再挑出一个动作，试试删掉它，看看故事还能不能往下走。</p><div class="wtools">'+button('import','导入剧本或字幕','accent')+button('paste','粘贴正文')+button('demo','试读《末班船》')+'</div><p class="whint">支持 TXT、Markdown、Word、PDF、RTF、ODT、FDX、Fountain、SRT 和 VTT。单个文件最多 32 MB，仅读取副本。</p><input type="file" id="wfile" hidden accept=".txt,.md,.markdown,.doc,.docx,.pdf,.rtf,.odt,.fdx,.fountain,.srt,.vtt"></div>'+
 (r?'<div class="wfilm"><div><b>'+esc(name(r))+'</b><p>当前选区　'+tc(b.i)+' → '+tc(b.o)+'　可边看边反写本场。</p></div><i></i>'+button('from','从选区建场','accent')+'</div>':'<p class="whint">想对照电影学习？在片库打开影片，按 I / O 选好一段，再点「剧本拉片」。</p>')+
 '<div class="wrow"><h2>我的练习</h2><i></i><small>'+list.length+' 本</small></div>'+(rows||'<p class="whint">每次练习会独立保存。第一次可以从三场原创短剧开始。</p>')+'</div>');
 q('#wfile').onchange=e=>{const f=e.target.files[0];if(f)upload(f).catch(fail);e.target.value=''}
}
async function upload(f){
 if(f.size>32*1024*1024)throw Error('单个文件最多 32 MB。');
 await job('正在读取和分场',async()=>{
 const content=await new Promise((res,rej)=>{const reader=new FileReader();reader.onerror=()=>rej(Error('文档读取失败'));reader.onload=()=>res(String(reader.result).split(',')[1]);reader.readAsDataURL(f)});
 await enter(await request('create',{mode:'file',title:f.name.replace(/\.[^.]+$/,''),name:f.name,content,film:r?.id||''}))
 })
}
async function create(mode){
 let options={mode,film:r?.id||''};
 if(mode==='paste'){
 if(!await modal('粘贴剧本或带时间码的字幕','<input id="wname" placeholder="剧本名"><textarea id="wnew" rows="12" placeholder="第1场　渡口　黄昏&#10;小满把船票塞进窗口。&#10;小满：补一张昨天的。"></textarea><p class="sub">识别中英文场景标题。没有场头的文字可在导入后逐行拆分。</p>','导入并分场'))return;
 options.title=$('#wname').value;options.text=$('#wnew').value;
 }else if(mode==='film'){options={...options,title:name(r)+' · 观片反写',i:b.i,o:b.o}}
 await job('正在建立练习',async()=>enter(await request('create',options)))
}
async function enter(d){
 await flush();doc=d;version=stored=0;doc.current=clamp(doc.current||0,0,doc.scenes.length-1);
 pageKind='read';tab='scene';index=-1;hide=false;filter='';disclose=false;panel=false;
 desk();if(hasFilm()&&scene().i!=null)go(scene().i)
}
function overview(){
 const s=scene();return '<div class="wrow"><b>场次</b><i></i><small id="wprogress"></small></div><input type="search" id="wfind" placeholder="找场次、人物、台词" value="'+esc(filter)+'"><div id="woutline"></div>'+button('add','＋ 新建场次')
}
function outline(center=false){
 const query=filter.trim().toLowerCase(),a=doc.scenes;
 q('#wprogress').textContent=a.filter(hasNotes).length+' / '+a.length+' 已练';
 q('#woutline').innerHTML=a.map((s,j)=>{
 if(query&&![s.title,source(s),s.want,s.what,s.turn,s.practice,s.under].join(' ').toLowerCase().includes(query))return '';
 return '<button class="witem '+(doc.current===j?'selected':'')+'" data-write="jump" data-n="'+j+'"><small>'+String(j+1).padStart(2,'0')+'　'+(s.i!=null?tc(s.i,false):s.lines.length+' 行')+(hasNotes(s)?'　✓':'')+'</small><b>'+esc(s.title)+'</b></button>'
 }).join('')||'<p>无匹配场次</p>';
 if(center)q('.witem.selected')?.scrollIntoView({block:'nearest'})
}
function desk(){
 pageKind='read';
 shell(doc.title,button('home','练习库')+button('map','全剧结构')+button('export','导出笔记')+button('config','智能体'),'<div id="wdesk"><div class="wside">'+overview()+'</div><div class="wcenter"><div class="wtools" id="wtools"></div><div class="wboard" id="wboard"></div></div><div class="wlab"><div id="wtabs"></div><div id="wform"></div></div></div>');
 q('#wfind').oninput=e=>{filter=e.target.value;outline()};
 outline(true);drawScene();savedMsg(version===stored?'已保存在本机':'正在记录…')
}
function drawScene(){
 park();cueRow=-1;const s=scene(),list=voices(s);let label=doc.kind==='字幕候选段'?'按对白间隔分段，可手动合并或拆场':doc.kind==='观片反写'?'依据电影记录动作与对白':'点击一行记录节拍，原文件保持不变';
 q('#wtools').innerHTML=button('prev','‹')+'<strong>第 '+(doc.current+1)+' / '+doc.scenes.length+' 场</strong>'+button('next','›')+'<i></i>'+button('link',hasFilm()?'关联选项':'关联影片')+button('edit','编辑副本');
 q('#wboard').innerHTML=(hasFilm()?'<div id="wmovie"></div><div class="wbar">'+button('play','播放 / 暂停')+button('repeat','循环本场')+'<span id="wtime"></span><input type="range" id="wseek" min="0" max="'+r.dur+'" step="0.01" value="'+now()+'"></div><div class="wbar">'+button('wi','记入点')+button('wo','记出点')+button('times',s.i!=null?tc(s.i)+' → '+tc(s.o):'输入本场时间')+'</div>':'')+
 '<div class="wpage"><small>'+esc(doc.kind)+'　·　'+label+'</small><h2>'+esc(s.title)+'</h2><div class="wmeta">'+s.lines.length+' 行　'+source(s).replace(/\s/g,'').length+' 字'+(list.length?'　·　'+list.map(([n,c])=>esc(n)+' '+c+' 句').join('　'):'')+'</div><div class="wtools">'+button('mask',hide?'显示人名':'遮住人名')+button('split','从选中行拆场')+button('join','合并下一场')+'</div><div id="wlines"></div></div>';
 if(hasFilm()){
 mount();
 q('#wseek').oninput=e=>go(+e.target.value);
 }
 q('#wboard').scrollTop=0;renderLines();form()
}
function renderLines(){
 const s=scene();cueRow=-1;q('#wlines').innerHTML=s.lines.map((x,j)=>{
 const actor=speaker(x.text);const t=actor&&hide?x.text.replace(actor,'□□'):x.text;
 return '<button class="wline '+(actor?'dialogue ':'')+(index===j?'chosen ':'')+(s.beats.some(y=>y.n===j)?'flagged':'')+'" data-write="line" data-n="'+j+'"><small>'+(x.i!=null?tc(x.i,false):String(j+1).padStart(2,'0'))+'</small><span>'+esc(t)+'</span></button>'
 }).join('')||'<p class="whint">播放这段电影，先只写能看见的动作与听见的对白。点上方「编辑副本」记录正文，再选择发生变化的那一行。</p>';
 if(hide)q('.wmeta').textContent='只看说话方式和回应，能认出人物吗？';
 else q('.wmeta').textContent=s.lines.length+' 行　'+source(s).replace(/\s/g,'').length+' 字　'+voices(s).map(([n,c])=>n+' '+c+' 句').join('　')
}
function input(key,label,tip,n=2,obj=scene()){
 return '<label class="wfield">'+esc(label)+'<textarea data-field="'+key+'" rows="'+n+'" placeholder="'+esc(tip)+'">'+esc(obj[key]||'')+'</textarea></label>'
}
function prompt(){
 const s=scene(),ls=s.lines,who=voices(s),a=ls.find(x=>speaker(x.text)&&/[？?]/.test(x.text))||ls.find(x=>speaker(x.text));
 if(s.task)return s.task;
 if(a)return '读一遍「'+short(a.text,42)+'」。删掉这句话，试着只用下一个人的动作让观众明白'+(speaker(a.text)||'角色')+'想要什么。';
 if(ls.length)return '从「'+short(ls[0].text,36)+'」开始。试着删掉第一拍，再读一遍。地点、人物关系或情绪积累丢了哪一样？';
 return '写三行能拍出来的动作。不要写心理词，试着让同伴读出人物的犹豫。'
}
function form(){
 const s=scene(),el=q('#wform');
 q('#wtabs').innerHTML=[['scene','拆场'],['beats','节拍'],['rewrite','改写'],['coach','陪练']].map(([id,n])=>button(id,n,tab===id?'on':'')).join('');
 let html='';
 if(tab==='scene'){
 html='<div class="wlesson"><b>先把这场戏讲清楚</b><p>写一句开场状态，再写一句结束状态。找不到明显转折时，也可以记录气氛、关系或观众知道的事。</p></div>'+fields.slice(0,8).map(x=>input(...x)).join('')+button('beats','下一步 · 拆节拍 →','accent')
 }else if(tab==='beats'){
 html='<p class="whint">当人物换了办法、对方作出回应或观众得到新信息，就记一拍。一拍可以跨越好几行。</p>'+
 '<div class="wlesson">'+(index<0?'先在左侧选择一行对白或动作。':'第 '+(index+1)+' 行　'+esc(s.lines[index].text))+'</div>'+
 '<div class="wtools">'+['试探','施压','回避','回应','揭示','选择','停顿','余波'].map(t=>'<button data-write="beat" data-tag="'+t+'">'+t+'</button>').join('')+'</div>'+
 s.beats.map((a,j)=>'<div class="wbeat"><div class="wrow"><b>'+esc(a.tag)+'</b><i></i><button data-write="drop" data-n="'+j+'">移除</button></div><p>'+esc(a.line)+'</p><textarea rows="2" data-beat="'+j+'" placeholder="这一拍后，谁改变了策略？">'+esc(a.note)+'</textarea></div>').join('')+fields.slice(8).map(x=>input(...x,3)).join('')+button('rewrite','下一步 · 试着改写 →','accent')
 }else if(tab==='rewrite'){
 html='<div class="wlesson"><b>本场练习</b><p>'+esc(prompt())+'</p></div>'+button('clone','从当前场次起稿')+input('practice','我的版本','在这里改写。原文和练习分开保存。',9)+input('reflection','复盘','改掉哪一拍？读者会多知道或少知道什么？',3)+button('check','本地自检')+'<div id="wcheck"></div>'+button('coach','下一步 · 看反馈 →','accent')
 }else{
 html=(s.key?'<div class="wlesson"><b>原创小课 · '+(doc.current+1)+'</b><p>'+esc(prompt())+'</p>'+button('reveal',disclose?'收起示范':'看参考拆解与另一种写法')+(disclose?'<h3>一种读法</h3><p>'+esc(s.key)+'</p><h3>试写</h3><p>'+esc(s.sample)+'</p>':'')+'</div>':'')+
 '<h3>编剧陪练</h3><p class="whint">本地提问不联网。也可以请智能体结合本场原文和你的改写，指出依据、可能的误读和下一步练习。</p>'+
 button('check','本地提问')+'<div id="wcheck"></div>'+input('ask','想请教的问题','例如：最后的沉默能删掉吗？',2)+button('review','请智能体点评本场','accent')+
 (s.feedback?'<div class="wlesson"><b>上次点评</b><p>'+esc(s.feedback)+'</p></div>':'')
 }
 el.innerHTML=html;el.scrollTop=0
}

function selfCheck(){
 const s=scene(),draft=s.practice?.trim()||'',first=s.lines[0]?.text,last=s.lines.at(-1)?.text;
 const questions=[];
 if(!s.before||!s.after)questions.push('把开头和结尾各写成一句事实，读者此时多知道了什么？');
 else questions.push('从「'+short(s.before)+'」到「'+short(s.after)+'」，是哪个动作促成的？');
 if(s.beats.length)questions.push('拿掉「'+short(s.beats[0].line)+'」，后面的回应还成立吗？');
 if(first&&last&&first!==last)questions.push('只保留「'+short(first)+'」和「'+short(last)+'」，中间最少还需要补哪一拍？');
 const line=s.lines.find(x=>speaker(x.text));
 if(line)questions.push('遮住姓名再读「'+short(line.text.split(/[：:]/).slice(1).join('：'))+'」，换一个人说需要改哪个词？');
 if(draft){
 const a=source(s).replace(/\s/g,''),b=draft.replace(/\s/g,'');
 questions.push('原文 '+a.length+' 字，改写 '+b.length+' 字。'+(a===b?'目前两版措辞相同。试把一句说明换成动作。':'对读两版，哪一处改变了观众判断的时间？'))
 }else questions.push(prompt());
 q('#wcheck').innerHTML='<ol>'+questions.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ol>'
}
async function jump(j){
 if(j<0||j>=doc.scenes.length)return;
 v.pause();index=-1;disclose=false;doc.current=j;change();outline(true);drawScene();
 if(hasFilm()&&scene().i!=null)go(scene().i)
}
function add(){
 const t=hasFilm()?{i:now(),o:Math.min(now()+5,r.dur)}:{};
 doc.scenes.splice(doc.current+1,0,{sid:uid(),title:'新场次',lines:[],beats:[],...t});return jump(doc.current+1)
}
function splitHere(){
 const s=scene();
 if(index<=0)throw Error('请选择第二行或之后的一行作为新场次的开头。');
 const n={sid:uid(),title:s.title+' · 续',lines:s.lines.splice(index),beats:s.beats.filter(a=>a.n>=index).map(a=>({...a,n:a.n-index}))};
 s.beats=s.beats.filter(a=>a.n<index);
 if(n.lines[0].i!=null){n.i=n.lines[0].i;n.o=s.o;s.o=s.lines.at(-1).o}
 else if(s.i!=null&&hasFilm()&&now()>s.i&&now()<s.o){n.i=now();n.o=s.o;s.o=n.i}
 doc.scenes.splice(doc.current+1,0,n);return jump(doc.current+1)
}
async function join(){
 const s=scene(),n=doc.scenes[doc.current+1];if(!n)throw Error('已经是最后一场。');
 if(!await modal('合并相邻两场','<p>把下一场正文和批注接在本场之后。文件原件不会变化。</p>','合并'))return;
 const divider=doc.kind==='字幕候选段'?[]:[{text:n.title}];const off=s.lines.length+divider.length;s.lines.push(...divider,...n.lines);
 s.beats.push(...n.beats.map(a=>({...a,n:a.n+off})));
 for(const k of [...fields.map(x=>x[0]),'practice','reflection','key','sample','task','feedback','ask'])if(n[k])s[k]=[s[k],n[k]].filter(Boolean).join('\n\n');
 if(n.o!=null){s.i=s.i??n.i;s.o=Math.max(s.o||0,n.o)}
 doc.scenes.splice(doc.current+1,1);return jump(doc.current)
}
async function edit(){
 const s=scene(),timed=s.lines.some(x=>x.i!=null);
 const formHTML='<input id="editTitle" placeholder="场名"><textarea rows="12" id="editScript" placeholder="记录动作或对白"></textarea><p class="sub">'+(timed?'字幕每一行对应一个时间码。修改文字时请保留行数，增减段落请用拆场与合并。':'编辑只影响练习副本。已记录的节拍保留引用时的原句。')+'</p>';
 const waiting=modal('编辑本场副本',formHTML,'保存');
 $('#editTitle').value=s.title;const sep=x=>timed?x.text.replaceAll('\n',' ↵ '):x.text;
 $('#editScript').value=s.lines.map(sep).join('\n');
 if(!await waiting)return;
 const lines=$('#editScript').value.split('\n').filter(t=>timed||t.trim());
 if(timed&&lines.length!==s.lines.length){toast('字幕行数发生了变化。请恢复行数并重试。');return}
 s.title=$('#editTitle').value.trim()||s.title;
 s.lines=lines.map((text,i)=>timed?{...s.lines[i],text:text.replaceAll(' ↵ ','\n')}:{text});
 for(const bt of s.beats)bt.n=s.lines[bt.n]?.text===bt.line?bt.n:s.lines.findIndex(x=>x.text===bt.line);
 index=-1;change();outline();drawScene()
}
async function syncFilm(id){
 if(!id||id===r?.id)return;
 if(r)await action('back');
 await openFilm(id);v.pause()
}
async function link(){
 const opts=db.items.filter(x=>x.online).map(x=>'<option value="'+x.id+'" '+(x.id===(doc.film||r?.id)?'selected':'')+'>'+esc(name(x)+' · '+x.group+' · '+x.path.split('.').pop())+'</option>');
 if(!await modal('关联电影版本','<select id="wchoose"><option value="">只读剧本</option>'+opts.join('')+'</select><p>关联后可对照原片，为一场戏记入点和出点。字幕使用文件里的时间码，普通剧本需手动对齐。</p>','应用'))return;
 const id=$('#wchoose').value;park();
 try{await syncFilm(id);doc.film=id;change()}finally{drawScene()}
 if(hasFilm()&&scene().i!=null)go(scene().i)
}
function bindTime(i,o){
 if(!hasFilm()||!(i>=0&&i<o&&o<=r.dur+.002))throw Error('本场时间须在原片范围内，且出点晚于入点。');
 const s=scene();s.i=sec(i);s.o=sec(o);change();outline();
 q('[data-write=times]').textContent=tc(i)+' → '+tc(o)
}
async function setTimes(){
 const s=scene();if(!await modal('本场在影片中的位置','<p>可输入秒数或时分秒。</p><label>入点<input id="wt1" value="'+tc(s.i??now())+'"></label><label>出点<input id="wt2" value="'+tc(s.o??Math.min(now()+5,r.dur))+'"></label>','保存并跳转'))return;
 bindTime(parseT($('#wt1').value),parseT($('#wt2').value));go(s.i)
}
function map(){
 v.pause();pageKind='map';
 const rows=doc.scenes.map((s,j)=>'<tr><td><button data-write="openrow" data-n="'+j+'">'+(j+1)+'　'+esc(s.title)+'</button><small>'+esc(voices(s).map(x=>x[0]).join('、'))+'</small></td>'+['want','block','turn','before','after','next'].map(k=>'<td>'+esc(s[k]||'—')+'</td>').join('')+'</tr>').join('');
 shell(doc.title,button('desk','返回本场')+button('export','导出笔记'),'<div class="wmap"><h2>全剧结构 · '+doc.scenes.length+' 场</h2><p class="whint">横着读一场戏，竖着追一个问题。上一场的结果，怎样变成下一场的条件？点场名回到正文。</p>'+input('summary','用自己的话写故事','谁试图做什么，遇到什么变化，最后作出什么选择？',3,doc)+'<div class="wtable"><table><thead><tr><th>场次与对白人物</th><th>诉求</th><th>阻力</th><th>转折</th><th>入场</th><th>离场</th><th>下一场的因果</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>')
}
async function exportBook(){
 await flush();
 if(!await modal('导出本地练习副本','<select id="wk"><option value="html">拉片手记 HTML · 可打印</option><option value="csv">分场表 CSV · 可用表格软件打开</option></select><p>包含各场正文、你的拆解、节拍、改写和已保存的点评。文件仅导出到本机。</p>','导出'))return;
 const x=await request('export',{id:doc.id,kind:$('#wk').value});bridge('show:'+x.file);toast('已导出 '+x.file)
}
async function review(){
 if(!endpoint){endpoint=db.endpoint||'codex';model=db.model||'本机 Codex 默认模型'}
 if(!model&&!await config())return;
 const s=scene();v.pause();const can=hasFilm()&&s.i!=null&&s.o<=r.dur+.01;
 const material=['场名　'+s.title,'原文\n'+source(s),...fields.filter(([k])=>s[k]).map(([k,t])=>t+'　'+s[k]),...s.beats.map(y=>y.tag+'　'+y.line+'　'+y.note),s.practice&&'我的改写\n'+s.practice,s.reflection&&'我的复盘　'+s.reflection,s.ask&&'问题　'+s.ask].filter(Boolean).join('\n');
 if(material.length>24000)throw Error('本场文字超过 24000 字符，请先拆场。');
 const yes=await modal('确认本次编剧点评','<p>接收服务　'+esc(endpoint==='codex'?'Codex · 使用本机登录联网分析':endpoint)+'<br>模型　'+esc(model)+'</p><details><summary>查看将发送的 '+material.length+' 个字符</summary><pre>'+esc(material)+'</pre></details>'+(can?'<label><input type="checkbox" id="wframes">附加本场的五张无声缩略帧　'+tc(s.i,false)+' → '+tc(s.o,false)+'</label>':'')+'<p class="sub">默认只发本场文字。请确认你有权提供这些内容，服务可能收费。回复会更新本场点评。</p>','发送并点评');
 if(!yes)return;
 await flush();
 const frames=!!$('#wframes')?.checked;
 await job('正在等待编剧点评',async()=>{
 const a=await request('coach',{id:doc.id,sid:s.sid,confirmed:true,text:material,frames,cfg:{endpoint,model,key:secret}});
 s.feedback=a.reply;change();await flush();form();q('#wform').scrollTop=q('#wform').scrollHeight
 })
}
async function act(el){
 const k=el.dataset.write,n=+el.dataset.n,s=scene();
 if(working)throw Error('请等待当前任务完成。');
 if(k==='launch'){if(db){fromFilm=!!r;oldLoop=loop;await home()}return}
 if(k==='return'){
 await flush();park();doc=null;root.hidden=true;v.pause();if(!fromFilm&&r)await action('back');else if(fromFilm&&r){loop=oldLoop;toggle('loop',loop);guide()}return
 }
 if(k==='folder')return bridge('folder');
 if(k==='config')return config();
 if(k==='home')return home();
 if(k==='read')return job('打开练习',async()=>{
 const d=await request('get',{id:el.dataset.id});
 if(d.film&&d.film!==r?.id&&db.items.some(x=>x.id===d.film&&x.online))try{await syncFilm(d.film)}catch(e){toast('影片未能载入，仍可读剧本。')}
 await enter(d)
 });
 if(k==='import')return q('#wfile').click();
 if(k==='demo'||k==='paste'||k==='from')return create(k==='from'?'film':k);
 if(k==='rename'){
 const w=modal('练习名称','<input id="renameBook" maxlength="150">','保存');$('#renameBook').value=doc.title;
 if(await w){doc.title=$('#renameBook').value.trim()||doc.title;change();q('.wtitle').textContent=doc.title+' ✎'}return
 }
 if(k==='map')return map();
 if(k==='desk')return desk();
 if(k==='openrow'){doc.current=n;index=-1;tab='scene';disclose=false;change();desk();if(hasFilm()&&scene().i!=null)go(scene().i);return}
 if(k==='export')return exportBook();
 if(k==='prev'||k==='next'||k==='jump')return jump(k==='jump'?n:doc.current+(k==='prev'?-1:1));
 if(k==='line'){
 index=n;renderLines();if(hasFilm()&&s.lines[n].i!=null)go(s.lines[n].i);
 if(tab!=='rewrite'){tab='beats';form()}return
 }
 if(['scene','beats','rewrite','coach'].includes(k)){tab=k;form();return}
 if(k==='beat'){
 if(index<0)throw Error('请先点击正文里的一行。');
 s.beats.push({n:index,line:s.lines[index].text,tag:el.dataset.tag,note:''});s.beats.sort((a,b)=>a.n-b.n);
 change();renderLines();form();outline();return
 }
 if(k==='drop'){s.beats.splice(n,1);change();renderLines();form();outline();return}
 if(k==='mask'){hide=!hide;el.textContent=hide?'显示人名':'遮住人名';renderLines();return}
 if(k==='reveal'){disclose=!disclose;form();return}
 if(k==='add'){await add();return edit()}
 if(k==='split')return splitHere();
 if(k==='join')return join();
 if(k==='edit')return edit();
 if(k==='clone'){
 if(s.practice&&!await modal('替换当前改写？','<p>这会用本场正文替换你的练习稿。</p>','替换'))return;
 s.practice=source(s);change();form();return
 }
 if(k==='check')return selfCheck();
 if(k==='review')return review();
 if(k==='link')return link();
 if(k==='play'){if(rangeLoop&&(now()<s.i||now()>=s.o))go(s.i,true);else playback();return}
 if(k==='repeat'){
 if(s.i==null||s.o>r.dur+.01)throw Error('先给本场设定准确时间。');
 rangeLoop=!rangeLoop;el.classList.toggle('on',rangeLoop);if(rangeLoop)go(s.i,true);return
 }
 if(k==='wi'){const t=now();return bindTime(t,s.o>t?s.o:Math.min(t+5,r.dur))}
 if(k==='wo'){const t=now();return bindTime(s.i<t?s.i:Math.max(0,t-5),t)}
 if(k==='times')return setTimes()
}
root.addEventListener('input',e=>{
 const el=e.target,k=el.dataset.field,n=el.dataset.beat;
 if(k){(k==='summary'?doc:scene())[k]=el.value}
 else if(n!=null)scene().beats[+n].note=el.value;
 else return;
 change();if(q('#woutline'))outline()
});
document.addEventListener('click',e=>{const el=e.target.closest('[data-write]');if(el)act(el).catch(fail)});
v.addEventListener('timeupdate',()=>{
 if(!active()||!hasFilm()||!q('#wtime'))return;
 q('#wtime').textContent=tc(now());q('#wseek').value=now();
 if(scene().lines[0]?.i!=null){
  const t=now(),at=scene().lines.findIndex(x=>x.i<=t&&t<x.o);
  if(at!==cueRow){q('.wline.speaking')?.classList.remove('speaking');cueRow=at;if(at>=0)q('.wline[data-n="'+at+'"]')?.classList.add('speaking')}
 }
 if(rangeLoop&&now()>=scene().o&&!v.paused)go(scene().i,true)
});
document.addEventListener('keydown',e=>{
 if(!active()||$('#dialog').open||e.target.matches('input,textarea,select')||e.altKey||e.metaKey||e.ctrlKey)return;
 if(pageKind==='read'&&hasFilm()&&e.key===' '){e.preventDefault();playback()}
});
return {upload,flush,active,doc:()=>doc}
})();

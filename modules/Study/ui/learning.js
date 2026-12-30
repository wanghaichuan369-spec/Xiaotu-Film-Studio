(()=>{

'use strict';
const pageSize=18;
const esc=v=>String(v??'').replace(/[<>&"']/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[ch]));
const asText=v=>Array.isArray(v)?v.filter(Boolean).join('、'):typeof v==='string'?v:'';
const thumb=v=>typeof v==='string'&&/^\/teach-[\p{L}\p{N}_-]+\.(?:jpe?g|png|webp)$/iu.test(v)?v:'';
const choices=v=>Array.from(new Set(v.filter(Boolean))).sort((a,b)=>a.localeCompare(b,'zh-Hans'));
const selectedOption=(v,n,s)=>`<option value="${esc(v)}" ${s===v?'selected':''}>${esc(n)}</option>`;
const labels={methods:'方法与练习',sources:'专业书架'};
const readablePoints=row=>Array.isArray(row.points)?row.points.filter(p=>p&&typeof p.excerpt==='string'&&p.excerpt.trim()):[];
const pointText=p=>[asText(p.anchor),p.excerpt].join(' ');
const hasQuery=(row,words)=>words.every(w=>row.toLocaleLowerCase().includes(w));
let current=null;
class Learning{
  constructor(host,options){
    this.host=host;this.opt=options;this.data=options.data||{};this.methods=this.data.methods||[];this.sources=this.data.sources||[];this.matched=new Set(options.matched||[]);
    this.methodById=new Map(this.methods.map(m=>[m.id,m]));this.sourceById=new Map(this.sources.map(s=>[s.id,s]));
    this.mode=options.mode==='board'?'board':'study';this.tab='methods';this.query={methods:'',sources:''};
    this.filters={methods:'',sources:''};this.group='collection';this.page={methods:0,sources:0};this.onlyMatched=false;
    this.controller=new AbortController();this.render();if(this.methodById.has(options.focus))this.method(options.focus);else if(this.sourceById.has(options.focus))this.source(options.focus);
  }
  el(s){return this.root.querySelector(s);}
  on(target,event,fn){target.addEventListener(event,fn,{signal:this.controller.signal});}
  render(){
    this.host.innerHTML=`<section class="fl-work fl-${this.mode}" aria-label="专业研习"><header class="fl-head"><h1>专业研习</h1><div class="fl-dim">${this.methods.length} 项方法练习 <span>·</span> ${this.sources.length} 份专业资料</div></header>
      <div class="fl-nav" role="group" aria-label="研习栏目">${Object.entries(labels).map(([k,v])=>`<button data-fl-tab="${k}">${v}</button>`).join('')}</div>
      <div class="fl-searchbar"><input class="fl-search" type="search" aria-label="搜索方法或资料" placeholder="搜索方法、书名或关键词"><div class="fl-controls"></div></div>
      <div class="fl-total" aria-live="polite"></div><div class="fl-results"></div><div class="fl-pager"></div>
      <dialog class="fl-modal" aria-label="研习详情"><div class="fl-detail"></div></dialog><div class="fl-message" role="status"></div></section>`;
    this.root=this.host.querySelector('.fl-work');this.modal=this.el('.fl-modal');
    this.on(this.root,'click',e=>this.click(e));this.on(this.root,'change',e=>this.change(e));
    this.on(this.el('.fl-search'),'input',e=>{this.query[this.tab]=e.target.value;this.page[this.tab]=0;this.results();});
    this.on(this.modal,'click',e=>{if(e.target===this.modal)this.modal.close();});this.section();
  }
  section(){
    this.root.querySelectorAll('[data-fl-tab]').forEach(b=>{b.classList.toggle('on',b.dataset.flTab===this.tab);b.setAttribute('aria-pressed',b.dataset.flTab===this.tab);});
    this.el('.fl-search').value=this.query[this.tab];this.el('.fl-search').placeholder=this.tab==='methods'?'搜索方法、练习或书名':'搜索书名、来源或知识点';
    this.controls();this.results();
  }
  groups(row,key){return asText(row[key]).split(/[、]/).map(x=>x.trim()).filter(Boolean);}
  controls(){
    const methods=this.tab==='methods',key=methods?'category':this.group;
    const rows=methods?this.methods:this.sources;
    const options=choices(rows.flatMap(s=>this.groups(s,key)));
    const labels={category:'类别',collection:'书目分组',type:'文件类型',coverage:'阅读覆盖'};
    this.el('.fl-controls').innerHTML=`${!methods?`<label class="fl-filter">分组方式<select data-fl-select="group" aria-label="书架分组方式">${['collection','type','coverage'].map(v=>selectedOption(v,labels[v],key)).join('')}</select></label>`:''}<label class="fl-filter">${methods?'方法类别':'筛选'}<select data-fl-select="filter" aria-label="筛选类别">${selectedOption('','全部',this.filters[this.tab])}${options.map(g=>selectedOption(g,g,this.filters[this.tab])).join('')}</select></label>${methods&&this.matched.size?`<label class="fl-flag"><input type="checkbox" data-fl-select="matched" ${this.onlyMatched?'checked':''}>当前镜头匹配</label>`:''}`;
  }
  results(){
    const methods=this.tab==='methods',words=this.query[this.tab].toLocaleLowerCase().trim().split(/\s+/).filter(Boolean),filter=this.filters[this.tab],key=methods?'category':this.group;
    const rows=(methods?this.methods:this.sources).filter(row=>{
      if(filter&&!this.groups(row,key).includes(filter))return false;
      if(methods&&this.onlyMatched&&!this.matched.has(row.id))return false;
      return hasQuery([row.title,row.category,row.collection,row.type,row.coverage,row.anchor,row.insight,row.exercise,row.check,row.sourceTitle,row.locator,asText(row.tags),!methods&&readablePoints(row).map(pointText).join(' ')].filter(Boolean).join('\n'),words);
    });
    if(methods&&this.matched.size)rows.sort((a,b)=>Number(this.matched.has(b.id))-Number(this.matched.has(a.id)));
    if(!methods)rows.sort((a,b)=>asText(a[key]).localeCompare(asText(b[key]),'zh-Hans')||asText(a.title).localeCompare(asText(b.title),'zh-Hans'));
    const last=Math.max(0,Math.ceil(rows.length/pageSize)-1),page=this.page[this.tab]=Math.min(last,this.page[this.tab]);
    this.el('.fl-total').textContent=rows.length?`${rows.length} ${methods?'项方法':'份资料'}${last?` · 第 ${page+1} / ${last+1} 页`:''}`:'没有匹配结果';
    const area=this.el('.fl-results');area.className='fl-results '+(methods?'fl-methods':'fl-sources');
    const slice=rows.slice(page*pageSize,(page+1)*pageSize);
    if(methods)area.innerHTML=slice.map(m=>{const src=thumb(m.thumb);return `<button class="fl-method" data-fl-method="${esc(m.id)}">${src?`<img loading="lazy" src="${esc(src)}" alt="">`:''}<span class="fl-cardtext"><span class="fl-cat">${esc(m.category||'方法')}${this.matched.has(m.id)?' · 本镜匹配':''}</span><strong>${esc(m.title)}</strong><span class="fl-cardcopy">${esc(m.insight)}</span><small>${esc(m.sourceTitle||this.sourceById.get(m.sourceId)?.title||'')}${m.locator?' · '+esc(m.locator):''}</small></span></button>`;}).join('');
    else{let groupTitle='';area.innerHTML=slice.map(s=>{const g=asText(s[key])||'未分组',heading=groupTitle===g?'':`<h3>${esc(g)}</h3>`;groupTitle=g;const found=words.length&&readablePoints(s).find(p=>hasQuery(pointText(p),words));const snippet=found?pointText(found):s.anchor||s.collection||'';return heading+`<button class="fl-source" data-fl-source="${esc(s.id)}"><span class="fl-type">${esc(s.type||'资料')}</span><span class="fl-sourcebody"><strong>${esc(s.title)}</strong><small>${esc(snippet)}</small></span><span class="fl-cover">${esc(s.coverage||'仅索引')}</span></button>`;}).join('');}
    this.el('.fl-pager').innerHTML=last?`<button data-fl-page="-1" ${page===0?'disabled':''}>上一页</button><span>${page+1} / ${last+1}</span><button data-fl-page="1" ${page===last?'disabled':''}>下一页</button>`:'';
  }
  action(type,id,label,primary=false){return `<button class="fl-cta${primary?' main':''}" data-fl-act="${type}" data-fl-id="${esc(id)}">${esc(label)}</button>`;}
  blocks(rows){return rows.filter(([,content])=>asText(content)).map(([label,content])=>`<section class="fl-block"><h4>${esc(label)}</h4><p>${esc(asText(content))}</p></section>`).join('');}
  display(title,meta,body,actions){
    this.el('.fl-detail').innerHTML=`<header><div><small>${esc(meta)}</small><h2>${esc(title)}</h2></div><button class="fl-close" data-fl-close aria-label="关闭研习详情">×</button></header><div class="fl-bodyscroll">${body}</div><div class="fl-dlgmsg" role="status"></div><footer>${actions}</footer>`;
    if(!this.modal.open)this.modal.showModal();this.el('.fl-bodyscroll').scrollTop=0;
  }
  method(id){
    const m=this.methodById.get(id);if(!m)return;const s=this.sourceById.get(m.sourceId);const src=thumb(m.thumb);
    let footer='';
    if(this.mode==='board'&&this.opt.apply)footer+=this.action('apply',id,'应用到本镜',true);
    if(this.opt.practice)footer+=this.action('practice',id,'创建练习镜',this.mode==='study');
    if(this.mode==='study'&&this.opt.addTask)footer+=this.action('addTask',id,'加入学习任务');
    const sourceTitle=m.sourceTitle||s?.title||'';
    this.display(m.title,m.category||'方法与练习',`${src?`<img class="fl-figure" src="${esc(src)}" alt="${esc(m.title)}的图文参考">`:''}${this.blocks([['方法要点',m.insight],['原创练习',m.exercise],['验收标准',m.check]])}
      <section class="fl-block fl-origin"><h4>出处</h4><p>${esc(sourceTitle)}${m.locator?' · '+esc(m.locator):''}</p>${s?`<button data-fl-source="${esc(s.id)}">查看资料记录 ↗</button>`:''}</section>`,footer);
  }
  source(id){
    const s=this.sourceById.get(id);if(!s)return;
    const mapped=this.methods.filter(m=>m.sourceId===s.id);
    const rows=[['阅读覆盖',s.coverage||'仅索引'],['页码与阅读位置',s.anchor],['已整理要点',s.insight],['练习',s.exercise],['资料分组',s.collection]];
    const points=readablePoints(s),words=this.query.sources.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matched=p=>words.length>0&&hasQuery(pointText(p),words);
    const selections=points.length?`<details class="fl-readings" ${points.some(matched)?'open':''}><summary>原页选读 <span>${points.length} 条</span></summary>${points.map(p=>`<article class="fl-reading ${matched(p)?'is-hit':''}"><h4>${esc(p.anchor||'原资料节选')}</h4><p>${esc(p.excerpt)}</p></article>`).join('')}</details>`:'';
    const body=this.blocks(rows)+selections+(mapped.length?`<section class="fl-block"><h4>关联练习</h4>${mapped.map(m=>`<button class="fl-related" data-fl-method="${esc(m.id)}">${esc(m.title)} ↗</button>`).join('')}</section>`:'');
    let footer='';
    if(asText(s.exercise).trim()){
      if(this.mode==='study'&&this.opt.addSourceTask)footer+=this.action('addSourceTask',id,'把这本书的练习加入任务',true);
      if(this.mode==='board'&&this.opt.useSourceExercise)footer+=this.action('useSourceExercise',id,'加入本镜练习',true);
    }
    if(s.studyId&&this.mode==='study'&&this.opt.readBook)footer+=this.action('readBook',s.studyId,'打开学习卡',!asText(s.exercise).trim());
    if(!s.studyId&&points.length&&this.mode==='study')footer+='<button class="fl-cta" data-fl-readings>阅读原页节选</button>';
    if(this.opt.openSource&&(s.paths||[]).length&&s.coverage!=='已跳过')footer+=this.action('openSource',id,'定位原资料');
    this.display(s.title,s.type||'专业书架',body,footer);
  }
  async click(e){
    const b=e.target.closest('button');if(!b)return;const d=b.dataset;
    if(d.flTab){this.tab=d.flTab;this.section();return;}
    if(d.flClose!==undefined){this.modal.close();return;}
    if(d.flReadings!==undefined){const group=this.el('.fl-readings');if(group){group.open=true;group.scrollIntoView({block:'start'});}return;}
    if(d.flMethod){this.method(d.flMethod);return;}
    if(d.flSource){this.source(d.flSource);return;}
    if(d.flPage){this.page[this.tab]+=Number(d.flPage);this.results();this.el('.fl-searchbar').scrollIntoView({block:'nearest'});return;}
    if(d.flAct&&typeof this.opt[d.flAct]==='function'){
      b.disabled=true;
      try{await this.opt[d.flAct](d.flId);if(this.modal.open)this.modal.close();if(this.root.isConnected&&['addTask','addSourceTask'].includes(d.flAct))this.notice('已加入学习任务');}
      catch(e){this.notice(e?.message||'操作未完成。');}finally{b.disabled=false;}
    }
  }
  change(e){const key=e.target.dataset.flSelect;
    if(key==='filter')this.filters[this.tab]=e.target.value;else if(key==='group'){this.group=e.target.value;this.filters.sources='';this.controls();}
    else if(key==='matched')this.onlyMatched=e.target.checked;else return;
    this.page[this.tab]=0;this.results();
  }
  notice(s){if(this.modal.open){this.el('.fl-dlgmsg').textContent=s;return;}const box=this.el('.fl-message');box.textContent=s;box.classList.add('on');clearTimeout(this.timer);this.timer=setTimeout(()=>box.classList.remove('on'),2700);}
  close(){clearTimeout(this.timer);this.controller.abort();if(this.modal.open)this.modal.close();}
}
window.FilmLearning={open(host,options){this.close();current=new Learning(host,options);return current;},close(){current?.close();current=null;}};

})();

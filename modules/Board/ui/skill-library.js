(() => {
  'use strict';

  const pageSize = 24;
  const sourcePageSize = 12;
  const memberPageSize = 36;
  let language = window.__studioLang;
  const t = (zh,en) => language==='en' ? en : zh;
  const selection = {kind: 'all', category: '', query: '', page: 0, id: ''};
  let activePage, pendingScan, followScan=false;
  window.addEventListener('studio-language',event=>{
    language = event.detail==='en'||event.detail==='zh' ? event.detail : window.__studioLang;
    activePage?.translate();
  });

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }
  function button(label, className, click) {
    const el = node('button', className, label);
    el.type = 'button';
    el.addEventListener('click', click);
    return el;
  }
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class','ic');
    svg.setAttribute('aria-hidden','true');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '/icons.svg#i-' + name);
    svg.append(use);
    return svg;
  }
  function normalize(value) {
    return String(value || '').normalize('NFKC').toLocaleLowerCase();
  }
  async function request(path, body) {
    const options = body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {};
    options.cache='no-store';
    if(path==='/api/skills/scan'&&globalThis.AbortSignal?.timeout)options.signal=AbortSignal.timeout(20000);
    const response = await fetch(path, options);
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || t('无法读取技能库，请重试。','Cannot read skills. Please try again.'));
    return data;
  }
  function scanIcon() {
    const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');svg.setAttribute('fill','none');
    svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');
    svg.setAttribute('stroke-linecap','round');
    for(const d of ['M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3','M3 12h18']){
      const path=document.createElementNS(ns,'path');path.setAttribute('d',d);svg.append(path);
    }
    return svg;
  }
  function scanStatus(start){
    // A remounted panel joins an outstanding request, including a pending POST.
    if(!pendingScan){
      pendingScan=request('/api/skills/scan',start?{}:undefined).then(result=>{
        if(!['idle','running','done','empty','error'].includes(result?.state))throw Error(t('扫描状态不可用。','Scan status unavailable.'));
        return result;
      }).finally(()=>{pendingScan=null;});
    }
    return pendingScan;
  }
  async function catalog() {
    const data=await request('/api/skills');
    const byId = new Map(data.items.map(item => [item.id, item]));
    const search = new Map(data.items.map(item => [
      item.id, normalize([item.title,...item.aliases,item.category,item.purpose,...item.usage,...item.members,
        ...item.sources.flatMap(source => [source.path,source.member])].join('\n'))
    ]));
    return {data, byId, search};
  }

  async function mount(host) {
    activePage?.dispose();
    host.classList.add('sk-host');
    const root = node('section','sk-library');
    host.replaceChildren(root);
    let data, byId, search, kinds, filtersByKind;
    let items=[], allCategories=[], newIds=new Set();
    let timer, poll, observer, busy=false, refreshing=false, reloadError='';
    let scan={state:'idle'};
    const pageOwner={translate,dispose};
    activePage=pageOwner;
    const live=()=>activePage===pageOwner&&root.parentNode===host&&host.isConnected;
    function dispose(){
      clearTimeout(timer);clearTimeout(poll);observer?.disconnect();
      if(activePage===pageOwner)activePage=null;
    }
    if(host.parentNode&&typeof MutationObserver!=='undefined'){
      observer=new MutationObserver(()=>{if(!live())dispose()});
      observer.observe(host.parentNode,{childList:true});
    }
    let visible = [], filteredKind = [], categoryCounts = new Map();
    const bar = node('header','sk-head');
    const title = node('div','sk-heading');
    const heading=node('h1'),summary=node('p');
    title.append(heading,summary);
    const searchBox = node('label','sk-search');
    const input = node('input');
    input.type = 'search'; input.value = selection.query;
    const controls=node('div','sk-controls');
    const run=button(null,'sk-scan',()=>syncScan(true));
    const caption=node('span');
    run.id='skillScan';run.append(scanIcon(),caption);
    searchBox.append(icon('search'),input);controls.append(searchBox,run);bar.append(title,controls);
    const notice=node('div','sk-scan-line');
    notice.setAttribute('data-no-i18n','');
    const scope=node('span','sk-scope'),feedback=node('span','sk-scan-feedback');
    feedback.id='skillScanStatus';feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
    feedback.setAttribute('aria-atomic','true');
    scope.id='skillScanScope';run.setAttribute('aria-describedby',scope.id+' '+feedback.id);
    const openLibrary=window.webkit?.messageHandlers?.openLibrary;
    const authorize=button(null,'sk-action sk-authorize',async()=>{
      try{await openLibrary?.postMessage(null);}
      catch{feedback.textContent=t('请从顶部打开「本地素材」。','Open Local Media in the top bar.');}
    });
    authorize.id='skillScanAuthorize';
    notice.append(scope,feedback,authorize);
    const filters = node('div','sk-filters'), tabs = node('div','sk-tabs');
    tabs.setAttribute('role','group');
    const categoryLabel = node('label','sk-compact-category'),categoryText=node('span');
    const select = node('select');
    categoryLabel.append(categoryText,select); filters.append(tabs,categoryLabel);
    const body = node('div','sk-body'), sidebar = node('aside','sk-categories');
    const results = node('section','sk-results'), resultMeta = node('div','sk-result-meta');
    const list = node('div','sk-list'), foot = node('div','sk-pager');
    const detail = node('section','sk-detail');
    results.append(resultMeta,list,foot);body.append(sidebar,results,detail);
    const issue=node('div','sk-catalog-issue'),reason=node('p','sk-loading');
    const retry=button(null,'sk-action',()=>syncScan(false,true));
    issue.append(reason,retry);
    root.replaceChildren(bar,notice,filters,issue,body);

    function translate() {
      if(!live())return;
      kinds={all:t('全部','All'),single:t('单个技能','Single'),combo:t('组合','Groups')};
      filtersByKind={...kinds};
      if(data?.localCount)filtersByKind.local=t('本地技能 ','Local ')+data.localCount;
      if(newIds.size)filtersByKind.recent=t('本次新增 ','New this scan ')+newIds.size;
      heading.textContent=t('技能库','Skills');
      summary.textContent=data?t((data.localCount||0)+' 个本地技能 / '+(data.stats.total-(data.localCount||0))+' 份使用指南',
             (data.localCount||0)+' local skills / '+(data.stats.total-(data.localCount||0))+' guides'):t('正在读取技能目录…','Loading skills…');
      input.placeholder=t('检索技能、用途或本地文件路径','Search skills, uses or local paths');
      input.setAttribute('aria-label',input.placeholder);
      tabs.setAttribute('aria-label',t('技能类型','Skill type'));
      categoryText.textContent=t('分类','Category');
      select.setAttribute('aria-label',t('技能分类','Category'));
      detail.setAttribute('aria-label',t('技能详情','Skill details'));
      retry.textContent=t('重新读取目录','Reload catalog');
      scope.textContent=t('仅扫描你在「本地素材」授权的文件夹。','Only folders authorized in Local Media will be scanned.');
      authorize.textContent=t('前往授权','Manage access');
      updateScan();
      if(data)filter(false);
    }

    function updateScan() {
      const reading=refreshing&&scan.state==='done';
      const state=reading?'running':scan.state;
      run.disabled=busy||state==='running';
      run.setAttribute('aria-busy',String(run.disabled));
      run.title=scope.textContent;
      caption.textContent=state==='running'?t('扫描中…','Scanning…'):t('一键扫描','Scan now');
      authorize.hidden=state!=='empty'||!openLibrary?.postMessage;
      feedback.dataset.state=state;
      notice.dataset.state=state;
      const n=key=>Number.isSafeInteger(scan[key])&&scan[key]>=0?scan[key]:0;
      const details=[];
      if(n('skipped'))details.push(t('跳过 '+n('skipped')+' 项',n('skipped')+' skipped'));
      if(n('offline'))details.push(t(n('offline')+' 个目录离线',n('offline')+' offline folders'));
      const result={
        idle:'',
        running:reading?t('扫描完成，正在更新目录…','Refreshing the catalog…'):
          t('已检查 '+n('visited')+' 项，找到 '+n('found')+' 个技能入口',n('visited')+' checked · '+n('found')+' entries found'),
        done:t('完成 · '+n('folders')+' 个目录，找到 '+n('found')+' 个技能入口，新增 '+n('added')+' 个',
               'Done · '+n('folders')+' folders · '+n('found')+' found · '+n('added')+' new'),
        empty:t('请从「本地素材 → 授权文件夹」选择目录，或检查硬盘连接。','Choose Local Media → Authorize folder, or check the drive.'),
        error:t('扫描失败，请重试。','Scan failed. Try again.')+(scan.errorText?' '+scan.errorText:'')
      };
      feedback.textContent=[result[state],...details].filter(Boolean).join(' · ');
      issue.hidden=!reloadError;
      retry.disabled=busy;
      reason.textContent=reloadError?t('目录读取失败。','Could not load the catalog.')+' '+reloadError:'';
      filters.hidden=body.hidden=!data;
    }

    async function syncScan(start,entering=false) {
      if(!live()||busy||(start&&scan.state==='running'))return;
      clearTimeout(poll);busy=true;
      if(start){scan={state:'running'};followScan=true;}
      updateScan();
      try{
        try{scan=await scanStatus(start);}
        catch(e){scan={state:'error',errorText:e.message};}
        if(!live())return;
        if(scan.state==='running')followScan=true;
        if(entering||scan.state==='done'){
          refreshing=true;updateScan();
          // Never reuse a stale directory or search index when a scan completes.
          const index=await catalog();
          if(!live())return;
          ({data,byId,search}=index);items=data.items;allCategories=data.categories;
          newIds=new Set((data.newIds||[]).filter(id=>byId.has(id)));
          if(followScan&&scan.state==='done'){
            clearTimeout(timer);
            Object.assign(selection,{kind:newIds.size?'recent':'all',category:'',query:'',page:0,id:''});
            input.value='';root.classList.remove('sk-reading');
          }
          if((selection.kind==='recent'&&!newIds.size)||(selection.kind==='local'&&!data.localCount))selection.kind='all';
          if(!allCategories.includes(selection.category))selection.category='';
          reloadError='';
          translate();
        }
        if(scan.state!=='running')followScan=false;
      }catch(error){
        if(live())reloadError=error.message||t('请重试。','Try again.');
      }finally{
        busy=refreshing=false;
        if(live()){
          updateScan();
          if(scan.state==='running')poll=setTimeout(()=>syncScan(false),650);
        }
      }
    }

    function filter(resetPage) {
      if(!data||!live())return;
      const terms = normalize(selection.query.trim()).split(/\s+/).filter(Boolean);
      filteredKind = items.filter(item => {
        const matchesKind = selection.kind==='recent' ? newIds.has(item.id)
          : selection.kind==='local' ? item.sources.length>0
          : selection.kind==='all'||item.kind===selection.kind;
        return matchesKind && terms.every(term => search.get(item.id).includes(term));
      });
      categoryCounts = new Map();
      for (const item of filteredKind) categoryCounts.set(item.category,(categoryCounts.get(item.category)||0)+1);
      visible = filteredKind.filter(item => !selection.category || item.category===selection.category);
      if (resetPage) selection.page = 0;
      selection.page = Math.max(0,Math.min(selection.page,Math.ceil(visible.length/pageSize)-1));
      const currentPage = visible.slice(selection.page*pageSize,(selection.page+1)*pageSize);
      if (!currentPage.some(item=>item.id===selection.id)) selection.id = currentPage[0]?.id || '';
      paintFilters();paintList();paintDetail();
    }

    function paintFilters() {
      tabs.replaceChildren();
      for (const [value,label] of Object.entries(filtersByKind)) {
        const b = button(label,'sk-kind',() => {
          if (selection.kind===value) return;
          selection.kind=value;selection.category='';root.classList.remove('sk-reading');filter(true);
        });
        b.dataset.kind=value;b.setAttribute('aria-pressed',String(selection.kind===value));tabs.append(b);
      }
      const rows = [['',t('全部分类','All categories'),filteredKind.length],...allCategories.map(c=>[c,c,categoryCounts.get(c)||0])];
      sidebar.replaceChildren(node('h2','',t('分类','Category')));select.replaceChildren();
      for (const [value,label,count] of rows) {
        const b = button(null,'sk-category',() => chooseCategory(value));
        b.setAttribute('aria-pressed',String(selection.category===value));
        b.append(node('span','',label),node('small','',String(count)));sidebar.append(b);
        const o=node('option','',label+'（'+count+'）');o.value=value;select.append(o);
      }
      select.value=selection.category;
    }
    function chooseCategory(value) {
      selection.category=value;root.classList.remove('sk-reading');filter(true);
    }
    function selectRow(id) {
      selection.id=id;root.classList.add('sk-reading');
      for (const row of list.querySelectorAll('.sk-row')) row.setAttribute('aria-pressed', String(row.dataset.skillId===id));
      paintDetail();
    }
    function page(delta) {
      selection.page+=delta;selection.id='';root.classList.remove('sk-reading');filter(false);
      list.scrollTop=0;
    }
    function paintList() {
      const start=selection.page*pageSize, end=Math.min(visible.length,start+pageSize);
      resultMeta.replaceChildren(node('strong','',selection.category || t('全部分类','All categories')),node('span','',t(visible.length+' 项',visible.length+' items')));
      list.replaceChildren();
      if (!visible.length) {
        list.append(node('p','sk-empty',items.length?t('没有匹配的技能。','No matching skills.'):t('目录中没有可浏览的技能。','No skills available.')));
        if (selection.query || selection.category || selection.kind!=='all') list.append(button(t('清除筛选','Clear filters'),'sk-action',()=>{
          Object.assign(selection,{query:'',kind:'all',category:''});input.value='';filter(true);
        }));
      }
      for (const item of visible.slice(start,end)) {
        const row=button(null,'sk-row',()=>selectRow(item.id));
        row.dataset.skillId=item.id;row.setAttribute('aria-pressed',String(item.id===selection.id));
        const copy=node('span','sk-row-copy');
        copy.append(node('strong','',item.title),node('span','sk-summary',item.purpose));
        const meta=node('small','sk-row-meta',kinds[item.kind]+'  ·  '+item.category);
        row.append(copy,meta);list.append(row);
      }
      list.scrollTop=0;foot.replaceChildren();
      if (visible.length>pageSize) {
        const prev=button(t('上一页','Previous'),'sk-action',()=>page(-1)),next=button(t('下一页','Next'),'sk-action',()=>page(1));
        prev.disabled=start===0;next.disabled=end===visible.length;
        foot.append(prev,node('span','',(selection.page+1)+' / '+Math.ceil(visible.length/pageSize)),next);
      }
      foot.hidden = !foot.childElementCount;
    }
    function section(title) {
      const box=node('section','sk-section');box.append(node('h3','',title));return box;
    }
    function paintDetail() {
      const item=byId.get(selection.id);detail.replaceChildren();detail.scrollTop=0;
      if (!item) return;
      const back=button(t('返回结果','Back to results'),'sk-action sk-back',()=>{
        root.classList.remove('sk-reading');
        [...list.children].find(row=>row.dataset.skillId===item.id)?.focus();
      });
      back.prepend(icon('chevron-left'));
      const header=node('header','sk-item-head');
      header.append(node('p','sk-type',[kinds[item.kind],item.category,item.status].filter(Boolean).join('  /  ')),node('h2','',item.title));
      const aliases=(item.aliases||[]).filter(a=>a!==item.title);
      if (aliases.length) header.append(node('p','sk-alias',aliases.join(' · ')));
      const purpose=section(t('用途','Purpose'));purpose.append(node('p','',item.purpose));
      const usage=section(t('用法','How to use')), steps=node('ol','sk-steps');
      for (const step of item.usage) steps.append(node('li','',step));
      usage.append(steps);detail.append(back,header,purpose,usage);
      if (item.members.length) paintMembers(item);
      if (item.sources.length) paintSources(item);
      else {
        const box=section(t('本机使用','Use locally'));
        box.append(node('p','',t('本条为用途和方法说明。若有技能原文件，可授权检索所在文件夹。','This guide describes the skill. To include a local copy, authorize the folder that contains it.')));
        if(window.webkit?.messageHandlers?.openLibrary)box.append(button(t('打开本地素材','Open Local Media'),'sk-action',()=>window.webkit.messageHandlers.openLibrary.postMessage(null)));
        detail.append(box);
      }
    }

    function paintMembers(item) {
      const box=section(t('组合成员（'+item.members.length+'）','Members ('+item.members.length+')')), list=node('ul','sk-members');
      const ids=new Map();
      for (const id of item.memberIds||[]) {
        const member=byId.get(id);
        if (member) for (const alias of [member.title,...member.aliases]) ids.set(normalize(alias),id);
      }
      let shown=0;
      const more=button(t('显示更多成员','Show more members'),'sk-action',appendPage);
      function appendPage() {
        const end=Math.min(shown+memberPageSize,item.members.length);
        for (;shown<end;shown++) {
          const name=item.members[shown], li=node('li');
          const id=ids.get(normalize(name));
          if (id && id!==item.id) {
            const b=button(name,'sk-link',()=>{
              Object.assign(selection,{kind:'all',category:'',query:'',id,page:Math.floor(items.findIndex(x=>x.id===id)/pageSize)});
              input.value='';filter(false);selectRow(id);
            });
            li.append(b);
          } else li.textContent=name;
          list.append(li);
        }
        more.hidden=shown>=item.members.length;
      }
      box.append(list,more);appendPage();detail.append(box);
    }

    function paintSources(item) {
      const box=section(t('本地文件（'+item.sources.length+'）','Local files ('+item.sources.length+')'));
      const error=node('p','sk-source-error');error.setAttribute('role','status');error.hidden=true;
      const locations=item.sources.map((source,i)=>({source,i,key:normalize(source.path+'\n'+source.member)}));
      const terms=normalize(selection.query.trim()).split(/\s+/).filter(Boolean);
      const hits=locations.filter(v=>terms.length && terms.every(t=>v.key.includes(t)));
      const hitIds=new Set(hits.map(v=>v.i));
      const ordered=[...hits,...locations.filter(v=>!hitIds.has(v.i))];
      let shown=0;
      const more=button(t('显示更多文件','Show more files'),'sk-action',appendPage);
      const list=node('div','sk-sources');
      function appendPage() {
        const end=Math.min(shown+sourcePageSize,ordered.length);
        for (;shown<end;shown++) {
          const {source,i:sourceIndex}=ordered[shown];
          const row=node('div','sk-source'),path=node('div','sk-path-block');
          path.append(node('p','sk-path',source.path));
          if(source.member)path.append(node('p','sk-member-path',t('归档内  /  ','In archive / ')+source.member));
          const reveal=button(source.member?t('定位归档','Show archive'):t('定位','Show file'),'sk-locate',async()=>{
            error.hidden=true;reveal.disabled=true;
            try {
              await request('/api/skills/reveal',{id:item.id,sourceIndex});
            } catch (e) {
              error.textContent=e.message;error.hidden=false;row.after(error);
            } finally {reveal.disabled=false;}
          });
          reveal.prepend(icon('external-link'));row.append(path,reveal);list.append(row);
        }
        more.hidden=shown>=item.sources.length;
      }
      box.append(list,more,error);appendPage();detail.append(box);
    }
    input.addEventListener('input',()=>{
      selection.query=input.value;clearTimeout(timer);timer=setTimeout(()=>{
        if (!root.isConnected) return;
        root.classList.remove('sk-reading');filter(true);
      },110);
    });
    select.addEventListener('change',()=>chooseCategory(select.value));
    translate();
    await syncScan(false,true);
  }

  window.SkillLibrary = {mount};
})();

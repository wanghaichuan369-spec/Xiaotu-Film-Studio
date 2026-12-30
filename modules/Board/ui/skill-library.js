(() => {
  'use strict';

  const pageSize = 24;
  const sourcePageSize = 12;
  const memberPageSize = 36;
  const kinds = {all: '全部', single: '单个技能', combo: '组合'};
  const selection = {kind: 'all', category: '', query: '', page: 0, id: ''};
  let cached;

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
    const response = await fetch(path, options);
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || '无法读取技能库，请重试。');
    return data;
  }
  function catalog() {
    if (!cached) {
      cached = request('/api/skills').then(data => {
        const byId = new Map(data.items.map(item => [item.id, item]));
        const search = new Map(data.items.map(item => [
          item.id, normalize([item.title,...item.aliases,item.category,item.purpose,...item.usage,...item.members,
            ...item.sources.flatMap(source => [source.path,source.member])].join('\n'))
        ]));
        return {data, byId, search};
      }).catch(error => {cached = null; throw error;});
    }
    return cached;
  }

  async function mount(host) {
    host.classList.add('sk-host');
    const root = node('section','sk-library');
    host.replaceChildren(root);
    root.append(node('p','sk-loading','正在读取技能目录…'));
    let index;
    try {
      index = await catalog();
    } catch (error) {
      root.replaceChildren(node('p','sk-loading',error.message),button('重新读取','sk-action',() => mount(host)));
      return;
    }
    if (root.parentNode !== host || !host.isConnected) return;
    const {data,byId,search} = index;
    const items = data.items;
    const allCategories = data.categories;
    const filtersByKind = data.localCount ? {...kinds, local: '本地技能 ' + data.localCount} : kinds;
    let visible = [], filteredKind = [], categoryCounts = new Map();
    const bar = node('header','sk-head');
    const title = node('div','sk-heading');
    title.append(node('h1','','技能库'),node('p','', data.localCount+' 个本地技能  /  '+(data.stats.total-data.localCount)+' 份使用指南'));
    const searchBox = node('label','sk-search');
    const input = node('input');
    input.type = 'search'; input.value = selection.query;
    input.placeholder = '检索技能、用途或本地文件路径'; input.setAttribute('aria-label',input.placeholder);
    searchBox.append(icon('search'),input);bar.append(title,searchBox);
    const filters = node('div','sk-filters'), tabs = node('div','sk-tabs');
    tabs.setAttribute('role','group');tabs.setAttribute('aria-label','技能类型');
    const categoryLabel = node('label','sk-compact-category','分类');
    const select = node('select'); select.setAttribute('aria-label','技能分类');
    categoryLabel.append(select); filters.append(tabs,categoryLabel);
    const body = node('div','sk-body'), sidebar = node('aside','sk-categories');
    const results = node('section','sk-results'), resultMeta = node('div','sk-result-meta');
    const list = node('div','sk-list'), foot = node('div','sk-pager');
    const detail = node('section','sk-detail');detail.setAttribute('aria-label','技能详情');
    results.append(resultMeta,list,foot);body.append(sidebar,results,detail);
    root.replaceChildren(bar,filters,body);

    function filter(resetPage) {
      const terms = normalize(selection.query.trim()).split(/\s+/).filter(Boolean);
      filteredKind = items.filter(item => {
        const matchesKind = selection.kind === 'local'
          ? item.sources.length > 0
          : selection.kind === 'all' || item.kind === selection.kind;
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
        b.setAttribute('aria-pressed',String(selection.kind===value));tabs.append(b);
      }
      const rows = [['','全部分类',filteredKind.length],...allCategories.map(c=>[c,c,categoryCounts.get(c)||0])];
      sidebar.replaceChildren(node('h2','','分类'));select.replaceChildren();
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
      resultMeta.replaceChildren(node('strong','',selection.category || '全部分类'),node('span','',visible.length+' 项'));
      list.replaceChildren();
      if (!visible.length) {
        list.append(node('p','sk-empty',items.length?'没有匹配的技能。':'目录中没有可浏览的技能。'));
        if (selection.query || selection.category || selection.kind!=='all') list.append(button('清除筛选','sk-action',()=>{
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
        const prev=button('上一页','sk-action',()=>page(-1)),next=button('下一页','sk-action',()=>page(1));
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
      const back=button('返回结果','sk-action sk-back',()=>{
        root.classList.remove('sk-reading');
        [...list.children].find(row=>row.dataset.skillId===item.id)?.focus();
      });
      back.prepend(icon('chevron-left'));
      const header=node('header','sk-item-head');
      header.append(node('p','sk-type',[kinds[item.kind],item.category,item.status].filter(Boolean).join('  /  ')),node('h2','',item.title));
      const aliases=(item.aliases||[]).filter(a=>a!==item.title);
      if (aliases.length) header.append(node('p','sk-alias',aliases.join(' · ')));
      const purpose=section('用途');purpose.append(node('p','',item.purpose));
      const usage=section('用法'), steps=node('ol','sk-steps');
      for (const step of item.usage) steps.append(node('li','',step));
      usage.append(steps);detail.append(back,header,purpose,usage);
      if (item.members.length) paintMembers(item);
      if (item.sources.length) paintSources(item);
      else {
        const box=section('本机使用');
        box.append(node('p','','本条为用途和方法说明。若有技能原文件，可授权检索所在文件夹。'));
        if(window.webkit?.messageHandlers?.openLibrary)box.append(button('打开本地素材','sk-action',()=>window.webkit.messageHandlers.openLibrary.postMessage(null)));
        detail.append(box);
      }
    }

    function paintMembers(item) {
      const box=section('组合成员（'+item.members.length+'）'), list=node('ul','sk-members');
      const ids=new Map();
      for (const id of item.memberIds||[]) {
        const member=byId.get(id);
        if (member) for (const alias of [member.title,...member.aliases]) ids.set(normalize(alias),id);
      }
      let shown=0;
      const more=button('显示更多成员','sk-action',appendPage);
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
      const box=section('本地文件（'+item.sources.length+'）');
      const error=node('p','sk-source-error');error.setAttribute('role','status');error.hidden=true;
      const locations=item.sources.map((source,i)=>({source,i,key:normalize(source.path+'\n'+source.member)}));
      const terms=normalize(selection.query.trim()).split(/\s+/).filter(Boolean);
      const hits=locations.filter(v=>terms.length && terms.every(t=>v.key.includes(t)));
      const hitIds=new Set(hits.map(v=>v.i));
      const ordered=[...hits,...locations.filter(v=>!hitIds.has(v.i))];
      let shown=0;
      const more=button('显示更多文件','sk-action',appendPage);
      const list=node('div','sk-sources');
      function appendPage() {
        const end=Math.min(shown+sourcePageSize,ordered.length);
        for (;shown<end;shown++) {
          const {source,i:sourceIndex}=ordered[shown];
          const row=node('div','sk-source'),path=node('div','sk-path-block');
          path.append(node('p','sk-path',source.path));
          if(source.member)path.append(node('p','sk-member-path','归档内  /  '+source.member));
          const reveal=button(source.member?'定位归档':'定位','sk-locate',async()=>{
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
    let timer;
    input.addEventListener('input',()=>{
      selection.query=input.value;clearTimeout(timer);timer=setTimeout(()=>{
        if (!root.isConnected) return;
        root.classList.remove('sk-reading');filter(true);
      },110);
    });
    select.addEventListener('change',()=>chooseCategory(select.value));
    filter(false);
  }

  window.SkillLibrary = {mount};
})();

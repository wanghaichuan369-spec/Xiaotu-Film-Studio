'use strict';
window.TapWorkspace=(()=>{
  const node=(tag,cls,text)=>{
    const element=document.createElement(tag);
    if(cls)element.className=cls;
    if(text!=null)element.textContent=text;
    return element;
  };
  function mount(host){
    const rail=document.querySelector('.rail');
    const stage=document.querySelector('#stage');
    const top=document.querySelector('.top');
    const action=(name,label,icon,cls='')=>{
      const button=node('button',cls);
      button.type='button';
      button.title=label;
      button.setAttribute('aria-label',label);
      if(name)button.dataset.action=name;
      button.innerHTML=host.icon(icon);
      button.append(node('span','tap-label',label));
      return button;
    };
    const mode=window.matchMedia('(max-width:1030px)');
    const head=node('div','tap-navhead');
    const toggle=action('','收起侧栏','layout-dashboard','tap-toggle');
    const identity=node('div','tap-identity');
    identity.append(top.querySelector('.brandmark'),top.querySelector('h1'));
    head.append(identity,toggle);
    const quick=node('section','tap-quick');
    const search=action('','搜索','search');
    const assets=rail.querySelector('[data-action="assets"]');
    assets.querySelector('span').textContent='素材库';
    assets.setAttribute('aria-label','素材库');
    quick.append(action('newProject','新建画布','plus','tap-new'),search,assets);
    const projectPanel=node('section','tap-projects');
    const title=node('div','tap-heading');
    const manage=action('projects','管理项目','folders','tap-minor');
    title.append(node('span','','我的项目'),manage);
    const list=node('div','tap-list');
    list.setAttribute('aria-label','画布列表');
    projectPanel.append(title,list);
    const tools=node('section','tap-tools');
    for(const key of ['add','templates','director','timeline','agent','production','history','help']){
      const original=rail.querySelector('[data-action="'+key+'"]');
      if(!original)continue;
      original.setAttribute('aria-label',original.textContent.trim());
      tools.append(original);
    }
    const footer=node('div','tap-footer');
    footer.append(action('importProject','导入工程','archive'),action('theme','切换明暗','circle-dot'));
    const extras=[...rail.querySelectorAll('button')];
    rail.replaceChildren(head,quick,projectPanel,tools,...extras,footer);
    top.querySelector('.divider')?.remove();
    top.setAttribute('data-node-surface','');
    stage.append(top);
    const empty=document.querySelector('#empty');
    const mascots=node('div','tap-mascots');
    mascots.setAttribute('aria-hidden','true');
    mascots.append(node('i'),node('i'),node('i'));
    const instructions=node('p','');
    instructions.append('在底部输入你的想法，或',node('br'),'双击 / 右键空白处添加节点');
    empty.replaceChildren(mascots,node('h2','','想创作什么？'),instructions);
    const collapse=value=>{
      rail.classList.toggle('tap-collapsed',value);
      toggle.title=value?'展开侧栏':'收起侧栏';
      toggle.setAttribute('aria-label',toggle.title);
      toggle.setAttribute('aria-expanded',String(!value));
    };
    collapse(mode.matches);
    mode.addEventListener('change',ev=>collapse(ev.matches));
    toggle.onclick=()=>collapse(!rail.classList.contains('tap-collapsed'));

    let loadVersion=0,projectList=[];
    function drawProjects(){
      const active=host.project();
      list.replaceChildren();
      for(const project of projectList){
        const b=action('',project.name,'layout-grid','tap-project');
        b.dataset.projectId=project.id;
        if(project.id===active?.id)b.setAttribute('aria-current','page');
        list.append(b);
      }
      list.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
    }
    async function refresh(){
      const version=++loadVersion;
      try{
        const data=await host.api('/api/projects');
        if(version!==loadVersion)return;
        projectList=data.projects;
        drawProjects();
      }catch(error){
        if(version===loadVersion)host.report(error);
      }
    }
    search.onclick=()=>{
      host.dialog('搜索','<label class="field">项目和当前画布中的节点<input type="search" id="tapQuery" placeholder="输入画布名、节点内容或提示词"></label><div id="tapHits" class="list"></div>');
      const query=document.querySelector('#tapQuery'),results=document.querySelector('#tapHits');
      const matches=()=>{
        const parts=query.value.trim().toLocaleLowerCase().split(/\s+/);
        const match=values=>parts.every(q=>values.join('\n').toLocaleLowerCase().includes(q));
        const entries=[];
        for(const p of projectList.filter(p=>match([p.name]))){
          const item=action('','画布 · '+p.name,'layout-grid');
          item.dataset.projectId=p.id;
          entries.push(item);
        }
        for(const n of host.nodes().filter(n=>match([n.title,n.text,n.prompt,n.asset?.name]))){
          const item=action('','节点 · '+n.title,host.kinds[n.type]?.icon||'notes');
          item.onclick=()=>host.focus(n.id);
          entries.push(item);
        }
        results.replaceChildren(...entries);
        if(!entries.length)results.append(node('p','sub','没有找到匹配的项目或节点。'));
      };
      query.oninput=matches;matches();query.focus();
    };

    const compose=node('form','tap-compose');
    let references=[];
    compose.setAttribute('data-node-surface','');
    compose.setAttribute('aria-label','在画布上创作');
    const add=action('','添加节点或上传','plus','tap-plus');
    const send=action('','创建节点','arrow-right','tap-send');send.type='submit';
    const field=node('textarea');field.rows=1;field.maxLength=200000;
    field.setAttribute('aria-label','输入创意或生成提示词');
    const choice=node('select');
    choice.setAttribute('aria-label','创建类型');
    const types=[['text','文本'],['image','图片'],['video','视频'],['audio','音频'],['script','剧本']];
    for(const [type,label] of types)choice.add(new Option(label,type));
    const actions=node('div','tap-compose-row');
    actions.append(choice,field,send);
    const pop=node('div','tap-actions');pop.hidden=true;
    add.setAttribute('aria-haspopup','true');
    const open=value=>{pop.hidden=!value;add.setAttribute('aria-expanded',String(value));};
    const hint=()=>{
      send.disabled=!field.value.trim();
      field.placeholder=['image','video','audio'].includes(choice.value)?'描述想生成的内容，创建草稿…':'输入创意，按回车创建节点…';
      field.style.height='auto';
      field.style.height=Math.min(108,Math.max(34,field.scrollHeight))+'px';
    };
    const activeReferences=()=>references.filter(ref=>field.value.includes(ref.token)&&host.nodes().some(n=>n.id===ref.id));
    function saveDraft(){
      references=activeReferences();
      host.saveDraft(choice.value,field.value,references);
    }
    function focusInput(){
      open(false);
      field.focus({preventScroll:true});
      field.setSelectionRange(field.value.length,field.value.length);
    }
    function insertReferences(nodes){
      const fresh=nodes.filter(n=>!references.some(ref=>ref.id===n.id));
      for(const item of fresh){
        const label=(item.title||host.kinds[item.type]?.name||'节点').trim().replace(/\s+/g,' ');
        const duplicate=host.nodes().filter(n=>n.title===item.title);
        const suffix=duplicate.length>1?'·'+(duplicate.indexOf(item)+1):'';
        const token='@'+label+suffix;
        references.push({id:item.id,token});
        field.value+=(field.value&&!/\s$/.test(field.value)?' ':'')+token+' ';
      }
      saveDraft();
      hint();focusInput();
    }
    function reference(ids){
      const nodes=host.nodes();
      if(!nodes.length){host.report(new Error('请先添加可引用的节点。'));return;}
      if(ids.length){
        insertReferences(nodes.filter(n=>ids.includes(n.id)));return;
      }
      host.dialog('引用画布节点','<label class="field">查找节点<input type="search" id="tapReferenceSearch"></label><div id="tapReferenceList" class="list"></div>');
      const input=document.getElementById('tapReferenceSearch');
      const list=document.getElementById('tapReferenceList');
      function matches(){
        const query=input.value.trim().toLocaleLowerCase();
        const results=nodes.filter(n=>[n.title,n.text,n.prompt].join(' ').toLocaleLowerCase().includes(query));
        list.replaceChildren();
        for(const item of results.slice(0,150)){
          const label=(item.title||'节点')+' · '+(item.text||item.prompt||item.asset?.name||'').slice(0,50);
          const b=action('',label,host.kinds[item.type]?.icon||'notes');
          b.onclick=()=>{host.closeDialog();insertReferences([item]);};
          list.append(b);
        }
        if(!results.length)list.append(node('p','sub','没有找到匹配节点。'));
      }
      input.oninput=matches;matches();input.focus();
    }
    const create=(type,emptyAllowed=false)=>{
      const text=field.value.trim();
      if(!text&&!emptyAllowed)return;
      open(false);
      if(!host.create(type,text,activeReferences().map(ref=>ref.id)))return;
      references=[];
      field.value='';host.saveDraft(choice.value,'');hint();
    };
    for(const [type,label] of types){
      const item=action('',label+'节点',host.kinds[type].icon);
      item.onclick=()=>create(type,true);
      pop.append(item);
    }
    const upload=action('importAssets','上传素材','folders');
    upload.onclick=()=>open(false);
    pop.append(upload);
    compose.append(add,actions,pop);
    stage.append(compose);
    field.oninput=choice.onchange=()=>{
      hint();
      saveDraft();
    };
    compose.onsubmit=e=>{e.preventDefault();create(choice.value);};
    field.onkeydown=e=>{
      if(e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.repeat&&!e.isComposing&&e.keyCode!==229){
        e.preventDefault();create(choice.value);
      }
    };
    add.onclick=()=>open(pop.hidden);
    document.addEventListener('pointerdown',e=>{if(!compose.contains(e.target))open(false);},true);
    compose.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!pop.hidden){open(false);e.stopPropagation();add.focus();}
    });
    hint();
    function projectChanged(draft){
      field.value=typeof draft?.text==='string'?draft.text.slice(0,field.maxLength):'';
      choice.value=types.some(([type])=>type===draft?.type)?draft.type:'text';
      references=Array.isArray(draft?.references)
        ?draft.references.filter(ref=>typeof ref?.id==='string'&&typeof ref.token==='string'&&ref.token.startsWith('@'))
        :[];
      open(false);hint();refresh();
    }
    new ResizeObserver(()=>{host.resize();hint();}).observe(stage);
    return {projectChanged,refresh,reference,focusInput,
      toggle:()=>toggle.click(),menuOpen:()=>!pop.hidden,
      closeMenu:()=>{const visible=!pop.hidden;open(false);return visible;}
    };
  }
  return {mount};
})();

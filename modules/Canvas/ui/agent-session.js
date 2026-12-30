'use strict';
window.StudioAgent=(()=>{
  let live=null;
  const names={text:'文字答复',script:'剧本分镜',image:'图片',audio:'音频',video:'视频'};
  const recipes={text:['text'],script:['script'],image:['image'],video:['video'],audio:['audio'],image_video:['image','video'],script_image_video:['script','image','video']};
  const states={preview:'待确认',queued:'排队中',starting:'正在提交',submitted:'生成中',done:'已完成',failed:'失败',interrupted:'已中断'};
  const safe=v=>String(v??'').replace(/[<>&"'\x60]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;','`':'&#96;'}[c]));
  const btn=(id,title,cls='')=>'<button type="button" data-ag="'+id+'" class="'+cls+'">'+safe(title)+'</button>';
  const opt=(v,label,sel)=>'<option value="'+safe(v)+'"'+(v===sel?' selected':'')+'>'+safe(label)+'</option>';
  const eligible=n=>(['text','script'].includes(n.type)&&Boolean(n.text||n.rows?.length))||(['image','audio','video'].includes(n.type)&&Boolean(n.assetId));
  const cache=new Map();
  function service(s,area,action,payload={}){
    return s.ctx.api('/api/'+area+'/'+action,'POST',area==='agent'?{projectId:s.ctx.projectId,chatId:s.chat,...payload}:payload);
  }
  function alertIn(s,msg){
    s.notice.textContent=msg;s.notice.hidden=!msg;
  }
  function data(s){return (s.ctx.getNodes?.()||s.ctx.nodes||[]);}
  function prefs(s){
    return {selectedChat:s.chat,mode:s.mode,recipe:s.recipe,models:s.models,density:s.q('.ag-density').value,
      drafts:{...s.drafts,[s.chat]:s.q('.ag-input').value},history:s.q('.ag-history-check').checked};
  }
  async function save(s){if(s.chat)await s.ctx.saveState?.(prefs(s));}
  function inputPrefs(s){clearTimeout(s.saveTimer);s.saveTimer=setTimeout(()=>save(s).catch(e=>alertIn(s,e.message)),400);}
  function openOfficial(s,uuid){s.ctx.official?.(uuid&&/^[\w-]{16,100}$/.test(uuid)?'https://www.liblib.tv/canvas?projectId='+encodeURIComponent(uuid):'open');}
  async function execute(s,f){
    if(s.working)return;
    s.working=true;s.el.classList.add('ag-working');alertIn(s,'');
    try{await f();}catch(e){alertIn(s,e.message||'请求未完成。');}
    finally{s.working=false;s.el.classList.remove('ag-working');}
  }
  function getRefs(s){return [...s.el.querySelectorAll('.ag-ref:checked')].map(b=>b.value);}
  function showRefs(s){
    const options=data(s).filter(eligible);
    s.q('.ag-ref-list').innerHTML=options.map(n=>'<label><input type="checkbox" class="ag-ref" value="'+safe(n.id)+'"'+(s.refs.has(n.id)?' checked':'')+'><span>'+safe(n.title||names[n.type])+'</span><small>'+safe(names[n.type])+'</small></label>').join('')||'<p>有正文或媒体的画布节点会出现在这里。</p>';
    s.q('.ag-ref-list').onchange=()=>{s.refs=new Set(getRefs(s));s.q('.ag-ref-summary').textContent='引用节点 · '+s.refs.size;};
    s.q('.ag-ref-summary').textContent='引用节点 · '+options.filter(n=>s.refs.has(n.id)).length;
  }
  async function modelFields(s){
    const recipe=s.recipe, box=s.q('.ag-models');
    if(s.mode!=='cloud'){box.replaceChildren();return;}
    const task=++s.modelEpoch;
    box.textContent='正在读取 LibTV 模型目录…';
    try{
      const fields=await Promise.all(recipes[recipe].map(async k=>{
        let pending=cache.get(k);if(!pending){pending=service(s,'cloud','models',{type:k}).then(r=>r.models||[]).catch(e=>{cache.delete(k);throw e;});cache.set(k,pending);}
        const items=await pending, prior=s.models[k], chosen=items.find(m=>m.name===prior)?.name||items[0]?.name||'';
        return {k,chosen,html:'<label>'+safe(names[k])+'模型<select data-model="'+k+'">'+(items.map(v=>opt(v.name,v.name,chosen)).join('')||'<option value="">没有可用模型</option>')+'</select></label>'};
      }));
      if(task!==s.modelEpoch||s.mode!=='cloud')return;
      for(const f of fields)s.models[f.k]=f.chosen;
      box.innerHTML=fields.map(f=>f.html).join('');
      box.onchange=e=>{if(e.target.dataset.model){s.models[e.target.dataset.model]=e.target.value;inputPrefs(s);}};
    }catch(e){if(task===s.modelEpoch){box.textContent=e.message;box.append(' ');const b=document.createElement('button');b.textContent='重试';b.onclick=()=>modelFields(s);box.append(b);}}
  }
  function mode(s,which){
    s.mode=which;s.q('.ag-tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===which)));
    s.q('.ag-local-options').hidden=which!=='local';s.q('.ag-cloud-options').hidden=which!=='cloud';
    s.q('.ag-input').placeholder=which==='local'?'贴入剧本，或勾选一个剧本节点。可用场次标题、动作和对白分行。':'描述创作意图，或接着上次的回复提出修改。';
    s.q('.ag-send').textContent=which==='local'?'生成本地分镜草案':'预览云端任务';
    s.q('.ag-models').hidden=which!=='cloud';modelFields(s);inputPrefs(s);
  }
  function scrollEnd(s){const log=s.q('.ag-log');log.scrollTop=log.scrollHeight;}
  function resultBodies(t){
    return Object.values(t.results||{}).filter(r=>r.text).map(r=>'<p class="ag-reply">'+safe(r.text)+'</p>').join('');
  }
  function display(s,turns,force=false){
    const fingerprint=JSON.stringify(turns);
    if(!force&&fingerprint===s.fingerprint)return;
    const log=s.q('.ag-log'),wasEnd=log.scrollTop+log.clientHeight>=log.scrollHeight-40;
    s.turns=turns;s.fingerprint=fingerprint;
    log.innerHTML=turns.map(t=>{
      const refs=t.refNames?.length?'<small>引用　'+safe(t.refNames.join('、'))+'</small>':'';
      let content='',actions='';
      if(t.plan){
        content='<strong>'+t.plan.sceneCount+' 场 · '+t.plan.shots.length+' 镜 · 约 '+t.plan.seconds+' 秒</strong><p>'+safe(t.plan.shots.slice(0,2).map(v=>'镜 '+v.number+'　'+v.framing+'　'+v.body).join('\n').slice(0,170))+'</p>';
        actions=btn('edit','查看或编辑分镜')+btn('pull','放入画布');
      }else{
        if(t.summary){
          content='<ol>'+t.summary.map(v=>'<li>'+safe(v.action==='generate'?v.title+' · '+v.model:v.action==='upload'?'上传 '+v.file:'引用正文 · '+v.title)+'</li>').join('')+'</ol>';
          if(t.contextUsed)content+='<small>包含本会话近期已完成的对话</small>';
        }
        content+=resultBodies(t);
        if(t.state==='preview')actions+=btn('run','确认提交 · 可能扣除积分','ag-primary');
        if(Object.keys(t.results||{}).length)actions+=btn('pull','取回结果为节点');
        if(t.projectUuid)actions+=btn('official','打开对应云画布');
        if(t.state==='preview')content+='<small>CLI 未提供此任务的实时点数报价，费用以 LibTV 账户结算为准。</small>';
        else content+='<small>'+safe(t.message||states[t.state])+'</small>';
      }
      return '<article data-turn="'+safe(t.id)+'"><div class="ag-user"><header>你</header><p>'+safe(t.messageText)+'</p>'+refs+'</div><div class="ag-answer"><header>'+safe(t.plan?'本地规则拆镜':'LibTV 模型编排')+'<span>'+safe(states[t.state]||t.state)+'</span></header>'+content+'<div class="ag-actions">'+actions+'</div></div></article>';
    }).join('')||'<div class="ag-empty"><strong>开始这段创作对话</strong><p>选择本地拆镜或 LibTV 云端生成，输入需求后查看方案。</p></div>';
    s.q('.ag-reuse').disabled=!turns.some(t=>t.plan);
    if(s.q('.ag-reuse').disabled)s.q('.ag-reuse').checked=false;
    if(wasEnd||force)scrollEnd(s);
  }
  async function sync(s,action='open',id){
    const r=await service(s,'agent',action,id?{chatId:id}:{});
    if(live!==s)return;
    if(r.chats){
      s.chat=r.chatId;
      s.q('.ag-chats').innerHTML=r.chats.map(x=>opt(x.id,x.name,s.chat)).join('');
      s.q('.ag-input').value=s.drafts[s.chat]||'';
    }
    display(s,r.turns,action!=='poll');
  }
  function addResults(s,t){
    const existing=data(s),source=(t.refIds||[]).filter(k=>existing.some(n=>n.id===k));
    const startX=existing.length?Math.max(...existing.map(n=>Number(n.x)||0))+315:0;
    const y=existing.length?Math.min(...existing.map(n=>Number(n.y)||0)):0;
    const previous=new Map(existing.filter(n=>n.agentOrigin?.turnId===t.id).map(n=>[n.agentOrigin.key,n]));
    const added=[];
    function node(kind,key,patch,from){
      if(previous.has(key))return previous.get(key);
      const made=s.ctx.addNode(kind,{...patch,agentOrigin:{turnId:t.id,key}},from);
      if(!made)throw Error('工程已切换。');
      previous.set(key,made);added.push(made);return made;
    }
    if(t.plan){
      const batch=[],edges=[];
      function put(kind,key,patch,parent){
        if(previous.has(key))return previous.get(key).id;
        const id='draft-'+key;
        batch.push({id,type:kind,...patch,agentOrigin:{turnId:t.id,key}});
        if(parent)edges.push({id:'link-'+key,from:parent,to:id});return id;
      }
      const root=put('script','plan',{title:'分镜草案 · '+t.plan.shots.length+' 镜',
        rows:t.plan.shots.map(v=>({title:'镜 '+v.number,duration:v.seconds,scene:v.scene,shotSize:v.framing,camera:v.camera,visual:v.body})),
        text:t.plan.shots.map(v=>'镜 '+v.number+' · '+v.scene+' · '+v.seconds+' 秒\n'+v.body).join('\n\n'),x:0,y:0});
      for(const shot of t.plan.shots){
        const prompt=[shot.scene,shot.framing,shot.body].join('\n'),y=(shot.number-1)*220;
        const image=put('image','key-'+shot.number,{title:'镜 '+shot.number+' · '+shot.framing,prompt,x:315,y},root);
        put('video','motion-'+shot.number,{title:'镜 '+shot.number+' · '+shot.seconds+' 秒',prompt:[prompt,shot.camera,'预计时长 '+shot.seconds+' 秒'].join('\n'),x:630,y},image);
      }
      if(batch.length){
        if(s.ctx.addGraph&&!previous.size){
          const graph={nodes:batch,edges,groups:[],sourceIds:source};
          if(!s.ctx.addGraph(graph))throw Error('未能将分镜放入画布。');
        }else{
          const ids=new Map();
          for(const item of batch){
            const parents=edges.filter(e=>e.to===item.id).map(e=>ids.get(e.from)||e.from);
            const made=s.ctx.addNode(item.type,{...item,x:item.x+startX,y:item.y+y},parents.length?parents:source);
            if(!made)throw Error('工程已切换。');ids.set(item.id,made.id);
          }
        }
      }
      alertIn(s,batch.length?'已添加 '+batch.length+' 个分镜与生成节点。':'这些分镜已在当前画布中。');return;
    }else{
      let parents=source;
      for(const [i,step] of (t.stages||[]).entries()){
        const r=t.results?.[step.id];if(!r)continue;
        const media=r.assets?.length?r.assets:[null],ids=[];
        media.forEach((a,j)=>{
          const patch={title:step.title+(media.length>1?' · '+(j+1):''),x:startX+i*315,y:y+j*220,
            cloud:{jobId:t.jobId,projectUuid:t.projectUuid,sourceId:step.id,name:r.nodeKey||r.cloudName}};
          if(a){patch.asset=a;patch.assetId=a.id;}if(r.text)patch.text=r.text;if(r.rows)patch.rows=r.rows;
          ids.push(node(step.type,step.id+'-'+j,patch,parents).id);
        });if(ids.length)parents=ids;
      }
    }
    alertIn(s,added.length?'已添加 '+added.length+' 个节点。':'这些结果已在当前画布中。');
  }
  async function edit(s,t){
    const dialog=document.createElement('dialog');dialog.className='ag-shell ag-editor';dialog.setAttribute('aria-label','编辑分镜草案');
    dialog.innerHTML='<div class="ag-bar"><h2>编辑分镜草案</h2>'+btn('cancel','关闭')+'</div><div class="ag-edit-list"></div><div class="ag-editor-foot"><span role="status"></span>'+btn('save','保存分镜','ag-primary')+'</div>';
    const list=dialog.querySelector('.ag-edit-list');
    list.innerHTML=t.plan.shots.map(shot=>'<section><b>镜 '+shot.number+'　'+safe(shot.scene)+'</b><div><label>景别<input data-key="framing" maxlength="80" value="'+safe(shot.framing)+'"></label><label>秒数<input data-key="seconds" type="number" min="1" max="240" value="'+shot.seconds+'"></label></div><label>镜头内容<textarea data-key="body">'+safe(shot.body)+'</textarea></label><label>调度与运镜<input data-key="camera" value="'+safe(shot.camera)+'"></label></section>').join('');
    document.body.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.querySelector('[data-ag=cancel]').onclick=()=>dialog.close();
    dialog.querySelector('[data-ag=save]').onclick=async e=>{
      const shots=[...list.children].map(row=>Object.fromEntries([...row.querySelectorAll('[data-key]')].map(f=>[f.dataset.key,f.dataset.key==='seconds'?Number(f.value):f.value])));
      e.target.disabled=true;try{await service(s,'agent','edit',{turnId:t.id,shots});await sync(s,'poll');dialog.close();}
      catch(ex){dialog.querySelector('[role=status]').textContent=ex.message;e.target.disabled=false;}
    };
  }
  function markup(){
    return '<header class="ag-bar"><div><h2>创作对话</h2><small class="ag-project"></small></div>'+btn('close','关闭')+'</header>'+
      '<div class="ag-body"><main><div class="ag-sessions"><select aria-label="切换对话" class="ag-chats"></select>'+btn('new','新对话')+'</div><div class="ag-log" role="log"></div></main>'+
      '<aside><div class="ag-tabs"><button data-mode="local">本地拆镜</button><button data-mode="cloud">LibTV 云端</button></div>'+
      '<div class="ag-local-options"><label>拆镜密度<select class="ag-density">'+opt('standard','标准 · 两个节拍一镜','standard')+opt('detail','细拆 · 每个节拍一镜')+opt('compact','精简 · 最多四个节拍一镜')+'</select></label><label class="ag-inline"><input class="ag-reuse" type="checkbox">沿用上次拆镜原稿</label></div>'+
      '<div class="ag-cloud-options" hidden><label>任务类型<select class="ag-recipe">'+Object.entries({...names,image_video:'关键帧 → 视频',script_image_video:'分镜 → 关键帧 → 视频'}).map(([k,v])=>opt(k,v,'text')).join('')+'</select></label><div class="ag-models"></div><label class="ag-inline"><input type="checkbox" checked class="ag-history-check">引用近期对话</label><details class="ag-account"><summary>LibTV 账户</summary><div class="ag-actions">'+btn('login','连接账户')+btn('status','检查连接')+btn('web','官方创作页')+'</div></details></div>'+
      '<details class="ag-refs"><summary class="ag-ref-summary"></summary><div class="ag-ref-list"></div></details>'+
      '<label class="ag-input-label">创作内容<textarea class="ag-input" maxlength="30000"></textarea></label><button class="ag-send ag-primary" data-ag="send"></button><p class="ag-notice" role="status" hidden></p></aside></div>';
  }
  async function open(ctx){
    if(live){if(live.ctx.projectId===ctx.projectId&&live.el.open)return;live.el.close();}
    await ctx.flush?.();
    const el=document.createElement('dialog');el.className='ag-shell';el.setAttribute('aria-label','创作对话');el.innerHTML=markup();
    const p=ctx.getState?.()||ctx.state||{}, s={el,ctx,q:q=>el.querySelector(q),chat:'',drafts:{...p.drafts},refs:new Set(ctx.selectedIds||[]),
      mode:p.mode==='cloud'?'cloud':'local',recipe:recipes[p.recipe]?p.recipe:'text',models:{...p.models},turns:[],fingerprint:'',modelEpoch:0,working:false};
    s.notice=s.q('.ag-notice');s.q('.ag-project').textContent=ctx.projectName||'';s.q('.ag-density').value=p.density||'standard';
    s.q('.ag-recipe').value=s.recipe;s.q('.ag-history-check').checked=p.history!==false;
    document.body.append(el);live=s;el.showModal();
    el.addEventListener('close',()=>{clearInterval(s.timer);clearTimeout(s.saveTimer);save(s).catch(()=>{});if(live===s)live=null;el.remove();},{once:true});
    el.addEventListener('cancel',e=>{if(s.working)e.preventDefault();});
    try{await sync(s,'open',p.selectedChat);}catch(e){try{await sync(s);}catch(ex){alertIn(s,ex.message);}}
    if(live!==s)return;
    showRefs(s);mode(s,s.mode);
    s.q('.ag-input').oninput=()=>inputPrefs(s);
    s.q('.ag-density').onchange=()=>inputPrefs(s);s.q('.ag-history-check').onchange=()=>inputPrefs(s);
    s.q('.ag-recipe').onchange=e=>{s.recipe=e.target.value;modelFields(s);inputPrefs(s);};
    s.q('.ag-chats').onchange=e=>execute(s,async()=>{s.drafts[s.chat]=s.q('.ag-input').value;await sync(s,'open',e.target.value);inputPrefs(s);});
    el.onclick=e=>{
      const m=e.target.closest('[data-mode]');if(m){mode(s,m.dataset.mode);return;}
      const b=e.target.closest('[data-ag]');if(!b)return;
      execute(s,async()=>{
        const action=b.dataset.ag,t=s.turns.find(v=>v.id===b.closest('[data-turn]')?.dataset.turn);
        if(action==='close'){await save(s);el.close();return;}
        if(action==='new'){s.drafts[s.chat]=s.q('.ag-input').value;await sync(s,'new');inputPrefs(s);return;}
        if(action==='login'||action==='status'){const r=await service(s,'cloud',action);alertIn(s,r.message);return;}
        if(action==='web'||action==='official'){await save(s);el.close();setTimeout(()=>openOfficial(s,t?.projectUuid),0);return;}
        if(action==='edit'){await edit(s,t);return;}
        if(action==='pull'){addResults(s,t);await ctx.flush?.();return;}
        if(action==='run'){await service(s,'agent','run',{turnId:t.id,confirmed:true});await sync(s,'poll');return;}
        if(action==='send'){
          const message=s.q('.ag-input').value.trim(),refs=getRefs(s),reuse=s.q('.ag-reuse').checked;
          if(!message&&!(s.mode==='local'&&(refs.length||reuse)))throw Error('请输入创作需求或剧本。');
          if(s.mode==='local'&&refs.some(id=>!['text','script'].includes(data(s).find(n=>n.id===id)?.type)))throw Error('本地拆镜可引用文字或剧本。图片、视频与音频可在云端任务中引用。');
          await ctx.flush?.();
          await service(s,'agent',s.mode==='local'?'local':'preview',{message:message||(reuse?'沿用原稿拆镜':'拆解引用的剧本'),refs,recipe:s.recipe,models:s.models,density:s.q('.ag-density').value,reuseSource:reuse,useHistory:s.q('.ag-history-check').checked});
          s.q('.ag-input').value='';s.drafts[s.chat]='';await sync(s,'open',s.chat);await save(s);
        }
      });
    };
    s.timer=setInterval(()=>{if(!s.working&&!document.hidden&&s.turns.some(t=>['queued','starting','submitted'].includes(t.state)))sync(s,'poll').catch(e=>alertIn(s,e.message));},2000);
  }
  return {open,isBusy:()=>Boolean(live?.working),flush:async()=>{if(live){clearTimeout(live.saveTimer);await save(live);}}};
})();

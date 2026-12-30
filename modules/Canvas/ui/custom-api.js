'use strict';
window.CanvasCustomAPI = (() => {
  const labels = {text:'文字',script:'剧本',image:'图片',video:'视频',audio:'音频'};
  const endpoints = {text:'chat/completions',script:'chat/completions',image:'images/generations',video:'videos',audio:'audio/speech'};
  const paths = {text:'choices.0.message.content',script:'choices.0.message.content',image:'data.0.b64_json, data.0.url',video:'data.0.url, video_url',audio:'audio_url, data.audio'};
  const last = new Map();
  const esc = value => String(value ?? '').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
  const button = (action,title,accent=false)=>'<button type="button" data-custom="'+action+'"'+(accent?' class="accent"':'')+'>'+title+'</button>';
  const field = (name,body)=>'<label class="ct-field"><span>'+name+'</span>'+body+'</label>';
  const hint = text=>'<small style="color:var(--mute);line-height:1.6;overflow-wrap:anywhere">'+text+'</small>';
  const actions = content=>'<div class="ct-dialog-actions">'+content+'</div>';
  const notice = '<div role="status" aria-live="polite" class="ct-status" style="font-size:13px"></div>';
  const options = (items,current)=>items.map(([id,name])=>'<option value="'+esc(id)+'"'+(id===current?' selected':'')+'>'+esc(name)+'</option>').join('');

  async function api(action,data) {
    const response=await fetch('/api/custom-api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});
    const value=await response.json().catch(()=>null);
    if(!response.ok || !value || value.error)throw Error(value?.error||'本地服务未返回结果。请核实任务记录，避免重复提交。');
    return value;
  }

  function insert(c,answer) {
    const n=c.node;
    const patch=answer.asset?{assetId:answer.asset.id,asset:answer.asset}:{text:answer.text};
    const existing=answer.asset?n.assetId:String(n.text||'').trim();
    if(existing||n.cloud||n.remoteOrigin){
      c.addNode(n.type,{...patch,title:(n.title||labels[n.type])+' · 生成结果'},[n.id]);
      return '已保留原节点，并连接到新结果。';
    }
    c.updateNode(n.id,patch,true);
    return '结果已放入当前节点。';
  }

  async function open(c) {
    const n=c.node,kind=n.type;
    const connected=c.edges.filter(e=>e.to===n.id).map(e=>c.nodes.find(o=>o.id===e.from)).filter(Boolean);
    const upstream=connected.filter(o=>o.type==='text'||o.type==='script').map(o=>o.text||o.prompt).filter(Boolean).join('\n\n');
    const descriptions=Object.values(n.cameraPrompt||{}).filter(v=>typeof v==='string'&&v.trim());
    let prompt=[String(n.prompt||'').trim()||n.text||upstream,descriptions.join('、')].filter(Boolean).join('\n');
    const refs=new Map();
    for(const item of [n,...connected,...(Array.isArray(n.generatorReferences)?n.generatorReferences:[])]){
      const asset=item.asset||c.getAsset?.(item.assetId);
      if(item.assetId&&(item.type==='image'||asset?.type?.startsWith('image/')))refs.set(item.assetId,asset?.name||item.name||item.title||'图片');
    }
    const dialog=document.createElement('dialog');
    dialog.className='ct-dialog';
    dialog.style.cssText='width:min(550px,92vw);max-height:88vh;min-width:min(320px,90vw)';
    dialog.setAttribute('aria-label',labels[kind]+' · 自定义 API');
    let active='',models=[],ticket='',result='',busy=false,running=false,stopped=false;
    const find=q=>dialog.querySelector(q);
    const update=(text,error=false)=>{
      const status=find('[role=status]');
      if(!status)return;
      status.textContent=text;
      status.classList.toggle('ct-error',error);
      if(error)status.scrollIntoView({block:'nearest'});
    };
    const show=content=>{
      dialog.innerHTML='<h2>'+labels[kind]+' · 自定义 API</h2><div class="ct-stack">'+content+'</div>';
      dialog.scrollTop=0;
    };
    const chosen=()=>models.find(m=>m.id===active);
    const bind=(key,fn)=>{
      const el=find('[data-custom="'+key+'"]');
      if(!el)return;
      el.onclick=async()=>{
        if(busy&&key!=='stop')return;
        busy=true;
        el.disabled=true;
        try{await fn();}
        catch(error){update(error.message,true);}
        finally{busy=false;el.disabled=false;}
      };
    };
    const dismiss=()=>{
      if(ticket)api('cancel',{ticket}).catch(()=>{});
      stopped=true;
      dialog.close();
    };
    dialog.addEventListener('cancel',e=>{e.preventDefault();if(!running)dismiss();});
    const closed=new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve(result);},{once:true}));
    document.body.append(dialog);
    show(notice+actions(button('close','关闭')));
    bind('close',dismiss);
    dialog.showModal();
    update('正在读取本机配置…');

    async function load(id) {
      models=(await api('list',{kind})).items;
      if(stopped)return;
      active=models.find(m=>m.id===id)?.id||models[0]?.id||'';
      if(active)main();else edit({});
    }
    function main() {
      const m=chosen();
      const count=m.template?.includes('"$images"')?8:(m.template?.includes('"$image"')?1:0);
      show(field('本机模型','<select name="model">'+options(models.map(x=>[x.id,x.name+' · '+x.modelId]),active)+'</select>')+
        hint(esc(m.url))+
        '<div class="ct-links">'+button('new','＋ 添加模型')+button('edit','编辑接口')+button('delete','移除')+'</div>'+
        field(kind==='audio'?'本次输入':'本次提示词','<textarea name="prompt" rows="5" placeholder="输入要发送的内容">'+esc(prompt)+'</textarea>')+
        (upstream&&!prompt.includes(upstream)?'<div class="ct-links">'+button('upstream','附上相连的文字与剧本')+'</div>':'')+
        (count?hint('本次仅发送勾选的参考图，最多 '+count+' 张，合计 32 MiB。')+
          ([...refs].map(([id,name])=>'<label><input type="checkbox" name="image" value="'+esc(id)+'"> '+esc(name)+'</label>').join('')||
           hint('请先在生成器添加参考图，或连接图片节点。')):hint('只发送上方文字和请求模板中的参数。不会上传工程或其他素材。'))+
        notice+actions(button('close','关闭')+button('preview','查看本次请求',true)));
      const readPrompt=()=>prompt=find('[name=prompt]').value;
      find('[name=model]').onchange=e=>{if(busy)return;readPrompt();active=e.target.value;last.set(kind,active);main();};
      bind('upstream',()=>{const input=find('[name=prompt]');if(!input.value.includes(upstream))input.value=[input.value,upstream].filter(Boolean).join('\n\n');});
      bind('close',dismiss);
      bind('new',()=>{readPrompt();edit({});});
      bind('edit',()=>{readPrompt();edit(m);});
      bind('delete',()=>{
        readPrompt();
        show('<p>移除本机配置「'+esc(m.name)+'」及其密钥？已生成的内容会保留。</p>'+notice+
          actions(button('back','返回')+button('remove','确认移除')));
        bind('back',main);
        bind('remove',async()=>{await api('delete',{kind,id:m.id});await load();});
      });
      bind('preview',async()=>{
        readPrompt();
        const images=[...dialog.querySelectorAll('[name=image]:checked')].map(input=>input.value);
        if(images.length>count)throw Error('该模板最多接受 '+count+' 张图片。');
        const preview=await api('preview',{kind,id:m.id,prompt,images});
        if(stopped)return;
        ticket=preview.ticket;
        last.set(kind,m.id);
        review(preview);
      });
    }
    function edit(m) {
      const input=(key,label,placeholder='',type='text')=>field(label,'<input type="'+type+'" name="'+key+'" autocomplete="off" spellcheck="false" value="'+esc(m[key])+'" placeholder="'+esc(placeholder)+'">');
      const select=(key,label,items)=>field(label,'<select name="'+key+'">'+options(items,m[key])+'</select>');
      const isVideo=kind==='video';
      show('<div class="ct-two">'+input('name','显示名称','可选')+input('modelId','模型 ID','服务商提供的 model')+'</div>'+
        select('protocol','提交协议',[['openai',isVideo?'OpenAI 兼容 · 视频表单':'OpenAI 兼容 · '+(kind==='audio'?'语音合成':labels[kind])],['json','自定义 POST · JSON']])+
        input('url','接口地址','https://…/v1/'+endpoints[kind])+
        hint('兼容模式可填服务根地址或 /v1，自动补全路径。自定义 POST 请填完整地址。支持 HTTPS 和 http://127.0.0.1:端口。')+
        '<div class="ct-two">'+select('auth','密钥方式',[['bearer','Bearer'],['x-api-key','x-api-key'],['api-key','api-key'],['raw','Authorization 原值']])+
        input('key','API Key',m.hasKey?'已保存，留空沿用':'本机服务可留空','password')+'</div>'+
        (m.hasKey?'<label><input type="checkbox" name="clearKey"> 清除已保存的密钥</label>':'')+
        (kind==='audio'?input('voice','音色 ID','alloy'):'')+
        '<details class="ct-box"'+(m.protocol==='json'?' open':'')+'><summary>请求模板与结果路径</summary><div class="ct-stack">'+
        field('JSON 请求模板（可选）','<textarea name="template" rows="4" spellcheck="false" placeholder=\'{"model":"$model","prompt":"$prompt"}\'>'+esc(m.template)+'</textarea>')+
        hint('留空使用协议默认值。模板完整替换请求体，支持 "$model"、"$prompt"、"$voice" 和参考图 "$image" 或 "$images"（Data URL）。')+
        input('result','结果路径（留空自动识别）',paths[kind])+hint('可用逗号分隔备选路径。支持直接返回二进制、媒体链接或 Base64。')+
        input('poll','任务查询地址 · GET','/v1/tasks/{id}')+
        '<div class="ct-two">'+input('taskId','任务 ID 路径','id, task_id, data.id')+input('state','任务状态路径','status, data.status')+'</div>'+
        input('download','任务完成后下载 · GET（可选）','/v1/tasks/{id}/content')+
        hint('查询和下载用同一服务的地址，以 {id} 代表任务 ID。'+(isVideo?'兼容视频默认查询 /v1/videos/{id} 并读取 /content。':''))+
        '</div></details>'+hint('配置和密钥仅保存在当前用户的本机数据目录，工程导出不包含配置。请勿在提示词或模板中填写密钥。')+
        notice+actions(button('back',models.length?'返回':'关闭')+button('save','仅保存配置',true)));
      find('[name=protocol]').onchange=e=>{if(e.target.value==='json')find('details').open=true;};
      bind('back',models.length?main:dismiss);
      bind('save',async()=>{
        const data={kind,id:m.id};
        dialog.querySelectorAll('[name]').forEach(el=>data[el.name]=el.type==='checkbox'?el.checked:el.value);
        const saved=await api('save',data);
        last.set(kind,saved.id);
        await load(saved.id);
        update('已保存到本机，尚未向接口发送请求。');
      });
    }

    function review(preview) {
      show('<strong>核对本次请求</strong><div style="overflow-wrap:anywhere;font-size:13px">'+esc(preview.modelId)+'<br>'+esc(preview.url)+'</div>'+
        '<div style="max-height:23vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:10px;border:1px solid var(--line);border-radius:8px">'+esc(prompt)+'</div>'+
        (preview.images.length?hint('发送图片 · '+preview.images.map(esc).join('、')):'')+
        '<p style="margin:0">确认后提交一次，服务方可能收费或扣除积分。'+
        (['text','script'].includes(kind)?'':'工作台会获取任务结果，并下载返回的媒体。跨站下载不附带密钥。')+'请确认你信任该接口。</p>'+
        notice+actions(button('back','返回')+button('run','确认并运行一次',true)));
      bind('back',()=>{api('cancel',{ticket}).catch(()=>{});ticket='';main();});
      bind('run',async()=>{
        running=true;
        show(hint('正在等待模型结果。工作台不会自动重新提交。停止等待无法取消服务方已接受的任务。')+
          notice+actions(button('stop','停止等待')));
        bind('stop',dismiss);
        try{
          const response=await api('run',{ticket});
          if(stopped)return;
          ticket='';
          result=insert(c,response);
          dialog.close();
        }catch(error){
          if(stopped)return;
          ticket='';
          show(notice+hint('已提交的请求不会自动重试。请先核对服务方的任务记录。')+actions(button('close','关闭')+button('back','返回配置')));
          update(error.message,true);
          bind('close',dismiss);
          bind('back',main);
        }finally{running=false;}
      });
    }
    try{await load(last.get(kind));}catch(error){update(error.message,true);}
    return closed;
  }
  return {open};
})();


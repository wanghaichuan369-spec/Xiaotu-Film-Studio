'use strict';
(() => {
 if(window!==window.top)return;
 const $=id=>document.getElementById(id);
 const attached=!!$('studioAgentButton');
 const control=()=>window.studioCanvasControl;
 const clients={codex:'Codex',antigravity:'Antigravity',claude:'Claude',workbuddy:'WorkBuddy',deepseek:'DeepSeek Harness',custom:'其他 MCP 客户端'};
 const names={create:'新建节点',update:'修改节点',connect:'连接节点',disconnect:'断开连线',delete:'删除节点',fit:'适应画布',undo:'撤销',redo:'重做'};
 let active=null,generation=0,ask=null,serial=0;
 const popup=document.createElement('dialog');
 popup.id='sac-panel';popup.setAttribute('aria-label','Agent 连接');
 popup.innerHTML='<header><b>连接 Agent</b><button id="sac-close" aria-label="关闭">×</button></header>'+
 '<p>仅控制当前打开的画布。节点文字和提示词会提供给所选客户端，客户端可能将其发送给自己的模型。请勿在节点里放密钥。</p>'+
 '<label>客户端<select id="sac-client"></select></label>'+
 '<label>权限<select id="sac-mode"><option value="read">仅读取</option><option value="review" selected>编辑前逐次确认</option><option value="edit">允许直接编辑，删除和断线仍需确认</option></select></label>'+
 '<p>不提供生成、上传、读取本地文件或执行脚本的权限。授权 30 分钟后到期，切换工程或退出会断开。</p>'+
 '<details><summary>首次连接 · 查看本机 MCP 配置</summary><p id="sac-guide"></p><textarea id="sac-config" readonly aria-label="MCP 配置" rows="6"></textarea><button id="sac-copy">复制配置</button></details>'+
 '<section id="sac-diagnostics"><div class="sac-check-head"><button id="sac-check" type="button">连接自检</button><small>仅检查本机适配器，不调用模型。</small></div>'+
 '<div id="sac-check-output" hidden role="status" aria-live="polite"></div></section>'+
 '<details id="sac-computer"><summary>DeepSeek 电脑操作</summary>'+
 '<p>独立于画布授权。以下配置供 Codex 调用 DeepSeek 官方电脑操作工具，工作台不会启动或控制其他应用。</p>'+
 '<p id="sac-dsh-status" role="status"></p>'+
 '<div id="sac-dsh-setup" hidden><p>把以下内容加入 Codex 的 config.toml，已有同名配置时请更新原条目。保存后重启 Codex。</p>'+
 '<textarea id="sac-dsh-config" rows="5" readonly spellcheck="false" aria-label="电脑操作 MCP 配置"></textarea>'+
 '<button type="button" id="sac-dsh-copy">复制电脑操作配置</button></div>'+
 '<p id="sac-dsh-permission"></p>'+
 '<p>操作时仅允许可信应用。目标窗口内容可能发送给客户端模型，涉及隐私时请拒绝。复制配置不会授予电脑权限。</p></details>'+
 '<p id="sac-state" role="status">未连接</p><footer><button id="sac-stop" hidden>断开连接</button><button id="sac-enable">授权当前画布</button></footer>';
 document.body.append(popup);
 const chooser=$('sac-client'),mode=$('sac-mode'),status=$('sac-state');
 for(const [v,n] of Object.entries(clients))chooser.add(new Option(n,v));
 function label(){
    const b=$('studioAgentButton');if(!b)return;
    b.dataset.connected=active?'yes':'no';
    const text=active?'● Agent':'Agent';
    if(b.textContent!==text)b.textContent=text;
    b.title=active?clients[active.client]+' · 点击管理画布授权':'连接 Agent';
 }
 const marker=new MutationObserver(()=>{const b=$('studioAgentButton');if(b&&b.dataset.connected!==(active?'yes':'no'))label()});
 if(!attached)marker.observe($('root')||document.body,{childList:true,subtree:true});
 label();
 async function post(op,body={}){
    const r=await fetch('/api/canvas-agent/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
    const data=await r.json();if(!r.ok||data.error)throw Error(data.error||'本地连接不可用。');
    return data;
 }
 async function config(){
    const client=chooser.value,n=++serial;
    resetChecks();$('sac-config').value='';$('sac-guide').textContent='';
    const data=await post('config',{client});
    if(n!==serial)return;
    const q=JSON.stringify;
    let content=q({mcpServers:{workbench_canvas:data}},null,2);
    let guide='把 workbench_canvas 合并进客户端的 mcpServers。保留已有服务，保存后重新加载 MCP。';
    if(client==='codex'){
       content='[mcp_servers.workbench_canvas]\ncommand = '+q(data.command)+'\nargs = '+q(data.args);
       guide='加入 Codex 的 config.toml。若已存在同名服务，更新该条目。';
    }else if(client==='deepseek'){
       content='- id: mcp-workbench-canvas\n  name: "@deepseek-ai/dsh-mcp-client"\n  config:\n    serverName: workbench_canvas\n    transport: stdio\n    command: '+q(data.command)+'\n    args: '+q(data.args);
       guide='在 DeepSeek Harness 桌面配置中添加此服务，或在 MCP 管理器中填写命令和参数。';
    }
    $('sac-guide').textContent=guide;$('sac-config').value=content;
 }
 function sync(){
    resetChecks();label();$('sac-stop').hidden=!active;
    $('sac-enable').hidden=!!active;
    chooser.disabled=mode.disabled=!!active;
    status.textContent=active?clients[active.client]+' 已授权，截止 '+new Date(active.expires*1000).toLocaleTimeString():'未连接';
 }
 // Read defaults once per canvas session. This never starts the authorization flow.
 let preferences=null;
 function loadDefaults(){
   if(!preferences)preferences=post('defaults').catch(()=>({})).then(saved=>{
      if(active)return;
      if(typeof saved.agentName==='string'&&saved.agentName.trim()){
         clients.custom=saved.agentName.trim().slice(0,64);
         const custom=chooser.querySelector('option[value="custom"]');
         custom.setAttribute('data-no-i18n','true');
         custom.textContent=clients.custom;
      }
      if(typeof saved.agentClient==='string'&&Object.hasOwn(clients,saved.agentClient))chooser.value=saved.agentClient;
      if(saved.agentMode==='read'||saved.agentMode==='review')mode.value=saved.agentMode;
   });
   return preferences;
 }
 async function openPanel(){
    if(popup.open)return;
    popup.showModal();
    if(!active&&!preferences){
       chooser.disabled=mode.disabled=checkButton.disabled=$('sac-enable').disabled=true;
       try{await loadDefaults();}
       finally{checkButton.disabled=$('sac-enable').disabled=false;}
    }else if(preferences)await preferences;
    if(!popup.open)return;
    sync();
    await config();
 }
 document.addEventListener('click',e=>{
    if(!e.target.closest?.('#studioAgentButton'))return;
    window.dispatchEvent(new Event('studio-agent-open'));
    openPanel().catch(e=>{sync();status.textContent=e.message});
 },true);
 const checkButton=$('sac-check'),checkOutput=$('sac-check-output');
 let checkNo=0;
 function resetChecks(){
    checkNo++;checkOutput.replaceChildren();checkOutput.hidden=true;
    checkButton.disabled=false;
 }
 function item(label,value,tone=''){
    const row=document.createElement('div'),caption=document.createElement('span'),result=document.createElement('span');
    caption.textContent=label;result.textContent=value;
    if(tone)result.dataset.state=tone;
    row.append(caption,result);checkOutput.append(row);
 }
 checkButton.onclick=async()=>{
    const client=chooser.value,ticket=++checkNo;
    checkButton.disabled=true;checkOutput.hidden=false;checkOutput.textContent='正在检查本机连接…';
    try{
        const result=await post('check',{client});
        if(ticket!==checkNo||chooser.value!==client||result.client!==client)return;
        checkOutput.replaceChildren();
        item('当前客户端',clients[client]);
        item('本机适配器',result.tools?'握手成功':'握手失败',result.tools?'ok':'warn');
        if(result.tools)item('可用画布工具',String(result.tools));
        item('客户端配置文件',result.configFile==null?'请手动检查':result.configFile?'已找到，未读取内容':'未在常用位置找到');
        item('当前画布权限',result.authorized?'已授权':'未授权',result.authorized?'ok':'');
        if(result.authorized)item('客户端请求',result.received?'本次授权已收到请求':'等待客户端调用',result.received?'ok':'');
        const tip=document.createElement('small');
        tip.textContent=result.tools?'自检不读取账号或配置内容。外部客户端是否载入配置，需在客户端中确认。':'适配器未通过检查。请确认工作台安装完整后重试。';
        checkOutput.append(tip);
    }catch{
        if(ticket===checkNo)checkOutput.textContent='自检暂不可用，请稍后重试。';
    }finally{
        if(ticket===checkNo)checkButton.disabled=false;
    }
 };
 const computer=$('sac-computer'),setup=$('sac-dsh-setup'),dshStatus=$('sac-dsh-status');
 let signing=false;
 computer.ontoggle=async()=>{
    if(!computer.open||signing)return;
    signing=true;setup.hidden=true;$('sac-dsh-config').value='';
    dshStatus.textContent='正在检查官方命令…';
    try{
        const data=await post('computer');
        $('sac-dsh-permission').textContent=data.platform==='windows'
            ?'Windows 需要已解锁的桌面。目标应用仍需单独批准。'
            :'macOS 需要为 DSH Computer Use.app 开启辅助功能和屏幕录制，并逐个批准目标应用。';
        if(!data.command||!['verified','found'].includes(data.status)){
            dshStatus.textContent=data.status==='unverified'
                ?'无法核实 DeepSeek Harness 签名。请使用官方安装包。'
                :'未在常用位置找到 DeepSeek Harness 的 dsh 命令。请先安装或更新官方桌面版。';
            return;
        }
        dshStatus.textContent=data.status==='verified'
            ?'已找到 DeepSeek Harness，应用签名验证通过。'
            :'已找到 dsh 命令。请核实安装来源和命令路径。';
        $('sac-dsh-config').value='[mcp_servers.dsh_cua]\ncommand = '+JSON.stringify(data.command)+
            '\nargs = ["--profile", "cua-mcp"]\nenv = { DSH_CUA_CONSENT = "elicit" }';
        setup.hidden=false;
    }catch{
        dshStatus.textContent='命令检测失败，请稍后重试。';
    }finally{signing=false}
 };
 async function copyConfig(field,output){
    if(!field.value)return;
    field.focus();field.select();
    try{if(!document.execCommand('copy'))await navigator.clipboard.writeText(field.value);output.textContent='本机配置已复制'}
    catch{output.textContent='已选中配置，请按 ⌘C 或 Ctrl+C 复制。'}
 }
 $('sac-copy').onclick=()=>copyConfig($('sac-config'),status);
 $('sac-dsh-copy').onclick=()=>copyConfig($('sac-dsh-config'),dshStatus);
 $('sac-close').onclick=()=>popup.close();
 chooser.onchange=()=>config().catch(e=>status.textContent=e.message);
 function approve(cmd,deadline){
    return new Promise(resolve=>{
      const panel=document.createElement('dialog');panel.id='sac-confirm';
      panel.setAttribute('aria-label','确认画布操作');
      panel.innerHTML='<b></b><pre></pre><footer><button>取消</button><button data-accept>允许一次</button></footer>';
      const {op,expectedProjectId,...detail}=cmd;
      panel.querySelector('b').textContent=clients[active.client]+' 请求'+names[op];
      panel.querySelector('pre').textContent=Object.entries(detail).map(([k,v])=>({id:'编号',from:'上游',to:'下游',title:'标题',kind:'类型',text:'内容'}[k]||k)+'  '+v).join('\n')||'操作将应用到当前画布。';
      const settle=ok=>{if(ask!==settle)return;clearTimeout(timer);ask=null;panel.close();panel.remove();resolve(ok)};
      ask=settle;
      const timer=setTimeout(()=>settle(false),Math.max(0,deadline*1000-Date.now()-700));
      panel.querySelector('button').onclick=()=>settle(false);
      panel.querySelector('[data-accept]').onclick=()=>settle(true);
      panel.oncancel=e=>{e.preventDefault();settle(false)};
      document.body.append(panel);panel.showModal();panel.querySelector('button').focus();
    })
 }
 async function stop(){
    generation++;active=null;ask?.(false);sync();
    await post('disable').catch(()=>{})
 }
 $('sac-stop').onclick=stop;
 const redact=t=>String(t||'').replace(/(?:\b(?:sk|rk|pk)-[\w-]{8,}|(?:api[_ -]?key|authorization|bearer|token|password|密钥)[\s:=：]+[^\n]+|(?:https?|blob|data|file):[^\s]*|\/(?:Users|Volumes|private|home|tmp|mnt)\/[^\s]*|[a-z]:[\\/][^\s]*)/ig,'[隐去]');
 async function listen(n){
   while(active&&n===generation){
      let req;
      try{
        req=await post('next');
        if(n!==generation||!active)return;
        if(req.closed){await stop();return}
        if(!req.key)continue;
        const c=req.command;
        const review=c.op!=='snapshot'&&(active.mode==='review'||['delete','disconnect'].includes(c.op));
        if(document.hidden||popup.open||!control())throw Error('请先回到画布并关闭设置。');
        if(c.expectedProjectId!==active.projectId)throw Error('请重新连接当前工程。');
        if(review&&!await approve(c,req.deadline))throw Error('用户取消了本次操作。');
        if(n!==generation||!active||Date.now()>=req.deadline*1000||!(await post('ready',{key:req.key})).ok)continue;
        if(n!==generation||!active)continue;
        let result=await control()(c);
        if(c.op==='snapshot'){
           const total=result.nodes.length;
           result={...result,nodes:result.nodes.slice(0,180).map(v=>({...v,title:redact(v.title),text:redact(v.text).slice(0,1600)})),links:result.links.slice(0,750),nodeCount:total,truncated:total>180||result.links.length>750};
        }
        await post('reply',{key:req.key,result});
      }catch(err){
        if(n!==generation)return;
        if(req?.key){
          await post('reply',{key:req.key,error:String(err.message||'操作未完成').slice(0,200)}).catch(()=>{});
          if(String(err.message).includes('切换')){await stop();return}
        }else{await stop();return}
      }
   }
 }
 $('sac-enable').onclick=async()=>{
    if(active)return;
    const b=$('sac-enable');b.disabled=true;
    try{
      if(!control())throw Error('请等待画布加载完毕。');
      const {projectId}=await control()({op:'snapshot'});
      active={...await post('enable',{client:chooser.value,mode:mode.value,projectId}),projectId};
      sync();popup.close();$('studioAgentButton')?.blur();listen(++generation);
    }catch(e){status.textContent=e.message}
    finally{b.disabled=false}
 };
 const revoke=()=>{if(active)stop()};
 window.addEventListener('workbench-project-changed',revoke);
 window.addEventListener('pagehide',()=>{
    if(active)navigator.sendBeacon('/api/canvas-agent/disable',new Blob(['{}'],{type:'application/json'}));
 });
})();

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, ChevronRight, Clapperboard, Image, MessageSquare, Mic, Music, Settings2, X } from 'lucide-react';
import { apiConfigManager } from './config';
import type { ApiConfig, ApiType } from './config/api.types';
import { DEFAULT_API_CONFIGS } from './config/api.constants';
import { copyModelTemplate, canCopyModelTemplate } from './config/customModelTemplates';
import { createCustomMediaProtocol } from './config/customMediaProtocol';
import { CustomModelDialog } from './components/panels/settings/CustomModelDialog';
import { openSettingsPanel } from './utils/settingsStorageModalStore';
import { flushDiskLocalStorage } from './utils/cacheDirLocalStorage';
import { checkWorkbenchEndpoint } from './utils/workbenchFetch';
import { isLoopbackApiUrl } from './utils/localApiAuth';
import { WorkbenchExtraModels } from './WorkbenchExtraModels';

const kinds = [
    ['Chat','文字与对话',MessageSquare],['Image','图片生成',Image],['Video','视频生成',Clapperboard],
    ['Music','音乐',Music],['Speech','配音与音效',Mic],['3D','3D 模型',Box],
] as const;
type Request = { kind?: ApiType; select?:(id:string)=>void };
function draft(kind:'Chat'|'Image'|'Video'){
    const template=kind==='Chat'?'gemini-3.1-pro':kind==='Image'?'gpt-image-1.5':'sora-2';
    const source=DEFAULT_API_CONFIGS.find(c=>c.id===template)!;
    const config=copyModelTemplate(source,'custom-'+crypto.randomUUID());
    config.provider='';config.modelName='';config.url='';config.key='';
    if(kind==='Chat')config.chatProtocol='chat';
    else {
        config.templateId=undefined;
        const protocol=createCustomMediaProtocol();
        config.customProtocol=kind==='Image'?{...protocol,referenceMode:'dataUrl'}:{
            ...protocol,path:'/v1/videos',base64Paths:[],referenceMode:'dataUrl',
            resultPaths:['data.*.url','data.url','data.video_url','video_url','url','output.*'],
        };
        config.resolutions=[];
        config.ratios=kind==='Image'?['1:1','16:9','9:16']:['16:9','9:16'];
    }
    return config;
}

export function WorkbenchModels({request,close,notify}:{request:Request;close:()=>void;notify:(text:string)=>void}){
    const root=useRef<HTMLDialogElement>(null);
    const [target,setTarget]=useState<ApiType|undefined>(request.kind);
    const [editing,setEditing]=useState<ApiConfig>();
    const [creating,setCreating]=useState(false);
    const [version,refresh]=useState(0);
    const extra=target==='Music'||target==='Speech'||target==='3D';
    const models=apiConfigManager.getConfigs().filter(m=>m.isCustom&&m.type===target);
    const showList=!extra&&!editing;
    useEffect(()=>{if(showList)root.current?.showModal();},[showList,version]);
    function open(kind:ApiType){
        setTarget(kind);setEditing(undefined);setCreating(false);
    }
    function add(){
        if(!target||target==='Music'||target==='Speech'||target==='3D')return;
        setCreating(true);
        setEditing(draft(target));
    }
    function save(config:ApiConfig){
        checkWorkbenchEndpoint(config.url);
        if(config.customProtocol && /\/v1$/i.test(config.url) && config.customProtocol.path.startsWith('/v1/')){
            config={...config,url:config.url.slice(0,-3)};
        }
        if(!config.key && !config.savedApiKeyId && isLoopbackApiUrl(config.url)){
            config={...config,localNoAuth:true};
            if(config.customProtocol && config.customProtocol.auth==='bearer')config.customProtocol={...config.customProtocol,auth:'none'};
        } else if(!isLoopbackApiUrl(config.url))config={...config,localNoAuth:false};
        if(!config.key && !config.savedApiKeyId && !config.localNoAuth && config.customProtocol?.auth!=='none' && !config.inheritProviderConnection){
            throw Error('请填写该服务商的 API Key，免认证接口请在认证方式中选择无认证。');
        }
        if(config.apiProviderId)config={...config,inheritProviderConnection:false};
        const configs=apiConfigManager.getConfigs();
        const next=configs.filter(item=>item.id!==config.id);
        next.unshift(config);
        apiConfigManager.updateConfigs(next);
        refresh(v=>v+1);
        void flushDiskLocalStorage().then(()=>notify('已保存模型 · '+config.provider))
            .catch(()=>notify('模型写入失败，请检查本机存储空间。'));
        if(request.kind===target && config.enabled!==false)request.select?.(config.id);
    }
    if(extra)return <WorkbenchExtraModels kind={target} onClose={close}/>;
    if(editing)return <CustomModelDialog initial={editing} editing={!creating} isDark
        templates={DEFAULT_API_CONFIGS.filter(c=>c.type===target&&canCopyModelTemplate(c))}
        onSave={save} onClose={()=>{if(request.select)close();else setEditing(undefined);}}/>;
    return createPortal(<dialog ref={root} className="wb-files wb-models" aria-label="模型与 API"
        onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}}>
        <div><strong>{target?kinds.find(t=>t[0]===target)?.[1]+'模型':'模型与 API'}</strong>
        <button type="button" onClick={close} aria-label="关闭模型设置"><X size={16}/></button></div>
        {!target?<section className="wb-kinds">{kinds.map(([key,label,Icon])=>
            <button key={key} data-wb-kind={key} onClick={()=>open(key)}><Icon size={18}/><span>{label}</span><ChevronRight size={14}/></button>)}</section>:
            <><section className="wb-existing">{models.map(m=>
               <div key={m.id}><span>{m.provider}<small>{m.modelName}{m.enabled===false?' · 已停用':''}</small></span>
               {request.select && m.enabled!==false && <button onClick={()=>{request.select?.(m.id);close();}}>使用</button>}
               <button onClick={()=>{setCreating(false); setEditing(m);}}>编辑</button>
               <button onClick={()=>{apiConfigManager.updateConfig(m.id,{enabled:m.enabled===false});refresh(v=>v+1);}}>{m.enabled===false?'启用':'停用'}</button>
               <button onClick={()=>{if(confirm('从模型列表删除「'+m.provider+'」？')){apiConfigManager.removeCustomConfig(m.id);refresh(v=>v+1);}}}>删除</button>
               </div>)}</section>
            <div><button onClick={()=>openSettingsPanelFor(target)}>管理已有模型</button><button className="wb-connect" data-wb-add onClick={add}>＋ 添加自定义模型</button></div></>}
        <p>配置保存在这台电脑上。可以填写自己的服务商地址和 Key，也可以接入本机模型。</p>
        <div>{target&&<button onClick={()=>{setTarget(undefined);}}>全部类型</button>}
          <button onClick={()=>openSettingsPanelFor('ApiAccess')}><Settings2 size={14}/>服务商与接口配置</button></div>
    </dialog>,document.body);
    function openSettingsPanelFor(kind:ApiType|'ApiAccess'){
        close();openSettingsPanel(kind);
    }
}

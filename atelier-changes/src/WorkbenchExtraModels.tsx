import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import { apiConfigManager } from './config/api.manager';
import type { ApiConfig } from './config/api.types';
import { flushDiskLocalStorage } from './utils/cacheDirLocalStorage';
import { checkExtraModel, defaultExtraProtocol, extraTitles, sceneKind, type ExtraKind, type ExtraProtocol, type ExtraScene } from './utils/workbenchExtraProtocol';
import { takeWorkbenchPicker } from './utils/workbenchExtraPicker';
import './workbenchExtraModels.css';

type Props={kind: ExtraKind; onClose:()=>void};
type Draft=ApiConfig & {workbenchExtra:ExtraProtocol};
function modelDraft(scene: ExtraScene): Draft {
    return {id:'custom-workbench-'+scene+'-'+crypto.randomUUID(),type:sceneKind[scene],provider:'',modelName:'',
        isCustom:true,key:'',url:'',enabled:true,followGlobalBaseUrl:false,workbenchExtra:defaultExtraProtocol(scene)};
}
function list(kind: ExtraKind): Draft[] {
    return apiConfigManager.getConfigs().filter((config):config is Draft=>config.type===kind && !!config.workbenchExtra);
}

export function WorkbenchExtraModels({kind,onClose}:Props) {
    const ref=useRef<HTMLDialogElement>(null);
    const [picker]=useState(()=>takeWorkbenchPicker(kind));
    const initialScene=picker?.scene ?? (kind==='Music'?'music':kind==='3D'?'3d':'speech');
    const [draft,setDraft]=useState<Draft>(()=>modelDraft(initialScene));
    const [saved,setSaved]=useState(()=>list(kind));
    const [error,setError]=useState('');
    const [working,setWorking]=useState(false);
    const [removing,setRemoving]=useState(false);
    const spec=draft.workbenchExtra;
    const existing=saved.some(c=>c.id===draft.id);
    const patch=(changes:Partial<ApiConfig>)=>{setError('');setRemoving(false);setDraft(current=>({...current,...changes,workbenchExtra:changes.workbenchExtra||current.workbenchExtra}));};
    const change=(changes:Partial<ExtraProtocol>)=>patch({workbenchExtra:{...spec,...changes}});
    const edit=(model:Draft)=>{setDraft(model);setError('');setRemoving(false);};
    const save=async(remove=false)=>{
        setError('');
        setWorking(true);
        try {
            const model={...draft,url:draft.url.trim(),provider:draft.provider.trim()||draft.modelName.trim(),
                key:spec.auth==='none'?'':draft.key.trim(),modelName:draft.modelName.trim()};
            if (!remove) checkExtraModel(model);
            const configs=apiConfigManager.getConfigs();
            const original=configs.find(c=>c.id===model.id);
            if (original && !original.workbenchExtra) throw new Error('模型编号冲突，请新建。');
            const updated=configs.filter(c=>c.id!==model.id);
            if (!remove)updated.push(model);
            apiConfigManager.updateConfigs(updated);
            await flushDiskLocalStorage('qiaodoumayi_api_configs');
            if (!remove && picker && model.enabled!==false) picker.select(model);
            onClose();
        } catch (problem) {
            setError(problem instanceof Error?problem.message:'无法保存模型。');
        } finally {setWorking(false);}
    };
    useEffect(()=>{
        ref.current?.showModal();
        const off=apiConfigManager.subscribe(()=>setSaved(list(kind)));
        return ()=>{off();ref.current?.close();};
    },[kind]);
    const placeholder=({speech:'https://…/v1/audio/speech',sfx:'https://…/v1/sound-effects',music:'https://…/v1/music/generations','3d':'https://…/v1/models/generations'})[spec.scene];
    return createPortal(<dialog ref={ref} className="wb-extra-dialog" aria-label="自定义模型"
        onCancel={e=>{e.preventDefault();if(!working)onClose();}}
        onKeyDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
        <header><h2>{kind==='Speech'?'配音与音效':extraTitles[spec.scene]}模型</h2>
            <button type="button" aria-label="关闭" disabled={working} onClick={onClose}><X size={18}/></button></header>
        <form onSubmit={e=>{e.preventDefault();void save();}}>
            <div className="wb-extra-body">
                <aside><button type="button" className={!existing?'picked':''} onClick={()=>edit(modelDraft(spec.scene))}><Plus size={14}/> 添加模型</button>
                    {saved.map(c=><button type="button" className={c.id===draft.id?'picked':''} key={c.id} onClick={()=>edit(c)} title={c.modelName}>
                        <strong>{c.provider}</strong><small>{extraTitles[c.workbenchExtra.scene]} · {c.enabled===false?'停用':c.modelName}</small></button>)}
                </aside>
                <section>
                    {kind==='Speech' && <div className="wb-extra-switch">{(['speech','sfx'] as const).map(scene=>
                        <button key={scene} type="button" className={spec.scene===scene?'picked':''}
                            onClick={()=>{if(scene!==spec.scene)edit({...modelDraft(scene),url:'',key:''});}}>{extraTitles[scene]}</button>)}</div>}
                    <div className="wb-extra-row">
                        <label>显示名称<input value={draft.provider} placeholder="默认使用模型 ID" onChange={e=>patch({provider:e.currentTarget.value})}/></label>
                        <label>模型 ID<input required value={draft.modelName} placeholder="服务商给出的模型 ID" onChange={e=>patch({modelName:e.currentTarget.value})}/></label>
                    </div>
                    <label>提交地址 · POST<input type="url" required value={draft.url} placeholder={placeholder} onChange={e=>{
                        const url=e.currentTarget.value;
                        let keep=!draft.key;
                        try {keep=new URL(url).origin===new URL(draft.url).origin;} catch {keep=false;}
                        patch({url,...(keep?{}:{key:''})});
                    }}/></label>
                    <div className="wb-extra-row">
                        <label>认证方式<select value={spec.auth} onChange={e=>change({auth:e.target.value as ExtraProtocol['auth']})}>
                            <option value="bearer">Bearer Token</option><option>x-api-key</option><option>api-key</option><option value="none">无需认证</option>
                        </select></label>
                        {spec.auth!=='none'&&<label>API Key<input autoComplete="off" required type="password" value={draft.key} onChange={e=>patch({key:e.currentTarget.value})}/></label>}
                    </div>
                    <div className="wb-extra-row">
                        {spec.scene==='speech'&&<label>默认音色 ID<input value={spec.voice||''} onChange={e=>change({voice:e.currentTarget.value})}/></label>}
                        {kind!=='3D'?<label>输出格式<select value={spec.format} onChange={e=>change({format:e.target.value as ExtraProtocol['format']})}>
                            {['mp3','wav','flac','ogg','m4a'].map(t=><option key={t}>{t}</option>)}</select></label>:<p>输出为自包含 GLB 模型，可从节点预览和下载。</p>}
                    </div>
                    <details><summary>请求体与结果字段</summary>
                        <label>请求体 · JSON<textarea rows={6} spellCheck={false} value={spec.body} onChange={e=>change({body:e.target.value})}/></label>
                        <p>变量用双引号包围，支持 $model、$prompt、$format{kind==='3D'?'、$image、$images、$material、$faces':'、$duration、$voice、$speed、$audio、$lyrics、$instrumental'}。图片与音频变量会提交对应的已连线素材。</p>
                        <label>结果字段 · URL 或 Base64<input value={spec.result} onChange={e=>change({result:e.target.value})}/></label>
                        <p>备选字段用逗号分隔。直接返回二进制时可留空。</p>
                    </details>
                    <details key={draft.id}>
                        <summary>异步任务查询 · {spec.pollUrl?'已启用':'可选'}</summary>
                        <label>同源查询路径 · GET<input value={spec.pollUrl||''} placeholder="/v1/tasks/{id}" onChange={e=>change({pollUrl:e.target.value.trim()})}/></label>
                        <div className="wb-extra-row">
                            <label>任务 ID 字段<input value={spec.taskId||''} onChange={e=>change({taskId:e.target.value})}/></label>
                            <label>状态字段<input value={spec.state||''} onChange={e=>change({state:e.target.value})}/></label>
                        </div>
                    </details>
                    {existing&&<label className="wb-extra-check"><input type="checkbox" checked={draft.enabled!==false} onChange={e=>patch({enabled:e.target.checked})}/>在模型列表中启用</label>}
                    {error&&<p role="alert">{error}</p>}
                </section>
            </div>
            <footer>{existing&&<button type="button" disabled={working} className="wb-extra-delete" onClick={()=>removing?void save(true):setRemoving(true)}>{removing?'确认删除模型':'删除模型'}</button>}
                <button type="button" disabled={working} onClick={onClose}>取消</button>
                <button type="submit" disabled={working} className="wb-extra-save">{working?'保存中…':picker && draft.enabled!==false?'保存并使用':'保存模型'}</button>
            </footer>
        </form>
    </dialog>,document.body);
}

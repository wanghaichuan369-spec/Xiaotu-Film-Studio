import { LayoutToggle } from './WorkbenchCanvas';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ApiType } from './config/api.types';
import { SlidersHorizontal } from 'lucide-react';
const WorkbenchModels = lazy(()=>import('./WorkbenchModels').then(m=>({default:m.WorkbenchModels})));
import { createPortal } from 'react-dom';
import { FolderOpen, Save, X, Plus, Shapes } from 'lucide-react';
import { createStudioCanvas, getStudioActiveCanvasId, setStudioView } from './app/studioShell/studioShellStore';
import { host } from './workbench';
import './workbench.css';

type Media = {id:string;name:string;size:number;kind:string;tags:string[]};
type Results = {total:number;items:Media[]};
export function WorkbenchTools({canvas}:{canvas:boolean}) {
    const [modelRequest,models]=useState<{kind?:ApiType;select?:(id:string)=>void}|null>(null);
    useEffect(()=>{
        const open=(event:Event)=>{
            const info=(event as CustomEvent).detail;
            models(typeof info==='string'?{kind:info}:info||{});
        };
        window.addEventListener('workbench-models',open);
        return ()=>window.removeEventListener('workbench-models',open);
    },[]);
    const [visible,show]=useState(false);
    useEffect(()=>{
        const browse=()=>{if(document.getElementById('wb-folders'))window.dispatchEvent(new Event('open-studio-folders'));else{notify('');show(true)}};
        window.addEventListener('workbench-assets',browse);
        return ()=>window.removeEventListener('workbench-assets',browse);
    },[]);
    const [query,search]=useState('');
    const [kind,select]=useState('image');
    const [offset,page]=useState(0);
    const [media,results]=useState<Results>({items:[],total:0});
    const [message,notify]=useState('');
    const [busy,working]=useState(false);
    const dialog=useRef<HTMLDialogElement>(null);
    useEffect(()=>{
        if(!visible)return;
        dialog.current?.showModal();
        const control=new AbortController();
        const clock=setTimeout(async()=>{
            try{
                const params=new URLSearchParams({q:query,kind,offset:String(offset)});
                const response=await fetch('/workbench/library?'+params,{signal:control.signal});
                if(!response.ok)throw Error('请在本地素材中确认已授权的目录。');
                results(await response.json());
            }catch(e){if(!control.signal.aborted)notify(String(e));}
        },140);
        return ()=>{control.abort();clearTimeout(clock);};
    },[visible,query,kind,offset]);
    useEffect(()=>{
        if(!message||visible)return;
        const timer=setTimeout(()=>notify(''),3600);
        return ()=>clearTimeout(timer);
    },[message,visible]);
    async function commit(action?:()=>Promise<void>|void){
        working(true);
        try{
            if(!host.workbenchFlush||!await host.workbenchFlush())throw Error('请稍候，当前画布正在加载。');
            if(action)await action();
            else notify('画布已保存到本机');
        }catch(e){notify(String(e));}
        finally{working(false);}
    }
    async function add(item:Media){
        if(!host.workbenchAddFiles || busy)return;
        const id=getStudioActiveCanvasId();
        working(true);notify('正在载入 '+item.name);
        const job=(async()=>{
            const res=await fetch('/workbench/media/'+item.id);
            if(!res.ok)throw Error('文件不可用，请重新检索本地素材。');
            const blob=await res.blob();
            if(!host.workbenchAddFiles||id!==getStudioActiveCanvasId())throw Error('当前画布已切换，请重新选择。');
            await host.workbenchAddFiles([new File([blob],item.name,{type:blob.type})]);
        })();
        host.workbenchImport=job;
        try{await job;notify('');show(false);}
        catch(e){notify(String(e));}
        finally{if(host.workbenchImport===job)delete host.workbenchImport;working(false);}
    }
    return <>
      {modelRequest&&<Suspense fallback={null}><WorkbenchModels request={modelRequest} close={()=>models(null)} notify={notify}/></Suspense>}
      <div className="wb-tools">
        {canvas&&<><button id="studioAgentButton" className="studioAgentButton" title="连接 Agent" aria-label="连接 Agent">Agent</button><LayoutToggle/></>}
        <button data-wb-api disabled={busy} onClick={()=>models({})}><SlidersHorizontal size={14}/>模型与 API</button>
        <button disabled={busy} onClick={()=>commit(()=>setStudioView('projects'))}><Shapes size={14}/>工程</button>
        <button disabled={busy} onClick={()=>commit(()=>createStudioCanvas())}><Plus size={14}/>新建画布</button>
        {canvas&&<><button data-wb-folders disabled={busy} onClick={()=>window.dispatchEvent(new Event('workbench-assets'))}><FolderOpen size={14}/>连接文件夹</button>
          <button disabled={busy} onClick={()=>commit()}><Save size={14}/>保存</button></>}
      </div>
      {message&&!visible&&createPortal(<div className="wb-status" role="status">{message}</div>,document.body)}
      {visible&&createPortal(<dialog ref={dialog} className="wb-files" onCancel={event=>{event.preventDefault();if(!busy)show(false);}}>
        <div><strong>工作台 · 本地素材</strong><button aria-label="关闭素材选择" disabled={busy} onClick={()=>show(false)}><X size={16}/></button></div>
        <div><select aria-label="素材类型" value={kind} onChange={e=>{select(e.target.value);page(0);}}>
         <option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option></select>
          <input aria-label="查询授权素材" placeholder="搜索文件名或标签" value={query} onChange={e=>{search(e.target.value);page(0);}}/></div>
        <p>{message||'选择后，文件将作为独立素材添加到当前画布。'}</p>
        <section>
          {!media.items.length&&<p>没有匹配的文件。请在工作台顶部选择「本地素材」添加文件或授权文件夹。</p>}
          {media.items.map(item=><button className="wb-item" key={item.id} disabled={busy} onClick={()=>add(item)}>
             {item.kind==='image'&&item.size<8*1024*1024?<img src={'/workbench/media/'+item.id} alt="" loading="lazy"/>:<FolderOpen size={22}/>}
             <span>{item.name}<small>{item.tags.join(' · ')}</small></span><Plus size={16}/></button>)}
        </section>
        <div><span>共 {media.total} 项</span><button disabled={!offset} onClick={()=>page(offset-30)}>上一页</button>
          <button disabled={offset+30>=media.total} onClick={()=>page(offset+30)}>下一页</button></div>
      </dialog>,document.body)}
    </>;
}

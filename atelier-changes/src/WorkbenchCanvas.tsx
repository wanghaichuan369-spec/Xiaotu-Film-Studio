import { workbenchBlocked } from './hooks/workbenchShortcutGuard';
import { WorkbenchKeys } from './WorkbenchKeys';
import './workbenchCanvas.css';
import { WorkbenchHistoryButtons } from './WorkbenchHistory';
import { ARRANGE_CANVAS_EVENT } from './workbenchArrange';
import { Workflow } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUp, ChevronDown, FolderClosed, Layers, Plus, Search, Settings2, Scan, MessageCircle } from 'lucide-react';
import { useStudioShellValue } from './app/studioShell/studioShellStore';
import { openStudioSearch } from './app/studioShell/studioSearchState';
import { openSettingsPanel } from './utils/settingsStorageModalStore';

const toggleEvent = 'workbench-layout-changed';
const classic = () => localStorage.getItem('workbench.classicLayout') === 'true';
const subscribe = (notify:()=>void) => {
    window.addEventListener(toggleEvent,notify);
    return () => window.removeEventListener(toggleEvent,notify);
};
export function useClassicLayout() {
    return useSyncExternalStore(subscribe, classic);
}
function toggleLayout(){
    localStorage.setItem('workbench.classicLayout',String(!classic()));
    window.dispatchEvent(new Event(toggleEvent));
}
const act = (kind:string, data:Record<string,unknown>={}) =>
    !window.dispatchEvent(new CustomEvent('workbench-canvas-action',{cancelable:true,detail:{kind,...data}}));

export function WorkspaceShortcuts(){
    if(useClassicLayout()) return null;
    return <div className="studio-nav-group wb-shortcuts">
        {[
            {name:'新对话', Icon:Plus, onClick:()=>act('chat')},
            {name:'搜索', Icon:Search, onClick:openStudioSearch},
            {name:'素材库', Icon:FolderClosed, onClick:()=>window.dispatchEvent(new Event('workbench-assets'))},
        ].map(({name,Icon,onClick})=><button key={name} type="button" title={name} onClick={onClick} className="studio-nav-item">
            <span className="studio-nav-ic"><Icon size={17} strokeWidth={1.6}/></span><span className="studio-nav-label">{name}</span>
        </button>)}
    </div>;
}

export function LayoutToggle(){
    const old=useClassicLayout();
    return <button onClick={toggleLayout} title={old?'返回简洁画布':'打开完整工具栏和原有导航'}><Layers size={14}/>{old?'简洁画布':'经典画布'}</button>;
}

export function CanvasWelcome({dark}:{dark:boolean}){
    return <div className={'wb-welcome'+(dark?'':' wb-light')} aria-hidden="true">
      <svg width="96" height="34" viewBox="0 0 96 34" shapeRendering="crispEdges">
        <path fill="#ffac9d" d="M0 14h4v-4h5V6h5v4h11v4h4v13h-4v4h-6v-4h-9v4H4v-4H0z"/>
        <path fill="#a0ecd3" d="M32 9h4V5h5V1h14v4h5v4h4v17h-5v5h-6v-5H43v5h-6v-5h-5z"/>
        <path fill="#a4afff" d="M67 13h5V9h11V5h5v5h4v4h4v13h-4v4h-6v-4h-9v4h-6v-4h-4z"/>
        <path fill="#171719" d="M10 16h3v5h-3zM19 16h3v5h-3zM42 11h3v6h-3zM51 11h3v6h-3zM74 16h3v5h-3zM83 16h3v5h-3z"/>
      </svg>
      <h2>想创作什么？</h2>
      <p>在底部输入你的想法，或<br/>双击 / 右键空白处添加节点</p>
    </div>;
}

const kinds = [
    ['text-node','文本'],['gen-image','图片'],['gen-video','视频'],['gen-music','音频']
];
function Composer({project}:{project:string}){
    const key='workbench.canvas.draft.'+project;
    const [text,setText]=useState(()=>localStorage.getItem(key)||'');
    const [kind,setKind]=useState(()=>localStorage.getItem(key+'.type')||'text-node');
    const input=useRef<HTMLTextAreaElement>(null);
    const update=(value:string)=>{
        setText(value);
        if(value) localStorage.setItem(key,value); else localStorage.removeItem(key);
    };
    useEffect(()=>{
        const keys=(e:KeyboardEvent)=>{
            if(e.altKey||e.metaKey||e.ctrlKey||e.isComposing||e.defaultPrevented||workbenchBlocked(e))return;
            if((e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable=true],[role=textbox]'))return;
            if(e.key==='/'){e.preventDefault(); e.stopPropagation(); input.current?.focus()}
        };
        window.addEventListener('keydown',keys,true);
        return ()=>window.removeEventListener('keydown',keys,true);
    },[]);
    const linked=useRef<{id:string,token:string}[]>([]);
    useEffect(()=>{
        const append=(e:Event)=>{
            const {id,title}=(e as CustomEvent).detail;
            const token='@'+title;
            const next=text+(text&&!text.endsWith(' ')?' ':'')+token+' ';
            linked.current.push({id,token});update(next);
            requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(next.length,next.length)});
        };
        window.addEventListener('workbench-reference',append);
        return ()=>window.removeEventListener('workbench-reference',append);
    },[text,key]);
    const submit=()=>{
        if(text.trim() && act(kind,{text:text.trim(),refs:[...new Set(linked.current.filter(i=>text.includes(i.token)).map(i=>i.id))]})){
            linked.current=[];
            update('');
            input.current?.blur();
        }
    };
    return <div className="wb-composer" onMouseDown={e=>e.stopPropagation()}>
        <button className="wb-add" aria-label="添加节点" title="添加节点" onClick={e=>{
            const r=e.currentTarget.getBoundingClientRect();
            act('menu',{x:r.left,y:r.top-10});
        }}><Plus size={22} strokeWidth={1.8}/></button>
        <div className="wb-entry">
            <label className="wb-type" title="选择要创建的节点类型">
                {kinds.find(item=>item[0]===kind)?.[1]}<ChevronDown size={12}/>
                <select aria-label="节点类型" value={kind} onChange={e=>{setKind(e.target.value);localStorage.setItem(key+'.type',e.target.value)}}>
                    {kinds.map(([id,title])=><option key={id} value={id}>{title}</option>)}
                </select>
            </label>
            <textarea ref={input} rows={1} spellCheck={false} value={text} aria-label="输入创意" placeholder="输入创意，按回车创建节点…" onChange={e=>update(e.target.value)}
                onKeyDown={e=>{
                    e.stopPropagation();
                    if(e.nativeEvent.isComposing || e.keyCode===229)return;
                    if(e.key==='@'&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&(!text||text.endsWith(' '))&&document.querySelector('.node-wrapper[data-node-id]')){
                        e.preventDefault();window.dispatchEvent(new Event('workbench-reference-picker'));return
                    }
                    if(e.key==='Escape')e.currentTarget.blur();
                    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();submit()}
                }}/>
            <button className="wb-submit" disabled={!text.trim()} title="创建节点，不会发起生成" aria-label="创建节点" onClick={submit}><ArrowUp size={17} strokeWidth={2}/></button>
        </div>
    </div>;
}

export function WorkbenchCanvasControls(){
    const project=useStudioShellValue('activeCanvasId');
    const view=useStudioShellValue('view');
    const old=useClassicLayout();
    useEffect(()=>()=>{window.dispatchEvent(new Event('workbench-project-changed'));},[project,view]);
    if(old||view!=='canvas')return null;
    return <div className="wb-dock">
        <WorkbenchKeys/>
        <Composer key={project} project={project||'untitled'}/>
        <div className="wb-view-actions">
            <WorkbenchHistoryButtons/>
            <button type="button" data-wb-arrange="" aria-label="一键整理画布"
                title="一键整理画布 · 按连线、分组与素材类型排列并编号，可撤销"
                style={{width:'auto',gap:5,padding:'0 10px',fontSize:12}}
                onMouseDown={event=>event.stopPropagation()}
                onClick={event=>{
                    event.stopPropagation();
                    window.dispatchEvent(new CustomEvent(ARRANGE_CANVAS_EVENT,{cancelable:true}));
                }}><Workflow size={16}/>整理</button>
            <button aria-label="打开对话" title="打开对话" onClick={()=>act('talk')}><MessageCircle size={16}/></button>
            <button aria-label="适应画布" title="适应画布" onClick={()=>act('fit')}><Scan size={16}/></button>
            <button aria-label="画布设置" title="画布设置" onClick={()=>openSettingsPanel('Canvas')}><Settings2 size={16}/></button>
        </div>
    </div>;
}

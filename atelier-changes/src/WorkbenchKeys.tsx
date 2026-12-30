import { workbenchBlocked } from './hooks/workbenchShortcutGuard';
import { useEffect,useRef,useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { getStudioSidebarHidden,setStudioSidebarHidden,setStudioSidebarCollapsed } from './app/studioShell/studioShellStore';
import { openSettingsPanel,getSettingsOpen } from './utils/settingsStorageModalStore';
import { isEditingShortcutTarget } from './app/keyboard/keyboardEventPolicy';
import { host } from './workbench';

const commands:Record<string,[string,string]>={
  n:['添加节点','menu'],t:['文字节点','text-node'],i:['图片节点','gen-image'],v:['视频节点','gen-video'],
  u:['上传素材','upload'],l:['素材库','library'],p:['画布偏好','preferences'],m:['小地图','map'],
  a:['标注','annotate'],e:['编辑选中素材','edit'],f:['查看全部','fit']
};
const shortKey = 'workbench.shortcuts.23';
const mod=/Mac|iPad|iPhone/.test(navigator.platform)?'⌘':'Ctrl';
const fixed=[['输入创意','/'],['引用节点','@'],['对话',mod+' J'],['查找节点',mod+' F'],['侧边栏',mod+' \\'],
 ['放大 / 缩小',mod+' + / −'],['堆叠',mod+' G'],['复制 / 粘贴',mod+' C / V'],
 ['撤销',mod+' Z'],['重做',mod+' Shift Z'],['删除所选','⌫ / Delete'],['快捷键','?']];
const emit=(kind:string,data:Record<string,unknown>={})=>{
  const detail={kind,...data};
  window.dispatchEvent(new CustomEvent('workbench-canvas-action',{detail}));
  return detail as Record<string,unknown>
};
type Item={id:string,title:string,info:string};
function loadMap():Record<string,string>{
 try{
  const config=JSON.parse(localStorage.getItem(shortKey)||'{}');
  const keys=Object.keys(commands);
  if(keys.every(k=>typeof config[k]==='string'&&/^[a-z]$/.test(config[k]))&&new Set(keys.map(k=>config[k])).size===keys.length)return config;
 }catch{}
 return Object.fromEntries(Object.keys(commands).map(k=>[k,k]));
}
export function WorkbenchKeys(){
 const [mode,setMode]=useState(''),[query,search]=useState(''),[items,setItems]=useState<Item[]>([]);
 const [map,change]=useState(loadMap);
 const [message,tell]=useState('');
 const dlg=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  if(!mode)return;
  dlg.current?.showModal();
  dlg.current?.querySelector('input')?.focus();
 },[mode]);
 useEffect(()=>{
  const open=(what:string)=>{
    setItems(what==='help'?[]:(emit('list-nodes').items as Item[])||[]);
    search('');tell('');setMode(what);
  };
  const handle=(e:KeyboardEvent)=>{
    if(e.defaultPrevented||e.altKey||e.isComposing||e.keyCode===229||!e.key||mode||getSettingsOpen())return;
    const editor=isEditingShortcutTarget(e.target)||isEditingShortcutTarget(document.activeElement);
    if(editor||workbenchBlocked(e))return;
    if((e.target as HTMLElement)?.closest?.('[role=textbox],.monaco-editor,[data-slate-editor],[contenteditable=true]'))return;
    const chord=e.metaKey||e.ctrlKey,k=e.key.toLowerCase();
    let action='';
    if(chord){
      if(e.shiftKey&&k!=='+'&&k!=='=')return;
      action=({j:'talk',f:'search',g:'stack','\\':'sidebar','=':'zoom-in','+':'zoom-in','-':'zoom-out','0':'zoom-reset'} as Record<string,string>)[k]||'';
    }else if(k==='?'||k==='@')action=k==='?'?'help':'reference';
    else if(!e.shiftKey){
      const row=Object.keys(commands).find(id=>map[id]===k);
      if(row)action=commands[row][1];
    }
    if(!action)return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.repeat&&!action.startsWith('zoom-'))return;
    if(['reference','search','help'].includes(action)){open(action);return}
    if(action==='sidebar'){
       if(getStudioSidebarHidden())setStudioSidebarCollapsed(false);else setStudioSidebarHidden(true);
    }else if(action==='menu')document.querySelector<HTMLButtonElement>('.wb-add')?.click();
    else if(action==='preferences')openSettingsPanel('Canvas');
    else if(action==='library')window.dispatchEvent(new Event('workbench-assets'));
    else if(action==='upload'){
       const input=document.createElement('input');
       input.type='file';input.multiple=true;input.accept='image/*,video/*,audio/*';
       input.onchange=async()=>{
         if(!input.files?.length||!host.workbenchAddFiles)return;
         try{const job=host.workbenchAddFiles([...input.files]);host.workbenchImport=job;
          try{await job}finally{if(job===host.workbenchImport)delete host.workbenchImport}}
         catch(err){window.alert(String(err))}
       };
       input.click();
    }else emit(action,{shortcut:true})
  };
  const reference=()=>open('reference');
  window.addEventListener('workbench-reference-picker',reference);
  window.addEventListener('keydown',handle,true);
  return ()=>{window.removeEventListener('keydown',handle,true);window.removeEventListener('workbench-reference-picker',reference)};
 },[map,mode]);
 if(!mode)return null;
 function close(){dlg.current?.close();setMode('')}
 function setKey(id:string,letter:string){
   if(!/^[a-z]$/.test(letter))return;
   const other=Object.keys(commands).find(k=>map[k]===letter);
   const next={...map,[id]:letter};
   if(other)next[other]=map[id];
   localStorage.setItem(shortKey,JSON.stringify(next));change(next);
   tell(other&&other!==id?'已与「'+commands[other][0]+'」交换按键':'已保存快捷键');
 }
 const filtered=items.filter(n=>(n.title+' '+n.info).toLowerCase().includes(query.trim().toLowerCase()));
 const choose=(item:Item)=>{
  const ref=mode==='reference';close();
  if(ref)window.dispatchEvent(new CustomEvent('workbench-reference',{detail:item}));
  else emit('focus-item',{id:item.id});
 };
 return createPortal(<dialog ref={dlg} className="wb-files wb-keys" aria-label="画布操作" onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.currentTarget===e.target)close()}}>
   <div><strong>{mode==='help'?'画布快捷键':mode==='reference'?'引用节点':'搜索节点'}</strong><button aria-label="关闭" onClick={close}><X size={16}/></button></div>
   {mode==='help'?<>
    <p>选择单字母按键，可更换快捷键。重复时两个操作会交换按键。</p>
    <section className="wb-keygrid">
     {Object.entries(commands).map(([id,[label]])=><label key={id}>{label}<select aria-label={label} value={map[id]} onChange={e=>setKey(id,e.target.value)}>
        {[...'abcdefghijklmnopqrstuvwxyz'].map(k=><option key={k} value={k}>{k.toUpperCase()}</option>)}
     </select></label>)}
     {fixed.map(([label,key])=><div key={key}>{label}<kbd>{key}</kbd></div>)}
    </section>
    <div><small role="status">{message}</small><button onClick={()=>{localStorage.removeItem(shortKey);change(loadMap());tell('已恢复默认按键')}}>恢复默认</button></div>
   </>:<>
    <input type="search" placeholder="搜索标题、内容或提示词" value={query} onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&filtered[0])choose(filtered[0])}}/>
    <section>{filtered.slice(0,160).map(i=><button className="wb-item" key={i.id} onClick={()=>choose(i)}><span>{i.title}<small>{i.info}</small></span></button>)}
      {!filtered.length&&<p>没有找到节点</p>}</section>
   </>}
 </dialog>,document.body);
}

import type { ProjectSaveHost } from './app/projectLifecycle/projectEmergencySave';
import { initializeWorkbenchFs } from './utils/workbenchFs';

type Host = Window & ProjectSaveHost & {
    workbenchFlush?: () => Promise<boolean>;
    workbenchAddFiles?: (files: File[]) => Promise<void>;
    workbenchImport?: Promise<void>;
};
export const host = window as Host;
let prefs = '';
let writes: Promise<void> = Promise.resolve();

async function savePreferences(){
    const data: Record<string,string> = Object.create(null);
    const {isDiskBackedKey,isDiskLsMarker}=await import('./utils/cacheDirLocalStorage');
    for (const key of Object.keys(localStorage)) {
        if(isDiskBackedKey(key) || key in Storage.prototype)continue;
        const value=localStorage.getItem(key);
        if(value!==null && !isDiskLsMarker(value))data[key]=value;
    }
    const next=JSON.stringify(data);
    if (next===prefs) return;
    const response=await fetch('/workbench/settings',{method:'POST',body:next,headers:{'Content-Type':'application/json'}});
    if (!response.ok) throw Error('工作台偏好设置未写入磁盘。');
    prefs=next;
}
function syncPrefs(){
    writes=writes.catch(()=>{}).then(savePreferences);
    return writes;
}

export async function prepareWorkbench(){
    const response=await fetch('/workbench/settings');
    if(!response.ok) throw Error('无法读取本机画布设置，请检查数据目录。');
    const saved: Record<string,string> = await response.json();
    for(const [key,value] of Object.entries(saved)){
        if(value!=='__QDMY_DISK_V1__' && !(key in Storage.prototype))localStorage.setItem(key,value);
    }
    sessionStorage.setItem('qiaodoumayi_studio_view','canvas');
    await initializeWorkbenchFs();
    await import('./utils/localStorageShortCache');
    const {migrateAndHydrateDiskLocalStorage,flushDiskLocalStorage}=await import('./utils/cacheDirLocalStorage');
    await migrateAndHydrateDiskLocalStorage();
    const {localCacheManager}=await import('./hooks/useCacheDirectory');
    const shell=await import('./app/studioShell/studioShellStore');
    const store=await import('./utils/projectStore');
    const projects=await store.listProjects();
    const recent=localStorage.getItem('workbench.recentProject');
    const last=projects.find(p=>p.id===recent) || projects.sort((a,b)=>b.updatedAt-a.updatedAt)[0];
    if(last) shell.openStudioProject(last.id,last.name);
    else await shell.createStudioCanvas();
    host.workbenchFlush=async()=>{
        if((window as Window & {studioImportBusy?:boolean}).studioImportBusy)return false;
        document.activeElement instanceof HTMLElement && document.activeElement.blur();
        if(host.workbenchImport) await host.workbenchImport;
        const {finishWorkbenchImports}=await import('./hooks/useFileDropHandler');
        await finishWorkbenchImports();
        await localCacheManager.flushPendingAssets({force:true});
        await new Promise(resolve=>setTimeout(resolve,90));
        if(host.__qdmFlushProjectAutosave && !(await host.__qdmFlushProjectAutosave())){
            if(!(await host.__qdmEmergencySave?.('工作台切换模块')))throw Error('当前画布尚未保存。请完成操作后再试。');
        }
        const id=shell.getStudioActiveCanvasId();
        if(id)localStorage.setItem('workbench.recentProject',id);
        await localCacheManager.flushPendingAssets({force:true});
        await localCacheManager.flushManifest({force:true});
        await flushDiskLocalStorage();
        await syncPrefs();
        return true;
    };
    setInterval(()=>{void syncPrefs().catch(e=>console.warn('偏好设置写入失败',e))},10000);
}

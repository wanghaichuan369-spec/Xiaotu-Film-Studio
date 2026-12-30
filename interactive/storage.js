// Atomic snapshots. A tab that lost the last write race must save as a copy.
const Vault=(()=>{
  let db;
  function open(){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('yingzhi-local-v1',1);
      req.onupgradeneeded=()=>{for(const table of ['projects','backups','prefs'])req.result.createObjectStore(table)};
      req.onsuccess=()=>{db=req.result;db.onversionchange=()=>db.close();resolve()};
      req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(Error('本地库被占用'));
    });
  }
  function run(stores,mode,work){
    return new Promise((resolve,reject)=>{
      const t=db.transaction(stores,mode);
      let result,err;
      t.oncomplete=()=>resolve(result);
      t.onabort=()=>reject(err||t.error||Error('写入已中止'));
      work(key=>t.objectStore(key),v=>{result=v},e=>{err=e;t.abort()});
    });
  }
  const get=(table,k)=>run([table],'readonly',(s,done)=>{const req=s(table).get(k);req.onsuccess=()=>done(req.result)});
  const list=table=>run([table],'readonly',(s,done)=>{const req=s(table).getAll();req.onsuccess=()=>done(req.result.sort((a,b)=>b.stamp-a.stamp))});
  const remove=(table,k)=>run([table,'prefs'],'readwrite',s=>{s(table).delete(k);if(table==='projects')s('prefs').delete('rev-'+k)});
  const backup=record=>run(['backups'],'readwrite',s=>s('backups').add(record,record.bid));
  function save(record,expected){
    return run(['projects','prefs'],'readwrite',(s,done,fail)=>{
      const id=record.p.id, prefs=s('prefs'), store=s('projects');
      const r=prefs.get('rev-'+id);
      r.onsuccess=()=>{
        if(r.result!==expected){fail(Error('另一窗口已修改此项目，请导出 JSON 或另存副本'));return}
        store.put(record,id);
        prefs.put(record.revision,'rev-'+id);
        prefs.put(id,'last');
      };
    });
  }
  // Opening an existing record only changes the recent-project pointer.
  // Reserving a new revision on read would make the original tab stale.
  const activate=id=>run(['prefs'],'readwrite',s=>s('prefs').put(id,'last'));
  return {open,get,list,remove,backup,save,activate};
})();
function copyProject(src) {
  // Immutable Blobs and data URI strings can be shared across undo levels.
  return {...structuredClone({...src,assets:[]}),assets:src.assets.map(a=>({...a}))};
}
function snapshot(){
  return {p:copyProject(p),selected,chapter,coverage:structuredClone(coverage),views:structuredClone(views)};
}
let dbReady=false,revision,pendingSave=Promise.resolve(true),dirty=false,saveId=0,saveProblem='';
// One semantic undo entry per focus. Keep the live model current while
// coalescing persistence; project switches and native close flush immediately.
let editTimer;
function deferSave(){
  if(editTimer===undefined){
    dirty=true;saveProblem='';saveId++;
    showStatus();
  }else clearTimeout(editTimer);
  editTimer=setTimeout(()=>save(),340);
}
function flushEdit(){return editTimer===undefined?pendingSave:save()}
function save(show=false){
  if(editTimer!==undefined){clearTimeout(editTimer);editTimer=undefined}
  dirty=true;
  saveProblem='';
  const ticket=++saveId, record={...snapshot(),revision:M.id(),stamp:Date.now()};
  showStatus();
  pendingSave=pendingSave.then(async()=>{
    if(ticket!==saveId&&!show) return true; // A newer snapshot is already queued.
    try{
      if(!dbReady) throw Error('无法写入本地存储，请导出 JSON 留存');
      await Vault.save(record,revision);
      revision=record.revision;
      if(ticket===saveId) {dirty=false;saveProblem='';showStatus()}
      if(show) toast('项目已保存到本地项目库');
      return true;
    }catch(e){
      saveProblem=e.name==='QuotaExceededError'?'本地空间不足，请立即导出 JSON':e.message;
      if(ticket===saveId){showStatus();toast(saveProblem)}
      return false;
    }
  });
  return pendingSave;
}
function showStatus(){
  const el=$('#saved');
  if(!el)return;
  el.innerHTML=icon(saveProblem?'warn':dirty?'save':'ok',15)+'<span>'+(saveProblem?'保存失败':dirty?'保存中':'已保存')+'</span>';
  el.title=saveProblem||'保存到本地项目库（⌘ / Ctrl + S）';
  el.classList.toggle('bad',!!saveProblem);
}
function useRecord(record){
  p=record.p; revision=record.revision;
  views=record.views||{};coverage=record.coverage||C.emptyCoverage();
  const start=byId(p.nodes,p.start);
  chapter=byId(p.chapters,record.chapter)?.id||start?.chapter||p.chapters[0].id;
  selected=byId(p.nodes,record.selected)?.id||currentNodes()[0]?.id||'';
  undo=[];redo=[];collapsed=new Set();connect=null;query='';drag=null;
  clearURLs();closeModal();shell();
  if(!record.revision)save();
  else {
    dirty=false;saveProblem='';showStatus();
    pendingSave=Vault.activate(p.id).then(()=>true,()=>{toast('无法记住最近打开的项目');return true});
  }
}
async function switchRecord(record,copy=false){
  if(!record?.p)throw Error('找不到项目，请刷新项目列表');
  const preserving=copy&&!record.bid&&record.p.id===p?.id&&record.coverage!==undefined;
  if(!(await flushEdit())&&!preserving&&!confirm('本地尚未保存。切换会丢失本窗口未保存的更改，仍要切换吗？'))return false;
  if(copy){record.p.id=M.id();record.revision=undefined}
  useRecord(record);return true;
}
function commit(fn,semantic=true,render='all'){
  const prev=snapshot();
  undo.push(prev);if(undo.length>40)undo.shift();
  redo=[];fn();connect=null;
  if(semantic&&coverage.nodes.length) {coverage=C.emptyCoverage();toast('内容已变更，走查覆盖已重置。撤销可恢复记录。')}
  refresh(render);if(render==='card')deferSave();else save();
}
function historyMove(back){
  const from=back?undo:redo, to=back?redo:undo;
  if(!from.length)return;
  to.push(snapshot());
  ({p,chapter,selected,coverage,views}=from.pop());connect=null;query='';collapsed.delete(chapter);
  clearURLs();shell();save();
}

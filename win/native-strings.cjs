'use strict';
let en=false;
const words={
  '洗小土影视工作台':'Xiaotu Film Studio','洗小土影视工作台 · Atelier':'Xiaotu Film Studio · Atelier',
  '允许画布连接此服务？':'Allow this canvas to connect to the service?',
  '允许连接':'Allow','取消':'Cancel','确定':'OK','知道了':'OK','允许自动检索':'Allow indexing',
  '选择本机素材文件':'Choose local files','核对所选文件':'Review files','确认本机文件':'Confirm files',
  '取消整批':'Cancel all','核对下一页':'Next page','允许添加所选文件':'Add selected files',
  '选择要自动检索的本地素材文件夹':'Select a local folder to index','选择此文件夹':'Select this folder',
  '确认素材检索范围':'Confirm folder access','允许自动检索以下文件夹和子文件夹？':'Allow automatic indexing of this folder and its subfolders?',
  '允许自动检索此文件夹及子文件夹？':'Allow automatic indexing of this folder and its subfolders?',
  '选择分轨结果的保存位置':'Choose where to save the audio stems','保存到此文件夹':'Save to this folder',
  '添加本地素材文件夹':'Add a local folder','核对所选文件夹':'Review folder',
  '仅在本机检索和保存索引，不会自动上传文件。你可以在「本地素材」中暂停或移除授权。':'The index stays on this computer. Files are not automatically uploaded. Pause or revoke access in Local Media.',
  '原件不会移动或上传，可在本地素材→管理授权撤销。':'Originals stay in place and are never uploaded by the indexer. Revoke access in Local Media → Manage access.',
  '只添加以上选中的文件，不自动检索所在文件夹。索引仅保存在本机，不会自动上传。取消将放弃整批添加。':'Only these files will be indexed locally. This does not grant access to their parent folders. Cancel to discard the entire selection.',
  '请求可能包含你选择的素材、提示词或接口凭据。只在本次打开 Atelier 期间允许这个地址。':'Requests may contain selected media, prompts or API credentials. Access applies only to this Atelier session.',
  '打开洗小土影视工作台工程':'Open a Xiaotu Film Studio project','分镜或画布工程':'Storyboard or canvas project',
  '离开会中止操作或放弃未保存的内容。':'Leaving will interrupt current work or discard unsaved changes.',
  '留在当前模块':'Stay here','放弃并离开':'Discard and leave','请先完成文件选择或下载。':'Please complete your selection or download before leaving.',
  '在线画布提示有内容尚未保存，是否离开？':'The online canvas reports unsaved changes. Leave anyway?',
  '留在画布':'Stay here','仍然离开':'Leave anyway','下载中断，请重新导出。':'Download interrupted. Please export again.',
  '在线文件下载中断，请重试。':'Download interrupted. Please try again.'
};
function text(value){
  if(!en||typeof value!=='string')return value;
  if(Object.hasOwn(words,value))return words[value];
  const index=value.lastIndexOf('\n\n'),suffix=value.slice(index+2);
  if(index!==-1&&Object.hasOwn(words,suffix))return value.slice(0,index+2)+words[suffix];
  return value.replace(/^共 (\d+) 个文件，核对第 (\d+) \/ (\d+) 页$/,'$1 files · page $2 of $3')
    .replace(/^正在连接 (.+)…$/,'Connecting to $1…')
    .replace(/^暂时无法载入 (.+) 在线画布。.*$/,'Unable to load $1. Check your internet connection and try again.');
}
function wrapped(system){
  const api={showErrorBox:(title,detail)=>system.showErrorBox(text(title),text(detail))};
  for(const key of ['showOpenDialog','showMessageBox','showMessageBoxSync']){
    api[key]=(owner,opts)=>{
      if(!en)return system[key](owner,opts);
      const options={...opts};
      for(const key of ['title','message','detail','buttonLabel'])if(key in options)options[key]=text(options[key]);
      if(opts.buttons)options.buttons=opts.buttons.map(text);
      if(opts.filters)options.filters=opts.filters.map(f=>({...f,name:text(f.name)}));
      return system[key](owner,options);
    }
  }
  return api;
}
module.exports={wrapped,text,set:value=>{en=value==='en'},isEnglish:()=>en};

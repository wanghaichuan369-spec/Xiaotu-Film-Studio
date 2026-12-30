import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [plugin,source,dest,ico]=process.argv.slice(2);
const RE=await import(pathToFileURL(path.resolve(plugin,'dist/index.js')).href);
const exe=RE.NtExecutable.from(fs.readFileSync(source),{ignoreCert:true});
const res=RE.NtExecutableResource.from(exe);
const icon=RE.Data.IconFile.from(fs.readFileSync(ico));
for(const group of RE.Resource.IconGroupEntry.fromEntries(res.entries)){
  RE.Resource.IconGroupEntry.replaceIconsForResource(res.entries,group.id,group.lang,icon.icons.map(item=>item.data));
}
for(const info of RE.Resource.VersionInfo.fromEntries(res.entries)){
  for(const lang of info.getAllLanguagesForStringValues()){
    info.setStringValues(lang,{FileDescription:'洗小土影视工作台',ProductName:'洗小土影视工作台',
      InternalName:'XiXiaoTuStudio',OriginalFilename:'洗小土影视工作台.exe',CompanyName:'洗小土影视工作台',
      FileVersion:'2.7.0.28',ProductVersion:'2.7.0.28'});
  }
  info.setFileVersion(2,7,0,28);info.setProductVersion(2,7,0,28);
  info.outputToResourceEntries(res.entries);
}
res.outputResource(exe);
fs.writeFileSync(dest,Buffer.from(exe.generate()));
const check=RE.NtExecutableResource.from(RE.NtExecutable.from(fs.readFileSync(dest)));
const version=RE.Resource.VersionInfo.fromEntries(check.entries)[0];
if(version.getStringValues(version.getAllLanguagesForStringValues()[0]).ProductName!=='洗小土影视工作台')throw Error('Windows 文件版本资源写入失败。');

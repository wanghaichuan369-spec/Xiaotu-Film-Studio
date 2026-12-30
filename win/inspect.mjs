import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const deps=process.env.STUDIO_WIN_DEPS||fileURLToPath(new URL('./dependencies',import.meta.url));
const RE=await import(pathToFileURL(path.resolve(deps,'crosswin/buildtools/node_modules/resedit/dist/index.js')).href);
const sizes=[16,24,32,48,64,96,128,256];
const sourceIcon=size=>fs.readFileSync(new URL('./icons/icon_'+size+'x'+size+'.png',import.meta.url));
const ico=fs.readFileSync(new URL('./studio.ico',import.meta.url));
assert.equal(ico.readUInt16LE(4),sizes.length);
for(const [i,side] of sizes.entries()){
 const slot=6+i*16;
 assert.equal(ico[slot]||256,side);
 assert.equal(ico[slot+1]||256,side);
 const length=ico.readUInt32LE(slot+8),offset=ico.readUInt32LE(slot+12);
 assert(ico.subarray(offset,offset+length).equals(sourceIcon(side)),'ICO payload '+side);
}
for(const file of process.argv.slice(2)) {
 const pe=RE.NtExecutable.from(fs.readFileSync(file),{ignoreCert:true});
 const r=RE.NtExecutableResource.from(pe);
 const vi=RE.Resource.VersionInfo.fromEntries(r.entries)[0];
 const metadata=vi.getStringValues(vi.getAllLanguagesForStringValues()[0]);
 assert.equal(metadata.ProductName,'洗小土影视工作台');
 assert.equal(metadata.FileVersion,'2.7.0.28');
 const groups=RE.Resource.IconGroupEntry.fromEntries(r.entries);
 assert(groups.length>0);
 for(const group of groups){
   const icons=group.getIconItemsFromEntries(r.entries);
   assert.deepEqual(icons.map(icon=>icon.width||256).sort((a,b)=>a-b),sizes);
 }
 const items=r.entries.filter(item=>item.type===3);
 assert(items.length>=sizes.length);
 for(const item of items){
   const png=Buffer.from(item.bin),side=png.readUInt32BE(16);
   assert(sizes.includes(side)&&png.equals(sourceIcon(side)),'PE icon payload '+side);
 }
 console.log(file,metadata.ProductName,metadata.FileVersion,'verified original PNG icon sizes',sizes.join(','));
}

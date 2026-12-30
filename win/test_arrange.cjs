'use strict';
// Run just the isolated layout and history functions as written. No browser or user data.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=path.join(__dirname,process.argv.includes('--release')?'release/modules/Canvas/ui':'../modules/Canvas/ui');
const js=fs.readFileSync(path.join(src,'canvas.js'),'utf8');
const html=fs.readFileSync(path.join(src,'index.html'),'utf8');
assert.match(html,/data-action="layout"[^>]*>.*一键整理/);
const funcs=(a,b)=>{
 const start=js.indexOf('function '+a+'('),stop=js.indexOf('function '+b+'(',start);
 assert(start>=0&&stop>start,a);return js.slice(start,stop);
};
const ctx={selected:new Set(['a']),edgeId:'',groupId:'',mediaLead:'a',armed:null,fieldEdit:null,undoStack:[],redoStack:[],dragging:null,projectSwitch:false,
 paintViewport(){},render(){},mark(){},toast(){},busy(){return false},closeMenu(){},prune(){},surface:{escape(){}},nodeHeight:n=>n.height||180,
 clamp:(n,l,r)=>Math.min(r,Math.max(l,n)),safeViewport:()=>({width:860,height:440,left:50,top:96})};
vm.runInNewContext(funcs('snapshot','fieldCheckpoint')+funcs('undo','prune')+funcs('bounds','zoomAt')+funcs('arrangePlan','selectionData'),ctx);
const nodes=['video','image','audio','text','script','file','image'].map((type,i)=>({type,id:String.fromCharCode(97+i),title:'标题'+i,text:'正文'+i,
 assetId:'保持原值'+i,x:(i%3)*17,y:(i%2)*-24,height:159+14*i}));
const edges=['eb','db','ba','ca'].map(([from,to],i)=>({from,to,id:'wire'+i}));
const groups=[{id:'g',name:'原有分组',nodeIds:['d','e','b']}];
const graph=ctx.graph={nodes,edges,groups,studio:{timeline:{frames:[1,2,3]}},viewport:{x:13,y:34,zoom:1.28}};
const original=JSON.stringify(graph),before=JSON.parse(original);
function verify(list){
 for(let i=0;i<list.length;i++){
  const a=list[i];assert(Number.isFinite(a.x)&&Number.isFinite(a.y));
  for(const b of list.slice(i+1))assert(a.x+244<=b.x||b.x+244<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'overlap '+a.id+' / '+b.id);
 }
}
ctx.layout();verify(nodes);
assert.equal(ctx.undoStack.length,1);
assert.deepEqual(before.groups,graph.groups);assert.deepEqual(before.edges,graph.edges);
assert.deepEqual(before.studio.timeline,graph.studio.timeline);
for(const [i,n] of nodes.entries()){
 const {x,y,...preserved}=before.nodes[i];
 assert.deepEqual(n,{...preserved,x:n.x,y:n.y});
}
const {layoutOrder:order}=graph.studio;
assert.equal(order.length,nodes.length);assert.equal(new Set(order).size,nodes.length);
for(const {from,to} of edges){assert(order.indexOf(from)<order.indexOf(to));assert(nodes.find(n=>n.id===from).x<nodes.find(n=>n.id===to).x);}
const members=nodes.filter(n=>groups[0].nodeIds.includes(n.id));
const l=Math.min(...members.map(n=>n.x))-16,t=Math.min(...members.map(n=>n.y))-38;
const r=Math.max(...members.map(n=>n.x+244))+16,bottom=Math.max(...members.map(n=>n.y+n.height))+12;
for(const n of nodes.filter(n=>!members.includes(n)))assert(n.x>=r||n.y>=bottom||n.x+244<=l||n.y+n.height<=t);
const sorted=JSON.stringify(graph);
ctx.layout();assert.equal(ctx.undoStack.length,1);assert.equal(JSON.stringify(graph),sorted);
ctx.undo(false);assert.equal(JSON.stringify(graph),original);
ctx.undo(true);assert.equal(JSON.stringify(graph),sorted);
const detached=ctx.arrangePlan(nodes,[],[],ctx.nodeHeight);
assert.equal(detached.map(n=>n.id).join(''),'edfbgca');
for(let i=1;i<=150;i++){
 const list=Array.from({length:i},(_,index)=>({...nodes[index%nodes.length],id:index+'',height:100+(index*77)%320}));
 const links=list.flatMap((n,j)=>j?[{from:Math.floor((j+1)/3)+'',to:n.id}]:[]);
 if(i%2===0)links.push({from:list[i-1].id,to:'0'});
 const groups=[];
 for(let j=2;j<i-8;j+=13)groups.push({id:j,nodeIds:list.slice(j,j+5).map(n=>n.id)});
 const plan=ctx.arrangePlan(list,links,groups,ctx.nodeHeight);
 assert.equal(new Set(plan.map(p=>p.id)).size,i);
 const ordered=plan.map(p=>({...list[+p.id],...p}));
 verify(ordered);
}
const many=Array.from({length:12000},(_,i)=>({id:String(i),x:0,y:0,type:'text'}));
const chain=many.slice(1).map((n,i)=>({from:String(i),to:n.id}));
assert.equal(ctx.arrangePlan(many,chain,[],ctx.nodeHeight).length,many.length);
console.log('PASS layout, titles and sources, groups, links, numbering, view undo/redo, repeat, cycles, 150 mixed cases, 12000-node chain.');

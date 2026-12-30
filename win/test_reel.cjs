'use strict';
// Exercise the real home panel with a fully synthetic DOM and an audio element
// that never talks to devices. There is no renderer, account or internet client.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,process.argv.includes('--release')?'release/modules/Library/ui':'../modules/Library/ui');
const source=fs.readFileSync(path.join(root,'reel.js'),'utf8');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const all=new Map(),played=[],grants=[],saved=[];
let denied=false,open=false;
class E{
 constructor(tag='div'){
   this.tagName=tag.toUpperCase();this.dataset={};this.hidden=false;this.children=[];this.textContent='';this.currentTime=0;this.paused=true;
   this.isConnected=true;this.listeners={};this.attrs={};this.style={setProperty(){}};this.offsetWidth=0;this.className='';
   const set=new Set();this.classList={add:c=>set.add(c),remove:c=>set.delete(c),contains:c=>set.has(c),
     toggle(c,v){if(v)set.add(c);else set.delete(c)}};
 }
 setAttribute(k,v){this.attrs[k]=String(v)}
 set innerHTML(value){assert.equal(typeof value,'string');assert(!value.includes('[object SVGSVGElement]'));this.html=value}
 get innerHTML(){return this.html||''}
 getAttribute(k){return this.attrs[k]}
 removeAttribute(k){delete this[k]}
 append(...list){for(const el of list){this.children.push(el);if(typeof el==='object')el.parentElement=this}}
 replaceChildren(...list){this.children=[];this.append(...list)}
 click(){return this.onclick?.({target:this})}
 addEventListener(k,v){this.listeners[k]=v}
 focus(){}
 close(){open=false;this.open=false;this.onclose?.()}
 showModal(){open=this.open=true}
 remove(){this.isConnected=false;if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(x=>x!==this)}
 play(){played.push(this);if(denied)return Promise.reject(Object.assign(new Error('fixture'),{name:'NotAllowedError'}));this.paused=false;this.onplaying?.();return Promise.resolve()}
 pause(){this.paused=true}
 load(){this.released=true}
}
class SVGSVGElement extends E{
 constructor(name){super('svg');this.name=name;this.namespaceURI='http://www.w3.org/2000/svg'}
 toString(){return '[object SVGSVGElement]'}
}
const get=id=>{if(!all.has(id))all.set(id,new E());return all.get(id)};
const document=Object.assign(new E(),{body:new E('body'),getElementById:get,createElement:k=>new E(k),
 querySelector:s=>s==='dialog[open]'&&open?get('dialog'):null,querySelectorAll:()=>[]});
document.body.dataset.view='stage';
const window=new E();
const vars={window,document,innerWidth:1250,MutationObserver:class{observe(){}},ResizeObserver:class{observe(){}},setTimeout,clearTimeout,
 cancelAnimationFrame(){},requestAnimationFrame(){return 0},structuredClone,console,URLSearchParams,Option:class{constructor(text,value){this.text=text;this.value=value}}};
const file=(kind,id)=>({id,name:id+'.'+({audio:'wav',video:'mp4',image:'png'}[kind]),kind,mtime:100,size:1024});
const first=file('audio','sample1'),second=file('audio','sample2');
let state={lanes:{image:[file('image','thumb')],video:[file('video','clip')],audio:[first,second],covers:[]},auto:[],mute:false,volume:27};
const api=async(url,data)=>{
 if(url==='/api/reel/volume'){
   assert.deepEqual(Object.keys(data).sort(),['mute','volume']);
   state={...state,mute:data.mute,volume:data.volume};
   return {ok:true};
 }
 if(url==='/api/reel'){
   if(data){
     saved.push(data);
     state={...state,mute:data.mute,volume:data.volume};
   }
   return structuredClone(state);
 }
 if(url==='/api/reel/files'){
   assert.deepEqual(Array.from(data.ids),['override','newpic','newclip']);
   return {items:[file('audio','override'),file('image','newpic'),file('video','newclip')]};
 }
 if(url.startsWith('/api/search?'))return {items:[],total:0};
 throw Error('Unexpected endpoint '+url);
};
(async()=>{
 vm.runInNewContext(source,vars);
 const app=window.workReel;
 app.init({api,icon:name=>new SVGSVGElement(name),preview:()=>{},updateState:async()=>{},report:error=>{if(typeof error!=='string')throw error},bridge:{
  authorizeFiles:{postMessage:async input=>{grants.push(input);return {ok:true,id:'override',ids:['override','newpic','newclip'],count:3,skipped:0}}}
 }});
 await app.reload();assert.equal(played.length,0);
 const music=get('musicLine'),mute=get('musicMute'),trail=get('audioTrail');
 assert(mute.children[0] instanceof SVGSVGElement);
 assert(get('videoReel').children.at(-1).children[0] instanceof SVGSVGElement);
 assert(get('videoReel').children[0].children.at(-1).children[0] instanceof SVGSVGElement);
 const enter=async (p,t=390)=>{music.onpointerenter({pointerType:p});await wait(t)};
 music.onpointerenter({pointerType:'mouse'});music.onpointerleave();await wait(395);assert.equal(played.length,0);
 await enter('touch');assert.equal(played.length,0);
 await enter('mouse');
 const initial=played.at(-1);
 assert.equal(initial.tagName,'AUDIO');assert(!initial.paused);assert(!initial.muted);assert.equal(initial.volume,.27);assert.match(initial.src,/^\/preview\/sample[12]$/);
 const start=initial.src;music.onpointerleave();
 assert(initial.released&&initial.paused&&!initial.isConnected&&initial.src===undefined);
 await enter('mouse');assert.notEqual(played.at(-1).src,start);
 window.listeners.blur();assert(played.at(-1).released);
 await enter('mouse');document.hidden=true;document.listeners.visibilitychange();assert(played.at(-1).released);
 document.hidden=false;const count=played.length;
 await mute.click();await enter('mouse');assert.equal(played.length,count);assert(state.mute);
 assert.equal(saved.length,0);
 await mute.click();denied=true;await enter('mouse');assert.match(trail.textContent,/点按|点击/);
 denied=false;music.click();assert(!played.at(-1).paused);document.listeners.keydown({key:'Escape'});assert(played.at(-1).released);
 const card=get('videoReel').children[0];
 card.onpointerenter({pointerType:'mouse'});await wait(245);
 const video=played.at(-1);assert.equal(video.tagName,'VIDEO');assert(video.muted);assert.equal(video.src,'/preview/clip');
 card.onpointerleave();assert(video.released&&video.paused&&!video.src);
 get('editReel').click();assert(open);
 await get('reelFiles').click();
 assert.deepEqual(grants,[null]);
 assert.match(get('reelMessage').textContent,/3/);
 get('reelTabs').children.find(x=>x.dataset.kind==='audio').click();
 assert(get('reelSelection').children[0].children[0] instanceof SVGSVGElement);
 assert(!get('reelVolume').hidden);
 get('reelLevel').oninput({target:{value:'32'}});
 await get('saveReel').click();assert(!open);
 assert.equal(saved.at(-1).volume,32);
 const current=saved.at(-1).lanes;
 assert.equal(current.image.join(','),'newpic');
 assert.equal(current.video.join(','),'newclip');
 assert.equal(current.audio.join(','),'override');
 console.log('PASS customize button, native selection, lane assignment, volume and save.');
 app.stop();console.log('PASS home hover delay, no touch autoplay, randomized preview, per-player volume, muted clip, denied playback fallback and cleanup.');
})().catch(e=>{console.error(e);process.exitCode=1});

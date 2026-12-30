'use strict';
// Offline contract test: render the real Study cards and capture both native
// bridge calls without opening any external views or using a signed-in profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const ui = process.argv[2] || path.join(root, 'modules/Study/ui');
const read = file => fs.readFileSync(path.join(ui,file),'utf8');
const sites = JSON.parse(read('sites.json'));
const script = read('app.js');
const start = script.indexOf('window.StudioStudy=');
assert(start >= 0);
const additions = new Map([
  ['WorkRally','https://workrally.qq.com/'],
  ['MOKE AIGC','https://www.mokeaigc.ai/']
]);
const endpoints = sites.map(s => new URL(s.url));
assert.equal(new Set(endpoints.map(url=>url.href)).size,sites.length);
assert(endpoints.every(url=>url.protocol==='https:'&&!url.username&&!url.password));

class Element {
  constructor() { this.children=[];this.dataset={};this.value=''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children=nodes; }
  setAttribute(key,val) { this[key]=val; }
}
async function test(platform) {
  const filter=new Element(),grid=new Element(),query=new Element(),label=new Element();
  const elements={'#onlineFilter':filter,'#onlineSites':grid,'#onlineQuery':query,'.online-tools label':label};
  const opened=[];
  const send=async data=>{opened.push(data);return {ok:true}};
  const window=platform==='macOS'?{webkit:{messageHandlers:{studyWeb:{postMessage:send}}}}:{studyWeb:{open:send}};
  vm.runInNewContext(script.slice(start),{
    window,document:{createElement:()=>new Element()},Option:Element,URL,
    $:key=>elements[key],title:()=>'',icons:()=>'',notify:message=>assert.fail(message),
    json:async url=>{assert.equal(url,'/api/subtitles/mode');return {mode:'off'}}
  });
  window.StudioStudy.draw(new Element(),sites);
  const cards=()=>grid.children.filter(g=>g.className==='study-links').flatMap(g=>g.children);
  assert.equal(cards().length,sites.length);
  assert.equal(opened.length,0);
  filter.children.find(b=>b.dataset.group==='提示词与工具').onclick();
  for(const [title,url] of additions){
    const card=cards().find(c=>c.title===url);
    assert.equal(card.children[0].children[0].textContent,title);
    for(const needle of [title.toLowerCase(),new URL(url).hostname]){
      query.value=needle;query.oninput();
      assert.equal(cards().length,1);
      assert.equal(cards()[0].title,url);
    }
    await cards()[0].onclick();
    assert.equal(opened.at(-1).url,url);
    assert.equal(opened.at(-1).mode,'off');
    query.value='';query.oninput();
  }
  assert.equal(opened.length,2);
  console.log(platform,sites.length,'sites; filters, name/domain search, opt-in navigation OK');
}
(async()=>{await test('macOS');await test('Windows')})().catch(e=>{console.error(e);process.exitCode=1});

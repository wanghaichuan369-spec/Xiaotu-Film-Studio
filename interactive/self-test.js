'use strict';
// Offline checks. Only the model and engine run; UI scripts are syntax-checked.
const assert=require('node:assert/strict');
const {Script}=require('node:vm');
const {webcrypto}=require('node:crypto');
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const {page,core,player,style}=require('./build.js');
require('./model.js');
require('./portable.js');
const engine=require('./core.js');
const M=globalThis.StoryModel;

function checkPage(html) {
  const scripts=[...html.matchAll(/<script(?: [^>]+)?>([\s\S]*?)<\/script>/g)];
  assert(scripts.length>=3);
  for(const [tag,source] of scripts){
    if(!tag.includes('application/json'))new Script(source);
  }
  assert.doesNotMatch(html,/data:(?:image|video|audio)\/[\w+.-]+;base64,[A-Za-z0-9+/=]{120,}/i);
}
checkPage(page);
assert(page.includes('useRecord(r||{p:M.sample()})'));
assert(page.includes('新建文字示例副本'));
const project=M.check(M.sample());
const next=M.sample();
assert.notEqual(project.id,next.id);
assert(project.nodes.every(node=>!next.nodes.some(other=>other.id===node.id)));
assert.equal(project.assets.length,0);
assert.equal(project.nodes.length,4);
assert.deepEqual(engine.validate(project),[]);

function walkBothRoutes(story) {
  const coverage=engine.emptyCoverage();
  for(let index=0;index<2;index++){
    const session=engine.create(story,{coverage});
    assert.equal(session.node.type,'story');
    assert(session.choose(session.node.exits[0].id));
    assert.equal(session.node.type,'choice');
    assert(session.choose(session.node.exits[index].id));
    assert.equal(session.node.type,'ending');
    assert.equal(session.node.id,story.nodes[index+2].id);
  }
  assert.equal(engine.report(story,coverage).endings.hit,2);
}
walkBothRoutes(project);
project.title='测试副本 <场次>';
project.nodes[0].text='修改开场，保留字面量 </script>';
const editable=M.check(JSON.parse(JSON.stringify(project)));
assert.deepEqual(editable,project);
const film=globalThis.OfflineFilm(editable,core,player,style);
checkPage(film);
const saved=JSON.parse(film.match(/<script id="story" type="application\/json">([\s\S]*?)<\/script>/)[1]);
assert.deepEqual(saved,project);
walkBothRoutes(saved);
console.log('PASS: media-free editor, independent starter IDs, both endings, JSON round-trip and offline HTML export.');

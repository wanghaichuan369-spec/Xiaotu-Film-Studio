'use strict';
globalThis.OfflineFilm = function(project,core,player,style) {
  if(project.assets?.some(a=>typeof a.data!=='string'))throw Error('请通过工作台导出以嵌入二进制素材');
  const title=project.title.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const data=JSON.stringify(project).replaceAll('<','\\u003c');
  const safeScript=s=>s.replace(/<\/script/gi,'<\\/script');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title}</title><style>body{margin:0;background:#0a1016}#screen{position:fixed;inset:0}</style>
<style>${style}</style><body><main id="screen"></main>
<script id="story" type="application/json">${data}</script>
<script>${safeScript(core)}</script><script>${safeScript(player)}</script>
<script>FilmPlayer.mount(document.getElementById("screen"),JSON.parse(document.getElementById("story").textContent),{debug:false});</script></body></html>`;
};

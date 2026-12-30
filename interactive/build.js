'use strict';
const fs=require('node:fs'), path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const core=['captions.js','combat.js','core.js'].map(read).join('\n'), player=read('clocked-audio.js')+'\n'+read('mixer.js')+'\n'+read('player.js'), style=read('player.css')+'\n'+read('combat.css');
// The editor and its starter project are entirely local, with no media payload.
const scripts=['model.js','portable.js','tracker.js','vad.js','icons.js','storage.js','canvas.js','inspector.js','library.js','audioeditor.js','hoteditor.js','caption-editor.js','cut-editor.js','guide.js','lesson.js','editor.js'];
const editor=scripts.map(read).join('\n');
const safe=s=>s.replace(/<\/script/gi,'<\\/script');
const page=`<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'">
<title>洗小土互动影游</title>
<style id="playerStyle">${style}</style><style>${['studio.css','sequence.css','audioeditor.css','hoteditor.css','caption-editor.css','cut-editor.css','guide.css','lesson.css','graphite.css','inspector-studio.css','library-studio.css'].map(read).join('\n')}</style></head>
<body><div id="app"></div><div id="floating"></div><dialog id="modal"></dialog>
<div id="notice" role="status"></div><div id="screen" hidden></div>
<input id="pickJSON" type="file" accept=".json" hidden>
<input id="pickMedia" type="file" multiple hidden>
<script id="engine">${safe(core)}</script><script id="playerScript">${safe(player)}</script>
<script>(()=>{'use strict';\n${safe(editor)}\n})();</script></body></html>`;
if (require.main===module) {
  const out=path.resolve(__dirname,'..','modules','Interactive','ui');
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'index.html'),page,'utf8');
  console.log('Built modules/Interactive/ui/index.html');
} else {
  module.exports={page,core,player,style};
}

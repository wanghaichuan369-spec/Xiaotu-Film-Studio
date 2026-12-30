// The same 24 unit grid is used for controls, story types and ports.
const paths={
  plus:'M12 5v14M5 12h14',minus:'M5 12h14', x:'M6 6l12 12M6 18L18 6',
  down:'M6 9l6 6 6-6', right:'M9 6l6 6-6 6',left:'M15 6l-6 6 6 6',arrow:'M4 12h15m-6-6 6 6-6 6',
  check:'M4 12l5 5L20 6', ok:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7.5 12l3 3 6-6',
  cloud:'M7 18H6a4 4 0 1 1 0-8 6 6 0 0 1 12-1 4.5 4.5 0 0 1 0 9h-1M9 16l2 2 4-5',
  book:'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5Q18 3 12 6v14',
  folder:'M2 7V5q0-1 2-1h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V7h10',
  grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  canvas:'M2 9h7v6H2zM15 3h7v6h-7zM15 15h7v6h-7zM9 12h3M15 6h-3v12h3',
  library:'M4 4v16M8 4v16M12 4v16m4-15 4 14',image:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zM3 17l5-5 4 4 4-5 5 6M12 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  chart:'M4 4v16h17M9 15v-4m5 4V5m5 10V9',
  scan:'M3 9V5q0-2 2-2h4m6 0h4q2 0 2 2v4m0 6v4q0 2-2 2h-4m-6 0H5q-2 0-2-2v-4M7 12l3 3 7-7',
  play:'M6 4v16l14-8z',upload:'M4 14v5q0 2 2 2h12q2 0 2-2v-5M12 15V3M7 8l5-5 5 5',download:'M4 15v4q0 2 2 2h12q2 0 2-2v-4M12 3v12m-5-5 5 5 5-5',
  undo:'M4 11l5-5m-5 5 5 5m-5-5h11q5 0 5 7',redo:'M20 11l-5-5m5 5-5 5m5-5H9q-5 0-5 7',
  film:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2zM7 4v16M17 4v16M3 9h4m-4 6h4M17 9h4m-4 6h4',
  speech:'M21 12q0 8-9 8-2 0-4-1l-5 2 1-5Q2 14 3 10q1-7 9-7 9 0 9 9zM8 10h8m-8 4h5',
  fork:'M3 12h5q4 0 4-4V7q0-2 3-2h5m-3-3 3 3-3 3M8 12q4 0 4 4v1q0 2 3 2h5m-3-3 3 3-3 3',
  diamond:'M12 2l10 10-10 10L2 12zM12 8v5m0 3h.01',search:'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 5 5',
  bolt:'M14 2 4 14h7l-1 8 10-13h-7z',jump:'M4 18v-4q0-6 6-6h9m-5-5 5 5-5 5M20 16v5',
  flag:'M5 22V4q4-2 8 0t7 0v10q-4 2-7 0t-8 0',
  trash:'M3 6h18m-12 0V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  copy:'M8 8h12v13H8zM4 16V3h12',edit:'M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4',
  more:'M4 12h.2m7.8 0h.2m7.8 0h.2',list:'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  fit:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 9h8v6H8z',
  target:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0zM2 12h4m12 0h4M12 2v4m0 12v4M10 12h4',
  time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3h.01',
  sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
  hand:'M7 12V6a1.5 1.5 0 1 1 3 0v5-7a1.5 1.5 0 1 1 3 0v7-6a1.5 1.5 0 1 1 3 0v7-4a1.5 1.5 0 1 1 3 0v7q0 6-6 6H11q-3 0-5-4l-3-5q-1-3 2-2l2 2z',
  pointer:'M5 3l15 10-7 1-4 6z', lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',
  save:'M4 3h12l5 5v13H3V3zM8 3v6h7V3M7 21v-7h10v7',
  person:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21q0-6 8-6t8 6',
  map:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16M15 5v16',
  pin:'M20 10q0 5-8 12-8-7-8-12a8 8 0 1 1 16 0zM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  sound:'M9 17V5l11-2v12M9 17a3 3 0 1 1-3-3h3M20 15a3 3 0 1 1-3-3h3',
  collapse:'M3 4h18v16H3zM10 4v16', warn:'M12 3 2 21h20zM12 10v4m0 3h.01',
  stack:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5'
};
function icon(name,size=17) {
  const d=paths[name]||globalThis.FilmCore?.actionPaths?.[name]||paths.grid;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${name==='play'?'currentColor':'none'}" stroke="currentColor" stroke-width="${name==='more'?3.6:1.75}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}
function actionBadge(code,size=15){
  if(!code||code==='none')return '';
  const d=globalThis.FilmCore?.actionPaths?.[code];
  if(d)return `<span class="act-badge" aria-hidden="true"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg></span>`;
  const esc=String(code).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  return `<span class="act-badge act-glyph" aria-hidden="true">${esc}</span>`;
}
globalThis.actionBadge=actionBadge;

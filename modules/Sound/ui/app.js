'use strict';

const $ = (id) => document.getElementById(id);
const audio = $('audio');
const number = new Intl.NumberFormat('zh-CN');
const fmt = (n) => number.format(Number(n) || 0);
const text = (v) => (v == null ? '' : Array.isArray(v) ? v.filter(Boolean).join(' · ') : String(v));
const esc = (v) =>
  text(v).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const icon = (n) =>
  '<svg class="ic" aria-hidden="true"><use href="/icons.svg#i-' + n + '"></use></svg>';
const valid = (n) => n != null && n !== '' && Number.isFinite(Number(n));
const durationText = (n) => {
  if (!valid(n) || n < 0) return '—';
  const sec = Math.floor(n),
    hr = Math.floor(sec / 3600),
    min = Math.floor((sec % 3600) / 60);
  return (hr ? hr + ':' + String(min).padStart(2, '0') : min) + ':' + String(sec % 60).padStart(2, '0');
};
const clipTime = (n) => {
  if (!valid(n) || Number(n) < 0) return '—';
  if (Number(n) < 10) return Number(n).toFixed(2) + ' s';
  return durationText(n);
};
const transportTime = (n, duration) => {
  if (duration > 0 && duration < 10) return Math.max(0, Number(n) || 0).toFixed(2) + ' s';
  return durationText(n);
};
const byteText = (n) => {
  if (!valid(n)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Number(n),
    i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return value.toFixed(i ? 1 : 0) + ' ' + units[i];
};
const filenameOf = (item) => item.filename || text(item.rel).split('/').pop() || '未命名素材';
const titleOf = (item) => item.title || filenameOf(item);
const stripExtension = (x) => text(x).replace(/\.[^./]{1,7}$/, '');
const nativeDrag = (item) =>
  ' data-asset-id="' + esc(item.id) + '" data-native-drag="' +
  esc(pathOf(item)) +
  '"' +
  (window.webkit?.messageHandlers?.mediaDrag || window.soundDesk?.chooseFolder
    ? ' draggable="true" title="拖到剪辑软件以导入原文件"'
    : '');
const idOf = (item) => (item ? String(item.id) : '');
const rootPath = () => text(stats && stats.root).replace(/\/$/, '');
const pathOf = (item) => {
  if (item.path) return item.path;
  const root = sourceFor(item.sourceId ?? 'original')?.path || rootPath();
  if (!root) return item.rel;
  const sep = root.includes('\\') ? '\\' : '/';
  return root.replace(/[\\/]+$/, '') + sep + text(item.rel).split('/').join(sep);
};
const itemUrl = (id, tail = '') => '/api/items/' + encodeURIComponent(id) + tail;
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const query = {
  q: '',
  source: '',
  folder: '',
  kind: '',
  scene: '',
  category: '',
  subcategory: '',
  durationMin: '',
  durationMax: '',
  confidence: '',
  favorite: '',
  sort: 'recommended',
  page: 1,
  pageSize: 60
};
let stats = null,
  rows = [],
  resultCount = 0,
  selected = null,
  listReq = null,
  detailReq = null,
  waveReq = null;
let queryDelay = 0,
  toastTimer = 0,
  loading = false,
  mediaId = '',
  pendingTime = 0,
  seekDragging = false,
  frame = 0,
  lastStatus = '';
let waveAttempt = '',
  currentOverview = null,
  triedTranscode = false;
let playMode = 'sequential';
let wantsPlayback = false;
let playRequest = 0;
let navigation = null;
let deferredAdvance = false;
let displayedScope = '';
let displayedPage = 1;
let shuffleSession = null;
let consecutiveErrors = 0;
let modeSave = Promise.resolve();
const failedItems = new Set();
const openGroups = new Set(),
  notes = new Map(),
  favoriteQueue = new Map();
const revisionDrafts = new Map(window.soundRevisionDrafts || []),
  restoringUndo = new Map(),
  revisionsSaving = new Set();
const put = (id, value) => {
  $(id).textContent = value;
};
const meaningful = (v) => valid(v) && Number(v) > 0;
let sources = [];
let folderRequest = null;
let browseFolders = false;
let scanStatus = null;
let pendingImport = null;
let importStarting = false;
let statusPoll = null;
let statusInFlight = false;
let statusGeneration = 0;
let facetRequest = 0;
let indexNeedsRefresh = false;
const sourceFor = (id) => sources.find((source) => String(source.id) === String(id));
const sourceAvailable = (item) => {
  if (item?.embeddedSource) return true;
  const id = item?.sourceId ?? 'original';
  return (sourceFor(id)?.online ?? item?.sourceOnline ?? (id === 'original' ? stats?.rootOnline : true)) !== false;
};

async function api(url, opts = {}) {
  const response = await fetch(url, { cache: 'no-store', ...opts });
  let data = null;
  if ((response.headers.get('content-type') || '').includes('json')) data = await response.json();
  else if (response.ok && response.status !== 204) {
    const body = await response.text();
    if (body) {
      try {
        data = JSON.parse(body);
      } catch {
        throw new Error('素材服务返回了无法解析的数据');
      }
    }
  }
  if (!response.ok)
    throw new Error(text(data?.error || data?.message) || '读取失败（' + response.status + '）');
  return data;
}
function notify(message, hold = 3000) {
  clearTimeout(toastTimer);
  put('toast', message);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => {
    $('toast').hidden = true;
  }, hold);
}
function connection(state, label) {
  $('connection').className = state;
  put('connection', label);
}
function errorView(title, message, action, button) {
  return (
    '<div class="empty">' +
    icon('headphones') +
    '<strong>' +
    esc(title) +
    '</strong>' +
    esc(message) +
    '<br><button class="mini-btn" data-action="' +
    action +
    '">' +
    esc(button) +
    '</button></div>'
  );
}
function setOptions(id, entries) {
  const sel = $(id),
    value = query[id];
  sel.length = 1;
  for (const entry of entries || []) if (entry.name) sel.add(new Option(entry.name, entry.name));
  if (value && !Array.from(sel.options).some(option => option.value === value)) sel.add(new Option(value, value));
  sel.value = value;
}
function kindIcon(kind) {
  if (/配乐|音乐|乐曲|BGM|旋律|歌曲|乐器/i.test(kind)) return 'music';
  if (/人声|对白|旁白|语言/.test(kind)) return 'microphone';
  if (/环境|氛围|自然/.test(kind)) return 'wind';
  return 'wave-square';
}
function renderNav() {
  if (!stats) return;
  const current = !query.favorite && !query.category && !query.source;
  const favoriteCount = Number(stats.favoriteCount);
  $('collections').innerHTML =
    '<button data-nav="all" class="nav-link ' +
    (current ? 'active' : '') +
    '">' +
    icon('library') +
    '<span>全部素材</span><span class="count">' +
    fmt(stats.globalTotal ?? stats.total) +
    '</span></button>' +
    '<button data-nav="fav" class="nav-link ' +
    (query.favorite ? 'active' : '') +
    '">' +
    icon('bookmark') +
    '<span>我的收藏</span><span class="count">' +
    (Number.isFinite(favoriteCount) ? fmt(favoriteCount) : '') +
    '</span></button>';
  const tree = stats.tree || [];
  put('categoryLabel', query.source ? '当前来源分类' : '全库分类');
  put('categoryCount', tree.length);
  $('categories').innerHTML = tree
    .map((entry, index) => {
      const active = query.category === entry.name,
        expanded = openGroups.has(entry.name);
      const children = entry.children || [];
      return (
        '<div class="cat-row">' +
        (children.length
          ? '<button class="twist" data-expand="' +
            index +
            '" aria-label="' +
            esc('展开或收起' + entry.name) +
            '" aria-expanded="' +
            expanded +
            '">' +
            icon('chevron-right') +
            '</button>'
          : '<span class="twist"></span>') +
        '<button class="cat-entry ' +
        (active && !query.subcategory ? 'active' : '') +
        '" data-cat="' +
        index +
        '" title="' +
        esc(entry.name) +
        '">' +
        icon('folder') +
        '<span class="cat-name">' +
        esc(entry.name) +
        '</span><small class="count">' +
        fmt(entry.count) +
        '</small></button></div>' +
        (expanded && children.length
          ? '<div class="sublist">' +
            children
              .map(
                (sub, k) =>
                  '<button class="sub ' +
                  (active && query.subcategory === sub.name ? 'active' : '') +
                  '" data-parent="' +
                  index +
                  '" data-sub="' +
                  k +
                  '" title="' +
                  esc(sub.name) +
                  '"><span>' +
                  esc(sub.name) +
                  '</span><small>' +
                  fmt(sub.count) +
                  '</small></button>'
              )
              .join('') +
            '</div>'
          : '')
      );
    })
    .join('');
}
function renderFolderPath() {
  const el = $('folderPath'), source = sourceFor(query.source);
  el.hidden = !source;
  if (!source) { el.replaceChildren(); return; }
  let path = '';
  const crumbs = [{ name: source.name, path }];
  for (const part of query.folder.split('/').filter(Boolean)) {
    path += (path ? '/' : '') + part;
    crumbs.push({ name: part, path });
  }
  el.innerHTML = crumbs.map((entry, i) =>
    (i ? icon('chevron-right') : icon('folder-open')) +
    '<button data-crumb="' + esc(entry.path) + '" title="' + esc(entry.path || source.path) + '">' +
    esc(entry.name) + '</button>').join('') +
    '<button class="clear-location" data-clear-location aria-label="取消来源和目录筛选" title="取消目录筛选">' + icon('x') + '</button>';
}
function renderSourceList() {
  const source = sourceFor(query.source);
  $('sourceList').innerHTML = sources.map(s =>
    '<button class="nav-link source-link ' + (String(s.id) === query.source ? 'active' : '') +
    '" data-source="' + esc(s.id) + '" title="' + esc(s.path || s.name) + '">' + icon('library') +
    '<span>' + esc(s.name) + '</span><small class="count">' + (s.online === false ? '离线 · ' : '') + fmt(s.count) + '</small></button>'
  ).join('') || '<div class="folder-hint">暂无来源</div>';
  $('folderSection').hidden = !source;
  $('rescanSource').disabled = !source?.path || source.online === false || !!scanStatus?.running || importStarting;
}
async function loadSources() {
  const data = await api('/api/sources');
  sources = Array.isArray(data.sources) ? data.sources : [];
  renderSourceList();
  renderFolderPath();
}
async function loadFolders() {
  folderRequest?.abort();
  const source = sourceFor(query.source), pane = $('folderList');
  renderSourceList();
  if (!source || !browseFolders) { pane.replaceChildren(); return; }
  const controller = new AbortController();
  folderRequest = controller;
  const args = new URLSearchParams({ source: query.source, folder: query.folder });
  pane.innerHTML = '<div class="folder-hint">读取子目录…</div>';
  try {
    const data = await api('/api/folders?' + args, { signal: controller.signal });
    if (controller.signal.aborted) return;
    const folders = Array.isArray(data.folders) ? data.folders : [];
    const parent = query.folder.split('/').slice(0,-1).join('/');
    pane.innerHTML = (query.folder ? '<button class="folder-up" data-folder="' + esc(parent) + '">' + icon('chevron-left') + '上一级</button>' : '') +
      (folders.map(f =>
        '<button class="nav-link child-folder" data-folder="' + esc(f.path) + '" title="' + esc(f.path) + '">' +
        icon('folder') + '<span>' + esc(f.name) + '</span><small class="count">' + fmt(f.count) + '</small>' +
        icon('chevron-right') + '</button>').join('') || '<div class="folder-hint">当前层级没有子目录</div>');
  } catch (error) {
    if (!controller.signal.aborted) pane.innerHTML = '<div class="folder-hint">' + esc(error.message) + ' <button data-retry-folders>重试</button></div>';
  }
}
function navMode(folders, reload = true) {
  browseFolders = folders;
  $('folderPane').hidden = !folders;
  $('categoryPane').hidden = folders;
  $('categoryTab').setAttribute('aria-pressed', String(!folders));
  $('folderTab').setAttribute('aria-pressed', String(folders));
  if (reload) loadFolders();
}
function openSource(id, folder = '', reset = false) {
  if (!sourceFor(id)) return;
  navMode(true, false);
  const filters = reset ? { q:'', kind:'', scene:'', durationMin:'', durationMax:'', confidence:'' } : {};
  changeFilters({ source: String(id), folder, category:'', subcategory:'', favorite:'', ...filters });
}
function showImportDialog() {
  if (!$('importDialog').open) $('importDialog').showModal();
}
function importError(message) {
  put('importError', message || '');
  $('importError').hidden = !message;
}
function scanLabel(status) {
  const phases = {idle:'', starting:'正在准备扫描', queued:'等待扫描', walking:'正在扫描子目录', enumerating:'正在扫描子目录',
    discovering:'正在发现文件', scanning:'正在扫描', probing:'正在读取音频',
    classifying:'正在归类', indexing:'正在建立索引', committing:'正在保存索引', finalizing:'正在保存索引',
    done:'扫描完成', finished:'扫描完成', complete:'扫描完成', completed:'扫描完成',
    cancelled:'扫描已取消', canceled:'扫描已取消', cancelling:'正在取消扫描', error:'扫描失败', failed:'扫描失败'};
  const phase = text(status?.phase);
  return phases[phase] || (/[一-龥]/.test(phase) ? phase : status?.running ? '正在扫描' : '扫描完成');
}
function renderScan() {
  const status = scanStatus || {}, active = !!status.running;
  const hasRecord = active || !!status.root || (!!status.phase && status.phase !== 'idle');
  $('importFolder').disabled = active || importStarting;
  $('scanActivity').hidden = !hasRecord;
  $('scanActivity').classList.toggle('running', active);
  put('scanActivity', active ? '扫描中' : '扫描记录');
  $('cancelScan').hidden = !active;
  $('cancelScan').disabled = ['canceling','cancelling'].includes(status.phase);
  $('scanDetails').hidden = !hasRecord || !$('pathForm').hidden;
  if (hasRecord) {
    const label = scanLabel(status);
    put('scanPhase', label);
    put('scanRoot', text(status.root));
    $('scanRoot').title = text(status.root);
    const progress = $('scanProgress');
    progress.hidden = !active;
    if (Number(status.total) > 0) {
      progress.max = Number(status.total);
      progress.value = Number(status.processed) || 0;
    } else progress.removeAttribute('value');
    const details = [];
    if (active && status.processed != null) details.push('已处理 ' + fmt(status.processed) + (Number(status.total) > 0 ? ' / ' + fmt(status.total) : ''));
    for (const [key, name] of [['added','新增'],['updated','更新'],['unchanged','沿用索引'],['skipped','跳过'],['removed','移除']]) {
      if (status[key] != null && (!active || Number(status[key]))) details.push(name + ' ' + fmt(status[key]));
    }
    const errorCount = Array.isArray(status.errors) ? status.errors.length : Number(status.errors);
    if (errorCount) details.push('异常 ' + fmt(errorCount));
    put('scanNumbers', details.join(' · '));
    const diagnostics = Array.isArray(status.diagnostics)
      ? status.diagnostics.filter(entry => typeof entry === 'string' && !text(status.message).includes(entry))
      : [];
    put('scanMessage', [active && status.current, status.message, ...diagnostics.slice(0, 4)].filter(Boolean).join('\n'));
    $('viewSource').hidden = active || !sourceFor(status.sourceId);
  }
  renderSourceList();
}
async function loadFacets() {
  const request = ++facetRequest, source = query.source;
  const fresh = await api('/api/stats' + (source ? '?' + new URLSearchParams({source}) : ''));
  if (request !== facetRequest || source !== query.source) return;
  stats = fresh;
  setOptions('kind', stats.kinds);
  setOptions('scene', stats.scenes);
  syncFilters();
  syncSelectWidths();
  renderNav();
  diskState();
}
async function refreshIndex() {
  await Promise.all([loadSources(), loadFacets()]);
  await Promise.all([loadFolders(), loadRows({ preserveSelection: true })]);
  updateDeck();
}
function scheduleStatus(ms) {
  clearTimeout(statusPoll);
  statusPoll = setTimeout(checkScan, ms);
}
async function checkScan() {
  if (statusInFlight) return;
  statusInFlight = true;
  const generation = statusGeneration;
  try {
    const current = await api('/api/import/status');
    if (generation !== statusGeneration) return;
    const previous = scanStatus;
    scanStatus = current;
    if (current.running && previous?.revision !== current.revision) await refreshIndex();
    const finished = !current.running && (indexNeedsRefresh || !!previous?.running || !!pendingImport ||
      (previous?.revision != null && current.revision != null && previous.revision !== current.revision));
    renderScan();
    if (current.running) importError('');
    if (finished) {
      const requested = pendingImport;
      indexNeedsRefresh = true;
      await refreshIndex();
      pendingImport = null;
      indexNeedsRefresh = false;
      importError('');
      renderScan();
      if (requested && !requested.rescan && !wantsPlayback && requested.scope === scopeKey() &&
          sourceFor(current.sourceId) && !/error|failed|cancel|失败|取消/.test(current.phase || '')) {
        openSource(current.sourceId, current.folder || '', true);
      }
      if (!$('importDialog').open) notify(scanLabel(current) + (current.message ? ' · ' + current.message : ''));
    }
  } catch (error) {
    if (pendingImport || scanStatus?.running || indexNeedsRefresh) {
      importError('暂时无法读取扫描进度。' + error.message);
    }
  } finally {
    statusInFlight = false;
    scheduleStatus(pendingImport || scanStatus?.running || indexNeedsRefresh ? 1000 : 12000);
  }
}
async function startImport(path, rescan) {
  if (!path || importStarting || scanStatus?.running) return;
  importStarting = true;
  ++statusGeneration;
  importError('');
  $('pathForm').hidden = true;
  $('scanDetails').hidden = false;
  put('importTitle', '文件夹扫描');
  put('scanRoot', path);
  put('scanPhase','正在提交文件夹…');
  put('scanNumbers','');
  put('scanMessage','');
  $('viewSource').hidden = true;
  $('cancelScan').hidden = true;
  $('importFolder').disabled = true;
  showImportDialog();
  try {
    await api('/api/import', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({path}) });
    ++statusGeneration;
    pendingImport = { scope: scopeKey(), rescan };
    clearTimeout(statusPoll);
    await checkScan();
  } catch (error) {
    importError(error.message);
    $('scanDetails').hidden = true;
    $('pathForm').hidden = false;
    $('importPath').value = path;
    put('importTitle','刷新授权索引');
  } finally {
    importStarting = false;
    $('importFolder').disabled = !!scanStatus?.running;
    renderSourceList();
  }
}
function chooseImport() {
  const handler = window.webkit?.messageHandlers?.openLibrary;
  if (handler) handler.postMessage(null);
  else notify('请点击上方「本地素材」添加文件或文件夹。');
}

function syncFilters() {
  $('query').value = query.q;
  $('clearQuery').hidden = !query.q;
  $('searchHint').hidden = !!query.q;
  for (const id of ['kind', 'scene', 'confidence', 'sort']) {
    $(id).value = query[id];
    $(id).classList.toggle('active', !!query[id]);
  }
  $('length').value =
    query.durationMin || query.durationMax ? query.durationMin + ',' + query.durationMax : '';
  $('length').classList.toggle('active', !!$('length').value);
  $('clearFilters').hidden = !(
    query.q ||
    query.scene ||
    query.kind ||
    query.confidence ||
    $('length').value
  );
  const folderName = query.folder.split('/').filter(Boolean).pop();
  put('viewTitle', query.favorite ? '我的收藏' : query.subcategory || query.category || folderName || sourceFor(query.source)?.name || '全部素材');
  renderFolderPath();
}
function renderRows() {
  const picked = idOf(selected);
  $('list').innerHTML = rows
    .map((item, index) => {
      const id = idOf(item),
        active = id === picked,
        playing = active && mediaId === id && !audio.paused;
      const name = titleOf(item),
        filename = filenameOf(item),
        category = item.subcategory || item.category || '—';
      const description =
        stripExtension(filename) === stripExtension(name)
          ? [
              item.detail && item.detail !== name ? item.detail : '',
              item.format ? String(item.format).toUpperCase() : ''
            ]
              .filter(Boolean)
              .join(' · ')
          : filename;
      const fav = !!item.favorite;
      return (
        '<div role="listitem" class="item list-grid' +
        (active ? ' selected' : '') +
        '" data-index="' +
        index +
        '" aria-label="' +
        esc(name) +
        '" aria-current="' +
        active +
        '"><button data-rowplay="' +
        index +
        '" class="row-play" aria-label="' +
        esc((playing ? '暂停 ' : '试听 ') + name) +
        '" title="' +
        esc((playing ? '暂停 ' : '试听 ') + name) +
        '" ' +
        (item.playable === false || !sourceAvailable(item) ? 'disabled' : '') +
        '>' +
        icon(playing ? 'player-pause' : 'player-play') +
        '</button><div class="file-info"' +
        nativeDrag(item) +
        '><strong title="' +
        esc(name) +
        '">' +
        esc(name) +
        '</strong><small title="' +
        esc(filename) +
        '">' +
        esc(description || item.kind || '') +
        '</small></div><span class="category-col" title="' +
        esc(category) +
        '">' +
        esc(category) +
        '</span><span class="duration-col">' +
        clipTime(item.duration) +
        '</span><button type="button" class="locate-file" data-locate="' +
        index + '" aria-label="' + esc('定位原文件：' + filename) +
        '" title="' + esc(sourceAvailable(item) ? '在文件夹中选中 ' + filename : '请先接入素材盘') +
        '"' + (sourceAvailable(item) ? '' : ' disabled') + '>' +
        icon('folder-open') + '<span>定位原文件</span></button><button class="icon-btn fav ' +
        (fav ? 'active' : '') +
        '" data-favorite="' +
        index +
        '" aria-pressed="' +
        fav +
        '" aria-label="' +
        (fav ? '取消收藏' : '收藏') +
        '" title="' +
        (fav ? '取消收藏' : '收藏') +
        '">' +
        icon('bookmark') +
        '</button></div>'
      );
    })
    .join('');
  if (!rows.length) {
    const hasFilter =
      query.q ||
      query.kind ||
      query.scene ||
      query.confidence ||
      query.durationMin ||
      query.durationMax;
    if (!stats?.globalTotal) {
      $('list').innerHTML = errorView('音效库暂时为空', '请在「本地素材」添加音频文件或文件夹。', 'library', '管理素材授权');
      $('list').querySelector('button')?.addEventListener('click', chooseImport);
      return;
    }
    $('list').innerHTML = errorView(
      query.favorite && !hasFilter ? '还没有收藏' : '没有找到匹配的素材',
      query.favorite && !hasFilter
        ? '点击素材右侧的书签，收进这个列表。'
        : '更换关键词或放宽筛选条件。',
      hasFilter ? 'reset' : 'all',
      hasFilter ? '清除筛选' : '浏览全部素材'
    );
  }
}
function renderPager() {
  const pages = Math.max(1, Math.ceil(resultCount / query.pageSize));
  const start = resultCount ? (query.page - 1) * query.pageSize + 1 : 0,
    end = Math.min(query.page * query.pageSize, resultCount);
  $('pager').innerHTML =
    '<span class="mono">' +
    fmt(start) +
    '–' +
    fmt(end) +
    ' / ' +
    fmt(resultCount) +
    '</span><div class="paging-controls"><button data-page="back" class="icon-btn" aria-label="上一页" ' +
    (query.page <= 1 ? 'disabled' : '') +
    '>' +
    icon('chevron-left') +
    '</button><label><span class="sr">跳转页码</span><input type="number" class="page-jump" id="pageNo" value="' +
    query.page +
    '" min="1" max="' +
    pages +
    '" title="输入页码并回车"></label><span class="mono"> / ' +
    fmt(pages) +
    '</span><button data-page="forward" class="icon-btn" aria-label="下一页" ' +
    (query.page >= pages ? 'disabled' : '') +
    '>' +
    icon('chevron-right') +
    '</button></div>';
}
function savedRevision(item) {
  return {
    customUse: item.customUse || '',
    customMethod: item.customMethod || '',
    customTags: asList(item.customTags)
  };
}
function emptyRevision() {
  return { customUse: '', customMethod: '', customTags: [] };
}
function hasRevision(value) {
  return !!(value.customUse || value.customMethod || value.customTags.length);
}
function parseRevision(draft) {
  return {
    customUse: draft.use.trim(),
    customMethod: draft.method.trim(),
    customTags: [
      ...new Set(
        draft.tags
          .split(/[、，,;；\n]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      )
    ]
  };
}
function revisionEditor(item) {
  const id = idOf(item),
    saved = savedRevision(item),
    dirty = revisionDrafts.get(id);
  const draft = dirty || {
    use: saved.customUse,
    method: saved.customMethod,
    tags: saved.customTags.join('、')
  };
  const previous = $('revisionEditor');
  const open = previous?.dataset.item === id && previous.open;
  const busy = revisionsSaving.has(id);
  const disabled = busy ? ' disabled' : '';
  const canRestore = !!dirty || hasRevision(saved);
  return `<details id="revisionEditor" class="revision" data-item="${esc(id)}"${open ? ' open' : ''}>
    <summary>修订用途与方法<span id="revisionStatus">${busy ? '保存中…' : dirty ? '未保存' : hasRevision(saved) ? '已修订' : ''}</span></summary>
    <label>影视用途<textarea id="customUse" class="revision-input" maxlength="4000" rows="2" placeholder="${esc(item.use || '填写适用镜头或叙事目的')}"${disabled}>${esc(draft.use)}</textarea></label>
    <label>使用方法<textarea id="customMethod" class="revision-input" maxlength="4000" rows="2" placeholder="${esc(item.method || '填写切入点、剪辑或混音提示')}"${disabled}>${esc(draft.method)}</textarea></label>
    <label>个人标签<textarea id="customTags" class="revision-input tag-input" rows="2" placeholder="用逗号或换行分隔标签"${disabled}>${esc(draft.tags)}</textarea></label>
    <div class="revision-actions">
      <button id="saveRevision" class="mini-btn primary-action" data-detail="rev-save"${!dirty || busy ? ' disabled' : ''}>保存修订</button>
      <button id="restoreRevision" class="mini-btn" data-detail="rev-restore"${!canRestore || busy ? ' disabled' : ''}>恢复自动版本</button>
      ${restoringUndo.has(id) ? '<button class="mini-btn" data-detail="rev-undo"' + disabled + '>撤销恢复</button>' : ''}
    </div>
  </details>`;
}
function recordRevisionDraft() {
  if (!selected || !$('customUse')) return;
  const id = idOf(selected);
  revisionDrafts.set(id, {
    use: $('customUse').value,
    method: $('customMethod').value,
    tags: $('customTags').value
  });
  put('revisionStatus', '未保存');
  $('saveRevision').disabled = false;
  $('restoreRevision').disabled = false;
}
async function commitRevision(item, action) {
  const id = idOf(item);
  if (revisionsSaving.has(id)) return;
  const old = savedRevision(item),
    draft = revisionDrafts.get(id);
  const value =
    action === 'rev-restore'
      ? emptyRevision()
      : action === 'rev-undo'
        ? restoringUndo.get(id)
        : draft
          ? parseRevision(draft)
          : null;
  if (!value) return;
  if (value.customTags.length > 30 || value.customTags.some((t) => Array.from(t).length > 80)) {
    notify('个人标签最多 30 个，每个标签最多 80 个字。');
    return;
  }
  revisionsSaving.add(id);
  if (idOf(selected) === id) renderDetails();
  try {
    const reply = await api(itemUrl(id, '/state'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value)
    });
    const persisted = reply && 'customUse' in reply ? savedRevision(reply) : value;
    if (action === 'rev-restore')
      restoringUndo.set(id, hasRevision(old) ? old : draft ? parseRevision(draft) : old);
    else restoringUndo.delete(id);
    revisionDrafts.delete(id);
    Object.assign(item, persisted);
    const row = rows.find((r) => idOf(r) === id);
    if (row) Object.assign(row, persisted);
    if (idOf(selected) === id) Object.assign(selected, persisted);
    if (query.q && idOf(selected) === id) loadRows({ preserveSelection: true });
    notify(
      action === 'rev-restore'
        ? '已恢复自动用途与方法'
        : action === 'rev-undo'
          ? '已撤销恢复'
          : '已保存人工修订'
    );
  } catch (e) {
    notify('修订保存失败。' + e.message, 4500);
  } finally {
    revisionsSaving.delete(id);
    if (idOf(selected) === id) renderDetails();
  }
}
function renderDetails() {
  const item = selected;
  if (!item) {
    $('details').innerHTML = '<div class="empty">选中素材后查看使用建议。</div>';
    return;
  }
  const id = idOf(item),
    filename = filenameOf(item),
    path = pathOf(item);
  const tag = (t, cls = '') =>
    '<button class="tag ' +
    cls +
    '" data-' +
    (cls === 'scene' ? 'scene' : 'keyword') +
    '="' +
    esc(t) +
    '" title="' +
    esc((cls === 'scene' ? '筛选场景：' : '搜索标签：') + t) +
    '">' +
    esc(t) +
    '</button>';
  const scenes = asList(item.scenes),
    personalTags = asList(item.customTags),
    tags = asList(item.tags).filter((t) => !scenes.includes(t) && !personalTags.includes(t));
  const branch = [item.category, item.subcategory, item.detail].filter(
    (v, i, a) => v && v !== a[i - 1]
  );
  const facts = [
    ['原始标题', item.originalTitle],
    ['艺术家', item.artist],
    ['专辑', item.album],
    ['文件格式', text(item.format).toUpperCase()],
    ['音频编码', item.codec],
    [
      '时长',
      valid(item.duration)
        ? durationText(item.duration) +
          '（' +
          Number(item.duration).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) +
          ' 秒）'
        : ''
    ],
    ['采样率', meaningful(item.sampleRate) ? Number(item.sampleRate) / 1000 + ' kHz' : ''],
    ['声道', meaningful(item.channels) ? item.channels : ''],
    ['位深', meaningful(item.bits) ? item.bits + ' bit' : ''],
    ['文件大小', byteText(item.bytes)],
    ['包含视频轨', item.hasVideo ? '是' : ''],
    ['嵌入音频来源工程', item.embeddedSource],
    ['原文件检查结果', item.technicalError]
  ].filter(([, v]) => v !== '' && v != null);
  const mode = item.waveMode || item.wave_mode,
    measured = mode === 'intro' ? '片头采样' : '采样';
  if (valid(item.peakDbfs)) facts.push([measured + '峰值', Number(item.peakDbfs).toFixed(1) + ' dBFS']);
  if (valid(item.rmsDbfs)) facts.push([measured + '均方根', Number(item.rmsDbfs).toFixed(1) + ' dBFS']);
  if (item.playable === false || item.status === 'error')
    facts.push(['试听状态', item.status === 'error' ? '原文件待检查' : '暂不可试听']);
  const draft = notes.get(id),
    note = draft ? draft.value : item.note || '';
  const hasFolder = sourceAvailable(item);
  $('details').innerHTML =
    '<div><span class="type-tag">' +
    icon(kindIcon(text(item.kind))) +
    esc(item.kind || '声音素材') +
    '</span><h2' +
    nativeDrag(item) +
    '>' +
    esc(titleOf(item)) +
    '</h2>' +
    (titleOf(item) !== filename ? '<div class="filename">' + esc(filename) + '</div>' : '') +
    (branch.length ? '<div class="branch">' + branch.map(esc).join('<span>›</span>') + '</div>' : '') +
    '<div class="detail-tools"><button class="pill-btn ' +
    (item.favorite ? 'active' : '') +
    '" data-detail="fav" aria-pressed="' +
    !!item.favorite +
    '">' +
    icon('bookmark') +
    (item.favorite ? '已收藏' : '收藏') +
    '</button><button class="pill-btn" data-detail="copy">' +
    icon('copy') +
    '复制路径</button><button class="pill-btn" data-detail="reveal" ' +
    (!hasFolder ? 'disabled' : '') +
    '>' +
    icon('folder-open') +
    '定位原文件</button></div></div>' +
    '<section class="d-section"><h3>影视用途' +
    (item.customUse ? '<small class="manual-source">人工修订</small>' : '') +
    '</h3><p id="displayUse">' +
    esc(item.customUse || item.use || '用途待辨识。') +
    '</p>' +
    (scenes.length
      ? '<div class="tags">' + scenes.map((s) => tag(s, 'scene')).join('') + '</div>'
      : '') +
    '</section>' +
    '<section class="d-section"><h3>使用方法' +
    (item.customMethod ? '<small class="manual-source">人工修订</small>' : '') +
    '</h3><p id="displayMethod">' +
    esc(item.customMethod || item.method || '使用方法待辨识。') +
    '</p>' +
    (tags.length || personalTags.length
      ? '<div class="tags">' +
        personalTags.map((t) => tag(t, 'personal')).join('') +
        tags.map((t) => tag(t)).join('') +
        '</div>'
      : '') +
    '</section>' +
    '<details class="d-section evidence" open><summary>分类依据<span>' +
    esc(item.confidence ? item.confidence + '置信度' : '') +
    '</span></summary><p>' +
    esc(item.evidence || '未提供分类依据。') +
    '</p></details>' +
    '<details class="d-section facts"><summary>文件与声音参数</summary>' +
    facts.map(([k, v]) => '<dl><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></dl>').join('') +
    '<div class="file-path">' +
    esc(path) +
    '</div></details>' +
    '<section class="d-section"><div class="note-head"><h3>我的标注</h3><span id="noteStatus">' +
    (draft?.dirty ? '待保存' : '') +
    '</span></div><textarea id="note" rows="2" maxlength="12000" aria-label="我的标注" placeholder="记下适用镜头、切入点或混音想法…">' +
    esc(note) +
    '</textarea><button class="mini-btn" data-detail="save" hidden>重新保存</button>' +
    revisionEditor(item) +
    '</section>';
}
function updateFavDOM(item) {
  const i = rows.findIndex((row) => idOf(row) === idOf(item));
  if (i !== -1) {
    rows[i].favorite = item.favorite;
    const b = $('list').querySelector('[data-favorite="' + i + '"]');
    if (b) {
      b.classList.toggle('active', !!item.favorite);
      b.setAttribute('aria-pressed', String(!!item.favorite));
      b.title = item.favorite ? '取消收藏' : '收藏';
      b.setAttribute('aria-label', b.title);
    }
  }
  if (idOf(selected) === idOf(item)) {
    selected.favorite = item.favorite;
    const b = $('details').querySelector('[data-detail=fav]');
    if (b) {
      b.classList.toggle('active', !!item.favorite);
      b.setAttribute('aria-pressed', String(!!item.favorite));
      b.innerHTML = icon('bookmark') + (item.favorite ? '已收藏' : '收藏');
    }
  }
}
async function toggleFavorite(item) {
  if (!item || favoriteQueue.has(idOf(item))) return;
  const id = idOf(item),
    fav = !item.favorite;
  favoriteQueue.set(id, true);
  try {
    await api(itemUrl(id, '/state'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorite: fav })
    });
    item.favorite = fav;
    updateFavDOM(item);
    if (stats && valid(stats.favoriteCount)) {
      stats.favoriteCount = Math.max(0, Number(stats.favoriteCount) + (fav ? 1 : -1));
      renderNav();
    }
    if (query.favorite && !fav) await loadRows();
  } catch (e) {
    notify('收藏保存失败。' + e.message);
  } finally {
    favoriteQueue.delete(id);
  }
}
function statusNote(id, message, error = false) {
  if (idOf(selected) !== id) return;
  if ($('noteStatus')) put('noteStatus', message);
  const retry = $('details').querySelector('[data-detail=save]');
  if (retry) retry.hidden = !error;
}
function queueNote() {
  if (!selected || !$('note')) return;
  const id = idOf(selected);
  let draft = notes.get(id);
  if (!draft) {
    draft = { value: '', dirty: false, saving: false, timer: 0 };
    notes.set(id, draft);
  }
  draft.value = $('note').value;
  draft.dirty = true;
  clearTimeout(draft.timer);
  draft.timer = setTimeout(() => saveNote(id), 500);
  statusNote(id, '待保存');
}
async function saveNote(id) {
  const draft = notes.get(id);
  if (!draft || !draft.dirty || draft.saving) return;
  clearTimeout(draft.timer);
  draft.saving = true;
  const value = draft.value;
  statusNote(id, '正在保存…');
  let failed = false;
  try {
    await api(itemUrl(id, '/state'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: value }),
      keepalive: value.length < 12000
    });
    draft.dirty = draft.value !== value;
    rows
      .filter((row) => idOf(row) === id)
      .forEach((row) => {
        row.note = value;
      });
    if (idOf(selected) === id) selected.note = value;
    statusNote(id, draft.dirty ? '待保存' : '已保存');
    if (!draft.dirty && query.q && idOf(selected) === id) loadRows({ preserveSelection: true });
  } catch (e) {
    failed = true;
    statusNote(id, '保存失败', true);
    notify('标注保存失败，保留了本次输入。' + e.message, 5000);
  } finally {
    draft.saving = false;
    if (!failed && draft.dirty) saveNote(id);
  }
}
function setDrawer(which) {
  $('nav').classList.toggle('drawer-open', which === 'nav');
  $('inspector').classList.toggle('drawer-open', which === 'info');
  $('scrim').hidden = !which;
}
function refreshDetail(item) {
  const id = idOf(item);
  detailReq?.abort();
  const controller = new AbortController();
  detailReq = controller;
  api(itemUrl(id), { signal: controller.signal })
    .then((detail) => {
      if (idOf(selected) !== id || controller.signal.aborted || !detail) return;
      const draftNote = document.activeElement?.matches('#note,.revision-input');
      selected = { ...selected, ...detail };
      const target = rows.find((row) => idOf(row) === id);
      if (target) Object.assign(target, detail);
      if (!draftNote) renderDetails();
      updateDeck();
    })
    .catch((e) => {
      if (e.name !== 'AbortError' && idOf(selected) === id) notify('无法更新素材详情。' + e.message);
    });
}
function selectItem(item, fromQueue = false) {
  if (!fromQueue && (navigation || !item || idOf(item) !== idOf(selected))) {
    cancelNavigation();
    if (idOf(item) === idOf(selected)) audio.pause();
    wantsPlayback = false;
    shuffleSession = null;
    failedItems.clear();
    consecutiveErrors = 0;
  }
  if (!item) {
    if (selected) saveNote(idOf(selected));
    detailReq?.abort();
    waveReq?.abort();
    stopSource();
    selected = null;
    currentOverview = null;
    waveAttempt = '';
    renderDetails();
    updateDeck();
    return;
  }
  if (idOf(item) === idOf(selected)) return;
  if (selected) saveNote(idOf(selected));
  detailReq?.abort();
  waveReq?.abort();
  stopSource();
  selected = { ...item };
  currentOverview = null;
  waveAttempt = '';
  lastStatus = '';
  $('details').scrollTop = 0;
  renderDetails();
  renderRows();
  updateDeck();
  refreshDetail(item);
}
function scopeKey() {
  const { page, ...filters } = query;
  return JSON.stringify(filters);
}
function readPage(page, signal) {
  const args = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...query, page })) if (v !== '') args.set(k, String(v));
  return api('/api/items?' + args, { signal });
}
function acceptPage(data) {
  rows = Array.isArray(data.items) ? data.items : [];
  resultCount = Number(data.total) || 0;
  displayedPage = query.page = Number(data.page) || 1;
  displayedScope = scopeKey();
  put('viewCount', fmt(resultCount));
  put('resultsLabel', '素材列表');
}
async function loadRows({ pick = '', preserveSelection = false } = {}) {
  if (!stats) return;
  invalidateListTransition();
  shuffleSession = null;
  listReq?.abort();
  const controller = new AbortController();
  listReq = controller;
  if (pick) deferredAdvance = false;
  loading = true;
  $('list').setAttribute('aria-busy', 'true');
  put('resultsLabel', '正在读取…');
  syncFilters();
  const scope = scopeKey();
  try {
    const data = await readPage(query.page, controller.signal);
    if (controller.signal.aborted || scope !== scopeKey()) return;
    acceptPage(data);
    const old = rows.find((row) => idOf(row) === idOf(selected));
    const item =
      !rows.length ? null : pick === 'last'
        ? rows[rows.length - 1]
        : pick === 'first'
          ? rows[0]
          : old || ((preserveSelection || wantsPlayback) && selected ? selected : rows[0]);
    if (idOf(selected) !== idOf(item) || !item) selectItem(item);
    else if (old) {
      selected = { ...selected, ...old };
    }
    renderRows();
    renderPager();
    if (!preserveSelection) $('list').scrollTop = 0;
    if (pick === 'last') $('list').lastElementChild?.scrollIntoView({ block: 'nearest' });

    updateDeck();
  } catch (e) {
    if (e.name === 'AbortError') return;
    rows = [];
    resultCount = 0;
    put('viewCount', '—');
    put('resultsLabel', '列表读取失败');
    $('pager').innerHTML = '';
    $('list').innerHTML = errorView('素材列表未加载', e.message, 'retry', '重试');
    if (audio.paused) selectItem(null);
  } finally {
    if (listReq === controller) {
      loading = false;
      $('list').removeAttribute('aria-busy');
      updateDeck();
      if (deferredAdvance && wantsPlayback && displayedScope === scopeKey()) {
        deferredAdvance = false;
        advanceAfterTrack();
      }
    }
  }
}
let lastAvailabilityCheck = 0,
  checkingAvailability = false;
function diskState() {
  const active = sourceFor(query.source);
  const path = active?.path || rootPath();
  put('diskName', active?.name || path.split(/[\\/]/).filter(Boolean).pop() || '本地素材库');
  $('diskName').title = path;
  if ((active ? active.online : stats.rootOnline) === false) {
    connection('offline', '素材卷离线 · 重查');
    $('connection').title = '接回素材盘后，点击重新检查。';
  } else {
    connection('online', '本地素材库');
    $('connection').title = '点击重新检查素材盘连接';
  }
}
async function refreshAvailability(force = false) {
  if (!stats || checkingAvailability || (!force && Date.now() - lastAvailabilityCheck < 30000)) return;
  lastAvailabilityCheck = Date.now();
  checkingAvailability = true;
  try {
    const prior = sources.map(s => [s.id, s.online]).toString();
    const current = await api('/api/stats');
    stats.rootOnline = current.rootOnline;
    stats.favoriteCount = current.favoriteCount;
    await loadSources();
    diskState();
    renderNav();
    if (prior !== sources.map(s => [s.id, s.online]).toString()) {
      renderRows();
      renderDetails();
      updateDeck();
    }
    if (force) notify($('connection').classList.contains('offline') ? '当前素材目录离线' : '当前素材目录已连接');
  } catch (e) {
    connection('offline', '服务离线 · 重查');
    if (force) notify(e.message);
  } finally {
    checkingAvailability = false;
  }
}
async function initialize() {
  connection('', '正在连接素材库');
  try {
    stats = await api('/api/stats');
    applyMode(stats.playMode || 'sequential');
    setOptions('kind', stats.kinds);
    setOptions('scene', stats.scenes);
    await loadSources();
    diskState();
    lastAvailabilityCheck = Date.now();
    renderNav();
    checkScan();
    await loadRows();
  } catch (e) {
    connection('offline', '连接失败');
    $('list').innerHTML = errorView('无法连接素材库', e.message, 'init', '重新连接');
    put('resultsLabel', '连接失败');
  }
}
function changeFilters(updates) {
  clearTimeout(queryDelay);
  const priorSource = query.source;
  Object.assign(query, updates, { page: 1 });
  syncFilters();
  syncSelectWidths();
  renderNav();
  if (priorSource !== query.source) loadFacets().catch(e => notify('分类读取失败 · ' + e.message));
  if ('source' in updates || 'folder' in updates) {
    loadFolders();
    if (stats) diskState();
  }
  loadRows();
}
function resetFilters() {
  changeFilters({ q: '', kind: '', scene: '', confidence: '', durationMin: '', durationMax: '' });
}
function stopSource() {
  ++playRequest;
  mediaId = '';
  pendingTime = 0;
  seekDragging = false;
  triedTranscode = false;
  if (audio.hasAttribute('src')) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  cancelAnimationFrame(frame);
  frame = 0;
}
function trackDuration() {
  if (selected && mediaId === idOf(selected) && meaningful(audio.duration)) return audio.duration;
  return meaningful(selected?.duration) ? Number(selected.duration) : 0;
}
function playhead() {
  return pendingTime || (mediaId && Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
}
async function overview() {
  const item = selected,
    id = idOf(item);
  if (
    !id ||
    waveAttempt === id ||
    ((item.waveMode === 'full' || item.wave_mode === 'full') && item.waveform?.length)
  )
    return;
  waveAttempt = id;
  waveReq?.abort();
  const controller = new AbortController();
  waveReq = controller;
  try {
    const data = await api(itemUrl(id, '/waveform'), { signal: controller.signal });
    if (idOf(selected) !== id || controller.signal.aborted || !data?.waveform?.length) return;
    currentOverview = {
      waveform: data.waveform,
      mode: data.wave_mode || data.waveMode || 'overview',
      seconds: data.wave_seconds || data.waveSeconds
    };
    drawWave();
  } catch (e) {
    /* The indexed waveform and timeline remain usable when overview extraction is unavailable. */
  }
}
function drawWave() {
  const canvas = $('waveCanvas'),
    box = $('wave');
  const ratio = window.devicePixelRatio || 1,
    w = box.clientWidth,
    h = box.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const dur = trackDuration(),
    position = seekDragging ? Number($('seek').value) : playhead();
  const x = dur ? Math.max(0, Math.min(1, position / dur)) * w : 0;
  const wf = currentOverview?.waveform || selected?.waveform || [],
    mode = currentOverview?.mode || selected?.waveMode || selected?.wave_mode || '';
  const intro = mode === 'intro' || /片头/.test(mode);
  const secs = Number(currentOverview?.seconds || selected?.waveSeconds || selected?.wave_seconds || 0);
  const span = intro ? (dur && secs ? Math.min(1, secs / dur) : 0) : 1;
  ctx.fillStyle = '#656587';
  ctx.fillRect(0, Math.floor(h / 2), w, 1);
  ctx.fillStyle = '#ff947b';
  ctx.fillRect(0, Math.floor(h / 2), x, 1);
  if (wf.length && span > 0) {
    const extent = w * span,
      count = Math.min(wf.length, Math.max(1, Math.floor(extent / 3)));
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * wf.length) / count),
        end = Math.min(wf.length, Math.max(start + 1, Math.floor(((i + 1) * wf.length) / count)));
      let p = 0;
      for (let k = start; k < end; k++) p = Math.max(p, Math.abs(Number(wf[k]) || 0));
      const a = Math.min(1, p / 100) * (h - 5);
      const bx = (i * extent) / count;
      ctx.fillStyle = bx < x ? (window.ddWaveTheme?.light||'#ff7148') : (window.ddWaveTheme?.wave||'#e7bba7');
      ctx.fillRect(bx, (h - a) / 2, Math.max(1, extent / count - 1), Math.max(1, a));
    }
  }
  if (dur && selected) {
    ctx.fillStyle = '#ffe1d6';
    ctx.fillRect(Math.min(w - 1, x), 0, 1, h);
  }
  const description = wf.length
    ? intro
      ? '片头采样' + (secs ? ' · ' + Number(secs.toFixed(2)) + ' 秒' : '')
      : mode === 'full'
        ? '全段波形'
        : '全段概览'
    : '';
  if ($('waveLabel').textContent !== description) put('waveLabel', description);
}
function syncProgress() {
  const dur = trackDuration(),
    time = playhead(),
    seek = $('seek');
  if (!seekDragging) {
    seek.max = dur || 1;
    seek.value = Math.min(dur, time);
  }
  seek.disabled = !dur || !selected || selected.playable === false || !sourceAvailable(selected);
  put('elapsed', transportTime(seekDragging ? seek.value : time, dur));
  put('duration', transportTime(dur || 0, dur));
  drawWave();
}
function animateProgress() {
  if (frame) return;
  const step = () => {
    frame = 0;
    syncProgress();
    if (!audio.paused && !audio.ended && !document.hidden) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}
function updateDeck() {
  const item = selected, playing = !!item && wantsPlayback;
  const rank = currentRank();
  const canWrap = playMode === 'repeat-list';
  const random = playMode === 'shuffle';
  $('play').disabled = !item || item.playable === false || !sourceAvailable(item);
  $('play').setAttribute('aria-label', playing ? '暂停' : '播放');
  $('playGlyph').setAttribute('href', '/icons.svg#i-' + (playing ? 'player-pause' : 'player-play'));
  const busy = loading || !!navigation || !rows.length;
  $('previous').disabled = busy || (random ? !(shuffleSession?.cursor > 0) : !canWrap && rank === 0);
  $('next').disabled = busy || (!random && !canWrap && rank === resultCount - 1);
  put('deckName', item ? titleOf(item) : '尚未选择素材');
  $('deckName').title = item ? filenameOf(item) : '';
  $('deckIcon').innerHTML = icon(item ? kindIcon(text(item.kind)) : 'headphones');
  const summary = item
    ? [item.kind, item.subcategory || item.category, text(item.format).toUpperCase()]
        .filter(Boolean)
        .join(' · ')
    : '试听播放器';
  put('deckMeta', item && lastStatus ? lastStatus : summary);
  syncProgress();
}
function updateTransportGlyph() {
  updateDeck();
  const i = rows.findIndex((r) => idOf(r) === idOf(selected));
  if (i !== -1) {
    const b = $('list').querySelector('[data-rowplay="' + i + '"]');
    const playing = !audio.paused && mediaId === idOf(selected);
    if (b) {
      b.innerHTML = icon(playing ? 'player-pause' : 'player-play');
      b.title = (playing ? '暂停 ' : '试听 ') + titleOf(rows[i]);
      b.setAttribute('aria-label', b.title);
    }
  }
}
function playSelected(fromQueue = false) {
  const item = selected,
    id = idOf(item);
  if (!id) return;
  if (!sourceAvailable(item)) {
    notify('请连接素材所在的磁盘后试听。');
    return;
  }
  if (item.playable === false) {
    notify('这条素材暂不可试听。');
    return;
  }
  if (!fromQueue) {
    cancelNavigation();
    consecutiveErrors = 0;
    failedItems.delete(id);
  }
  wantsPlayback = true;
  if (mediaId !== id || audio.error) {
    triedTranscode = false;
    mediaId = id;
    audio.src = '/media/' + encodeURIComponent(id);
  }
  if (audio.ended) audio.currentTime = 0;
  lastStatus = '正在打开音频…';
  updateDeck();
  requestAudioPlay();
  overview();
}
function requestAudioPlay() {
  const attempt = ++playRequest;
  audio.play().catch((error) => {
    // Decoding and source failures reach the media error handler, which may
    // already have switched this same asset to its compatibility preview.
    if (attempt !== playRequest || !wantsPlayback || audio.error ||
        error.name === 'AbortError' || error.name === 'NotSupportedError') return;
    stopQueue('试听未启动');
    notify('无法试听。' + error.message, 4500);
  });
}
function switchPlayback() {
  if (!selected) return;
  if (wantsPlayback) {
    ++playRequest;
    cancelNavigation();
    wantsPlayback = false;
    audio.pause();
    lastStatus = '';
    updateTransportGlyph();
  } else playSelected();
}
function seekTime(time) {
  const dur = trackDuration();
  if (!dur) return;
  const target = Math.max(0, Math.min(dur, time));
  if (mediaId === idOf(selected) && audio.readyState >= 1) {
    try {
      audio.currentTime = target;
      pendingTime = 0;
    } catch {
      pendingTime = target;
    }
  } else pendingTime = target;
  syncProgress();
}
function invalidateListTransition() {
  if (wantsPlayback && (audio.ended || audio.error)) deferredAdvance = true;
  cancelNavigation(false);
}
function cancelNavigation(clearDeferred = true) {
  navigation?.abort();
  navigation = null;
  if (clearDeferred) deferredAdvance = false;
}
function currentRank() {
  const index = rows.findIndex((r) => idOf(r) === idOf(selected));
  return index < 0 ? -1 : (displayedPage - 1) * query.pageSize + index;
}
function newShuffle(count, anchor) {
  const order = Int32Array.from({ length: count }, (_, i) => i);
  const first = anchor < 0 ? 0 : 1;
  if (first) [order[0], order[anchor]] = [order[anchor], order[0]];
  for (let i = count - 1; i > first; i--) {
    const j = first + Math.floor(Math.random() * (i - first + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { order, cursor: first - 1 };
}
function stopQueue(message) {
  ++playRequest;
  wantsPlayback = false;
  deferredAdvance = false;
  audio.pause();
  lastStatus = message;
  updateTransportGlyph();
}
function advanceAfterTrack() {
  if (!wantsPlayback) return;
  if (playMode === 'single') return stopQueue('试听完毕');
  if (loading || displayedScope !== scopeKey()) {
    deferredAdvance = true;
    return;
  }
  if (playMode === 'repeat-one' && !audio.error) {
    audio.currentTime = 0;
    return playSelected(true);
  }
  return stepTrack(1, true);
}
async function stepTrack(delta, automatic = false) {
  if (loading || displayedScope !== scopeKey() || navigation) return;
  const total = resultCount, continuePlaying = wantsPlayback;
  if (!total) return stopQueue('列表中没有可播放的素材');
  const controller = new AbortController();
  navigation = controller;
  const scope = displayedScope;
  let rank = currentRank();
  let page = displayedPage, items = rows, fetched = null;
  let shuffle = null;
  if (playMode === 'shuffle') {
    shuffle = shuffleSession?.order.length === total ? { ...shuffleSession } : newShuffle(total, rank);
  }
  try {
    for (let n = 0; n < total; n++) {
      if (shuffle) {
        let next = shuffle.cursor + delta;
        if (next < 0) break;
        if (next >= total) {
          if (total === 1) next = 0;
          else {
            shuffle = newShuffle(total, rank);
            next = 1;
          }
        }
        shuffle.cursor = next;
        rank = shuffle.order[next];
      } else {
        rank = rank < 0 ? (delta > 0 ? 0 : total - 1) : rank + delta;
        if (rank < 0 || rank >= total) {
          if (playMode !== 'repeat-list') break;
          rank = (rank + total) % total;
        }
      }
      const targetPage = Math.floor(rank / query.pageSize) + 1;
      if (targetPage !== page) {
        fetched = await readPage(targetPage, controller.signal);
        if (controller.signal.aborted || scopeKey() !== scope) return;
        if (fetched.total !== total || fetched.page !== targetPage) {
          stopQueue('列表已变化，请重新播放');
          await loadRows();
          return;
        }
        items = fetched.items;
        page = targetPage;
      }
      const index = rank % query.pageSize;
      const item = items[index];
      if (!item || item.playable === false || failedItems.has(idOf(item))) continue;
      if (!sourceAvailable(item)) return stopQueue('素材盘离线，请接回后继续播放');
      if (fetched) {
        acceptPage(fetched);
        renderPager();
      }
      if (shuffle) shuffleSession = shuffle;
      selectItem(item, true);
      if (fetched) renderRows();
      $('list').querySelector('[data-index="' + index + '"]')?.scrollIntoView({ block: 'nearest' });
      if (continuePlaying) playSelected(true);
      return;
    }
    if (automatic) stopQueue('列表播放完毕');
  } catch (error) {
    if (!controller.signal.aborted) {
      stopQueue('无法读取播放列表');
      notify('无法读取播放列表。' + error.message);
    }
  } finally {
    if (navigation === controller) navigation = null;
    updateDeck();
  }
}
function applyMode(value) {
  const control = $('playMode');
  control.value = value;
  if (!control.value) control.value = 'sequential';
  playMode = control.value;
  audio.loop = playMode === 'repeat-one';
  shuffleSession = null;
}
function updateVolume() {
  $('volumeGlyph').setAttribute(
    'href',
    '/icons.svg#i-' + (audio.muted || audio.volume === 0 ? 'volume-off' : 'volume')
  );
  $('mute').setAttribute('aria-label', audio.muted ? '解除静音' : '静音');
  $('mute').setAttribute('aria-pressed', String(audio.muted));
  $('volume').value = audio.volume;
}
function syncSelectWidths() {
  const ctx =
    syncSelectWidths.ctx || (syncSelectWidths.ctx = document.createElement('canvas').getContext('2d'));
  for (const id of ['kind', 'scene', 'length', 'confidence', 'sort']) {
    const sel = $(id),
      option = sel.selectedOptions[0];
    if (!option) continue;
    const css = getComputedStyle(sel);
    ctx.font = css.font || css.fontSize + ' ' + css.fontFamily;
    sel.style.width =
      Math.min(
        160,
        Math.ceil(
          ctx.measureText(option.text).width +
            parseFloat(css.paddingLeft) +
            parseFloat(css.paddingRight) +
            4
        )
      ) + 'px';
  }
}
async function revealFile(item) {
  if (!item) return;
  try {
    await api(itemUrl(idOf(item), '/reveal'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
  } catch (error) {
    notify('无法定位原文件。' + error.message, 4500);
  }
}
async function copyPath(item) {
  const path = pathOf(item);
  try {
    if (!navigator.clipboard?.writeText) throw new Error('剪贴板不可用');
    await navigator.clipboard.writeText(path);
  } catch {
    try {
      await api(itemUrl(idOf(item), '/copy'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
    } catch {
      notify('复制失败。可从“文件与声音参数”选中并复制路径。');
      return;
    }
  }
  notify('已复制原文件路径');
}
function collection(target) {
  setDrawer(null);
  changeFilters({ source: '', folder: '', category: '', subcategory: '', favorite: target === 'fav' ? '1' : '' });
}
$('importFolder').addEventListener('click', chooseImport);
$('closeImport').addEventListener('click', () => $('importDialog').close());
$('scanActivity').addEventListener('click', () => {
  importError('');
  put('importTitle', '文件夹扫描');
  $('pathForm').hidden = true;
  renderScan();
  showImportDialog();
  checkScan();
});
$('pathForm').addEventListener('submit', (e) => {
  e.preventDefault();
  startImport($('importPath').value.trim(), false);
});
$('cancelScan').addEventListener('click', async () => {
  $('cancelScan').disabled = true;
  try {
    await api('/api/import/cancel', { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' });
    await checkScan();
  } catch (error) {
    importError(error.message);
    $('cancelScan').disabled = false;
  }
});
$('viewSource').addEventListener('click', () => {
  if (!sourceFor(scanStatus?.sourceId)) return;
  $('importDialog').close();
  openSource(scanStatus.sourceId, scanStatus.folder || '', true);
});
$('categoryTab').addEventListener('click', () => navMode(false));
$('folderTab').addEventListener('click', () => navMode(true));
$('sourceList').addEventListener('click', (e) => {
  const button = e.target.closest('[data-source]');
  if (button) openSource(button.dataset.source);
});
$('rescanSource').addEventListener('click', () => startImport(sourceFor(query.source)?.path, true));
$('folderList').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (button?.hasAttribute('data-folder')) changeFilters({folder: button.dataset.folder});
  else if (button?.hasAttribute('data-retry-folders')) loadFolders();
});
$('folderPath').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (button?.hasAttribute('data-crumb')) changeFilters({folder: button.dataset.crumb});
  else if (button?.hasAttribute('data-clear-location')) changeFilters({source:'', folder:''});
});
$('collections').addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]');
  if (b) collection(b.dataset.nav);
});
$('categories').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !stats) return;
  if (b.hasAttribute('data-expand')) {
    const name = stats.tree[Number(b.dataset.expand)].name;
    if (openGroups.has(name)) openGroups.delete(name);
    else openGroups.add(name);
    renderNav();
    return;
  }
  const index = b.dataset.cat ?? b.dataset.parent,
    group = stats.tree[Number(index)];
  if (!group) return;
  const sub = b.hasAttribute('data-sub') ? group.children[Number(b.dataset.sub)].name : '';
  openGroups.add(group.name);
  setDrawer(null);
  changeFilters({ category: group.name, subcategory: sub, favorite: '' });
});
$('query').addEventListener('input', (e) => {
  invalidateListTransition();
  query.q = e.target.value;
  query.page = 1;
  clearTimeout(queryDelay);
  $('clearQuery').hidden = !query.q;
  $('searchHint').hidden = !!query.q;
  if (e.isComposing) return;
  queryDelay = setTimeout(() => loadRows(), 230);
});
$('query').addEventListener('compositionend', () => {
  clearTimeout(queryDelay);
  invalidateListTransition();
  query.q = $('query').value;
  query.page = 1;
  queryDelay = setTimeout(() => loadRows(), 180);
});
$('query').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    clearTimeout(queryDelay);
    loadRows();
  }
});
$('clearQuery').addEventListener('click', () => {
  changeFilters({ q: '' });
  $('query').focus();
});
for (const id of ['kind', 'scene', 'confidence', 'sort'])
  $(id).addEventListener('change', () => {
    changeFilters({ [id]: $(id).value });
    syncSelectWidths();
  });
$('length').addEventListener('change', () => {
  const [durationMin = '', durationMax = ''] = $('length').value.split(',');
  changeFilters({ durationMin, durationMax });
  syncSelectWidths();
});
$('clearFilters').addEventListener('click', resetFilters);
$('list').addEventListener('click', (e) => {
  const button = e.target.closest('button'),
    action = button?.dataset.action;
  if (action) {
    if (action === 'init') initialize();
    if (action === 'retry') loadRows();
    if (action === 'reset') resetFilters();
    if (action === 'all') {
      Object.assign(query, {
        q: '',
        kind: '',
        scene: '',
        confidence: '',
        durationMin: '',
        durationMax: ''
      });
      collection('all');
    }
    return;
  }
  if (button?.hasAttribute('data-locate')) {
    revealFile(rows[Number(button.dataset.locate)]);
    return;
  }
  if (button?.hasAttribute('data-favorite')) {
    toggleFavorite(rows[Number(button.dataset.favorite)]);
    return;
  }
  if (button?.hasAttribute('data-rowplay')) {
    const item = rows[Number(button.dataset.rowplay)];
    if (idOf(item) !== idOf(selected)) selectItem(item);
    switchPlayback();
    return;
  }
  const row = e.target.closest('[data-index]');
  if (row) selectItem(rows[Number(row.dataset.index)]);
});
$('list').addEventListener('dblclick', (e) => {
  if (e.target.closest('button')) return;
  const row = e.target.closest('[data-index]');
  if (row) {
    selectItem(rows[Number(row.dataset.index)]);
    playSelected();
  }
});
$('pager').addEventListener('click', (e) => {
  const b = e.target.closest('[data-page]');
  if (!b || loading) return;
  query.page += b.dataset.page === 'back' ? -1 : 1;
  loadRows({ pick: 'first' });
});
$('pager').addEventListener('keydown', (e) => {
  if (e.target.id === 'pageNo' && e.key === 'Enter' && !loading) {
    const page = Number(e.target.value);
    if (Number.isInteger(page)) {
      query.page = Math.min(Math.max(1, page), Math.max(1, Math.ceil(resultCount / query.pageSize)));
      loadRows({ pick: 'first' });
    }
  }
});
$('details').addEventListener('click', async (e) => {
  const facet = e.target.closest('[data-scene],[data-keyword]');
  if (facet) {
    const filter = facet.hasAttribute('data-scene')
      ? { scene: facet.dataset.scene }
      : { q: facet.dataset.keyword };
    setDrawer(null);
    changeFilters(filter);
    return;
  }
  const b = e.target.closest('[data-detail]'),
    item = selected;
  if (!b || !item) return;
  if (b.dataset.detail.startsWith('rev-')) {
    commitRevision(item, b.dataset.detail);
    return;
  }
  if (b.dataset.detail === 'fav') toggleFavorite(item);
  if (b.dataset.detail === 'copy') copyPath(item);
  if (b.dataset.detail === 'save') saveNote(idOf(item));
  if (b.dataset.detail === 'reveal') await revealFile(item);
});
$('details').addEventListener('input', (e) => {
  if (e.target.id === 'note') queueNote();
  if (e.target.classList.contains('revision-input')) recordRevisionDraft();
});
$('details').addEventListener('focusout', (e) => {
  if (e.target.id === 'note' && selected) saveNote(idOf(selected));
});
$('play').addEventListener('click', switchPlayback);
$('previous').addEventListener('click', () => stepTrack(-1));
$('next').addEventListener('click', () => stepTrack(1));
$('playMode').addEventListener('change', () => {
  cancelNavigation();
  applyMode($('playMode').value);
  const mode = playMode;
  modeSave = modeSave.then(() => api('/api/playmode', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode })
  })).catch(() => notify('当前播放模式已切换，下次启动时的偏好未能保存。'));
  updateDeck();
  if (wantsPlayback && audio.ended) advanceAfterTrack();
});
$('volume').addEventListener('input', () => {
  audio.volume = Number($('volume').value);
  audio.muted = false;
  try {
    localStorage.setItem('sun-audio-volume', String(audio.volume));
  } catch {}
  updateVolume();
});
$('mute').addEventListener('click', () => {
  audio.muted = !audio.muted;
  updateVolume();
});
$('seek').addEventListener('input', () => {
  seekDragging = true;
  syncProgress();
});
$('seek').addEventListener('change', () => {
  const target = Number($('seek').value);
  seekDragging = false;
  seekTime(target);
});
$('seek').addEventListener('pointercancel', () => {
  seekDragging = false;
  syncProgress();
});
audio.addEventListener('loadedmetadata', () => {
  if (pendingTime && mediaId) seekTime(pendingTime);
  syncProgress();
});
audio.addEventListener('durationchange', syncProgress);
audio.addEventListener('timeupdate', syncProgress);
audio.addEventListener('playing', () => {
  if (!wantsPlayback) { audio.pause(); return; }
  consecutiveErrors = 0;
  lastStatus = '';
  updateTransportGlyph();
  animateProgress();
});
audio.addEventListener('waiting', () => {
  if (mediaId && !audio.paused) {
    lastStatus = '正在缓冲…';
    updateDeck();
  }
});
audio.addEventListener('pause', () => {
  updateTransportGlyph();
});
audio.addEventListener('ended', () => {
  if (audio.ended && mediaId === idOf(selected)) advanceAfterTrack();
});
audio.addEventListener('error', () => {
  if (!wantsPlayback || !mediaId || !audio.error) return;
  if (!triedTranscode && (audio.error.code === 3 || audio.error.code === 4)) {
    triedTranscode = true;
    const id = mediaId;
    pendingTime = playhead();
    lastStatus = '正在准备兼容音频…';
    audio.src = '/media/' + encodeURIComponent(id) + '?transcode=1';
    updateDeck();
    requestAudioPlay();
    return;
  }
  failedItems.add(mediaId);
  consecutiveErrors++;
  if (playMode === 'single' || playMode === 'repeat-one' || consecutiveErrors >= 5) {
    stopQueue(consecutiveErrors >= 5 ? '连续读取失败，请检查素材盘' : '音频读取失败');
  } else {
    notify('这条原文件无法播放，正在查找下一条。');
    advanceAfterTrack();
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    syncProgress();
    if (!audio.paused) animateProgress();
  }
});
$('keys').addEventListener('click', () => $('shortcuts').showModal());
$('closeKeys').addEventListener('click', () => $('shortcuts').close());
$('shortcuts').addEventListener('click', (e) => {
  if (e.target === $('shortcuts')) $('shortcuts').close();
});
$('openNav').addEventListener('click', () => setDrawer('nav'));
$('openInfo').addEventListener('click', () => setDrawer('info'));
for (const id of ['closeNav', 'closeInfo', 'scrim'])
  $(id).addEventListener('click', () => setDrawer(null));
document.addEventListener('keydown', (e) => {
  const target = e.target,
    editing = target.matches('input,textarea,select,[contenteditable=true]');
  if ($('ddSkinDialog')?.open || $('ddStemDialog')?.open || e.isComposing || e.altKey || $('shortcuts').open || $('importDialog').open) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    $('query').focus();
    $('query').select();
    return;
  }
  if (e.key === 'Escape') {
    if (editing) target.blur();
    setDrawer(null);
    return;
  }
  if (editing || e.metaKey || e.ctrlKey) return;
  if (e.shiftKey) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      seekTime(playhead() + (e.key === 'ArrowRight' ? 0.1 : -0.1));
    }
    return;
  }
  if (e.key === '/') {
    e.preventDefault();
    $('query').focus();
    return;
  }
  if ((e.key === ' ' || e.code === 'Space') && !target.closest('button,summary')) {
    e.preventDefault();
    switchPlayback();
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    stepTrack(e.key === 'ArrowDown' ? 1 : -1);
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    seekTime(playhead() + (e.key === 'ArrowRight' ? 5 : -5));
  }
  if (e.key.toLowerCase() === 'f' && !e.repeat) toggleFavorite(selected);
});
$('connection').addEventListener('click', () => {
  if (stats) refreshAvailability(true);
  else initialize();
});
window.addEventListener('focus', () => refreshAvailability());
window.addEventListener('pagehide', () => {
  for (const [id, draft] of notes) {
    if (draft.dirty) saveNote(id);
  }
});
new ResizeObserver(() => {
  drawWave();
  syncSelectWidths();
}).observe($('wave'));
try {
  const saved = localStorage.getItem('sun-audio-volume');
  audio.volume = saved !== null && valid(saved) ? Math.min(1, Math.max(0, Number(saved))) : 0.8;
} catch {
  audio.volume = 0.8;
}
updateVolume();
syncSelectWidths();
updateDeck();
initialize();

// The native workspace releases this page and its server when a different tool opens.
async function prepareSoundToLeave() {
  if(window.__ddStemBusy)return '请等待分轨完成，或在分轨窗口取消后再切换。';
  if (importStarting || scanStatus?.running || pendingImport) {
    const latest = await api('/api/import/status').catch(() => scanStatus);
    if (latest?.running) await api('/api/import/cancel',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>{});
  }
  await modeSave;
  const deadline = Date.now() + 3000;
  while ((Array.from(notes.values()).some(draft => draft.saving) || favoriteQueue.size || revisionsSaving.size) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (favoriteQueue.size || revisionsSaving.size) return '音效收藏或修订正在保存，请稍候再切换。';
  await Promise.all(Array.from(notes.keys(), id => saveNote(id)));
  if (Array.from(notes.values()).some(draft => draft.dirty || draft.saving)) return '音效标注尚未保存，请检查标注状态后再切换。';
  return null;
}


// Studio hardware player. The same deck and audio element are used in both views.
;(() => {
  const root=document.querySelector('.workspace');
  const top=root.querySelector('.top'),deck=root.querySelector('.deck'),table=root.querySelector('main');
  const panel=document.createElement('section'),dock=document.createElement('nav');
  panel.id='ddStage';panel.setAttribute('aria-label','音效试听');
  panel.innerHTML=`
    <div class="ddLighting" aria-hidden="true"><div class="ddLetter">SUNDAO</div>
      <svg viewBox="0 0 1300 250" preserveAspectRatio="none"><defs>
       <linearGradient id="ddFlare"><stop stop-color="#fa623d"/><stop offset=".43" stop-color="#ec4520"/>
       <stop offset=".82" stop-color="#ff9776"/><stop offset="1" stop-color="#fa593c"/></linearGradient>
      </defs><path d="M-40 69 C280 162 448 217 780 155 S1100 74 1340 114"/></svg>
    </div>
    <div id="ddCase">
      <i class="ddSwitch" aria-hidden="true"></i><i class="ddSwitch ddSwitch2" aria-hidden="true"></i>
      <i class="ddSocket" aria-hidden="true"></i>
      <div id="ddFace"></div>
    </div>
    <form id="ddFind" role="search">
      ${icon('search')}<input type="search" id="ddSearch" aria-label="搜索音效" placeholder="搜索音效、场景或标注" autocomplete="off"/>
      <button type="submit" title="搜索音效" aria-label="搜索音效">${icon('chevrons-right')}</button>
    </form>`;
  dock.id='ddRail';dock.setAttribute('aria-label','音效导航');
  dock.innerHTML=`<div class="ddLogo" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
   <button id="ddPlayer">播放器</button><button id="ddLibrary">素材库</button><button id="ddFavorites">收藏</button>`;
  top.after(panel);top.insertBefore(dock,top.querySelector('.head-actions'));
  const hardware=document.createElement('div');
  hardware.className='ddControls';
  hardware.innerHTML=`<div class="ddLCD">
    <div class="ddTiny"><i></i><span id="ddIndicator">待机</span><span id="ddIndex"></span>
    <button id="ddSave" title="收藏素材" aria-label="收藏素材">${icon('bookmark')}</button></div>
    <div class="ddFooter"><span id="ddFormat"></span>
      <button id="ddDetail" aria-label="查看当前素材详情">查看详情 ${icon('chevron-right')}</button></div>
    <div class="ddEmpty"><svg class="ddIdle" viewBox="0 0 400 76" preserveAspectRatio="none" aria-hidden="true"></svg></div>
   </div>
   <div id="ddDial" role="slider" tabindex="0" aria-label="试听音量旋钮" aria-valuemin="0" aria-valuemax="100" title="拖动旋钮或滚轮调整试听音量，双击静音">
     <div class="ddWheel"><div class="ddHand"></div></div>
   </div>
   <div class="ddRead"><span>VOL</span><output id="ddLevel"></output></div>
   <span class="ddScrew"></span><span class="ddScrew ddOther"></span>`;
  deck.append(hardware);
  const itemName=$('deckName');
  const dial=$('ddDial'),volume=$('volume');
  const mediaQuery=window.matchMedia('(prefers-reduced-motion: reduce)');
  let held=null,drag=false,playView=false,raf=0,pointerX=0,pointerY=0;
  const freshVolume=()=>{
    const amount=Math.round(audio.volume*100);
    $('ddLevel').textContent=audio.muted?'静音':String(amount).padStart(2,'0');
    dial.style.setProperty('--amount',(amount*2.75-137.5)+'deg');
    dial.setAttribute('aria-valuenow',String(amount));
    dial.setAttribute('aria-valuetext',audio.muted?'静音':amount+'%');
  };
  const setVolume=value=>{
    volume.value=String(Math.min(1,Math.max(0,value)));
    volume.dispatchEvent(new Event('input',{bubbles:true}));freshVolume();
  };
  dial.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    held={id:e.pointerId,v:audio.volume,x:e.clientX,y:e.clientY};
    dial.setPointerCapture(e.pointerId);drag=true;dial.classList.add('held');
  });
  dial.addEventListener('pointermove',e=>{
    if(held&&held.id===e.pointerId)setVolume(held.v+(held.y-e.clientY+(e.clientX-held.x)*.55)/165)
  });
  for(const key of ['pointerup','pointercancel','lostpointercapture'])dial.addEventListener(key,()=>{held=null;drag=false;dial.classList.remove('held')});
  dial.onwheel=e=>{e.preventDefault();setVolume(audio.volume-Math.sign(e.deltaY)*.025)};
  dial.ondblclick=()=>$('mute').click();
  dial.onkeydown=e=>{
    if(!['ArrowLeft','ArrowDown','ArrowUp','ArrowRight','Home','End','Enter',' '].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Enter'||e.key===' ')return $('mute').click();
    setVolume(e.key==='Home'?0:e.key==='End'?1:audio.volume+(['ArrowLeft','ArrowDown'].includes(e.key)?-.02:.02));
  };
  audio.addEventListener('volumechange',freshVolume);
  const update=()=>{
    panel.classList.toggle('noTrack',!selected);
    const playing=selected&&!audio.paused&&!audio.ended&&mediaId===idOf(selected);
    panel.classList.toggle('isPlaying',!!playing);
    const rank=selected?currentRank():-1;
    const position=rank>=0?String(rank+1).padStart(2,'0')+' / '+fmt(resultCount):'';
    $('ddIndicator').textContent=playing?'正在播放':selected?'试听就绪':'待机';
    $('ddIndex').textContent=position;
    $('ddSave').disabled=!selected;
    $('ddSave').title=selected?.favorite?'取消收藏':'收藏素材';
    $('ddSave').setAttribute('aria-pressed',String(!!selected?.favorite));
    $('ddSave').setAttribute('aria-label',$('ddSave').title);
    $('ddFormat').textContent=selected ? [text(selected.format).toUpperCase(),selected.sampleRate?Number(selected.sampleRate)/1000+' kHz':''].filter(Boolean).join('   ·   ') : '本地素材';
    $('ddDetail').innerHTML=(selected?'查看详情':stats?.globalTotal?'浏览素材':$('importFolder').textContent.trim())+icon('chevron-right');
    $('ddLibrary').setAttribute('aria-pressed',String(!playView&&!query.favorite));
    $('ddFavorites').setAttribute('aria-pressed',String(!playView&&!!query.favorite));
    $('ddPlayer').setAttribute('aria-pressed',String(playView));
    freshVolume();
  };
  new MutationObserver(update).observe(itemName,{childList:true,characterData:true,subtree:true});
  new MutationObserver(update).observe($('collections'),{childList:true,subtree:true});
  for(const key of ['playing','pause','loadedmetadata','ended','waiting','error','emptied'])audio.addEventListener(key,update);
  function show(value){
    playView=value;root.classList.toggle('dd-mode',value);
    table.hidden=value;panel.hidden=!value;
    setDrawer(null);
    if(value){$('ddFace').append(deck);$('ddSearch').value=query.q||''}
    else root.append(deck);
    update();requestAnimationFrame(()=>{drawWave();syncSelectWidths()});
  }
  $('ddSave').onclick=async()=>{if(selected)await toggleFavorite(selected);update()};
  $('ddDetail').onclick=()=>{
    if(!selected&&!stats?.globalTotal)return $('importFolder').click();
    show(false);
    if(selected&&getComputedStyle($('openInfo')).display!=='none')$('openInfo').click();
    else if(selected)$('list').querySelector('.selected')?.scrollIntoView({block:'nearest'})
  };
  $('ddPlayer').onclick=()=>show(true);
  $('ddLibrary').onclick=()=>{
    const reset=!!query.favorite;show(false);
    if(reset)collection('all');
    $('list').focus();
  };
  $('ddFavorites').onclick=()=>{show(false);collection('fav');$('list').focus()};
  $('ddFind').onsubmit=e=>{
    e.preventDefault();
    const q=$('ddSearch').value.trim();show(false);
    changeFilters({q,favorite:'',category:'',subcategory:'',source:'',folder:'',kind:'',confidence:'',durationMin:'',durationMax:''});
    $('query').focus();
  };
  document.addEventListener('keydown',e=>{
    if(!playView||e.isComposing||e.altKey||e.defaultPrevented||document.querySelector('dialog[open]'))return;
    if(e.target.matches('input,textarea,select,[contenteditable=true]'))return;
    if((!e.ctrlKey&&!e.metaKey&&e.key==='/')||((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f')){
      e.preventDefault();e.stopImmediatePropagation();$('ddSearch').focus();$('ddSearch').select();
    }
  },true);
  const idle=hardware.querySelector('.ddIdle');
  let lines='';
  for(let i=0;i<125;i++){
    const x=i/124;
    const y=1+Math.sin(x*Math.PI)**2*(2+28*Math.cos(x*10)**2)*(.30+.7*Math.abs(Math.sin(i*21.17)*Math.cos(i*3.7)));
    lines+='M'+x*400+' '+(38-y)+'v'+2*y;
  }
  idle.innerHTML='<path d="'+lines+'" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>';
  function reflect(){
    raf=0;
    panel.style.setProperty('--dd-y',pointerX*5+'deg');panel.style.setProperty('--dd-x',-pointerY*5+'deg');
    panel.style.setProperty('--dd-light',(50+pointerX*65)+'%');
    panel.style.setProperty('--dd-slide',pointerX*36+'px');
    panel.style.setProperty('--dd-reflect',(pointerX*65-39)+'deg')
  }
  window.addEventListener('pointermove',e=>{
    if(!playView||drag||mediaQuery.matches||e.buttons!==0||document.querySelector('dialog[open]'))return;
    pointerX=e.clientX/innerWidth-.5;pointerY=e.clientY/innerHeight-.5;if(!raf)raf=requestAnimationFrame(reflect)
  },{passive:true});
  function resetLight(){pointerX=pointerY=0;reflect()}
  document.documentElement.addEventListener('pointerleave',resetLight);
  window.addEventListener('blur',resetLight);
  mediaQuery.addEventListener('change',resetLight);
  show(true)
})();

;(()=>{
  const panel=document.createElement('dialog');
  panel.id='ddStemDialog';
  panel.setAttribute('aria-labelledby','ddStemTitle');
  panel.innerHTML='<div class="ddStemHeading"><strong id="ddStemTitle">离线六轨分离</strong><button id="ddHide" aria-label="收起分轨窗口">'+icon('x')+'</button></div>'+
    '<div id="ddSource"></div><progress max="1" id="ddStemBar" value="0"></progress>'+
    '<p id="ddReport" role="status"></p><p id="ddPath"></p><div id="ddStems"></div>'+
    '<p class="ddStemNote">人声、鼓、贝斯、吉他、钢琴和其他声部，分别保存为 44.1 kHz 双声道 WAV。全程本地处理，分离结果可能有串音。</p>'+
    '<div class="ddStemActions"><button id="ddSplitCancel">取消分轨</button><button id="ddResult">打开结果文件夹</button><button id="ddDismiss">收起</button></div>';
  document.body.append(panel);
  const btn=document.createElement('button');
  btn.id='ddSplit';btn.title='选择导出文件夹后立即分离 6 轨 WAV，原文件保留';
  btn.setAttribute('aria-label','一键分轨');
  $('ddRail').append(btn);
  const lcd=document.createElement('button');lcd.id='ddLCDAction';lcd.title=btn.title;
  $('ddFormat').replaceChildren(lcd);
  const current=$('ddFormat');
  current.insertAdjacentElement('afterend',lcd);
  current.hidden=true;
  const post=(action,payload)=>api('/api/stems/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const inProgress=()=>!!window.__ddStemBusy;
  let job='',done=null,stopping=false;
  function controls(label){
    btn.textContent=label;lcd.textContent=label;
    $('ddSplitCancel').hidden=!inProgress()||!job;
    $('ddSplitCancel').disabled=stopping;
    $('ddDismiss').textContent=inProgress()?'收起':'完成';
    $('ddResult').hidden=!done;
  }
  controls('一键分轨');
  function display(){
    if(!panel.open)panel.showModal();
  }
  function finish(data){
    window.__ddStemBusy=false;
    done=data.state==='done'?data:null;
    $('ddReport').textContent=data.message||'分轨未完成';
    $('ddPath').textContent=done?.path||'';
    $('ddStemBar').value=done?1:0;
    $('ddStems').replaceChildren();
    for(const name of done?.files||[]){
       const entry=document.createElement('span');entry.textContent=name;$('ddStems').append(entry)
    }
    controls('一键分轨');
    if(!panel.open){
       notify(data.message,5000);
       if(done&&!document.querySelector('dialog[open]'))display()
    }
  }
  async function run(){
    if(inProgress()){if(job)display();return}
    if(!selected){
       if(!stats?.globalTotal){$('importFolder').click();return}
       $('ddLibrary').click();notify('请先选中一条本地音频');return
    }
    const id=idOf(selected),title=titleOf(selected);
    const native=window.webkit?.messageHandlers?.stemFolder;
    const windows=window.soundDesk?.stemFolder;
    if(!native&&!windows){notify('请在工作台桌面版选择保存位置。');return}
    job='';done=null;stopping=false;window.__ddStemBusy=true;controls('选择目录…');
    try{
      const chosen=native?await native.postMessage(null):await windows();
      if(!chosen||chosen.cancelled||chosen.canceled){window.__ddStemBusy=false;controls('一键分轨');return}
      if(chosen.error||!chosen.ticket)throw Error(chosen.error||'请重新选择导出目录');
      if(idOf(selected)!==id)throw Error('所选音频已改变，请重新选择');
      $('ddSource').textContent=title;
      $('ddReport').textContent='正在读取本地音频';
      $('ddStems').replaceChildren();$('ddStemBar').value=0;
      $('ddPath').textContent=chosen.path;display();
      const task=await post('start',{id,ticket:chosen.ticket});job=task.id;
      controls('分轨中…');
      let errors=0;
      while(true){
        let state;
        try{state=await post('status',{job});errors=0}
        catch(e){if(++errors>=4)throw e;await new Promise(r=>setTimeout(r,1000));continue}
        if(state.state!=='running'){finish(state);break}
        const n=Math.round(state.progress*100);
        $('ddReport').textContent=state.message+' · '+n+'%';
        $('ddStemBar').value=state.progress;controls(stopping?'取消中…':'分轨 '+n+'%');
        await new Promise(r=>setTimeout(r,540));
      }
    }catch(e){finish({state:'failed',message:e.message||'无法分轨，请检查文件和目录权限。'})}
  }
  $('ddSplitCancel').onclick=async()=>{
    if(!job||!inProgress())return;
    stopping=true;controls('取消中…');
    try{await post('cancel',{job})}catch(e){stopping=false;$('ddReport').textContent=e.message}
  };
  $('ddResult').onclick=()=>post('show',{job}).catch(e=>$('ddReport').textContent=e.message);
  $('ddDismiss').onclick=$('ddHide').onclick=()=>panel.close();
  btn.onclick=lcd.onclick=run;
})();


// Sound finish presets are stored locally in the existing user settings.
;(()=>{
 const tones={
  copper:['曜石铜','#322b29','#100c0b','#eab79b','#ff734a'],
  silver:['冰川银','#c1c8d1','#10161d','#bde1f9','#75b9fc'],
  violet:['电光紫','#514078','#1a1029','#e4c6ff','#bb84ff'],
  sea:['深海蓝','#1c4862','#041626','#95d6fb','#48dfcf'],
  pearl:['珍珠白','#efebe3','#e6e4dc','#493930','#cb5935'],
  moss:['松石绿','#264136','#0c1d17','#ccebd7','#91dd9a'],
  ember:['樱桃红','#761e29','#220c11','#ffd6ca','#ff717c']
 };
 const keys=['body','screen','wave','light'],labels=['机身','屏幕','波形','灯光'];
 const custom=()=>keys.map(k=>$('ddColor-'+k).value);
 const form=document.createElement('dialog');
 form.id='ddSkinDialog';form.setAttribute('aria-label','播放器皮肤');
 form.innerHTML='<h3>播放器皮肤</h3><div id="ddPresets"></div><div id="ddMyColors"></div><footer><button id="ddSkinCancel">取消</button><button id="ddSkinApply">保存皮肤</button></footer>';
 document.body.append(form);
 const btn=document.createElement('button');
 btn.id='ddSkins';btn.title='更换或自定义播放器皮肤';btn.innerHTML='<i></i>皮肤';
 $('ddStage').append(btn);
 let stored={name:'copper',colors:tones.copper.slice(1)},mine=null,editing=false;
 const validColors=arr=>Array.isArray(arr)&&arr.length===4&&arr.every(x=>/^#[0-9a-f]{6}$/i.test(x));
 function contrast(color){
   const rgb=color.match(/[\da-f]{2}/ig).map(n=>parseInt(n,16));
   return rgb[0]*.299+rgb[1]*.587+rgb[2]*.114>148?'#110f12':'#fffaf7'
 }
 function paint(colors){
   const root=$('ddStage');
   root.classList.toggle('skin-on',colors.join()!==tones.copper.slice(1).join());
   keys.forEach((k,i)=>{
      $('ddColor-'+k).value=colors[i];
      root.style.setProperty('--dd-'+k+'-tone',colors[i]);
      root.style.setProperty('--dd-'+k+'-text',contrast(colors[i]));
   });
   const [body,screen,wave,light]=colors;
   window.ddWaveTheme={wave,light};
   root.style.setProperty('--dd-accent',contrast(light)===contrast(screen)?'var(--dd-screen-text)':light);
   $('ddFlare').querySelectorAll('stop').forEach(x=>x.setAttribute('stop-color',light));
   const bg=$('ddSkinDialog');
   bg.style.setProperty('--sd',body);bg.style.setProperty('--sl',light);
   for(const n of bg.querySelectorAll('button[data-skin]')){
     const entry=n.dataset.skin;
     n.setAttribute('aria-pressed',String((entry==='custom'?mine:tones[entry].slice(1))?.join()===colors.join()));
   }
   drawWave()
 }
 function preset(name,label,colors){
   const button=document.createElement('button');
   button.dataset.skin=name;button.type='button';
   const sample=document.createElement('i');
   sample.style.background='linear-gradient(116deg,'+colors[0]+' 0%,'+colors[0]+' 43%,'+colors[1]+' 44%,'+colors[1]+' 72%,'+colors[3]+' 73%)';
   button.append(sample,document.createTextNode(label));
   button.onclick=()=>paint(name==='custom'?mine:colors);
   $('ddPresets').append(button)
 }
 keys.forEach((key,i)=>{
   const box=document.createElement('label'),input=document.createElement('input');
   input.id='ddColor-'+key;input.type='color';input.title='自定义'+labels[i];
   input.oninput=()=>paint(custom());box.append(input,document.createTextNode(labels[i]));$('ddMyColors').append(box)
 });
 function picker(){
   $('ddPresets').replaceChildren();
   for(const [k,[name,...palette]] of Object.entries(tones))preset(k,name,palette);
   if(mine)preset('custom','我的配色',mine);
   paint(stored.colors);form.showModal();
 }
 btn.onclick=()=>{editing=true;picker()};
 function cancel(){editing=false;paint(stored.colors);form.close()}
 form.oncancel=e=>{e.preventDefault();cancel()};$('ddSkinCancel').onclick=cancel;
 $('ddSkinApply').onclick=async()=>{
   const colors=custom();const selected=Object.keys(tones).find(k=>tones[k].slice(1).join()===colors.join())||'custom';
   const next={name:selected,colors,mine:selected==='custom'?colors:mine};
   $('ddSkinApply').disabled=true;
   try{
      await api('/api/player-skin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});
      stored=next;mine=next.mine;editing=false;form.close();paint(colors);notify('播放器皮肤已保存');
   }catch(e){notify(e.message)}
   finally{$('ddSkinApply').disabled=false}
 };
 api('/api/player-skin').then(data=>{
    if(validColors(data.colors)){stored=data;mine=validColors(data.mine)?data.mine:null;if(!editing)paint(stored.colors)}
 }).catch(()=>notify('暂时无法读取皮肤，已使用默认配色'));
})();

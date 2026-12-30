"use strict";
const $ = (selector) => document.querySelector(selector);
const icons = (name) =>
  `<svg aria-hidden="true" class="ico"><use href="/icons.svg#i-${name}"></use></svg>`;
const e = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const SECTIONS = {
  directing: "导演视听",
  writing: "编剧",
  aesthetics: "审美",
  other: "其他资料",
};
const SICON = {
  directing: "movie",
  writing: "script",
  aesthetics: "palette",
  other: "archive",
};
const KINDS = {
  video: "视频",
  book: "书籍",
  audio: "音频",
  text: "文稿",
  archive: "资料包",
};
const KICON = {
  video: "video",
  book: "book-2",
  audio: "headphones",
  text: "file-text",
  archive: "archive",
};
const fmt = (n) => Number(n || 0).toLocaleString("zh-CN");
function dateKey(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
function clock(n) {
  n = Math.max(0, Math.floor(Number(n) || 0));
  const sec = String(n % 60).padStart(2, "0");
  const min = Math.floor(n / 60);
  return min < 60
    ? `${min}:${sec}`
    : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}:${sec}`;
}
const isMedia = (item) => ["video", "audio"].includes(item?.kind);
const itLink = (item, pos) =>
  "#/study/" +
  encodeURIComponent(item.id) +
  (pos == null ? "" : "?at=" + encodeURIComponent(pos));
const apiId = (id) => encodeURIComponent(id);
let data = { items: [], map: new Map(), counts: {}, collections: new Map() },
  state = {
    goal: 90,
    progress: {},
    notes: [],
    tasks: [],
    days: {},
    checkins: {},
    reviews: {},
  };
let pending = Promise.resolve(),
  noticeTimer = 0,
  pageKey = 0,
  page = "",
  study = null,
  scanTimer = 0,
  libraryOrigin = "#/library",
  deckId = "",
  revealed = false;
let nativeClosing = false;
let creatingPractice = false;
let requestedListening = "";
document.addEventListener("click", (ev) => {
  const link = ev.target.closest?.('a[href^="#/listen/"]');
  if (link && ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey)
    requestedListening = link.hash;
});
let hoursBuffer = 0,
  lastClock = performance.now(),
  lastInput = Date.now(),
  flushRunning = false;
let tableMode;
try {
  tableMode = localStorage.getItem("ykLibraryView") || "list";
} catch {
  tableMode = "list";
}
const $main = $("#main");
function notify(text) {
  const node = $("#toast");
  node.textContent = text;
  node.classList.add("show");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => node.classList.remove("show"), 3400);
}
async function json(url, body) {
  const response = await fetch(
    url,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  let result;
  try {
    result = await response.json();
  } catch {
    throw Error("本机学习服务暂时无法读取该资料。");
  }
  if (!response.ok)
    throw Error(result.error || result.message || "操作未完成，请重试。");
  return result;
}
function action(payload) {
  const work = pending.then(async () => {
    const result = await json("/api/action", payload);
    state = result;
    return result;
  });
  pending = work.catch(() => {});
  return work;
}
function clicked(operation) {
  Promise.resolve()
    .then(operation)
    .catch((error) => notify(error.message));
}
function norm(x) {
  return String(x ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .trim();
}
function loadData(items) {
  const map = new Map(),
    counts = {},
    collections = new Map();
  for (const item of items) {
    map.set(String(item.id), item);
    counts[item.section] = (counts[item.section] || 0) + 1;
    item._search = norm(
      [
        item.title,
        item.collection,
        SECTIONS[item.section],
        KINDS[item.kind],
        item.format,
      ]
        .filter(Boolean)
        .join(" "),
    );
    const key = String(item.collection || "");
    if (!collections.has(key)) collections.set(key, []);
    collections.get(key).push(item);
  }
  data = { items, map, counts, collections };
}
function navlink(href, icon, label, active, count) {
  return `<a class="navlink ${active ? "active" : ""}" ${active ? 'aria-current="page"' : ""} href="${href}">${icons(icon)}<span>${label}</span>${count == null ? "" : `<small>${fmt(count)}</small>`}</a>`;
}
function nav(current, section) {
  $("#navigation").innerHTML =
    `<div class="navgroup">${navlink("#/home", "layout-dashboard", "今日学习", current === "home")}${navlink("#/online", "external-link", "在线学习", current === "online")}${navlink("#/library", "books", "全部资料", current === "library" && !section)}${navlink("#/teaching", "books", "专业研习", current === "teaching")}${navlink("#/review", "notebook", "复学笔记", current === "review")}${navlink("#/goals", "target", "任务与打卡", current === "goals")}</div><div class="navgroup"><h2>学习分区</h2>${Object.entries(
      SECTIONS,
    )
      .map(([id, name]) =>
        navlink(
          "#/library?section=" + id,
          SICON[id],
          name,
          current === "library" && section === id,
          data.counts[id] || 0,
        ),
      )
      .join(
        "",
      )}</div><div class="navgroup">${navlink("#/settings", "settings", "资料库管理", current === "settings")}</div>`;
}
function title(name, tag, right = "") {
  document.title = name + " · 学习";
  $("#crumb").textContent = name;
  return `<div class="headrow"><div><div class="kicker">${e(tag)}</div><h1>${e(name)}</h1></div>${right ? `<span class="meta">${right}</span>` : ""}</div>`;
}
function thumb(item) {
  return `<span class="thumb ${e(item.kind)}">${icons(KICON[item.kind] || "file-text")}${["book", "video"].includes(item.kind) ? `<img alt="" loading="lazy" decoding="async" src="/thumb/${apiId(item.id)}">` : ""}</span>`;
}
document.addEventListener(
  "error",
  (ev) => {
    const img = ev.target;
    if (img.tagName === "IMG" && img.closest(".thumb")) img.hidden = true;
  },
  true,
);
function blank(head, detail, icon = "books", link = "") {
  return `<div class="blank">${icons(icon)}<strong>${e(head)}</strong>${e(detail)}${link ? `<div class="empty-action">${link}</div>` : ""}</div>`;
}
function audioEntry(item) {
  const audio = item?.bookAudio;
  if (!audio) return "";
  if (audio.status === "unavailable")
    return `<span class="audio-missing" title="${e(audio.reason || "暂时没有可用音频")}">暂无音频</span>`;
  if (audio.status !== "ready") return "";
  const label = audio.label === "知识点导听" ? "听导读" : audio.label || "听书";
  return `<a class="audio-entry" href="#/listen/${apiId(item.id)}" aria-label="${e(label + " · " + item.title)}">${icons("headphones")}${e(label)}</a>`;
}
function pairedItem(item, readLink, grid = false) {
  const entry = audioEntry(item);
  return entry ? `<div class="${grid ? "book-tile" : "book-row"}">${readLink}${entry}</div>` : readLink;
}
function itemRow(item, position) {
  return pairedItem(item, `<a class="assetrow" href="${itLink(item, position)}">${thumb(item)}<span class="assetinfo"><strong>${e(item.title)}</strong><small>${e(SECTIONS[item.section] || "资料")} · ${e(KINDS[item.kind] || "文件")}${item.collection ? "　" + e(item.collection) : ""}</small></span>${icons("chevron-right")}</a>`);
}
function libraryRow(item, grid = false) {
  if (grid)
    return pairedItem(item, `<a class="griditem" href="${itLink(item)}">${thumb(item)}<div class="details"><small>${e(SECTIONS[item.section] || "资料")} ／ ${e(KINDS[item.kind] || "文件")}</small><h3>${e(item.title)}</h3><small>${e(item.collection || item.format)}</small></div></a>`, true);
  return pairedItem(item, `<a class="tableitem" href="${itLink(item)}">${thumb(item)}<div class="tablemeta"><strong>${e(item.title)}</strong><small>${e(SECTIONS[item.section] || "资料")} · ${e(item.collection || KINDS[item.kind])}</small></div><span class="kindlabel">${e((item.format || item.kind).toUpperCase())}</span>${icons("chevron-right")}</a>`);
}
function updated(record) {
  return typeof record?.updated === "number"
    ? record.updated
    : Date.parse(record?.updated) || 0;
}
function lastListened(item) {
  return item?.bookAudio?.status === "ready" &&
    updated(state.audioProgress?.[item.id]) > updated(state.progress?.[item.id]);
}
function listRecents() {
  const latest = new Map();
  for (const [id, rec] of Object.entries(state.progress || {})) latest.set(id, updated(rec));
  for (const [id, rec] of Object.entries(state.audioProgress || {})) {
    if (data.map.get(id)?.bookAudio?.status === "ready")
      latest.set(id, Math.max(latest.get(id) || 0, updated(rec)));
  }
  return [...latest]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => data.map.get(id))
    .filter(Boolean);
}
function firstCourse(section, kind) {
  let best = null;
  for (const x of data.items) {
    if (x.section !== section || x.kind !== kind) continue;
    let score = 0;
    if (/(?:01|第[一1]课|第一讲|导论|入门|概述|序章|第一章)/i.test(x.title))
      score += 2;
    if (/分镜|视听语言|构图|摄影|镜头语言|编剧|故事|色彩|美学/.test(x.title))
      score += 4;
    if (/预告|花絮|片头|二维码|赠品|宣传|作业提交|片尾/.test(x.title))
      score -= 7;
    if (!best || score > best.score) best = { x, score };
    if (score === 6) break;
  }
  return best?.x;
}
let seedItems = [];
function pickSeeds() {
  const options = [
    ["directing", "video"],
    ["writing", "book"],
    ["aesthetics", "book"],
    ["writing", "video"],
    ["aesthetics", "video"],
    ["directing", "book"],
  ];
  const picks = options.map((v) => firstCourse(...v)).filter(Boolean);
  return [
    ...new Map(
      [...picks, ...data.items.slice(0, 12)].map((x) => [x.id, x]),
    ).values(),
  ].slice(0, 8);
}
function weekdayPanel() {
  const today = new Date(),
    todayKey = dateKey(today),
    seconds = state.days?.[todayKey] || 0,
    goal = state.goal || 90,
    m = Math.floor(seconds / 60),
    checked = !!state.checkins?.[todayKey];
  const cells = [];
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const k = dateKey(d),
      done = state.checkins?.[k],
      min = Math.floor((state.days?.[k] || 0) / 60);
    cells.push(
      `<div class="${k === todayKey ? "current" : ""} ${min ? "studied" : ""} ${done ? "done" : ""}" title="${k}　${min} 分钟${done ? "，已打卡" : ""}"><small>${"一二三四五六日"[i]}</small><span class="dmark">${done ? icons("check") : d.getDate()}</span></div>`,
    );
  }
  return `<section class="checkpanel"><div class="checklabel"><div class="checktitle">${icons("calendar-check")}<b>今日打卡</b></div><a href="#/goals" title="调整每日目标" aria-label="调整每日目标">${icons("adjustments-horizontal")}</a></div><div class="goalnumber"><b>${m}</b><span>/ ${goal} 分钟</span></div><div class="meter" role="progressbar" aria-label="学习进度" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(goal, m)}"><i style="width:${Math.min(100, (m / goal) * 100)}%"></i></div><span class="statusline">${checked ? "今日已打卡" : m >= goal ? "今日目标已达成" : `距目标还有 ${Math.max(0, goal - m)} 分钟`}</span><div class="weekday">${cells.join("")}</div></section>`;
}
function taskRows(tasks, canDelete = false) {
  return tasks
    .map(
      (t) =>
        `<div class="taskline ${t.done ? "done" : ""}"><button class="checkbutton" data-toggle="${e(t.id)}" role="checkbox" aria-checked="${!!t.done}"><span class="checkbox">${t.done ? icons("check") : ""}</span><span class="taskbody">${e(t.title)}</span></button>${canDelete ? `<button class="note-delete" data-deltask="${e(t.id)}" aria-label="删除任务">${icons("trash")}</button>` : ""}</div>`,
    )
    .join("");
}
function heroTitle(item) {
  if (!item) return "打开你的学习资料库";
  if (

    /视听语言部分.*景别/.test(item.title)
  )
    return "景别";
  return item.title;
}
function setHome() {
  nav("home");
  const recents = listRecents(),
    candidate = recents[0] || seedItems[0],
    rest = [
      ...new Map(
        [...recents.slice(1), ...seedItems]
          .filter((x) => x.id !== candidate?.id)
          .map((x) => [x.id, x]),
      ).values(),
    ].slice(0, 5);
  const resumeAudio = lastListened(candidate);
  const tasks = state.tasks || [];
  const date = new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date());
  $main.innerHTML =
    title("今日学习", "STUDY DESK", e(date)) +
    `<div class="mast"><section class="hero"><div class="herotext"><div class="hero-meta">${icons(recents.length ? "history" : "movie")} ${recents.length ? "上次学到" : "从这里开始"}<span>／</span>${e(SECTIONS[candidate?.section] || "学习资料")}${heroTitle(candidate) === "景别" ? " · 第 1 讲" : ""}</div><h2 class="${heroTitle(candidate).length <= 8 ? "short-title" : ""}">${e(heroTitle(candidate))}</h2><span class="collection">${e(candidate?.collection || "本机课程与书籍")}</span><a class="primary" href="${resumeAudio ? "#/listen/"+apiId(candidate.id) : candidate ? itLink(candidate) : "#/settings"}">${icons(recents.length ? "player-play" : candidate && isMedia(candidate) ? "player-play" : "book-2")}${resumeAudio ? "继续听书" : recents.length ? "继续学习" : candidate ? "开始学习" : "管理资料"}</a>${resumeAudio ? `<a class="audio-entry" href="${itLink(candidate)}">${icons("book-2")}回到书页</a>` : audioEntry(candidate)}</div></section>${weekdayPanel()}</div><div class="dashlower"><section><div class="blockhead"><h2>课程与书籍</h2><a class="soft" href="#/library">查看全部 ${icons("arrow-right")}</a></div><div class="assetlist">${rest.length ? rest.map((x) => itemRow(x)).join("") : blank("资料架暂时为空", "请在「本地素材」添加课件、书籍或文件夹。")}</div></section><section><div class="blockhead"><h2>学习任务</h2><a class="soft" href="#/goals">管理 ${icons("arrow-right")}</a></div><div class="taskmini">${tasks.length ? taskRows([...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)].slice(0, 5)) : `<p class="firstempty">先给今天留一个小任务。</p><a class="secondary" href="#/goals">${icons("plus")}添加任务</a>`}</div></section></div>`;
}
function libLink(params, updates) {
  const p = new URLSearchParams(params);
  Object.entries(updates).forEach(([k, v]) => {
    if (v == null || v === "") p.delete(k);
    else p.set(k, String(v));
  });
  return "#/library" + (p.size ? "?" + p.toString() : "");
}
function library(params) {
  const section = params.get("section") || "",
    q = (params.get("q") || "").trim(),
    kind = params.get("kind") || "",
    collection = params.get("collection") || "",
    requested = Math.max(1, parseInt(params.get("p")) || 1);
  const prep = data.items.filter(
    (x) =>
      (!section || x.section === section) &&
      (!kind || x.kind === kind) &&
      (!q ||
        norm(q)
          .split(/\s+/)
          .every((w) => x._search.includes(w))),
  );
  const collCount = new Map();
  for (const x of prep) {
    const name = x.collection || "";
    if (name) collCount.set(name, (collCount.get(name) || 0) + 1);
  }
  const results = collection
    ? prep.filter((x) => x.collection === collection)
    : prep;
  const size = 24,
    pages = Math.max(1, Math.ceil(results.length / size)),
    current = Math.min(requested, pages),
    part = results.slice((current - 1) * size, current * size);
  const heading = q ? "搜索结果" : SECTIONS[section] || "全部资料";
  nav("library", section);
  const counts = fmt(results.length) + " 份资料";
  const option = (value, label, selected) =>
    `<option value="${e(value)}" ${selected ? "selected" : ""}>${e(label)}</option>`;
  $main.innerHTML =
    title(heading, "LEARNING LIBRARY", e(counts)) +
    `<div class="filters"><label>分区<select id="sectionFilter" aria-label="学科分区">${option("", "全部", !section)}${Object.entries(
      SECTIONS,
    )
      .map(([v, l]) => option(v, l, v === section))
      .join(
        "",
      )}</select></label><label>类型<select id="kindFilter" aria-label="资料类型">${option("", "全部", !kind)}${Object.entries(
      KINDS,
    )
      .map(([v, l]) => option(v, l, v === kind))
      .join(
        "",
      )}</select></label><label>系列<select id="collectionFilter" aria-label="课程或书籍系列">${option("", "全部系列", !collection)}${[
      ...collCount,
    ]
      .sort((a, b) => a[0].localeCompare(b[0], "zh-CN", { numeric: true }))
      .map(([v, n]) => option(v, v + " · " + n, collection === v))
      .join(
        "",
      )}</select></label>${q ? `<a class="chip" href="${e(libLink(params, { q: "", p: "" }))}" title="清除搜索">${e(q)} ×</a>` : ""}<div class="right modes"><button data-mode="list" class="iconbtn ${tableMode === "list" ? "activeview" : ""}" aria-label="列表视图" aria-pressed="${tableMode === "list"}">${icons("list-details")}</button><button data-mode="grid" class="iconbtn ${tableMode === "grid" ? "activeview" : ""}" aria-label="卡片视图" aria-pressed="${tableMode === "grid"}">${icons("layout-grid")}</button></div></div>${!part.length ? blank("没有找到匹配资料", "可以更换关键词或清除筛选条件。", "search", '<a class="secondary" href="#/library">清除筛选</a>') : tableMode === "list" ? `<div class="tablelist">${part.map(item=>libraryRow(item)).join("")}</div>` : `<div class="assetgrid">${part.map(item=>libraryRow(item,true)).join("")}</div>`}${pages > 1 ? `<div class="pagenav"><button data-page="1" ${current === 1 ? "disabled" : ""} aria-label="第一页">${icons("chevrons-left")}</button><button data-page="${current - 1}" ${current === 1 ? "disabled" : ""}>上一页</button><span>${current} / ${fmt(pages)}</span><button data-page="${current + 1}" ${current === pages ? "disabled" : ""}>下一页</button><button data-page="${pages}" ${current === pages ? "disabled" : ""} aria-label="最后一页">${icons("chevrons-right")}</button></div>` : ""}`;
  for (const [id, key] of [
    ["sectionFilter", "section"],
    ["kindFilter", "kind"],
    ["collectionFilter", "collection"],
  ])
    $("#" + id).onchange = (ev) => {
      const upd = { [key]: ev.target.value, p: null };
      if (key !== "collection") upd.collection = null;
      location.hash = libLink(params, upd);
    };
  for (const b of document.querySelectorAll("[data-page]"))
    b.onclick = () => {
      location.hash = libLink(params, { p: b.dataset.page });
    };
  for (const b of document.querySelectorAll("[data-mode]"))
    b.onclick = () => {
      tableMode = b.dataset.mode;
      try {
        localStorage.setItem("ykLibraryView", tableMode);
      } catch {}
      library(params);
    };
  libraryOrigin = location.hash;
}

function displayPosition(item, position) {
  const n = Math.max(0, Math.floor(+position || 0));
  return isMedia(item)
    ? clock(n)
    : "书卡 " + fmt(Math.floor(n / 1000) + (n % 1000) + 1);
}
function currentPosition() {
  if (!study) return 0;
  const el = $("#player");
  if (study.listening || isMedia(study.item))
    return el?.readyState ? Math.max(0, el.currentTime || 0) : study.position;
  return study.cursor * 1000 + study.cardIndex;
}
function noteClock() {
  if (!study) return;
  const node = $("#stampNow");
  if (node)
    node.innerHTML =
      icons(isMedia(study.item) ? "clock" : "bookmark") +
      e(displayPosition(study.item, study.anchor ?? currentPosition()));
}
function savePosition(s = study, pos = currentPosition(), force = false) {
  if (!s) return;
  const n = Math.max(0, Number(pos) || 0);
  if (
    !force &&
    s.written != null &&
    Math.abs(s.written - n) < (s.listening || isMedia(s.item) ? 3 : 1)
  )
    return;
  s.written = n;
  action({ type: s.listening ? "audioProgress" : "progress", itemId: s.item.id, position: n }).catch((err) =>
    notify(err.message),
  );
}
function updateBookmarkButton() {
  const btn = $("#bookmarkCard");
  const card = study?.pack?.cards?.[study.cardIndex];
  if (!btn || !card) return;
  const saved = (state.notes || []).some(n => n.itemId === study.item.id && n.cardId === card.id);
  btn.disabled = saved;
  btn.innerHTML = icons(saved ? "check" : "bookmark") + (saved ? "已加入复学" : "加入复学");
}
function renderNotes() {
  if (!study || !$("#notelist")) return;
  const notes = (state.notes || [])
    .filter((x) => x.itemId === study.item.id)
    .sort((a, b) => a.position - b.position);
  updateBookmarkButton();
  $("#noteCount").textContent = notes.length;
  $("#notelist").innerHTML = notes.length
    ? notes
        .map(
          (n) =>
            `<div class="noteline"><div class="top"><button class="stamp" data-seek="${e(n.position)}" title="跳回标注位置">${icons(isMedia(study.item) ? "player-play" : "bookmark")} ${e(displayPosition(study.item, n.position))}</button><button class="note-delete" data-delnote="${e(n.id)}" aria-label="删除这条笔记">${icons("trash")}</button></div><p>${e(n.body)}</p></div>`,
        )
        .join("")
    : '<p class="firstempty">这份资料还没有旁注。</p>';
}
function studySide() {
  return `<aside class="notepanel"><div class="nphead"><strong>${icons("pencil")} 知识旁注</strong><span class="count" id="noteCount"></span></div><form id="noteForm"><textarea id="noteText" required maxlength="12000" aria-label="知识点笔记" placeholder="记下一个知识点，或你想到的例子…"></textarea><div class="actions"><span class="stamp" id="stampNow"></span><button type="submit" class="primary">${icons("plus")}保存笔记</button></div></form><div id="notelist" class="notelist"></div></aside>`;
}
function updateReaderButtons() {
  if (!study) return;
  const b = $("#readingClock");
  if (!b) return;
  b.innerHTML =
    icons(study.reading ? "player-pause" : "player-play") +
    (study.reading ? "暂停计时" : "开始阅读计时");
  b.setAttribute("aria-pressed", String(study.reading));
}
function rawOpen(item) {
  return json("/api/open", { itemId: item.id }).catch((err) => {
    throw Error(err.message || "原文件暂时无法打开");
  });
}
async function compatibility(s, el) {
  if (s !== study) return;
  const msg = $("#mediaMessage");
  if (s.compat === "ready" || s.compat === "error") {
    msg.textContent = "这个文件未能在内置播放器播放。可以打开原文件继续学习。";
    return;
  }
  if (s.compat === "working") return;
  s.compat = "working";
  msg.textContent = "正在准备兼容播放…";
  while (s === study) {
    try {
      const status = await json("/api/compatible/" + apiId(s.item.id));
      if (s !== study) return;
      if (status.status === "ready" && status.url?.startsWith("/compatible/")) {
        s.compat = "ready";
        msg.textContent = "已切换到兼容版本。";
        el.src = status.url;
        el.load();
        return;
      }
      if (status.status !== "working")
        throw Error(status.message || "未能准备兼容版本。");
      msg.textContent =
        status.message || "正在准备兼容版本，完成后可在此播放。";
    } catch (err) {
      if (s === study) {
        s.compat = "error";
        msg.textContent = err.message + "　可打开原文件。";
      }
      return;
    }
    await new Promise((done) => setTimeout(done, 2100));
  }
}
function renderMedia(s) {
  const item = s.item;
  $("#studyMaterial").innerHTML =
    `<div class="mediaPanel"><div class="mediascreen ${item.kind === "audio" ? "audio" : ""}">${item.kind === "audio" ? '<audio id="player" preload="metadata" controls></audio>' : '<video id="player" preload="metadata" controls playsinline></video>'}</div><div id="mediaMessage" class="message" role="status"></div><div class="mediafoot"><span class="quiet" id="playstatus">播放时自动记录学习时间</span><button class="smallbtn" data-open>${icons("external-link")} 打开原件</button></div></div>`;
  bindPlayer(s, "/media/" + apiId(item.id));
}
function bindPlayer(s, source) {
  StudioStudy.attach($("#player"));
  const player = $("#player");
  player.addEventListener("loadedmetadata", () => {
    if (study !== s) return;
    const t = s.listening && player.duration - s.position < 0.7 ? 0 : Number.isFinite(player.duration)
      ? Math.min(s.position, Math.max(0, player.duration - 0.15))
      : s.position;
    if (t > 0)
      try {
        player.currentTime = t;
      } catch {}
    noteClock();
  });
  player.addEventListener("timeupdate", () => {
    if (study !== s) return;
    s.position = player.currentTime;
    noteClock();
    if (Date.now() - s.lastSaved > 9000) {
      s.lastSaved = Date.now();
      savePosition(s, s.position);
    }
  });
  player.addEventListener("playing", () => {
    if (study !== s) return;
    s.playing = true;
    $("#playstatus").textContent = "播放中 · 正在记录学习时间";
  });
  for (const ev of ["pause", "waiting", "stalled", "ended"])
    player.addEventListener(ev, () => {
      if (study !== s) return;
      s.playing = false;
      $("#playstatus").textContent =
        ev === "ended"
          ? "已播放完毕"
          : ev === "pause"
            ? "已暂停"
            : "等待读取文件…";
      if (["pause", "ended"].includes(ev)) {
        savePosition(s, currentPosition(), Boolean(s.listening));
        flushTime();
      }
    });
  player.addEventListener("error", () => {
    if (study !== s) return;
    if (!s.listening) return compatibility(s, player);
    s.playing = false;
    $("#playstatus").textContent = "暂时无法播放，请检查音频文件后重试。";
  });
  player.src = source;
}
function renderCard(s) {
  const pack = s.pack,
    card = pack?.cards?.[s.cardIndex];
  const wrap = $("#studyMaterial");
  if (!wrap || study !== s) return;
  if (!card) {
    const alternatives = (pack?.related || []).filter(x => data.map.has(String(x.id)) && x.id !== s.item.id);
    const alternativesHTML = alternatives.length ? `<div class="altversions"><b>可读版本</b>${alternatives.map(x => `<a class="soft" href="${itLink(x)}">${e(x.title)} ${icons("arrow-right")}</a>`).join("")}</div>` : "";
    const canSkip = pack?.nextCursor != null && Number(pack.nextCursor) > s.cursor;
    wrap.innerHTML = `<div class="readcard">${blank("暂时没有可显示的知识卡", pack?.message || "可以打开原件阅读，并在右侧记录知识点。", "book-2")}${alternativesHTML}<div class="readcontrols">${canSkip?'<button id="skipPack" class="smallbtn">跳过这一组</button>':""}<button id="readingClock" class="smallbtn"></button><button class="smallbtn" data-open>${icons("external-link")} 打开原件</button></div></div>`;
    if (canSkip) $("#skipPack").onclick = () => loadPack(s, Number(pack.nextCursor), 0);
    bindReading(s);
    noteClock();
    return;
  }
  const img =
    typeof card.image === "string" &&
    (/^\/(?!\/)/.test(card.image) ||
      /^data:image\/(?:png|jpeg|webp);base64,/.test(card.image))
      ? card.image
      : "";
  wrap.innerHTML = `<article class="readcard"><div class="readbody"><div class="hero-meta" style="color:var(--accent)">${icons("book-2")} ${e(card.source || card.location || "书卡 " + (s.cursor + s.cardIndex + 1))}</div><div class="bookcard-title"><h2>${e(card.title || "知识点")}</h2><button type="button" class="smallbtn" id="bookmarkCard"></button></div>${card.lesson ? `<div class="label">学习提示</div><p>${e(card.lesson)}</p>` : ""}${card.text ? `<div class="label">${e(card.method || "原文摘录")}</div><p>${e(card.text)}</p>` : ""}${img ? `<button class="cardimage" title="查看大图" aria-label="查看大图" data-zoom="${e(img)}"><img src="${e(img)}" alt="${e(card.location || card.source || "知识卡")}配图"></button>` : ""}${card.practice || card.tip ? `<div class="practice"><b>${card.tip ? "读图练习" : "试一试"}</b><p>${e(card.practice || card.tip)}</p></div>` : ""}</div><div class="readcontrols"><div><button class="smallbtn" id="prevCard" ${s.cursor === 0 && s.cardIndex === 0 ? "disabled" : ""}>${icons("chevron-left")}${s.cursor > 0 && s.cardIndex === 0 && !s.trail.length ? "回到开头" : "上一张"}</button> <span class="quiet">${fmt(s.cursor + s.cardIndex + 1)}${pack.totalUnits ? " / " + fmt(pack.totalUnits) : ""}</span> <button class="smallbtn" id="nextCard" ${s.cardIndex + 1 >= pack.cards.length && pack.nextCursor == null ? "disabled" : ""}>${s.cardIndex + 1 >= pack.cards.length && pack.nextCursor != null ? "继续读下一组" : "下一张"}${icons("chevron-right")}</button></div><button id="readingClock" class="smallbtn"></button><button class="smallbtn" data-open>${icons("external-link")} 原件</button></div></article>`;
  updateBookmarkButton();
  $("#bookmarkCard").onclick = event => {
    const button = event.currentTarget;
    const position = currentPosition();
    const body = [card.title, card.lesson || card.text || card.practice || card.tip || card.source]
      .filter(Boolean).join("\n\n");
    button.disabled = true;
    clicked(async () => {
      try {
        await action({ type: "note", itemId: s.item.id, position, body, cardId: card.id });
        if (study === s) renderNotes();
        notify("书卡已加入复学");
      } finally {
        if (button.isConnected) updateBookmarkButton();
      }
    });
  };
  $("#prevCard").onclick = () => {
    lastInput = Date.now();
    if (s.cardIndex > 0) {
      s.cardIndex--;
      renderCard(s);
      savePosition();
    } else {
      const prior = s.trail.pop();
      loadPack(s, prior?.cursor ?? 0, prior?.index ?? 0);
    }
  };
  $("#nextCard").onclick = () => {
    lastInput = Date.now();
    if (s.cardIndex + 1 < pack.cards.length) {
      s.cardIndex++;
      renderCard(s);
      savePosition();
    } else if (pack.nextCursor != null) {
      s.trail.push({ cursor: s.cursor, index: s.cardIndex });
      loadPack(s, Number(pack.nextCursor), 0);
    }
  };
  bindReading(s);
  noteClock();
}
function bindReading(s) {
  updateReaderButtons();
  $("#readingClock").onclick = () => {
    s.reading = !s.reading;
    lastInput = Date.now();
    updateReaderButtons();
    if (!s.reading) flushTime();
  };
}
async function loadPack(s, cursor, index) {
  const seq = ++s.fetchNo;
  const original = s.reading;
  s.loading = true;
  $("#studyMaterial").innerHTML =
    '<div class="readcard loading">正在读取原件并整理这组知识卡…</div>';
  try {
    const pack = await json(
      "/api/cards/" + apiId(s.item.id) + "?cursor=" + Math.max(0, cursor),
    );
    if (study !== s || seq !== s.fetchNo) return;
    s.pack = pack;
    s.cursor = cursor;
    s.cardIndex = Math.max(
      0,
      Math.min(pack.cards?.length ? pack.cards.length - 1 : 0, index),
    );
    s.loading = false;
    s.reading = original && Boolean(pack.cards?.length);
    lastInput = Date.now();
    renderCard(s);
    if (pack.cards?.length) savePosition();
  } catch (err) {
    if (study !== s || seq !== s.fetchNo) return;
    s.loading = false;
    s.reading = false;
    s.pack = { cards: [], message: err.message };
    renderCard(s);
    const wrap = $("#studyMaterial");
    wrap.insertAdjacentHTML(
      "beforeend",
      '<button id="retryCards" class="soft">重新读取书卡</button>',
    );
    $("#retryCards").onclick = () => loadPack(s, cursor, index);
  }
}
function seekPosition(pos) {
  if (!study) return;
  const s = study,
    n = Math.max(0, Number(pos) || 0);
  if (isMedia(s.item)) {
    s.position = n;
    const el = $("#player");
    if (el?.readyState)
      el.currentTime = Number.isFinite(el.duration)
        ? Math.min(n, el.duration)
        : n;
    s.anchor = null;
    noteClock();
  } else {
    const cursor = Math.floor(n / 1000),
      index = Math.floor(n) % 1000;
    if (s.cursor === cursor && s.pack?.cards?.[index]) {
      s.cardIndex = index;
      renderCard(s);
      savePosition();
    } else loadPack(s, cursor, index);
  }
}
function openListening(id) {
  const item = data.map.get(id);
  if (!item) return openStudy(id);
  const audio = item.bookAudio;
  const bookLink = itLink(item);
  nav("study", item.section);
  if (audio?.status !== "ready") {
    $main.innerHTML = title(item.title,"") + blank("这本书的音频暂不可用", audio?.reason || "", "headphones", `<a class="secondary" href="${bookLink}">回到书页</a>`);
    return;
  }
  const saved = state.audioProgress?.[id];
  const s = {
    item,
    listening: true,
    playing: false,
    position: Math.max(0, Number(saved?.position ?? saved) || 0),
    lastSaved: Date.now(),
    written: null,
  };
  study = s;
  const src = "/book-audio/" + apiId(id);
  const label = audio.label || "书籍音频";
  document.title = item.title + " · " + label + " · 学习";
  $("#crumb").textContent = label;
  $main.innerHTML = `<div class="studyheading"><a class="back" href="${e(libraryOrigin)}">${icons("arrow-left")} 返回资料</a><div class="kicker">${e(SECTIONS[item.section] || "书籍")}</div><h1 class="study-title">${e(item.title)}</h1></div><section class="listen-panel"><div class="listen-intro"><span class="listen-mark">${icons("headphones")}</span><div><h2>${e(label)}</h2><span class="quiet">${e(audio.format || "音频")}${audio.duration ? " · "+clock(audio.duration) : ""}</span></div></div><audio id="player" preload="metadata" controls aria-label="${e(label)}"></audio><div class="listen-status quiet" id="playstatus" role="status">${s.position > 0 && s.position + 1 < audio.duration ? "上次听到 "+clock(s.position) : "播放时自动记录学习时间"}</div>${audio.source ? `<p class="listen-source"><strong>音频取材</strong> ${e(audio.source)}</p>` : ""}<div class="listen-actions"><a class="secondary" href="${bookLink}">${icons("book-2")} 回到书页</a><a class="smallbtn" href="${src}?download=1" download>${icons("arrow-up-right")} 保存音频文件</a><button class="smallbtn" id="revealAudio">${icons("external-link")} 定位文件</button></div></section>`;
  $("#revealAudio").onclick = () => clicked(() => json("/api/reveal-book-audio", {itemId: id}));
  bindPlayer(s, src);
  if (requestedListening === location.hash) $("#player").play().catch(() => {});
  requestedListening = "";
}
function openStudy(id, at) {
  const item = data.map.get(String(id));
  if (!item) {
    nav("library");
    $main.innerHTML =
      title("未找到这份资料", "LEARNING LIBRARY") +
      blank(
        "资料可能已改名或移动",
        "可以从资料库重新查找。",
        "archive",
        '<a class="secondary" href="#/library">返回资料库</a>',
      );
    return;
  }
  const position = Math.max(
    0,
    Number(at ?? state.progress?.[item.id]?.position) || 0,
  );
  const s = {
    item,
    position,
    cursor: Math.floor(position / 1000),
    cardIndex: Math.floor(position) % 1000,
    fetchNo: 0,
    reading: !isMedia(item),
    playing: false,
    loading: false,
    trail: [],
    written: null,
    lastSaved: Date.now(),
    anchor: null,
    compat: "",
    pack: null,
  };
  study = s;
  lastInput = Date.now();
  nav("study", item.section);
  $("#crumb").textContent = SECTIONS[item.section] || "学习";
  document.title = item.title + " · 学习";
  const collection = data.collections.get(item.collection) || [],
    i = collection.findIndex((x) => x.id === item.id),
    next = collection[i + 1],
    prev = collection[i - 1];
  $main.innerHTML = `<div class="studyheading"><a class="back" href="${e(libraryOrigin)}">${icons("arrow-left")} 返回资料</a><div class="kicker">${isMedia(item) ? "SCREENING ROOM" : "READING ROOM"}</div><div class="book-heading"><h1 class="study-title">${e(item.title)}</h1>${audioEntry(item)}</div><div class="submeta">${e(SECTIONS[item.section] || "资料")}　/　${e(item.collection || KINDS[item.kind])}　·　${e(item.format || "")}</div></div><div class="studygrid"><div><div id="studyMaterial"></div><div class="courseadjacent">${prev ? `<a class="nextitem" href="${itLink(prev)}">${icons("arrow-left")}<span><small>同系列上一份</small><strong>${e(prev.title)}</strong></span></a>` : ""}${next ? `<a class="nextitem" href="${itLink(next)}"><span><small>同系列下一份</small><strong>${e(next.title)}</strong></span>${icons("arrow-right")}</a>` : ""}</div></div>${studySide()}</div>`;
  if (isMedia(item)) {
    renderMedia(s);
    savePosition(s, position, true);
  } else loadPack(s, s.cursor, s.cardIndex);
  renderNotes();
  noteClock();
  const nt = $("#noteText");
  nt.addEventListener("input", () => {
    if (nt.value.trim() && s.anchor == null) s.anchor = currentPosition();
    else if (!nt.value.trim()) s.anchor = null;
    noteClock();
  });
  nt.addEventListener("keydown", (ev) => {
    if (!ev.isComposing && (ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
      ev.preventDefault();
      $("#noteForm").requestSubmit();
    }
  });
  $("#noteForm").onsubmit = (ev) => {
    ev.preventDefault();
    const body = nt.value.trim(),
      pos = s.anchor ?? currentPosition();
    if (!body) return;
    const b = ev.submitter || $("#noteForm button");
    b.disabled = true;
    clicked(async () => {
      try {
        await action({ type: "note", itemId: item.id, body, position: pos });
        if (study === s) {
          nt.value = "";
          s.anchor = null;
          noteClock();
          renderNotes();
          notify("旁注已保存");
        }
      } finally {
        b.disabled = false;
      }
    });
  };
}
function flushTime() {
  const seconds = Math.floor(hoursBuffer);
  if (!seconds || flushRunning) return;
  hoursBuffer -= seconds;
  flushRunning = true;
  action({ type: "tick", seconds })
    .catch((err) => {
      hoursBuffer += seconds;
      notify(err.message);
    })
    .finally(() => {
      flushRunning = false;
    });
}
function activeTime() {
  if (nativeClosing || document.hidden) return false;
  if (page === "teaching") return Date.now() - lastInput < 90000;
  if (page === "review") return Boolean(deckId) && Date.now() - lastInput < 90000;
  if (!study || study.loading) return false;
  const typing =
    document.activeElement?.id === "noteText" && Date.now() - lastInput < 45000;
  if (study.listening) return study.playing;
  if (isMedia(study.item)) return study.playing || typing;
  return (study.reading && Date.now() - lastInput < 180000) || typing;
}
setInterval(() => {
  const now = performance.now(),
    d = Math.min(2, Math.max(0, (now - lastClock) / 1000));
  lastClock = now;
  if (activeTime()) hoursBuffer += d;
  else if (study?.reading && Date.now() - lastInput >= 180000) {
    study.reading = false;
    updateReaderButtons();
    notify("阅读计时已暂停，继续阅读时可重新开始。");
  }
  if (hoursBuffer >= 15) flushTime();
}, 1000);
for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "scroll"])
  document.addEventListener(
    ev,
    () => {
      lastInput = Date.now();
    },
    { capture: true, passive: true },
  );
document.addEventListener("visibilitychange", () => {
  lastClock = performance.now();
  if (document.hidden) {
    if (study?.listening) $("#player")?.pause();
    if (study && !study.loading) savePosition();
    flushTime();
  }
});
window.addEventListener("pagehide", () => {
  if (nativeClosing || !navigator.sendBeacon) return;
  const send = (object) =>
    navigator.sendBeacon(
      "/api/action",
      new Blob([JSON.stringify(object)], { type: "application/json" }),
    );
  if (study && (study.listening || isMedia(study.item) || study.pack?.cards?.length))
    send({
      type: study.listening ? "audioProgress" : "progress",
      itemId: study.item.id,
      position: currentPosition(),
    });
  if (hoursBuffer >= 1) {
    const seconds = Math.floor(hoursBuffer);
    if (send({ type: "tick", seconds })) hoursBuffer -= seconds;
  }
});

function pageReview() {
  nav("review");
  const notes = (state.notes || []).filter((n) =>
    data.map.has(String(n.itemId)),
  );
  const today = dateKey(),
    due = notes.filter((n) => state.reviews?.[n.id] !== today),
    selected = (deckId && notes.find((n) => n.id === deckId)) || due[0] || null;
  deckId = selected?.id || "";
  const related = selected && data.map.get(String(selected.itemId));
  const hiddenPrompt = isMedia(related)
    ? "回想这个时间点，你记下了什么？"
    : "回想这张书卡，你记下了什么？";
  $main.innerHTML =
    title("复学笔记", "REVIEW NOTES", fmt(notes.length) + " 条旁注") +
    (!notes.length
      ? `<div class="panel">${blank("第一张复学卡来自你的旁注", "播放课程或阅读书籍时写下知识点，它会出现在这里。", "notebook", '<a class="primary" href="#/library">打开资料库</a>')}</div>`
      : `<div class="reviewcard"><div class="stamp">${icons("rotate-2")} 今日待复习 ${fmt(due.length)} 条</div>${selected ? `<h2>${e(related.title)}</h2><div class="quiet">${e(displayPosition(related, selected.position))} · ${e(SECTIONS[related.section])}</div>${revealed ? `<div class="noteanswer">${e(selected.body)}</div>` : `<p class="panelnote">${hiddenPrompt}</p>`}<div class="reviewactions">${revealed ? `<button class="primary" id="learned">${icons("check")} 记住了</button>` : `<button class="primary" id="showanswer">查看笔记</button>`}<a class="secondary" href="${itLink(related, selected.position)}">${icons("arrow-up-right")} 回到原处</a>${due.length > 1 ? '<button class="soft" id="skipnote">换一条</button>' : ""}</div>` : '<h2>今天的旁注都复习过了。</h2><p class="panelnote">可以在下面重新抽取一条。</p>'}</div><div class="blockhead"><h2>我的旁注</h2></div><div id="reviewRows"></div><div id="reviewNav"></div>`);
  $("#showanswer")?.addEventListener("click", () => {
    revealed = true;
    pageReview();
  });
  $("#learned")?.addEventListener("click", (ev) => {
    ev.currentTarget.disabled = true;
    clicked(async () => {
      await action({ type: "reviewNote", id: selected.id });
      deckId = "";
      revealed = false;
      pageReview();
      notify("已记入今天的复学记录");
    });
  });
  $("#skipnote")?.addEventListener("click", () => {
    deckId =
      due[(due.findIndex((n) => n.id === selected.id) + 1) % due.length].id;
    revealed = false;
    pageReview();
  });
  if (notes.length) reviewRows(notes);
}
let reviewPage = 0;
function reviewRows(notes) {
  const size = 20,
    max = Math.ceil(notes.length / size);
  reviewPage = Math.max(0, Math.min(max - 1, reviewPage));
  $("#reviewRows").innerHTML = notes
    .slice(reviewPage * size, (reviewPage + 1) * size)
    .map((n) => {
      const item = data.map.get(String(n.itemId));
      return `<div class="reviewrow">${icons(KICON[item.kind] || "file-text")}<div class="reviewtext"><b>${e(n.body)}</b><small>${e(item.title)} · ${e(displayPosition(item, n.position))}</small></div><button class="smallbtn" data-review="${e(n.id)}">复习</button><button class="note-delete" data-delnote="${e(n.id)}" aria-label="删除这条旁注">${icons("trash")}</button></div>`;
    })
    .join("");
  $("#reviewNav").innerHTML =
    max > 1
      ? `<div class="pagenav"><button id="prevReview" ${!reviewPage ? "disabled" : ""}>上一页</button>${reviewPage + 1} / ${max}<button id="nextReview" ${reviewPage === max - 1 ? "disabled" : ""}>下一页</button></div>`
      : "";
  $("#prevReview")?.addEventListener("click", () => {
    reviewPage--;
    reviewRows(notes);
  });
  $("#nextReview")?.addEventListener("click", () => {
    reviewPage++;
    reviewRows(notes);
  });
}
function pageGoals() {
  nav("goals");
  const days = state.days || {},
    dayKeys = Object.keys(days)
      .filter((k) => Number(days[k]) > 0)
      .sort()
      .reverse(),
    done = state.tasks.filter((t) => t.done).length;
  $main.innerHTML =
    title("任务与打卡", "STUDY PLAN") +
    `<div class="twocol"><div><section class="panel"><div class="blockhead"><h2>我的任务</h2><span class="count">${done} / ${state.tasks.length}</span></div><form id="taskForm" class="addtask"><input class="field" id="taskInput" aria-label="新任务" placeholder="给自己留一个具体练习" required maxlength="500"><button class="primary">${icons("plus")}添加</button></form><div id="tasks">${taskRows(state.tasks, true) || '<p class="firstempty">可以先添加一个想完成的练习。</p>'}</div></section><section class="panel"><h2>我的学习目标</h2><form id="aimForm"><textarea required id="aimText" aria-label="学习目标" maxlength="2000" placeholder="例如：看完本周三节分镜课，并用六个镜头复现一场对话。">${e(state.learningGoal || "")}</textarea><div class="actions"><button class="secondary">保存目标</button></div></form></section></div><div>${weekdayPanel()}<section class="panel" style="margin-top:15px"><h2>每日时长</h2><form id="goalForm"><label class="goalselect"><input class="field" type="number" id="goalMins" min="60" max="120" step="1" value="${e(state.goal || 90)}" required> 分钟 / 天</label><div class="goalfooter"><small class="quiet">可设 60–120 分钟</small><button class="secondary">保存时长</button></div></form></section><section class="panel"><h2>近期学习记录</h2>${
      dayKeys.length
        ? `<table class="taskhistory"><tbody>${dayKeys
            .slice(0, 14)
            .map(
              (k) =>
                `<tr><td>${e(k)}</td><td>${fmt(Math.floor(days[k] / 60))} 分 ${Math.round(days[k] % 60)} 秒${state.checkins?.[k] ? " · 已打卡" : ""}</td></tr>`,
            )
            .join("")}</tbody></table>`
        : '<p class="firstempty">学习后，这里会留下每日时长。</p>'
    }</section></div></div>`;
  $("#taskForm").onsubmit = (ev) => {
    ev.preventDefault();
    const val = $("#taskInput").value.trim();
    if (val)
      clicked(async () => {
        await action({ type: "task", title: val });
        pageGoals();
        $("#taskInput").focus();
        notify("已添加任务");
      });
  };
  $("#goalForm").onsubmit = (ev) => {
    ev.preventDefault();
    const val = Number($("#goalMins").value);
    if (val >= 60 && val <= 120)
      clicked(async () => {
        await action({ type: "goal", goal: val });
        pageGoals();
        notify("每日时长已保存");
      });
  };
  $("#aimForm").onsubmit = (ev) => {
    ev.preventDefault();
    const val = $("#aimText").value.trim();
    if (val)
      clicked(async () => {
        await action({ type: "learningGoal", body: val });
        notify("学习目标已保存");
      });
  };
}
async function refreshCatalog() {
  const lib = await json("/api/catalog");
  loadData(lib.items || []);
  seedItems = pickSeeds();
}
function scanStatus(x) {
  const r = x.report || {},
    readErrors = Array.isArray(r.read_errors) ? r.read_errors.length : null;
  const lines = [];
  if (r.directories_inspected != null)
    lines.push("已查看 " + fmt(r.directories_inspected) + " 个可读目录");
  if (r.protected_entries_skipped != null)
    lines.push("跳过 " + fmt(r.protected_entries_skipped) + " 个保护项");
  if (readErrors) lines.push(fmt(readErrors) + " 项读取失败");
  const names = { ...KINDS, archive: "资料包" };
  const counts = Object.entries(r.by_kind || {})
    .map(([k, n]) => e(names[k] || k) + " " + fmt(n))
    .join("　");
  const completed =
    (typeof x.completed === "string" ? x.completed : r.finished_at) || "";
  return `<p class="panelnote" role="status">${e(x.running ? "正在扫描本机资料…" : x.error ? "扫描未完成 · " + x.error : completed ? "最近扫描　" + new Date(completed).toLocaleString("zh-CN") : "资料库可用")}<br>${e(lines.join("，"))}</p>${counts ? `<p class="panelnote">${counts}</p>` : ""}${r.roots?.length ? `<details><summary>扫描范围</summary><div class="panelnote">${r.roots.map((v) => e(v)).join("<br>")}</div></details>` : ""}`;
}
async function settings() {
  nav("settings");
  const key = pageKey;
  $main.innerHTML =
    title("资料库管理", "LOCAL LIBRARY") +
    `<div class="panel"><div class="blockhead"><h2>本机资料索引</h2><span class="count">${fmt(data.items.length)} 份</span></div><p class="sub">仅显示「本地素材」中已授权的资料。书籍和同目录的同名录音都加入后，即可听书。</p><div id="scanStatus" class="message">正在读取扫描状态…</div><button id="scanBtn" class="primary" style="margin-top:14px">${icons("refresh")}刷新已授权索引</button> <button class="secondary" id="manageLibrary">管理素材授权</button></div>`;
  $("#manageLibrary").onclick = () => {
    const bridge = window.webkit?.messageHandlers?.openLibrary;
    if (bridge) bridge.postMessage(null);
    else notify("请点击上方「本地素材」添加文件或文件夹。");
  };
  const button = $("#scanBtn");
  let waiting = false;
  const poll = async () => {
    if (key !== pageKey) return;
    let x;
    try {
      x = await json("/api/scan");
    } catch (err) {
      if (key === pageKey) $("#scanStatus").textContent = err.message;
      button.disabled = false;
      return;
    }
    if (key !== pageKey) return;
    $("#scanStatus").innerHTML = scanStatus(x);
    button.disabled = Boolean(x.running);
    if (x.running) {
      waiting = true;
      scanTimer = setTimeout(poll, 1800);
    } else if (waiting) {
      waiting = false;
      if (!x.error) {
        await refreshCatalog();
        if (key === pageKey) {
          settings();
          notify("资料索引已更新");
        }
      }
    }
  };
  button.onclick = () =>
    clicked(async () => {
      button.disabled = true;
      try {
        await json("/api/rescan", {});
        waiting = true;
        await poll();
      } catch (err) {
        button.disabled = false;
        throw err;
      }
    });
  await poll();
}
function archiveView(item) {
  nav("study");
  $("#crumb").textContent = "资料包";
  document.title = item.title + " · 学习";
  $main.innerHTML = `<div class="studyheading"><a class="back" href="${e(libraryOrigin)}">${icons("arrow-left")} 返回资料</a><div class="kicker">COURSE ARCHIVE</div><h1 class="study-title">${e(item.title)}</h1><div class="submeta">${e(SECTIONS[item.section])} · ${e(item.format)} · ${e(item.collection || "资料包")}</div></div><div class="panel"><h2>课程与电子书压缩包</h2><p class="panelnote">${e(item.expandedHint || "这份资料以压缩包形式保存在本机。")}</p><button id="showArchive" class="primary">${icons("external-link")} 定位文件资料包</button></div>`;
  $("#showArchive").onclick = () => clicked(() => rawOpen(item));
}
async function confirmDelete() {
  const box = $("#confirm");
  if (typeof box.showModal !== "function")
    return window.confirm("要删除这条记录吗？");
  box.returnValue = "";
  box.showModal();
  return new Promise((done) =>
    box.addEventListener("close", () => done(box.returnValue === "delete"), {
      once: true,
    }),
  );
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.matches("[data-toggle]")) {
    const where = page;
    clicked(async () => {
      b.disabled = true;
      try {
        await action({ type: "toggleTask", id: b.dataset.toggle });
        if (page === where) (page === "home" ? setHome : pageGoals)();
      } finally {
        b.disabled = false;
      }
    });
  } else if (b.hasAttribute("data-deltask") || b.hasAttribute("data-delnote")) {
    clicked(async () => {
      if (!(await confirmDelete())) return;
      const id = b.dataset.deltask || b.dataset.delnote;
      await action({
        type: b.dataset.deltask ? "deleteTask" : "deleteNote",
        id,
      });
      if (page === "goals") pageGoals();
      if (page === "review") {
        if (deckId === id) {
          deckId = "";
          revealed = false;
        }
        pageReview();
      }
      if (page === "study") renderNotes();
      notify("已删除");
    });
  } else if (b.hasAttribute("data-review")) {
    deckId = b.dataset.review;
    revealed = false;
    pageReview();
    window.scrollTo(0, 0);
  } else if (b.hasAttribute("data-seek")) {
    seekPosition(Number(b.dataset.seek));
  } else if (b.hasAttribute("data-open") && study) {
    clicked(() => rawOpen(study.item));
  } else if (b.dataset.zoom) {
    $("#largeImage").src = b.dataset.zoom;
    $("#imageDialog").showModal();
  }
});
$("#closeImage").onclick = () => $("#imageDialog").close();
$("#imageDialog").onclick = (ev) => {
  if (ev.target === $("#imageDialog")) $("#imageDialog").close();
};
function closeMenu() {
  document.body.classList.remove("menuopen");
  $("#shade").hidden = true;
  $("#menubtn").setAttribute("aria-expanded", "false");
}
$("#menubtn").innerHTML = icons("menu-2");
$("#menubtn").setAttribute("aria-expanded", "false");
$("#menubtn").onclick = () => {
  if (document.body.classList.contains("menuopen")) return closeMenu();
  document.body.classList.add("menuopen");
  $("#shade").hidden = false;
  $("#menubtn").setAttribute("aria-expanded", "true");
};
$("#shade").onclick = closeMenu;
$("#navigation").addEventListener("click", closeMenu);
$("#searchglyph").innerHTML = icons("search");
$("#searchform").onsubmit = (ev) => {
  ev.preventDefault();
  const v = $("#globalSearch").value.trim();
  location.hash = v ? "#/library?q=" + encodeURIComponent(v) : "#/library";
  $("#globalSearch").blur();
};
document.addEventListener("keydown", (ev) => {
  if (ev.isComposing) return;
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
    ev.preventDefault();
    $("#globalSearch").focus();
    $("#globalSearch").select();
  }
  if (ev.key === "Escape" && document.body.classList.contains("menuopen"))
    closeMenu();
});
async function route() {
  window.FilmLearning?.close();
  pageKey++;
  const k = pageKey;
  clearTimeout(scanTimer);
  if (study) {
    if (study.listening || isMedia(study.item) || study.pack?.cards?.length) savePosition();
    if (study.listening) $("#player")?.pause();
    study = null;
  }
  flushTime();
  const raw = location.hash.replace(/^#\/?/, "") || "home";
  const [rawPath, qs] = raw.split("?"),
    parts = rawPath.split("/");
  page = parts[0] || "home";
  let id = "";
  try {
    id = decodeURIComponent(parts[1] || "");
  } catch {}
  const params = new URLSearchParams(qs || "");
  closeMenu();
  $("#globalSearch").value = params.get("q") || "";
  window.scrollTo(0, 0);
  try {
    if(page === "online"){
      nav("online");
      const sites=await json("/sites.json");
      if(k!==pageKey)return;
      StudioStudy.draw($main,sites);
    } else if (page === "home") {
      await pending;
      if (k === pageKey) setHome();
    } else if (page === "teaching") {
      const pack=await json("/api/teaching");
      if(k!==pageKey)return;
      document.title="专业研习 · 学习";$("#crumb").textContent="专业研习";
      $main.innerHTML='<div id="studyTeaching"></div>';
      FilmLearning.open($("#studyTeaching"),{mode:"study",data:pack,
        addSourceTask:async id=>{const s=pack.sources.find(r=>r.id===id);await action({type:"task",title:s.title+" · "+s.exercise});notify("已加入学习任务");},
        addTask:async id=>{const m=pack.methods.find(x=>x.id===id);await action({type:"task",title:m.title+" · "+m.exercise});notify("已加入学习任务");},
        openSource:id=>json("/api/teaching-open",{id}),
        practice: async id => {
          const storyboard = window.webkit?.messageHandlers?.studyPractice;
          if (!storyboard) throw new Error("当前窗口无法打开分镜工作室。");
          creatingPractice = true;
          try {
            const project = await json("/api/teaching-practice", {id});
            storyboard.postMessage(project.path);
          } finally {
            creatingPractice = false;
          }
        },
        readBook:id=>{if(data.map.has(id)){location.hash="#/study/"+encodeURIComponent(id);}else{notify("当前目录未收录该版本，请使用原资料入口。");}}});
    } else if (page === "library") library(params);
    else if (page === "goals") {
      await pending;
      if (k === pageKey) pageGoals();
    } else if (page === "review") {
      await pending;
      if (k === pageKey) {
        revealed = false;
        deckId = "";
        pageReview();
      }
    } else if (page === "settings") await settings();
    else if (page === "listen") {
      await pending;
      if (k === pageKey) openListening(id);
    } else if (page === "study") {
      await pending;
      if (k !== pageKey) return;
      const item = data.map.get(id);
      if (item?.kind === "archive") archiveView(item);
      else openStudy(id, params.get("at"));
    } else {
      location.replace("#/home");
    }
  } catch (err) {
    if (pageKey === k) {
      $main.innerHTML =
        title("暂时无法载入", "LEARNING DESK") +
        blank(
          "未能显示这个页面",
          err.message,
          "archive",
          '<button id="retryPage" class="secondary">重试</button>',
        );
      $("#retryPage").onclick = route;
    }
  }
}
async function boot() {
  try {
    await Promise.all([
      refreshCatalog(),
      json("/api/state").then((x) => (state = x)),
    ]);
    window.addEventListener("hashchange", route);
    await route();
  } catch (err) {
    $main.innerHTML = blank(
      "未能打开本机学习资料",
      err.message,
      "archive",
      '<button id="retryBoot" class="primary">重新连接</button>',
    );
    $("#retryBoot").onclick = boot;
  }
}
window.yingkeLeaveStatus = async () => {
  await pending;
  const messages = [];
  if ($("#noteText")?.value.trim()) messages.push("尚未保存的知识旁注");
  if ($("#taskInput")?.value.trim()) messages.push("尚未添加的学习任务");
  if ($("#aimText") && $("#aimText").value.trim() !== (state.learningGoal || "")) messages.push("尚未保存的学习目标");
  if ($("#goalMins") && Number($("#goalMins").value) !== state.goal) messages.push("尚未保存的每日时长");
  if (creatingPractice) messages.push("正在创建的练习工程");
  const jobs = await json("/api/activity");
  if (jobs.scanning) messages.push("正在进行的资料扫描");
  if (jobs.converting) messages.push("正在生成的兼容播放文件");
  return messages;
};
window.yingkeFlush = async () => {
  nativeClosing = true;
  try {
    $("#player")?.pause();
    await pending;
    if (study && (study.listening || isMedia(study.item) || study.pack?.cards?.length)) {
      await action({type: study.listening ? "audioProgress" : "progress", itemId: study.item.id, position: currentPosition()});
    }
    const seconds = Math.floor(hoursBuffer);
    if (seconds > 0) {
      await action({type: "tick", seconds});
      hoursBuffer -= seconds;
    }
    return true;
  } catch (error) {
    nativeClosing = false;
    throw error;
  }
};
$(".skip").addEventListener("click", (ev) => {
  ev.preventDefault();
  $main.focus();
});
boot();

'use strict';
window.StudioStudy=(()=>{
 const make=(name,content,cls)=>{const node=document.createElement(name);if(cls)node.className=cls;if(content!=null)node.textContent=content;return node};
 const modes={off:'原字幕',zh:'自动译成中文',en:'自动译成英文',dual:'中英双语'};
 let mode='off';
 const setting=json('/api/subtitles/mode').then(v=>{if(Object.hasOwn(modes,v.mode))mode=v.mode}).catch(()=>{});
 function selector(onchange){
    const sel=make('select',null,'study-caption-mode');
    sel.setAttribute('aria-label','字幕翻译');
    for(const [key,name] of Object.entries(modes))sel.append(new Option(name,key));
    sel.value=mode;
    setting.then(()=>{if(sel.isConnected)sel.value=mode});
    sel.onchange=()=>{
      mode=sel.value;json('/api/subtitles/mode',{mode}).catch(e=>notify(e.message));onchange?.();
    };
    return sel
 }
 function draw(main,sites){
   main.innerHTML=title('在线学习','影视课程与创作参考')+
   '<div class="online-tools"><label>字幕翻译</label><input type="search" id="onlineQuery" placeholder="搜索平台或学习主题" aria-label="搜索平台或学习主题"></div>'+
   '<p class="online-help">在网站播放器里先开启字幕。支持读取的字幕会在本机翻译，不会上传视频。部分站点需要登录或订阅。</p>'+
   '<div id="onlineFilter"></div><section id="onlineSites"></section>';
   const filter=$('#onlineFilter'),box=$('#onlineSites'),input=$('#onlineQuery');
   $('.online-tools label').append(selector());
   let category='全部';
   const labels=[...new Set(sites.map(s=>s.group))];
   function render(){
     for(const b of filter.children)b.setAttribute('aria-pressed',String(b.dataset.group===category));
     const text=input.value.trim().toLowerCase();
     box.replaceChildren();
     let index=0;
     for(const group of labels){
       if(category!=='全部'&&group!==category)continue;
       const rows=sites.filter(s=>s.group===group&&[s.title,s.desc,s.url,s.group].join(' ').toLowerCase().includes(text));
       if(!rows.length)continue;
       const h=make('h2',group);h.append(make('small',String(rows.length).padStart(2,'0')));
       const grid=make('div',null,'study-links');box.append(h,grid);
       for(const item of rows){
        const card=make('button',null,'study-site');
        card.type='button';card.title=item.url;
        card.dataset.site=new URL(item.url).hostname;
        const top=make('span',null,'study-site-header');
        top.append(make('b',item.title));
        const go=make('i');go.innerHTML=icons('arrow-up-right');top.append(go);
        card.append(top,make('span',item.desc),make('small',new URL(item.url).hostname.replace(/^www\./,'')));
        card.onclick=async()=>{
           const data={url:item.url,mode};
           const handler=window.webkit?.messageHandlers?.studyWeb;
           try{
              let result;
              if(handler)result=await handler.postMessage(data);
              else if(window.studyWeb?.open)result=await window.studyWeb.open(data);
              else throw Error('请从桌面版学习窗口访问。');
              if(result?.error)throw Error(result.error);
           }catch(err){notify(err.message)}
        };
        grid.append(card);index++;
       }
     }
     if(!index)box.append(make('p','没有找到匹配的网站，试试其他关键词。'))
   }
   for(const type of ['全部',...labels]){
     const b=make('button',type);b.type='button';b.dataset.group=type;b.onclick=()=>{category=type;render()};filter.append(b);
   }
   input.oninput=render;render()
 }
 function parse(input){
   const sec=token=>{
      const parts=token.replace(',','.').split(':').map(Number);
      return parts.reduce((s,n)=>s*60+n,0)
   };
   return input.replace(/^\uFEFF/,'').replace(/\r/g,'').trim().split(/\n\s*\n/).flatMap(block=>{
     const lines=block.split('\n'),i=lines.findIndex(l=>l.includes('-->'));
     if(i<0)return [];
     const match=lines[i].match(/((?:\d+:)?\d{1,2}:\d{2}[.,]\d+)\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d+)/);
     if(!match)return [];
     const a=sec(match[1]),b=sec(match[2]),s=lines.slice(i+1).join(' ').replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
     return s&&s.length<=1600&&b>a?[{a,b,s}]:[];
   }).sort((a,b)=>a.a-b.a);
 }
 function attach(player){
   if(!player||!player.closest('.mediaPanel'))return;
   const bar=make('div',null,'study-subtitle-tools');
   const file=make('input');file.type='file';file.accept='.srt,.vtt';file.hidden=true;
   const btn=make('button','导入字幕','smallbtn');btn.type='button';btn.onclick=()=>file.click();
   const cue=make('div','可选择本地 SRT 或 VTT 字幕文件','study-local-caption');cue.setAttribute('data-no-i18n','true');
   let cues=[],index=0,token=0,shown='',next=null,loading=false;
   const cache=new Map();
   async function pump(){
     if(loading||!next||!player.isConnected)return;
     loading=true;
     const {line,dest,seq}=next;next=null;
     const key=dest+'\n'+line;
     try{
       let result=cache.get(key);
       if(!result){
         const reply=await json('/api/subtitles/translate',{target:dest,text:line});
         result=reply.text;cache.set(key,result);if(cache.size>180)cache.delete(cache.keys().next().value)
       }
       if(seq===token&&player.isConnected)cue.textContent=mode==='dual'&&result!==line?line+'\n'+result:result;
     }catch{if(seq===token)cue.textContent=line+'\n本机翻译暂不可用'}
     finally{loading=false;if(next)pump()}
   }
   function update(){
     if(!cues.length)return;
     const time=player.currentTime;
     if(index>0&&time<cues[index-1].b)index=0;
     while(index<cues.length&&time>=cues[index].b)index++;
     const line=cues[index]&&time>=cues[index].a?cues[index].s:'';
     const ref=mode+'|'+line;if(shown===ref)return;shown=ref;token++;next=null;
     cue.textContent=line;
     if(line&&mode!=='off'){
       const dest=mode==='dual'?(/[\u3400-\u9fff]/.test(line)?'en':'zh'):mode;
       next={line,dest,seq:token};pump()
     }
   }
   const picker=selector(update);bar.append(btn,picker,file);
   const screen=player.closest('.mediascreen');screen.after(cue,bar);
   file.onchange=async()=>{
     const f=file.files[0];file.value='';
     if(!f)return;
     if(f.size>8*1024*1024){notify('请使用小于 8 MB 的文本字幕。');return}
     try{
       const rows=parse(await f.text());
       if(!rows.length)throw Error('未识别到带时间码的字幕。');
       cues=rows;index=0;shown='';btn.textContent='更换字幕';btn.title=f.name;update();notify('已读取 '+rows.length+' 条字幕');
     }catch(err){notify(err.message)}
   };
   player.addEventListener('timeupdate',update);player.addEventListener('seeked',update)
 }
 return {draw,attach,parse};
})();

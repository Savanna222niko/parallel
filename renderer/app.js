/* ============ parallel renderer ============ */
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const audio = $('#audio');
let settings = {};
let settingsSaveTimer = null;
function persistSettingsSoon() {
  clearTimeout(settingsSaveTimer);
  settingsSaveTimer = setTimeout(() => window.api.setSettings(settings), 220);
}
let library = [];          // local tracks
let amTracks = [];         // apple music tracks
let importStore = { version: 1, containers: [] }; // 手动导入的歌单
let onlineCatalog = { version: 1, albums: [], tracks: [] }; // 在线元数据目录（只存引用）
let flowScope = 'all';     // all | local | import
let importContainerId = null;
let queue = [];            // current play context
let playIndex = -1;        // index in queue
let flowIndex = 0;         // browsing index in cover flow
let playMode = 'order';    // order | one | album | shuffle
const PLAY_MODES = ['order', 'one', 'album', 'shuffle'];
const PLAY_MODE_LABEL = { order: '顺序播放', one: '单曲循环', album: '列表循环', shuffle: '随机播放' };
let playerKind = 'html';   // html | musickit
let music = null;          // MusicKit instance
let amAuthorized = false;
let favs = new Set();

/* ---------------- utils ---------------- */
const fmt = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return m + ':' + String(sec).padStart(2, '0');
};
const hueOf = (str) => {
  let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
};
const coverBg = (t) => `linear-gradient(145deg, hsl(${hueOf(t.album || t.title)},42%,24%), hsl(${(hueOf(t.album || t.title) + 50) % 360},48%,12%))`;
const trackKey = (t) => {
  if (!t) return '';
  if (t.source === 'local') return t.path;
  if (t.source === 'apple') return 'am:' + (t.amId || t.title + t.artist);
  return (t.source || 'x') + ':' + (t.sourceId || t.id || '');
};
const audioSrc = (t) => {
  if (t.source === 'local') return 'gpmedia://audio/' + encodeURIComponent(t.path).replace(/%2F/gi, '/');
  return t.previewUrl || '';
};
const mediaUrl = (p, host = 'bg') =>
  'gpmedia://' + host + '/' + encodeURIComponent(String(p || '').replace(/\\/g, '/')).replace(/%2F/gi, '/');
function statsStore() {
  if (!settings.stats || typeof settings.stats !== 'object') {
    settings.stats = { tracks: {}, albums: {}, artists: {}, genres: {}, totalPlays: 0, totalSeconds: 0, last: null };
  }
  const s = settings.stats;
  s.tracks = s.tracks || {}; s.albums = s.albums || {}; s.artists = s.artists || {}; s.genres = s.genres || {};
  s.totalPlays = Number(s.totalPlays) || 0;
  s.totalSeconds = Number(s.totalSeconds) || 0;
  return s;
}
function recordPlay(t) {
  if (!t || t.source === 'import') return;
  const s = statsStore();
  const key = String(t.id || trackKey(t));
  const rec = s.tracks[key] || { id: key, title: t.title, artist: t.artist, album: t.album || '', cover: t.cover || t.artwork || '', plays: 0, seconds: 0 };
  rec.title = t.title; rec.artist = t.artist; rec.album = t.album || ''; rec.cover = t.cover || t.artwork || rec.cover;
  rec.plays = (Number(rec.plays) || 0) + 1;
  s.tracks[key] = rec;
  const ak = String(t.album || '未知专辑');
  const ar = String(t.artist || '未知歌手');
  s.albums[ak] = s.albums[ak] || { name: ak, artist: ar, cover: t.cover || t.artwork || '', plays: 0, seconds: 0 };
  s.albums[ak].plays = (Number(s.albums[ak].plays) || 0) + 1;
  s.albums[ak].cover = s.albums[ak].cover || t.cover || t.artwork || '';
  s.artists[ar] = s.artists[ar] || { name: ar, plays: 0, seconds: 0 };
  s.artists[ar].plays = (Number(s.artists[ar].plays) || 0) + 1;
  const genre = String(t.genre || '').trim();
  if (genre) s.genres[genre] = (Number(s.genres[genre]) || 0) + 1;
  s.totalPlays += 1;
  s.last = { id: key, at: Date.now() };
  persistSettingsSoon();
  if (currentView === 'personal') renderPersonal();
}
function addListenSeconds(sec) {
  if (!(sec > 0)) return;
  const s = statsStore();
  const t = queue[playIndex];
  s.totalSeconds += sec;
  if (t) {
    const key = String(t.id || trackKey(t));
    if (s.tracks[key]) s.tracks[key].seconds = (Number(s.tracks[key].seconds) || 0) + sec;
    const ak = String(t.album || '未知专辑');
    if (s.albums[ak]) s.albums[ak].seconds = (Number(s.albums[ak].seconds) || 0) + sec;
    const ar = String(t.artist || '未知歌手');
    if (s.artists[ar]) s.artists[ar].seconds = (Number(s.artists[ar].seconds) || 0) + sec;
  }
  persistSettingsSoon();
}
function fmtHours(sec) {
  sec = Number(sec) || 0;
  if (sec < 3600) return Math.round(sec / 60) + 'm';
  return (sec / 3600).toFixed(sec >= 36000 ? 0 : 1) + 'h';
}
function guessGenre(t) {
  if (t && t.genre) return t.genre;
  return '未标注';
}
function saveSettingsNow() { clearTimeout(settingsSaveTimer); return window.api.setSettings(settings); }
function applyTrackOrder() {
  const ord = settings.trackOrder;
  if (!Array.isArray(ord) || !ord.length || !library.length) return;
  const pos = new Map(ord.map((id, i) => [String(id), i]));
  library = library.slice()
    .map((t, i) => ({ t, p: pos.has(String(t.id)) ? pos.get(String(t.id)) : ord.length + i }))
    .sort((a, b) => a.p - b.p)
    .map(x => x.t);
}


let toastTimer;
function toast(msg, ms = 2600) {
  /* 全局通知弹窗已关闭：保留调用点，不再弹出任何提示 */
  return;
}
/* 界面内二次点击确认：不用原生 confirm / 弹窗，第一次改按钮文案进入待确认态，超时自动恢复 */
function tapConfirm(btn, armedText, ms = 2800) {
  if (!btn) return false;
  if (btn.dataset.confirmArmed === '1') {
    clearTimeout(btn._confirmTimer);
    delete btn.dataset.confirmArmed;
    btn.classList.remove('confirm-armed');
    if (btn._confirmLabel != null) btn.textContent = btn._confirmLabel;
    btn._confirmLabel = null;
    return true;
  }
  btn._confirmLabel = btn.textContent;
  btn.dataset.confirmArmed = '1';
  btn.textContent = armedText;
  btn.classList.add('confirm-armed');
  clearTimeout(btn._confirmTimer);
  btn._confirmTimer = setTimeout(() => {
    if (btn.dataset.confirmArmed !== '1') return;
    delete btn.dataset.confirmArmed;
    btn.classList.remove('confirm-armed');
    if (btn._confirmLabel != null) btn.textContent = btn._confirmLabel;
    btn._confirmLabel = null;
  }, ms);
  return false;
}

/* ---------------- icons ---------------- */
function injectIcons() {
  $('#btn-prev').innerHTML = ICONS.prev;
  $('#btn-next').innerHTML = ICONS.next;
  $('#btn-play').innerHTML = ICONS.play;
  $('#btn-mode').innerHTML = ICONS.order;
  if (typeof syncPlayModeUI === 'function') syncPlayModeUI();
  $('#btn-fav').innerHTML = ICONS.heart;
  $('#btn-mini').innerHTML = ICONS.mini;
  $('#btn-lyrics').innerHTML = ICONS.lyrics;
  $('#btn-expand').innerHTML = ICONS.expand;
  document.querySelectorAll('[data-icon]').forEach(el => {
    const k = el.dataset.icon;
    const svg = k === 'playpause' ? ICONS.play : ICONS[k];
    if (!svg) return;
    if (el.textContent.trim()) el.insertAdjacentHTML('afterbegin', svg);
    else el.innerHTML = svg;
  });
}

/* ---------------- views ---------------- */
$$('.nav-btn').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
let currentView = 'flow';
let wallCurtainRaf = 0;
function stopWallCurtain() {
  if (wallCurtainRaf) { cancelAnimationFrame(wallCurtainRaf); wallCurtainRaf = 0; }
  const el = document.getElementById('wall-curtain');
  if (el) {
    clearTimeout(el._wallFallback);
    el.remove();
  }
}
/* 进入专辑墙：内容舞台上的暖黑幕布沿对角线滑走，边缘羽化并在末段淡出 */
function playWallCurtain() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  stopWallCurtain();
  /* 用固定的顶/底栏和子导航边界算舞台，避免视图 margin 还没落稳时把顶栏或标签栏盖进去 */
  const immHidden = document.body.classList.contains('immersive') && !document.body.classList.contains('immersive-peek');
  let X = 0, Y = 0, W = window.innerWidth, H = window.innerHeight;
  if (!immHidden) {
    const bar = document.getElementById('titlebar');
    const tabs = document.getElementById('vn-libtabs');
    const player = document.getElementById('player');
    const br = bar ? bar.getBoundingClientRect() : null;
    const pr = player ? player.getBoundingClientRect() : null;
    let top = br ? br.bottom : 0;
    const tr = tabs ? tabs.getBoundingClientRect() : null;
    if (tr && tr.height > 4 && tr.width > 4) {
      top = Math.max(top, tr.bottom);
    }
    const bottom = pr ? pr.top : window.innerHeight;
    if (bottom - top > 40) {
      Y = top;
      H = bottom - top;
    }
  }
  const el = document.createElement('div');
  el.id = 'wall-curtain';
  el.setAttribute('aria-hidden', 'true');
  el.style.left = X.toFixed(2) + 'px';
  el.style.top = Y.toFixed(2) + 'px';
  el.style.width = W.toFixed(2) + 'px';
  el.style.height = H.toFixed(2) + 'px';
  document.body.appendChild(el);

  const DUR = 520;
  const diag = Math.hypot(W, H);
  const feather = Math.min(180, Math.max(90, diag * 0.12));
  const f = feather / diag;
  const angle = Math.atan2(W, -H) * 180 / Math.PI; /* 55/135deg 等：与左上→右下对角线同向的 CSS 角度 */
  let start = 0;
  const draw = (now) => {
    if (!start) start = now;
    const p = Math.min(1, Math.max(0, (now - start) / DUR));
    const e = 0.5 - 0.5 * Math.cos(Math.PI * p); /* 缓入缓出，起手不拖沓、收尾不顿 */
    const s = e * (1 + f);
    const u = s - f, v = s;
    if (v <= 0) {
      el.style.background = '#0B0A08';
    } else if (u >= 1) {
      el.style.background = 'transparent';
    } else {
      const U = Math.max(0, u), V = Math.min(1, Math.max(U + 0.0001, v));
      const span = V - U;
      el.style.background = `linear-gradient(${angle.toFixed(2)}deg,` +
        `rgba(11,10,8,0) 0%,` +
        `rgba(11,10,8,0) ${(U * 100).toFixed(2)}%,` +
        `rgba(11,10,8,.32) ${((U + span * .45) * 100).toFixed(2)}%,` +
        `rgba(11,10,8,.85) ${((U + span * .8) * 100).toFixed(2)}%,` +
        `#0B0A08 ${(V * 100).toFixed(2)}%,` +
        `#0B0A08 100%)`;
    }
    /* 最后 15% 整体淡出，避免右下角留一小块黑三角硬切 */
    const fade = p > 0.85 ? Math.max(0, 1 - (p - 0.85) / 0.15) : 1;
    el.style.opacity = fade.toFixed(3);
    if (p >= 1) {
      clearTimeout(el._wallFallback);
      el.remove();
      wallCurtainRaf = 0;
      return;
    }
    wallCurtainRaf = requestAnimationFrame(draw);
  };
  el.style.background = '#0B0A08';
  el._wallFallback = setTimeout(() => { if (el.isConnected) stopWallCurtain(); }, DUR + 500);
  wallCurtainRaf = requestAnimationFrame(draw);
}
function switchView(v, opts = {}) {
  const prevView = currentView;
  /* 离开封面流时清掉导入专区 / 本地子范围，避免搜索面板和后续视图沿用旧作用域 */
  if (v !== 'flow' && flowScope !== 'all') {
    flowScope = 'all';
    importContainerId = null;
  }
  if (v === 'flow' && !opts.keepFlowScope) {
    flowScope = 'all';
    importContainerId = null;
  }
  if (v === 'artists' && !opts.keepArtistFocus) {
    artistFocus = '';
    artistDirectoryScroll = 0;
  }
  currentView = v;
  if (v !== 'flow') cancelFlowInertia();
  if (v !== 'flow' && typeof closeFlowFocus === 'function') closeFlowFocus();
  try {
    if (window.MotionCover) {
      if (v !== 'flow') { window.MotionCover.focus('flow', null); window.__flowMotionKey = ''; }
      if (v !== 'import') document.querySelectorAll('#import-grid .ip-cover').forEach(el => window.MotionCover.stop(el));
    }
  } catch {}
  if (v !== 'albums') {
    const albumView = $('#view-albums');
    if (albumView) albumView.classList.remove('wall-tools-open');
  }
  if (expanded) toggleExpanded(false);
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  $$('.view').forEach(el => el.classList.toggle('active', el.id === 'view-' + v));
  document.body.classList.toggle('in-flow', v === 'flow');
  document.body.classList.toggle('in-albums', v === 'albums');
  document.body.classList.toggle('in-artists', v === 'artists');
  document.body.classList.toggle('in-collection', v === 'collection');
  document.body.classList.toggle('in-ticket', v === 'ticket');
  if (typeof __imm !== 'undefined' && __imm.on && typeof __immAllowed === 'function' && !__immAllowed()) __immExit();
  if (v === 'flow' && !opts.keepFlowScope) {
    try { if (typeof closeFlowCard === 'function' && (flowFlipKey || document.body.classList.contains('card-open'))) closeFlowCard(true); } catch (e) {}
    if (!$('#flow-album').classList.contains('hidden')) closeFlowAlbum();
  } else if (v !== 'flow' && !$('#flow-album').classList.contains('hidden')) closeFlowAlbum();
  if (v === 'flow') renderFlow();
  if (v === 'flow') {
    flowFocusDismiss = '';
    requestAnimationFrame(() => { try { flowFocusAutoEnter(); } catch (e) {} });
  }
  if (v === 'list') renderList();
  if (v === 'artists') renderArtists({ top: prevView !== 'artists' || !opts.keepArtistFocus });
  if (v === 'albums') {
    renderAlbums();
    /* 每次进入专辑墙都从排布起点（左上）开始，不沿用漂移停下的随机位置 */
    const av = $('#view-albums');
    if (av && albumsIsWall()) { av.scrollLeft = 0; av.scrollTop = 0; wallDrift.posX = 0; wallDrift.posY = 0; }
    requestAnimationFrame(() => wallDriftStart());
    if (prevView !== 'albums' && albumsIsWall()) playWallCurtain();
  } else {
    wallDriftStop();
    if (v !== 'collection') stopWallCurtain();
  }
  if (v === 'collection') {
    renderCollection();
    if (prevView !== 'collection') playWallCurtain();
  }
  if (v === 'ticket') renderTicket();
  if (v === 'personal') renderPersonal();
  if (v === 'video') renderVideo();
  if (v === 'import') renderImport();
  if (v === 'apple') { bootAmBridge(); amLoadStore(); if (amNow) renderAmNow(amNow); }
  else if (amBridgeStarted) { amBridgeStarted = false; window.api.amBridgeStop().catch(() => {}); }
}

/* ---------------- ambient ---------------- */
let ambientFlip = false;
/* 本地专辑的动态封面缓存（按专辑名归一化 key），主进程会把 Apple 元数据结果持久化 */
const albumMotionCache = Object.create(null);
const albumMotionInflight = new Map();
function uiScale() {
  return Math.max(0.82, Math.min(1.34, window.innerWidth / 1600));
}
function applyUiScale() {
  document.documentElement.style.setProperty('--ui-scale', uiScale().toFixed(3));
}
window.addEventListener('resize', () => { applyUiScale(); applyWallColumns(); renderFlow(); });
function lumOf(hex) {
  const [r, g, b] = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
function updateExpTintDark() {
  const t = settings.expTint;
  const dark = !!t && t !== 'follow' && lumOf(t) <= 0.5;
  document.body.classList.toggle('exp-dark', dark);
}
function applyBarColor() {
  const root = document.documentElement;
  const legacy = settings.barColor;
  const navC = settings.navColor !== undefined ? settings.navColor : legacy;
  const playerC = settings.playerColor !== undefined ? settings.playerColor : legacy;

  const applyOne = (c, prefix, darkClass) => {
    const custom = c && c !== 'follow';
    if (custom) {
      root.style.setProperty(`--${prefix}-bg`, c);
      const dark = lumOf(c) < 0.5;
      root.style.setProperty(`--${prefix}-fg`, dark ? '#f3f4f7' : '#14161c');
      root.style.setProperty(`--${prefix}-fg-dim`, dark ? 'rgba(243,244,247,.62)' : 'rgba(20,22,28,.55)');
      document.body.classList.toggle(darkClass, dark);
      document.body.classList.toggle(darkClass.replace('-dark', '-light'), !dark);
    } else {
      root.style.removeProperty(`--${prefix}-bg`);
      root.style.removeProperty(`--${prefix}-fg`);
      root.style.removeProperty(`--${prefix}-fg-dim`);
      document.body.classList.remove(darkClass);
      document.body.classList.remove(darkClass.replace('-dark', '-light'));
    }
  };
  applyOne(navC, 'nav', 'nav-dark');
  applyOne(playerC, 'player', 'player-dark');

  const markRow = (rowId, attr, value) => {
    const row = document.querySelector(rowId);
    if (!row) return;
    const wanted = value && value !== 'follow' ? String(value).toLowerCase() : 'follow';
    let hit = false;
    row.querySelectorAll(`.swatch[data-${attr}]`).forEach(s => {
      const on = String(s.dataset[attr]).toLowerCase() === wanted;
      s.classList.toggle('active', on);
      if (on) hit = true;
    });
    const custom = row.querySelector('.custom-pick');
    if (custom) custom.classList.toggle('active', wanted !== 'follow' && !hit);
  };
  markRow('#nav-color-row', 'nav', navC);
  markRow('#player-color-row', 'player', playerC);
}
function applyVisualFlags() {
  document.body.classList.toggle('no-brush', settings.metalBrush === false);
  document.body.classList.toggle('bar-plain', settings.barBrush === false);
  document.body.classList.toggle('seek-nano', settings.nanoSeek === true);
  document.body.classList.toggle('fa-classic', settings.albumPanel !== 'modern');
  document.querySelectorAll('#panel-style-row .theme-chip').forEach(c =>
    c.classList.toggle('active', c.dataset.panel === (settings.albumPanel === 'modern' ? 'modern' : 'classic')));
  document.documentElement.style.setProperty('--spec', settings.specColor && settings.specColor !== 'follow' ? settings.specColor : 'var(--accent)');
  const __ah = document.getElementById('autohide-toggle');
  if (__ah) { __ah.checked = settings.autoHideBars === true; window.__immAuto = __ah.checked; }
}

/* 轮盘：独立浮动 / 融入播放栏右侧 */
function applyWheelDock() {
  const wheel = $('#wheel');
  const slot = $('#p-wheel-slot');
  const home = $('#view-flow');
  const player = $('#player');
  if (!wheel || !slot || !home || !player) return;
  const wantDock = settings.wheelDock !== false;
  const show = settings.wheelVisible !== false;
  player.classList.toggle('wheel-dock', wantDock && show);
  if (wantDock) {
    if (wheel.parentElement !== slot) slot.appendChild(wheel);
  } else if (wheel.parentElement !== home) {
    home.appendChild(wheel);
  }
  wheel.classList.toggle('hidden', !show);
}

/* 导航栏位置：顶栏 / 侧栏（写入 settings，重启后保持） */
function applyNavPos() {
  const pos = settings.navPos === 'side' ? 'side' : 'top';
  document.body.classList.toggle('nav-side', pos === 'side');
  document.querySelectorAll('#navpos-row .theme-chip').forEach(c =>
    c.classList.toggle('active', c.dataset.pos === pos));
}

/* Cover Flow 翻面固定保留封面画面，曲目列表在右侧面板 */
function applyAmbientMode() {
  document.body.classList.toggle('no-blend', settings.ambientBlend === false);
}
let ambientUrl = null;
function setAmbient(url, instant) {
  if (url === ambientUrl) return;
  ambientUrl = url || null;
  const showEl = ambientFlip ? $('#ambient-a') : $('#ambient-b');
  const hideEl = ambientFlip ? $('#ambient-b') : $('#ambient-a');
  ambientFlip = !ambientFlip;
  const paint = () => {
    if (url) {
      showEl.style.backgroundImage = `url("${url}")`;
      showEl.classList.add('show');
      hideEl.classList.remove('show');
    } else {
      showEl.classList.remove('show');
      hideEl.classList.remove('show');
    }
  };
  if (instant) {
    /* 立即切换：不让上一张专辑的环境光再残留 1.2s 和当前专辑混在一起 */
    const ts = showEl.style.transition, th = hideEl.style.transition;
    showEl.style.transition = 'none'; hideEl.style.transition = 'none';
    paint();
    void showEl.offsetWidth;
    showEl.style.transition = ts; hideEl.style.transition = th;
  } else {
    paint();
  }
}
/* 封面流选中哪张，背景就跟着哪张走；不是只在播放时才换 */
function syncFlowAmbient(al) {
  if (!al || currentView !== 'flow') return;
  /* 展开页显示的是正在播放/聚焦的那首歌，背景必须跟着它自己走，
     不能沿用封面流里停在另一张专辑上的旧环境光 */
  if (expanded) return;
  const cover = al.cover || (al.tracks && al.tracks[0] && al.tracks[0].cover) || null;
  setAmbient(cover);
}

/* ---------------- lyrics auto fetch ---------------- */
function fflHasTimeline(text) {
  return /\[\d{1,3}:\d{1,2}/.test(String(text || ''));
}
async function ensureLyrics(t, opts) {
  if (!t || t._lyricsFetching || t._lyricsFailed) return;
  const cur = String(t.lrc || '').trim();
  const isUpgrade = !!cur && !fflHasTimeline(cur) && !t._lyricsUpgradeTried;
  if (cur && !isUpgrade) return;
  if (isUpgrade) t._lyricsUpgradeTried = true;
  t._lyricsFetching = true;
  const label = t._lyricsLabel = isUpgrade ? '' : '正在匹配歌词…';
  if (expanded && !isUpgrade) { expKey = ''; renderExpLyrics(t, label); }
  try {
    const res = await window.api.fetchLyrics({
      id: t.source === 'local' ? t.id : null,
      title: t.title,
      artist: t.artist,
      album: t.album,
      duration: t.duration
    });
    const gotTimed = !!(res && res.lrc && fflHasTimeline(res.lrc));
    if (res && res.lrc && (!t.lrc || gotTimed)) {
      t.lrc = res.lrc;
      if (queue[playIndex] && queue[playIndex].id === t.id) {
        queue[playIndex].lrc = res.lrc;
        if (expanded) { expKey = ''; renderExpLyrics(t); syncExpLyrics(curTime()); }
        broadcast();
      }
    } else if (!t.lrc) {
      t._lyricsFailed = true;
      if (expanded) { expKey = ''; renderExpLyrics(t); }
    }
  } catch {
    if (!t.lrc) t._lyricsFailed = true;
    if (expanded && !t.lrc) { expKey = ''; renderExpLyrics(t); }
  } finally {
    t._lyricsFetching = false;
    if (flowFocus) renderFlowFocusLyrics(true);
  }
}
/* 重新匹配歌词：强制跳过主进程歌词缓存，重新走 LRCLIB / QQ / 酷狗，并清掉这首歌的逐字歌词缓存 */
function setRematchStatus(text, busy) {
  const btn = document.getElementById('exp-rematch-lyrics');
  if (!btn) return;
  const label = btn.querySelector('.vn-lab b');
  const sub = btn.querySelector('.vn-lab span');
  if (label) label.textContent = text || '重新匹配歌词';
  else btn.textContent = text || '重新匹配歌词';
  if (sub) sub.textContent = busy ? '正在重新匹配当前歌曲…' : '当前歌曲歌词不对时重新匹配';
  btn.classList.toggle('is-busy', !!busy);
  btn.disabled = !!busy;
}
async function refreshSyllableLyrics(t) {
  if (!t || !window.api || !window.api.fetchSyllableLyrics) return;
  t._wordLoading = true;
  try {
    const res = await window.api.fetchSyllableLyrics({
      id: t.id || '', path: t.path || '', title: t.title || '',
      artist: t.artist || '', album: t.album || '', duration: t.duration || 0, force: true
    });
    const ttml = res && typeof res.ttml === 'string' ? res.ttml : '';
    if (ttml) {
      let lines = [];
      try { lines = typeof parseTtmlLyrics === 'function' ? parseTtmlLyrics(ttml) : []; } catch (e) { lines = []; }
      if (lines && lines.length) {
        t._wordLines = lines;
        t._wordSource = res.source || 'apple';
        t._wordRev = (t._wordRev || 0) + 1;
      }
    }
  } catch (e) {}
  t._wordLoading = false;
  if (flowFocus && flowFocusLyricTrack() === t) renderFlowFocusLyrics(true);
}
async function rematchLyrics(t) {
  if (!t || t._rematchBusy) return;
  t._rematchBusy = true;
  t._lyricsFailed = false;
  t._wordLines = null;
  t._wordFailed = false;
  t._wordFailedAt = 0;
  setRematchStatus('正在重新匹配…', true);
  if (expanded && !String(t.lrc || '').trim()) { expKey = ''; renderExpLyrics(t, '正在重新匹配…'); }
  let got = '';
  try {
    const res = await window.api.fetchLyrics({
      id: t.source === 'local' ? t.id : null,
      title: t.title,
      artist: t.artist,
      album: t.album,
      duration: t.duration,
      force: true
    });
    if (res && res.lrc) got = String(res.lrc);
  } catch (e) {}
  t._rematchBusy = false;
  if (got) {
    t.lrc = got;
    t._lyricsUpgradeTried = false;
    const libT = library.find(x => x && x.id === t.id);
    if (libT && libT !== t) libT.lrc = got;
    if (queue[playIndex] && queue[playIndex].id === t.id && queue[playIndex] !== t) queue[playIndex].lrc = got;
    expKey = '';
    if (expanded && expandedTrack() === t) { renderExpLyrics(t); syncExpLyrics(curTime()); applyExpContrast(t); }
    broadcast();
    if (flowFocus) renderFlowFocusLyrics(true);
    if (expandedTrack() === t) {
      setRematchStatus('已重新匹配', false);
      setTimeout(() => { if (!t._rematchBusy && expandedTrack() === t) setRematchStatus('', false); }, 1600);
    }
  } else {
    if (!String(t.lrc || '').trim()) t._lyricsFailed = true;
    expKey = '';
    if (expanded && expandedTrack() === t) { renderExpLyrics(t); applyExpContrast(t); }
    if (expandedTrack() === t) {
      setRematchStatus('未找到新歌词', false);
      setTimeout(() => { if (!t._rematchBusy && expandedTrack() === t) setRematchStatus('', false); }, 2200);
    }
  }
  refreshSyllableLyrics(t);
}

/* ---------------- 后台歌词预取：启动后把整个曲库缺的歌词慢慢补齐，之后点进歌词页基本秒出 ---------------- */
let lyricsPrefetchBusy = false;
async function prefetchLyricsInBackground() {
  if (lyricsPrefetchBusy) return;
  lyricsPrefetchBusy = true;
  const seen = new Set();
  const pending = [];
  for (const t of library) {
    if (!t || !t.id || seen.has(t.id) || t.source === 'import') continue;
    seen.add(t.id);
    if (t.lrc && t.lrc.trim() && fflHasTimeline(t.lrc)) continue;
    pending.push(t);
  }
  let idx = 0;
  const worker = async () => {
    while (idx < pending.length) {
      const t = pending[idx++];
      try {
        const res = await window.api.fetchLyrics({
          id: t.source === 'local' ? t.id : null,
          title: t.title, artist: t.artist, album: t.album, duration: t.duration
        });
        if (res && res.lrc && (!t.lrc || fflHasTimeline(res.lrc))) {
          t.lrc = res.lrc;
          if (queue[playIndex] && queue[playIndex].id === t.id) {
            queue[playIndex].lrc = res.lrc;
            if (expanded) { expKey = ''; renderExpLyrics(t); syncExpLyrics(curTime()); }
            if (flowFocus) renderFlowFocusLyrics(true);
          }
        }
      } catch {}
      await new Promise(r => setTimeout(r, 180));
    }
  };
  await Promise.all([worker(), worker()]);
  lyricsPrefetchBusy = false;
}

/* ---------------- expanded: contrast + idle tools ---------------- */
const lumaCache = new Map();
function coverLuma(url) {
  if (!url) return Promise.resolve(0.15);
  if (lumaCache.has(url)) return Promise.resolve(lumaCache.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 32; c.height = 32;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 32, 32);
        const d = ctx.getImageData(0, 0, 32, 32).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) {
          sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) * (d[i + 3] / 255);
        }
        const l = sum / (d.length / 4) / 255;
        lumaCache.set(url, l);
        resolve(l);
      } catch { resolve(0.15); }
    };
    img.onerror = () => resolve(0.15);
    img.src = url;
  });
}
function applyExpLayout() {
  const cs = settings.coverSize || 340;
  const lx = settings.lysX || 0;
  const ly = settings.lysY || 0;
  const root = document.documentElement;
  root.style.setProperty('--cover-size', cs + 'px');
  root.style.setProperty('--lys-x', lx + 'px');
  root.style.setProperty('--lys-y', ly + 'px');
  const fs = settings.flowScale || 1;
  root.style.setProperty('--flow-scale', String(fs));
  const fsEl = document.querySelector('#flow-size');
  if (fsEl) { fsEl.value = fs; document.querySelector('#flow-size-val').textContent = fs.toFixed(2) + '×'; }
  const csEl = document.querySelector('#cover-size');
  if (csEl) { csEl.value = cs; document.querySelector('#cover-size-val').textContent = cs; }
  const lxEl = document.querySelector('#lys-x'); if (lxEl) lxEl.value = lx;
  const lyEl = document.querySelector('#lys-y'); if (lyEl) lyEl.value = ly;
  const on = settings.alphaBar !== false;
  const at = document.querySelector('#alpha-toggle'); if (at) at.checked = on;
  const tools = document.querySelector('.exp-tools-row'); if (tools) tools.classList.toggle('no-alpha', !on);
}
function flowEdgeWidth() {
  const w = Number(settings.flowEdgeWidth);
  return Number.isFinite(w) ? Math.max(8, Math.min(64, Math.round(w))) : 32;
}
function ensureImmersiveEdges() {
  /* 沉浸黑边现在是全局的：每个页面（含展开播放）都挂一层同样的黑框，不再只有 Cover Flow 有 */
  document.querySelectorAll('.view, #expanded').forEach(v => {
    if (!v.querySelector(':scope > .flow-edge')) {
      const d = document.createElement('div');
      d.className = 'flow-edge';
      v.appendChild(d);
    }
  });
}
function applyFlowEdge() {
  /* 沉浸黑边：开关默认开启；宽度可在设置 / Custom 中调（8–64px，默认 32px） */
  const on = settings.flowEdge !== false;
  const w = flowEdgeWidth();
  ensureImmersiveEdges();
  document.body.classList.toggle('flow-edge-on', on);
  document.documentElement.style.setProperty('--imm-bezel-w', w + 'px');
  document.querySelectorAll('.view, #expanded').forEach(v => v.classList.toggle('flow-edge-on', on));
  const cb = $('#flow-edge-toggle'); if (cb) cb.checked = on;
  document.querySelectorAll('.flow-edge').forEach(fe => fe.style.setProperty('--flow-bezel-w', w + 'px'));
  const wr = $('#flow-edge-width'); if (wr) wr.value = String(w);
  const wv = $('#flow-edge-width-val'); if (wv) wv.textContent = w + 'px';
  /* 沉浸态下开关黑边会改变专辑墙的视口；墙面要跟着收进/放开黑框并继续漂移 */
  try { if (typeof wallReflowForEdge === 'function') wallReflowForEdge(); } catch (e) {}
}
function applyFlowSpeed() {
  const v = Math.max(1, Math.min(5, Number(settings.flowSpeed) || 1));
  const r = $('#flow-speed'); if (r) r.value = v;
  const l = $('#flow-speed-val'); if (l) l.textContent = v.toFixed(1) + '×';
}
function flowSpeedFactor() { return Math.max(1, Math.min(5, Number(settings.flowSpeed) || 1)); }
function applyLyricMode() {
  const mode = settings.lyricMode === 'spicy' ? 'spicy' : 'apple';
  $('#exp-lyrics').dataset.mode = mode;
  const row = $('#lyric-mode-row');
  if (row) row.querySelectorAll('.theme-chip').forEach(b => b.classList.toggle('active', b.dataset.lyricmode === mode));
  expKey = '';
  if (queue[playIndex]) renderExpLyrics(queue[playIndex]);
}
function applyLyricColor() {
  const box = $('#exp-lyrics');
  if (!box) return;
  const color = String(settings.lyricColor || 'follow');
  const custom = color && color !== 'follow';
  box.classList.toggle('lyric-color-custom', custom);
  if (custom) box.style.setProperty('--lyric-hl', color);
  else box.style.removeProperty('--lyric-hl');
  const row = $('#lyric-color-row');
  if (row) row.querySelectorAll('[data-lyriccolor]').forEach(b => b.classList.toggle('active', (b.dataset.lyriccolor || 'follow') === color));
  const picker = $('#lyric-color-picker');
  if (picker && custom) picker.value = color;
  /* 单一专辑沉浸歌词沿用同一歌词高亮色；默认跟随主题白色 */
  const flowView = $('#view-flow');
  if (flowView) {
    if (custom) flowView.style.setProperty('--ffl-hl', color);
    else flowView.style.removeProperty('--ffl-hl');
  }
}
function applyLyricOffset() {
  const v = Math.max(-2, Math.min(2, Number(settings.lyricOffset) || 0));
  const r = $('#lyric-offset');
  if (r) r.value = String(v);
  const l = $('#lyric-offset-val');
  if (l) l.textContent = (v > 0 ? '+' : '') + v.toFixed(1) + 's';
}
function applyCustomBackground() {
  const p = settings.customBg;
  const on = !!(p && String(p).trim());
  document.body.classList.toggle('custom-bg-on', on);
  const el = $('#custom-bg');
  if (on) el.style.backgroundImage = `url("${mediaUrl(p)}")`;
  else el.style.backgroundImage = 'none';
  const blur = Math.max(0, Math.min(48, Number(settings.customBgBlur) || 18));
  document.documentElement.style.setProperty('--bg-blur', blur + 'px');
  const br = $('#bg-blur'); if (br) br.value = blur;
  const bl = $('#bg-blur-val'); if (bl) bl.textContent = blur + 'px';
  const name = $('#bg-name');
  if (name) name.textContent = on ? String(p).split(/[\\/]/).pop() : '未设置';
}
function applyWallCoverSizeUI() {
  const v = Math.max(72, Math.min(260, Number(settings.wallCoverSize) || 120));
  const r = $('#wall-cover-size'); if (r) r.value = v;
  const l = $('#wall-cover-size-val'); if (l) l.textContent = String(v);
}
function applyAlbumsGridSize() {
  const raw = Number(settings.albumsGridSize);
  if (!Number.isFinite(raw) || raw <= 0) {
    document.documentElement.style.removeProperty('--albums-grid-min');
    return;
  }
  const v = Math.round(Math.max(110, Math.min(320, raw)));
  document.documentElement.style.setProperty('--albums-grid-min', v + 'px');
}
function applyListCoverSize() {
  const raw = Number(settings.listCoverSize);
  if (!Number.isFinite(raw) || raw <= 0) {
    document.documentElement.style.removeProperty('--row-cover-size');
    return;
  }
  const v = Math.round(Math.max(22, Math.min(64, raw)));
  document.documentElement.style.setProperty('--row-cover-size', v + 'px');
}
async function applyExpContrast(t) {
  const th = document.documentElement.dataset.theme;
  const lightTheme = th === 'light' || th === 'metal';
  /* 展开页背景统一取当前展示/播放的这首歌所属专辑，避免和封面流当前专辑串色 */
  const flowAmb = currentView === 'flow' ? flowAlbums()[flowAlbumIndex] : null;
  const url = (t && (t.cover || t.artwork))
    || (flowAmb && (flowAmb.cover || (flowAmb.tracks && flowAmb.tracks[0] && flowAmb.tracks[0].cover)))
    || null;
  const l = await coverLuma(url);
  const eff = l * 0.66;
  const needDark = lightTheme || eff > 0.5;
  document.documentElement.dataset.expContrast = needDark ? 'light' : 'dark';
  $('#expanded').style.background = expOverlayAlpha();
  updateExpTintDark();
}
function armExpIdle() {
  const zone = $('#expanded');
  let timer = null;
  const wake = () => {
    document.body.classList.remove('tools-idle');
    clearTimeout(timer);
    timer = setTimeout(() => document.body.classList.add('tools-idle'), 1400);
  };
  zone.addEventListener('mousemove', wake);
  zone.addEventListener('mouseenter', wake);
  zone.addEventListener('mouseleave', () => {
    clearTimeout(timer);
    timer = setTimeout(() => document.body.classList.add('tools-idle'), 600);
  });
  wake();
}

/* ---------------- cover flow (album first) ---------------- */
const flowTrack = $('#flow-track');
const coverNodes = new Map(); // album key -> element
const FLOW_RANGE = 7;
/* classic Cover Flow geometry, in cover widths */
const FLOW_ANG = 72;
const FLOW_GAP = 0.62;
const FLOW_STEP = 0.2;
const FLOW_DEPTH = 0.42;
/* 翻面与展开共用一条时间线：同一时长、同一对称缓动，避免中段停顿 */
const FLOW_OPEN_MS = 560;
const FLOW_CLOSE_MS = 560;
const FLOW_SETTLE_MS = 590;
let flowAlbumIndex = 0;
let flowPos = null;            // continuous position, eased toward flowAlbumIndex
/* 窗口自适应：封面整体缩比与纵向补偿（保证封面/歌词/字幕/刻度尺互不冲撞） */
let flowFit = 1;
let flowFitShift = 0;
let flowFitKey = '';
/* 拖动 / 惯性滑行期间：跳过每帧自适配测量和 CSS 过渡，只更新必要的合成层变换 */
let flowFastLayout = false;
/* 沉浸态双击当前封面：只保留当前专辑并稍微放大；退出沉浸或移动 Cover Flow 时关闭 */
let flowFocus = false;
let flowFocusIdx = -1;
let flowFocusRelayoutRaf = 0;
/* 用户主动退出单一沉浸时记住当前曲目，避免同一首歌继续播放时又被自动拉回单一沉浸 */
let flowFocusDismiss = '';
function closeFlowFocus() {
  if (!flowFocus) return;
  try {
    if (flowAlbumIndex === flowFocusIdx && !isPaused()) {
      const t = queue[playIndex];
      if (t) flowFocusDismiss = trackKey(t);
    }
  } catch (e) {}
  flowFocus = false;
  flowFocusIdx = -1;
  document.body.classList.remove('flow-focus');
  stopFlowDiscHandoff();
  if (FFL.raf) {
    /* 退出聚焦时封面还在缩回，歌词保持同一帧率跟着封面退场，不在半空冻结/跳位 */
    FFL.leaving = performance.now() + 360;
    ensureFlowFocusLyricsLoop();
  } else {
    stopFlowFocusLyrics();
  }
  /* 退出聚焦后立即按普通 Cover Flow 重新计算适配：聚焦态的 1.12 放大、液态歌词预留
     都会改写 flowFit / flowFitShift（--flow-fit-y），若不在这里统一回收，点空白等
     不经过 renderFlow 的退出路径会一直保留聚焦时的高度/缩比，和进入前对不上。 */
  if (currentView === 'flow' && !expanded) {
    updateFlowFit();
    if (flowFocusRelayoutRaf) cancelAnimationFrame(flowFocusRelayoutRaf);
    flowFocusRelayoutRaf = requestAnimationFrame(() => {
      flowFocusRelayoutRaf = 0;
      if (currentView === 'flow' && !expanded) layoutFlowCovers();
    });
  }
}
function toggleFlowFocus() {
  if (flowFocus) {
    closeFlowFocus();
    return;
  }
  if (typeof __imm === 'undefined' || !__imm.on || currentView !== 'flow' || expanded || flowFlipKey) return;
  if (document.body.classList.contains('card-open')) return;
  if (flowPos === null || Math.abs(flowPos - flowAlbumIndex) > 0.05) return;
  flowFocus = true;
  flowFocusIdx = flowAlbumIndex;
  document.body.classList.add('flow-focus');
  /* 进入单一专辑沉浸即播放当前专辑：已在播这张专辑则保持/继续，否则从第一首可播曲目开始 */
  const al = flowAlbums()[flowFocusIdx];
  if (al) {
    const tracks = al.tracks || [];
    const cur = queue[playIndex];
    const sameAlbum = !!(cur && cur.id && tracks.some(t => t && t.id === cur.id));
    if (sameAlbum) {
      if (isPaused()) { try { const p = resumePlay(); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
    } else {
      const first = tracks.findIndex(t => t && t.source !== 'import');
      if (first >= 0) playAlbumTrack(al, first);
    }
  }
  startFlowFocusLyrics();
  layoutFlowCovers();
}
/* 在封面流里开始播放歌曲时，自动进入单一专辑沉浸（沉浸态 + 聚焦当前播放专辑） */
function flowFocusAutoEnter() {
  try {
    if (flowFocus || flowDiscHandoffBusy) return;
    if (currentView !== 'flow' || expanded || flowFlipKey) return;
    if (document.body.classList.contains('card-open')) return;
    if (typeof __imm === 'undefined' || typeof isPaused !== 'function' || isPaused()) return;
    const t = queue[playIndex];
    if (!t || t.source === 'import') return;
    if (flowFocusDismiss && flowFocusDismiss === trackKey(t)) return;
    if (!__imm.on) {
      if (typeof __immEnter === 'function') __immEnter(false);
      if (!__imm.on) return;
    }
    const fa = flowAlbums();
    const ti = fa.findIndex(a => (a.tracks || []).some(x => x && x.id === t.id));
    if (ti >= 0 && ti !== flowAlbumIndex) {
      flowAlbumIndex = ti;
      flowPos = ti;
      renderFlow();
    }
    if (flowPos === null || !Number.isFinite(flowPos)) flowPos = flowAlbumIndex;
    /* 吸附到整张专辑，避免残留的缓动偏移让 layoutFlowCovers 立刻把刚进入的聚焦又关掉 */
    flowPos = flowAlbumIndex;
    flowFocusDismiss = '';
    toggleFlowFocus();
  } catch (e) {}
}

/* ---------------- Collection 光盘掉落 → 单一沉浸无缝接手 ----------------
   Collection 展馆与单一沉浸是上下相接的两屏：取碟后两张屏一起向上滑（Collection 移出画面上方、
   flow 从画面下方滑入，背景随接缝自然过渡），光碟在最上层按真实屏幕坐标连续下坠，
   落入封面轮廓时被封面遮住（封面遮挡层同步跟随封面矩形），再无缝交还给封面后的 .ff-disc。
   动画循环内不做任何布局读取、不改 width/height，只写 transform 与两个 CSS 变量，保证整段走合成层。 */
let flowDiscHandoff = null;
let flowDiscHandoffBusy = false;
/* 交接期间 flow 整屏在屏幕上被下推的像素数（只驱动 inline transform，不读也不写 body CSS 变量） */
let flowDiscHandoffDown = 0;
/* 光盘转速（deg/s）：稳定播放时约 36 秒一圈，交接入画时也限制在克制的范围内 */
const FF_DISC_SETTLE_SPIN = 10;
const FF_DISC_FALL_SPIN_MAX = 110;
const FF_SHADOW_PAD = 72;

function clearHandoffBodyVars() {
  document.body.style.removeProperty('--ff-scroll');
  document.body.style.removeProperty('--ff-flow-down');
  flowDiscHandoffDown = 0;
}

/* Drops the frozen Collection frame that was kept above the flow view for the handoff. */
function releaseCollectionHandoff() {
  const had = document.body.classList.contains('c3-handoff-out');
  document.body.classList.remove('c3-handoff-out');
  clearHandoffBodyVars();
  if (!had) return;
  try { window.collection3d?.handoffAway?.(); } catch {}
  if (currentView === 'flow') {
    try {
      updateFlowCenter();
      flowFitKey = '';
      updateFlowFit();
      if (flowPos !== null && Number.isFinite(flowPos)) layoutFlowCovers();
    } catch (e) {}
  }
}

function stopFlowDiscHandoff() {
  flowDiscHandoffBusy = false;
  document.body.classList.remove('ff-disc-handoff', 'ff-disc-hold');
  releaseCollectionHandoff();
  const h = flowDiscHandoff;
  if (!h) return;
  flowDiscHandoff = null;
  cancelAnimationFrame(h.raf);
  clearTimeout(h.busyTimer);
  if (h.host) h.host.style.translate = '';
  if (h.flowView) h.flowView.style.removeProperty('transform');
  if (h.collView) h.collView.style.removeProperty('transform');
  flowDiscHandoffDown = 0;
  h.outer?.remove();
  h.occluder?.remove();
  h.disc?.remove();
  h.arm?.remove();
}

function startFlowDiscHandoff(payload, album, handoff) {
  const host = document.querySelector('.flow-cover.center');
  if (!host || !album) { flowDiscHandoffBusy = false; return; }
  const disc = document.createElement('div');
  disc.className = 'ff-disc' + (payload.discPrinted ? ' printed' : '');
  const face = document.createElement('img');
  face.className = 'ff-disc-face';
  face.alt = '';
  face.draggable = false;
  if (payload.discSrc) face.src = payload.discSrc;
  disc.appendChild(face);

  const arm = document.createElement('div');
  arm.className = 'ff-arm';
  arm.innerHTML = '<span class="ff-arm-pivot"></span><span class="ff-arm-rod"></span>';

  /* 只量一次几何：整个动画循环不再读取任何布局属性，避免每帧强制回流 */
  host.style.translate = '';
  const cssW = host.clientWidth || 320;
  const cssH = host.clientHeight || cssW;
  const baseRect = host.getBoundingClientRect();
  const baseLeft = baseRect.left;
  const baseTop = baseRect.top;
  const baseW = baseRect.width || cssW;
  const baseH = baseRect.height || cssH;
  const hostScale = baseW / cssW;
  const baseCx = baseLeft + baseW / 2;
  const baseCy = baseTop + baseH / 2;
  const pose = handoff && Number.isFinite(handoff.x) ? handoff : {
    x: baseCx, y: baseTop - baseW * 0.6, radius: baseW * 0.56,
    angle: 0, spin: 150, vy: 0
  };
  const rawSpin = Number.isFinite(pose.spin) && Math.abs(pose.spin) > 24 ? pose.spin : 84;
  const spinRate = Math.max(-FF_DISC_FALL_SPIN_MAX, Math.min(FF_DISC_FALL_SPIN_MAX, rawSpin));
  const vy0 = Number.isFinite(pose.vy) ? Math.max(0, pose.vy) : 0;

  /* 时间轴：
     0 → T_FALL        两屏 easeInOutQuart 上滑，光盘同时按重力下坠到封面背后
     T_FALL            交接给封面内碟片，封面在冲击瞬间短暂停顿
     +T_HOLD → +T_RISE 封面 easeInOutCubic 抬回原位，光盘同步从背后滑出成月牙
     T_ARM → 落针；T_PLAY 开始播放；
     T_RELEASE 之后才解除两屏 fixed 状态，等一切运动结束再归位，避免中途回流卡顿。 */
  const T_FALL = 660, T_HOLD = 50, T_RISE = 640, T_SLIDE = 700;
  const T_ARM_DELAY = 70, T_ARM_DUR = 640;
  const T_ARM = T_FALL + T_HOLD + T_ARM_DELAY;
  const T_RELEASE = Math.max(T_FALL + T_HOLD + T_RISE, T_FALL + T_HOLD + T_SLIDE);
  /* 运动全部结束（release 完成）后再让歌词淡入、再晚一步才加载并开始播放：
     startTrack 的同步段（更新 UI / 重排封面流 / 取歌词）在实机上约 50ms，
     放在动画帧里会直接掉一两帧；拆到静止之后，动画全程不被打断。 */
  const T_LYR = T_RELEASE + 30;
  const T_PLAY = T_LYR + 220;
  const T_END = T_PLAY + 120;
  const Tf = T_FALL / 1000;
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const easeInOutQuart = t => t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
  const clamp01 = t => Math.max(0, Math.min(1, t));
  const pageH = window.innerHeight || 800;

  /* 落点比封面原位低 shift：光盘先落到下方的封面上，再把封面连它一起抬回原位。
     #flow-stage 在沉浸态有 scale(1.075)，host.style.translate 的 CSS px 会被放大成屏幕像素，
     所以这里量一次位移后的真实屏幕矩形作为落点/遮挡层基准，不能用 baseTop + shift 估算。 */
  const shift = Math.max(120, Math.min(240, pageH * 0.27));
  host.style.translate = `0 ${shift.toFixed(2)}px`;
  const landRect = host.getBoundingClientRect();
  const landLeft = landRect.left;
  const landTop = landRect.top;
  const landW = landRect.width || baseW;
  const landH = landRect.height || baseH;
  const landCx = landLeft + landW / 2;
  const landCy = landTop + landH / 2;
  const gravity = Math.max(60, 2 * (landCy - pose.y - vy0 * Tf) / (Tf * Tf));
  /* 封面内的最终直径（封面本地 CSS px）；屏幕上的落地半径要把父级/自身缩放都算进去 */
  const discSize = cssW * 0.94;
  const targetR = Math.max(2, (discSize / 2) * hostScale);

  /* 顶层飞行光盘：外层尺寸固定，只靠 translate+scale 驱动（合成层，不触发布局）；
     内层 .ff-disc 只负责自转。 */
  const outer = document.createElement('div');
  outer.className = 'ff-disc-flight';
  outer.style.setProperty('--ff-m', `${FF_SHADOW_PAD}px`);
  const L = targetR * 2 + FF_SHADOW_PAD * 2;
  outer.style.width = `${L.toFixed(2)}px`;
  outer.style.height = `${L.toFixed(2)}px`;
  const startR = Math.max(1, pose.radius);
  outer.style.transform = `translate3d(${(pose.x - L / 2).toFixed(2)}px, ${(pose.y - L / 2).toFixed(2)}px, 0) scale(${(startR / targetR).toFixed(4)})`;
  disc.style.transform = `rotate(${Number(pose.angle || 0).toFixed(2)}deg)`;
  outer.appendChild(disc);
  document.body.appendChild(outer);

  /* 封面遮挡层：与真封面同图同位置，压在飞行光盘之上（真封面在 flow 屏里、光盘在更上层）。
     光盘滑进封面矩形就被自然盖住，不用逐帧改 mask-composite（那会让整层每帧重绘）。 */
  const occluder = document.createElement('div');
  occluder.className = 'ff-disc-occluder';
  try { occluder.style.borderRadius = getComputedStyle(host).borderRadius; } catch (e) {}
  const frontFace = host.querySelector('.flip-inner .face.front');
  if (frontFace) occluder.appendChild(frontFace.cloneNode(true));
  occluder.style.width = `${landW.toFixed(2)}px`;
  occluder.style.height = `${landH.toFixed(2)}px`;
  occluder.style.transform = `translate3d(${landLeft.toFixed(2)}px, ${(landTop + pageH).toFixed(2)}px, 0)`;
  document.body.appendChild(occluder);

  /* 两屏的初始位置：直接对两张屏写 inline transform（只命中两个合成层，不触发整页样式重算）。
     #view-flow 在交接期间保持普通文档流（不再切成 fixed），解除交接时无需重排整页。 */
  const flowView = document.getElementById('view-flow');
  const collView = document.getElementById('view-collection');
  if (flowView) flowView.style.setProperty('transform', `translate3d(0, ${pageH.toFixed(2)}px, 0)`, 'important');
  if (collView) collView.style.setProperty('transform', 'translate3d(0, 0px, 0)', 'important');
  flowDiscHandoffDown = pageH;

  const h = {
    disc, outer, occluder, arm, host, flowView, collView, albumKey: album.key, raf: 0, busyTimer: 0,
    start: 0, lastNow: 0, spin: pose.angle || 0, spinRate, played: false, lyrShown: false,
    attached: false, released: false, duration: T_END + 900
  };
  flowDiscHandoff = h;
  flowDiscHandoffBusy = true;
  document.body.classList.add('ff-disc-handoff', 'ff-disc-hold');

  const frame = now => {
    if (flowDiscHandoff !== h) return;
    h.raf = requestAnimationFrame(frame);
    if (!h.start) { h.start = now; h.lastNow = now; }
    const dt = Math.min(0.05, Math.max(0, (now - h.lastNow) / 1000));
    h.lastNow = now;
    const t = now - h.start;

    if (t < T_FALL) {
      /* 1. 两屏同步上滑 + 光盘在顶层按真实屏幕坐标下坠 */
      const tau = clamp01(t / T_FALL);
      const tr = t / 1000;
      const k = easeInOutQuart(tau);
      const slide = k * pageH;
      const down = pageH - slide;
      flowDiscHandoffDown = down;
      if (collView) collView.style.setProperty('transform', `translate3d(0, ${(-slide).toFixed(2)}px, 0)`, 'important');
      if (flowView) flowView.style.setProperty('transform', `translate3d(0, ${down.toFixed(2)}px, 0)`, 'important');

      const cx = pose.x + (landCx - pose.x) * k;
      const cy = pose.y + vy0 * tr + 0.5 * gravity * tr * tr;
      const sr = Math.max(2, pose.radius + (targetR - pose.radius) * k);
      h.spin = (pose.angle || 0) + spinRate * tr;
      outer.style.transform = `translate3d(${(cx - L / 2).toFixed(2)}px, ${(cy - L / 2).toFixed(2)}px, 0) scale(${(sr / targetR).toFixed(4)})`;
      disc.style.transform = `rotate(${h.spin.toFixed(2)}deg)`;
      /* 遮挡层与下方 flow 屏里的真封面走同一个 down，逐像素对齐 */
      occluder.style.transform = `translate3d(${landLeft.toFixed(2)}px, ${(landTop + down).toFixed(2)}px, 0)`;
    } else {
      if (!h.attached) {
        /* 2. 光盘此刻完全在封面背后：无感交还给封面内的 .ff-disc */
        h.attached = true;
        flowDiscHandoffDown = 0;
        if (collView) collView.style.setProperty('transform', `translate3d(0, ${(-pageH).toFixed(2)}px, 0)`, 'important');
        if (flowView) flowView.style.setProperty('transform', 'translate3d(0, 0px, 0)', 'important');
        disc.style.left = '0';
        disc.style.top = '0';
        disc.style.width = `${discSize.toFixed(2)}px`;
        disc.style.height = `${discSize.toFixed(2)}px`;
        /* 先按落点摆好，避免交接帧闪一帧默认位置 */
        disc.style.transform = `translate(${(cssW * 0.5 - discSize / 2).toFixed(2)}px, ${(cssH * 0.5 - discSize / 2).toFixed(2)}px) rotate(${h.spin.toFixed(2)}deg)`;
        /* 唱臂几何也一次设好，循环里只改 transform / opacity */
        arm.style.width = `${cssW}px`;
        arm.style.height = `${(cssW * 0.60).toFixed(2)}px`;
        arm.style.left = `${(cssW * 0.972 - cssW / 2).toFixed(2)}px`;
        arm.style.top = `${(-cssW * 0.012).toFixed(2)}px`;
        arm.style.setProperty('--u', `${(cssW / 320).toFixed(4)}px`);
        arm.style.opacity = '0';
        arm.style.transform = 'rotate(-56deg)';
        host.appendChild(disc);
        host.appendChild(arm);
        outer.remove();
        h.outer = null;
        occluder.remove();
        h.occluder = null;
      }
      /* 3. 封面抬回原位，光盘从背后滑出成月牙，唱臂落下 */
      const tr = t - T_FALL;
      const liftK = easeInOutCubic(clamp01((tr - T_HOLD) / T_RISE));
      host.style.translate = `0 ${(shift * (1 - liftK)).toFixed(2)}px`;
      const slideK = easeInOutCubic(clamp01((tr - T_HOLD) / T_SLIDE));
      const exposed = cssW * 0.36 * slideK;
      const paused = (() => { try { return isPaused(); } catch (e) { return true; } })();
      const targetRate = t >= T_PLAY ? FF_DISC_SETTLE_SPIN : spinRate;
      if (t < T_PLAY || !paused) {
        h.spinRate += (targetRate - h.spinRate) * Math.min(1, dt * 3);
        h.spin += h.spinRate * dt;
      }
      disc.style.transform = `translate(${(cssW * 0.5 - discSize / 2 + exposed).toFixed(2)}px, ${(cssH * 0.5 - discSize / 2).toFixed(2)}px) rotate(${h.spin.toFixed(2)}deg)`;

      const armT = clamp01((t - T_ARM) / T_ARM_DUR);
      if (t < T_ARM) {
        arm.style.opacity = '0';
        arm.style.transform = 'rotate(-56deg)';
      } else {
        const a = easeOutCubic(armT);
        const settle = Math.sin(armT * Math.PI) * 0.9 * (1 - armT * 0.4);
        arm.style.opacity = String(Math.min(1, armT * 3.2));
        arm.style.transform = `rotate(${(-56 + 22 * a - settle).toFixed(2)}deg)`;
      }

      /* 4. 所有运动结束后再解除两屏 fixed：先解除 class（此时 inline transform 仍停在终点，画面不跳），
         再清掉 inline transform 让两张屏回到普通文档流 —— 布局位置自始至终没变，不会重排整屏 */
      if (!h.released && t >= T_RELEASE) {
        h.released = true;
        releaseCollectionHandoff();
        if (collView) collView.style.removeProperty('transform');
        if (flowView) flowView.style.removeProperty('transform');
      }
    }

    /* 5a. 运动结束后先让歌词淡入（这里不再重建 DOM，只解除遮挡） */
    if (!h.lyrShown && t >= T_LYR) {
      h.lyrShown = true;
      document.body.classList.remove('ff-disc-hold');
      try { startFlowFocusLyrics(); } catch (e) {}
    }
    /* 5b. 歌词落定后再开始播放（startTrack 的同步 UI 工作不压在动画帧上） */
    if (!h.played && t >= T_PLAY) {
      h.played = true;
      try {
        const al = flowAlbums()[flowFocusIdx] || album;
        const tracks = al?.tracks || [];
        const cur = queue[playIndex];
        const sameAlbum = !!(cur && cur.id && tracks.some(x => x && x.id === cur.id));
        if (sameAlbum) {
          if (isPaused()) { const p = resumePlay(); if (p && p.catch) p.catch(() => {}); }
        } else {
          const first = tracks.findIndex(x => x && x.source !== 'import');
          if (first >= 0) playAlbumTrack(al, first);
        }
      } catch (e) {}
    }

    if (h.busyTimer === 0) {
      h.busyTimer = window.setTimeout(() => {
        if (flowDiscHandoff === h) flowDiscHandoffBusy = false;
      }, Math.max(0, h.duration - t));
    }
  };
  h.raf = requestAnimationFrame(frame);
}

/* Collection3D hands the fallen disc over to the focus view */
window.__collectionDiscDrop = function (payload) {
  if (!payload) return;
  try {
    stopFlowDiscHandoff();
    document.body.classList.remove('c3-focus-open');
    flowDiscHandoffBusy = true;
    const handoff = payload.handoff || null;
    /* The Collection frame stays as the upper screen: it slides up out of view while the flow view
       slides in from below; the 2D disc keeps falling above both and lands on its cover. */
    try { window.collection3d?.handoffFreeze?.(); } catch {}
    document.body.classList.add('c3-handoff-out');
    flowDiscHandoffDown = 0;
    if (currentView !== 'flow') switchView('flow', { keepFlowScope: true });
    const albums = flowAlbums();
    if (!albums.length) {
      flowDiscHandoffBusy = false;
      releaseCollectionHandoff();
      document.body.classList.remove('ff-disc-handoff');
      return;
    }
    let idx = albums.findIndex(a => a.key === payload.albumKey);
    if (idx < 0) idx = albums.findIndex(a => (a.name || '') === payload.albumName && (!payload.artist || a.artist === payload.artist));
    if (idx < 0) idx = Math.max(0, Math.min(flowAlbumIndex, albums.length - 1));
    flowFocusDismiss = '';
    flowAlbumIndex = idx;
    flowPos = idx;
    flowZoom = 1;
    flowZoomTarget = 1;
    flowZoomMotion = null;
    flowFlipKey = null;
    document.body.classList.remove('card-open');
    if (typeof __imm !== 'undefined' && typeof __immEnter === 'function' && !__imm.on) __immEnter(false);
    renderFlow();
    flowFocus = true;
    flowFocusIdx = idx;
    /* 下方那屏一露出来就该是这张专辑的环境色，避免 1.2s 交叉淡变造成背景突变 */
    try {
      const target = flowAlbums()[flowFocusIdx] || albums[idx];
      const cv = target && (target.cover || (target.tracks && target.tracks[0] && target.tracks[0].cover));
      if (cv) setAmbient(cv, true);
    } catch (e) {}
    /* ff-disc-handoff 必须和 flow-focus 同时加上：CSS 会关掉封面的 scale 过渡，
       让 1.12 倍缩放先落定再量几何，不然交接量到的还是 1.0 的封面大小 */
    document.body.classList.add('flow-focus', 'ff-disc-handoff');
    /* 先把歌词排出来再量封面落位：否则封面按占位高度定位，开播瞬间歌词变高会把封面和唱臂整体顶上去 */
    try {
      const lyrStyle = flowFocusLyricStyle();
      document.body.classList.toggle('flow-focus-liquid', lyrStyle === 'liquid');
      document.body.classList.toggle('flow-focus-depth', lyrStyle === 'depth');
      FFL.leaving = 0; FFL.frontH = 0; FFL.trackKey = ''; FFL.lines = [];
      FFL.pos = { top: -1, bgTop: -1, w: -1, fitKey: '' };
      renderFlowFocusLyrics(true);
    } catch (e) {}
    layoutFlowCovers();
    try { positionFlowFocusLyrics(); } catch (e) {}
    startFlowDiscHandoff(payload, flowAlbums()[flowFocusIdx] || albums[idx], handoff);
  } catch (error) {
    console.error(error);
    flowDiscHandoffBusy = false;
    document.body.classList.remove('ff-disc-handoff', 'ff-disc-hold');
    releaseCollectionHandoff();
  }
};

/* ---------------- 单专辑聚焦：流动歌词（液态单行 / 封面背后景深大字） ---------------- */
const FFL_SWIPE_STEP = 64;
const FFL_BROWSE_RESTORE_MS = 1500;
const FFL = {
  raf: 0, trackKey: '', lines: [], curIdx: -2, viewIdx: -2,
  nowUnits: [], bgUnits: [], subUnits: [], lastPaint: 0, lastPos: 0, lastTime: -1,
  leaving: 0, coverEl: null, pos: { top: -1, bgTop: -1, w: -1 },
  browseTimer: 0, swipe: null, suppressClick: false
};
function flowFocusLyricStyle() {
  return settings.flowFocusLyricStyle === 'depth' ? 'depth' : 'liquid';
}
function flowFocusLyricTrack() { return expandedTrack(); }
function fflEls() {
  return {
    front: $('#ffl-front'), back: $('#ffl-back'),
    row: $('#ffl-front .ffl-row'),
    prev: $('#ffl-front .ffl-prev'), now: $('#ffl-front .ffl-now'), next: $('#ffl-front .ffl-next'),
    sub: $('#ffl-sub'),
    bgPrev: $('#ffl-back .ffl-bg-prev'), bgNow: $('#ffl-back .ffl-bg-now'), bgNext: $('#ffl-back .ffl-bg-next')
  };
}
function applyFlowFocusLyricStyle() {
  const style = flowFocusLyricStyle();
  document.body.classList.toggle('flow-focus-liquid', style === 'liquid');
  document.body.classList.toggle('flow-focus-depth', style === 'depth');
  const row = $('#focus-lyric-style-row');
  if (row) row.querySelectorAll('.theme-chip').forEach(b => b.classList.toggle('active', b.dataset.focuslyric === style));
  const vseg = $('#vn-seg-focuslyric');
  if (vseg) vseg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.focuslyric === style));
  if (flowFocus) {
    FFL.frontH = 0;
    renderFlowFocusLyrics(true);
    layoutFlowCovers();
    positionFlowFocusLyrics();
  }
}
/* ---- Apple Music 式逐词/逐字：词块连续扫光 + 音节轻微弹起，不再硬切透明度 ---- */
/* 聚焦主歌词长音：Apple Music TTML 里一个词/字被真正拖长（约 1 秒以上）时，才给它加呼吸与微颤 */
const FFL_HOLD_MIN = 0.95;   // 秒：长音门槛
const FFL_HOLD_RANGE = 1.5;  // 超过门槛这么多秒后微颤幅度到满
function fflSmooth01(x) {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  return x * x * (3 - 2 * x);
}
function fflLineEnd(line, idx, lines) {
  if (line && line.end > line.t + 0.05 && line.end - line.t < 60) return line.end;
  const next = idx + 1 < lines.length && lines[idx + 1] ? lines[idx + 1].t : 0;
  if (next > line.t + 0.05) return next;
  const d = curDur();
  if (d > line.t + 0.3 && d - line.t <= 14) return d;
  return line.t + 4.2;
}
/* 返回增强 LRC 的逐字起始时间 + 行尾时间；没有逐词数据则返回 null（按均匀分配） */
function fflLineCharTimes(line, idx, lines) {
  if (line._fflTimes !== undefined) return line._fflTimes;
  const raw = Array.from(String(line.text || ''));
  let timing = null;
  if (Array.isArray(line.words) && line.words.length) {
    const lineEnd = fflLineEnd(line, idx, lines);
    let sumDur = 0, sumChars = 0;
    for (let wi = 0; wi < line.words.length; wi++) {
      const w = line.words[wi];
      const ws = Array.from(String(w.text || ''));
      if (!ws.length) continue;
      const nextT = line.words[wi + 1] ? line.words[wi + 1].t : 0;
      if (w.end > w.t + 0.01) { sumDur += Math.min(w.end - w.t, 8); sumChars += ws.length; }
      else if (nextT > w.t + 0.01) { sumDur += Math.min(nextT - w.t, 5); sumChars += ws.length; }
    }
    const estChar = Math.max(0.16, Math.min(0.6, sumChars ? sumDur / sumChars : 0.32));
    const stream = [];
    let lastEnd = lineEnd;
    for (let wi = 0; wi < line.words.length; wi++) {
      const w = line.words[wi];
      const ws = Array.from(String(w.text || ''));
      if (!ws.length) continue;
      const nextT = line.words[wi + 1] ? line.words[wi + 1].t : 0;
      let wEnd;
      if (w.end > w.t + 0.01) wEnd = w.end;
      else if (nextT > w.t + 0.01) wEnd = nextT;
      else wEnd = Math.min(lineEnd, w.t + Math.max(0.24, ws.length * estChar * 1.55));
      if (wEnd < w.t + 0.08) wEnd = w.t + 0.08;
      lastEnd = wEnd;
      const span = wEnd - w.t;
      for (let j = 0; j < ws.length; j++) {
        stream.push({
          c: ws[j], t: w.t + span * (j / ws.length),
          wt: w.t, we: wEnd, wid: wi, widx: j, wlen: ws.length
        });
      }
    }
    if (stream.length) {
      const starts = [];
      const wordAt = [];
      let si = 0;
      for (let i = 0; i < raw.length; i++) {
        let guard = 0;
        while (si < stream.length && stream[si].c !== raw[i] && guard++ < 64) si++;
        if (si < stream.length) {
          const st = stream[si];
          starts.push(st.t);
          wordAt.push({ t: st.wt, end: st.we, id: st.wid, idx: st.widx, len: st.wlen });
          si++;
        } else {
          starts.push(starts.length ? starts[starts.length - 1] + 0.08 : line.t);
          wordAt.push(null);
        }
      }
      if (starts.length === raw.length) timing = { starts, end: lastEnd, wordAt };
    }
  }
  line._fflTimes = timing;
  return timing;
}
function fflBuildUnits(line, idx, lines) {
  if (line._fflUnits) return line._fflUnits;
  const raw = Array.from(String(line.text || ''));
  const n = raw.length;
  const units = [];
  let i = 0;
  const isSpace = c => /\s/.test(c);
  const isWord = c => /[A-Za-z0-9\u00C0-\u024F'’\-]/.test(c);
  const isPunct = c => /[，。！？、,.!?;：:…~—\-”’"')）】》]/.test(c);
  while (i < n) {
    const c = raw[i];
    if (isSpace(c)) {
      let j = i + 1; while (j < n && isSpace(raw[j])) j++;
      units.push({ text: raw.slice(i, j).join(''), start: i, end: j, space: true });
      i = j;
    } else if (isWord(c)) {
      let j = i + 1; while (j < n && isWord(raw[j])) j++;
      units.push({ text: raw.slice(i, j).join(''), start: i, end: j, space: false });
      i = j;
    } else {
      const prev = units.length ? units[units.length - 1] : null;
      if (isPunct(c) && prev && !prev.space && !prev.punct) {
        prev.text += c; prev.end = i + 1; prev.punct = true;
      } else {
        units.push({ text: c, start: i, end: i + 1, space: false });
      }
      i++;
    }
  }
  const t0 = line.t;
  const lineEnd = fflLineEnd(line, idx, lines);
  const total = Math.max(0.28, lineEnd - t0);
  const timing = fflLineCharTimes(line, idx, lines);
  const timed = [];
  for (const u of units) {
    if (u.space) { u.t0 = t0; u.t1 = t0; continue; }
    if (timing && timing.starts[u.start] != null) u.t0 = Math.max(t0, timing.starts[u.start]);
    else u.t0 = t0 + total * (u.start / Math.max(1, n));
    timed.push(u);
  }
  for (let k = 0; k < timed.length; k++) {
    const u = timed[k];
    let te;
    if (timing && u.end < raw.length && timing.starts[u.end] != null) te = timing.starts[u.end];
    else if (k + 1 < timed.length) te = timed[k + 1].t0;
    else if (timing) te = timing.end;
    else te = t0 + total * (u.end / Math.max(1, n));
    if (!(te > u.t0 + 0.03)) te = u.t0 + 0.08;
    u.t1 = Math.min(Math.max(te, u.t0 + 0.08), timing ? Math.max(timing.end, u.t0 + 0.08) + 0.05 : lineEnd + 0.6);
    /* 只有完整对应 Apple TTML 单个词/字区间的单元才携带真实长音时长；
       中文多字词、英文多词短语在逐字拆分后不整段触发，避免把普通快唱误判成长音 */
    if (line.wordTimed && timing && timing.wordAt) {
      const a = timing.wordAt[u.start], b = timing.wordAt[u.end - 1];
      if (a && b && a.id === b.id && a.idx === 0 && b.idx === b.len - 1) {
        const dur = a.end - a.t;
        if (dur >= FFL_HOLD_MIN) {
          u.hold = { t0: a.t, t1: a.end, amp: Math.min(1, (dur - FFL_HOLD_MIN) / FFL_HOLD_RANGE) };
        }
      }
    }
  }
  line._fflUnits = units;
  return units;
}
function fflSetUnits(el, line, idx, lines) {
  if (!el) return [];
  const units = fflBuildUnits(line, idx, lines);
  el.textContent = '';
  const spans = [];
  const frag = document.createDocumentFragment();
  for (const u of units) {
    if (u.space) { frag.appendChild(document.createTextNode(u.text)); continue; }
    const s = document.createElement('span');
    s.className = 'ffl-ch';
    s.textContent = u.text;
    s.dataset.ch = u.text;
    s._t0 = u.t0; s._t1 = u.t1; s._cp = 0; s._done = false; s._sing = false; s._holding = false;
    if (u.hold) s._hold = u.hold;
    spans.push(s);
    frag.appendChild(s);
  }
  el.appendChild(frag);
  return spans;
}
function fflBgLineFor(line, idx, lines) {
  if (!line || !line.bg || !line.bg.text) return null;
  if (line._fflBgLine) return line._fflBgLine;
  const bg = line.bg;
  const bgWords = Array.isArray(bg.words) && bg.words.length ? bg.words : null;
  const t = Number.isFinite(bg.t) ? bg.t : line.t;
  const end = Number.isFinite(bg.end) && bg.end > t + 0.04 ? bg.end : fflLineEnd(line, idx, lines);
  line._fflBgLine = { t, end, text: bg.text, words: bgWords };
  return line._fflBgLine;
}
function fflSetSubUnits(sub, line, idx, lines) {
  if (!sub) return [];
  const bgLine = fflBgLineFor(line, idx, lines);
  if (!bgLine) {
    if (sub._lineRef) { sub.textContent = ''; sub._lineRef = null; sub._spans = null; }
    sub.dataset.time = '';
    return [];
  }
  if (sub._lineRef === bgLine) return sub._spans || [];
  const spans = fflSetUnits(sub, bgLine, idx, lines);
  sub._lineRef = bgLine; sub._spans = spans;
  sub.dataset.time = bgLine.t >= 0 ? String(bgLine.t) : '';
  return spans;
}
function fflCancelBrowseTimer() {
  if (FFL.browseTimer) { clearTimeout(FFL.browseTimer); FFL.browseTimer = 0; }
}
function fflUpdateBrowsingState() {
  const front = $('#ffl-front');
  if (!front) return;
  const browsing = flowFocus && flowFocusLyricStyle() === 'liquid'
    && FFL.viewIdx >= 0 && FFL.curIdx >= 0 && FFL.viewIdx !== FFL.curIdx;
  front.classList.toggle('ffl-browsing', browsing);
}
function fflResetBrowseState() {
  fflCancelBrowseTimer();
  FFL.viewIdx = -2;
  FFL.swipe = null;
  const front = $('#ffl-front');
  if (front) front.classList.remove('ffl-browsing', 'ffl-swiping');
  if (front) { front.style.transition = 'none'; front.style.transform = ''; front.style.transition = ''; }
}
function fflAnimateLiquidLine(els, mode, dir) {
  if (!els || !els.now) return;
  const ease = 'cubic-bezier(.18,.82,.25,1)';
  if (mode === 'lift') {
    fflReplay(els.now, [
      { opacity: 0, transform: 'translate3d(0, 12px, 0) scale(.972)', filter: 'blur(4px)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)', filter: 'blur(0px)' }
    ], { duration: 620, easing: ease });
    fflReplay(els.prev, [
      { opacity: 0, transform: 'translate3d(16px, 0, 0)' },
      { opacity: 0.26, transform: 'translate3d(0, 0, 0)' }
    ], { duration: 520, easing: ease });
    fflReplay(els.next, [
      { opacity: 0, transform: 'translate3d(18px, 0, 0)' },
      { opacity: 0.26, transform: 'translate3d(0, 0, 0)' }
    ], { duration: 540, easing: ease });
    if (FFL.subUnits.length) fflReplay(els.sub, [
      { opacity: 0, transform: 'translate3d(0, 5px, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' }
    ], { duration: 460, easing: ease });
    return;
  }
  /* 滑动浏览 / 回到正在播放：新相邻句按滑动方向横向进入 */
  const sign = dir < 0 ? -1 : 1;
  const off = mode === 'restore' ? 24 : 28;
  const dx = off * sign;
  const dur = mode === 'restore' ? 440 : 250;
  fflReplay(els.now, [
    { opacity: 0.16, transform: `translate3d(${dx}px, 0, 0) scale(.985)`, filter: 'blur(2.5px)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)', filter: 'blur(0px)' }
  ], { duration: dur, easing: ease });
  fflReplay(els.prev, [
    { opacity: 0, transform: `translate3d(${dx * 0.5}px, 0, 0)` },
    { opacity: 0.26, transform: 'translate3d(0, 0, 0)' }
  ], { duration: Math.max(180, dur - 20), easing: ease });
  fflReplay(els.next, [
    { opacity: 0, transform: `translate3d(${dx * 0.5}px, 0, 0)` },
    { opacity: 0.26, transform: 'translate3d(0, 0, 0)' }
  ], { duration: Math.max(180, dur - 20), easing: ease });
  if (FFL.subUnits.length) fflReplay(els.sub, [
    { opacity: 0, transform: `translate3d(${dx * 0.45}px, 0, 0)` },
    { opacity: 1, transform: 'translate3d(0, 0, 0)' }
  ], { duration: Math.max(180, dur - 20), easing: ease });
}
/* 液态单行：把任意一句放到中间位置（浏览滑动与自动跟唱共用），不改变播放进度 */
function fflShowLiquidLine(idx, opts = {}) {
  const lines = FFL.lines, els = fflEls();
  if (!els.now || !lines || !lines[idx]) return false;
  FFL.viewIdx = idx;
  const line = lines[idx];
  const prev = idx > 0 ? lines[idx - 1].text : '';
  const next = idx + 1 < lines.length ? lines[idx + 1].text : '';
  FFL.nowUnits = fflSetUnits(els.now, line, idx, lines);
  els.now.dataset.time = line.t >= 0 ? String(line.t) : '';
  FFL.subUnits = fflSetSubUnits(els.sub, line, idx, lines);
  FFL.bgUnits = [];
  els.prev.textContent = prev;
  els.next.textContent = next;
  els.prev.dataset.time = idx > 0 && lines[idx - 1].t >= 0 ? String(lines[idx - 1].t) : '';
  els.next.dataset.time = idx + 1 < lines.length && lines[idx + 1].t >= 0 ? String(lines[idx + 1].t) : '';
  if (opts.animate) fflAnimateLiquidLine(els, opts.mode || 'lift', opts.dir || 0);
  if (Number.isFinite(opts.paintTime)) {
    fflPaintUnits(FFL.nowUnits, opts.paintTime, true);
    fflPaintUnits(FFL.subUnits, opts.paintTime);
  }
  fflUpdateBrowsingState();
  return true;
}
/* 停下 1.5s 后把显示位置还给正在播放的那句 */
function fflScheduleBrowseRestore(ms) {
  fflCancelBrowseTimer();
  if (!flowFocus || flowFocusLyricStyle() !== 'liquid') return;
  if (FFL.viewIdx === FFL.curIdx) return;
  FFL.browseTimer = setTimeout(() => {
    FFL.browseTimer = 0;
    if (!flowFocus || currentView !== 'flow' || expanded || flowFocusLyricStyle() !== 'liquid') return;
    if (FFL.swipe) { fflScheduleBrowseRestore(320); return; }
    const lines = FFL.lines;
    if (!lines || !lines.length) return;
    if (FFL.viewIdx === FFL.curIdx) { fflUpdateBrowsingState(); return; }
    if (FFL.curIdx < 0 || FFL.curIdx >= lines.length) { fflUpdateBrowsingState(); return; }
    const dir = FFL.curIdx > FFL.viewIdx ? 1 : -1;
    const time = Math.max(0, curTime() + (Number(settings.lyricOffset) || 0));
    fflShowLiquidLine(FFL.curIdx, { animate: true, mode: 'restore', dir, paintTime: time });
  }, ms || FFL_BROWSE_RESTORE_MS);
}
function fflStepBrowse(dir) {
  const lines = FFL.lines;
  if (!lines || !lines.length) return false;
  const next = Math.max(0, Math.min(lines.length - 1, FFL.viewIdx + dir));
  if (next === FFL.viewIdx) return false;
  fflCancelBrowseTimer();
  const time = Math.max(0, curTime() + (Number(settings.lyricOffset) || 0));
  fflShowLiquidLine(next, { animate: true, mode: 'swipe', dir, paintTime: time });
  return true;
}
function fflSetRowPull(px) {
  const front = fflEls().front;
  if (front) front.style.transform = Math.abs(px) > 0.05 ? `translate3d(${px.toFixed(1)}px, 0, 0)` : '';
}
function fflReleaseRowPull() {
  const front = fflEls().front;
  if (!front) return;
  front.style.transition = '';
  void front.offsetWidth;
  front.style.transform = '';
}
function fflBgInner(el) {
  if (!el) return null;
  let w = el.querySelector('.ffl-bg-inner');
  if (!w) {
    w = document.createElement('span');
    w.className = 'ffl-bg-inner';
    el.appendChild(w);
  }
  return w;
}
function fflTrackKey(t, style) {
  if (!t) return 'none|' + style;
  return String(t.id || t.title || '') + '|' + String((t.lrc || '').length)
    + '|' + (t._wordRev || 0)
    + '|' + (t._lyricsFetching ? 1 : 0) + '|' + (t._lyricsFailed ? 1 : 0) + '|' + style;
}
function fflReplay(el, frames, opts) {
  if (!el || typeof el.animate !== 'function') return;
  try {
    el.getAnimations().forEach(a => a.cancel());
    el.animate(frames, opts);
  } catch (e) {}
}
function fflSetEmpty(text) {
  const els = fflEls();
  if (!els.now) return;
  fflResetBrowseState();
  FFL.lines = []; FFL.curIdx = -2; FFL.nowUnits = []; FFL.bgUnits = []; FFL.subUnits = []; FFL.lastTime = -1;
  els.prev.textContent = ''; els.next.textContent = '';
  els.prev.dataset.time = ''; els.next.dataset.time = '';
  if (els.sub) { els.sub.textContent = ''; els.sub._lineRef = null; els.sub._spans = null; els.sub.dataset.time = ''; }
  els.now.classList.add('ffl-empty');
  els.now.textContent = text;
  [els.prev, els.next, els.now, els.bgPrev, els.bgNow, els.bgNext].forEach(el => {
    if (el && el.getAnimations) el.getAnimations().forEach(a => a.cancel());
  });
  const bp = fflBgInner(els.bgPrev), bn = fflBgInner(els.bgNow), bx = fflBgInner(els.bgNext);
  if (bp) bp.textContent = '';
  if (bx) bx.textContent = '';
  if (bn) bn.textContent = text;
  els.bgNow.classList.add('ffl-empty');
  els.bgNow.style.removeProperty('--ffl-bg-size');
}
function fflLinesWithTiming(lines, track) {
  if (!lines || !lines.length) return lines;
  const timed = lines.filter(l => l && l.t >= 0);
  if (timed.length) return timed.length === lines.length ? lines : timed;
  /* 纯文本歌词没有时间轴：按曲目时长与每句字数估算分配，避免停留在第一句 */
  const dur = Number(track && track.duration) || 0;
  const start = dur > 45 ? Math.min(4, dur * 0.03) : 0.5;
  const end = dur > 45 ? dur - Math.min(12, dur * 0.07) : 175;
  const span = Math.max(1, end - start);
  const weights = lines.map(l => Math.max(2, Array.from(String(l.text || '')).length));
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  return lines.map((l, i) => {
    const t = start + span * (acc / total);
    acc += weights[i];
    return Object.assign({}, l, { t: Math.round(t * 100) / 100 });
  });
}
/* 拉取 Apple Music 逐字 TTML（主进程走 wrapper-lite /lyrics，本地缓存，失败时用 AMLL 同格式 TTML 兜底） */
function ensureWordLyrics(t) {
  if (!t || t._wordLines || t._wordLoading) return;
  if (!window.api || !window.api.fetchSyllableLyrics) return;
  if (t._wordFailedAt && Date.now() - t._wordFailedAt < 120000) return;
  t._wordLoading = true;
  const payload = {
    id: t.id || '', path: t.path || '', title: t.title || '',
    artist: t.artist || '', album: t.album || '', duration: t.duration || 0
  };
  Promise.resolve(window.api.fetchSyllableLyrics(payload)).then(res => {
    const ttml = res && typeof res.ttml === 'string' ? res.ttml : '';
    if (!ttml) { t._wordFailed = true; t._wordFailedAt = Date.now(); return; }
    let lines = [];
    try { lines = typeof parseTtmlLyrics === 'function' ? parseTtmlLyrics(ttml) : []; } catch (e) { lines = []; }
    if (!lines || !lines.length) { t._wordFailed = true; t._wordFailedAt = Date.now(); return; }
    t._wordLines = lines;
    t._wordSource = res.source || 'apple';
    t._wordRev = (t._wordRev || 0) + 1;
    if (flowFocus && flowFocusLyricTrack() === t) renderFlowFocusLyrics(true);
  }).catch(() => {
    t._wordFailed = true; t._wordFailedAt = Date.now();
  }).finally(() => {
    t._wordLoading = false;
  });
}
function renderFlowFocusLyrics(force) {
  if (!flowFocus) return;
  const els = fflEls();
  if (!els.front || !els.back) return;
  const style = flowFocusLyricStyle();
  const t = flowFocusLyricTrack();
  const key = fflTrackKey(t, style);
  if (!force && key === FFL.trackKey) return;
  FFL.trackKey = key;
  fflResetBrowseState();
  FFL.curIdx = -2; FFL.lastTime = -1;
  if (!t) { fflSetEmpty('暂无歌词'); return; }
  ensureLyrics(t, { silent: true });
  ensureWordLyrics(t);
  const wordLines = Array.isArray(t._wordLines) && t._wordLines.length ? t._wordLines : null;
  const lines = wordLines || fflLinesWithTiming(t.lrc ? parseLrc(t.lrc) : [], t);
  if (!lines.length) {
    fflSetEmpty(t._lyricsFetching && !t.lrc ? '正在匹配歌词…' : '暂无歌词');
    return;
  }
  FFL.lines = lines;
  els.now.classList.remove('ffl-empty');
  els.bgNow.classList.remove('ffl-empty');
  syncFlowFocusLyrics(0, true);
  positionFlowFocusLyrics();
}
function fflPaintUnits(spans, time, sustain) {
  if (!spans || !spans.length) return;
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    const t0 = s._t0, t1 = s._t1;
    let done = false, sing = false, cp = 0;
    if (time >= t1) {
      done = true;
    } else if (time >= t0) {
      sing = true;
      cp = (time - t0) / Math.max(0.04, t1 - t0);
      if (cp < 0) cp = 0; else if (cp > 1) cp = 1;
    }
    if (s._done !== done) { s.classList.toggle('sung', done); s._done = done; }
    if (s._sing !== sing) { s.classList.toggle('sing', sing); s._sing = sing; }
    if (sing) {
      if (Math.abs(cp - s._cp) >= 0.006 || cp >= 0.999) {
        s.style.setProperty('--c0', (Math.max(0, cp - 0.10) * 100).toFixed(1) + '%');
        s.style.setProperty('--c1', (Math.min(1, cp + 0.02) * 100).toFixed(1) + '%');
        s.style.setProperty('--cp', cp.toFixed(3));
        s._cp = cp;
      }
    } else if (s._cp !== 0) {
      s.style.removeProperty('--cp');
      s._cp = 0;
    }
    /* 长音微颤：只在 Apple 逐词时间给出的真实长音区间内运行，起落都柔和收进现状的轻抬里 */
    if (sustain && s._hold) {
      const h = s._hold;
      let hold = 0;
      if (sing && time >= h.t0 && time < h.t1) {
        const el = time - h.t0, rem = h.t1 - time;
        hold = fflSmooth01(el / 0.16) * fflSmooth01(rem / 0.22) * h.amp;
      }
      if (hold > 0.004) {
        /* 不做高频抖动：长音只是被轻轻托住，整段高音里缓慢浮起一点再柔和落回 */
        const prog = Math.min(1, Math.max(0, (time - h.t0) / Math.max(0.05, h.t1 - h.t0)));
        const arc = Math.sin(Math.PI * prog) * h.amp;
        const lift = 0.005 * hold + 0.004 * arc;
        const swell = 0.004 * hold + 0.004 * arc;
        const glow = 0.5 * hold + 0.5 * arc;
        s.style.setProperty('--ffl-dy', (-lift).toFixed(4) + 'em');
        s.style.setProperty('--ffl-ds', swell.toFixed(4));
        s.style.setProperty('--ffl-hg', glow.toFixed(3));
        if (!s._holding) { s.classList.add('ffl-hold'); s._holding = true; }
      } else if (s._holding) {
        s.classList.remove('ffl-hold');
        s._holding = false;
      }
    }
  }
}
function syncFlowFocusLyrics(now, force) {
  if (!flowFocus) return;
  const lines = FFL.lines;
  if (!lines || !lines.length) return;
  const time = Math.max(0, curTime() + (Number(settings.lyricOffset) || 0));
  let idx = lineAt(lines, time);
  if (idx < 0) idx = 0;
  const style = flowFocusLyricStyle();
  const els = fflEls();
  if (!els.now) return;
  if (style === 'liquid') {
    if (force) {
      FFL.curIdx = idx; FFL.lastTime = time;
      fflCancelBrowseTimer();
      fflShowLiquidLine(idx, { paintTime: time });
      return;
    }
    const prevActive = FFL.curIdx;
    if (idx !== prevActive) {
      const wasFollowing = FFL.viewIdx === prevActive || FFL.viewIdx < 0;
      FFL.curIdx = idx; FFL.lastTime = time;
      if (wasFollowing) {
        /* 正常跟唱：新行轻托起进入 */
        fflShowLiquidLine(idx, { animate: true, mode: 'lift', paintTime: time });
      } else if (FFL.viewIdx === idx) {
        /* 播放刚好走到用户正在浏览的这句：直接恢复实时扫光 */
        fflCancelBrowseTimer();
        fflUpdateBrowsingState();
        fflPaintUnits(FFL.nowUnits, time, true);
        fflPaintUnits(FFL.subUnits, time);
      } else {
        /* 用户正在滑动浏览别的句子：不抢回显示，只更新播放位置 */
        fflUpdateBrowsingState();
      }
      return;
    }
    if (FFL.viewIdx !== FFL.curIdx) return;
    if (Math.abs(time - FFL.lastTime) < 0.0005) return;
    FFL.lastTime = time;
    fflPaintUnits(FFL.nowUnits, time, true);
    fflPaintUnits(FFL.bgUnits, time);
    fflPaintUnits(FFL.subUnits, time);
    return;
  }
  /* 景深大字模式保持原逻辑：只跟随当前播放句 */
  if (!force && idx === FFL.curIdx) {
    if (Math.abs(time - FFL.lastTime) < 0.0005) return;
    FFL.lastTime = time;
    fflPaintUnits(FFL.bgUnits, time);
    return;
  }
  const changed = !force && idx !== FFL.curIdx;
  FFL.curIdx = idx; FFL.viewIdx = idx; FFL.lastTime = time;
  fflCancelBrowseTimer();
  fflUpdateBrowsingState();
  FFL.bgUnits = fflSetUnits(fflBgInner(els.bgNow), lines[idx], idx, lines);
  FFL.nowUnits = []; FFL.subUnits = [];
  if (els.sub) { els.sub.textContent = ''; els.sub._lineRef = null; els.sub._spans = null; els.sub.dataset.time = ''; }
  fitFlowFocusBgLine();
  if (changed) {
    const ease = 'cubic-bezier(.18,.82,.25,1)';
    fflReplay(els.bgNow, [
      { opacity: 0.08, filter: 'blur(5px)' },
      { opacity: 0.36, filter: 'blur(1.5px)' }
    ], { duration: 620, easing: ease });
    fflReplay(els.bgNext, [{ opacity: 0 }, { opacity: 0.15 }], { duration: 520, easing: ease });
    fflReplay(els.bgPrev, [{ opacity: 0 }, { opacity: 0.10 }], { duration: 520, easing: ease });
  }
  fflPaintUnits(FFL.bgUnits, time);
}
function fitFlowFocusBgLine() {
  const el = $('#ffl-back .ffl-bg-now');
  if (!el) return;
  if (el.classList.contains('ffl-empty')) { el.style.removeProperty('--ffl-bg-size'); return; }
  const view = $('#view-flow'), stage = $('#flow-stage');
  if (!view) return;
  const base = Math.max(40, Math.min(86, view.clientWidth * 0.05));
  const localW = stage && stage.clientWidth > 0 ? stage.clientWidth : view.clientWidth;
  const maxW = Math.max(180, localW * 0.94);
  el.style.setProperty('--ffl-bg-size', base.toFixed(1) + 'px');
  const inner = el.querySelector('.ffl-bg-inner');
  const w = inner ? inner.offsetWidth : 0;
  let size = base;
  if (w > maxW) size = base * maxW / w;
  /* 同时限制高度，避免窗口较矮时大字向上裁切/贴住封面 */
  const bgTop = parseFloat(getComputedStyle(view).getPropertyValue('--ffl-cover-top')) || 0;
  if (bgTop > 0) {
    const maxH = Math.max(36, bgTop - 14 - 10);
    const lineH = size * 1.12;
    if (lineH > maxH) size = maxH / 1.12;
  }
  size = Math.max(14, Math.min(base, size));
  el.style.setProperty('--ffl-bg-size', size.toFixed(1) + 'px');
}
function positionFlowFocusLyrics() {
  if (!flowFocus && !FFL.leaving) return;
  if (currentView !== 'flow' || expanded) return;
  const view = $('#view-flow'), stage = $('#flow-stage');
  const cover = flowFocus
    ? document.querySelector('#flow-track .flow-cover.center')
    : (FFL.coverEl && FFL.coverEl.isConnected ? FFL.coverEl : null);
  if (!view || !cover) return;
  const vr = view.getBoundingClientRect(), cr = cover.getBoundingClientRect();
  if (!(vr.width > 0 && vr.height > 0 && cr.width > 0)) return;
  const pad = Math.max(15, Math.min(32, cr.width * 0.052));
  const minTop = Math.max(vr.height * 0.5, cr.bottom - vr.top + pad);
  let top = minTop;
  /* 液态聚焦：歌词夹在封面与底部字幕之间；字幕、换行后的歌词高度变化都不能互相压住 */
  if (flowFocus && flowFocusLyricStyle() === 'liquid') {
    const front = $('#ffl-front'), cap = $('#vn-cap');
    const fr = front ? front.getBoundingClientRect() : null;
    const capR = cap ? cap.getBoundingClientRect() : null;
    if (fr && capR && fr.height > 0) {
      const frontH = Math.round(fr.height * 2) / 2;
      if (FFL.frontH !== frontH) {
        FFL.frontH = frontH;
        if (updateFlowFit()) layoutFlowCovers();
      }
      const lyricGap = Math.max(10, Math.min(20, vr.height * 0.018));
      const safeMax = capR.top - vr.top - lyricGap - fr.height;
      const coverMin = cr.bottom - vr.top + Math.max(8, pad * 0.55);
      if (safeMax >= coverMin) top = Math.max(coverMin, Math.min(safeMax, cr.bottom - vr.top + pad));
      else top = safeMax;
    }
  } else {
    const maxTop = vr.height - Math.max(124, vr.height * 0.155);
    top = Math.max(vr.height * 0.5, Math.min(maxTop, top));
  }
  /* 景深大字挂在 #flow-stage 内，沉浸态 stage 有 scale(1.075)：
     把封面位置换算回 stage 的本地坐标，逐帧跟着舞台缩放走，避免文字相对封面漂移/回弹 */
  let bgTop = cr.top - vr.top;
  if (stage && stage.clientHeight > 0) {
    const sr = stage.getBoundingClientRect();
    const scale = sr.height > 0 ? sr.height / stage.clientHeight : 1;
    if (scale > 0) bgTop = (cr.top - sr.top) / scale;
  }
  const p = FFL.pos;
  if (p.top < 0 || Math.abs(p.top - top) >= 0.2) {
    view.style.setProperty('--ffl-top', top.toFixed(1) + 'px');
    p.top = top;
  }
  if (p.bgTop < 0 || Math.abs(p.bgTop - bgTop) >= 0.2) {
    view.style.setProperty('--ffl-cover-top', bgTop.toFixed(1) + 'px');
    p.bgTop = bgTop;
  }
  if (p.w < 0 || Math.abs(p.w - cr.width) >= 0.3) {
    view.style.setProperty('--ffl-cover-w', cr.width.toFixed(1) + 'px');
    p.w = cr.width;
  }
  const fitKey = Math.round(vr.width) + '|' + Math.round(bgTop) + '|' + Math.round(view.clientHeight);
  if (p.fitKey !== fitKey) {
    p.fitKey = fitKey;
    if (flowFocusLyricStyle() === 'depth') fitFlowFocusBgLine();
  }
}
function fflTick(now) {
  if (!flowFocus && !FFL.leaving) return;
  if (currentView !== 'flow' || expanded) { stopFlowFocusLyrics(); return; }
  if (flowFocus) {
    const t = flowFocusLyricTrack();
    const key = fflTrackKey(t, flowFocusLyricStyle());
    if (key !== FFL.trackKey) renderFlowFocusLyrics(true);
    if (now - FFL.lastPaint > 16) { FFL.lastPaint = now; syncFlowFocusLyrics(now, false); }
  }
  /* 进出聚焦、进出沉浸时封面连续缩放/位移：每一帧同步歌词位置，不再 200ms 跳一次 */
  positionFlowFocusLyrics();
  if (FFL.leaving && now >= FFL.leaving) { stopFlowFocusLyrics(); return; }
  FFL.raf = requestAnimationFrame(fflTick);
}
function ensureFlowFocusLyricsLoop() {
  if (FFL.raf) return;
  FFL.raf = requestAnimationFrame(fflTick);
}
function startFlowFocusLyrics() {
  if (!flowFocus) return;
  const style = flowFocusLyricStyle();
  document.body.classList.toggle('flow-focus-liquid', style === 'liquid');
  document.body.classList.toggle('flow-focus-depth', style === 'depth');
  FFL.leaving = 0;
  FFL.frontH = 0;
  fflResetBrowseState();
  FFL.trackKey = ''; FFL.lastPos = 0; FFL.lastPaint = 0; FFL.lastTime = -1;
  FFL.pos = { top: -1, bgTop: -1, w: -1, fitKey: '' };
  FFL.coverEl = document.querySelector('#flow-track .flow-cover.center');
  renderFlowFocusLyrics(true);
  ensureFlowFocusLyricsLoop();
}
function stopFlowFocusLyrics() {
  if (FFL.raf) cancelAnimationFrame(FFL.raf);
  FFL.raf = 0; FFL.trackKey = ''; FFL.curIdx = -2; FFL.lastTime = -1;
  FFL.frontH = 0;
  fflResetBrowseState();
  FFL.lines = []; FFL.nowUnits = []; FFL.bgUnits = []; FFL.subUnits = []; FFL.leaving = 0; FFL.coverEl = null;
  const sub = $('#ffl-sub'); if (sub) { sub.textContent = ''; sub._lineRef = null; sub._spans = null; }
  FFL.pos = { top: -1, bgTop: -1, w: -1, fitKey: '' };
}
let flowRaf = 0;
let flowLastT = 0;
let flowZoom = 1;              // 1 = cover size, 2 = opened tracklist size
let flowZoomTarget = 1;
let flowZoomMotion = null;     // { from,to,dur,start } — 与 CSS 翻面同步
let flowStageMidY = 0;         // 舞台布局中心 y（未缩放），展开态封面按它对位
let flowCloseTimer = 0;
let flowSettleTimer = 0;
let flowPlayingAlbum = null;   // album currently opened in the flow panel
let flowFlipKey = null;        // 当前翻面中的专辑 key
let flowTrackSel = 0;          // 右侧小窗内键盘选中的曲目

function currentImportContainer() {
  if (!importContainerId) return null;
  return (importStore.containers || []).find(c => c.id === importContainerId) || null;
}

/* 导入容器里的专辑补上 Apple 动态封面 / 编辑介绍（只在内存里挂到专辑对象上） */
function decorateImportContainer(c) {
  if (!c) return c;
  const ap = c.apple || {};
  for (const a of c.albums || []) {
    if (ap.motion) a.motion = ap.motion;
    if (ap.notes && !a.notes) a.notes = ap.notes;
  }
  return c;
}
function motionForTrack(t) {
  if (!t) return null;
  if (t.motion) return t.motion;
  const c = ((importStore && importStore.containers) || []).find(x => x.id === t.containerId);
  if (!c) return null;
  if (c.apple && c.apple.motion) return c.apple.motion;
  const al = (c.albums || []).find(a => normAlbum(a.name) === normAlbum(t.album || '')) || (c.albums || [])[0];
  return (al && al.motion) || null;
}

/* 导入专区里区分「普通导入」和「Apple 元数据空壳」 */
function importScopeTag() {
  if (flowScope !== 'import') return '';
  const c = currentImportContainer();
  if (!c) return '';
  return c.shell ? ' · 空壳（无音源）' : ' · 导入元数据';
}

/* ================= Cover Flow 封面主色：采样 / 缓存 / 色谱排序 ================= */
const FLOW_COLOR_BANDS = [
  { id: 'red',    short: '红', label: '红 · RED',    color: '#ff4d5a' },
  { id: 'orange', short: '橙', label: '橙 · ORANGE', color: '#ff9a3c' },
  { id: 'yellow', short: '黄', label: '黄 · YELLOW', color: '#f2c94c' },
  { id: 'green',  short: '绿', label: '绿 · GREEN',  color: '#4ed873' },
  { id: 'cyan',   short: '青', label: '青 · CYAN',   color: '#3fd9d0' },
  { id: 'blue',   short: '蓝', label: '蓝 · BLUE',   color: '#4c8dff' },
  { id: 'purple', short: '紫', label: '紫 · PURPLE', color: '#9c6bff' },
  { id: 'pink',   short: '粉', label: '粉 · PINK',   color: '#ff67c8' },
  { id: 'black',  short: '黑', label: '黑 · BLACK',  color: '#4b505b' },
  { id: 'gray',   short: '灰', label: '灰 · GRAY',   color: '#9aa1ad' },
  { id: 'white',  short: '白', label: '白 · WHITE',  color: '#f4f4f1' }
];
const FLOW_COLOR_BAND_INDEX = Object.fromEntries(FLOW_COLOR_BANDS.map((b, i) => [b.id, i]));
const FLOW_COLOR_BAND_CENTER = {
  red: 0, orange: 30, yellow: 57.5, green: 115,
  cyan: 177.5, blue: 225, purple: 272.5, pink: 317.5
};
const FLOW_COLOR_BAND_MAP = Object.fromEntries(FLOW_COLOR_BANDS.map(b => [b.id, b]));
const FLOW_COLOR_CACHE_KEY = 'parallel.coverPalette.v4';
let flowColorCache = {};
let flowColorBusy = null;
let flowColorReady = false;
let flowColorVersion = 0;
let flowColorOrderCache = { sig: '', keys: null };
let flowRailSig = '';

function flowRgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0.00001) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}
function flowHsvToHex(h, s, v) {
  const c = v * s;
  const hh = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hh < 1) { r = c; g = x; }
  else if (hh < 2) { r = x; g = c; }
  else if (hh < 3) { g = c; b = x; }
  else if (hh < 4) { g = x; b = c; }
  else if (hh < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = v - c;
  const byte = (n) => Math.max(0, Math.min(255, Math.round((n + m) * 255))).toString(16).padStart(2, '0');
  return '#' + byte(r) + byte(g) + byte(b);
}
function flowBandForHsv(h, s, v) {
  if (s < 0.18 || v < 0.10) return v < 0.22 ? 'black' : v > 0.80 ? 'white' : 'gray';
  if (h < 15 || h >= 345) return 'red';
  if (h < 45) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 160) return 'green';
  if (h < 195) return 'cyan';
  if (h < 255) return 'blue';
  if (h < 290) return 'purple';
  return 'pink';
}
function makeFlowPalette(h, s, v, forceBand) {
  h = ((Number(h) || 0) % 360 + 360) % 360;
  s = Math.max(0, Math.min(1, Number(s) || 0));
  v = Math.max(0, Math.min(1, Number(v) || 0));
  const band = forceBand || flowBandForHsv(h, s, v);
  let accent;
  if (band === 'black') accent = '#737c8c';
  else if (band === 'gray') accent = '#a7aeba';
  else if (band === 'white') accent = '#eef0f4';
  else accent = flowHsvToHex(h, Math.max(0.54, Math.min(0.94, s)), Math.max(0.62, Math.min(0.84, v)));
  return {
    h: Math.round(h * 10) / 10,
    s: Math.round(s * 1000) / 1000,
    v: Math.round(v * 1000) / 1000,
    band,
    hex: flowHsvToHex(h, s, v),
    accent
  };
}
function isFlowPalette(p) {
  return !!(p && typeof p.h === 'number' && typeof p.s === 'number' && typeof p.v === 'number'
    && FLOW_COLOR_BAND_INDEX[p.band] !== undefined);
}
function flowGrayPalette() {
  return { h: 0, s: 0, v: 0.45, band: 'gray', hex: '#737373', accent: '#a7aeba' };
}
function loadFlowColorCache() {
  try {
    const raw = localStorage.getItem(FLOW_COLOR_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    flowColorCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) { flowColorCache = {}; }
}
function saveFlowColorCache() {
  try { localStorage.setItem(FLOW_COLOR_CACHE_KEY, JSON.stringify(flowColorCache)); } catch (_) {}
}
function flowAlbumCover(al) {
  if (!al) return '';
  if (al.cover) return String(al.cover);
  const t = al.tracks && al.tracks[0];
  return t ? String(t.cover || t.artwork || '') : '';
}
function flowPaletteOf(al) {
  if (!al) return null;
  const url = flowAlbumCover(al);
  if (!url) return null;
  const c = flowColorCache[url];
  return isFlowPalette(c) ? c : null;
}
/* 便签配色：Vivid × Dark 七色 + 基础黑白灰；按专辑主色相选色，主色鲜艳/暗沉决定用鲜艳版还是暗沉版 */
const FLOW_NOTE_COLORS = [
  { id: 'red',    label: '红 · RED',    hue: 348.4, vivid: '#FF1744', dark: '#721729' },
  { id: 'orange', label: '橙 · ORANGE', hue: 24.9,  vivid: '#FF6A00', dark: '#713713' },
  { id: 'yellow', label: '黄 · YELLOW', hue: 53.9,  vivid: '#FFE500', dark: '#756817' },
  { id: 'green',  label: '绿 · GREEN',  hue: 91.5,  vivid: '#72F000', dark: '#345B1C' },
  { id: 'cyan',   label: '青 · CYAN',   hue: 175.5, vivid: '#00E5D4', dark: '#155F59' },
  { id: 'blue',   label: '蓝 · BLUE',   hue: 215.0, vivid: '#1677FF', dark: '#193E75' },
  { id: 'purple', label: '紫 · PURPLE', hue: 278.8, vivid: '#B42BFF', dark: '#54216F' }
];
const FLOW_NOTE_GRAYS = [
  { id: 'deep-black', label: '深黑', color: '#111111' },
  { id: 'charcoal',   label: '炭灰', color: '#292929' },
  { id: 'gray',       label: '中灰', color: '#858585' },
  { id: 'silver',     label: '银灰', color: '#C4C4C4' },
  { id: 'white',      label: '纯白', color: '#FFFFFF' }
];
function flowNotePickColorFromPalette(palette) {
  const p = isFlowPalette(palette) ? palette : flowGrayPalette();
  if (p.band === 'black' || p.band === 'gray' || p.band === 'white') {
    const v = Math.max(0, Math.min(1, Number(p.v) || 0));
    let best = FLOW_NOTE_GRAYS[0], bestDist = 99;
    for (const g of FLOW_NOTE_GRAYS) {
      const gv = Math.max(...hexToRgb(g.color)) / 255;
      const d = Math.abs(v - gv);
      if (d < bestDist) { bestDist = d; best = g; }
    }
    return { id: best.id, label: best.label, color: best.color, tone: 'neutral' };
  }
  const hue = ((Number(p.h) || 0) % 360 + 360) % 360;
  let best = FLOW_NOTE_COLORS[0], bestDist = 360;
  for (const c of FLOW_NOTE_COLORS) {
    let d = Math.abs(hue - c.hue);
    if (d > 180) d = 360 - d;
    if (d < bestDist) { bestDist = d; best = c; }
  }
  const vivid = p.s >= 0.45 && p.v >= 0.60;
  return { id: best.id, label: best.label, color: vivid ? best.vivid : best.dark, tone: vivid ? 'vivid' : 'dark' };
}
function flowNotePickColor(al) {
  return flowNotePickColorFromPalette(flowPaletteOf(al));
}
function flowNoteMix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  const k = Math.max(0, Math.min(1, Number(t) || 0));
  const c = A.map((v, i) => Math.round(v + (B[i] - v) * k));
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
}
function flowNoteLum(hex) {
  const [r, g, b] = hexToRgb(hex).map(v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function flowNoteContrast(a, b) {
  const l1 = flowNoteLum(a), l2 = flowNoteLum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function flowNotePaletteOf(al) {
  const picked = flowNotePickColor(al);
  const paper = picked.color;
  const ink = flowNoteContrast(paper, '#111111') >= flowNoteContrast(paper, '#FFFFFF') ? '#111111' : '#FFFFFF';
  return {
    bandId: picked.id,
    bandColor: paper,
    tone: picked.tone,
    paper,
    ink,
    ink2: ink,
    ink3: ink,
    line: flowNoteMix(paper, ink, 0.22),
    soft: flowNoteMix(paper, ink, 0.07),
    strong: flowNoteMix(paper, ink, 0.12),
    sticker: flowNoteMix(paper, '#fffdf6', 0.84)
  };
}

/* 真实封面画布采样：整体低饱和/只有零星彩点的封面（黑白人像、素色照、黑白封面配小色标）归入黑 / 灰 / 白；
   有明显主色调的彩封才取占主导的彩色色相簇 */
function extractFlowPaletteFromImage(img) {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const hueBins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  const neutrals = Array.from({ length: 8 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  const familyBins = {};
  const pixels = [];
  let total = 0, chromaTotal = 0;
  let sumSatAll = 0, sumVAll = 0, hiTotal = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const hsv = flowRgbToHsv(r, g, b);
    sumSatAll += hsv.s;
    sumVAll += hsv.v;
    if (hsv.s >= 0.45) hiTotal++;
    if (hsv.s >= 0.18 && hsv.v >= 0.12) {
      chromaTotal++;
      const bin = hueBins[Math.min(23, Math.floor(hsv.h / 15))];
      bin.w++; bin.r += r; bin.g += g; bin.b += b;
      let fam = FLOW_NOTE_COLORS[0], famDist = 360;
      for (const c of FLOW_NOTE_COLORS) {
        let d = Math.abs(hsv.h - c.hue);
        if (d > 180) d = 360 - d;
        if (d < famDist) { famDist = d; fam = c; }
      }
      const fb = familyBins[fam.id] || (familyBins[fam.id] = { w: 0, r: 0, g: 0, b: 0 });
      fb.w++; fb.r += r; fb.g += g; fb.b += b;
      pixels.push({ r, g, b, h: hsv.h, chroma: true });
    } else {
      const bin = neutrals[Math.min(7, Math.floor(hsv.v * 8))];
      bin.w++; bin.r += r; bin.g += g; bin.b += b;
      pixels.push({ r, g, b, h: hsv.h, chroma: false });
    }
    total++;
  }
  if (!total) return null;
  const chromaShare = chromaTotal / total;
  const avgSat = sumSatAll / total;
  const hiShare = hiTotal / total;
  /* 判断整张封面是否有足够的主色量：避免肤色的暖色偏、噪点或小黑白人像上的小色块被当主色调 */
  const neutralCover = (avgSat < 0.20 && hiShare < 0.12)
    || (chromaShare < 0.26 && hiShare < 0.15)
    || (avgSat < 0.25 && hiShare < 0.10 && chromaShare < 0.50);
  if (!neutralCover) {
    /* 多色封面先按色系簇聚合，主导色系明显领先时采用它，避免相邻色相峰值误判 */
    let familyTop = null, familyTopW = 0, familySecondW = 0;
    for (const fb of Object.values(familyBins)) {
      if (fb.w > familyTopW) { familySecondW = familyTopW; familyTopW = fb.w; familyTop = fb; }
      else if (fb.w > familySecondW) familySecondW = fb.w;
    }
    if (familyTop && chromaShare >= 0.16 && familyTopW / total >= 0.05 && (familyTopW - familySecondW) / total >= 0.04) {
      const hsv = flowRgbToHsv(familyTop.r / familyTopW, familyTop.g / familyTopW, familyTop.b / familyTopW);
      if (hsv.s >= 0.16 && hsv.v >= 0.10) return makeFlowPalette(hsv.h, hsv.s, hsv.v);
    }
    let bestH = 0, bestW = -1;
    hueBins.forEach((bin, i) => {
      const w = bin.w + 0.35 * hueBins[(i + 23) % 24].w + 0.35 * hueBins[(i + 1) % 24].w;
      if (w > bestW) { bestW = w; bestH = i; }
    });
    const chromaPeak = hueBins[bestH].w / total;
    if (chromaShare >= 0.16 && chromaPeak >= 0.05) {
      const centerHue = (bestH + 0.5) * 15;
      let r = 0, g = 0, b = 0, w = 0;
      for (const p of pixels) {
        if (!p.chroma) continue;
        let dh = Math.abs(p.h - centerHue);
        dh = Math.min(dh, 360 - dh);
        if (dh <= 24) { r += p.r; g += p.g; b += p.b; w++; }
      }
      if (w > 0) {
        const hsv = flowRgbToHsv(r / w, g / w, b / w);
        if (hsv.s >= 0.16 && hsv.v >= 0.10) return makeFlowPalette(hsv.h, hsv.s, hsv.v);
      }
    }
  }
  let bestN = 0, bestNW = -1;
  neutrals.forEach((bin, i) => { if (bin.w > bestNW) { bestNW = bin.w; bestN = i; } });
  const nb = neutrals[bestN];
  if (nb && nb.w > 0) {
    const hsv = flowRgbToHsv(nb.r / nb.w, nb.g / nb.w, nb.b / nb.w);
    const band = hsv.v < 0.24 ? 'black' : hsv.v > 0.80 ? 'white' : 'gray';
    return makeFlowPalette(hsv.h, Math.min(hsv.s, 0.12), hsv.v, band);
  }
  const avgV = sumVAll / total;
  const band = avgV < 0.24 ? 'black' : avgV > 0.80 ? 'white' : 'gray';
  return makeFlowPalette(0, 0.03, avgV, band);
}
function extractFlowPalette(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let done = false;
    const finish = (p) => { if (done) return; done = true; resolve(isFlowPalette(p) ? p : flowGrayPalette()); };
    img.onload = () => {
      try { finish(extractFlowPaletteFromImage(img)); } catch (_) { finish(null); }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}
function flowPaletteSortTuple(p) {
  const band = (p && p.band) || 'gray';
  const bi = FLOW_COLOR_BAND_INDEX[band] !== undefined ? FLOW_COLOR_BAND_INDEX[band] : 9;
  if (band === 'black' || band === 'gray' || band === 'white') {
    return [bi, p ? p.v : 0.45, p ? -p.s : 0];
  }
  /* 同色系内先看“颜色有多正/多浓”：色度 = 饱和度 × 明度，越鲜艳越靠前；
     色度接近时再按色相贴近该色带中心的程度排，避免暗红/灰红因为色相偏了一点排到正红前面 */
  const s = p ? Math.max(0, Math.min(1, p.s || 0)) : 0;
  const v = p ? Math.max(0, Math.min(1, p.v || 0)) : 0;
  const h = p ? p.h : 180;
  const center = FLOW_COLOR_BAND_CENTER[band] !== undefined ? FLOW_COLOR_BAND_CENTER[band] : 180;
  let dh = Math.abs(h - center);
  dh = Math.min(dh, 360 - dh);
  const chroma = Math.round(s * v * 100) / 100;
  return [bi, -chroma, dh, -s, -v];
}
function applyFlowColorOrder(base) {
  const sig = base.map(a => String(a.key) + '|' + flowAlbumCover(a)).join('~');
  if (flowColorOrderCache.sig === sig && flowColorOrderCache.keys) {
    const byKey = new Map(base.map(a => [String(a.key), a]));
    const out = [];
    for (const k of flowColorOrderCache.keys) {
      const a = byKey.get(k);
      if (a) { out.push(a); byKey.delete(k); }
    }
    if (!byKey.size && out.length === base.length) return out;
  }
  const sorted = base.slice().sort((a, b) => {
    const ka = flowPaletteSortTuple(flowPaletteOf(a));
    const kb = flowPaletteSortTuple(flowPaletteOf(b));
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
      const d = (ka[i] || 0) - (kb[i] || 0);
      if (Math.abs(d) > 1e-9) return d;
    }
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh');
  });
  flowColorOrderCache = { sig, keys: sorted.map(a => String(a.key)) };
  return sorted;
}
function onFlowColorsUpdated(keepKey) {
  let next = [];
  try { next = flowAlbums(); } catch (_) {}
  if (!next.length) return;
  let idx = keepKey ? next.findIndex(a => String(a.key) === keepKey) : -1;
  if (idx < 0) idx = Math.max(0, Math.min(flowAlbumIndex, next.length - 1));
  flowAlbumIndex = idx;
  flowPos = idx;
  if (currentView === 'flow') renderFlow();
  const fo = $('#flow-overview');
  if (fo && !fo.classList.contains('hidden') && typeof renderFlowOverview === 'function') {
    if (!foOrderDirty && !foDrag && !foPress) {
      try { renderFlowOverview(false); } catch (_) {}
    }
  }
  /* 采样过程中如果曲库又新增了封面，再补一轮 */
  let missingNew = false;
  for (const a of flowAlbumsBase()) {
    const u = flowAlbumCover(a);
    if (u && !isFlowPalette(flowColorCache[u])) { missingNew = true; break; }
  }
  if (missingNew) setTimeout(() => ensureFlowColors(), 30);
}
function ensureFlowColors() {
  if (flowColorBusy) return flowColorBusy;
  let base = [];
  try { base = flowAlbumsBase(); } catch (_) { base = []; }
  const missing = [];
  const seen = new Set();
  for (const al of base) {
    const u = flowAlbumCover(al);
    if (!u || seen.has(u)) continue;
    seen.add(u);
    if (!isFlowPalette(flowColorCache[u])) missing.push(u);
  }
  if (!missing.length) {
    if (!flowColorReady) {
      flowColorReady = true;
      flowColorVersion++;
      flowColorOrderCache.sig = '';
    }
    return Promise.resolve();
  }
  flowColorBusy = (async () => {
    let cursor = 0, doneCount = 0;
    const worker = async () => {
      while (cursor < missing.length) {
        const url = missing[cursor++];
        const p = await extractFlowPalette(url);
        flowColorCache[url] = p;
        doneCount++;
        if (doneCount % 5 === 0) saveFlowColorCache();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    saveFlowColorCache();
    /* 在切换排序前记住当前专辑，保证重排后仍停在原来那张 */
    let keepKey = '';
    try {
      const prev = flowAlbums();
      const cur = prev[flowAlbumIndex];
      if (cur) keepKey = String(cur.key);
    } catch (_) {}
    flowColorReady = true;
    flowColorVersion++;
    flowColorOrderCache.sig = '';
    flowColorBusy = null;
    onFlowColorsUpdated(keepKey);
  })();
  return flowColorBusy;
}
function buildFlowColorRail() {
  const segs = $('#flow-color-segs');
  if (!segs || segs.children.length === FLOW_COLOR_BANDS.length) return;
  segs.innerHTML = '';
  FLOW_COLOR_BANDS.forEach((band) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fcr-seg';
    btn.dataset.band = band.id;
    btn.style.setProperty('--fcr-c', band.color);
    btn.setAttribute('aria-label', band.label + ' 色谱');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      jumpToFlowColorBand(band.id);
    });
    segs.appendChild(btn);
  });
}
function jumpToFlowColorBand(bandId) {
  /* 色段只负责跳转，保留各颜色里已经手动微调过的位置；要全部恢复纯颜色排序请用整理菜单的「按封面颜色」 */
  const albums = flowAlbums();
  if (!albums.length) return;
  const idx = albums.findIndex(a => ((flowPaletteOf(a) && flowPaletteOf(a).band) || 'gray') === bandId);
  if (idx >= 0) { flowAlbumIndex = idx; flowPos = idx; renderFlow(); }
}
function flowColorOrderOn() { return settings.flowColorOrder === true; }
function syncFlowColorOrderControls() {
  const on = flowColorOrderOn();
  const cb = $('#flow-color-order-toggle');
  if (cb) cb.checked = on;
  const sw = $('#vn-sw-colorsort');
  if (sw) {
    sw.classList.toggle('on', on);
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
  }
  const cbtn = document.querySelector('#flow-organize-pop [data-organize="color"]');
  if (cbtn) cbtn.classList.toggle('active', on);
  if (!on) {
    document.body.classList.remove('flow-colors-ready');
    const rail = $('#flow-color-rail');
    if (rail) rail.style.removeProperty('opacity');
  }
}
/* 统一入口：设置里的「按色谱排序」与整理菜单共用；关闭时恢复专辑正常顺序 */
function applyFlowColorOrderSetting(on) {
  on = !!on;
  let keepKey = '';
  try {
    const cur = flowAlbums()[flowAlbumIndex];
    if (cur) keepKey = String(cur.key);
  } catch (_) {}
  settings.flowColorOrder = on;
  delete settings.flowColorManualOrder;
  if (on) {
    flowColorOrderCache.sig = '';
    if (!flowColorReady) ensureFlowColors();
  }
  saveSettingsNow();
  let list = [];
  try { list = flowAlbums(); } catch (_) {}
  let idx = keepKey ? list.findIndex(a => String(a.key) === keepKey) : -1;
  if (idx < 0) idx = Math.max(0, Math.min(flowAlbumIndex, Math.max(0, list.length - 1)));
  flowAlbumIndex = idx;
  flowPos = idx;
  if (currentView === 'flow') renderFlow();
  syncFlowColorOrderControls();
  return list;
}
function syncFlowColorRail(albums, cur) {
  const rail = $('#flow-color-rail');
  if (!rail) return;
  /* 只有开启「按色谱排序」时才显示色谱导航；正常排序下完全收起 */
  const ready = flowColorOrderOn() && albums.length > 0;
  document.body.classList.toggle('flow-colors-ready', ready);
  if (!ready) { rail.style.removeProperty('opacity'); return; }
  buildFlowColorRail();
  const sig = albums.map(a => String(a.key) + '|' + flowAlbumCover(a)).join('~') + (flowColorReady ? '' : '|pending');
  if (sig !== flowRailSig) {
    flowRailSig = sig;
    const segs = [...document.querySelectorAll('#flow-color-segs .fcr-seg')];
    FLOW_COLOR_BANDS.forEach((band, i) => {
      const count = albums.filter(a => ((flowPaletteOf(a) && flowPaletteOf(a).band) || 'gray') === band.id).length;
      const seg = segs[i];
      if (!seg) return;
      seg.style.flexGrow = String(Math.max(0.95, flowColorReady ? count : 1));
      seg.disabled = flowColorReady && count === 0;
    });
  }
  const p = flowPaletteOf(cur);
  const bandId = (p && p.band) || 'gray';
  document.querySelectorAll('#flow-color-segs .fcr-seg').forEach(seg => seg.classList.toggle('active', seg.dataset.band === bandId));
  if (p) rail.style.setProperty('--fcr-accent', p.accent || '#ffffff');
}
loadFlowColorCache();

/* ---------- 专辑顺序：用户拖拽排序，按 key 记住 ---------- */
let albumOrderPreview = null;   // 拖拽中的临时顺序（不落盘）
function albumOrderKeys() {
  return albumOrderPreview || settings.albumOrder || [];
}
function applyAlbumOrder(list) {
  const ord = albumOrderKeys();
  if (!ord.length || !list || !list.length) return list;
  const pos = new Map(ord.map((k, i) => [String(k), i]));
  return list.slice()
    .map((a, i) => ({ a, p: pos.has(String(a.key)) ? pos.get(String(a.key)) : ord.length + i }))
    .sort((x, y) => x.p - y.p)
    .map(x => x.a);
}
function applyFlowManualOrder(list) {
  const arr = albumOrderPreview || settings.flowColorManualOrder;
  if (!Array.isArray(arr) || !arr.length) return list;
  const pos = new Map();
  arr.forEach((k, i) => {
    const ks = String(k);
    if (!pos.has(ks)) pos.set(ks, i);
  });
  const known = [];
  const fresh = [];
  const seen = new Set();
  for (const a of list) {
    const ks = String(a && a.key);
    if (seen.has(ks)) continue;
    seen.add(ks);
    (pos.has(ks) ? known : fresh).push(a);
  }
  known.sort((a, b) => pos.get(String(a.key)) - pos.get(String(b.key)));
  if (!fresh.length) return known;
  /* 色谱排序下手动微调只记录当时已有的专辑；新入库的专辑按纯色谱顺序插到相邻已有专辑旁边 */
  const colorSorted = applyFlowColorOrder(list);
  const colorPos = new Map(colorSorted.map((a, i) => [String(a.key), i]));
  fresh.sort((a, b) => {
    const pa = colorPos.has(String(a.key)) ? colorPos.get(String(a.key)) : 1e9;
    const pb = colorPos.has(String(b.key)) ? colorPos.get(String(b.key)) : 1e9;
    return pa - pb;
  });
  const out = known.slice();
  const placed = new Set(known.map(a => String(a.key)));
  for (const a of fresh) {
    const ks = String(a.key);
    const ci = colorPos.get(ks);
    let inserted = false;
    if (ci !== undefined) {
      for (let i = ci - 1; i >= 0; i--) {
        const nk = String(colorSorted[i].key);
        if (!placed.has(nk)) continue;
        const at = out.findIndex(x => String(x.key) === nk);
        if (at >= 0) { out.splice(at + 1, 0, a); inserted = true; break; }
      }
      if (!inserted) {
        for (let i = ci + 1; i < colorSorted.length; i++) {
          const nk = String(colorSorted[i].key);
          if (!placed.has(nk)) continue;
          const at = out.findIndex(x => String(x.key) === nk);
          if (at >= 0) { out.splice(at, 0, a); inserted = true; break; }
        }
      }
    }
    if (!inserted) out.push(a);
    placed.add(ks);
  }
  return out;
}
function commitAlbumOrder(keys) {
  albumOrderPreview = null;
  const nextKeys = keys.map(String);
  /* 颜色排序状态下：手动拖动只记录相对位置的微调，不退出颜色模式 */
  if (flowColorOrderOn()) {
    const curKeys = flowAlbums().map(a => String(a.key));
    if (curKeys.length === nextKeys.length && curKeys.every((k, i) => k === nextKeys[i])) return;
    settings.flowColorManualOrder = nextKeys;
    saveSettingsNow();
    return;
  }
  settings.flowColorOrder = false;
  settings.albumOrder = keys.slice();
  delete settings.flowColorManualOrder;
  delete settings.wallSlots;
  window.api.setSettings(settings);
  /* 顺序变了，旧的落位快照不再代表用户想要的排列，下一次重排重新铺 */
  wallUserSlots = null;
  wallRuntimeSlots = {};
}

function flowAlbums() {
  const base = flowAlbumsBase();
  /* 默认按专辑正常顺序（含用户自定义顺序）；只有明确开启按色谱排序才重排 */
  if (!flowColorOrderOn()) return withAlbumMotion(applyAlbumOrder(base));
  if (!flowColorReady) {
    ensureFlowColors();
    if (!flowColorReady) return withAlbumMotion(base.slice());
  } else {
    for (const a of base) {
      const u = flowAlbumCover(a);
      if (u && !isFlowPalette(flowColorCache[u])) { ensureFlowColors(); break; }
    }
  }
  return withAlbumMotion(applyFlowManualOrder(applyFlowColorOrder(base)));
}
function withAlbumMotion(list) {
  if (!Array.isArray(list)) return list;
  for (const a of list) {
    if (a && !a.motion) {
      const k = a.key || normAlbum(a.name);
      if (albumMotionCache[k]) a.motion = albumMotionCache[k];
    }
  }
  return list;
}
/* 本地专辑（比如从 Apple Music 面板下载的专辑）按专辑名向主进程要一次动态封面。
   网络查询排成单队列慢速补全，绝不在切专辑时并发轰炸主进程；缓存命中直接返回。 */
const motionLookupQueue = [];
let motionLookupBusy = false;
let flowMotionLookupTimer = 0;
function pumpMotionLookupQueue() {
  if (motionLookupBusy || !motionLookupQueue.length) return;
  if (!window.api || !window.api.amMotionForAlbum) return;
  const job = motionLookupQueue.shift();
  motionLookupBusy = true;
  window.api.amMotionForAlbum({ name: job.al.name, artist: job.al.artist })
    .then((mv) => {
      albumMotionCache[job.k] = mv || null;
      job.resolve(mv || null);
    })
    .catch(() => {
      albumMotionCache[job.k] = null;
      job.resolve(null);
    })
    .finally(() => {
      motionLookupBusy = false;
      pumpMotionLookupQueue();
    });
}
function ensureAlbumMotion(al) {
  if (!al) return Promise.resolve(null);
  if (al.motion) return Promise.resolve(al.motion);
  const k = al.key || normAlbum(al.name);
  if (!k) return Promise.resolve(null);
  if (k in albumMotionCache) return Promise.resolve(albumMotionCache[k]);
  if (!window.api || !window.api.amMotionForAlbum) return Promise.resolve(null);
  if (albumMotionInflight.has(k)) return albumMotionInflight.get(k);
  const req = new Promise((resolve) => {
    motionLookupQueue.push({ al, k, resolve });
    pumpMotionLookupQueue();
  });
  albumMotionInflight.set(k, req);
  req.finally(() => albumMotionInflight.delete(k));
  return req;
}
/* 切专辑时只做防抖调度：停在这张专辑一小会儿才去补动态封面，快速翻动不发起任何网络请求 */
function scheduleFlowMotionLookup(al) {
  clearTimeout(flowMotionLookupTimer);
  if (!al || al.motion) return;
  const key = String(al.key || '');
  flowMotionLookupTimer = setTimeout(() => {
    if (currentView !== 'flow' || expanded) return;
    const list = flowAlbums();
    const cur = list[flowAlbumIndex];
    if (!cur || String(cur.key) !== key || cur.motion) return;
    ensureAlbumMotion(cur).then((mv) => {
      if (!mv || currentView !== 'flow' || expanded) return;
      const latest = flowAlbums()[flowAlbumIndex];
      if (!latest || String(latest.key) !== key) return;
      const node = coverNodes.get(cur.key);
      if (!node) return;
      node.__motionData = mv;
      const face = node.querySelector('.face.front');
      if (face && window.MotionCover) {
        try { window.MotionCover.attach(face, mv); } catch {}
      }
      window.__flowMotionKey = '';
      syncFlowMotion();
    });
  }, 420);
}
function flowAlbumsBase() {
  if (flowScope === 'import') {
    const c = currentImportContainer();
    return c ? (decorateImportContainer(c).albums || []) : [];
  }
  if (flowScope === 'local') return getAlbums();
  if (window.CatalogStore) {
    return window.CatalogStore.buildAlbums({
      library,
      catalog: onlineCatalog,
      customAlbums: settings.customAlbums || [],
      scope: 'all',
      source: 'all'
    });
  }
  return getAlbums();
}

function allAlbums() {
  return withAlbumMotion(applyAlbumOrder(allAlbumsBase()));
}
function allAlbumsBase() {
  if (window.CatalogStore) {
    return window.CatalogStore.buildAlbums({
      library,
      catalog: onlineCatalog,
      customAlbums: settings.customAlbums || [],
      scope: 'all',
      source: 'all'
    });
  }
  return getAlbums();
}

function albumReleaseYear(a) {
  if (!a) return '';
  const direct = String(a.releaseYear || a.year || a.releaseDate || '').trim();
  const dm = direct.match(/\d{4}/);
  if (dm) return dm[0];
  const years = (a.tracks || [])
    .map(t => String((t && (t.year || t.releaseDate || t.date)) || '').match(/\d{4}/))
    .filter(Boolean)
    .map(m => m[0]);
  if (!years.length) return '';
  const freq = new Map();
  years.forEach(y => freq.set(y, (freq.get(y) || 0) + 1));
  return [...freq.entries()].sort((x, y) => y[1] - x[1])[0][0];
}

function updateFlowScopeUI() {
  const c = currentImportContainer();
  const on = flowScope === 'import' && !!c;
  $('#flow-scope').classList.toggle('hidden', !on);
  if (on) $('#flow-scope-name').textContent = c.name + ' · ' + (c.trackCount || 0) + ' 首';
}

function fillFlowEmptyState() {
  const h = $('#flow-empty h2'), p = $('#flow-empty p');
  const localBtn = $('#btn-import-empty'), importBtn = $('#btn-flow-import-songs');
  if (flowScope === 'import') {
    h.textContent = '这个歌单还没有专辑';
    p.textContent = '换一个歌单，或重新导入带专辑名的歌单。';
    localBtn.classList.add('hidden');
    importBtn.classList.remove('hidden');
  } else {
    h.textContent = '把音乐放进 parallel';
    p.textContent = '导入你电脑里的音乐文件夹，自动读取封面，生成 Cover Flow。';
    localBtn.classList.remove('hidden');
    importBtn.classList.add('hidden');
  }
}

/* one album -> one artwork; missing art gets a typographic cover */
function paintAlbumArt(el, al, cover) {
  el.innerHTML = '';

  const front = document.createElement('div');
  front.className = 'face front';
  if (cover) {
    const img = document.createElement('img');
    img.src = cover; img.draggable = false; img.decoding = 'async';
    if (img.decode) img.decode().catch(() => {});
    img.onerror = () => { img.remove(); paintAlbumArt(el, al, null); };
    front.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'no-cover album-ph';
    ph.style.background = al.tracks[0] ? coverBg(al.tracks[0]) : 'linear-gradient(145deg,#3a3f47,#14161c)';
    const nm = document.createElement('span');
    nm.className = 'ph-name';
    nm.textContent = al.name;
    const ar = document.createElement('em');
    ar.className = 'ph-artist';
    ar.textContent = al.artist;
    ph.append(nm, ar);
    front.appendChild(ph);
  }

  const back = document.createElement('div');
  back.className = 'face back';
  /* 展开时翻过去的是封面本身：背面保持封面画面，曲目列表在右边独立展开 */
  const backArt = document.createElement('div');
  backArt.className = 'flip-back-art';
  const frontMedia = front.firstElementChild;
  if (frontMedia) backArt.appendChild(frontMedia.cloneNode(true));
  back.append(backArt);

  const inner = document.createElement('div');
  inner.className = 'flip-inner';
  inner.append(front, back);
  el.append(inner);

  /* real mirrored layer: clone the front so art / typographic covers both reflect */
  const mir = document.createElement('div');
  mir.className = 'mirror';
  const mf = front.cloneNode(true);
  mf.querySelectorAll('.motion-cover').forEach(x => x.remove());
  mf.classList.add('mirror-face');
  mir.appendChild(mf);
  el.appendChild(mir);
  /* 动态封面：先挂一个静态 <video>（首帧作 poster），真正播放由封面流焦点 / 悬停触发 */
  if (al && al.motion && window.MotionCover) {
    try { window.MotionCover.attach(front, al.motion); } catch {}
  }
}

function updateFlowCenter() {
  const stage = $('#flow-stage');
  if (!stage) return;
  const rRaw = stage.getBoundingClientRect();
  /* 取碟交接期间 flow 整屏被 --ff-flow-down 下推着入场：舞台中心要按它在原位时量，否则封面锚点会被算到屏幕外 */
  const handoffDown = document.body.classList.contains('c3-handoff-out') ? flowDiscHandoffDown : 0;
  const r = handoffDown ? { left: rRaw.left, top: rRaw.top - handoffDown, width: rRaw.width, height: rRaw.height } : rRaw;
  if (!r.width || !r.height) return;
  /* 沉浸态舞台会被 transform: scale(1.075) 放大，getBoundingClientRect 量到的是放大后的盒子。
     缩放以舞台中心为原点、中心不变，所以按「rect 中心 − 布局尺寸/2」换算回未缩放的布局盒左上角，
     再算窗口中心在舞台坐标系里的位置，否则沉浸时封面会被算偏 (scale-1)*中心 那么多 */
  const sw = stage.clientWidth || r.width;
  const sh = stage.clientHeight || r.height;
  const left0 = r.left + (r.width - sw) / 2;
  const top0 = r.top + (r.height - sh) / 2;
  flowStageMidY = top0 + sh / 2;   /* 舞台布局中心（未缩放，视口坐标）：展开态封面要对齐到它 */
  const root = document.documentElement;
  root.style.setProperty('--flow-cx', (window.innerWidth / 2 - left0).toFixed(1) + 'px');
  root.style.setProperty('--flow-cy', (window.innerHeight / 2 - top0).toFixed(1) + 'px');
  const fx = Number.isFinite(Number(settings.flowX)) ? Number(settings.flowX) : 0;
  const fy = settings.flowY === undefined || settings.flowY === null || !Number.isFinite(Number(settings.flowY))
    ? -40 : Number(settings.flowY);
  root.style.setProperty('--flow-x', fx.toFixed(0) + 'px');
  root.style.setProperty('--flow-y', fy.toFixed(0) + 'px');
}

function flowCoverWidth() {
  /* 用和 CSS 完全一致的基础宽度，不能读已带 transform 的卡片，
     否则翻转/缩放过程中会量到放大后的宽度，造成卡片尺寸回弹 */
  return 260 * uiScale() * (Number(settings.flowScale) || 1) * flowFit;
}

/* 按当前窗口尺寸计算封面流的自适应缩比与纵向补偿。
   纵向空间依次留给：顶部安全区（沉浸态悬浮导航）→ 封面 → 液态歌词（若开启）→ 底部字幕/刻度尺。
   大窗口下 fit=1、shift=0，保持原布局；只有放不下时才上移，仍放不下才等比缩小。 */
function updateFlowFit() {
  if (currentView !== 'flow' || expanded) return false;
  const body = document.body;
  if (body.classList.contains('card-open') || flowFlipKey) return false;
  const view = $('#view-flow'), stage = $('#flow-stage'), cap = $('#vn-cap');
  if (!view || !stage || !cap) return false;
  const vrRaw = view.getBoundingClientRect(), srRaw = stage.getBoundingClientRect();
  /* 取碟交接期间 flow 整屏正被 --ff-flow-down 从下方推入：布局换算必须按它在原位（下移量归零）时的矩形，
     否则会量到偏移后的舞台位置，算出错误的纵向上移并把封面拉飞 */
  const handoffDown = document.body.classList.contains('c3-handoff-out') ? flowDiscHandoffDown : 0;
  const vr = handoffDown ? { top: vrRaw.top - handoffDown, width: vrRaw.width, height: vrRaw.height } : vrRaw;
  const sr = handoffDown ? { top: srRaw.top - handoffDown, width: srRaw.width, height: srRaw.height } : srRaw;
  const sh = stage.clientHeight, sw = stage.clientWidth;
  if (!(sw > 0 && sh > 0 && sr.height > 0 && vr.width > 0)) return false;
  const style = flowFocus ? flowFocusLyricStyle() : '';
  let lyrH = 0;
  if (flowFocus && style === 'liquid') {
    const front = $('#ffl-front');
    try { lyrH = front ? front.getBoundingClientRect().height : 0; } catch (e) {}
    if (!(lyrH > 0)) lyrH = Math.max(30, Math.min(48, vr.width * 0.022));
  }
  const flowScaleRaw = Number(settings.flowScale) || 1;
  const flowYraw = Number(settings.flowY);
  const flowY = Number.isFinite(flowYraw) ? flowYraw : -40;
  /* 拖动封面流时 layoutFlowCovers 每帧都会调用这里：尺寸/状态全不变时直接复用，避免每帧重排 */
  const stateKey = [
    Math.round(window.innerWidth), Math.round(window.innerHeight),
    sw, sh, sr.top.toFixed(1), sr.height.toFixed(1), vr.top.toFixed(1), vr.width.toFixed(1),
    body.classList.contains('immersive') ? 1 : 0,
    body.classList.contains('immersive-peek') ? 1 : 0,
    flowFocus ? 1 : 0, style, flowScaleRaw, flowY, lyrH.toFixed(1)
  ].join('|');
  if (stateKey === flowFitKey) return false;
  flowFitKey = stateKey;
  const s = sr.height / sh;
  const rootCS = getComputedStyle(document.documentElement);
  let cy = parseFloat(rootCS.getPropertyValue('--flow-cy'));
  if (!Number.isFinite(cy)) cy = window.innerHeight / 2 - (sr.top + (sr.height - sh) / 2);
  /* 封面 CSS top 锚点（stage 本地坐标）换算到视口坐标 */
  const anchor = sr.top + s * (cy + flowY);
  const ui = uiScale();
  const baseW = 260 * ui * flowScaleRaw;
  const focusScale = flowFocus ? 1.12 : 1;
  const anchorMinus = anchor - s * 130 * ui;

  const capR = cap.getBoundingClientRect();
  const immersiveFull = body.classList.contains('immersive') && !body.classList.contains('immersive-peek');
  let topSafe = immersiveFull ? 58 : vr.top + 14;
  /* 景深聚焦：封面背后的大字贴在封面顶上方，顶部也要给它留出一行的高度 */
  if (flowFocus && style === 'depth') {
    const bgBase = Math.max(40, Math.min(86, vr.width * 0.05));
    topSafe = Math.max(topSafe, 46 + bgBase * 1.12 * s + 14 * s);
  }
  const gap = Math.max(12, Math.min(22, vr.height * 0.024));
  /* 液态聚焦：歌词在封面下方、字幕上方，为它留出一整块高度 */
  let lyricReserve = 0;
  if (flowFocus && style === 'liquid') {
    /* 歌词距封面下沿的 pad 与 positionFlowFocusLyrics 保持一致（按缩放后的实际封面宽估算） */
    const padEst = Math.max(15, Math.min(32, baseW * focusScale * s * 0.052));
    lyricReserve = lyrH + padEst;
  }
  const bottomLimit = capR.top - gap - lyricReserve;
  const availH = bottomLimit - topSafe;
  const availW = Math.max(180, Math.min(vr.width, window.innerWidth) - (immersiveFull ? 72 : 96));
  const visH1 = s * baseW * focusScale;
  const visW1 = visH1;
  let fit = 1;
  if (availH > 0 && visH1 > 0) fit = Math.min(fit, availH / visH1);
  if (visW1 > 0) fit = Math.min(fit, availW / visW1);
  fit = Math.max(0.25, Math.min(1, fit));

  const half = s * (baseW * fit / 2);
  const topNat = anchorMinus + half * (1 - focusScale);
  const botNat = anchorMinus + half * (1 + focusScale);
  let shift = 0;
  if (topNat < topSafe) shift = topSafe - topNat;
  else if (botNat > bottomLimit) shift = bottomLimit - botNat;
  if (topNat + shift < topSafe) shift = topSafe - topNat;
  if (botNat + shift > bottomLimit && botNat > topNat) {
    shift = bottomLimit - botNat;
    if (topNat + shift < topSafe) shift = topSafe - topNat;
  }
  const nextShift = shift / s;
  const changed = Math.abs(fit - flowFit) > 0.0012 || Math.abs(nextShift - flowFitShift) > 0.35;
  flowFit = fit;
  flowFitShift = nextShift;
  document.documentElement.style.setProperty('--flow-fit', fit.toFixed(3));
  document.documentElement.style.setProperty('--flow-fit-y', nextShift.toFixed(1) + 'px');
  return changed;
}

/* classic Cover Flow: x / z in cover widths, rot continuous around the centre */
function flowGeometry(i) {
  const d = i - flowPos;
  const a = Math.abs(d);
  const s = Math.sign(d);
  if (a < 1) {
    return { x: d * FLOW_GAP, rot: -d * FLOW_ANG, z: -a * FLOW_DEPTH, a };
  }
  return { x: s * (FLOW_GAP + (a - 1) * FLOW_STEP), rot: -s * FLOW_ANG, z: -FLOW_DEPTH, a };
}

function flowOpenScale() {
  const v = Number(settings.flowOpenScale);
  return Number.isFinite(v) && v > 0 ? Math.max(1.12, Math.min(2.4, v)) : 1.6;
}

function layoutFlowCovers() {
  if (flowPos === null || !Number.isFinite(flowPos)) return;
  const openKey = flowFlipKey != null ? String(flowFlipKey) : null;
  const openScale = flowOpenScale();
  if (flowFocus && (typeof __imm === 'undefined' || !__imm.on || currentView !== 'flow' || expanded || openKey
      || flowAlbumIndex !== flowFocusIdx || (flowPos !== null && Math.abs(flowPos - flowFocusIdx) > 0.02)
      || document.body.classList.contains('card-open'))) {
    closeFlowFocus();
  }
  /* 滑行中窗口尺寸没变，不必每帧 getBoundingClientRect 强制回流 */
  if (!flowFastLayout) updateFlowFit();
  const W = flowCoverWidth();
  const spacing = Math.max(22, Math.min(32, W * 0.1));
  const panelW = Math.min(380, window.innerWidth * 0.28);
  const cardW = W * flowZoom;
  const spreadMix = openKey ? Math.max(0, Math.min(1, (flowZoom - 1) / Math.max(0.001, openScale - 1))) : 0;
  const selectedX = -(spacing + cardW / 2);
  const leftEdge = selectedX - cardW / 2;
  const rightEdge = spacing + panelW + spacing + W / 2;
  /* 未展开时的封面中心基准（含 flowY 与 flowScale 放大带来的半高差） */
  const flowY = Number(settings.flowY);
  const baseCenterY = window.innerHeight / 2
    + (Number.isFinite(flowY) ? flowY : -40)
    + flowFitShift
    + (W - 260 * uiScale()) / 2;
  /* 展开落位的上抬量：封面中心与舞台/歌单所在区域的垂直中心对齐（比中心高 5px） */
  const openAim = flowStageMidY > 0 ? flowStageMidY - 5 : window.innerHeight / 2 - 5;
  const openLift = openScale > 1.001
    ? openAim - baseCenterY
    : 0;

  const root = document.documentElement;
  /* 右侧曲目页高度按目标展开尺寸固定，避免翻转过程中列表从底部被裁掉 */
  root.style.setProperty('--flow-open-card-w', (W * openScale).toFixed(1) + 'px');

  for (const el of coverNodes.values()) {
    const i = +el.dataset.idx;
    if (!Number.isFinite(i)) continue;
    const g = flowGeometry(i);
    /* 完全看不见的远端封面不写其它样式，避免滑行时无意义的重绘 */
    if (g.a > FLOW_RANGE - 1) {
      if (el._flowHidden !== true) {
        el._flowHidden = true;
        el._flowHiddenAt = performance.now();
        el.style.opacity = '0';
        el._flowOp = '0';
      }
      /* 非快速滑行时封面的 opacity 有 .35s 过渡：淡出期间继续把它推到正确位置，
         否则它停在最后一次可见的位置，会和旁边的封面重叠 */
      if (!flowFastLayout && performance.now() - (el._flowHiddenAt || 0) < 420) {
        const htf = `translate3d(${(g.x * W).toFixed(2)}px,0.00px,${(g.z * W).toFixed(2)}px)`
          + ` rotateY(${g.rot.toFixed(3)}deg) scale(1)`;
        if (el._flowTf !== htf) { el.style.transform = htf; el._flowTf = htf; }
      }
      continue;
    }
    el._flowHidden = false;
    const isOpen = !!openKey && el.dataset.key === openKey;
    const zoom = isOpen ? flowZoom : 1;
    /* 随展开进度从 0 过渡到目标上抬量，缩放和上移同一条曲线 */
    const lift = isOpen ? openLift * spreadMix : 0;

    let normalX = g.x * W;
    let x = normalX;
    if (openKey && !isOpen) {
      const side = i < flowAlbumIndex ? -1 : 1;
      const rank = Math.max(1, side < 0 ? flowAlbumIndex - i : i - flowAlbumIndex);
      const targetX = side < 0
        ? leftEdge - spacing - W / 2 - (rank - 1) * W * 0.56
        : rightEdge + (rank - 1) * W * 0.56;
      x = normalX + (targetX - normalX) * spreadMix;
    } else if (isOpen) {
      x = normalX + (selectedX - normalX) * spreadMix;
    }

    const tf = `translate3d(${x.toFixed(2)}px,${lift.toFixed(2)}px,${(g.z * W).toFixed(2)}px)`
      + ` rotateY(${g.rot.toFixed(3)}deg) scale(${zoom.toFixed(4)})`;
    if (el._flowTf !== tf) { el.style.transform = tf; el._flowTf = tf; }
    const z = isOpen ? '950' : (openKey ? '40' : String(Math.round(200 - g.a * 10)));
    if (el._flowZ !== z) { el.style.zIndex = z; el._flowZ = z; }
    const op = openKey && !isOpen ? '0.92' : '1';
    if (el._flowOp !== op) { el.style.opacity = op; el._flowOp = op; }
    let flt;
    if (isOpen || (!openKey && g.a < 0.5)) {
      flt = 'none';
    } else {
      /* 亮度按 0.02 步进量化，避免每帧重写 filter 触发过渡/重绘 */
      let br = Math.max(0.58, 0.92 - (g.a - 1) * 0.035);
      br = Math.round(br * 50) / 50;
      flt = `brightness(${br.toFixed(2)})`;
    }
    if (el._flowFlt !== flt) { el.style.filter = flt; el._flowFlt = flt; }
    const isCenter = g.a < 0.5;
    if (el._flowCenter !== isCenter) { el.classList.toggle('center', isCenter); el._flowCenter = isCenter; }
  }
  syncFlowMotion();
}

/* 封面流里只给居中那张播动态封面；翻面 / 展开时暂停 */
function syncFlowMotion() {
  if (!window.MotionCover || flowPos === null || !Number.isFinite(flowPos)) return;
  const opened = flowFlipKey != null || document.body.classList.contains('card-open');
  /* 快速拖动 / 惯性滑行中先停掉动态封面切换，等吸附完成后再只恢复最终那张 */
  if (flowFastLayout && !opened) {
    if (window.__flowMotionKey !== 'moving') {
      window.__flowMotionKey = 'moving';
      try { window.MotionCover.focus('flow', null, null); } catch {}
    }
    return;
  }
  const centerIdx = Math.round(flowPos);
  let target = null;
  if (!opened) {
    for (const node of coverNodes.values()) {
      if (+node.dataset.idx === centerIdx) { target = node; break; }
    }
  }
  const moved = Math.abs(flowAlbumIndex - flowPos) > 0.015;
  const key = opened ? 'open' : (moved ? 'moving' : (target ? String(target.dataset.key) + '|' + centerIdx : ''));
  if (window.__flowMotionKey === key) return;
  window.__flowMotionKey = key;
  const face = target ? target.querySelector('.face.front') : null;
  const motion = target ? (target.__motionData || null) : null;
  try { window.MotionCover.focus('flow', face, motion); } catch {}
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/* 展开/收起只走这条时间线，和 CSS 旋转同为 560ms、同为对称缓动 */
function animateFlowZoom(to, dur = FLOW_OPEN_MS) {
  const target = Number(to);
  if (!Number.isFinite(target)) return;
  if (Math.abs(target - flowZoom) < 0.0015) {
    flowZoom = target;
    flowZoomTarget = target;
    flowZoomMotion = null;
    layoutFlowCovers();
    return;
  }
  flowZoomMotion = {
    from: flowZoom,
    to: target,
    dur: Math.max(1, Number(dur) || FLOW_OPEN_MS),
    start: 0
  };
  flowZoomTarget = target;
  startFlowEase();
}

function easeFlow(now) {
  flowRaf = 0;
  const dt = Math.min(0.048, Math.max(0.004, (now - flowLastT) / 1000));
  flowLastT = now;
  const k = 1 - Math.exp(-dt * 20);
  const diff = flowAlbumIndex - flowPos;

  let zoomMoving = false;
  if (flowZoomMotion) {
    const m = flowZoomMotion;
    if (!m.start) m.start = now;
    const p = Math.max(0, Math.min(1, (now - m.start) / m.dur));
    flowZoom = m.from + (m.to - m.from) * easeInOutCubic(p);
    zoomMoving = p < 1;
    if (!zoomMoving) {
      flowZoom = m.to;
      flowZoomTarget = m.to;
      flowZoomMotion = null;
    }
  } else {
    const zdiff = flowZoomTarget - flowZoom;
    if (Math.abs(zdiff) >= 0.0015) {
      flowZoom += zdiff * k;
      zoomMoving = true;
    } else {
      flowZoom = flowZoomTarget;
    }
  }

  flowPos += diff * k;
  if (Math.abs(diff) < 0.0015 && !zoomMoving) {
    flowPos = flowAlbumIndex;
    flowZoom = flowZoomTarget;
    layoutFlowCovers();
    return;
  }
  layoutFlowCovers();
  flowRaf = requestAnimationFrame(easeFlow);
}

function startFlowEase() {
  if (flowPos === null || !Number.isFinite(flowPos)) flowPos = flowAlbumIndex;
  const posDone = Math.abs(flowAlbumIndex - flowPos) < 0.0015;
  const zoomDone = !flowZoomMotion && Math.abs(flowZoomTarget - flowZoom) < 0.0015;
  if (flowRaf) {
    layoutFlowCovers();
    return;
  }
  if (posDone && zoomDone) {
    flowPos = flowAlbumIndex;
    flowZoom = flowZoomTarget;
    layoutFlowCovers();
    return;
  }
  flowLastT = performance.now();
  flowRaf = requestAnimationFrame(easeFlow);
}

function renderFlow() {
  if (flowScope === 'import' && !currentImportContainer()) {
    flowScope = 'local';
    importContainerId = null;
  }
  const albums = flowAlbums();
  const tbAlbums = $('#tb-albums');
  if (tbAlbums) tbAlbums.textContent = String(albums.length);
  updateFlowCenter();
  updateFlowScopeUI();
  const empty = albums.length === 0;
  $('#flow-empty').classList.toggle('hidden', !empty);
  if (empty) fillFlowEmptyState();
  $('#wheel').classList.toggle('hidden', settings.wheelVisible === false || (settings.wheelDock === false && empty));
  $('#flow-meta').classList.toggle('hidden', empty);
  if (empty) {
    closeFlowFocus();
    flowTrack.innerHTML = '';
    coverNodes.clear();
    flowPos = null;
    flowZoom = 1;
    flowZoomTarget = 1;
    flowZoomMotion = null;
    flowFlipKey = null;
    document.body.classList.remove('card-open');
    try { window.MotionCover && window.MotionCover.focus('flow', null); } catch {}
    window.__flowMotionKey = '';
    setAmbient(null);
    syncFlowColorRail([], null);
    return;
  }

  flowAlbumIndex = Math.max(0, Math.min(flowAlbumIndex, albums.length - 1));
  flowPos = flowPos === null || !Number.isFinite(flowPos) ? flowAlbumIndex : Math.max(0, Math.min(flowPos, albums.length - 1));
  /* 聚焦页专辑外沿的微光跟随当前专辑主色 */
  const flowCurPal = flowPaletteOf(albums[flowAlbumIndex]);
  flowTrack.style.setProperty('--flow-glow', (flowCurPal && flowCurPal.accent) || '#ffd2ad');
  const lo = Math.max(0, flowAlbumIndex - FLOW_RANGE);
  const hi = Math.min(albums.length - 1, flowAlbumIndex + FLOW_RANGE);

  for (const [key, el] of coverNodes) {
    const idx = albums.findIndex(a => a.key === key);
    if (idx < lo || idx > hi) { el.remove(); coverNodes.delete(key); }
  }

  for (let i = lo; i <= hi; i++) {
    const al = albums[i];
    const cover = al.cover || (al.tracks[0] && al.tracks[0].cover) || null;
    let el = coverNodes.get(al.key);
    if (el && el.dataset.cover !== String(cover)) {
      el.dataset.cover = String(cover);
      paintAlbumArt(el, al, cover);
    }
    if (!el) {
      el = document.createElement('div');
      el.className = 'flow-cover';
      /* 新节点先以透明落位：远端新节点若一上来就在中心等待隐藏会闪出重叠画面 */
      el.style.opacity = '0';
      el._flowOp = '0';
      el.dataset.cover = String(cover);
      el.dataset.key = al.key;
      el.classList.toggle('collected', isCollected(al.key));
      paintAlbumArt(el, al, cover);
      el.addEventListener('pointerdown', (e) => beginFlowDrag(el, e));
      bindCoverTap(el, () => {
        const idx = +el.dataset.idx;
        const album = flowAlbums()[idx];
        if (idx !== flowAlbumIndex) {
          if (flowFlipKey) closeFlowCard(true);
          flowFlipKey = null;
          flowZoom = 1;
          flowZoomTarget = 1;
          flowZoomMotion = null;
          document.body.classList.remove('card-open');
          flowAlbumIndex = idx;
          closeFlowAlbum();
          renderFlow();
          return;
        }
        toggleFlowFlip(album);
      }, (e) => {
        const idx = +el.dataset.idx;
        const album = flowAlbums()[idx];
        if (!album) return;
        /* 收藏统一改为双击封面右下角，避免和沉浸态单专辑聚焦抢双击 */
        const r = el.getBoundingClientRect();
        const cornerHit = !!(e && r.width > 0 && r.height > 0
          && e.clientX >= r.left + r.width * 0.68
          && e.clientY >= r.top + r.height * 0.72);
        if (cornerHit) {
          collectAlbum(album);
          return;
        }
        /* 双击当前专辑：未进入沉浸时自动进入沉浸，然后聚焦当前专辑；已聚焦则再次双击取消 */
        if (currentView === 'flow' && idx === flowAlbumIndex && !expanded && !flowFlipKey) {
          if (typeof __imm !== 'undefined' && typeof __immEnter === 'function') {
            if (!__imm.on) __immEnter(false);
            if (__imm.on) toggleFlowFocus();
          }
        }
      }, 260, () => +el.dataset.idx !== flowAlbumIndex);
      flowTrack.appendChild(el);
      coverNodes.set(al.key, el);
    }
    el.dataset.idx = i;
    el.classList.toggle('collected', isCollected(al.key));
    if (el.__motionData !== (al.motion || null)) {
      el.__motionData = al.motion || null;
      const face = el.querySelector('.face.front');
      if (face && window.MotionCover) {
        try { al.motion ? window.MotionCover.attach(face, al.motion) : window.MotionCover.detach(face); } catch {}
      }
      window.__flowMotionKey = '';
    }
    const flipped = !!flowFlipKey && el.dataset.key === String(flowFlipKey);
    const inner = el.querySelector('.flip-inner');
    if (inner && !el.classList.contains('turning-fwd') && !el.classList.contains('turning-back')) {
      inner.style.setProperty('--flip-z', '0deg');
      inner.style.transform = '';
    }
    el.classList.toggle('flipped', flipped && i === flowAlbumIndex);
  }

  layoutFlowCovers();
  startFlowEase();

  const cur = albums[flowAlbumIndex];
  $('#flow-title').textContent = cur.name;
  const curYear = albumReleaseYear(cur);
  $('#flow-artist').textContent = cur.artist + (curYear ? ' · ' + curYear : '') + importScopeTag();
  syncFlowAmbient(cur);
  syncFlowColorRail(albums, cur);
  scheduleFlowMotionLookup(cur);
  if (flowPlayingAlbum && !$('#flow-album').classList.contains('hidden')) fillFlowAlbum(flowPlayingAlbum);
}

/* B 版：先抽离封面流，再用一段连续的 180° 旋转翻到背面 */
function playFlipTurn(key, forward) {
  const el = document.querySelector(`.flow-cover[data-key="${CSS.escape(String(key))}"]`);
  if (!el) return;
  clearTimeout(el._turnTimer);
  el.classList.remove('turning-fwd', 'turning-back');
  void el.offsetWidth;
  el.classList.add(forward ? 'turning-fwd' : 'turning-back');
  el._turnTimer = setTimeout(() => el.classList.remove('turning-fwd', 'turning-back'), 900);
}

/* album panel opened from cover flow */
function openFlowSidePanel(al) {
  const panel = $('#flow-album');
  fillFlowAlbum(al);
  panel.classList.add('flow-side');
  panel.classList.remove('hidden', 'closing');
  clearTimeout(panel._hideTimer);
  requestAnimationFrame(() => panel.classList.add('open'));
}

function closeFlowSidePanel(immediate = false) {
  const panel = $('#flow-album');
  if (!panel.classList.contains('flow-side')) return;
  clearTimeout(panel._hideTimer);
  if (immediate) {
    panel.classList.add('hidden');
    panel.classList.remove('open', 'closing', 'flow-side');
    return;
  }
  panel.classList.remove('open');
  panel.classList.add('closing');
  panel._hideTimer = setTimeout(() => {
    panel.classList.add('hidden');
    panel.classList.remove('closing', 'flow-side');
  }, 240);
}

function toggleFlowFlip(al) {
  if (!al) return;
  closeFlowFocus();
  if (flowFlipKey === al.key) {
    closeFlowCard();
    return;
  }
  if (flowFlipKey) closeFlowCard(true);
  if (!$('#flow-album').classList.contains('hidden')) closeFlowAlbum();
  clearTimeout(flowSettleTimer);

  flowFlipKey = al.key;
  flowPlayingAlbum = al;
  flowTrackSel = 0;
  document.body.classList.add('card-open');
  renderFlow();
  const el = document.querySelector(`.flow-cover[data-key="${CSS.escape(String(al.key))}"]`);
  if (el) el.classList.add('flipped');
  /* 先把右侧列表建完，再在同一帧启动旋转与缩放，避免 DOM 构建卡住动画开头 */
  openFlowSidePanel(al);
  if (el) {
    animateFlowZoom(flowOpenScale(), FLOW_OPEN_MS);
    el.classList.remove('turning-back', 'settled');
    el.classList.add('turning-fwd');
    flowSettleTimer = setTimeout(() => {
      if (flowFlipKey === al.key) {
        el.classList.remove('turning-fwd');
        el.classList.add('settled');
      }
    }, FLOW_SETTLE_MS);
  }
}

function closeFlowCard(immediate = false) {
  if (!flowFlipKey) return;
  const key = flowFlipKey;
  const el = document.querySelector(`.flow-cover[data-key="${CSS.escape(String(key))}"]`);
  clearTimeout(flowCloseTimer);
  clearTimeout(flowSettleTimer);

  if (immediate) {
    if (el) el.classList.remove('turning-fwd', 'turning-back', 'settled', 'flipped');
    closeFlowSidePanel(true);
    flowFlipKey = null;
    flowZoom = 1;
    flowZoomTarget = 1;
    flowZoomMotion = null;
    flowPlayingAlbum = null;
    document.body.classList.remove('card-open');
    renderFlow();
    return;
  }

  if (el) {
    el.classList.remove('turning-fwd', 'settled');
    el.classList.add('turning-back');
  }
  closeFlowSidePanel();
  animateFlowZoom(1, FLOW_CLOSE_MS);
  flowCloseTimer = setTimeout(() => {
    if (el) el.classList.remove('turning-back', 'settled', 'flipped');
    flowFlipKey = null;
    flowZoom = 1;
    flowZoomTarget = 1;
    flowZoomMotion = null;
    flowPlayingAlbum = null;
    document.body.classList.remove('card-open');
    renderFlow();
  }, FLOW_CLOSE_MS + 30);
}

/* B 模式：指针在哪，卡片哪一角就被压下去 */
function positionWallNote() {
  const panel = $('#flow-album');
  if (!panel || !panel.classList.contains('wall-note')) return;
  const view = panel._hostEl && panel._hostEl.isConnected ? panel._hostEl : $(`.view.active`);
  if (!view) return;
  const r = view.getBoundingClientRect();
  panel.style.position = 'fixed';
  panel.style.left = r.left + 'px';
  panel.style.top = r.top + 'px';
  panel.style.width = r.width + 'px';
  panel.style.height = r.height + 'px';
  panel.style.right = 'auto';
  panel.style.bottom = 'auto';
}
function resetFlowAlbumHost() {
  const panel = $('#flow-album');
  if (!panel) return;
  panel.classList.remove('wall-note');
  panel.style.position = panel.style.left = panel.style.top = panel.style.width = panel.style.height = panel.style.right = panel.style.bottom = '';
  panel._hostEl = null;
  const host = $('#view-flow');
  if (host && panel.parentElement !== host) host.appendChild(panel);
}
window.addEventListener('resize', positionWallNote);
function openFlowAlbum(al, opts = {}) {
  if (!al) return;
  const panel = $('#flow-album');
  const fromView = !!opts.fromView;
  if (fromView) {
    const host = $(`.view.active`) || $('#view-' + currentView) || $('#view-albums');
    panel._hostEl = host;
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
    panel.classList.add('wall-note');
    positionWallNote();
  } else if (panel.classList.contains('wall-note')) {
    resetFlowAlbumHost();
  }
  const i = flowAlbums().findIndex(a => a.key === al.key);
  if (i >= 0) { flowAlbumIndex = i; const alYear = albumReleaseYear(al); $('#flow-title').textContent = al.name; $('#flow-artist').textContent = al.artist + (alYear ? ' · ' + alYear : '') + importScopeTag(); }
  flowPlayingAlbum = al;
  const cur = queue[playIndex];
  const curIdx = cur ? al.tracks.findIndex(t => t.id === cur.id) : -1;
  flowTrackSel = curIdx >= 0 ? curIdx : 0;
  fillFlowAlbum(al, true);
  panel.classList.remove('flow-side');
  panel.classList.remove('hidden');
  panel.classList.remove('closing');
  clearTimeout(panel._hideTimer);
  panel.classList.remove('open');
  void panel.offsetWidth;
  panel.classList.add('open');
}
function closeFlowAlbum() {
  if (albumPaperAlbum) closeAlbumPaper(true);
  if (document.body.classList.contains('card-open')) { closeFlowCard(); return; }
  const panel = $('#flow-album');
  const closingEl = flowFlipKey ? document.querySelector(`.flow-cover[data-key="${CSS.escape(String(flowFlipKey))}"]`) : null;
  if (panel.classList.contains('hidden')) {
    if (closingEl) closingEl.classList.remove('turning-fwd', 'turning-back');
    flowFlipKey = null;
    flowZoom = 1;
    flowZoomTarget = 1;
    flowZoomMotion = null;
    document.body.classList.remove('card-open');
    if (panel.classList.contains('wall-note')) resetFlowAlbumHost();
    return;
  }
  if (closingEl) {
    closingEl.classList.remove('turning-fwd');
    closingEl.classList.add('turning-back');
  }
  panel.classList.remove('open');
  panel.classList.add('closing');
  clearTimeout(panel._hideTimer);
  panel._hideTimer = setTimeout(() => {
    panel.classList.add('hidden'); panel.classList.remove('closing'); flowPlayingAlbum = null;
    if (closingEl) closingEl.classList.remove('turning-back');
    if (panel.classList.contains('wall-note')) resetFlowAlbumHost();
    if (currentView === 'albums') { try { wallDriftStart(); } catch (_) {} }
  }, 260);
  flowFlipKey = null;
  flowTrackSel = 0;
  flowZoomMotion = null;
  if (currentView === 'flow') requestAnimationFrame(renderFlow);
}
/* ================= 完整专辑：Apple Music 曲目补齐 + 未下载曲目单击下载 ================= */
const fullAlbumCache = new Map();   // key -> { status: loading|ok|error, data, error }
const fullAlbumMode = new Map();    // key -> boolean：同一张专辑在便签 / 报纸 / 聚焦歌词页共享
const fullAlbumWaiters = new Map();
const fullDlState = new Map();      // 下载键 -> { status, percent, stage, error, title }
const fullDlQueue = [];
let fullDlActive = null;
let flowEntries = [];
let paperEntries = [];

const FA_TRAD_SIMP_PAIRS = '輯辑專专愛爱聲声樂乐說说夢梦舊旧親亲與与來来時时間间為为後后這这個个國国語语風风記记華华東东陳陈衛卫藍蓝綠绿紅红黃黄偉伟傑杰倫伦葉叶飛飞裡里裏里複复雜杂線线點点開开關关門门問问題题無无數数總总結结構构網网頁页書书寫写畫画圖图檔档轉转換换選选擇择該该還还過过進进遠远連连運运達达邊边遊游樣样樹树橋桥車车馬马鳥鸟魚鱼龍龙鳳凤貓猫彈弹詩诗詞词話话誰谁讓让嗎吗麼么豐丰張张劉刘楊杨趙赵孫孙吳吴鄭郑謝谢許许鄧邓蘇苏盧卢蔣蒋蔡蔡賈贾鐘钟鍾钟嚴严龔龚龐庞歐欧陽阳陰阴韓韩顧顾錢钱湯汤馮冯範范樓楼驚惊嘆叹號号義义滿满漢汉讀读聽听寶宝貴贵島岛嶺岭頭头雙双離离難难歸归戀恋淚泪傷伤懷怀憶忆願愿歲岁紀纪錄录響响戲戏劇剧團团簡简機机場场灘滩亂乱見见鋼钢溫温於于發发现现決决覺觉擁拥燈灯獨独靈灵殘残單单';
const FA_TRAD_SIMP_MAP = (() => {
  const m = Object.create(null);
  const chars = Array.from(FA_TRAD_SIMP_PAIRS);
  for (let i = 0; i + 1 < chars.length; i += 2) m[chars[i]] = chars[i + 1];
  return m;
})();
function faFoldTrad(s) {
  let out = '';
  for (const ch of String(s || '')) out += FA_TRAD_SIMP_MAP[ch] || ch;
  return out;
}
function fullTitleNorm(s) {
  const raw = faFoldTrad(String(s || ''));
  const stripped = raw.replace(/[（(][^)）]*[)）]/g, '');
  return dlNorm(stripped) || dlNorm(raw);
}
function fullDisplayTrackTitle(raw) {
  let s = faFoldTrad(String(raw || '')).trim();
  /* Apple 曲目名偶发重复后缀（如「沙滩 (钢琴版) [钢琴版]」），去掉括号里重复的那一段 */
  s = s.replace(/\s*[\[【]([^\]】]+)[\]】]\s*$/, (m0, g1) => {
    const base = s.slice(0, s.length - m0.length);
    const g = String(g1 || '').trim();
    return g && (base.includes('(' + g + ')') || base.includes('（' + g + '）')) ? '' : m0;
  }).trim();
  return s || '未知曲目';
}
function fullArtistNorm(s) {
  return dlNorm(faFoldTrad(String(s || '').split(/[—\-–·,&，、/]/)[0] || ''));
}
function fullArtistHit(a, b) {
  if (!a || !b) return true;
  return a === b || a.includes(b) || b.includes(a);
}
function albumImportContainer(al) {
  if (!al) return null;
  const cid = (al.tracks || []).map(t => t && t.containerId).find(Boolean);
  const list = (importStore && importStore.containers) || [];
  if (!cid) return null;
  return list.find(c => c && c.id === cid) || null;
}
function albumIsMetaOnly(al) {
  const t = ((al && al.tracks) || [])[0];
  if (t && t.source === 'import') return true;
  const c = albumImportContainer(al);
  return !!(c && c.shell);
}
function albumIsShell(al) {
  const c = albumImportContainer(al);
  if (c) return !!c.shell;
  return !!(al && al.apple && al.apple.shell);
}
function albumAppleHint(al) {
  const out = { name: (al && al.name) || '', artist: (al && al.artist) || '', appleId: '', storefront: 'cn' };
  if (!al) return out;
  const ap = al.apple || {};
  if (ap.collectionId) { out.appleId = String(ap.collectionId); out.storefront = ap.storefront || 'cn'; }
  const c = albumImportContainer(al);
  if (!out.appleId && c && c.apple && c.apple.collectionId) {
    out.appleId = String(c.apple.collectionId);
    out.storefront = c.apple.storefront || 'cn';
  }
  if (!out.appleId) {
    const at = (al.tracks || []).find(t => t && (t.appleId || t.albumId) && (t.source === 'import' || t.source === 'apple'));
    if (at) { out.appleId = String(at.appleId || at.albumId); out.storefront = at.storefront || 'cn'; }
  }
  return out;
}
function fullAlbumKeyOf(al) {
  const h = albumAppleHint(al);
  if (h.appleId) return 'a:' + h.appleId;
  return 'k:' + String((al && (al.key || normAlbum(al.name))) || '');
}
function fullAlbumIsOnline(al) {
  if (!al) return false;
  const tracks = al.tracks || [];
  if (tracks[0] && tracks[0].source === 'netease') return true;
  return (al.sources || []).includes('netease') && al.primarySource === 'netease';
}
function fullAlbumToggleAvailable(al) {
  return !!al && !fullAlbumIsOnline(al) && (((al.tracks || []).length > 0) || !!al.name);
}
function fullAlbumModeOn(al) {
  const k = fullAlbumKeyOf(al);
  if (fullAlbumMode.has(k)) return fullAlbumMode.get(k);
  return albumIsMetaOnly(al);
}
function fullAlbumButtonInfo(al) {
  if (!fullAlbumToggleAvailable(al)) return { show: false, text: '', disabled: false, err: false };
  const k = fullAlbumKeyOf(al);
  if (!fullAlbumModeOn(al)) return { show: true, text: '显示完整专辑', disabled: false, err: false };
  const c = fullAlbumCache.get(k);
  if (c && c.status === 'loading') return { show: true, text: '正在读取完整专辑…', disabled: true, err: false };
  if (c && c.status === 'error') return { show: true, text: '重试显示完整专辑', disabled: false, err: true };
  return { show: true, text: '只看已下载', disabled: false, err: false };
}
function fullAppleTrackUrl(t, al) {
  if (!t) return '';
  if (t.url && /^https?:\/\/music\.apple\.com\//i.test(t.url)) return t.url;
  const cid = t.catalogId || t.trackId;
  if (!cid) return '';
  const h = albumAppleHint(al || {});
  const sf = t.storefront || h.storefront || 'cn';
  const aid = t.albumId || h.appleId;
  return aid
    ? `https://music.apple.com/${sf}/album/${aid}?i=${cid}`
    : `https://music.apple.com/${sf}/song/${cid}`;
}
function fullAppleDlKey(t) {
  if (!t) return '';
  const cid = t.catalogId || t.trackId;
  if (cid) return 'c' + String(cid);
  if (t.url) return 'u' + String(t.url);
  return '';
}
function findAppleTrackForEntry(tracks, entry) {
  if (!tracks || !tracks.length || !entry) return null;
  const nt = fullTitleNorm(entry.title);
  const na = fullArtistNorm(entry.artist);
  let hit = tracks.find(t => fullTitleNorm(t.title) === nt && fullArtistHit(fullArtistNorm(t.artist), na));
  if (!hit) hit = tracks.find(t => fullTitleNorm(t.title) === nt);
  if (!hit && entry.number) {
    const byNum = tracks.find(t => Number(t.trackNumber) === Number(entry.number));
    if (byNum && fullTitleNorm(byNum.title) === nt) hit = byNum;
  }
  return hit || null;
}
function fullAlbumPlayablePool(al) {
  const pool = [];
  const seen = new Set();
  const add = (t, own) => {
    if (!t || t.source === 'import' || t.source === 'netease' || t.source === 'apple') return;
    const id = t.id || t.path || (String(t.source || 'local') + ':' + t.title + '|' + t.artist);
    if (seen.has(id)) return;
    seen.add(id);
    pool.push({ t, own: !!own });
  };
  for (const t of (al && al.tracks) || []) add(t, true);
  for (const t of (library || [])) add(t, false);
  return pool;
}
function localTrackNumber(t) {
  if (!t) return 0;
  const raw = Number(t.trackNumber || t.trackNo || t.no);
  if (raw > 0) return raw;
  const m = /(?:^|[\\/])\s*0?(\d{1,2})(?=\s*[._\-、）)\s])/.exec(String(t.path || t.file || ''));
  return m ? Number(m[1]) : 0;
}
function fullTitleSim(a, b) {
  const rawA = Array.from(dlNorm(faFoldTrad(a)));
  const rawB = Array.from(dlNorm(faFoldTrad(b)));
  if (!rawA.length || !rawB.length) return 0;
  if (rawA.join('') === rawB.join('')) return 1;
  const x = Array.from(fullTitleNorm(a));
  const y = Array.from(fullTitleNorm(b));
  if (!x.length || !y.length) return 0;
  if (x.join('') === y.join('')) return 0.86;
  const m = x.length, n = y.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}
function matchFullAlbumLocal(apple, pool, used) {
  if (!apple) return null;
  const na = fullArtistNorm(apple.artist);
  const ad = Number(apple.duration) || 0;
  const appleNo = Number(apple.trackNumber) || 0;
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < pool.length; i++) {
    if (used.has(i)) continue;
    const cand = pool[i];
    const t = cand.t;
    const ta = fullArtistNorm(t.artist);
    if (!cand.own && !fullArtistHit(ta, na)) continue;
    const sim = fullTitleSim(t.title, apple.title);
    const td = Number(t.duration) || 0;
    const durDiff = td && ad ? Math.abs(td - ad) : 999;
    const no = localTrackNumber(t);
    const noHit = !!(no && appleNo && no === appleNo);
    const exact = sim >= 0.999;
    const nearExact = sim >= 0.85;
    if (!exact) {
      if (durDiff > 3 || sim < 0.5) continue;
      if (!cand.own && !(sim >= 0.75 || noHit)) continue;
      if (cand.own && sim < 0.55 && !noHit) continue;
    }
    let score = 0;
    if (exact) score += 50;
    else if (nearExact) score += 34;
    else score += Math.round(sim * 30);
    if (durDiff <= 1.2) score += 14;
    else if (durDiff <= 3) score += 8;
    else if (durDiff > 12) score -= 8;
    if (noHit) score += 8;
    if (ta && na && fullArtistHit(ta, na)) score += 6;
    if (t.album && apple.album && normAlbum(t.album) === normAlbum(apple.album)) score += 2;
    if (score > bestScore) { bestScore = score; best = i; }
  }
  if (best >= 0) { used.add(best); return pool[best].t; }
  return null;
}
function fullAlbumEntries(al) {
  if (!al) return [];
  const tracks = Array.isArray(al.tracks) ? al.tracks : [];
  if (fullAlbumIsOnline(al)) {
    return tracks.map((t, i) => ({
      title: t.title || '未知曲目', artist: t.artist || al.artist || '',
      duration: t.duration, number: i + 1, local: t, apple: null, dlKey: ''
    }));
  }
  const key = fullAlbumKeyOf(al);
  const modeOn = fullAlbumModeOn(al);
  const plainRows = () => tracks
    .filter(t => t && t.source !== 'import' && t.source !== 'netease')
    .map((t, i) => ({
      title: t.title || '未知曲目', artist: t.artist || al.artist || '',
      duration: t.duration, number: i + 1, local: t, apple: null, dlKey: ''
    }));
  if (!modeOn) {
    const localRows = plainRows();
    if (localRows.length || !albumIsMetaOnly(al)) return localRows;
    const libPool = (library || [])
      .filter(t => t && t.source !== 'import' && t.source !== 'netease' && t.source !== 'apple')
      .map(t => ({ t, own: false }));
    const used = new Set();
    const downloaded = [];
    tracks.forEach((t, i) => {
      if (!t) return;
      let local = null;
      if (t.source === 'import') {
        local = matchFullAlbumLocal({ title: t.title, artist: t.artist || al.artist || '', album: t.album || al.name || '', duration: t.duration }, libPool, used);
      } else if (t.source !== 'netease' && t.source !== 'apple') {
        local = t;
      }
      if (!local) return;
      downloaded.push({
        title: local.title || t.title || '未知曲目',
        artist: local.artist || t.artist || al.artist || '',
        duration: local.duration || t.duration,
        number: t.trackNumber || i + 1,
        local, apple: null, dlKey: ''
      });
    });
    return downloaded;
  }
  const cache = fullAlbumCache.get(key);
  if (!cache) ensureFullAlbumData(al);
  const data = cache && cache.status === 'ok' ? cache.data : null;
  if (data) {
    const pool = fullAlbumPlayablePool(al);
    const used = new Set();
    const out = [];
    (data.tracks || []).forEach((at, i) => {
      const local = matchFullAlbumLocal(at, pool, used);
      out.push({
        title: (local && local.title) || fullDisplayTrackTitle(at.title),
        artist: (local && local.artist) || at.artist || al.artist || '',
        duration: (local && local.duration) || at.duration, number: at.trackNumber || i + 1,
        local, apple: at, dlKey: local ? '' : fullAppleDlKey(at)
      });
    });
    pool.forEach((p, idx) => {
      if (used.has(idx) || !p.own) return;
      out.push({
        title: p.t.title || '未知曲目', artist: p.t.artist || al.artist || '',
        duration: p.t.duration, number: out.length + 1,
        local: p.t, apple: null, dlKey: ''
      });
    });
    return out;
  }
  if (albumIsMetaOnly(al)) {
    const libPool = (library || [])
      .filter(t => t && t.source !== 'import' && t.source !== 'netease' && t.source !== 'apple')
      .map(t => ({ t, own: false }));
    const used = new Set();
    return tracks.map((t, i) => {
      const title = t.title || '未知曲目';
      const artist = t.artist || al.artist || '';
      let local = null;
      if (t.source === 'import') {
        local = matchFullAlbumLocal({ title: t.title, artist, album: t.album, duration: t.duration }, libPool, used);
      } else if (t.source !== 'netease' && t.source !== 'apple') {
        local = t;
      }
      const url = fullAppleTrackUrl(t, al);
      let dlKey = '';
      if (!local) {
        dlKey = t.catalogId ? fullAppleDlKey(t) : (t.url ? ('u' + t.url) : ('t' + fullTitleNorm(title) + '|' + fullArtistNorm(artist)));
      }
      return {
        title, artist, duration: t.duration, number: t.trackNumber || i + 1,
        local, apple: null, importTrack: t, url, dlKey
      };
    });
  }
  return plainRows();
}
function ensureFullAlbumData(al, opts = {}) {
  const k = fullAlbumKeyOf(al);
  const cached = fullAlbumCache.get(k);
  if (cached && cached.status === 'ok' && !opts.force) return Promise.resolve(cached.data);
  if (cached && cached.status === 'loading' && fullAlbumWaiters.has(k)) return fullAlbumWaiters.get(k);
  const h = albumAppleHint(al);
  fullAlbumCache.set(k, { status: 'loading', data: null });
  const req = Promise.resolve()
    .then(() => {
      if (!window.api || typeof window.api.albumFullTracks !== 'function') throw new Error('当前版本不支持获取完整专辑');
      return window.api.albumFullTracks({ name: h.name, artist: h.artist, appleId: h.appleId || null, storefront: h.storefront || 'cn' });
    })
    .then((r) => {
      if (!r || !r.ok || !Array.isArray(r.tracks) || !r.tracks.length) {
        throw new Error((r && r.error) || '没有找到这张专辑的完整曲目');
      }
      fullAlbumCache.set(k, { status: 'ok', data: r });
      return r;
    })
    .catch((err) => {
      fullAlbumCache.set(k, { status: 'error', data: null, error: (err && err.message) || '获取完整专辑失败' });
      return null;
    })
    .then((res) => {
      fullAlbumWaiters.delete(k);
      refreshFullAlbumSurfaces(k);
      return res;
    });
  fullAlbumWaiters.set(k, req);
  return req;
}
function latestAlbumFor(al) {
  if (!al) return null;
  const key = String(al.key || '');
  if (!key) return null;
  const lists = [];
  try { lists.push(flowAlbums()); } catch {}
  try { lists.push(allAlbums()); } catch {}
  try { lists.push(getAlbums()); } catch {}
  for (const list of lists) {
    const hit = (list || []).find(a => a && String(a.key) === key);
    if (hit) return hit;
  }
  return null;
}
function refreshFullAlbumSurfaces(albumKey) {
  const want = albumKey || '';
  const matches = (al) => !!al && (!want || fullAlbumKeyOf(al) === want);
  try {
    if (flowPlayingAlbum && $('#flow-album') && !$('#flow-album').classList.contains('hidden') && matches(flowPlayingAlbum)) {
      const fresh = latestAlbumFor(flowPlayingAlbum);
      if (fresh) flowPlayingAlbum = fresh;
      fillFlowAlbum(flowPlayingAlbum);
    }
  } catch {}
  try {
    if (albumPaperAlbum && $('#album-paper') && !$('#album-paper').classList.contains('hidden') && matches(albumPaperAlbum)) {
      const fresh = latestAlbumFor(albumPaperAlbum);
      if (fresh) albumPaperAlbum = fresh;
      renderAlbumPaperTracks(albumPaperAlbum);
    }
  } catch {}
  try {
    if (expanded && expShowTracks && expAlbum && matches(expAlbum)) {
      const fresh = latestAlbumFor(expAlbum);
      if (fresh) expAlbum = fresh;
      renderExpTracks(expAlbum);
    }
  } catch {}
}
function toggleFullAlbumMode(al) {
  if (!fullAlbumToggleAvailable(al)) return;
  const k = fullAlbumKeyOf(al);
  const on = fullAlbumModeOn(al);
  const cache = fullAlbumCache.get(k);
  if (on) {
    if (cache && cache.status === 'error') {
      ensureFullAlbumData(al, { force: true });
      refreshFullAlbumSurfaces(k);
      return;
    }
    fullAlbumMode.set(k, false);
    refreshFullAlbumSurfaces(k);
    return;
  }
  fullAlbumMode.set(k, true);
  refreshFullAlbumSurfaces(k);
  if (!albumIsMetaOnly(al)) {
    if (!cache) ensureFullAlbumData(al);
    else if (cache.status === 'error') {
      ensureFullAlbumData(al, { force: true });
      refreshFullAlbumSurfaces(k);
    }
  }
}
function fullDlLabelFromState(st) {
  if (!st) return '下载';
  if (st.status === 'resolving') return '获取链接…';
  if (st.status === 'queued') return '等待中';
  if (st.status === 'downloading') {
    if (st.stage === 'service') return '启动服务…';
    if (st.percent) return `下载中 ${st.percent}%`;
    return '下载中…';
  }
  if (st.status === 'error') return st.error === 'no-url' ? '无下载链接' : '重试下载';
  return '下载';
}
function fullDlLabelForEntry(e) {
  return e && e.dlKey ? fullDlLabelFromState(fullDlState.get(e.dlKey)) : '下载';
}
function updateFullDlIndicators() {
  const updateRows = (sel, labelSel) => {
    $$(sel).forEach((row) => {
      const k = row.dataset.dlKey || '';
      const el = row.querySelector(labelSel);
      if (!el) return;
      const st = k ? fullDlState.get(k) : null;
      if (st) {
        el.textContent = fullDlLabelFromState(st);
        row.classList.add('dl-active');
        row.classList.toggle('dl-error', st.status === 'error');
      } else {
        el.textContent = '下载';
        row.classList.remove('dl-active', 'dl-error');
      }
    });
  };
  updateRows('#fa-tracks .fa-row.missing', '.fa-d');
  updateRows('#paper-tracks .paper-track.missing', '.pt-dur');
  updateRows('#exp-tracks .et-row.missing', '.et-dur');
}
async function downloadFullAlbumEntry(al, entry) {
  if (!al || !entry) return;
  const entryKey = entry.dlKey || ('t' + fullTitleNorm(entry.title) + '|' + fullArtistNorm(entry.artist));
  const cur = fullDlState.get(entryKey);
  if (cur && (cur.status === 'resolving' || cur.status === 'queued' || cur.status === 'downloading')) return;
  fullDlState.set(entryKey, { status: 'resolving', title: entry.title });
  updateFullDlIndicators();
  let appleTrack = entry.apple || entry.importTrack || null;
  let url = fullAppleTrackUrl(appleTrack, al) || entry.url || '';
  if (!url) {
    const cache = fullAlbumCache.get(fullAlbumKeyOf(al));
    const data = await ensureFullAlbumData(al, cache && cache.status === 'error' ? { force: true } : {});
    if (data && Array.isArray(data.tracks)) {
      appleTrack = findAppleTrackForEntry(data.tracks, entry);
      url = fullAppleTrackUrl(appleTrack, al);
      if (appleTrack) entry.apple = appleTrack;
    }
  }
  if (!url) {
    fullDlState.set(entryKey, { status: 'error', error: 'no-url', title: entry.title });
    updateFullDlIndicators();
    return;
  }
  const canonical = fullAppleDlKey(appleTrack) || ('u' + url);
  if (entryKey !== canonical) fullDlState.delete(entryKey);
  fullDlState.set(canonical, { status: 'queued', title: entry.title || (appleTrack && appleTrack.title) || '未命名曲目', url });
  fullDlQueue.push({
    url,
    key: canonical,
    albumKey: fullAlbumKeyOf(al),
    albumName: al.name || '',
    title: entry.title || (appleTrack && appleTrack.title) || '未命名曲目',
    artist: entry.artist || (appleTrack && appleTrack.artist) || al.artist || ''
  });
  updateFullDlIndicators();
  pumpFullDlQueue();
}
function pumpFullDlQueue() {
  if (fullDlActive || amDlRunning || !fullDlQueue.length) return;
  const job = fullDlQueue.shift();
  fullDlActive = job;
  amDlRunning = true;
  fullDlState.set(job.key, { status: 'downloading', title: job.title, url: job.url });
  updateFullDlIndicators();
  amDlRunningText('准备中…');
  try { amRefreshGrid(); } catch {}
  Promise.resolve()
    .then(() => window.api.amDlStart({ url: job.url }))
    .then((r) => {
      if (!r || !r.ok) {
        if (fullDlActive === job) fullDlActive = null;
        amDlRunning = false;
        fullDlState.set(job.key, { status: 'error', title: job.title, error: (r && r.error) || 'start-failed' });
        amDlRunningText((r && r.error) || '启动失败');
        updateFullDlIndicators();
        setTimeout(pumpFullDlQueue, 300);
        return;
      }
      amDlRunningText('已提交：' + job.title);
    })
    .catch((e) => {
      if (fullDlActive === job) fullDlActive = null;
      amDlRunning = false;
      fullDlState.set(job.key, { status: 'error', title: job.title, error: (e && e.message) || 'start-failed' });
      updateFullDlIndicators();
      setTimeout(pumpFullDlQueue, 300);
    });
}
function fullAlbumDlProgress(ev) {
  if (!fullDlActive) return;
  const key = fullDlActive.key;
  const cur = fullDlState.get(key);
  if (!cur) return;
  const next = Object.assign({}, cur, { status: 'downloading' });
  if (ev.type === 'status') {
    next.stage = ev.stage || next.stage;
    if (ev.stage === 'service') next.percent = 0;
  } else if (ev.type === 'log') {
    if (ev.percent !== undefined && ev.percent !== null && isFinite(Number(ev.percent))) {
      next.percent = Math.round(Number(ev.percent));
    } else if (ev.trackIndex && ev.trackTotal) {
      next.percent = Math.round((Math.max(0, ev.trackIndex - 1) / Math.max(1, ev.trackTotal)) * 100);
    }
  }
  fullDlState.set(key, next);
  updateFullDlIndicators();
}
function fullAlbumDlTerminal(ev) {
  const job = fullDlActive;
  fullDlActive = null;
  if (job) {
    if (ev.type === 'done') {
      const titleN = fullTitleNorm(job.title);
      const artistN = fullArtistNorm(job.artist);
      const got = (library || []).some((t) => {
        if (!t || fullTitleNorm(t.title) !== titleN) return false;
        const an = fullArtistNorm(t.artist);
        if (artistN && an && !fullArtistHit(an, artistN)) {
          return !!(job.albumName && t.album && normAlbum(t.album) === normAlbum(job.albumName));
        }
        return true;
      });
      if (got) fullDlState.delete(job.key);
      else fullDlState.set(job.key, { status: 'error', error: ev.failures ? 'failed' : 'not-ingested', title: job.title });
    } else if (ev.type === 'error') {
      fullDlState.set(job.key, { status: 'error', error: 'failed', title: job.title });
    } else if (ev.type === 'cancelled') {
      fullDlState.delete(job.key);
    }
  }
  updateFullDlIndicators();
  if (job) refreshFullAlbumSurfaces(job.albumKey);
  setTimeout(() => {
    if (fullDlActive || amDlRunning) return;
    pumpFullDlQueue();
  }, 180);
}
function playAlbumEntry(al, entries, entry, opts) {
  if (!al || !entry || !entry.local) return false;
  const list = entries || [];
  const playable = list.filter(e => e.local && e.local.source !== 'import').map(e => e.local);
  if (!playable.length) return false;
  let qi = playable.findIndex(t => t.id === entry.local.id);
  if (qi < 0) { playable.push(entry.local); qi = playable.length - 1; }
  queue = playable;
  playIndex = qi;
  const ei = list.indexOf(entry);
  if (opts && opts.surface === 'flow') {
    if (ei >= 0) flowTrackSel = ei;
  } else {
    const fa = flowAlbums();
    const fi = fa.findIndex(x => x && String(x.key) === String(al.key));
    if (fi >= 0) {
      flowAlbumIndex = fi;
      flowPlayingAlbum = fa[fi];
      if (ei >= 0) flowTrackSel = ei;
    }
  }
  const li = library.findIndex(x => x.id === entry.local.id);
  if (li >= 0) flowIndex = li;
  startTrack(entry.local);
  return true;
}

function fillFlowAlbum(al, preferCurrent = false) {
  if (!al) return;
  const tracks = Array.isArray(al.tracks) ? al.tracks : [];
  const imported = !!(tracks[0] && tracks[0].source === 'import');
  const shell = !!(imported && (albumIsShell(al) || (flowScope === 'import' && currentImportContainer() && currentImportContainer().shell)));
  const online = fullAlbumIsOnline(al);
  const prevEntries = flowEntries;
  const prevSel = prevEntries && prevEntries.length
    ? prevEntries[Math.max(0, Math.min(flowTrackSel, prevEntries.length - 1))]
    : null;
  const entries = fullAlbumEntries(al);
  flowEntries = entries;
  const note = flowNotePaletteOf(al);
  const noteCard = $('#flow-album .fa-card');
  const paperUnder = $('#fa-open-paper');
  if (paperUnder) {
    paperUnder.style.background = note.paper;
    paperUnder.style.setProperty('--fa-paper', note.paper);
    paperUnder.style.setProperty('--fa-paper-mid', note.strong);
    paperUnder.style.setProperty('--fa-paper-deep', note.line);
    paperUnder.dataset.band = note.bandId;
  }
  if (noteCard) {
    noteCard.dataset.band = note.bandId;
    noteCard.style.setProperty('--fa-band', note.bandColor);
    noteCard.style.setProperty('--fa-paper', note.paper);
    noteCard.style.setProperty('--fa-ink', note.ink);
    noteCard.style.setProperty('--fa-ink2', note.ink2);
    noteCard.style.setProperty('--fa-ink3', note.ink3);
    noteCard.style.setProperty('--fa-line', note.line);
    noteCard.style.setProperty('--fa-soft', note.soft);
    noteCard.style.setProperty('--fa-strong', note.strong);
    noteCard.style.setProperty('--fa-sticker', note.sticker);
  }
  const cur = queue[playIndex];
  if (preferCurrent) {
    const ci = entries.findIndex(e => e.local && cur && cur.id === e.local.id);
    const pi = entries.findIndex(e => e.local && e.local.source !== 'import');
    flowTrackSel = ci >= 0 ? ci : (pi >= 0 ? pi : 0);
  } else if (prevSel) {
    const sameEntry = (a, b) => {
      if (!a || !b) return false;
      if (a.local && b.local) return a.local.id === b.local.id;
      if (a.dlKey && b.dlKey) return a.dlKey === b.dlKey;
      return fullTitleNorm(a.title) === fullTitleNorm(b.title) && fullArtistNorm(a.artist) === fullArtistNorm(b.artist);
    };
    const hit = entries.findIndex(e => sameEntry(e, prevSel));
    if (hit >= 0) {
      flowTrackSel = hit;
    } else {
      const ci = entries.findIndex(e => e.local && cur && cur.id === e.local.id);
      const pi = entries.findIndex(e => e.local && e.local.source !== 'import');
      flowTrackSel = ci >= 0 ? ci : (pi >= 0 ? pi : 0);
    }
  }
  flowTrackSel = entries.length ? Math.max(0, Math.min(flowTrackSel, entries.length - 1)) : 0;
  const coverSeed = tracks[0] || (entries[0] && (entries[0].local || entries[0].apple)) || { album: al.name, title: al.name };
  $('#fa-cover').style.backgroundImage = al.cover ? `url("${al.cover}")` : 'none';
  $('#fa-cover').style.background = al.cover ? `center/cover url("${al.cover}")` : coverBg(coverSeed);
  $('#fa-title').textContent = al.name;
  const alYear = albumReleaseYear(al);
  const playable = entries.filter(e => e.local && e.local.source !== 'import').map(e => e.local);
  const dlCount = playable.filter(t => t.source !== 'netease').length;
  const metaBits = [al.artist || ''];
  if (alYear) metaBits.push(alYear);
  if (online) metaBits.push('网易云（元数据）');
  else if (albumIsMetaOnly(al)) {
    if (fullAlbumModeOn(al) && entries.length) {
      if (dlCount > 0 && dlCount < entries.length) metaBits.push(`已下载 ${dlCount}/${entries.length} 首`);
      else if (dlCount > 0) metaBits.push(`已下载全部 ${dlCount} 首`);
      else metaBits.push(shell ? '空壳专辑（仅元数据）' : '导入歌单（仅元数据）');
    } else {
      metaBits.push(shell ? '空壳专辑（仅元数据）' : '导入歌单（仅元数据）');
    }
  } else if (fullAlbumModeOn(al) && entries.length) {
    if (dlCount > 0 && dlCount < entries.length) metaBits.push(`已下载 ${dlCount}/${entries.length} 首`);
    else if (dlCount > 0) metaBits.push(`已下载全部 ${dlCount} 首`);
  }
  $('#fa-meta').textContent = metaBits.filter(Boolean).join(' · ');
  const play = $('#fa-play');
  play.disabled = playable.length === 0;
  play.textContent = online ? '通过网易云播放整张专辑' : (playable.length ? '播放整张专辑' : (imported ? '不含音源 · 点击曲目下载' : '暂无曲目'));
  const fullBtn = $('#fa-full');
  if (fullBtn) {
    const info = fullAlbumButtonInfo(al);
    fullBtn.classList.toggle('hidden', !info.show);
    fullBtn.textContent = info.text;
    fullBtn.disabled = !!info.disabled;
    fullBtn.classList.toggle('is-error', !!info.err);
  }
  const box = $('#fa-tracks');
  box.innerHTML = '';
  const makeRow = (e, i) => {
    const local = e.local;
    const isPlaying = !!(cur && local && cur.id === local.id);
    const missing = !local;
    const row = document.createElement('div');
    row.className = 'fa-row' + (isPlaying ? ' playing' : '') + (i === flowTrackSel ? ' selected' : '') + (missing ? ' missing' : '');
    row.style.animationDelay = Math.min(260, i * 22) + 'ms';
    row.innerHTML = `
      <span class="fa-no"></span>
      <span class="fa-t"></span>
      <span class="fa-d"></span>`;
    row.querySelector('.fa-no').textContent = isPlaying ? '•' : String(i + 1).padStart(2, '0');
    row.querySelector('.fa-t').textContent = e.title;
    const dEl = row.querySelector('.fa-d');
    if (missing) {
      if (e.dlKey) row.dataset.dlKey = e.dlKey;
      dEl.textContent = fullDlLabelForEntry(e);
      const st = e.dlKey ? fullDlState.get(e.dlKey) : null;
      if (st) {
        row.classList.add('dl-active');
        if (st.status === 'error') row.classList.add('dl-error');
      }
    } else {
      dEl.textContent = fmt(e.duration);
    }
    row.addEventListener('click', () => {
      if (missing) { downloadFullAlbumEntry(al, e); return; }
      if (local.source === 'import') return;
      flowTrackSel = i;
      if (!playAlbumEntry(al, entries, e, { surface: 'flow' })) {
        queue = playable.length ? playable : tracks;
        playIndex = 0;
        startTrack(local);
      }
      fillFlowAlbum(al);
    });
    if (!missing && local.source !== 'import') row.addEventListener('contextmenu', (ev) => { ev.preventDefault(); openProps(local); });
    return row;
  };
  const n = entries.length;
  if (!n) {
    const empty = document.createElement('div');
    empty.className = 'fa-empty';
    empty.textContent = albumIsMetaOnly(al) && !fullAlbumModeOn(al) ? '还没有下载这张专辑的曲目' : '这张专辑暂时没有曲目';
    box.appendChild(empty);
  } else if (n >= 5) {
    const cols = document.createElement('div');
    cols.className = 'fa-cols';
    const split = Math.floor(n / 2);
    [entries.slice(0, split), entries.slice(split)].forEach((part, ci) => {
      const col = document.createElement('div');
      col.className = 'fa-col';
      part.forEach((e, j) => col.appendChild(makeRow(e, ci === 0 ? j : split + j)));
      cols.appendChild(col);
    });
    box.appendChild(cols);
  } else {
    entries.forEach((e, i) => box.appendChild(makeRow(e, i)));
  }
}

function selectFlowTrack(i, scroll = true) {
  const al = flowPlayingAlbum;
  if (!al || !flowEntries.length) return;
  flowTrackSel = Math.max(0, Math.min(i, flowEntries.length - 1));
  $$('#fa-tracks .fa-row').forEach((row, idx) => row.classList.toggle('selected', idx === flowTrackSel));
  const row = $('#fa-tracks .fa-row.selected');
  if (scroll && row) row.scrollIntoView({ block: 'nearest' });
}

function playFlowSelection() {
  const al = flowPlayingAlbum;
  if (!al || !flowEntries.length) return;
  const e = flowEntries[flowTrackSel];
  if (!e) return;
  if (!e.local) { downloadFullAlbumEntry(al, e); return; }
  if (e.local.source === 'import') return;
  if (!playAlbumEntry(al, flowEntries, e, { surface: 'flow' })) return;
  fillFlowAlbum(al);
}

/* 从空白处进入封面流：指定了专辑就定位并翻开那张；否则落到当前播放的专辑（或墙上已选中的专辑），
   没在播放也没有选中时不固定跳到某一张。 */
function enterFlowFromBlank(al, opts = {}) {
  const albums = flowAlbums();
  if (!albums.length) return false;
  let target = al || null;
  if (!target) {
    const cur = queue[playIndex];
    if (cur) {
      const all = allAlbums();
      target = window.CatalogStore ? CatalogStore.findByTrack(all, cur)
        : (all.find(a => (a.tracks || []).some(t => t.id === cur.id)) || null);
    }
  }
  if (!target && albumSel >= 0) target = getAlbums()[albumSel] || null;
  if (!target) return false;
  const idx = albums.findIndex(a => String(a.key) === String(target.key));
  if (idx < 0) return false;
  const panel = $('#flow-album');
  if (document.body.classList.contains('card-open')) closeFlowCard(true);
  if (panel) {
    clearTimeout(panel._hideTimer);
    if (panel.classList.contains('wall-note')) resetFlowAlbumHost();
    if (!panel.classList.contains('hidden')) {
      panel.classList.add('hidden');
      panel.classList.remove('open', 'closing', 'flow-side');
    }
  }
  flowFlipKey = null;
  flowPlayingAlbum = null;
  flowTrackSel = 0;
  document.body.classList.remove('card-open');
  switchView('flow');
  flowAlbumIndex = idx;
  flowPos = idx;
  renderFlow();
  if (opts.flip !== false) {
    requestAnimationFrame(() => {
      const now = flowAlbums()[flowAlbumIndex];
      if (now && String(now.key) === String(target.key) && !flowFlipKey) toggleFlowFlip(target);
    });
  }
  return true;
}
window.__enterFlowFromBlank = enterFlowFromBlank;

$('#fa-close').addEventListener('click', closeFlowAlbum);
$('#flow-album').addEventListener('click', (e) => {
  if (e.target.closest('.fa-card')) return;
  const panel = $('#flow-album');
  /* 从墙上点开的便签：点卡片外的空白处 = 进入封面流并翻开这张专辑 */
  if (panel.classList.contains('wall-note') && flowPlayingAlbum) {
    enterFlowFromBlank(flowPlayingAlbum);
    return;
  }
  closeFlowAlbum();
});
$('#fa-full').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!flowPlayingAlbum) return;
  toggleFullAlbumMode(flowPlayingAlbum);
});
$('#fa-play').addEventListener('click', () => {
  const al = flowPlayingAlbum;
  if (!al) return;
  const entries = flowEntries.length ? flowEntries : fullAlbumEntries(al);
  const playable = entries.filter(e => e.local && e.local.source !== 'import').map(e => e.local);
  if (!playable.length) return;
  flowTrackSel = 0;
  queue = playable; playIndex = 0;
  startTrack(playable[0]);
  fillFlowAlbum(al);
});

/* ================= 便签底下藏着的专辑杂志详情页 ================= */
let albumPaperAlbum = null;
let paperEditing = false;
const paperNotesMem = new Map();

function paperLongDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分 ${String(s).padStart(2, '0')} 秒`;
}
function paperClock(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}
function paperSetText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text == null ? '' : String(text);
}
function paperSetTwoLines(el, l1, l2) {
  if (!el) return;
  el.replaceChildren(document.createTextNode(l1), document.createElement('br'), document.createTextNode(l2));
}
function paperTitleParts(name) {
  const s = String(name || '未命名专辑').replace(/\s+/g, ' ').trim() || '未命名专辑';
  const words = s.split(' ').filter(Boolean);
  if (words.length === 2) return words;
  if (words.length > 2) {
    let best = 1, bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' ').length;
      const b = words.slice(i).join(' ').length;
      const d = Math.abs(a - b);
      if (d < bestDiff) { bestDiff = d; best = i; }
    }
    return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
  }
  const chars = Array.from(s);
  if (chars.length >= 4 && chars.length <= 30 && /[\u3400-\u9fff]/.test(s)) {
    const mid = Math.ceil(chars.length / 2);
    const isCJK = ch => /[\u3400-\u9fff]/.test(ch);
    let cut = 0;
    for (let i = 2; i <= chars.length - 2; i++) {
      if (isCJK(chars[i - 1]) === isCJK(chars[i])) continue;
      if (!cut || Math.abs(i - mid) < Math.abs(cut - mid)) cut = i;
    }
    if (!cut) cut = mid;
    return [chars.slice(0, cut).join(''), chars.slice(cut).join('')];
  }
  return [s];
}
function paperRenderTitle(el, name) {
  if (!el) return;
  const parts = paperTitleParts(name);
  el.textContent = '';
  parts.forEach((part, idx) => {
    const sp = document.createElement('span');
    sp.className = 'line ' + (parts.length > 1 ? (idx === parts.length - 1 ? 't-red' : 't-black') : 't-only');
    sp.textContent = part;
    if (parts.length === 1) sp.style.whiteSpace = 'normal';
    el.appendChild(sp);
  });
}
function paperArtistBits(artist) {
  const s = String(artist || '未知艺术家').replace(/\s+/g, ' ').trim() || '未知艺术家';
  const hasCJK = /[\u3400-\u9fff]/.test(s);
  const hasLat = /[A-Za-z]/.test(s);
  if (!hasCJK || !hasLat) return { main: s, alt: '', lang: hasCJK ? 'cjk' : 'lat' };
  const tokens = s.replace(/[\/·|]/g, ' ').split(' ').filter(Boolean);
  const cjk = [], lat = [];
  const typeOf = t => /[\u3400-\u9fff]/.test(t) ? 'cjk' : (/[A-Za-z]/.test(t) ? 'lat' : '');
  let cur = '', curType = '';
  for (const t of tokens) {
    const ty = typeOf(t) || curType || 'lat';
    if (cur && ty === curType) cur += (ty === 'lat' ? ' ' : '') + t;
    else {
      if (cur) (curType === 'cjk' ? cjk : lat).push(cur);
      cur = t; curType = ty;
    }
  }
  if (cur) (curType === 'cjk' ? cjk : lat).push(cur);
  if (cjk.length && lat.length) return { main: cjk.join(' '), alt: lat.join(' '), lang: 'cjk' };
  return { main: cjk.length ? cjk.join(' ') : lat.join(' '), alt: '', lang: cjk.length ? 'cjk' : 'lat' };
}
function paperTitleTextWidth(el) {
  if (!el) return 0;
  const kids = [...el.children];
  if (!kids.length) {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r.getBoundingClientRect().width || el.scrollWidth || 0;
  }
  let minL = Infinity, maxR = -Infinity;
  kids.forEach((k) => {
    const r = document.createRange();
    r.selectNodeContents(k);
    const rect = r.getBoundingClientRect();
    if (rect.width || rect.height) { minL = Math.min(minL, rect.left); maxR = Math.max(maxR, rect.right); }
  });
  return Number.isFinite(minL) ? Math.max(0, maxR - minL) : (el.scrollWidth || 0);
}
function paperFitPulledTitle() {
  const panel = $('#album-paper');
  const el = $('#pull-title');
  const copy = el ? el.closest('.pull-copy') : null;
  if (!panel || !el || !copy || !panel.classList.contains('pulled')) return;
  el.style.fontSize = '';
  el.classList.remove('wrap');
  const cs = getComputedStyle(copy);
  const availW = Math.max(24, copy.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0));
  const availH = Math.max(24, copy.clientHeight * .43);
  const baseSize = parseFloat(getComputedStyle(el).fontSize) || 78;
  let size = baseSize;
  let guard = 0;
  while ((paperTitleTextWidth(el) > availW + 1 || el.scrollHeight > availH) && size > 14 && guard++ < 22) {
    size *= .92;
    el.style.fontSize = size + 'px';
  }
  /* 长标题不缩成看不清的小字：改为自动换行，按高度重新适配 */
  if (size < 42) {
    el.classList.add('wrap');
    el.style.fontSize = '';
    size = baseSize;
    guard = 0;
    while ((paperTitleTextWidth(el) > availW + 1 || el.scrollHeight > availH) && size > 16 && guard++ < 40) {
      size *= .93;
      el.style.fontSize = size + 'px';
    }
  }
}
function paperFitMagTitle() {
  const panel = $('#album-paper');
  const el = $('#mag-title');
  const row = el ? el.closest('.mag-title-row') : null;
  if (!panel || !el || !row || !panel.classList.contains('unfolded')) return;
  el.style.fontSize = '';
  const side = row.querySelector('.mag-title-side');
  const gap = Math.max(10, row.clientWidth * .01852);
  const avail = Math.max(140, row.clientWidth - (side ? side.offsetWidth : 0) - gap);
  let size = parseFloat(getComputedStyle(el).fontSize) || 300;
  let guard = 0;
  while (paperTitleTextWidth(el) > avail && size > 38 && guard++ < 24) {
    size *= .93;
    el.style.fontSize = size + 'px';
  }
}
function paperFitMagArtist() {
  const panel = $('#album-paper');
  const el = $('#mag-artist-main');
  const row = el ? el.closest('.mag-artist-row') : null;
  if (!panel || !el || !row || !panel.classList.contains('unfolded')) return;
  el.style.fontSize = '';
  const alt = row.querySelector('.mag-artist-alt');
  const gap = Math.max(8, row.clientWidth * .01667);
  const altW = alt && alt.style.display !== 'none' ? alt.offsetWidth : 0;
  const avail = Math.max(80, row.clientWidth - altW - gap);
  let size = parseFloat(getComputedStyle(el).fontSize) || 96;
  let guard = 0;
  while (paperTitleTextWidth(el) > avail && size > 24 && guard++ < 20) {
    size *= .92;
    el.style.fontSize = size + 'px';
  }
}
function paperCollectionEntry(al) {
  return (settings.albumCollection || []).find(e => e && e.key === al.key) || null;
}
function paperNoText(al) {
  const col = paperCollectionEntry(al);
  return col ? 'NO.' + pad3(col.no) : 'NO.—';
}
function syncAlbumPaperCollect() {
  const al = albumPaperAlbum;
  const btn = $('#paper-collect');
  if (!al || !btn) return;
  const on = isCollected(al.key);
  btn.textContent = on ? '已收藏 ✓' : '收藏专辑';
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}
function markAlbumPaperPlaying() {
  const al = albumPaperAlbum;
  if (!al) return;
  const cur = queue[playIndex];
  $$('#paper-tracks .paper-track').forEach((row, i) => {
    const e = paperEntries[i];
    const on = !!(cur && e && e.local && cur.id === e.local.id);
    row.classList.toggle('playing', on);
    const no = row.querySelector('.pt-no');
    if (no) no.textContent = on ? '▶' : String(i + 1).padStart(2, '0');
  });
}
function updatePaperCountsDisplay(al, entries) {
  if (!al) return;
  const meta = paperMetaOf(al);
  const n = entries.length;
  const totalDur = entries.reduce((s, e) => s + (Number(e.duration) || 0), 0);
  const clock = paperClock(totalDur);
  const year = albumReleaseYear(al) || '—';
  paperSetText('mag-track-meta', `TOTAL — ${n} TRACKS / ${clock}`);
  paperSetText('mag-side-num', String(n).padStart(2, '0'));
  paperSetText('mag-stat-n', String(n));
  paperSetText('mag-stat-runtime', clock);
  paperSetText('mag-n', `${n} 首`);
  paperSetText('mag-runtime', clock);
  paperSetText('pull-meta', `${year} · ${n} TRACKS · ${clock}`);
  const facts = $('#paper-facts-list');
  if (facts) {
    facts.querySelectorAll('div').forEach((row) => {
      const dt = row.querySelector('dt');
      const dd = row.querySelector('dd');
      if (!dt || !dd) return;
      const k = dt.textContent || '';
      if (k.includes('曲目')) dd.textContent = `${n} 首`;
      if (k.includes('时长')) dd.textContent = clock;
    });
  }
  const archiveLabel = meta.online ? 'ONLINE ARCHIVE' : (meta.imported ? 'IMPORTED ARCHIVE' : 'LOCAL ARCHIVE');
  paperSetTwoLines($('#mag-arch-sub'), `${archiveLabel} — ${year}`, `${n} TRACKS / ${clock} / ${meta.quality}`);
  paperSetTwoLines($('#mag-side-sub'), `TRACKS / ${clock}`, `${archiveLabel} — ${paperNoText(al)}`);
}
function renderAlbumPaperTracks(al) {
  const box = $('#paper-tracks');
  if (!box) return;
  box.innerHTML = '';
  const entries = fullAlbumEntries(al);
  paperEntries = entries;
  const online = fullAlbumIsOnline(al);
  const fullBtn = $('#paper-full');
  if (fullBtn) {
    const info = fullAlbumButtonInfo(al);
    fullBtn.classList.toggle('hidden', !info.show);
    fullBtn.textContent = info.text;
    fullBtn.disabled = !!info.disabled;
    fullBtn.classList.toggle('is-error', !!info.err);
  }
  const playBtn = $('#paper-play');
  if (playBtn) {
    const playable = entries.filter(e => e.local && e.local.source !== 'import').map(e => e.local);
    playBtn.disabled = playable.length === 0;
    playBtn.textContent = playable.length ? '▶ 播放整张' : (albumIsMetaOnly(al) ? '不含音源 · 点击下载' : '暂无曲目');
  }
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'paper-empty';
    empty.textContent = albumIsMetaOnly(al) && !fullAlbumModeOn(al) ? '还没有下载这张专辑的曲目' : '这张专辑暂时没有曲目';
    box.appendChild(empty);
  } else {
    entries.forEach((e, i) => {
      const t = e.local;
      const missing = !t;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'paper-track' + (missing ? ' missing' : '');
      row.dataset.idx = String(i);
      const no = document.createElement('span'); no.className = 'pt-no'; no.textContent = String(i + 1).padStart(2, '0');
      const wrap = document.createElement('span'); wrap.className = 'pt-main';
      const title = document.createElement('span'); title.className = 'pt-title'; title.textContent = e.title;
      wrap.appendChild(title);
      const dur = document.createElement('span'); dur.className = 'pt-dur';
      if (missing) {
        if (e.dlKey) row.dataset.dlKey = e.dlKey;
        dur.textContent = fullDlLabelForEntry(e);
        const st = e.dlKey ? fullDlState.get(e.dlKey) : null;
        if (st) { row.classList.add('dl-active'); if (st.status === 'error') row.classList.add('dl-error'); }
      } else {
        if (t.source === 'import') row.classList.add('meta-only');
        dur.textContent = fmt(e.duration);
      }
      row.append(no, wrap, dur);
      row.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (missing) { downloadFullAlbumEntry(al, e); return; }
        if (t.source === 'import') return;
        if (!playAlbumEntry(al, entries, e, { surface: 'paper' })) return;
        markAlbumPaperPlaying();
        if (flowPlayingAlbum && String(flowPlayingAlbum.key) === String(al.key) && !$('#flow-album').classList.contains('hidden')) fillFlowAlbum(flowPlayingAlbum);
      });
      if (!missing && !online && t.source !== 'import') row.addEventListener('contextmenu', (ev) => { ev.preventDefault(); openProps(t); });
      box.appendChild(row);
    });
  }
  updatePaperCountsDisplay(al, entries);
  markAlbumPaperPlaying();
}
function paperAlbumKey(al) {
  return String((al && (al.key || ((al.name || '') + '|' + (al.artist || '')))) || '');
}
function paperMetaOf(al) {
  const tracks = al.tracks || [];
  const online = (al.sources || []).includes('netease') && al.primarySource === 'netease';
  const imported = !!(tracks[0] && tracks[0].source === 'import');
  const year = albumReleaseYear(al) || '—';
  const n = tracks.length;
  const totalDur = tracks.reduce((s, t) => s + (Number(t.duration) || 0), 0);
  const durText = paperLongDuration(totalDur);
  const artist = al.artist || '未知艺术家';
  const codecLabel = c => {
    const s = String(c || '').trim();
    if (!s) return '';
    if (/^MPEG[-\s]*1.*layer[-\s]*3$/i.test(s) || /^MP3$/i.test(s)) return 'MP3';
    if (/^MPEG[-\s]*4/i.test(s) || /^AAC/i.test(s)) return 'AAC';
    if (/^MPEG/i.test(s)) return 'MPEG';
    if (/^WavPack/i.test(s)) return 'WV';
    if (/^Apple\s*Lossless/i.test(s)) return 'ALAC';
    if (/^Free\s*Lossless/i.test(s)) return 'FLAC';
    return s;
  };
  const codecs = [...new Set(tracks.map(t => codecLabel(t.codec)).filter(Boolean))];
  const lossless = codecs.some(c => /ALAC|FLAC|APE|WAV|WavPack|DSD/i.test(c));
  const quality = codecs.length ? `${codecs.join(' / ')}${lossless ? ' · 无损' : ''}` : (online ? '在线引用' : (imported ? '仅元数据' : '未知'));
  const sourceLabel = online ? '网易云音乐（元数据引用）' : (imported ? '导入歌单（仅元数据）' : '本地曲库');
  return { tracks, online, imported, year, n, totalDur, durText, artist, codecs, lossless, quality, sourceLabel };
}
/* Apple Music 编辑介绍通常带 HTML（<p>/<br>/<b>），用 DOMParser 清成纯文本 */
function paperCleanText(raw) {
  const src = String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n\n');
  let text = '';
  try {
    const doc = new DOMParser().parseFromString(src, 'text/html');
    text = (doc.body && doc.body.textContent) || '';
  } catch {
    text = src.replace(/<[^>]+>/g, '');
  }
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
function paperExtractNotes(notes) {
  if (!notes) return '';
  if (typeof notes === 'string') return paperCleanText(notes);
  if (Array.isArray(notes)) return notes.map(paperCleanText).filter(Boolean).join('\n\n');
  if (typeof notes === 'object') return paperCleanText(String(notes.standard || notes.short || ''));
  return '';
}
function paperAppendStoryPara(story, txt) {
  const s = String(txt || '').trim();
  if (!s) return;
  const p = document.createElement('p');
  p.textContent = s;
  story.appendChild(p);
}
function refreshPaperQuotes() {
  const story = $('#paper-story');
  if (!story) return;
  const base = (story.innerText || story.textContent || '').replace(/\s+/g, ' ').trim();
  const sentences = (base.match(/[^。！？!?]+[。！？!?]?/g) || []).map(s => s.trim()).filter(s => s.length >= 8);
  let q = sentences.find(s => s.length >= 18 && s.length <= 58) || sentences.find(s => s.length >= 10) || base;
  if (!q) q = `《${$('#mag-artist') ? $('#mag-artist').textContent : '未知艺术家'}》的聆听档案`;
  if (q.length > 72) q = q.slice(0, 71).trim() + '…';
  const short = q.length > 44 ? q.slice(0, 43).trim() + '…' : q;
  const yearEl = $('#mag-year');
  const year = yearEl ? yearEl.textContent : '—';
  paperSetText('paper-quote', q);
  paperSetText('paper-quote-cite', `— EDITORIAL NOTE / ${year}`);
  paperSetText('pull-quote', `「${short}」`);
}
function renderPaperAppleStory(text, creditText = 'EDITORIAL NOTES · APPLE MUSIC') {
  const story = $('#paper-story');
  if (!story) return;
  const clean = paperCleanText(text);
  if (!clean) return;
  story.innerHTML = '';
  story.dataset.source = 'apple';
  clean.split(/\n+/).map(x => x.trim()).filter(Boolean).forEach(para => paperAppendStoryPara(story, para));
  paperSetText('paper-story-source', creditText);
  refreshPaperQuotes();
}
function renderPaperFallbackStory(al, meta) {
  const story = $('#paper-story');
  if (!story) return;
  const { tracks, year, n, durText, artist, codecs, lossless, quality, sourceLabel, online } = meta;
  story.innerHTML = '';
  delete story.dataset.source;
  paperAppendStoryPara(story, `据平行杂志档案记载，《${al.name}》由${artist}署名，发行年份为 ${year} 年，全篇收录 ${n} 首曲目，总时长约 ${durText}。这张专辑被归入「${sourceLabel}」，以${quality}的规格保存在当前的聆听档案中。`);
  if (n >= 2) {
    const first = tracks[0].title;
    const last = tracks[n - 1].title;
    const mid = n >= 3 ? tracks[Math.floor(n / 2)].title : '';
    paperAppendStoryPara(story, `唱片的叙事从开篇《${first}》展开，一路行至收梢的《${last}》${mid ? `，中段以《${mid}》作为转向的轴心` : ''}。曲序并非简单的排列，而是一条从起笔到落款的完整弧线，值得从头到尾连续聆听。`);
  }
  paperAppendStoryPara(story, `在声音质感方面，${codecs.length ? `当前版本包含 ${codecs.join(' / ')} 编码${lossless ? '，属于无损规格' : ''}。` : `${online ? '当前条目为在线引用，播放音质取决于平台可用规格。' : '当前条目没有记录编码信息。'}`}作为 ${year} 年音乐版图的一枚切片，《${al.name}》既保留了那个时期的制作趣味，也为今天的重听留下了清晰的坐标。`);
  paperSetText('paper-story-source', 'PARALLEL ARCHIVE · EDITORIAL');
  refreshPaperQuotes();
}
function paperCustomDesc(al) {
  const map = settings.albumDescriptions;
  if (!map || typeof map !== 'object') return '';
  const v = map[paperAlbumKey(al)];
  return typeof v === 'string' ? v.trim() : '';
}
function renderPaperCustomStory(text) {
  const story = $('#paper-story');
  if (!story) return;
  const clean = paperCleanText(text);
  if (!clean) return;
  story.innerHTML = '';
  story.dataset.source = 'custom';
  clean.split(/\n+/).map(x => x.trim()).filter(Boolean).forEach(para => paperAppendStoryPara(story, para));
  paperSetText('paper-story-source', "EDITOR'S NOTE · 已手动编辑");
  refreshPaperQuotes();
}
function savePaperDescription(text) {
  const al = albumPaperAlbum;
  if (!al) return;
  const key = paperAlbumKey(al);
  const clean = String(text || '').replace(/\u00a0/g, ' ').trim();
  if (!settings.albumDescriptions || typeof settings.albumDescriptions !== 'object') settings.albumDescriptions = {};
  if (clean) settings.albumDescriptions[key] = clean;
  else delete settings.albumDescriptions[key];
  try { window.api.setSettings(settings); } catch {}
}
function setPaperEditing(on) {
  const story = $('#paper-story');
  const btn = $('#paper-edit-desc');
  if (!story || !btn) return;
  if (on) {
    if (paperEditing) return;
    paperEditing = true;
    story.contentEditable = 'true';
    story.spellcheck = false;
    btn.textContent = '保存描述';
    try { story.focus(); } catch {}
    return;
  }
  if (!paperEditing) return;
  paperEditing = false;
  btn.textContent = '编辑描述';
  const al = albumPaperAlbum;
  const text = (story.innerText || story.textContent || '').replace(/\u00a0/g, ' ').trim();
  story.contentEditable = 'false';
  if (!al) return;
  savePaperDescription(text);
  if (text) {
    renderPaperCustomStory(text);
  } else {
    const localNotes = paperExtractNotes(al.notes);
    if (localNotes) {
      const fromApple = !!(al.notes && typeof al.notes === 'object');
      renderPaperAppleStory(localNotes, fromApple ? 'EDITORIAL NOTES · APPLE MUSIC' : 'EDITORIAL NOTES');
    } else {
      const meta = paperMetaOf(al);
      renderPaperFallbackStory(al, meta);
      loadPaperAppleNotes(al);
    }
  }
}
function loadPaperAppleNotes(al) {
  const pkey = paperAlbumKey(al);
  if (!pkey) return;
  if (paperNotesMem.has(pkey)) {
    const saved = paperNotesMem.get(pkey);
    if (saved) renderPaperAppleStory(saved);
    return;
  }
  if (!window.api || typeof window.api.amAlbumNotes !== 'function') return;
  const ap = al.apple || {};
  let appleId = ap.collectionId || null;
  let storefront = ap.storefront || null;
  if (!appleId) {
    const at = (al.tracks || []).find(t => t && t.source === 'apple');
    if (at) { appleId = at.albumId || at.containerId || null; storefront = at.storefront || null; }
  }
  Promise.resolve()
    .then(() => window.api.amAlbumNotes({ name: al.name, artist: al.artist, appleId, storefront }))
    .then((res) => {
      const text = paperExtractNotes(res && res.notes);
      if (!text) { paperNotesMem.set(pkey, null); return; }
      paperNotesMem.set(pkey, text);
      if (!albumPaperAlbum || paperAlbumKey(albumPaperAlbum) !== pkey) return;
      if (paperEditing || paperCustomDesc(albumPaperAlbum)) return;
      if ($('#album-paper').classList.contains('hidden')) return;
      renderPaperAppleStory(text);
    })
    .catch(() => {});
}
function paperFillFacts(al, meta) {
  const facts = $('#paper-facts-list');
  if (!facts) return;
  facts.innerHTML = '';
  const rows = [
    ['ARTIST / 艺人', meta.artist],
    ['RELEASED / 发行', String(meta.year)],
    ['TRACKS / 曲目', `${meta.n} 首`],
    ['RUNTIME / 时长', paperClock(meta.totalDur)],
    ['QUALITY / 音质', meta.quality],
    ['SOURCE / 来源', meta.sourceLabel]
  ];
  rows.forEach(([k, v]) => {
    const row = document.createElement('div');
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    row.append(dt, dd);
    facts.appendChild(row);
  });
}
function applyPaperContent(al) {
  const panel = $('#album-paper');
  if (!panel) return;
  const meta = paperMetaOf(al);
  const note = flowNotePaletteOf(al);
  panel.style.setProperty('--pull-bg', note.paper);
  panel.style.setProperty('--pull-ink', note.ink);
  const now = new Date();
  const dateDot = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
  const year = meta.year;
  const noText = paperNoText(al);
  const clock = paperClock(meta.totalDur);
  const artist = meta.artist;
  const title = al.name || '未命名专辑';
  const archiveLabel = meta.online ? 'ONLINE ARCHIVE' : (meta.imported ? 'IMPORTED ARCHIVE' : 'LOCAL ARCHIVE');

  paperSetText('pull-issue', `THE FACE OF ${year}`);
  paperSetText('pull-date', `ISSUE 01 / ${dateDot}`);
  paperRenderTitle($('#pull-title'), title);
  paperSetText('pull-artist', artist);
  paperSetText('pull-meta', `${year} · ${meta.n} TRACKS · ${clock}`);
  const fmtShort = meta.codecs[0] || (meta.online ? 'ONLINE' : (meta.imported ? 'META' : 'ARCHIVE'));
  paperSetText('pull-source', `${meta.online ? 'ONLINE REFERENCE' : meta.imported ? 'METADATA ONLY' : 'LOCAL ARCHIVE'} / ${fmtShort}`);
  paperSetText('pull-no', noText);

  paperSetText('mag-date', dateDot);
  paperSetText('mag-feature-sub', `THE FACE OF ${year} / ${artist}`);
  paperRenderTitle($('#mag-title'), title);
  paperSetText('mag-side-num', String(meta.n).padStart(2, '0'));
  paperSetTwoLines($('#mag-side-sub'), `TRACKS / ${clock}`, `${archiveLabel} — ${noText}`);
  paperSetText('mag-artist', artist);
  paperSetText('mag-year', String(year));
  paperSetText('mag-n', `${meta.n} 首`);
  paperSetText('mag-runtime', clock);
  paperSetText('mag-format', meta.quality);

  const parts = paperArtistBits(artist);
  const main = $('#mag-artist-main');
  if (main) { main.textContent = parts.main; main.dataset.lang = parts.lang; }
  const alt = $('#mag-artist-alt');
  if (alt) { alt.textContent = parts.alt; alt.style.display = parts.alt ? '' : 'none'; }

  const deck = $('#mag-deck');
  if (deck) {
    deck.textContent = '';
    deck.append(document.createTextNode(`${meta.n} 首作品，${clock}：`), document.createElement('br'));
    const mark = document.createElement('mark');
    mark.textContent = `${artist} 的《${title}》`;
    deck.append(mark, document.createTextNode(`，${year} 年发行。`));
  }
  paperSetText('mag-byline', `BY ${artist} / ${year} / ${meta.quality} / ${meta.online ? 'ONLINE' : meta.imported ? 'IMPORT' : 'LOCAL'} / ${noText}`);
  paperSetText('mag-stat-n', String(meta.n));
  paperSetText('mag-stat-runtime', clock);
  paperSetText('mag-track-meta', `TOTAL — ${meta.n} TRACKS / ${clock}`);

  const seed = (al.tracks && al.tracks[0]) || { album: al.name, title: al.name };
  const magCover = $('#mag-cover');
  if (magCover) {
    if (al.cover) {
      magCover.style.backgroundImage = `url("${al.cover}")`;
      magCover.style.backgroundSize = 'cover';
      magCover.style.backgroundPosition = 'center';
      magCover.style.backgroundRepeat = 'no-repeat';
      magCover.style.backgroundColor = '';
    } else {
      magCover.style.backgroundImage = '';
      magCover.style.background = coverBg(seed);
    }
  }
  const pullCover = $('#paper-cover');
  if (pullCover) {
    pullCover.style.backgroundColor = note.paper;
    if (al.cover) {
      pullCover.style.backgroundImage = `url("${al.cover}")`;
      pullCover.style.backgroundSize = 'contain';
      pullCover.style.backgroundPosition = 'center';
      pullCover.style.backgroundRepeat = 'no-repeat';
    } else {
      pullCover.style.backgroundImage = '';
      pullCover.style.background = coverBg(seed);
      pullCover.style.backgroundSize = 'cover';
    }
  }

  paperFillFacts(al, meta);
  paperSetText('mag-cred-year', `${year} / STEREO`);
  paperSetText('mag-arch-no', noText);
  paperSetTwoLines($('#mag-arch-sub'), `${archiveLabel} — ${year}`, `${meta.n} TRACKS / ${clock} / ${meta.quality}`);
  paperSetText('mag-cat', noText);
  paperSetText('mag-edition', `${meta.online ? 'ONLINE REFERENCE' : meta.imported ? 'METADATA ONLY' : 'LOCAL ARCHIVE'} — ${year}`);
  paperSetText('mag-master', meta.quality ? `${meta.quality} — STEREO` : 'STEREO');
  paperSetText('mag-foot-date', `ISSUE 01 / ${dateDot}`);

  /* 自己改过的描述优先；其次是现成的编辑介绍（Apple Music 导入）；都没有就先显示档案文案，再异步取 Apple Music 介绍，取不到保持现状 */
  const customDesc = paperCustomDesc(al);
  const localNotes = paperExtractNotes(al.notes);
  if (customDesc) {
    renderPaperCustomStory(customDesc);
  } else if (localNotes) {
    const fromApple = !!(al.notes && typeof al.notes === 'object');
    renderPaperAppleStory(localNotes, fromApple ? 'EDITORIAL NOTES · APPLE MUSIC' : 'EDITORIAL NOTES');
  } else {
    renderPaperFallbackStory(al, meta);
    loadPaperAppleNotes(al);
  }

  const removeBtn = $('#paper-remove');
  if (removeBtn) removeBtn.classList.remove('hidden');
  syncAlbumPaperCollect();
  renderAlbumPaperTracks(al);
}
function openAlbumPaper(al) {
  if (!al) return;
  const panel = $('#album-paper');
  if (!panel) return;
  if (paperEditing) setPaperEditing(false);
  albumPaperAlbum = al;
  applyPaperContent(al);
  const note = flowNotePaletteOf(al);
  const underSheet = $('#fa-open-paper');
  if (underSheet) {
    underSheet.style.background = note.paper;
    underSheet.style.setProperty('--fa-paper', note.paper);
    underSheet.style.setProperty('--fa-paper-mid', note.strong);
    underSheet.style.setProperty('--fa-paper-deep', note.line);
  }
  panel.classList.remove('hidden', 'open', 'unfolded', 'unfolding', 'from-corner');
  panel.classList.add('pulled');
  clearTimeout(panel._hideTimer);
  clearTimeout(panel._unfoldTimer);
  clearTimeout(panel._fitTimer);
  clearTimeout(panel._stampTimer);
  const oldStamp = panel.querySelector('.paper-ticket-stamp');
  if (oldStamp) oldStamp.classList.remove('show');
  document.body.classList.add('paper-open');
  const corner = $('#fa-open-paper');
  const frame = panel.querySelector('.paper-frame');
  const cr = corner && corner.getClientRects().length ? corner.getBoundingClientRect() : null;
  if (cr && frame) {
    const fr = frame.getBoundingClientRect();
    const dx = (cr.left + cr.width / 2) - (fr.left + fr.width / 2);
    const dy = (cr.top + cr.height / 2) - (fr.top + fr.height / 2);
    panel.style.setProperty('--paper-fx', dx.toFixed(1) + 'px');
    panel.style.setProperty('--paper-fy', dy.toFixed(1) + 'px');
    panel.classList.add('from-corner');
    void panel.offsetWidth;
    panel.classList.remove('from-corner');
    panel.classList.add('open');
  } else {
    void panel.offsetWidth;
    panel.classList.add('open');
  }
  setTimeout(() => {
    paperFitPulledTitle();
    refreshPaperQuotes();
  }, 40);
}
function unfoldAlbumPaper() {
  const panel = $('#album-paper');
  if (!panel || panel.classList.contains('hidden') || panel.classList.contains('unfolded')) return;
  if (paperEditing) setPaperEditing(false);
  const frame = panel.querySelector('.paper-frame');
  const before = frame ? frame.getBoundingClientRect() : null;
  panel.classList.remove('pulled', 'unfolding');
  panel.classList.add('unfolded');
  if (frame && before) {
    const after = frame.getBoundingClientRect();
    if (after.width > 0 && after.height > 0) {
      const sx = before.width / after.width;
      const sy = before.height / after.height;
      const dx = (before.left + before.width / 2) - (after.left + after.width / 2);
      const dy = (before.top + before.height / 2) - (after.top + after.height / 2);
      panel.style.setProperty('--paper-unfold-from', `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`);
    }
    void frame.offsetWidth;
  }
  panel.classList.add('unfolding');
  clearTimeout(panel._unfoldTimer);
  panel._unfoldTimer = setTimeout(() => panel.classList.remove('unfolding'), 540);
  const sheet = panel.querySelector('.paper-sheet');
  if (sheet) sheet.scrollTop = 0;
  clearTimeout(panel._fitTimer);
  panel._fitTimer = setTimeout(() => {
    if (!panel.classList.contains('unfolded')) return;
    paperFitMagTitle();
    paperFitMagArtist();
  }, 460);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (!panel.classList.contains('unfolded')) return;
      paperFitMagTitle();
      paperFitMagArtist();
    }).catch(() => {});
  }
}
function closeAlbumPaper(immediate = false) {
  const panel = $('#album-paper');
  if (!panel || panel.classList.contains('hidden')) return;
  if (paperEditing) setPaperEditing(false);
  clearTimeout(panel._unfoldTimer);
  clearTimeout(panel._fitTimer);
  panel.classList.remove('open');
  document.body.classList.remove('paper-open');
  clearTimeout(panel._hideTimer);
  if (immediate) {
    panel.classList.remove('pulled', 'unfolded', 'unfolding', 'from-corner');
    panel.classList.add('hidden');
  } else {
    /* 淡出期间保留抽出/折开形态，避免半尺寸收起时闪一下完整内容 */
    panel._hideTimer = setTimeout(() => {
      panel.classList.add('hidden');
      panel.classList.remove('pulled', 'unfolded', 'unfolding', 'from-corner');
    }, 220);
  }
  albumPaperAlbum = null;
}
/* ================= Ticket gallery ================= */
function ensureTickets() {
  if (Array.isArray(settings.albumTickets)) return;
  settings.albumTickets = [];
  try { window.api.setSettings(settings); } catch {}
}
function ticketEntries() {
  const albums = new Map(getAlbums().map(a => [a.key, a]));
  const list = [];
  (settings.albumTickets || []).forEach(e => {
    if (!e || !e.key) return;
    const al = albums.get(e.key);
    if (al) list.push({ al, entry: e });
  });
  list.sort((a, b) => ((Number(a.entry.no) || 0) - (Number(b.entry.no) || 0)) || ((Number(a.entry.addedAt) || 0) - (Number(b.entry.addedAt) || 0)));
  return list;
}
function isTicket(key) {
  return (settings.albumTickets || []).some(e => e && e.key === key);
}
function toggleAlbumTicket(al) {
  if (!al) return null;
  ensureTickets();
  const arr = settings.albumTickets.slice();
  const idx = arr.findIndex(e => e && e.key === al.key);
  let added = false, no = 0;
  if (idx >= 0) {
    arr.splice(idx, 1);
  } else {
    no = arr.reduce((m, e) => Math.max(m, Number(e && e.no) || 0), 0) + 1;
    arr.push({ key: al.key, no, addedAt: Date.now() });
    added = true;
  }
  settings.albumTickets = arr;
  try { window.api.setSettings(settings); } catch {}
  if (currentView === 'ticket') renderTicket();
  return { added, no };
}
function ticketCardHtml() {
  return '<div class="paper-pull">' +
    '<div class="pull-copy">' +
      '<div class="pull-topline"><span class="pull-issue"></span><span class="pull-date"></span></div>' +
      '<header class="pull-masthead"><span class="pull-mark"></span><h1>PARALLEL</h1></header>' +
      '<div class="pull-kicker-row"><span class="pull-kicker">FEATURE — 唱片特辑</span><span class="pull-vol">VOL. 01</span></div>' +
      '<div class="pull-title"><span>—</span></div>' +
      '<div class="pull-deck"><span class="pull-artist">—</span><em class="pull-meta">—</em></div>' +
      '<div class="pull-quote"><b>EDITORIAL / 唱片特辑</b><span class="pull-quote-text">—</span></div>' +
      '<div class="pull-facts"><span class="pull-source">—</span><span class="num pull-no">NO.—</span></div>' +
    '</div>' +
    '<div class="pull-photo"><div class="ticket-cover"></div></div>' +
  '</div>';
}
function ticketQuoteFor(al, meta) {
  let base = paperCustomDesc(al) || paperExtractNotes(al.notes);
  if (!base) {
    base = `据平行杂志档案记载，《${al.name}》由${meta.artist}署名，发行年份为 ${meta.year} 年，全篇收录 ${meta.n} 首曲目，总时长约 ${meta.durText}。这张专辑被归入「${meta.sourceLabel}」，以${meta.quality}的规格保存在当前的聆听档案中。`;
  }
  base = base.replace(/\s+/g, ' ').trim();
  const sentences = (base.match(/[^。！？!?]+[。！？!?]?/g) || []).map(s => s.trim()).filter(s => s.length >= 8);
  let q = sentences.find(s => s.length >= 18 && s.length <= 58) || sentences.find(s => s.length >= 10) || base;
  if (!q) q = `${meta.artist}的聆听档案`;
  if (q.length > 72) q = q.slice(0, 71).trim() + '…';
  const short = q.length > 44 ? q.slice(0, 43).trim() + '…' : q;
  return `「${short}」`;
}
function fillTicketCard(card, al, entry) {
  const meta = paperMetaOf(al);
  const note = flowNotePaletteOf(al);
  card.style.setProperty('--pull-bg', note.paper);
  card.style.setProperty('--pull-ink', note.ink);
  const rawDate = entry && entry.addedAt ? new Date(entry.addedAt) : new Date();
  const d = Number.isNaN(rawDate.getTime()) ? new Date() : rawDate;
  const dateDot = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const year = meta.year;
  const clock = paperClock(meta.totalDur);
  const fmtShort = meta.codecs[0] || (meta.online ? 'ONLINE' : (meta.imported ? 'META' : 'ARCHIVE'));
  const col = paperCollectionEntry(al);
  const noText = col ? ('NO.' + pad3(col.no)) : ('NO.' + pad3((entry && entry.no) || 0));
  const set = (sel, text) => { const el = card.querySelector(sel); if (el) el.textContent = text == null ? '' : String(text); };
  set('.pull-issue', `THE FACE OF ${year}`);
  set('.pull-date', `ISSUE 01 / ${dateDot}`);
  paperRenderTitle(card.querySelector('.pull-title'), al.name || '未命名专辑');
  set('.pull-artist', meta.artist);
  set('.pull-meta', `${year} · ${meta.n} TRACKS · ${clock}`);
  set('.pull-quote-text', ticketQuoteFor(al, meta));
  set('.pull-source', `${meta.online ? 'ONLINE REFERENCE' : meta.imported ? 'METADATA ONLY' : 'LOCAL ARCHIVE'} / ${fmtShort}`);
  set('.pull-no', noText);
  const cover = card.querySelector('.ticket-cover');
  if (cover) {
    cover.style.backgroundColor = note.paper;
    if (al.cover) {
      cover.style.backgroundImage = `url("${al.cover}")`;
      cover.style.backgroundSize = 'contain';
      cover.style.backgroundPosition = 'center';
      cover.style.backgroundRepeat = 'no-repeat';
    } else {
      const seed = (al.tracks && al.tracks[0]) || { album: al.name, title: al.name };
      cover.style.backgroundImage = '';
      cover.style.background = coverBg(seed);
      cover.style.backgroundSize = 'cover';
    }
  }
  card.setAttribute('aria-label', `${al.name} — ${meta.artist}`);
}
/* 卡片宽度随网格变化，但标题缩放写成 cqw，窗口缩放后依然保持相同占比 */
function fitTicketTitle(card) {
  if (!card || !card.isConnected) return;
  const title = card.querySelector('.pull-title');
  const copy = title && title.closest('.pull-copy');
  if (!title || !copy) return;
  const w = card.clientWidth || 1;
  title.classList.remove('wrap');
  title.style.fontSize = '';
  const cs = getComputedStyle(copy);
  const padL = parseFloat(cs.paddingLeft || '0') || 0;
  const padR = parseFloat(cs.paddingRight || '0') || 0;
  const availW = Math.max(24, copy.clientWidth - padL - padR);
  const availH = Math.max(24, copy.clientHeight * .43);
  const basePx = parseFloat(getComputedStyle(title).fontSize) || (w * .14444);
  const apply = px => { title.style.fontSize = (px / w * 100).toFixed(3) + 'cqw'; };
  let size = basePx, guard = 0;
  while ((paperTitleTextWidth(title) > availW + 1 || title.scrollHeight > availH) && size > basePx * .35 && guard++ < 24) {
    size *= .92;
    apply(size);
  }
  if (size < basePx * .55) {
    title.classList.add('wrap');
    size = basePx; guard = 0;
    apply(size);
    while ((paperTitleTextWidth(title) > availW + 1 || title.scrollHeight > availH) && size > basePx * .3 && guard++ < 40) {
      size *= .93;
      apply(size);
    }
  }
}
function fitTicketTitles() {
  $$('#ticket-grid .ticket-card').forEach(fitTicketTitle);
}
let ticketSizeSaveTimer = 0;
function ticketSizeOf(entry) {
  if (!entry || entry.size == null || entry.size === '') return 1;
  const v = Number(entry.size);
  if (!Number.isFinite(v)) return 1;
  return Math.min(1.4, Math.max(.2, v));
}
function saveTicketSizesNow() {
  clearTimeout(ticketSizeSaveTimer);
  try { window.api.setSettings(settings); } catch {}
}
let suppressTicketClick = false;
function ticketCanvasOf() {
  const grid = $('#ticket-grid');
  return grid ? grid.querySelector('.ticket-canvas') : null;
}
function updateTicketCanvasHeight() {
  const grid = $('#ticket-grid');
  const canvas = ticketCanvasOf();
  if (!grid || !canvas) return;
  const hall = grid.closest('.ticket-hall');
  let maxBottom = 0;
  [...canvas.querySelectorAll(':scope > .ticket-piece')].forEach(p => {
    const top = parseFloat(p.style.top) || 0;
    maxBottom = Math.max(maxBottom, top + p.offsetHeight);
  });
  const minH = Math.max(240, (hall ? hall.clientHeight : 600) - 32);
  canvas.style.height = Math.round(Math.max(minH, maxBottom + 56)) + 'px';
}
/* 自由展墙：每件展品有一个归一化坐标（相对墙面宽度），未手动摆过的按初始陈列自动落位 */
function layoutTicketCanvas() {
  const grid = $('#ticket-grid');
  const canvas = ticketCanvasOf();
  if (!grid || !canvas) return;
  const W = canvas.clientWidth;
  if (!W) return;
  const pieces = [...canvas.querySelectorAll(':scope > .ticket-piece')];
  if (!pieces.length) { updateTicketCanvasHeight(); return; }
  const gap = parseFloat(getComputedStyle(grid).getPropertyValue('--t-gap')) || 0;
  const rowGap = 54;
  const base = pieces.map(p => {
    const size = ticketSizeOf(p._entry);
    return { w: p.offsetWidth / size, h: p.offsetHeight / size };
  });
  const defaults = new Map();
  if (window.innerWidth > 1120) {
    let idx = 0, y = 0;
    if (pieces.length === 1) {
      defaults.set(pieces[0], { x: (W - base[0].w) / 2, y: 0 });
      idx = 1; y = base[0].h + rowGap;
    } else {
      const total = base[0].w + gap + base[1].w;
      const x0 = Math.max(0, (W - total) / 2);
      defaults.set(pieces[0], { x: x0, y: 0 });
      defaults.set(pieces[1], { x: x0 + base[0].w + gap, y: Math.max(0, (base[0].h - base[1].h) / 2) });
      idx = 2; y = Math.max(base[0].h, base[1].h) + rowGap;
    }
    for (; idx < pieces.length; idx += 3) {
      const row = [];
      for (let j = idx; j < Math.min(idx + 3, pieces.length); j++) row.push(j);
      const total = row.reduce((a, j) => a + base[j].w, 0) + gap * (row.length - 1);
      let x = Math.max(0, (W - total) / 2);
      row.forEach(j => { defaults.set(pieces[j], { x, y }); x += base[j].w + gap; });
      y += Math.max(...row.map(j => base[j].h)) + rowGap;
    }
  } else {
    const per = window.innerWidth <= 720 ? 1 : 2;
    let y = 0;
    for (let idx = 0; idx < pieces.length; idx += per) {
      const row = [];
      for (let j = idx; j < Math.min(idx + per, pieces.length); j++) row.push(j);
      const total = row.reduce((a, j) => a + base[j].w, 0) + gap * (row.length - 1);
      let x = Math.max(0, (W - total) / 2);
      row.forEach(j => { defaults.set(pieces[j], { x, y }); x += base[j].w + gap; });
      y += Math.max(...row.map(j => base[j].h)) + rowGap;
    }
  }
  pieces.forEach(p => {
    const e = p._entry || {};
    const def = defaults.get(p) || { x: 0, y: 0 };
    const w = p.offsetWidth;
    let x = def.x, y = def.y;
    if (Number.isFinite(e.x) && Number.isFinite(e.y)) { x = e.x * W; y = e.y * W; }
    x = Math.max(0, Math.min(x, Math.max(0, W - w)));
    y = Math.max(0, y);
    if (Number.isFinite(e.x) && Number.isFinite(e.y)) { e.x = x / W; e.y = y / W; }
    p.style.left = x.toFixed(1) + 'px';
    p.style.top = y.toFixed(1) + 'px';
  });
  updateTicketCanvasHeight();
}
function renderTicket() {
  const grid = $('#ticket-grid');
  if (!grid) return;
  ensureTickets();
  const list = ticketEntries();
  grid.innerHTML = '<div class="ticket-canvas"></div>';
  const canvas = grid.querySelector('.ticket-canvas');
  list.forEach(({ al, entry }, i) => {
    const meta = paperMetaOf(al);
    const piece = document.createElement('article');
    piece.className = 'ticket-piece' + (i === 0 ? ' is-hero' : '');
    piece.dataset.key = al.key;
    piece._entry = entry;
    /* 前后层：按放入 Ticket 的顺序自下而上，先放的在最底层，后放的依次压在上面 */
    piece.style.setProperty('--t-layer', String(i + 1));
    piece.style.setProperty('--t-scale', ticketSizeOf(entry).toFixed(3));

    const mount = document.createElement('div');
    mount.className = 'ticket-mount';
    mount.tabIndex = 0;
    mount.setAttribute('role', 'button');
    mount.setAttribute('aria-label', `${al.name} — ${meta.artist}`);

    const card = document.createElement('div');
    card.className = 'ticket-card';
    card.innerHTML = ticketCardHtml();
    fillTicketCard(card, al, entry);
    mount.appendChild(card);

    /* 从右下角拖动，单独调整这件展品的大小（20%–140%） */
    const grip = document.createElement('div');
    grip.className = 'ticket-grip';
    grip.tabIndex = 0;
    grip.setAttribute('role', 'slider');
    grip.setAttribute('aria-label', `${al.name} 展品大小`);
    grip.setAttribute('aria-valuemin', '20');
    grip.setAttribute('aria-valuemax', '140');
    grip.setAttribute('aria-valuenow', String(Math.round(ticketSizeOf(entry) * 100)));
    const readout = document.createElement('span');
    readout.className = 'ticket-size-readout';
    readout.textContent = String(Math.round(ticketSizeOf(entry) * 100));
    grip.appendChild(readout);
    const commitOwnSize = (s) => {
      const val = ticketSizeOf({ size: s });
      const W = canvas.clientWidth || 1;
      entry.size = val;
      entry.x = Math.max(0, parseFloat(piece.style.left) || 0) / W;
      entry.y = Math.max(0, parseFloat(piece.style.top) || 0) / W;
      piece.style.setProperty('--t-scale', val.toFixed(3));
      grip.setAttribute('aria-valuenow', String(Math.round(val * 100)));
      readout.textContent = String(Math.round(val * 100));
      requestAnimationFrame(() => {
        if (!piece.isConnected) return;
        layoutTicketCanvas();
        fitTicketTitle(card);
      });
      saveTicketSizesNow();
      return val;
    };
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const rect = mount.getBoundingClientRect();
      const startW = Math.max(1, rect.width), startH = Math.max(1, rect.height);
      const startX = e.clientX, startY = e.clientY;
      const startSize = ticketSizeOf(entry);
      const hall = piece.closest('.ticket-hall');
      const hallRight = hall ? hall.getBoundingClientRect().right - 24 : Infinity;
      const startLeft = rect.left;
      let curSize = startSize;
      piece.classList.add('resizing');
      try { grip.setPointerCapture(e.pointerId); } catch {}
      const onMove = (ev) => {
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        const raw = 1 + (dx * startW + dy * startH) / (startW * startW + startH * startH);
        curSize = ticketSizeOf({ size: startSize * raw });
        const factor = curSize / startSize;
        piece.style.setProperty('--t-drag', factor.toFixed(4));
        /* 卡片贴近墙面右缘放大时，预览整体向左让位，保证把手、读数与整张卡不被墙面裁切 */
        const overflow = Math.max(0, startLeft + startW * factor - hallRight);
        piece.style.setProperty('--t-drag-x', (-overflow).toFixed(1) + 'px');
        readout.textContent = String(Math.round(curSize * 100));
      };
      const onEnd = (ev) => {
        grip.removeEventListener('pointermove', onMove);
        grip.removeEventListener('pointerup', onEnd);
        grip.removeEventListener('pointercancel', onEnd);
        try { if (grip.hasPointerCapture(ev.pointerId)) grip.releasePointerCapture(ev.pointerId); } catch {}
        piece.classList.remove('resizing');
        piece.style.removeProperty('--t-drag');
        piece.style.removeProperty('--t-drag-x');
        if (curSize !== startSize) commitOwnSize(curSize);
        else readout.textContent = String(Math.round(startSize * 100));
      };
      grip.addEventListener('pointermove', onMove);
      grip.addEventListener('pointerup', onEnd);
      grip.addEventListener('pointercancel', onEnd);
    });
    grip.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
    grip.addEventListener('dblclick', (e) => { e.stopPropagation(); e.preventDefault(); commitOwnSize(1); });
    grip.addEventListener('keydown', (e) => {
      e.stopPropagation();
      let delta = 0;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = .02;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -.02;
      else return;
      e.preventDefault();
      commitOwnSize(ticketSizeOf(entry) + delta);
    });
    mount.appendChild(grip);

    /* 按住卡片拖动即自由移动位置；位移不足 4px 仍视为点击打开专辑卡 */
    mount.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('.ticket-grip')) return;
      const startLeft = parseFloat(piece.style.left) || 0;
      const startTop = parseFloat(piece.style.top) || 0;
      const startX = e.clientX, startY = e.clientY;
      let dragging = false;
      try { mount.setPointerCapture(e.pointerId); } catch {}
      const onMove = (ev) => {
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) < 4) return;
        if (!dragging) { dragging = true; piece.classList.add('moving'); }
        ev.preventDefault();
        const W = canvas.clientWidth || 1;
        const w = piece.offsetWidth;
        let nx = startLeft + dx, ny = startTop + dy;
        nx = Math.max(0, Math.min(nx, Math.max(0, W - w)));
        ny = Math.max(0, ny);
        piece.style.left = nx.toFixed(1) + 'px';
        piece.style.top = ny.toFixed(1) + 'px';
        updateTicketCanvasHeight();
      };
      const onEnd = (ev) => {
        mount.removeEventListener('pointermove', onMove);
        mount.removeEventListener('pointerup', onEnd);
        mount.removeEventListener('pointercancel', onEnd);
        try { if (mount.hasPointerCapture(ev.pointerId)) mount.releasePointerCapture(ev.pointerId); } catch {}
        piece.classList.remove('moving');
        if (dragging) {
          suppressTicketClick = true;
          setTimeout(() => { suppressTicketClick = false; }, 80);
          const W = canvas.clientWidth || 1;
          entry.x = Math.max(0, parseFloat(piece.style.left) || 0) / W;
          entry.y = Math.max(0, parseFloat(piece.style.top) || 0) / W;
          updateTicketCanvasHeight();
          saveTicketSizesNow();
        }
      };
      mount.addEventListener('pointermove', onMove);
      mount.addEventListener('pointerup', onEnd);
      mount.addEventListener('pointercancel', onEnd);
    });
    mount.addEventListener('click', (e) => {
      if (suppressTicketClick) { suppressTicketClick = false; e.preventDefault(); e.stopPropagation(); return; }
      if (currentView === 'ticket') openAlbumPaper(al);
    });
    mount.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (currentView === 'ticket') openAlbumPaper(al);
    });

    piece.appendChild(mount);
    canvas.appendChild(piece);
  });
  layoutTicketCanvas();
  requestAnimationFrame(() => { if (currentView === 'ticket') { layoutTicketCanvas(); fitTicketTitles(); } });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (currentView === 'ticket') { layoutTicketCanvas(); fitTicketTitles(); } }).catch(() => {});
  }
}
window.addEventListener('resize', () => { if (currentView === 'ticket') { layoutTicketCanvas(); fitTicketTitles(); } });
function flashPaperTicketStamp(text) {
  const panel = $('#album-paper');
  const sheet = panel && panel.querySelector('.paper-sheet');
  if (!panel || !sheet) return;
  let stamp = sheet.querySelector('.paper-ticket-stamp');
  if (!stamp) {
    stamp = document.createElement('span');
    stamp.className = 'paper-ticket-stamp';
    sheet.appendChild(stamp);
  }
  stamp.textContent = text;
  stamp.classList.remove('show');
  void stamp.offsetWidth;
  stamp.classList.add('show');
  clearTimeout(panel._stampTimer);
  panel._stampTimer = setTimeout(() => stamp.classList.remove('show'), 1600);
}

$('#fa-open-paper').addEventListener('click', (e) => {
  e.stopPropagation();
  if (flowPlayingAlbum) openAlbumPaper(flowPlayingAlbum);
});
$('#paper-close').addEventListener('click', (e) => {
  e.stopPropagation();
  closeAlbumPaper();
});
$('#paper-edge').addEventListener('click', (e) => {
  e.stopPropagation();
  unfoldAlbumPaper();
});
$('#album-paper').addEventListener('click', (e) => {
  const sheet = e.target && e.target.closest && e.target.closest('.paper-sheet');
  if (sheet) {
    const panel = $('#album-paper');
    if (panel.classList.contains('pulled')) {
      const r = sheet.getBoundingClientRect();
      if (e.clientX >= r.right - 32) unfoldAlbumPaper();
    }
    return;
  }
  closeAlbumPaper();
});
/* 在别的地方双击半尺寸专辑卡：收入 / 移出 Ticket 展馆 */
$('#album-paper').addEventListener('dblclick', (e) => {
  const panel = $('#album-paper');
  if (!panel || panel.classList.contains('unfolded')) return;
  const t = e.target && e.target.closest ? e.target : null;
  const sheet = t && t.closest('.paper-sheet');
  if (!sheet) return;
  if (t.closest('button, a, input, textarea, select, [contenteditable="true"]')) return;
  const r = sheet.getBoundingClientRect();
  if (e.clientX >= r.right - 32) return;
  const al = albumPaperAlbum;
  if (!al) return;
  e.preventDefault();
  const res = toggleAlbumTicket(al);
  if (!res) return;
  flashPaperTicketStamp(res.added ? `TICKET · NO.${pad3(res.no)}` : 'OUT OF TICKET');
});
$('#paper-edit-desc').addEventListener('mousedown', (e) => {
  if (paperEditing) e.preventDefault();
});
$('#paper-edit-desc').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!albumPaperAlbum) return;
  setPaperEditing(!paperEditing);
});
$('#paper-story').addEventListener('focusout', () => {
  if (paperEditing) setPaperEditing(false);
});
$('#paper-full').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!albumPaperAlbum) return;
  toggleFullAlbumMode(albumPaperAlbum);
});
$('#paper-play').addEventListener('click', (e) => {
  e.stopPropagation();
  const al = albumPaperAlbum;
  if (!al) return;
  const entries = paperEntries.length ? paperEntries : fullAlbumEntries(al);
  const playable = entries.filter(x => x.local && x.local.source !== 'import').map(x => x.local);
  if (!playable.length) return;
  queue = playable; playIndex = 0;
  const li = library.findIndex(x => x.id === queue[0].id);
  if (li >= 0) flowIndex = li;
  startTrack(queue[0]);
  markAlbumPaperPlaying();
  if (flowPlayingAlbum && String(flowPlayingAlbum.key) === String(al.key) && !$('#flow-album').classList.contains('hidden')) fillFlowAlbum(flowPlayingAlbum);
});
$('#paper-collect').addEventListener('click', () => {
  if (albumPaperAlbum) toggleAlbumCollection(albumPaperAlbum);
});
$('#paper-remove').addEventListener('click', async () => {
  const al = albumPaperAlbum;
  if (!al) return;
  const key = al.key;
  await deleteAlbum(al);
  if (!getAlbums().some(x => x.key === key)) {
    closeAlbumPaper(true);
    closeFlowAlbum();
  }
});
let paperResizeRaf = 0;
window.addEventListener('resize', () => {
  if (!albumPaperAlbum) return;
  const panel = $('#album-paper');
  if (!panel || panel.classList.contains('hidden')) return;
  cancelAnimationFrame(paperResizeRaf);
  paperResizeRaf = requestAnimationFrame(() => {
    if (panel.classList.contains('unfolded')) {
      paperFitMagTitle();
      paperFitMagArtist();
    } else {
      paperFitPulledTitle();
    }
  });
});

/* browsing: wheel / drag / keyboard */
let wheelLock = 0;
$('#flow-stage').addEventListener('wheel', (e) => {
  e.preventDefault();
  const now = Date.now();
  if (now - wheelLock < 120) return;
  wheelLock = now;
  cancelFlowInertia();
  const d = (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX) > 0 ? 1 : -1;
  moveFlow(d);
}, { passive: false });

/* 拖拽与惯性：封面流位置按连续量移动（flowPos），松手后保留指针速度，用指数摩擦继续滑行并逐渐停下，
   最后只用一次 easeFlow 吸附到最近的整张专辑；滑行过程不再逐张 renderFlow / 逐张吸附 */
const FLOW_DRAG_STEP_PX = 55;    // 划过一张专辑对应的指针距离，与原有逐格拖动手感一致
const FLOW_DRAG_DEADZONE = 10;   // 小于这个距离视为点击 / 手抖，同时避开长按拖动排序的 8px 阈值
const FLOW_INERTIA_DECAY = 4.6;  // 速度指数衰减系数（每秒钟）
const FLOW_INERTIA_MIN_V = 220;  // px/s：低于此速度松手直接吸附
const FLOW_INERTIA_MAX_V = 2600; // px/s：甩动速度上限
const FLOW_INERTIA_STOP = 0.25;  // 专辑/秒：滑到足够慢时交给 easeFlow 平滑吸附到最近一张
let flowInertia = null;
let dragX = null, dragStartX = 0, dragStartPos = 0, dragMoved = false, dragSamples = [];
let flowFlingClickSuppress = false, flowFlingClickTimer = 0;
let flowReorderLock = false, flowReorderArmed = false;
let flowDetentTickAt = 0;
let flowDragRaf = 0;
let flowLiveHeavyAt = 0;
function setFlowFastLayout(on) {
  on = !!on;
  if (flowFastLayout === on) return;
  flowFastLayout = on;
  document.body.classList.toggle('flow-moving', on);
}

function playFlowDetentTick() {
  const now = performance.now();
  if (now - flowDetentTickAt < 32) return;
  flowDetentTickAt = now;
  playWheelTick();
}
function cancelFlowInertia() {
  if (flowInertia) {
    if (flowInertia.raf) cancelAnimationFrame(flowInertia.raf);
    flowInertia = null;
  }
  setFlowFastLayout(false);
}
/* 拖动 / 甩动松手 / 按住滑行时，浏览器可能补发一次 click；短暂吞掉它，避免误翻面或误点 */
function suppressFlowClickBriefly() {
  flowFlingClickSuppress = true;
  clearTimeout(flowFlingClickTimer);
  flowFlingClickTimer = setTimeout(() => { flowFlingClickSuppress = false; }, 90);
}
/* 滑行 / 拖动经过整张专辑时同步标题、背景、色谱与封面节点（不重建整个封面流） */
function syncFlowActiveAlbum(idx, withTick) {
  const albums = flowAlbums();
  if (!albums.length) return null;
  idx = Math.max(0, Math.min(albums.length - 1, idx));
  const changed = idx !== flowAlbumIndex;
  flowAlbumIndex = idx;
  const cur = albums[idx];
  if (!cur) return null;
  const flowCurPal = flowPaletteOf(cur);
  flowTrack.style.setProperty('--flow-glow', (flowCurPal && flowCurPal.accent) || '#ffd2ad');
  if (changed) {
    $('#flow-title').textContent = cur.name;
    const curYear = albumReleaseYear(cur);
    $('#flow-artist').textContent = cur.artist + (curYear ? ' · ' + curYear : '') + importScopeTag();
    /* 快速滑行时背景 / 色谱 / 动态封面没必要每过一张都刷新，约 110ms 更新一次即可；
       停下后 settleFlowAfterDrag 里的 renderFlow 会精确同步最终专辑 */
    const now = performance.now();
    if (now - flowLiveHeavyAt >= 110) {
      flowLiveHeavyAt = now;
      syncFlowAmbient(cur);
      syncFlowColorRail(albums, cur);
      scheduleFlowMotionLookup(cur);
    }
    if (withTick) playFlowDetentTick();
  }
  ensureFlowNodes(idx, FLOW_RANGE + 2);
  /* 清掉经过后离得太远的封面，避免连续滑行时节点越挂越多 */
  const keepLo = idx - (FLOW_RANGE + 3), keepHi = idx + (FLOW_RANGE + 3);
  for (const [key, node] of coverNodes) {
    const i = albums.findIndex(a => String(a.key) === String(key));
    if (i < keepLo || i > keepHi) { node.remove(); coverNodes.delete(key); }
  }
  return cur;
}
/* 松手后不惯性 / 惯性结束时：从当前连续位置平滑吸附到最近专辑，并做一次收尾清理 */
function settleFlowAfterDrag() {
  const albums = flowAlbums();
  if (!albums.length) { setFlowFastLayout(false); return; }
  setFlowFastLayout(false);
  const nearest = Math.max(0, Math.min(albums.length - 1, Math.round(flowPos)));
  if (nearest !== flowAlbumIndex) syncFlowActiveAlbum(nearest, false);
  flowAlbumIndex = nearest;
  renderFlow();
}
function finishFlowInertia() {
  cancelFlowInertia();
  settleFlowAfterDrag();
}
function startFlowInertia(vPx) {
  cancelFlowInertia();
  if (flowPos === null || !Number.isFinite(flowPos)) return;
  const maxVel = FLOW_INERTIA_MAX_V / FLOW_DRAG_STEP_PX;
  let vel = -(Number(vPx) || 0) / FLOW_DRAG_STEP_PX; // 专辑 / 秒；向左甩（v<0）前进到下一张
  vel = Math.max(-maxVel, Math.min(maxVel, vel));
  if (Math.abs(vel) * FLOW_DRAG_STEP_PX < FLOW_INERTIA_MIN_V) return;
  closeFlowFocus();
  if (flowFlipKey) closeFlowCard(true);
  if (!$('#flow-album').classList.contains('hidden')) closeFlowAlbum();
  setFlowFastLayout(true);
  flowInertia = { raf: 0, vel, last: 0 };
  const step = (now) => {
    const it = flowInertia;
    if (!it) return;
    if (currentView !== 'flow' || expanded || flowFlipKey || document.body.classList.contains('card-open')) {
      cancelFlowInertia();
      settleFlowAfterDrag();
      return;
    }
    const dt = it.last ? Math.min(0.05, Math.max(0.001, (now - it.last) / 1000)) : 0.016;
    it.last = now;
    const albums = flowAlbums();
    if (!albums.length) { cancelFlowInertia(); return; }
    const max = albums.length - 1;
    let pos = flowPos + it.vel * dt;
    let hitEdge = false;
    if (pos <= 0) { pos = 0; it.vel = 0; hitEdge = true; }
    else if (pos >= max) { pos = max; it.vel = 0; hitEdge = true; }
    flowPos = pos;
    const nearest = Math.max(0, Math.min(max, Math.round(flowPos)));
    if (nearest !== flowAlbumIndex) syncFlowActiveAlbum(nearest, true);
    else ensureFlowNodes(nearest, FLOW_RANGE + 2);
    layoutFlowCovers();
    if (hitEdge) { finishFlowInertia(); return; }
    it.vel *= Math.exp(-FLOW_INERTIA_DECAY * dt);
    if (Math.abs(it.vel) < FLOW_INERTIA_STOP) { finishFlowInertia(); return; }
    it.raf = requestAnimationFrame(step);
  };
  flowInertia.raf = requestAnimationFrame(step);
}
$('#flow-stage').addEventListener('pointerdown', (e) => {
  if (flowReorderLock) return;
  const stoppedInertia = !!flowInertia;
  cancelFlowInertia();
  if (flowDragRaf) { cancelAnimationFrame(flowDragRaf); flowDragRaf = 0; }
  if (stoppedInertia) {
    suppressFlowClickBriefly();
  } else {
    flowFlingClickSuppress = false;
    clearTimeout(flowFlingClickTimer);
  }
  dragX = e.clientX; dragStartX = e.clientX; dragStartPos = 0; dragMoved = false;
  dragSamples = [{ x: e.clientX, t: performance.now() }];
  /* 抓住封面流空白处直接进入沉浸（封面上的按下留给长按拖动排序/点击） */
  if (e.button === 0 && currentView === 'flow' && !expanded && !flowFlipKey
      && !e.target.closest('.flow-cover, .flow-card, button')
      && !document.body.classList.contains('immersive')) {
    try { __immEnter(false); } catch (_) {}
  }
});
window.addEventListener('pointermove', (e) => {
  if (flowReorderLock || flowReorderArmed || dragX === null) return;
  const t = performance.now();
  dragSamples.push({ x: e.clientX, t });
  if (dragSamples.length > 16) dragSamples.shift();
  const raw = e.clientX - dragStartX;
  if (!dragMoved) {
    if (Math.abs(raw) < FLOW_DRAG_DEADZONE) return;
    dragMoved = true;
    cancelFlowInertia();
    if (flowRaf) { cancelAnimationFrame(flowRaf); flowRaf = 0; }
    dragStartPos = (flowPos === null || !Number.isFinite(flowPos)) ? flowAlbumIndex : flowPos;
    setFlowFastLayout(true);
  }
  const albums = flowAlbums();
  if (!albums.length) return;
  const max = albums.length - 1;
  const eff = raw - Math.sign(raw) * FLOW_DRAG_DEADZONE;
  let pos = dragStartPos - eff / FLOW_DRAG_STEP_PX;
  if (pos < 0) pos = 0; else if (pos > max) pos = max;
  flowPos = pos;
  /* 高回报率鼠标一秒可发上百个 pointermove：合并到每帧只排一次版、只切一次专辑 */
  if (!flowDragRaf) {
    flowDragRaf = requestAnimationFrame(() => {
      flowDragRaf = 0;
      if (!dragMoved || dragX === null) return;
      const list = flowAlbums();
      if (!list.length) return;
      const nearest = Math.max(0, Math.min(list.length - 1, Math.round(flowPos)));
      if (nearest !== flowAlbumIndex) {
        if (flowFlipKey) closeFlowCard(true);
        if (!$('#flow-album').classList.contains('hidden')) closeFlowAlbum();
        syncFlowActiveAlbum(nearest, true);
      }
      layoutFlowCovers();
    });
  }
});
window.addEventListener('pointerup', (e) => {
  if (flowDragRaf) { cancelAnimationFrame(flowDragRaf); flowDragRaf = 0; }
  if (dragX === null) return;
  dragX = null;
  const wasReorder = flowReorderLock;
  const moved = dragMoved;
  dragMoved = false;
  const samples = dragSamples;
  dragSamples = [];
  if (moved) suppressFlowClickBriefly();
  if (wasReorder) return;
  if (!moved) {
    /* 只是点击，或只是按停正在滑行的惯性：停在两张之间时顺滑吸附回最近专辑 */
    if (currentView === 'flow' && !flowFlipKey && !document.body.classList.contains('card-open')
        && flowPos !== null && Number.isFinite(flowPos) && Math.abs(flowPos - Math.round(flowPos)) > 0.001) {
      settleFlowAfterDrag();
    }
    return;
  }
  if (currentView !== 'flow' || flowFlipKey || document.body.classList.contains('card-open')) {
    settleFlowAfterDrag();
    return;
  }
  const now = performance.now();
  const lastSample = samples.length ? samples[samples.length - 1] : { x: e.clientX, t: now };
  if (now - lastSample.t > 95) { settleFlowAfterDrag(); return; }
  samples.push({ x: e.clientX, t: now });
  /* 用最近约 120ms 的位移估算松手速度（px/s） */
  let i0 = 0;
  for (let i = samples.length - 1; i >= 0; i--) { i0 = i; if (now - samples[i].t > 120) break; }
  const a = samples[i0], b = samples[samples.length - 1];
  const span = (b.t - a.t) / 1000;
  const v = span > 0.008 ? (b.x - a.x) / span : 0;
  const totalMove = Math.abs(e.clientX - dragStartX);
  if (totalMove >= 18 && Math.abs(b.x - a.x) >= 10 && Math.abs(v) >= FLOW_INERTIA_MIN_V) {
    startFlowInertia(v);
    if (flowInertia) {
      suppressFlowClickBriefly();
      return;
    }
  }
  settleFlowAfterDrag();
});
window.addEventListener('pointercancel', () => {
  if (flowDragRaf) { cancelAnimationFrame(flowDragRaf); flowDragRaf = 0; }
  const had = dragX !== null;
  const moved = dragMoved;
  dragX = null; dragMoved = false; dragSamples = [];
  if (had && moved) settleFlowAfterDrag();
});
/* 捕获阶段吞掉甩动后的补发点击（包含封面上的翻面/播放点击） */
$('#flow-stage').addEventListener('click', (e) => {
  if (!flowFlingClickSuppress) return;
  flowFlingClickSuppress = false;
  e.preventDefault();
  e.stopPropagation();
}, true);
$('#flow-stage').addEventListener('click', (e) => {
  if (flowFlipKey && !e.target.closest('.flow-cover')) closeFlowCard();
});
/* 单专辑沉浸下，点击封面以外的空白区域退出聚焦 */
$('#view-flow').addEventListener('click', (e) => {
  if (!flowFocus) return;
  if (e.target.closest('.flow-cover, button, input, #flow-color-rail')) return;
  closeFlowFocus();
});

function triggerDetentPulse(el) {
  if (!el) return;
  const now = performance.now();
  if (el._lastDetent && now - el._lastDetent < 70) return;
  el._lastDetent = now;
  el.classList.remove('detent-tick');
  void el.offsetWidth;
  el.classList.add('detent-tick');
  clearTimeout(el._detentTimer);
  el._detentTimer = setTimeout(() => el.classList.remove('detent-tick'), 150);
}

let tickCtx = null;
function playWheelTick() {
  try {
    if (!tickCtx) tickCtx = new AudioContext();
    if (tickCtx.state === 'suspended') tickCtx.resume().catch(() => {});
    const t = tickCtx.currentTime;
    const osc = tickCtx.createOscillator();
    const gain = tickCtx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1180, t);
    osc.frequency.exponentialRampToValueAtTime(620, t + 0.016);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.055, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.022);
    osc.connect(gain).connect(tickCtx.destination);
    osc.start(t); osc.stop(t + 0.03);
  } catch (e) { /* silent */ }
}
function moveFlow(d, silent) {
  const albums = flowAlbums();
  if (!albums.length) return false;
  const cur = Math.max(0, Math.min(flowAlbumIndex, albums.length - 1));
  const next = Math.max(0, Math.min(albums.length - 1, cur + d));
  if (next === cur) return false;
  closeFlowFocus();
  if (flowFlipKey) closeFlowCard();
  if (!$('#flow-album').classList.contains('hidden')) closeFlowAlbum();
  flowAlbumIndex = next;
  renderFlow();
  if (!silent) playWheelTick();
  return true;
}
function syncFlowToTrack(t) {
  if (!t) return;
  const albums = flowAlbums();
  const i = albums.findIndex(a => a.tracks.some(x => x.id === t.id));
  if (i >= 0) {
    flowAlbumIndex = i;
    flowPos = i;
  }
}

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (e.key === 'Escape' && !$('#album-paper').classList.contains('hidden')) { e.preventDefault(); closeAlbumPaper(); return; }
  const activeView = $$('.view').find(v => v.classList.contains('active'));
  if (!activeView || !['view-flow', 'view-list', 'view-albums', 'view-collection'].includes(activeView.id)) return;
  if (e.key === 'Escape' && flowFlipKey) { e.preventDefault(); closeFlowCard(); return; }
  if (e.key === 'Escape' && !$('#flow-album').classList.contains('hidden')) { e.preventDefault(); closeFlowAlbum(); return; }
  if (!['view-flow', 'view-albums', 'view-collection'].includes(activeView.id) && !$('#flow-album').classList.contains('hidden')) return;

  if (activeView.id === 'view-collection') {
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); collectionStep(1); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); collectionStep(-1); return; }
    if (e.key === 'Enter') { e.preventDefault(); openCollectionSelected(); return; }
    return;
  }

  const flowPanelOpen = !$('#flow-album').classList.contains('hidden');
  if (flowPanelOpen && activeView.id === 'view-flow') {
    if (e.key === 'ArrowDown') { e.preventDefault(); selectFlowTrack(flowTrackSel + 1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); selectFlowTrack(flowTrackSel - 1); return; }
    if (e.key === 'Enter') { e.preventDefault(); playFlowSelection(); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); return; }
    return;
  }

  if (e.key === 'ArrowRight') { cancelFlowInertia(); if ($('#view-flow').classList.contains('active')) moveFlow(1); else moveAlbumSel(1); }
  else if (e.key === 'ArrowLeft') { cancelFlowInertia(); if ($('#view-flow').classList.contains('active')) moveFlow(-1); else moveAlbumSel(-1); }
  else if (e.key === 'Enter' && $('#view-flow').classList.contains('active')) {
    e.preventDefault();
    if ($('#flow-album').classList.contains('hidden')) {
      toggleFlowFlip(flowAlbums()[flowAlbumIndex]);
    }
  }
  else if (e.key === 'Enter' && $('#view-albums').classList.contains('active')
    && albumSel >= 0) {
    const a = getAlbums()[albumSel]; if (a) openFlowAlbum(a, { fromView: true });
  }
  else if (e.key === ' ') { e.preventDefault(); togglePlay(); }
});

/* ---------------- click wheel (physical: rotate dial, seek / browse) ---------------- */
const wheelEl = $('#wheel');
const wheelDial = $('#wheel-dial');
let wheelAngle = null, wheelAcc = 0, dialAngle = 0;
function angleOf(e) {
  const r = wheelEl.getBoundingClientRect();
  return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI;
}
function wheelStep(d) {
  dialAngle += d;
  if (wheelDial) wheelDial.style.transform = `rotate(${dialAngle}deg)`;
  // wheel always browses albums; scrubbing stays on the progress bar
  while (wheelAcc > 22) { moveFlow(1); wheelAcc -= 22; }
  while (wheelAcc < -22) { moveFlow(-1); wheelAcc += 22; }
}
wheelEl.addEventListener('pointerdown', (e) => {
  if (e.target.id === 'wheel-center') return;
  wheelAngle = angleOf(e); wheelAcc = 0;
  wheelEl.setPointerCapture(e.pointerId);
});
wheelEl.addEventListener('pointermove', (e) => {
  if (wheelAngle === null) return;
  const a = angleOf(e);
  let d = a - wheelAngle;
  if (d > 180) d -= 360; if (d < -180) d += 360;
  wheelAcc += d; wheelAngle = a;
  wheelStep(d);
});
wheelEl.addEventListener('pointerup', (e) => {
  if (wheelAngle !== null && Math.abs(wheelAcc) < 8) {
    const r = wheelEl.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    if (Math.abs(dx) > Math.abs(dy)) dx > 0 ? nextTrack() : prevTrack();
    else dy > 0 ? togglePlay() : switchView('list');
  }
  wheelAngle = null;
});
wheelEl.addEventListener('wheel', (e) => {
  e.preventDefault();
  wheelStep(e.deltaY > 0 ? 14 : -14);
}, { passive: false });
$('#wheel-center').addEventListener('click', togglePlay);

/* ---------------- playback core ---------------- */
function isPaused() {
  if (playerKind === 'musickit' && music) return !music.isPlaying;
  return audio.paused;
}
function curTime() {
  if (playerKind === 'musickit' && music) return music.currentPlaybackTime || 0;
  return audio.currentTime || 0;
}
function curDur() {
  if (playerKind === 'musickit' && music) return music.currentPlaybackDuration || 0;
  return audio.duration || (queue[playIndex]?.duration ?? 0);
}

function playFromLibrary(i) {
  queue = library; playIndex = i;
  startTrack(library[i]);
}

async function startTrack(t) {
  if (!t) return;
  if (t.source === 'import') {
    toast('导入歌单只包含元数据，不含音源；可以在封面流中浏览专辑。');
    return;
  }
  flowFocusDismiss = '';

  playerKind = 'html';
  ensureAnalyser();
  recordPlay(t);
  updatePlayerUI(t);
  if (!expanded) setAmbient(t.cover || t.artwork || null);
  renderFlow(); renderList(); highlightAmGrid();
  if (currentView === 'artists' && typeof renderArtists === 'function') renderArtists();
  ensureLyrics(t);

  // Apple Music full playback attempt
  if (t.source === 'apple' && t.amId && music && amAuthorized) {
    try {
      await Promise.race([
        (async () => { await music.setQueue({ song: t.amId }); await music.play(); })(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('MusicKit timeout')), 5000))
      ]);
      playerKind = 'musickit';
      return;
    } catch (err) {
      console.warn('MusicKit playback failed, fallback to preview', err);
      playerKind = 'html';
    }
  }

  // local tracks in codecs Chromium can't decode (ALAC / APE / WMA / DSD …) get transcoded once
  if (t.source === 'local' && t.needsConvert && !t._convertedSrc) {
    try {
      toast('首次播放，正在转码（' + (t.codec || '该编码') + ' → FLAC）…', 6000);
      t._convertedSrc = await window.api.ensurePlayable(t.path);
    } catch (err) {
      toast(err.message.replace(/^Error:\s*/, ''), 8000);
      return;
    }
  }

  const src = t.source === 'local' && t._convertedSrc ? t._convertedSrc : audioSrc(t);
  if (!src) { toast('这首歌暂时无法播放（无版权或需要订阅）'); return; }
  audio.src = src;
  try {
    await audio.play();
    if (t.source === 'apple' && !t.quietPreview) toast('正在播放官方试听片段');
  } catch (err) {
    console.warn(err);
    toast('播放失败：' + (err.message || '未知错误'));
  }
}

function togglePlay() {
  if (playIndex < 0) {
    const al = flowAlbums()[flowAlbumIndex];
    if (al && al.tracks.length) { queue = al.tracks; playIndex = 0; startTrack(queue[0]); }
    return;
  }
  if (playerKind === 'musickit' && music) {
    music.isPlaying ? music.pause() : music.play();
  } else {
    audio.paused ? audio.play() : audio.pause();
  }
}
function prevTrack() {
  if (!queue.length) return;
  if (queue[playIndex]?.source === 'import') { toast('导入歌单只包含元数据，不含音源。'); return; }
  if (curTime() > 3) { seekTo(0); return; }
  playIndex = (playIndex - 1 + queue.length) % queue.length;
  if (queue === library) flowIndex = playIndex;
  startTrack(queue[playIndex]);
}
function nextTrack(auto = false) {
  if (!queue.length) return;
  if (queue[playIndex]?.source === 'import') { toast('导入歌单只包含元数据，不含音源。'); return; }
  if (auto && playMode === 'one') { seekTo(0); resumePlay(); return; }
  if (playMode === 'shuffle') {
    if (queue.length === 1) {
      if (auto) { seekTo(0); resumePlay(); }
      return;
    }
    let n = playIndex;
    while (n === playIndex) n = Math.floor(Math.random() * queue.length);
    playIndex = n;
    if (queue === library) flowIndex = playIndex;
    startTrack(queue[playIndex]);
    return;
  }
  if (auto && playMode === 'order' && playIndex >= queue.length - 1) return;
  playIndex = (playIndex + 1) % queue.length;
  if (queue === library) flowIndex = playIndex;
  startTrack(queue[playIndex]);
}
function playModeIcon(mode) {
  return mode === 'one' ? ICONS.repeatOne : mode === 'album' ? ICONS.repeat : mode === 'shuffle' ? ICONS.shuffle : ICONS.order;
}
function syncPlayModeUI() {
  const b = $('#btn-mode');
  if (b) {
    b.innerHTML = playModeIcon(playMode);
    b.classList.toggle('on', playMode !== 'order');
    b.dataset.mode = playMode;
    b.setAttribute('aria-label', '播放模式：' + (PLAY_MODE_LABEL[playMode] || '顺序播放'));
  }
  if (window.__vnQueue && typeof window.__vnQueue.sync === 'function') window.__vnQueue.sync(true);
}
function setPlayMode(mode) {
  if (!PLAY_MODES.includes(mode)) return;
  playMode = mode;
  syncPlayModeUI();
}
window.__playbackMode = {
  get: () => playMode,
  set: setPlayMode,
  modes: PLAY_MODES.slice(),
  labels: Object.assign({}, PLAY_MODE_LABEL),
  icon: playModeIcon
};
/* 播放列表编辑：队列改成独立副本，不改动音乐库顺序 */
function clearNowPlayingUI() {
  try { audio.pause(); audio.src = ''; } catch {}
  if (playerKind === 'musickit' && music) { try { music.pause(); } catch {} }
  playerKind = 'html';
  playIndex = -1;
  const pt = $('#p-title'); if (pt) pt.textContent = '未在播放';
  const pa = $('#p-artist'); if (pa) { pa.textContent = '—'; pa.classList.remove('artist-link'); pa.dataset.artist = ''; }
  const pal = $('#p-album'); if (pal) pal.textContent = '—';
  const pn = $('#p-next-title'); if (pn) pn.textContent = '—';
  document.title = 'parallel';
  updatePlayBtn();
  if (expanded && typeof renderExpanded === 'function') renderExpanded();
  if (window.__vnQueue) window.__vnQueue.sync(true);
}
function refreshQueueAfterEdit() {
  const cur = queue[playIndex];
  if (cur) {
    const nq = queue[(playIndex + 1) % Math.max(1, queue.length)];
    const pn = $('#p-next-title');
    if (pn) pn.textContent = nq && nq !== cur ? nq.title : (queue.length > 1 ? queue[0].title : '—');
  }
  if (typeof renderFlow === 'function') renderFlow();
  if (typeof renderList === 'function') renderList();
  if (window.__vnQueue) window.__vnQueue.sync(true);
}
function removeQueueIndex(i) {
  if (!Array.isArray(queue) || i < 0 || i >= queue.length) return false;
  const wasCurrent = i === playIndex;
  const wasLibrary = queue === library;
  const next = queue.slice();
  next.splice(i, 1);
  queue = next;
  if (!queue.length) {
    clearNowPlayingUI();
    if (typeof renderFlow === 'function') renderFlow();
    if (typeof renderList === 'function') renderList();
    return true;
  }
  if (wasCurrent) {
    playIndex = Math.min(i, queue.length - 1);
    if (wasLibrary) flowIndex = playIndex;
    startTrack(queue[playIndex]);
    return true;
  }
  if (i < playIndex) playIndex--;
  if (wasLibrary) flowIndex = playIndex;
  refreshQueueAfterEdit();
  return true;
}
function moveQueueIndex(from, to) {
  if (!Array.isArray(queue) || from < 0 || from >= queue.length) return false;
  to = Math.max(0, Math.min(queue.length - 1, Number(to)));
  if (!Number.isFinite(to) || from === to) return false;
  const cur = queue[playIndex];
  const wasLibrary = queue === library;
  const next = queue.slice();
  const moved = next.splice(from, 1)[0];
  next.splice(to, 0, moved);
  queue = next;
  playIndex = cur ? next.indexOf(cur) : playIndex;
  if (wasLibrary) flowIndex = playIndex;
  refreshQueueAfterEdit();
  return true;
}
window.__queueEdit = { remove: removeQueueIndex, move: moveQueueIndex };
function resumePlay() {
  if (playerKind === 'musickit' && music) music.play(); else audio.play();
}
function seekTo(t) {
  if (playerKind === 'musickit' && music) music.seekToTime(t);
  else audio.currentTime = t;
}

function switchAlbum(dir) {
  const cur = queue[playIndex] || library[flowIndex];
  if (!cur) { toast('还没有在播放的歌曲'); return; }
  const albums = allAlbums();
  const idx = window.CatalogStore ? albums.findIndex(a => a.key === (CatalogStore.findByTrack(albums, cur) || {}).key) : albums.findIndex(a => a.tracks.some(t => t.id === cur.id));
  if (idx < 0) { toast('当前歌曲不在任何专辑里'); return; }
  const pos = Math.max(0, albums[idx].tracks.findIndex(t => t.id === cur.id));
  let step = 1, target = null;
  while (step <= albums.length) {
    const cand = albums[(idx + dir * step + albums.length * step) % albums.length];
    if (cand && cand.tracks.length) { target = cand; break; }
    step++;
  }
  if (!target) { toast('没有其他可播放的专辑'); return; }
  queue = target.tracks;
  playIndex = Math.min(pos, queue.length - 1);
  const li = library.findIndex(t => t.id === queue[playIndex].id);
  if (li >= 0) flowIndex = li;
  startTrack(queue[playIndex]);
  toast('切换到《' + target.name + '》');
}

function openCurrentAlbum() {
  const cur = queue[playIndex];
  if (!cur) return;
  const albums = allAlbums();
  const alb = window.CatalogStore ? CatalogStore.findByTrack(albums, cur) : albums.find(a => a.tracks.some(t => t.id === cur.id));
  if (!alb) return;
  switchView('flow');
  flowAlbumIndex = flowAlbums().findIndex(a => a.key === alb.key);
  flowPos = flowAlbumIndex;
  renderFlow();
  openFlowAlbum(alb);
}

const amPrevBtn = $('#p-album-prev');
if (amPrevBtn) amPrevBtn.addEventListener('click', () => switchAlbum(-1));
$('#p-album-next')?.addEventListener('click', () => switchAlbum(1));
$('#p-album')?.addEventListener('click', openCurrentAlbum);
$('#p-artist')?.addEventListener('click', (e) => {
  const name = e.currentTarget.dataset.artist;
  if (!name) return;
  e.stopPropagation();
  openArtist(name);
});

/* 机械滚轮：滚轮和横向拖动都能切专辑，带一格回弹动画 */
(function bindAlbumRoller() {
  const roller = $('#p-album-roller');
  if (!roller) return;
  const spin = (dir) => {
    roller.classList.remove('spin-l', 'spin-r');
    void roller.offsetWidth;
    roller.classList.add(dir < 0 ? 'spin-l' : 'spin-r');
    setTimeout(() => roller.classList.remove('spin-l', 'spin-r'), 240);
  };
  roller.addEventListener('wheel', (e) => {
    if (e.target.closest('#am-arc-knob, #p-am-grip')) return;
    e.preventDefault();
    const dir = e.deltaY > 0 ? 1 : -1;
    spin(dir); switchAlbum(dir);
  }, { passive: false });
  let down = false, sx = 0, moved = 0;
  roller.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#am-arc-knob, #p-am-grip')) return;
    down = true; sx = e.clientX; moved = 0;
    try { roller.setPointerCapture(e.pointerId); } catch {}
  });
  roller.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - sx;
    if (Math.abs(dx) >= 18) {
      const dir = dx > 0 ? 1 : -1;
      spin(dir); switchAlbum(dir);
      sx = e.clientX; moved++;
    }
  });
  const up = () => { down = false; };
  roller.addEventListener('pointerup', up);
  roller.addEventListener('pointercancel', up);
})();

/* player UI */
/* 机械轮盘：所有专辑序号都是一颗轮盘上的刻度，当前序号在轮盘中心。
   换台时刻度沿圆弧转动，固定指针和白点都不动。 */
let amDrumCount = -1;
function buildAmDrum(albums) {
  const drum = $('#p-am-drum');
  if (!drum) return;
  if (amDrumCount === albums.length && drum.children.length === albums.length) return;
  amDrumCount = albums.length;
  drum.innerHTML = albums.map((a, i) =>
    `<div class="am-drum-row"><span>${String(i + 1).padStart(2, '0')}</span><i></i></div>`
  ).join('');
}
function updateAmDrum(index, total) {
  const drum = $('#p-am-drum');
  if (!drum) return;
  const albums = allAlbums();
  buildAmDrum(albums);
  const rows = [...drum.children];
  if (!rows.length) return;
  const safeIndex = index >= 0 ? Math.max(0, Math.min(total - 1, index)) : Math.min(1, total - 1);
  const R = 36;
  const STEP = 26;
  rows.forEach((row, i) => {
    const off = i - safeIndex;
    if (Math.abs(off) > 1) {
      row.style.visibility = 'hidden';
      row.style.opacity = '0';
      return;
    }
    row.style.visibility = 'visible';
    const a = off * STEP * Math.PI / 180;
    const dx = -R * (1 - Math.cos(a));
    const dy = R * Math.sin(a);
    const tilt = off * 8;
    row.style.transform = `translate(-50%,-50%) translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) rotate(${tilt}deg)`;
    row.style.opacity = off === 0 ? '1' : String(Math.max(.16, 1 - Math.abs(off) * .32));
    row.style.zIndex = String(off === 0 ? 5 : 3 - Math.abs(off));
  });
  rows.forEach((row, i) => row.classList.toggle('active', i === index));
  const ticks = document.querySelector('.am-tick-ring');
  if (ticks) ticks.style.transform = `translate(-50%,-50%) rotate(${((-safeIndex * 7) % 360)}deg)`;
  const knob = $('#am-arc-knob');
  if (knob) {
    const p = total > 1 && index >= 0 ? index / (total - 1) : 0.5;
    knob.style.setProperty('--am-wheel-angle', `${(-58 + p * 116).toFixed(2)}deg`);
  }
}

function updatePlayerUI(t) {
  $('#p-title').textContent = t.title;
  const pArtist = $('#p-artist');
  const artistName = t.artist ? String(t.artist) : '';
  pArtist.textContent = (artistName || '—') + (t.source === 'apple' ? ' · Apple Music' : '');
  const artistJump = !!artistName && artistExists(artistName);
  pArtist.classList.toggle('artist-link', artistJump);
  pArtist.dataset.artist = artistJump ? artistName : '';
  const alb = (window.CatalogStore ? CatalogStore.findByTrack(allAlbums(), t) : null) || getAlbums().find(a => a.tracks.some(x => x.id === t.id));
  $('#p-album').textContent = alb ? '专辑 · ' + alb.name : '—';
  const albums = allAlbums();
  const ai = alb ? albums.findIndex(a => String(a.key) === String(alb.key)) : -1;
  const amTitle = $('#p-am-title');
  const amIndex = $('#p-am-index');
  if (amTitle) amTitle.textContent = alb ? alb.name : '—';
  if (amIndex) {
    amIndex.innerHTML = (alb && ai >= 0)
      ? `<b>${String(ai + 1).padStart(2, '0')}</b><span>/ ${String(albums.length).padStart(2, '0')}</span>`
      : '<b>—</b><span>/ —</span>';
  }
  updateAmDrum(alb && ai >= 0 ? ai : -1, albums.length);
  const fav = favs.has(trackKey(t));
  $('#btn-fav').innerHTML = fav ? ICONS.heartFill : ICONS.heart;
  $('#btn-fav').classList.toggle('on', fav);
  const nq = queue[(playIndex + 1) % Math.max(1, queue.length)];
  $('#p-next-title').textContent = nq && nq !== t ? nq.title : (queue.length > 1 ? queue[0].title : '—');
  document.title = t.title + ' — parallel';
  if ($('#view-flow').classList.contains('active')) {
    syncFlowToTrack(t);
    renderFlow();
    if (flowPlayingAlbum && !$('#flow-album').classList.contains('hidden')) fillFlowAlbum(flowPlayingAlbum);
  }
  if (albumPaperAlbum) markAlbumPaperPlaying();
  if (flowPlayingAlbum && currentView !== 'flow' && !$('#flow-album').classList.contains('hidden')) fillFlowAlbum(flowPlayingAlbum);
  if (expanded) renderExpanded();
  if (window.__vnQueue) window.__vnQueue.sync();
}
function updatePlayBtn() {
  $('#btn-play').innerHTML = (playIndex >= 0 && !isPaused()) ? ICONS.pause : ICONS.play;
  broadcast();
}
function broadcast() {
  const t = queue[playIndex];
  window.api.sendState({
    title: t ? t.title : '未在播放',
    artist: t ? t.artist : '',
    album: t ? (t.album || '') : '',
    cover: t ? (t.cover || t.artwork || null) : null,
    time: curTime(), dur: curDur(),
    paused: playIndex < 0 ? true : isPaused(),
    lrc: t ? (t.lrc || '') : ''
  });
}
window.api.onCmd((c) => {
  if (c.a === 'toggle') togglePlay();
  else if (c.a === 'prev') prevTrack();
  else if (c.a === 'next') nextTrack(false);
  else if (c.a === 'seek') { const d = curDur(); if (d > 0) seekTo(c.p * d); }
});
let listenPending = 0, listenFlushAt = 0;
function queueListenSeconds(sec) {
  if (!(sec > 0)) return;
  listenPending += sec;
  if (Date.now() - listenFlushAt > 8000) {
    addListenSeconds(listenPending);
    listenPending = 0;
    listenFlushAt = Date.now();
  }
}
function updateProgress() {
  const c = curTime(), d = curDur();
  $('#p-cur').textContent = fmt(c);
  $('#p-dur').textContent = fmt(d);
  const pct = d > 0 ? (c / d * 100) : 0;
  $('#seek-fill').style.width = pct + '%';
  $('#seek-dot').style.left = pct + '%';
  updatePlayBtn();
  paintExpWords(c);
  if (playIndex >= 0 && !isPaused()) {
    const now = performance.now();
    if (lastListenAt) {
      const dt = (now - lastListenAt) / 1000;
      if (dt > 0 && dt < 3) queueListenSeconds(dt);
    }
    lastListenAt = now;
  } else {
    lastListenAt = 0;
  }
}
let lastListenAt = 0;
audio.addEventListener('timeupdate', updateProgress);
audio.addEventListener('play', () => { updatePlayBtn(); renderFlow(); flowFocusAutoEnter(); });
audio.addEventListener('pause', () => { updatePlayBtn(); renderFlow(); });
audio.addEventListener('ended', () => nextTrack(true));
audio.addEventListener('error', () => { if (audio.src) toast('音频加载失败'); });

$('#btn-play').addEventListener('click', togglePlay);
$('#btn-prev').addEventListener('click', prevTrack);
$('#btn-next').addEventListener('click', () => nextTrack(false));
$('#btn-mode').addEventListener('click', () => {
  setPlayMode(PLAY_MODES[(PLAY_MODES.indexOf(playMode) + 1) % PLAY_MODES.length]);
});
$('#btn-fav').addEventListener('click', async () => {
  const t = queue[playIndex]; if (!t) return;
  const k = trackKey(t);
  favs.has(k) ? favs.delete(k) : favs.add(k);
  settings.favs = [...favs];
  const fb = document.querySelector('#btn-fav'); if (fb) { fb.classList.remove('pop'); void fb.offsetWidth; fb.classList.add('pop'); }
  await window.api.setSettings(settings);
  updatePlayerUI(t);
});

/* seek & volume bars */
function barHandler(el, cb) {
  const calc = (e) => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  let down = false;
  el.addEventListener('pointerdown', (e) => { down = true; el.setPointerCapture(e.pointerId); cb(calc(e)); });
  el.addEventListener('pointermove', (e) => { if (down) cb(calc(e)); });
  el.addEventListener('pointerup', () => { down = false; });
}
barHandler($('#seek'), (p) => { const d = curDur(); if (d > 0) seekTo(p * d); updateProgress(); });
function applyVolume(p) {
  p = Math.max(0, Math.min(1, Number(p) || 0));
  audio.volume = p;
  if (music) { try { music.volume = p; } catch {} }
}
applyVolume(0.8);

/* 黑框左侧弧形边缘可拖长：往左拖增宽，往右拖缩窄，右侧不动 */
function applyAmLcdWidth(w, save) {
  const player = $('#player');
  if (!player) return;
  const width = Math.max(210, Math.min(300, Math.round(Number(w) || 210)));
  player.style.setProperty('--am-w', width + 'px');
  if (save) {
    settings.amWidth = width;
    persistSettingsSoon();
  }
}
(function bindAmResize() {
  const module = $('#p-album-roller');
  const grip = $('#p-am-grip');
  if (!module || !grip) return;
  let down = false, startX = 0, startW = 0, currentW = 158;
  const move = (e) => {
    if (!down) return;
    const w = startW + (startX - e.clientX);
    currentW = Math.max(210, Math.min(300, Math.round(w)));
    applyAmLcdWidth(currentW, false);
  };
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    down = true;
    startX = e.clientX;
    startW = module.getBoundingClientRect().width;
    currentW = Math.round(startW);
    try { grip.setPointerCapture(e.pointerId); } catch {}
    module.classList.add('am-resizing');
  });
  grip.addEventListener('pointermove', move);
  const end = () => {
    if (!down) return;
    down = false;
    module.classList.remove('am-resizing');
    applyAmLcdWidth(currentW, true);
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  grip.addEventListener('dblclick', () => applyAmLcdWidth(210, true));
})();


/* 侧面圆弧调谐钮：上下拖动 / 滚轮切专辑，不再接音量 */
(function bindAmArcKnob() {
  const knob = $('#am-arc-knob');
  if (!knob) return;
  let down = false, lastY = 0, moved = 0;
  const tune = (dir) => {
    const roller = $('#p-album-roller');
    if (roller) {
      roller.classList.remove('spin-l', 'spin-r');
      void roller.offsetWidth;
      roller.classList.add(dir < 0 ? 'spin-l' : 'spin-r');
      setTimeout(() => roller.classList.remove('spin-l', 'spin-r'), 240);
    }
    switchAlbum(dir);
  };
  knob.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    down = true; lastY = e.clientY; moved = 0;
    try { knob.setPointerCapture(e.pointerId); } catch {}
  });
  knob.addEventListener('pointermove', (e) => {
    if (!down) return;
    e.preventDefault();
    const dy = e.clientY - lastY;
    if (Math.abs(dy) >= 10) {
      tune(dy > 0 ? 1 : -1);
      lastY = e.clientY;
      moved++;
    }
  });
  const up = () => {
    if (!down) return;
    down = false;
    if (!moved) tune(1);
  };
  knob.addEventListener('pointerup', up);
  knob.addEventListener('pointercancel', () => { down = false; });
  knob.addEventListener('wheel', (e) => {
    e.preventDefault(); e.stopPropagation();
    tune(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });
})();

/* ---------------- Personal · Taste Engine 界面委托 ---------------- */
function renderPersonal() {
  if (window.PersonalPage && typeof window.PersonalPage.render === 'function') {
    window.PersonalPage.render();
    return;
  }
  const pv = $('#view-personal');
  if (pv) pv.classList.remove('vn-pempty');
}

/* ---------------- Video library (import only) ---------------- */
function renderVideo() {
  const list = Array.isArray(settings.videos) ? settings.videos : [];
  $('#video-count').textContent = list.length ? `${list.length} 个视频` : '还没有视频';
  const grid = $('#video-grid'); grid.innerHTML = '';
  if (!list.length) return;
  list.forEach((v) => {
    const card = document.createElement('div'); card.className = 'video-card';
    const video = document.createElement('video');
    video.controls = true; video.preload = 'metadata';
    video.src = mediaUrl(v.path, 'video');
    const meta = document.createElement('div'); meta.className = 'video-meta';
    const title = document.createElement('div'); title.className = 'video-title'; title.textContent = v.name || '未命名视频';
    const sub = document.createElement('div'); sub.className = 'video-sub';
    const info = document.createElement('span'); info.textContent = typeof v.size === 'number' ? (v.size / 1048576).toFixed(1) + ' MB' : '本地视频';
    const del = document.createElement('button'); del.className = 'video-del'; del.textContent = '移除';
    del.addEventListener('click', () => {
      settings.videos = list.filter(x => x.id !== v.id);
      saveSettingsNow(); renderVideo(); toast('已移除视频');
    });
    sub.append(info, del); meta.append(title, sub); card.append(video, meta); grid.appendChild(card);
  });
}
async function importVideos() {
  try {
    const picked = await window.api.pickVideo();
    if (!picked || !picked.length) return;
    const existing = Array.isArray(settings.videos) ? settings.videos : [];
    const known = new Set(existing.map(v => v.path));
    const added = picked.filter(p => !known.has(p.path) && !known.has(p.filePath)).map(p => ({
      id: 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      path: p.filePath || p.path, name: p.name || '', size: p.size || 0
    }));
    settings.videos = existing.concat(added);
    await saveSettingsNow();
    renderVideo();
    toast(`已导入 ${added.length} 个视频`);
  } catch (e) { toast('导入视频失败：' + (e.message || e)); }
}

/* ---------------- list view ---------------- */
function rateTrack(t, n, after) {
  if (!t) return;
  const next = (t.rating === n) ? 0 : n;
  t.rating = next;
  window.api.rateTrack(t.id, next).catch(() => {});
  toast(next ? `已评分 ${next} 星` : '已清除评分');
  if (after) after();
}

function starRow(t, after) {
  const box = document.createElement('div');
  box.className = 'row-stars';
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button');
    b.textContent = '★';
      b.classList.toggle('on', (t.rating || 0) >= i);
    b.addEventListener('click', (e) => { e.stopPropagation(); rateTrack(t, i, after); });
    box.appendChild(b);
  }
  return box;
}

function toggleTrackFav(t, after) {
  if (!t) return;
  const k = trackKey(t);
  if (favs.has(k)) favs.delete(k); else favs.add(k);
  settings.favs = [...favs];
  persistSettingsSoon();
  try {
    const cur = queue[playIndex];
    if (cur && trackKey(cur) === k) {
      const b = $('#btn-fav');
      if (b) { b.innerHTML = favs.has(k) ? ICONS.heartFill : ICONS.heart; b.classList.toggle('on', favs.has(k)); }
    }
  } catch (_) {}
  if (after) after();
}

/* 列表行配色：优先用封面提取出的专辑主色（七色系 / 黑白灰），缺缓存时先按专辑名兜底 */
function listPaletteForTrack(t, alb) {
  const cover = (t && (t.cover || t.artwork || '')) || (alb && alb.cover) || '';
  let pal = cover ? flowColorCache[cover] : null;
  if (!isFlowPalette(pal) && alb) pal = flowPaletteOf(alb);
  const ready = isFlowPalette(pal);
  let color;
  if (ready) {
    const picked = flowNotePickColorFromPalette(pal);
    color = picked && picked.color ? picked.color : '#D9461C';
  } else {
    color = flowHsvToHex(hueOf((t && (t.album || t.title)) || ''), .58, .64);
  }
  const ink = flowNoteContrast(color, '#111111') >= flowNoteContrast(color, '#FFFFFF') ? '#111111' : '#FFFFFF';
  const [r, g, b] = hexToRgb(color);
  return {
    color, ink,
    soft: `rgba(${r}, ${g}, ${b}, .10)`,
    line: `rgba(${r}, ${g}, ${b}, .42)`,
    ready
  };
}
function applyListRowPalette(row, t, alb) {
  if (!row) return false;
  const p = listPaletteForTrack(t, alb);
  row.style.setProperty('--row-color', p.color);
  row.style.setProperty('--row-ink', p.ink);
  row.style.setProperty('--row-soft', p.soft);
  row.style.setProperty('--row-line', p.line);
  return p.ready;
}

/* ---------- 移出 / 删除 确认框 ---------- */
let delResolve = null;
function askDel(text, head) {
  return new Promise((resolve) => {
    delResolve = resolve;
    $('#del-head').textContent = head || '移出音乐库';
    $('#del-text').textContent = text;
    $('#del-overlay').classList.remove('hidden');
  });
}
function closeDel(v) {
  $('#del-overlay').classList.add('hidden');
  const r = delResolve; delResolve = null;
  if (r) r(v);
}
$('#del-cancel').addEventListener('click', () => closeDel(null));
$('#del-keep').addEventListener('click', () => closeDel('keep'));
$('#del-file').addEventListener('click', () => closeDel('file'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && delResolve) closeDel(null); });

async function removeTracks(ids, label) {
  if (!ids || !ids.length) return;
  const choice = await askDel(
    `${label || '这些歌曲'}要移出音乐库。只从库移除不会动硬盘文件，但下载到音乐库的歌下次扫描会重新出现；连文件一起删不可恢复，只删除音乐库目录内的文件。`
  );
  if (!choice) return false;
  let lib;
  if (choice === 'file') {
    const r = await window.api.deleteTracks(ids);
    if (!r || !Array.isArray(r.lib)) { toast('删除失败'); return false; }
    lib = r.lib;
    if (r.kept) toast(`已删除 ${r.deleted} 首，另 ${r.kept} 首文件不在音乐库内，只从库移除`);
    else if (r.deleted) toast(`已删除 ${r.deleted} 首`);
    else toast('没有可删除的文件，已仅从库移除');
  } else {
    lib = await window.api.removeTracks(ids);
    if (!Array.isArray(lib)) { toast('移除失败'); return false; }
    toast('已从库中移除');
  }
  const removed = new Set(ids);
  if (queue && queue.some(t => removed.has(t.id))) {
    try { audio.pause(); } catch {}
    queue = []; playIndex = -1;
    $('#p-title').textContent = '未在播放'; $('#p-artist').textContent = '—';
    $('#p-artist').classList.remove('artist-link'); $('#p-artist').dataset.artist = '';
    $('#p-album').textContent = '—';
  }
  library = lib;
  coverNodes.clear(); flowTrack.innerHTML = '';
  closeFlowAlbum();
  renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
  return true;
}

let listFilter = '';

/* ---------------- Artists（资料库 · 艺人） ---------------- */
let artistFocus = '';
let artistSort = 'release';
let artistSortDir = -1;
let artistDirectoryScroll = 0;
try {
  const savedSort = localStorage.getItem('vn.artistSort');
  if (savedSort === 'release' || savedSort === 'download') artistSort = savedSort;
  const savedDir = Number(localStorage.getItem('vn.artistSortDir'));
  if (savedDir === 1 || savedDir === -1) artistSortDir = savedDir;
} catch (e) {}

function artistNameOf(raw) {
  const s = String(raw == null ? '' : raw).trim();
  return s || '未知艺术家';
}
function artistKeyOf(raw) {
  return faFoldTrad(artistNameOf(raw)).toLowerCase().replace(/\s+/g, ' ');
}
function artistDownloadTs(t) {
  const n = Number(t && (t.downloadedAt || t.addedAt));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e11 ? n * 1000 : n;
}
function artistReleaseInfo(t) {
  const raw = String((t && (t.releaseDate || t.date || t.year)) || '').trim();
  const m = raw.match(/(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?/);
  if (!m) return { ts: 0, label: '' };
  const ts = Number(m[1]) * 10000 + Number(m[2] || 1) * 100 + Number(m[3] || 1);
  return { ts, label: raw };
}
function fmtDownloadDate(ms) {
  const ts = Number(ms) || 0;
  if (ts <= 0) return '—';
  const d = new Date(ts < 1e11 ? ts * 1000 : ts);
  if (!Number.isFinite(d.getTime()) || d.getFullYear() < 2000) return '—';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}
function artistGroupsMap() {
  const map = new Map();
  for (const t of (library || [])) {
    if (!t || t.source === 'import') continue;
    const name = artistNameOf(t.artist);
    const key = artistKeyOf(name);
    let g = map.get(key);
    if (!g) { g = { key, name, names: new Map(), tracks: [], albums: new Set(), cover: '', coverTs: -1 }; map.set(key, g); }
    g.names.set(name, (g.names.get(name) || 0) + 1);
    g.tracks.push(t);
    const ak = normAlbum(t.album || '未知专辑');
    if (ak) g.albums.add(ak);
    const ri = artistReleaseInfo(t);
    if (t.cover && (!g.cover || ri.ts > g.coverTs)) { g.cover = t.cover; g.coverTs = ri.ts; }
  }
  for (const g of map.values()) {
    let best = '', bestN = -1;
    for (const [nm, n] of g.names) {
      const plain = faFoldTrad(nm) === nm;
      const bestPlain = best && faFoldTrad(best) === best;
      if (n > bestN || (n === bestN && plain && !bestPlain)) { best = nm; bestN = n; }
    }
    if (best) g.name = best;
    delete g.names;
  }
  return map;
}
function getArtistGroups() {
  return [...artistGroupsMap().values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-Hans-CN', { sensitivity: 'base' }) || a.name.localeCompare(b.name));
}
function getArtistGroup(raw) {
  return artistGroupsMap().get(artistKeyOf(raw)) || null;
}
function artistExists(raw) { return !!getArtistGroup(raw); }
function artistSortedTracks(tracks) {
  const mode = artistSort === 'download' ? 'download' : 'release';
  const dir = artistSortDir === 1 ? 1 : -1;
  const keyOf = mode === 'download' ? artistDownloadTs : (t => artistReleaseInfo(t).ts);
  return tracks.slice().sort((a, b) => {
    const va = keyOf(a), vb = keyOf(b);
    if (!va || !vb) {
      if (!va && vb) return 1;
      if (va && !vb) return -1;
      return 0;
    }
    if (va !== vb) return (va - vb) * dir;
    return 0;
  });
}
function isArtistTrackPlaying(t) {
  if (playIndex < 0 || !queue || !queue[playIndex]) return false;
  return trackKey(queue[playIndex]) === trackKey(t);
}
/* 艺人头像优先用 Apple Music 官方艺人页主图（主进程查询并缓存）；没查到就保留专辑封面垫底 */
const artistArtPromises = new Map();
const artistArtQueue = [];
let artistArtActive = 0;
const ARTIST_ART_CONCURRENCY = 2;
function artistArtPump() {
  while (artistArtActive < ARTIST_ART_CONCURRENCY && artistArtQueue.length) {
    const job = artistArtQueue.shift();
    artistArtActive += 1;
    Promise.resolve()
      .then(() => (window.api && typeof window.api.artistArtwork === 'function' ? window.api.artistArtwork({ name: job.name }) : null))
      .then(res => job.resolve(res && res.url ? res.url : null))
      .catch(() => job.resolve(null))
      .then(() => { artistArtActive -= 1; artistArtPump(); });
  }
}
function requestArtistArtwork(name) {
  const key = artistKeyOf(name);
  if (!key || key === '未知艺术家') return Promise.resolve(null);
  if (artistArtPromises.has(key)) return artistArtPromises.get(key);
  const p = new Promise(resolve => {
    artistArtQueue.push({ name, resolve });
    artistArtPump();
  });
  artistArtPromises.set(key, p);
  return p;
}
function paintArtistThumb(el, g) {
  if (!el || !g) return;
  el.textContent = '';
  el.style.backgroundImage = '';
  el.classList.remove('has-artist-photo');
  const artKey = g.key || artistKeyOf(g.name);
  el.dataset.artistThumb = artKey;
  if (g.cover) {
    el.style.background = '';
    el.style.backgroundImage = `url("${g.cover}")`;
    el.classList.add('has-cover');
  } else {
    const t = g.tracks.find(x => x && x.cover) || g.tracks[0];
    el.style.background = t ? coverBg(t) : 'linear-gradient(145deg,#3a3f47,#14161c)';
    el.textContent = Array.from(g.name)[0] || '♪';
    el.classList.remove('has-cover');
  }
  requestArtistArtwork(g.name).then(url => {
    if (!url || el.dataset.artistThumb !== artKey) return;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (el.dataset.artistThumb !== artKey) return;
      el.textContent = '';
      el.style.background = '';
      el.style.backgroundImage = `url("${url}")`;
      el.classList.add('has-cover', 'has-artist-photo');
    };
    img.src = url;
  });
}
function openArtist(rawName) {
  const g = getArtistGroup(rawName);
  if (!g) return;
  const view = $('#view-artists');
  if (currentView === 'artists' && !artistFocus && view) artistDirectoryScroll = view.scrollTop;
  artistFocus = g.name;
  switchView('artists', { keepArtistFocus: true });
}
function fillArtistLink(el, rawName, fallback, knownKeys) {
  if (!el) return;
  el.textContent = '';
  const name = rawName == null ? '' : String(rawName).trim();
  const label = name || fallback || '—';
  const exists = name && (knownKeys ? knownKeys.has(artistKeyOf(name)) : artistExists(name));
  if (exists) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'artist-link-btn';
    btn.textContent = label;
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => { e.stopPropagation(); openArtist(name); });
    el.appendChild(btn);
  } else {
    el.textContent = label;
  }
}

function renderArtists(opts = {}) {
  const root = $('#artists-root');
  const view = $('#view-artists');
  if (!root || !view) return;
  const prevRows = root.querySelector('.artist-song-rows');
  const prevRowsScroll = prevRows ? prevRows.scrollTop : 0;
  const prevViewScroll = view.scrollTop;
  const g = artistFocus ? getArtistGroup(artistFocus) : null;
  root.innerHTML = '';
  view.classList.toggle('artist-detail-open', !!g);
  if (g) renderArtistDetail(root, g);
  else {
    if (artistFocus) artistFocus = '';
    renderArtistDirectory(root);
  }
  if (g) {
    view.scrollTop = 0;
    const rows = root.querySelector('.artist-song-rows');
    if (rows) rows.scrollTop = opts.resetRows ? 0 : prevRowsScroll;
  } else if (typeof opts.directoryScroll === 'number') {
    view.scrollTop = opts.directoryScroll;
  } else {
    view.scrollTop = opts.top ? 0 : prevViewScroll;
  }
}

function renderArtistDirectory(root) {
  const groups = getArtistGroups();
  const head = document.createElement('div');
  head.className = 'artists-dir-head';
  const count = document.createElement('span');
  count.className = 'artists-dir-count';
  count.textContent = groups.length
    ? `${groups.length} 位艺人 · ${groups.reduce((n, g) => n + g.tracks.length, 0)} 首歌曲`
    : '';
  head.appendChild(count);
  root.appendChild(head);
  if (!groups.length) {
    const empty = document.createElement('div');
    empty.className = 'artists-empty';
    empty.textContent = '还没有艺人';
    root.appendChild(empty);
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'artists-grid';
  groups.forEach((g, i) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'artist-entry';
    item.dataset.artist = g.name;
    const idx = document.createElement('span');
    idx.className = 'artist-entry-idx';
    idx.textContent = String(i + 1).padStart(2, '0');
    const thumb = document.createElement('span');
    thumb.className = 'artist-entry-thumb';
    paintArtistThumb(thumb, g);
    const name = document.createElement('span');
    name.className = 'artist-entry-name';
    name.textContent = g.name;
    const meta = document.createElement('span');
    meta.className = 'artist-entry-meta';
    meta.textContent = `${g.tracks.length} 首${g.albums.size ? ` · ${g.albums.size} 张专辑` : ''}`;
    item.append(idx, thumb, name, meta);
    item.addEventListener('click', () => openArtist(g.name));
    grid.appendChild(item);
  });
  root.appendChild(grid);
}

function renderArtistDetail(root, g) {
  const detail = document.createElement('div');
  detail.className = 'artist-detail';

  const top = document.createElement('div');
  top.className = 'artist-detail-top';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'artist-back';
  back.textContent = '← 全部艺人';
  back.addEventListener('click', () => {
    artistFocus = '';
    renderArtists({ directoryScroll: artistDirectoryScroll });
  });
  top.appendChild(back);

  const hero = document.createElement('div');
  hero.className = 'artist-hero';
  const cover = document.createElement('div');
  cover.className = 'artist-hero-cover';
  paintArtistThumb(cover, g);
  const info = document.createElement('div');
  info.className = 'artist-hero-info';
  const h = document.createElement('h1');
  h.className = 'artist-hero-name';
  h.textContent = g.name;
  const meta = document.createElement('div');
  meta.className = 'artist-hero-meta';
  meta.textContent = `${g.tracks.length} 首歌曲${g.albums.size ? ` · ${g.albums.size} 张专辑` : ''}`;
  info.append(h, meta);

  const sorts = document.createElement('div');
  sorts.className = 'artist-sorts';
  sorts.setAttribute('role', 'group');
  sorts.setAttribute('aria-label', '排序方式');
  const sortBtn = (mode, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    const active = artistSort === mode;
    b.className = 'artist-sort-btn' + (active ? ' active' : '');
    b.dataset.sort = mode;
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
    const txt = document.createElement('span');
    txt.textContent = label;
    const arrow = document.createElement('span');
    arrow.className = 'artist-sort-arrow';
    arrow.textContent = active ? (artistSortDir === 1 ? '↑' : '↓') : '↓';
    b.append(txt, arrow);
    b.addEventListener('click', () => {
      if (artistSort === mode) artistSortDir = -artistSortDir;
      else { artistSort = mode; artistSortDir = -1; }
      try {
        localStorage.setItem('vn.artistSort', artistSort);
        localStorage.setItem('vn.artistSortDir', String(artistSortDir));
      } catch (e) {}
      renderArtists({ resetRows: true });
    });
    return b;
  };
  sorts.append(sortBtn('release', '发行日期'), sortBtn('download', '下载日期'));
  hero.append(cover, info, sorts);

  const table = document.createElement('div');
  table.className = 'artist-table';
  table.dataset.sort = artistSort;
  const cols = document.createElement('div');
  cols.className = 'artist-song-cols';
  ['', '标题', '专辑', '发行日期', '下载日期', '时长'].forEach((label) => {
    const s = document.createElement('span');
    s.textContent = label;
    cols.appendChild(s);
  });

  const rowsBox = document.createElement('div');
  rowsBox.className = 'artist-song-rows';
  const sorted = artistSortedTracks(g.tracks);
  sorted.forEach((t) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'artist-song-row' + (isArtistTrackPlaying(t) ? ' playing' : '');
    row.dataset.trackId = String(t.id || '');
    const cov = document.createElement('span');
    cov.className = 'artist-song-cover';
    if (t.cover) cov.style.backgroundImage = `url("${t.cover}")`;
    else { cov.style.background = coverBg(t); cov.textContent = '💿'; }
    const title = document.createElement('span');
    title.className = 'artist-song-title';
    title.textContent = t.title || '—';
    const album = document.createElement('span');
    album.className = 'artist-song-album';
    album.textContent = t.album || '—';
    const rel = artistReleaseInfo(t);
    const release = document.createElement('span');
    release.className = 'artist-song-date is-release';
    release.textContent = rel.label || '—';
    const dl = document.createElement('span');
    dl.className = 'artist-song-date is-download';
    dl.textContent = fmtDownloadDate(artistDownloadTs(t));
    const dur = document.createElement('span');
    dur.className = 'artist-song-dur';
    dur.textContent = fmt(t.duration || 0);
    row.append(cov, title, album, release, dl, dur);
    row.addEventListener('click', () => {
      const list = artistSortedTracks(g.tracks);
      const idx = list.findIndex(x => trackKey(x) === trackKey(t));
      if (idx < 0) return;
      queue = list;
      playIndex = idx;
      startTrack(t);
    });
    rowsBox.appendChild(row);
  });
  table.append(cols, rowsBox);
  detail.append(top, hero, table);
  root.appendChild(detail);
}
function refreshArtistsIfActive() {
  if (currentView === 'artists' && typeof renderArtists === 'function') renderArtists();
}

function renderList() {
  const onlineAlbums = allAlbums().filter(a => (a.sources || []).includes('netease') && a.primarySource === 'netease');
  const onlineRows = [];
  onlineAlbums.forEach(a => (a.tracks || []).forEach((t, idx) => onlineRows.push({ album: a, track: t, idx })));
  const total = library.length + onlineRows.length;
  const fq = String(listFilter || '').trim().toLowerCase();
  const hit = (t, extra) => !fq || [t.title, t.artist, t.album, t.genre, extra].some(s => String(s || '').toLowerCase().includes(fq));
  const localRows = fq ? library.map((t, i) => ({ t, i })).filter(x => hit(x.t)) : library.map((t, i) => ({ t, i }));
  const shownOnline = fq ? onlineRows.filter(x => hit(x.track, x.album && x.album.name)) : onlineRows;
  $('#list-count').textContent = total
    ? (fq ? `筛选出 ${localRows.length + shownOnline.length} 首 / 共 ${total} 首` : `共 ${total} 首${onlineRows.length ? ` · 网易云 ${onlineRows.length} 首` : ''}`)
    : '';
  $('#settings-count').textContent = total ? `当前 ${total} 首` : '音乐库为空';
  const box = $('#song-list');
  const keepScroll = box.scrollTop;
  box.innerHTML = '';
  if (!total) {
    box.innerHTML = '<div style="padding:40px;text-align:center" class="muted">还没有歌曲，点右上角「导入文件夹」开始</div>';
    return;
  }
  if (fq && !localRows.length && !shownOnline.length) {
    const none = document.createElement('div');
    none.className = 'muted'; none.style.cssText = 'padding:40px;text-align:center';
    none.textContent = '没有匹配「' + listFilter.trim() + '」的歌曲';
    box.appendChild(none);
    return;
  }

  let localAlbums = [];
  try { localAlbums = getAlbums(); } catch (_) {}
  const albumByKey = new Map();
  localAlbums.forEach(a => albumByKey.set(String(a.key), a));
  const artistKnownKeys = new Set(artistGroupsMap().keys());
  const playMap = statsStore().tracks || {};
  const colorQueue = [];
  let needPalette = false;

  const decorateRow = (row, t, album) => {
    const covUrl = t.cover || (album && album.cover) || '';
    const cov = covUrl ? `style="background-image:url('${covUrl}')"` : `style="background:${coverBg(t)}"`;
    const genre = String(t.genre || (album && album.genre) || '').trim() || guessGenre(t);
    const playRec = playMap[String(t.id || trackKey(t))] || {};
    const plays = Number(playRec.plays) || 0;
    row.innerHTML = `
      <div class="row-cover" ${cov}>${covUrl ? '' : '💿'}</div>
      <div class="row-main"><div class="row-title"></div></div>
      <button class="row-more" type="button">⋯</button>
      <div class="row-dur">${fmt(t.duration)}</div>
      <div class="row-artist"></div>
      <div class="row-album"></div>
      <div class="row-genre"></div>
      <button class="row-fav" type="button">★</button>
      <div class="row-plays">${plays > 0 ? String(plays) : '—'}</div>`;
    const titleEl = row.querySelector('.row-title');
    titleEl.textContent = t.title || '—';
    fillArtistLink(row.querySelector('.row-artist'), t.artist, '—', artistKnownKeys);
    row.querySelector('.row-album').textContent = t.album || (album && album.name) || '—';
    row.querySelector('.row-genre').textContent = genre;
    const fav = row.querySelector('.row-fav');
    fav.classList.toggle('on', favs.has(trackKey(t)));
    fav.addEventListener('click', (e) => { e.stopPropagation(); toggleTrackFav(t, () => renderList()); });
    const more = row.querySelector('.row-more');
    more.addEventListener('click', (e) => { e.stopPropagation(); openProps(t); });
    const stars = starRow(t, () => { renderList(); });
    row.insertBefore(stars, row.querySelector('.row-plays'));
    const del = document.createElement('button');
    del.className = 'row-del'; del.textContent = '✕';
    row.appendChild(del);
    const ready = applyListRowPalette(row, t, album);
    if (!ready) needPalette = true;
    colorQueue.push({ row, t, album });
    return { del, titleEl };
  };

  localRows.forEach(({ t, i }) => {
    const row = document.createElement('div');
    row.className = 'song-row' + (queue === library && playIndex === i ? ' playing' : '');
    row.dataset.trackId = String(t.id);
    row.addEventListener('pointerdown', (e) => beginSongDrag(row, t, e));
    const alb = albumByKey.get(normAlbum(t.album || '未知专辑')) || null;
    const { del } = decorateRow(row, t, alb);
    del.addEventListener('click', (e) => { e.stopPropagation(); removeTracks([t.id], `《${t.title}》`); });
    row.addEventListener('click', () => { if (Date.now() < songClickBlock) return; flowIndex = i; playFromLibrary(i); });
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); openProps(t); });
    box.appendChild(row);
  });
  shownOnline.forEach(({ album, track: t, idx }) => {
    const row = document.createElement('div');
    row.className = 'song-row' + (queue === album.tracks && playIndex === idx ? ' playing' : '');
    const { del, titleEl } = decorateRow(row, t, album);
    const badge = document.createElement('span');
    badge.className = 'search-badge';
    badge.textContent = '网易云';
    titleEl.appendChild(badge);
    del.addEventListener('click', (e) => { e.stopPropagation(); removeNeteaseAlbum(album.id, album.name); });
    row.addEventListener('click', () => { queue = album.tracks; playIndex = idx; startTrack(t); });
    box.appendChild(row);
  });
  box.scrollTop = keepScroll;
  if (needPalette && typeof ensureFlowColors === 'function') {
    Promise.resolve(ensureFlowColors()).then(() => {
      colorQueue.forEach(({ row, t, album }) => { if (row.isConnected) applyListRowPalette(row, t, album); });
    }).catch(() => {});
  }
}

let songDrag = null;
let songClickBlock = 0;
function beginSongDrag(row, t, e) {
  if (e.button !== 0 || songDrag) return;
  if (e.target.closest('button, input, textarea, .row-stars')) return;
  const sx = e.clientX, sy = e.clientY;
  let started = false;
  const cleanup = () => {
    window.removeEventListener('pointermove', probe);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  };
  const stop = () => cleanup();
  const start = (ev) => {
    if (started) return;
    started = true;
    cleanup();
    startSongDrag(row, t, ev);
  };
  const probe = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) start(ev);
  };
  window.addEventListener('pointermove', probe);
  window.addEventListener('pointerup', stop, { once: true });
  window.addEventListener('pointercancel', stop, { once: true });
}
function startSongDrag(row, t, ev) {
  const box = $('#song-list');
  const rect = row.getBoundingClientRect();
  const ph = document.createElement('div');
  ph.className = 'song-row row-ph';
  ph.style.height = rect.height + 'px';
  box.insertBefore(ph, row);
  document.body.appendChild(row);
  row.classList.add('dragging');
  row.style.left = rect.left + 'px';
  row.style.top = rect.top + 'px';
  row.style.width = rect.width + 'px';
  row.style.height = rect.height + 'px';
  songDrag = { row, ph, box, track: t, offX: ev.clientX - rect.left, offY: ev.clientY - rect.top };
  document.body.classList.add('reordering');
  document.body.style.userSelect = 'none';
  const move = (e) => {
    if (!songDrag) return;
    const w = row.offsetWidth || rect.width;
    const h = row.offsetHeight || rect.height;
    row.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, e.clientX - songDrag.offX)) + 'px';
    row.style.top = Math.max(4, Math.min(window.innerHeight - h - 4, e.clientY - songDrag.offY)) + 'px';
    placeSongPlaceholder(e.clientY);
  };
  const end = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    finishSongDrag();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end, { once: true });
  window.addEventListener('pointercancel', end, { once: true });
}
function placeSongPlaceholder(y) {
  const d = songDrag;
  if (!d) return;
  const rows = [...d.box.children].filter(el => el !== d.ph && el !== d.row && el.classList.contains('song-row'));
  if (!rows.length) return;
  let best = null, bestD = Infinity;
  rows.forEach((el) => {
    const r = el.getBoundingClientRect();
    const dist = Math.abs(r.top + r.height / 2 - y);
    if (dist < bestD) { bestD = dist; best = { el, r }; }
  });
  if (!best) return;
  const target = y < best.r.top + best.r.height / 2 ? best.el : best.el.nextSibling;
  if (d.ph.nextSibling === target || d.ph === target) return;
  d.box.insertBefore(d.ph, target);
}
function finishSongDrag() {
  const d = songDrag;
  if (!d) return;
  const wasLibraryQueue = queue === library;
  const currentId = queue[playIndex] && queue[playIndex].id;
  d.box.insertBefore(d.row, d.ph);
  d.ph.remove();
  d.row.classList.remove('dragging');
  d.row.style.left = d.row.style.top = d.row.style.width = d.row.style.height = '';
  const ids = [...d.box.querySelectorAll('.song-row[data-track-id]')].map(r => r.dataset.trackId);
  const byId = new Map(library.map(t => [String(t.id), t]));
  const ordered = ids.map(id => byId.get(String(id))).filter(Boolean);
  if (ordered.length === library.length) library = ordered;
  songDrag = null;
  document.body.classList.remove('reordering');
  document.body.style.userSelect = '';
  songClickBlock = Date.now() + 320;
  settings.trackOrder = library.map(t => String(t.id));
  saveSettingsNow();
  if (wasLibraryQueue) {
    queue = library;
    playIndex = currentId ? library.findIndex(t => String(t.id) === String(currentId)) : -1;
  }
  renderList();
  toast('歌曲顺序已保存');
}

/* ---------------- import / scan ---------------- */
async function importFolder() {
  $('#scan-overlay').classList.remove('hidden');
  $('#scan-text').textContent = '正在扫描音乐…';
  try {
    const result = await window.api.scanLibrary();
    if (result) {
      library = result;
      flowIndex = Math.min(flowIndex, Math.max(0, library.length - 1));
      renderFlow(); renderList();
      toast(`音乐库已更新，共 ${library.length} 首`);
    }
  } catch (e) {
    toast('导入失败：' + e.message);
  }
  $('#scan-overlay').classList.add('hidden');
}
window.api.onScanProgress(({ done, total }) => {
  $('#scan-text').textContent = `正在读取元数据与封面… ${done} / ${total}`;
});
$('#btn-import-empty').addEventListener('click', importFolder);
$('#btn-import-list').addEventListener('click', importFolder);
$('#btn-import-settings').addEventListener('click', importFolder);
$('#btn-clear-lib').addEventListener('click', async () => {
  library = await window.api.clearLibrary();
  if (queue === library) { audio.pause(); audio.src = ''; playIndex = -1; queue = []; }
  flowIndex = 0;
  renderFlow(); renderList();
  toast('音乐库已清空');
});

/* ---------------- 文字修正（繁 / 简批量整理本地曲库） ---------------- */
let textFixDir = 's';
let textFixBusy = false;
function setTextFixStatus(msg) {
  const el = $('#textfix-status');
  if (el) el.textContent = msg || '';
  const vn = $('#vn-textfix-status');
  if (vn) vn.textContent = msg || '尚未执行';
}
function applyTextFixDirUI() {
  $$('#textfix-dir-row .theme-chip, #vn-seg-textfix button').forEach(b => b.classList.toggle('active', b.dataset.dir === textFixDir));
}
function remapAlbumSettingKeys(map) {
  if (!map || !map.size) return;
  const mapKey = (k) => (map.has(k) ? map.get(k) : k);
  const remapKeyedList = (list) => {
    const seen = new Set();
    const out = [];
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const next = e.key !== undefined ? { ...e, key: mapKey(e.key) } : e;
      if (next.key !== undefined) {
        if (seen.has(next.key)) continue;
        seen.add(next.key);
      }
      out.push(next);
    }
    return out;
  };
  if (Array.isArray(settings.albumCollection)) settings.albumCollection = remapKeyedList(settings.albumCollection);
  if (Array.isArray(settings.albumTickets)) settings.albumTickets = remapKeyedList(settings.albumTickets);
  if (Array.isArray(settings.albumOrder)) settings.albumOrder = [...new Set(settings.albumOrder.map(mapKey))];
  for (const field of ['albumDescriptions', 'collectionReleases', 'wallSpans', 'wallSlots']) {
    const src = settings[field];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    const out = {};
    for (const [k, v] of Object.entries(src)) {
      const nk = mapKey(k);
      if (!(nk in out)) out[nk] = v;
    }
    settings[field] = out;
  }
  if (settings.wallSlots && typeof settings.wallSlots === 'object') wallUserSlots = settings.wallSlots;
}
async function runLibraryTextFix() {
  if (textFixBusy) return;
  textFixBusy = true;
  const btn = $('#btn-textfix-apply');
  if (btn) { btn.disabled = true; btn.textContent = '正在修正…'; }
  setTextFixStatus('正在修正曲库文字…');
  try {
    const dir = textFixDir === 't' ? 't' : 's';
    const oldLib = library.map(t => (t && typeof t === 'object' ? { ...t } : t));
    const customs = Array.isArray(settings.customAlbums) ? settings.customAlbums : [];
    const oldCustom = customs.map(c => (c && typeof c === 'object' ? { ...c } : c));
    const res = await window.api.convertLibraryText({ to: dir });
    const nextLib = res && Array.isArray(res.library) ? res.library : null;
    if (!nextLib) throw new Error('未能读取转换结果');
    const keyMap = new Map();
    const oldById = new Map(oldLib.filter(Boolean).map(t => [t.id, t]));
    for (const nt of nextLib) {
      const ot = nt && oldById.get(nt.id);
      if (!ot) continue;
      const ok = normAlbum(ot.album || '未知专辑');
      const nk = normAlbum(nt.album || '未知专辑');
      if (ok !== nk && !keyMap.has(ok)) keyMap.set(ok, nk);
    }
    if (customs.length) {
      const texts = [];
      for (const c of customs) { texts.push((c && c.name) || '', (c && c.artist) || ''); }
      const converted = await window.api.convertTexts({ to: dir, texts });
      if (Array.isArray(converted) && converted.length === texts.length) {
        customs.forEach((c, i) => {
          if (!c || typeof c !== 'object') return;
          const oldName = c.name || '';
          const oldArtist = c.artist || '';
          const ok = c.key || normAlbum(oldName);
          const newName = converted[i * 2] == null ? oldName : converted[i * 2];
          const newArtist = converted[i * 2 + 1] == null ? oldArtist : converted[i * 2 + 1];
          const nk = normAlbum(newName);
          if (ok !== nk && !keyMap.has(ok)) keyMap.set(ok, nk);
          c.name = newName;
          c.artist = newArtist;
          c.key = nk;
        });
      }
    }
    if (keyMap.size) remapAlbumSettingKeys(keyMap);
    const customChanged = customs.some((c, i) => oldCustom[i] && c && (
      c.name !== oldCustom[i].name || c.artist !== oldCustom[i].artist || c.key !== oldCustom[i].key
    ));
    if (customChanged || keyMap.size) persistSettingsSoon();
    library = nextLib;
    if (Array.isArray(queue) && queue.length) {
      const byId = new Map(library.map(t => [t && t.id, t]));
      queue = queue.map(t => (t && byId.get(t.id)) || t);
    }
    coverNodes.clear();
    flowTrack.innerHTML = '';
    renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
    if (queue[playIndex]) updatePlayerUI(queue[playIndex]);
    if (currentView === 'collection') renderCollection();
    const label = dir === 't' ? '繁体' : '简体';
    if (!oldLib.length && !customs.length) {
      setTextFixStatus('曲库为空，无需修正');
    } else if ((res.changedFields || 0) > 0 || customChanged) {
      setTextFixStatus(`已转为${label}：${res.changedTracks || 0} 首歌曲，${res.changedFields || 0} 处文字` + (customChanged ? '，自定义专辑已同步' : ''));
    } else {
      setTextFixStatus(`曲库文字已是${label}，无需修正`);
    }
  } catch (e) {
    setTextFixStatus('修正失败：' + (e && e.message ? e.message : '未知错误'));
  } finally {
    textFixBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = '修正曲库文字'; }
  }
}
$$('#textfix-dir-row .theme-chip').forEach(b => b.addEventListener('click', () => {
  textFixDir = b.dataset.dir === 't' ? 't' : 's';
  settings.textFixDir = textFixDir;
  applyTextFixDirUI();
  persistSettingsSoon();
  setTextFixStatus('');
}));
$('#btn-textfix-apply').addEventListener('click', runLibraryTextFix);

/* ---------------- Apple Music ---------------- */
function waitForMusicKit(timeout = 8000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll() {
      if (window.MusicKit) return resolve(window.MusicKit);
      if (Date.now() - t0 > timeout) return reject(new Error('MusicKit 加载超时（检查网络）'));
      setTimeout(poll, 200);
    })();
  });
}

async function ensureMusic() {
  if (music) return music;
  if (!settings.amToken) throw new Error('请先在「设置」中填入 MusicKit Developer Token');
  const MK = await waitForMusicKit();
  music = MK.configure({
    developerToken: settings.amToken.trim(),
    app: { name: 'parallel', build: '0.1.0' }
  });
  music.addEventListener('playbackStateDidChange', () => {
    if (playerKind !== 'musickit') return;
    updatePlayBtn(); renderFlow();
    if (music.isPlaying) flowFocusAutoEnter();
    const s = music.playbackState;
    if (s === 10 || s === 'completed') nextTrack(true);
  });
  music.addEventListener('playbackTimeDidChange', () => {
    if (playerKind === 'musickit') updateProgress();
  });
  try { music.volume = audio.volume; } catch {}
  return music;
}

async function amLoginSync() {
  const statusEl = $('#am-status');
  try {
    statusEl.textContent = '正在连接 MusicKit…';
    const m = await ensureMusic();
    statusEl.textContent = '等待 Apple ID 授权（弹窗登录）…';
    await m.authorize();
    amAuthorized = true;
    statusEl.textContent = '已授权，正在同步资料库…';

    const tracks = [];
    let next = '/v1/me/library/songs?limit=100';
    let pages = 0;
    while (next && pages < 5) {
      const res = await m.api.music(next);
      const data = res.data || res;
      for (const s of (data.data || [])) {
        const a = s.attributes || {};
        tracks.push({
          source: 'apple',
          amId: s.id,
          title: a.name || '未知歌曲',
          artist: a.artistName || '未知艺术家',
          album: a.albumName || '',
          duration: (a.durationInMillis || 0) / 1000,
          artwork: a.artwork ? a.artwork.url.replace('{w}', '400').replace('{h}', '400') : null,
          previewUrl: (a.previews && a.previews[0] && a.previews[0].url) || null
        });
      }
      next = data.next || null;
      pages++;
    }
    amTracks = tracks;
    statusEl.textContent = `已连接 · 同步到 ${tracks.length} 首资料库歌曲（含你收藏的音乐）`;
    statusEl.classList.add('ok');
    $('#btn-am-login').textContent = '重新同步资料库';
    renderAmGrid(tracks, '资料库');
    toast(`Apple Music 同步完成：${tracks.length} 首`);
  } catch (e) {
    console.warn(e);
    statusEl.textContent = '连接失败：' + (e.message || e);
    statusEl.classList.remove('ok');
  }
}

function amNorm(s) {
  return String(s || '').toLowerCase().normalize('NFKC').replace(/[\s\-_'`"“”‘’·.,!?，。！？（）()\[\]【】&]/g, '');
}

/* 常见繁简字折叠：搜索「龙卷风」时也能对上「龍捲風」，避免只靠英文/拼音命中 */
const AM_T2S_PAIRS = [
  '龍龙','捲卷','風风','傑杰','倫伦','專专','輯辑','愛爱','夢梦','時时','間间','無无','與与','過过',
  '這这','麼么','樣样','還还','讓让','說说','對对','為为','個个','們们','來来','會会','裡里','後后',
  '開开','關关','長长','門门','問问','見见','現现','實实','際际','體体','驗验','聽听','聲声','樂乐',
  '隊队','車车','書书','東东','馬马','鳥鸟','魚鱼','點点','電电','話话','語语','讀读','寫写','學学',
  '國国','園园','圓圆','歲岁','萬万','億亿','記记','認认','識识','該该','請请','謝谢','親亲','觀观',
  '覺觉','視视','臺台','灣湾','葉叶','蕭萧','張张','陳陈','劉刘','黃黄','吳吴','鄭郑','孫孙','楊杨',
  '趙赵','衛卫','雲云','霧雾','陽阳','陰阴','燈灯','藍蓝','綠绿','紅红','遠远','邊边','島岛','廣广',
  '廳厅','飛飞','夢梦','嗎吗','呢呢','誰谁','從从','給给','帶带','雙双','號号','總总','經经','過过',
  '還还','進进','運运','選选','鐘钟','鍾钟','鏡镜','靜静','響响','頁页','頂顶','項项','順顺','須须',
  '預预','領领','頭头','題题','顏颜','願愿','類类','顯显','風风','飄飘','飲饮','飯饭','館馆','體体'
];
const AM_T2S = (() => {
  const m = {};
  for (const p of AM_T2S_PAIRS) {
    const a = Array.from(p);
    if (a.length >= 2) m[a[0]] = a[1];
  }
  return m;
})();
function amFold(s) {
  const folded = Array.from(String(s || '')).map(ch => AM_T2S[ch] || ch).join('');
  return amNorm(folded);
}
function amYearOf(r) {
  const d = r && r.releaseDate ? new Date(r.releaseDate) : null;
  return d && !isNaN(d.getTime()) ? String(d.getFullYear()) : '';
}
function amYearMonthOf(r) {
  const d = r && r.releaseDate ? new Date(r.releaseDate) : null;
  return d && !isNaN(d.getTime()) ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') : '';
}

function amTrackFromItunes(r, sf) {
  return {
    source: 'apple',
    amId: null,
    title: r.trackName,
    artist: r.artistName,
    artistId: r.artistId ? String(r.artistId) : null,
    album: r.collectionName || '',
    duration: (r.trackTimeMillis || 0) / 1000,
    artwork: (r.artworkUrl100 || '').replace('100x100', '400x400'),
    previewUrl: r.previewUrl || null,
    catalogId: r.trackId ? String(r.trackId) : null,
    albumId: r.collectionId ? String(r.collectionId) : null,
    trackNumber: Number(r.trackNumber) || 0,
    discNumber: Number(r.discNumber) || 1,
    trackCount: Number(r.trackCount) || 0,
    year: amYearOf(r),
    releaseDate: r.releaseDate || '',
    storefront: sf
  };
}

let amSearchState = null;   // { term, groups, totalHits, error }
let amSearchSeq = 0;

async function amItunesJson(url) {
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(tm);
  }
}

/* 中文查询优先台/港区（曲库更全、专辑名更接近原始发行），英文查询优先美区 */
function amStorePriority(term) {
  return /[\u3400-\u9fff]/.test(term) ? ['tw', 'hk', 'cn', 'jp', 'us'] : ['us', 'tw', 'hk', 'jp', 'cn'];
}

/* 搜歌而不是搜专辑：保留 iTunes 自己的相关度顺序，只做两件事——
   1) 多词查询时命中词更全的排前面；2) 现场/伴奏/翻唱等版本排到录音室版后面 */
function amSongMatch(t, tokens) {
  const title = amFold(t.title);
  const artist = amFold(t.artist);
  const album = amFold(t.album);
  const hay = title + ' ' + artist + ' ' + album;
  let matched = 0;
  for (const tk of tokens) if (hay.includes(tk)) matched++;
  if (!matched) return null;
  const ver = title + ' ' + album;
  let penalty = 0;
  if (/instrumental|伴奏|karaoke|ktv|翻唱|cover|tribute|鋼琴|钢琴|純音樂|纯音乐|remix|dj|演奏/.test(ver + ' ' + artist)) penalty += 2;
  if (/live|演唱會|演唱会|現場|现场|巡迴|巡回|unplugged|concert/.test(ver)) penalty += 1;
  return { matched, penalty };
}

async function amSearch() {
  const term = $('#am-search-input').value.trim();
  if (!term) return;
  const btn = $('#btn-am-search');
  const oldLabel = btn.textContent;
  btn.disabled = true; btn.textContent = '搜索中…';
  const seq = ++amSearchSeq;
  try {
    const tokens = term.split(/\s+/).map(amFold).filter(Boolean);
    const stores = amStorePriority(term);
    const batches = await Promise.all(stores.map(async (sf) => {
      try {
        const url = 'https://itunes.apple.com/search?term=' + encodeURIComponent(term)
          + '&entity=song&limit=50&country=' + sf.toUpperCase();
        const data = await amItunesJson(url);
        return { sf, results: (data && data.results) || [], failed: false };
      } catch { return { sf, results: [], failed: true }; }
    }));
    if (seq !== amSearchSeq) return;

    /* 1) 跨区按「歌名 + 歌手」去重；同一首只留匹配更好的区服版本（同级保留优先区服） */
    const bestBySong = new Map();
    let order = 0;
    for (const batch of batches) {
      for (const r of batch.results) {
        if (!r || !r.trackName) continue;
        const t = amTrackFromItunes(r, batch.sf);
        const m = amSongMatch(t, tokens);
        if (!m) continue;
        const uniq = amFold(t.title) + '|' + amFold(t.artist);
        const cand = { t, matched: m.matched, penalty: m.penalty, order: order++ };
        const prev = bestBySong.get(uniq);
        if (!prev) bestBySong.set(uniq, cand);
        else if (cand.matched > prev.matched || (cand.matched === prev.matched && cand.penalty < prev.penalty)) {
          bestBySong.set(uniq, cand);
        }
      }
    }

    /* 2) 结果沿用 iTunes 相关度顺序（命中词更全、非 Live/伴奏优先），再归并到专辑：一组 = 一张专辑 */
    const ranked = [...bestBySong.values()].sort((a, b) =>
      b.matched - a.matched || a.penalty - b.penalty || a.order - b.order
    );
    const albumMap = new Map();
    const groups = [];
    for (const item of ranked) {
      const t = item.t;
      const ym = amYearMonthOf(t) || t.year || '';
      /* 正式专辑（>=4 首）用「歌手+发行年月+曲目数」归并，兼容不同区服的专辑译名差异（如 同名專輯 / 杰倫）；
         单曲/EP 仍按专辑名区分，避免同月发行的不同单曲被并在一起 */
      const akey = t.trackCount >= 4
        ? amFold(t.artist) + '|' + ym + '|' + t.trackCount
        : amFold(t.artist) + '|' + amFold(t.album);
      let g = albumMap.get(akey);
      if (!g) {
        g = {
          key: akey, name: t.album || '未知专辑', artist: t.artist,
          cover: t.artwork || '', collectionId: t.albumId || null,
          storefront: t.storefront || 'tw', trackCount: t.trackCount || 0,
          year: t.year || '', hits: [],
          open: false, loading: false, error: '', tracks: null
        };
        albumMap.set(akey, g);
        groups.push(g);
      }
      if (g.hits.length < 12) g.hits.push(t);
    }

    const topGroups = groups.slice(0, 24);
    amSearchState = {
      term, groups: topGroups,
      totalHits: topGroups.reduce((n, g) => n + g.hits.length, 0),
      error: (!bestBySong.size && batches.every(b => b.failed)) ? '搜索失败（网络问题）' : ''
    };
    amRerenderSearch();
  } catch (e) {
    if (seq === amSearchSeq) {
      amSearchState = { term, groups: [], totalHits: 0, error: '搜索失败：' + (e.message || e) };
      amRerenderSearch();
    }
  } finally {
    if (seq === amSearchSeq) { btn.disabled = false; btn.textContent = oldLabel || '搜索'; }
  }
}

function amRerenderSearch() {
  const view = document.getElementById('view-apple');
  const sc = view ? view.scrollTop : 0;
  renderAmSearch();
  if (view) view.scrollTop = sc;
}

function amDownloadSearchTrack(t) {
  if (amDlRunning || !t) return;
  const u = amTrackUrl(t);
  if (!u) return;
  amDoDownload({ name: t.title, urls: [u] });
}

async function amDownloadSearchAlbum(group) {
  if (amDlRunning || !group) return;
  let tracks = group.tracks;
  if (!tracks || !tracks.length) tracks = await amLoadAlbumTracks(group);
  if (amDlRunning || !tracks || !tracks.length) return;
  const seen = new Set(); const urls = [];
  for (const t of tracks) {
    if (amIsDownloaded(t)) continue;
    const u = amTrackUrl(t);
    if (!u) continue;
    const k = dlKeyOf(t.title, t.artist);
    if (seen.has(k)) continue;
    seen.add(k); urls.push(u);
  }
  if (!urls.length) { amRerenderSearch(); return; }
  amDoDownload({ name: `《${group.name}》`, urls });
}

async function amLoadAlbumTracks(group) {
  if (!group || group.loading || group.tracks) return group && group.tracks;
  if (!group.collectionId) { group.error = '这张专辑暂时无法展开'; amRerenderSearch(); return null; }
  group.loading = true; group.error = '';
  amRerenderSearch();
  try {
    const sf = group.storefront || 'tw';
    const url = 'https://itunes.apple.com/lookup?id=' + encodeURIComponent(group.collectionId)
      + '&entity=song&limit=200&country=' + sf.toUpperCase();
    const data = await amItunesJson(url);
    const seen = new Set(); const tracks = [];
    for (const r of (data && data.results) || []) {
      if (!r || r.wrapperType !== 'track' || !r.trackName) continue;
      const t = amTrackFromItunes(r, sf);
      const k = t.catalogId || (amFold(t.title) + '|' + (t.discNumber || 1) + '|' + (t.trackNumber || 0));
      if (seen.has(k)) continue;
      seen.add(k); tracks.push(t);
    }
    tracks.sort((a, b) => (a.discNumber || 1) - (b.discNumber || 1) || (a.trackNumber || 0) - (b.trackNumber || 0));
    group.tracks = tracks;
    if (tracks.length) group.trackCount = tracks.length;
  } catch (e) {
    group.error = '专辑曲目读取失败';
  } finally {
    group.loading = false;
    if (amSearchState && amSearchState.groups && amSearchState.groups.includes(group)) amRerenderSearch();
  }
  return group.tracks;
}

function amToggleAlbumGroup(group) {
  if (!group) return;
  group.open = !group.open;
  amRerenderSearch();
  if (group.open && !group.tracks && !group.loading) amLoadAlbumTracks(group);
}

function amRenderSongRow(t, opts) {
  const o = opts || {};
  const row = document.createElement('div');
  row.className = 'am-song-row';
  const no = document.createElement('span'); no.className = 'am-song-no';
  no.textContent = o.number || (t.trackNumber ? String(t.trackNumber).padStart(2, '0') : '');
  const main = document.createElement('div'); main.className = 'am-song-main';
  const title = document.createElement('div'); title.className = 'am-song-title'; title.textContent = t.title || '未知歌曲';
  main.appendChild(title);
  const parts = [];
  if (t.artist) parts.push(t.artist);
  if (!o.inAlbum && t.album) parts.push(t.album);
  if (!o.inAlbum && t.year) parts.push(t.year);
  if (parts.length) {
    const sub = document.createElement('div'); sub.className = 'am-song-sub';
    sub.textContent = parts.join(' · ');
    main.appendChild(sub);
  }
  const dur = document.createElement('span'); dur.className = 'am-song-dur';
  dur.textContent = t.duration ? fmtTime(t.duration) : '';
  row.append(no, main, dur);

  if (amIsDownloaded(t)) {
    const st = document.createElement('span'); st.className = 'am-song-state ok'; st.textContent = '已入库';
    row.appendChild(st);
  } else {
    const u = amTrackUrl(t);
    if (u) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'am-song-dl';
      b.setAttribute('aria-label', '下载 ' + (t.title || ''));
      b.disabled = amDlRunning;
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v9.5"/><path d="M8.2 10.8 12 14.5l3.8-3.7"/><path d="M5.5 18.5h13"/></svg>';
      b.addEventListener('click', (ev) => { ev.stopPropagation(); amDownloadSearchTrack(t); });
      row.appendChild(b);
    } else {
      const st = document.createElement('span'); st.className = 'am-song-state'; st.textContent = '—';
      row.appendChild(st);
    }
  }
  row.addEventListener('dblclick', () => {
    const list = (o.queue && o.queue.length ? o.queue : [t]).slice();
    queue = list; playIndex = Math.max(0, list.indexOf(t));
    startTrack(t);
  });
  return row;
}

function amRenderAlbumGroup(group) {
  const g = group;
  const card = document.createElement('article');
  card.className = 'am-album-group' + (g.open ? ' open' : '');

  const head = document.createElement('div');
  head.className = 'am-album-head';
  head.tabIndex = 0; head.setAttribute('role', 'button');
  head.setAttribute('aria-expanded', g.open ? 'true' : 'false');
  const cov = document.createElement('div'); cov.className = 'am-album-cover';
  if (g.cover) cov.style.backgroundImage = `url("${g.cover}")`;
  const meta = document.createElement('div'); meta.className = 'am-album-meta';
  const nm = document.createElement('div'); nm.className = 'am-album-name'; nm.textContent = g.name;
  const sub = document.createElement('div'); sub.className = 'am-album-sub';
  sub.textContent = [g.artist, g.year, g.trackCount ? `${g.trackCount} 首` : ''].filter(Boolean).join(' · ');
  meta.append(nm, sub);
  const caret = document.createElement('span'); caret.className = 'am-album-caret';
  caret.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  head.append(cov, meta, caret);
  const toggle = () => amToggleAlbumGroup(g);
  head.addEventListener('click', toggle);
  head.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  });
  card.appendChild(head);

  const list = document.createElement('div'); list.className = 'am-song-list';
  if (!g.open) {
    for (const t of g.hits) list.appendChild(amRenderSongRow(t, { queue: g.hits }));
  } else if (g.tracks && g.tracks.length) {
    for (const t of g.tracks) {
      list.appendChild(amRenderSongRow(t, {
        number: String(t.trackNumber || '').padStart(2, '0'),
        inAlbum: true, queue: g.tracks
      }));
    }
  } else {
    for (const t of g.hits) list.appendChild(amRenderSongRow(t, { queue: g.hits }));
    const msg = document.createElement('div'); msg.className = 'am-album-loading';
    msg.textContent = g.error ? g.error : '正在读取专辑曲目…';
    if (g.error) {
      const retry = document.createElement('button'); retry.type = 'button';
      retry.className = 'am-inline-retry'; retry.textContent = '重试';
      retry.addEventListener('click', (ev) => { ev.stopPropagation(); g.error = ''; amLoadAlbumTracks(g); });
      msg.appendChild(retry);
    }
    list.appendChild(msg);
  }
  card.appendChild(list);

  if (g.open && g.tracks && g.tracks.length) {
    const foot = document.createElement('div'); foot.className = 'am-album-foot';
    let pending = 0; const seen = new Set();
    for (const t of g.tracks) {
      if (amIsDownloaded(t)) continue;
      if (!amTrackUrl(t)) continue;
      const k = dlKeyOf(t.title, t.artist);
      if (seen.has(k)) continue;
      seen.add(k); pending++;
    }
    const owned = g.tracks.filter(amIsDownloaded).length;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'glass-btn';
    if (amDlRunning) { btn.textContent = '下载中…'; btn.disabled = true; }
    else if (!pending) { btn.textContent = '整张已入库'; btn.disabled = true; }
    else if (owned > 0) btn.textContent = `下载其余 ${pending} 首`;
    else btn.textContent = `下载整张专辑（${pending} 首）`;
    btn.addEventListener('click', (ev) => { ev.stopPropagation(); amDownloadSearchAlbum(g); });
    foot.appendChild(btn);
    card.appendChild(foot);
  }
  return card;
}

function renderAmSearch() {
  const grid = $('#am-grid');
  if (!grid) return;
  grid.innerHTML = '';
  grid.classList.add('am-albums');
  amLastView = null;
  amKeyMap.clear();
  amSelected.clear();
  const st = amSearchState;
  if (!st) return;
  const summary = document.createElement('div');
  summary.className = 'am-search-summary';
  if (st.error) summary.textContent = st.error;
  else if (!st.groups || !st.groups.length) summary.textContent = `没有找到「${st.term}」相关的歌曲`;
  else summary.textContent = `${st.term} · ${st.groups.length} 张专辑 · ${st.totalHits} 首歌曲`;
  grid.appendChild(summary);
  if (!st.groups) return;
  for (const g of st.groups) grid.appendChild(amRenderAlbumGroup(g));
}

function renderAmGrid(tracks, badge) {
  amSearchState = null;
  const grid = $('#am-grid');
  grid.classList.remove('am-albums');
  grid.innerHTML = '';
  amKeyMap.clear();
  amLastView = { tracks, badge };

  /* 只在库里没有的曲目才发给下载器；同一页重复出现的同一首也去重 */
  const seenDl = new Set();
  const dlUrls = [];
  tracks.forEach(t => {
    if (amIsDownloaded(t)) return;
    const u = amTrackUrl(t);
    if (!u) return;
    const k = dlKeyOf(t.title, t.artist);
    if (seenDl.has(k)) return;
    seenDl.add(k);
    dlUrls.push(u);
  });
  const doneCount = tracks.filter(amIsDownloaded).length;
  const bar = document.createElement('div');
  bar.style.cssText = 'grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px';

  const info = document.createElement('span');
  info.className = 'muted small';
  info.textContent = `${tracks.length} 首` + (doneCount ? ` · 已入库 ${doneCount}` : '');
  bar.appendChild(info);

  /* 看的是某一张导入的专辑/歌单 → 直接把整张交给下载器，一下下完 */
  const inImport = (badge === '导入' || badge === '已导入');
  const cur = inImport ? amActiveContainerObj() : null;
  if (cur) {
    const kindName = cur.kind === 'album' ? '专辑' : '歌单';
    const whole = document.createElement('button');
    whole.className = 'glass-btn primary';
    whole.textContent = amDlRunning ? '下载中…' : `一键下载整张${kindName}`;
      whole.disabled = amDlRunning;
    whole.addEventListener('click', () => amDownloadWholeContainer(cur));
    bar.appendChild(whole);
  }

  const selBtn = document.createElement('button');
  selBtn.className = 'glass-btn' + (amSelected.size ? ' primary' : '');
  selBtn.textContent = `下载选中（${amSelected.size}）`;
  selBtn.addEventListener('click', () => amDoDownloadSelected());
  bar.appendChild(selBtn);

  if (!cur) {
    const allBtn = document.createElement('button');
    allBtn.className = 'glass-btn';
    if (amDlRunning) allBtn.textContent = '下载中…';
    else if (!dlUrls.length) allBtn.textContent = '本页已全部入库';
    else allBtn.textContent = `下载未入库（${dlUrls.length}）`;
    allBtn.disabled = amDlRunning || !dlUrls.length;
      allBtn.addEventListener('click', () => {
      if (!dlUrls.length) { toast('这一页的歌都已经在库里了'); return; }
      if (dlUrls.length > 200) { toast('一次最多 200 首，请分歌单下载'); return; }
      amDoDownload({ name: `未入库 ${dlUrls.length} 首`, urls: dlUrls });
    });
    bar.appendChild(allBtn);
  }

  if (amSelected.size) {
    const clr = document.createElement('button');
    clr.className = 'glass-btn';
    clr.textContent = '清空选择';
    clr.addEventListener('click', () => { amSelected.clear(); renderAmGrid(tracks, badge); });
    bar.appendChild(clr);
  }
  grid.appendChild(bar);

  tracks.forEach((t, i) => {
    const item = document.createElement('div');
    item.className = 'am-item';
    const dlUrl = amTrackUrl(t);
    const done = amIsDownloaded(t);
    const cov = document.createElement('div');
    cov.className = 'am-cover';
    if (t.cover || t.artwork) cov.style.backgroundImage = `url("${t.cover || t.artwork}")`;
    else { cov.style.background = coverBg(t); cov.textContent = '🎵'; }
    /* 封面上不再挂任何角标；状态统一落在右下角那一个小位子里 */
    const title = document.createElement('div'); title.className = 'am-title'; title.textContent = t.title;
    const artist = document.createElement('div'); artist.className = 'am-artist'; artist.textContent = t.artist;
    item.append(cov, title, artist);

    const key = amTrackKey(t, i);
    amKeyMap.set(key, t);
    if (done && amSelected.has(key)) amSelected.delete(key);
    const picked = amSelected.has(key);
    item.classList.toggle('picked', picked);
    if (done) item.classList.add('in-lib');

    /* 右下角那一个位子分三种：能下的给圆钮，不能下的写字，已在库的写字 */
    if (!done && dlUrl) {
      const dl = document.createElement('button');
      dl.type = 'button';
      dl.className = 'am-dl';
          dl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v9.5"/><path d="M8.2 10.8 12 14.5l3.8-3.7"/><path d="M5.5 18.5h13"/></svg>';
      dl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        amDoDownload({ name: t.title, urls: [dlUrl] });
      });
      item.appendChild(dl);
    } else {
      const st = document.createElement('span');
      st.className = 'am-state' + (done ? ' ok' : ' na');
      st.textContent = done ? '已入库' : '不可下载';
      item.appendChild(st);
    }

      item.addEventListener('click', () => {
      if (done) return;
      if (amSelected.has(key)) amSelected.delete(key); else amSelected.add(key);
      item.classList.toggle('picked', amSelected.has(key));
      selBtn.classList.toggle('primary', amSelected.size > 0);
      selBtn.textContent = `下载选中（${amSelected.size}）`;
    });
    item.addEventListener('dblclick', () => {
      queue = tracks; playIndex = i;
      startTrack(t);
    });
    item.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      window.api.openExternal('https://music.apple.com/cn/search?term=' +
        encodeURIComponent(t.title + ' ' + t.artist));
    });
    grid.appendChild(item);
  });
}
function highlightAmGrid() { /* badge highlight optional */ }

$('#btn-am-login').addEventListener('click', amLoginSync);
$('#btn-am-search').addEventListener('click', amSearch);
$('#am-search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') amSearch(); });
$('#btn-am-token').addEventListener('click', () => switchView('settings'));

/* ---- Apple Music 联动（Windows 媒体会话桥） ---- */
let amBridgeStarted = false;
let amNow = null;

function fmtTime(s) {
  s = Math.max(0, Math.round(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function renderAmNow(st) {
  amNow = st;
  const card = $('#am-now');
  if (!st || !st.app) {
    card.classList.add('hidden');
    if ($('#am-status')) $('#am-status').textContent = 'Apple Music 应用未在播放（打开 App 播一首歌即可联动）';
    return;
  }
  card.classList.remove('hidden');
  $('#am-now-title').textContent = st.title || '未命名';
  $('#am-now-artist').textContent = st.artist || '—';
  const cov = $('#am-now-cover');
  if (st.cover) cov.style.backgroundImage = `url("${st.cover}")`;
  else cov.style.backgroundImage = 'linear-gradient(135deg,#2a2f3a,#171a21)';
  const pct = st.dur > 0 ? Math.min(100, (st.pos / st.dur) * 100) : 0;
  $('#am-now-fill').style.width = pct + '%';
  $('#am-now-pos').textContent = fmtTime(st.pos);
  $('#am-now-dur').textContent = fmtTime(st.dur);
  $('#am-toggle').textContent = st.playing ? '❚❚' : '▶';
  if ($('#am-status')) $('#am-status').textContent = (st.playing ? '正在播放 · ' : '已暂停 · ') + (st.title || '');
}

async function bootAmBridge() {
  if (amBridgeStarted) return;
  try {
    amBridgeStarted = await window.api.amBridgeStart();
    if ($('#am-status') && amBridgeStarted) $('#am-status').textContent = '已连接 Apple Music 应用桥 · 等待播放';
  } catch { amBridgeStarted = false; }
}

window.api.onAmState((s) => { if (currentView === 'apple') renderAmNow(s); else amNow = s; });

$('#am-toggle').addEventListener('click', async () => {
  const r = await window.api.amCmd('toggle');
  if (!r || !r.ok) toast('没有可控制的 Apple Music 会话');
});
$('#am-next').addEventListener('click', () => window.api.amCmd('next'));
$('#am-prev').addEventListener('click', () => window.api.amCmd('prev'));
$('#am-open').addEventListener('click', () => window.api.openExternal('https://music.apple.com/cn/browse'));

/* ---- Apple Music 分享链接导入 ---- */
let amStore = { containers: [], tracks: [] };
let amActiveContainer = null;
let amDlRunning = false;
let amDlPct = 0;
let amDlTrackIndex = 0;
let amDlTrackTotal = 0;
let amDlTrackPct = 0;
let amSelected = new Set();   // 已勾选待下载的曲目 key
let amKeyMap = new Map();     // 当前列表 key -> 曲目对象
let amLastView = null;        // 当前列表 { tracks, badge }

/* ---- 已下载判定：拿「音乐库」目录里的曲目去重，避免重复下载 ---- */
let amMusicDir = '';
let amDlKeys = new Set();

function dlNorm(s) {
  return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}
function dlKeyOf(title, artist) { return dlNorm(title) + '|' + dlNorm(artist); }

function refreshAmDlKeys() {
  amDlKeys = new Set();
  const md = amMusicDir ? amMusicDir.toLowerCase().replace(/[\\/]+$/, '') : '';
  for (const t of (library || [])) {
    if (!t || !t.path) continue;
    if (md && !String(t.path).toLowerCase().startsWith(md)) continue;
    amDlKeys.add(dlKeyOf(t.title, t.artist));
  }
}
function amIsDownloaded(t) { return !!t && amDlKeys.has(dlKeyOf(t.title, t.artist)); }

async function loadAmDlState() {
  try {
    const s = await window.api.amDlState();
    if (s && s.musicDir) amMusicDir = s.musicDir;
  } catch { /* 状态拿不到就退化为按整库匹配 */ }
  refreshAmDlKeys();
}

function amTrackKey(t, i) {
  if (t && t.id) return String(t.id);
  if (t && t.catalogId) return 'c' + t.catalogId;
  return 'x' + (t && t.title) + '|' + (t && t.artist) + '|' + i;
}

/* 曲目可下载链接：导入的歌单带原链接；搜索结果用 catalogId 拼 Apple Music 单曲链接 */
function amTrackUrl(t) {
  if (!t) return null;
  if (t.url) return t.url;
  if (!t.catalogId) return null;
  const sf = t.storefront || 'cn';
  if (t.albumId) return `https://music.apple.com/${sf}/album/${t.albumId}?i=${t.catalogId}`;
  return `https://music.apple.com/${sf}/song/${t.catalogId}`;
}

function amImportStatus(text, isErr) {
  const el = $('#am-import-status');
  if (!el) return;
  const t = String(text == null ? '' : text).trim();
  el.textContent = t;
  el.classList.toggle('hidden', !t);   /* 没话说就整行消失，不留占位的灰字 */
  el.style.color = isErr ? '#c0392b' : '';
}

/* ---- 我的歌单：导入的专辑/歌单收进一个下拉，不再铺一排按钮 ---- */
function amActiveContainerObj() {
  return amActiveContainer ? ((amStore.containers || []).find(c => c.id === amActiveContainer) || null) : null;
}

function amContainerTracks(c) {
  return (amStore.tracks || []).filter(t => !c || t.containerId === c.id);
}

function amLibToggle(open) {
  const lib = $('#am-lib');
  const pop = $('#am-lib-pop');
  const btn = $('#am-lib-btn');
  if (!lib || !pop) return;
  const want = open === undefined ? pop.classList.contains('hidden') : !!open;
  pop.classList.toggle('hidden', !want);
  lib.classList.toggle('open', want);
  if (btn) btn.setAttribute('aria-expanded', want ? 'true' : 'false');
}
function amLibClose() { amLibToggle(false); }

/* 整张专辑/歌单的下载链接：优先直接把分享链接交给下载器，让它自己展开整张，
   这样一次请求就下完，不用把每首歌一条条点掉 */
function amContainerDownloadUrls(c) {
  if (!c) return [];
  if (c.url) return [c.url];
  const seen = new Set(); const out = [];
  for (const t of amContainerTracks(c)) {
    if (amIsDownloaded(t)) continue;
    const u = amTrackUrl(t); if (!u) continue;
    const k = dlKeyOf(t.title, t.artist);
    if (seen.has(k)) continue;
    seen.add(k); out.push(u);
  }
  return out;
}

function amDownloadWholeContainer(c) {
  if (!c) return;
  const list = amContainerTracks(c);
  const pending = list.filter(t => !amIsDownloaded(t));
  if (list.length && !pending.length) { toast(`《${c.name}》已经全部在库里了`); return; }
  const urls = amContainerDownloadUrls(c);
  if (!urls.length) { toast('这条歌单没有可用的下载链接'); return; }
  amLibClose();
  amDoDownload({ name: `${c.name}（整张${c.kind === 'album' ? '专辑' : '歌单'}）`, urls });
}

function amRenderContainers() {
  const lib = $('#am-lib');
  const pop = $('#am-lib-pop');
  const nameEl = $('#am-lib-name');
  const cntEl = $('#am-lib-count');
  if (!lib || !pop || !nameEl) return;
  const list = amStore.containers || [];
  lib.classList.toggle('hidden', !list.length);
  amLibClose();
  const cur = amActiveContainerObj();
  nameEl.textContent = cur ? cur.name : '全部歌曲';
  if (cntEl) cntEl.textContent = `${amContainerTracks(cur).length} 首`;

  pop.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'am-lib-head';
  head.textContent = `已导入 ${list.length} 张 · 共 ${(amStore.tracks || []).length} 首`;
  pop.appendChild(head);

  const mkRow = (label, count, opts) => {
    const o = opts || {};
    const row = document.createElement('div');
    row.className = 'am-lib-item' + (o.active ? ' active' : '');
    const n = document.createElement('span'); n.className = 'li-name'; n.textContent = label;
    const c = document.createElement('span'); c.className = 'li-count'; c.textContent = `${count} 首`;
    row.append(n, c);
    if (o.kind) {
      const k = document.createElement('span'); k.className = 'li-kind';
      k.textContent = o.kind === 'album' ? '专辑' : '歌单';
      row.appendChild(k);
    }
    if (o.container) {
      const kindName = o.kind === 'album' ? '专辑' : '歌单';
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'am-lib-dl';
          b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v9.5"/><path d="M8.2 10.8 12 14.5l3.8-3.7"/><path d="M5.5 18.5h13"/></svg>';
      b.addEventListener('click', (ev) => { ev.stopPropagation(); amDownloadWholeContainer(o.container); });
      row.appendChild(b);
    }
    row.addEventListener('click', o.onPick || (() => {}));
    return row;
  };

  pop.appendChild(mkRow('全部歌曲', (amStore.tracks || []).length, {
    active: !amActiveContainer,
    onPick: () => { amActiveContainer = null; amSelected.clear(); amRenderContainers(); amRenderTracks(); }
  }));

  for (const c of list) {
    pop.appendChild(mkRow(c.name, c.count, {
      kind: c.kind,
      container: c,
      active: amActiveContainer === c.id,
      onPick: () => { amActiveContainer = c.id; amSelected.clear(); amRenderContainers(); amRenderTracks(); }
    }));
  }

  const sep = document.createElement('div'); sep.className = 'am-lib-sep';
  pop.appendChild(sep);
  const clear = document.createElement('button');
  clear.type = 'button'; clear.className = 'am-lib-clear';
  clear.textContent = '清空导入';
  clear.addEventListener('click', async () => {
    if (!tapConfirm(clear, '再点一次清空', 3000)) return;
    try {
      amStore = await window.api.amClear();
      amActiveContainer = null;
      amRenderContainers();
      $('#am-grid').innerHTML = '';
      amImportStatus('');
    } catch (err) { toast('清空失败：' + (err.message || err)); }
  });
  pop.appendChild(clear);
}

$('#am-lib-btn').addEventListener('click', (e) => { e.stopPropagation(); amLibToggle(); });
document.addEventListener('click', (e) => {
  const lib = $('#am-lib');
  if (lib && !lib.contains(e.target)) amLibClose();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') amLibClose(); });

function amRenderTracks() {
  const list = amStore.tracks.filter(t => !amActiveContainer || t.containerId === amActiveContainer);
  if (!list.length) { $('#am-grid').innerHTML = ''; return; }
  renderAmGrid(list, amActiveContainer ? '导入' : '已导入');
}

async function amLoadStore() {
  try {
    amStore = await window.api.amLoad();
    if (!amStore || !amStore.tracks) amStore = { containers: [], tracks: [] };
    amRenderContainers();
    if (amStore.tracks.length) amRenderTracks();
  } catch { amStore = { containers: [], tracks: [] }; amRenderContainers(); }
}

function amProgressText(d) {
  const stage = { parse: '读取页面', meta: '补齐元数据', cover: '下载封面', done: '完成' }[d.stage] || d.stage;
  const body = d.total ? `${d.done}/${d.total}` : '';
  amImportStatus(`${stage}${d.label ? ' · ' + d.label : ''} ${body}`.trim());
}

async function amDoImport() {
  const raw = $('#am-import-input').value.trim();
  if (!raw) { toast('先粘贴 Apple Music 歌单或专辑的分享链接'); return; }
  const urls = raw.split(/[\s,，]+/).filter(s => /^https?:\/\//i.test(s));
  if (!urls.length) { amImportStatus('链接格式不对：应类似 https://music.apple.com/cn/playlist/xxx/pl.xxxx', true); return; }
  const btn = $('#btn-am-import');
  btn.disabled = true;
  btn.textContent = '导入中…';
  amImportStatus('准备中…');
  try {
    const r = await window.api.amImport(urls);
    amStore = r.store || amStore;
    amActiveContainer = null;
    amRenderContainers();
    amRenderTracks();
    const okText = (r.added || []).map(a => `${a.name} ${a.count} 首${a.truncated ? `（页面只给出 ${a.count}/${a.declared}）` : ''}`).join('；');
    const errText = (r.errors || []).map(e => `失败：${e.url} ${e.message}`).join('；');
    amImportStatus([okText && '导入成功：' + okText, errText].filter(Boolean).join(' · ') || '没有可导入的内容', !!(r.errors || []).length);
    if (r.added && r.added.length) {
      $('#am-import-input').value = '';
      toast(`已导入 ${r.added.reduce((s, a) => s + a.count, 0)} 首`);
    }
  } catch (e) {
    amImportStatus('导入失败：' + (e.message || e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = '导入歌单';
  }
}

$('#btn-am-import').addEventListener('click', amDoImport);
$('#am-import-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') amDoImport(); });
$('#btn-am-dl-login').addEventListener('click', async () => {
  const r = await window.api.amDlLogin();
  if (r && r.ok) toast('登录窗口已打开：按提示填 Apple 账号与密码，收到验证码后填回去');
  else toast('打不开登录窗口：' + ((r && r.error) || '未知错误'));
});
window.api.onAmProgress(amProgressText);

/* ---- 音频下载（内嵌 amdl：下到「音乐库」并自动入库） ---- */
function amDlShow(show) {
  const panel = $('#am-dl-panel');
  if (panel) panel.classList.toggle('hidden', !show);
}

/* 下载区只留一条长进度条：下载中灰、成功绿、失败红 */
function amDlPaint() {
  const panel = $('#am-dl-panel');
  if (!panel) return;
  const track = $('#am-dl-track');
  const fill = $('#am-dl-fill');
  const pct = Math.max(0, Math.min(100, Number(amDlPct) || 0));
  const running = panel.classList.contains('state-running');
  const finalState = panel.classList.contains('state-ok') || panel.classList.contains('state-err');
  const indet = running && pct <= 0;
  if (track) {
    track.classList.toggle('is-indeterminate', indet);
    track.setAttribute('aria-valuenow', String(finalState ? 100 : Math.round(pct)));
  }
  if (fill) fill.style.width = finalState ? '100%' : (indet ? '28%' : pct.toFixed(1) + '%');
}

function amDlSetState(state, text) {
  const panel = $('#am-dl-panel');
  if (panel) {
    panel.classList.remove('state-running', 'state-ok', 'state-err', 'state-cancelled');
    panel.classList.add('state-' + state);
    if (state === 'ok' || state === 'err') amDlPct = 100;
  }
  if (text !== undefined) {
    const el = $('#am-dl-status');
    if (el) el.textContent = text;
  }
  amDlPaint();
}

function amDlReset() {
  amDlPct = 0; amDlTrackIndex = 0; amDlTrackTotal = 0; amDlTrackPct = 0;
  amDlSetState('running', '准备中…');
}

function amDlProgress(pct, text) {
  const panel = $('#am-dl-panel');
  if (panel && !panel.classList.contains('state-running')) return;
  const p = Number(pct);
  amDlPct = Math.max(0, Math.min(99.5, Number.isFinite(p) ? p : 0));
  if (text !== undefined) {
    const el = $('#am-dl-status');
    if (el) el.textContent = text;
  }
  amDlPaint();
}

function amDlRunningText(text) {
  const panel = $('#am-dl-panel');
  if (!panel || !panel.classList.contains('state-running')) return;
  const el = $('#am-dl-status');
  if (el) el.textContent = text;
}

function amDlLog(line) {
  /* 下载区已改为进度条，不再显示原始日志 */
}

async function amDoDownload(opts) {
  const o = opts || {};
  if (amDlRunning) { toast('已有下载任务在进行，先等它结束或点取消'); return; }
  if (!o.url && !(o.urls && o.urls.length)) { toast('没有可下载的内容'); return; }
  amDlShow(true);
  amDlReset();
  amDlRunning = true;
  amRefreshGrid();
  try {
    const r = await window.api.amDlStart({ url: o.url || null, urls: o.urls || null });
    if (!r || !r.ok) {
      amDlRunning = false;
      amRefreshGrid();
      amDlSetState('err', (r && r.error) || '启动失败');
      return;
    }
    amDlRunningText('已提交：' + (o.name || (o.urls ? o.urls.length + ' 首' : '')));
  } catch (e) {
    amDlRunning = false;
    amRefreshGrid();
    amDlSetState('err', '启动失败：' + (e.message || e));
  }
}

/* 重新渲染当前列表（保留勾选状态 / 搜索结果展开状态） */
function amRefreshGrid() {
  if (amSearchState) { amRerenderSearch(); return; }
  if (amLastView) renderAmGrid(amLastView.tracks, amLastView.badge);
}

/* 只下载勾选的曲目：把勾选项的单曲链接交给 amdl（已在库/重复的自动剔掉） */
async function amDoDownloadSelected() {
  if (!amSelected.size) {
    toast('先点卡片选中要下的歌，再下载选中的曲目');
    return;
  }
  const list = [...amSelected].map(k => amKeyMap.get(k)).filter(Boolean);
  const seenDl = new Set();
  const picked = [];
  let skipped = 0;
  for (const t of list) {
    if (amIsDownloaded(t)) { skipped++; continue; }
    const u = amTrackUrl(t);
    if (!u) continue;
    const k = dlKeyOf(t.title, t.artist);
    if (seenDl.has(k)) { skipped++; continue; }
    seenDl.add(k);
    picked.push(u);
  }
  if (!picked.length) {
    toast(skipped ? `勾选的 ${skipped} 首都已经在库里了，不用再下` : '勾选的曲目没有可用的下载链接（缺 catalogId）');
    return;
  }
  if (skipped) toast(`已跳过 ${skipped} 首（已在库或重复）`);
  await amDoDownload({ name: `选中的 ${picked.length} 首`, urls: picked });
}

async function amRefreshLibrary() {
  try {
    let keepKey = '';
    try {
      const cur = flowAlbums()[flowAlbumIndex];
      if (cur) keepKey = String(cur.key);
    } catch (_) {}
    library = (await window.api.loadLibrary()) || [];
    refreshAmDlKeys();
    ensureCollection();
    if (keepKey) {
      const ni = flowAlbums().findIndex(a => String(a.key) === keepKey);
      if (ni >= 0) { flowAlbumIndex = ni; flowPos = ni; }
    }
    renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
    amRefreshGrid();
    refreshFullAlbumSurfaces();
  } catch { /* 刷新失败不影响下载结果 */ }
}

let amLibraryRefreshTimer = null;
function amScheduleLibraryRefresh() {
  if (amLibraryRefreshTimer) return;
  amLibraryRefreshTimer = setTimeout(() => {
    amLibraryRefreshTimer = null;
    amRefreshLibrary();
  }, 1200);
}

if (window.api.onLibraryAutoIngested) {
  window.api.onLibraryAutoIngested(() => { amRefreshLibrary(); });
}

window.api.onAmDlEvent(async (ev) => {
  if (!ev) return;
  if (ev.type === 'ingest') {
    /* 边下边入库：每进一首就落库，界面实时跟着长 */
    amDlRunningText(`下载中 · 已入库 ${ev.ingested} 首${ev.latest ? ' · 刚入库《' + ev.latest + '》' : ''}`);
    amScheduleLibraryRefresh();
    return;
  }
  if (ev.type === 'status') { amDlRunningText(ev.text); fullAlbumDlProgress(ev); return; }
  if (ev.type === 'track-start') {
    amDlTrackIndex = Number(ev.trackIndex) || 1;
    amDlTrackTotal = Number(ev.trackTotal) || amDlTrackTotal || 0;
    amDlTrackPct = 0;
    const p = amDlTrackTotal > 0 ? Math.max(0, (amDlTrackIndex - 1) / amDlTrackTotal * 100) : 0;
    amDlProgress(p, amDlTrackTotal > 0 ? `下载中 ${amDlTrackIndex}/${amDlTrackTotal}` : '下载中…');
    return;
  }
  if (ev.type === 'track-done') {
    const done = Number(ev.completed) || 0;
    const total = Number(ev.total) || amDlTrackTotal || 0;
    amDlTrackTotal = total;
    const raw = total > 0 ? Math.max(0, Math.min(100, done / total * 100)) : 0;
    const p = total > 0 ? Math.min(99.5, raw) : 0;
    amDlProgress(p, total > 0 ? `下载中 ${done}/${total} · ${Math.min(99, Math.round(raw))}%` : `下载中 · 已处理 ${done} 首`);
    return;
  }
  if (ev.type === 'log') {
    amDlLog(ev.text);
    if (ev.trackIndex && ev.trackTotal) {
      amDlTrackIndex = Number(ev.trackIndex) || 1;
      amDlTrackTotal = Number(ev.trackTotal) || 0;
      amDlTrackPct = 0;
    }
    if (ev.percent !== undefined) amDlTrackPct = Math.max(0, Math.min(100, Number(ev.percent) || 0));
    if (amDlTrackTotal > 0) {
      const idx = Math.max(1, amDlTrackIndex || 1);
      const p = ((idx - 1 + amDlTrackPct / 100) / amDlTrackTotal) * 100;
      const shown = Math.min(99, Math.round(Math.max(0, Math.min(100, p))));
      amDlProgress(p, `下载中 ${idx}/${amDlTrackTotal}` + (p >= 0.5 ? ` · ${shown}%` : ''));
    } else if (ev.percent !== undefined) {
      const v = Math.max(0, Math.min(99, Number(ev.percent) || 0));
      amDlProgress(v, `下载中 ${Math.round(v)}%`);
    }
    fullAlbumDlProgress(ev);
    return;
  }
  if (ev.type === 'cancelled') {
    amDlRunning = false;
    amRefreshGrid();
    amDlSetState('cancelled', `已取消${ev.ingested ? ' · 已入库 ' + ev.ingested + ' 首' : ''}`);
    await amRefreshLibrary();
    fullAlbumDlTerminal(ev);
    return;
  }
  if (ev.type === 'done') {
    amDlRunning = false;
    amSelected.clear();
    amDlSetState(ev.failures ? 'err' : 'ok',
      `下载完成 · 本轮新入库 ${ev.ingested} 首` + (ev.failures ? ` · 失败 ${ev.failures} 首` : ''));
    await amRefreshLibrary();
    fullAlbumDlTerminal(ev);
    return;
  }
  if (ev.type === 'error') {
    amDlRunning = false;
    amRefreshGrid();
    amDlSetState('err', ev.text || '下载失败');
    await amRefreshLibrary();
    fullAlbumDlTerminal(ev);
  }
});

const btnAmDlCancel = $('#btn-am-dl-cancel');
if (btnAmDlCancel) {
  btnAmDlCancel.addEventListener('click', async () => {
    const r = await window.api.amDlCancel();
    if (r && r.ok) {
      amDlRunning = false;
      amRefreshGrid();
      amDlSetState('cancelled', '已取消');
    } else {
      amDlRunningText((r && r.error) || '没有进行中的任务');
    }
  });
}


/* ---------------- playlist import ---------------- */
function importSetStatus(text, type = '') {
  const el = $('#import-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('ok', type === 'ok');
  el.classList.toggle('err', type === 'err');
}

function importDate(ts) {
  try { return new Date(ts).toLocaleDateString('zh-CN'); } catch { return ''; }
}

function openImportFlow(id) {
  const c = (importStore.containers || []).find(x => x.id === id);
  if (!c) return;
  if (!$('#flow-album').classList.contains('hidden')) closeFlowAlbum(true);
  flowScope = 'import';
  importContainerId = id;
  flowAlbumIndex = 0;
  flowPos = 0;
  flowZoom = 1;
  flowZoomTarget = 1;
  flowZoomMotion = null;
  flowFlipKey = null;
  flowPlayingAlbum = null;
  flowTrackSel = 0;
  document.body.classList.remove('card-open');
  switchView('flow', { keepFlowScope: true });
  renderFlow();
  toast('已打开导入专区 · ' + c.name, 2200);
}

function exitImportFlow() {
  if (!$('#flow-album').classList.contains('hidden')) closeFlowAlbum(true);
  flowScope = 'local';
  importContainerId = null;
  flowAlbumIndex = 0;
  flowPos = null;
  flowFlipKey = null;
  flowPlayingAlbum = null;
  flowTrackSel = 0;
  renderFlow();
  toast('已返回本地封面流');
}

function renderImport() {
  const grid = $('#import-grid');
  if (!grid) return;
  const list = importStore.containers || [];
  grid.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'import-empty glass-card';
    empty.textContent = '还没有导入歌单';
    grid.appendChild(empty);
    return;
  }
  for (const c of list) {
    const card = document.createElement('div');
    card.className = 'import-playlist';
    card.dataset.cid = c.id;
    const cov = document.createElement('div');
    cov.className = 'ip-cover';
    if (c.cover) cov.style.backgroundImage = `url("${c.cover}")`;
    else {
      cov.textContent = '♫';
      const al = c.albums && c.albums[0];
      cov.style.background = al ? coverBg(al.tracks[0]) : 'linear-gradient(145deg,#343843,#15171e)';
    }
    if (c.shell) {
      const tag = document.createElement('span');
      tag.className = 'ip-shell';
      tag.textContent = '仅元数据';
      cov.appendChild(tag);
    }
    if (c.apple && c.apple.motion && window.MotionCover) {
      /* 整个卡片区域悬停都触发动态封面，不用精准对准左边小封面 */
      try { window.MotionCover.bindHover(cov, c.apple.motion, card); } catch {}
    }
    const body = document.createElement('div');
    body.className = 'ip-body';
    const name = document.createElement('div');
    name.className = 'ip-name';
    name.textContent = c.name || '导入歌单';
    const meta = document.createElement('div');
    meta.className = 'ip-meta';
    meta.textContent = `${c.trackCount || 0} 首 · ${c.albumCount || 0} 张专辑`;
    const source = document.createElement('div');
    source.className = 'ip-source';
    source.innerHTML = '<i></i>';
    const origin = c.shell ? '空壳专辑（无音源）' : '手动导入';
    const extra = (!c.shell && c.sourceLabel) ? ' · ' + c.sourceLabel : '';
    source.append(document.createTextNode(`${origin} · ${importDate(c.updatedAt || c.importedAt)}${extra}`));
    const actions = document.createElement('div');
    actions.className = 'ip-actions';
    const open = document.createElement('button');
    open.className = 'glass-btn primary';
    open.textContent = '在封面流打开';
    open.addEventListener('click', (e) => { e.stopPropagation(); openImportFlow(c.id); });
    const del = document.createElement('button');
    del.className = 'glass-btn danger';
    del.textContent = '删除';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!tapConfirm(del, '确认删除', 2600)) return;
      try {
        importStore = await window.api.importRemove(c.id);
        if (flowScope === 'import' && importContainerId === c.id) exitImportFlow();
        renderImport();
        importSetStatus('已删除：' + c.name, 'ok');
        toast('已删除导入歌单');
      } catch (err) { toast('删除失败：' + (err.message || err)); }
    });
    actions.append(open, del);
    body.append(name, meta, source, actions);
    card.append(cov, body);
    card.addEventListener('dblclick', () => openImportFlow(c.id));
    grid.appendChild(card);
  }
}

function acceptImportResult(r) {
  if (!r || !r.store || !r.container) return;
  importStore = r.store;
  renderImport();
  const c = r.container;
  importSetStatus(`已导入：${c.name} · ${c.trackCount} 首 / ${c.albumCount} 张专辑`, 'ok');
  toast(`导入成功：${c.name} · ${c.albumCount} 张专辑`);
}

async function importPickFile() {
  const btn = $('#btn-import-file');
  btn.disabled = true;
  btn.textContent = '解析中…';
  importSetStatus('正在读取文件…');
  try {
    const r = await window.api.importPick();
    if (!r) { importSetStatus('已取消'); return; }
    acceptImportResult(r);
  } catch (e) {
    importSetStatus('导入失败：' + (e.message || e), 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '选择 CSV / JSON / TXT';
  }
}

async function importPastedText() {
  const text = $('#import-text').value.trim();
  if (!text) { toast('先粘贴歌单文本'); return; }
  const name = $('#import-name').value.trim() || '粘贴歌单';
  const btn = $('#btn-import-text');
  btn.disabled = true;
  btn.textContent = '解析中…';
  importSetStatus('正在解析粘贴内容…');
  try {
    const r = await window.api.importText({ text, name });
    acceptImportResult(r);
  } catch (e) {
    importSetStatus('导入失败：' + (e.message || e), 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '解析粘贴内容';
  }
}

function fillImportDemo() {
  $('#import-name').value = '陶喆 · 黄金年代';
  $('#import-text').value = [
    '普通朋友 - 陶喆 - I\'m OK',
    '找自己 - 陶喆 - I\'m OK',
    '爱我还是他 - 陶喆 - 太平盛世',
    '就是爱你 - 陶喆 - 太平盛世',
    '飞机场的10:30 - 陶喆 - David Tao',
    '流沙 - 陶喆 - David Tao'
  ].join('\n');
  importSetStatus('已填入示例，点击“解析粘贴内容”');
  $('#import-text').focus();
}

$('#btn-import-file').addEventListener('click', importPickFile);
$('#btn-import-text').addEventListener('click', importPastedText);
$('#btn-import-demo').addEventListener('click', fillImportDemo);
$('#btn-import-clear').addEventListener('click', async () => {
  if (!tapConfirm($('#btn-import-clear'), '再点一次清空', 2600)) return;
  try {
    importStore = await window.api.importClear();
    if (flowScope === 'import') exitImportFlow();
    renderImport();
    importSetStatus('已清空导入数据', 'ok');
    toast('已清空导入歌单');
  } catch (e) { toast('清空失败：' + (e.message || e)); }
});
$('#btn-flow-import-songs').addEventListener('click', () => switchView('import'));
$('#flow-scope-exit').addEventListener('click', exitImportFlow);

/* ---------------- MusicDL 音乐源（导入页） ----------------
   只把 musicdl 当底层搜索/下载引擎：界面、进度条、入库全部走 parallel 自己的。 */
const MDL_SOURCES = [
  { id: 'NeteaseMusicClient', label: '网易云' },
  { id: 'QQMusicClient', label: 'QQ音乐' },
  { id: 'KugouMusicClient', label: '酷狗' },
  { id: 'KuwoMusicClient', label: '酷我' },
  { id: 'MiguMusicClient', label: '咪咕' },
  { id: 'QianqianMusicClient', label: '千千' },
  { id: 'SodaMusicClient', label: '汽水' }
];
const MDL_SOURCE_LABELS = Object.fromEntries(MDL_SOURCES.map(s => [s.id, s.label]));
let mdlSources = (() => {
  const valid = MDL_SOURCES.map(s => s.id);
  try {
    const raw = JSON.parse(localStorage.getItem('cz.mdl.sources.v1') || 'null');
    if (Array.isArray(raw)) {
      const picked = raw.filter(x => valid.includes(x));
      if (picked.length) return picked;
    }
  } catch { /* ignore broken storage */ }
  return ['NeteaseMusicClient', 'QQMusicClient', 'KuwoMusicClient', 'MiguMusicClient'];
})();
let mdlSearchReq = 0;
let mdlSearching = false;
let mdlSearchTotal = 0;
let mdlSearchDone = 0;
let mdlSearchBuffer = [];
let mdlSearchSourceState = new Map();
let mdlSearchErrors = [];
let mdlResults = [];
let mdlSelected = new Set();
let mdlDlRunning = false;
let mdlDlReq = 0;
let mdlDlPct = 0;
let mdlDlTrackIndex = 0;
let mdlDlTrackTotal = 0;
let mdlDlFailed = 0;

function mdlSaveSources() {
  try { localStorage.setItem('cz.mdl.sources.v1', JSON.stringify(mdlSources)); } catch { /* ignore */ }
}

function mdlRenderSources() {
  const box = $('#mdl-sources');
  if (!box) return;
  box.innerHTML = '';
  for (const src of MDL_SOURCES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mdl-source-chip' + (mdlSources.includes(src.id) ? ' active' : '');
    btn.textContent = src.label;
    btn.setAttribute('aria-pressed', mdlSources.includes(src.id) ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (mdlDlRunning) { mdlSetStatus('正在下载，完成后可切换音乐源', 'err'); return; }
      if (mdlSources.includes(src.id)) {
        if (mdlSources.length <= 1) { mdlSetStatus('至少保留一个音乐源', 'err'); return; }
        mdlSources = mdlSources.filter(x => x !== src.id);
      } else {
        mdlSources = mdlSources.concat(src.id);
      }
      mdlSaveSources();
      mdlRenderSources();
      if (mdlResults.length || mdlSearching) mdlSetStatus('音乐源已变化，点“搜索”重新查找', '');
    });
    box.appendChild(btn);
  }
}

function mdlSetStatus(text, type = '') {
  const el = $('#mdl-status');
  if (!el) return;
  const t = String(text == null ? '' : text).trim();
  el.textContent = t;
  el.classList.toggle('hidden', !t);
  el.classList.toggle('ok', type === 'ok');
  el.classList.toggle('err', type === 'err');
}

function mdlFmtDuration(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return '';
  const m = Math.floor(n / 60), s = n % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function mdlRenderResults() {
  const box = $('#mdl-results');
  const toolbar = $('#mdl-toolbar');
  if (!box) return;
  box.innerHTML = '';
  for (const song of mdlResults) {
    const row = document.createElement('div');
    row.className = 'mdl-item';
    row.dataset.key = song.key;
    const ck = document.createElement('label');
    ck.className = 'mdl-ck';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = mdlSelected.has(song.key);
    input.addEventListener('change', () => {
      if (input.checked) mdlSelected.add(song.key); else mdlSelected.delete(song.key);
      mdlRenderSelection();
    });
    ck.appendChild(input);
    const thumb = document.createElement('div');
    thumb.className = 'mdl-thumb';
    if (song.cover) thumb.style.backgroundImage = `url("${song.cover}")`;
    else thumb.textContent = '♫';
    const info = document.createElement('div');
    info.className = 'mdl-info';
    const name = document.createElement('div');
    name.className = 'mdl-name';
    name.textContent = song.title || '未知歌曲';
    const sub = document.createElement('div');
    sub.className = 'mdl-subline';
    sub.textContent = [song.artist, song.album].filter(Boolean).join(' · ');
    info.append(name, sub);
    const srcTag = document.createElement('span');
    srcTag.className = 'mdl-tag';
    srcTag.textContent = MDL_SOURCE_LABELS[song.source] || String(song.source || '').replace(/MusicClient$/, '');
    const extTag = document.createElement('span');
    extTag.className = 'mdl-tag ext';
    extTag.textContent = String(song.ext || '').toUpperCase() || 'AUDIO';
    const dur = document.createElement('span');
    dur.className = 'mdl-dur';
    dur.textContent = mdlFmtDuration(song.duration);
    row.append(ck, thumb, info, srcTag, extTag, dur);
    row.addEventListener('click', (e) => {
      if (e.target.closest('.mdl-ck')) return;
      const on = !mdlSelected.has(song.key);
      if (on) mdlSelected.add(song.key); else mdlSelected.delete(song.key);
      input.checked = on;
      mdlRenderSelection();
    });
    box.appendChild(row);
  }
  if (toolbar) toolbar.classList.toggle('hidden', !mdlResults.length);
  mdlRenderSelection();
}

function mdlRenderSelection() {
  const picked = mdlSelected.size;
  const all = mdlResults.length;
  const pickedEl = $('#mdl-picked');
  if (pickedEl) pickedEl.textContent = picked ? `已选择 ${picked} 首` : `共 ${all} 首`;
  const btn = $('#btn-mdl-download');
  if (btn) btn.disabled = mdlDlRunning || picked === 0;
  const checkAll = $('#mdl-check-all');
  if (checkAll) {
    checkAll.checked = all > 0 && picked === all;
    checkAll.indeterminate = picked > 0 && picked < all;
    checkAll.disabled = mdlDlRunning || all === 0;
  }
  $$('.mdl-item').forEach(row => {
    const on = mdlSelected.has(row.dataset.key);
    row.classList.toggle('selected', on);
    const ck = row.querySelector('.mdl-ck input');
    if (ck && ck.checked !== on) ck.checked = on;
  });
}

function mdlDlShow(show) {
  const panel = $('#mdl-dl-panel');
  if (panel) panel.classList.toggle('hidden', !show);
}

function mdlDlPaint() {
  const panel = $('#mdl-dl-panel');
  const track = $('#mdl-dl-track');
  const fill = $('#mdl-dl-fill');
  if (!panel || !track || !fill) return;
  const terminal = panel.classList.contains('state-ok') || panel.classList.contains('state-err');
  const indet = panel.classList.contains('state-running') && mdlDlPct <= 0.01;
  track.classList.toggle('is-indeterminate', indet);
  if (terminal) {
    fill.style.width = '100%';
    track.setAttribute('aria-valuenow', '100');
  } else if (indet) {
    fill.style.width = '';
    track.setAttribute('aria-valuenow', '0');
  } else {
    fill.style.width = mdlDlPct.toFixed(2) + '%';
    track.setAttribute('aria-valuenow', String(Math.round(mdlDlPct)));
  }
}

function mdlDlSetState(state, text) {
  const panel = $('#mdl-dl-panel');
  if (!panel) return;
  panel.classList.remove('state-running', 'state-ok', 'state-err', 'state-cancelled');
  panel.classList.add('state-' + state);
  if (state === 'ok' || state === 'err') mdlDlPct = 100;
  const el = $('#mdl-dl-status');
  if (el) el.textContent = text || '';
  mdlDlPaint();
}

function mdlDlReset() {
  mdlDlPct = 0;
  mdlDlSetState('running', '准备中…');
}

function mdlDlProgress(pct, text) {
  const panel = $('#mdl-dl-panel');
  if (!panel || !panel.classList.contains('state-running')) return;
  mdlDlPct = Math.max(0, Math.min(99.5, Number.isFinite(pct) ? pct : 0));
  if (text !== undefined) {
    const el = $('#mdl-dl-status');
    if (el) el.textContent = text;
  }
  mdlDlPaint();
}

function mdlDlRunningText(text) {
  const panel = $('#mdl-dl-panel');
  if (!panel || !panel.classList.contains('state-running')) return;
  const el = $('#mdl-dl-status');
  if (el) el.textContent = text;
}

function mdlResetSearchUi() {
  mdlResults = [];
  mdlSelected.clear();
  mdlSearchSourceState = new Map(mdlSources.map(id => [id, 'pending']));
  mdlRenderResults();
}

async function mdlDoSearch() {
  if (mdlDlRunning) { mdlSetStatus('正在下载，完成后可继续搜索', 'err'); return; }
  const input = $('#mdl-q');
  const keyword = input ? input.value.trim() : '';
  if (!keyword) { mdlSetStatus('先输入歌曲、歌手或专辑名', 'err'); if (input) input.focus(); return; }
  if (!mdlSources.length) { mdlSetStatus('至少选择一个音乐源', 'err'); return; }
  const btn = $('#btn-mdl-search');
  if (btn) { btn.disabled = true; btn.textContent = '搜索中…'; }
  mdlResetSearchUi();
  mdlSearchErrors = [];
  mdlDlShow(false);
  mdlSearching = true;
  mdlSearchReq = 0;
  mdlSearchDone = 0;
  mdlSearchTotal = mdlSources.length;
  mdlSearchBuffer = [];
  mdlSetStatus(`正在搜索 ${mdlSources.length} 个音乐源…`);
  try {
    const r = await window.api.musicdlSearch({ keyword, sources: mdlSources.slice(), limit: 20 });
    mdlSearchReq = r && r.requestId ? r.requestId : 0;
    const buffered = mdlSearchBuffer.splice(0);
    for (const ev of buffered) {
      if (!mdlSearchReq || ev.requestId === mdlSearchReq) mdlOnSearchEvent(ev);
    }
  } catch (e) {
    mdlSearching = false;
    mdlSearchBuffer = [];
    if (btn) { btn.disabled = false; btn.textContent = '搜索'; }
    mdlSetStatus('搜索失败：' + (e.message || e), 'err');
  }
}

function mdlOnSearchEvent(ev) {
  if (!ev) return;
  if (ev.type === 'search-begin') {
    mdlSearchTotal = Number(ev.total) || mdlSearchTotal || mdlSources.length;
    const names = (ev.sources || mdlSources).map(id => MDL_SOURCE_LABELS[id] || id).join('、');
    mdlSetStatus(`正在搜索 ${mdlSearchTotal} 个源：${names}`);
    return;
  }
  if (ev.type === 'search-source') {
    mdlSearchSourceState.set(ev.source, ev.error ? 'error' : 'done');
    if (ev.error) mdlSearchErrors.push(ev.error);
    if (Array.isArray(ev.songs) && ev.songs.length) {
      mdlResults = mdlResults.concat(ev.songs);
      mdlRenderResults();
    }
    mdlSearchDone = [...mdlSearchSourceState.values()].filter(v => v !== 'pending').length;
    const errs = [...mdlSearchSourceState.values()].filter(v => v === 'error').length;
    mdlSetStatus(`已找到 ${mdlResults.length} 首 · 完成 ${mdlSearchDone}/${mdlSearchTotal || mdlSources.length} 个源` + (errs ? ` · ${errs} 个源失败` : ''));
    return;
  }
  if (ev.type === 'search-progress') {
    mdlSearchDone = Number(ev.done) || mdlSearchDone;
    mdlSearchTotal = Number(ev.total) || mdlSearchTotal;
    return;
  }
  if (ev.type === 'search-done') {
    mdlSearching = false;
    const btn = $('#btn-mdl-search');
    if (btn) { btn.disabled = false; btn.textContent = '搜索'; }
    if (ev.error) {
      mdlSetStatus('搜索中断：' + ev.error, 'err');
      return;
    }
    if (!mdlResults.length) {
      if (mdlSearchErrors.length) mdlSetStatus('搜索失败：' + mdlSearchErrors[0], 'err');
      else mdlSetStatus('没有找到结果：换一个关键词，或再勾选几个音乐源', 'err');
      return;
    }
    const srcCount = new Set(mdlResults.map(s => s.source)).size;
    const errs = [...mdlSearchSourceState.values()].filter(v => v === 'error').length;
    mdlSetStatus(`找到 ${mdlResults.length} 首，来自 ${srcCount} 个源` + (errs ? ` · ${errs} 个源未返回` : '') + ' · 勾选后下载并入库', 'ok');
  }
}

async function mdlStartDownload() {
  if (mdlDlRunning) return;
  const keys = [...mdlSelected];
  if (!keys.length) { mdlSetStatus('先勾选要下载的歌曲', 'err'); return; }
  mdlDlRunning = true;
  mdlDlReq = 0;
  mdlDlFailed = 0;
  mdlDlTrackIndex = 0;
  mdlDlTrackTotal = 0;
  mdlDlShow(true);
  mdlDlReset();
  mdlRenderSelection();
  mdlSetStatus('');
  try {
    const r = await window.api.musicdlDownload({ keys });
    mdlDlReq = r && r.requestId ? r.requestId : 0;
  } catch (e) {
    mdlDlRunning = false;
    mdlRenderSelection();
    mdlDlSetState('err', '启动失败：' + (e.message || e));
  }
}

window.api.onMusicdlEvent((ev) => {
  if (!ev || typeof ev !== 'object') return;
  if (ev.type && ev.type.indexOf('search-') === 0) {
    if (!mdlSearchReq) {
      if (mdlSearching) mdlSearchBuffer.push(ev);
      return;
    }
    if (ev.requestId !== mdlSearchReq) return;
    mdlOnSearchEvent(ev);
    return;
  }
  if (ev.type === 'track-start') {
    if (!mdlDlRunning) return;
    const total = Number(ev.total) || mdlDlTrackTotal || 0;
    const idx = Number(ev.index) || 1;
    mdlDlTrackTotal = total;
    mdlDlTrackIndex = idx;
    const p = total > 0 ? (idx - 1) / total * 100 : 0;
    mdlDlProgress(p, `下载中 ${idx}/${total} · ${ev.title || ''}`.trim());
    return;
  }
  if (ev.type === 'track-done') {
    if (!mdlDlRunning) return;
    const total = Number(ev.total) || mdlDlTrackTotal || 1;
    const done = Number(ev.index) || 1;
    const p = total > 0 ? Math.min(99.5, done / total * 100) : 0;
    mdlDlProgress(p, `下载中 ${done}/${total} · 已完成《${ev.title || ''}》`);
    return;
  }
  if (ev.type === 'track-fail') {
    if (!mdlDlRunning) return;
    mdlDlFailed++;
    const total = Number(ev.total) || mdlDlTrackTotal || 1;
    const done = Number(ev.index) || 1;
    const p = total > 0 ? Math.min(99.5, done / total * 100) : 0;
    mdlDlProgress(p, `下载中 ${done}/${total} · 失败：${ev.title || ''}（${String(ev.reason || '').slice(0, 28)}）`);
    return;
  }
  if (ev.type === 'ingest') return;
  if (ev.type === 'done') {
    mdlDlRunning = false;
    mdlDlReq = 0;
    mdlRenderSelection();
    const added = Number(ev.addedTotal != null ? ev.addedTotal : ev.added) || 0;
    const downloaded = Number(ev.downloaded) || 0;
    const failures = Number(ev.failures) || 0;
    const total = Number(ev.total) || 0;
    let msg = '';
    if (ev.cancelled) {
      msg = `已取消${added ? ` · 已入库 ${added} 首` : ''}`;
      mdlDlSetState('cancelled', msg);
    } else if (ev.error || (downloaded === 0 && failures > 0)) {
      msg = ev.error || `下载失败 · 失败 ${failures} 首`;
      mdlDlSetState('err', msg);
    } else if (failures > 0) {
      msg = `下载完成 ${downloaded}/${total || downloaded} · 新入库 ${added} 首 · 失败 ${failures} 首`;
      mdlDlSetState('err', msg);
    } else {
      msg = `下载完成 ${downloaded}/${total || downloaded} 首 · 新入库 ${added} 首`;
      mdlDlSetState('ok', msg);
    }
    mdlSetStatus('');
    if (!ev.cancelled && downloaded > 0) {
      mdlSelected.clear();
      mdlRenderResults();
    }
    return;
  }
});

mdlRenderSources();
const mdlQ = $('#mdl-q');
if (mdlQ) mdlQ.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); mdlDoSearch(); } });
const btnMdlSearch = $('#btn-mdl-search');
if (btnMdlSearch) btnMdlSearch.addEventListener('click', mdlDoSearch);
const mdlCheckAll = $('#mdl-check-all');
if (mdlCheckAll) mdlCheckAll.addEventListener('change', () => {
  if (mdlCheckAll.checked) mdlSelected = new Set(mdlResults.map(s => s.key));
  else mdlSelected.clear();
  mdlRenderSelection();
});
const btnMdlDownload = $('#btn-mdl-download');
if (btnMdlDownload) btnMdlDownload.addEventListener('click', mdlStartDownload);
const btnMdlCancel = $('#btn-mdl-cancel');
if (btnMdlCancel) btnMdlCancel.addEventListener('click', async () => {
  if (!mdlDlRunning) return;
  mdlDlRunningText('正在取消…');
  try {
    const r = await window.api.musicdlCancel();
    if (!r || !r.ok) mdlDlRunningText((r && r.error) || '当前没有下载任务');
  } catch (e) {
    mdlDlRunningText('取消失败：' + (e.message || e));
  }
});

/* ---------------- settings ---------------- */

$('#btn-save-token').addEventListener('click', async () => {
  settings.amToken = $('#am-token-input').value.trim();
  await window.api.setSettings(settings);
  toast('Token 已保存，正在重新加载…');
  setTimeout(() => location.reload(), 900);
});
$('#btn-token-help').addEventListener('click', () => {
  window.api.openExternal('https://developer.apple.com/documentation/applemusicapi/generating_developer_tokens');
});

/* ---------------- window controls ---------------- */
$('#win-min').addEventListener('click', () => window.api.winMinimize());
$('#win-max').addEventListener('click', () => window.api.winMaximize());
$('#win-close').addEventListener('click', () => window.api.winClose());

/* 无边框窗口：边缘/四角拖动改变窗口大小 */
(function bindWindowResize() {
  const layer = document.getElementById('win-resize-layer');
  if (!layer) return;
  let drag = null;
  let raf = 0;
  let pending = null;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function flush() {
    raf = 0;
    if (!pending) return;
    const b = pending;
    pending = null;
    window.api.winSetBounds(b).catch(() => {});
  }

  function schedule(b) {
    pending = b;
    if (!raf) raf = requestAnimationFrame(flush);
  }

  function onMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.screenX - drag.startX;
    const dy = e.screenY - drag.startY;
    const b = drag.bounds;
    const work = drag.workArea;
    const minW = drag.minWidth;
    const minH = drag.minHeight;
    let x = b.x;
    let y = b.y;
    let w = b.width;
    let h = b.height;

    if (drag.dir.includes('e')) w = b.width + dx;
    if (drag.dir.includes('w')) {
      w = b.width - dx;
      x = b.x + b.width - w;
    }
    if (drag.dir.includes('s')) h = b.height + dy;
    if (drag.dir.includes('n')) {
      h = b.height - dy;
      y = b.y + b.height - h;
    }

    w = clamp(Math.round(w), minW, work.width);
    h = clamp(Math.round(h), minH, work.height);
    if (drag.dir.includes('w')) x = b.x + b.width - w;
    if (drag.dir.includes('n')) y = b.y + b.height - h;
    x = clamp(Math.round(x), work.x, work.x + work.width - w);
    y = clamp(Math.round(y), work.y, work.y + work.height - h);

    schedule({ x, y, width: w, height: h });
  }

  function onUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const handle = drag.handle;
    drag = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    flush();
    document.body.classList.remove('window-resizing');
    document.body.style.cursor = '';
    try { handle.releasePointerCapture(e.pointerId); } catch {}
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  }

  layer.querySelectorAll('.wr-handle').forEach((handle) => {
    handle.addEventListener('pointerdown', async (e) => {
      if (e.button !== 0 || drag) return;
      e.preventDefault();
      e.stopPropagation();
      const dir = handle.dataset.dir || '';
      try { handle.setPointerCapture(e.pointerId); } catch {}
      const info = await window.api.winGetBounds();
      if (!info || !info.bounds) { try { handle.releasePointerCapture(e.pointerId); } catch {} return; }
      drag = {
        dir,
        handle,
        pointerId: e.pointerId,
        startX: e.screenX,
        startY: e.screenY,
        bounds: info.bounds,
        minWidth: info.minWidth || 980,
        minHeight: info.minHeight || 640,
        workArea: info.workArea || { x: 0, y: 0, width: 1920, height: 1080 }
      };
      document.body.classList.add('window-resizing');
      document.body.style.cursor = getComputedStyle(handle).cursor;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  });

  // 双击顶栏空白处：最大化 / 还原
  const titlebar = document.getElementById('titlebar');
  if (titlebar) {
    titlebar.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, a, .bar-grip, .bar-hgrip, .win-controls')) return;
      window.api.winMaximize();
    });
  }
})();

/* ---------------- albums view ---------------- */
let albumSel = -1;
function moveAlbumSel(d) {
  const list = getAlbums();
  if (!list.length) return;
  albumSel = albumSel < 0 ? 0 : Math.max(0, Math.min(list.length - 1, albumSel + d));
  [...$('#albums-grid').children].forEach((c, j) => c.classList.toggle('selected', j === albumSel));
  const card = $('#albums-grid').children[albumSel];
  if (card) card.scrollIntoView({ block: 'nearest' });
}
/* ================= 封面单击 / 双击（双击 = 收藏） ================= */
let coverTapTimer = null;
let coverTapEl = null;
let suppressCoverTapUntil = 0;
let immediateTapEl = null;
let immediateTapAt = 0;

/* 单击延迟执行，双击则撤销单击只做收藏——两个动作不打架；
   shouldImmediate 为真时（比如点旁边封面切专辑）不等双击判定，立刻响应。 */
function bindCoverTap(el, onTap, onDouble, tapDelay, shouldImmediate) {
  const delay = Number(tapDelay) > 0 ? Number(tapDelay) : 150;
  if (!onDouble) {
    el.addEventListener('click', (e) => {
      if (Date.now() < suppressCoverTapUntil) return;
      if (onTap) onTap(e);
    });
    return;
  }
  el.addEventListener('click', (e) => {
    if (Date.now() < suppressCoverTapUntil) return;
    if (shouldImmediate && shouldImmediate(e)) {
      if (coverTapTimer) { clearTimeout(coverTapTimer); coverTapTimer = null; coverTapEl = null; }
      immediateTapEl = el;
      immediateTapAt = Date.now();
      if (onTap) onTap(e);
      return;
    }
    /* 双击侧封面的第二下只当作切换，不再误触打开/翻转 */
    if (immediateTapEl === el && Date.now() - immediateTapAt < 320) {
      immediateTapEl = null;
      immediateTapAt = 0;
      return;
    }
    if (coverTapTimer && coverTapEl === el) {
      clearTimeout(coverTapTimer);
      coverTapTimer = null;
      coverTapEl = null;
      if (onDouble) onDouble(e);
      return;
    }
    if (coverTapTimer) { clearTimeout(coverTapTimer); coverTapTimer = null; coverTapEl = null; }
    coverTapEl = el;
    coverTapTimer = setTimeout(() => {
      coverTapTimer = null;
      coverTapEl = null;
      if (onTap) onTap(e);
    }, delay);
  });
  el.addEventListener('dblclick', (e) => { e.preventDefault(); });
}

function collectAlbum(a) {
  if (!a) return;
  toggleAlbumCollection(a);
}

/* 收藏 / 取消收藏的统一星标反馈：在当前可见的界面元素上闪一下再消失 */
function flashStarHintOn(el, removing = false) {
  if (!el) return;
  const cls = removing ? 'uncollect-hint' : 'collect-hint';
  el.classList.remove('collect-hint', 'uncollect-hint');
  void el.offsetWidth;
  el.classList.add(cls);
  clearTimeout(el._collectHintTimer);
  el._collectHintTimer = setTimeout(() => el.classList.remove(cls), removing ? 950 : 1200);
}

/* Cover Flow 封面反馈：当前专辑收藏 / 任意可见封面取消收藏时短暂显示空心星后消失 */
function flashFlowCollectHint(key, removing = false) {
  if (currentView !== 'flow') return;
  const el = document.querySelector(`#flow-track .flow-cover[data-key="${CSS.escape(String(key))}"]`);
  if (!el) return;
  if (!removing && !el.classList.contains('center')) return;
  flashStarHintOn(el, removing);
}

/* 专辑墙 / 网格卡片反馈：收藏让实心星弹入，取消收藏让空心星收缩消失 */
function flashAlbumCardHint(key, removing = false) {
  const cards = document.querySelectorAll(`.album-card[data-key="${CSS.escape(String(key))}"]`);
  cards.forEach(card => flashStarHintOn(card, removing));
}

/* 按当前真正可见的操作入口派发反馈：报纸收藏按钮 / 属性弹层 / 封面流 / 专辑墙 */
function triggerCollectFeedback(a, added) {
  if (!a) return;
  const removing = !added;
  const paper = $('#album-paper');
  if (paper && !paper.classList.contains('hidden') && albumPaperAlbum && String(albumPaperAlbum.key) === String(a.key)) {
    flashStarHintOn($('#paper-collect'), removing);
    return;
  }
  const props = $('#props-overlay');
  if (props && !props.classList.contains('hidden') && propsAlbum && String(propsAlbum.key) === String(a.key)) {
    flashStarHintOn($('#props-collect'), removing);
    return;
  }
  if (currentView === 'flow') {
    const cur = flowAlbums()[flowAlbumIndex];
    const isCur = cur && String(cur.key) === String(a.key);
    if ((added && isCur) || removing) flashFlowCollectHint(a.key, removing);
    return;
  }
  if (currentView === 'albums') flashAlbumCardHint(a.key, removing);
}

/* 已收藏的封面打标记（墙 / 网格 / 封面流共用） */
function refreshCollectMarks() {
  const grid = $('#albums-grid');
  if (grid) [...grid.children].forEach(c => {
    if (!c.dataset || !c.dataset.key) return;
    c.classList.toggle('collected', isCollected(c.dataset.key));
  });
  document.querySelectorAll('.flow-cover').forEach(c => {
    c.classList.toggle('collected', isCollected(c.dataset.key));
  });
  if (albumPaperAlbum) syncAlbumPaperCollect();
}

/* ================= 专辑页主题：专辑墙（默认）/ 网格（旧版） ================= */
function albumsIsWall() { return settings.albumsTheme !== 'grid'; }

function applyAlbumsTheme(opts) {
  const wall = albumsIsWall();
  const view = $('#view-albums');
  if (!view) return;
  view.classList.toggle('wall-mode', wall);
  if (!wall) view.classList.remove('wall-tools-open');
  const btn = $('#btn-albums-wall');
  if (btn) {
    btn.textContent = wall ? '网格视图' : '专辑墙';
    }
  const cb = $('#albums-grid-toggle');
  if (cb) cb.checked = !wall;
  wallDriftStop();
  if (wall) syncWallToolsTop();
  renderAlbums();
  refreshCollectMarks();
  if (wall && !(opts && opts.noDrift)) requestAnimationFrame(() => wallDriftStart());
}

/* 专辑墙右上角工具组现在常驻显示（不再靠悬停热区唤出） */
/* 工具条要贴在顶栏正下方：顶栏高度会随主题（56 / 88）和拖拽改高变化，
   写死 56px 会在 Braun 主题里压到顶栏上，所以按实际测到的顶栏底边来定 top。 */
function syncWallToolsTop() {
  const view = $('#view-albums');
  const bar = $('#titlebar');
  if (!view || !bar) return;
  const bottom = bar.getBoundingClientRect().bottom;
  view.style.setProperty('--wall-tools-top', Math.round(bottom + 10) + 'px');
}
window.addEventListener('resize', syncWallToolsTop);
if (window.ResizeObserver) {
  const tb = $('#titlebar');
  if (tb) new ResizeObserver(syncWallToolsTop).observe(tb);
}
/* 专辑墙右上角工具组常态隐藏；指针进入右上角的工具区才淡入，离开即隐藏 */
(function bindWallToolsReveal() {
  const hide = () => {
    const v = $('#view-albums');
    if (v) v.classList.remove('wall-tools-open');
  };
  window.addEventListener('pointermove', (e) => {
    const view = $('#view-albums');
    if (!view || currentView !== 'albums' || !albumsIsWall() || document.body.classList.contains('immersive')) { hide(); return; }
    const head = view.querySelector('.list-head');
    if (!head) return;
    const r = head.getBoundingClientRect();
    const top = r.top + (view.classList.contains('wall-tools-open') ? 0 : 6);
    const w = Math.max(320, r.width + 44);
    const near = e.clientX >= window.innerWidth - w && e.clientY >= Math.max(0, top - 22) && e.clientY <= top + r.height + 18;
    view.classList.toggle('wall-tools-open', near);
  }, { passive: true });
  document.addEventListener('mouseleave', hide);
})();

/* 封面墙：把全部专辑铺成一面无缝拼贴；同一组会渲染两遍，
   纵向滚到第一组结尾时无缝接回开头，所以没有“尽头”。 */
let wallLoop = { span: 0 };
let wallMetrics = { axisX: false, cell: 0, rowH: 0, cols: 0, rows: 0 };
/* 常态下的墙面基准尺寸；沉浸时只给 #wall-panels 整体做合成层缩放，
   不重排 118×2 张卡片，避免进出沉浸时整面墙重新布局/栅格化 */
let wallBaseMetrics = { axisX: false, cell: 0, rowH: 0, cols: 0, rows: 0 };
let wallImmersiveScale = 1;
let wallLayoutInImmersive = false;
let wallRuntimeSlots = {};
let wallUserSlots = null;
let wallResizeDrag = false;
function wallSpanNow() {
  const g = $('#albums-grid');
  const g2 = $('#albums-grid2');
  const axisX = wallDriftAxis() === 'x';
  if (g && g2 && g2.getClientRects().length) {
    const d = axisX
      ? g2.getBoundingClientRect().left - g.getBoundingClientRect().left
      : g2.getBoundingClientRect().top - g.getBoundingClientRect().top;
    if (d > 20) return d;
  }
  if (!g) return wallLoop.span;
  return axisX ? g.getBoundingClientRect().width : g.getBoundingClientRect().height;
}
function wallSpanAt(i, mosaic) {
  if (!mosaic) return [1, 1];
  const p = i % 23;
  if (p === 0 || p === 7 || p === 14 || p === 20) return [2, 1];
  if (p === 3 || p === 11 || p === 18) return [1, 2];
  if (p === 9) return [2, 2];
  return [1, 1];
}

function wallSpanFor(card, i, mosaic) {
  /* 自定义规格关闭时，所有专辑强制 1×1；旧的自定义尺寸/手动拉大的占格全部忽略。 */
  if (!mosaic || settings.wallBrick === false) return [1, 1];
  const saved = settings.wallSpans && settings.wallSpans[card.dataset.key];
  const c = Number(saved && (saved.c ?? saved[0]));
  const r = Number(saved && (saved.r ?? saved[1]));
  if (Number.isFinite(c) && Number.isFinite(r) && c >= 1 && r >= 1) {
    /* 自定义占格上限 3×3：旧数据里存过的 4×4 之类在渲染时收到 3 */
    return [Math.min(3, Math.round(c)), Math.min(3, Math.round(r))];
  }
  /* 默认全部 1×1；错落排布由墙面行内的错缝引擎负责，不占用用户的自定义占格 */
  return [1, 1];
}

/* 把当前画面里每个卡片实际落在第几列/第几行记下来。
   之后缩放只改目标卡的占格，其余卡仍按这份快照摆放，
   缩小时留下的空位不会自动塌陷，松手也不会把整面墙重新洗一遍。 */
function wallCaptureSlots() {
  const g = $('#albums-grid');
  if (!g) return {};
  const gr = g.getBoundingClientRect();
  const cell = wallMetrics.cell || 1;
  const rowH = wallMetrics.rowH || 1;
  const slots = {};
  [...g.children].forEach((card) => {
    if (!card.dataset || !card.dataset.key) return;
    const r = card.getBoundingClientRect();
    const c = parseGridSpan(card.style.gridColumn);
    const rr = parseGridSpan(card.style.gridRow);
    slots[String(card.dataset.key)] = {
      col: Math.max(0, Math.round((r.left - gr.left) / cell)),
      row: Math.max(0, Math.round((r.top - gr.top) / rowH)),
      c, r: rr
    };
  });
  return slots;
}

/* 等宽宫格（自定义规格关闭）必须从第一格开始按列铺满，不能沿用自定义模式留下的旧槽位，
   否则旧位置会在墙中间/底部留下空洞。 */
function wallFillEqual() {
  const grids = [$('#albums-grid'), $('#albums-grid2')].filter(Boolean);
  const cols = wallMetrics.cols || 0;
  const rows = wallMetrics.rows || 0;
  if (!grids.length || !cols || !rows) return;
  const list = [...grids[0].children].filter(card => card.dataset && card.dataset.key);
  const placed = {};
  list.forEach((card, i) => {
    const col = Math.floor(i / rows);
    const row = i % rows;
    placed[String(card.dataset.key)] = { col, row, c: 1, r: 1 };
  });
  wallRuntimeSlots = placed;
  grids.forEach((grid) => {
    [...grid.children].forEach((card) => {
      if (!card.dataset || !card.dataset.key) return;
      const p = placed[String(card.dataset.key)];
      if (!p) {
        card.style.gridColumn = '';
        card.style.gridRow = '';
        return;
      }
      card.style.gridColumn = `${p.col + 1} / span 1`;
      card.style.gridRow = `${p.row + 1} / span 1`;
    });
  });
}

/* 按快照给所有卡指定明确的 grid 起始线；找不到空位的卡就近找下一个空位，
   不让 CSS 的自动流把顺序排到别的地方。 */
function wallApplySlots(slots, cols, rows, priorityKey) {
  const grids = [$('#albums-grid'), $('#albums-grid2')].filter(Boolean);
  if (!grids.length) return;
  const custom = settings.wallBrick !== false;
  const list = [...grids[0].children].filter(card => card.dataset && card.dataset.key);
  const byKey = new Map();
  list.forEach((card, i) => {
    if (!byKey.has(String(card.dataset.key))) byKey.set(String(card.dataset.key), { card, i });
  });
  /* 大卡片先落位：2×2 先占格，1×1 再补空，避免小卡先占掉大卡唯一的位置后互相叠住。
     正在被拖拉缩放的那张永远第一个落位，放大时不会盖到别人身上。 */
  const order = [...byKey.keys()].sort((a, b) => {
    if (a === priorityKey) return -1;
    if (b === priorityKey) return 1;
    const sa = slots[a] || {}, sb = slots[b] || {};
    const ca = custom ? Math.max(1, Number(sa.c) || 1) : 1;
    const ra = custom ? Math.max(1, Number(sa.r) || 1) : 1;
    const cb = custom ? Math.max(1, Number(sb.c) || 1) : 1;
    const rb = custom ? Math.max(1, Number(sb.r) || 1) : 1;
    return cb * rb - ca * ra || byKey.get(a).i - byKey.get(b).i;
  });
  const occ = Array.from({ length: rows }, () => Array(cols).fill(false));
  const placed = {};
  const fits = (col, row, c, r) => {
    if (col < 0 || row < 0 || col + c > cols || row + r > rows) return false;
    for (let y = row; y < row + r; y++) for (let x = col; x < col + c; x++) if (occ[y][x]) return false;
    return true;
  };
  const mark = (col, row, c, r, key) => {
    for (let y = row; y < row + r; y++) {
      if (!occ[y]) return false;
      for (let x = col; x < col + c; x++) {
        if (occ[y][x] === undefined) return false;
        occ[y][x] = true;
      }
    }
    placed[key] = { col, row, c, r };
    return true;
  };
  for (const key of order) {
    const item = byKey.get(key);
    const want = slots[key];
    const wantC = Math.min(3, Math.max(1, Number(want && want.c) || parseGridSpan(item.card.style.gridColumn)));
    const wantR = Math.min(3, Math.max(1, Number(want && want.r) || parseGridSpan(item.card.style.gridRow)));
    const c = custom ? wantC : 1;
    const r = custom ? wantR : 1;
    let col = Math.max(0, Math.min(cols - c, Number(want && want.col) || 0));
    let row = Math.max(0, Math.min(rows - r, Number(want && want.row) || 0));
    if (fits(col, row, c, r) && mark(col, row, c, r, key)) continue;
    /* 从原位开始按行优先找最近的空位（限制搜索范围，避免长墙卡住） */
    let found = null;
    for (let radius = 0; radius <= 12 && !found; radius++) {
      for (let y = Math.max(0, row - radius); y <= Math.min(rows - r, row + radius) && !found; y++) {
        for (let x = Math.max(0, col - radius); x <= Math.min(cols - c, col + radius); x++) {
          if (fits(x, y, c, r)) { found = { col: x, row: y }; break; }
        }
      }
    }
    if (!found) {
      for (let y = 0; y <= rows - r && !found; y++) for (let x = 0; x <= cols - c; x++) {
        if (fits(x, y, c, r)) { found = { col: x, row: y }; break; }
      }
    }
    /* 真的没有任何空格时宁可先不显示这张，也绝不再用旧原位强行 mark；
       旧代码这里会把两张卡塞进同一格，正是“2×2 盖住别人/重叠”的来源。 */
    let shrunk = false;
    if (!found) {
      for (let y = 0; y <= rows - 1 && !found; y++) for (let x = 0; x <= cols - 1; x++) {
        if (fits(x, y, 1, 1)) { found = { col: x, row: y }; shrunk = true; break; }
      }
    }
    if (!found) continue;
    mark(found.col, found.row, shrunk ? 1 : c, shrunk ? 1 : r, key);
  }
  wallRuntimeSlots = placed;
  grids.forEach((grid) => {
    [...grid.children].forEach((card) => {
      if (!card.dataset || !card.dataset.key) return;
      const p = placed[String(card.dataset.key)];
      if (!p) {
        /* 容量不足时宁可不显示，也不要把旧 grid 线留在原位和别的封面叠住 */
        card.style.gridColumn = '';
        card.style.gridRow = '';
        return;
      }
      card.style.gridColumn = `${p.col + 1} / span ${p.c}`;
      card.style.gridRow = `${p.row + 1} / span ${p.r}`;
    });
  });
}

/* 自定义规格下，给留下的空格找最近的相邻大卡补进去：
   优先向右扩一列，其次向下扩一行；不移动任何已有卡片，因此不会盖住别人。 */
function wallFillGaps() {
  if (settings.wallBrick === false) return;
  const cols = wallMetrics.cols || 0;
  const rows = wallMetrics.rows || 0;
  if (!cols || !rows) return;
  const slots = wallRuntimeSlots || {};
  const keys = Object.keys(slots);
  if (!keys.length) return;
  const grids = [$('#albums-grid'), $('#albums-grid2')].filter(Boolean);
  const occ = Array.from({ length: rows }, () => Array(cols).fill(false));
  keys.forEach((key) => {
    const s = slots[key];
    for (let y = s.row; y < s.row + s.r; y++) {
      for (let x = s.col; x < s.col + s.c; x++) {
        if (occ[y] && occ[y][x] !== undefined) occ[y][x] = true;
      }
    }
  });
  const sync = (key, s) => {
    grids.forEach((grid) => {
      [...grid.children].forEach((card) => {
        if (!card.dataset || String(card.dataset.key) !== key) return;
        card.style.gridColumn = `${s.col + 1} / span ${s.c}`;
        card.style.gridRow = `${s.row + 1} / span ${s.r}`;
      });
    });
  };
  let changed = false;
  const fillAt = (x, y) => {
    /* 左边那张可以向右吞掉空格 */
    for (const key of keys) {
      const s = slots[key];
      if (s.col + s.c !== x || s.c >= 4 || y < s.row || y >= s.row + s.r) continue;
      let ok = true;
      for (let yy = s.row; yy < s.row + s.r; yy++) {
        if (!occ[yy] || occ[yy][x]) { ok = false; break; }
      }
      if (!ok) continue;
      s.c += 1;
      for (let yy = s.row; yy < s.row + s.r; yy++) occ[yy][x] = true;
      sync(key, s);
      changed = true;
      return true;
    }
    /* 上面那张可以向下吞掉空格 */
    for (const key of keys) {
      const s = slots[key];
      if (s.row + s.r !== y || s.r >= 4 || x < s.col || x >= s.col + s.c) continue;
      let ok = true;
      for (let xx = s.col; xx < s.col + s.c; xx++) {
        if (!occ[y] || occ[y][xx]) { ok = false; break; }
      }
      if (!ok) continue;
      s.r += 1;
      for (let xx = s.col; xx < s.col + s.c; xx++) occ[y][xx] = true;
      sync(key, s);
      changed = true;
      return true;
    }
    return false;
  };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (occ[y][x]) continue;
      fillAt(x, y);
    }
  }
  if (changed) wallRuntimeSlots = slots;
}

function wallHoleCount() {
  const cols = wallMetrics.cols || 0;
  const rows = wallMetrics.rows || 0;
  if (!cols || !rows) return 0;
  const occ = Array.from({ length: rows }, () => Array(cols).fill(false));
  Object.values(wallRuntimeSlots || {}).forEach((s) => {
    for (let y = s.row; y < s.row + s.r; y++) {
      for (let x = s.col; x < s.col + s.c; x++) {
        if (occ[y] && occ[y][x] !== undefined) occ[y][x] = true;
      }
    }
  });
  let holes = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!occ[y][x]) holes++;
  return holes;
}

/* 排空所有空洞：按列优先把卡片重新铺一遍。
   缩放中的那张先用它的目标占格预占位置，其余卡片再补空；这样只会移动卡片，
   不会让大卡压住别人，也不会把空白留在墙中间。 */
function wallRepack(slots, cols, rows, priorityKey) {
  const grids = [$('#albums-grid'), $('#albums-grid2')].filter(Boolean);
  if (!grids.length) return;
  const list = [...grids[0].children].filter(card => card.dataset && card.dataset.key);
  const byKey = new Map();
  list.forEach((card, i) => {
    if (!byKey.has(String(card.dataset.key))) byKey.set(String(card.dataset.key), { card, i });
  });
  const custom = settings.wallBrick !== false;
  const occ = Array.from({ length: rows }, () => Array(cols).fill(false));
  const placed = {};
  const fits = (col, row, c, r) => {
    if (col < 0 || row < 0 || col + c > cols || row + r > rows) return false;
    for (let y = row; y < row + r; y++) for (let x = col; x < col + c; x++) if (occ[y][x]) return false;
    return true;
  };
  const mark = (key, col, row, c, r) => {
    for (let y = row; y < row + r; y++) for (let x = col; x < col + c; x++) occ[y][x] = true;
    placed[key] = { col, row, c, r };
  };
  const wantOf = (key) => {
    const s = slots[key] || {};
    return {
      c: custom ? Math.min(3, Math.max(1, Number(s.c) || 1)) : 1,
      r: custom ? Math.min(3, Math.max(1, Number(s.r) || 1)) : 1,
      col: Math.max(0, Number(s.col) || 0),
      row: Math.max(0, Number(s.row) || 0)
    };
  };
  /* 缩放目标先占位，保证放大时它真的拿到 2×2，而不是被小卡挤掉 */
  const keys = [...byKey.keys()];
  if (priorityKey && byKey.has(priorityKey)) {
    const w = wantOf(priorityKey);
    let col = Math.max(0, Math.min(cols - w.c, w.col));
    let row = Math.max(0, Math.min(rows - w.r, w.row));
    if (fits(col, row, w.c, w.r)) {
      mark(priorityKey, col, row, w.c, w.r);
    }
  }
  const pending = keys.filter(k => !placed[k]);
  let pi = 0;
  for (let x = 0; x < cols && pi < pending.length; x++) {
    for (let y = 0; y < rows && pi < pending.length; y++) {
      if (occ[y][x]) continue;
      const key = pending[pi++];
      const w = wantOf(key);
      const tries = [[w.c, w.r], [w.c, 1], [1, w.r], [1, 1]];
      let got = null;
      for (const [c, r] of tries) {
        if (c < 1 || r < 1) continue;
        if (fits(x, y, c, r)) { got = { c, r }; break; }
      }
      if (!got) got = { c: 1, r: 1 };
      mark(key, x, y, got.c, got.r);
    }
  }
  /* 极端情况：还有卡没排进去，退回逐个找空位 */
  for (; pi < pending.length; pi++) {
    const key = pending[pi];
    const w = wantOf(key);
    let found = null;
    for (let y = 0; y < rows && !found; y++) for (let x = 0; x < cols; x++) {
      if (fits(x, y, w.c, w.r)) { found = { x, y, c: w.c, r: w.r }; break; }
    }
    if (!found) for (let y = 0; y < rows && !found; y++) for (let x = 0; x < cols; x++) {
      if (fits(x, y, 1, 1)) { found = { x, y, c: 1, r: 1 }; break; }
    }
    if (found) mark(key, found.x, found.y, found.c, found.r);
  }
  wallRuntimeSlots = placed;
  grids.forEach((grid) => {
    [...grid.children].forEach((card) => {
      if (!card.dataset || !card.dataset.key) return;
      const p = placed[String(card.dataset.key)];
      if (!p) {
        /* 容量不足时宁可不显示，也不要把旧 grid 线留在原位和别的封面叠住 */
        card.style.gridColumn = '';
        card.style.gridRow = '';
        return;
      }
      card.style.gridColumn = `${p.col + 1} / span ${p.c}`;
      card.style.gridRow = `${p.row + 1} / span ${p.r}`;
    });
  });
}

/* 真实砖墙式错缝：每一排的竖缝错开，但所有 1×1 封面始终保持正方形。
   横向墙里，每排整体横向错开半个砖位的零头（首尾由相邻墙板无缝接上），
   切缝像砌砖一样互相错开；绝不压缩 / 拉宽任何一张封面。
   有跨行/跨列占格的排沿用原来的补齐规则，尊重用户手动设置的大卡。 */
const WALL_BRICK_PHASES = [.42, .12, .56, .26, .48, .08, .36, .22];
const WALL_BRICK_JITTER = [0, .04, -.03, .05, -.02, .03, -.05, .02, -.02, -.02];
function wallBrickPhase(row, cell) {
  const p = WALL_BRICK_PHASES[((row % WALL_BRICK_PHASES.length) + WALL_BRICK_PHASES.length) % WALL_BRICK_PHASES.length];
  return (p || 0) * cell;
}
function wallApplyBrickBond() {
  const grids = [$('#albums-grid'), $('#albums-grid2')].filter(Boolean);
  if (!grids.length) return;
  const placed = wallRuntimeSlots || {};
  const cell = wallMetrics.cell || 0;
  const cols = wallMetrics.cols || 0;
  const byRow = new Map();
  Object.entries(placed).forEach(([key, s]) => {
    const spanR = Math.max(1, s.r || 1);
    for (let y = s.row; y < s.row + spanR; y++) {
      if (!byRow.has(y)) byRow.set(y, []);
      byRow.get(y).push({ key, s });
    }
  });
  const rowStyles = new Map();
  byRow.forEach((entries, row) => {
    entries.sort((a, b) => a.s.col - b.s.col);
    let minCol = Infinity, maxEnd = -1;
    entries.forEach(({ s }) => {
      minCol = Math.min(minCol, s.col);
      maxEnd = Math.max(maxEnd, s.col + s.c);
    });
    /* 只有整排都是 1×1 时才做不等宽拼贴；含自定义大卡的排保持稳定占格 */
    const allUnits = entries.every(({ s }) => Math.max(1, s.c || 1) === 1 && Math.max(1, s.r || 1) === 1);
    if (allUnits) {
      /* 全部 1×1：每张卡宽高都等于格子本身，完全不改宽高；
         横向墙把整排统一横移一个相位，排与排的竖缝自然错开；
         补位方块也在这一排里，一起平移后与下一块墙板无缝衔接 */
      const shift = wallMetrics.axisX ? -wallBrickPhase(row, cell) : 0;
      entries.forEach(({ key }) => rowStyles.set(key, { x: shift, extra: 0, shrink: 0 }));
      return;
    }
    const phase = wallBrickPhase(row, cell);
    let cum = 0;
    entries.forEach(({ key, s }, idx) => {
      const isFirst = minCol === 0 && s.col === minCol;
      const isLast = s.col + s.c === maxEnd;
      const nextCol = idx + 1 < entries.length ? entries[idx + 1].s.col : cols;
      const gapFill = Math.max(0, nextCol - (s.col + s.c)) * cell;
      const fillRight = Math.max(0, cols - maxEnd) * cell;
      let x = 0, extra = 0, shrink = 0;
      if (isFirst && isLast) {
        extra = fillRight;
      } else if (isFirst) {
        extra = phase + gapFill;
      } else {
        x = phase + cum;
        if (isLast) {
          const delta = fillRight - phase - cum;
          if (delta >= 0) extra = delta; else shrink = -delta;
        } else {
          const jitter = WALL_BRICK_JITTER[idx % WALL_BRICK_JITTER.length] * cell;
          if (jitter >= 0) extra = jitter; else shrink = -jitter;
          cum += jitter;
          extra += gapFill;
        }
      }
      rowStyles.set(key, { x, extra, shrink });
    });
  });
  grids.forEach((grid) => {
    const gr = grid.getBoundingClientRect();
    const rowH = wallMetrics.rowH || 1;
    [...grid.children].forEach((card) => {
      /* 补位方块不是专辑卡，只跟随所在排的相位平移 */
      if (card.classList && card.classList.contains('wall-filler')) {
        if (wallMetrics.axisX) {
          const rr = card.getBoundingClientRect();
          const row = Math.round((rr.top - gr.top) / rowH);
          const shift = -wallBrickPhase(row, cell);
          card.style.transform = `translate3d(${shift.toFixed(2)}px, 0, 0)`;
        } else {
          card.style.transform = '';
        }
        return;
      }
      if (!card.dataset || !card.dataset.key) return;
      const key = String(card.dataset.key);
      const st = rowStyles.get(key);
      if (!st) {
        card.classList.remove('brick-bond');
        card.style.removeProperty('--brick-x');
        card.style.removeProperty('--brick-extra');
        card.style.removeProperty('--brick-shrink');
        return;
      }
      card.classList.add('brick-bond');
      card.style.setProperty('--brick-x', st.x.toFixed(2) + 'px');
      card.style.setProperty('--brick-extra', st.extra.toFixed(2) + 'px');
      card.style.setProperty('--brick-shrink', st.shrink.toFixed(2) + 'px');
    });
  });
}


function wallLockCurrentLayout() {
  const slots = wallCaptureSlots();
  const cols = wallMetrics.cols || 1;
  const rows = wallMetrics.rows || 1;
  wallApplySlots(slots, cols, rows);
}

function wallSlotsFit(slots, cols, rows) {
  const g = $('#albums-grid');
  if (!g || !slots) return false;
  const cards = [...g.children].filter(card => card.dataset && card.dataset.key);
  if (!cards.length) return false;
  return cards.every((card) => {
    const s = slots[String(card.dataset.key)];
    if (!s) return false;
    const c = Math.max(1, Number(s.c) || 1), r = Math.max(1, Number(s.r) || 1);
    const col = Math.max(0, Number(s.col) || 0), row = Math.max(0, Number(s.row) || 0);
    return col + c <= cols && row + r <= rows;
  });
}

function applyWallColumns(opts = {}) {
  const pack = opts.pack !== false;
  const effectiveSlots = opts.slots || wallUserSlots || settings.wallSlots || {};
  const view = $('#view-albums');
  const grids = [$('#albums-grid'), $('#albums-grid2')].filter(Boolean);
  if (!view || !grids.length) return;
  const panels = $('#wall-panels');
  if (panels) {
    panels.style.transform = '';
    panels.style.width = '';
    panels.style.height = '';
    panels.style.flexDirection = '';
  }
  const clear = (grid) => {
    grid.style.gridTemplateColumns = '';
    grid.style.gridTemplateRows = '';
    grid.style.gridAutoRows = '';
    grid.style.gridAutoFlow = '';
    grid.style.gap = '';
    grid.style.width = '';
    grid.style.height = '';
    grid.style.justifyContent = '';
    grid.style.alignContent = '';
    grid.style.transform = '';
    [...grid.children].forEach((card) => {
      if (!card.dataset || !card.dataset.key) return;
      card.style.gridColumn = '';
      card.style.gridRow = '';
      card.style.order = '';
      card.style.removeProperty('--brick-offset');
      card.style.removeProperty('--brick-x');
      card.style.removeProperty('--brick-extra');
      card.style.removeProperty('--brick-shrink');
      card.classList.remove('brick-shift', 'brick-bond');
    });
  };
  if (!albumsIsWall()) {
    view.classList.remove('wall-axis-x');
    grids.forEach(clear);
    wallLoop.span = 0;
    wallMetrics = { axisX: false, cell: 0, rowH: 0, cols: 0, rows: 0 };
    return;
  }
  /* 视图还没显示（init 时停在封面流 / 其他页）：拿不到真实尺寸就不铺墙，
     等 switchView('albums') 时再按真实窗口重铺。否则会按 220px 的假尺寸算成 3×3 小格直接崩掉 init。 */
  if (!view.clientWidth || !view.clientHeight) {
    wallMetrics = { axisX: wallDriftAxis() === 'x', cell: 0, rowH: 0, cols: 0, rows: 0 };
    return;
  }

  const axisX = wallDriftAxis() === 'x';
  view.classList.toggle('wall-axis-x', axisX);
  /* 横向和纵向共用同一套拼贴卡片；横向时把整面墙铺成一条足够宽的带子，
     所有专辑都在同一条带子上，滚动/漂移会真正经过每一张，而不是只挪一列。 */
  const usableW = Math.max(220, view.clientWidth);
  const usableH = Math.max(220, view.clientHeight);
  const target = Math.max(72, Math.min(260, Number(settings.wallCoverSize) || 120));
  const fit = Math.max(3, Math.floor(usableW / target));
  const cell = usableW / fit;
  const mosaic = settings.wallBrick !== false;
  view.classList.toggle('wall-custom-off', mosaic === false);

  grids.forEach((grid) => {
    [...grid.children].forEach((card, i) => {
      if (!card.dataset || !card.dataset.key) return;
      const [c, r] = wallSpanFor(card, i, mosaic);
      card.style.gridColumn = `span ${c}`;
      card.style.gridRow = `span ${r}`;
      /* 横向长带严格按用户排好的顺序落格，不再按面积重排。
         这样拖动/缩放后卡片不会在松手时被重新排序到另一段墙面，
         落点可预期；末尾允许留空格，优先保证顺序稳定。 */
      card.style.order = '';
      card.style.removeProperty('--brick-offset');
      card.style.removeProperty('--brick-x');
      card.style.removeProperty('--brick-extra');
      card.style.removeProperty('--brick-shrink');
      card.classList.remove('brick-shift', 'brick-bond');
    });
  });

  if (axisX) {
    /* 横向墙按“列优先”填满：先竖着把一列 5 行填满，再往右下一列。
       这样底部不会出现整排空白，墙尾最多只剩最后一列的一两格。 */
    const rows = Math.max(2, Math.floor(usableH / Math.max(80, cell)));
    const rowH = usableH / rows;
    /* 缩放松手时 opts.slots 里已经是目标卡的新占格；如果仍按 wallSpanFor 的旧尺寸算，
       1×1→2×2 会让总占格超过列数，后面的卡排不进去并保留上一版 grid 位置，看起来就是“盖住别人”。
       这里统一用本次要落位的 slots 计算容量。 */
    const spanOf = (card, i) => {
      if (!mosaic) return [1, 1];
      const key = card.dataset && card.dataset.key ? String(card.dataset.key) : '';
      const s = key && effectiveSlots[key];
      if (s) {
        const c = Math.min(3, Math.max(1, Number(s.c) || 1));
        const r = Math.min(3, Math.max(1, Number(s.r) || 1));
        return [c, r];
      }
      return wallSpanFor(card, i, mosaic);
    };
    const totalUnits = [...grids[0].children].reduce((sum, card, i) => {
      if (!card.dataset || !card.dataset.key) return sum;
      const [c, r] = spanOf(card, i);
      return sum + c * r;
    }, 0);
    /* 列数取“刚好装下全部占格”的最小值；原来会为了消 scrollHeight 一路加到 40，
       结果墙尾留下大块空白。 */
    let cols = Math.max(6, Math.ceil(totalUnits / rows));
    for (let attempt = 0; attempt < 12; attempt++) {
      grids.forEach((grid) => {
        grid.style.gridTemplateColumns = `repeat(${cols}, ${cell.toFixed(2)}px)`;
        grid.style.gridTemplateRows = `repeat(${rows}, ${rowH.toFixed(2)}px)`;
        grid.style.gridAutoRows = rowH.toFixed(2) + 'px';
        grid.style.gridAutoFlow = 'column dense';
        grid.style.gap = '0';
        grid.style.width = (cols * cell).toFixed(2) + 'px';
        grid.style.height = (rows * rowH).toFixed(2) + 'px';
        grid.style.justifyContent = 'start';
        grid.style.alignContent = 'start';
        void grid.offsetHeight;
      });
      const overflow = Math.max(...grids.map(grid => grid.scrollWidth)) > cols * cell + 1.5;
      if (!overflow) break;
      cols += 1;
    }
    if (panels) {
      panels.style.flexDirection = 'row';
      panels.style.width = (cols * cell * 2).toFixed(2) + 'px';
      panels.style.height = (rows * rowH).toFixed(2) + 'px';
    }
    wallMetrics = { axisX: true, cell, rowH, cols, rows };
  } else {
    /* 纵向：列宽按窗口均分，行高切成整数行（正好收在播放栏顶边），
       整面墙的高度由全部专辑撑开，上下漂移会一路经过每一行。 */
    const rows = Math.max(1, Math.floor(usableH / Math.max(72, Math.round(cell))));
    const rowH = usableH / rows;
    const cols = fit;
    grids.forEach((grid) => {
      grid.style.gridTemplateColumns = `repeat(${fit}, minmax(0, 1fr))`;
      grid.style.gridTemplateRows = '';
      grid.style.gridAutoRows = rowH.toFixed(2) + 'px';
      grid.style.gridAutoFlow = 'dense';
      grid.style.gap = '0';
      grid.style.width = '100%';
      grid.style.height = '';
      grid.style.justifyContent = 'stretch';
      grid.style.alignContent = 'start';
      void grid.offsetHeight;
    });
    if (panels) {
      panels.style.flexDirection = 'column';
      panels.style.width = '100%';
    }
    wallMetrics = { axisX: false, cell, rowH, cols, rows };
  }

  if (settings.wallBrick === false) {
    wallFillEqual();
  } else if (Object.keys(effectiveSlots).length) {
    wallApplySlots(effectiveSlots, wallMetrics.cols, wallMetrics.rows, opts.priorityKey);
  } else if (settings.wallBrick !== false && wallUserSlots && wallSlotsFit(wallUserSlots, wallMetrics.cols, wallMetrics.rows)) {
    wallApplySlots(wallUserSlots, wallMetrics.cols, wallMetrics.rows);
  } else {
    wallLockCurrentLayout();
  }
  wallFillGaps();
  if (settings.wallBrick !== false && wallHoleCount() > 0) {
    wallRepack(effectiveSlots, wallMetrics.cols, wallMetrics.rows, opts.priorityKey);
    wallFillGaps();
  }
  wallApplyBrickBond();
  wallLoop.span = wallSpanNow();
}

/* ---------- 专辑墙布局（CSS Grid 自动密排版） ----------
   旧引擎把每张卡钉死在绝对槽位（col/row）里，1×3、2×2 这类跨行占格一多，
   槽位快照就会互相碰撞/越界、丢卡、重叠，甚至只剩一列往下掉。
   现在每张卡只写 grid-column:span c / grid-row:span r，由浏览器的 dense 自动排布负责：
   永不重叠、不漏卡，1×3 / 4×4 等自定义占格与全部 117 张都稳定；
   排完再按真实几何反推出墙的行列数和每张卡的槽位，供砖墙错缝、缩放拖拽使用。 */
function wallApplySpansOnly() {
  const mosaic = settings.wallBrick !== false;
  [$('#albums-grid'), $('#albums-grid2')].forEach((grid) => {
    if (!grid) return;
    [...grid.children].forEach((card, i) => {
      if (!card.dataset || !card.dataset.key) return;
      const [c, r] = wallSpanFor(card, i, mosaic);
      card.style.gridColumn = `span ${c}`;
      card.style.gridRow = `span ${r}`;
      card.style.order = '';
      card.style.removeProperty('--brick-offset');
      card.style.removeProperty('--brick-x');
      card.style.removeProperty('--brick-extra');
      card.style.removeProperty('--brick-shrink');
      card.classList.remove('brick-shift', 'brick-bond');
    });
  });
}
function wallMeasureSlots() {
  const g = $('#albums-grid');
  if (!g) return {};
  const gr = g.getBoundingClientRect();
  const cell = wallMetrics.cell || 1;
  const rowH = wallMetrics.rowH || 1;
  const slots = {};
  [...g.children].forEach((card) => {
    if (!card.dataset || !card.dataset.key) return;
    const r = card.getBoundingClientRect();
    const c = parseGridSpan(card.style.gridColumn);
    const rr = parseGridSpan(card.style.gridRow);
    slots[String(card.dataset.key)] = {
      col: Math.max(0, Math.round((r.left - gr.left) / cell)),
      row: Math.max(0, Math.round((r.top - gr.top) / rowH)),
      c, r: rr
    };
  });
  return slots;
}
function wallResetGridStyles(grid) {
  if (!grid) return;
  grid.style.gridTemplateColumns = '';
  grid.style.gridTemplateRows = '';
  grid.style.gridAutoRows = '';
  grid.style.gridAutoColumns = '';
  grid.style.gridAutoFlow = '';
  grid.style.gap = '';
  grid.style.width = '';
  grid.style.height = '';
  grid.style.justifyContent = '';
  grid.style.alignContent = '';
  grid.style.transform = '';
  [...grid.children].forEach((card) => {
    if (!card.dataset || !card.dataset.key) return;
    card.style.gridColumn = '';
    card.style.gridRow = '';
    card.style.order = '';
    card.style.removeProperty('--brick-offset');
    card.style.removeProperty('--brick-x');
    card.style.removeProperty('--brick-extra');
    card.style.removeProperty('--brick-shrink');
    card.classList.remove('brick-shift', 'brick-bond');
  });
}
function applyWallColumns(opts = {}) {
  const view = $('#view-albums');
  const grids = [$('#albums-grid'), $('#albums-grid2')].filter(Boolean);
  if (!view || !grids.length) return;
  const panels = $('#wall-panels');
  if (panels) {
    panels.style.transform = '';
    panels.style.width = '';
    panels.style.height = '';
    panels.style.flexDirection = '';
  }
  wallImmersiveScale = 1;
  grids.forEach((grid) => grid.querySelectorAll('.wall-filler').forEach((n) => n.remove()));
  if (!albumsIsWall()) {
    view.classList.remove('wall-axis-x');
    grids.forEach(wallResetGridStyles);
    wallLoop.span = 0;
    wallMetrics = { axisX: false, cell: 0, rowH: 0, cols: 0, rows: 0 };
    wallBaseMetrics = { ...wallMetrics };
    wallLayoutInImmersive = false;
    return;
  }
  /* 视图还没显示：拿不到真实尺寸就不铺墙，等 switchView('albums') 时再按真实窗口重铺 */
  if (!view.clientWidth || !view.clientHeight) {
    wallMetrics = { axisX: wallDriftAxis() === 'x', cell: 0, rowH: 0, cols: 0, rows: 0 };
    wallBaseMetrics = { ...wallMetrics };
    wallLayoutInImmersive = false;
    return;
  }
  const axisX = wallDriftAxis() === 'x';
  view.classList.toggle('wall-axis-x', axisX);
  const usableW = view.clientWidth;
  const usableH = view.clientHeight;
  const target = Math.max(72, Math.min(260, Number(settings.wallCoverSize) || 120));
  const fit = Math.max(3, Math.floor(usableW / target));
  const cell = usableW / fit;
  const mosaic = settings.wallBrick !== false;
  view.classList.toggle('wall-custom-off', mosaic === false);
  const visibleRows = Math.max(2, Math.floor(usableH / Math.max(72, Math.round(cell))));
  const rowH = usableH / visibleRows;

  grids.forEach(wallResetGridStyles);
  wallApplySpansOnly();

  if (axisX) {
    /* 只铺常态尺寸；沉浸放大交给 #wall-panels 的 transform: scale，不重排卡片。
       横向墙强制 cellX = rowHX：每张 1×1 封面都是严格正方形，不再出现压扁的长方体。 */
    const rows = visibleRows;
    const rowHX = rowH;
    const cellX = rowHX;
    grids.forEach((grid) => {
      grid.style.gridTemplateRows = `repeat(${rows}, ${rowHX.toFixed(3)}px)`;
      grid.style.gridTemplateColumns = 'none';
      grid.style.gridAutoColumns = cellX.toFixed(3) + 'px';
      grid.style.gridAutoRows = rowHX.toFixed(3) + 'px';
      grid.style.gridAutoFlow = 'column dense';
      grid.style.gap = '0';
      grid.style.width = 'max-content';
      grid.style.height = (rows * rowHX).toFixed(2) + 'px';
      grid.style.justifyContent = 'start';
      grid.style.alignContent = 'start';
      void grid.offsetHeight;
    });
    const cols = Math.max(fit, Math.round(grids[0].getBoundingClientRect().width / cellX));
    /* 118 张卡按 6 行铺时最后一列会差 2 个格位；用两张远端封面的补位方块填满，
       它们跟真实卡片一样是 1×1 正方形，只负责补齐墙面不出现空洞 */
    let totalUnits = 0;
    [...grids[0].children].forEach((card) => {
      if (!card.dataset || !card.dataset.key) return;
      totalUnits += Math.max(1, parseGridSpan(card.style.gridColumn)) * Math.max(1, parseGridSpan(card.style.gridRow));
    });
    const fillerCount = Math.max(0, cols * rows - totalUnits);
    const coverBgs = [...grids[0].children]
      .filter((c) => c.dataset && c.dataset.key)
      .map((c) => { const cov = c.querySelector('.ac-cover'); return cov ? cov.style.backgroundImage : ''; })
      .filter(Boolean);
    if (fillerCount > 0 && coverBgs.length) {
      grids.forEach((grid) => {
        for (let i = 0; i < fillerCount; i++) {
          const f = document.createElement('div');
          f.className = 'wall-filler';
          f.setAttribute('aria-hidden', 'true');
          f.style.backgroundImage = coverBgs[i % coverBgs.length];
          grid.appendChild(f);
        }
        void grid.offsetHeight;
      });
    }
    if (panels) {
      panels.style.flexDirection = 'row';
      panels.style.width = (cols * cellX * 2).toFixed(2) + 'px';
      panels.style.height = (rows * rowHX).toFixed(2) + 'px';
    }
    wallMetrics = { axisX: true, cell: cellX, rowH: rowHX, cols, rows };
  } else {
    const cols = fit;
    grids.forEach((grid) => {
      grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      grid.style.gridTemplateRows = '';
      grid.style.gridAutoRows = rowH.toFixed(3) + 'px';
      grid.style.gridAutoColumns = '';
      grid.style.gridAutoFlow = 'row dense';
      grid.style.gap = '0';
      grid.style.width = '100%';
      grid.style.height = '';
      grid.style.justifyContent = '';
      grid.style.alignContent = 'start';
      void grid.offsetHeight;
    });
    const rows = Math.max(visibleRows, Math.round(grids[0].getBoundingClientRect().height / rowH));
    if (panels) {
      panels.style.flexDirection = 'column';
      panels.style.width = '100%';
      panels.style.height = (rows * rowH * 2).toFixed(2) + 'px';
    }
    wallMetrics = { axisX: false, cell, rowH, cols, rows };
  }
  wallBaseMetrics = { ...wallMetrics };
  wallLayoutInImmersive = document.body.classList.contains('immersive') && !document.body.classList.contains('immersive-peek');
  wallRuntimeSlots = wallMeasureSlots();
  wallApplyBrickBond();
  wallLoop.span = wallSpanNow();
}

/* ---------- 专辑墙的缓慢漂移：横向 / 纵向都能无缝循环 ---------- */
let wallDrift = { raf: 0, last: 0, dirY: 1, dirX: 1, idleUntil: 0, posY: 0, posX: 0 };

/* 'x' = 整面墙横向循环；'y' = 整面墙纵向循环 */
function wallDriftAxis() { return settings.wallDriftAxis === 'x' ? 'x' : 'y'; }

/* 漂移速度倍率：1.0 就是原本的基准速度 */
function wallDriftSpeed() {
  const v = Number(settings.wallDriftSpeed);
  return (v >= 0.3 && v <= 5) ? v : 1;
}

function wallDriftStop() {
  if (wallDrift.raf) cancelAnimationFrame(wallDrift.raf);
  wallDrift.raf = 0;
  wallDrift.last = 0;
}

function wallDriftActive() {
  const view = $('#view-albums');
  return currentView === 'albums' && !!view && view.classList.contains('wall-mode')
    && $('#flow-album').classList.contains('hidden')
    && !gridDrag && !wallResizeDrag;
}

/* 真正落地的平滑：scrollTop/Left 在 Chromium 里只能整像素，
   所以把整数部分交给滚动，剩下的零头用 translate3d 补上——
   两者相加就是连续的浮点位置，肉眼看到的是亚像素级平移，不会一格一格跳 */
function wallPanelsTransform(panels, fx, fy) {
  if (!panels) return;
  const parts = [];
  if (Math.abs(fx) > 0.005 || Math.abs(fy) > 0.005) {
    parts.push(`translate3d(${(-fx).toFixed(3)}px, ${(-fy).toFixed(3)}px, 0)`);
  }
  if (Math.abs(wallImmersiveScale - 1) > 0.0005) {
    parts.push(`scale(${wallImmersiveScale.toFixed(5)})`);
  }
  const next = parts.join(' ');
  if ((panels.style.transform || '') !== next) panels.style.transform = next;
}
function wallApplyPan(el, grid, px, py) {
  if (!el || !grid) return;
  const rx = el.scrollWidth - el.clientWidth;
  const ry = el.scrollHeight - el.clientHeight;
  px = Math.max(0, Math.min(rx, px));
  py = Math.max(0, Math.min(ry, py));
  /* Windows 上滚动是按"物理像素"落地的：DPR 1.25 时步进就是 0.8 CSS px，
     所以先把浮点位置量化到物理像素交给滚动，再把这点零头用 translate 补回去 */
  const dpr = window.devicePixelRatio || 1;
  const qx = Math.round(px * dpr) / dpr;
  const qy = Math.round(py * dpr) / dpr;
  if (Math.abs(el.scrollLeft - qx) > 0.01) el.scrollLeft = qx;
  if (Math.abs(el.scrollTop - qy) > 0.01) el.scrollTop = qy;
  wallPanelsTransform(grid, px - qx, py - qy);
}

/* 专辑墙进出沉浸：只改 #wall-panels 的合成层缩放（0 重排），常态布局保持不动。
   横向墙的基准布局高度 = rows * rowH；沉浸时 view 高度会随上下栏滑出平滑变化，
   每一帧按当前 view 高度重算缩放，墙面跟着窗口一起铺满，而不是瞬间跳大。
   竖向墙布局尺寸依赖窗口高度，等过渡完成后再按最终尺寸重铺。 */
let wallImmAnimRaf = 0;
let wallImmLayoutTimer = 0;
function wallImmersiveApply(onWall) {
  const view = $('#view-albums');
  const panels = $('#wall-panels');
  if (!view || !panels || currentView !== 'albums' || !albumsIsWall()) return;
  /* 进/出沉浸或黑边变化时若漂移循环意外停了，这里直接续上，墙面不会定格在某一帧 */
  if (!wallDrift.raf && wallDriftActive()) wallDriftStart();
  const base = wallBaseMetrics;
  const bodyImm = document.body.classList.contains('immersive');
  const bodyPeek = document.body.classList.contains('immersive-peek');
  cancelAnimationFrame(wallImmAnimRaf); wallImmAnimRaf = 0;
  clearTimeout(wallImmLayoutTimer); wallImmLayoutTimer = 0;
  /* 竖向墙或基准缺失：等过渡结束再按最终窗口高度重铺，避免中间尺寸引起整墙抖动 */
  if (!base || !base.axisX || !base.rows || !base.rowH) {
    wallImmLayoutTimer = setTimeout(() => {
      const keepX = wallDrift.posX;
      const keepY = wallDrift.posY;
      try { applyWallColumns(); } catch (e) {}
      const sp = wallSpanNow();
      if (sp > 20) {
        wallDrift.posX = ((keepX % sp) + sp) % sp;
        wallDrift.posY = ((keepY % sp) + sp) % sp;
        try {
          wallApplyPan(view, panels, wallDriftAxis() === 'x' ? wallDrift.posX : view.scrollLeft, wallDriftAxis() === 'y' ? wallDrift.posY : view.scrollTop);
        } catch (e) {}
      }
      if (!wallDrift.raf) wallDriftStart();
    }, 450);
    return;
  }
  /* 如果之前在沉浸态里因为窗口尺寸变化重铺过墙，退出时补一次常态重铺 */
  if (wallLayoutInImmersive && !(bodyImm && !bodyPeek)) {
    try { applyWallColumns(); } catch (e) {}
    const sp = wallSpanNow();
    if (sp > 20) { wallDrift.posY = view.scrollTop % sp; wallDrift.posX = view.scrollLeft % sp; }
    return;
  }
  const baseH = base.rows * base.rowH;
  const tick = () => {
    let s = 1;
    if (baseH > 50 && view.clientHeight > 50) s = view.clientHeight / baseH;
    s = Math.max(0.5, Math.min(2, s));
    wallImmersiveScale = s;
    wallMetrics = { axisX: true, cell: base.cell * s, rowH: base.rowH * s, cols: base.cols, rows: base.rows };
    wallPanelsTransform(panels, 0, 0);
    const sp = wallSpanNow();
    wallLoop.span = sp;
    if (sp > 20 && !document.body.classList.contains('reordering')) {
      wallDrift.posY = view.scrollTop % sp;
      wallDrift.posX = view.scrollLeft % sp;
    }
  };
  tick();
  const t0 = performance.now();
  const step = () => {
    tick();
    if (performance.now() - t0 < 470) wallImmAnimRaf = requestAnimationFrame(step);
    else { wallImmAnimRaf = 0; tick(); if (!wallDrift.raf) wallDriftStart(); }
  };
  wallImmAnimRaf = requestAnimationFrame(step);
}

/* 沉浸态里切换黑边（含拖黑边宽度）：专辑墙原本的铺格/缩放是按旧视口算的，
   不跟着重算就会出现整面墙还停在旧尺寸、被黑框裁掉一截甚至看着不再动的情况。
   这里让边距过渡与墙面缩放/重铺同步，并保持当前漂移位置继续滚动。 */
let wallEdgeReflowTimer = 0;
let wallEdgeAnimTimer = 0;
function wallReflowForEdge() {
  if (typeof currentView === 'undefined' || currentView !== 'albums') return;
  if (typeof albumsIsWall !== 'function' || !albumsIsWall()) return;
  if (!document.body.classList.contains('immersive') || document.body.classList.contains('immersive-peek')) return;
  const view = $('#view-albums');
  const panels = $('#wall-panels');
  if (!view || !panels || !view.clientWidth || !view.clientHeight) return;
  document.body.classList.add('imm-anim');
  clearTimeout(wallEdgeAnimTimer);
  wallEdgeAnimTimer = setTimeout(() => document.body.classList.remove('imm-anim'), 520);
  const keepX = wallDrift.posX;
  const keepY = wallDrift.posY;
  clearTimeout(wallEdgeReflowTimer); wallEdgeReflowTimer = 0;
  clearTimeout(wallImmLayoutTimer); wallImmLayoutTimer = 0;
  cancelAnimationFrame(wallImmAnimRaf); wallImmAnimRaf = 0;
  if (wallLayoutInImmersive) {
    /* 基准布局本身就是沉浸态视口下铺的：等边距过渡结束，按黑边内的最终视口重铺一次 */
    wallEdgeReflowTimer = setTimeout(() => {
      try { applyWallColumns(); } catch (e) {}
      const sp = wallSpanNow();
      if (sp > 20) {
        wallDrift.posX = ((keepX % sp) + sp) % sp;
        wallDrift.posY = ((keepY % sp) + sp) % sp;
        try {
          wallApplyPan(view, panels, wallDriftAxis() === 'x' ? wallDrift.posX : view.scrollLeft, wallDriftAxis() === 'y' ? wallDrift.posY : view.scrollTop);
        } catch (e) {}
      }
      if (!wallDrift.raf) wallDriftStart();
    }, 450);
    return;
  }
  requestAnimationFrame(() => {
    try { wallImmersiveApply(true); } catch (e) {}
    if (!wallDrift.raf) wallDriftStart();
  });
}

function wallDriftTick(now) {
  wallDrift.raf = 0;
  if (!wallDriftActive()) return;
  const el = $('#view-albums');
  const axis = wallDriftAxis();
  const span = wallSpanNow();
  const range = axis === 'x' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
  if (span < 20 || range < 20) { wallDrift.raf = requestAnimationFrame(wallDriftTick); return; }
  const dt = wallDrift.last ? Math.min(0.12, (now - wallDrift.last) / 1000) : 0.016;
  wallDrift.last = now;
  if (Date.now() < wallDrift.idleUntil) {
    wallDrift.posX = span ? el.scrollLeft % span : el.scrollLeft;
    wallDrift.posY = span ? el.scrollTop % span : el.scrollTop;
    wallDrift.raf = requestAnimationFrame(wallDriftTick);
    return;
  }

  /* 横向循环的带子很长，基准速度按循环长度提高；纵向仍保持慢速上移 */
  const base = axis === 'x'
    ? Math.max(10, Math.min(64, span / 70))
    : Math.max(3, Math.min(16, range / 60));
  const sp = base * wallDriftSpeed();
  const pos = axis === 'x' ? wallDrift.posX : wallDrift.posY;
  let next = pos + sp * dt;
  /* 两整组首尾相接：走到第一组结尾就减去一组的长度，画面等于从开头继续 */
  if (next >= span) next -= span;
  if (next < 0) next += span;
  if (axis === 'x') wallDrift.posX = next;
  else wallDrift.posY = next;

  /* 拖动时长按卡片是 position:fixed，祖先的 transform 会改坐标系，先不补零头 */
  if (!document.body.classList.contains('reordering')) {
    wallApplyPan(
      el,
      $('#wall-panels') || $('#albums-grid'),
      axis === 'x' ? next : el.scrollLeft,
      axis === 'y' ? next : el.scrollTop
    );
  }
  wallDrift.raf = requestAnimationFrame(wallDriftTick);
}

function wallDriftStart() {
  if (wallDrift.raf || !wallDriftActive()) return;
  const el = $('#view-albums');
  if (!el) return;
  const axis = wallDriftAxis();
  const span = wallSpanNow();
  const range = axis === 'x' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
  if (span < 20 || range < 20) return;
  wallDrift.last = 0;
  wallDrift.posX = span ? el.scrollLeft % span : el.scrollLeft;
  wallDrift.posY = span ? el.scrollTop % span : el.scrollTop;
  wallDrift.raf = requestAnimationFrame(wallDriftTick);
}

/* 手动滚动也必须在半程处无缝回绕。
   两套墙首尾相接：scrollLeft 跨过第一套的宽度时减掉一套，
   画面内容完全等价，但不会在第二套末尾碰到真正的边界。 */
function wallWrapManualScroll() {
  const view = $('#view-albums');
  if (!view || !albumsIsWall()) return;
  const span = wallSpanNow();
  if (span < 20) return;
  if (wallDriftAxis() === 'x') {
    if (view.scrollLeft >= span) view.scrollLeft -= span;
    else if (view.scrollLeft < 0) view.scrollLeft += span;
  } else {
    if (view.scrollTop >= span) view.scrollTop -= span;
    else if (view.scrollTop < 0) view.scrollTop += span;
  }
}

/* 用户自己在滚/拖的时候先别跟人抢 */
(function bindWallDriftHelp() {
  const view = $('#view-albums');
  if (!view) return;
  const pause = () => {
    wallWrapManualScroll();
    wallDrift.idleUntil = Date.now() + 2600;
    const span = wallSpanNow();
    wallDrift.posX = span ? view.scrollLeft % span : view.scrollLeft;
    wallDrift.posY = span ? view.scrollTop % span : view.scrollTop;
  };
  view.addEventListener('wheel', (e) => {
    if (!albumsIsWall()) return;
    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!d) return;
    e.preventDefault();
    wallDrift.idleUntil = Date.now() + 2600;
    const span = wallSpanNow();
    if (wallDriftAxis() === 'x') {
      /* 横向：滚轮上下滚动改去推左右，两端按整面墙长度回绕，往左也能接回墙尾 */
      let next = view.scrollLeft + d;
      if (span > 20) {
        if (next < 0) next += span;
        else if (next >= span) next -= span;
      }
      view.scrollLeft = next;
      wallDrift.posX = span ? view.scrollLeft % span : view.scrollLeft;
    } else {
      /* 纵向：同样两端回绕 —— 滚到顶再往上就接回墙尾，不再“只能往下滑” */
      let next = view.scrollTop + d;
      if (span > 20) {
        if (next < 0) next += span;
        else if (next >= span) next -= span;
      }
      view.scrollTop = next;
      wallDrift.posY = span ? view.scrollTop % span : view.scrollTop;
    }
  }, { passive: false });
  view.addEventListener('pointerdown', pause, { passive: true });
  view.addEventListener('touchmove', pause, { passive: true });
  view.addEventListener('scroll', () => {
    wallWrapManualScroll();
    /* 我们自己的写入每帧只差不到 0.5px；差得多说明是用户滚的，跟过去 */
    const span = wallSpanNow();
    if (Math.abs(view.scrollTop - wallDrift.posY) > 1.5) {
      wallDrift.posY = span ? view.scrollTop % span : view.scrollTop;
    }
    if (Math.abs(view.scrollLeft - wallDrift.posX) > 1.5) {
      wallDrift.posX = span ? view.scrollLeft % span : view.scrollLeft;
    }
  }, { passive: true });
  /* 专辑墙的空白处（不在任何卡片上）单击：进入封面流 */
  view.addEventListener('click', (e) => {
    if (currentView !== 'albums' || Date.now() < suppressCoverTapUntil) return;
    if (e.target.closest('.album-card, button, a, input, select, textarea, .wall-resize-handle, .list-head, #wall-tools-hot')) return;
    const blankSurface = e.target === view || e.target.closest('#albums-grid, #albums-grid2, #wall-panels, #albums-grid-wrap');
    if (!blankSurface) return;
    try { enterFlowFromBlank(); } catch (_) {}
  });
})();

/* 窗口从最小化还原时（隐藏期间拿不到真实尺寸，布局被清零）立即重铺专辑墙并恢复循环 */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const view = $('#view-albums');
  if (!view || currentView !== 'albums' || !albumsIsWall()) return;
  if (!wallMetrics.cell || !wallMetrics.rows) {
    applyWallColumns();
    const sp = wallSpanNow();
    if (sp > 20) { wallDrift.posY = view.scrollTop % sp; wallDrift.posX = view.scrollLeft % sp; }
    wallDriftStart();
  }
});

function getAlbums() {

  const m = new Map();
  for (const t of library) {
    const name = t.album || '未知专辑';
    const k = normAlbum(name);
    if (!m.has(k)) m.set(k, { key: k, name, artist: t.artist || '未知艺术家', tracks: [], cover: null });
    const a = m.get(k);
    a.tracks.push(t);
    if (!a.cover && t.cover) a.cover = t.cover;
  }
  // 自定义空专辑：还没归入歌曲，也先出现在专辑视图里
  for (const c of (settings.customAlbums || [])) {
    const k = c.key || normAlbum(c.name);
    if (!m.has(k)) m.set(k, { key: k, name: c.name, artist: c.artist || '未知艺术家', tracks: [], cover: c.cover || null, custom: true });
  }
  return withAlbumMotion([...m.values()]);
}
function normAlbum(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[（(][^)）]*[)）]/g, '')
    .replace(/[\s.·'’\-_]/g, '');
}
function selectAlbumCard(a, i) {
  albumSel = i;
  document.querySelectorAll('#albums-grid .album-card, #albums-grid2 .album-card').forEach((c) => {
    c.classList.toggle('selected', c.dataset.key === String(a.key));
  });
}

function makeAlbumCard(a, i) {
  const online = (a.sources || []).includes('netease') && a.primarySource === 'netease';
  const card = document.createElement('div');
  card.className = 'album-card' + (i === albumSel ? ' selected' : '') + (online ? ' online-album' : '') + (isCollected(a.key) ? ' collected' : '');
  card.dataset.key = String(a.key);
  card.dataset.index = String(i);
  card.addEventListener('pointerdown', (e) => beginAlbumDrag(card, a, e));
  const cov = document.createElement('div');
  cov.className = 'ac-cover';
  if (a.cover) cov.style.backgroundImage = `url("${wallCoverThumb(a.cover)}")`;
  else { cov.style.background = a.tracks[0] ? coverBg(a.tracks[0]) : 'linear-gradient(145deg,#3a3f47,#14161c)'; cov.textContent = '💿'; }
  if (window.MotionCover) {
    if (a.motion) {
      try { window.MotionCover.bindHover(cov, a.motion, card); } catch {}
    } else {
      /* 本地专辑第一次悬停时才按专辑名查动态封面，查到了直接在当前卡片上播 */
      let cardHover = false;
      let hoverTimer = 0;
      card.addEventListener('pointerenter', () => {
        cardHover = true;
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => {
          if (!cardHover) return;
          ensureAlbumMotion(a).then((mv) => {
            if (!mv || !card.isConnected) return;
            try {
              window.MotionCover.bindHover(cov, mv, card);
              if (cardHover && card.matches(':hover')) window.MotionCover.play(cov, mv);
            } catch {}
          });
        }, 180);
      });
      card.addEventListener('pointerleave', () => { cardHover = false; clearTimeout(hoverTimer); });
    }
  }
  const ti = document.createElement('div'); ti.className = 'ac-title'; ti.textContent = a.name;
  const canOpenArtist = artistExists(a.artist);
  const ar = document.createElement(canOpenArtist ? 'button' : 'div');
  if (canOpenArtist) {
    ar.type = 'button';
    ar.className = 'ac-artist artist-link';
    ar.addEventListener('pointerdown', (e) => e.stopPropagation());
    ar.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openArtist(a.artist); });
  } else {
    ar.className = 'ac-artist';
  }
  ar.textContent = a.artist;
  const ct = document.createElement('div'); ct.className = 'ac-count'; ct.textContent = (albumReleaseYear(a) || '—') + (online ? ' · 网易云' : '');

  /* 右下角拖拽柄：按住直接改这张封面的跨列/跨行，不再摆一排预设按钮 */
  const handle = document.createElement('div');
  handle.className = 'wall-resize-handle';
  handle.addEventListener('pointerdown', (e) => beginWallResize(card, e));
  handle.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
  card.append(cov, ti, ar, ct, handle);
  /* 单击进专辑便签，双击收藏 */
  bindCoverTap(cov, () => {
    selectAlbumCard(a, i);
    openFlowAlbum(a, { fromView: true });
  }, () => collectAlbum(a));
  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    selectAlbumCard(a, i);
    if (!online) openPropsAlbum(a);
    else toast('网易云专辑只保存引用；可在详情页移除');
  });
  return card;
}

function parseGridSpan(value) {
  const m = String(value || '').match(/span\s+(\d+)/);
  return m ? Math.max(1, Number(m[1]) || 1) : 1;
}

/* 缩放时把被拖的卡片钉在它原来的格子上：只向右下长，不跟着 dense 排布乱跳 */
function pinWallCard(el, c, r, startCol, startRow, axisX) {
  const maxCol = Math.max(1, wallMetrics.cols - c + 1);
  const col = Math.max(1, Math.min(maxCol, startCol + 1));
  let row = startRow + 1;
  if (axisX) row = Math.max(1, Math.min(Math.max(1, wallMetrics.rows - r + 1), row));
  el.style.gridColumn = `${col} / span ${c}`;
  el.style.gridRow = `${row} / span ${r}`;
}

/* 右下角自由缩放：按格子吸附，最小 1×1，最大 4×4。
   拖动过程中两张同 key 的墙面卡片一起变，松手才写设置并重排整面墙。 */
function beginWallResize(card, e) {
  if (settings.wallBrick === false) return;
  if (e.button !== 0 || gridDrag || wallResizeDrag) return;
  e.preventDefault();
  e.stopPropagation();
  const key = String(card.dataset.key);
  const cards = [...document.querySelectorAll('#albums-grid .album-card, #albums-grid2 .album-card')]
    .filter(c => c.dataset.key === key);
  if (!cards.length) return;
  const startC = Math.min(4, parseGridSpan(card.style.gridColumn));
  const startR = Math.min(4, parseGridSpan(card.style.gridRow));
  const rect = card.getBoundingClientRect();
  const cell = wallMetrics.cell || rect.width;
  const rowH = wallMetrics.rowH || rect.height;
  const axisX = wallMetrics.axisX;
  const cardGrid = card.closest('#albums-grid, #albums-grid2');
  /* 落位直接读当前墙的真实槽位（含砖墙错缝前的格坐标），不再从带位移的屏幕矩形反推 */
  const baseSlots = wallRuntimeSlots || wallMeasureSlots();
  const baseSlot = baseSlots[key] || { col: 0, row: 0 };
  const startCol = Math.max(0, Number(baseSlot.col) || 0);
  const startRow = Math.max(0, Number(baseSlot.row) || 0);
  /* 先把整面墙的格线钉死，拖动这张卡放大/缩小时其余封面原地不动，不会整墙乱跳 */
  document.querySelectorAll('#albums-grid .album-card, #albums-grid2 .album-card').forEach((el) => {
    const s = baseSlots[String(el.dataset.key)];
    if (!s) return;
    el.classList.remove('brick-bond', 'brick-shift');
    el.style.removeProperty('--brick-x');
    el.style.removeProperty('--brick-extra');
    el.style.removeProperty('--brick-shrink');
    el.style.gridColumn = `${s.col + 1} / span ${s.c}`;
    el.style.gridRow = `${s.row + 1} / span ${s.r}`;
  });
  const sx = e.clientX, sy = e.clientY;
  let c = startC, r = startR;
  wallResizeDrag = true;
  wallDriftStop();
  document.body.classList.add('wall-resizing');
  document.body.style.userSelect = 'none';
  try { card.querySelector('.wall-resize-handle')?.setPointerCapture(e.pointerId); } catch {}

  /* 拖动中的占格数字浮窗已移除，只保留目标落位框 */

  /* 目标落位框：固定显示在松手后封面会占的格子上，
     拖动时能明确看到落点与需要留出的空隙，不会只有一张跟手卡片 */
  const ghost = document.createElement('div');
  ghost.className = 'wall-resize-ghost';
  document.body.appendChild(ghost);
  const placeGhost = () => {
    if (!cardGrid) return;
    const gr = cardGrid.getBoundingClientRect();
    ghost.style.left = (gr.left + startCol * cell) + 'px';
    ghost.style.top = (gr.top + startRow * rowH) + 'px';
    ghost.style.width = (c * cell).toFixed(2) + 'px';
    ghost.style.height = (r * rowH).toFixed(2) + 'px';
  };
  placeGhost();

  const move = (ev) => {
    /* 横向模式按宽度推列数，纵向模式按高度推行数；两个方向同时拖可做 2×2 */
    const dx = ev.clientX - sx;
    const dy = ev.clientY - sy;
    /* 用原始占格数起步，不用屏幕宽高：排尾的卡会被砖墙错缝拉宽/收窄，拿它当基准会把 1×1 误判成 2×1 */
    const dc = startC + Math.round(dx / cell);
    const dr = startR + Math.round(dy / rowH);
    const nextC = Math.max(1, Math.min(4, Number.isFinite(dc) ? dc : startC));
    const nextR = Math.max(1, Math.min(4, Number.isFinite(dr) ? dr : startR));
    if (nextC === c && nextR === r) return;
    c = nextC; r = nextR;
    cards.forEach((el) => {
      pinWallCard(el, c, r, startCol, startRow, axisX);
    });
    placeGhost();
  };

  const finish = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    ghost.remove();
    document.body.classList.remove('wall-resizing');
    document.body.style.userSelect = '';
    wallResizeDrag = false;
    const changed = c !== startC || r !== startR;
    if (changed) {
      if (!settings.wallSpans || typeof settings.wallSpans !== 'object') settings.wallSpans = {};
      settings.wallSpans[key] = { c, r };
      delete settings.wallSlots;
      wallUserSlots = null;
      saveSettingsNow();
    }
    const view = $('#view-albums');
    const sx0 = view ? view.scrollLeft : 0;
    const sy0 = view ? view.scrollTop : 0;
    /* 松手后整墙按新占格重新密排（也顺便解冻刚才钉住的格线） */
    applyWallColumns();
    if (view) {
      view.scrollLeft = Math.min(sx0, Math.max(0, view.scrollWidth - view.clientWidth));
      view.scrollTop = Math.min(sy0, Math.max(0, view.scrollHeight - view.clientHeight));
      const sp = wallSpanNow();
      if (sp > 20) { wallDrift.posY = view.scrollTop % sp; wallDrift.posX = view.scrollLeft % sp; }
    }
    if (changed) toast(`封面占格：${c}×${r}`);
    wallDriftStart();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', finish, { once: true });
  window.addEventListener('pointercancel', finish, { once: true });
}

let albumFilter = '';
function wallCoverThumb(url) {
  const s = String(url || '');
  const m = s.match(/^gpmedia:\/\/cover\/([^?#]+)/i);
  if (!m) return s;
  const base = m[1].replace(/\.[a-z0-9]+$/i, '');
  return 'gpmedia://cover-thumb/' + base + '.jpg';
}

let albumRenderSig = '';
function renderAlbums(force) {
  const all = allAlbums();
  const afq = String(albumFilter || '').trim().toLowerCase();
  const list = afq
    ? all.filter(a => [a.name, a.artist, ...((a.tracks || []).map(t => t.title))].some(s => String(s || '').toLowerCase().includes(afq)))
    : all;
  const wall = albumsIsWall();
  const grid = $('#albums-grid');
  const grid2 = $('#albums-grid2');
  if (!grid) return;
  const sig = (wall ? 'w' : 'g') + '|' + afq + '|' + list.map(a => [a.key, a.name, a.artist, a.cover || '', albumReleaseYear(a), (a.tracks || []).length, a.primarySource || '', (a.sources || []).join(',')].join('~')).join('|');
  if (!force && sig === albumRenderSig && grid.children.length) {
    applyWallColumns();
    refreshCollectMarks();
    return;
  }
  albumRenderSig = sig;
  const onlineCount = list.filter(a => (a.sources || []).includes('netease') && a.primarySource === 'netease').length;
  $('#albums-count').textContent = all.length
    ? (afq
      ? `筛选出 ${list.length} / 共 ${all.length} 张专辑`
      : (wall
        ? `${list.length} 张专辑 · 双击封面收藏 · 长按拖动排序`
        : `共 ${list.length} 张专辑${onlineCount ? ` · 网易云 ${onlineCount} 张` : ''} · 单击进专辑 · 双击封面收藏 · 长按拖动排序`))
    : '';
  grid.innerHTML = '';
  if (grid2) grid2.innerHTML = '';
  if (!list.length) {
    const none = document.createElement('div');
    none.className = 'muted'; none.style.padding = '30px';
    none.textContent = afq ? ('没有匹配「' + albumFilter.trim() + '」的专辑') : '导入音乐后自动按专辑分组';
    grid.appendChild(none);
    applyWallColumns();
    return;
  }
  list.forEach((a, i) => {
    grid.appendChild(makeAlbumCard(a, i));
    /* 墙面第二份：滚到第一份末尾时接回开头，视觉上没有断点 */
    if (wall && grid2) grid2.appendChild(makeAlbumCard(a, i));
  });
  applyWallColumns();
  if (playIndex < 0) updateAmDrum(-1, list.length);
}
/* ================= 专辑排序：长按拖动（抽出 + 掠过） ================= */
let gridDrag = null;

function beginAlbumDrag(card, album, e) {
  if (e.button !== 0 || gridDrag) return;
  const grid = card.closest('#albums-grid, #albums-grid2') || $('#albums-grid');
  const sx = e.clientX, sy = e.clientY;
  let started = false;
  function cleanup() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  }
  function start(ev) {
    if (started) return;
    started = true;
    cleanup();
    startGridDrag(card, album, grid, ev.clientX, ev.clientY);
  }
  function onMove(ev) {
    if (ev.pointerId !== e.pointerId) return;
    if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 5) start(ev);
  }
  function stop() { cleanup(); }
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', stop, { once: true });
  window.addEventListener('pointercancel', stop, { once: true });
}

/* FLIP：先量旧位置，改 DOM，再反向补位移并过渡回 0 */
function flipShift(elements, mutate) {
  const before = new Map();
  elements.forEach(el => before.set(el, el.getBoundingClientRect()));
  mutate();
  const moved = [];
  elements.forEach(el => {
    const b = before.get(el);
    if (!b || el.classList.contains('dragging')) return;
    const a = el.getBoundingClientRect();
    const dx = b.left - a.left, dy = b.top - a.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    el.style.transition = 'none';
    el.style.transform = `translate(${dx}px,${dy}px)`;
    moved.push(el);
  });
  requestAnimationFrame(() => {
    moved.forEach(el => {
      el.style.transition = 'transform .24s cubic-bezier(.22,.61,.36,1)';
      el.style.transform = '';
      setTimeout(() => { el.style.transition = ''; }, 260);
    });
  });
}

function startGridDrag(card, album, grid, x, y) {
  const rect = card.getBoundingClientRect();
  const ph = document.createElement('div');
  ph.className = 'album-ph';
  ph.style.width = rect.width + 'px';
  ph.style.height = rect.height + 'px';
  if ($('#view-albums').classList.contains('wall-mode')) {
    /* 正式落位现在带明确的起始线；拖动排序时要临时退回纯 span，
       否则占位块会钉死在原位，不会跟着指针移动。 */
    wallUserSlots = null;
    const cSpan = parseGridSpan(card.style.gridColumn);
    const rSpan = parseGridSpan(card.style.gridRow);
    document.querySelectorAll('#albums-grid .album-card, #albums-grid2 .album-card').forEach((el) => {
      if (el === card) return;
      const c = parseGridSpan(el.style.gridColumn);
      const r = parseGridSpan(el.style.gridRow);
      el.style.gridColumn = `span ${c}`;
      el.style.gridRow = `span ${r}`;
    });
    ph.style.gridColumn = `span ${cSpan}`;
    ph.style.gridRow = `span ${rSpan}`;
    ph.style.width = '';
    ph.style.height = '';
  }
  grid.insertBefore(ph, card);

  /* 把卡片移到 body 上再 fixed 定位：专辑墙用 transform 横向滚动，
     而 #view-albums 自带入场动画的 transform，会把 fixed 子元素当作
     以视图为原点的包含块，导致卡片跟手偏移/飞出 */
  if ($('#view-albums').classList.contains('wall-mode')) document.body.classList.add('wall-drag');
  document.body.appendChild(card);
  card.classList.add('dragging');
  card.style.left = rect.left + 'px';
  card.style.top = rect.top + 'px';
  card.style.width = rect.width + 'px';
  card.style.height = rect.height + 'px';

  gridDrag = { card, ph, grid, album, offX: x - rect.left, offY: y - rect.top, startX: x, startY: y };
  document.body.style.userSelect = 'none';
  document.body.classList.add('reordering');

  const move = (ev) => {
    if (!gridDrag) return;
    const w = card.offsetWidth || rect.width;
    const h = card.offsetHeight || rect.height;
    const left = Math.max(4, Math.min(window.innerWidth - w - 4, ev.clientX - gridDrag.offX));
    const top = Math.max(4, Math.min(window.innerHeight - h - 4, ev.clientY - gridDrag.offY));
    card.style.left = left + 'px';
    card.style.top = top + 'px';
    placePlaceholder(ev.clientX, ev.clientY);
  };
  const end = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    finishGridDrag();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end, { once: true });
  window.addEventListener('pointercancel', end, { once: true });
}

function placePlaceholder(x, y) {
  const { ph, card, grid } = gridDrag;
  const others = [...grid.children].filter(c => c !== ph && c !== card);
  if (!others.length) return;
  let best = null, bestD = Infinity;
  others.forEach((c) => {
    const r = c.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
    if (d < bestD) { bestD = d; best = { c, r }; }
  });
  if (!best) return;
  const before = x < best.r.left + best.r.width / 2;
  const target = before ? best.c : best.c.nextSibling;
  if (ph.nextSibling === target || ph === target) return;
  flipShift([...grid.children], () => { grid.insertBefore(ph, target); });
}

function finishGridDrag() {
  if (!gridDrag) return;
  const { card, ph, grid } = gridDrag;
  const keepKey = flowAlbums()[flowAlbumIndex] ? String(flowAlbums()[flowAlbumIndex].key) : null;
  grid.insertBefore(card, ph);
  ph.remove();
  card.classList.remove('dragging');
  card.style.left = card.style.top = card.style.width = card.style.height = '';
  const keys = [...grid.children].map(c => c.dataset.key).filter(Boolean);
  gridDrag = null;
  suppressCoverTapUntil = Date.now() + 350;
  document.body.style.userSelect = '';
  document.body.classList.remove('reordering');
  document.body.classList.remove('wall-drag');
  commitAlbumOrder(keys);
  renderAlbums();
  if (keepKey) {
    const idx = flowAlbums().findIndex(a => String(a.key) === keepKey);
    if (idx >= 0) { flowAlbumIndex = idx; flowPos = idx; }
  }
  renderFlow();
  try { __immResetIdle(); } catch (_) {}
}

/* ---------- 封面流：长按居中封面拖动，抽出后掠过其他封面 ---------- */
let flowDrag = null;

function beginFlowDrag(el, e) {
  if (e.button !== 0 || flowDrag) return;
  if (flowFlipKey || document.body.classList.contains('card-open')) return;
  if (+el.dataset.idx !== flowAlbumIndex) return;
  const sx = e.clientX, sy = e.clientY;
  let started = false, armed = false, holdTimer = 0;
  function cleanup() {
    clearTimeout(holdTimer);
    flowReorderArmed = false;
    window.removeEventListener('pointermove', probe);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  }
  function start(ev) {
    if (started) return;
    started = true;
    cleanup();
    startFlowDrag(el, ev.clientX);
  }
  function stop() { cleanup(); }
  /* 长按才进入拖动排序：普通点击后轻微移动不误触发 */
  holdTimer = setTimeout(() => { armed = true; flowReorderArmed = true; }, 240);
  function probe(ev) {
    if (ev.pointerId !== e.pointerId) return;
    const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
    if (!armed) {
      if (dist > 8) cleanup();
      return;
    }
    if (dist > 8) start(ev);
  }
  window.addEventListener('pointermove', probe);
  window.addEventListener('pointerup', stop, { once: true });
  window.addEventListener('pointercancel', stop, { once: true });
}

function startFlowDrag(el, startX) {
  closeFlowFocus();
  flowReorderLock = true;
  dragX = null;
  if (flowRaf) { cancelAnimationFrame(flowRaf); flowRaf = 0; }
  const idx = +el.dataset.idx;
  flowDrag = {
    el, idx0: idx, startX, slot: idx, pointerX: startX, view: idx, viewFloat: idx,
    W: flowCoverWidth(),
    total: flowAlbums().length,
    baseKeys: flowAlbums().map(a => String(a.key)),
    allKeys: flowAlbums().map(a => String(a.key))
  };
  el.classList.add('lifted');
  flowTrack.classList.add('flow-shift');
  document.body.classList.add('reordering');
  document.body.style.userSelect = 'none';

  const move = (ev) => {
    if (!flowDrag) return;
    flowDrag.pointerX = ev.clientX;
    try { syncFlowDrag(); } catch (err) { console.warn('拖动排序出错，已中止', err); finishFlowDrag(); }
  };
  const end = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    finishFlowDrag();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end, { once: true });
  window.addEventListener('pointercancel', end, { once: true });

  /* 边缘续滚：越靠边滚得越快，刚进区一格一格过，压到底连续飞 */
  let lastT = 0;
  const pan = (now) => {
    const d = flowDrag;
    if (!d) return;
    const dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0.016;
    lastT = now;
    const stage = $('#flow-stage').getBoundingClientRect();
    /* 触发区：从边缘往内 30%（上限 360px、下限 140px） */
    const zone = Math.max(140, Math.min(stage.width * 0.30, 360));
    const dEdge = Math.min(d.pointerX - stage.left, stage.right - d.pointerX);
    const over = zone - dEdge;
    if (over > 0) {
      const dir = d.pointerX >= stage.left + stage.width / 2 ? 1 : -1;
      const t = Math.min(1, over / Math.max(50, zone * 0.55));
      /* 刚进区约 0.5 格/秒，压到底约 22 格/秒 */
      const speed = (0.5 + Math.pow(t, 1.5) * 22.0) * flowSpeedFactor();
      const fast = speed >= 9;
      d.viewFloat = Math.max(0, Math.min(d.total - 1, d.viewFloat + dir * speed * dt));

      if (fast) {
        /* 高速：整排连续滚，不做逐格补间，也不做让位预览 */
        flowTrack.classList.remove('flow-shift');
        flowPos = d.viewFloat;
        flowAlbumIndex = Math.max(0, Math.min(d.total - 1, Math.round(d.viewFloat)));
        ensureFlowNodes(flowAlbumIndex, FLOW_RANGE + 3);
        layoutFlowCovers();
        d.view = flowAlbumIndex;
        d.slot = Math.max(0, Math.min(d.total - 1, Math.round(d.viewFloat + (d.pointerX - (window.innerWidth / 2 + (Number(settings.flowX) || 0))) / Math.max(60, d.W * 0.82))));
        applyFlowDragTransform();
        const amb = flowAlbums()[flowAlbumIndex];
        if (amb) syncFlowAmbient(amb);
      } else {
        flowTrack.classList.add('flow-shift');
        const target = Math.round(d.viewFloat);
        if (target !== d.view) {
          d.view = target;
          flowPos = target;
          flowAlbumIndex = Math.max(0, Math.min(d.total - 1, target));
          ensureFlowNodes(target, FLOW_RANGE + 1);
          layoutFlowCovers();
          try { syncFlowDrag(); } catch (err) { console.warn(err); finishFlowDrag(); return; }
        }
      }
    } else if (!flowTrack.classList.contains('flow-shift')) {
      flowTrack.classList.add('flow-shift');
    }
    d.raf = requestAnimationFrame(pan);
  };
  flowDrag.raf = requestAnimationFrame(pan);
}

/* 拖动时把即将进入视野的封面补出来，不然滚过去是空的 */
function ensureFlowNodes(center, span) {
  const albums = flowAlbums();
  const lo = Math.max(0, center - span);
  const hi = Math.min(albums.length - 1, center + span);
  for (let i = lo; i <= hi; i++) {
    const al = albums[i];
    if (!al || coverNodes.has(String(al.key))) continue;
    const cover = al.cover || (al.tracks[0] && al.tracks[0].cover) || null;
    const el = document.createElement('div');
    el.className = 'flow-cover';
    el.style.opacity = '0';
    el._flowOp = '0';
    el.dataset.cover = String(cover);
    el.dataset.key = String(al.key);
    el.dataset.idx = i;
    el.classList.toggle('collected', isCollected(al.key));
    paintAlbumArt(el, al, cover);
    el.addEventListener('pointerdown', (e) => beginFlowDrag(el, e));
    flowTrack.appendChild(el);
    coverNodes.set(String(al.key), el);
  }
  for (const [k, node] of coverNodes) {
    const i = albums.findIndex(a => String(a.key) === k);
    if (i >= 0) node.dataset.idx = i;
  }
}

/* 指针驱动的落位：手指在哪，目标就在哪（允许超出可视区，靠边缘滚动带来） */
function syncFlowDrag() {
  const d = flowDrag;
  if (!d) return;
  const step = Math.max(60, d.W * 0.82);
  const cx = window.innerWidth / 2 + (Number(settings.flowX) || 0);
  const want = Math.max(0, Math.min(d.total - 1, Math.round(d.view + (d.pointerX - cx) / step)));
  if (want !== d.slot) previewFlowSlot(want);
  applyFlowDragTransform();
}

function buildReorderKeys(d, target) {
  const key = String(d.el.dataset.key);
  /* 落点还是原位（例如把第一张往左拖到边界）时保持原序，不能把它甩到队尾 */
  if (target === d.idx0) return d.allKeys.slice();
  const toKey = d.baseKeys[target];
  const order = d.allKeys.slice();
  const from = order.indexOf(key);
  if (from >= 0) order.splice(from, 1);
  const to = order.indexOf(String(toKey));
  if (to < 0) return d.allKeys.slice();
  const at = target > d.idx0 ? to + 1 : to;
  order.splice(at, 0, key);
  return order;
}

/* 实时让位：把这张从原序里抽出插到目标位，其它封面滑过去 */
function previewFlowSlot(target) {
  const d = flowDrag;
  if (!d) return;
  d.slot = target;
  albumOrderPreview = buildReorderKeys(d, target);

  const albums = flowAlbums();
  for (const [k, node] of coverNodes) {
    const i = albums.findIndex(a => String(a.key) === k);
    if (i >= 0) node.dataset.idx = i;
  }
  /* 背景氛围跟着落位的那张走，别停在原来那张上 */
  const centerAlbum = albums[target];
  if (centerAlbum) syncFlowAmbient(centerAlbum);
  layoutFlowCovers();
  applyFlowDragTransform();
}

function applyFlowDragTransform() {
  const d = flowDrag;
  if (!d) return;
  const cx = window.innerWidth / 2 + (Number(settings.flowX) || 0);
  /* 不许整张跑出可视区：最多一半压在边界上 */
  const stage = $('#flow-stage').getBoundingClientRect();
  /* 中心最多贴到边界，也就是最多一半压在外面 */
  const minX = stage.left - cx;
  const maxX = stage.right - cx;
  const x = Math.max(minX, Math.min(maxX, d.pointerX - cx));
  d.el.style.transform =
    `translate3d(${x.toFixed(2)}px, -30px, 92px) rotateX(-7deg) scale(1.015)`;
  d.el.style.opacity = '1';
  d.el.style.filter = 'brightness(1.05) saturate(1.02)';
}

function finishFlowDrag() {
  if (!flowDrag) return;
  const d = flowDrag;
  const { el, idx0, raf, viewFloat } = d;
  flowDrag = null;
  flowReorderLock = false;
  cancelAnimationFrame(raf);
  el.classList.remove('lifted');
  el.style.transform = '';
  el.style.opacity = '';
  el.style.filter = '';
  /* 拖动时直接写过样式，清空后要把排版缓存一并作废，否则 layoutFlowCovers 会误以为已写好而跳过 */
  el._flowTf = null; el._flowZ = null; el._flowOp = null; el._flowFlt = null;
  el._flowHidden = false; el._flowCenter = null;
  flowTrack.classList.remove('flow-shift');
  document.body.classList.remove('reordering');
  document.body.style.userSelect = '';
  suppressCoverTapUntil = Date.now() + 350;

  /* 落位按松手瞬间的连续位置算，高速滚动时也不会落偏 */
  const step = Math.max(60, d.W * 0.82);
  const cx = window.innerWidth / 2 + (Number(settings.flowX) || 0);
  const landed = Math.max(0, Math.min(d.total - 1, Math.round(viewFloat + (d.pointerX - cx) / step)));
  albumOrderPreview = null;
  commitAlbumOrder(buildReorderKeys(d, landed));

  const key = String(el.dataset.key);
  const albums = flowAlbums();
  const at = albums.findIndex(a => String(a.key) === key);
  flowAlbumIndex = at >= 0 ? at : Math.min(landed, albums.length - 1);
  flowPos = Math.max(0, Math.min(viewFloat, albums.length - 1));
  renderFlow();
  startFlowEase();
  try { __immResetIdle(); } catch (_) {}
}

async function deleteAlbum(a) {
  if (!a) return;
  if ((a.sources || []).includes('netease') && a.primarySource === 'netease') {
    await removeNeteaseAlbum(a.id, a.name);
    return;
  }
  const ids = a.tracks.map(t => t.id);
  if (!ids.length) {
    settings.customAlbums = (settings.customAlbums || []).filter(c => (c.key || normAlbum(c.name)) !== a.key);
    window.api.setSettings(settings);
    renderAlbums(); renderFlow();
    toast('已移除空专辑');
    return;
  }
  const done = await removeTracks(ids, `专辑《${a.name}》`);
  if (!done) return;
  settings.customAlbums = (settings.customAlbums || []).filter(c => (c.key || normAlbum(c.name)) !== a.key);
  window.api.setSettings(settings);
  renderAlbums(); renderFlow();
}

/* ================= album collection: shared data + 3D view bridge ================= */
function pad3(n) { return String(Math.max(0, n | 0)).padStart(3, '0'); }

function ensureCollection() {
  if (Array.isArray(settings.albumCollection)) return;
  settings.albumCollection = [];
  window.api.setSettings(settings);
}

function collectionEntries() {
  const albums = new Map(getAlbums().map(a => [a.key, a]));
  return (settings.albumCollection || [])
    .slice()
    .sort((a, b) => (a.no || 0) - (b.no || 0))
    .map(e => ({ ...e, album: albums.get(e.key) }))
    .filter(e => e.album);
}

function collectionYear(a) {
  const years = (a.tracks || []).map(t => Number(t.year)).filter(y => y > 1800);
  return years.length ? Math.min(...years) : '';
}

function archiveDate(iso) {
  const d = new Date(iso || '');
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

function isCollected(key) {
  return (settings.albumCollection || []).some(e => e.key === key);
}

function toggleAlbumCollection(a, opts = {}) {
  if (!a) return;
  let arr = settings.albumCollection || [];
  const at = arr.findIndex(e => e.key === a.key);
  const added = at < 0;
  if (at >= 0) {
    arr = arr.filter(e => e.key !== a.key);
    if (!opts.silent) toast(`已取消收藏《${a.name}》`);
  } else {
    const maxNo = arr.reduce((m, e) => Math.max(m, e.no || 0), 0);
    arr = arr.concat([{ key: a.key, no: maxNo + 1, addedAt: new Date().toISOString() }]);
    if (!opts.silent) toast(`已收藏《${a.name}》· NO.${pad3(maxNo + 1)}`);
  }
  settings.albumCollection = arr;
  window.api.setSettings(settings);
  refreshCollectMarks();
  if (!opts.silent) triggerCollectFeedback(a, added);
  if (propsAlbum && propsAlbum.key === a.key) syncPropsCollect(a);
  if (currentView === 'collection') renderCollection();
  if (albumPaperAlbum && albumPaperAlbum.key === a.key) syncAlbumPaperCollect();
}

function renderCollection() {
  ensureCollection();
  window.collection3d?.render();
}

function collectionStep(direction) {
  return window.collection3d?.step(direction) || false;
}

function openCollectionSelected() {
  window.collection3d?.openSelected();
}
/* ---------------- 新建自定义专辑 ---------------- */
function openNewAlbum() {
  $('#na-name').value = '';
  $('#na-artist').value = '';
  const list = $('#na-list');
  list.innerHTML = '';
  if (!library.length) {
    list.innerHTML = '<div class="search-empty">音乐库还是空的，先导入歌曲再来建专辑。</div>';
  } else {
    library.forEach((t) => {
      const row = document.createElement('label');
      row.className = 'na-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.value = t.id;
      const nm = document.createElement('span');
      nm.textContent = t.title + ' — ' + t.artist;
      const meta = document.createElement('span');
      meta.className = 'na-meta';
      meta.textContent = t.album || '未知专辑';
      row.append(cb, nm, meta);
      list.appendChild(row);
    });
  }
  $('#newalbum-overlay').classList.remove('hidden');
  $('#na-name').focus();
}

async function createAlbumFromModal() {
  const name = $('#na-name').value.trim();
  if (!name) { toast('先给专辑起个名字'); $('#na-name').focus(); return; }
  const artist = $('#na-artist').value.trim();
  const ids = [...$('#na-list').querySelectorAll('input[type=checkbox]:checked')].map(x => x.value);
  const key = normAlbum(name);

  settings.customAlbums = settings.customAlbums || [];
  if (!settings.customAlbums.some(c => (c.key || normAlbum(c.name)) === key)) {
    settings.customAlbums.push({ key, name, artist: artist || '未知艺术家' });
  }
  await window.api.setSettings(settings);

  if (ids.length) {
    const updated = await window.api.updateAlbum({ ids, fields: { album: name, artist }, coverPath: null });
    if (updated && updated.length) {
      updated.forEach((u) => { const i = library.findIndex(x => x.id === u.id); if (i >= 0) library[i] = u; });
    }
  }
  $('#newalbum-overlay').classList.add('hidden');
  coverNodes.clear(); flowTrack.innerHTML = '';
  renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
  toast(ids.length ? '已创建《' + name + '》，归入 ' + ids.length + ' 首' : '已创建空专辑《' + name + '》');
}

$('#btn-new-album').addEventListener('click', openNewAlbum);
$('#btn-albums-wall').addEventListener('click', () => {
  settings.albumsTheme = albumsIsWall() ? 'grid' : 'wall';
  window.api.setSettings(settings);
  applyAlbumsTheme();
  toast(albumsIsWall() ? '专辑墙（默认）：缓慢漂移 · 单击进专辑 · 双击收藏' : '网格主题：带名称的旧版封面网格');
});
$('#albums-grid-toggle').addEventListener('change', (e) => {
  settings.albumsTheme = e.target.checked ? 'grid' : 'wall';
  window.api.setSettings(settings);
  applyAlbumsTheme();
});

/* 墙漂移的两种模式：纵向（上下走） / 横向（左右走） */
function markWallAxis() {
  document.querySelectorAll('#wall-axis .theme-chip').forEach(b => {
    b.classList.toggle('active', b.dataset.axis === wallDriftAxis());
  });
}
document.querySelectorAll('#wall-axis .theme-chip').forEach(b => {
  b.addEventListener('click', () => {
    settings.wallDriftAxis = b.dataset.axis === 'x' ? 'x' : 'y';
    delete settings.wallSlots;
    window.api.setSettings(settings);
    wallUserSlots = null;
    markWallAxis();
    wallDriftStop();
    const view = $('#view-albums');
    if (view) { view.scrollLeft = 0; view.scrollTop = 0; }
    wallDrift.posX = 0;
    wallDrift.posY = 0;
    applyWallColumns();
    requestAnimationFrame(() => wallDriftStart());
    toast(settings.wallDriftAxis === 'x' ? '专辑墙：横向循环（所有专辑在同一面横向长墙里）' : '专辑墙：纵向循环（所有专辑逐行经过可见区）');
  });
});

/* 漂移速度：0.3×–5.0×，直接按滑块值实时生效 */
function markWallSpeed() {
  const v = wallDriftSpeed();
  const el = $('#wall-speed'), lab = $('#wall-speed-val');
  if (el) el.value = String(v);
  if (lab) lab.textContent = v.toFixed(1) + '×';
}
(function bindWallSpeed() {
  const el = $('#wall-speed');
  if (!el) return;
  let saveTimer = 0;
  el.addEventListener('input', () => {
    const v = Math.max(0.3, Math.min(5, Number(el.value) || 1));
    settings.wallDriftSpeed = Math.round(v * 10) / 10;
    markWallSpeed();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => window.api.setSettings(settings), 260);
  });
})();
$('#na-cancel').addEventListener('click', () => $('#newalbum-overlay').classList.add('hidden'));
$('#na-save').addEventListener('click', createAlbumFromModal);
$('#newalbum-overlay').addEventListener('click', (e) => { if (e.target.id === 'newalbum-overlay') $('#newalbum-overlay').classList.add('hidden'); });

let propsTrack = null, propsCoverPath = null, propsAlbum = null;

function syncPropsCollect(a) {
  const btn = $('#props-collect');
  if (!btn) return;
  if (!a) { btn.classList.add('hidden'); return; }
  btn.classList.remove('hidden');
  const on = isCollected(a.key);
  btn.textContent = on ? '取消收藏这张专辑' : '收藏这张专辑';
}

function openProps(t) {
  propsAlbum = null;
  $('#props-title').disabled = false;
  propsTrack = t; propsCoverPath = null;
  $('#props-title').value = t.title || '';
  $('#props-artist').value = t.artist || '';
  $('#props-album').value = t.album || '';
  $('#props-cover').style.backgroundImage = t.cover ? `url("${t.cover}")` : 'none';
  $('#props-head').textContent = '歌曲属性';
  const delBtn = $('#props-del');
  delBtn.classList.remove('hidden');
  delBtn.textContent = '删除这首歌';
  syncPropsCollect(null);
  $('#props-overlay').classList.remove('hidden');
}
function openPropsAlbum(a) {
  propsTrack = null;
  propsAlbum = a; propsCoverPath = null;
  $('#props-title').value = a.name || '';
  $('#props-title').disabled = true;
  $('#props-artist').value = a.artist || '';
  $('#props-album').value = a.name || '';
  $('#props-cover').style.backgroundImage = a.cover ? `url("${a.cover}")` : 'none';
  $('#props-head').textContent = `专辑属性 · ${a.tracks.length} 首`;
  const online = (a.sources || []).includes('netease') && a.primarySource === 'netease';
  const delBtn = $('#props-del');
  delBtn.classList.remove('hidden');
  delBtn.textContent = online ? '移除这张专辑引用' : '删除这张专辑';
  syncPropsCollect(a);
  $('#props-overlay').classList.remove('hidden');
}
$('#props-collect').addEventListener('click', () => {
  if (propsAlbum) toggleAlbumCollection(propsAlbum);
});
$('#props-del').addEventListener('click', () => {
  const album = propsAlbum, track = propsTrack;
  $('#props-overlay').classList.add('hidden');
  $('#props-title').disabled = false;
  propsAlbum = null; propsTrack = null; propsCoverPath = null;
  if (album) { deleteAlbum(album); return; }
  if (track) removeTracks([track.id], `《${track.title}》`);
});
async function pickPropsCover() {
  const p = await window.api.pickImage();
  if (!p) return;
  propsCoverPath = p;
  $('#props-cover').style.backgroundImage = `url("gpmedia://audio/${encodeURIComponent(p)}")`;
}
$('#props-cover').addEventListener('click', pickPropsCover);
$('#props-pick').addEventListener('click', pickPropsCover);
$('#props-cancel').addEventListener('click', () => $('#props-overlay').classList.add('hidden'));
$('#props-save').addEventListener('click', async () => {
  if (propsAlbum) {
    const updated = await window.api.updateAlbum({
      ids: propsAlbum.tracks.map(t => t.id),
      fields: { album: $('#props-album').value.trim(), artist: $('#props-artist').value.trim() },
      coverPath: propsCoverPath
    });
    if (updated && updated.length) {
      updated.forEach((u) => {
        const i = library.findIndex(x => x.id === u.id);
        if (i >= 0) library[i] = u;
      });
      coverNodes.clear(); flowTrack.innerHTML = '';
      renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
      toast(`专辑属性已应用（${updated.length} 首）`);
    }
    $('#props-overlay').classList.add('hidden');
    $('#props-title').disabled = false;
    propsAlbum = null;
    return;
  }
  if (!propsTrack) return;
  const updated = await window.api.updateTrack({
    id: propsTrack.id,
    fields: {
      title: $('#props-title').value.trim(),
      artist: $('#props-artist').value.trim(),
      album: $('#props-album').value.trim()
    },
    coverPath: propsCoverPath
  });
  if (updated) {
    const i = library.findIndex(x => x.id === updated.id);
    if (i >= 0) library[i] = updated;
    coverNodes.clear(); flowTrack.innerHTML = '';
    renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
    if (queue[playIndex] && queue[playIndex].id === updated.id) { queue[playIndex] = updated; updatePlayerUI(updated); }
    toast('属性已保存');
  }
  $('#props-overlay').classList.add('hidden');
});

/* ---------------- 搜索（本地 + 导入 + Apple + 网易云 / 全源） ---------------- */
let searchScope = 'local';
let onlineResults = [];
let neteaseResults = [];
let neteaseAlbums = [];
let allSearchSeq = 0;
let allSearchPending = { apple: false };
let allSearchErrors = [];
let allResults = { local: [], import: [], apple: [] };
let allNeteaseAlbums = [];

function searchQuery() { return $('#search-input').value.trim(); }

function matchScore(t, q) {
  const title = String(t.title || '').toLowerCase();
  const artist = String(t.artist || '').toLowerCase();
  const album = String(t.album || '').toLowerCase();
  const needle = q.toLowerCase();
  if (title === needle) return 0;
  if (title.startsWith(needle)) return 1;
  if (title.includes(needle)) return 2;
  if (artist.includes(needle)) return 3;
  if (album.includes(needle)) return 4;
  return 99;
}

function filterTracks(list, q) {
  if (!q) return list.slice();
  const needle = q.toLowerCase();
  return list
    .filter(t => [t.title, t.artist, t.album].some(s => String(s || '').toLowerCase().includes(needle)))
    .slice()
    .sort((a, b) => matchScore(a, q) - matchScore(b, q));
}

function importTracksAll() {
  return (importStore.containers || []).flatMap(c => (c.albums || []).flatMap(a => a.tracks || []));
}

function resultSourceLabel(t) {
  if (t.source === 'import') return '导入';
  if (t.source === 'netease') return '网易云';
  if (t.source === 'apple') return 'Apple';
  return '本地';
}

function resultRightsLabel(t) {
  if (t.source === 'import') return '仅元数据';
  if (t.source === 'apple') return '试听';
  if (t.source === 'netease') {
    if (t.playFlag === false) return '受限';
    if (t.vipFlag) return 'VIP';
    if (t.payPlayFlag) return '付费';
  }
  return '';
}

function mergeByKey(list, keyFn) {
  const seen = new Set();
  return list.filter(t => {
    const k = keyFn(t);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function searchQuery() { return $('#search-input').value.trim(); }

function neteaseAlbumForTrack(t) {
  const fromSearch = (neteaseAlbums || []).find(a => a && a.id === t.albumId);
  if (fromSearch) return { ...fromSearch, addedBy: 'manual', primarySource: 'netease', sources: ['netease'] };
  const tracks = (neteaseResults || []).filter(x => x.source === 'netease' && x.albumId === t.albumId);
  return {
    id: t.albumId || ('netease:album:' + t.sourceId),
    key: t.albumId || ('netease:album:' + t.sourceId),
    name: t.album || t.title,
    artist: t.artist || '未知艺术家',
    cover: t.cover || '',
    tracks: tracks.length ? tracks : [t],
    sources: ['netease'],
    primarySource: 'netease',
    addedBy: 'manual'
  };
}

async function addNeteaseAlbum(t) {
  const album = neteaseAlbumForTrack(t);
  if (!album.id) { toast('这张网易云专辑缺少引用 ID，无法加入'); return; }
  try {
    onlineCatalog = await window.api.catalogSaveAlbum(album);
    toast(`已加入《${album.name}》到封面流（只存元数据）`);
    renderSearch(); renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
  } catch (err) {
    toast('加入失败：' + (err.message || err));
  }
}

async function removeNeteaseAlbum(id, name) {
  if (!id) return;
  try {
    onlineCatalog = await window.api.catalogRemoveAlbum(id);
    renderFlow(); renderList(); renderAlbums(); refreshArtistsIfActive();
    toast(`已移除网易云专辑《${name || id}》引用`);
  } catch (err) {
    toast('移除失败：' + (err.message || err));
  }
}

function searchResultRow(t, i, online, allMode = false) {
  const row = document.createElement('div');
  row.className = 'song-row search-online-row' + (t.source === 'local' && queue === library && playIndex === library.indexOf(t) ? ' playing' : '');
  const cov = (t.cover || t.artwork);
  const cover = document.createElement('div');
  cover.className = 'row-cover';
  if (cov) cover.style.backgroundImage = 'url("' + cov + '")';
  else { cover.style.background = coverBg(t); cover.textContent = '💿'; }
  const main = document.createElement('div');
  main.className = 'row-main';
  const ti = document.createElement('div'); ti.className = 'row-title'; ti.textContent = t.title;
  const ar = document.createElement('div'); ar.className = 'row-artist'; ar.textContent = t.artist;
  if (online || allMode) {
    const source = t.source || 'local';
    const badge = document.createElement('span');
    badge.className = 'search-badge src-' + source;
    badge.textContent = resultSourceLabel(t);
    ti.appendChild(badge);
    const rights = resultRightsLabel(t);
    if (rights) {
      const perm = document.createElement('span');
      perm.className = 'search-perm';
      perm.textContent = rights;
      ar.appendChild(perm);
    }
  }
  main.append(ti, ar);
  const alb = document.createElement('div'); alb.className = 'row-album'; alb.textContent = t.album || '';
  const dur = document.createElement('div'); dur.className = 'row-dur'; dur.textContent = fmt(t.duration || 0);
  row.append(cover, main, alb, dur);

  row.addEventListener('click', () => {
    if (t.source === 'import') {
      if (t.containerId) openImportFlow(t.containerId);
      else toast('这条导入曲目没有关联歌单');
      return;
    }
    if (online) {
      const pool = (allMode && allResults.apple.length ? allResults.apple : onlineResults);
      queue = pool.slice();
      playIndex = queue.findIndex(x => trackKey(x) === trackKey(t));
      if (playIndex < 0) playIndex = i;
    } else {
      const li = t.source === 'local'
        ? library.findIndex(x => x.id === t.id)
        : library.indexOf(t);
      if (li >= 0) { queue = library; playIndex = li; flowIndex = li; }
    }
    startTrack(t);
  });
  if (online && t.source === 'netease') {
    const added = (onlineCatalog.albums || []).some(a => a.id === t.albumId);
    const add = document.createElement('button');
    add.className = 'row-add';
    add.textContent = added ? '已加入' : '＋ 加入';
      add.disabled = added;
    add.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!added) addNeteaseAlbum(t);
    });
    main.appendChild(add);
  } else if (online && t.source === 'apple') {
    const open = document.createElement('button');
    open.className = 'row-del';
    open.style.opacity = '.55';
    open.textContent = '↗';
      open.addEventListener('click', (e) => {
      e.stopPropagation();
      window.api.openExternal('https://music.apple.com/cn/search?term=' + encodeURIComponent(t.title + ' ' + t.artist));
    });
    row.appendChild(open);
  } else if (!online) {
    row.appendChild(starRow(t, () => { if (searchScope === 'all') renderAllSearch(); else renderSearch(); }));
  }
  return row;
}

function renderSearch() {
  const box = $('#search-results');
  const q = searchQuery();
  if (searchScope === 'all') { renderAllSearch(); return; }
  box.innerHTML = '';
  if (searchScope === 'local') {
    const list = q
      ? library.filter(t => [t.title, t.artist, t.album].some(s => String(s || '').toLowerCase().includes(q.toLowerCase())))
      : library;
    $('#search-note').textContent = q ? `本地找到 ${list.length} 首` : `本地库共 ${library.length} 首`;
    if (!list.length) {
      box.innerHTML = '<div class="search-empty">本地没有匹配的歌曲。切到「Apple 在线」找歌。</div>';
      return;
    }
    list.slice(0, 200).forEach((t, i) => box.appendChild(searchResultRow(t, i, false)));
    return;
  }
  $('#search-note').textContent = onlineResults.length
    ? `在线找到 ${onlineResults.length} 首（Apple Music 目录，点击可试听 30 秒）`
    : '在线搜索接入 Apple Music 目录：能查歌曲、专辑、歌手，可试听官方片段；完整歌曲需要订阅与官方播放通道。';
  if (!onlineResults.length) {
    box.innerHTML = '<div class="search-empty">输入关键词，点「搜索」从 Apple Music 目录找歌。</div>';
    return;
  }
  onlineResults.forEach((t, i) => box.appendChild(searchResultRow(t, i, true)));
}

function renderAllSearch() {
  const box = $('#search-results');
  const q = searchQuery();
  box.innerHTML = '';
  const total = allResults.local.length + allResults.import.length + allResults.apple.length;
  const loading = allSearchPending.apple;
  if (!q) {
    $('#search-note').textContent = '输入关键词；「全源搜索」会同时查本地库、导入专区和 Apple Music，结果统一列出，不自动入库。';
    box.innerHTML = '<div class="search-empty">输入关键词后点「搜索」，一次看全三个来源。</div>';
    return;
  }
  if (!total && loading) {
    $('#search-note').textContent = '正在同时检索本地、导入专区和 Apple Music…';
    box.innerHTML = '<div class="search-empty">正在同时检索三个来源…</div>';
    return;
  }
  if (!total) {
    $('#search-note').textContent = '三个来源都没有匹配结果。';
    box.innerHTML = '<div class="search-empty">没有找到匹配的歌曲。换个关键词再试。</div>';
    return;
  }
  const parts = [
    `本地 ${allResults.local.length}`,
    `导入 ${allResults.import.length}`,
    `Apple ${allResults.apple.length}`
  ];
  let note = parts.join(' · ');
  if (loading) note += ' · 正在补齐在线结果…';
  if (allSearchErrors.length) note += ' · ' + allSearchErrors.join('；');
  $('#search-note').textContent = note;

  for (const t of allResults.local) box.appendChild(searchResultRow(t, 0, false, true));
  for (const t of allResults.import) box.appendChild(searchResultRow(t, 0, true, true));
  for (const t of allResults.apple) box.appendChild(searchResultRow(t, 0, true, true));
}

async function doAllSearch() {
  const q = searchQuery();
  if (!q) { renderAllSearch(); return; }
  const seq = ++allSearchSeq;
  allSearchPending = { apple: true };
  allSearchErrors = [];
  allResults.local = filterTracks(library, q).slice(0, 80);
  allResults.import = filterTracks(importTracksAll(), q).slice(0, 20);
  allResults.apple = [];
  renderAllSearch();

  const applePromise = fetchAppleTracks(q)
    .then(list => {
      if (seq !== allSearchSeq) return;
      allResults.apple = list;
      onlineResults = list;
      allSearchPending.apple = false;
      renderAllSearch();
    })
    .catch(err => {
      if (seq !== allSearchSeq) return;
      allSearchPending.apple = false;
      allSearchErrors.push('Apple 搜索失败：' + (err.message || '网络错误'));
      renderAllSearch();
    });

  await applePromise;
}

async function fetchAppleTracks(q) {
  const url = (country) => 'https://itunes.apple.com/search?term=' + encodeURIComponent(q) +
    '&entity=song&limit=30&country=' + country;
  let data = await (await fetch(url('cn'))).json();
  if (!data.results || !data.results.length) data = await (await fetch(url('us'))).json();
  return (data.results || []).map(r => ({
    source: 'apple',
    amId: String(r.trackId || ''),
    title: r.trackName || '未知歌曲',
    artist: r.artistName || '未知艺术家',
    album: r.collectionName || '',
    artwork: (r.artworkUrl100 || '').replace('100x100', '300x300'),
    cover: (r.artworkUrl100 || '').replace('100x100', '300x300'),
    previewUrl: r.previewUrl || '',
    duration: (r.trackTimeMillis || 0) / 1000
  }));
}

async function doOnlineSearch() {
  const q = searchQuery();
  if (!q) { renderSearch(); return; }
  const box = $('#search-results');
  box.innerHTML = '<div class="search-empty">正在搜索 Apple Music 目录…</div>';
  try {
    onlineResults = await fetchAppleTracks(q);
    renderSearch();
  } catch (err) {
    box.innerHTML = '<div class="search-empty">在线搜索失败：' + (err.message || '网络错误') + '</div>';
  }
}

/* ============ 内联筛选：列表 / 专辑 / 专辑详情（独立搜索页已移除） ============ */
function showInlineFilter(wrapSel, inputSel) {
  const w = $(wrapSel), inp = $(inputSel);
  if (!w || !inp) return;
  w.classList.remove('hidden');
  inp.focus(); inp.select();
}
function hideInlineFilter(wrapSel, inputSel) {
  const w = $(wrapSel), inp = $(inputSel);
  if (!w || !inp) return;
  w.classList.add('hidden');
  inp.value = '';
}
(function bindInlineFilters() {
  const lf = $('#list-filter'), lfBtn = $('#btn-search-list');
  if (lf) lf.addEventListener('input', () => { listFilter = lf.value; renderList(); });
  if (lfBtn) lfBtn.addEventListener('click', () => {
    const w = $('#list-filter-wrap');
    if (!w) return;
    if (w.classList.contains('hidden')) showInlineFilter('#list-filter-wrap', '#list-filter');
    else { hideInlineFilter('#list-filter-wrap', '#list-filter'); listFilter = ''; renderList(); }
  });
  const af = $('#albums-filter'), afBtn = $('#btn-search-albums');
  if (af) af.addEventListener('input', () => { albumFilter = af.value; renderAlbums(); });
  if (afBtn) afBtn.addEventListener('click', () => {
    const w = $('#albums-filter-wrap');
    if (!w) return;
    if (w.classList.contains('hidden')) showInlineFilter('#albums-filter-wrap', '#albums-filter');
    else { hideInlineFilter('#albums-filter-wrap', '#albums-filter'); albumFilter = ''; renderAlbums(); }
  });
  const flowSearch = $('#flow-search');
  const flowToolsZone = $('#flow-tools-zone');
  const flowSearchBox = $('#flow-search-box');
  const flowSearchInput = $('#flow-search-input');
  const flowSearchClear = $('#flow-search-clear');
  const flowNorm = (s) => String(s || '').toLowerCase().replace(/[\s\u3000·・\-_'’"“”()（）\[\]【】]/g, '');
  function flowFindMatch(raw) {
    const q = flowNorm(raw);
    if (!q) return null;
    const albums = flowAlbums();
    let best = null;
    albums.forEach((al, idx) => {
      const name = flowNorm(al.name), artist = flowNorm(al.artist);
      let score = 0;
      if (name === q) score = 120;
      else if (name.startsWith(q)) score = 104 - Math.min(20, name.length - q.length);
      else if (name.includes(q)) score = 88 - Math.min(20, name.length - q.length);
      if (artist === q) score = Math.max(score, 96);
      else if (artist.includes(q)) score = Math.max(score, 74);
      if (score <= 0) {
        const titles = (al.tracks || []).map(t => flowNorm(t.title));
        if (titles.some(t => t === q)) score = 68;
        else if (titles.some(t => t.includes(q))) score = 52;
      }
      if (score > 0 && (!best || score > best.score || (score === best.score && idx < best.idx))) best = { idx, score, album: al };
    });
    return best;
  }
  function flowSearchClose() {
    if (!flowSearchBox) return;
    flowSearchBox.classList.add('hidden');
    flowSearchBox.classList.remove('no-match');
    if (flowToolsZone) flowToolsZone.classList.remove('searching');
    if (flowSearchInput) { flowSearchInput.value = ''; flowSearchInput.blur(); }
  }
  function flowSearchOpen() {
    if (!flowSearchBox) return;
    flowSearchBox.classList.remove('hidden', 'no-match');
    if (flowToolsZone) flowToolsZone.classList.add('searching');
    if (flowSearchInput) { flowSearchInput.focus(); flowSearchInput.select(); }
  }
  function flowSearchPreview(q) {
    if (!flowSearchInput) return;
    if (!q) { flowSearchBox && flowSearchBox.classList.remove('no-match'); return; }
    const hit = flowFindMatch(q);
    if (flowSearchBox) flowSearchBox.classList.toggle('no-match', !hit);
    if (!hit) return;
    if (flowFlipKey) closeFlowCard(true);
    /* 直接落到匹配的专辑：同步封面流位置并重建 */
    flowAlbumIndex = hit.idx;
    flowPos = hit.idx;
    renderFlow();
  }
  function flowSearchOpenAlbum(al) {
    if (!al) return;
    const albums = flowAlbums();
    const idx = Math.max(0, albums.findIndex(x => x.key === al.key));
    /* 先清掉可能残留的翻面/侧栏收起计时器，避免刚打开就被旧动画收回 */
    if (flowFlipKey) closeFlowCard(true);
    const panel = $('#flow-album');
    if (panel) {
      clearTimeout(panel._hideTimer);
      panel.classList.remove('open', 'closing');
      panel.classList.add('hidden');
    }
    document.body.classList.remove('card-open');
    flowAlbumIndex = idx;
    flowPos = idx;
    if (currentView !== 'flow') switchView('flow');
    renderFlow();
    requestAnimationFrame(() => toggleFlowFlip(al));
  }
  if (flowSearch) flowSearch.addEventListener('click', () => {
    if (!flowSearchBox) return;
    if (flowSearchBox.classList.contains('hidden')) flowSearchOpen();
    else flowSearchClose();
  });
  if (flowSearchClear) flowSearchClear.addEventListener('click', () => flowSearchClose());
  if (flowSearchInput) {
    let flowSearchTimer = null;
    flowSearchInput.addEventListener('input', () => {
      const q = flowSearchInput.value.trim();
      clearTimeout(flowSearchTimer);
      flowSearchTimer = setTimeout(() => flowSearchPreview(q), 100);
    });
    flowSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const hit = flowFindMatch(flowSearchInput.value);
        if (flowSearchBox) flowSearchBox.classList.toggle('no-match', !hit);
        if (hit) { flowSearchOpenAlbum(hit.album); flowSearchClose(); }
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        flowSearchClose();
      }
    });
  }
  document.addEventListener('pointerdown', (e) => {
    if (!flowToolsZone || !flowToolsZone.classList.contains('searching')) return;
    if (flowToolsZone.contains(e.target)) return;
    flowSearchClose();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const w = $('#list-filter-wrap');
    if (w && !w.classList.contains('hidden')) { hideInlineFilter('#list-filter-wrap', '#list-filter'); listFilter = ''; renderList(); return; }
    const wa = $('#albums-filter-wrap');
    if (wa && !wa.classList.contains('hidden')) { hideInlineFilter('#albums-filter-wrap', '#albums-filter'); albumFilter = ''; renderAlbums(); return; }
  });
})();

/* 隐形快捷整理：只改专辑顺序，不动封面流视觉 */
function openOrganizePop(show) {
  const pop = $('#flow-organize-pop');
  if (!pop) return;
  const on = show === undefined ? pop.classList.contains('hidden') : !!show;
  pop.classList.toggle('hidden', !on);
  if (on) {
    const cbtn = pop.querySelector('[data-organize="color"]');
    if (cbtn) cbtn.classList.toggle('active', flowColorOrderOn());
  }
}
$('#flow-organize').addEventListener('click', (e) => { e.stopPropagation(); openOrganizePop(); });
document.addEventListener('click', (e) => { if (!e.target.closest('#flow-organize-pop') && !e.target.closest('#flow-organize')) openOrganizePop(false); });
$('#flow-organize-pop').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-organize]');
  if (!btn) return;
  const mode = btn.dataset.organize;
  const base = flowAlbumsBase();
  if (mode === 'color') {
    applyFlowColorOrderSetting(true);
    openOrganizePop(false);
    return;
  }
  if (mode === 'custom') {
    settings.flowColorOrder = false;
    delete settings.albumOrder;
    delete settings.flowColorManualOrder;
    saveSettingsNow();
    renderFlow(); renderAlbums();
    openOrganizePop(false);
    return;
  }
  const arr = base.slice();
  if (mode === 'artist') arr.sort((a, b) => String(a.artist || '').localeCompare(String(b.artist || ''), 'zh') || String(a.name).localeCompare(String(b.name), 'zh'));
  else if (mode === 'album') arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh'));
  else if (mode === 'year') arr.sort((a, b) => (Number((b.tracks && b.tracks[0] && b.tracks[0].year) || 0) - Number((a.tracks && a.tracks[0] && a.tracks[0].year) || 0)) || String(a.name).localeCompare(String(b.name), 'zh'));
  settings.flowColorOrder = false;
  settings.albumOrder = arr.map(a => String(a.key));
  delete settings.flowColorManualOrder;
  saveSettingsNow();
  flowAlbumIndex = 0; flowPos = 0;
  renderFlow(); renderAlbums();
  openOrganizePop(false);
});

/* ---------------- Cover Flow 全部专辑：整面总览 + 跨屏拖动排序 ---------------- */
let foOrderDirty = false;
let foReturnKey = '';
let foPress = null;
let foDrag = null;

function renderFlowOverview(centerCurrent) {
  const grid = $('#fo-grid');
  if (!grid) return;
  const albums = flowAlbums();
  const countEl = $('#fo-count');
  if (countEl) countEl.textContent = `${albums.length} 张`;
  const prevScroll = grid.scrollTop;
  grid.innerHTML = '';
  albums.forEach((a, i) => {
    const card = document.createElement('div');
    card.className = 'fo-card';
    card.dataset.key = String(a.key);
    card.dataset.idx = String(i);
    const cover = document.createElement('div');
    cover.className = 'fo-cover';
    const src = a.cover || (a.tracks && a.tracks[0] && a.tracks[0].cover) || '';
    if (src) cover.style.backgroundImage = `url("${src}")`;
    else cover.style.background = 'linear-gradient(145deg,#343b46,#101318)';
    const no = document.createElement('span');
    no.className = 'fo-no';
    no.textContent = String(i + 1);
    cover.appendChild(no);
    const name = document.createElement('div');
    name.className = 'fo-name';
    name.textContent = a.name || '未知专辑';
    const artist = document.createElement('div');
    artist.className = 'fo-artist';
    artist.textContent = a.artist || '';
    card.append(cover, name);
    if (a.artist) card.appendChild(artist);
    card.addEventListener('pointerdown', (e) => beginFoPress(card, e));
    grid.appendChild(card);
  });
  if (centerCurrent) {
    const cur = flowAlbums()[flowAlbumIndex];
    const curCard = cur ? [...grid.children].find(c => c.dataset.key === String(cur.key)) : null;
    if (curCard) {
      requestAnimationFrame(() => {
        const gr = grid.getBoundingClientRect();
        const cr = curCard.getBoundingClientRect();
        const want = grid.scrollTop + (cr.top - gr.top) - (grid.clientHeight - curCard.offsetHeight) / 2;
        grid.scrollTop = Math.max(0, want);
      });
    } else {
      grid.scrollTop = 0;
    }
  } else {
    grid.scrollTop = prevScroll;
  }
}

function beginFoPress(card, e) {
  if (e.button !== 0 || foDrag || foPress) return;
  const sx = e.clientX, sy = e.clientY, pid = e.pointerId;
  const press = { card, key: String(card.dataset.key), sx, sy, pid, active: false, cleanup: null };
  foPress = press;
  function cleanup() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('blur', onBlur);
    if (press.cleanup === cleanup) press.cleanup = null;
  }
  function onMove(ev) {
    if (ev.pointerId !== pid || foPress !== press) return;
    if (!press.active) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      if (!startFoDrag(press, ev)) return;
    } else if (foDrag) {
      moveFoDrag(ev);
    }
    if (ev.cancelable) ev.preventDefault();
  }
  function onUp(ev) {
    if (ev.pointerId !== pid) return;
    const active = press.active;
    cleanup();
    if (foPress === press) foPress = null;
    if (active) {
      if (foDrag) finishFoDrag(false);
    } else {
      openFoCard(card);
    }
  }
  function onCancel(ev) {
    if (ev.pointerId !== pid) return;
    const active = press.active;
    cleanup();
    if (foPress === press) foPress = null;
    if (active && foDrag) finishFoDrag(true);
  }
  function onBlur() {
    const active = press.active;
    cleanup();
    if (foPress === press) foPress = null;
    if (active && foDrag) finishFoDrag(true);
  }
  press.cleanup = cleanup;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('blur', onBlur);
}

function startFoDrag(press, ev) {
  const card = press.card;
  const grid = $('#fo-grid');
  if (!grid || !card.isConnected) return false;
  press.active = true;
  const rect = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.classList.add('fo-ghost');
  ghost.style.width = rect.width + 'px';
  ghost.style.height = rect.height + 'px';
  ghost.style.left = rect.left + 'px';
  ghost.style.top = rect.top + 'px';
  document.body.appendChild(ghost);
  document.body.classList.add('fo-sorting');
  card.classList.add('fo-placeholder');
  foDrag = {
    press, card, grid, ghost,
    key: press.key,
    offX: ev.clientX - rect.left,
    offY: ev.clientY - rect.top,
    pointerX: ev.clientX,
    pointerY: ev.clientY,
    fromIdx: +card.dataset.idx || 0,
    toIdx: +card.dataset.idx || 0,
    total: grid.querySelectorAll('.fo-card').length,
    startKeys: [...grid.querySelectorAll('.fo-card')].map(c => String(c.dataset.key)),
    raf: 0
  };
  moveFoDrag(ev);
  const tick = () => {
    const d = foDrag;
    if (!d) return;
    autoScrollFo(d);
    d.raf = requestAnimationFrame(tick);
  };
  foDrag.raf = requestAnimationFrame(tick);
  return true;
}

function positionFoGhost(x, y) {
  const d = foDrag;
  if (!d || !d.ghost) return;
  d.ghost.style.left = (x - d.offX) + 'px';
  d.ghost.style.top = (y - d.offY) + 'px';
}

function moveFoDrag(ev) {
  const d = foDrag;
  if (!d) return;
  d.pointerX = ev.clientX;
  d.pointerY = ev.clientY;
  positionFoGhost(ev.clientX, ev.clientY);
  reorderFoAt(ev.clientX, ev.clientY);
  updateFoCount();
}

function nearestFoCard(d, x, y) {
  const gr = d.grid.getBoundingClientRect();
  if (x < gr.left || x > gr.right || y < gr.top || y > gr.bottom) return null;
  let best = null, bestDist = Infinity;
  for (const c of d.grid.querySelectorAll('.fo-card')) {
    if (c === d.card) continue;
    const cover = c.querySelector('.fo-cover') || c;
    const r = cover.getBoundingClientRect();
    const dx = Math.max(r.left - x, 0, x - r.right);
    const dy = Math.max(r.top - y, 0, y - r.bottom);
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) { bestDist = dist; best = c; }
    if (dist === 0) return c;
  }
  return best;
}

function foInsertBefore(over, x, y) {
  const cover = over.querySelector('.fo-cover') || over;
  const r = cover.getBoundingClientRect();
  if (y >= r.top && y <= r.bottom) return x < r.left + r.width / 2;
  return y < r.top + r.height / 2;
}

function reorderFoAt(x, y, immediate) {
  const d = foDrag;
  if (!d) return;
  const hit = document.elementFromPoint(x, y);
  let over = hit && hit.closest ? hit.closest('.fo-card') : null;
  if (over && (!d.grid.contains(over) || over === d.card)) return;
  if (!over) over = nearestFoCard(d, x, y);
  if (!over || over === d.card) return;
  const before = foInsertBefore(over, x, y);
  const ref = before ? over : over.nextSibling;
  if (ref === d.card || (ref === d.card.nextSibling && d.card.parentNode === d.grid)) return;
  if (immediate) {
    d.grid.insertBefore(d.card, ref);
  } else {
    flipFoOrder(d.grid, () => d.grid.insertBefore(d.card, ref));
  }
  syncFoIndices(d.grid);
  d.toIdx = +d.card.dataset.idx || 0;
  updateFoCount();
}

function flipFoOrder(grid, mutate) {
  const cards = [...grid.querySelectorAll('.fo-card')];
  const first = new Map();
  cards.forEach(c => first.set(c, c.getBoundingClientRect()));
  mutate();
  cards.forEach(c => {
    const r1 = first.get(c);
    const r2 = c.getBoundingClientRect();
    if (!r1 || !r2) return;
    const dx = r1.left - r2.left, dy = r1.top - r2.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    if (c.animate) {
      try {
        c.animate(
          [{ transform: `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)` }, { transform: 'none' }],
          { duration: 200, easing: 'cubic-bezier(.2,.75,.2,1)' }
        );
      } catch (_) {}
    }
  });
}

function syncFoIndices(grid) {
  if (!grid) grid = $('#fo-grid');
  if (!grid) return;
  [...grid.querySelectorAll('.fo-card')].forEach((c, i) => {
    c.dataset.idx = String(i);
    const no = c.querySelector('.fo-no');
    if (no) no.textContent = String(i + 1);
  });
}

function updateFoCount() {
  const el = $('#fo-count');
  if (!el) return;
  if (foDrag) el.textContent = `第 ${foDrag.toIdx + 1} 位 · 共 ${foDrag.total} 张`;
  else el.textContent = `${$('#fo-grid') ? $('#fo-grid').querySelectorAll('.fo-card').length : 0} 张`;
}

function autoScrollFo(d) {
  const r = d.grid.getBoundingClientRect();
  const edge = 110;
  const topIn = Math.max(0, Math.min(edge, d.pointerY - r.top));
  const botIn = Math.max(0, Math.min(edge, r.bottom - d.pointerY));
  let v = 0;
  if (d.pointerY < r.top + edge && d.grid.scrollTop > 0) {
    const t = 1 - topIn / edge;
    v = -Math.ceil(1.5 + Math.pow(t, 1.2) * 46);
  } else if (d.pointerY > r.bottom - edge && d.grid.scrollTop < d.grid.scrollHeight - d.grid.clientHeight) {
    const t = 1 - botIn / edge;
    v = Math.ceil(1.5 + Math.pow(t, 1.2) * 46);
  }
  if (!v) return;
  const max = d.grid.scrollHeight - d.grid.clientHeight;
  const before = d.grid.scrollTop;
  d.grid.scrollTop = Math.max(0, Math.min(max, before + v));
  if (d.grid.scrollTop !== before) {
    /* 滚动时不做整格 FLIP，只定期把占位换到指针对应的目标位置，保证边缘续滚跟手 */
    const now = performance.now();
    if (!d.lastAutoReorder || now - d.lastAutoReorder > 110) {
      d.lastAutoReorder = now;
      reorderFoAt(d.pointerX, d.pointerY, true);
    }
    positionFoGhost(d.pointerX, d.pointerY);
  }
}

function finishFoDrag(cancel) {
  const d = foDrag;
  if (!d) return;
  if (!cancel) reorderFoAt(d.pointerX, d.pointerY, true);
  foDrag = null;
  cancelAnimationFrame(d.raf);
  document.body.classList.remove('fo-sorting');
  if (d.ghost && d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
  d.card.classList.remove('fo-placeholder');
  const grid = d.grid;
  if (cancel) {
    const map = new Map([...grid.querySelectorAll('.fo-card')].map(c => [String(c.dataset.key), c]));
    d.startKeys.forEach(k => {
      const c = map.get(String(k));
      if (c) grid.appendChild(c);
    });
    syncFoIndices(grid);
  } else {
    syncFoIndices(grid);
    const keys = [...grid.querySelectorAll('.fo-card')].map(c => String(c.dataset.key));
    const changed = keys.length === d.startKeys.length && keys.some((k, i) => k !== d.startKeys[i]);
    if (changed) {
      commitAlbumOrder(keys);
      foOrderDirty = true;
    }
  }
  updateFoCount();
}

function cancelFoDrag() {
  if (foPress && foPress.cleanup) foPress.cleanup();
  foPress = null;
  if (foDrag) finishFoDrag(true);
}

function openFoCard(card) {
  const key = String(card.dataset.key);
  const albums = flowAlbums();
  const idx = albums.findIndex(x => String(x.key) === key);
  if (idx < 0) return;
  const el = $('#flow-overview');
  const wasDirty = foOrderDirty;
  foOrderDirty = false;
  foReturnKey = '';
  const wasOpen = el && !el.classList.contains('hidden');
  if (el) el.classList.add('hidden');
  if (wasDirty) { try { renderAlbums(); } catch (_) {} }
  if (wasOpen) {
    flowAlbumIndex = idx; flowPos = idx;
    renderFlow();
    const alb = flowAlbums()[idx];
    if (alb) openFlowAlbum(alb);
    try { __immResetIdle(); } catch (_) {}
  }
}

function applyFoOrderOnClose() {
  if (!foOrderDirty) return;
  foOrderDirty = false;
  const albums = flowAlbums();
  const key = foReturnKey;
  let idx = key ? albums.findIndex(x => String(x.key) === key) : -1;
  if (idx < 0) idx = Math.max(0, Math.min(flowAlbumIndex, albums.length - 1));
  flowAlbumIndex = idx; flowPos = idx;
  renderFlow();
  renderAlbums();
}

function openFlowOverview(show) {
  const el = $('#flow-overview');
  if (!el) return;
  const on = show === undefined ? el.classList.contains('hidden') : !!show;
  if (on) {
    if (el.classList.contains('hidden') === false) return;
    try { if (__imm.on) __immExit(); } catch (_) {}
    clearTimeout(__imm.idle);
    foOrderDirty = false;
    const cur = flowAlbums()[flowAlbumIndex];
    foReturnKey = cur ? String(cur.key) : '';
    el.classList.remove('hidden');
    renderFlowOverview(true);
  } else {
    if (el.classList.contains('hidden')) return;
    cancelFoDrag();
    el.classList.add('hidden');
    applyFoOrderOnClose();
    foReturnKey = '';
    try { __immResetIdle(); } catch (_) {}
  }
}

$('#flow-sort-open').addEventListener('click', () => openFlowOverview(true));
$('#fo-back').addEventListener('click', () => openFlowOverview(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#flow-overview') && !$('#flow-overview').classList.contains('hidden')) {
    e.stopPropagation();
    openFlowOverview(false);
  }
}, true);


/* ---------------- expanded now playing ---------------- */
let expanded = false, expCurLine = -1, expKey = '';
let expShowTracks = false, expAlbum = null;
/* 没有在播放时，歌词页应该展示封面流当前聚焦的那张专辑（它的第一首可播曲目），
   不能拿专辑序号去胡乱索引曲库里的另一首歌 */
function flowFocusTrack() {
  try {
    const fa = flowAlbums();
    const al = fa[flowAlbumIndex];
    if (al) {
      const entries = fullAlbumEntries(al);
      const hit = entries.find(e => e.local && e.local.source !== 'import');
      if (hit) return hit.local;
      const tr = al.tracks || [];
      if (tr.length) return tr.find(t => t && t.source !== 'import') || tr[0];
    }
  } catch (e) {}
  return library[flowIndex] || library[0] || null;
}
function expandedTrack() { return queue[playIndex] || flowFocusTrack(); }
function toggleExpanded(v) {
  expanded = v === undefined ? !expanded : v;
  document.body.classList.toggle('expanded', expanded);
  $('#btn-expand').classList.toggle('on', expanded);
  if (expanded) { renderExpanded(); startExpWordLoop(); }
  else {
    try { window.MotionCover && window.MotionCover.stop($('#exp-cover')); } catch {}
    /* 退出展开页，环境光切回封面流当前聚焦的专辑 */
    if (currentView === 'flow') {
      const al = flowAlbums()[flowAlbumIndex];
      if (al) syncFlowAmbient(al);
    }
    if (expShowTracks) { expShowTracks = false; document.body.classList.remove('exp-tracks'); const tr = $('#exp-tracks'); if (tr) tr.classList.add('hidden'); }
  }
}
/* 展开页点击大封面：在歌词栏切换为当前专辑的歌单（独立样式，不套用封面流的纸张面板） */
function toggleExpTracks(v) {
  expShowTracks = v === undefined ? !expShowTracks : !!v;
  document.body.classList.toggle('exp-tracks', expShowTracks);
  const box = $('#exp-tracks');
  if (box) box.classList.toggle('hidden', !expShowTracks);
  if (expShowTracks) {
    renderExpTracks(expAlbum);
  } else {
    const t = expandedTrack();
    if (expanded && t) syncExpLyrics(curTime());
  }
}
/* 歌词页双击专辑封面：收起歌词页，回到封面流并直接进入这张专辑的单一沉浸（flow-focus） */
function enterFlowFocusFromLyrics() {
  const t = expandedTrack();
  const curAlbum = findAlbumForTrack(t);
  const albums = flowAlbums();
  let idx = -1;
  if (curAlbum) {
    idx = albums.findIndex(a => String(a.key) === String(curAlbum.key));
    if (idx < 0) {
      idx = albums.findIndex(a => normAlbum(a.name) === normAlbum(curAlbum.name)
        && (!curAlbum.artist || (a.artist || '') === (curAlbum.artist || '')));
    }
  }
  if (idx < 0 && flowAlbumIndex >= 0 && flowAlbumIndex < albums.length) idx = flowAlbumIndex;
  if (idx < 0) return;
  if (expanded) toggleExpanded(false);
  if (expShowTracks) toggleExpTracks(false);
  if (flowFocus) closeFlowFocus();
  flowAlbumIndex = idx;
  flowPos = idx;
  flowZoom = 1;
  flowZoomTarget = 1;
  flowZoomMotion = null;
  flowFlipKey = null;
  document.body.classList.remove('card-open');
  if (currentView !== 'flow') switchView('flow');
  else renderFlow();
  flowAlbumIndex = idx;
  flowPos = idx;
  /* 先切到 flow 屏再进沉浸：否则 immersive 会在 view-flow 还是 display:none 时量舞台，封面适配值会偏 */
  if (typeof __imm !== 'undefined' && typeof __immEnter === 'function' && !__imm.on) __immEnter(false);
  flowAlbumIndex = idx;
  flowPos = idx;
  /* switchView('flow') 会用 rAF 调 flowFocusAutoEnter；那里在播放中会自动聚焦当前播放专辑。
     这里先一步直接确认聚焦，避免同一帧被自动逻辑改回另一个专辑或重复切换。 */
  if (!flowFocus && typeof __imm !== 'undefined' && __imm.on) toggleFlowFocus();
  if (flowFocus) layoutFlowCovers();
}
function findAlbumForTrack(t) {
  if (!t) return null;
  const albums = allAlbums();
  return (window.CatalogStore ? CatalogStore.findByTrack(albums, t) : null)
    || albums.find(a => (a.tracks || []).some(x => x.id === t.id))
    || albums.find(a => normAlbum(a.name) === normAlbum(t.album))
    || null;
}
function renderExpTracks(al) {
  const box = $('#exp-tracks');
  if (!box) return;
  if (!al) al = findAlbumForTrack(expandedTrack());
  if (!al) {
    box.innerHTML = '<div class="et-empty">这张专辑暂时没有曲目</div>';
    return;
  }
  expAlbum = al;
  const cur = queue[playIndex];
  const entries = fullAlbumEntries(al);
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'et-head';
  const hn = document.createElement('span'); hn.className = 'et-album'; hn.textContent = al.name || '未知专辑';
  const hc = document.createElement('span'); hc.className = 'et-count'; hc.textContent = `${entries.length} 首 · ${al.artist || '未知艺术家'}`;
  head.append(hn, hc);
  const fullInfo = fullAlbumButtonInfo(al);
  if (fullInfo.show) {
    const fb = document.createElement('button');
    fb.type = 'button';
    fb.className = 'et-full';
    fb.textContent = fullInfo.text;
    fb.disabled = !!fullInfo.disabled;
    fb.classList.toggle('is-error', !!fullInfo.err);
    fb.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFullAlbumMode(al);
    });
    head.appendChild(fb);
  }
  box.appendChild(head);
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'et-empty';
    empty.textContent = albumIsMetaOnly(al) && !fullAlbumModeOn(al) ? '还没有下载这张专辑的曲目' : '这张专辑暂时没有曲目';
    box.appendChild(empty);
  } else {
    entries.forEach((en, i) => {
      const local = en.local;
      const missing = !local;
      const row = document.createElement('div');
      row.className = 'et-row' + (cur && local && cur.id === local.id ? ' cur' : '') + (missing ? ' missing' : '');
      const no = document.createElement('span'); no.className = 'et-no'; no.textContent = String(i + 1).padStart(2, '0');
      const name = document.createElement('span'); name.className = 'et-name'; name.textContent = en.title || '未知曲目';
      const dur = document.createElement('span'); dur.className = 'et-dur';
      if (missing) {
        if (en.dlKey) row.dataset.dlKey = en.dlKey;
        dur.textContent = fullDlLabelForEntry(en);
        const st = en.dlKey ? fullDlState.get(en.dlKey) : null;
        if (st) { row.classList.add('dl-active'); if (st.status === 'error') row.classList.add('dl-error'); }
      } else {
        dur.textContent = fmt(en.duration || 0);
      }
      row.append(no, name, dur);
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        if (missing) { downloadFullAlbumEntry(al, en); return; }
        if (local.source === 'import') return;
        playAlbumEntry(al, entries, en, { surface: 'exp' });
        renderExpTracks(al);
      });
      box.appendChild(row);
    });
  }
  const curEl = box.querySelector('.et-row.cur');
  if (curEl) requestAnimationFrame(() => {
    const target = curEl.offsetTop - box.clientHeight * 0.35;
    box.scrollTop = Math.max(0, target);
  });
}
/* 播放专辑里的某一首（展开页歌单用） */
function playAlbumTrack(al, idx) {
  if (!al) return;
  const tracks = al.tracks || [];
  const entries = fullAlbumEntries(al);
  const playable = entries.filter(e => e.local && e.local.source !== 'import').map(e => e.local);
  let local = null;
  if (Number.isInteger(idx) && idx >= 0) {
    const en = entries[idx];
    if (en && en.local && en.local.source !== 'import') local = en.local;
    else if (tracks[idx] && tracks[idx].source !== 'import') local = tracks[idx];
  }
  if (!local) local = playable[0] || tracks.find(t => t && t.source !== 'import') || null;
  if (!local) return;
  queue = playable.length ? playable : tracks;
  playIndex = Math.max(0, queue.findIndex(t => t.id === local.id));
  const fa = flowAlbums();
  const fi = fa.findIndex(x => String(x.key) === String(al.key));
  if (fi >= 0) {
    flowAlbumIndex = fi;
    flowPlayingAlbum = fa[fi];
    const ei = entries.findIndex(e => e.local && e.local.id === local.id);
    if (ei >= 0) flowTrackSel = ei;
  }
  startTrack(local);
}
/* 点击展开页两侧的折叠专辑：切到那张专辑并从头播放 */
function playAlbumFromExpanded(al) {
  if (!al) return;
  if (expShowTracks) toggleExpTracks(false);
  const entries = fullAlbumEntries(al);
  const hit = entries.find(e => e.local && e.local.source !== 'import');
  if (!hit) return;
  playAlbumEntry(al, entries, hit, { surface: 'exp' });
}
function renderExpanded() {
  const t = expandedTrack();
  if (!t) return;
  try { setRematchStatus('', !!t._rematchBusy); } catch {}
  const cov = t.cover || t.artwork;
  const curAlbum = findAlbumForTrack(t);
  /* 展开页环境光直接跟随当前展示/播放的这首歌（及其所属专辑） */
  const ambCover = cov
    || (curAlbum && (curAlbum.cover || (curAlbum.tracks && curAlbum.tracks[0] && curAlbum.tracks[0].cover)))
    || null;
  setAmbient(ambCover, true);
  const cd = $('#exp-cover').querySelector('.exp-cd');
  if (cd) cd.style.display = cov ? 'none' : 'block';
  const cover = $('#exp-cover');
  const expPal = curAlbum ? flowPaletteOf(curAlbum) : null;
  const photo = $('#exp-photo');
  if (photo) photo.style.setProperty('--exp-glow', (expPal && expPal.accent) || '#ffd2ad');
  cover.style.backgroundImage = cov ? `url("${cov}")` : 'none';
  cover.style.background = cov ? `center/cover url("${cov}")` : coverBg(t);
  try {
    let mv = motionForTrack(t);
    if (!mv && curAlbum && curAlbum.motion) mv = curAlbum.motion;
    if (mv && window.MotionCover) window.MotionCover.play(cover, mv);
    else {
      if (window.MotionCover) window.MotionCover.detach(cover);
      if (curAlbum) ensureAlbumMotion(curAlbum).then((m) => {
        const now = expandedTrack();
        if (m && expanded && now && now.id === t.id) renderExpanded();
      });
    }
  } catch {}
  cover.removeAttribute('title');
  $('#exp-title').textContent = t.title;
  const expArtist = $('#exp-artist');
  expArtist.textContent = t.artist + (t.album ? ' — ' + t.album : '');
  const expArtistJump = !!t.artist && artistExists(t.artist);
  expArtist.classList.toggle('artist-link', expArtistJump);
  expArtist.dataset.artist = expArtistJump ? t.artist : '';
  expArtist.onclick = expArtistJump
    ? (e) => { e.stopPropagation(); openArtist(t.artist); }
    : null;

  // side folded albums = neighbour albums of the current album (click one to jump & play it)
  const albums = allAlbums();
  expAlbum = curAlbum;
  if (expShowTracks) {
    const tb = $('#exp-tracks');
    if (tb) tb.classList.remove('hidden');
    renderExpTracks(expAlbum);
  }
  const ai = curAlbum ? albums.findIndex(a => String(a.key) === String(curAlbum.key)) : -1;
  const neighbours = [];
  if (ai >= 0) {
    for (let d = 1; d <= 3; d++) {
      const before = albums[ai - d], after = albums[ai + d];
      if (before && before.tracks && before.tracks.length) neighbours.push({ al: before, side: 'left', order: d });
      if (after && after.tracks && after.tracks.length) neighbours.push({ al: after, side: 'right', order: d });
    }
  } else {
    // 找不到所属专辑时退回旧的曲目邻居
    const idx = library.findIndex(x => x.id === t.id);
    if (idx >= 0) {
      for (let d = 1; d <= 3; d++) {
        const before = library[idx - d], after = library[idx + d];
        if (before) neighbours.push({ t: before, side: 'left', order: d });
        if (after) neighbours.push({ t: after, side: 'right', order: d });
      }
    }
  }
  for (const id of ['#exp-left-stack', '#exp-right-stack']) $(id).innerHTML = '';
  for (const n of neighbours) {
    const el = document.createElement('div');
    el.className = 'side-cover';
    const c = n.al ? (n.al.cover || (n.al.tracks && n.al.tracks[0] && n.al.tracks[0].cover) || (n.al.tracks && n.al.tracks[0] && n.al.tracks[0].artwork)) : (n.t.cover || n.t.artwork);
    el.style.backgroundImage = c ? `url("${c}")` : 'none';
    if (!c) el.style.background = n.al ? (n.al.tracks && n.al.tracks[0] ? coverBg(n.al.tracks[0]) : 'linear-gradient(145deg,#3a3f47,#14161c)') : coverBg(n.t);
    el.style.top = 'calc(50% - 58px)';
    const off = (n.order - 1) * 64;
    if (n.side === 'left') {
      el.style.right = `${off}px`;
      el.style.transform = `rotateY(52deg) scale(${1 - (n.order - 1) * 0.05})`;
    } else {
      el.style.left = `${off}px`;
      el.style.transform = `rotateY(-52deg) scale(${1 - (n.order - 1) * 0.05})`;
    }
    el.style.zIndex = String(20 - n.order);

    el.style.opacity = String(Math.max(0.26, 0.86 - n.order * 0.16));
    if (n.al) {
          el.addEventListener('click', (e) => {
        e.stopPropagation();
        playAlbumFromExpanded(n.al);
      });
    } else if (n.t) {
          el.addEventListener('click', (e) => {
        e.stopPropagation();
        const li = library.findIndex(x => x.id === n.t.id);
        if (li >= 0) playFromLibrary(li);
      });
    }
    $(n.side === 'left' ? '#exp-left-stack' : '#exp-right-stack').appendChild(el);
  }

  renderExpLyrics(t);
  ensureLyrics(t);
  applyExpContrast(t);
}
function renderExpLyrics(t, statusText) {
  const box = $('#exp-lyrics');
  const mode = settings.lyricMode === 'spicy' ? 'spicy' : 'apple';
  box.dataset.mode = mode;
  const key = t.title + '|' + t.artist + '|' + mode;
  if (key === expKey) return;
  expKey = key;
  expCurLine = -1;
  expCurLineEl = null;
  const lines = parseLrc(t.lrc || '');
  box.innerHTML = '';
  expLines = lines;
  if (!lines.length) {
    box.innerHTML = '<div class="nolyric">' +
      (statusText || (t._lyricsFetching ? '正在匹配歌词…' : '暂无歌词 · 可点下方重新匹配')) +
      '</div>';
    return;
  }
  lines.forEach((l, li) => {
    const d = document.createElement('div');
    d.className = 'lline';
    if (l.t >= 0) d.dataset.time = String(l.t);
    const chars = [];
    for (const ch of Array.from(l.text)) {
      const s = document.createElement('span');
      s.className = 'lch';
      const base = document.createElement('span');
      base.className = 'lch-base';
      base.textContent = ch;
      const hi = document.createElement('span');
      hi.className = 'lch-hi';
      hi.textContent = ch;
      s.append(base, hi);
      d.appendChild(s);
      chars.push(s);
    }
    d._chars = chars;
    /* 每个字都有连续的起止时间：有逐词时间就用逐词时间，否则在本句时长内均分。
       逐帧按每字自己的进度推进扫光，不再整字跳变。 */
    const n = chars.length;
    const lineEnd = fflLineEnd(l, li, lines);
    const timing = l.t >= 0 ? fflLineCharTimes(l, li, lines) : null;
    const starts = timing && timing.starts && timing.starts.length === n ? timing.starts : null;
    const total = Math.max(0.28, lineEnd - l.t);
    for (let k = 0; k < n; k++) {
      const s = chars[k];
      if (l.t < 0) { s._t0 = -1; s._t1 = -1; }
      else if (starts) {
        const t0 = Math.max(l.t, starts[k]);
        const t1 = k + 1 < n
          ? Math.max(t0 + 0.04, Math.max(l.t, starts[k + 1]))
          : Math.max(t0 + 0.08, timing.end || lineEnd);
        s._t0 = t0; s._t1 = t1;
      } else {
        s._t0 = l.t + total * (k / Math.max(1, n));
        s._t1 = l.t + total * ((k + 1) / Math.max(1, n));
      }
      s._st = 0; s._cp = 0;
    }
    box.appendChild(d);
  });
}
let expLines = [];
let expCurLineEl = null;
let expWordRaf = 0;
function expResetLineChars(line) {
  if (!line || !line._chars) return;
  line._chars.forEach((c) => {
    c.classList.remove('sing', 'sung');
    c.style.removeProperty('--c0');
    c.style.removeProperty('--c1');
    c._st = 0; c._cp = 0;
  });
}
function paintExpWords(time) {
  if (!expanded || !expLines.length) return;
  const offset = Number(settings.lyricOffset) || 0;
  time = Math.max(0, time + offset);
  const i = lineAt(expLines, time);
  const box = $('#exp-lyrics');
  if (!box) return;
  if (i < 0) {
    if (expCurLineEl) { expResetLineChars(expCurLineEl); expCurLineEl.classList.remove('cur'); }
    expCurLineEl = null; expCurLine = -1;
    return;
  }
  const line = box.children[i];
  if (!line) return;
  if (expCurLine !== i || expCurLineEl !== line) {
    if (expCurLineEl) {
      expCurLineEl.classList.remove('cur');
      expResetLineChars(expCurLineEl);
    }
    expCurLine = i; expCurLineEl = line;
    line.classList.add('cur');
    /* 只滚当前行，使用最近邻定位，避免每帧改 scrollTop 造成整页抖动 */
    const target = line.offsetTop - box.clientHeight * 0.42 + line.clientHeight / 2;
    box.scrollTop = Math.max(0, target);
  }
  const chars = line._chars || [];
  for (let k = 0; k < chars.length; k++) {
    const c = chars[k];
    if (!(c._t0 >= 0)) {
      if (c._st) { c.classList.remove('sing', 'sung'); c._st = 0; }
      continue;
    }
    let st = 0, cp = 0;
    if (time >= c._t1) st = 2;
    else if (time >= c._t0) {
      st = 1;
      cp = (time - c._t0) / Math.max(0.04, c._t1 - c._t0);
      if (cp < 0) cp = 0; else if (cp > 1) cp = 1;
    }
    if (c._st !== st) {
      c.classList.toggle('sing', st === 1);
      c.classList.toggle('sung', st === 2);
      c._st = st;
      if (st === 0) {
        c.style.removeProperty('--c0');
        c.style.removeProperty('--c1');
        c._cp = 0;
      } else if (st === 1) {
        c._cp = -1;
      }
    }
    if (st === 1 && (Math.abs(cp - c._cp) >= 0.004 || cp >= 0.999 || c._cp < 0)) {
      c.style.setProperty('--c0', (Math.max(0, cp - 0.10) * 100).toFixed(1) + '%');
      c.style.setProperty('--c1', (Math.min(1, cp + 0.02) * 100).toFixed(1) + '%');
      c._cp = cp;
    }
  }
}
function startExpWordLoop() {
  if (expWordRaf) return;
  let lastT = -1;
  const tick = () => {
    if (!expanded) { expWordRaf = 0; return; }
    if (!audio.paused) {
      const t = curTime();
      if (t !== lastT) { lastT = t; paintExpWords(t); }
    }
    expWordRaf = requestAnimationFrame(tick);
  };
  paintExpWords(curTime());
  expWordRaf = requestAnimationFrame(tick);
}

function syncExpLyrics(time) {
  if (!expanded || !expLines.length) return;
  paintExpWords(time);
}
$('#btn-expand').addEventListener('click', () => toggleExpanded());
/* 点播放栏的曲名或空白处 → 进入歌词页（展开播放界面）；按钮/进度条/音量槽等保持各自功能 */
(function bindPlayerLyricsEntry() {
  const bar = $('#player');
  if (!bar) return;
  /* 点播放栏的曲名或空白处：未展开时进歌词页，已在歌词页时再点一次退出 */
  const toggleExp = () => {
    if (expanded) { toggleExpanded(false); return; }
    if (!expandedTrack()) return;
    toggleExpanded(true);
  };
  bar.addEventListener('click', (e) => {
    /* 用 composedPath 判断，避免按钮点击后 innerHTML 换图标导致 e.target 脱离 DOM、closest 失效误进歌词页 */
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const ignore = 'button, a, input, select, textarea, #seek, .bar-grip, .p-meter, .p-buttons, .p-progress, .p-right, .p-center, #p-wheel-slot, #p-queue';
    if (path.some(el => el && el.matches && el.matches(ignore))) return;
    toggleExp();
  });
})();
$('#exp-side-toggle').addEventListener('change', (e) => {
  document.body.classList.toggle('side-off', !e.target.checked);
  settings.expSide = e.target.checked;
  window.api.setSettings(settings);
});
function setBlend(on) {
  settings.ambientBlend = on;
  applyAmbientMode();
  $('#exp-blend-toggle').checked = on;
  $('#blend-toggle').checked = on;
  window.api.setSettings(settings);
}
$('#exp-blend-toggle').addEventListener('change', (e) => setBlend(e.target.checked));
$('#blend-toggle').addEventListener('change', (e) => setBlend(e.target.checked));
$('#alpha-toggle').addEventListener('change', (e) => {
  settings.alphaBar = e.target.checked;
  window.api.setSettings(settings);
  applyExpLayout();
});
$('#wall-cover-size').addEventListener('input', (e) => {
  settings.wallCoverSize = Math.max(72, Math.min(260, +e.target.value));
  $('#wall-cover-size-val').textContent = String(settings.wallCoverSize);
  applyWallColumns();
});
$('#wall-cover-size').addEventListener('change', () => { saveSettingsNow(); applyWallColumns(); });
$('#wall-brick-toggle').addEventListener('change', (e) => {
  settings.wallBrick = e.target.checked;
  saveSettingsNow(); applyWallColumns();
});
$('#flow-speed').addEventListener('input', (e) => {
  settings.flowSpeed = +e.target.value;
  applyFlowSpeed();
});
$('#flow-speed').addEventListener('change', () => saveSettingsNow());
const flowEdgeToggle = $('#flow-edge-toggle');
if (flowEdgeToggle) flowEdgeToggle.addEventListener('change', (e) => {
  settings.flowEdge = e.target.checked;
  saveSettingsNow(); applyFlowEdge();
});
const flowEdgeWidthEl = $('#flow-edge-width');
if (flowEdgeWidthEl) {
  flowEdgeWidthEl.addEventListener('input', (e) => {
    const v = Math.max(8, Math.min(64, Math.round(+e.target.value || 32)));
    settings.flowEdgeWidth = v;
    applyFlowEdge();
    persistSettingsSoon();
  });
  flowEdgeWidthEl.addEventListener('change', () => {
    settings.flowEdgeWidth = flowEdgeWidth();
    saveSettingsNow(); applyFlowEdge();
  });
}
$('#lyric-mode-row').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lyricmode]');
  if (!b) return;
  settings.lyricMode = b.dataset.lyricmode === 'spicy' ? 'spicy' : 'apple';
  saveSettingsNow(); applyLyricMode();
  toast(settings.lyricMode === 'spicy' ? 'Spicy 逐字歌词' : 'Apple 逐字歌词');
});
$('#focus-lyric-style-row').addEventListener('click', (e) => {
  const b = e.target.closest('[data-focuslyric]');
  if (!b) return;
  settings.flowFocusLyricStyle = b.dataset.focuslyric === 'depth' ? 'depth' : 'liquid';
  saveSettingsNow(); applyFlowFocusLyricStyle();
});
$('#lyric-color-row').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lyriccolor]');
  if (!b) return;
  settings.lyricColor = b.dataset.lyriccolor || 'follow';
  saveSettingsNow(); applyLyricColor();
});
$('#lyric-color-picker').addEventListener('input', (e) => {
  settings.lyricColor = e.target.value;
  applyLyricColor();
  persistSettingsSoon();
});
$('#lyric-color-picker').addEventListener('change', () => saveSettingsNow());
$('#lyric-offset').addEventListener('input', (e) => {
  settings.lyricOffset = Math.max(-2, Math.min(2, Number(e.target.value) || 0));
  applyLyricOffset();
  if (expanded) paintExpWords(curTime());
});
$('#lyric-offset').addEventListener('change', () => saveSettingsNow());
$('#btn-bg-pick').addEventListener('click', async () => {
  const p = await window.api.pickImage();
  if (!p) return;
  settings.customBg = p;
  saveSettingsNow(); applyCustomBackground();
  toast('已切换自定义背景');
});
$('#btn-bg-clear').addEventListener('click', () => {
  delete settings.customBg;
  saveSettingsNow(); applyCustomBackground();
  toast('已恢复专辑背景');
});
$('#bg-blur').addEventListener('input', (e) => {
  settings.customBgBlur = +e.target.value;
  applyCustomBackground();
});
$('#bg-blur').addEventListener('change', () => saveSettingsNow());
$('#btn-video-import').addEventListener('click', importVideos);
$('#cover-size').addEventListener('input', (e) => {
  settings.coverSize = +e.target.value;
  $('#cover-size-val').textContent = e.target.value;
  applyExpLayout();
});
$('#cover-size').addEventListener('change', () => window.api.setSettings(settings));
$('#flow-size').addEventListener('input', (e) => {
  settings.flowScale = +e.target.value;
  document.documentElement.style.setProperty('--flow-scale', String(settings.flowScale));
  $('#flow-size-val').textContent = settings.flowScale.toFixed(2) + '×';
  persistSettingsSoon();
});
$('#flow-size').addEventListener('change', () => window.api.setSettings(settings));
$('#flow-open-size').addEventListener('input', (e) => {
  settings.flowOpenScale = +e.target.value;
  $('#flow-open-size-val').textContent = settings.flowOpenScale.toFixed(2) + '×';
  if (flowFlipKey) {
    animateFlowZoom(flowOpenScale(), 260);
  }
  persistSettingsSoon();
});
$('#flow-open-size').addEventListener('change', () => window.api.setSettings(settings));
$('#flow-x').addEventListener('input', (e) => {
  settings.flowX = +e.target.value;
  document.documentElement.style.setProperty('--flow-x', settings.flowX + 'px');
  $('#flow-x-val').textContent = 'X ' + settings.flowX;
});
$('#flow-x').addEventListener('change', () => window.api.setSettings(settings));
$('#flow-y').addEventListener('input', (e) => {
  settings.flowY = +e.target.value;
  document.documentElement.style.setProperty('--flow-y', settings.flowY + 'px');
  $('#flow-y-val').textContent = 'Y ' + settings.flowY;
});
$('#flow-y').addEventListener('change', () => window.api.setSettings(settings));
$('#flow-color-order-toggle').addEventListener('change', (e) => {
  applyFlowColorOrderSetting(e.target.checked);
  if (typeof vnSyncSettings === 'function') { try { vnSyncSettings(); } catch (_) {} }
});
$('#lys-x').addEventListener('input', (e) => { settings.lysX = +e.target.value; applyExpLayout(); });
$('#lys-x').addEventListener('change', () => window.api.setSettings(settings));
$('#lys-y').addEventListener('input', (e) => { settings.lysY = +e.target.value; applyExpLayout(); });
$('#lys-y').addEventListener('change', () => window.api.setSettings(settings));
function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
}
function expOverlayAlpha() {
  const v = +($('#exp-alpha').value || 0) / 100;
  const a = (settings.ambientBlend === false ? 0.88 : 0.52) * (1 - v);
  const tint = settings.expTint;
  if (tint && tint !== 'follow') {
    const [r, g, b] = hexToRgb(tint);
    return `rgba(${r},${g},${b},${Math.min(0.90, 0.55 + a * 0.5)})`;
  }
  const t = document.documentElement.dataset.theme;
  const light = t === 'light' || t === 'metal';
  if (light) return `rgba(250,251,253,${(1 - v) * 0.30 + 0.10})`;
  return `rgba(8,8,13,${(1 - v) * 0.34})`;
}
$('#exp-alpha').addEventListener('input', (e) => {
  const a = +e.target.value / 100;
  document.documentElement.style.setProperty('--exp-alpha', String(a));
  $('#expanded').style.background = expOverlayAlpha();
  settings.expAlpha = +e.target.value;
});
$('#exp-alpha').addEventListener('change', () => window.api.setSettings(settings));
$('#nav-color-row').addEventListener('click', (e) => {
  const b = e.target.closest('.swatch[data-nav]'); if (!b) return;
  settings.navColor = b.dataset.nav;
  applyBarColor();
  window.api.setSettings(settings);
});
$('#nav-picker').addEventListener('input', (e) => {
  settings.navColor = e.target.value;
  applyBarColor();
  window.api.setSettings(settings);
});
$('#nav-picker').addEventListener('change', () => window.api.setSettings(settings));
$('#player-color-row').addEventListener('click', (e) => {
  const b = e.target.closest('.swatch[data-player]'); if (!b) return;
  settings.playerColor = b.dataset.player;
  applyBarColor();
  window.api.setSettings(settings);
});
$('#player-picker').addEventListener('input', (e) => {
  settings.playerColor = e.target.value;
  applyBarColor();
  window.api.setSettings(settings);
});
$('#player-picker').addEventListener('change', () => window.api.setSettings(settings));
$('#panel-style-row').addEventListener('click', (e) => {
  const b = e.target.closest('.theme-chip'); if (!b) return;
  settings.albumPanel = b.dataset.panel;
  applyVisualFlags();
  window.api.setSettings(settings);
});
$('#metal-brush-toggle').addEventListener('change', (e) => {
  settings.metalBrush = e.target.checked;
  applyVisualFlags();
  window.api.setSettings(settings);
});
$('#bar-brush-toggle').addEventListener('change', (e) => {
  settings.barBrush = e.target.checked;
  applyVisualFlags();
  window.api.setSettings(settings);
});
$('#wheel-dock-toggle').addEventListener('change', (e) => {
  settings.wheelDock = e.target.checked;
  applyWheelDock();
  window.api.setSettings(settings);
});
$('#nano-seek-toggle').addEventListener('change', (e) => {
  settings.nanoSeek = e.target.checked;
  applyVisualFlags();
  window.api.setSettings(settings);
});
$('#exp-tint-row').addEventListener('click', (e) => {
  const b = e.target.closest('.swatch'); if (!b) return;
  settings.expTint = b.dataset.tint;
  updateExpTintDark();
  $('#exp-tint-row').querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s === b));
  $('#expanded').style.background = expOverlayAlpha();
  window.api.setSettings(settings);
});
$('#spec-row').addEventListener('click', (e) => {
  const b = e.target.closest('.swatch'); if (!b) return;
  settings.specColor = b.dataset.spec;
  $('#spec-row').querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s === b));
  applyVisualFlags();
  window.api.setSettings(settings);
});
$('#exp-close').addEventListener('click', () => toggleExpanded(false));
$('#exp-rematch-lyrics').addEventListener('click', (e) => {
  e.stopPropagation();
  const t = expandedTrack();
  if (t && typeof rematchLyrics === 'function') rematchLyrics(t);
});
/* 单专辑聚焦的单行液态歌词：横向滑动浏览句子，停手 1.5s 回到正在播放的歌词位置 */
(function initFlowFocusLyricSwipe() {
  const front = $('#ffl-front');
  if (!front) return;
  const isLiquid = () => flowFocus && flowFocusLyricStyle() === 'liquid';
  const finish = (e) => {
    const sw = FFL.swipe;
    if (!sw || (e && e.pointerId !== sw.id)) return;
    FFL.swipe = null;
    front.classList.remove('ffl-swiping');
    const wasMoved = sw.moved;
    if (wasMoved) {
      FFL.suppressClick = true;
      clearTimeout(FFL.suppressClickTimer);
      FFL.suppressClickTimer = setTimeout(() => { FFL.suppressClick = false; }, 140);
      fflReleaseRowPull();
    } else {
      const frontEl = fflEls().front;
      if (frontEl) frontEl.style.transform = '';
    }
    if (isLiquid()) {
      fflUpdateBrowsingState();
      if (FFL.viewIdx !== FFL.curIdx) fflScheduleBrowseRestore();
      else fflCancelBrowseTimer();
    }
  };
  front.addEventListener('pointerdown', (e) => {
    if (!isLiquid()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!FFL.lines || FFL.lines.length < 2) return;
    if (!e.target.closest('.ffl-row, .ffl-sub')) return;
    FFL.suppressClick = false;
    clearTimeout(FFL.suppressClickTimer);
    fflCancelBrowseTimer();
    FFL.swipe = { id: e.pointerId, startX: e.clientX, startY: e.clientY, anchorX: e.clientX, axis: null, moved: false };
  });
  window.addEventListener('pointermove', (e) => {
    const sw = FFL.swipe;
    if (!sw || e.pointerId !== sw.id) return;
    if (!isLiquid()) { finish(e); return; }
    const dx = e.clientX - sw.startX, dy = e.clientY - sw.startY;
    if (!sw.axis) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) { sw.axis = 'v'; return; }
      sw.axis = 'h'; sw.moved = true;
      sw.anchorX = e.clientX;
      front.classList.add('ffl-swiping');
      front.style.transition = 'none';
      fflCancelBrowseTimer();
    }
    if (sw.axis !== 'h') return;
    e.preventDefault();
    const x = e.clientX;
    let guard = 0;
    while (guard++ < 8) {
      const rem = x - sw.anchorX;
      if (rem <= -FFL_SWIPE_STEP && FFL.viewIdx < FFL.lines.length - 1) {
        sw.anchorX -= FFL_SWIPE_STEP;
        fflStepBrowse(1);
        continue;
      }
      if (rem >= FFL_SWIPE_STEP && FFL.viewIdx > 0) {
        sw.anchorX += FFL_SWIPE_STEP;
        fflStepBrowse(-1);
        continue;
      }
      break;
    }
    let rem = x - sw.anchorX;
    const last = FFL.lines.length - 1;
    if ((rem < 0 && FFL.viewIdx >= last) || (rem > 0 && FFL.viewIdx <= 0)) rem *= 0.24;
    fflSetRowPull(Math.max(-120, Math.min(120, rem)));
  }, { passive: false });
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  window.addEventListener('blur', () => { if (FFL.swipe) finish(null); });

  /* 触控板横向双指滑动也能翻句；纵向滚轮保持原逻辑 */
  let wheelAccum = 0, wheelLast = 0;
  front.addEventListener('wheel', (e) => {
    if (!isLiquid()) return;
    if (!FFL.lines || FFL.lines.length < 2) return;
    if (!e.target.closest('.ffl-row, .ffl-sub')) return;
    if (Math.abs(e.deltaX) < Math.max(1.2, Math.abs(e.deltaY) * 0.8)) return;
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    if (now - wheelLast > 180) wheelAccum = 0;
    wheelLast = now;
    wheelAccum += e.deltaX;
    let guard = 0;
    while (Math.abs(wheelAccum) >= 26 && guard++ < 4) {
      const dir = wheelAccum > 0 ? 1 : -1;
      wheelAccum -= dir * 26;
      fflStepBrowse(dir);
    }
    if (FFL.viewIdx !== FFL.curIdx) fflScheduleBrowseRestore();
    else fflCancelBrowseTimer();
  }, { passive: false });
})();
/* 单专辑聚焦的单行液态歌词：点任意字跳到该字起始时间，点两侧上/下一句或和声跳转对应句，不触发展开下拉歌词页 */
$('#ffl-front').addEventListener('click', (e) => {
  if (FFL.suppressClick) { FFL.suppressClick = false; e.stopPropagation(); e.preventDefault(); return; }
  if (!flowFocus || flowFocusLyricStyle() !== 'liquid') return;
  const now = e.target.closest('.ffl-now');
  const sub = e.target.closest('.ffl-sub');
  const side = e.target.closest('.ffl-prev, .ffl-next');
  if (!now && !sub && !side) return;
  const rawTime = (el) => (el && el.dataset.time !== '' && el.dataset.time != null) ? Number(el.dataset.time) : NaN;
  let t = NaN;
  const ch = e.target.closest('.ffl-ch');
  if (ch && Number.isFinite(ch._t0)) t = ch._t0;
  else if (side) {
    const lt = rawTime(side);
    if (Number.isFinite(lt) && lt >= 0) t = lt;
  } else {
    const box = now || sub;
    const lt = rawTime(box);
    if (Number.isFinite(lt) && lt >= 0) t = lt;
    else if (now && FFL.lines[FFL.curIdx] && Number.isFinite(FFL.lines[FFL.curIdx].t)) t = FFL.lines[FFL.curIdx].t;
  }
  if (!Number.isFinite(t) || t < 0) return;
  e.stopPropagation();
  fflCancelBrowseTimer();
  /* 点击歌词后交还播放进度：下一帧会滑到跳转后的那句并继续扫光 */
  FFL.viewIdx = FFL.curIdx;
  fflUpdateBrowsingState();
  seekTo(Math.max(0, t - (Number(settings.lyricOffset) || 0)));
});
$('#exp-lyrics').addEventListener('click', (e) => {
  const line = e.target.closest('.lline');
  if (!line || !line.dataset.time) return;
  const t = Number(line.dataset.time);
  if (Number.isFinite(t) && t >= 0) seekTo(t);
});
$('#expanded').addEventListener('click', (e) => {
  // 点歌词页的空白处（整页留白、封面周围、歌词区空白）都收起；歌词行跳转、封面拖动、两侧专辑、按钮等保留各自功能
  if (e.target.closest('button, a, input, select, textarea, label, #exp-close, #exp-tools, #exp-cover, #exp-title, #exp-artist, .side-cover, .lline, .nolyric, #exp-tracks')) return;
  toggleExpanded(false);
});
document.addEventListener('keydown', async (e) => {
  if (e.key !== 'Escape') return;
  const handled = await window.api.winEsc();   // fullscreen / maximized -> windowed first
  if (!handled && expanded) toggleExpanded(false);
});

/* cover parallax: hover tilt + drag-to-move with spring-back (iOS Apple Music feel) */
(function coverParallax() {
  const cover = $('#exp-cover');
  let down = false, moved = false, dx0 = 0, dy0 = 0, sx = 0, sy = 0, tx = 0, ty = 0, ry = 0, rx = 0;
  let clickTimer = 0;
  const apply = (spring) => {
    cover.style.transition = spring ? 'transform .5s cubic-bezier(.2,.9,.25,1.15)' : 'none';
    cover.style.transform = `translate3d(${tx}px, ${ty}px, 0) perspective(900px) rotateY(${ry}deg) rotateX(${rx}deg) scale(${down ? 1.04 : 1.02})`;
  };
  cover.addEventListener('pointermove', (e) => {
    const r = cover.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    if (down) {
      if (Math.abs(e.clientX - dx0) + Math.abs(e.clientY - dy0) > 6) moved = true;
      tx = (e.clientX - sx) * 0.9;
      ty = (e.clientY - sy) * 0.9;
      ry = Math.max(-24, Math.min(24, tx * 0.12));
      rx = Math.max(-14, Math.min(14, -ty * 0.1));
    } else {
      tx = px * 12; ty = py * 10;
      ry = px * 16; rx = py * -12;
    }
    apply(false);
  });
  cover.addEventListener('pointerleave', () => {
    if (down) return;
    tx = ty = ry = rx = 0; apply(true);
  });
  cover.addEventListener('pointerdown', (e) => {
    clearTimeout(clickTimer);
    clickTimer = 0;
    down = true; moved = false;
    dx0 = e.clientX; dy0 = e.clientY;
    sx = e.clientX - tx / 0.9; sy = e.clientY - ty / 0.9;
    cover.setPointerCapture(e.pointerId);
    cover.style.cursor = 'grabbing';
  });
  const release = (e) => {
    if (!down) return;
    down = false; tx = ty = ry = rx = 0;
    cover.style.cursor = 'pointer';
    apply(true);
    /* 没有拖动位移 = 单击：延迟一点再在歌词栏收起/展开当前专辑歌单，
       这样快速双击时第一下不会被当成单击先抖一下歌单（dblclick 会取消它） */
    if (!moved && e && e.type === 'pointerup') {
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        clickTimer = 0;
        if (expanded) toggleExpTracks();
      }, 280);
    }
  };
  cover.addEventListener('pointerup', release);
  cover.addEventListener('pointercancel', release);
  /* 双击歌词页的专辑封面：进入单一沉浸（flow-focus），不再触发单击的歌单切换 */
  cover.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(clickTimer);
    clickTimer = 0;
    enterFlowFocusFromLyrics();
  });
  cover.style.cursor = 'pointer';
})();

/* ---------------- theme ---------------- */
function applyTheme(theme, accent) {
  const root = document.documentElement;
  root.dataset.theme = (!theme || theme === 'custom') ? 'dark' : theme;
  const a = accent || '#7dd3fc';
  root.style.setProperty('--accent', a);
  root.style.setProperty('--accent-2', a);
  const fill = document.getElementById('seek-fill');
  let presetHit = false;
  document.querySelectorAll('#palette-row .swatch[data-c]').forEach(s => {
    const on = String(s.dataset.c).toLowerCase() === String(a).toLowerCase();
    s.classList.toggle('active', on);
    if (on) presetHit = true;
  });
  const customPick = document.querySelector('#palette-row .custom-pick');
  if (customPick) customPick.classList.toggle('active', !presetHit);
  const picker = document.getElementById('accent-picker');
  if (picker) picker.value = a;
  $$('.theme-chip[data-theme]').forEach(c => c.classList.toggle('active', c.dataset.theme === theme));
}
$$('.theme-chip[data-theme]').forEach(chip => chip.addEventListener('click', async () => {
  if (!chip.dataset.theme) return;
  settings.theme = chip.dataset.theme;
  applyTheme(settings.theme, settings.accent);
  await window.api.setSettings(settings);
}));
$$('.swatch').forEach(sw => sw.addEventListener('click', async () => {
  if (!sw.dataset.c) return;
  settings.accent = sw.dataset.c;
  applyTheme(settings.theme || 'dark', settings.accent);
  await window.api.setSettings(settings);
}));
$('#accent-picker').addEventListener('input', async (e) => {
  settings.accent = e.target.value;
  applyTheme(settings.theme || 'dark', settings.accent);
  await window.api.setSettings(settings);
});
$('#accent-picker').addEventListener('change', () => window.api.setSettings(settings));

/* ---------------- equalizer system ---------------- */
const EQ_BANDS = [
  { f: 60, label: '60', type: 'lowshelf', q: 0.7 },
  { f: 240, label: '240', type: 'peaking', q: 1.0 },
  { f: 1000, label: '1k', type: 'peaking', q: 1.0 },
  { f: 4000, label: '4k', type: 'peaking', q: 1.0 },
  { f: 12000, label: '12k', type: 'highshelf', q: 0.7 }
];
const EQ_PRESETS = {
  flat: { name: '平坦', gains: [0, 0, 0, 0, 0] },
  pop: { name: '流行', gains: [2, 1, -1, 1, 2] },
  rock: { name: '摇滚', gains: [3, 2, -1, 1, 3] },
  jazz: { name: '爵士', gains: [1, 0, 2, 1, -1] },
  vocal: { name: '人声', gains: [-2, -1, 2, 4, 2] },
  bass: { name: '低音', gains: [5, 3, 1, 0, -2] }
};
let eqNodes = [];

function eqStore() {
  if (!settings.eq || typeof settings.eq !== 'object') settings.eq = {};
  const eq = settings.eq;
  if (!Array.isArray(eq.gains) || eq.gains.length !== EQ_BANDS.length) eq.gains = [0, 0, 0, 0, 0];
  eq.gains = eq.gains.map(v => Math.max(-12, Math.min(12, Number.isFinite(Number(v)) ? Number(v) : 0)));
  if (typeof eq.enabled !== 'boolean') eq.enabled = true;
  if (!eq.preset) eq.preset = 'flat';
  return eq;
}
function eqPresetName(id) {
  return (EQ_PRESETS[id] && EQ_PRESETS[id].name) || '自定义';
}
function applyEq() {
  const eq = eqStore();
  const gains = eq.enabled ? eq.gains : [0, 0, 0, 0, 0];
  eqNodes.forEach((node, i) => {
    try { node.gain.value = gains[i]; } catch {}
  });
  const summary = $('#eq-summary');
  if (summary) summary.textContent = eq.enabled ? eqPresetName(eq.preset) : '已关闭';
  const label = $('#eq-mode-label');
  if (label) label.textContent = eq.enabled ? eqPresetName(eq.preset) : '已关闭';
  const enabled = $('#eq-enabled');
  if (enabled) enabled.checked = eq.enabled;
}
function renderEqUI() {
  const eq = eqStore();
  const bands = $('#eq-bands');
  if (bands) {
    bands.innerHTML = '';
    EQ_BANDS.forEach((band, i) => {
      const col = document.createElement('div');
      col.className = 'eq-band';
      const gain = document.createElement('span'); gain.className = 'eq-gain'; gain.dataset.i = String(i);
      const slider = document.createElement('input');
      slider.className = 'eq-slider';
      slider.type = 'range'; slider.min = '-12'; slider.max = '12'; slider.step = '1';
      slider.value = String(eq.gains[i]);
      slider.dataset.i = String(i);
      const freq = document.createElement('span'); freq.className = 'eq-freq'; freq.textContent = band.label;
      col.append(gain, slider, freq);
      bands.appendChild(col);
    });
  }
  const presets = $('#eq-preset-row');
  if (presets) {
    presets.innerHTML = '';
    Object.entries(EQ_PRESETS).forEach(([id, p]) => {
      const b = document.createElement('button');
      b.className = 'eq-preset' + (eq.preset === id ? ' active' : '');
      b.dataset.preset = id;
      b.textContent = p.name;
      presets.appendChild(b);
    });
  }
  const enabled = $('#eq-enabled');
  if (enabled) enabled.checked = eq.enabled;
  eq.gains.forEach((v, i) => {
    const g = bands && bands.querySelector(`.eq-gain[data-i="${i}"]`);
    if (g) g.textContent = (v > 0 ? '+' : '') + v;
  });
  applyEq();
}
function initEqUI() {
  eqStore();
  renderEqUI();
  const bands = $('#eq-bands');
  if (bands) {
    bands.addEventListener('input', (e) => {
      const slider = e.target.closest('.eq-slider');
      if (!slider) return;
      const i = Number(slider.dataset.i);
      const eq = eqStore();
      eq.gains[i] = Math.max(-12, Math.min(12, Number(slider.value) || 0));
      eq.preset = 'custom';
      const g = bands.querySelector(`.eq-gain[data-i="${i}"]`);
      if (g) g.textContent = (eq.gains[i] > 0 ? '+' : '') + eq.gains[i];
      $('#eq-preset-row').querySelectorAll('.eq-preset').forEach(b => b.classList.remove('active'));
      applyEq();
      persistSettingsSoon();
    });
  }
  const presets = $('#eq-preset-row');
  if (presets) {
    presets.addEventListener('click', (e) => {
      const b = e.target.closest('[data-preset]');
      if (!b) return;
      const p = EQ_PRESETS[b.dataset.preset];
      if (!p) return;
      const eq = eqStore();
      eq.gains = p.gains.slice();
      eq.preset = b.dataset.preset;
      renderEqUI();
      persistSettingsSoon();
    });
  }
  const enabled = $('#eq-enabled');
  if (enabled) {
    enabled.addEventListener('change', () => {
      const eq = eqStore();
      eq.enabled = enabled.checked;
      applyEq();
      persistSettingsSoon();
    });
  }
  const openers = ['#btn-eq', '#btn-eq-settings'];
  openers.forEach(sel => {
    const b = $(sel);
    if (b) b.addEventListener('click', () => {
      const pop = $('#eq-pop');
      if (!pop) return;
      const show = pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !show);
      if (show) renderEqUI();
    });
  });
  const close = $('#eq-close');
  if (close) close.addEventListener('click', () => $('#eq-pop').classList.add('hidden'));
  document.addEventListener('click', (e) => {
    const pop = $('#eq-pop');
    if (!pop || pop.classList.contains('hidden')) return;
    if (e.target.closest('#eq-pop, #btn-eq, #btn-eq-settings')) return;
    pop.classList.add('hidden');
  });
}

/* ---------------- wheel spectrum ring ---------------- */
let actx = null, analyser = null, specData = null, specRAF = null;
function ensureAnalyser() {
  if (actx) { if (actx.state === 'suspended') actx.resume().catch(() => {}); return; }
  try {
    actx = new AudioContext();
    const node = actx.createMediaElementSource(audio);
    eqNodes = EQ_BANDS.map((b) => {
      const f = actx.createBiquadFilter();
      f.type = b.type; f.frequency.value = b.f; f.Q.value = b.q; f.gain.value = 0;
      return f;
    });
    if (eqNodes.length) {
      node.connect(eqNodes[0]);
      eqNodes.forEach((f, i) => { if (i < eqNodes.length - 1) f.connect(eqNodes[i + 1]); });
      eqNodes[eqNodes.length - 1].connect((analyser = actx.createAnalyser()));
    } else {
      node.connect(analyser = actx.createAnalyser());
    }
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;
    analyser.connect(actx.destination);
    specData = new Uint8Array(analyser.frequencyBinCount);
    applyEq();
    actx.resume().catch(() => {});
  } catch (e) { console.warn('analyser init failed', e); }
}
let specCtx = null, specCv = null, specW = 0, specH = 0, specIdleDrawn = false, specTick = 0;
function drawSpectrum() {
  specRAF = 0;
  const cv = $('#p-spec');
  if (!cv) return;
  const playing = !audio.paused && !document.hidden;
  if (!playing && specIdleDrawn) return;           /* 暂停时只画一帧静态柱，之后不再占用 rAF */
  const dpr = window.devicePixelRatio || 1;
  const cw = cv.clientWidth || 124, ch = cv.clientHeight || 28;
  if (specCv !== cv || cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) {
    specCv = cv; specW = cw; specH = ch;
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    specCtx = cv.getContext('2d');
  }
  const ctx = specCtx; if (!ctx) return;
  const w = specW, h = specH;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (playing && analyser && specData) analyser.getByteFrequencyData(specData);

  /* Braun 仪表：密集细墨线柱，末尾 5 根橙色 */
  const N = 40, gap = 1.1, bw = Math.max(1, (w - gap * (N - 1)) / N);
  const dataLen = specData ? specData.length : 1;
  for (let i = 0; i < N; i++) {
    let amp;
    if (playing && analyser && specData) {
      const bi = Math.floor((i / (N - 1)) * (dataLen * 0.72));
      amp = specData[bi] / 255;
      amp = 0.14 + Math.pow(Math.max(0, amp), 1.25) * 0.86;
    } else {
      amp = 0.24 + 0.44 * Math.abs(Math.sin(i * 0.83 + 0.4)) * (0.62 + 0.38 * Math.abs(Math.cos(i * 0.31 + 0.7)));
    }
    const hh = 3 + Math.min(1, amp) * (h - 4);
    ctx.fillStyle = i >= N - 5 ? '#C63E14' : '#2A2B2D';
    ctx.fillRect(i * (bw + gap), h - hh, bw, hh);
  }
  if (playing) {
    specTick++;
    if ((specTick & 1) === 0) specRAF = requestAnimationFrame(drawSpectrum); /* 30fps 足够 */
    else specRAF = requestAnimationFrame(() => { specRAF = requestAnimationFrame(drawSpectrum); });
  } else {
    specIdleDrawn = true;
  }
}
function kickSpectrum() {
  specIdleDrawn = false;
  if (!specRAF) specRAF = requestAnimationFrame(drawSpectrum);
}
audio.addEventListener('play', kickSpectrum);
audio.addEventListener('playing', kickSpectrum);
audio.addEventListener('pause', kickSpectrum);
audio.addEventListener('ended', kickSpectrum);
window.addEventListener('resize', kickSpectrum);drawSpectrum();

/* ---------------- mini & lyrics entries ---------------- */
$('#btn-mini').addEventListener('click', () => window.api.openMini());
$('#btn-lyrics').addEventListener('click', () => window.api.toggleLyrics());
$('#btn-open-mini').addEventListener('click', () => window.api.openMini());
$('#btn-open-lyrics').addEventListener('click', () => window.api.toggleLyrics());
$('#wheel-toggle').addEventListener('change', async (e) => {
  settings.wheelVisible = e.target.checked;
  await window.api.setSettings(settings);
  applyWheelDock();
  renderFlow();
});

/* ---------------- 导航位置 / 翻面样式（持久化） ---------------- */
$$('#navpos-row .theme-chip').forEach(b => b.addEventListener('click', () => {
  if (!b.dataset.pos) return;
  settings.navPos = b.dataset.pos;
  applyNavPos();
  window.api.setSettings(settings);
  renderFlow();
}));
/* ---------------- 播放栏 / 顶栏拖边改宽 ---------------- */
(function bindBarResize() {
  const MIN_W = { titlebar: 920, player: 960 };
  const MIN_H = { titlebar: 44, player: 128 };
  const MAX_H = { titlebar: 132, player: 230 };
  const KEY = { titlebar: 'titlebarBarW', player: 'playerBarW' };
  const KEY_H = { titlebar: 'titlebarBarH', player: 'playerBarH' };
  let st = null;

  function applyBarW(id, w) {
    const bar = document.getElementById(id);
    if (!bar) return;
    if (w == null || !Number.isFinite(Number(w))) bar.style.removeProperty('--bar-w');
    else bar.style.setProperty('--bar-w', Math.round(Number(w)) + 'px');
  }
  function applyBarH(id, h) {
    const bar = document.getElementById(id);
    if (!bar) return;
    if (h == null || !Number.isFinite(Number(h))) bar.style.removeProperty('--bar-h');
    else bar.style.setProperty('--bar-h', Math.round(Number(h)) + 'px');
  }
  window.applyBarWidths = () => {
    applyBarW('titlebar', settings.titlebarBarW);
    applyBarW('player', settings.playerBarW);
    applyBarH('titlebar', settings.titlebarBarH);
    { const ph = Number(settings.playerBarH); applyBarH('player', Number.isFinite(ph) && ph >= 128 ? Math.min(230, ph) : null); }
  };

  document.querySelectorAll('.bar-grip, .bar-hgrip').forEach((grip) => {
    const id = grip.dataset.bar;
    const bar = document.getElementById(id);
    if (!bar) return;
    const vertical = grip.classList.contains('bar-hgrip');
    const side = vertical
      ? (grip.classList.contains('top') ? -1 : 1)
      : (grip.classList.contains('left') ? -1 : 1);

    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const rect = bar.getBoundingClientRect();
      st = {
        id, grip, bar, vertical, side,
        x: e.clientX, y: e.clientY,
        w: rect.width, h: rect.height,
        max: document.body.clientWidth,
      };
      try { grip.setPointerCapture(e.pointerId); } catch {}
      document.body.classList.add(vertical ? 'bar-resizing-v' : 'bar-resizing');
    });
    grip.addEventListener('pointermove', (e) => {
      if (!st || st.grip !== grip) return;
      if (vertical) {
        const h = Math.max(MIN_H[id] || 48, Math.min(MAX_H[id] || 160, st.h + (e.clientY - st.y) * side));
        applyBarH(id, h);
      } else {
        const min = MIN_W[id] || 700;
        const w = Math.max(min, Math.min(st.max, st.w + (e.clientX - st.x) * 2 * side));
        applyBarW(id, w);
      }
    });
    const end = (e) => {
      if (!st || st.grip !== grip) return;
      const rect = st.bar.getBoundingClientRect();
      if (vertical) settings[KEY_H[id]] = Math.round(rect.height);
      else settings[KEY[id]] = Math.round(rect.width);
      window.api.setSettings(settings);
      st = null;
      document.body.classList.remove('bar-resizing', 'bar-resizing-v');
      try { grip.releasePointerCapture(e.pointerId); } catch {}
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    grip.addEventListener('dblclick', () => {
      if (vertical) {
        delete settings[KEY_H[id]];
        applyBarH(id, null);
      } else {
        delete settings[KEY[id]];
        applyBarW(id, null);
      }
      window.api.setSettings(settings);
    });
  });
})();

/* ---------------- Ctrl + 滚轮：实时调整当前界面的专辑封面大小 ---------------- */
const COVER_WHEEL = {
  flow: { min: 0.75, max: 1.55, step: 0.05 },
  wall: { min: 72, max: 260, step: 8 },
  grid: { min: 110, max: 320, step: 10 },
  list: { min: 22, max: 64, step: 3 },
  exp: { min: 220, max: 420, step: 10 }
};
function coverWheelContext() {
  if (expanded) return 'exp';
  if (currentView === 'flow') {
    if (document.body.classList.contains('card-open') || flowFlipKey) return 'flow-lock';
    return 'flow';
  }
  if (currentView === 'albums') return albumsIsWall() ? 'wall' : 'grid';
  if (currentView === 'list') return 'list';
  return '';
}
function coverWheelCurrent(kind) {
  if (kind === 'flow') {
    const v = Number(settings.flowScale);
    return Number.isFinite(v) && v > 0 ? Math.max(COVER_WHEEL.flow.min, Math.min(COVER_WHEEL.flow.max, v)) : 1;
  }
  if (kind === 'wall') {
    const v = Number(settings.wallCoverSize);
    return Number.isFinite(v) && v > 0 ? Math.max(COVER_WHEEL.wall.min, Math.min(COVER_WHEEL.wall.max, v)) : 120;
  }
  if (kind === 'grid') {
    const v = Number(settings.albumsGridSize);
    return Number.isFinite(v) && v > 0 ? Math.max(COVER_WHEEL.grid.min, Math.min(COVER_WHEEL.grid.max, v)) : 172;
  }
  if (kind === 'list') {
    const v = Number(settings.listCoverSize);
    if (Number.isFinite(v) && v > 0) return Math.max(COVER_WHEEL.list.min, Math.min(COVER_WHEEL.list.max, v));
    const el = document.querySelector('#song-list .row-cover');
    const w = el ? el.getBoundingClientRect().width : 0;
    return w > 0 ? Math.round(w) : 30;
  }
  const v = Number(settings.coverSize);
  if (Number.isFinite(v) && v > 0) return Math.max(COVER_WHEEL.exp.min, Math.min(COVER_WHEEL.exp.max, v));
  const el = $('#exp-cover');
  const w = el ? el.getBoundingClientRect().width : 0;
  if (w > 0) return Math.max(COVER_WHEEL.exp.min, Math.min(COVER_WHEEL.exp.max, Math.round(w)));
  return 340;
}
let wallWheelRaf = 0;
function scheduleWallWheelLayout() {
  if (wallWheelRaf) return;
  wallWheelRaf = requestAnimationFrame(() => {
    wallWheelRaf = 0;
    if (currentView === 'albums' && albumsIsWall()) applyWallColumns();
  });
}
function applyCoverWheelSize(kind, value) {
  const cfg = COVER_WHEEL[kind];
  if (!cfg) return;
  const clamped = Math.max(cfg.min, Math.min(cfg.max, value));
  if (kind === 'flow') {
    const v = Math.round(clamped * 100) / 100;
    settings.flowScale = v;
    document.documentElement.style.setProperty('--flow-scale', String(v));
    const el = $('#flow-size');
    if (el) el.value = String(v);
    const lbl = $('#flow-size-val');
    if (lbl) lbl.textContent = v.toFixed(2) + '×';
    /* 自适应 fit 会把窗口装不下的放大抵消掉：先清缓存按新尺寸重算 fit，再重排封面 */
    flowFitKey = '';
    updateFlowFit();
    layoutFlowCovers();
    if (flowFocus) {
      try { positionFlowFocusLyrics(); } catch (e) {}
    }
    return;
  }
  if (kind === 'wall') {
    const v = Math.round(clamped);
    settings.wallCoverSize = v;
    applyWallCoverSizeUI();
    scheduleWallWheelLayout();
    return;
  }
  if (kind === 'grid') {
    const v = Math.round(clamped);
    settings.albumsGridSize = v;
    applyAlbumsGridSize();
    return;
  }
  if (kind === 'list') {
    const v = Math.round(clamped);
    settings.listCoverSize = v;
    applyListCoverSize();
    return;
  }
  if (kind === 'exp') {
    const v = Math.round(clamped);
    settings.coverSize = v;
    applyExpLayout();
  }
}
(function bindCoverWheelSize() {
  let accum = 0;
  let lastT = 0;
  let lastKind = '';
  window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const kind = coverWheelContext();
    if (!kind || kind === 'flow-lock') return;
    const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!raw) return;
    const delta = e.deltaMode === 1 ? raw * 32 : e.deltaMode === 2 ? raw * 320 : raw;
    const now = performance.now();
    if (kind !== lastKind || now - lastT > 220) accum = 0;
    lastKind = kind;
    lastT = now;
    accum += delta;
    const stepPx = 80;
    if (Math.abs(accum) < stepPx) return;
    const steps = Math.trunc(accum / stepPx);
    accum -= steps * stepPx;
    const cfg = COVER_WHEEL[kind];
    const dir = steps < 0 ? 1 : -1; /* 滚轮向上放大，向下缩小 */
    applyCoverWheelSize(kind, coverWheelCurrent(kind) + dir * cfg.step * Math.abs(steps));
    persistSettingsSoon();
  }, { capture: true, passive: false });
})();

/* ---------------- init ---------------- */
(async function init() {
  setTimeout(() => document.documentElement.classList.add('app-ready'), 6000);
  injectIcons();
  document.body.classList.add('in-flow');
  settings = (await window.api.getSettings()) || {};
  wallUserSlots = (settings.wallSlots && typeof settings.wallSlots === 'object') ? settings.wallSlots : null;
  favs = new Set(settings.favs || []);
  if (settings.amToken) $('#am-token-input').value = settings.amToken;
  $('#wheel-toggle').checked = settings.wheelVisible !== false;
  applyTheme(settings.theme || 'dark', settings.accent);
  $('#exp-side-toggle').checked = settings.expSide !== false;
  document.body.classList.toggle('side-off', settings.expSide === false);
  if (settings.wallMode) $('#view-albums').classList.add('wall-mode');
  $('#albums-grid-toggle').checked = settings.albumsTheme === 'grid';
  markWallAxis();
  markWallSpeed();
  applyWallCoverSizeUI();
  applyAlbumsGridSize();
  applyListCoverSize();
  applyFlowEdge();
  applyFlowSpeed();
  applyLyricMode();
  applyLyricColor();
  applyLyricOffset();
  applyFlowFocusLyricStyle();
  applyCustomBackground();
  $('#wall-brick-toggle').checked = settings.wallBrick !== false;
  $('#wall-cover-size').value = String(Math.max(72, Math.min(260, Number(settings.wallCoverSize) || 120)));
  $('#wall-cover-size-val').textContent = String(Math.max(72, Math.min(260, Number(settings.wallCoverSize) || 120)));
  $('#bg-blur').value = String(Math.max(0, Math.min(48, Number(settings.customBgBlur) || 18)));
  $('#bg-blur-val').textContent = Math.max(0, Math.min(48, Number(settings.customBgBlur) || 18)) + 'px';
  if (typeof window.applyBarWidths === 'function') window.applyBarWidths();
  applyAmLcdWidth(settings.amWidth, false);
  $('#exp-blend-toggle').checked = settings.ambientBlend !== false;
  $('#blend-toggle').checked = settings.ambientBlend !== false;
  $('#metal-brush-toggle').checked = settings.metalBrush !== false;
  $('#bar-brush-toggle').checked = settings.barBrush !== false;
  $('#wheel-dock-toggle').checked = settings.wheelDock !== false;
  $('#nano-seek-toggle').checked = settings.nanoSeek === true;
  const fx0 = Number.isFinite(Number(settings.flowX)) ? Number(settings.flowX) : 0;
  const fy0 = settings.flowY === undefined || settings.flowY === null || !Number.isFinite(Number(settings.flowY))
    ? -40 : Number(settings.flowY);
  $('#flow-x').value = fx0;
  $('#flow-x-val').textContent = 'X ' + fx0;
  $('#flow-y').value = fy0;
  $('#flow-y-val').textContent = 'Y ' + fy0;
  $('#flow-color-order-toggle').checked = flowColorOrderOn();
  const fs0 = Number(settings.flowScale);
  const flowScale0 = Number.isFinite(fs0) && fs0 > 0 ? Math.max(0.75, Math.min(1.55, fs0)) : 1;
  document.documentElement.style.setProperty('--flow-scale', String(flowScale0));
  $('#flow-size').value = flowScale0;
  $('#flow-size-val').textContent = flowScale0.toFixed(2) + '×';
  const openScale0 = flowOpenScale();
  $('#flow-open-size').value = openScale0;
  $('#flow-open-size-val').textContent = openScale0.toFixed(2) + '×';
  const cs0 = Number(settings.coverSize);
  if (Number.isFinite(cs0)) {
    $('#cover-size').value = cs0;
    $('#cover-size-val').textContent = String(cs0);
  }
  if (settings.lysX !== undefined) $('#lys-x').value = settings.lysX;
  if (settings.lysY !== undefined) $('#lys-y').value = settings.lysY;
  if (settings.expTint) {
    $('#exp-tint-row').querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.dataset.tint === settings.expTint));
  }
  if (settings.specColor) {
    $('#spec-row').querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.dataset.spec === settings.specColor));
  }
  applyVisualFlags();
  initEqUI();
  applyWheelDock();
  applyNavPos();
  textFixDir = settings.textFixDir === 't' ? 't' : 's';
  applyTextFixDirUI();
  applyBarColor();
  if (settings.navColor && settings.navColor !== 'follow') $('#nav-picker').value = settings.navColor;
  if (settings.playerColor && settings.playerColor !== 'follow') $('#player-picker').value = settings.playerColor;
  updateExpTintDark();
  applyAmbientMode();
  if (settings.expAlpha !== undefined) $('#exp-alpha').value = settings.expAlpha;
  applyUiScale();
  library = (await window.api.loadLibrary()) || [];
  applyTrackOrder();
  await loadAmDlState();
  importStore = (await window.api.importLoad()) || { version: 1, containers: [] };
  /* 旧的空壳专辑：后台补录动态封面 / 编辑介绍（失败静默，下次启动再试） */
  setTimeout(async () => {
    try {
      const needs = (importStore.containers || []).some(c => c && c.apple && c.apple.collectionId && !c.apple.extraAt);
      if (!needs || !window.api.importAppleEnrich) return;
      const r = await window.api.importAppleEnrich();
      if (r && r.store && r.changed) {
        importStore = r.store;
        renderImport();
        if (currentView === 'flow') renderFlow();
      }
    } catch {}
  }, 1200);
  onlineCatalog = (await window.api.catalogLoad()) || { version: 1, albums: [], tracks: [] };
  /* 启动时一次载入已缓存的动态封面，切专辑不再逐个 IPC 查询 */
  try {
    if (window.api.amMotionCache) {
      const mc = await window.api.amMotionCache();
      if (mc && typeof mc === 'object') Object.assign(albumMotionCache, mc);
    }
  } catch {}
  ensureCollection();
  applyAlbumsTheme();
  renderFlow(); renderList();
  /* 启动默认沉浸：应用刚进来时直接铺满画面；和手动进入沉浸一致，
     鼠标在内容区随便移动不会退出，只有移到顶部导航/底栏热区才临时唤出，Esc 或导航退出 */
  try {
    if (currentView === 'flow' && !expanded && typeof __immStartup === 'function') __immStartup();
  } catch (e) {}
  setTimeout(() => { prefetchLyricsInBackground(); }, 2200);
  refreshCollectMarks();
  armExpIdle();
  /* 冷启动停在 Cover Flow 时不要把刚设好的专辑环境光清掉 */
  if (currentView !== 'flow') setAmbient(null);
  requestAnimationFrame(() => document.documentElement.classList.add('app-ready'));
  setInterval(() => { if (playerKind === 'musickit') updateProgress(); else broadcast(); }, 500);
})();












































/* ================= 沉浸模式 =================
   上下栏分别向上/向下滑出，Cover Flow 舞台铺满并等比例略微放大。
   触发：顶栏右上角隐蔽按钮 / 设置里勾选“闲置 3 秒自动隐藏上下栏”。
   唤出：沉浸态下鼠标划到窗口上/下边缘会临时滑回；Esc 直接退出。 */
const __imm = { on: false, peek: false, auto: false, idle: 0, peekTimer: 0, x: -1, y: -1, arm: false };
let __immReflowRaf = 0;
/* 进入/退出/唤出沉浸时上下栏滑走(滑回)、舞台缩放，会让 #flow-stage 的布局盒连续变化；
   封面位置 --flow-cx/--flow-cy 是「窗口中心在舞台坐标系里的位置」，不跟着重算就会停在旧中心
   （刚进沉浸封面偏上、退出后沉到底被裁）。这里跟着 .42s 的过渡逐帧重算一遍。 */
function __immReflowFlow(dur) {
  cancelAnimationFrame(__immReflowRaf);
  const t0 = performance.now();
  const span = dur == null ? 480 : dur;
  const tick = () => {
    /* 取碟交接动画期间不要在同一个 rAF 里反复量布局/写封面变换：
       动画帧刚写完 --ff-scroll/--ff-flow-down，这里再读 rect 会每帧强制回流，直接掉帧。 */
    if (flowDiscHandoffBusy || document.body.classList.contains('ff-disc-handoff')) {
      if (performance.now() - t0 < span) __immReflowRaf = requestAnimationFrame(tick);
      return;
    }
    if (currentView === 'flow' && !expanded) {
      updateFlowCenter();
      layoutFlowCovers();
    }
    if (performance.now() - t0 < span) __immReflowRaf = requestAnimationFrame(tick);
  };
  tick();
}
/* 沉浸适用于封面流、专辑墙（满屏封面墙）与专辑柜；其他页面进入时自动失效 */
function __immAllowed() {
  /* 沉浸模式与黑边对所有页面一视同仁，不再只限封面流 / 专辑墙 / 专辑柜 */
  return !!currentView;
}
let __immAnimClsTimer = 0;
function __immApply() {
  const on = __imm.on && __immAllowed();
  const wallTransition = currentView === 'collection'
    || (currentView === 'albums' && typeof albumsIsWall === 'function' && albumsIsWall());
  if (wallTransition) {
    document.body.classList.add('imm-anim');
    clearTimeout(__immAnimClsTimer);
    clearTimeout(wallEdgeAnimTimer);
    __immAnimClsTimer = setTimeout(() => document.body.classList.remove('imm-anim'), 520);
  } else {
    document.body.classList.remove('imm-anim');
  }
  document.body.classList.toggle('immersive', on);
  document.body.classList.toggle('immersive-peek', on && __imm.peek);
  if (!on) document.body.classList.remove('flow-rail-hover');
  if (!on && typeof closeFlowFocus === 'function') closeFlowFocus();
  const b = $('#btn-immersive');
  if (b) b.classList.toggle('on', __imm.on && !__imm.peek);
  __immReflowFlow(480);
  if (currentView === 'albums' && typeof wallImmersiveApply === 'function') {
    /* 专辑墙沉浸：只缩放 #wall-panels 的合成层，不重排 118×2 张卡片，
       避免进出沉浸时整面墙重新布局/栅格化造成长帧冻结 */
    try { wallImmersiveApply(on && !__imm.peek); } catch (e) {}
  }
}
/* 上下栏高度从 CSS 变量（--v-tb / --v-pb；vision.css 覆写）读取，热区随栏高自适应；读不到时退回 Braun 原值 88 / 155 */
function __immZones() {
  let tb = 88, pb = 155;
  try {
    const cs = getComputedStyle(document.documentElement);
    const a = parseFloat(cs.getPropertyValue('--v-tb')); const b = parseFloat(cs.getPropertyValue('--v-pb'));
    if (a > 0) tb = a; if (b > 0) pb = b;
  } catch (e) {}
  /* bot 只作“压到窗口最底边”的唤起热区（窄一些，避免鼠标路过底部就拉回整条底栏）；
     唤出之后改按底栏自身高度 pb+8 保持显示，见 mousemove */
  return { top: tb + 26, bot: 40, tb: tb, pb: pb };
}
/* 沉浸态顶部悬浮导航（Listen / Library / Option）的实际矩形：指针落在它上面时优先给导航，不抢去浮色谱条 */
function __immNavZone() {
  if (!document.body.classList.contains('immersive')) return null;
  const nav = document.getElementById('vn-imm-nav');
  if (!nav) return null;
  const b = nav.getBoundingClientRect();
  if (!(b.width > 0) || !(b.height > 0)) return null;
  return { left: b.left - 8, right: b.right + 8, top: 0, bottom: b.bottom + 16 };
}
/* 封面流色谱的热区直接取色谱条自身的实际矩形（沉浸态 #view-flow 贴到窗口顶，色谱条在 y≈12–36；
   以前按顶栏高度推算成 58–114，比色谱条低了一大截）。展开/收起各带 4px 位移，四周各留 10px 余量 */
function __immRailZone() {
  if (currentView !== 'flow' || document.body.classList.contains('card-open')) return null;
  if (!document.body.classList.contains('flow-colors-ready')) return null;
  const rail = document.getElementById('flow-color-rail');
  if (!rail) return null;
  const b = rail.getBoundingClientRect();
  if (!(b.width > 0) || !(b.height > 0)) return null;
  /* 沉浸态色谱条挪到悬浮导航下方（y≈50–70），热区收紧纵向余量，别向上抢到导航按钮 */
  const padX = 10, padY = document.body.classList.contains('immersive') ? 2 : 10;
  return { left: b.left - padX, right: b.right + padX, top: Math.max(0, b.top - padY), bottom: b.bottom + padY };
}
function __immRailHit(x, y) {
  const r = __immRailZone();
  if (!(r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) return false;
  /* 右上角是隐藏式工具区，优先给工具，不抢色谱条 */
  if (typeof window.__vnToolZone === 'function' && window.__vnToolZone(x, y)) return false;
  return true;
}
function __immUserBusy() {
  if (document.body.classList.contains('reordering') || document.body.classList.contains('vs-reordering') || document.body.classList.contains('fo-sorting')) return true;
  const fo = $('#flow-overview');
  if (fo && !fo.classList.contains('hidden')) return true;
  if (typeof flowDrag !== 'undefined' && flowDrag) return true;
  if (typeof foDrag !== 'undefined' && foDrag) return true;
  return false;
}
function __immEnter(auto) {
  if (__imm.on) return;
  if (!__immAllowed() || __immUserBusy()) return;
  clearTimeout(__imm.idle); __imm.idle = 0;
  __imm.on = true; __imm.auto = !!auto; __imm.peek = false;
  /* 刚点按钮时指针还停在上下栏热区里：先不"武装"，等指针先离开上下栏区域（进到内容区）之后，
     再回到顶部工具栏/底部播放栏区域才唤出，避免刚进沉浸原地动一下鼠标就把上下栏弹回来 */
  const z = __immZones();
  __imm.arm = !(__imm.y >= 0 && (__imm.y <= z.top || __imm.y >= window.innerHeight - z.bot));
  __immApply();
}
function __immStartup() {
  if (__imm.on || !__immAllowed() || __immUserBusy()) return;
  /* 启动默认沉浸：与手动进入沉浸同一套逻辑（不靠“一动鼠标就退出”），
     鼠标在内容区移动只做常规的热区判断，碰到底栏/色谱区才临时唤出上下栏 */
  __immEnter(false);
}
function __immExit() {
  if (!__imm.on) return;
  __imm.on = false; __imm.auto = false; __imm.peek = false; __imm.arm = false;
  clearTimeout(__imm.idle); __imm.idle = 0; clearTimeout(__imm.peekTimer);
  __immApply();
  if (window.__immAuto) __immResetIdle();
}
function __immPeek(show) {
  if (!__imm.on) return;
  if (__imm.peek === show) return;
  __imm.peek = show; __immApply();
}
function __immResetIdle() {
  clearTimeout(__imm.idle);
  if (!window.__immAuto) return;
  if (__immUserBusy()) return;
  const zz = __immZones();
  const vis = __imm.y <= zz.tb + 4 || __imm.y >= window.innerHeight - zz.pb || __immRailHit(__imm.x, __imm.y);
  if (__imm.on && !__imm.peek) return;
  if (vis && !__imm.peek) { __imm.idle = setTimeout(__immResetIdle, 1500); return; }
  if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { __imm.idle = setTimeout(__immResetIdle, 1500); return; }
  __imm.idle = setTimeout(() => {
    if (__immUserBusy()) return;
    const z = __immZones();
    __imm.y = __imm.y >= 0 ? __imm.y : 400;
    if (__imm.y <= z.tb - 2 || __imm.y >= window.innerHeight - z.pb + 2 || __immRailHit(__imm.x, __imm.y)) { __imm.idle = setTimeout(__immResetIdle, 1500); return; }
    if (!__immAllowed()) { __imm.idle = setTimeout(__immResetIdle, 1500); return; }
    if (__imm.on) { __immPeek(false); return; }
    __immEnter(true);
  }, 3000);
}
(function bindImmersive() {
  const btn = $('#btn-immersive');
  if (!btn) return;
  btn.addEventListener('click', () => { __imm.on ? __immExit() : __immEnter(false); });
  const ah = $('#autohide-toggle');
  if (ah) {
    ah.checked = settings.autoHideBars === true;
    window.__immAuto = ah.checked;
    ah.addEventListener('change', () => {
      settings.autoHideBars = ah.checked === true;
      window.__immAuto = settings.autoHideBars;
      clearTimeout(__imm.idle);
      if (settings.autoHideBars) __immResetIdle();
      try { window.api.setSettings(settings); } catch (e) {}
    });
  } else {
    window.__immAuto = settings.autoHideBars === true;
  }
  window.addEventListener('mousemove', (e) => {
    __imm.x = e.clientX; __imm.y = e.clientY;
    if (__imm.on) {
      const h = window.innerHeight;
      const z = __immZones();
      const onRail = __immRailHit(e.clientX, e.clientY);
      /* 顶边悬浮导航（listen / library / option）与顶部色谱区互不牵连：鼠标经过色谱区只浮出色谱本身，
         不再顺带把上下栏拉回来；只有指针压到窗口最底边 40px 才临时唤出底栏，唤出后在底栏高度内保持 */
      const bottomKeep = z.pb + 8;
      /* 右下角是隐藏式音量条热区：压在那里只浮出音量条，不拉回整条底栏（底栏唤出态下照常保持） */
      const inVolCorner = !__imm.peek && (typeof window.__vnVolZone === 'function') && window.__vnVolZone(e.clientX, e.clientY);
      const inBottom = e.clientY >= h - (__imm.peek ? bottomKeep : z.bot) && !inVolCorner;
      if (!inBottom) __imm.arm = true;
      if (inBottom && __imm.arm) { clearTimeout(__imm.peekTimer); __immPeek(true); }
      else if (__imm.peek && !inBottom) { clearTimeout(__imm.peekTimer); __imm.peekTimer = setTimeout(() => { if (__imm.y > z.top && __imm.y < h - bottomKeep && !__immRailHit(__imm.x, __imm.y)) __immPeek(false); }, 520); }
      /* 沉浸态下色谱常隐；鼠标移到色谱所在区域时才浮出，且不会被自动隐藏抢跑 */
      document.body.classList.toggle('flow-rail-hover', onRail);
    } else if (document.body.classList.contains('flow-rail-hover')) {
      document.body.classList.remove('flow-rail-hover');
    }
    /* 自动沉浸只判断指针是否在危险区，不要求鼠标静止：
       移动过程中计时器保持运行，每次触发时按当前指针位置重新判定；只有退出沉浸或被交互重置后才重新起算 */
    if (window.__immAuto && !__imm.idle && !__imm.on) __immResetIdle();
  });
  window.addEventListener('mousedown', () => {
    __immResetIdle();
  }, true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && __imm.on) {
      e.preventDefault(); e.stopImmediatePropagation();
      __immExit();
    }
    __immResetIdle();
  }, true);
  document.querySelectorAll('.nav-btn').forEach(n => n.addEventListener('click', () => { if (__imm.on) __immExit(); }));
  window.__immOpen = () => __immEnter(false);
  window.__immClose = () => __immExit();
  if (window.__immAuto) __immResetIdle();
})();
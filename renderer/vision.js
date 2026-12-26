/* ============================================================================
   parallel · VISION —— 行为层（与 vision.css 配套）
   不改 app.js 的大逻辑：只在外面搭「三扇门 + 搜索面板 + ⋯ 菜单 + 精简设置」。
   ============================================================================ */
(function () {
  'use strict';
  if (window.__vn) return;
  window.__vn = true;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const body = document.body;

  /* 专辑便签打开时，点任意导航先收起便签 */
  function vnCloseAlbumDetail() {
    const panel = $('#flow-album');
    if (!panel || panel.classList.contains('hidden')) return;
    if (typeof closeFlowAlbum === 'function') closeFlowAlbum();
  }

  const store = {
    get(k, d) { try { const v = localStorage.getItem('vn.' + k); return v === null ? d : v === '1'; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('vn.' + k, v ? '1' : '0'); } catch (e) {} },
  };

  const LIB_VIEWS = ['ticket', 'albums', 'artists', 'collection', 'list', 'personal', 'import', 'video', 'apple'];
  const LIB_TABS = [['ticket', 'Ticket'], ['albums', 'Album'], ['artists', 'Artist'], ['collection', 'Collection'], ['list', 'List'], ['personal', 'Personal'], ['import', 'Import'], ['video', 'Video'], ['apple', 'Apple Music']];
  let vnLibLast = 'ticket';
  try { vnLibLast = localStorage.getItem('vn.libLast') || 'ticket'; } catch (e) {}
  if (LIB_VIEWS.indexOf(vnLibLast) < 0) vnLibLast = 'ticket';

  /* ======================================================================
     1 · 顶栏：把 9 个平级按钮收成 3 扇门
     ====================================================================== */
  const NAV = [
    { id: 'listen', label: 'Listen', views: ['flow'] },
    { id: 'lib', label: 'Library', views: LIB_VIEWS },
    { id: 'set', label: 'Option', views: ['settings'] },
  ];
  function vnNavGo(t) {
    try { vnCloseAlbumDetail(); } catch (e) {}
    const wasImm = typeof __imm !== 'undefined' && __imm.on;
    if (t.id === 'listen') switchView('flow');
    else if (t.id === 'lib') {
      let libTarget = vnLibLast;
      if (wasImm) {
        const canWall = typeof albumsIsWall === 'function' && albumsIsWall();
        libTarget = vnLibLast === 'collection' ? 'collection' : (canWall ? 'albums' : 'collection');
      }
      switchView(libTarget);
    }
    else switchView('settings');
  }
  const nav = $('#nav');
  const tabs = {};
  NAV.forEach(t => {
    const b = document.createElement('button');
    b.className = 'vn-tab';
    b.type = 'button';
    b.textContent = t.label;
    b.dataset.vn = t.id;
    b.addEventListener('click', () => vnNavGo(t));
    nav.appendChild(b);
    tabs[t.id] = b;
  });

  /* 沉浸态的顶部悬浮导航：同一组 Listen / Library / Option，纯文字无底板，不拉回整条顶栏 */
  const immNav = document.createElement('div');
  immNav.id = 'vn-imm-nav';
  immNav.setAttribute('role', 'navigation');
  const immTabs = {};
  NAV.forEach(t => {
    const b = document.createElement('button');
    b.className = 'vn-imm-tab';
    b.type = 'button';
    b.textContent = t.label;
    b.dataset.vn = t.id;
    b.addEventListener('click', () => vnNavGo(t));
    immNav.appendChild(b);
    immTabs[t.id] = b;
  });
  body.appendChild(immNav);

  /* 沉浸态顶部唤出后的窗口拖动条：只覆盖顶部唤出区域，本身透明；
     导航浮现时它才生效，让「上栏」像普通顶栏一样可以拖动窗口，同时不挡导航按钮。
     必须排在悬浮导航之前：Chromium 计算可拖动区域按 DOM 顺序叠加，排在导航之后的
     drag 区域会重新盖掉导航按钮的 no-drag 挖空，导致点击被当成拖窗口吞掉。 */
  const immDrag = document.createElement('div');
  immDrag.id = 'vn-imm-drag';
  immDrag.setAttribute('aria-hidden', 'true');
  body.insertBefore(immDrag, immNav);

  /* 资料库子导航 */
  const libtabs = document.createElement('div');
  libtabs.id = 'vn-libtabs';
  LIB_TABS.forEach(([v, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.view = v;
    b.addEventListener('click', () => {
      try { vnCloseAlbumDetail(); } catch (e) {}
      switchView(v);
    });
    libtabs.appendChild(b);
  });
  body.appendChild(libtabs);

  function vnSyncNav(v) {
    const tabId = v === 'flow' ? 'listen' : (v === 'settings' ? 'set' : 'lib');
    Object.keys(tabs).forEach(k => tabs[k].classList.toggle('active', k === tabId));
    Object.keys(immTabs).forEach(k => immTabs[k].classList.toggle('active', k === tabId));
    body.classList.toggle('vn-lib', LIB_VIEWS.indexOf(v) >= 0);
    body.classList.toggle('vn-dark-tabs', v === 'collection' || v === 'ticket');
    let wallTabs = false;
    try { wallTabs = v === 'albums' && typeof settings !== 'undefined' && settings && settings.albumsTheme !== 'grid'; } catch (e) {}
    body.classList.toggle('vn-wall-tabs', wallTabs);
    body.classList.toggle('vn-ink-live', wallTabs);
    if (wallTabs) { try { vnInkKick(); } catch (e) {} }
    if (LIB_VIEWS.indexOf(v) >= 0) { vnLibLast = v; try { localStorage.setItem('vn.libLast', v); } catch (e) {} }
    $$('#vn-libtabs button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    if (v === 'settings') vnSyncSettings();
  }

  /* 包一层 switchView，让所有入口（包括 app.js 内部调用）都同步顶栏状态 */
  const _origSwitchView = window.switchView;
  window.switchView = function (v, opts) {
    const beforeView = (typeof currentView !== 'undefined') ? currentView : '';
    const wasImm = typeof __imm !== 'undefined' && __imm.on;
    const r = _origSwitchView(v, opts);
    try {
      /* 离开设置或再次点 Option 时回到精简设置首页，不把“自定义选项”留在别的页面后面 */
      if (v !== 'settings' || beforeView === 'settings') {
        document.body.classList.remove('vn-custom-open');
        const vsEl = document.getElementById('view-settings');
        if (vsEl) vsEl.scrollTop = 0;
      }
      /* 沉浸态在所有页面之间切换都保持沉浸；退出由导航按钮 / Esc 显式触发 */
      const canImm = typeof __immAllowed === 'function' && __immAllowed();
      if (wasImm && canImm && typeof __imm !== 'undefined' && __imm.on) {
        if (typeof __immApply === 'function') __immApply();
        if (typeof __immResetIdle === 'function') __immResetIdle();
      } else if (document.body.classList.contains('immersive') && typeof window.__immClose === 'function') {
        window.__immClose();
      }
      vnSyncNav(v);
      /* Collection 由独立的 Three.js 模块接管 */
      if (v === 'collection') {
        setTimeout(() => { try { window.collection3d?.render(); } catch (e) {} }, 0);
      }
      /* vn-lib / vn-wall-tabs 是在 renderAlbums 之后才挂上的，会改变专辑墙可用高度；
         等子导航样式落定后再量一次，墙面基准尺寸才和可见区域一致 */
      if (v === 'albums' && typeof albumsIsWall === 'function' && albumsIsWall()) {
        try { applyWallColumns(); } catch (e) {}
        requestAnimationFrame(() => { try { wallDriftStart(); } catch (e) {} });
      }
    } catch (e) { console.warn('[vision] nav sync', e); }
    return r;
  };

  /* 沉浸态：鼠标靠近窗口顶部约 60px 时，只让悬浮导航淡淡浮出；移开约 1.2 秒淡出。
     刚进入沉浸时先不显示，等指针离开顶部区域后再靠近才唤出，避免点按钮进沉浸时立刻弹出。 */
  const IMM_NAV_ZONE = 60;
  let vnImmNavArmed = false;
  let vnImmNavHideTimer = 0;
  let vnImmPrevOn = body.classList.contains('immersive');
  function vnImmNavSetShow(show) {
    show = !!show;
    immNav.classList.toggle('show', show);
    body.classList.toggle('vn-imm-nav-show', show);
    if (show) {
      /* 每次浮现都按当下墙面重新取样：清掉上一次的换色结论再立刻取一次 */
      try {
        if (vnInkTabs) vnInkTabs.forEach(function (t) {
          t.l15 = -1; t.l85 = -1; t.dark = false;
          if (t.el && t.el.classList) t.el.classList.remove('vn-ink-dark');
        });
        vnInkKick();
      } catch (e) {}
    }
  }
  function vnImmNavHideSoon(delay) {
    clearTimeout(vnImmNavHideTimer);
    vnImmNavHideTimer = setTimeout(() => { vnImmNavSetShow(false); }, typeof delay === 'number' ? delay : 800);
  }
  /* 画面里出现新的操作（点击 / 拖动 / 滚轮 / 键盘）时立刻收起，不等 1.2 秒；
     只有点在悬浮导航或资料库子导航上不算，它们自身的切换要保持可见 */
  function vnImmNavDismiss(e) {
    if (!immNav.classList.contains('show')) return;
    const t = e && e.target;
    const inside = !!(t && t.closest && t.closest('#vn-imm-nav, #vn-libtabs'));
    if (inside) return;
    if (e && e.type === 'keydown') {
      const ae = document.activeElement;
      if (ae && ae.closest && ae.closest('#vn-imm-nav, #vn-libtabs')) return;
    }
    clearTimeout(vnImmNavHideTimer);
    vnImmNavArmed = false;
    vnImmNavSetShow(false);
  }
  ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach(type => {
    window.addEventListener(type, vnImmNavDismiss, true);
  });
  window.addEventListener('wheel', vnImmNavDismiss, { capture: true, passive: true });
  window.addEventListener('keydown', vnImmNavDismiss, true);
  window.addEventListener('mousemove', (e) => {
    const on = body.classList.contains('immersive');
    if (!on) {
      vnImmNavArmed = false;
      clearTimeout(vnImmNavHideTimer);
      vnImmNavSetShow(false);
      return;
    }
    if (body.classList.contains('immersive-peek')) {
      clearTimeout(vnImmNavHideTimer);
      vnImmNavSetShow(false);
      return;
    }
    const overNav = !!(e.target && e.target.closest && e.target.closest('#vn-imm-nav, #vn-libtabs'));
    const inToolsCorner = vnToolsZone(e.clientX, e.clientY);
    if (!inToolsCorner && (e.clientY <= IMM_NAV_ZONE || overNav)) {
      if (vnImmNavArmed) {
        clearTimeout(vnImmNavHideTimer);
        vnImmNavSetShow(true);
      } else {
        vnImmNavSetShow(false);
      }
    } else {
      vnImmNavArmed = true;
      if (immNav.classList.contains('show')) vnImmNavHideSoon(800);
    }
  }, { passive: true });
  document.addEventListener('mouseleave', () => {
    if (immNav.classList.contains('show')) vnImmNavHideSoon(800);
  });
  window.addEventListener('blur', () => { vnImmNavSetShow(false); });
  new MutationObserver(() => {
    const on = body.classList.contains('immersive');
    if (on !== vnImmPrevOn) {
      vnImmNavArmed = false;
      clearTimeout(vnImmNavHideTimer);
      vnImmNavSetShow(false);
      vnImmPrevOn = on;
    } else if (body.classList.contains('immersive-peek')) {
      clearTimeout(vnImmNavHideTimer);
      vnImmNavSetShow(false);
    }
    /* 右上角隐藏式工具 / 右下角隐藏式音量条：随沉浸 / 唤出状态同步显隐与归属 */
    try { vnImmToolsSyncState(); vnVolFloatSync(); } catch (e) {}
  }).observe(body, { attributes: true, attributeFilter: ['class'] });

  /* ===== 沉浸态专辑墙：悬浮导航 / 子导航按背后墙面换色 =====
     墙是持续漂移的无缝封面拼贴，固定白字会遇到亮封面看不清。
     做法：每张封面缩成 16×16 亮度网格缓存（只算一次）；导航浮现时每隔约半秒（按本轮取样耗时自适应放慢，
     不做百毫秒级/每帧跟随，避免拖累漂移帧率）给每个文字按钮取样一次，
     把与按钮矩形相交的封面按「背景 cover + 居中裁切」映射到亮度网格，取最暗/最亮 15% 格子分别评估
     深墨字与白字最差处的对比度，选更立得住的一种并做指数平滑 + 滞回（相差 6% 内保持现状不闪）；
     墙面漂移经过亮/暗封面时自动跟着换色。 */
  var VN_INK_G = 16;
  var VN_INK_GAP = 0.04;            /* 封面缺图 / 缝隙按深底算 */
  var VN_INK_MIN_MS = 460;          /* 采样间隔下限；上一轮耗时越高，下一轮等得越久（让墙的漂移优先） */
  var VN_INK_MAX_MS = 1800;
  var vnInkCache = new Map();       /* cover url -> { state:'loading'|'ok'|'fail', grid, aspect } */
  var vnInkTimer = 0, vnInkDelay = VN_INK_MIN_MS;
  var vnInkEls = null, vnInkElsFirst = null, vnInkElsCount = '';
  /* 逐个文字按钮取样：墙面是拼贴的，同一行左边可能是浅色封面、右边是深色人像，
     整行共用一种颜色必然有一半看不清；按每个按钮自己的矩形判定，各自换色 */
  var vnInkTabs = [];
  [immNav, libtabs].forEach(function (box) {
    Array.prototype.forEach.call(box.querySelectorAll('button'), function (btn) {
      vnInkTabs.push({ el: btn, l15: -1, l85: -1, dark: false });
    });
  });
  function vnInkCover(url) {
    var e = vnInkCache.get(url);
    if (e) return e;
    e = { state: 'loading', grid: null, aspect: 1 };
    vnInkCache.set(url, e);
    var img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () {
      try {
        var c = document.createElement('canvas');
        c.width = VN_INK_G; c.height = VN_INK_G;
        var ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, VN_INK_G, VN_INK_G);
        var d = ctx.getImageData(0, 0, VN_INK_G, VN_INK_G).data;
        var grid = new Float32Array(VN_INK_G * VN_INK_G);
        for (var i = 0; i < grid.length; i++) {
          grid[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
        }
        e.grid = grid;
        e.aspect = (img.naturalWidth && img.naturalHeight) ? img.naturalWidth / img.naturalHeight : 1;
        e.state = 'ok';
      } catch (err) { e.state = 'fail'; }
    };
    img.onerror = function () { e.state = 'fail'; };
    img.src = url;
    return e;
  }
  function vnInkUrl(el) {
    var bg = el.style && el.style.backgroundImage;
    var m = bg && bg.match(/url\((?:"|')?(.*?)(?:"|')?\)/);
    return m ? m[1] : '';
  }
  /* ix 是封面矩形 r 与取样矩形的交集；换算成封面图上的归一化区域后，把相交的亮度格按面积权重收进 samples */
  function vnInkSampleCover(entry, r, ix, samples) {
    var g = VN_INK_G, grid = entry.grid;
    var iw = r.width, ih = r.height;
    var asp = entry.aspect || 1;
    var dw = iw, dh = ih, ox = 0, oy = 0;
    if (iw / ih > asp) { dw = ih * asp; ox = (iw - dw) / 2; }
    else if (iw / ih < asp) { dh = iw / asp; oy = (ih - dh) / 2; }
    var nx0 = Math.max(0, Math.min(1, (ix.left - r.left - ox) / dw));
    var nx1 = Math.max(0, Math.min(1, (ix.right - r.left - ox) / dw));
    var ny0 = Math.max(0, Math.min(1, (ix.top - r.top - oy) / dh));
    var ny1 = Math.max(0, Math.min(1, (ix.bottom - r.top - oy) / dh));
    if (!(nx1 > nx0) || !(ny1 > ny0)) return;
    var fx0 = nx0 * g, fx1 = nx1 * g, fy0 = ny0 * g, fy1 = ny1 * g;
    var x0 = Math.floor(fx0), x1 = Math.min(g, Math.ceil(fx1));
    var y0 = Math.floor(fy0), y1 = Math.min(g, Math.ceil(fy1));
    var cellW = ((ix.right - ix.left) / ((fx1 - fx0) || 1)) * ((ix.bottom - ix.top) / ((fy1 - fy0) || 1));
    for (var y = y0; y < y1; y++) {
      var cy = Math.min(y + 1, fy1) - Math.max(y, fy0);
      if (cy <= 0) continue;
      for (var x = x0; x < x1; x++) {
        var cx = Math.min(x + 1, fx1) - Math.max(x, fx0);
        if (cx <= 0) continue;
        samples.push({ lum: grid[y * g + x], w: cx * cy * cellW });
      }
    }
  }
  /* 每轮取样先把画面里所有封面矩形量一遍（只量一次，给所有文字按钮共用，避免每个按钮都强制回一次布局）；
     封面节点表只在换页 / 墙面重排时重建，不再每轮 querySelectorAll 全墙 */
  function vnInkCollect() {
    var view = document.getElementById('view-albums');
    if (!view) return [];
    var g1 = view.querySelector('#albums-grid'), g2 = view.querySelector('#albums-grid2');
    var first = g1 && g1.firstElementChild;
    var count = (g1 ? g1.children.length : 0) + '|' + (g2 ? g2.children.length : 0) + '|' + ((typeof currentView !== 'undefined') ? currentView : '');
    if (!vnInkEls || vnInkElsFirst !== first || vnInkElsCount !== count) {
      vnInkEls = view.querySelectorAll('#albums-grid .ac-cover, #albums-grid2 .ac-cover, #albums-grid .wall-filler, #albums-grid2 .wall-filler');
      vnInkElsFirst = first;
      vnInkElsCount = count;
    }
    var els = vnInkEls;
    var vw = window.innerWidth, vh = window.innerHeight;
    var list = [];
    for (var i = 0; i < els.length; i++) {
      var r = els[i].getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (r.right <= 0 || r.left >= vw || r.bottom <= 0 || r.top >= vh) continue;
      var url = vnInkUrl(els[i]);
      list.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, url: url, entry: url ? vnInkCover(url) : null });
    }
    return list;
  }
  /* 取样矩形覆盖到的墙面亮度分布：逐张相交封面把亮度格按面积权重收进来，未覆盖的部分按深底算；
     返回加权 15% / 85% 分位数（最暗/最亮的一批格子），用来分别评估白字和深墨字最差处的对比度 */
  function vnInkProbe(rect, items) {
    var total = Math.max(1, rect.width * rect.height);
    var samples = [], weight = 0;
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      if (r.right <= rect.left || r.left >= rect.right || r.bottom <= rect.top || r.top >= rect.bottom) continue;
      var ix = {
        left: Math.max(r.left, rect.left), right: Math.min(r.right, rect.right),
        top: Math.max(r.top, rect.top), bottom: Math.min(r.bottom, rect.bottom)
      };
      var w = (ix.right - ix.left) * (ix.bottom - ix.top);
      if (w <= 0) continue;
      var entry = r.entry;
      if (entry && entry.state === 'ok') {
        vnInkSampleCover(entry, r, ix, samples);
      } else {
        samples.push({ lum: entry && entry.state === 'fail' ? 0.4 : 0.45, w: w });
      }
      weight += w;
      if (weight >= total) break;
    }
    if (weight < total) samples.push({ lum: VN_INK_GAP, w: total - weight });
    samples.sort(function (a, b) { return a.lum - b.lum; });
    var totalW = 0;
    for (var k = 0; k < samples.length; k++) totalW += samples[k].w;
    function quantile(q) {
      var acc = 0, target = totalW * q;
      for (var k = 0; k < samples.length; k++) {
        acc += samples[k].w;
        if (acc >= target) return samples[k].lum;
      }
      return samples.length ? samples[samples.length - 1].lum : 0.4;
    }
    return { p15: quantile(0.15), p85: quantile(0.85) };
  }
  function vnInkTargets() {
    var toolsEl = document.getElementById('vn-imm-tools');
    var volEl = document.getElementById('vn-imm-vol');
    return body.classList.contains('immersive')
      && !body.classList.contains('immersive-peek')
      && body.classList.contains('vn-ink-live')
      && (immNav.classList.contains('show')
        || (toolsEl && toolsEl.classList.contains('show'))
        || (volEl && volEl.classList.contains('show')));
  }
  /* 对比度（WCAG 相对亮度）：白字看最亮的 15% 格子，深墨字看最暗的 15% 格子，取最差处更立得住的那一种；
     两边差距不足 6% 时保持现状，避免在明暗交界来回闪 */
  function vnInkLin(v) { v = Math.max(0, Math.min(1, v)); return Math.pow(v, 2.2); }
  var VN_INK_DARK_LIN = Math.pow(0.075, 2.2);   /* 深墨字 ≈ 纸面墨色 #16150f 档 */
  function vnInkApply(t, stat) {
    if (!(t.el instanceof Element) || !t.el.isConnected) return;
    if (t.l15 < 0) { t.l15 = stat.p15; t.l85 = stat.p85; }
    else { t.l15 += (stat.p15 - t.l15) * 0.35; t.l85 += (stat.p85 - t.l85) * 0.35; }
    var cWhite = 1.05 / (vnInkLin(t.l85) + 0.05);
    var cDark = (vnInkLin(t.l15) + 0.05) / (VN_INK_DARK_LIN + 0.05);
    if (!t.dark && cDark > cWhite * 1.06) t.dark = true;
    else if (t.dark && cWhite > cDark * 1.06) t.dark = false;
    t.el.classList.toggle('vn-ink-dark', t.dark);
  }
  function vnInkRun() {
    vnInkTimer = 0;
    if (!vnInkTargets()) return;
    var t0 = performance.now();
    /* 只量「看得见且落在窗口内」的按钮，再共用同一份封面矩形表逐个取样 */
    var boxes = [];
    for (var i = 0; i < vnInkTabs.length; i++) {
      var t = vnInkTabs[i];
      if (!(t.el instanceof Element) || !t.el.isConnected) continue;
      var r = t.el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
      boxes.push({ t: t, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } });
    }
    if (boxes.length) {
      var items = vnInkCollect();
      for (var j = 0; j < boxes.length; j++) {
        vnInkApply(boxes[j].t, vnInkProbe(boxes[j].rect, items));
      }
    }
    /* 自适应退避：本轮取样耗时长就拉长下一轮间隔，宁可换色慢半拍，也不跟墙面漂移抢主线程 */
    var cost = performance.now() - t0;
    vnInkDelay = Math.max(VN_INK_MIN_MS, Math.min(VN_INK_MAX_MS, cost * 16));
    if (vnInkTargets()) vnInkTimer = setTimeout(vnInkRun, vnInkDelay);
  }
  function vnInkKick() {
    if (vnInkTimer || !vnInkTargets()) return;
    vnInkDelay = VN_INK_MIN_MS;
    vnInkTimer = setTimeout(vnInkRun, 0);
  }

  /* 沉浸态键盘循环切换：Ctrl+Tab / Ctrl+Shift+Tab（不增加界面控件） */
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab')) return;
    if (typeof __imm === 'undefined' || !__imm.on) return;
    if (document.body.classList.contains('card-open') || document.body.classList.contains('expanded')) return;
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
    const paper = document.getElementById('album-paper');
    if (paper && !paper.classList.contains('hidden')) return;
    const fo = document.getElementById('flow-overview');
    if (fo && !fo.classList.contains('hidden')) return;
    if (document.querySelector('#vn-palette.open')) return;
    const canWall = typeof albumsIsWall === 'function' && albumsIsWall();
    const cycle = canWall ? ['flow', 'albums', 'collection'] : ['flow', 'collection'];
    const cur = cycle.indexOf(currentView);
    if (cur < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? -1 : 1;
    switchView(cycle[(cur + step + cycle.length) % cycle.length]);
  }, true);

  /* ======================================================================
     2 · 搜索：右上角胶囊 → ⌘K 面板（歌曲 + 专辑）
     ====================================================================== */
  const searchBtn = document.createElement('button');
  searchBtn.id = 'vn-search';
  searchBtn.className = 'vn-search';
  searchBtn.type = 'button';
  searchBtn.setAttribute('aria-label', '搜索');
  searchBtn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6 14 14"/></svg>';
  const tb = $('#titlebar');
  const immBtn = $('#btn-immersive');
  if (tb && immBtn) tb.insertBefore(searchBtn, immBtn);

  const pal = document.createElement('div');
  pal.id = 'vn-palette';
  pal.innerHTML =
    '<div class="vn-pal-box" role="dialog" aria-label="搜索">' +
      '<div class="vn-pal-inrow">' +
        '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6 14 14"/></svg>' +
        '<input id="vn-pal-input" type="text" placeholder="搜索歌曲、专辑或歌手…" autocomplete="off" spellcheck="false">' +
      '</div>' +
      '<div id="vn-pal-results"></div>' +
      '<div class="vn-pal-foot"><span><b>↑↓</b>选择</span><span><b>Enter</b>打开</span><span><b>Esc</b>关闭</span></div>' +
    '</div>';
  body.appendChild(pal);
  const palInput = $('#vn-pal-input', pal);
  const palResults = $('#vn-pal-results', pal);
  let palItems = [];
  let palSel = 0;

  function palHi() {
    palItems.forEach((it, i) => it.el.classList.toggle('sel', i === palSel));
    const cur = palItems[palSel];
    if (cur && cur.el.scrollIntoView) cur.el.scrollIntoView({ block: 'nearest' });
  }

  function palRun(idx) {
    const it = palItems[idx];
    if (!it) return;
    palClose();
    if (it.kind === 'album') {
      const al = it.payload.al;
      const key = al && al.key != null ? String(al.key) : '';
      const wasFlow = (typeof currentView !== 'undefined' && currentView === 'flow');
      try { if (typeof expanded !== 'undefined' && expanded) toggleExpanded(false); } catch (e) {}
      try { if (typeof closeFlowFocus === 'function') closeFlowFocus(); } catch (e) {}
      try {
        if (wasFlow) {
          if (typeof flowFlipKey !== 'undefined' && flowFlipKey && typeof closeFlowCard === 'function') closeFlowCard(true);
          const panel = $('#flow-album');
          if (panel && !panel.classList.contains('hidden') && typeof closeFlowAlbum === 'function') closeFlowAlbum();
        }
      } catch (e) {}
      const keepScope = wasFlow && (typeof flowScope !== 'undefined') && flowScope !== 'all';
      try { switchView('flow', keepScope ? { keepFlowScope: true } : undefined); } catch (e) {}
      let list = [];
      try { list = flowAlbums() || []; } catch (e) { list = []; }
      let i = key ? list.findIndex(a => String(a.key) === key) : -1;
      if (i < 0) i = Math.min(Math.max(0, list.length - 1), Math.max(0, Number(it.payload.i) || 0));
      try { flowAlbumIndex = i; flowPos = i; } catch (e) {}
      try { renderFlow(); } catch (e) {}
      const target = list[i] || al;
      setTimeout(() => { try { openFlowAlbum(target); } catch (e) {} }, 80);
    } else if (it.kind === 'track') {
      try { playFromLibrary(it.payload.i); } catch (e) { console.warn('[vision] play', e); }
    }
  }

  function palRender(q) {
    q = (q || '').trim().toLowerCase();
    palResults.innerHTML = '';
    palItems = [];
    palSel = 0;

    const albums = (typeof flowAlbums === 'function' ? flowAlbums() : []) || [];
    const lib = (typeof library !== 'undefined' && library) ? library : [];
    const aHit = [];
    const tHit = [];
    if (!q) {
      albums.slice(0, 6).forEach((al, i) => aHit.push({ i, al }));
    } else {
      albums.forEach((al, i) => {
        const hay = ((al.name || '') + ' ' + (al.artist || '')).toLowerCase();
        if (hay.indexOf(q) >= 0) aHit.push({ i, al });
      });
      lib.forEach((t, i) => {
        const hay = ((t.title || '') + ' ' + (t.artist || '') + ' ' + (t.album || '')).toLowerCase();
        if (hay.indexOf(q) >= 0) tHit.push({ i, t });
      });
    }

    function push(kind, payload, thumb, title, sub, tag) {
      const el = document.createElement('div');
      el.className = 'vn-pal-item';
      const th = document.createElement('div');
      th.className = 'vn-pal-thumb';
      if (thumb) th.style.backgroundImage = 'url("' + String(thumb).replace(/"/g, '\\"') + '")';
      const tx = document.createElement('div');
      tx.className = 'vn-pal-txt';
      const a = document.createElement('div'); a.className = 'vn-pal-tt'; a.textContent = title || '—';
      const b = document.createElement('div'); b.className = 'vn-pal-st'; b.textContent = sub || '';
      tx.appendChild(a); tx.appendChild(b);
      el.appendChild(th); el.appendChild(tx);
      if (tag) { const tg = document.createElement('span'); tg.className = 'vn-pal-tag'; tg.textContent = tag; el.appendChild(tg); }
      const idx = palItems.length;
      palItems.push({ kind, payload, el });
      el.addEventListener('click', () => palRun(idx));
      el.addEventListener('mousemove', () => { if (palSel !== idx) { palSel = idx; palHi(); } });
      palResults.appendChild(el);
    }

    function section(label) {
      const d = document.createElement('div');
      d.className = 'vn-pal-sec';
      d.textContent = label;
      palResults.appendChild(d);
    }

    if (aHit.length) {
      section(q ? '专辑 · ' + aHit.length : '专辑');
      aHit.slice(0, 30).forEach(x => {
        const y = (typeof albumReleaseYear === 'function' ? albumReleaseYear(x.al) : '');
        push('album', { i: x.i, al: x.al }, x.al.cover, x.al.name, (x.al.artist || '') + (y ? ' · ' + y : ''), '');
      });
    }
    if (tHit.length) {
      section('歌曲 · ' + tHit.length);
      tHit.slice(0, 40).forEach(x => push('track', { i: x.i, t: x.t }, x.t.cover || x.t.artwork, x.t.title, (x.t.artist || '') + (x.t.album ? ' — ' + x.t.album : ''), ''));
    }
    if (!aHit.length && !tHit.length) {
      const d = document.createElement('div');
      d.className = 'vn-pal-empty';
      d.textContent = q ? '没有找到「' + q + '」' : '音乐库还是空的';
      palResults.appendChild(d);
    }
    palHi();
  }

  function palOpen() {
    pal.classList.add('open');
    palInput.value = '';
    palRender('');
    requestAnimationFrame(() => { try { palInput.focus(); } catch (e) {} });
  }
  function palClose() { pal.classList.remove('open'); }
  palInput.addEventListener('input', () => palRender(palInput.value));
  pal.addEventListener('mousedown', (e) => { if (e.target === pal) palClose(); });
  searchBtn.addEventListener('click', palOpen);

  /* ======================================================================
     3 · 封面流底部字幕 + 索引刻度尺：不用一张一张翻，拖一下就能跨几十张
     ====================================================================== */
  const viewFlow = $('#view-flow');
  const cap = document.createElement('div');
  cap.id = 'vn-cap';
  cap.innerHTML = '<b></b><span></span>';
  const capT = cap.querySelector(':scope > b');
  const capS = cap.querySelector(':scope > span');
  const rail = document.createElement('div');
  rail.id = 'vn-rail';
  rail.innerHTML = '<div class="vn-rail-tip"></div><div class="vn-rail-track"><div class="vn-rail-ticks"></div><i class="vn-rail-knob"></i></div>';
  cap.appendChild(rail);
  if (viewFlow) viewFlow.appendChild(cap);
  const railTip = rail.querySelector('.vn-rail-tip');
  const railTrack = rail.querySelector('.vn-rail-track');
  const railTicks = rail.querySelector('.vn-rail-ticks');
  let vnRailKey = '';
  let vnRailCount = 0;

  function capArtist() {
    try {
      if (typeof flowAlbums === 'function' && typeof flowAlbumIndex === 'number') {
        const al = flowAlbums()[flowAlbumIndex];
        if (al && al.artist) return String(al.artist).trim();
      }
    } catch (err) {}
    return String(capS ? capS.textContent : '').split(' · ')[0].trim();
  }
  /* 封面流正展示的专辑如果就是正在播放的这张专辑，第一行显示当前曲名；
     暂停、停止或浏览到别的专辑时仍显示专辑名 */
  function capPlayingTitle() {
    try {
      if (typeof isPaused !== 'function' || isPaused()) return '';
      if (typeof queue === 'undefined' || !queue || typeof playIndex !== 'number' || playIndex < 0) return '';
      const track = queue[playIndex];
      const title = track && String(track.title || '').trim();
      if (!title) return '';
      const al = (typeof flowAlbums === 'function') ? flowAlbums()[Number(flowAlbumIndex) || 0] : null;
      if (!al) return '';
      const list = Array.isArray(al.tracks) ? al.tracks : [];
      const tid = track.id != null ? String(track.id) : '';
      const tpath = track.path ? String(track.path) : '';
      const hit = list.some((x) => x && (
        (tid && x.id != null && String(x.id) === tid)
        || (tpath && x.path && String(x.path) === tpath)
      ));
      if (hit) return title;
      const tAlbum = String(track.album || '').trim();
      const aName = String(al.name || '').trim();
      if (tAlbum && aName && tAlbum === aName) {
        const tArtist = String(track.artist || '').trim();
        const aArtist = String(al.artist || '').trim();
        if (!tArtist || !aArtist || tArtist === aArtist) return title;
      }
    } catch (err) {}
    return '';
  }
  function syncCap() {
    const t = $('#flow-title');
    const a = $('#flow-artist');
    if (capT) {
      const playingTitle = capPlayingTitle();
      capT.textContent = playingTitle || (t ? t.textContent : '');
    }
    if (capS) {
      capS.textContent = a ? a.textContent : '';
      let has = false;
      try {
        const name = capArtist();
        has = !!(name && typeof artistExists === 'function' && artistExists(name));
      } catch (err) {}
      capS.classList.toggle('artist-link', has);
    }
  }
  const capMo = new MutationObserver(syncCap);
  ['#flow-title', '#flow-artist'].forEach(s => { const el = $(s); if (el) capMo.observe(el, { childList: true, characterData: true, subtree: true }); });
  syncCap();
  /* 点封面流底部：专辑名进入歌词页；艺人行有本地曲库时直接跳转 Artist 歌手页 */
  cap.addEventListener('click', (e) => {
    if (e.target.closest('#vn-rail')) return;
    if (document.body.classList.contains('card-open')) return;
    if (typeof currentView !== 'undefined' && currentView !== 'flow') return;
    try {
      if (typeof expanded !== 'undefined' && expanded) return;
      if (e.target.closest('#vn-cap > span')) {
        e.stopPropagation();
        const name = capArtist();
        if (name && typeof artistExists === 'function' && artistExists(name) && typeof openArtist === 'function') openArtist(name);
        return;
      }
      if (typeof expandedTrack === 'function' ? !expandedTrack() : !((typeof queue !== 'undefined' && queue[playIndex]) || (typeof library !== 'undefined' && library[flowIndex]))) return;
      if (typeof toggleExpanded === 'function') toggleExpanded(true);
      /* 常态下点专辑名：进歌词页的同时进入沉浸模式 */
      if (typeof window.__immOpen === 'function' && !document.body.classList.contains('immersive')) window.__immOpen();
    } catch (err) {}
  });

  function vnRailAlbums() {
    try { return (typeof flowAlbums === 'function' ? flowAlbums() : []) || []; } catch (e) { return []; }
  }

  function vnRailPlaying() {
    try { return typeof audio !== 'undefined' && !!audio && !audio.paused && !audio.ended; } catch (e) { return false; }
  }

  /* 刻度间距约 8px：收起态 360px 最多 45 格，长按展开后 880px 最多 118 格；
     专辑数不超过上限时仍是一张专辑一根刻度 */
  const VN_RAIL_MAX_COLLAPSED = 45;
  const VN_RAIL_MAX_EXPANDED = 118;
  function vnRailTickCount(n, expanded) {
    if (n <= VN_RAIL_MAX_COLLAPSED) return n;
    return expanded ? Math.min(n, VN_RAIL_MAX_EXPANDED) : VN_RAIL_MAX_COLLAPSED;
  }
  function vnRailTickForAlbum(idx, m, n) {
    return m > 1 ? Math.round(idx * (m - 1) / Math.max(1, n - 1)) : 0;
  }
  /* 长刻度以刻度尺中心（专辑中心线）为轴左右对称，间隔约等于每 10 张专辑 */
  function vnRailMajorTicks(n, m) {
    const set = new Set();
    if (m <= 1) { set.add(0); return set; }
    const step = Math.max(1, Math.round(m * 10 / Math.max(1, n)));
    if (step >= m - 1) { set.add(0); set.add(m - 1); return set; }
    const c = (m - 1) / 2;
    const lo = Math.floor(c), hi = Math.ceil(c);
    const kMax = Math.floor(lo / step);
    for (let k = 0; k <= kMax; k++) {
      const a = lo - k * step, b = hi + k * step;
      if (a >= 0 && a < m) set.add(a);
      if (b >= 0 && b < m) set.add(b);
    }
    return set;
  }

  function vnRailSync() {
    const albums = vnRailAlbums();
    const n = albums.length;
    if (!n) { cap.style.visibility = 'hidden'; return; }
    cap.style.visibility = '';
    const expanded = n > VN_RAIL_MAX_COLLAPSED && rail.classList.contains('expanded');
    const m = vnRailTickCount(n, expanded);
    const key = n + '|' + m;
    if (key !== vnRailKey) {
      vnRailKey = key;
      railTicks.innerHTML = '';
      const frag = document.createDocumentFragment();
      const majors = vnRailMajorTicks(n, m);
      for (let t = 0; t < m; t++) {
        const tick = document.createElement('i');
        if (majors.has(t)) tick.className = 'major';
        frag.appendChild(tick);
      }
      railTicks.appendChild(frag);
      railTicks.style.gridTemplateColumns = `repeat(${m}, 1fr)`;
    }
    vnRailCount = n;
    let idx = 0;
    try { idx = Math.max(0, Math.min(n - 1, Number(flowAlbumIndex) || 0)); } catch (e) {}
    const active = vnRailTickForAlbum(idx, m, n);
    /* 竖条吸附到当前刻度的中心，而不是浮在两格之间 */
    rail.style.setProperty('--p', m > 0 ? ((active + 0.5) / m).toFixed(5) : '0');
    if (railTicks.children.length === m) {
      for (let t = 0; t < m; t++) railTicks.children[t].classList.toggle('on', t === active);
    }
    rail.classList.toggle('playing', vnRailPlaying());
    if (!rail.classList.contains('dragging') && !rail._hover) railTip.classList.remove('on');
    try { syncCap(); } catch (err) {}
  }

  /* 轨道始终以窗口中线居中展开；用目标宽度换算指针位置，避免展开过渡期刻度尺跳动 */
  function vnRailMetrics() {
    const expanded = vnRailCount > VN_RAIL_MAX_COLLAPSED && rail.classList.contains('expanded');
    const vw = window.innerWidth || 1600;
    const capW = Math.min(560, vw * 0.82);
    const width = expanded ? Math.min(880, vw * 0.92) : Math.min(360, capW);
    return { width, left: (vw - width) / 2, expanded };
  }

  function vnRailIdxAt(clientX) {
    const { left, width } = vnRailMetrics();
    const f = Math.max(0, Math.min(1, (clientX - left) / Math.max(1, width)));
    return Math.round(f * Math.max(0, vnRailCount - 1));
  }

  /* 长按展开后：以按下时的当前专辑为锚点，按相对位移换算索引；
     不按变宽后的轨道重新取指针下的位置，所以展开瞬间不会跳到别的专辑 */
  function vnRailExpandedIdxAt(clientX) {
    const full = Math.max(0, vnRailCount - 1);
    if (full < 1) return 0;
    const base = Math.max(0, Math.min(full, Number(rail._anchorIdx) || 0));
    const { width } = vnRailMetrics();
    const dx = clientX - (Number(rail._anchorX) || 0);
    const delta = Math.round(dx / Math.max(1, width) * full);
    return Math.max(0, Math.min(full, base + delta));
  }

  function vnRailGo(idx) {
    if (typeof expanded !== 'undefined' && expanded) return;
    if (document.body.classList.contains('card-open')) return;
    const ov = $('#flow-overview'); if (ov && !ov.classList.contains('hidden')) return;
    const albums = vnRailAlbums();
    const n = albums.length;
    if (!n) return;
    idx = Math.max(0, Math.min(n - 1, idx | 0));
    let cur = 0;
    try { cur = Number(flowAlbumIndex) || 0; } catch (e) {}
    if (idx === cur) return;
    try { if (typeof closeFlowFocus === 'function') closeFlowFocus(); } catch (e) {}
    try { if (typeof flowFlipKey !== 'undefined' && flowFlipKey && typeof closeFlowCard === 'function') closeFlowCard(true); } catch (e) {}
    try {
      const panel = $('#flow-album');
      if (panel && !panel.classList.contains('hidden') && typeof closeFlowAlbum === 'function') closeFlowAlbum();
    } catch (e) {}
    try {
      flowAlbumIndex = idx; flowPos = idx;
      if (typeof renderFlow === 'function') renderFlow();
    } catch (e) { console.warn('[vision] rail go', e); }
  }

  function vnRailTipShow(idx) {
    const albums = vnRailAlbums();
    const a = albums[idx];
    if (!a) { railTip.classList.remove('on'); return; }
    railTip.innerHTML = '';
    const b = document.createElement('b'); b.textContent = a.name || '';
    const s = document.createElement('span'); s.textContent = (idx + 1) + ' / ' + albums.length;
    railTip.appendChild(b); railTip.appendChild(s);
    railTip.classList.add('on');
    const n = albums.length;
    const { width: tw, expanded } = vnRailMetrics();
    /* 提示也吸附到对应刻度的中心 */
    const m = vnRailTickCount(n, expanded);
    const t = vnRailTickForAlbum(idx, m, n);
    const f = m > 0 ? (t + 0.5) / m : 0;
    railTip.style.left = Math.max(46, Math.min(Math.max(46, tw - 46), f * tw)) + 'px';
  }

  const railEnd = (e) => {
    if (!rail._drag) return;
    clearRailHold();
    rail._drag = false;
    rail.classList.remove('dragging');
    try { railTrack.releasePointerCapture(e.pointerId); } catch (err) {}
    if (rail._pending == null) rail._pending = vnRailIdxAt(rail._lastX);
    const finalIdx = rail._pending;
    rail._pending = null;
    if (rail._expanded) {
      rail._expanded = false;
      rail.classList.remove('expanded');
      try { vnRailSync(); } catch (err) {}
    }
    if (finalIdx != null) { try { vnRailGo(finalIdx); } catch (err) {} }
    clearTimeout(rail._tipTimer);
    rail._tipTimer = setTimeout(() => { if (!rail._drag && !rail._hover) railTip.classList.remove('on'); }, 900);
  };
  const clearRailHold = () => {
    if (rail._holdTimer) { clearTimeout(rail._holdTimer); rail._holdTimer = 0; }
  };
  const railExpand = () => {
    if (!rail._drag || rail._moved || rail._expanded || vnRailCount <= VN_RAIL_MAX_COLLAPSED) return;
    rail._expanded = true;
    rail.classList.add('expanded');
    try { vnRailSync(); } catch (err) {}
    /* 展开瞬间保持当前专辑不跳：记下按下的位置作为锚点，
       等指针真正移动后再从当前专辑开始相对偏移 */
    let cur = 0;
    try { cur = Math.max(0, Math.min(vnRailCount - 1, Number(flowAlbumIndex) || 0)); } catch (err) {}
    rail._anchorX = rail._lastX;
    rail._anchorIdx = cur;
    rail._pending = cur;
    vnRailTipShow(cur);
  };
  railTrack.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || vnRailCount < 2) return;
    e.preventDefault(); e.stopPropagation();
    clearTimeout(rail._tipTimer);
    rail.classList.add('dragging');
    rail._drag = true; rail._pending = null;
    rail._downX = e.clientX; rail._downY = e.clientY; rail._lastX = e.clientX;
    rail._moved = false;
    rail._expanded = false;
    try { railTrack.setPointerCapture(e.pointerId); } catch (err) {}
    if (vnRailCount > VN_RAIL_MAX_COLLAPSED) {
      vnRailTipShow(vnRailIdxAt(e.clientX));
      clearRailHold();
      rail._holdTimer = setTimeout(() => {
        rail._holdTimer = 0;
        if (rail._drag && !rail._moved && !rail._expanded) railExpand();
      }, 320);
    } else {
      const idx = vnRailIdxAt(e.clientX);
      rail._pending = idx;
      vnRailTipShow(idx);
      try { vnRailGo(idx); } catch (err) {}
    }
  });
  railTrack.addEventListener('pointermove', (e) => {
    if (rail._drag && !(e.buttons & 1)) { railEnd(e); return; }
    if (rail._drag) {
      rail._lastX = e.clientX;
      if (!rail._expanded) {
        if (Math.max(Math.abs(e.clientX - rail._downX), Math.abs(e.clientY - rail._downY)) > 6) {
          rail._moved = true;
          clearRailHold();
        }
        if (vnRailCount > VN_RAIL_MAX_COLLAPSED && !rail._moved) return;
      }
      const idx = rail._expanded ? vnRailExpandedIdxAt(e.clientX) : vnRailIdxAt(e.clientX);
      if (idx !== rail._pending) {
        rail._pending = idx;
        vnRailTipShow(idx);
        if (!rail._raf) {
          rail._raf = requestAnimationFrame(() => {
            rail._raf = 0;
            if (rail._drag && rail._pending != null) vnRailGo(rail._pending);
          });
        }
      }
      return;
    }
    railTipShowHover(e);
  });
  let railHoverRaf = 0;
  function railTipShowHover(e) {
    if (railHoverRaf) return;
    const x = e.clientX;
    railHoverRaf = requestAnimationFrame(() => {
      railHoverRaf = 0;
      vnRailTipShow(vnRailIdxAt(x));
    });
  }
  railTrack.addEventListener('pointerup', railEnd);
  railTrack.addEventListener('pointercancel', railEnd);
  railTrack.addEventListener('lostpointercapture', railEnd);
  window.addEventListener('blur', () => { if (rail._drag) railEnd({ pointerId: -1 }); });
  railTrack.addEventListener('pointerenter', () => { rail._hover = true; });
  railTrack.addEventListener('pointerleave', () => {
    rail._hover = false;
    clearTimeout(rail._tipTimer);
    if (!rail._drag) rail._tipTimer = setTimeout(() => { if (!rail._drag && !rail._hover) railTip.classList.remove('on'); }, 300);
  });
  railTrack.addEventListener('wheel', (e) => {
    if (vnRailCount < 2) return;
    e.preventDefault(); e.stopPropagation();
    let cur = 0; try { cur = Number(flowAlbumIndex) || 0; } catch (err) {}
    const d = (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX) > 0 ? 1 : -1;
    vnRailGo(cur + d);
    if (railTip.classList.contains('on')) vnRailTipShow(Math.max(0, Math.min(vnRailCount - 1, cur + d)));
  }, { passive: false });

  /* 播放中竖条保持常驻（只是光晕稍柔，见 CSS）；悬停/拖动时恢复全亮 */
  if (typeof audio !== 'undefined' && audio) {
    ['play', 'playing', 'pause', 'ended', 'emptied', 'error'].forEach((ev) => {
      audio.addEventListener(ev, () => {
        try { rail.classList.toggle('playing', vnRailPlaying()); } catch (e) {}
        try { syncCap(); } catch (e) {}
      });
    });
  }

  /* 每次 renderFlow 之后同步刻度尺与字幕 */
  if (typeof window.renderFlow === 'function') {
    const _origRenderFlow = window.renderFlow;
    window.renderFlow = function () {
      const r = _origRenderFlow.apply(this, arguments);
      try { vnRailSync(); } catch (e) {}
      return r;
    };
  }

  /* ======================================================================
     4 · 底栏：紧凑工具菜单 + parallel 音量条 + 播放队列抽屉
     ====================================================================== */
  const pRight = $('#player .p-right');

  const menu = document.createElement('div');
  menu.id = 'vn-menu';
  body.appendChild(menu);

  function menuItem(label, sub, run) {
    const b = document.createElement('button');
    b.type = 'button';
    const s1 = document.createElement('span'); s1.textContent = label;
    b.appendChild(s1);
    if (sub) { const s2 = document.createElement('span'); s2.className = 'vn-k'; s2.textContent = sub; b.appendChild(s2); }
    b.addEventListener('click', (e) => { e.stopPropagation(); try { run(); } catch (err) { console.warn('[vision] menu', err); } menuClose(); });
    menu.appendChild(b);
  }

  function menuOpen() {
    menu.innerHTML = '';
    closeQueuePanel();
    const favBtn = $('#btn-fav');
    const favOn = favBtn && favBtn.classList.contains('on');
    menuItem(favOn ? '取消收藏' : '收藏', '', () => favBtn && favBtn.click());
    menuItem('桌面歌词', '', () => { const b = $('#btn-lyrics'); if (b) b.click(); });
    menuItem('均衡器', '', () => { const b = $('#btn-eq'); if (b) b.click(); });
    menuItem('迷你播放器', '', () => { const b = $('#btn-mini'); if (b) b.click(); });
    menuItem('展开播放页', '', () => { const b = $('#btn-expand'); if (b) b.click(); });
    const immOn = !!(window.__imm && window.__imm.on);
    menuItem(immOn ? '退出沉浸' : '沉浸模式', '', () => {
      if (window.__imm && window.__imm.on) window.__immClose(); else if (window.__immOpen) window.__immOpen();
    });
    const colorOn = (typeof flowColorOrderOn === 'function') ? flowColorOrderOn() : (settings.flowColorOrder === true);
    menuItem('按色谱排序', colorOn ? '开' : '关', () => {
      if (typeof applyFlowColorOrderSetting === 'function') applyFlowColorOrderSetting(!colorOn);
      else { settings.flowColorOrder = !colorOn; if (window.api && window.api.setSettings) window.api.setSettings(settings); }
    });
    menu.classList.add('open');
  }
  function menuClose() { menu.classList.remove('open'); }

  /* ---- Apple Music 风播放队列抽屉：点 parallel 打开 ---- */
  const queuePanel = document.createElement('aside');
  queuePanel.id = 'vn-queue';
  queuePanel.setAttribute('aria-hidden', 'true');
  queuePanel.innerHTML =
    '<header class="vnq-head">' +
      '<div class="vnq-heading"><h3>接下来</h3></div>' +
      '<span id="vnq-count" class="vnq-count"></span>' +
      '<button id="vnq-close" type="button" aria-label="收起播放列表"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg></button>' +
    '</header>' +
    '<div class="vnq-tools">' +
      '<div id="vnq-modes" class="vnq-modes" role="group" aria-label="播放模式">' +
        '<button type="button" class="vnq-mode" data-mode="order" aria-pressed="false">顺序</button>' +
        '<button type="button" class="vnq-mode" data-mode="one" aria-pressed="false">单曲</button>' +
        '<button type="button" class="vnq-mode" data-mode="album" aria-pressed="false">循环</button>' +
        '<button type="button" class="vnq-mode" data-mode="shuffle" aria-pressed="false">随机</button>' +
      '</div>' +
    '</div>' +
    '<div id="vnq-list" class="vnq-list"></div>' +
    '<div id="vnq-empty" class="vnq-empty"><b>播放列表还是空的</b><span>从封面流选一张专辑开始播放</span></div>';
  body.appendChild(queuePanel);
  const qList = $('#vnq-list', queuePanel);
  const qCount = $('#vnq-count', queuePanel);
  const qEmpty = $('#vnq-empty', queuePanel);
  const qModes = $('#vnq-modes', queuePanel);
  const VNQ_GRIP = '<svg viewBox="0 0 10 14" fill="currentColor" aria-hidden="true"><circle cx="3" cy="2.5" r="1.05"/><circle cx="7" cy="2.5" r="1.05"/><circle cx="3" cy="7" r="1.05"/><circle cx="7" cy="7" r="1.05"/><circle cx="3" cy="11.5" r="1.05"/><circle cx="7" cy="11.5" r="1.05"/></svg>';
  const VNQ_X = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
  let qDragFrom = -1;
  let qDragEndGuard = 0;
  function clearQueueDropMarks() {
    qList.querySelectorAll('.drop-before, .drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
  }
  if (qModes) {
    qModes.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('.vnq-mode');
      if (!b) return;
      e.stopPropagation();
      if (window.__playbackMode && typeof window.__playbackMode.set === 'function') window.__playbackMode.set(b.dataset.mode);
    });
  }

  function qFmt(sec) {
    if (!isFinite(sec) || sec <= 0) return '';
    return Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
  }
  function centerQueueRow(row, smooth) {
    if (!row || !qList || qList.hidden) return;
    const top = Math.max(0, row.offsetTop - qList.clientHeight / 2 + row.offsetHeight / 2);
    if (smooth && qList.scrollTo) qList.scrollTo({ top, behavior: 'smooth' });
    else qList.scrollTop = top;
  }
  function renderQueuePanel(keepScroll) {
    if (!qList) return;
    const q = (typeof queue !== 'undefined' && Array.isArray(queue)) ? queue : [];
    const idx = (typeof playIndex !== 'undefined') ? playIndex : -1;
    const mode = (window.__playbackMode && typeof window.__playbackMode.get === 'function')
      ? window.__playbackMode.get()
      : (typeof playMode !== 'undefined' ? playMode : 'order');
    if (qModes) qModes.querySelectorAll('.vnq-mode').forEach(b => {
      const on = b.dataset.mode === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const keepTop = keepScroll ? qList.scrollTop : 0;
    qList.innerHTML = '';
    if (qCount) qCount.textContent = q.length ? q.length + ' 首' : '';
    qEmpty.hidden = q.length > 0;
    qList.hidden = q.length === 0;
    if (!q.length) return;
    let curRow = null;
    q.forEach((t, i) => {
      const b = document.createElement('div');
      b.className = 'vnq-row' + (i === idx ? ' playing' : '');
      b.dataset.idx = String(i);
      b.setAttribute('role', 'button');
      b.tabIndex = 0;
      b.draggable = true;
      const grip = document.createElement('span'); grip.className = 'vnq-grip'; grip.setAttribute('aria-hidden', 'true'); grip.innerHTML = VNQ_GRIP;
      const lead = document.createElement('span'); lead.className = 'vnq-lead';
      if (i === idx) lead.innerHTML = '<span class="vnq-bars"><i></i><i></i><i></i></span>';
      else lead.textContent = String(i + 1).padStart(2, '0');
      const art = document.createElement('span'); art.className = 'vnq-art';
      const cov = t.cover || t.artwork;
      if (cov) art.style.backgroundImage = 'url("' + cov + '")';
      else art.style.background = (typeof coverBg === 'function') ? coverBg(t) : '#d9d5cc';
      const meta = document.createElement('span'); meta.className = 'vnq-meta';
      const ti = document.createElement('span'); ti.className = 'vnq-title'; ti.textContent = t.title || '—';
      const sub = document.createElement('span'); sub.className = 'vnq-sub';
      sub.textContent = [t.artist || '', t.album || ''].filter(Boolean).join(' · ') || '—';
      meta.appendChild(ti); meta.appendChild(sub);
      const dur = document.createElement('span'); dur.className = 'vnq-dur'; dur.textContent = qFmt(t.duration || 0);
      const rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'vnq-remove'; rm.draggable = false;
      rm.setAttribute('aria-label', '从播放列表移除'); rm.innerHTML = VNQ_X;
      rm.addEventListener('mousedown', (e) => e.stopPropagation());
      rm.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.__queueEdit && typeof window.__queueEdit.remove === 'function') {
          if (window.__queueEdit.remove(i)) renderQueuePanel(true);
        }
      });
      const act = () => {
        if (Date.now() < qDragEndGuard) return;
        if (i === idx) {
          if (typeof togglePlay === 'function') togglePlay();
          return;
        }
        if (typeof queue === 'undefined' || !queue.length) return;
        playIndex = i;
        if (queue === library && typeof flowIndex !== 'undefined') flowIndex = i;
        if (typeof startTrack === 'function') startTrack(queue[i]);
        renderQueuePanel();
      };
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.closest && e.target.closest('.vnq-remove')) return;
        act();
      });
      b.addEventListener('keydown', (e) => {
        if (e.target.closest && e.target.closest('.vnq-remove')) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); }
      });
      b.addEventListener('dragstart', (e) => {
        if ((e.target.closest && e.target.closest('.vnq-remove'))) { e.preventDefault(); return; }
        qDragFrom = i;
        b.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', String(i)); } catch (err) {}
          try { e.dataTransfer.setDragImage(b, 24, 18); } catch (err) {}
        }
      });
      b.addEventListener('dragend', () => {
        qDragFrom = -1;
        qDragEndGuard = Date.now() + 160;
        b.classList.remove('dragging');
        clearQueueDropMarks();
      });
      b.addEventListener('dragover', (e) => {
        if (qDragFrom < 0) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const rect = b.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        clearQueueDropMarks();
        b.classList.add(after ? 'drop-after' : 'drop-before');
      });
      b.addEventListener('drop', (e) => {
        if (qDragFrom < 0) return;
        e.preventDefault();
        const rect = b.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        const from = qDragFrom;
        let to = i + (after ? 1 : 0);
        if (from < to) to -= 1;
        qDragFrom = -1;
        clearQueueDropMarks();
        if (to !== from && to >= 0 && window.__queueEdit && typeof window.__queueEdit.move === 'function') {
          if (window.__queueEdit.move(from, to)) { renderQueuePanel(true); return; }
        }
        renderQueuePanel(true);
      });
      b.appendChild(grip); b.appendChild(lead); b.appendChild(art); b.appendChild(meta); b.appendChild(dur); b.appendChild(rm);
      qList.appendChild(b);
      if (i === idx) curRow = b;
    });
    if (queuePanel.classList.contains('open')) {
      if (keepScroll) qList.scrollTop = keepTop;
      else requestAnimationFrame(() => centerQueueRow(curRow, false));
    }
  }
  function openQueuePanel() {
    menuClose();
    queuePanel.classList.add('open');
    queuePanel.setAttribute('aria-hidden', 'false');
    renderQueuePanel();
  }
  function closeQueuePanel() {
    queuePanel.classList.remove('open');
    queuePanel.setAttribute('aria-hidden', 'true');
  }
  function toggleQueuePanel() {
    if (queuePanel.classList.contains('open')) closeQueuePanel(); else openQueuePanel();
  }
  $('#vnq-close', queuePanel).addEventListener('click', (e) => { e.stopPropagation(); closeQueuePanel(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && queuePanel.classList.contains('open')) {
      e.preventDefault(); e.stopImmediatePropagation(); closeQueuePanel();
    }
  }, true);
  window.__vnQueue = { open: openQueuePanel, close: closeQueuePanel, toggle: toggleQueuePanel, sync: renderQueuePanel, el: queuePanel };

  /* 底栏 parallel 音量条：拖/点条身调音量，点 parallel 进播放列表，点数字开菜单，双击条身进全屏舞台 */
  try {
    if (window.ParallelVolume && typeof window.ParallelVolume.mount === 'function') {
      window.ParallelVolume.mount({
        host: pRight,
        onClick: () => {
          if (menu.classList.contains('open')) menuClose(); else menuOpen();
        },
        onQueue: toggleQueuePanel,
      });
    }
  } catch (err) { console.warn('[vision] parallel volume mount failed', err); }

  /* ======================================================================
     4b · 沉浸态隐藏式控件：右上角工具（搜索 / 沉浸切换 / 窗口键）+ 右下角音量条
     平时完全隐藏，指针靠近对应角落才浮现；不拉回整条顶栏 / 底栏。
     ====================================================================== */
  const immTools = document.createElement('div');
  immTools.id = 'vn-imm-tools';
  immTools.innerHTML =
    '<button type="button" class="vn-imm-tool vn-imm-search" aria-label="搜索">' + searchBtn.innerHTML + '</button>' +
    '<button type="button" class="vn-imm-tool vn-imm-imm" aria-label="退出沉浸">' + (immBtn ? immBtn.innerHTML : '') + '</button>' +
    '<span class="vn-imm-gap" aria-hidden="true"></span>' +
    '<button type="button" class="vn-imm-tool vn-imm-win vn-imm-min" aria-label="最小化">' + (($('#win-min') || { innerHTML: '' }).innerHTML) + '</button>' +
    '<button type="button" class="vn-imm-tool vn-imm-win vn-imm-max" aria-label="最大化">' + (($('#win-max') || { innerHTML: '' }).innerHTML) + '</button>' +
    '<button type="button" class="vn-imm-tool vn-imm-win vn-imm-close" aria-label="关闭">' + (($('#win-close') || { innerHTML: '' }).innerHTML) + '</button>';
  body.appendChild(immTools);
  const immToolBtns = {
    search: immTools.querySelector('.vn-imm-search'),
    imm: immTools.querySelector('.vn-imm-imm'),
    min: immTools.querySelector('.vn-imm-min'),
    max: immTools.querySelector('.vn-imm-max'),
    close: immTools.querySelector('.vn-imm-close'),
  };
  immToolBtns.search.addEventListener('click', (e) => { e.stopPropagation(); vnImmToolsSetShow(false); palOpen(); });
  immToolBtns.imm.addEventListener('click', (e) => { e.stopPropagation(); if (immBtn) immBtn.click(); });
  [['min', '#win-min'], ['max', '#win-max'], ['close', '#win-close']].forEach(([k, sel]) => {
    immToolBtns[k].addEventListener('click', (e) => { e.stopPropagation(); const b = $(sel); if (b) b.click(); });
  });
  /* 右上角工具按钮也参与专辑墙逐字取样换色（与悬浮导航同一套判定） */
  [immToolBtns.search, immToolBtns.imm, immToolBtns.min, immToolBtns.max].forEach(function (btn) {
    if (vnInkTabs) vnInkTabs.push({ el: btn, l15: -1, l85: -1, dark: false });
  });

  const VN_TOOLS_W = 268, VN_TOOLS_H = 66;
  const VN_VOL_W = 300, VN_VOL_H = 122;
  /* 函数声明（会被上面的 mousemove / MutationObserver 回调提前引用，靠提升工作） */
  function vnToolsZone(x, y) {
    return body.classList.contains('immersive')
      && !body.classList.contains('immersive-peek')
      && x >= window.innerWidth - VN_TOOLS_W && y <= VN_TOOLS_H;
  }
  function vnVolZone(x, y) {
    return body.classList.contains('immersive')
      && !body.classList.contains('immersive-peek')
      && x >= window.innerWidth - VN_VOL_W && y >= window.innerHeight - VN_VOL_H;
  }
  window.__vnToolZone = vnToolsZone;
  window.__vnVolZone = vnVolZone;

  /* ---- 右上角工具：抬起唤醒（刚进沉浸时先不弹，等指针离开顶部再回来才浮出） ---- */
  let vnToolsArmed = false, vnToolsHideTimer = 0;
  function vnImmToolsSetShow(show) {
    show = !!show;
    if (immTools.classList.contains('show') !== show) immTools.classList.toggle('show', show);
    if (body.classList.contains('vn-imm-tools-show') !== show) body.classList.toggle('vn-imm-tools-show', show);
    if (show) {
      try {
        if (vnInkTabs) vnInkTabs.forEach(function (t) {
          if (!t.el || !t.el.closest || !t.el.closest('#vn-imm-tools')) return;
          t.l15 = -1; t.l85 = -1; t.dark = false;
          if (t.el.classList) t.el.classList.remove('vn-ink-dark');
        });
        vnInkKick();
      } catch (e) {}
    }
  }
  function vnImmToolsHideSoon(delay) {
    clearTimeout(vnToolsHideTimer);
    vnToolsHideTimer = setTimeout(() => { vnImmToolsSetShow(false); }, typeof delay === 'number' ? delay : 800);
  }
  function vnImmToolsSyncState() {
    if (!body.classList.contains('immersive') || body.classList.contains('immersive-peek')) {
      vnToolsArmed = false;
      clearTimeout(vnToolsHideTimer);
      vnImmToolsSetShow(false);
    }
  }
  window.addEventListener('mousemove', (e) => {
    if (!body.classList.contains('immersive') || body.classList.contains('immersive-peek')) return;
    const overTools = !!(e.target && e.target.closest && e.target.closest('#vn-imm-tools'));
    if (vnToolsZone(e.clientX, e.clientY) || overTools) {
      if (vnToolsArmed) { clearTimeout(vnToolsHideTimer); vnImmToolsSetShow(true); }
      else vnImmToolsSetShow(false);
    } else {
      vnToolsArmed = true;
      if (immTools.classList.contains('show')) vnImmToolsHideSoon(800);
    }
  }, { passive: true });
  document.addEventListener('mouseleave', () => { if (immTools.classList.contains('show')) vnImmToolsHideSoon(700); });
  window.addEventListener('blur', () => { vnImmToolsSetShow(false); });
  /* 画面里出现新的操作时立刻收起（点在工具本身不算） */
  function vnImmToolsDismiss(e) {
    if (!immTools.classList.contains('show')) return;
    const t = e && e.target;
    if (t && t.closest && t.closest('#vn-imm-tools')) return;
    clearTimeout(vnToolsHideTimer);
    vnToolsArmed = false;
    vnImmToolsSetShow(false);
  }
  ['pointerdown', 'mousedown', 'click'].forEach(type => window.addEventListener(type, vnImmToolsDismiss, true));
  window.addEventListener('wheel', vnImmToolsDismiss, { capture: true, passive: true });
  window.addEventListener('keydown', vnImmToolsDismiss, true);

  /* ---- 右下角隐藏式音量条：沉浸态（非唤出）时把真实的 #pv-trigger 挂进浮动层，交互原样保留 ---- */
  const pvTrigger = (window.__parallelVolume && window.__parallelVolume.trigger) || document.getElementById('pv-trigger');
  const immVol = document.createElement('div');
  immVol.id = 'vn-imm-vol';
  body.appendChild(immVol);
  let vnVolInFloat = false, vnVolHideTimer = 0;
  let vnLastX = -1, vnLastY = -1;
  function vnVolSetShow(show) {
    show = !!show;
    if (immVol.classList.contains('show') !== show) immVol.classList.toggle('show', show);
    if (body.classList.contains('vn-imm-vol-show') !== show) body.classList.toggle('vn-imm-vol-show', show);
    if (show) {
      try {
        if (vnInkTabs) vnInkTabs.forEach(function (t) {
          if (t.el !== immVol) return;
          t.l15 = -1; t.l85 = -1; t.dark = false;
          immVol.classList.remove('vn-ink-dark');
        });
        vnInkKick();
      } catch (e) {}
    }
  }
  function vnVolFloatSync() {
    if (!pvTrigger) return;
    if (body.classList.contains('immersive') && !body.classList.contains('immersive-peek')) {
      if (pvTrigger.parentNode !== immVol) immVol.appendChild(pvTrigger);
      vnVolInFloat = true;
    } else {
      vnVolInFloat = false;
      const home = document.querySelector('#player .p-right');
      if (home && pvTrigger.parentNode !== home) home.appendChild(pvTrigger);
      clearTimeout(vnVolHideTimer);
      vnVolSetShow(false);
    }
  }
  function vnVolHideSoon(delay) {
    clearTimeout(vnVolHideTimer);
    vnVolHideTimer = setTimeout(() => {
      if (pvTrigger && pvTrigger.classList.contains('is-dragging')) return;
      vnVolSetShow(false);
    }, typeof delay === 'number' ? delay : 650);
  }
  window.addEventListener('mousemove', (e) => {
    vnLastX = e.clientX; vnLastY = e.clientY;
    if (!vnVolInFloat) return;
    const dragging = !!(pvTrigger && pvTrigger.classList.contains('is-dragging'));
    const overVol = !!(e.target && e.target.closest && e.target.closest('#vn-imm-vol'));
    if (vnVolZone(e.clientX, e.clientY) || overVol || dragging) {
      clearTimeout(vnVolHideTimer);
      vnVolSetShow(true);
    } else if (immVol.classList.contains('show')) {
      vnVolHideSoon(650);
    }
  }, { passive: true });
  if (pvTrigger) {
    const recheckVol = () => {
      setTimeout(() => {
        if (!vnVolInFloat) return;
        if (vnVolZone(vnLastX, vnLastY)) return;
        const el = document.elementFromPoint(vnLastX, vnLastY);
        if (el && el.closest && el.closest('#vn-imm-vol')) return;
        vnVolHideSoon(420);
      }, 0);
    };
    pvTrigger.addEventListener('pointerup', recheckVol);
    pvTrigger.addEventListener('pointercancel', recheckVol);
  }
  /* 音量条也参与专辑墙逐字取样：墙面暗 → 白色反相，墙面亮 → 深色原版 */
  if (vnInkTabs) vnInkTabs.push({ el: immVol, l15: -1, l85: -1, dark: false });
  vnVolFloatSync();

  document.addEventListener('mousedown', (e) => {
    if (!menu.classList.contains('open')) return;
    if (menu.contains(e.target)) return;
    const trig = window.__parallelVolume && window.__parallelVolume.trigger;
    if (trig && trig.contains(e.target)) return;
    menuClose();
  });

  /* ======================================================================
     5 · 设置：把原来 600 行平铺控件搬进 #vn-legacy，前台只留一页「人话」
     ====================================================================== */
  const vs = $('#view-settings');
  let setEl = null;
  let custEl = null;
  let vnRenderCustPreview = null;
  /* Custom 页滑杆默认值（与 app.js 初始默认一致） */
  const VN_CUST_DEFAULTS = { 'flow-size': 1, 'flow-open-size': 1.6, 'flow-x': 0, 'flow-y': -40, 'flow-edge-width': 32 };
  const VN_CUST_IDS = Object.keys(VN_CUST_DEFAULTS);
  function vnCustomChanged() {
    return VN_CUST_IDS.some(id => {
      const el = document.getElementById(id);
      return !!el && Math.abs(Number(el.value) - VN_CUST_DEFAULTS[id]) > 1e-9;
    });
  }
  if (vs) {
    const legacy = document.createElement('div');
    legacy.id = 'vn-legacy';
    while (vs.firstChild) legacy.appendChild(vs.firstChild);
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'vn-link vn-back';
    backBtn.textContent = '← 返回精简设置';
    backBtn.addEventListener('click', () => body.classList.remove('vn-legacy-open'));
    legacy.insertBefore(backBtn, legacy.firstChild);

    setEl = document.createElement('div');
    setEl.id = 'vn-set';
    setEl.innerHTML =
      '<h2>Option</h2>' +
      '<section class="vn-card">' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>专辑页</b></div>' +
          '<div class="vn-seg" id="vn-seg-albums">' +
            '<button type="button" data-albums="wall">专辑墙</button>' +
            '<button type="button" data-albums="grid">网格</button>' +
          '</div>' +
        '</div>' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>专辑墙漂移</b><span>纵向上下滚 · 横向左右滚</span></div>' +
          '<div class="vn-seg" id="vn-seg-wallaxis">' +
            '<button type="button" data-axis="y">纵向循环</button>' +
            '<button type="button" data-axis="x">横向循环</button>' +
          '</div>' +
        '</div>' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>专辑色调融入背景</b></div>' +
          '<button type="button" class="vn-sw" id="vn-sw-blend" role="switch"><i></i></button>' +
        '</div>' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>闲置时收起上下栏</b></div>' +
          '<button type="button" class="vn-sw" id="vn-sw-autohide" role="switch"><i></i></button>' +
        '</div>' +
      '</section>' +
      '<section class="vn-card">' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>聚焦歌词</b><span>单一专辑沉浸时的流动歌词样式</span></div>' +
          '<div class="vn-seg" id="vn-seg-focuslyric">' +
            '<button type="button" data-focuslyric="liquid">液态单行</button>' +
            '<button type="button" data-focuslyric="depth">景深大字</button>' +
          '</div>' +
        '</div>' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>按色谱排序</b><span>按封面主色从红到白排列</span></div>' +
          '<button type="button" class="vn-sw" id="vn-sw-colorsort" role="switch"><i></i></button>' +
        '</div>' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>沉浸模式黑边</b><span>所有页面沉浸时显示 · 宽度在 Custom 中调节</span></div>' +
          '<button type="button" class="vn-sw" id="vn-sw-flowedge" role="switch"><i></i></button>' +
        '</div>' +
                '<button type="button" class="vn-row vn-row-link" id="vn-open-custom">' +
          '<div class="vn-lab"><b>Custom</b></div>' +
          '<span class="vn-row-go" aria-hidden="true">›</span>' +
        '</button>' +
      '</section>' +
      '<section class="vn-card">' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>音乐文件夹</b><span id="vn-set-count">—</span></div>' +
          '<button type="button" class="vn-btn" id="vn-btn-import">导入文件夹</button>' +
        '</div>' +
      '</section>' +
      '<section class="vn-card">' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>文字修正</b><span>歌名 / 歌手 / 专辑名 · 不改音频标签</span></div>' +
          '<div class="vn-seg" id="vn-seg-textfix">' +
            '<button type="button" data-dir="s">简体</button>' +
            '<button type="button" data-dir="t">繁体</button>' +
          '</div>' +
        '</div>' +
        '<div class="vn-row">' +
          '<div class="vn-lab"><b>应用到本地曲库</b><span class="vn-textfix-status" id="vn-textfix-status">尚未执行</span></div>' +
          '<button type="button" class="vn-btn" id="vn-btn-textfix">开始修正</button>' +
        '</div>' +
      '</section>' +
      '<p class="vn-version-note">v1.0 如果您喜欢或想要反馈，可以加入我们的qq群946549464!</p>';
    vs.appendChild(setEl);

    /* Custom：封面流大小 / 翻开尺寸 / 位置 / 沉浸黑边宽度集中到独立子页，右侧实时预览 */
    custEl = document.createElement('div');
    custEl.id = 'vn-cust';
    custEl.innerHTML =
      '<div class="vn-cust-top">' +
        '<button type="button" class="vn-link vn-cust-back" id="vn-cust-back">← 返回设置</button>' +
        '<button type="button" class="vn-link vn-cust-reset" id="vn-cust-reset">恢复默认</button>' +
      '</div>' +
      '<h2>Custom</h2>' +
      '<div class="vn-cust-grid">' +
        '<section class="vn-card vn-cust-controls">' +
          '<div class="vn-ctl">' +
            '<div class="vn-ctl-top"><span>封面流大小</span><b id="vn-c-flow-size-v">1.00×</b></div>' +
            '<input type="range" id="vn-c-flow-size" min="0.75" max="1.55" step="0.05">' +
          '</div>' +
          '<div class="vn-ctl">' +
            '<div class="vn-ctl-top"><span>翻开尺寸</span><b id="vn-c-open-size-v">1.80×</b></div>' +
            '<input type="range" id="vn-c-open-size" min="1.12" max="2.4" step="0.02">' +
          '</div>' +
          '<div class="vn-ctl">' +
            '<div class="vn-ctl-top"><span>封面流水平位置</span><b id="vn-c-flow-x-v">0</b></div>' +
            '<input type="range" id="vn-c-flow-x" min="-280" max="280" step="4">' +
          '</div>' +
          '<div class="vn-ctl">' +
            '<div class="vn-ctl-top"><span>封面流垂直位置</span><b id="vn-c-flow-y-v">−40</b></div>' +
            '<input type="range" id="vn-c-flow-y" min="-240" max="160" step="4">' +
          '</div>' +
          '<div class="vn-ctl">' +
            '<div class="vn-ctl-top"><span>沉浸黑边宽度</span><b id="vn-c-edge-width-v">32px</b></div>' +
            '<input type="range" id="vn-c-edge-width" min="8" max="64" step="2">' +
          '</div>' +
        '</section>' +
        '<section class="vn-cust-preview">' +
          '<div class="vn-pv-head">' +
            '<span class="vn-pv-title">实时预览</span>' +
            '<div class="vn-seg vn-pv-seg" id="vn-pv-mode">' +
              '<button type="button" data-pvmode="flow" class="active">封面流</button>' +
              '<button type="button" data-pvmode="open">翻开</button>' +
            '</div>' +
          '</div>' +
          '<div class="vn-pv-screen" id="vn-pv-screen">' +
            '<div class="vn-pv-stage" id="vn-pv-stage">' +
              '<div class="vn-pv-amb" id="vn-pv-amb"></div>' +
              '<div class="vn-pv-track" id="vn-pv-track"></div>' +
              '<div class="vn-pv-open" id="vn-pv-open"></div>' +
              '<div class="vn-pv-cap" id="vn-pv-cap"></div>' +
              '<div class="vn-pv-bezel" id="vn-pv-bezel"></div>' +
            '</div>' +
          '</div>' +
        '</section>' +
      '</div>';
    vs.appendChild(custEl);

    let vnCustPvMode = 'flow';
    const pvScreen = $('#vn-pv-screen', custEl);
    const pvStage = $('#vn-pv-stage', custEl);
    const pvTrack = $('#vn-pv-track', custEl);
    const pvOpen = $('#vn-pv-open', custEl);
    const pvAmb = $('#vn-pv-amb', custEl);
    const pvCap = $('#vn-pv-cap', custEl);
    const pvBezel = $('#vn-pv-bezel', custEl);
    let pvKey = '';
    let pvOpenNodes = null;

    function pvNum(id, fb) {
      const el = document.getElementById(id);
      if (!el) return fb;
      const n = Number(el.value);
      return Number.isFinite(n) ? n : fb;
    }
    function pvCoverOf(al) {
      if (!al) return '';
      try { if (typeof flowAlbumCover === 'function') { const u = flowAlbumCover(al); if (u) return String(u); } } catch (e) {}
      if (al.cover) return String(al.cover);
      const t = al.tracks && al.tracks[0];
      return t ? String(t.cover || t.artwork || '') : '';
    }
    function vnPvBuild() {
      let albums = [];
      try { albums = (typeof flowAlbums === 'function' ? flowAlbums() : []) || []; } catch (e) {}
      let idx = 0;
      try { idx = Number(flowAlbumIndex) || 0; } catch (e) { idx = 0; }
      if (albums.length) idx = Math.max(0, Math.min(albums.length - 1, idx));
      const cur = albums[idx] || null;
      const sig = (cur ? String(cur.key || cur.name || '') : 'empty') + '|' + albums.length + '|' + idx;
      if (sig === pvKey) return cur;
      pvKey = sig;

      pvTrack.innerHTML = '';
      if (cur) {
        for (let d = -4; d <= 4; d++) {
          let j = idx + d;
          if (albums.length > 1) j = ((j % albums.length) + albums.length) % albums.length;
          const al = albums[j];
          if (!al) continue;
          const el = document.createElement('div');
          el.className = 'vn-pv-cover' + (d === 0 ? ' center' : '');
          el.dataset.d = String(d);
          const cov = pvCoverOf(al);
          if (cov) {
            const im = document.createElement('img'); im.alt = ''; im.draggable = false; im.src = cov;
            el.appendChild(im);
            const mir = document.createElement('div'); mir.className = 'vn-pv-mirror';
            const mi = document.createElement('img'); mi.alt = ''; mi.draggable = false; mi.src = cov;
            mir.appendChild(mi); el.appendChild(mir);
          } else {
            const ph = document.createElement('div'); ph.className = 'vn-pv-placeholder';
            ph.textContent = String(al.name || '♪').trim().slice(0, 1) || '♪';
            el.appendChild(ph);
          }
          pvTrack.appendChild(el);
        }
      }

      pvCap.innerHTML = '';
      if (cur) {
        const b = document.createElement('b'); b.textContent = cur.name || '未命名专辑';
        const sp = document.createElement('span'); sp.textContent = cur.artist || '';
        pvCap.appendChild(b); pvCap.appendChild(sp);
      } else {
        const b = document.createElement('b'); b.textContent = '暂无专辑';
        pvCap.appendChild(b);
      }
      const covCur = pvCoverOf(cur);
      pvAmb.style.backgroundImage = covCur ? 'url("' + String(covCur).replace(/"/g, '%22') + '")' : '';
      pvScreen.classList.toggle('pv-noart', !covCur);

      /* 翻开态预览：左封面 + 右侧曲目纸页 */
      pvOpen.innerHTML = '';
      const oCover = document.createElement('div'); oCover.className = 'vn-pv-ocover';
      if (covCur) {
        const oi = document.createElement('img'); oi.alt = ''; oi.draggable = false; oi.src = covCur; oCover.appendChild(oi);
      } else {
        const ph = document.createElement('div'); ph.className = 'vn-pv-placeholder'; ph.textContent = '♪'; oCover.appendChild(ph);
      }
      const oPanel = document.createElement('div'); oPanel.className = 'vn-pv-opanel';
      const oTitle = document.createElement('div'); oTitle.className = 'vn-pv-otitle'; oTitle.textContent = cur ? (cur.name || '未命名专辑') : '暂无专辑';
      const oSub = document.createElement('div'); oSub.className = 'vn-pv-osub'; oSub.textContent = cur ? (cur.artist || '') : '';
      const oLine = document.createElement('div'); oLine.className = 'vn-pv-oline';
      const oTracks = document.createElement('div'); oTracks.className = 'vn-pv-otracks';
      let rows = 0;
      const trs = cur && Array.isArray(cur.tracks) ? cur.tracks.slice(0, 6) : [];
      trs.forEach((t, i) => {
        const r = document.createElement('div'); r.className = 'vn-pv-otrack';
        const n = document.createElement('i'); n.textContent = String(i + 1).padStart(2, '0');
        const s = document.createElement('span'); s.textContent = (t && (t.title || t.name)) || '—';
        r.appendChild(n); r.appendChild(s); oTracks.appendChild(r); rows++;
      });
      if (!rows) {
        for (let i = 0; i < 4; i++) {
          const r = document.createElement('div'); r.className = 'vn-pv-otrack';
          const n = document.createElement('i'); n.textContent = String(i + 1).padStart(2, '0');
          const s = document.createElement('span'); s.textContent = '—';
          r.appendChild(n); r.appendChild(s); oTracks.appendChild(r); rows++;
        }
      }
      oPanel.appendChild(oTitle); oPanel.appendChild(oSub); oPanel.appendChild(oLine); oPanel.appendChild(oTracks);
      pvOpen.appendChild(oCover); pvOpen.appendChild(oPanel);
      pvOpenNodes = { cover: oCover, panel: oPanel, rows };
      return cur;
    }

    vnRenderCustPreview = function () {
      if (!custEl || !pvScreen) return;
      const sw = pvScreen.clientWidth || 0;
      if (!sw) return;
      pvStage.style.transform = 'scale(' + (sw / 1584).toFixed(5) + ')';
      vnPvBuild();
      const flowScale = Math.max(0.75, Math.min(1.55, pvNum('flow-size', 1)));
      const openScale = Math.max(1.12, Math.min(2.4, pvNum('flow-open-size', 1.6)));
      const flowX = Math.max(-280, Math.min(280, pvNum('flow-x', 0)));
      const flowY = Math.max(-240, Math.min(160, pvNum('flow-y', -40)));
      const edgeW = Math.max(8, Math.min(64, Math.round(pvNum('flow-edge-width', 32))));
      if (pvBezel) pvBezel.style.setProperty('--pv-bezel-w', edgeW + 'px');
      const ui = (typeof uiScale === 'function') ? uiScale() : 1;
      const W = 260 * ui * flowScale;
      pvTrack.style.setProperty('--pv-w', W.toFixed(2) + 'px');
      pvTrack.style.setProperty('--pv-fx', flowX.toFixed(2) + 'px');
      pvTrack.style.setProperty('--pv-fy', (flowY + (W - 260 * ui) / 2).toFixed(2) + 'px');
      const gap = (typeof FLOW_GAP === 'number') ? FLOW_GAP : 0.62;
      const step = (typeof FLOW_STEP === 'number') ? FLOW_STEP : 0.2;
      const ang = (typeof FLOW_ANG === 'number') ? FLOW_ANG : 72;
      const depth = (typeof FLOW_DEPTH === 'number') ? FLOW_DEPTH : 0.42;
      $$('.vn-pv-cover', pvTrack).forEach(el => {
        const d = Number(el.dataset.d);
        const a = Math.abs(d), s = Math.sign(d);
        let gx, rot, z;
        if (a < 1) { gx = d * gap; rot = -d * ang; z = -a * depth; }
        else { gx = s * (gap + (a - 1) * step); rot = -s * ang; z = -depth; }
        el.style.transform = 'translate3d(' + (gx * W).toFixed(2) + 'px,0,' + (z * W).toFixed(2) + 'px) rotateY(' + rot.toFixed(2) + 'deg)';
        el.style.zIndex = String(200 - Math.round(a * 10));
        el.style.filter = a < 0.5 ? 'none' : 'brightness(' + Math.max(0.58, 0.92 - (a - 1) * 0.035).toFixed(3) + ')';
      });
      if (pvOpenNodes) {
        const openW = W * openScale;
        const spacing = 32;
        const panelW = Math.min(380, 1584 * 0.28);
        const panelH = Math.min(640, Math.max(520, openW));
        const total = openW + spacing + panelW;
        const maxShift = Math.max(0, (1584 - total) / 2);
        const cx = Math.max(792 - maxShift, Math.min(792 + maxShift, 792 + flowX));
        const left = cx - total / 2;
        const cy = 463;
        pvOpenNodes.cover.style.left = left.toFixed(2) + 'px';
        pvOpenNodes.cover.style.top = (cy - openW / 2).toFixed(2) + 'px';
        pvOpenNodes.cover.style.width = openW.toFixed(2) + 'px';
        pvOpenNodes.cover.style.height = openW.toFixed(2) + 'px';
        pvOpenNodes.panel.style.left = (left + openW + spacing).toFixed(2) + 'px';
        pvOpenNodes.panel.style.top = (cy - panelH / 2).toFixed(2) + 'px';
        pvOpenNodes.panel.style.width = panelW.toFixed(2) + 'px';
        pvOpenNodes.panel.style.height = panelH.toFixed(2) + 'px';
      }
      pvScreen.classList.toggle('pv-open', vnCustPvMode === 'open');
      $$('#vn-pv-mode button', custEl).forEach(b => b.classList.toggle('active', b.dataset.pvmode === vnCustPvMode));
      const rst = $('#vn-cust-reset', custEl);
      if (rst) rst.disabled = !vnCustomChanged();
    };

    vs.appendChild(legacy);

    /* 专辑页主题：网格 / 专辑墙 */
    $$('#vn-seg-albums button', setEl).forEach(b => {
      b.addEventListener('click', () => {
        try {
          settings.albumsTheme = b.dataset.albums === 'grid' ? 'grid' : 'wall';
          window.api.setSettings(settings);
          if (typeof applyAlbumsTheme === 'function') applyAlbumsTheme();
          const av = $('#view-albums');
          if (av && av.classList.contains('active')) av.scrollTop = 0;
        } catch (e) { console.warn('[vision] albums theme', e); }
        vnSyncNav(typeof currentView !== 'undefined' ? currentView : 'albums');
        vnSyncSettings();
      });
    });
    /* 专辑墙漂移方向：纵向（上下循环）/ 横向（左右循环，滚轮与双指左右滑都能推墙） */
    $$('#vn-seg-wallaxis button', setEl).forEach(b => {
      b.addEventListener('click', () => {
        try {
          const axis = b.dataset.axis === 'x' ? 'x' : 'y';
          settings.wallDriftAxis = axis;
          window.api.setSettings(settings);
          try { wallUserSlots = null; } catch (e) {}
          try { wallDriftStop(); } catch (e) {}
          const av = $('#view-albums');
          if (av) { av.scrollLeft = 0; av.scrollTop = 0; }
          try { wallDrift.posX = 0; wallDrift.posY = 0; } catch (e) {}
          if (typeof applyWallColumns === 'function') applyWallColumns();
          requestAnimationFrame(() => { try { if (typeof wallDriftStart === 'function') wallDriftStart(); } catch (e) {} });
        } catch (e) { console.warn('[vision] wall axis', e); }
        vnSyncSettings();
      });
    });
    /* 单专辑沉浸聚焦歌词：液态单行 / 封面背后景深大字 */
    $$('#vn-seg-focuslyric button', setEl).forEach(b => {
      b.addEventListener('click', () => {
        try {
          settings.flowFocusLyricStyle = b.dataset.focuslyric === 'depth' ? 'depth' : 'liquid';
          window.api.setSettings(settings);
          if (typeof applyFlowFocusLyricStyle === 'function') applyFlowFocusLyricStyle();
        } catch (e) { console.warn('[vision] focus lyric style', e); }
        vnSyncSettings();
      });
    });
    $('#vn-sw-blend', setEl).addEventListener('click', () => { const cb = $('#blend-toggle'); if (cb) cb.click(); vnSyncSettings(); });
    $('#vn-sw-autohide', setEl).addEventListener('click', () => { const cb = $('#autohide-toggle'); if (cb) cb.click(); vnSyncSettings(); });
    $('#vn-sw-colorsort', setEl).addEventListener('click', () => {
      try {
        const on = (typeof flowColorOrderOn === 'function') ? flowColorOrderOn() : (settings.flowColorOrder === true);
        if (typeof applyFlowColorOrderSetting === 'function') applyFlowColorOrderSetting(!on);
        else { settings.flowColorOrder = !on; window.api.setSettings(settings); }
      } catch (e) { console.warn('[vision] color sort', e); }
      vnSyncSettings();
    });
    $('#vn-sw-flowedge', setEl).addEventListener('click', () => {
      const cb = $('#flow-edge-toggle'); if (cb) cb.click();
      vnSyncSettings();
    });
    $('#vn-btn-import', setEl).addEventListener('click', () => { const b = $('#btn-import-settings'); if (b) b.click(); });
    $$('#vn-seg-textfix button', setEl).forEach(b => {
      b.addEventListener('click', () => {
        try {
          const dir = b.dataset.dir === 't' ? 't' : 's';
          textFixDir = dir;
          settings.textFixDir = dir;
          window.api.setSettings(settings);
          if (typeof applyTextFixDirUI === 'function') applyTextFixDirUI();
          if (typeof setTextFixStatus === 'function') setTextFixStatus('');
        } catch (e) { console.warn('[vision] textfix dir', e); }
        vnSyncSettings();
      });
    });
    $('#vn-btn-textfix', setEl).addEventListener('click', async () => {
      if (typeof runLibraryTextFix !== 'function') return;
      const btn = $('#vn-btn-textfix', setEl);
      if (btn.disabled) return;
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = '正在修正…';
      try { await runLibraryTextFix(); } catch (e) { console.warn('[vision] textfix run', e); }
      finally { btn.textContent = label; btn.disabled = false; vnSyncSettings(); }
    });
    
    /* 自定义选项：进入 / 返回 / 预览模式切换 / 滑杆联动预览 */
    const openVnCust = () => {
      body.classList.remove('vn-legacy-open');
      body.classList.add('vn-custom-open');
      vs.scrollTop = 0;
      try { vnSyncSettings(); } catch (e) {}
      requestAnimationFrame(() => { try { vnRenderCustPreview(); } catch (e) {} });
    };
    const closeVnCust = () => {
      body.classList.remove('vn-custom-open');
      vs.scrollTop = 0;
    };
    const openCustBtn = $('#vn-open-custom', setEl);
    if (openCustBtn) openCustBtn.addEventListener('click', openVnCust);
    $('#vn-cust-back', custEl).addEventListener('click', closeVnCust);
    const resetCustBtn = $('#vn-cust-reset', custEl);
    if (resetCustBtn) resetCustBtn.addEventListener('click', () => {
      VN_CUST_IDS.forEach(id => {
        const leg = document.getElementById(id);
        if (!leg) return;
        leg.value = String(VN_CUST_DEFAULTS[id]);
        leg.dispatchEvent(new Event('input', { bubbles: true }));
        leg.dispatchEvent(new Event('change', { bubbles: true }));
      });
      try { vnSyncSettings(); } catch (e) {}
      try { vnRenderCustPreview(); } catch (e) {}
    });
    $$('#vn-pv-mode button', custEl).forEach(b => {
      b.addEventListener('click', () => {
        vnCustPvMode = b.dataset.pvmode === 'open' ? 'open' : 'flow';
        try { vnRenderCustPreview(); } catch (e) {}
      });
    });
    ['flow-size', 'flow-open-size', 'flow-x', 'flow-y', 'flow-edge-width'].forEach(lid => {
      const leg = document.getElementById(lid);
      if (!leg) return;
      leg.addEventListener('input', () => {
        /* 拖“翻开尺寸”时自动切到翻开预览；拖黑边宽度保持当前预览；拖其他项回到封面流预览 */
        if (lid === 'flow-open-size') vnCustPvMode = 'open';
        else if (lid !== 'flow-edge-width') vnCustPvMode = 'flow';
        if (body.classList.contains('vn-custom-open')) { try { vnRenderCustPreview(); } catch (e) {} }
      });
    });
    window.addEventListener('resize', () => {
      if (body.classList.contains('vn-custom-open')) { try { vnRenderCustPreview(); } catch (e) {} }
    });
    if (typeof ResizeObserver === 'function' && pvScreen) {
      try {
        new ResizeObserver(() => {
          if (body.classList.contains('vn-custom-open')) { try { vnRenderCustPreview(); } catch (e) {} }
        }).observe(pvScreen);
      } catch (e) {}
    }

    /* 封面流滑杆：借道旧设置里真正生效的 range 输入，保持同一套逻辑 */
    function vnRange(id, legacyId, valId, fmt) {
      const el = document.getElementById(id);
      const leg = document.getElementById(legacyId);
      const lab = document.getElementById(valId);
      if (!el || !leg) return;
      const paint = () => { if (lab) lab.textContent = fmt(el.value); };
      el.addEventListener('input', () => {
        leg.value = el.value;
        leg.dispatchEvent(new Event('input', { bubbles: true }));
        paint();
      });
      el.addEventListener('change', () => {
        leg.dispatchEvent(new Event('change', { bubbles: true }));
        try { if (typeof currentView !== 'undefined' && currentView === 'flow' && typeof renderFlow === 'function') renderFlow(); } catch (e) {}
      });
      el._vnSync = () => { el.value = leg.value; paint(); };
      el._vnSync();
    }
    vnRange('vn-c-flow-size', 'flow-size', 'vn-c-flow-size-v', (v) => Number(v).toFixed(2) + '×');
    vnRange('vn-c-open-size', 'flow-open-size', 'vn-c-open-size-v', (v) => Number(v).toFixed(2) + '×');
    vnRange('vn-c-flow-x', 'flow-x', 'vn-c-flow-x-v', (v) => (Number(v) > 0 ? '+' : '') + String(v));
    vnRange('vn-c-flow-y', 'flow-y', 'vn-c-flow-y-v', (v) => String(v));
    vnRange('vn-c-edge-width', 'flow-edge-width', 'vn-c-edge-width-v', (v) => Math.round(Number(v)) + 'px');
  }

  function vnSyncSettings() {
    if (!setEl) return;
    const setSw = (id, on) => { const el = $('#' + id, setEl); if (el) { el.classList.toggle('on', !!on); el.setAttribute('aria-checked', on ? 'true' : 'false'); } };
    let wall = true;
    try { wall = !(typeof settings !== 'undefined' && settings && settings.albumsTheme === 'grid'); } catch (e) {}
    $$('#vn-seg-albums button', setEl).forEach(b => b.classList.toggle('active', (b.dataset.albums === 'grid') === !wall));
    let axis = 'y';
    try { axis = (typeof wallDriftAxis === 'function') ? wallDriftAxis() : ((typeof settings !== 'undefined' && settings && settings.wallDriftAxis === 'x') ? 'x' : 'y'); } catch (e) {}
    $$('#vn-seg-wallaxis button', setEl).forEach(b => b.classList.toggle('active', b.dataset.axis === axis));
    let flStyle = 'liquid';
    try { flStyle = (typeof flowFocusLyricStyle === 'function') ? flowFocusLyricStyle() : ((typeof settings !== 'undefined' && settings && settings.flowFocusLyricStyle === 'depth') ? 'depth' : 'liquid'); } catch (e) {}
    $$('#vn-seg-focuslyric button', setEl).forEach(b => b.classList.toggle('active', b.dataset.focuslyric === flStyle));
    let tfd = 's';
    try { tfd = (typeof textFixDir !== 'undefined' && textFixDir === 't') ? 't' : 's'; } catch (e) {}
    $$('#vn-seg-textfix button', setEl).forEach(b => b.classList.toggle('active', b.dataset.dir === tfd));
    setSw('vn-sw-blend', $('#blend-toggle') && $('#blend-toggle').checked);
    setSw('vn-sw-autohide', $('#autohide-toggle') && $('#autohide-toggle').checked);
    let colorSort = false;
    try { colorSort = (typeof flowColorOrderOn === 'function') ? flowColorOrderOn() : ((typeof settings !== 'undefined' && settings) ? settings.flowColorOrder === true : false); } catch (e) {}
    setSw('vn-sw-colorsort', colorSort);
    setSw('vn-sw-flowedge', $('#flow-edge-toggle') && $('#flow-edge-toggle').checked);
    ['vn-c-flow-size', 'vn-c-open-size', 'vn-c-flow-x', 'vn-c-flow-y', 'vn-c-edge-width'].forEach(id => {
      const el = document.getElementById(id);
      if (el && el._vnSync) { try { el._vnSync(); } catch (e) {} }
    });
    if (custEl && body.classList.contains('vn-custom-open') && typeof vnRenderCustPreview === 'function') {
      try { vnRenderCustPreview(); } catch (e) {}
    }
    const sc = $('#settings-count');
    const c = $('#vn-set-count');
    if (c) c.textContent = (sc && sc.textContent) ? sc.textContent : ('共 ' + ((typeof library !== 'undefined' && library) ? library.length : 0) + ' 首');
  }
  const scEl = $('#settings-count');
  if (scEl) new MutationObserver(vnSyncSettings).observe(scEl, { childList: true, characterData: true, subtree: true });

  /* 初始状态 */
  new MutationObserver(() => {
    body.classList.toggle('vn-expanded', body.classList.contains('expanded'));
  }).observe(body, { attributes: true, attributeFilter: ['class'] });
  body.classList.toggle('vn-expanded', body.classList.contains('expanded'));

  /* ======================================================================
     6 · 键盘：Ctrl+K 搜索，Esc 关面板
     ====================================================================== */
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault(); e.stopPropagation();
      if (pal.classList.contains('open')) palClose(); else palOpen();
      return;
    }
    if (e.key === 'Escape') {
      if (pal.classList.contains('open')) { e.preventDefault(); e.stopPropagation(); palClose(); return; }
      if (menu.classList.contains('open')) { e.preventDefault(); e.stopPropagation(); menuClose(); return; }
      if (document.body.classList.contains('vn-custom-open')) {
        e.preventDefault(); e.stopPropagation();
        document.body.classList.remove('vn-custom-open');
        const vsEl = document.getElementById('view-settings');
        if (vsEl) vsEl.scrollTop = 0;
        return;
      }
      return;
    }
    if (pal.classList.contains('open')) {
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); if (palItems.length) { palSel = (palSel + 1) % palItems.length; palHi(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); if (palItems.length) { palSel = (palSel - 1 + palItems.length) % palItems.length; palHi(); } }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); palRun(palSel); }
    }
    /* 封面流宏观跳转：PageUp/PageDown ±10，Shift+←/→ ±5，Home/End 首尾
       歌词页 / 翻面卡 / 专辑面板 / 总览 / 其它浮层打开时不抢导航键 */
    if (typeof currentView !== 'undefined' && currentView === 'flow' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (document.body.classList.contains('expanded') || document.body.classList.contains('card-open')) return;
      const ov = $('#flow-overview'); if (ov && !ov.classList.contains('hidden')) return;
      const panel = $('#flow-album'); if (panel && !panel.classList.contains('hidden')) return;
      if (pal.classList.contains('open') || menu.classList.contains('open') || queuePanel.classList.contains('open')) return;
      if (['#newalbum-overlay', '#props-overlay', '#del-overlay', '#scan-overlay'].some(s => { const el = $(s); return el && !el.classList.contains('hidden'); })) return;
      const ae = document.activeElement;
      if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable || (ae.closest && ae.closest('#pv-trigger, .pv-bar')))) return;
      const n = vnRailCount || vnRailAlbums().length;
      if (!n) return;
      let cur = 0; try { cur = Number(flowAlbumIndex) || 0; } catch (err) {}
      if (e.key === 'PageDown') { e.preventDefault(); e.stopPropagation(); vnRailGo(Math.min(n - 1, cur + 10)); }
      else if (e.key === 'PageUp') { e.preventDefault(); e.stopPropagation(); vnRailGo(Math.max(0, cur - 10)); }
      else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); vnRailGo(0); }
      else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); vnRailGo(n - 1); }
      else if (e.shiftKey && e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); vnRailGo(Math.min(n - 1, cur + 5)); }
      else if (e.shiftKey && e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); vnRailGo(Math.max(0, cur - 5)); }
    }
  }, true);

  /* ======================================================================
     7 · 专辑页：退役旧的撕贴专辑墙，统一为 Vision 网格
     （旧墙的铺格引擎 + 漂移循环在窗口变化后必然错位；网格稳定、干净）
     ====================================================================== */
  /* 专辑页主题（网格 / 专辑墙）完全交回给设置 settings.albumsTheme：
     'grid' = 网格，其余 = 专辑墙。绝不在这一层覆盖 albumsIsWall（之前硬编码 false
     导致设置里的「专辑墙」开关点了没反应），也绝不在这里写 settings
     （vision.js 跑在 init() 的 await getSettings() 之前，此时 settings 还是 {}）。 */
  if (typeof window.applyAlbumsTheme === 'function') {
    const _origApplyAlbumsTheme = window.applyAlbumsTheme;
    window.applyAlbumsTheme = function (opts) {
      const r = _origApplyAlbumsTheme.apply(this, arguments);
      try {
        vnSyncNav(typeof currentView !== 'undefined' ? currentView : 'albums');
        if (typeof vnSyncSettings === 'function') vnSyncSettings();
      } catch (e) {}
      return r;
    };
  }
  if (typeof window.renderAlbums === 'function') {
    const _origRenderAlbums = window.renderAlbums;
    window.renderAlbums = function () {
      const r = _origRenderAlbums.apply(this, arguments);
      try {
        const c = $('#albums-count');
        if (c) {
          const t = c.textContent || '';
          const m = /筛选出\s*(\d+)\s*\/\s*共\s*(\d+)/.exec(t);
          if (m) c.textContent = '筛选出 ' + m[1] + ' / ' + m[2];
          else if (t) c.textContent = t.split('·')[0].replace(/^共\s*/, '').trim();
        }
      } catch (e) {}
      return r;
    };
  }

  /* 列表页：MusicBee 式浅色曲目表格（保留封面、列头对齐、悬停主色灌满封面小框） */
  if (typeof window.renderList === 'function') {
    const _origRenderList = window.renderList;
    window.renderList = function () {
      const r = _origRenderList.apply(this, arguments);
      try {
        const box = $('#song-list');
        if (box && box.querySelector('.song-row') && !box.querySelector(':scope > .vn-list-cols')) {
          const head = document.createElement('div');
          head.className = 'vn-list-cols';
          head.innerHTML = '<span></span><span>标题</span><span></span><span>时长</span><span>艺人</span><span>专辑</span><span>类型</span><span>★</span><span>评分</span><span>播放次数</span><span></span>';
          box.insertBefore(head, box.firstChild);
        }
      } catch (e) {}
      return r;
    };
  }

  /* Collection 的唱片木架、倾斜布局与平面 CD 盒已移除，实体交互见 collection3d/。 */
  window.__vnReady = true;
})();

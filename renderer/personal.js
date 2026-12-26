/* Parallel Personal · Taste Engine 界面层
 * 只负责渲染真实画像与推荐、派发播放/不感兴趣；不改播放核心，不使用弹窗或提示条。
 */
(function () {
  'use strict';
  const E = window.TasteEngine;
  const audioEl = document.getElementById('audio');

  let lastCtx = null;
  let rendering = false;
  let pendingRender = false;
  let scheduledTimer = null;
  let isUpdating = false;

  function safe(fn, fallback) { try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; } }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function pct(share) {
    const s = Math.max(0, Math.min(1, Number(share) || 0));
    if (s <= 0) return '0%';
    if (s < 0.1) return (s * 100).toFixed(1).replace(/\.0$/, '') + '%';
    return Math.round(s * 100) + '%';
  }
  function fmtClock(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function fmtHours(sec) {
    const s = Math.max(0, Number(sec) || 0);
    if (s < 60) return '0m';
    if (s < 3600) return Math.round(s / 60) + 'm';
    return (s / 3600).toFixed(1) + 'h';
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function formatStamp(ts) {
    const t = Number(ts);
    if (!Number.isFinite(t) || t <= 0) return '—';
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return '—';
    const now = new Date();
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    if (d.toDateString() === now.toDateString()) return hm;
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  }
  function setCover(node, item) {
    const c = item && item.cover ? String(item.cover) : '';
    if (c) {
      node.style.backgroundImage = `url("${c.replace(/["\\]/g, '\\$&')}")`;
      return;
    }
    let bg = '';
    try {
      if (typeof coverBg === 'function') bg = coverBg({ album: item.album || item.title || 'parallel', title: item.title || 'parallel' });
    } catch {}
    if (!bg) {
      const s = String((item && (item.album || item.title)) || 'parallel');
      let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
      bg = `linear-gradient(145deg, hsl(${h},32%,28%), hsl(${(h + 40) % 360},30%,14%))`;
    }
    node.style.background = bg;
  }
  function viewActive() {
    const v = document.getElementById('view-personal');
    return !!(v && v.classList.contains('active'));
  }
  function currentQueueTrack() {
    return safe(() => (queue && playIndex >= 0 ? queue[playIndex] : null), null);
  }
  function platformKey(t) {
    if (!t) return '';
    return safe(() => (typeof trackKey === 'function' ? trackKey(t) : ''), '') || safe(() => E.platformKeyOf(t), '');
  }

  function recItemUsable(ctx, it) {
    if (!it || !it.musicId) return false;
    if (it.online) return !!(it.previewUrl || it.catalogId || it.amId);
    return !!(ctx.catalog && ctx.catalog.itemById && ctx.catalog.itemById.has(it.musicId));
  }
  function usableItems(ctx, batch) {
    return batch && Array.isArray(batch.items) ? batch.items.filter(it => recItemUsable(ctx, it)) : [];
  }
  function trackFromRecItem(it) {
    if (it.online) {
      if (!it.previewUrl) return null;
      return {
        source: 'apple',
        amId: String(it.amId || it.catalogId || ''),
        catalogId: String(it.catalogId || it.amId || ''),
        title: it.title || '',
        artist: it.artist || '',
        album: it.album || '',
        duration: Number(it.duration) || 0,
        year: it.year || null,
        cover: it.cover || '',
        artwork: it.cover || '',
        previewUrl: it.previewUrl,
        storefront: it.storefront || 'tw',
        online: true,
        quietPreview: true
      };
    }
    const rec = lastCtx && lastCtx.catalog && lastCtx.catalog.itemById.get(it.musicId);
    return rec && rec.primaryTrack ? rec.primaryTrack : null;
  }

  /* ---------------- 播放状态同步 ---------------- */
  function syncPlayingRow() {
    const root = document.getElementById('personal-root');
    if (!root) return;
    const rows = root.querySelectorAll('.pt-rec');
    if (!rows.length) return;
    const t = currentQueueTrack();
    const pk = platformKey(t);
    const mid = (pk && lastCtx && lastCtx.catalog && lastCtx.catalog.byTrackKey.get(pk)) || null;
    const paused = audioEl ? !!audioEl.paused : false;
    rows.forEach(row => {
      const on = !!((mid && row.dataset.musicId === mid) || (pk && row.dataset.trackKey && row.dataset.trackKey === pk));
      row.classList.toggle('is-playing', on);
      row.classList.toggle('is-paused', on && paused);
    });
  }
  if (audioEl) {
    ['play', 'pause', 'ended', 'emptied'].forEach(ev => audioEl.addEventListener(ev, () => {
      try { syncPlayingRow(); } catch {}
    }));
  }

  /* ---------------- 播放与不感兴趣 ---------------- */
  function activateRecItem(item) {
    const ctx = lastCtx;
    if (!ctx || !item) return;
    const batch = ctx.recommendations && ctx.recommendations.latest;
    if (!batch || !Array.isArray(batch.items)) return;
    const usable = usableItems(ctx, batch);
    const tracks = [];
    let targetIndex = -1;
    for (const it of usable) {
      const track = trackFromRecItem(it);
      if (!track) continue;
      if (it.recItemId === item.recItemId) targetIndex = tracks.length;
      tracks.push(track);
    }
    if (targetIndex < 0 || !tracks[targetIndex]) return;
    if (window.TasteBridge) {
      window.TasteBridge.setRecContext({ batchId: batch.id, recItemId: item.recItemId, musicId: item.musicId });
    }
    safe(() => { queue = tracks; playIndex = targetIndex; });
    if (typeof startTrack === 'function') {
      Promise.resolve(startTrack(tracks[targetIndex])).catch(() => {});
    }
    setTimeout(() => { try { syncPlayingRow(); } catch {} }, 30);
  }

  function dismissItem(item, batchId, row) {
    if (row) row.classList.add('is-leaving');
    const run = async () => {
      if (window.TasteBridge && typeof window.TasteBridge.dismissRecommendation === 'function') {
        try { await window.TasteBridge.dismissRecommendation(item, batchId); } catch {}
      }
    };
    run().finally(() => {
      setTimeout(() => { render().catch(() => {}); }, 170);
    });
  }

  /* ---------------- 渲染 ---------------- */
  function buildHeader(ctx, settingsNow) {
    const profile = ctx.profile || {};
    const catalog = ctx.catalog;
    const stats = safe(() => {
      if (typeof statsStore === 'function') return statsStore();
      return settingsNow.stats || {};
    }, settingsNow.stats || {}) || {};
    const totalPlays = Number(stats.totalPlays) || Number(profile.totals && profile.totals.play) || 0;
    const totalSeconds = Number(stats.totalSeconds) || 0;
    const dom = profile.dominant || {};
    const head = el('header', 'pt-head');

    const titleRow = el('div', 'pt-title-row');
    titleRow.appendChild(el('h2', 'pt-title', 'Personal'));
    const bits = [];
    if (catalog && catalog.stats) bits.push(`${catalog.stats.uniqueRecordings} 首录音`);
    bits.push(`${Number(ctx.eventsCount) || 0} 条行为`);
    if (profile.updatedAt) bits.push(`更新 ${formatStamp(profile.updatedAt)}`);
    titleRow.appendChild(el('span', 'pt-head-meta', bits.join(' · ')));
    head.appendChild(titleRow);

    const sum = el('div', 'pt-summary');
    const stat = (label, value, note) => {
      const s = el('div', 'pt-stat');
      s.append(el('span', '', label), el('b', '', value), el('em', '', note || ''));
      return s;
    };
    sum.append(
      stat('累计播放', String(totalPlays), '次播放'),
      stat('累计时长', fmtHours(totalSeconds), '累计收听'),
      stat('常听艺人', dom.artist ? dom.artist.label : '—', dom.artist ? `占比 ${pct(dom.artist.share)}` : '行为数据不足'),
      stat('主导流派', dom.genre ? dom.genre.label : '—', dom.genre ? `占比 ${pct(dom.genre.share)}` : '行为数据不足')
    );
    head.appendChild(sum);
    return head;
  }

  function buildRecRow(ctx, item, batchId, index) {
    const row = el('div', 'pt-rec');
    row.dataset.musicId = item.musicId;
    row.dataset.recItemId = item.recItemId || '';
    row.dataset.trackKey = item.trackKey || '';
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.setAttribute('aria-label', `播放 ${item.title || ''} - ${item.artist || ''}`);
    if (item.isExploration) row.classList.add('is-explore');
    if (item.isFallback) row.classList.add('is-fallback');
    if (item.online) row.classList.add('is-online');

    row.appendChild(el('span', 'pt-rec-idx', pad2(index + 1)));

    const cover = el('div', 'pt-rec-cover');
    setCover(cover, item);
    row.appendChild(cover);

    const main = el('div', 'pt-rec-main');
    const titleRow = el('div', 'pt-rec-head');
    titleRow.appendChild(el('span', 'pt-rec-title', item.title || '未知歌曲'));
    if (item.online) titleRow.appendChild(el('span', 'pt-rec-badge', '未下载'));
    main.appendChild(titleRow);
    const subBits = [item.artist || '未知艺术家'];
    if (item.album) subBits.push(item.album);
    if (item.year) subBits.push(String(item.year));
    main.appendChild(el('div', 'pt-rec-sub', subBits.join(' · ')));
    if (item.reason) main.appendChild(el('div', 'pt-rec-reason', item.reason));
    row.appendChild(main);

    const meta = el('div', 'pt-rec-meta');
    if (Number(item.duration) > 0) meta.appendChild(el('span', 'pt-rec-dur', fmtClock(item.duration)));
    const dismissBtn = el('button', 'pt-rec-dismiss', '不感兴趣');
    dismissBtn.type = 'button';
    dismissBtn.setAttribute('aria-label', `不感兴趣：${item.title || ''}`);
    dismissBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const currentBatchId = safe(() => lastCtx.recommendations.latest.id, batchId) || batchId;
      dismissItem(item, currentBatchId, row);
    });
    meta.appendChild(dismissBtn);
    row.appendChild(meta);

    row.addEventListener('click', () => activateRecItem(item));
    row.addEventListener('keydown', (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateRecItem(item);
      }
    });
    return row;
  }

  function buildMain(ctx) {
    const main = el('section', 'pt-main');
    const head = el('div', 'pt-section-head');
    head.appendChild(el('h3', '', '为你推荐'));
    const recState = E.normalizeRecommendations(ctx.recommendations);
    const batch = recState.latest;
    const usable = usableItems(ctx, batch);
    const onlineCount = usable.filter(it => it.online).length;
    const metaBits = [];
    if (usable.length) {
      metaBits.push(`${usable.length} 首`);
      if (onlineCount > 0) metaBits.push(`${onlineCount} 首未下载`);
      metaBits.push(`生成于 ${formatStamp(batch.generatedAt)}`);
      if (isUpdating) metaBits.push('正在更新');
      else if (onlineCount === 0) metaBits.push(batch.onlineError ? '未下载发现暂不可用' : '仅来自本地曲库');
    } else if (isUpdating) {
      metaBits.push('正在发现未下载曲目');
    }
    head.appendChild(el('span', 'pt-section-meta', metaBits.join(' · ')));
    main.appendChild(head);

    const list = el('div', 'pt-recs');
    if (!ctx.catalog.items.length) {
      const empty = el('div', 'pt-empty');
      empty.append(el('b', '', '本地曲库为空'), document.createTextNode('导入音乐并开始播放后，这里会基于真实收听行为生成推荐。'));
      main.appendChild(empty);
      return main;
    }
    if (!usable.length) {
      if (isUpdating) {
        main.appendChild(el('div', 'pt-empty pt-empty-quiet', '正在发现未下载曲目…'));
        return main;
      }
      const empty = el('div', 'pt-empty');
      empty.append(el('b', '', '暂时没有可推荐的曲目'), document.createTextNode('已听过的曲库已全部覆盖，或候选曲目都被标记为不感兴趣。新的播放与收藏会继续更新画像。'));
      main.appendChild(empty);
      return main;
    }
    usable.forEach((item, i) => list.appendChild(buildRecRow(ctx, item, batch.id, i)));
    main.appendChild(list);
    return main;
  }

  function buildBarBlock(title, rightText, rows) {
    const block = el('div', 'pt-block');
    const bt = el('div', 'pt-block-title');
    bt.append(el('span', '', title), el('em', '', rightText || ''));
    block.appendChild(bt);
    if (!rows.length) {
      block.appendChild(el('p', 'pt-quiet', '还没有足够的收听行为'));
      return block;
    }
    for (const r of rows) {
      const row = el('div', 'pt-bar-row');
      row.appendChild(el('span', 'pt-bar-label', r.label));
      row.appendChild(el('span', 'pt-bar-val', pct(r.share)));
      const track = el('div', 'pt-bar-track');
      const fill = el('div', 'pt-bar-fill');
      fill.style.width = Math.max(2, Math.min(100, (Number(r.share) || 0) * 100)) + '%';
      track.appendChild(fill);
      row.appendChild(track);
      block.appendChild(row);
    }
    return block;
  }

  function buildArtistBlock(profile) {
    const block = el('div', 'pt-block');
    const bt = el('div', 'pt-block-title');
    bt.append(el('span', '', '常听艺人'), el('em', '', 'TOP 5'));
    block.appendChild(bt);
    const rows = (profile.preferences && profile.preferences.artist || []).slice(0, 5);
    if (!rows.length) {
      block.appendChild(el('p', 'pt-quiet', '还没有足够的收听行为'));
      return block;
    }
    const canOpen = typeof openArtist === 'function';
    rows.forEach((a, i) => {
      const exists = safe(() => (typeof artistExists === 'function' ? artistExists(a.label) : true), true);
      const interactive = canOpen && exists;
      const row = el(interactive ? 'button' : 'div', 'pt-artist-row');
      if (interactive) row.type = 'button';
      row.appendChild(el('span', 'pt-artist-idx', pad2(i + 1)));
      row.appendChild(el('span', 'pt-artist-name', a.label));
      row.appendChild(el('span', 'pt-artist-share', pct(a.share)));
      if (interactive) {
        row.addEventListener('click', () => {
          try { openArtist(a.label); } catch {}
        });
      }
      block.appendChild(row);
    });
    return block;
  }

  function buildAside(ctx) {
    const profile = ctx.profile || {};
    const catalog = ctx.catalog;
    const prefs = profile.preferences || {};
    const aside = el('aside', 'pt-aside');

    // ——— Taste Profile ———
    const panel = el('section', 'pt-panel');
    const pHead = el('div', 'pt-panel-head');
    pHead.append(el('h3', '', 'Taste Profile'), el('span', '', 'Behavior weighted'));
    panel.appendChild(pHead);
    panel.appendChild(buildBarBlock('流派', 'TOP 5', (prefs.genre || []).slice(0, 5).map(g => ({ label: g.label, share: g.share }))));
    panel.appendChild(buildBarBlock('年代', 'TOP 4', (prefs.era || []).slice(0, 4).map(g => ({ label: g.label, share: g.share }))));
    panel.appendChild(buildArtistBlock(profile));
    aside.appendChild(panel);

    // ——— Music DNA + 行为信号 ———
    const panel2 = el('section', 'pt-panel');
    const p2Head = el('div', 'pt-panel-head');
    p2Head.append(el('h3', '', 'Music DNA'), el('span', '', '真实元数据'));
    panel2.appendChild(p2Head);

    const total = catalog && catalog.items ? catalog.items.length : 0;
    const cov = (catalog && catalog.stats && catalog.stats.featureCoverage) || {};
    const dnaGrid = el('div', 'pt-dna-grid');
    const dnaItem = (label, n) => {
      const item = el('div', 'pt-dna-item');
      item.append(el('span', '', label), el('b', '', `${Number(n) || 0} / ${total}`));
      return item;
    };
    dnaGrid.append(dnaItem('流派', cov.genre), dnaItem('年代', cov.era), dnaItem('时长', cov.durationBand), dnaItem('BPM', cov.bpm));
    panel2.appendChild(dnaGrid);
    panel2.appendChild(el('p', 'pt-quiet', 'Energy · Mood · Acousticness · Instrumentation · Vocal Style · Production Style 暂无真实来源，统一标记为 unknown，不参与评分。'));

    const block = el('div', 'pt-block');
    const bt = el('div', 'pt-block-title');
    bt.append(el('span', '', '行为信号'), el('em', '', '本机事件流'));
    block.appendChild(bt);
    const totals = profile.totals || {};
    const signals = el('div', 'pt-signal-grid');
    const sig = (label, n) => {
      const s = el('div', 'pt-signal');
      s.append(el('span', '', label), el('b', '', String(Number(n) || 0)));
      return s;
    };
    signals.append(
      sig('完整播放', totals.complete),
      sig('跳过', totals.skip),
      sig('不感兴趣', totals.dismiss),
      sig('搜索', totals.search),
      sig('收藏歌曲', totals.favorite),
      sig('收藏专辑', totals.collectAlbum),
      sig('评分', totals.rating),
      sig('事件总数', ctx.eventsCount)
    );
    block.appendChild(signals);
    panel2.appendChild(block);
    aside.appendChild(panel2);
    return aside;
  }

  function renderInto(ctx) {
    const root = document.getElementById('personal-root');
    if (!root) return;
    lastCtx = ctx;
    const settingsNow = safe(() => settings || {}, {}) || {};
    const frag = document.createDocumentFragment();
    frag.appendChild(buildHeader(ctx, settingsNow));
    const columns = el('div', 'pt-columns');
    columns.appendChild(buildMain(ctx));
    columns.appendChild(buildAside(ctx));
    frag.appendChild(columns);
    root.replaceChildren(frag);
    syncPlayingRow();
  }

  function usableLatest(ctx) {
    const rec = E.normalizeRecommendations(ctx.recommendations);
    const batch = rec.latest;
    if (!batch || !Array.isArray(batch.items)) return { rec, batch: null, usable: [] };
    const usable = usableItems(ctx, batch);
    return { rec, batch, usable };
  }

  async function render() {
    if (!E || !window.TasteBridge) return;
    if (rendering) { pendingRender = true; return; }
    rendering = true;
    clearTimeout(scheduledTimer);
    scheduledTimer = null;
    try {
      let ctx = await window.TasteBridge.ensureReady();
      if (!ctx || !ctx.catalog || !ctx.profile) return;
      let { rec, batch, usable } = usableLatest(ctx);
      const now = Date.now();
      const cfg = E.resolveConfig(ctx.config);
      const oc = (cfg.recommender && cfg.recommender.online) || {};
      let fresh = usable.length > 0 && E.recommendationsFresh(rec, {
        profile: ctx.profile, catalog: ctx.catalog, config: ctx.config, now
      });
      if (fresh && oc.enabled !== false && !(Number(batch.onlineCount) > 0)) {
        const retryMs = Math.max(0.5, Number(oc.retryCooldownMinutes) || 10) * 60 * 1000;
        if (now - (Number(batch.onlineAttemptedAt) || 0) > retryMs) fresh = false;
      }
      isUpdating = false;
      if (!fresh) {
        const emptyRecent = !!batch && Array.isArray(batch.items) && batch.items.length === 0 &&
          (now - (Number(batch.generatedAt) || 0)) < 120000 &&
          batch.catalogSignature === E.buildCatalogSignature(ctx.catalog);
        if (!emptyRecent) {
          if (usable.length) {
            isUpdating = true;
            renderInto(ctx);
          }
          ctx = await window.TasteBridge.regenerateRecommendations(now);
          isUpdating = false;
          ({ rec, batch, usable } = usableLatest(ctx));
        }
      }
      renderInto(ctx);
      if (usable.length && batch && batch.id) {
        const ids = usable.map(it => it.recItemId).filter(Boolean);
        if (ids.length) window.TasteBridge.markImpressions(ids);
      }
    } catch (err) {
      console.warn('[Personal] render failed', err);
    } finally {
      rendering = false;
      if (pendingRender) {
        pendingRender = false;
        scheduleRender(160);
      }
    }
  }

  function scheduleRender(delay = 420) {
    clearTimeout(scheduledTimer);
    scheduledTimer = setTimeout(() => {
      scheduledTimer = null;
      if (viewActive()) render();
    }, delay);
  }

  window.addEventListener('taste:updated', () => {
    if (viewActive()) scheduleRender(460);
  });

  window.PersonalPage = {
    render,
    refresh: render,
    syncPlayingRow,
    getContext: () => lastCtx
  };
})();
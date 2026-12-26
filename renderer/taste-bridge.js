/* Parallel Taste Bridge · 行为采集与状态编排
 * 不修改现有播放核心：旁路监听 audio / 全局状态，批量写入 taste 事件流，并把反馈回写到推荐记录。
 */
(function () {
  'use strict';
  const E = window.TasteEngine;
  const api = window.api;
  if (!E || !api || typeof api.tasteLoad !== 'function') return;

  const state = {
    loaded: false,
    loading: null,
    config: E.resolveConfig(),
    events: [],
    catalog: null,
    profile: null,
    recommendations: E.normalizeRecommendations(null),
    storageDir: '',
    identityPrev: null,
    pending: [],
    flushing: false,
    flushTimer: null,
    retryTimer: null,
    persistChain: Promise.resolve(),
    loadedDnaSig: '',
    loadedCatalogSig: '',
    activeRecContext: null,
    session: null,
    lastStartByMusicId: new Map(),
    lastFavs: new Set(),
    lastCollected: new Set(),
    lastRatings: new Map(),
    librarySig: '',
    watcherTimer: null,
    searchTimers: {},
    lastSearch: {},
    subscribers: new Set(),
    started: false,
    onlineDoc: null,
    onlineItems: [],
    onlineById: new Map(),
    onlineByTrackKey: new Map(),
    regenPromise: null
  };

  function uid(prefix) {
    return (prefix || 'ev') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }
  function round(v, n = 1) { const p = Math.pow(10, n); return Math.round((Number(v) || 0) * p) / p; }
  function safeGet(fn, fallback) { try { return fn(); } catch { return fallback; } }
  function currentTrack() {
    return safeGet(() => (queue && playIndex >= 0 ? queue[playIndex] : null), null);
  }
  function currentFavs() { return safeGet(() => favs, null); }
  function currentSettings() { return safeGet(() => settings, {}); }
  function currentLibrary() { return safeGet(() => (Array.isArray(library) ? library : []), []); }
  function keyOfTrack(t) {
    if (!t) return '';
    return safeGet(() => (typeof trackKey === 'function' ? trackKey(t) : ''), '') || E.platformKeyOf(t);
  }
  function librarySignature(lib) {
    return `${lib.length}|` + lib.map(t => String(t && (t.id || t.path || t.title || ''))).join(',');
  }
  function musicIdForTrackKey(trackKey) {
    if (!trackKey) return null;
    if (state.catalog && state.catalog.byTrackKey.has(trackKey)) return state.catalog.byTrackKey.get(trackKey);
    if (state.onlineByTrackKey && state.onlineByTrackKey.has(trackKey)) return state.onlineByTrackKey.get(trackKey);
    return null;
  }
  function resolveMusicId({ musicId, trackKey }) {
    if (musicId) return musicId;
    return musicIdForTrackKey(trackKey);
  }

  /* 在线未下载候选索引：来自持久化 online.json + 当前推荐批次 */
  function rebuildOnlineIndex() {
    const items = [];
    const byId = new Map();
    const byKey = new Map();
    const addRaw = (raw) => {
      if (!raw) return;
      const item = E.buildOnlineItem(raw);
      if (!item) return;
      if (!byId.has(item.musicId)) {
        items.push(item);
        byId.set(item.musicId, item);
      }
      if (item.trackKey) byKey.set(item.trackKey, item.musicId);
    };
    const docItems = (state.onlineDoc && Array.isArray(state.onlineDoc.items)) ? state.onlineDoc.items : [];
    for (const raw of docItems) addRaw(raw);
    const latest = state.recommendations && state.recommendations.latest;
    for (const it of ((latest && latest.items) || [])) {
      if (!it || !it.online) continue;
      addRaw({
        source: 'apple', catalogId: it.catalogId, amId: it.amId,
        title: it.title, artist: it.artist, album: it.album, year: it.year,
        duration: it.duration, cover: it.cover, previewUrl: it.previewUrl,
        storefront: it.storefront, url: it.appleUrl
      });
    }
    state.onlineItems = items;
    state.onlineById = byId;
    state.onlineByTrackKey = byKey;
  }

  /* ---------------- 事件队列与持久化 ---------------- */
  function makeEvent(type, data = {}) {
    const musicId = resolveMusicId(data);
    const isOnline = !!(musicId && state.onlineById && state.onlineById.has(musicId));
    const ev = {
      eventId: uid('ev'),
      ts: Date.now(),
      type,
      musicId,
      trackKey: data.trackKey || null,
      platform: data.platform || (isOnline ? 'apple' : 'local'),
      recommendationId: data.recommendationId || null,
      recItemId: data.recItemId || null,
      positionSec: Number.isFinite(Number(data.positionSec)) ? round(Number(data.positionSec), 1) : null,
      durationSec: Number.isFinite(Number(data.durationSec)) ? round(Number(data.durationSec), 1) : null,
      context: data.context && typeof data.context === 'object' ? data.context : null
    };
    if (data.value !== undefined) ev.value = data.value;
    if (data.query) ev.query = String(data.query);
    if (data.meta && typeof data.meta === 'object') ev.meta = data.meta;
    return ev;
  }

  function queueEvent(type, data) {
    const ev = makeEvent(type, data || {});
    state.pending.push(ev);
    if (state.pending.length >= 20) flushEvents();
    else scheduleFlush(1200);
    return ev;
  }

  function scheduleFlush(delay = 1200) {
    clearTimeout(state.flushTimer);
    state.flushTimer = setTimeout(() => { flushEvents(); }, delay);
  }

  async function flushEvents() {
    clearTimeout(state.flushTimer);
    if (!state.loaded) {
      if (state.pending.length) {
        ensureReady().then(() => { if (state.pending.length) flushEvents(); }).catch(() => {});
      }
      return;
    }
    if (state.flushing) { scheduleFlush(600); return; }
    if (!state.pending.length) return;
    const batch = state.pending.splice(0);
    for (const ev of batch) {
      if (!ev.musicId && ev.trackKey) {
        const id = musicIdForTrackKey(ev.trackKey);
        if (id) ev.musicId = id;
      }
    }
    state.flushing = true;
    try {
      await api.tasteAppendEvents(batch);
      state.events = state.events.concat(batch);
      rebuildProfileAndFeedback(batch);
      await persistDerived();
      notify();
    } catch (err) {
      state.pending = batch.concat(state.pending);
      clearTimeout(state.retryTimer);
      state.retryTimer = setTimeout(() => { flushEvents(); }, 4000);
    } finally {
      state.flushing = false;
      if (state.pending.length) scheduleFlush(500);
    }
  }

  async function flushNow() {
    clearTimeout(state.flushTimer);
    if (!state.loaded) {
      try { await ensureReady(); } catch { return; }
    }
    let guard = 0;
    while (state.pending.length && guard++ < 40) {
      await flushEvents();
      if (state.flushing) await new Promise(r => setTimeout(r, 40));
      else if (state.pending.length) break;
    }
  }

  function rebuildProfileAndFeedback(newBatch) {
    if (!state.catalog) return;
    state.profile = E.replayProfile({
      events: state.events,
      catalog: state.catalog,
      config: state.config,
      now: Date.now(),
      onlineItems: state.onlineItems
    });
    if (newBatch && newBatch.length) {
      const r = E.applyFeedbackFromEvents(state.recommendations, newBatch);
      state.recommendations = r.recommendations;
    }
  }

  function persistDerived({ forceCatalogSave = false } = {}) {
    const task = async () => {
      if (!state.catalog) return;
      const saves = [];
      const libSig = state.librarySig;
      if (forceCatalogSave || state.loadedDnaSig !== libSig) {
        const identityDoc = E.catalogToIdentityDoc(state.catalog, state.identityPrev);
        state.identityPrev = identityDoc;
        state.loadedDnaSig = libSig;
        saves.push(api.tasteSave('dna', E.catalogToDnaDoc(state.catalog)));
        saves.push(api.tasteSave('identity', identityDoc));
      }
      if (state.profile) saves.push(api.tasteSave('profile', state.profile));
      saves.push(api.tasteSave('recommendations', state.recommendations));
      await Promise.allSettled(saves);
    };
    state.persistChain = state.persistChain.then(task, task).catch(() => {});
    return state.persistChain;
  }

  function notify() {
    const ctx = getSnapshot();
    for (const fn of [...state.subscribers]) {
      try { fn(ctx); } catch {}
    }
    try { window.dispatchEvent(new CustomEvent('taste:updated', { detail: ctx })); } catch {}
  }

  function getSnapshot() {
    return {
      loaded: state.loaded,
      config: state.config,
      catalog: state.catalog,
      profile: state.profile,
      recommendations: state.recommendations,
      eventsCount: state.events.length,
      storageDir: state.storageDir,
      onlineStats: {
        enabled: window.TasteOnline ? window.TasteOnline.enabled(state.config) : false,
        items: state.onlineItems.length,
        fetchedAt: Number(state.onlineDoc && state.onlineDoc.fetchedAt) || 0,
        lastAttemptAt: Number(state.onlineDoc && state.onlineDoc.lastAttemptAt) || 0,
        lastError: (state.onlineDoc && state.onlineDoc.lastError) || null
      }
    };
  }

  /* ---------------- 初始化与旧统计种子 ---------------- */
  function waitForAppReady() {
    if (document.documentElement.classList.contains('app-ready')) return Promise.resolve();
    return new Promise(resolve => {
      let done = false;
      const finish = () => { if (done) return; done = true; obs.disconnect(); clearTimeout(timer); resolve(); };
      const obs = new MutationObserver(() => { if (document.documentElement.classList.contains('app-ready')) finish(); });
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
      const timer = setTimeout(finish, 8000);
    });
  }

  function refreshCatalog() {
    const lib = currentLibrary();
    state.librarySig = librarySignature(lib);
    state.catalog = E.buildCatalog(lib);
    return state.catalog;
  }

  function ensureReady(forceCatalog = false) {
    if (state.loaded && !forceCatalog) return Promise.resolve(getSnapshot());
    if (state.loading && !forceCatalog) return state.loading;
    state.loading = (async () => {
      await waitForAppReady();
      const snap = await api.tasteLoad();
      state.config = E.resolveConfig(snap && snap.config);
      state.events = Array.isArray(snap && snap.events) ? snap.events : [];
      state.lastStartByMusicId = new Map();
      for (const ev of state.events) {
        if (!ev || ev.type !== 'play' || !ev.musicId) continue;
        const ts = Number(ev.ts) || 0;
        if (ts > (state.lastStartByMusicId.get(ev.musicId) || 0)) state.lastStartByMusicId.set(ev.musicId, ts);
      }
      state.recommendations = E.normalizeRecommendations(snap && snap.recommendations);
      state.identityPrev = snap && snap.identity ? snap.identity : null;
      state.onlineDoc = window.TasteOnline ? window.TasteOnline.normalizeDoc(snap && snap.online) : null;
      state.storageDir = (snap && snap.storageDir) || '';
      refreshCatalog();
      rebuildOnlineIndex();

      // 旧统计 / 收藏 / 评分 / 收藏专辑：只在首次启动时作为低置信种子写入事件流
      const hasSeed = state.events.some(e => e && e.seed);
      const seededBefore = !!(snap && snap.profile && snap.profile.legacySeeded);
      let seedPersisted = [];
      if (!hasSeed && !seededBefore) {
        const settingsNow = currentSettings();
        const favsNow = currentFavs();
        const seeds = E.createLegacySeedEvents({
          stats: settingsNow.stats || null,
          favs: favsNow ? [...favsNow] : (settingsNow.favs || []),
          library: currentLibrary(),
          albumCollection: settingsNow.albumCollection || []
        }, state.catalog);
        if (seeds.length) {
          seedPersisted = seeds.slice(0, 2000).map(ev => ({
            eventId: uid('ev'),
            ts: ev.ts || Date.now(),
            type: ev.type,
            musicId: ev.musicId || null,
            trackKey: ev.trackKey || null,
            platform: 'local',
            recommendationId: null,
            recItemId: null,
            positionSec: null,
            durationSec: Number.isFinite(Number(ev.durationSec)) ? round(Number(ev.durationSec), 1) : null,
            context: null,
            value: ev.value,
            seed: true,
            meta: ev.meta || undefined
          }));
          try {
            await api.tasteAppendEvents(seedPersisted);
            state.events = state.events.concat(seedPersisted);
          } catch { seedPersisted = []; }
        }
      }

      state.profile = E.replayProfile({
        events: state.events,
        catalog: state.catalog,
        config: state.config,
        now: Date.now(),
        onlineItems: state.onlineItems
      });
      const fb = E.applyFeedbackFromEvents(state.recommendations, state.events);
      state.recommendations = fb.recommendations;

      await persistDerived({ forceCatalogSave: true });
      setWatcherBaseline();
      state.loaded = true;
      startWatchers();
      notify();
      return getSnapshot();
    })().catch(err => {
      state.loading = null;
      throw err;
    });
    return state.loading;
  }

  /* ---------------- 行为旁路：播放 / 收藏 / 搜索 / 评分 / 收藏专辑 ---------------- */
  const audioEl = document.getElementById('audio');

  function recFields(session) {
    if (!session || !session.rec) return {};
    return { recommendationId: session.rec.batchId || null, recItemId: session.rec.recItemId || null };
  }

  function thresholds() { return E.resolveConfig(state.config).thresholds; }

  function updateRatio(session, pos, dur) {
    if (!session) return;
    if (Number.isFinite(dur) && dur > 0) session.durationSec = dur;
    if (Number.isFinite(pos) && pos >= 0) session.maxPos = Math.max(session.maxPos || 0, pos);
    if (session.durationSec > 0) session.maxRatio = Math.max(session.maxRatio || 0, (session.maxPos || 0) / session.durationSec);
  }

  function maybeEmitComplete(session, pos) {
    if (!session || session.completed || session.finalized) return false;
    const th = thresholds();
    const dur = session.durationSec || 0;
    if (!(dur > 0)) return false;
    const ratio = Math.max(session.maxRatio || 0, pos / dur);
    // 必须真的听了足够时间，避免拖动进度条“跳听完”被判为完整播放
    const minListen = Math.min(Math.max(6, dur * 0.2), 30);
    if (ratio >= th.completeRatio && session.listenedSec >= minListen) {
      session.completed = true;
      queueEvent('complete', {
        musicId: session.musicId, trackKey: session.key,
        positionSec: pos, durationSec: dur,
        ...recFields(session),
        meta: { listenedSec: round(session.listenedSec, 1), ratio: round(ratio, 3) }
      });
      return true;
    }
    return false;
  }

  function startSession(t) {
    const now = Date.now();
    const key = keyOfTrack(t);
    if (!key) return;
    const musicId = musicIdForTrackKey(key);
    if (musicId === null && String(t.source || 'local') !== 'local') return; // 未知的跨平台曲目仍留待后续接入
    const dur = Number.isFinite(Number(t.duration)) && Number(t.duration) > 0 ? Number(t.duration) : 0;
    const pos = Number(audioEl && audioEl.currentTime) || 0;
    const rec = (state.activeRecContext && musicId && state.activeRecContext.musicId === musicId) ? { ...state.activeRecContext } : null;
    if (state.activeRecContext && !rec) state.activeRecContext = null;
    const session = {
      key, musicId,
      title: t.title || '', artist: t.artist || '',
      startedAt: now, playing: true,
      lastPos: pos, maxPos: pos, listenedSec: 0, maxRatio: 0,
      durationSec: dur, completed: false, finalized: false,
      rec
    };
    state.session = session;
    const repeatWindow = Math.max(0, Number(thresholds().repeatWindowHours) || 6) * 3600 * 1000;
    const prevStart = musicId ? state.lastStartByMusicId.get(musicId) : 0;
    const repeatDue = !!(musicId && prevStart && now - prevStart < repeatWindow);
    if (musicId) state.lastStartByMusicId.set(musicId, now);
    queueEvent('play', {
      musicId, trackKey: key, positionSec: pos, durationSec: dur || null,
      ...recFields(session),
      meta: { title: session.title, artist: session.artist }
    });
    if (repeatDue) {
      queueEvent('repeat', {
        musicId, trackKey: key, durationSec: dur || null,
        ...recFields(session),
        meta: { previousStartAt: prevStart }
      });
    }
  }

  function finishSession(reason) {
    const s = state.session;
    if (!s || s.finalized) return;
    const th = thresholds();
    const dur = s.durationSec || 0;
    const pos = s.maxPos || 0;
    const listened = round(s.listenedSec, 1);
    if (reason === 'ended') {
      // ended 时 app.js 的监听器可能已经切到下一首并重置了 currentTime，只能信 session 自己记录的数据
      const minListen = Math.min(Math.max(4, dur * 0.15), 25);
      if (!s.completed && s.listenedSec >= minListen) {
        s.completed = true;
        queueEvent('complete', {
          musicId: s.musicId, trackKey: s.key,
          positionSec: dur, durationSec: dur || null,
          ...recFields(s),
          meta: { listenedSec: listened, ratio: 1, ended: true }
        });
      } else if (!s.completed && s.rec) {
        queueEvent('progress', {
          musicId: s.musicId, trackKey: s.key,
          positionSec: pos, durationSec: dur || null,
          ...recFields(s),
          meta: { listenedSec: listened, ratio: round(s.maxRatio || 0, 3), partial: true }
        });
      }
      s.finalized = true;
      if (state.session === s) state.session = null;
      return;
    }
    if (s.completed) {
      s.finalized = true;
      if (state.session === s) state.session = null;
      return;
    }
    const ratio = dur > 0 ? clampNum(pos / dur, 0, 1) : 0;
    if (ratio < th.skipRatio) {
      queueEvent('skip', {
        musicId: s.musicId, trackKey: s.key,
        positionSec: pos, durationSec: dur || null,
        ...recFields(s),
        meta: { listenedSec: listened, ratio: round(ratio, 3) }
      });
    } else if (s.rec) {
      queueEvent('progress', {
        musicId: s.musicId, trackKey: s.key,
        positionSec: pos, durationSec: dur || null,
        ...recFields(s),
        meta: { listenedSec: listened, ratio: round(ratio, 3), partial: true }
      });
    }
    s.finalized = true;
    if (state.session === s) state.session = null;
  }
  function clampNum(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function onAudioPlay() {
    const t = currentTrack();
    if (!t) return;
    const key = keyOfTrack(t);
    const ct = Number(audioEl.currentTime) || 0;
    if (state.session && !state.session.finalized && state.session.key === key) {
      // 暂停后继续：沿用同一个播放会话
      if (ct + 1.5 >= (state.session.lastPos || 0)) {
        state.session.playing = true;
        state.session.lastPos = ct;
        return;
      }
      // 同一首被重新从头播放：视为新的播放
      finishSession('switch');
    } else if (state.session && !state.session.finalized) {
      finishSession('switch');
    }
    startSession(t);
  }

  function onAudioPause() {
    const s = state.session;
    if (!s || s.finalized) return;
    s.playing = false;
    if (s.rec) {
      queueEvent('progress', {
        musicId: s.musicId, trackKey: s.key,
        positionSec: s.maxPos || 0, durationSec: s.durationSec || null,
        ...recFields(s),
        meta: { listenedSec: round(s.listenedSec, 1), paused: true }
      });
    }
  }

  function onAudioTimeUpdate() {
    const s = state.session;
    if (!s || s.finalized) return;
    const ct = Number(audioEl.currentTime) || 0;
    const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? Number(audioEl.duration) : s.durationSec;
    if (!audioEl.paused) {
      const dt = ct - (s.lastPos || 0);
      if (dt > 0 && dt < 2.5) s.listenedSec += dt;
    }
    s.lastPos = ct;
    s.playing = !audioEl.paused;
    updateRatio(s, ct, dur);
    maybeEmitComplete(s, ct);
  }

  function onAudioEnded() {
    const s = state.session;
    if (!s || s.finalized) return;
    if (s.durationSec > 0) s.maxPos = s.durationSec;
    finishSession('ended');
  }

  function onAudioSeeked() {
    const s = state.session;
    if (!s || s.finalized) return;
    s.lastPos = Number(audioEl.currentTime) || 0;
  }

  if (audioEl) {
    audioEl.addEventListener('play', onAudioPlay);
    audioEl.addEventListener('pause', onAudioPause);
    audioEl.addEventListener('timeupdate', onAudioTimeUpdate);
    audioEl.addEventListener('ended', onAudioEnded);
    audioEl.addEventListener('seeked', onAudioSeeked);
  }

  /* ---------------- 收藏 / 收藏专辑 / 评分：定时差分，不入侵原逻辑 ---------------- */
  function setWatcherBaseline() {
    const f = currentFavs();
    state.lastFavs = new Set(f ? [...f] : []);
    const settingsNow = currentSettings();
    state.lastCollected = new Set((settingsNow.albumCollection || []).map(e => e && e.key).filter(Boolean));
    state.lastRatings = new Map();
    for (const t of currentLibrary()) {
      const r = Number(t.rating) || 0;
      if (r > 0) state.lastRatings.set(String(t.id || t.path), r);
    }
    state.librarySig = librarySignature(currentLibrary());
  }

  function recFieldsForMusic(musicId) {
    if (!musicId) return {};
    const rec = state.recommendations;
    const latest = rec && rec.latest;
    const fb = (rec && rec.feedback) || {};
    if (latest && Array.isArray(latest.items)) {
      for (const it of latest.items) {
        if (!it || it.musicId !== musicId) continue;
        const rid = it.recItemId || (latest.id + ':' + musicId);
        if (fb[rid]) return { recommendationId: latest.id, recItemId: rid };
      }
    }
    for (const [rid, f] of Object.entries(fb)) {
      if (f && f.musicId === musicId) return { recommendationId: String(rid).split(':')[0] || null, recItemId: rid };
    }
    return {};
  }

  function syncFavorites() {
    const f = currentFavs();
    if (!f) return;
    const now = new Set([...f]);
    for (const key of now) {
      if (state.lastFavs.has(key)) continue;
      const s = state.session;
      const musicId = musicIdForTrackKey(key);
      const rec = s && s.musicId && s.musicId === musicId && s.rec ? recFields(s) : recFieldsForMusic(musicId);
      queueEvent('favorite', { musicId, trackKey: key, value: 1, ...rec, meta: { surface: 'player_or_list' } });
    }
    for (const key of state.lastFavs) {
      if (now.has(key)) continue;
      const musicId = musicIdForTrackKey(key);
      const rec = recFieldsForMusic(musicId);
      queueEvent('unfavorite', { musicId, trackKey: key, value: 0, ...rec, meta: { surface: 'player_or_list' } });
    }
    state.lastFavs = now;
  }

  function albumMusicIds(album) {
    const ids = [];
    if (!album || !Array.isArray(album.tracks)) return ids;
    for (const t of album.tracks) {
      const key = keyOfTrack(t);
      const id = key && state.catalog && state.catalog.byTrackKey.get(key);
      if (id && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  function syncCollection() {
    const settingsNow = currentSettings();
    const arr = Array.isArray(settingsNow.albumCollection) ? settingsNow.albumCollection : [];
    const now = new Set(arr.map(e => e && e.key).filter(Boolean));
    const added = [...now].filter(k => !state.lastCollected.has(k));
    const removed = [...state.lastCollected].filter(k => !now.has(k));
    if (added.length || removed.length) {
      const albums = safeGet(() => (typeof getAlbums === 'function' ? getAlbums() : []), []);
      const byKey = new Map((albums || []).map(a => [String(a.key), a]));
      for (const key of added) {
        const al = byKey.get(key);
        const ids = albumMusicIds(al);
        if (!al && !ids.length) continue;
        queueEvent('collect_album', {
          value: 1,
          meta: { albumKey: key, album: al ? al.name : '', artist: al ? al.artist : '', musicIds: ids.slice(0, 20) }
        });
      }
      for (const key of removed) {
        const al = byKey.get(key);
        const ids = albumMusicIds(al);
        if (!al && !ids.length) continue;
        queueEvent('uncollect_album', {
          value: 0,
          meta: { albumKey: key, album: al ? al.name : '', musicIds: ids.slice(0, 20) }
        });
      }
      state.lastCollected = now;
    }
  }

  function syncRatings() {
    const lib = currentLibrary();
    const now = new Map();
    for (const t of lib) {
      const r = Number(t.rating) || 0;
      const idKey = String(t.id || t.path || '');
      if (!idKey) continue;
      if (r > 0) now.set(idKey, r);
      const prev = state.lastRatings.get(idKey) || 0;
      if (r === prev) continue;
      if (r === 0) continue; /* 清除评分交给下方 lastRatings 差分统一发一次，避免重复 */
      const pk = keyOfTrack(t);
      const musicId = (state.catalog && (state.catalog.byLocalId.get(String(t.id || '')) || state.catalog.byTrackKey.get(pk))) || null;
      queueEvent('rating', { musicId, trackKey: pk, value: r, meta: { previous: prev } });
    }
    for (const [idKey, prev] of state.lastRatings) {
      if (now.has(idKey)) continue;
      const t = lib.find(x => String(x.id || x.path || '') === idKey);
      const pk = t ? keyOfTrack(t) : '';
      const musicId = t && state.catalog ? (state.catalog.byLocalId.get(String(t.id || '')) || state.catalog.byTrackKey.get(pk)) : null;
      if (musicId) queueEvent('rating', { musicId, trackKey: pk, value: 0, meta: { previous: prev } });
    }
    state.lastRatings = now;
  }

  function syncLibraryIfChanged() {
    const lib = currentLibrary();
    const sig = librarySignature(lib);
    if (sig === state.librarySig) return false;
    state.librarySig = sig;
    state.catalog = E.buildCatalog(lib);
    state.profile = E.replayProfile({ events: state.events, catalog: state.catalog, config: state.config, now: Date.now(), onlineItems: state.onlineItems });
    persistDerived().then(() => notify());
    return true;
  }

  function startWatchers() {
    if (state.started) return;
    state.started = true;
    state.watcherTimer = setInterval(() => {
      if (!state.loaded) return;
      try {
        syncLibraryIfChanged();
        syncFavorites();
        syncCollection();
        syncRatings();
      } catch {}
    }, 1500);
    window.addEventListener('beforeunload', () => { try { flushEvents(); } catch {} });
  }

  /* ---------------- 搜索行为 ---------------- */
  const SEARCH_INPUTS = new Set(['flow-search-input', 'list-filter', 'albums-filter']);
  function logSearch(el) {
    if (!el || !el.id || !SEARCH_INPUTS.has(el.id)) return;
    const q = String(el.value || '').trim();
    if (q.length < 2) return;
    const prev = state.lastSearch[el.id];
    const now = Date.now();
    if (prev && prev.query === q && now - prev.ts < 15000) return;
    state.lastSearch[el.id] = { query: q, ts: now };
    queueEvent('search', { query: q, context: { surface: el.id } });
  }
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || !el.id || !SEARCH_INPUTS.has(el.id)) return;
    clearTimeout(state.searchTimers[el.id]);
    const val = String(el.value || '').trim();
    if (val.length < 2) return;
    state.searchTimers[el.id] = setTimeout(() => {
      if (String(el.value || '').trim() === val) logSearch(el);
    }, 900);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const el = e.target;
    if (!el || !el.id || !SEARCH_INPUTS.has(el.id)) return;
    clearTimeout(state.searchTimers[el.id]);
    logSearch(el);
  }, true);

  /* ---------------- 推荐上下文 / 反馈 ---------------- */
  function setRecContext(ctx) {
    if (!ctx || !ctx.musicId) { state.activeRecContext = null; return; }
    state.activeRecContext = {
      batchId: ctx.batchId || ctx.recommendationId || null,
      recItemId: ctx.recItemId || null,
      musicId: ctx.musicId
    };
  }
  function clearRecContext() { state.activeRecContext = null; }

  function markImpressions(recItemIds) {
    const r = E.markImpressions(state.recommendations, recItemIds, Date.now());
    if (r.changed) {
      state.recommendations = r.recommendations;
      persistDerived();
    }
    return r.changed;
  }

  async function regenerateRecommendations(now) {
    if (state.regenPromise) return state.regenPromise;
    state.regenPromise = (async () => {
      await ensureReady();
      if (!state.catalog) refreshCatalog();
      const at = now || Date.now();
      const onlineMeta = {
        attemptedAt: Number(state.recommendations.latest && state.recommendations.latest.onlineAttemptedAt) || 0,
        error: null
      };
      if (window.TasteOnline && window.TasteOnline.enabled(state.config)) {
        try {
          const res = await window.TasteOnline.ensurePool({
            profile: state.profile,
            config: state.config,
            doc: state.onlineDoc,
            now: at
          });
          if (res && res.doc) {
            state.onlineDoc = res.doc;
            if (res.changed) {
              try { await api.tasteSave('online', res.doc); } catch {}
            }
            rebuildOnlineIndex();
            onlineMeta.attemptedAt = Number(res.attemptedAt) || at;
            onlineMeta.error = res.error || null;
          }
        } catch (e) {
          onlineMeta.attemptedAt = at;
          onlineMeta.error = String((e && e.message) || e || 'online discovery failed');
        }
      }
      // 用最新事件（含尚未落盘的 pending）与在线曲目元数据重放画像，保证不丢在线曲目的播放/收藏/不感兴趣
      state.profile = E.replayProfile({
        events: state.events.concat(state.pending),
        catalog: state.catalog,
        config: state.config,
        now: at,
        onlineItems: state.onlineItems
      });
      const result = E.generateRecommendations({
        catalog: state.catalog,
        profile: state.profile,
        config: state.config,
        recommendations: state.recommendations,
        now: at,
        onlineItems: state.onlineItems,
        onlineMeta
      });
      state.recommendations = result.recommendations;
      if (result.batch && Array.isArray(result.batch.items) && result.batch.items.some(it => it.online)) rebuildOnlineIndex();
      await persistDerived();
      notify();
      return { ...getSnapshot(), batch: result.batch, usedFallback: result.usedFallback, onlineError: onlineMeta.error };
    })().finally(() => { state.regenPromise = null; });
    return state.regenPromise;
  }

  async function dismissRecommendation(item, batchId) {
    if (!item) return getSnapshot();
    const now = Date.now();
    queueEvent('dismiss', {
      musicId: item.musicId, trackKey: item.trackKey,
      recommendationId: batchId || null, recItemId: item.recItemId || null,
      context: { surface: 'personal' }
    });
    const r = E.applyDismissToLatest(state.recommendations, item.recItemId, item.musicId, now);
    if (r.changed) {
      state.recommendations = r.recommendations;
      state.profile = E.replayProfile({ events: state.events.concat(state.pending), catalog: state.catalog, config: state.config, now, onlineItems: state.onlineItems });
      await persistDerived();
      notify();
    }
    flushEvents();
    return getSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    state.subscribers.add(fn);
    return () => state.subscribers.delete(fn);
  }

  /* ---------------- 对外接口 ---------------- */
  window.TasteBridge = {
    ensureReady,
    getSnapshot,
    getContext: ensureReady,
    refreshCatalog,
    flushNow,
    queueEvent,
    setRecContext,
    clearRecContext,
    markImpressions,
    regenerateRecommendations,
    dismissRecommendation,
    subscribe,
    debugState: () => ({
      loaded: state.loaded,
      events: state.events.length,
      pending: state.pending.length,
      session: state.session ? { key: state.session.key, musicId: state.session.musicId, listenedSec: round(state.session.listenedSec, 1), maxRatio: round(state.session.maxRatio, 3), rec: state.session.rec } : null,
      activeRecContext: state.activeRecContext
    })
  };

  // 应用就绪后自动建立画像与旁路监听（Personal 页打开时也会再次 ensureReady）
  waitForAppReady().then(() => ensureReady()).catch(() => {});
})();
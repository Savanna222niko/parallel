/* Parallel Taste Engine · 未下载音乐发现源
 * 通过 iTunes Search API 获取真实曲目元数据与官方试听片段；
 * 只负责查询计划、抓取与候选缓存，不参与口味打分（打分在 taste-engine.js）。
 */
(function () {
  'use strict';
  const E = window.TasteEngine;
  const DAY_MS = 24 * 60 * 60 * 1000;

  /* 画像流派 → 有真实结果的可检索词；未列出的流派不猜测、不发起查询 */
  const GENRE_QUERIES = {
    mandopop: { term: '华语流行', country: 'TW' },
    intl_pop: { term: 'pop', country: 'US' },
    rnb_soul: { term: 'R&B', country: 'US' },
    kpop: { term: 'K-Pop', country: 'US' },
    rock: { term: 'rock', country: 'US' },
    soundtrack: { term: 'soundtrack', country: 'US' },
    singer_songwriter: { term: 'Singer/Songwriter', country: 'US' },
    blues: { term: 'Blues', country: 'US' }
  };

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function hasCjk(s) { return /[\u3400-\u9fff]/.test(String(s || '')); }

  function enabled(config) {
    const cfg = E.resolveConfig(config);
    return !!(cfg.recommender.online && cfg.recommender.online.enabled !== false);
  }

  function planForProfile(profile, oc) {
    const o = oc || {};
    const plan = [];
    const seen = new Set();
    const add = (q) => {
      if (!q || !q.term || !q.key || seen.has(q.key)) return false;
      seen.add(q.key);
      plan.push(q);
      return true;
    };
    if (!profile || profile.coldStart) return plan;

    const artists = (profile.preferences && profile.preferences.artist) || [];
    const maxArtists = Math.max(0, Number(o.maxArtists) || 5);
    for (const a of artists.slice(0, maxArtists)) {
      const label = String((a && a.label) || '').trim();
      if (!label) continue;
      const country = hasCjk(label) ? 'TW' : 'US';
      add({
        kind: 'artist',
        term: label,
        country,
        attribute: 'artistTerm',
        key: `${country}|artist|${label.toLowerCase()}`,
        display: `常听艺人 · ${label}`
      });
    }

    const genres = (profile.preferences && profile.preferences.genre) || [];
    const maxGenres = Math.max(0, Number(o.maxGenres) || 3);
    let genreCount = 0;
    for (const g of genres) {
      if (genreCount >= maxGenres) break;
      const spec = GENRE_QUERIES[g && g.value];
      if (!spec) continue;
      const added = add({
        kind: 'genre',
        term: spec.term,
        country: spec.country,
        attribute: '',
        key: `${spec.country}|genre|${spec.term.toLowerCase()}`,
        display: `流派发现 · ${g.label}`
      });
      if (added) genreCount += 1;
    }
    return plan;
  }

  function trimResult(r, q, country) {
    if (!r || !r.trackName || !r.artistName || !r.previewUrl || !r.trackId) return null;
    const title = E.foldText(r.trackName)
      .replace(/\s*[\(\[（【]\s*(?:bonus track|album version|single version|explicit|clean|deluxe(?: edition)?)\s*[\)\]）】]\s*$/i, '')
      .trim();
    const artist = E.foldText(r.artistName).trim();
    if (!title || !artist) return null;
    const album = E.foldText(r.collectionName || '').trim();
    const year = Number(String(r.releaseDate || '').slice(0, 4));
    const ms = Number(r.trackTimeMillis);
    const duration = ms > 0 ? Math.round(ms / 100) / 10 : 0;
    const art = String(r.artworkUrl100 || r.artworkUrl60 || '');
    const cover = art ? art.replace(/\/\d+x\d+(?:bb)?\.(jpg|png)/i, '/600x600bb.$1') : '';
    return {
      source: 'apple',
      catalogId: String(r.trackId),
      amId: String(r.trackId),
      title,
      artist,
      album,
      year: Number.isFinite(year) && year > 1800 ? year : null,
      duration,
      genre: E.foldText(r.primaryGenreName || '').trim(),
      cover,
      previewUrl: String(r.previewUrl),
      url: String(r.trackViewUrl || ''),
      storefront: String(country || q.country || 'tw').toLowerCase(),
      via: q.kind,
      viaTerm: q.term
    };
  }

  async function fetchQuery(q, limit) {
    const u = new URL('https://itunes.apple.com/search');
    u.searchParams.set('term', q.term);
    u.searchParams.set('entity', 'song');
    u.searchParams.set('limit', String(limit));
    u.searchParams.set('country', q.country);
    if (q.attribute) u.searchParams.set('attribute', q.attribute);
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(u.toString(), { signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        return Array.isArray(data && data.results) ? data.results : [];
      } catch (e) {
        lastErr = e;
        if (attempt === 0) await sleep(650);
      }
    }
    throw lastErr || new Error('network error');
  }

  function normalizeDoc(doc) {
    const d = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
    const queries = {};
    if (d.queries && typeof d.queries === 'object' && !Array.isArray(d.queries)) {
      for (const [k, v] of Object.entries(d.queries)) {
        if (v && typeof v === 'object' && Array.isArray(v.results)) {
          queries[k] = { at: Number(v.at) || 0, ok: !!v.ok, error: v.error || null, results: v.results.filter(x => x && x.catalogId && x.title && x.artist && x.previewUrl) };
        }
      }
    }
    const items = [];
    const seen = new Set();
    for (const raw of (Array.isArray(d.items) ? d.items : [])) {
      if (!raw || !raw.title || !raw.artist || !raw.previewUrl) continue;
      const item = E.buildOnlineItem(raw);
      if (!item || seen.has(item.musicId)) continue;
      seen.add(item.musicId);
      items.push({ ...raw, catalogId: item.catalogId, amId: item.catalogId, musicId: item.musicId, recordingKey: item.recordingKey, lastSeenAt: Number(raw.lastSeenAt) || 0 });
    }
    return {
      version: 1,
      poolSignature: String(d.poolSignature || ''),
      fetchedAt: Number(d.fetchedAt) || 0,
      lastAttemptAt: Number(d.lastAttemptAt) || 0,
      lastError: d.lastError ? String(d.lastError) : null,
      queries,
      items
    };
  }

  async function ensurePool({ profile, config, doc, now }) {
    const cfg = E.resolveConfig(config);
    const oc = cfg.recommender.online || {};
    const at = Number(now) || Date.now();
    const base = normalizeDoc(doc);
    if (oc.enabled === false) {
      return { doc: base, changed: false, attemptedAt: base.lastAttemptAt, error: null, enabled: false, fromCache: true };
    }
    const plan = planForProfile(profile, oc);
    const planSig = plan.map(q => q.key).join('|');
    if (!plan.length) {
      return { doc: base, changed: false, attemptedAt: base.lastAttemptAt, error: null, enabled: true, fromCache: true, planSig };
    }
    const poolCacheMs = Math.max(1, Number(oc.poolCacheHours) || 12) * 3600 * 1000;
    const queryCacheMs = Math.max(1, Number(oc.queryCacheHours) || 72) * 3600 * 1000;
    const retryMs = Math.max(0.5, Number(oc.retryCooldownMinutes) || 10) * 60 * 1000;
    const poolFresh = base.poolSignature === planSig && base.fetchedAt > 0 && (at - base.fetchedAt) < poolCacheMs;
    if (poolFresh) {
      return { doc: base, changed: false, attemptedAt: base.lastAttemptAt || base.fetchedAt, error: null, enabled: true, fromCache: true, planSig };
    }
    if (base.lastError && base.lastAttemptAt > 0 && (at - base.lastAttemptAt) < retryMs) {
      return { doc: base, changed: false, attemptedAt: base.lastAttemptAt, error: base.lastError, enabled: true, fromCache: true, cooled: true, planSig };
    }

    const next = normalizeDoc(base);
    next.lastAttemptAt = at;
    next.queries = { ...base.queries };
    const limit = Math.max(5, Math.min(100, Math.round(Number(oc.perQueryLimit) || 50)));
    const gapMs = Math.max(0, Number(oc.requestGapMs) || 320);
    const planKeys = new Set(plan.map(q => q.key));
    for (const k of Object.keys(next.queries)) {
      const ent = next.queries[k];
      const ts = Number(ent && ent.at) || 0;
      if (!planKeys.has(k) && at - ts > 7 * DAY_MS) delete next.queries[k];
    }

    const errors = [];
    let netAttempted = 0;
    let fetchedAny = false;
    for (const q of plan) {
      const cached = next.queries[q.key];
      const cacheOk = !!(cached && cached.ok && Array.isArray(cached.results) && (at - (Number(cached.at) || 0)) < queryCacheMs);
      if (cacheOk) continue;
      if (netAttempted > 0 && gapMs > 0) await sleep(gapMs);
      netAttempted += 1;
      try {
        const rawList = await fetchQuery(q, limit);
        const results = [];
        for (const r of rawList) {
          const t = trimResult(r, q, q.country);
          if (t) results.push(t);
        }
        next.queries[q.key] = { at, ok: true, error: null, results };
        fetchedAny = true;
      } catch (e) {
        const msg = String((e && e.message) || e || 'network error');
        errors.push(`${q.term}: ${msg}`);
        if (!(cached && cached.ok && Array.isArray(cached.results))) {
          next.queries[q.key] = { at: 0, ok: false, error: msg, results: [] };
        }
      }
    }

    const seen = new Map();
    for (const q of plan) {
      const ent = next.queries[q.key];
      if (!ent || !Array.isArray(ent.results)) continue;
      for (const raw of ent.results) {
        if (!raw || !raw.catalogId) continue;
        const item = E.buildOnlineItem(raw);
        if (!item) continue;
        if (seen.has(item.musicId)) continue;
        seen.set(item.musicId, {
          ...raw,
          musicId: item.musicId,
          recordingKey: item.recordingKey,
          lastSeenAt: at
        });
      }
    }

    const merged = new Map();
    for (const old of base.items) {
      if (old && old.musicId) merged.set(old.musicId, old);
    }
    for (const [id, t] of seen) merged.set(id, t);
    const mergedItems = [...merged.values()]
      .sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0))
      .slice(0, 800);
    const prevCount = base.items.length;
    const prevSig = base.poolSignature;
    const prevError = String(base.lastError || '');
    next.items = mergedItems;

    if (seen.size > 0) {
      next.poolSignature = planSig;
      next.fetchedAt = at;
      next.lastError = errors.length ? errors.join(' | ') : null;
    } else {
      next.lastError = errors.length ? errors.join(' | ') : '没有可用的在线候选';
      if (!base.items.length) {
        next.poolSignature = '';
        next.fetchedAt = base.fetchedAt || 0;
      }
    }
    const changed = !!(fetchedAny || prevSig !== next.poolSignature ||
      Number(base.fetchedAt) !== Number(next.fetchedAt) ||
      prevError !== String(next.lastError || '') ||
      prevCount !== mergedItems.length ||
      Number(base.lastAttemptAt) !== at);
    return {
      doc: next,
      changed,
      attemptedAt: at,
      error: next.lastError || null,
      enabled: true,
      fetchedAny,
      candidateCount: seen.size,
      planSig
    };
  }

  window.TasteOnline = {
    enabled,
    planForProfile,
    normalizeDoc,
    ensurePool,
    GENRE_QUERIES
  };
})();
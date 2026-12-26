/* Parallel Taste Engine · 本地持久化
 * 仅负责 %APPDATA%\parallel\taste\ 下的读写，不包含推荐算法。
 * 未来可把这层替换为远端适配器，渲染层接口保持不变。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SECTIONS = new Set(['profile', 'dna', 'identity', 'recommendations', 'config', 'online']);

const DEFAULT_CONFIG = {
  version: 1,
  behavior: {
    play: 0.25,
    complete: 1.0,
    repeat: 0.9,
    search: 0.45,
    favorite: 1.6,
    unfavorite: -0.6,
    rating: 0.7,
    collectAlbum: 0.8,
    uncollectAlbum: -0.4,
    skip: -0.55,
    dismiss: -1.6
  },
  decay: {
    halfLifeDays: 45,
    legacySeedWeight: 0.35
  },
  thresholds: {
    completeRatio: 0.8,
    skipRatio: 0.25,
    repeatWindowHours: 6
  },
  recommender: {
    weights: { profile: 0.40, content: 0.25, artist: 0.15, freshness: 0.10, exploration: 0.10 },
    playlistSize: 16,
    explorationRatio: 0.25,
    maxPerArtist: 2,
    maxPerAlbum: 2,
    recencyCooldownDays: 14,
    cacheHours: 6,
    fallbackRecentDays: 30,
    onlineRatio: 0.75,
    online: {
      enabled: true,
      poolCacheHours: 12,
      queryCacheHours: 72,
      maxArtists: 5,
      maxGenres: 3,
      perQueryLimit: 50,
      requestGapMs: 320,
      retryCooldownMinutes: 10
    }
  }
};

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function mergeConfig(base, override) {
  const out = Array.isArray(base) ? base.slice() : isPlainObject(base) ? { ...base } : {};
  if (!isPlainObject(override)) return out;
  for (const [k, v] of Object.entries(override)) {
    if (isPlainObject(v) && isPlainObject(out[k])) out[k] = mergeConfig(out[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

function tasteDir(userData) {
  return path.join(userData, 'taste');
}

function sectionFile(userData, section) {
  const name = section === 'events' ? 'events.jsonl' : `${section}.json`;
  return path.join(tasteDir(userData), name);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const body = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, body, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, body, 'utf8');
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function readEvents(userData) {
  const file = sectionFile(userData, 'events');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    try {
      const ev = JSON.parse(s);
      if (ev && typeof ev === 'object' && ev.type) events.push(ev);
    } catch { /* 跳过损坏行，事件流其余部分仍可恢复 */ }
  }
  return events;
}

function loadConfig(userData) {
  const dir = tasteDir(userData);
  const file = sectionFile(userData, 'config');
  fs.mkdirSync(dir, { recursive: true });
  const stored = readJson(file, null);
  const merged = mergeConfig(DEFAULT_CONFIG, stored || {});
  if (!stored) {
    try { writeJsonAtomic(file, merged); } catch {}
  }
  return merged;
}

function load(userData) {
  const config = loadConfig(userData);
  return {
    config,
    events: readEvents(userData),
    dna: readJson(sectionFile(userData, 'dna'), null),
    identity: readJson(sectionFile(userData, 'identity'), null),
    profile: readJson(sectionFile(userData, 'profile'), null),
    recommendations: readJson(sectionFile(userData, 'recommendations'), null),
    online: readJson(sectionFile(userData, 'online'), null),
    storageDir: tasteDir(userData)
  };
}

function appendEvents(userData, events) {
  const list = (Array.isArray(events) ? events : [events]).filter(e => e && typeof e === 'object' && e.type);
  if (!list.length) return { appended: 0 };
  const dir = tasteDir(userData);
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const lines = list.slice(0, 2000).map(ev => {
    const clean = {
      eventId: ev.eventId || crypto.randomUUID(),
      ts: Number(ev.ts) || now,
      type: String(ev.type),
      musicId: ev.musicId || null,
      trackKey: ev.trackKey || null,
      platform: ev.platform || 'local',
      recommendationId: ev.recommendationId || null,
      recItemId: ev.recItemId || null,
      positionSec: Number.isFinite(Number(ev.positionSec)) ? Number(ev.positionSec) : null,
      durationSec: Number.isFinite(Number(ev.durationSec)) ? Number(ev.durationSec) : null,
      context: isPlainObject(ev.context) ? ev.context : null
    };
    if (ev.value !== undefined) clean.value = ev.value;
    if (ev.seed) clean.seed = true;
    if (ev.meta && isPlainObject(ev.meta)) clean.meta = ev.meta;
    if (ev.query) clean.query = String(ev.query);
    return JSON.stringify(clean);
  });
  fs.appendFileSync(sectionFile(userData, 'events'), lines.join('\n') + '\n', 'utf8');
  return { appended: lines.length };
}

function saveSection(userData, section, data) {
  if (!SECTIONS.has(section)) throw new Error(`Unknown taste section: ${section}`);
  const payload = isPlainObject(data) ? { ...data, updatedAt: Number(data.updatedAt) || Date.now() } : data;
  writeJsonAtomic(sectionFile(userData, section), payload);
  return { ok: true, section, updatedAt: payload && payload.updatedAt ? payload.updatedAt : Date.now() };
}

module.exports = { DEFAULT_CONFIG, mergeConfig, load, appendEvents, saveSection, tasteDir, readEvents };
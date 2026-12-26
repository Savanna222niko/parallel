'use strict';

/* parallel 歌单导入解析器
   只处理用户主动提供的 CSV / TSV / TXT / JSON，不登录第三方平台、不抓取页面。
   输出统一的专辑 / 歌曲结构，供独立“导入专区”的 Cover Flow 使用。 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');

const TITLE_KEYS = ['歌曲名', '歌名', '曲名', '标题', 'title', 'name', 'song', 'songname', 'trackname', 'track'];
const ARTIST_KEYS = ['歌手', '艺人', '艺术家', '演唱', 'artist', 'singer', 'performer'];
const ALBUM_KEYS = ['专辑', '专辑名', '唱片', 'album', 'albumname', 'record'];
const COVER_KEYS = ['封面', '封面图', '封面地址', 'cover', 'coverurl', 'coverpath', 'artwork', 'image'];
const DURATION_KEYS = ['时长', '长度', 'duration', 'length', 'time'];
const TRACK_NO_KEYS = ['序号', '音轨', '音轨号', 'track', 'tracknumber', 'trackno', 'no', 'number', 'index'];

function cleanText(s) {
  return String(s == null ? '' : s).replace(/^\uFEFF/, '').trim();
}

function hash(s) {
  return crypto.createHash('sha1').update(String(s)).digest('hex');
}

function getField(obj, keys) {
  if (!obj || typeof obj !== 'object') return '';
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) {
      const v = cleanText(obj[k]);
      if (v) return v;
    }
  }
  const lower = new Map();
  for (const [k, v] of Object.entries(obj)) lower.set(k.toLowerCase().replace(/[\s_-]/g, ''), v);
  for (const k of keys) {
    const v = lower.get(k.toLowerCase().replace(/[\s_-]/g, ''));
    if (v !== undefined && v !== null) {
      const s = cleanText(v);
      if (s) return s;
    }
  }
  return '';
}

function parseDuration(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 100000 ? Math.round(v / 1000) : Math.round(v);
  const s = cleanText(v);
  if (!s) return 0;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n > 100000 ? Math.round(n / 1000) : Math.round(n);
  }
  const parts = s.split(':').map(Number);
  if (parts.length === 2 && parts.every(Number.isFinite)) return parts[0] * 60 + parts[1];
  if (parts.length === 3 && parts.every(Number.isFinite)) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function splitDelimited(line, delim) {
  const out = [];
  let cur = '';
  let quote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quote = false;
      else cur += ch;
    } else if (ch === '"') {
      quote = true;
    } else if (ch === delim) {
      out.push(cur); cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map(cleanText);
}

function detectDelimiter(line) {
  const candidates = ['\t', ',', '|', ';'];
  let best = ',';
  let bestCount = 0;
  for (const d of candidates) {
    const n = line.split(d).length - 1;
    if (n > bestCount) { best = d; bestCount = n; }
  }
  return best;
}

function isHeaderRow(fields) {
  const normalized = fields.map(f => f.toLowerCase().replace(/[\s_-]/g, ''));
  return normalized.some(f => TITLE_KEYS.concat(ALBUM_KEYS, ARTIST_KEYS).some(k => f === k.toLowerCase().replace(/[\s_-]/g, '')));
}

function extractTextName(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines.slice(0, 8)) {
    const m = /^\s*(?:#|##|\/\/)?\s*(?:歌单名|歌单名称|playlist\s*name|playlist)\s*[:：]\s*(.+?)\s*$/i.exec(cleanText(line));
    if (m && cleanText(m[1])) return cleanText(m[1]).replace(/^["']|["']$/g, '');
  }
  return '';
}

function normalizeTrack(raw, idx) {
  if (!raw || typeof raw !== 'object') return null;
  let src = raw;
  if (raw.track && typeof raw.track === 'object') src = { ...raw, ...raw.track };
  const albumObj = src.album && typeof src.album === 'object' ? src.album : null;
  let title = getField(src, TITLE_KEYS);
  if (!title && src.attributes) title = getField(src.attributes, TITLE_KEYS);
  const artist = getField(src, ARTIST_KEYS) || (src.attributes ? getField(src.attributes, ARTIST_KEYS) : '') || '未知艺术家';
  let album = getField(src, ALBUM_KEYS);
  if (!album && albumObj) album = getField(albumObj, ALBUM_KEYS.concat(['title', 'name']));
  if (!album) album = '未知专辑';
  let cover = getField(src, COVER_KEYS);
  if (!cover && albumObj) cover = getField(albumObj, COVER_KEYS);
  if (!title) return null;
  const trackNumber = Number(getField(src, TRACK_NO_KEYS)) || idx + 1;
  return {
    title,
    artist,
    album,
    coverRaw: cover || '',
    duration: parseDuration(getField(src, DURATION_KEYS)),
    trackNumber,
    order: idx
  };
}

function parseTable(text, baseName) {
  const lines = String(text || '').split(/\r?\n/).map(cleanText).filter(Boolean);
  const rows = lines.filter(l => !l.startsWith('#') && !l.startsWith('//'));
  if (!rows.length) return { name: baseName, tracks: [] };
  const delim = detectDelimiter(rows[0]);
  const firstFields = splitDelimited(rows[0], delim);
  const hasHeader = isHeaderRow(firstFields);
  const header = hasHeader ? firstFields.map(f => f.toLowerCase().replace(/[\s_-]/g, '')) : null;
  const mapField = (fields, keys) => {
    if (!header) return '';
    const k = keys.map(x => x.toLowerCase().replace(/[\s_-]/g, ''));
    const i = header.findIndex(h => k.includes(h));
    return i >= 0 ? cleanText(fields[i]) : '';
  };
  const tracks = [];
  for (let i = hasHeader ? 1 : 0; i < rows.length; i++) {
    const fields = splitDelimited(rows[i], delim);
    if (!fields.length) continue;
    let title = hasHeader ? mapField(fields, TITLE_KEYS) : (fields[0] || '');
    let artist = hasHeader ? mapField(fields, ARTIST_KEYS) : (fields[1] || '');
    let album = hasHeader ? mapField(fields, ALBUM_KEYS) : (fields[2] || '');
    let cover = hasHeader ? mapField(fields, COVER_KEYS) : '';
    let duration = hasHeader ? mapField(fields, DURATION_KEYS) : '';
    let trackNo = i + 1;
    if (!hasHeader) {
      const m = /^\s*(\d+)\s*[.、)]\s*/.exec(title);
      if (m) { trackNo = Number(m[1]) || trackNo; title = title.slice(m[0].length).trim(); }
      const p3 = fields[3] || '', p4 = fields[4] || '';
      duration = isDurationLike(p4) ? p4 : (isDurationLike(p3) ? p3 : '');
      cover = p4 ? p3 : (isDurationLike(p3) ? '' : p3);
    }
    if (!title) continue;
    tracks.push(normalizeTrack({ title, artist, album, cover, duration, trackNumber: trackNo }, tracks.length));
  }
  return { name: baseName, tracks };
}

function isDurationLike(v) {
  const s = cleanText(v);
  return /^\d{1,2}:\d{2}(?::\d{2})?$/.test(s) || /^\d+(\.\d+)?$/.test(s);
}

function parseTextLines(text, baseName) {
  const lines = String(text || '').split(/\r?\n/).map(cleanText).filter(Boolean);
  const tracks = [];
  for (const line of lines) {
    if (line.startsWith('#') || line.startsWith('//')) continue;
    if (/^(歌单名|歌单名称|playlist\s*name|playlist)\s*[:：]/i.test(line)) continue;
    const body = line.replace(/^\s*\d+\s*[.、)]\s*/, '').trim();
    if (!body) continue;
    let parts;
    if (body.includes('\t')) parts = body.split('\t');
    else if (body.includes(' | ')) parts = body.split(' | ');
    else if (body.includes(' — ')) parts = body.split(' — ');
    else if (body.includes(' – ')) parts = body.split(' – ');
    else if (body.includes(' - ')) parts = body.split(' - ');
    else parts = [body];
    parts = parts.map(cleanText);
    const title = parts[0] || '';
    if (!title) continue;
    const p3 = parts[3] || '';
    const p4 = parts[4] || '';
    const duration = isDurationLike(p4) ? p4 : (isDurationLike(p3) ? p3 : '');
    const cover = isDurationLike(p3) && !p4 ? '' : (p4 ? p3 : (isDurationLike(p3) ? '' : p3));
    tracks.push(normalizeTrack({
      title,
      artist: parts[1] || '未知艺术家',
      album: parts[2] || '未知专辑',
      cover,
      duration,
      trackNumber: tracks.length + 1
    }, tracks.length));
  }
  return { name: baseName, tracks };
}

function parseJson(text, baseName) {
  let data;
  try { data = JSON.parse(String(text || '').replace(/^\uFEFF/, '')); }
  catch (e) { throw new Error('JSON 格式不正确：' + e.message); }
  const meta = (!Array.isArray(data) && data && typeof data === 'object') ? data : {};
  let list = Array.isArray(data) ? data
    : (data.tracks || data.songs || data.items || data.list || data.playlist?.tracks || data.playlist?.songs);
  if (!Array.isArray(list)) list = [];
  const name = cleanText(meta.name || meta.playlistName || meta.playlist?.name || meta.title || baseName) || baseName;
  const cover = cleanText(meta.cover || meta.coverUrl || meta.artwork || '');
  const tracks = list.map((x, i) => normalizeTrack(x, i)).filter(Boolean);
  return { name, cover, tracks };
}

function parseFile(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const baseName = path.basename(filePath, path.extname(filePath)).replace(/^[\s._-]+/, '') || '导入歌单';
  const explicitName = extractTextName(text);
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') {
    const r = parseJson(text, baseName);
    if (explicitName && !r.name) r.name = explicitName;
    r.sourceLabel = path.basename(filePath);
    r.baseDir = path.dirname(filePath);
    return r;
  }
  const first = String(text).split(/\r?\n/).map(cleanText).find(Boolean) || '';
  const delim = detectDelimiter(first);
  const fields = splitDelimited(first, delim);
  let r;
  if (ext === '.csv' || isHeaderRow(fields) || (fields.length > 1 && delim !== '\t')) {
    r = parseTable(text, baseName);
  } else {
    r = parseTextLines(text, baseName);
  }
  if (explicitName) r.name = explicitName;
  r.sourceLabel = path.basename(filePath);
  r.baseDir = path.dirname(filePath);
  return r;
}

function parseText(text, name) {
  const baseName = cleanText(name) || '导入歌单';
  const explicitName = extractTextName(text);
  const trimmed = String(text || '').trim();
  let r;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) r = parseJson(text, baseName);
  else {
    const first = trimmed.split(/\r?\n/).find(Boolean) || '';
    const delim = detectDelimiter(first);
    const fields = splitDelimited(first, delim);
    r = (isHeaderRow(fields) || (fields.length > 1 && delim !== '\t')) ? parseTable(text, baseName) : parseTextLines(text, baseName);
  }
  if (explicitName) r.name = explicitName;
  r.sourceLabel = '粘贴文本';
  r.baseDir = '';
  return r;
}

function normAlbum(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[（(][^)）]*[)）]/g, '')
    .replace(/[\s.·'’\-_/]/g, '') || '未知专辑';
}

function httpImage(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new Error('封面地址无效')); }
    if (!/^https?:$/.test(u.protocol)) return reject(new Error('封面只支持 http/https'));
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, {
      headers: { 'User-Agent': 'parallel/0.1 (local playlist import)' }
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 3) {
        res.resume();
        resolve(httpImage(new URL(res.headers.location, u).toString(), redirects + 1));
        return;
      }
      if (res.statusCode >= 400) { res.resume(); return reject(new Error('封面 HTTP ' + res.statusCode)); }
      const type = String(res.headers['content-type'] || '');
      if (type && !/^image\//i.test(type) && !/octet-stream/i.test(type)) {
        res.resume();
        return reject(new Error('封面不是图片'));
      }
      let size = 0;
      const chunks = [];
      res.on('data', (d) => {
        size += d.length;
        if (size > 8 * 1024 * 1024) { req.destroy(new Error('封面超过 8MB')); return; }
        chunks.push(d);
      });
      res.on('end', () => resolve({ data: Buffer.concat(chunks), ext: type }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('封面下载超时')));
  });
}

async function resolveCover(raw, baseDir, saveCover, cache) {
  const s = cleanText(raw);
  if (!s) return null;
  if (s.startsWith('gpmedia://')) return s;
  if (cache.has(s)) return cache.get(s);
  let result = null;
  if (/^https?:\/\//i.test(s)) {
    try {
      const r = await httpImage(s);
      result = saveCover(r.data, r.ext);
    } catch { result = null; }
  } else {
    let p = s;
    if (!path.isAbsolute(p) && baseDir) p = path.resolve(baseDir, p);
    try {
      const data = fs.readFileSync(p);
      if (data.length) result = saveCover(data, p);
    } catch { result = null; }
  }
  cache.set(s, result);
  return result;
}

async function buildContainer({ name, tracks, baseDir, sourceLabel, coverRaw, saveCover, now }) {
  const clean = (tracks || []).filter(t => t && t.title).map((t, i) => ({ ...t, order: Number.isFinite(t.order) ? t.order : i }));
  const cid = 'imp_' + hash([sourceLabel || '', name || '', clean.map(t => [t.title, t.artist, t.album].join('|')).join('\n')].join('|')).slice(0, 12);
  const albumMap = new Map();
  for (const t of clean) {
    const albumName = t.album || '未知专辑';
    const ak = normAlbum(albumName);
    if (!albumMap.has(ak)) albumMap.set(ak, { key: ak, name: albumName, artist: t.artist || '未知艺术家', tracks: [], cover: null, artists: new Set() });
    const al = albumMap.get(ak);
    if (t.artist) al.artists.add(t.artist);
    al.tracks.push(t);
  }
  const coverCache = new Map();
  const containerCover = await resolveCover(coverRaw, baseDir, saveCover, coverCache);
  for (const al of albumMap.values()) {
    al.tracks.sort((a, b) => (a.trackNumber || 0) - (b.trackNumber || 0) || a.order - b.order);
    for (const t of al.tracks) {
      t.cover = await resolveCover(t.coverRaw, baseDir, saveCover, coverCache);
      t.source = 'import';
      t.containerId = cid;
      t.id = 'imp:' + cid + ':' + hash([t.title, t.artist, t.album, t.trackNumber, t.order].join('|')).slice(0, 10);
    }
    if (al.artists.size > 1) al.artist = '多位艺术家';
    al.cover = al.tracks.find(t => t.cover)?.cover || null;
    al.key = 'imp:' + cid + ':' + al.key;
    delete al.artists;
  }
  const albums = [...albumMap.values()];
  return {
    id: cid,
    name: cleanText(name) || '导入歌单',
    sourceLabel: cleanText(sourceLabel) || '手动导入',
    importedAt: now || Date.now(),
    updatedAt: now || Date.now(),
    trackCount: clean.length,
    albumCount: albums.length,
    cover: containerCover || albums.find(a => a.cover)?.cover || null,
    albums
  };
}

module.exports = { parseFile, parseText, buildContainer, normAlbum };

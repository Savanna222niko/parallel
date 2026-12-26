/* Apple Music 导入（免开发者账号）
   原理：Apple Music 的「分享链接」页面是公开的，服务端已把完整曲目表渲染进
   <script id="serialized-server-data"> 里。直接读这张公开页面即可拿到
   歌名 / 歌手 / 专辑 / 时长 / 封面 / 目录 ID，不需要 Developer Token，
   也不接触任何受 DRM 保护的音频。
   预览片段与发行年份用公开的 iTunes Lookup API 补齐（同样免费、无需鉴权）。 */

const https = require('https');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function httpGet(url, { binary = false, timeout = 30000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: Object.assign({ 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' }, headers)
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(httpGet(new URL(res.headers.location, url).toString(), { binary, timeout, headers }));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => resolve(binary ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8')));
      res.on('error', reject);
    });
    req.setTimeout(timeout, () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
  });
}

/* 支持歌单 / 专辑分享链接；storefront 从链接里取，默认 cn */
function parseShareUrl(input) {
  const raw = String(input || '').trim();
  const m = raw.match(/https?:\/\/music\.apple\.com\/([a-z]{2})\/(playlist|album)\/[^\s]*/i);
  if (!m) return null;
  const url = m[0].split(/[?#]/)[0];
  const id = url.split('/').pop();
  return { url, storefront: m[1].toLowerCase(), kind: m[2].toLowerCase(), id };
}

function pageData(html) {
  const m = html.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('页面里没有曲目数据（链接可能不是公开分享链接）');
  return JSON.parse(m[1]);
}

function linkInfo(links) {
  const out = [];
  for (const l of links || []) {
    const dest = l && l.segue && l.segue.destination;
    const cd = dest && dest.contentDescriptor;
    if (!cd) continue;
    out.push({ kind: cd.kind, id: cd.identifiers && cd.identifiers.storeAdamID, title: l.title });
  }
  return out;
}

function artworkUrl(art, size) {
  if (!art || !art.url) return null;
  return art.url.replace('{w}', String(size)).replace('{h}', String(size)).replace('{f}', 'jpg').replace('{c}', 'bb');
}

/* 把公开页面里的曲目表转成播放器认识的字段 */
async function fetchContainer(input, opts = {}) {
  const info = parseShareUrl(input);
  if (!info) throw new Error('请粘贴 Apple Music 的歌单或专辑分享链接');
  const html = await httpGet(info.url);
  const json = pageData(html);
  const page = (json.data && json.data[0] && json.data[0].data) || {};
  const sections = page.sections || [];
  const header = (sections.find(s => s.itemKind === 'containerDetailHeaderLockup') || {}).items || [];
  const name = (header[0] && header[0].title) || '未命名';
  const declared = (header[0] && header[0].trackCount) || 0;

  const tracks = [];
  for (const sec of sections) {
    if (sec.itemKind !== 'trackLockup') continue;
    for (const it of sec.items || []) {
      const cd = it.contentDescriptor || {};
      const songId = cd.identifiers && cd.identifiers.storeAdamID;
      if (!songId) continue;
      const subs = linkInfo(it.subtitleLinks);
      const tert = linkInfo(it.tertiaryLinks);
      const albumLink = tert.find(x => x.kind === 'album') || {};
      const artistLink = subs.find(x => x.kind === 'artist') || {};
      const art = it.artwork && it.artwork.dictionary;
      tracks.push({
        source: 'apple',
        amId: songId,
        catalogId: songId,
        title: it.title || '未知歌曲',
        artist: it.artistName || (subs[0] && subs[0].title) || '未知艺术家',
        artistId: artistLink.id || null,
        album: albumLink.title || '',
        albumId: albumLink.id || null,
        duration: (it.duration || 0) / 1000,
        year: '',
        artwork: artworkUrl(art, 600),
        artworkColors: art ? { bg: art.bgColor, text: art.textColor1 } : null,
        url: cd.url || null,
        container: name,
        containerId: info.id,
        containerKind: info.kind
      });
    }
  }
  return {
    id: info.id, kind: info.kind, name, url: info.url, storefront: info.storefront,
    declaredCount: declared, tracks,
    truncated: declared > tracks.length
  };
}

/* 公开 iTunes Lookup：补 30 秒官方试听、发行年份、缺失的专辑名 */
async function enrich(tracks, storefront, onProgress) {
  const ids = [...new Set(tracks.map(t => t.catalogId).filter(Boolean))];
  const byId = new Map();
  const BATCH = 100;
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const url = `https://itunes.apple.com/lookup?id=${chunk.join(',')}&country=${storefront.toUpperCase()}&entity=song&limit=${chunk.length}`;
    try {
      const data = JSON.parse(await httpGet(url));
      for (const r of data.results || []) {
        if (r.wrapperType === 'track' || r.kind === 'song') byId.set(String(r.trackId), r);
      }
    } catch { /* 补不到就算了，不影响导入 */ }
    if (onProgress) onProgress(Math.min(i + BATCH, ids.length), ids.length);
  }
  for (const t of tracks) {
    const r = byId.get(String(t.catalogId));
    if (!r) continue;
    t.previewUrl = r.previewUrl || null;
    if (r.releaseDate) t.year = String(r.releaseDate).slice(0, 4);
    if (!t.album && r.collectionName) t.album = r.collectionName;
    if (!t.artwork && r.artworkUrl100) t.artwork = r.artworkUrl100.replace('100x100', '600x600');
  }
  return tracks;
}

/* 封面下载到本地 covers/，按 URL 去重，同一张专辑只下一次 */
async function cacheCovers(tracks, saveCover, onProgress) {
  const urls = [...new Set(tracks.map(t => t.artwork).filter(Boolean))];
  const map = new Map();
  let done = 0;
  const worker = async () => {
    while (urls.length) {
      const u = urls.shift();
      try {
        const buf = await httpGet(u, { binary: true, timeout: 20000 });
        map.set(u, saveCover(buf, 'jpg'));
      } catch { /* 单张失败不影响整体 */ }
      done++;
      if (onProgress && done % 5 === 0) onProgress(done, map.size);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  for (const t of tracks) if (t.artwork && map.has(t.artwork)) t.cover = map.get(t.artwork);
  return tracks;
}

/* 按歌名/专辑+歌手找高清封面（公开接口，无需 token；CN 区搜索常返回空，故多区回退） */
async function findCover(title, artist, album) {
  const cleanArtist = (artist || '').split(/[—\-–·]/)[0].trim();
  const tries = [
    { term: [title, cleanArtist].join(' '), entity: 'song' },
    { term: [album, cleanArtist].join(' '), entity: 'album' },
    { term: title, entity: 'song' },
    { term: [album, cleanArtist].join(' '), entity: 'song' }
  ].filter(t => t.term.trim());
  for (const c of ['CN', 'TW', 'US', 'HK']) {
    for (const t of tries) {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(t.term)}&entity=${t.entity}&limit=5&country=${c}`;
      try {
        const data = JSON.parse(await httpGet(url));
        const hit = (data.results || []).find(r => r.artworkUrl100);
        if (hit) return hit.artworkUrl100.replace('100x100', '600x600');
      } catch { /* 换下一个 */ }
    }
  }
  return null;
}

function download(url) { return httpGet(url, { binary: true, timeout: 20000 }); }

/* ---------------- 公开元数据检索（只有信息，没有音频） ----------------
   用 iTunes Search / Lookup 公开接口按名字找专辑、曲目、封面、年份，
   生成「空壳专辑」：能进 Cover Flow 浏览，但没有音源，不能播放也不能下载。 */

function artAt(url, size) {
  if (!url) return null;
  return String(url).replace(/\/\d+x\d+bb\./, `/${size}x${size}bb.`);
}

async function fetchJson(url) {
  try { return JSON.parse(await httpGet(url)); } catch { return { results: [] }; }
}

/* 名称相似度：完全命中 > 开头命中 > 包含命中，避免「范特西」搜出一堆贝多芬 */
function nameScore(text, term) {
  const t = String(text || '').toLowerCase().replace(/[\s\-_·'’.,，。:：()（）\[\]【】]/g, '');
  const q = String(term || '').toLowerCase().replace(/[\s\-_·'’.,，。:：()（）\[\]【】]/g, '');
  if (!t || !q) return 0;
  if (t === q) return 100;
  if (t.startsWith(q)) return 70;
  if (t.includes(q)) return 45;
  if (q.includes(t) && t.length >= 2) return 25;
  return 0;
}

async function searchApple(term, countries, opts) {
  const raw = String(term || '').trim();
  if (!raw) return { albums: [], songs: [] };
  const albumsOnly = !!(opts && opts.albumsOnly);
  const q = encodeURIComponent(raw);
  const list = (countries && countries.length ? countries : ['cn', 'tw', 'hk', 'us']);
  const albums = new Map();
  const songs = new Map();
  for (const c of list) {
    const sf = String(c || 'cn').toUpperCase();
    const albumReq = fetchJson(`https://itunes.apple.com/search?term=${q}&entity=album&limit=12&country=${sf}`);
    const [a, s] = albumsOnly
      ? [await albumReq, { results: [] }]
      : await Promise.all([albumReq, fetchJson(`https://itunes.apple.com/search?term=${q}&entity=song&limit=12&country=${sf}`)]);
    for (const r of a.results || []) {
      if (!r.collectionId) continue;
      const id = String(r.collectionId);
      if (albums.has(id)) continue;
      albums.set(id, {
        id,
        name: r.collectionName || '未知专辑',
        artist: r.artistName || '未知艺术家',
        year: String(r.releaseDate || '').slice(0, 4),
        trackCount: r.trackCount || 0,
        cover: artAt(r.artworkUrl100, 600),
        storefront: c || 'cn',
        score: nameScore(r.collectionName, raw) + nameScore(r.artistName, raw) * 0.6
      });
    }
    for (const r of s.results || []) {
      if (!r.trackId || !r.trackName) continue;
      const id = String(r.trackId);
      if (songs.has(id)) continue;
      songs.set(id, {
        id,
        albumId: r.collectionId ? String(r.collectionId) : '',
        title: r.trackName,
        artist: r.artistName || '未知艺术家',
        album: r.collectionName || '',
        year: String(r.releaseDate || '').slice(0, 4),
        duration: (r.trackTimeMillis || 0) / 1000,
        cover: artAt(r.artworkUrl100, 300),
        storefront: c || 'cn',
        score: nameScore(r.trackName, raw) + nameScore(r.artistName, raw) * 0.6
      });
    }
  }
  const albumIds = new Set(albums.keys());
  const byScore = (x, y) => y.score - x.score;
  const keyOf = (name, artist) => String(name || '').toLowerCase().replace(/[\s\-_·'’.,，。:：()（）\[\]【】]/g, '') +
    '|' + String(artist || '').toLowerCase().replace(/[\s\-_·'’.,，。:：()（）\[\]【】]/g, '');
  const seenA = new Set();
  const albumOut = [];
  for (const a of [...albums.values()].filter(x => x.score > 0).sort(byScore)) {
    const k = keyOf(a.name, a.artist);
    if (seenA.has(k)) continue;   /* 同一个专辑在多个区服重复出现，只留第一条 */
    seenA.add(k);
    albumOut.push(a);
  }
  const seenS = new Set();
  const songOut = [];
  for (const s of [...songs.values()].filter(x => x.score > 0).sort(byScore)) {
    if (s.albumId && albumIds.has(s.albumId)) continue;
    const k = keyOf(s.title, s.artist);
    if (seenS.has(k)) continue;
    seenS.add(k);
    songOut.push(s);
  }
  return { albums: albumOut.slice(0, 12), songs: songOut.slice(0, 10) };
}

/* 取一张专辑的公开曲目表（含封面/时长/序号），给空壳专辑用 */
async function fetchAlbumMeta(collectionId, storefront) {
  const sf = String(storefront || 'cn').toUpperCase();
  const data = await fetchJson(
    `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&entity=song&limit=200&country=${sf}`
  );
  const results = data.results || [];
  const album = results.find(r => r.wrapperType === 'collection' || r.wrapperType === 'album') || {};
  const rows = results.filter(r => r.wrapperType === 'track' || r.kind === 'song');
  if (!rows.length) throw new Error('没有取到这张专辑的公开曲目，换一个结果试试');
  const sfLower = String(storefront || 'cn').toLowerCase();
  const tracks = rows.map((r, i) => ({
    title: r.trackName || '未知曲目',
    artist: r.artistName || '未知艺术家',
    album: r.collectionName || album.collectionName || '',
    trackNumber: r.trackNumber || i + 1,
    discNumber: r.discNumber || 1,
    duration: (r.trackTimeMillis || 0) / 1000,
    year: String(r.releaseDate || '').slice(0, 4),
    coverRaw: artAt(r.artworkUrl100, 600),
    catalogId: r.trackId ? String(r.trackId) : '',
    albumId: r.collectionId ? String(r.collectionId) : String(collectionId),
    storefront: sfLower,
    url: r.trackViewUrl || (r.trackId ? `https://music.apple.com/${sfLower}/album/${collectionId}?i=${r.trackId}` : ''),
    previewUrl: r.previewUrl || ''
  }));
  return {
    id: String(collectionId),
    name: album.collectionName || tracks[0].album || '未知专辑',
    artist: album.artistName || tracks[0].artist,
    year: String(album.releaseDate || tracks[0].year || '').slice(0, 4),
    cover: artAt(album.artworkUrl100, 600) || tracks[0].coverRaw,
    storefront: sfLower,
    trackCount: rows.length,
    tracks
  };
}

/* ---------------- Apple Music 网页目录接口（动态封面 / 专辑介绍） ----------------
   iTunes Search / Lookup 不返回动态封面（editorialVideo）和编辑介绍（editorialNotes）。
   这里复用 music.apple.com 网页版自带的 developer token 调 amp-api 的批量专辑接口，
   只读公开的展示素材（HLS 预览视频地址 + 首帧图 + 文字介绍），不涉及音频/DRM。 */
const AMP_ORIGIN = 'https://music.apple.com';
let __ampToken = { token: '', exp: 0 };

function jwtPayload(tok) {
  try {
    const raw = String(tok || '').split('.')[1] || '';
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64 + '='.repeat((4 - b64.length % 4) % 4), 'base64').toString('utf8');
    return JSON.parse(json);
  } catch { return null; }
}

async function getAppleWebToken(force) {
  const now = Date.now() / 1000;
  if (!force && __ampToken.token && __ampToken.exp - now > 300) return __ampToken.token;
  const html = await httpGet(AMP_ORIGIN + '/us/browse', { timeout: 20000 });
  const m = html.match(/src="(\/assets\/index~[^"]+\.js)"/) || html.match(/src="(\/assets\/index[^"]*\.js)"/);
  if (!m) throw new Error('未找到 Apple Music 网页脚本');
  const js = await httpGet(new URL(m[1], AMP_ORIGIN).toString(), { timeout: 30000 });
  const cands = js.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g) || [];
  for (const t of cands) {
    const pay = jwtPayload(t);
    if (!pay) continue;
    if (String(pay.iss || '').includes('AMPWebPlay')) {
      __ampToken = { token: t, exp: Number(pay.exp) || 0 };
      return t;
    }
  }
  throw new Error('未找到 Apple Music 网页令牌');
}

async function ampFetch(url, retry = false) {
  const token = await getAppleWebToken(retry);
  try {
    const raw = await httpGet(url, {
      timeout: 20000,
      headers: {
        Authorization: 'Bearer ' + token,
        Origin: AMP_ORIGIN,
        Referer: AMP_ORIGIN + '/',
        Accept: 'application/json'
      }
    });
    return JSON.parse(raw);
  } catch (e) {
    if (!retry && /HTTP (401|403)/.test(String(e && e.message))) return ampFetch(url, true);
    throw e;
  }
}

/* 取一张 Apple Music 专辑的动态封面 + 文字介绍（没有就返回 null，不抛错） */
async function fetchAlbumExtra(collectionId, storefront) {
  const id = String(collectionId || '').trim();
  if (!id) return { motion: null, notes: null };
  const sf = String(storefront || 'cn').toLowerCase();
  const build = (s) => `https://amp-api.music.apple.com/v1/catalog/${encodeURIComponent(s)}/albums?ids=${encodeURIComponent(id)}&extend=editorialVideo,editorialArtwork&platform=web&l=zh-CN`;
  let data = null;
  try {
    data = await ampFetch(build(sf));
  } catch (e) {
    if (sf !== 'us') { try { data = await ampFetch(build('us')); } catch {} }
    if (!data) throw e;
  }
  const item = (data && data.data && data.data[0]) || null;
  if (!item) return { motion: null, notes: null };
  const at = item.attributes || {};

  const ev = at.editorialVideo || {};
  const sq = ev.motionSquareVideo1x1 || ev.motionDetailSquare || null;
  const tl = ev.motionTallVideo3x4 || ev.motionDetailTall || null;
  let motion = null;
  const primary = (sq && sq.video) ? sq : (tl && tl.video ? tl : null);
  if (primary) {
    motion = {
      square: (sq && sq.video) || (tl && tl.video) || null,
      tall: (tl && tl.video) || null,
      preview: primary.previewFrame ? artworkUrl(primary.previewFrame, 600) : null,
      previewTall: tl && tl.previewFrame ? artworkUrl(tl.previewFrame, 600) : null,
      provider: 'apple'
    };
  }

  const en = at.editorialNotes || null;
  const notes = en && (en.standard || en.short)
    ? { short: String(en.short || '').trim(), standard: String(en.standard || '').trim() }
    : null;

  return {
    motion,
    notes,
    catalog: {
      id,
      storefront: sf,
      url: at.url || null,
      name: at.name || null,
      artist: at.artistName || null,
      genre: at.genreNames || [],
      recordLabel: at.recordLabel || '',
      copyright: at.copyright || '',
      releaseDate: at.releaseDate || '',
      trackCount: at.trackCount || 0
    },
    fetchedAt: Date.now()
  };
}

/* ---------------- Apple Music 官方艺人头像 ----------------
   复用网页版令牌查 amp-api 的艺人搜索，取 Apple Music 官方艺人页的主图（AMCArtistImages / Features
   是真艺人肖像，Music 开头的是 Apple 用专辑封面兜底的占位图）。只读公开展示素材。 */
let __artistFold = null;
function artistFoldText(str) {
  let s = String(str || '').normalize('NFKC');
  try {
    if (!__artistFold) {
      const OpenCC = require('opencc-js');
      __artistFold = OpenCC.Converter({ from: 'tw', to: 'cn' });
    }
    s = __artistFold(s);
  } catch { /* 没有繁简折叠时用原字比较 */ }
  return s;
}
function artistFoldKey(str) {
  return artistFoldText(str).toLowerCase().replace(/[\s.·•'’`\-_&,，、/\\()（）\[\]【】!！?？:：;；~～]/g, '');
}
function artistArtScore(cand, wantKey, allowPartial) {
  const at = (cand && cand.attributes) || {};
  const nameKey = artistFoldKey(at.name);
  if (!nameKey) return -1;
  let base = 0;
  if (nameKey === wantKey) base = 100;
  else if (allowPartial && (nameKey.includes(wantKey) || wantKey.includes(nameKey))) {
    const minLen = Math.min(nameKey.length, wantKey.length);
    if (minLen < 2) return -1;
    base = 40 + Math.min(20, minLen * 2);
  } else return -1;
  const artUrl = String((at.artwork && at.artwork.url) || '');
  let art = 0;
  if (/AMCArtistImages/i.test(artUrl)) art = 30;
  else if (/\/Features/i.test(artUrl)) art = 16;
  else if (/\/Music/i.test(artUrl)) art = 2;
  return base + art;
}
async function fetchArtistArtwork(rawName) {
  const name = String(rawName || '').trim();
  const wantKey = artistFoldKey(name);
  if (!name || !wantKey) return null;
  /* 合作曲目（A & B / A feat. B）没有专属艺人页，不硬套其中某一位的头像 */
  const collab = /[&,，、]|\bfeat\.?\b|\bft\.?\b|\bwith\b|\s+x\s/i.test(name);
  const allowPartial = !collab;
  const term = artistFoldText(name).replace(/\s+/g, ' ').trim();
  let best = null, bestScore = 0;
  const stores = [['cn', 'zh-CN'], ['us', 'en-US']];
  for (const [sf, lang] of stores) {
    let data = null;
    try {
      const url = `https://amp-api.music.apple.com/v1/catalog/${sf}/search?term=${encodeURIComponent(term)}&types=artists&limit=10&platform=web&l=${lang}`;
      data = await ampFetch(url);
    } catch { data = null; }
    const list = (data && data.results && data.results.artists && data.results.artists.data) || [];
    for (const cand of list) {
      const at = cand.attributes || {};
      if (!at.artwork || !at.artwork.url) continue;
      const score = artistArtScore(cand, wantKey, allowPartial);
      if (score > bestScore) {
        bestScore = score;
        best = { cand, sf };
      }
    }
    /* 已经找到同名且是官方艺人肖像（不是专辑封面占位图）就不用再查美区 */
    if (best && bestScore >= 116) break;
  }
  if (!best) return null;
  const at = best.cand.attributes || {};
  const url = artworkUrl(at.artwork, 640);
  if (!url) return null;
  return {
    url,
    id: String(best.cand.id || ''),
    name: at.name || name,
    storefront: best.sf,
    portrait: /AMCArtistImages|\/Features/i.test(String(at.artwork.url || '')),
    provider: 'apple'
  };
}

module.exports = { parseShareUrl, fetchContainer, enrich, cacheCovers, findCover, download, searchApple, fetchAlbumMeta, fetchAlbumExtra, fetchArtistArtwork };
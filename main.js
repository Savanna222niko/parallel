const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, screen, globalShortcut, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const importParse = require('./lib/import-parse');
const catalogStore = require('./lib/catalog');
const tasteStore = require('./lib/taste-store');
const appleMusicDl = require('./lib/apple-music-dl');
const MusicdlBridge = require('./lib/musicdl-bridge');
const OpenCC = require('opencc-js');

const SCRIPT_T2S = OpenCC.Converter({ from: 't', to: 'cn' });
const SCRIPT_S2T = OpenCC.Converter({ from: 'cn', to: 't' });
function scriptConvert(text, to) {
  if (typeof text !== 'string' || !text) return text;
  return to === 't' ? SCRIPT_S2T(text) : SCRIPT_T2S(text);
}

// 产品与数据目录统一为 parallel。
app.setName('parallel');
if (process.platform === 'win32') app.setAppUserModelId('com.parallel.music');
const DATA_DIR = process.env.PARALLEL_DATA_DIR
  ? path.resolve(process.env.PARALLEL_DATA_DIR)
  : path.join(app.getPath('appData'), 'parallel');
(function ensureDataDir() {
  try { if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true }); }
  catch (e) { /* 创建失败不阻塞启动 */ }
})();
app.setPath('userData', DATA_DIR);
const APP_ICON = path.join(__dirname, 'assets', 'icon.ico');

protocol.registerSchemesAsPrivileged([
  { scheme: 'gpmedia', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }
]);

const AUDIO_EXT = new Set([
  '.mp3', '.flac', '.m4a', '.wav', '.ogg', '.oga', '.opus', '.aac',
  '.aiff', '.aif', '.wma', '.ape', '.wv', '.mpc', '.mp+', '.dsf', '.dff',
  '.mka', '.tta', '.spx'
]);

// formats Chromium can play natively; anything else gets transcoded to FLAC
const NATIVE_EXT = new Set(['.mp3', '.flac', '.m4a', '.wav', '.ogg', '.oga', '.opus', '.aac', '.mka']);
// codecs that m4a may carry but Chromium can't decode
const NEEDS_CONVERT_CODEC = new Set(['ALAC', 'APE', 'Monkey\'s Audio', 'WMA', 'WavPack', 'Musepack', 'DSD', 'TTA']);

const libFile = () => path.join(app.getPath('userData'), 'library.json');
/* 下载日期（入库时间）：优先取文件创建时间，取不到再退回修改时间；
   新入库与旧库迁移共用同一套判定，保证「按下载日期」排序有稳定依据 */
function fileDownloadedAt(p) {
  try {
    if (!p) return 0;
    const st = fs.statSync(p);
    const now = Date.now();
    const birth = Number(st.birthtimeMs) || 0;
    if (birth > 0 && birth <= now + 86400000) return birth;
    const mtime = Number(st.mtimeMs) || 0;
    return mtime > 0 && mtime <= now + 86400000 ? mtime : 0;
  } catch (e) { return 0; }
}
function ensureDownloadedAt(list) {
  let changed = false;
  for (const t of (Array.isArray(list) ? list : [])) {
    if (!t || Number(t.downloadedAt) > 0) continue;
    const ts = fileDownloadedAt(t.path);
    if (ts > 0) { t.downloadedAt = ts; changed = true; }
  }
  return changed;
}
const amLibFile = () => path.join(app.getPath('userData'), 'am-library.json');
const importLibFile = () => path.join(app.getPath('userData'), 'import-library.json');
const motionCacheFile = () => path.join(app.getPath('userData'), 'album-motion-cache.json');
const notesCacheFile = () => path.join(app.getPath('userData'), 'album-notes-cache.json');
const artistArtCacheFile = () => path.join(app.getPath('userData'), 'artist-art-cache.json');
const albumTracksCacheFile = () => path.join(app.getPath('userData'), 'album-tracks-cache.json');
/* 繁简折叠：Apple 目录常见繁体专辑名（如「陶喆同名專輯」），本地标签/搜索词是简体，
   不折叠的话同名匹配会全部落空 */
const TRAD_SIMP_PAIRS = '輯辑專专愛爱聲声樂乐說说夢梦舊旧親亲與与來来時时間间為为後后這这個个國国語语風风記记華华東东陳陈衛卫藍蓝綠绿紅红黃黄偉伟傑杰倫伦葉叶飛飞裡里裏里複复雜杂線线點点開开關关門门問问題题無无數数總总結结構构網网頁页書书寫写畫画圖图檔档轉转換换選选擇择該该還还過过進进遠远連连運运達达邊边遊游樣样樹树橋桥車车馬马鳥鸟魚鱼龍龙鳳凤貓猫彈弹詩诗詞词話话誰谁讓让嗎吗麼么豐丰張张劉刘楊杨趙赵孫孙吳吴鄭郑謝谢許许鄧邓蘇苏盧卢蔣蒋蔡蔡賈贾鐘钟鍾钟嚴严龔龚龐庞歐欧陽阳陰阴韓韩顧顾錢钱湯汤馮冯範范樓楼驚惊嘆叹號号義义滿满漢汉讀读聽听寶宝貴贵島岛嶺岭頭头雙双離离難难歸归戀恋淚泪傷伤懷怀憶忆願愿歲岁紀纪錄录響响戲戏劇剧團团簡简機机場场灘滩亂乱見见鋼钢溫温於于發发现现決决覺觉擁拥燈灯獨独靈灵殘残單单';
const TRAD_SIMP_MAP = (() => {
  const m = Object.create(null);
  const chars = Array.from(TRAD_SIMP_PAIRS);
  for (let i = 0; i + 1 < chars.length; i += 2) m[chars[i]] = chars[i + 1];
  return m;
})();
function foldTrad(s) {
  let out = '';
  for (const ch of String(s || '')) out += TRAD_SIMP_MAP[ch] || ch;
  return out;
}
function normAlbumKey(name) {
  return foldTrad(String(name || '').toLowerCase())
    .replace(/[（(][^)）]*[)）]/g, '')
    .replace(/[\s.·'’\-_]/g, '');
}
function normArtistKey(artist) {
  return foldTrad(String(artist || '').toLowerCase()).split(/[—\-–·,&，、/]/)[0]
    .replace(/[\s.·'’\-_]/g, '').trim();
}
/* 专辑名相似度兜底（繁简之外还有译名/标点差异时用） */
function titleSimilar(a, b) {
  const x = Array.from(a || ''), y = Array.from(b || '');
  if (!x.length || !y.length) return 0;
  const short = x.length <= y.length ? x : y;
  const long = x.length <= y.length ? y : x;
  let hit = 0;
  const rest = long.slice();
  for (const ch of short) {
    const i = rest.indexOf(ch);
    if (i >= 0) { hit++; rest.splice(i, 1); }
  }
  return (2 * hit) / (x.length + y.length);
}
/* 在 Apple Music 搜索结果里挑同名且同歌手的专辑，避免把别家同名专辑的介绍贴过来 */
function pickAppleAlbum(list, name, artist) {
  const key = normAlbumKey(name);
  if (!key) return null;
  const ak = normArtistKey(artist);
  const artistNorm = foldTrad(String(artist || '').toLowerCase());
  let best = null, bestScore = 0;
  for (const a of list || []) {
    const nk = normAlbumKey(a && a.name);
    if (!nk) continue;
    const exact = nk === key;
    const partial = exact || nk.includes(key) || (key.includes(nk) && key.length >= 2);
    const sim = partial ? 1 : titleSimilar(nk, key);
    if (!partial && sim < 0.62) continue;
    const aak = normArtistKey(a.artist);
    const artistHit = !ak || !aak || aak.includes(ak) || ak.includes(aak) ||
      foldTrad(String(a.artist || '').toLowerCase()).includes(artistNorm);
    if (!artistHit) continue;
    const score = (exact ? 10 : partial ? 6 : Math.round(sim * 5)) + (artistHit ? 4 : 0);
    if (score > bestScore) { best = a; bestScore = score; }
  }
  return best;
}
/* 多个入口（动态封面 / 完整专辑）共用一次专辑搜索，并仅在无结果时退避重试一次，避免同时请求 iTunes 触发限流 */
const appleAlbumSearchCache = new Map();
const appleAlbumSearchInflight = new Map();
function searchAppleAlbums(term) {
  const raw = String(term || '').trim();
  const key = raw.toLowerCase();
  if (!key) return Promise.resolve([]);
  const hit = appleAlbumSearchCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return Promise.resolve(hit.albums);
  if (appleAlbumSearchInflight.has(key)) return appleAlbumSearchInflight.get(key);
  const req = (async () => {
    const am = require('./lib/am-import');
    let res = await am.searchApple(raw, null, { albumsOnly: true });
    let albums = (res && res.albums) || [];
    if (!albums.length) {
      await new Promise(r => setTimeout(r, 500));
      res = await am.searchApple(raw, null, { albumsOnly: true });
      albums = (res && res.albums) || [];
    }
    return albums;
  })().then((albums) => {
    if (albums.length) appleAlbumSearchCache.set(key, { albums, at: Date.now() });
    return albums;
  }).finally(() => { appleAlbumSearchInflight.delete(key); });
  appleAlbumSearchInflight.set(key, req);
  return req;
}
function saveCachedMotion(name, motion) {
  try {
    const k = normAlbumKey(name);
    if (!k || !motion) return;
    const c = readJSON(motionCacheFile(), {}) || {};
    c[k] = { motion, at: Date.now() };
    writeJSON(motionCacheFile(), c);
  } catch { /* 缓存写失败不影响主流程 */ }
}
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const overridesFile = () => path.join(app.getPath('userData'), 'overrides.json');
const winStateFile = () => path.join(app.getPath('userData'), 'window-state.json');
const coversDir = () => path.join(app.getPath('userData'), 'covers');
const coversThumbDir = () => path.join(app.getPath('userData'), 'covers-thumb');
function coverThumbName(name) {
  return path.basename(decodeURIComponent(name || '')).replace(/\.[^.]+$/, '') + '.jpg';
}
function writeCoverThumb(src, name) {
  try {
    fs.mkdirSync(coversThumbDir(), { recursive: true });
    const out = path.join(coversThumbDir(), coverThumbName(name));
    if (fs.existsSync(out)) return;
    const img = nativeImage.createFromPath(src);
    if (!img || img.isEmpty()) return;
    const { width, height } = img.getSize();
    if (!width || !height) return;
    const side = Math.min(width, height);
    let im = img;
    if (width !== height) im = img.crop({ x: Math.round((width - side) / 2), y: Math.round((height - side) / 2), width: side, height: side });
    if (side > 384) im = im.resize({ width: 384, height: 384, quality: 'good' });
    fs.writeFileSync(out, im.toJPEG(82));
  } catch { /* 缩略图失败时仍可回退到原封面 */ }
}

function boundsOnScreen(b) {
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.width) || !Number.isFinite(b.height)) return false;
  return screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80
      && b.y < a.y + a.height - 60 && b.y + b.height > a.y + 40;
  });
}
function debounce(fn, ms) {
  let timer = null;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}
function saveCover(data, extHint) {
  const hash = crypto.createHash('md5').update(data).digest('hex').slice(0, 16);
  const ext = (extHint || '').toLowerCase().includes('png') ? 'png' : 'jpg';
  const p = path.join(coversDir(), hash + '.' + ext);
  if (!fs.existsSync(p)) fs.writeFileSync(p, data);
  writeCoverThumb(p, path.basename(p));
  return 'gpmedia://cover/' + hash + '.' + ext;
}

/* ---- 手动歌单导入：只存 Metadata 与封面，不存音频 ---- */
function readImportStore() {
  const s = readJSON(importLibFile(), { version: 1, containers: [] });
  if (!s || !Array.isArray(s.containers)) return { version: 1, containers: [] };
  return s;
}
async function saveImportedPlaylist(parsed) {
  const container = await importParse.buildContainer({
    name: parsed.name,
    tracks: parsed.tracks,
    baseDir: parsed.baseDir,
    sourceLabel: parsed.sourceLabel,
    coverRaw: parsed.cover,
    saveCover,
    now: Date.now()
  });
  const store = readImportStore();
  store.containers = store.containers.filter(c => c.id !== container.id);
  store.containers.unshift(container);
  writeJSON(importLibFile(), store);
  return { store, container };
}

function walkAudio(dir, out, depth = 0) {
  if (depth > 8) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkAudio(p, out, depth + 1);
    else if (AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(p);
  }
}

let win, miniWin = null, lyricsWin = null;
let miniTop = true;
let lastState = null;
let amBridge = null;
let amBridgeKey = '';
const amCoverCache = new Map();

/* ---- Apple Music bridge (Windows SMTC) ---- */
function psExe() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}
function amScript() { return path.join(__dirname, 'scripts', 'am-smtc.ps1'); }

function stopAmBridge() {
  if (amBridge) {
    try { amBridge.kill(); } catch { /* ignore */ }
    amBridge = null;
  }
  amBridgeKey = '';
  return true;
}

function startAmBridge() {
  if (amBridge) return true;
  try {
    amBridge = spawn(psExe(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', amScript()], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    });
    amBridge.stdout.setEncoding('utf8');
    amBridge.stdout.on('data', (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.trim().startsWith('{')) continue;
        let s;
        try { s = JSON.parse(line); } catch { continue; }
        sendAmState(s);
      }
    });
    amBridge.on('exit', () => { amBridge = null; });
    amBridge.on('error', () => { amBridge = null; });
  } catch { amBridge = null; }
  return !!amBridge;
}
function sendAmState(s) {
  if (!win || win.isDestroyed()) return;
  if (!s.app) { win.webContents.send('am:state', { app: false }); amBridgeKey = ''; return; }
  let artist = s.artist || '';
  let album = s.album || '';
  const parts = artist.split(/\s+[—–]\s+/);
  if (parts.length >= 2 && !album) { artist = parts[0].trim(); album = parts.slice(1).join(' ').trim(); }
  const key = (s.title || '') + '|' + artist;
  win.webContents.send('am:state', { ...s, artist, album, cover: amCoverCache.get(key) || null });
  if (key === amBridgeKey || !s.title) return;
  amBridgeKey = key;
  if (amCoverCache.has(key)) return;
  amCoverCache.set(key, null);
  const am = require('./lib/am-import');
  am.findCover(s.title, artist, album).then(url => url && am.download(url)).then(buf => {
    if (!buf) { amCoverCache.delete(key); return; }
    const cov = saveCover(buf, 'jpg');
    amCoverCache.set(key, cov);
    if (win && !win.isDestroyed() && amBridgeKey === key) win.webContents.send('am:state', { ...s, artist, album, cover: cov });
  }).catch(() => { amCoverCache.delete(key); });
}

function amBridgeCmd(cmd) {
  return new Promise((resolve) => {
    try {
      const p = spawn(psExe(), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', amScript(), '-Cmd', cmd], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
      });
      let out = '';
      p.stdout.on('data', d => out += d);
      p.on('close', () => {
        try { resolve(JSON.parse(out.trim().split(/\r?\n/).pop() || '{}')); }
        catch { resolve({ ok: false }); }
      });
      p.on('error', () => resolve({ ok: false }));
    } catch { resolve({ ok: false }); }
  });
}


function convertedDir() { return path.join(app.getPath('userData'), 'converted'); }

function ffmpegPath() {
  try { return require('@ffmpeg-installer/ffmpeg').path; } catch { return null; }
}

/* music-metadata often reports no codec for MP4 containers — read the atoms directly.
   Chromium decodes AAC but not ALAC, and both live inside .m4a, so we must tell them apart. */
function sniffCodec(file, ext, metaCodec) {
  if (metaCodec && /ALAC/i.test(metaCodec)) return 'ALAC';
  if (!['.m4a', '.mp4', '.m4b', '.mov'].includes(ext)) return metaCodec || '';
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const s = buf.subarray(0, n).toString('latin1');
    if (s.includes('alac')) return 'ALAC';
    if (s.includes('mp4a') || s.includes('esds')) return 'AAC';
  } catch { /* ignore */ }
  return metaCodec || '';
}

/* transcode anything Chromium can't decode into FLAC (lossless, natively playable) */
function convertToFlac(src, progressCb) {
  return new Promise((resolve, reject) => {
    const bin = ffmpegPath();
    if (!bin) return reject(new Error('ffmpeg 不可用'));
    const out = path.join(convertedDir(), crypto.createHash('md5').update(src).digest('hex').slice(0, 16) + '.flac');
    if (fs.existsSync(out) && fs.statSync(out).size > 0) return resolve(out);
    fs.mkdirSync(convertedDir(), { recursive: true });
    const { spawn } = require('child_process');
    const p = spawn(bin, ['-y', '-i', src, '-vn', '-c:a', 'flac', '-compression_level', '5', out]);
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('close', (code) => {
      if (code === 0 && fs.existsSync(out) && fs.statSync(out).size > 0) resolve(out);
      else reject(new Error('转码失败: ' + err.slice(-160)));
    });
    p.on('error', reject);
  });
}

/* 清掉已不在当前曲库里的旧转码缓存，避免旧文件长期堆积占空间 */
function pruneConvertedCache() {
  try {
    const dir = convertedDir();
    if (!fs.existsSync(dir)) return;
    const lib = readJSON(libFile(), []) || [];
    const keep = new Set(lib.filter(t => t && t.path).map(t =>
      crypto.createHash('md5').update(String(t.path)).digest('hex').slice(0, 16) + '.flac'));
    for (const f of fs.readdirSync(dir)) {
      if (!/\.flac$/i.test(f) || keep.has(f)) continue;
      try { fs.unlinkSync(path.join(dir, f)); } catch { /* 占用中的文件下次再清 */ }
    }
  } catch { /* 清理失败不影响启动 */ }
}

async function scanAndMerge(dirs) {
  const files = [];
  for (const d of dirs) walkAudio(d, files);
  const mm = await import('music-metadata');
  const existing = readJSON(libFile(), []);
  const byPath = new Map(existing.map(t => [t.path, t]));
  let done = 0;

  for (const file of files) {
    const prev = byPath.get(file);
    const needsParse = !prev || !prev.cover || !prev.codec || !prev.genre || prev.artist === '未知艺术家' || prev.lrc === undefined;
    if (needsParse) {
      const track = prev || {
        id: crypto.createHash('md5').update(file).digest('hex').slice(0, 12),
        path: file,
        title: path.basename(file, path.extname(file)),
        artist: '未知艺术家', album: '未知专辑',
        duration: 0, year: '', cover: null, lrc: '', source: 'local',
        downloadedAt: fileDownloadedAt(file) || Date.now()
      };
      try {
        const meta = await mm.parseFile(file, { duration: true, skipCovers: false });
        const c = meta.common;
        if (c.title) track.title = c.title;
        if (c.artist) track.artist = c.artist;
        if (c.album) track.album = c.album;
        if (c.year) track.year = String(c.year);
        if (c.genre && c.genre.length) track.genre = String(c.genre[0]);
        if (meta.format.duration) track.duration = meta.format.duration;
        if (meta.format.codec) track.codec = meta.format.codec;
        if (meta.format.container) track.container = meta.format.container;
        const pic = (c.picture || [])[0];
        if (pic && pic.data && pic.data.length) track.cover = saveCover(pic.data, pic.format);
        const ly = c.lyrics;
        if (ly && ly.length) {
          track.lrc = ly.map(l => typeof l === 'string' ? l : (l.text || '')).join('\n');
        }
      } catch { /* keep defaults */ }

      const ext = path.extname(file).toLowerCase();
      track.codec = sniffCodec(file, ext, track.codec);
      track.needsConvert = !NATIVE_EXT.has(ext) || NEEDS_CONVERT_CODEC.has(track.codec || '');

      const base = file.slice(0, file.length - path.extname(file).length);
      try {
        const side = JSON.parse(fs.readFileSync(base + '.json', 'utf8'));
        for (const k of ['title', 'artist', 'album', 'year']) if (side[k]) track[k] = String(side[k]);
      } catch { /* no sidecar json */ }
      try {
        const lrcText = fs.readFileSync(base + '.lrc', 'utf8');
        if (lrcText.trim()) track.lrc = lrcText;
      } catch { /* no sidecar lrc */ }
      if (track.lrc === undefined) track.lrc = '';

      if (!track.cover) {
        const candidates = [base + '.jpg', base + '.png', base + '.jpeg',
          path.join(path.dirname(file), 'folder.jpg'), path.join(path.dirname(file), 'cover.jpg')];
        for (const cand of candidates) {
          try {
            const data = fs.readFileSync(cand);
            if (data.length) { track.cover = saveCover(data, cand); break; }
          } catch { /* next */ }
        }
      }
      byPath.set(file, track);
    }
    const merged = byPath.get(file);
    if (merged && !(Number(merged.downloadedAt) > 0)) {
      merged.downloadedAt = fileDownloadedAt(file) || Date.now();
      byPath.set(file, merged);
    }
    // .lrc sidecar is re-checked on every scan so adding lyrics later just works
    const lrcBase = file.slice(0, file.length - path.extname(file).length);
    try {
      const lrcText = fs.readFileSync(lrcBase + '.lrc', 'utf8');
      const t = byPath.get(file);
      if (t && lrcText.trim()) t.lrc = lrcText;
    } catch { /* no lrc */ }
    done++;
    if (win && (done % 10 === 0 || done === files.length)) {
      win.webContents.send('scan:progress', { done, total: files.length });
    }
  }

  const library = [];
  for (const [p, t] of byPath) {
    if (fs.existsSync(p) && AUDIO_EXT.has(path.extname(p).toLowerCase())) library.push(t);
    else byPath.delete(p);
  }
  const ov = readJSON(overridesFile(), {});
  for (const t of library) { const o = ov[t.path]; if (o) Object.assign(t, o); }
  writeJSON(libFile(), library);
  return library;
}

const webPrefs = () => ({
  preload: path.join(__dirname, 'preload.js'),
  contextIsolation: true, nodeIntegration: false
});

function openMini() {
  if (miniWin) { miniWin.show(); miniWin.focus(); return; }
  miniTop = true;
  const saved = (readJSON(winStateFile(), {}) || {}).mini;
  const useSaved = saved && Number.isFinite(saved.width) && Number.isFinite(saved.height) && boundsOnScreen(saved);
  miniWin = new BrowserWindow({
    width: useSaved ? saved.width : 420,
    height: useSaved ? saved.height : 190,
    x: useSaved ? saved.x : undefined,
    y: useSaved ? saved.y : undefined,
    frame: false, backgroundColor: '#101016',
    resizable: true, minWidth: 340, minHeight: 120,
    alwaysOnTop: true, webPreferences: webPrefs(), icon: APP_ICON
  });
  miniWin.loadFile(path.join(__dirname, 'renderer', 'mini.html'));
  miniWin.webContents.once('did-finish-load', () => { if (lastState) miniWin.webContents.send('player:state', lastState); });
  const saveMiniState = () => {
    if (!miniWin || miniWin.isDestroyed() || miniWin.isMinimized()) return;
    const st = readJSON(winStateFile(), {}) || {};
    st.mini = miniWin.getNormalBounds();
    writeJSON(winStateFile(), st);
  };
  const rememberMini = debounce(saveMiniState, 500);
  miniWin.on('resize', rememberMini);
  miniWin.on('move', rememberMini);
  miniWin.on('close', saveMiniState);
  miniWin.on('restore', () => {
    if (!miniWin) return;
    miniWin.setAlwaysOnTop(miniTop);
    if (lastState) miniWin.webContents.send('player:state', lastState);
  });
  miniWin.on('closed', () => { miniWin = null; });
}

function createWindow() {
  const saved = (readJSON(winStateFile(), {}) || {}).main;
  const useSaved = saved && Number.isFinite(saved.width) && Number.isFinite(saved.height) && boundsOnScreen(saved);
  win = new BrowserWindow({
    width: useSaved ? saved.width : 1280,
    height: useSaved ? saved.height : 820,
    x: useSaved ? saved.x : undefined,
    y: useSaved ? saved.y : undefined,
    minWidth: 980, minHeight: 640,
    resizable: true, maximizable: true, fullscreenable: true,
    frame: false, backgroundColor: '#0a0a0f', titleBarStyle: 'hidden',
    webPreferences: webPrefs(), icon: APP_ICON
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  const saveMainState = () => {
    if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const st = readJSON(winStateFile(), {}) || {};
    st.main = win.getNormalBounds();
    writeJSON(winStateFile(), st);
  };
  const rememberMain = debounce(saveMainState, 500);
  win.on('resize', rememberMain);
  win.on('move', rememberMain);
  win.on('close', saveMainState);
  win.on('closed', () => { stopAmBridge(); win = null; app.quit(); });
  installCaptureHooks();
}

function toggleLyrics() {
  if (lyricsWin) { lyricsWin.close(); return; }
  const wa = screen.getPrimaryDisplay().workAreaSize;
  lyricsWin = new BrowserWindow({
    width: 880, height: 150,
    x: Math.round((wa.width - 880) / 2), y: wa.height - 180,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, hasShadow: false, webPreferences: webPrefs(), icon: APP_ICON
  });
  lyricsWin.loadFile(path.join(__dirname, 'renderer', 'lyrics.html'));
  lyricsWin.setAlwaysOnTop(true, 'screen-saver');
  lyricsWin.webContents.once('did-finish-load', () => { if (lastState) lyricsWin.webContents.send('player:state', lastState); });
  lyricsWin.on('closed', () => { lyricsWin = null; });
}

function installCaptureHooks() {
  if (!process.env.GP_CAPTURE) return;
  win.webContents.once('did-finish-load', async () => {
    await new Promise(r => setTimeout(r, 2500));
    try {
      if (process.env.GP_SCAN_DIR) {
        await scanAndMerge([process.env.GP_SCAN_DIR]);
        await win.webContents.executeJavaScript('(async()=>{library=await window.api.loadLibrary();renderFlow();renderList();renderAlbums();})()');
        if (process.env.GP_FLOW_INDEX) {
          await win.webContents.executeJavaScript(`flowIndex=${+process.env.GP_FLOW_INDEX};renderFlow()`);
        }
        await new Promise(r => setTimeout(r, 1500));
      }
      if (process.env.GP_VIEW) await win.webContents.executeJavaScript(`switchView('${process.env.GP_VIEW}')`);
      if (process.env.GP_THEME) {
        await win.webContents.executeJavaScript(`settings.theme='${process.env.GP_THEME}';applyTheme('${process.env.GP_THEME}', settings.accent)`);
        await new Promise(r => setTimeout(r, 800));
      }
      if (process.env.GP_AM_SEARCH) {
        await win.webContents.executeJavaScript(`document.querySelector('#am-search-input').value=${JSON.stringify(process.env.GP_AM_SEARCH)};amSearch()`);
        await new Promise(r => setTimeout(r, 3500));
      }
      if (process.env.GP_PLAY) {
        await win.webContents.executeJavaScript(`playFromLibrary(${+process.env.GP_PLAY})`);
        await new Promise(r => setTimeout(r, +(process.env.GP_PLAY_WAIT || 2000)));
      }
      if (process.env.GP_EXPAND) {
        await win.webContents.executeJavaScript(`toggleExpanded(true)`);
        await new Promise(r => setTimeout(r, 900));
      }
      if (process.env.GP_JUMP) {
        await win.webContents.executeJavaScript(`seekTo(${+process.env.GP_JUMP})`);
        await new Promise(r => setTimeout(r, 700));
      }
      if (process.env.GP_CLICK_JS) {
        await win.webContents.executeJavaScript(process.env.GP_CLICK_JS);
        await new Promise(r => setTimeout(r, +(process.env.GP_CLICK_WAIT || 900)));
      }
      await new Promise(r => setTimeout(r, +(process.env.GP_SETTLE_MS ?? 600)));
      if (process.env.GP_MOUSE) {
        const [mx, my] = process.env.GP_MOUSE.split(',').map(Number);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: mx, y: my });
        await new Promise(r => setTimeout(r, 700));
      }
      if (process.env.GP_WAIT) await new Promise(r => setTimeout(r, +process.env.GP_WAIT || 0));
      if (process.env.GP_PROBE_CODE) {
        const probe = await win.webContents.executeJavaScript(process.env.GP_PROBE_CODE);
        fs.writeFileSync(process.env.GP_PROBE_OUT || process.env.GP_CAPTURE + '.probe.json', JSON.stringify(probe, null, 2));
      }
      fs.writeFileSync(process.env.GP_CAPTURE, (await win.webContents.capturePage()).toPNG());
      if (process.env.GP_MINI_CAPTURE) {
        openMini();
        await new Promise(r => setTimeout(r, 1500));
        const mode = process.env.GP_MINI_MODE || 'compact';
        miniWin.webContents.send('force-mode', mode);
        const sizes = { compact: [420, 190], lyrics: [420, 620], art: [420, 596] };
        const [w, h] = sizes[mode] || sizes.compact;
        miniWin.setSize(w, h);
        await new Promise(r => setTimeout(r, 900));
        if (process.env.GP_MINI_JS) await miniWin.webContents.executeJavaScript(process.env.GP_MINI_JS);
        await new Promise(r => setTimeout(r, 900));
        if (process.env.GP_MINI_PROBE_OUT) {
          fs.writeFileSync(process.env.GP_MINI_PROBE_OUT, JSON.stringify({
            alwaysOnTop: miniWin.isAlwaysOnTop(),
            bounds: miniWin.getBounds(),
            mode: process.env.GP_MINI_MODE || 'compact'
          }, null, 2));
        }
        fs.writeFileSync(process.env.GP_MINI_CAPTURE, (await miniWin.webContents.capturePage()).toPNG());
      }
      if (process.env.GP_LYRICS_CAPTURE) {
        toggleLyrics();
        await new Promise(r => setTimeout(r, 1800));
        fs.writeFileSync(process.env.GP_LYRICS_CAPTURE, (await lyricsWin.webContents.capturePage()).toPNG());
      }
    } catch (e) { fs.writeFileSync(process.env.GP_CAPTURE + '.err.txt', String(e && e.stack || e)); }
    if (!process.env.GP_HOLD) app.quit();
  });
}

app.whenReady().then(() => {
  fs.mkdirSync(coversDir(), { recursive: true });
  fs.mkdirSync(coversThumbDir(), { recursive: true });

  /* media protocol with HTTP Range support — without it <audio> cannot seek */
  protocol.handle('gpmedia', async (req) => {
    const u = new URL(req.url);
    let file;
    if (u.host === 'cover') file = path.join(coversDir(), path.basename(decodeURIComponent(u.pathname.slice(1))));
    else if (u.host === 'cover-thumb') {
      const base = coverThumbName(u.pathname.slice(1));
      const tp = path.join(coversThumbDir(), base);
      if (fs.existsSync(tp)) file = tp;
      else {
        const stem = base.replace(/\.jpg$/i, '');
        const fallback = ['.jpg', '.jpeg', '.png', '.webp', '.bmp'].map(e => path.join(coversDir(), stem + e)).find(f => fs.existsSync(f));
        file = fallback || tp;
      }
    }
    else file = decodeURIComponent(u.pathname.slice(1));
    try {
      const stat = await fs.promises.stat(file);
      const ext = path.extname(file).toLowerCase();
      const MIME = {
        '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.flac': 'audio/flac',
        '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg',
        '.aac': 'audio/aac', '.mka': 'audio/x-matroska',
        '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp',
        '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
        '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo'
      }[ext] || 'application/octet-stream';
      const range = req.headers.get('range');
      const baseHead = { 'Content-Type': MIME, 'Accept-Ranges': 'bytes' };
      if (!range) {
        const stream = require('stream').Readable.toWeb(fs.createReadStream(file));
        return new Response(stream, { status: 200, headers: { ...baseHead, 'Content-Length': String(stat.size) } });
      }
      const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (start >= stat.size) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
      if (!Number.isFinite(end) || end >= stat.size) end = stat.size - 1;
      const stream = require('stream').Readable.toWeb(fs.createReadStream(file, { start, end }));
      return new Response(stream, {
        status: 206,
        headers: {
          ...baseHead,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': String(end - start + 1)
        }
      });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });

  ipcMain.handle('track:ensurePlayable', async (_e, trackPath) => {
    if (!trackPath) return null;
    if (!fs.existsSync(trackPath)) throw new Error('文件已不存在');
    try {
      const flac = await convertToFlac(trackPath);
      return 'gpmedia://audio/' + encodeURIComponent(flac).replace(/%2F/gi, '/');
    } catch (e) {
      throw new Error('该音频编码（' + (path.extname(trackPath) || '').slice(1).toUpperCase() + '）无法直接播放，转码失败：' + e.message);
    }
  });

  ipcMain.handle('library:load', () => {
    const lib = readJSON(libFile(), []) || [];
    try {
      if (ensureDownloadedAt(lib)) writeJSON(libFile(), lib);
    } catch (e) { /* 迁移失败不阻塞曲库加载 */ }
    return lib;
  });
  ipcMain.handle('text:convert', (_e, { to, texts } = {}) => {
    const dir = to === 't' ? 't' : 's';
    if (typeof texts === 'string') return scriptConvert(texts, dir);
    if (!Array.isArray(texts)) return [];
    return texts.map(v => scriptConvert(v, dir));
  });
  /* 文字修正：按方向把本地曲库与属性覆盖记录中的歌名/歌手/专辑名统一成简体或繁体；
     只改应用数据库（library.json + overrides.json），不改动音频文件内嵌标签 */
  ipcMain.handle('library:convert-text', (_e, { to } = {}) => {
    const dir = to === 't' ? 't' : 's';
    const lib = readJSON(libFile(), []) || [];
    const ov = readJSON(overridesFile(), {}) || {};
    const fields = ['title', 'artist', 'album'];
    let changedTracks = 0;
    let changedFields = 0;
    let ovChanged = 0;
    for (const t of lib) {
      if (!t) continue;
      let hit = false;
      for (const k of fields) {
        if (typeof t[k] !== 'string' || !t[k]) continue;
        const next = scriptConvert(t[k], dir);
        if (next !== t[k]) { t[k] = next; changedFields++; hit = true; }
      }
      if (hit) changedTracks++;
    }
    for (const p of Object.keys(ov)) {
      const o = ov[p];
      if (!o || typeof o !== 'object') continue;
      for (const k of fields) {
        if (typeof o[k] !== 'string' || !o[k]) continue;
        const next = scriptConvert(o[k], dir);
        if (next !== o[k]) { o[k] = next; ovChanged++; }
      }
    }
    if (changedFields) writeJSON(libFile(), lib);
    if (ovChanged) writeJSON(overridesFile(), ov);
    return { library: lib, changedTracks, changedFields, overridesChanged: ovChanged, to: dir };
  });
  ipcMain.handle('library:clear', () => { writeJSON(libFile(), []); return []; });
  ipcMain.handle('library:remove', (_e, ids) => {
    const lib = readJSON(libFile(), []);
    const set = new Set((Array.isArray(ids) ? ids : []).map(String));
    const keep = lib.filter(t => !set.has(String(t.id)));
    writeJSON(libFile(), keep);
    return keep;
  });
  ipcMain.handle('library:delete-files', (_e, ids) => {
    const lib = readJSON(libFile(), []);
    const set = new Set((Array.isArray(ids) ? ids : []).map(String));
    let root = '';
    try { root = path.resolve(appleMusicDl.MUSIC_DIR) + path.sep; } catch {
      return { lib, deleted: 0, kept: set.size };
    }
    const keep = [];
    let deleted = 0, kept = 0;
    for (const t of lib) {
      if (!set.has(String(t.id))) { keep.push(t); continue; }
      const p = t.path ? path.resolve(t.path) : '';
      if (p && p.startsWith(root) && fs.existsSync(p)) {
        try { fs.unlinkSync(p); deleted++; } catch { kept++; keep.push(t); }
      } else { kept++; keep.push(t); }
    }
    writeJSON(libFile(), keep);
    return { lib: keep, deleted, kept };
  });
  ipcMain.handle('track:rating', (_e, { id, rating }) => {
    const lib = readJSON(libFile(), []);
    const t = lib.find(x => x.id === id);
    if (!t) return null;
    const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    t.rating = n;
    const ov = readJSON(overridesFile(), {});
    const o = ov[t.path] || {};
    o.rating = n;
    ov[t.path] = o;
    writeJSON(overridesFile(), ov);
    writeJSON(libFile(), lib);
    return t;
  });

  /* Apple Music 分享链接导入：只读公开页面元数据，不碰 DRM 音频 */
  ipcMain.handle('am:load', () => readJSON(amLibFile(), { containers: [], tracks: [] }));
  ipcMain.handle('am:clear', () => { const empty = { containers: [], tracks: [] }; writeJSON(amLibFile(), empty); return empty; });

  /* 手动歌单导入：CSV / TSV / TXT / JSON，只读用户主动提供的 Metadata */
  ipcMain.handle('import:load', () => readImportStore());
  ipcMain.handle('import:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '选择歌单文件',
      filters: [{ name: '歌单文件', extensions: ['csv', 'tsv', 'txt', 'json'] }],
      properties: ['openFile']
    });
    if (r.canceled || !r.filePaths.length) return null;
    const parsed = importParse.parseFile(r.filePaths[0]);
    if (!parsed.tracks.length) throw new Error('没有识别到歌曲，请检查文件格式');
    return saveImportedPlaylist(parsed);
  });
  ipcMain.handle('import:file', async (_e, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('文件不存在');
    const parsed = importParse.parseFile(filePath);
    if (!parsed.tracks.length) throw new Error('没有识别到歌曲，请检查文件格式');
    return saveImportedPlaylist(parsed);
  });
  ipcMain.handle('import:text', async (_e, payload) => {
    const parsed = importParse.parseText(payload && payload.text, payload && payload.name);
    if (!parsed.tracks.length) throw new Error('没有识别到歌曲，请检查粘贴内容');
    return saveImportedPlaylist(parsed);
  });
  ipcMain.handle('import:remove', (_e, id) => {
    const store = readImportStore();
    store.containers = store.containers.filter(c => c.id !== id);
    writeJSON(importLibFile(), store);
    return store;
  });
  ipcMain.handle('import:clear', () => {
    const empty = { version: 1, containers: [] };
    writeJSON(importLibFile(), empty);
    return empty;
  });

  /* 补录已导入 Apple 专辑的动态封面 / 编辑介绍（老数据升级用） */
  ipcMain.handle('import:appleEnrich', async () => {
    const am = require('./lib/am-import');
    const store = readImportStore();
    let changed = 0;
    let checked = 0;
    for (const c of store.containers || []) {
      const ap = c.apple || {};
      const appleId = ap.collectionId || null;
      if (!appleId || ap.extraAt) continue;
      if (checked >= 30) break;
      checked++;
      try {
        const extra = await am.fetchAlbumExtra(appleId, ap.storefront || 'cn');
        if (extra.motion) saveCachedMotion(c.name || c.apple.collectionId, extra.motion);
        c.apple = Object.assign({}, ap, {
          collectionId: appleId,
          motion: extra.motion || null,
          notes: extra.notes || null,
          catalog: extra.catalog || null,
          extraAt: Date.now()
        });
        for (const al of c.albums || []) {
          al.motion = c.apple.motion;
          al.notes = c.apple.notes;
        }
        changed++;
      } catch { /* 网络失败留着下次启动再试 */ }
    }
    if (changed) writeJSON(importLibFile(), store);
    return { store, changed };
  });

  /* 把已缓存的动态封面一次性交给渲染进程，封面流切专辑时不用逐个 IPC 查询 */
  ipcMain.handle('am:motionCache', () => {
    const c = readJSON(motionCacheFile(), {}) || {};
    const out = {};
    for (const [k, v] of Object.entries(c)) {
      if (!v) continue;
      const fresh = v.motion || (v.at && Date.now() - v.at < 24 * 3600 * 1000);
      if (fresh) out[k] = v.motion || null;
    }
    return out;
  });

  /* 报纸详情页：按专辑名 + 歌手找 Apple Music 编辑介绍；没有就返回 null，由页面保留现有文案 */
  ipcMain.handle('am:albumNotes', async (_e, payload) => {
    const name = String((payload && payload.name) || '').trim();
    if (!name) return null;
    const artist = String((payload && payload.artist) || '').trim();
    const appleId = String((payload && payload.appleId) || '').trim();
    const storefront = String((payload && payload.storefront) || '').trim().toLowerCase();
    const key = normAlbumKey(name) + '|' + normArtistKey(artist);
    const cache = readJSON(notesCacheFile(), {}) || {};
    const hit = cache[key];
    const TTL_OK = 30 * 24 * 3600 * 1000;
    const TTL_NONE = 24 * 3600 * 1000;
    if (hit && hit.at) {
      const fresh = hit.notes ? (Date.now() - hit.at < TTL_OK) : (Date.now() - hit.at < TTL_NONE);
      if (fresh) {
        return hit.notes
          ? { notes: hit.notes, catalog: hit.catalog || null, appleId: hit.appleId || null, storefront: hit.storefront || null }
          : null;
      }
    }
    try {
      const am = require('./lib/am-import');
      let pick = appleId ? { id: appleId, storefront: storefront || 'cn' } : null;
      if (!pick) {
        const albums = await searchAppleAlbums(name);
        pick = pickAppleAlbum(albums, name, artist);
      }
      if (!pick) {
        cache[key] = { notes: null, at: Date.now() };
        try { writeJSON(notesCacheFile(), cache); } catch {}
        return null;
      }
      const extra = await am.fetchAlbumExtra(pick.id, pick.storefront || 'cn');
      const rawNotes = extra && extra.notes;
      const notes = rawNotes && (rawNotes.standard || rawNotes.short)
        ? { short: String(rawNotes.short || '').trim(), standard: String(rawNotes.standard || '').trim() }
        : null;
      cache[key] = {
        notes,
        catalog: (extra && extra.catalog) || null,
        appleId: pick.id,
        storefront: pick.storefront || 'cn',
        at: Date.now()
      };
      try { writeJSON(notesCacheFile(), cache); } catch {}
      return notes
        ? { notes, catalog: cache[key].catalog, appleId: pick.id, storefront: cache[key].storefront }
        : null;
    } catch {
      /* 网络/接口临时失败：不写负缓存，下次打开再试 */
      return null;
    }
  });

  /* 艺人头像：按歌手名查 Apple Music 官方艺人页主图，本地缓存；查不到返回 null，页面保留原专辑封面 */
  const artistArtStore = readJSON(artistArtCacheFile(), {}) || {};
  ipcMain.handle('artist:artwork', async (_e, payload) => {
    const name = String((payload && payload.name) || '').trim();
    if (!name) return null;
    const key = foldTrad(name.toLowerCase()).replace(/\s+/g, ' ');
    const hit = artistArtStore[key];
    const TTL_OK = 30 * 24 * 3600 * 1000;
    const TTL_NONE = 3 * 24 * 3600 * 1000;
    if (hit && hit.at) {
      if (hit.url && Date.now() - hit.at < TTL_OK) return { url: hit.url, id: hit.id || '', name: hit.name || name, storefront: hit.storefront || '' };
      if (!hit.url && Date.now() - hit.at < TTL_NONE) return null;
    }
    try {
      const am = require('./lib/am-import');
      const art = await am.fetchArtistArtwork(name);
      artistArtStore[key] = art
        ? { url: art.url, id: art.id, name: art.name, storefront: art.storefront, at: Date.now() }
        : { url: null, at: Date.now() };
      try { writeJSON(artistArtCacheFile(), artistArtStore); } catch {}
      return art ? { url: art.url, id: art.id, name: art.name, storefront: art.storefront } : null;
    } catch {
      /* 网络/接口临时失败：不写负缓存 */
      return null;
    }
  });

  /* 完整专辑曲目：按专辑名/歌手或 Apple 专辑 ID 取公开曲目表，含单曲下载链接，给所有专辑详情共用 */
  ipcMain.handle('album:fullTracks', async (_e, payload) => {
    const name = String((payload && payload.name) || '').trim();
    const artist = String((payload && payload.artist) || '').trim();
    const appleId = String((payload && payload.appleId) || '').trim();
    const storefront = String((payload && payload.storefront) || '').trim().toLowerCase() || 'cn';
    const cacheKey = appleId ? ('a:' + appleId) : ('n:' + normAlbumKey(name) + '|' + normArtistKey(artist));
    if (!appleId && !normAlbumKey(name)) return { ok: false, error: '缺少专辑名' };
    const cache = readJSON(albumTracksCacheFile(), {}) || {};
    const hit = cache[cacheKey];
    const TTL = 30 * 24 * 3600 * 1000;
    if (hit && hit.data && hit.at && Date.now() - hit.at < TTL) return hit.data;
    try {
      const am = require('./lib/am-import');
      let pick = null;
      if (appleId) {
        pick = { id: appleId, storefront };
      } else {
        let albums = await searchAppleAlbums(name);
        pick = pickAppleAlbum(albums, name, artist);
        if (!pick && artist) {
          /* 只搜专辑名搜不到时，再用歌手名捞一遍，由 pickAppleAlbum 用专辑名匹配 */
          const byArtist = await searchAppleAlbums(artist);
          pick = pickAppleAlbum(byArtist, name, artist);
        }
        if (!pick) {
          const ak = normArtistKey(artist);
          const genericArtist = !ak || /^(未知艺术家|群星|variousartists|unknown|未知)$/.test(ak);
          if (genericArtist) {
            const nk = normAlbumKey(name);
            pick = albums.find(a => a && normAlbumKey(a.name) === nk) || null;
          }
        }
      }
      if (!pick) return { ok: false, error: '没有找到这张专辑的完整曲目' };
      const meta = await am.fetchAlbumMeta(pick.id, pick.storefront || storefront || 'cn');
      const out = {
        ok: true,
        appleId: String(meta.id),
        storefront: meta.storefront || pick.storefront || storefront || 'cn',
        name: meta.name,
        artist: meta.artist,
        year: meta.year,
        cover: meta.cover,
        trackCount: meta.trackCount || meta.tracks.length,
        tracks: meta.tracks
      };
      cache[cacheKey] = { data: out, at: Date.now() };
      try { writeJSON(albumTracksCacheFile(), cache); } catch {}
      return out;
    } catch (e) {
      return { ok: false, error: (e && e.message) || '获取完整专辑失败' };
    }
  });

  /* 本地曲库专辑（例如从 Apple Music 面板下载回来的专辑）按专辑名找一次动态封面并缓存 */
  ipcMain.handle('am:motionForAlbum', async (_e, payload) => {
    const name = String((payload && payload.name) || '').trim();
    if (!name) return null;
    const key = normAlbumKey(name);
    const cache = readJSON(motionCacheFile(), {}) || {};
    const hit = cache[key];
    if (hit && (hit.motion || (hit.at && Date.now() - hit.at < 24 * 3600 * 1000))) return hit.motion || null;
    let motion = null;
    try {
      const am = require('./lib/am-import');
      const list = await searchAppleAlbums(name);
      const artist = foldTrad(String((payload && payload.artist) || '').toLowerCase().split(/[—\-–·]/)[0].trim());
      const exact = list.find(a => normAlbumKey(a.name) === key && (!artist || foldTrad(String(a.artist || '').toLowerCase()).includes(artist)));
      const pick = exact
        || list.find(a => normAlbumKey(a.name) === key)
        || list.find(a => normAlbumKey(a.name) && (normAlbumKey(a.name).includes(key) || key.includes(normAlbumKey(a.name))))
        || null;
      if (pick) {
        const extra = await am.fetchAlbumExtra(pick.id, pick.storefront);
        motion = extra.motion || null;
      }
    } catch { /* 网络失败按无动态处理，缓存 24 小时后重试 */ }
    cache[key] = { motion: motion || null, at: Date.now() };
    try { writeJSON(motionCacheFile(), cache); } catch {}
    return motion || null;
  });

  /* 在线目录：网易云只保存元数据引用，音频永远不落盘 */
  ipcMain.handle('catalog:load', () => catalogStore.read(app.getPath('userData')));
  ipcMain.handle('catalog:saveAlbums', (_e, albums) => catalogStore.upsertAlbums(app.getPath('userData'), albums));
  ipcMain.handle('catalog:saveAlbum', (_e, album) => catalogStore.upsertAlbums(app.getPath('userData'), [album]));
  ipcMain.handle('catalog:removeAlbum', (_e, id) => catalogStore.removeAlbum(app.getPath('userData'), id));
  ipcMain.handle('catalog:clear', () => catalogStore.clear(app.getPath('userData')));

  /* Apple Music 联动桥：读 Windows 媒体会话（音频由 Apple Music 自己解密播放） */
  ipcMain.handle('am:bridge:start', () => startAmBridge());
  ipcMain.handle('am:bridge:stop', () => stopAmBridge());
  ipcMain.handle('am:bridge:cmd', (_e, cmd) => amBridgeCmd(cmd));
  ipcMain.handle('am:import', async (_e, urls) => {
    const am = require('./lib/am-import');
    const store = readJSON(amLibFile(), { containers: [], tracks: [] });
    const say = (stage, done, total, label) => {
      if (win && !win.isDestroyed()) win.webContents.send('am:progress', { stage, done, total, label });
    };
    const added = [];
    const errors = [];
    for (const raw of (Array.isArray(urls) ? urls : [urls])) {
      if (!String(raw || '').trim()) continue;
      try {
        say('parse', 0, 1, '读取页面');
        const c = await am.fetchContainer(raw);
        say('meta', 0, c.tracks.length, c.name);
        await am.enrich(c.tracks, c.storefront, (d, t) => say('meta', d, t, c.name));
        await am.cacheCovers(c.tracks, saveCover, (d, t) => say('cover', d, t, c.name));
        store.containers = store.containers.filter(x => x.id !== c.id);
        store.containers.push({ id: c.id, kind: c.kind, name: c.name, url: c.url, count: c.tracks.length, importedAt: Date.now() });
        store.tracks = store.tracks.filter(t => t.containerId !== c.id);
        for (const t of c.tracks) {
          t.id = 'am' + String(t.catalogId).slice(-10) + '_' + String(c.id).slice(-6);
          store.tracks.push(t);
        }
        added.push({ name: c.name, count: c.tracks.length, truncated: c.truncated, declared: c.declaredCount });
      } catch (e) {
        errors.push({ url: raw, message: e.message || String(e) });
      }
    }
    writeJSON(amLibFile(), store);
    say('done', added.length, added.length, '');
    return { store, added, errors };
  });

  /* ---- Apple Music 音频下载：下到「音乐库」，每完成一首就增量入库 ---- */
  let dlKnown = new Set();          // 已入库的「音乐库」文件路径
  let dlAdded = 0;                  // 本轮累计新入库条数
  let dlIngestRunning = false;
  let dlIngestPending = false;
  let dlIngestTimer = null;

  const inMusicDir = (p) => String(p || '').toLowerCase().startsWith(appleMusicDl.MUSIC_DIR.toLowerCase());

  async function amdlScanIngest() {
    if (dlIngestRunning) { dlIngestPending = true; return null; }
    dlIngestRunning = true;
    try {
      const lib = await scanAndMerge([appleMusicDl.MUSIC_DIR]);
      const inDir = lib.filter(t => inMusicDir(t.path));
      const fresh = inDir.filter(t => !dlKnown.has(t.path));
      dlKnown = new Set(inDir.map(t => t.path));
      dlAdded += fresh.length;
      return {
        added: fresh.length, addedTotal: dlAdded, ingested: inDir.length,
        library: lib.length, latest: fresh.length ? fresh[fresh.length - 1].title : null
      };
    } finally {
      dlIngestRunning = false;
      if (dlIngestPending) {
        dlIngestPending = false;
        setTimeout(() => { amdlScanIngest().then(r => { if (r) amdlPush({ type: 'ingest', ...r }); }).catch(() => {}); }, 200);
      }
    }
  }

  function amdlPush(ev) {
    if (win && !win.isDestroyed()) win.webContents.send('amdl:event', ev);
  }

  /* 下载过程中边下边入库：合并短时间内的多次完成通知，避免一首一扫 */
  function amdlScheduleIngest(ms) {
    if (dlIngestTimer) return;
    dlIngestTimer = setTimeout(async () => {
      dlIngestTimer = null;
      try {
        const r = await amdlScanIngest();
        if (r) amdlPush({ type: 'ingest', ...r });
      } catch { /* 单次扫描失败不影响下载 */ }
    }, ms || 900);
  }

  async function amdlIngestFinal() {
    let r = null;
    for (let i = 0; i < 8; i++) {
      r = await amdlScanIngest().catch(() => null);
      if (r) break;
      await new Promise(res => setTimeout(res, 250));
    }
    return r;
  }

  ipcMain.handle('amdl:login', () => {
    const bat = path.join(__dirname, 'scripts', '登录Apple账号.bat');
    if (!fs.existsSync(bat)) return { ok: false, error: '找不到 scripts\\登录Apple账号.bat' };
    try {
      const child = spawn('cmd.exe', ['/c', 'start', '', bat], { detached: true, stdio: 'ignore' });
      child.unref();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });

  ipcMain.handle('amdl:start', async (_e, payload) => {
    const input = payload && payload.urls && payload.urls.length
      ? payload.urls
      : (payload && payload.url);

    /* 这一轮从「现有库已有多少」开始算，下载过程中只报新增 */
    const lib0 = readJSON(libFile(), []);
    dlKnown = new Set(lib0.filter(t => inMusicDir(t.path)).map(t => t.path));
    dlAdded = 0;
    if (dlIngestTimer) { clearTimeout(dlIngestTimer); dlIngestTimer = null; }

    return appleMusicDl.start(input, (ev) => {
      if (ev.type === 'track-done' || ev.type === 'track-start' || ev.type === 'tick') {
        /* 顺手把逐曲进度推给界面，让下载进度条平滑推进 */
        if (ev.type === 'track-start') amdlPush({ type: 'track-start', trackIndex: ev.trackIndex, trackTotal: ev.trackTotal });
        else if (ev.type === 'track-done') amdlPush({ type: 'track-done', completed: ev.completed, total: ev.total });
        amdlScheduleIngest(ev.type === 'track-start' ? 500 : 900);
        return;
      }
      if (ev.type === 'finish') {
        if (dlIngestTimer) { clearTimeout(dlIngestTimer); dlIngestTimer = null; }
        (async () => {
          const ing = await amdlIngestFinal();
          const added = ing ? ing.added : 0;
          const ingested = ing ? ing.ingested : 0;
          let out;
          if (ev.error) {
            out = { type: 'error', text: ev.error, added, addedTotal: dlAdded, ingested };
          } else if (ev.cancelled) {
            out = { type: 'cancelled', added, addedTotal: dlAdded, ingested, completed: ev.completed };
          } else if (ev.code !== 0) {
            const why = ev.reason ? `：${String(ev.reason).slice(0, 90)}` : '';
            const tip = /code=500|internal error/i.test(ev.reason || '') ? '（下载服务临时异常，已自动重试仍未恢复；再点一次下载会跳过已入库曲目继续）' : '';
            out = { type: 'error', text: `下载中断（进程退出代码 ${ev.code}${why}）${tip}，已入库 ${ingested} 首`, added, addedTotal: dlAdded, ingested };
          } else if (ev.completed > 0) {
            out = {
              type: 'done', text: `下载完成 ${ev.completed}/${ev.total}`,
              downloaded: ev.completed, added, addedTotal: dlAdded, ingested, failures: ev.failures || 0
            };
          } else {
            out = { type: 'error', text: '没有下载到任何歌曲：链接可能无效、不是公开歌单，或该账号没有这首的权限', added, addedTotal: dlAdded, ingested };
          }
          amdlPush(out);
        })();
        return;
      }
      amdlPush(ev);
    });
  });
  ipcMain.handle('amdl:cancel', () => appleMusicDl.cancel());
  ipcMain.handle('amdl:state', () => appleMusicDl.state());

  /* ---- MusicDL（Python sidecar）：只复用它的搜索与下载，不展示它的终端界面 ---- */
  const MDL_SOURCES = ['NeteaseMusicClient', 'QQMusicClient', 'KugouMusicClient', 'KuwoMusicClient', 'MiguMusicClient', 'QianqianMusicClient', 'SodaMusicClient'];
  const MDL_WORK_DIR = path.join(appleMusicDl.MUSIC_DIR, 'musicdl');
  let mdlBridge = null;
  let mdlDownloadBusy = false;
  let mdlCancelRequested = false;
  let mdlLastSearchReq = null;
  let mdlAdded = 0;
  let mdlKnown = new Set();
  let mdlIngestRunning = false;
  let mdlIngestPending = false;
  let mdlIngestTimer = null;
  const mdlInMusicDir = (p) => String(p || '').toLowerCase().startsWith(appleMusicDl.MUSIC_DIR.toLowerCase());

  function mdlPush(ev) {
    if (win && !win.isDestroyed()) win.webContents.send('mdl:event', ev);
  }

  async function mdlScanIngest() {
    if (mdlIngestRunning) { mdlIngestPending = true; return null; }
    mdlIngestRunning = true;
    try {
      const lib = await scanAndMerge([appleMusicDl.MUSIC_DIR]);
      const inDir = lib.filter(t => mdlInMusicDir(t.path));
      const fresh = inDir.filter(t => !mdlKnown.has(t.path));
      mdlKnown = new Set(inDir.map(t => t.path));
      mdlAdded += fresh.length;
      if (fresh.length && win && !win.isDestroyed()) {
        win.webContents.send('library:auto-ingested', lib.length);
      }
      return {
        added: fresh.length, addedTotal: mdlAdded, ingested: inDir.length,
        library: lib.length, latest: fresh.length ? fresh[fresh.length - 1].title : null,
      };
    } finally {
      mdlIngestRunning = false;
      if (mdlIngestPending) {
        mdlIngestPending = false;
        setTimeout(() => {
          mdlScanIngest().then(r => { if (r) mdlPush({ type: 'ingest', ...r }); }).catch(() => {});
        }, 180);
      }
    }
  }

  function mdlScheduleIngest(ms) {
    if (mdlIngestTimer) return;
    mdlIngestTimer = setTimeout(async () => {
      mdlIngestTimer = null;
      try {
        const r = await mdlScanIngest();
        if (r) mdlPush({ type: 'ingest', ...r });
      } catch { /* 单次扫描失败不影响下载 */ }
    }, ms || 650);
  }

  async function mdlIngestFinal() {
    for (let i = 0; i < 8; i++) {
      const r = await mdlScanIngest().catch(() => null);
      if (r) return r;
      await new Promise(res => setTimeout(res, 220));
    }
    return null;
  }

  async function mdlFinishDownload(extra) {
    mdlDownloadBusy = false;
    const ing = await mdlIngestFinal();
    const added = ing ? ing.added : 0;
    const ingested = ing ? ing.ingested : 0;
    mdlCancelRequested = false;
    const payload = Object.assign({
      type: 'done', added, addedTotal: mdlAdded, ingested,
    }, extra || {});
    if (!payload.cancelled && payload.failures === undefined) payload.failures = 0;
    mdlPush(payload);
  }

  function mdlOnEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'search-source' || ev.type === 'search-progress' || ev.type === 'search-begin') {
      mdlPush(ev);
      return;
    }
    if (ev.type === 'search-done') {
      if (mdlLastSearchReq === ev.requestId) mdlLastSearchReq = null;
      mdlPush(ev);
      return;
    }
    if (ev.type === 'track-start') {
      mdlPush(ev);
      return;
    }
    if (ev.type === 'track-done') {
      mdlPush(ev);
      mdlScheduleIngest(550);
      return;
    }
    if (ev.type === 'track-fail') {
      mdlPush(ev);
      return;
    }
    if (ev.type === 'download-done') {
      if (mdlIngestTimer) { clearTimeout(mdlIngestTimer); mdlIngestTimer = null; }
      const cancelled = !!(ev.cancelled || mdlCancelRequested || (ev.error && /断开/.test(ev.error)));
      mdlDownloadBusy = false;
      mdlFinishDownload({
        requestId: ev.requestId,
        total: ev.total || 0,
        downloaded: ev.downloaded || 0,
        failures: ev.failures || 0,
        cancelled,
        error: ev.error || '',
      }).catch(() => {});
      return;
    }
    if (ev.type === 'sidecar-exit') {
      if (mdlDownloadBusy) {
        if (mdlIngestTimer) { clearTimeout(mdlIngestTimer); mdlIngestTimer = null; }
        const wasCancelled = !!mdlCancelRequested;
        mdlDownloadBusy = false;
        mdlFinishDownload({
          total: 0, downloaded: 0, failures: wasCancelled ? 0 : 1,
          cancelled: wasCancelled, error: wasCancelled ? '' : 'MusicDL 引擎已断开',
        }).catch(() => {});
      }
      if (mdlLastSearchReq) {
        mdlPush({ type: 'search-done', requestId: mdlLastSearchReq, total: 0, error: 'MusicDL 引擎已断开' });
        mdlLastSearchReq = null;
      }
      return;
    }
    mdlPush(ev);
  }

  function getMdlBridge() {
    if (!mdlBridge) mdlBridge = new MusicdlBridge(mdlOnEvent);
    return mdlBridge;
  }

  ipcMain.handle('mdl:search', async (_e, payload) => {
    const keyword = String((payload && payload.keyword) || '').trim();
    if (!keyword) throw new Error('请输入搜索关键词');
    const requested = Array.isArray(payload && payload.sources) ? payload.sources : [];
    const sources = requested.filter(s => MDL_SOURCES.includes(s));
    if (!sources.length) throw new Error('请至少选择一个音乐源');
    const limit = Math.max(1, Math.min(30, Number(payload && payload.limit) || 20));
    fs.mkdirSync(MDL_WORK_DIR, { recursive: true });
    const r = await getMdlBridge().search({ keyword, sources, limit, workDir: MDL_WORK_DIR });
    mdlLastSearchReq = r.requestId;
    return { ok: true, requestId: r.requestId, sources: r.sources };
  });

  ipcMain.handle('mdl:download', async (_e, payload) => {
    if (mdlDownloadBusy) throw new Error('已有下载任务在进行，请稍候或先取消');
    const keys = Array.isArray(payload && payload.keys) ? payload.keys.filter(k => typeof k === 'string' && k) : [];
    if (!keys.length) throw new Error('先勾选要下载的歌曲');
    fs.mkdirSync(MDL_WORK_DIR, { recursive: true });
    const lib0 = readJSON(libFile(), []);
    mdlKnown = new Set(lib0.filter(t => mdlInMusicDir(t.path)).map(t => t.path));
    mdlAdded = 0;
    mdlCancelRequested = false;
    if (mdlIngestTimer) { clearTimeout(mdlIngestTimer); mdlIngestTimer = null; }
    mdlDownloadBusy = true;
    try {
      const r = await getMdlBridge().download({ keys, workDir: MDL_WORK_DIR });
      return { ok: true, requestId: r.requestId };
    } catch (e) {
      mdlDownloadBusy = false;
      throw e;
    }
  });

  ipcMain.handle('mdl:cancel', () => {
    if (!mdlDownloadBusy) return { ok: false, error: '当前没有下载任务' };
    mdlCancelRequested = true;
    const ok = mdlBridge ? mdlBridge.cancel() : false;
    return ok ? { ok: true } : { ok: false, error: 'MusicDL 引擎未运行' };
  });

  ipcMain.handle('library:scan', async () => {
    const r = await dialog.showOpenDialog(win, { title: '选择音乐文件夹', properties: ['openDirectory', 'multiSelections'] });
    if (r.canceled || !r.filePaths.length) return null;
    return scanAndMerge(r.filePaths);
  });

  ipcMain.handle('track:update', (_e, { id, fields, coverPath }) => {
    const lib = readJSON(libFile(), []);
    const t = lib.find(x => x.id === id);
    if (!t) return null;
    const ov = readJSON(overridesFile(), {});
    const o = ov[t.path] || {};
    for (const k of ['title', 'artist', 'album']) {
      if (fields && fields[k] !== undefined && fields[k] !== '') { t[k] = fields[k]; o[k] = fields[k]; }
    }
    if (coverPath) {
      try {
        const data = fs.readFileSync(coverPath);
        if (data.length) { t.cover = saveCover(data, coverPath); o.cover = t.cover; }
      } catch { /* ignore */ }
    }
    ov[t.path] = o;
    writeJSON(overridesFile(), ov);
    writeJSON(libFile(), lib);
    return t;
  });

  ipcMain.handle('album:update', (_e, { ids, fields, coverPath }) => {
    const lib = readJSON(libFile(), []);
    const ov = readJSON(overridesFile(), {});
    let coverUrl = null;
    if (coverPath) {
      try {
        const data = fs.readFileSync(coverPath);
        if (data.length) coverUrl = saveCover(data, coverPath);
      } catch { /* ignore */ }
    }
    const updated = [];
    for (const id of ids || []) {
      const t = lib.find(x => x.id === id);
      if (!t) continue;
      const o = ov[t.path] || {};
      for (const k of ['album', 'artist']) {
        if (fields && fields[k] !== undefined && fields[k] !== '') { t[k] = fields[k]; o[k] = fields[k]; }
      }
      if (coverUrl) { t.cover = coverUrl; o.cover = coverUrl; }
      ov[t.path] = o;
      updated.push(t);
    }
    writeJSON(overridesFile(), ov);
    writeJSON(libFile(), lib);
    return updated;
  });

  /* ---- lyrics: lrclib.net + QQ音乐 + 酷狗（公开歌词接口，无需 key） ---- */
  function httpJSON(url, timeout = 4500, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
      const mod = url.startsWith('https') ? require('https') : require('http');
      const req = mod.get(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          Accept: 'application/json',
          ...extraHeaders
        }
      }, (res) => {
        if (res.statusCode >= 400) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
        let d = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { d += c; });
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
      });
      req.on('error', reject);
      req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
    });
  }
  function lyricsCacheFile() { return path.join(app.getPath('userData'), 'lyrics.json'); }
  function cn(str) {
    if (!str) return str;
    try {
      if (!cn._conv) {
        const OpenCC = require('opencc-js');
        cn._conv = OpenCC.Converter({ from: 'tw', to: 'cn' });
      }
      return cn._conv(str).replace(/妳/g, '你').replace(/祢/g, '你').replace(/牠/g, '它').replace(/祂/g, '他');
    } catch { return str; }
  }
  function twConv(str) {
    if (!str) return str;
    try {
      if (!twConv._conv) {
        const OpenCC = require('opencc-js');
        twConv._conv = OpenCC.Converter({ from: 'cn', to: 'tw' });
      }
      return twConv._conv(str);
    } catch { return str; }
  }
  /* 去掉 (Live) (feat. xxx) / 括号备注，方便跨平台匹配 */
  function lyricBaseTitle(s) {
    return String(s || '')
      .replace(/\s*[（(][^)）]*[)）]\s*/g, ' ')
      .replace(/\s+-\s+(live|remaster(ed)?|single|伴奏|纯音乐).*$/i, '')
      .trim();
  }
  function normLyricName(s) {
    return String(s || '').toLowerCase()
      .replace(/\[[^\]]*\]/g, '')
      .replace(/[\s·.'’"“”\-_&,，。!！?？:：]/g, '');
  }
  function lyricTitleMatches(trackTitle, candTitle) {
    const rawA = lyricBaseTitle(trackTitle), rawB = lyricBaseTitle(candTitle);
    const variants = [
      [rawA, rawB], [cn(rawA), cn(rawB)], [twConv(rawA), twConv(rawB)]
    ];
    for (const [x, y] of variants) {
      const a = normLyricName(x), b = normLyricName(y);
      if (!a || !b) continue;
      if (a === b) return true;
      const min = Math.min(a.length, b.length);
      if (min >= 2 && (a.includes(b) || b.includes(a))) return true;
    }
    return false;
  }
  function lyricArtistMatches(artist, candArtist) {
    const a = String(artist || '').toLowerCase().trim();
    const b = String(candArtist || '').toLowerCase().trim();
    if (!a || !b) return false;
    if (b.includes(a) || a.includes(b)) return true;
    const parts = a.split(/[/、,&，+]+|\s+feat\.?\s+|\s+ft\.?\s+/).map(x => x.trim()).filter(x => x && x !== '未知艺术家');
    return parts.some(p => b.includes(p));
  }
  function decodeLyricEntities(s) {
    return String(s || '')
      .replace(/&apos;|&#39;/g, "'").replace(/&quot;|&#34;/g, '"')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  }
  /* 1) lrclib：多关键词并行查询，按 时长接近度 + 是否逐行时间轴 打分 */
  async function lyricsFromLrclib(title, artist, album, duration, tw) {
    const base = lyricBaseTitle(title);
    const urls = [];
    const add = (p) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(p)) if (v) q.set(k, v);
      urls.push('https://lrclib.net/api/search?' + q.toString());
    };
    add({ track_name: title, artist_name: artist, album_name: album });
    add({ track_name: title, artist_name: artist });
    if (tw && tw.title && tw.title !== title) {
      add({ track_name: tw.title, artist_name: tw.artist || artist });
      add({ track_name: tw.title });
    }
    if (base && base !== title) {
      add({ track_name: base, artist_name: artist });
      add({ track_name: base });
    }
    add({ track_name: title });
    const uniq = [...new Set(urls)].slice(0, 7);
    const lists = await Promise.all(uniq.map(u => httpJSON(u, 4500).catch(() => null)));
    const seen = new Set();
    const good = [];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const x of list) {
        if (!x || seen.has(x.id)) continue;
        seen.add(x.id);
        const synced = String(x.syncedLyrics || '').trim();
        const plain = String(x.plainLyrics || '').trim();
        if (!synced && !plain) continue;
        if (!lyricTitleMatches(title, x.trackName)) continue;
        let diff = 9e9;
        if (duration && x.duration) {
          diff = Math.abs(Number(x.duration) - Number(duration));
          if (diff > Math.max(12, duration * 0.06)) continue;
        }
        const artistOk = !artist || !x.artistName || lyricArtistMatches(artist, x.artistName);
        good.push({ x, synced, plain, diff, artistOk });
      }
    }
    if (!good.length) return null;
    const artistMatched = good.filter(g => g.artistOk);
    const pool = artistMatched.length ? artistMatched : good;
    pool.sort((a, b) => (a.diff - (a.synced ? 2 : 0)) - (b.diff - (b.synced ? 2 : 0)));
    const g = pool[0];
    return { lrc: g.synced || g.plain, source: 'lrclib', synced: !!g.synced };
  }
  /* 2) QQ音乐：对中文曲库覆盖最好；歌名/歌手/时长都要对得上才采用，避免配错歌 */
  async function lyricsFromQQ(title, artist, duration) {
    const base = lyricBaseTitle(title);
    const queries = [...new Set([`${base} ${artist}`.trim(), `${title} ${artist}`.trim()])];
    const headers = { Referer: 'https://y.qq.com/' };
    for (const qstr of queries) {
      if (!qstr) continue;
      let list = [];
      try {
        const j = await httpJSON('https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' + encodeURIComponent(qstr) + '&format=json&p=1&n=10&cr=1&new_json=1', 4500, headers);
        list = (((j || {}).data || {}).song || {}).list || [];
      } catch { continue; }
      const cands = [];
      for (const s of list) {
        const singers = (s.singer || []).map(x => x.name).filter(Boolean).join('/');
        if (!lyricTitleMatches(title, s.name)) continue;
        if (!lyricArtistMatches(artist, singers)) continue;
        const dur = Number(s.interval) || 0;
        const diff = (duration && dur) ? Math.abs(dur - duration) : 999;
        if (duration && dur && diff > Math.max(15, duration * 0.07)) continue;
        cands.push({ mid: s.mid, diff });
      }
      cands.sort((a, b) => a.diff - b.diff);
      for (const c of cands.slice(0, 2)) {
        try {
          const lj = await httpJSON('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' + encodeURIComponent(c.mid) + '&format=json&nobase64=1', 4500, headers);
          const lrc = decodeLyricEntities(String((lj && lj.lyric) || '')).trim();
          if (!lrc || /此歌曲为没有填词的纯音乐|纯音乐，请欣赏/.test(lrc)) continue;
          if (!/\[\d{1,3}:\d{1,2}/.test(lrc)) continue;
          return { lrc, source: 'qq', synced: true };
        } catch { /* try next */ }
      }
    }
    return null;
  }
  /* 3) 酷狗：补充 QQ / lrclib 都缺的中文歌 */
  async function lyricsFromKugou(title, artist, duration) {
    const base = lyricBaseTitle(title);
    let list = [];
    try {
      const j = await httpJSON('http://mobilecdn.kugou.com/api/v3/search/song?keyword=' + encodeURIComponent(`${base} ${artist}`.trim()) + '&page=1&pagesize=10&format=json', 4500);
      list = (((j || {}).data || {}).info) || [];
    } catch { return null; }
    const cands = [];
    for (const s of list) {
      const fn = String(s.filename || '');
      const parts = fn.split(' - ');
      const sn = parts.length > 1 ? parts.slice(1).join(' - ') : fn;
      const rawArtist = parts.length > 1 ? parts[0] : (s.singername || '');
      if (!lyricTitleMatches(title, sn)) continue;
      if (!lyricArtistMatches(artist, rawArtist) && !lyricArtistMatches(artist, s.singername || '')) continue;
      const dur = Number(s.duration) || 0;
      const diff = (duration && dur) ? Math.abs(dur - duration) : 999;
      if (duration && dur && diff > Math.max(10, duration * 0.05)) continue;
      cands.push({ s, sn, rawArtist, diff });
    }
    cands.sort((a, b) => a.diff - b.diff);
    for (const c of cands.slice(0, 2)) {
      try {
        const kw = `${lyricBaseTitle(c.sn)} - ${c.rawArtist.split(/[、,&/]/)[0].trim()}`;
        const cj = await httpJSON(`https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${encodeURIComponent(kw)}&duration=${(c.s.duration || 0) * 1000}&hash=${encodeURIComponent(c.s.hash || '')}`, 4500);
        const cand = (((cj || {}).candidates) || [])[0];
        if (!cand) continue;
        const dj = await httpJSON(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=lrc&charset=utf8`, 4500);
        if (!dj || !dj.content) continue;
        const lrc = Buffer.from(String(dj.content), 'base64').toString('utf8').trim();
        if (!lrc || !/\[\d{1,3}:\d{1,2}/.test(lrc)) continue;
        return { lrc, source: 'kugou', synced: true };
      } catch { /* try next */ }
    }
    return null;
  }
  function hasLrcTimeline(s) { return /\[\d{1,3}:\d{1,2}/.test(String(s || '')); }

  /* ---- Apple Music 逐字/逐词歌词（TTML 时间轴）----
     1) 本机 wrapper-lite 的 /lyrics?adamId=...&syllable=1 是 Apple 官方 syllable-lyrics 数据
     2) 曲目 ID 用 iTunes Search 反查（m4a 的 plID 是专辑 ID，可锁定同一张专辑），AMLL 作兜底
     3) 后端未启动时用 AMLL 的 Apple 格式 TTML 兜底，同时后台把后端热起来，后续直接走官方接口 */
  function wordLyricsCacheFile() { return path.join(app.getPath('userData'), 'word-lyrics.json'); }
  let wordCacheMem = null, wordCacheTimer = null;
  function wordCache() {
    if (!wordCacheMem) wordCacheMem = readJSON(wordLyricsCacheFile(), {});
    return wordCacheMem;
  }
  function wordCacheSaveSoon() {
    if (wordCacheTimer) return;
    wordCacheTimer = setTimeout(() => {
      wordCacheTimer = null;
      try { writeJSON(wordLyricsCacheFile(), wordCacheMem || {}); } catch {}
    }, 350);
  }
  /* m4a 的 plID 是 Apple Music 专辑/合集 ID（atID 是艺人 ID，不能当曲目 ID 用），
     用它在 iTunes 搜索结果里锁定同一张专辑，避免匹配到精选集或 Live 版 */
  const mp4Memo = new Map();
  function readMp4CollectionId(filePath) {
    try {
      if (!filePath) return 0;
      const st = fs.statSync(filePath);
      if (!st.isFile() || st.size < 64 || st.size > 320 * 1024 * 1024) return 0;
      const memoKey = filePath + '|' + st.size + '|' + Math.round(st.mtimeMs || 0);
      if (mp4Memo.has(memoKey)) return mp4Memo.get(memoKey);
      const b = fs.readFileSync(filePath);
      let result = 0;
      const walk = (s, e) => {
        let p = s;
        while (p + 8 <= e) {
          let sz = b.readUInt32BE(p);
          const ty = b.toString('latin1', p + 4, p + 8);
          let h = 8;
          if (sz === 1) {
            if (p + 16 > e) break;
            sz = b.readUInt32BE(p + 8) * 4294967296 + b.readUInt32BE(p + 12);
            h = 16;
          } else if (sz === 0) {
            sz = e - p;
          }
          if (sz < h || p + sz > e) break;
          if (ty === 'moov' || ty === 'udta' || ty === 'ilst' || ty === 'trak' || ty === 'mdia') walk(p + h, p + sz);
          else if (ty === 'meta') walk(p + h + 4, p + sz);
          else if (ty === 'plID' && !result) {
            let q = p + h, qe = p + sz;
            while (q + 8 <= qe) {
              const dsz = b.readUInt32BE(q);
              const dty = b.toString('latin1', q + 4, q + 8);
              if (dsz < 8 || q + dsz > qe) break;
              if (dty === 'data' && dsz >= 8) {
                const payload = q + 16;
                const plen = q + dsz - payload;
                let v = 0;
                if (plen >= 8) {
                  v = b.readUInt32BE(payload) * 4294967296 + b.readUInt32BE(payload + 4);
                  if (v > 9007199254740991) v = b.readUInt32BE(q + dsz - 4);
                } else if (plen >= 4) v = b.readUInt32BE(q + dsz - 4);
                if (v > 0 && v < 4000000000) { result = v; return; }
              }
              q += dsz;
            }
          }
          p += sz;
        }
      };
      walk(0, b.length);
      mp4Memo.set(memoKey, result);
      return result;
    } catch { return 0; }
  }
  /* iTunes Search（tw 区对华语曲库最全；用繁体关键词查，再用 cn() 归一化比对） */
  async function itunesSearchAppleId(title, artist, album, duration, collectionId) {
    const rawTitle = lyricBaseTitle(title);
    if (!rawTitle) return 0;
    const artistUnknown = !artist || /未知艺术家|未知歌手|unknown artist/i.test(String(artist));
    const queries = [];
    const addQ = (t, a) => {
      const term = `${t || ''} ${a || ''}`.trim();
      if (term && !queries.includes(term)) queries.push(term);
    };
    addQ(twConv(rawTitle), artistUnknown ? '' : twConv(artist));
    addQ(rawTitle, artistUnknown ? '' : artist);
    if (!artistUnknown && /[a-zA-Z]/.test(artist)) addQ(rawTitle, '');
    const seen = new Set();
    const cands = [];
    for (const term of queries.slice(0, 3)) {
      let j = null;
      for (const country of ['tw', 'hk']) {
        try {
          const u = 'https://itunes.apple.com/search?' + new URLSearchParams({
            term, country, entity: 'song', limit: '25'
          }).toString();
          j = await httpJSON(u, 4500);
          if (j && Array.isArray(j.results) && j.results.length) break;
        } catch { j = null; }
      }
      if (!j || !Array.isArray(j.results)) continue;
      for (const x of j.results) {
        if (!x || !x.trackId || seen.has(x.trackId)) continue;
        seen.add(x.trackId);
        const tname = String(x.trackName || '');
        const aname = cn(String(x.artistName || ''));
        const bname = cn(String(x.collectionName || ''));
        if (!lyricTitleMatches(rawTitle, cn(tname))) continue;
        if (!artistUnknown && !lyricArtistMatches(artist, aname)) continue;
        let score = 0;
        const exactTitle = normLyricName(cn(lyricBaseTitle(tname))) === normLyricName(cn(rawTitle));
        score += exactTitle ? 20 : 6;
        if (!artistUnknown) score += 12;
        const exactAlbum = album && normLyricName(bname) === normLyricName(cn(album));
        if (collectionId && Number(x.collectionId) === Number(collectionId)) score += 35;
        if (exactAlbum) score += 16;
        const dur = Number(x.trackTimeMillis) / 1000;
        if (duration && dur) {
          const diff = Math.abs(dur - Number(duration));
          if (diff <= 3) score += 8;
          else if (diff <= 8) score += 3;
          else if (diff > 25) score -= 14;
        }
        // 非同一张专辑时，避开 Live / 伴奏 / 钢琴版 / 精选集翻录
        const liveish = /[（(]\s*(live|現場|现场|演唱會|演唱会|伴奏|純音樂|纯音乐|鋼琴|钢琴|dj|remix|cover|翻唱)|live\s*$/i.test(tname + ' ' + bname);
        if (liveish && !exactAlbum && Number(x.collectionId) !== Number(collectionId)) score -= 28;
        if (/精選|精选|樂之路|乐之路|best|greatest|hits/i.test(bname) && !exactAlbum && Number(x.collectionId) !== Number(collectionId)) score -= 12;
        cands.push({ id: Number(x.trackId), score, trackName: tname, album: bname });
      }
      // 已经拿到高分（同专辑或精确匹配）就不用再发后面的关键词
      if (cands.some(c => c.score >= 55)) break;
    }
    if (!cands.length) return 0;
    cands.sort((a, b) => b.score - a.score);
    return cands[0].score >= 18 ? cands[0].id : 0;
  }
  async function amllSearch(title, artist, album, duration) {
    try {
      const q = new URLSearchParams();
      q.set('musicName', lyricBaseTitle(title));
      if (artist) q.set('artistName', String(artist).split(/[/、,&，]/)[0].trim());
      const j = await httpJSON('https://api.amll.dev/v1/lyrics/search?' + q.toString(), 5000);
      const items = (((j || {}).data || {}).items) || [];
      if (!Array.isArray(items) || !items.length) return null;
      let best = null, bestScore = -1e9;
      for (const it of items) {
        const names = Array.isArray(it.musicNames) ? it.musicNames : [it.musicNames].filter(Boolean);
        const artists = Array.isArray(it.artistNames) ? it.artistNames : [it.artistNames].filter(Boolean);
        const albums = Array.isArray(it.albumNames) ? it.albumNames : [it.albumNames].filter(Boolean);
        let score = 0;
        const nt = normLyricName(lyricBaseTitle(title));
        const na = normLyricName(artist);
        if (names.some(n => normLyricName(lyricBaseTitle(n)) === nt)) score += 6;
        else if (names.some(n => lyricTitleMatches(title, n))) score += 3;
        else continue;
        if (artists.some(a => lyricArtistMatches(artist, a))) score += 5;
        else if (na) score -= 2;
        if (album && albums.some(a => normLyricName(a) === normLyricName(album))) score += 2;
        if (it.appleMusicIds && it.appleMusicIds.length) score += 1;
        if (score > bestScore) { bestScore = score; best = it; }
      }
      return best;
    } catch { return null; }
  }
  async function appleSyllableTTML(adamId) {
    if (!adamId) return '';
    try {
      const online = await appleMusicDl.probe(600);
      if (online && online.ok) {
        const j = await httpJSON(`http://127.0.0.1:${appleMusicDl.PORT}/lyrics?adamId=${encodeURIComponent(adamId)}&syllable=1&language=zh-Hans-CN`, 12000);
        if (j && j.code === 0 && j.data && typeof j.data.lyrics === 'string' && j.data.lyrics.trim().startsWith('<tt')) return j.data.lyrics;
        return '';
      }
      /* 后端没开：先别傻等，交给 AMLL 即时兜底；后台把它热起来，下一次请求就走官方接口 */
      appleMusicDl.ensureServiceQuick(22000).catch(() => {});
      return '';
    } catch { return ''; }
  }
  async function appleSyllableTTMLAfterBoot(adamId) {
    if (!adamId) return '';
    try {
      const ok = await appleMusicDl.ensureServiceQuick(22000);
      if (!ok) return '';
      const j = await httpJSON(`http://127.0.0.1:${appleMusicDl.PORT}/lyrics?adamId=${encodeURIComponent(adamId)}&syllable=1&language=zh-Hans-CN`, 12000);
      if (j && j.code === 0 && j.data && typeof j.data.lyrics === 'string' && j.data.lyrics.trim().startsWith('<tt')) return j.data.lyrics;
    } catch {}
    return '';
  }
  ipcMain.handle('lyrics:syllable', async (_e, payload) => {
    const p = payload || {};
    const title = String(p.title || '').trim();
    if (!title) return null;
    const lib = p.id ? (readJSON(libFile(), []) || []).find(x => x.id === p.id) : null;
    const artist = String(p.artist || (lib && lib.artist) || '').trim();
    const album = String(p.album || (lib && lib.album) || '').trim();
    const cache = wordCache();
    const key = [p.id || '', lyricBaseTitle(title), artist].join('|');
    const force = p.force === true;
    if (force) { delete cache[key]; wordCacheSaveSoon(); }
    const hit = force ? null : cache[key];
    if (hit && hit.ttml && String(hit.ttml).trim().startsWith('<tt')) return { ttml: hit.ttml, source: hit.source || 'apple' };
    if (hit && hit.none && Date.now() - (hit.updatedAt || 0) < 6 * 3600 * 1000) return null;

    const filePath = (lib && lib.path) || p.path || '';
    const collectionId = filePath ? readMp4CollectionId(filePath) : 0;
    let adamId = Number((lib && (lib.amId || lib.catalogId || lib.adamId)) || p.amId || 0) || 0;
    if (!adamId) {
      try { adamId = await itunesSearchAppleId(title, artist, album, p.duration, collectionId); } catch { adamId = 0; }
    }

    let amllItem = null;
    if (!adamId) {
      amllItem = await amllSearch(title, artist, album, p.duration);
      if (amllItem && amllItem.appleMusicIds && amllItem.appleMusicIds[0]) adamId = Number(amllItem.appleMusicIds[0]) || 0;
    }

    let ttml = '';
    let source = '';
    if (adamId) {
      ttml = await appleSyllableTTML(adamId);
      if (ttml) source = 'apple';
    }
    if (!ttml) {
      try { amllItem = amllItem || await amllSearch(title, artist, album, p.duration); } catch {}
    }
    if (!ttml && amllItem) {
      try {
        const j = await httpJSON('https://api.amll.dev/v1/lyrics/get?id=' + encodeURIComponent(amllItem.id), 6500);
        const ly = String((((j || {}).data) || {}).lyrics || '').trim();
        if (ly.startsWith('<tt')) { ttml = ly; source = 'amll'; }
      } catch {}
    }
    /* 没拿到 AMLL 兜底且后端还没热起来：等它起来后再问一次官方接口 */
    if (!ttml && adamId) {
      ttml = await appleSyllableTTMLAfterBoot(adamId);
      if (ttml) source = 'apple';
    }
    if (!ttml) {
      cache[key] = { none: true, title, artist, adamId: adamId || 0, updatedAt: Date.now() };
      wordCacheSaveSoon();
      return null;
    }
    cache[key] = { ttml, source, adamId: adamId || 0, title, artist, updatedAt: Date.now() };
    wordCacheSaveSoon();
    return { ttml, source };
  });

  ipcMain.handle('lyrics:fetch', async (_e, payload) => {
    const { id, title, artist, album, duration } = payload || {};
    const force = !!(payload && payload.force === true);
    if (!title) return null;
    const cache = readJSON(lyricsCacheFile(), {});
    const key = [title, artist, album].join('|');
    if (force) { delete cache[key]; writeJSON(lyricsCacheFile(), cache); }
    const cached = force ? null : cache[key];
    const cachedLrc = cached && cached.lrc ? String(cached.lrc).trim() : '';
    const cachedTimed = !!cachedLrc && hasLrcTimeline(cachedLrc);
    const saveToLib = (lrc, overwrite) => {
      if (!id || !lrc) return;
      const lib = readJSON(libFile(), []);
      const t = lib.find(x => x.id === id);
      if (t && (overwrite || !t.lrc || (hasLrcTimeline(lrc) && !hasLrcTimeline(t.lrc)))) {
        t.lrc = lrc;
        writeJSON(libFile(), lib);
      }
    };
    if (!force && cachedLrc && (cachedTimed || cached.plainOnly)) {
      saveToLib(cached.lrc);
      return cached;
    }
    const tw = { title: twConv(title), artist: twConv(artist) };
    let base = null;
    try { base = await lyricsFromLrclib(title, artist, album, duration, tw); } catch {}
    let res = base && hasLrcTimeline(base.lrc) ? base : null;
    /* LRCLIB 只有纯文本时，继续尝试有逐行时间轴的 QQ / 酷狗，避免只有第一句能跟着走 */
    if (!res) { try { const q = await lyricsFromQQ(title, artist, duration); if (q && hasLrcTimeline(q.lrc)) res = q; } catch {} }
    if (!res) { try { const k = await lyricsFromKugou(title, artist, duration); if (k && hasLrcTimeline(k.lrc)) res = k; } catch {} }
    if (!res) {
      if (base && base.lrc) res = Object.assign({}, base, { plainOnly: true });
      else if (cachedLrc) res = cached;
    }
    if (res && res.lrc) {
      /* 重新读一次缓存再合并写入，避免并发预取时互相覆盖 */
      const cw = readJSON(lyricsCacheFile(), {});
      cw[key] = res;
      writeJSON(lyricsCacheFile(), cw);
      saveToLib(res.lrc, force);
    }
    return res;
  });

  ipcMain.handle('video:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '导入视频',
      filters: [{ name: '视频', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'] }],
      properties: ['openFile', 'multiSelections']
    });
    if (r.canceled) return [];
    return r.filePaths.map(p => {
      let size = 0;
      try { size = fs.statSync(p).size; } catch {}
      return { path: p, filePath: p, name: path.basename(p), size };
    });
  });

  ipcMain.handle('dialog:pickImage', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '选择封面图片',
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
      properties: ['openFile']
    });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('settings:get', () => readJSON(settingsFile(), {}));
  ipcMain.handle('settings:set', (_e, s) => { writeJSON(settingsFile(), s || {}); return true; });

  /* Taste Engine：独立本地存储，事件流追加写入，派生数据按节保存 */
  ipcMain.handle('taste:load', () => tasteStore.load(app.getPath('userData')));
  ipcMain.handle('taste:appendEvents', (_e, events) => tasteStore.appendEvents(app.getPath('userData'), events));
  ipcMain.handle('taste:save', (_e, section, data) => tasteStore.saveSection(app.getPath('userData'), section, data));

  ipcMain.handle('win:minimize', () => win && win.minimize());
  ipcMain.handle('win:maximize', () => win && (win.isMaximized() ? win.unmaximize() : win.maximize()));
  ipcMain.handle('win:get-bounds', () => {
    if (!win || win.isDestroyed()) return null;
    const bounds = win.getBounds();
    const [minWidth, minHeight] = win.getMinimumSize();
    const workArea = screen.getDisplayMatching(bounds).workArea;
    return { bounds, minWidth, minHeight, workArea, maximized: win.isMaximized() };
  });
  ipcMain.handle('win:set-bounds', (_e, next) => {
    if (!win || win.isDestroyed() || !next) return null;
    if (win.isMaximized()) win.unmaximize();
    const cur = win.getBounds();
    const [minWidth, minHeight] = win.getMinimumSize();
    const workArea = screen.getDisplayMatching(next).workArea;
    const width = Math.max(minWidth, Math.min(Math.round(Number(next.width) || cur.width), workArea.width));
    const height = Math.max(minHeight, Math.min(Math.round(Number(next.height) || cur.height), workArea.height));
    let x = Math.round(Number(next.x));
    let y = Math.round(Number(next.y));
    if (!Number.isFinite(x)) x = cur.x;
    if (!Number.isFinite(y)) y = cur.y;
    x = Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - width));
    y = Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - height));
    win.setBounds({ x, y, width, height }, false);
    return win.getBounds();
  });
  ipcMain.handle('win:esc', () => {
    if (!win) return false;
    if (win.isFullScreen()) { win.setFullScreen(false); return true; }
    if (win.isMaximized()) { win.unmaximize(); return true; }
    return false;
  });
  ipcMain.handle('win:close', () => win && win.close());
  ipcMain.on('win:close-self', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w && w !== win) w.close(); });
  ipcMain.on('win:min-self', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.minimize(); });
  ipcMain.handle('shell:open', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

  ipcMain.handle('mini:open', openMini);
  ipcMain.handle('lyrics:toggle', toggleLyrics);
  ipcMain.handle('lyrics:lock', (_e, v) => {
    if (!lyricsWin) return false;
    lyricsWin.setIgnoreMouseEvents(!!v, { forward: true });
    return true;
  });
  ipcMain.handle('mini:ontop', (_e, v) => {
    miniTop = !!v;
    if (miniWin) miniWin.setAlwaysOnTop(miniTop);
    return true;
  });
  ipcMain.on('mini:mode', (_e, mode) => {
    if (!miniWin) return;
    const sizes = { compact: [420, 190], lyrics: [420, 620], art: [420, 596] };
    const [w, h] = sizes[mode] || sizes.compact;
    miniWin.setSize(w, h, true);
  });

  ipcMain.on('player:state', (_e, s) => {
    lastState = s;
    if (miniWin && !miniWin.isDestroyed()) miniWin.webContents.send('player:state', s);
    if (lyricsWin && !lyricsWin.isDestroyed()) lyricsWin.webContents.send('player:state', s);
  });
  ipcMain.on('player:cmd', (_e, cmd) => { if (win && !win.isDestroyed()) win.webContents.send('player:cmd', cmd); });

  createWindow();

  /* 启动后静默补扫一次「音乐库」，把绕过下载器直接放进来的音频也并入曲库 */
  setTimeout(async () => {
    try {
      const before = readJSON(libFile(), []).length;
      const lib = await scanAndMerge([appleMusicDl.MUSIC_DIR]);
      pruneConvertedCache();
      if ((lib || []).length !== before && win && !win.isDestroyed()) {
        win.webContents.send('library:auto-ingested', lib.length);
      }
    } catch { /* 静默补扫失败不影响启动 */ }
  }, 1600);

  // global media keys + lyrics unlock shortcut
  const { globalShortcut } = require('electron');
  const send = (c) => { if (win && !win.isDestroyed()) win.webContents.send('player:cmd', c); };
  const tryReg = (acc, fn) => { try { globalShortcut.register(acc, fn); } catch { /* ignore */ } };
  tryReg('MediaPlayPause', () => send({ a: 'toggle' }));
  tryReg('MediaNextTrack', () => send({ a: 'next' }));
  tryReg('MediaPreviousTrack', () => send({ a: 'prev' }));
  tryReg('Control+Alt+L', () => {
    if (lyricsWin) { lyricsWin.setIgnoreMouseEvents(false); lyricsWin.webContents.send('lyrics-unlock'); }
  });

  app.on('will-quit', () => {
    try { appleMusicDl.stop(); } catch { /* ignore */ }
    try { if (mdlBridge) mdlBridge.stop(); } catch { /* ignore */ }
    globalShortcut.unregisterAll();
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });





import { PhysicalCDScene } from './scene.js';
import { ShelfArchive } from './archive.js';
import {
  ASSET_SLOTS, searchReleaseGroups, getReleases, fetchReleaseManifest,
  supplementWithDiscogs, localManifest, measureManifest, manifestCompleteness
} from './assets.js';

const $ = selector => document.querySelector(selector);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/* Spine colours are derived from each album's own cover (no random palette):
   dark sleeves get a near-black tray with warm ink, light sleeves get cream stock,
   saturated sleeves keep the cover's dominant colour, deepened for print. */
const NEUTRAL_THEME = { paper: 'rgb(23,22,20)', ink: 'rgb(231,223,208)', sub: 'rgb(150,140,126)', accent: 'rgb(160,146,126)' };
const coverInfoCache = new Map();
const paletteCache = new Map();
let paletteToken = 0;
let depthRaf = 0;

const moduleState = {
  entries: [], index: 0, selectedKey: '', hoverIndex: -1,
  manifest: null, scene: null, localManifests: {},
  releases: [], groups: [], requestToken: 0, persist: {}, saveChain: Promise.resolve(),
  initialized: false, active: false, mode: 'archive', ready: false, exiting: false,
  archiveScroll: 0, scrollTarget: 0, scrollRaf: 0, leaveTimer: 0, enterTimer: 0, flyEl: null, sceneToken: 0,
  spineEls: [], reflectEls: [], archive: null, archiveSig: ''
};

function escapeAttr(value) { return String(value ?? ''); }
function currentEntry() { return moduleState.entries[moduleState.index] || null; }
function getSavedManifest(key) { return moduleState.persist[key] || null; }

function hashKey(key) {
  let hash = 2166136261;
  const text = String(key || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function albumYear(album) {
  const years = (album.tracks || []).map(track => Number(track.year)).filter(year => year >= 1850 && year <= 2100);
  if (years.length) return Math.min(...years);
  const direct = Number(album.year);
  if (direct >= 1850 && direct <= 2100) return direct;
  const match = String(album.date || album.releaseDate || '').match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : 0;
}

function collectionSpan(entries) {
  const years = entries.map(entry => albumYear(entry.album)).filter(Boolean);
  if (!years.length) return '—';
  const min = Math.min(...years);
  const max = Math.max(...years);
  return min === max ? String(min) : `${min}–${max}`;
}

/* ----------------------------------------------------------------------------
   Archive · spines
   ---------------------------------------------------------------------------- */

function mixRgb(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function rgbCss(c) { return `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`; }
function colorLum(c) { return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; }

function analyzeCover(img) {
  const size = 20;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try { ctx.drawImage(img, 0, 0, size, size); } catch { return null; }
  let data;
  try { data = ctx.getImageData(0, 0, size, size).data; } catch { return null; }
  const bins = new Map();
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    sr += r; sg += g; sb += b; n += 1;
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    let bin = bins.get(key);
    if (!bin) { bin = { n: 0, r: 0, g: 0, b: 0 }; bins.set(key, bin); }
    bin.n += 1; bin.r += r; bin.g += g; bin.b += b;
  }
  if (!n) return null;
  const avg = [sr / n, sg / n, sb / n];
  const list = [...bins.values()].map(bin => {
    const col = [bin.r / bin.n, bin.g / bin.n, bin.b / bin.n];
    const mx = Math.max(...col), mn = Math.min(...col);
    return { col, n: bin.n, sat: mx > 8 ? (mx - mn) / mx : 0 };
  });
  const dominant = [...list].sort((a, b) => b.n - a.n)[0].col;
  const vividList = list.filter(item => item.sat > 0.14 && Math.max(...item.col) > 42 && Math.min(...item.col) < 222);
  const vivid = vividList.length
    ? [...vividList].sort((a, b) => b.n * (0.35 + b.sat) - a.n * (0.35 + a.sat))[0].col
    : dominant;
  const mx = Math.max(...avg);
  return { avg, dominant, vivid, sat: mx > 8 ? (mx - Math.min(...avg)) / mx : 0 };
}

function themeFromCover(info) {
  if (!info) return NEUTRAL_THEME;
  const lum = colorLum(info.avg);
  const warmLight = [238, 235, 229];
  const deepInk = [13, 12, 11];
  let paper;
  if (lum > 0.68) {
    /* light sleeve: near-neutral stock, just a breath of the cover tint */
    paper = mixRgb(mixRgb(info.dominant, [238, 236, 231], 0.84), [245, 243, 238], 0.3);
  } else if (lum < 0.24) {
    /* dark sleeve: deep charcoal or inky colour stock */
    const chroma = Math.max(...info.dominant) - Math.min(...info.dominant);
    paper = chroma > 30
      ? mixRgb(info.dominant, [10, 9, 9], 0.52)
      : mixRgb(info.dominant, [17, 16, 15], 0.6);
    if (colorLum(paper) < 0.06) paper = mixRgb(paper, [46, 43, 42], 0.22);
  } else if (info.sat > 0.18) {
    /* saturated sleeve: keep the cover's ink colour, gently deepened so it sits under low light */
    paper = mixRgb(info.vivid, [12, 11, 10], 0.12);
    if (colorLum(paper) > 0.48) paper = mixRgb(paper, [12, 11, 10], 0.3);
  } else {
    /* neutral mid sleeve: graphite stock */
    paper = mixRgb(mixRgb(info.avg, [22, 21, 20], 0.56), [13, 12, 11], 0.3);
  }
  paper = paper.map(v => clamp(v, 0, 255));
  const paperLum = colorLum(paper);
  const ink = paperLum < 0.46 ? warmLight : deepInk;
  const sub = mixRgb(ink, paper, 0.36);
  const accent = info.sat > 0.18
    ? mixRgb(info.vivid, paperLum < 0.46 ? warmLight : deepInk, 0.12)
    : mixRgb(ink, paper, 0.28);
  return { paper: rgbCss(paper), ink: rgbCss(ink), sub: rgbCss(sub), accent: rgbCss(accent) };
}

function loadCoverInfo(url) {
  if (coverInfoCache.has(url)) return coverInfoCache.get(url);
  const promise = new Promise(resolve => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(analyzeCover(img));
    img.onerror = () => resolve(null);
    img.src = url;
  });
  coverInfoCache.set(url, promise);
  return promise;
}

function applySpineTheme(index, colors) {
  moduleState.archive?.updateTheme(index, colors);
}

async function hydrateSpineColors() {
  const token = ++paletteToken;
  const queue = moduleState.entries.map((entry, index) => ({ entry, index }));
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const item = queue[cursor];
      cursor += 1;
      const url = item.entry.album?.cover;
      if (!url) continue;
      const cached = paletteCache.get(item.entry.key);
      if (!cached) {
        let info = null;
        try { info = await loadCoverInfo(url); } catch { info = null; }
        if (token !== paletteToken) return;
        if (info) {
          const colors = themeFromCover(info);
          paletteCache.set(item.entry.key, colors);
          applySpineTheme(item.index, colors);
        }
      }
    }
  };
  for (let i = 0; i < 6; i += 1) worker();
}

function buildArchive() {
  const canvas = $('#c3-archive-canvas');
  if (!canvas) return;
  const entries = moduleState.entries;
  moduleState.spineEls = [];
  moduleState.reflectEls = [];
  if (!moduleState.archive) {
    try {
      moduleState.archive = new ShelfArchive({
        canvas,
        onHover: index => {
          if (moduleState.mode !== 'archive' || moduleState.exiting) return;
          if (index < 0) { clearHover(); return; }
          moduleState.hoverIndex = index;
          updateHoverLabel(index);
          updateRailStatus(index);
        },
        onSelect: index => {
          if (moduleState.mode !== 'archive') return;
          moduleState.index = clamp(index, 0, Math.max(0, moduleState.entries.length - 1));
          moduleState.selectedKey = moduleState.entries[moduleState.index]?.key || '';
          moduleState.hoverIndex = -1;
          $('#c3-hover-label').classList.remove('on');
          updateRailStatus(moduleState.index);
        },
        onOpen: index => { enterFocus(index); }
      });
      window.__c3archive = moduleState.archive;
    } catch (error) {
      const fallback = $('#c3-archive-fallback');
      if (fallback) {
        fallback.textContent = `侧脊展馆未能启动 · ${error.message}`;
        fallback.classList.remove('hidden');
      }
      return;
    }
  }
  const signature = entries
    .map(entry => `${entry.key}|${entry.album?.cover || ''}|${entry.album?.name || ''}|${entry.album?.artist || ''}`)
    .join('~');
  if (moduleState.archiveSig !== signature) {
    moduleState.archiveSig = signature;
    moduleState.archive.setEntries(entries, index => paletteCache.get(entries[index]?.key) || NEUTRAL_THEME);
    moduleState.archive.select(moduleState.index, { immediate: true });
    hydrateSpineColors();
  }
  updateRailStatus(moduleState.index);
}

function updateRailStatus(index) {
  const status = $('#c3-rail-status');
  if (!status) return;
  if (!moduleState.entries.length) { status.textContent = '—'; return; }
  const safe = clamp(index, 0, moduleState.entries.length - 1);
  status.textContent = `NO. ${String(safe + 1).padStart(3, '0')} / ${String(moduleState.entries.length).padStart(3, '0')}`;
}

function updateHoverLabel(index) {
  const entry = moduleState.entries[index];
  if (!entry || moduleState.mode !== 'archive') return;
  const archive = $('#c3-archive');
  const label = $('#c3-hover-label');
  const album = entry.album || {};
  label.querySelector('b').textContent = album.name || '未知专辑';
  label.querySelector('span').textContent = album.artist || '未知艺术家';
  const year = albumYear(album);
  label.querySelector('em').textContent = year ? String(year) : '';
  const rules = label.querySelectorAll('i');
  if (rules[1]) rules[1].style.display = year ? '' : 'none';
  label.querySelector('em').style.display = year ? '' : 'none';
  const pos = moduleState.archive?.projectCase(index);
  if (!pos || !archive) { label.classList.remove('on'); return; }
  const box = archive.getBoundingClientRect();
  const x = clamp(pos.x - box.left, 170, box.width - 170);
  const y = pos.y - box.top - 6;
  label.style.left = `${x}px`;
  label.style.top = `${y}px`;
  label.classList.add('on');
}

function setHover(index, node) {
  if (moduleState.mode !== 'archive' || moduleState.exiting) return;
  moduleState.hoverIndex = index;
  updateHoverLabel(index);
  updateRailStatus(index);
}

function clearHover() {
  if (moduleState.mode !== 'archive') return;
  moduleState.hoverIndex = -1;
  $('#c3-hover-label').classList.remove('on');
  updateRailStatus(moduleState.index);
}

function ensureSpineVisible(index, smooth = true) {
  moduleState.archive?.select(index, { immediate: !smooth });
}

function cancelScrollAnimation() {
  moduleState.archive?.stop?.();
}

function stopScrollAnimation() {
  moduleState.archive?.stop?.();
}/* ----------------------------------------------------------------------------
   Focus · copy, tools and inspector
   ---------------------------------------------------------------------------- */

function updateFocusCopy(entry) {
  const album = entry?.album || {};
  const year = albumYear(album);
  $('#c3-title').textContent = album.name || '未知专辑';
  $('#c3-artist').textContent = album.artist || '未知艺术家';
  const meta = [
    year ? String(year) : '',
    'JEWEL CASE',
    album.tracks?.length ? `${album.tracks.length} TRACKS` : ''
  ].filter(Boolean);
  $('#c3-focus-meta').textContent = meta.join('  ·  ');
  $('#c3-index').textContent = `${String(moduleState.index + 1).padStart(2, '0')} / ${String(moduleState.entries.length).padStart(2, '0')}`;
}

function renderTrackList() {
  const entry = currentEntry();
  const list = $('#c3-tracks');
  if (!list) return;
  list.innerHTML = '';
  if (!entry) return;
  (entry.album.tracks || []).forEach((track, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'c3-track';
    const number = document.createElement('span');
    number.textContent = String(index + 1).padStart(2, '0');
    const name = document.createElement('span');
    name.textContent = track.title;
    const duration = document.createElement('span');
    duration.textContent = typeof window.fmtTime === 'function' ? window.fmtTime(track.duration) : '';
    button.append(number, name, duration);
    button.addEventListener('click', () => window.startTrack?.(track));
    list.appendChild(button);
  });
}

function updateInspectorFields(entry) {
  const album = entry.album || {};
  $('#c3-search-album').value = album.name === '未知专辑' ? '' : (album.name || '');
  $('#c3-search-artist').value = album.artist === '未知艺术家' ? '' : (album.artist || '');
  $('#c3-discogs-token').value = localStorage.getItem('parallel.discogs.token') || '';
  $('#c3-release-status').textContent = '本地曲库 · 尚未绑定具体发行版本';
  $('#c3-group').innerHTML = '<option value="">未检索发行版本</option>';
  $('#c3-release').innerHTML = '<option value="">未选择具体 Release</option>';
  renderTrackList();
}

function renderManifest() {
  const manifest = moduleState.manifest;
  if (!manifest) return;
  const release = manifest.release || {};
  $('#c3-release-title').textContent = release.title || currentEntry()?.album.name || '—';
  const meta = [release.country, release.date, release.format, release.catalogNumber, release.barcode].filter(Boolean);
  $('#c3-release-meta').textContent = meta.length ? meta.join(' · ') : '本地元数据 · 未绑定 MBID';
  $('#c3-release-source').textContent = release.discogsStatus || manifest.source || '';
  const completeness = manifestCompleteness(manifest);
  $('#c3-completeness-value').textContent = `${completeness.present} / ${completeness.total}`;
  $('#c3-completeness-bar').style.setProperty('--complete', `${completeness.present / completeness.total * 100}%`);
  const list = $('#c3-assets');
  list.innerHTML = '';
  for (const slot of ASSET_SLOTS) {
    const value = manifest.assets?.[slot.id];
    const assets = Array.isArray(value) ? value : [value];
    const present = assets.filter(asset => asset?.exists);
    const row = document.createElement('div');
    row.className = `c3-asset${present.length ? ' present' : ''}`;
    const name = document.createElement('span');
    name.className = 'c3-asset-name';
    name.textContent = slot.label;
    const detail = document.createElement('span');
    detail.className = 'c3-asset-detail';
    if (present.length) {
      const dimensions = present[0].width ? `${present[0].width}×${present[0].height}` : '分辨率读取中';
      detail.textContent = `${slot.id === 'booklet' ? `${present.length} 页 · ` : ''}${dimensions} · ${present[0].license}`;
      row.dataset.source = present[0].originalUrl || '';
    } else detail.textContent = `缺失 · 默认${slot.id === 'booklet' ? '纸张' : '材质'}`;
    row.append(name, detail);
    list.appendChild(row);
  }
}

function localManifestFor(entry) {
  return localManifest({
    ...entry.album,
    cover: entry.album?.cover || entry.album?.tracks?.[0]?.cover
  });
}

function applyEntry(entry) {
  moduleState.requestToken += 1;
  const saved = getSavedManifest(entry.key);
  moduleState.manifest = saved
    || moduleState.localManifests[entry.key]
    || (moduleState.localManifests[entry.key] = localManifestFor(entry));
  updateFocusCopy(entry);
  updateInspectorFields(entry);
  renderManifest();
}

function onSceneState(state) {
  if (!state) return;
  const lid = state.lidDegrees > 4 ? `OPEN ${state.lidDegrees}°` : 'CLOSED';
  const disc = { seated: 'DISC SEATED', free: 'DISC IN HAND', returning: 'DISC RETURNING' }[state.discState] || 'DISC';
  const booklet = state.bookletState === 'out'
    ? `LEAF ${Math.min(state.bookletPage + 1, state.bookletPages)} / ${state.bookletPages}`
    : (state.bookletState === 'stored' ? 'BOOKLET STORED' : 'BOOKLET IN HAND');
  const focus = $('#c3-focus');
  focus.classList.toggle('parts-open', state.lidDegrees > 20 || state.bookletState === 'out');
  $('#c3-state').textContent = `${lid} · ${disc} · ${booklet}`;
  $('#c3-lid').classList.toggle('on', state.lidTargetDegrees > 30 || state.lidDegrees > 20);
  const lidReady = state.lidDegrees >= 40;
  $('#c3-take-disc').classList.toggle('available', lidReady && state.discState === 'seated');
  $('#c3-flip-disc').classList.toggle('available', state.discState === 'free');
  $('#c3-return-disc').classList.toggle('available', state.discState === 'free');
  $('#c3-take-booklet').classList.toggle('available', lidReady && state.bookletState === 'stored' && state.bookletPages > 0);
  $('#c3-return-booklet').classList.toggle('available', state.bookletState === 'out');
  $('#c3-booklet-page').textContent = state.bookletState === 'out' ? `${state.bookletPage + 1} / ${state.bookletPages}` : '';
}

function switchInspector(tab) {
  const release = tab === 'release';
  $('#c3-panel-release').classList.toggle('hidden', !release);
  $('#c3-panel-tracks').classList.toggle('hidden', release);
  $('#c3-tab-release').classList.toggle('active', release);
  $('#c3-tab-tracks').classList.toggle('active', !release);
  $('#c3-tab-release').setAttribute('aria-selected', String(release));
  $('#c3-tab-tracks').setAttribute('aria-selected', String(!release));
}

function openInspector() {
  $('#c3-inspector').classList.add('open');
  $('#c3-details-toggle').classList.add('on');
}

function closeInspector() {
  $('#c3-inspector')?.classList.remove('open');
  $('#c3-details-toggle')?.classList.remove('on');
}

function toggleInspector() {
  if ($('#c3-inspector').classList.contains('open')) closeInspector();
  else openInspector();
}

/* ----------------------------------------------------------------------------
   Release search / manifest helpers
   ---------------------------------------------------------------------------- */

async function loadPersisted() {
  try {
    const settings = await window.api.getSettings();
    moduleState.persist = settings.collectionReleases || {};
    if (moduleState.mode === 'focus') {
      const entry = currentEntry();
      const saved = entry ? getSavedManifest(entry.key) : null;
      if (entry && saved && moduleState.manifest !== saved) {
        applyEntry(entry);
        try {
          await moduleState.scene?.setAlbum(entry.album, saved);
          if (moduleState.mode === 'focus') $('#c3-focus').classList.add('ready');
        } catch {}
      }
    }
  } catch {}
}

function saveManifest() {
  const entry = currentEntry();
  if (!entry || !moduleState.manifest?.release?.id) return;
  const key = entry.key;
  const manifest = moduleState.manifest;
  moduleState.persist[key] = manifest;
  moduleState.saveChain = moduleState.saveChain.then(async () => {
    const settings = await window.api.getSettings();
    settings.collectionReleases = { ...(settings.collectionReleases || {}), [key]: manifest };
    await window.api.setSettings(settings);
  }).catch(() => {});
}

async function searchReleases() {
  const entry = currentEntry();
  if (!entry) return;
  const token = ++moduleState.requestToken;
  const button = $('#c3-search');
  button.disabled = true;
  button.classList.add('working');
  $('#c3-release-status').textContent = 'MusicBrainz · 正在检索 Release Group';
  try {
    const groups = await searchReleaseGroups($('#c3-search-artist').value, $('#c3-search-album').value);
    if (token !== moduleState.requestToken) return;
    moduleState.groups = groups;
    const select = $('#c3-group');
    select.innerHTML = '';
    if (!groups.length) {
      select.innerHTML = '<option value="">没有匹配的 Release Group</option>';
      $('#c3-release-status').textContent = '没有找到匹配作品 · 当前仍使用本地素材';
      return;
    }
    groups.forEach((group, index) => {
      const option = document.createElement('option');
      option.value = group.id;
      option.textContent = `${group.title} — ${group.artist}${group.year ? ` · ${group.year}` : ''}`;
      if (index === 0) option.selected = true;
      select.appendChild(option);
    });
    $('#c3-release-status').textContent = `找到 ${groups.length} 个作品 · 请选择具体发行`;
    await loadReleasesForGroup(groups[0].id, token);
  } catch (error) {
    if (token === moduleState.requestToken) $('#c3-release-status').textContent = `检索未完成 · ${error.message}`;
  } finally {
    if (token === moduleState.requestToken) {
      button.disabled = false;
      button.classList.remove('working');
    }
  }
}

async function loadReleasesForGroup(groupId, parentToken) {
  const token = parentToken || ++moduleState.requestToken;
  $('#c3-release-status').textContent = 'MusicBrainz · 正在读取具体 Release';
  try {
    const releases = await getReleases(groupId);
    if (token !== moduleState.requestToken) return;
    moduleState.releases = releases;
    const select = $('#c3-release');
    select.innerHTML = '';
    releases.forEach(release => {
      const option = document.createElement('option');
      option.value = release.id;
      option.textContent = [release.date || '无日期', release.country || '—', release.format || 'CD', release.catalogNumber || release.barcode || release.id.slice(0, 8)].join(' · ');
      select.appendChild(option);
    });
    if (!releases.length) {
      select.innerHTML = '<option value="">此作品没有可用 Release</option>';
      $('#c3-release-status').textContent = '没有具体发行记录';
      return;
    }
    $('#c3-release-status').textContent = `${releases.length} 个具体发行 · 图片只从所选 MBID 加载`;
    const savedId = moduleState.manifest?.release?.id;
    if (savedId && releases.some(release => release.id === savedId)) select.value = savedId;
  } catch (error) {
    if (token === moduleState.requestToken) $('#c3-release-status').textContent = `发行读取失败 · ${error.message}`;
  }
}

async function bindSelectedRelease() {
  const release = moduleState.releases.find(item => item.id === $('#c3-release').value);
  if (!release) return;
  const token = ++moduleState.requestToken;
  $('#c3-release-status').textContent = 'Cover Art Archive · 正在建立素材清单';
  try {
    const manifest = await fetchReleaseManifest(release);
    if (token !== moduleState.requestToken) return;
    moduleState.manifest = manifest;
    renderManifest();
    saveManifest();
    await moduleState.scene?.setAlbum(currentEntry().album, manifest);
    if (token !== moduleState.requestToken) return;
    const count = manifestCompleteness(manifest);
    $('#c3-release-status').textContent = `已绑定 ${release.id.slice(0, 8)} · ${count.present}/${count.total} 类素材`;
    measureManifest(manifest, () => {
      if (moduleState.manifest === manifest) renderManifest();
    }).then(() => {
      if (moduleState.manifest === manifest) saveManifest();
    });
    supplementDiscogs(manifest, token);
  } catch (error) {
    if (token === moduleState.requestToken) $('#c3-release-status').textContent = `素材加载失败 · ${error.message}`;
  }
}

async function supplementDiscogs(manifest, token) {
  const apiToken = $('#c3-discogs-token').value.trim();
  localStorage.setItem('parallel.discogs.token', apiToken);
  if (!apiToken) {
    manifest.release.discogsStatus = 'Discogs Token 未配置 · 当前使用 MusicBrainz 元数据';
    renderManifest();
    return;
  }
  $('#c3-release-status').textContent = 'Discogs · 正在补充发行元数据';
  try {
    const release = await supplementWithDiscogs(manifest.release, apiToken);
    if (token !== moduleState.requestToken || moduleState.manifest !== manifest) return;
    manifest.release = release;
    $('#c3-release-status').textContent = release.discogsStatus;
    renderManifest();
    saveManifest();
  } catch (error) {
    if (token === moduleState.requestToken && moduleState.manifest === manifest) {
      manifest.release.discogsStatus = `Discogs 未补充 · ${error.message}`;
      renderManifest();
      $('#c3-release-status').textContent = manifest.release.discogsStatus;
    }
  }
}

/* ----------------------------------------------------------------------------
   Enter / leave immersive observation
   ---------------------------------------------------------------------------- */

async function loadSceneForEntry(entry) {
  const focus = $('#c3-focus');
  const token = ++moduleState.sceneToken;
  if (!moduleState.scene) {
    focus.classList.add('ready');
    return;
  }
  const scene = moduleState.scene;
  const cached = scene.ready && scene.album === entry.album && scene.manifest === moduleState.manifest;
  if (cached) {
    scene.resetCamera();
    scene.setActive(Boolean(moduleState.active));
    scene.requestRender?.();
    if (token !== moduleState.sceneToken || moduleState.mode !== 'focus' || moduleState.selectedKey !== entry.key) return;
    moduleState.ready = true;
    focus.classList.add('ready');
    return;
  }
  try {
    await scene.setAlbum(entry.album, moduleState.manifest);
    if (token !== moduleState.sceneToken || moduleState.mode !== 'focus' || moduleState.selectedKey !== entry.key) return;
    scene.resetCamera();
    scene.setActive(Boolean(moduleState.active));
    scene.requestRender?.();
    moduleState.ready = true;
    focus.classList.add('ready');
  } catch (error) {
    if (token !== moduleState.sceneToken) return;
    $('#c3-fallback').textContent = `3D 场景未完成 · ${error.message}`;
    $('#c3-fallback').classList.remove('hidden');
  }
}

function enterFocus(index) {
  if (moduleState.mode === 'focus' || moduleState.exiting) return false;
  const total = moduleState.entries.length;
  if (!total) return false;
  const idx = clamp(index, 0, total - 1);
  const entry = moduleState.entries[idx];
  if (!entry) return false;

  stopScrollAnimation();
  moduleState.mode = 'focus';
  moduleState.index = idx;
  moduleState.selectedKey = entry.key;
  moduleState.hoverIndex = -1;
  moduleState.ready = false;
  $('#c3-hover-label').classList.remove('on');
  updateRailStatus(idx);

  const focus = $('#c3-focus');
  const archive = $('#c3-archive');
  $('#view-collection').classList.add('focus-active');
  document.body.classList.add('c3-focus-open');
  focus.classList.remove('hidden', 'closing', 'revealed', 'ready', 'parts-open');
  $('#c3-fallback').classList.add('hidden');
  closeInspector();
  applyEntry(entry);

  /* The shelf dims and recedes while the single case takes the stage. */
  archive.classList.add('leaving');
  /* 展馆画面冻结在最后一帧淡出，不再一边过渡一边重画侧脊展馆。 */
  moduleState.archive?.setActive(false);
  requestAnimationFrame(() => { focus.classList.add('revealed'); });

  // Keep archive out of the layout once it has faded, so only the single case is present.
  clearTimeout(moduleState.leaveTimer);
  moduleState.leaveTimer = window.setTimeout(() => {
    if (moduleState.mode === 'focus') {
      archive.classList.add('hidden');
      archive.classList.remove('leaving');
    }
  }, 430);

  document.activeElement?.blur?.();

  /* 场景已经构建过同一张专辑时立刻显示，重复进入无需等待；
     第一次进入或换专辑时，把纹理/几何构建放到淡入之后，避免构建阻塞过渡帧。 */
  clearTimeout(moduleState.enterTimer);
  const cached = Boolean(moduleState.scene?.ready && moduleState.scene.album === entry.album && moduleState.scene.manifest === moduleState.manifest);
  const startScene = () => {
    moduleState.enterTimer = 0;
    if (moduleState.mode !== 'focus' || moduleState.selectedKey !== entry.key) return;
    loadSceneForEntry(entry);
  };
  if (cached) requestAnimationFrame(startScene);
  else moduleState.enterTimer = window.setTimeout(startScene, 380);
  return true;
}

function finishReturn() {
  const focus = $('#c3-focus');
  const archive = $('#c3-archive');
  $('#view-collection').classList.remove('focus-active');
  document.body.classList.remove('c3-focus-open');
  focus.classList.add('hidden');
  focus.classList.remove('closing', 'revealed', 'ready', 'parts-open');
  closeInspector();
  moduleState.scene?.setActive(false);
  moduleState.mode = 'archive';
  moduleState.exiting = false;
  const preserved = moduleState.entries.findIndex(entry => entry.key === moduleState.selectedKey);
  moduleState.index = preserved >= 0 ? preserved : Math.min(moduleState.index, Math.max(0, moduleState.entries.length - 1));
  moduleState.hoverIndex = -1;
  updateRailStatus(moduleState.index);
  moduleState.archive?.select(moduleState.index, { immediate: true });
  archive.classList.remove('returning');
  moduleState.archive?.setActive(Boolean(moduleState.active));
  document.activeElement?.blur?.();
}

function exitFocus() {
  if (moduleState.mode !== 'focus' || moduleState.exiting) return false;
  moduleState.exiting = true;
  clearTimeout(moduleState.leaveTimer);
  clearTimeout(moduleState.enterTimer);
  closeInspector();

  if (moduleState.scene) {
    moduleState.scene.stowAll();
    /* 冻结观察态最后一帧让它淡出，退出过渡期间只让展馆渲染。 */
    moduleState.scene.setActive(false);
  }
  const focus = $('#c3-focus');
  const archive = $('#c3-archive');

  /* 先恢复展馆布局与尺寸、就位并画出一帧，再撤掉 returning 让 opacity/transform 过渡接上，
     避免从 display:none 直接切回时闪一帧空画面或按 0 尺寸重设画布。 */
  archive.classList.remove('hidden', 'leaving');
  archive.classList.add('returning');
  focus.classList.add('closing');
  focus.classList.remove('revealed', 'ready');
  moduleState.archive?.select(moduleState.index, { immediate: true });
  moduleState.archive?.setActive(Boolean(moduleState.active));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (moduleState.mode === 'focus') archive.classList.remove('returning');
  }));
  window.setTimeout(() => {
    if (moduleState.mode === 'focus') finishReturn();
  }, 440);
  return true;
}

function hardExitToArchive() {
  clearTimeout(moduleState.leaveTimer);
  clearTimeout(moduleState.enterTimer);
  cancelScrollAnimation();
  moduleState.exiting = false;
  moduleState.mode = 'archive';
  const focus = $('#c3-focus');
  const archive = $('#c3-archive');
  $('#view-collection').classList.remove('focus-active');
  document.body.classList.remove('c3-focus-open');
  focus.classList.add('hidden');
  focus.classList.remove('closing', 'revealed', 'ready', 'parts-open');
  archive.classList.remove('hidden', 'leaving', 'returning');
  closeInspector();
  moduleState.scene?.setActive(false);
  moduleState.hoverIndex = -1;
  moduleState.archive?.select(moduleState.index, { immediate: true });
  moduleState.archive?.setActive(Boolean(moduleState.active));
}

/* ----------------------------------------------------------------------------
   Render + bind
   ---------------------------------------------------------------------------- */

function render() {
  const entries = typeof window.collectionEntries === 'function' ? window.collectionEntries() : [];
  moduleState.entries = entries;
  const view = $('#view-collection');
  const active = Boolean(view?.classList.contains('active'));
  moduleState.active = active;
  document.body.classList.toggle('vn-dark-tabs', active);
  if (!active || moduleState.mode !== 'focus') document.body.classList.remove('c3-focus-open');
  if (active && typeof window.__immOpen === 'function' && !document.body.classList.contains('immersive')) {
    try { window.__immOpen(); } catch {}
    document.body.classList.add('vn-dark-tabs');
  }

  const empty = !entries.length;
  $('#c3-empty').classList.toggle('hidden', !empty);
  if (empty) {
    clearTimeout(moduleState.leaveTimer);
    moduleState.mode = 'archive';
    moduleState.exiting = false;
    moduleState.scene?.setActive(false);
    $('#view-collection')?.classList.remove('focus-active');
    $('#c3-archive').classList.add('hidden');
    $('#c3-focus').classList.add('hidden');
    return;
  }

  const previousKey = moduleState.selectedKey;
  let preserved = entries.findIndex(entry => entry.key === previousKey);
  if (preserved < 0) {
    preserved = clamp(moduleState.index, 0, entries.length - 1);
    moduleState.selectedKey = entries[preserved].key;
  }
  moduleState.index = preserved;

  buildArchive();

  if (moduleState.mode === 'focus') {
    const entry = entries.find(item => item.key === moduleState.selectedKey);
    if (!entry) {
      hardExitToArchive();
    } else {
      moduleState.index = entries.indexOf(entry);
      $('#view-collection')?.classList.add('focus-active');
      $('#c3-archive').classList.add('hidden');
      moduleState.archive?.setActive(false);
      $('#c3-focus').classList.remove('hidden');
      updateFocusCopy(entry);
      updateRailStatus(moduleState.index);
      if (active) {
        moduleState.scene?.setActive(true);
      }
      return;
    }
  }

  $('#c3-focus').classList.add('hidden');
  $('#c3-archive').classList.remove('hidden');
  if (active) {
    moduleState.scene?.setActive(false);
    moduleState.archive?.setActive(true);
  }
  updateRailStatus(moduleState.index);
}

function bindArchiveUI() {
  /* The 3D shelf owns wheel, drag, hover and click input. */
}

function bindInspectorUI() {
  $('#c3-search').addEventListener('click', searchReleases);
  $('#c3-search-album').addEventListener('keydown', event => { if (event.key === 'Enter') searchReleases(); });
  $('#c3-search-artist').addEventListener('keydown', event => { if (event.key === 'Enter') searchReleases(); });
  $('#c3-group').addEventListener('change', event => loadReleasesForGroup(event.target.value));
  $('#c3-release').addEventListener('change', bindSelectedRelease);
  $('#c3-discogs-token').addEventListener('change', () => {
    localStorage.setItem('parallel.discogs.token', $('#c3-discogs-token').value.trim());
    if (moduleState.manifest?.release?.id) supplementDiscogs(moduleState.manifest, moduleState.requestToken);
  });
  $('#c3-tab-release').addEventListener('click', () => switchInspector('release'));
  $('#c3-tab-tracks').addEventListener('click', () => switchInspector('tracks'));
  $('#c3-play').addEventListener('click', () => { if (currentEntry()) window.playAlbumEntry?.(currentEntry()); });
  $('#c3-collect').addEventListener('click', () => {
    const entry = currentEntry();
    if (!entry) return;
    window.toggleAlbumCollection?.(entry.album, { silent: true });
  });
}

function bindFocusUI() {
  $('#c3-back').addEventListener('click', () => exitFocus());
  $('#c3-details-toggle').addEventListener('click', toggleInspector);
  $('#c3-inspector-close').addEventListener('click', closeInspector);
  $('#c3-focus-play').addEventListener('click', () => { if (currentEntry()) window.playAlbumEntry?.(currentEntry()); });
  $('#c3-lid').addEventListener('click', () => { moduleState.scene?.toggleLid(); });
  $('#c3-take-disc').addEventListener('click', () => { moduleState.scene?.takeDisc(); });
  $('#c3-flip-disc').addEventListener('click', () => { moduleState.scene?.flipDisc(); });
  $('#c3-return-disc').addEventListener('click', () => { moduleState.scene?.returnDisc(); });
  $('#c3-take-booklet').addEventListener('click', () => { moduleState.scene?.takeBooklet(); });
  $('#c3-return-booklet').addEventListener('click', () => { moduleState.scene?.returnBooklet(); });
  $('#c3-reset-camera').addEventListener('click', () => { moduleState.scene?.resetCamera(); });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (moduleState.mode !== 'focus') return;
    if (!$('#view-collection')?.classList.contains('active')) return;
    event.preventDefault();
    event.stopPropagation();
    if ($('#c3-inspector').classList.contains('open')) closeInspector();
    else exitFocus();
  }, true);
  const observer = new IntersectionObserver(entries => {
    const visible = Boolean(entries[0]?.isIntersecting);
    if (moduleState.mode === 'focus' && moduleState.active) moduleState.scene?.setActive(visible);
  }, { threshold: 0.01 });
  observer.observe($('#view-collection'));
}

function initialize() {
  bindArchiveUI();
  bindFocusUI();
  bindInspectorUI();
  try {
    moduleState.scene = new PhysicalCDScene($('#c3-canvas'), {
      onState: onSceneState,
      onBusy: busy => $('#c3-loading').classList.toggle('active', busy),
      onDiscDrop: (album, handoff) => {
        const scene = moduleState.scene;
        let discSrc = '';
        try {
          if (scene?.mediumCanvas) discSrc = scene.mediumCanvas.toDataURL('image/png');
        } catch {}
        const entry = moduleState.entries.find(item => item.key === moduleState.selectedKey) || moduleState.entries[moduleState.index];
        const payload = {
          albumKey: moduleState.selectedKey || entry?.key || '',
          albumName: album?.name || album?.album || entry?.name || '',
          artist: album?.artist || entry?.artist || '',
          discPrinted: !!scene?.mediumCanvas?.__opaquePrint,
          discSrc,
          handoff: handoff || null
        };
        if (typeof window.__collectionDiscDrop === 'function') {
          try { window.__collectionDiscDrop(payload); return; } catch (error) { console.error(error); }
        }
        hardExitToArchive();
        scene?.stowAll();
        scene?.resetCamera();
      }
    });
  } catch (error) {
    $('#c3-fallback').textContent = `WebGL 场景未能启动 · ${error.message}`;
    $('#c3-fallback').classList.remove('hidden');
  }
  window.collection3d = {
    render,
    step(direction) {
      if (moduleState.mode !== 'archive' || moduleState.exiting) return false;
      if (!moduleState.entries.length || !moduleState.archive) return false;
      return moduleState.archive.step(direction);
    },
    openSelected() {
      const active = document.activeElement;
      if (active && active.closest?.('#view-collection') && active.tagName === 'BUTTON') return;
      if (moduleState.mode === 'focus') moduleState.scene?.toggleLid();
      else enterFocus(moduleState.hoverIndex >= 0 ? moduleState.hoverIndex : moduleState.index);
    },
    getState() {
      return {
        ...moduleState.scene?.getState(),
        mode: moduleState.mode,
        ready: moduleState.ready,
        selectedKey: moduleState.selectedKey,
        selectedIndex: moduleState.index,
        collectionCount: moduleState.entries.length,
        spineCount: moduleState.entries.length,
        archivePos: moduleState.archive?.getPos?.() || 0,
        archiveFpsReady: Boolean(moduleState.archive),
        inspectorOpen: Boolean($('#c3-inspector')?.classList.contains('open')),
        manifest: moduleState.manifest,
        legacyShelfPresent: Boolean(document.querySelector('#vn-shelf, #collection-badge, #vn-cdcase'))
      };
    },
    selectAlbum(index) { return enterFocus(index); },
    enterFocus,
    exitFocus,
    handoffAway() {
      hardExitToArchive();
      try {
        moduleState.scene?.stowAll();
        moduleState.scene?.resetCamera();
      } catch {}
      $('#view-collection')?.classList.remove('focus-active');
      document.body.classList.remove('c3-focus-open');
    },
    /* Freeze the focused scene as a still frame (disc mid-air included) so app.js can dissolve it into the flow view. */
    handoffFreeze() {
      moduleState.active = false;
      try { moduleState.scene?.setActive(false); } catch {}
      document.body.classList.remove('c3-focus-open');
    },
    scene: moduleState.scene
  };
  render();
  loadPersisted();
}

initialize();
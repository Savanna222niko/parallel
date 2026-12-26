/* CD Spine Shelf — a release-bound physical shelf rendered with the adapted
   stvlynn/spines renderer. It replaces the old procedural 3D archive row while
   keeping the same public contract (setEntries/select/step/setActive/…). */

import { LENGTH, esc, hash, renderSingleUpright } from './spine-core.js';
import { referenceSpecFor } from '../collection3d/reference-specs.js';

const STATES = ['original', 'reconstructed', 'generated'];
const STATE_STORAGE_KEY = 'parallel.spines.state';
const GENERATED_THEMES = ['paper', 'clay', 'midnight', 'paper'];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = (v, p = 2) => Number(Number(v).toFixed(p));

const PACKAGING_LABELS = {
  'jewel-case': 'Jewel Case',
  'slim-case': 'Slim Case',
  'multi-disc-jewel': 'Multi-disc Jewel Case',
  digipak: 'Digipak',
  'paper-sleeve': 'Paper Sleeve',
  'slipcase-jewel': 'Slipcase + Jewel Case',
  'obi-jewel': 'Obi + Jewel Case'
};

const STATUS_LABELS = { verified: 'VERIFIED', estimated: 'ESTIMATED', unknown: 'UNKNOWN' };

function normalizeName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[（(][^)）]*[)）]/g, '')
    .replace(/[\s.·'’\-_]/g, '');
}

function toHex(color) {
  if (!color) return undefined;
  const text = String(color).trim();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const d = hex[1];
    return `#${d.length === 3 ? d.replace(/./g, '$&$&') : d}`;
  }
  const rgb = text.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (!rgb) return undefined;
  const parts = [rgb[1], rgb[2], rgb[3]].map(v => clamp(Math.round(Number(v)), 0, 255));
  return `#${parts.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

function anchorText(text, index) {
  return String(text || '').trim() || String(index + 1).padStart(3, '0');
}

function yearOf(entry) {
  const album = entry?.album || {};
  const years = (album.tracks || []).map(track => Number(track.year)).filter(y => y >= 1850 && y <= 2100);
  if (years.length) return Math.min(...years);
  const direct = Number(album.year);
  if (direct >= 1850 && direct <= 2100) return direct;
  const match = String(album.date || album.releaseDate || '').match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : 0;
}

function assetUrl(asset) {
  if (!asset) return '';
  if (/^(?:https?:|data:|gpmedia:)/i.test(asset)) return asset;
  const parts = String(asset).split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `gpmedia://spines/${parts}`;
}

function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

let catalogRequest = null;
function fetchCatalog() {
  if (catalogRequest) return catalogRequest;
  const api = window.api;
  const request = api && typeof api.spinesLoad === 'function'
    ? Promise.resolve(api.spinesLoad())
    : Promise.resolve({ releases: [] });
  catalogRequest = request.then(data => {
    if (data && Array.isArray(data.releases)) return data;
    if (data && data.catalog && Array.isArray(data.catalog.releases)) return data.catalog;
    return { releases: [] };
  }).catch(() => ({ releases: [] }));
  return catalogRequest;
}

function missingOriginalSvg(entry, packaging) {
  const W = 200;
  const H = Math.round(W * packaging.spine.heightMm / packaging.spine.widthMm);
  const chars = [...(entry.album?.name || '')];
  const titleSize = W * 0.3;
  const gap = titleSize * 1.15;
  const startY = H * 0.3;
  let marks = '';
  chars.slice(0, 12).forEach((ch, i) => {
    marks += `<text x="${W / 2}" y="${round(startY + i * gap)}" text-anchor="middle" font-family="'Songti SC','STSong','SimSun',serif" font-size="${round(titleSize)}" fill="#69645c" fill-opacity=".72">${esc(ch)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="无原版侧脊扫描">
  <defs>
    <filter id="g"><feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .9 0 0 0 0 .86 0 0 0 0 .76 .45 .45 .45 0 -.62"/><feComposite in2="SourceAlpha" operator="in"/></filter>
    <linearGradient id="s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".32"/><stop offset=".45" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#000" stop-opacity=".4"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="#1b1a18"/>
  <rect width="${W}" height="${H}" filter="url(#g)" opacity=".5"/>
  <rect width="${W}" height="${H}" fill="url(#s)"/>
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="none" stroke="#fff" stroke-opacity=".08"/>
  ${marks}
  <g transform="translate(${round(W / 2 + W * 0.1)} ${round(H * 0.68)}) rotate(90)">
    <text x="0" y="0" text-anchor="start" font-family="'Cascadia Mono',Consolas,ui-monospace,monospace" font-size="${round(W * 0.078)}" letter-spacing="${round(W * 0.012)}" fill="#8a8379" fill-opacity=".78">ORIGINAL · NOT HELD</text>
  </g>
</svg>`;
}

export class SpineShelf {
  constructor({ container, onHover, onSelect, onOpen }) {
    this.container = container;
    this.onHover = onHover || (() => {});
    this.onSelect = onSelect || (() => {});
    this.onOpen = onOpen || (() => {});
    this.scrollEl = container?.querySelector('#c3-spine-shelf .cds-scroll') || null;
    this.track = container?.querySelector('#c3-spine-shelf .cds-track') || null;
    if (!this.scrollEl || !this.track) throw new Error('侧脊展馆容器缺失');

    this.entries = [];
    this.getTheme = () => null;
    this.catalog = { releases: [] };
    this.records = new Map();
    this.recordsByKey = new Map();
    this.info = [];
    this.cards = [];
    this.colors = new Map();
    this.selected = 0;
    this.hover = -1;
    this.active = true;
    this.extracting = null;
    this.suppressClickUntil = 0;
    this.pointerDown = false;
    this.dragMoved = false;
    this.startX = 0;
    this.startScroll = 0;
    this.lastX = 0;
    this.lastMoveT = 0;
    this.pointerVelocity = 0;
    this.inertiaRaf = 0;
    this.stateButtons = Array.from(container.querySelectorAll('#c3-spine-states button'));
    const saved = (() => { try { return localStorage.getItem(STATE_STORAGE_KEY); } catch { return ''; } })();
    this.stateMode = STATES.includes(saved) ? saved : 'reconstructed';
    this._bind();
    this._syncStateButtons();
    fetchCatalog().then(catalog => {
      this.catalog = catalog || { releases: [] };
      this._indexCatalog();
      if (this.entries.length) this._rebuild({ keepScroll: true });
    });
  }

  _indexCatalog() {
    this.records.clear();
    this.recordsByKey.clear();
    for (const record of this.catalog?.releases || []) {
      this.records.set(record.id, record);
      const keys = [
        record.albumKey,
        record.albumTitle,
        record.release?.title
      ].map(normalizeName).filter(Boolean);
      for (const key of keys) this.recordsByKey.set(key, record);
    }
  }

  _recordFor(entry) {
    const album = entry?.album || {};
    const candidates = [entry?.key, album.name, album.album, album.title].map(normalizeName).filter(Boolean);
    for (const key of candidates) {
      const record = this.recordsByKey.get(key);
      if (record) return record;
    }
    return null;
  }

  _packagingFor(entry, record) {
    if (record?.packaging?.spine) {
      return {
        ...record.packaging,
        boundToRelease: true
      };
    }
    const spec = referenceSpecFor(entry?.album || {});
    if (spec?.dimensions) {
      const type = spec.packaging || 'jewel-case';
      const dims = spec.dimensions;
      if (type === 'slipcase-jewel' && dims.slipcase?.value) {
        const v = dims.slipcase.value;
        return {
          type,
          label: PACKAGING_LABELS[type] || 'Slipcase + Jewel Case',
          material: 'printed paper slipcase over jewel case',
          shell: false,
          boundToRelease: false,
          spine: {
            widthMm: round((Number(v.depthCm) || 1.3) * 10, 1),
            heightMm: round((Number(v.heightCm) || 14.62) * 10, 1),
            status: dims.slipcase.status || 'estimated',
            basis: dims.slipcase.note || '参考图估算，非实测'
          }
        };
      }
      if (dims.jewelCase?.value) {
        const v = dims.jewelCase.value;
        const jewelLike = type === 'jewel-case' || type === 'obi-jewel' || type === 'multi-disc-jewel';
        return {
          type,
          label: PACKAGING_LABELS[type] || PACKAGING_LABELS['jewel-case'],
          material: jewelLike ? 'clear polystyrene jewel case' : 'printed card sleeve',
          shell: jewelLike,
          boundToRelease: false,
          spine: {
            widthMm: round((Number(v.depthCm) || 1.04) * 10, 1),
            heightMm: round((Number(v.heightCm) || 14.2) * 10, 1),
            status: dims.jewelCase.status || 'estimated',
            basis: dims.jewelCase.note || '标准参考值，非单件实测'
          }
        };
      }
    }
    return {
      type: 'jewel-case',
      label: 'Jewel Case',
      material: 'clear polystyrene jewel case',
      shell: true,
      boundToRelease: false,
      spine: {
        widthMm: 10.4,
        heightMm: 142,
        status: 'estimated',
        basis: '默认标准宝石盒参考值；尚未绑定具体发行版'
      }
    };
  }

  _resolveVariant(record, packaging) {
    const mode = this.stateMode;
    if (!record) {
      return { requested: mode, state: 'generated', fallback: mode !== 'generated', variant: null, missing: false };
    }
    const direct = record.variants?.[mode];
    if (direct?.available) {
      return { requested: mode, state: mode, fallback: false, variant: direct, missing: false };
    }
    if (mode === 'original') {
      return {
        requested: mode,
        state: 'missing-original',
        fallback: false,
        variant: null,
        missing: true,
        missingReason: direct?.reason || '缺少该发行版原版侧脊扫描'
      };
    }
    const order = [record.preferred, 'reconstructed', 'generated', 'original'].filter(Boolean);
    for (const candidate of order) {
      const variant = record.variants?.[candidate];
      if (variant?.available) {
        return {
          requested: mode,
          state: candidate,
          fallback: candidate !== mode,
          variant,
          missing: false,
          missingReason: direct?.reason || ''
        };
      }
    }
    return {
      requested: mode,
      state: 'missing-original',
      fallback: false,
      variant: null,
      missing: true,
      missingReason: direct?.reason || '缺少可用侧脊素材'
    };
  }

  _runtimeGenerated(entry, index, packaging) {
    const colors = this.colors.get(index) || this.getTheme(index) || null;
    const title = entry.album?.name || '未知专辑';
    const year = yearOf(entry);
    const theme = GENERATED_THEMES[hash(entry.key || title) % GENERATED_THEMES.length];
    const thickness = round((LENGTH * packaging.spine.widthMm) / packaging.spine.heightMm);
    const sub = [entry.album?.artist || '', year || ''].filter(Boolean).join(' · ');
    return renderSingleUpright({
      title,
      sub,
      theme,
      paper: toHex(colors?.paper),
      ink: toHex(colors?.ink),
      accent: toHex(colors?.accent),
      thickness,
      shell: packaging.shell !== false
    }, `g${index}`);
  }

  _brief(entry, record, packaging, resolved) {
    const album = entry.album || {};
    const year = yearOf(entry);
    const title = album.name || '未知专辑';
    const artist = album.artist || '未知艺术家';
    const release = record?.release || null;
    const date = release?.date || (year ? String(year) : '');
    const country = release?.country || '';
    const format = release?.format || '';
    const stateLabel = resolved.state === 'missing-original'
      ? 'ORIGINAL MISSING'
      : resolved.state.toUpperCase();
    return {
      entry,
      record,
      packaging,
      resolved,
      album,
      title,
      artist,
      year,
      date,
      country,
      format,
      stateLabel
    };
  }

  _materialize(entry, index, record) {
    const packaging = this._packagingFor(entry, record);
    const resolved = this._resolveVariant(record, packaging);
    const brief = this._brief(entry, record, packaging, resolved);

    let src = '';
    let runtimeGenerated = false;
    if (resolved.state === 'missing-original') {
      src = svgDataUrl(missingOriginalSvg(entry, packaging));
    } else if (resolved.variant?.asset) {
      src = assetUrl(resolved.variant.asset);
    } else {
      src = svgDataUrl(this._runtimeGenerated(entry, index, packaging));
      runtimeGenerated = true;
    }
    return { packaging, resolved, brief, src, runtimeGenerated };
  }

  setEntries(entries, getTheme) {
    this.entries = Array.isArray(entries) ? entries : [];
    this.getTheme = typeof getTheme === 'function' ? getTheme : () => null;
    this.colors.clear();
    for (let i = 0; i < this.entries.length; i += 1) {
      const colors = this.getTheme(i);
      if (colors) this.colors.set(i, colors);
    }
    this.selected = clamp(this.selected, 0, Math.max(0, this.entries.length - 1));
    this._rebuild({ keepScroll: false });
  }

  _rebuild({ keepScroll = true } = {}) {
    const keepScrollLeft = keepScroll && this.scrollEl ? this.scrollEl.scrollLeft : 0;
    this._resetExtract();
    this.track.innerHTML = '';
    this.cards = [];
    this.info = [];
    this.hover = -1;

    const frag = document.createDocumentFragment();
    this.entries.forEach((entry, index) => {
      const record = this._recordFor(entry);
      const material = this._materialize(entry, index, record);
      const ratio = material.packaging.spine.widthMm / material.packaging.spine.heightMm;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'cds-card';
      card.dataset.index = String(index);
      card.style.setProperty('--spine-ratio', String(ratio));
      card.style.setProperty('--spine-height-scale', String(round(material.packaging.spine.heightMm / 142, 4)));
      card.setAttribute('aria-label', `${material.brief.title} · ${material.brief.artist} · ${material.brief.stateLabel}`);
      const face = document.createElement('span');
      face.className = 'cds-spine-face';
      const img = document.createElement('img');
      img.className = 'cds-art';
      img.alt = '';
      img.draggable = false;
      img.decoding = 'async';
      img.src = material.src;
      const sheen = document.createElement('span');
      sheen.className = 'cds-sheen';
      face.append(img, sheen);
      card.append(face);
      frag.appendChild(card);
      this.cards.push(card);
      this.info.push({ ...material.brief, runtimeGenerated: material.runtimeGenerated, img, card });
    });
    this.track.appendChild(frag);
    this._applySelectionClasses();
    if (keepScroll) {
      requestAnimationFrame(() => { if (this.scrollEl) this.scrollEl.scrollLeft = keepScrollLeft; });
    } else {
      requestAnimationFrame(() => { this._centerCard(this.selected, false); });
    }
  }

  _applySelectionClasses() {
    this.cards.forEach((card, index) => {
      card.classList.toggle('is-selected', index === this.selected);
      card.classList.toggle('is-hover', index === this.hover);
    });
  }

  _centerCard(index, smooth = true) {
    if (!this.scrollEl) return;
    const card = this.cards[index];
    if (!card) return;
    const target = card.offsetLeft + card.offsetWidth / 2 - this.scrollEl.clientWidth / 2;
    const max = Math.max(0, this.scrollEl.scrollWidth - this.scrollEl.clientWidth);
    const left = clamp(target, 0, max);
    if (smooth && typeof this.scrollEl.scrollTo === 'function') {
      this.scrollEl.scrollTo({ left, behavior: 'auto' });
    } else {
      this.scrollEl.scrollLeft = left;
    }
  }

  _pickFromPoint(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    const card = el?.closest?.('.cds-card');
    if (!card || !this.track.contains(card)) return -1;
    const idx = Number(card.dataset.index);
    return Number.isFinite(idx) ? idx : -1;
  }

  _setHover(index) {
    const next = this.extracting !== null ? -1 : index;
    if (next === this.hover) return;
    this.hover = next;
    this._applySelectionClasses();
    this.onHover(next);
  }

  _bind() {
    const scroll = this.scrollEl;

    this._onWheel = event => {
      if (!this.active || this.extracting !== null) return;
      this.stop();
      const x = Math.abs(event.deltaX);
      const y = Math.abs(event.deltaY);
      if (y > x) {
        event.preventDefault();
        const raw = event.deltaY * (event.deltaMode === 1 ? 32 : 1);
        scroll.scrollLeft += raw * 1.08;
      }
    };
    scroll.addEventListener('wheel', this._onWheel, { passive: false });

    this._onPointerDown = event => {
      if (!this.active || this.extracting !== null || event.button !== 0) return;
      if (event.target.closest('#c3-spine-states')) return;
      this.stop();
      this.pointerDown = true;
      this.dragMoved = false;
      this.startX = event.clientX;
      this.startScroll = scroll.scrollLeft;
      this.lastX = event.clientX;
      this.lastMoveT = performance.now();
      this.pointerVelocity = 0;
    };
    scroll.addEventListener('pointerdown', this._onPointerDown);

    this._onPointerMove = event => {
      if (this.pointerDown) {
        const dx = event.clientX - this.startX;
        if (!this.dragMoved && Math.abs(dx) > 4) {
          this.dragMoved = true;
          scroll.classList.add('dragging');
          this._setHover(-1);
          try { scroll.setPointerCapture(event.pointerId); } catch {}
        }
        if (this.dragMoved) {
          scroll.scrollLeft = this.startScroll - dx;
          const now = performance.now();
          const dt = Math.max(1, now - this.lastMoveT);
          this.pointerVelocity = clamp((event.clientX - this.lastX) / dt, -3, 3);
          this.lastX = event.clientX;
          this.lastMoveT = now;
        }
        return;
      }
      if (!this.active || this.extracting !== null || event.pointerType === 'touch') return;
      if (event.target.closest?.('#c3-spine-states')) {
        this._setHover(-1);
        scroll.style.cursor = '';
        return;
      }
      const idx = this._pickFromPoint(event.clientX, event.clientY);
      this._setHover(idx);
      scroll.style.cursor = idx >= 0 ? 'pointer' : '';
    };
    window.addEventListener('pointermove', this._onPointerMove);

    this._onPointerUp = event => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      try { scroll.releasePointerCapture(event.pointerId); } catch {}
      if (!this.dragMoved) return;
      this.dragMoved = false;
      scroll.classList.remove('dragging');
      this.suppressClickUntil = performance.now() + 90;
      if (performance.now() - this.lastMoveT > 80) this.pointerVelocity = 0;
      this._startInertia(-this.pointerVelocity * 16);
    };
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);

    this._onClick = event => {
      if (this.extracting !== null) return;
      if (performance.now() < this.suppressClickUntil) return;
      const card = event.target.closest?.('.cds-card');
      if (!card || !this.track.contains(card)) return;
      const idx = Number(card.dataset.index);
      if (Number.isFinite(idx)) this.openCase(idx);
    };
    this.track.addEventListener('click', this._onClick);

    this._onLeave = () => {
      if (!this.pointerDown && this.extracting === null) {
        this._setHover(-1);
        scroll.style.cursor = '';
      }
    };
    scroll.addEventListener('pointerleave', this._onLeave);

    this.stateButtons.forEach(button => {
      button.addEventListener('click', () => this.setState(button.dataset.state));
    });
  }

  _startInertia(initialVelocity) {
    if (this.inertiaRaf) cancelAnimationFrame(this.inertiaRaf);
    let velocity = initialVelocity;
    if (!Number.isFinite(velocity) || Math.abs(velocity) < 0.4) return;
    const tick = () => {
      this.inertiaRaf = 0;
      if (!this.active || this.extracting !== null) return;
      this.scrollEl.scrollLeft += velocity;
      velocity *= 0.93;
      if (Math.abs(velocity) > 0.25) this.inertiaRaf = requestAnimationFrame(tick);
    };
    this.inertiaRaf = requestAnimationFrame(tick);
  }

  stop() {
    if (this.inertiaRaf) {
      cancelAnimationFrame(this.inertiaRaf);
      this.inertiaRaf = 0;
    }
  }

  _syncStateButtons() {
    this.stateButtons.forEach(button => {
      const active = button.dataset.state === this.stateMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  setState(next) {
    if (!STATES.includes(next) || next === this.stateMode) return;
    this.stateMode = next;
    try { localStorage.setItem(STATE_STORAGE_KEY, next); } catch {}
    this._syncStateButtons();
    this.onHover(-1);
    this._rebuild({ keepScroll: true });
  }

  setSelected(index, { immediate = false, notify = false } = {}) {
    const n = this.cards.length;
    if (!n) return;
    const idx = clamp(Math.round(index), 0, n - 1);
    this.selected = idx;
    this._applySelectionClasses();
    this._centerCard(idx, !immediate);
    if (notify) this.onSelect(idx);
  }

  select(index, { immediate = false } = {}) {
    if (this.extracting !== null) this._resetExtract();
    this.setSelected(index, { immediate });
  }

  step(direction) {
    const n = this.cards.length;
    if (!n || this.extracting !== null) return false;
    const next = clamp(this.selected + direction, 0, n - 1);
    this.setSelected(next, { immediate: false, notify: true });
    return true;
  }

  scrollBy(delta) {
    const n = this.cards.length;
    if (!n || this.extracting !== null) return;
    this.setSelected(this.selected + delta, { immediate: false });
  }

  getPos() { return this.selected; }

  projectCase(index) {
    const card = this.cards[index];
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top, width: rect.width, height: rect.height };
  }

  variantFor(index) {
    return this.info[index] || null;
  }

  releaseMeta(index) {
    const info = this.info[index];
    if (!info) return '';
    const parts = [];
    if (info.date) parts.push(info.date);
    if (info.country) parts.push(info.country);
    if (info.format) parts.push(info.format);
    const p = info.packaging;
    parts.push(p.label);
    parts.push(`${p.spine.widthMm} × ${p.spine.heightMm} mm ${STATUS_LABELS[p.spine.status] || 'UNKNOWN'}`);
    return parts.join('  ·  ');
  }

  hoverMeta(index) {
    const info = this.info[index];
    if (!info) return '';
    const parts = [];
    if (info.date) parts.push(info.date);
    if (info.country) parts.push(info.country);
    if (info.format) parts.push(info.format);
    parts.push(info.packaging.label);
    parts.push(`${info.packaging.spine.widthMm} × ${info.packaging.spine.heightMm} mm ${STATUS_LABELS[info.packaging.spine.status] || 'UNKNOWN'}`);
    parts.push(info.stateLabel);
    if (info.resolved.missing && info.resolved.missingReason) {
      parts.push('无原版扫描');
    }
    return parts.join('  ·  ');
  }

  updateTheme(index, colors) {
    if (!colors) return;
    this.colors.set(index, colors);
    const info = this.info[index];
    if (!info || !info.runtimeGenerated || !info.card?.isConnected) return;
    const entry = this.entries[index];
    if (!entry) return;
    if (info.resolved.state === 'missing-original') return;
    if (info.resolved.variant?.asset) return;
    info.img.src = svgDataUrl(this._runtimeGenerated(entry, index, info.packaging));
  }

  openCase(index) {
    if (this.extracting !== null || this.extracting === 0) return;
    const n = this.cards.length;
    if (!n) return;
    const idx = clamp(index, 0, n - 1);
    const card = this.cards[idx];
    const info = this.info[idx];
    if (!card || !info) return;
    this.stop();
    this.selected = idx;
    this._setHover(-1);
    card.classList.add('is-extracting');
    this.extracting = idx;

    const rect = card.getBoundingClientRect();
    const cRect = this.container.getBoundingClientRect();
    const coverW = rect.height * 0.88;
    const overlay = document.createElement('div');
    overlay.className = 'cds-extract';
    overlay.style.left = `${rect.left - cRect.left}px`;
    overlay.style.top = `${rect.top - cRect.top}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    const front = document.createElement('div');
    front.className = 'cds-extract-front';
    front.style.width = `${coverW}px`;
    const cover = document.createElement('img');
    cover.alt = '';
    cover.draggable = false;
    cover.src = info.album?.cover || '';
    if (!cover.src) cover.style.display = 'none';
    front.append(cover);
    const spine = document.createElement('div');
    spine.className = 'cds-extract-spine';
    const spineImg = document.createElement('img');
    spineImg.alt = '';
    spineImg.draggable = false;
    spineImg.src = info.img.src;
    const sheen = document.createElement('span');
    sheen.className = 'cds-sheen';
    spine.append(spineImg, sheen);
    overlay.append(front, spine);
    this.container.appendChild(overlay);
    this.container.classList.add('cds-extracting');

    const targetLeft = cRect.width / 2 - coverW / 2;
    const targetTop = cRect.height / 2 - rect.height / 2 - rect.height * 0.015;
    const dx = targetLeft - (rect.left - cRect.left);
    const dy = targetTop - (rect.top - cRect.top);
    // Force layout so the transition starts from the shelf position.
    overlay.getBoundingClientRect();
    overlay.style.transform = `translate(${round(dx)}px, ${round(dy)}px) scale(1.025)`;
    window.setTimeout(() => {
      if (this.extracting !== idx) return;
      overlay.classList.add('is-turned');
    }, 170);
    window.setTimeout(() => {
      if (this.extracting !== idx) return;
      this.onOpen(idx);
    }, 720);
  }

  _resetExtract() {
    if (this.container) {
      this.container.classList.remove('cds-extracting');
      this.container.querySelectorAll('.cds-extract').forEach(node => node.remove());
    }
    this.cards.forEach(card => card.classList.remove('is-extracting'));
    this.extracting = null;
  }

  resize() {}

  setActive(active) {
    const next = Boolean(active);
    if (next === this.active) return;
    this.active = next;
    if (!next) this.stop();
    else if (this.extracting !== null) this._resetExtract();
  }

  dispose() {
    this.stop();
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this.scrollEl?.removeEventListener('wheel', this._onWheel);
    this.scrollEl?.removeEventListener('pointerdown', this._onPointerDown);
    this.scrollEl?.removeEventListener('pointerleave', this._onLeave);
    this.track?.removeEventListener('click', this._onClick);
    this._resetExtract();
  }
}
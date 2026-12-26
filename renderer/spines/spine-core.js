/* CD spine SVG core — adapted for parallel from stvlynn/spines `packages/spine`
   (https://github.com/stvlynn/spines, the successor of cd-spine-art-skill).
   The upstream renderer is dependency-free and lays a spine down on a
   1200-unit canvas; here it is ported to plain browser ES module JS, glyph
   outlines are replaced with system-font SVG text (CJK included), and real
   millimetre thickness can be supplied instead of only slim/regular/wide.
   Themes, shell construction, print layout and the stack/row renderer are kept. */

export const LENGTH = 1200;
/** Upstream built-in thickness presets, kept for compatibility / fallback. */
export const widths = { slim: 84, regular: 100, wide: 120 };

export function hex(input) {
  const m = String(input || '').trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return undefined;
  const digits = m[1].toLowerCase();
  return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`;
}

function channels(color) {
  const value = Number.parseInt(color.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}
export function luminance(color) {
  const [r, g, b] = channels(color).map(c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function inkFor(paper) {
  return luminance(paper) > 0.3 ? '#17171a' : '#f3ede2';
}
export function mix(a, b, t) {
  const ca = channels(a);
  const cb = channels(b);
  const out = ca.map((c, i) => Math.round(c + (cb[i] - c) * t));
  return `#${out.map(c => c.toString(16).padStart(2, '0')).join('')}`;
}

export function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}
export function n(value) {
  return String(Math.round(value * 100) / 100);
}
export function hash(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
export function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const systemStack = {
  sans: 'system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif',
  heavy: 'system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif',
  serif: 'Georgia,"Songti SC","STSong","Noto Serif CJK SC",serif',
  mono: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
  poster: 'Impact,Haettenschweiler,"Arial Narrow Bold",sans-serif',
  round: 'ui-rounded,system-ui,-apple-system,"Segoe UI",sans-serif',
  cjkSerif: '"KaiTi","STKaiti","Kaiti SC","Songti SC","STSong",serif'
};

function isWide(code) {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    code >= 0x1f000
  );
}

function textWidth(text, size, tracking = 0) {
  let units = 0;
  const chars = [...text];
  for (let i = 0; i < chars.length; i += 1) {
    const code = chars[i].codePointAt(0);
    if (isWide(code)) units += 1;
    else if (/\s/.test(chars[i])) units += 0.3;
    else if (/[ilI.,:;'`!|]/.test(chars[i])) units += 0.28;
    else if (/[A-Z0-9]/.test(chars[i])) units += 0.62;
    else units += 0.52;
  }
  return units * size + Math.max(0, chars.length - 1) * tracking * size;
}

/** A line of type laid out against the canvas; draws with system SVG text. */
export function setText(text, { face: id = 'sans', cap, tracking = 0, upper = false }) {
  const str = upper ? String(text).toUpperCase() : String(text);
  const size = (cap / 0.7) * 1000 / 1000 * 1; // cap height ~0.70em
  return {
    cap,
    width: textWidth(str, size, tracking),
    draw(x, baseline, fill, skew = 0, explicitFamily) {
      const family = explicitFamily || systemStack[id] || systemStack.sans;
      return `<text x="${n(x)}" y="${n(baseline)}" fill="${fill}" font-family="${esc(family)}" ` +
        `font-size="${n(size)}" font-weight="${id === 'poster' || id === 'heavy' ? 700 : 500}" ` +
        `${tracking ? `letter-spacing="${n(tracking * size)}"` : ''}` +
        `${skew ? ` transform="skewX(${skew})" transform-origin="${n(x)} ${n(baseline)}"` : ''}` +
        ` xml:space="preserve">${esc(str)}</text>`;
    }
  };
}

export function fitText(text, type, room, minScale = 0.55) {
  let line = setText(text, type);
  if (line.width <= room) return line;
  const scale = Math.max(minScale, room / line.width);
  const smaller = { ...type, cap: type.cap * scale };
  line = setText(text, smaller);
  const chars = [...String(text)];
  while (line.width > room && chars.length > 1) {
    chars.pop();
    line = setText(`${chars.join('').trimEnd()}…`, smaller);
  }
  return line;
}

/* -------------------------------------------------------------------------
   Themes (same eight palettes and artwork generators as upstream spines)
   ------------------------------------------------------------------------- */
export const themes = {
  paper: {
    label: 'Paper', paper: '#ece6d7', ink: '#17171a', accent: '#9fd3bf',
    title: { face: 'sans', cap: 0.3 }, grain: 0.5,
    art: ({ x, y, w, h, accent }) => `<circle cx="${n(x + w + h * 0.3)}" cy="${n(y + h / 2)}" r="${n(h * 1.4)}" fill="${accent}"/>`
  },
  clay: {
    label: 'Clay', paper: '#b4502e', ink: '#f3e3c7', accent: '#e8b08c',
    title: { face: 'serif', cap: 0.46, tracking: -0.01 }, grain: 0.8,
    art: ({ x, y, w, h, accent, rand }) => {
      const scuff = edge => {
        let d = `M${n(x)} ${n(edge)}`;
        for (let px = x; px <= x + w; px += 14 + rand() * 30) d += `L${n(px)} ${n(edge + (rand() - 0.5) * 5)}`;
        return `<path d="${d}" stroke="${accent}" stroke-width="${n(1.5 + rand() * 2)}" opacity=".45" fill="none"/>`;
      };
      let creases = '';
      for (let i = 0; i < 4; i += 1) {
        const cx = x + rand() * w;
        const lean = (rand() - 0.5) * 60;
        creases += `<path d="M${n(cx)} ${n(y)}l${n(lean)} ${n(h)}" stroke="${accent}" stroke-width=".8" opacity="${n(0.15 + rand() * 0.2)}"/>`;
      }
      return scuff(y + 2) + scuff(y + h - 2) + creases;
    }
  },
  steel: {
    label: 'Steel', paper: '#b9bbbe', ink: '#1b1b1e', accent: '#2a2a2e',
    title: { face: 'mono', cap: 0.3, tracking: 0.22 }, grain: 0.25,
    art: ({ x, y, w, h, free, paper, accent, rand, id }) => {
      let out = `<linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0" stop-color="${mix(paper, '#ffffff', 0.5)}"/>` +
        `<stop offset=".45" stop-color="${paper}"/><stop offset="1" stop-color="${mix(paper, '#000000', 0.3)}"/></linearGradient>` +
        `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="url(#${id}m)"/>`;
      for (let i = 0; i < 26; i += 1) {
        const sy = y + rand() * h;
        const sx = x + rand() * w * 0.8;
        out += `<path d="M${n(sx)} ${n(sy)}h${n(60 + rand() * 260)}" stroke="${rand() > 0.5 ? '#fff' : '#000'}" stroke-width=".6" opacity="${n(0.08 + rand() * 0.14)}"/>`;
      }
      const span = free.x1 - free.x0;
      if (span > 160) {
        const course = h / 3;
        for (let i = 0; i < 3; i += 1) {
          const bx = free.x0 + span * (0.3 + i * 0.14);
          out += `<rect x="${n(bx)}" y="${n(y + course * i)}" width="${n(x + w - bx)}" height="${n(course)}" fill="${accent}" opacity="${n(0.16 + i * 0.16)}"/>`;
        }
      }
      return out;
    }
  },
  noir: {
    label: 'Noir', paper: '#0e0e10', ink: '#efece3', accent: '#e5322b',
    title: { face: 'poster', cap: 0.6, upper: true, skew: -10, tracking: 0.01 }, grain: 0.3,
    art: ({ x, y, w, h, free, ink, accent, rand }) => {
      let out = '';
      for (let i = 0; i < 18; i += 1) {
        const sx = x + rand() * w;
        const sy = y + rand() * h;
        out += `<path d="M${n(sx)} ${n(sy)}l${n((rand() - 0.5) * 50)} ${n((rand() - 0.5) * 12)}" stroke="${ink}" stroke-width=".7" opacity="${n(0.08 + rand() * 0.2)}"/>`;
      }
      if (free.x1 - free.x0 > 110) {
        const sx = free.x1 - 30;
        out += `<path d="M${n(sx)} ${n(y + h * 0.18)}L${n(sx - 78)} ${n(y + h * 0.82)}l-6 -1z" fill="${accent}"/>`;
      }
      return out;
    }
  },
  grid: {
    label: 'Grid', paper: '#f4efe0', ink: '#202024', accent: '#1f5fd0',
    title: { face: 'mono', cap: 0.3, tracking: 0.02 }, grain: 0.35,
    art: ({ x, y, w, h, free, accent, id }) => {
      const cell = h / 8;
      let out = `<pattern id="${id}g" x="${n(x)}" y="${n(y)}" width="${n(cell)}" height="${n(cell)}" patternUnits="userSpaceOnUse">` +
        `<path d="M${n(cell)} 0H0V${n(cell)}" fill="none" stroke="${accent}" stroke-width=".7" opacity=".35"/></pattern>` +
        `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="url(#${id}g)"/>`;
      const span = free.x1 - free.x0;
      if (span > 160) {
        const x0 = free.x0 + 30;
        const period = Math.min(240, (span - 60) / 2);
        const waves = Math.max(1, Math.floor((span - 60) / period));
        const ribbon = flip => {
          let d = `M${n(x0)} ${n(y + h / 2 - flip * h * 0.42)}`;
          for (let i = 0; i < waves; i += 1) {
            const dir = (i % 2 ? -1 : 1) * flip;
            d += `c${n(period * 0.45)} 0 ${n(period * 0.55)} ${n(dir * h * 0.84)} ${n(period)} ${n(dir * h * 0.84)}`;
          }
          return d;
        };
        out += `<path d="${ribbon(1)}" fill="none" stroke="${mix(accent, '#0a1a3a', 0.55)}" stroke-width="${n(h * 0.17)}"/>` +
          `<path d="${ribbon(-1)}" fill="none" stroke="${accent}" stroke-width="${n(h * 0.17)}"/>`;
      }
      return out;
    },
    plate: ({ paper, ink }, box) => `<rect x="${n(box.x - 16)}" y="${n(box.y - 12)}" width="${n(box.w + 32)}" height="${n(box.h + 24)}" rx="5" fill="${mix(paper, '#ffffff', 0.35)}" stroke="${ink}" stroke-opacity=".18"/>`
  },
  signal: {
    label: 'Signal', paper: '#f6c417', ink: '#111112', accent: '#111112',
    title: { face: 'heavy', cap: 0.4, tracking: -0.02 }, grain: 0.45,
    art: ({ y, h, free, accent, rand }) => {
      const span = free.x1 - free.x0 - 60;
      if (span < 100) return '';
      let d = '';
      const step = 5;
      const count = Math.floor(span / step);
      const bursts = [0.18 + rand() * 0.1, 0.5 + (rand() - 0.5) * 0.1, 0.8 + (rand() - 0.5) * 0.1];
      for (let i = 0; i < count; i += 1) {
        const t = i / count;
        const envelope = bursts.reduce((m, b) => Math.max(m, Math.exp(-(((t - b) / 0.07) ** 2))), 0);
        const amp = h * (0.02 + envelope * (0.2 + rand() * 0.26));
        d += `M${n(free.x0 + 30 + i * step)} ${n(y + h / 2 - amp)}v${n(amp * 2)}`;
      }
      return `<path d="${d}" stroke="${accent}" stroke-width="2.4" fill="none"/>`;
    }
  },
  midnight: {
    label: 'Midnight', paper: '#0b1a36', ink: '#cfe0ff', accent: '#3d8bff',
    title: { face: 'sans', cap: 0.27, tracking: 0.3, upper: true }, grain: 0.3,
    art: ({ x, y, w, h, free, paper, accent, id }) => {
      const cx = free.x1 - free.x0 > 200 ? free.x0 + (free.x1 - free.x0) * 0.55 : x + w * 0.7;
      const cy = y + h * 0.5;
      let out = `<radialGradient id="${id}r" cx="${n(cx)}" cy="${n(cy)}" r="${n(w * 0.38)}" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0" stop-color="${mix(accent, '#ffffff', 0.25)}" stop-opacity=".9"/>` +
        `<stop offset=".25" stop-color="${accent}" stop-opacity=".45"/>` +
        `<stop offset="1" stop-color="${paper}" stop-opacity="0"/></radialGradient>` +
        `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="url(#${id}r)"/>`;
      for (let i = 1; i <= 9; i += 1) {
        out += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(i * h * 0.42)}" fill="none" stroke="${mix(accent, '#ffffff', 0.5)}" stroke-width="1" opacity="${n(0.34 - i * 0.03)}"/>`;
      }
      return out;
    }
  },
  candy: {
    label: 'Candy', paper: '#f7a6a6', ink: '#1f1f40', accent: '#fde48c',
    title: { face: 'round', cap: 0.44 }, grain: 0.55,
    art: ({ x, y, w, h, free, paper, accent, rand }) => {
      let out = '';
      const start = free.x0;
      const torn = (x0, width) => {
        const lean = h * 0.9;
        const edge = (ox, from, to) => {
          let d = '';
          const steps = 7;
          for (let i = 0; i <= steps; i += 1) {
            const t = i / steps;
            d += `L${n(ox + lean * (from + (to - from) * t) + (rand() - 0.5) * 7)} ${n(y + h * (from + (to - from) * t))}`;
          }
          return d;
        };
        return `M${n(x0)} ${n(y)}${edge(x0, 0, 1)}${edge(x0 + width, 1, 0)}z`;
      };
      for (let px = start - 90; px < x + w; ) {
        const gap = 90 + rand() * 150;
        const width = 80 + rand() * 160;
        px += gap;
        const d = torn(px, width);
        out += `<path d="${d}" fill="${mix(paper, '#ffffff', 0.7)}" transform="translate(-3 0)"/>` +
          `<path d="${d}" fill="${accent}"/>`;
        px += width;
      }
      return out;
    }
  }
};
export const themeIds = Object.keys(themes);
export function isTheme(value) { return value !== undefined && Object.prototype.hasOwnProperty.call(themes, value); }
export function themeFor(title) {
  return themeIds[hash(String(title || '').toLowerCase()) % themeIds.length];
}

export function isPrint(item) { return Boolean(item && typeof item === 'object' && 'href' in item); }

const LAYOUT_TAB = 46;
const LAYOUT_RAIL = 7;
const LAYOUT_PAD = 30;
const LAYOUT_SUB = 0.19;

function shell(t) {
  const tab = flip => {
    const g = flip ? ` transform="translate(${LENGTH} 0) scale(-1 1)"` : '';
    const ridges = [9, 13, 17].map(rx => `M${rx} ${n(t * 0.24)}V${n(t * 0.76)}`).join('');
    return `<g${g}>` +
      `<path d="M5 0H${LAYOUT_TAB}V${t}H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5z" fill="url(#tab)"/>` +
      `<rect x="23" y="${n(t * 0.16)}" width="16" height="${n(t * 0.68)}" rx="2.5" fill="#000" fill-opacity=".35" stroke="#fff" stroke-opacity=".3" stroke-width=".8"/>` +
      `<path d="${ridges}" stroke="#fff" stroke-opacity=".22" stroke-width="1.2"/>` +
      `<path d="M${LAYOUT_TAB - 0.5} 1V${t - 1}" stroke="#fff" stroke-opacity=".42"/>` +
      `</g>`;
  };
  return `<rect x="${LAYOUT_TAB}" y="${LAYOUT_RAIL}" width="${LENGTH - LAYOUT_TAB * 2}" height="${t - LAYOUT_RAIL * 2}" fill="url(#sheen)"/>` +
    `<rect x="${LAYOUT_TAB}" width="${LENGTH - LAYOUT_TAB * 2}" height="${LAYOUT_RAIL}" fill="url(#rail)"/>` +
    `<rect x="${LAYOUT_TAB}" y="${t - LAYOUT_RAIL}" width="${LENGTH - LAYOUT_TAB * 2}" height="${LAYOUT_RAIL}" fill="url(#rail)"/>` +
    `<path d="M${LAYOUT_TAB} ${LAYOUT_RAIL - 0.5}H${LENGTH - LAYOUT_TAB}M${LAYOUT_TAB} ${t - LAYOUT_RAIL + 0.5}H${LENGTH - LAYOUT_TAB}" stroke="#fff" stroke-opacity=".38"/>` +
    tab(false) + tab(true) +
    `<rect x=".5" y=".5" width="${LENGTH - 1}" height="${t - 1}" rx="4.5" fill="none" stroke="#fff" stroke-opacity=".28"/>`;
}

export const defs =
  `<linearGradient id="rail" x1="0" y1="0" x2="0" y2="1">` +
  `<stop offset="0" stop-color="#6b6b73"/><stop offset=".35" stop-color="#2a2a2f"/><stop offset="1" stop-color="#17171a"/>` +
  `</linearGradient>` +
  `<linearGradient id="tab" x1="0" y1="0" x2="0" y2="1">` +
  `<stop offset="0" stop-color="#5a5a62"/><stop offset=".12" stop-color="#2b2b30"/><stop offset=".5" stop-color="#1b1b1f"/><stop offset=".9" stop-color="#2b2b30"/><stop offset="1" stop-color="#4a4a52"/>` +
  `</linearGradient>` +
  `<linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">` +
  `<stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".14" stop-color="#fff" stop-opacity=".06"/>` +
  `<stop offset=".7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".28"/>` +
  `</linearGradient>` +
  `<filter id="grain" x="0" y="0" width="100%" height="100%">` +
  `<feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="7"/>` +
  `<feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .5 .5 .5 0 -.62"/>` +
  `<feComposite in2="SourceAlpha" operator="in"/>` +
  `</filter>`;

/** Draws one item lying down, left to right, in a LENGTH x thickness box at the origin. */
export function draw(item, id) {
  if (isPrint(item)) {
    const thickness = (item.width / item.height) * LENGTH;
    const svg = `<image href="${esc(item.href)}" width="${n(thickness)}" height="${LENGTH}" preserveAspectRatio="none" transform="matrix(0 -1 1 0 0 ${n(thickness)})"/>`;
    return { thickness, title: item.title, svg };
  }
  const theme = themes[isTheme(item.theme) ? item.theme : themeFor(item.title || '')];
  const numeric = Number(item.thickness);
  const thickness = Number.isFinite(numeric) && numeric > 0
    ? numeric
    : (widths[item.width ?? 'regular'] ?? widths.regular);
  const paper = hex(item.paper) ?? theme.paper;
  const ink = hex(item.ink) ?? (item.paper && hex(item.paper) ? inkFor(paper) : theme.ink);
  const accent = hex(item.accent) ?? theme.accent;
  const useShell = item.shell !== false;
  const tab = useShell ? LAYOUT_TAB : 0;
  const rail = useShell ? LAYOUT_RAIL : 0;
  const pad = useShell ? LAYOUT_PAD : Math.max(18, thickness * 0.11);
  const x = tab;
  const y = rail;
  const w = LENGTH - tab * 2;
  const h = thickness - rail * 2;
  const mid = y + h / 2;
  const subText = item.sub?.trim().toUpperCase();
  const sub = subText
    ? fitText(subText, { face: 'mono', cap: LAYOUT_SUB * h, tracking: 0.12 }, w * 0.36)
    : undefined;
  const subX = x + w - pad - (sub?.width ?? 0);
  let pen = x + pad;
  const { face, tracking, upper, skew } = theme.title || {};
  const cap = h * (theme.title?.cap ?? 0.32);
  const room = (sub ? subX - pad : x + w - pad) - pen;
  const titleText = upper ? String(item.title || '').toUpperCase() : String(item.title || '');
  const titleFamily = /[\u2e80-\u9fff\uf900-\ufaff]/.test(titleText) ? systemStack.cjkSerif : undefined;
  const type = { face, cap, ...(tracking ? { tracking } : {}), ...(upper ? { upper: true } : {}) };
  const title = fitText(titleText, type, room);
  const titleCap = title.cap;
  const baseline = mid + titleCap / 2;
  const titleX = theme.plate ? pen + 16 : pen;
  const titleEnd = titleX + title.width + (theme.plate ? 16 : 0);
  const sheet = {
    x, y, w, h,
    free: { x0: titleEnd + pad, x1: sub ? subX - pad : x + w },
    paper, ink, accent,
    rand: random(hash(item.title || '')),
    id
  };
  const clip = `<clipPath id="${id}c"><rect x="${x}" y="${y}" width="${w}" height="${n(h)}" rx="${useShell ? 1.5 : 2}"/></clipPath>`;
  const body = useShell
    ? `<rect width="${LENGTH}" height="${thickness}" rx="5" fill="#0c0c0e"/>`
    : `<rect width="${LENGTH}" height="${thickness}" fill="${paper}"/>`;
  const svg =
    clip +
    body +
    `<g clip-path="url(#${id}c)">` +
    `<rect x="${x}" y="${y}" width="${w}" height="${n(h)}" fill="${paper}"/>` +
    (theme.art?.(sheet) ?? '') +
    (theme.plate?.(sheet, { x: titleX, y: baseline - titleCap, w: title.width, h: titleCap }) ?? '') +
    title.draw(titleX, baseline, ink, skew, titleFamily) +
    (sub ? `<g opacity=".78">${sub.draw(subX, mid + (LAYOUT_SUB * h) / 2, ink)}</g>` : '') +
    `<rect x="${x}" y="${y}" width="${w}" height="${n(h)}" filter="url(#grain)" opacity="${theme.grain}"/>` +
    `</g>` +
    (useShell
      ? shell(thickness)
      : `<rect x=".8" y=".8" width="${LENGTH - 1.6}" height="${thickness - 1.6}" rx="2" fill="none" stroke="#fff" stroke-opacity=".10"/>`);
  return { thickness, title: item.title, svg };
}

function clamp(value, min, max) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}
export const limits = { minLength: 120, maxLength: 2400, maxGap: 24 };

/** Upstream renderer: self-contained SVG, stack (badge) or row (shelf). */
export function render(items, options = {}) {
  const layout = options.layout ?? 'stack';
  const length = clamp(options.length ?? 420, limits.minLength, limits.maxLength);
  const scale = length / LENGTH;
  const gap = clamp(options.gap ?? 0, 0, limits.maxGap) / scale;
  let offset = 0;
  let body = '';
  const titles = [];
  items.forEach((item, i) => {
    const drawn = draw(item, `s${i}`);
    const place = layout === 'row'
      ? `translate(${n(offset + drawn.thickness)} 0) rotate(90)`
      : `translate(0 ${n(offset)})`;
    body += `<g transform="${place}"><title>${esc(drawn.title)}</title>${drawn.svg}</g>`;
    titles.push(drawn.title);
    offset += drawn.thickness + gap;
  });
  const across = Math.max(0, offset - gap);
  const [w, h] = layout === 'row' ? [across, LENGTH] : [LENGTH, across];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w * scale)}" height="${n(h * scale)}" ` +
    `viewBox="0 0 ${n(w)} ${n(h)}" role="img" aria-label="${esc(titles.join(', '))}">` +
    `<defs>${defs}</defs>${body}</svg>`;
}

/** One upright spine SVG with a real aspect ratio (width = thickness, height = 1200). */
export function renderSingleUpright(item, id = 'sp') {
  const drawn = draw(item, id);
  const t = drawn.thickness;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(t)}" height="${LENGTH}" viewBox="0 0 ${n(t)} ${LENGTH}" ` +
    `role="img" aria-label="${esc(drawn.title)}">` +
    `<defs>${defs}</defs>` +
    `<g transform="translate(${n(t)} 0) rotate(90)"><title>${esc(drawn.title)}</title>${drawn.svg}</g></svg>`;
}
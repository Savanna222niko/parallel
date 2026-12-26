import * as THREE from 'three';
import { referenceSpecFor } from './reference-specs.js';

function localRefUrl(rel) {
  return new URL(`./${rel}`, import.meta.url).href;
}

export function canvas2d(width = 1024, height = 1024, fill = '#f2efe8') {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, width, height);
  return canvas;
}

async function bitmapFromUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`image ${response.status}`);
  const blob = await response.blob();
  return createImageBitmap(blob);
}

function drawContained(ctx, image, x, y, width, height, cover = false) {
  const iw = image.width || image.naturalWidth;
  const ih = image.height || image.naturalHeight;
  if (!iw || !ih) return;
  const scale = cover ? Math.max(width / iw, height / ih) : Math.min(width / iw, height / ih);
  const w = iw * scale;
  const h = ih * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
  ctx.restore();
}

export async function imageCanvas(url, width = 1024, height = 1024, cover = false, background = '#eeeae1') {
  if (!url) return null;
  const image = await bitmapFromUrl(url);
  const canvas = canvas2d(width, height, background);
  drawContained(canvas.getContext('2d'), image, 0, 0, width, height, cover);
  image.close?.();
  return canvas;
}

function font(ctx, size, weight = 400, mono = false) {
  ctx.font = `${weight} ${size}px ${mono ? 'Consolas, monospace' : '"Segoe UI", "Microsoft YaHei", sans-serif'}`;
}

function ellipsize(ctx, text, maxWidth) {
  const value = String(text || '');
  if (ctx.measureText(value).width <= maxWidth) return value;
  let result = value;
  while (result.length > 1 && ctx.measureText(`${result}…`).width > maxWidth) result = result.slice(0, -1);
  return `${result}…`;
}

function wrapLines(ctx, text, maxWidth, maxLines = 4) {
  const chars = [...String(text || '')];
  const lines = [];
  let line = '';
  for (const char of chars) {
    const next = line + char;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = char;
      if (lines.length === maxLines) break;
    } else line = next;
  }
  if (lines.length < maxLines && line) lines.push(line);
  return lines;
}

export async function frontCanvas(album, manifest, W = 1310, H = 1190) {
  const asset = manifest?.assets?.front;
  if (asset?.exists && asset.displayUrl) {
    try { return await imageCanvas(asset.displayUrl, W, H, true, '#ddd'); } catch {}
  }
  const spec = referenceSpecFor(album);
  if (spec?.assetOverrides?.front) {
    try { return await imageCanvas(localRefUrl(spec.assetOverrides.front), W, H, true, '#ddd'); } catch {}
  }
  const canvas = canvas2d(W, H, '#e6e1d7');
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, W, H);
  gradient.addColorStop(0, '#f2eee5');
  gradient.addColorStop(1, '#c9c1b2');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(30,28,24,.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(58, 58, W - 116, H - 116);
  ctx.fillStyle = '#24231f';
  font(ctx, 92, 620);
  wrapLines(ctx, album.name, 1000, 5).forEach((line, i) => ctx.fillText(line, 92, 470 + i * 112));
  font(ctx, 38, 400);
  wrapLines(ctx, album.artist, 1000, 2).forEach((line, i) => ctx.fillText(line, 94, 1080 + i * 48));
  return canvas;
}

export async function backCanvas(album, manifest) {
  const W = 1380;
  const H = 1205;
  const asset = manifest?.assets?.back;
  if (asset?.exists && asset.displayUrl) {
    try { return await imageCanvas(asset.displayUrl, W, H, true, '#e8e5de'); } catch {}
  }
  const spec = referenceSpecFor(album);
  if (spec?.assetOverrides?.back) {
    try { return await imageCanvas(localRefUrl(spec.assetOverrides.back), W, H, true, '#e8e5de'); } catch {}
  }
  const canvas = canvas2d(W, H, '#f0ede5');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#24231f';
  font(ctx, 52, 600);
  ctx.fillText(ellipsize(ctx, album.name, 1040), 70, 160);
  font(ctx, 29, 400);
  ctx.fillStyle = '#656159';
  ctx.fillText(ellipsize(ctx, album.artist, 1040), 70, 212);
  const tracks = album.tracks || [];
  const columns = tracks.length > 12 ? 2 : 1;
  const rows = Math.ceil(Math.max(1, tracks.length) / columns);
  const colGap = columns === 2 ? 550 : 0;
  const rowStep = Math.min(56, 880 / Math.max(rows, 1));
  tracks.slice(0, 32).forEach((track, index) => {
    const col = Math.floor(index / rows);
    const row = index % rows;
    const x = 70 + col * colGap;
    const y = 320 + row * rowStep;
    ctx.fillStyle = '#7c776d';
    font(ctx, 21, 400, true);
    ctx.fillText(String(index + 1).padStart(2, '0'), x, y);
    ctx.fillStyle = '#2b2925';
    font(ctx, 24, 400);
    ctx.fillText(ellipsize(ctx, track.title, 430), x + 54, y);
  });
  return canvas;
}

export async function mediumCanvas(manifest, album) {
  const asset = manifest?.assets?.medium;
  if (asset?.exists && asset.displayUrl) {
    try { return await imageCanvas(asset.displayUrl, 1200, 1200, true, '#b9b9b9'); } catch {}
  }
  const albumName = `${album?.name || album?.album || ''}`;
  /* 《太平盛世》实体碟：黑色盘面 + 一道斜向香槟金箔条 + 白色专辑标题（彩虹虹彩暂时关闭） */
  if (albumName.includes('太平盛世')) return taipingDiscCanvas();
  const spec = referenceSpecFor(album);
  if (spec?.assetOverrides?.medium) {
    try {
      const canvas = await imageCanvas(localRefUrl(spec.assetOverrides.medium), 1200, 1200, true, '#d8d4cd');
      /* 白色/黑底满印盘走不透明印刷分支；银镜盘保留透明聚碳酸酯层，
         让盘后的银色镜面材质透出金属反光（彩虹虹彩暂时关闭）。 */
      canvas.__opaquePrint = spec.discPrint !== 'clear';
      canvas.__source = spec.assetOverrides.medium;
      return canvas;
    } catch {}
  }
  return defaultDiscLabel();
}

function taipingDiscCanvas() {
  const canvas = canvas2d(1200, 1200, '#08080a');
  canvas.__opaquePrint = true;
  const ctx = canvas.getContext('2d');
  const cx = 600;
  const cy = 600;
  const R = 596;
  const disc = () => {
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
  };
  disc();
  ctx.fillStyle = '#08080a';
  ctx.fill();

  /* 黑色印刷盘面的微弱受光，不是纯平死黑 */
  const sheen = ctx.createRadialGradient(420, 350, 60, cx, cy, 620);
  sheen.addColorStop(0, 'rgba(255,255,255,.11)');
  sheen.addColorStop(0.32, 'rgba(255,255,255,.032)');
  sheen.addColorStop(0.66, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(255,255,255,.055)');
  ctx.save();
  disc();
  ctx.clip();
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 1200, 1200);
  for (let r = 154; r < R; r += 5) {
    ctx.strokeStyle = r % 30 === 0 ? 'rgba(255,255,255,.028)' : 'rgba(255,255,255,.012)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  /* 斜向镭射条：从坐下到右上穿过盘心，像真实压片上的一道金属箔。
     彩虹反光效果暂时全部关闭：这里只保留香槟金箔的金属渐变与细高光，叠不出彩色虹彩。 */
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.56);
  const half = 106;
  const foil = ctx.createLinearGradient(0, -half, 0, half);
  foil.addColorStop(0, '#29292b');
  foil.addColorStop(0.1, '#6f6656');
  foil.addColorStop(0.24, '#b8a67c');
  foil.addColorStop(0.4, '#e3d3a7');
  foil.addColorStop(0.5, '#f0e6c9');
  foil.addColorStop(0.6, '#dccb9d');
  foil.addColorStop(0.74, '#a99772');
  foil.addColorStop(0.9, '#625c50');
  foil.addColorStop(1, '#242426');
  ctx.fillStyle = foil;
  ctx.fillRect(-640, -half, 1280, half * 2);
  ctx.beginPath();
  ctx.rect(-640, -half, 1280, half * 2);
  ctx.clip();
  /* 镭射箔的细密高光丝 */
  for (let y = -half + 4; y < half; y += 5) {
    ctx.fillStyle = `rgba(255,255,255,${0.03 + 0.03 * Math.sin(y * 0.9)})`;
    ctx.fillRect(-640, y, 1280, 1);
  }
  /* 一道斜向窄亮带，让箔面有金属反光 */
  const streak = ctx.createLinearGradient(-420, -half, -140, half);
  streak.addColorStop(0, 'rgba(255,255,255,0)');
  streak.addColorStop(0.45, 'rgba(255,255,255,.28)');
  streak.addColorStop(0.6, 'rgba(255,255,255,.04)');
  streak.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = streak;
  ctx.fillRect(-640, -half, 1280, half * 2);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(255,255,255,.46)';
  ctx.fillRect(-640, -half, 1280, 2);
  ctx.fillStyle = 'rgba(0,0,0,.5)';
  ctx.fillRect(-640, half - 2, 1280, 2);
  ctx.restore();

  /* 真实盘面文字：白色「陶喆太平盛世」+ 英文副题，排在盘心右上 */
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.55)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = 'rgba(244,243,238,.97)';
  font(ctx, 72, 600);
  ctx.letterSpacing = '3px';
  ctx.fillText('陶喆太平盛世', 648, 414);
  ctx.fillStyle = 'rgba(238,236,228,.9)';
  font(ctx, 20, 500);
  ctx.letterSpacing = '1.2px';
  ctx.fillText('DAVID TAO THE GREAT LEAP 2005', 652, 448);
  ctx.letterSpacing = '0px';
  ctx.restore();

  ctx.restore();

  /* 内圈压片边 */
  ctx.strokeStyle = 'rgba(238,238,234,.3)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 150, 0, Math.PI * 2);
  ctx.stroke();
  return canvas;
}

function defaultDiscLabel() {
  /* 透明聚碳酸酯盘面：只保留极淡的盘面纹路和边缘玻璃高光，虹彩反光暂时全部关闭 */
  const canvas = canvas2d(1200, 1200, 'rgba(0,0,0,0)');
  const ctx = canvas.getContext('2d');
  const glass = ctx.createRadialGradient(600, 600, 90, 600, 600, 600);
  glass.addColorStop(0, 'rgba(236,244,252,.06)');
  glass.addColorStop(0.5, 'rgba(190,214,238,.018)');
  glass.addColorStop(0.86, 'rgba(255,255,255,.045)');
  glass.addColorStop(1, 'rgba(255,255,255,.2)');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.arc(600, 600, 598, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 1.2;
  for (let r = 148; r < 590; r += 4) {
    ctx.strokeStyle = r % 28 === 0 ? 'rgba(255,255,255,.095)' : 'rgba(255,255,255,.035)';
    ctx.beginPath();
    ctx.arc(600, 600, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,.2)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(600, 600, 588, 0, Math.PI * 2);
  ctx.stroke();
  /* 中心夹持区：一圈透明塑料台阶，不带彩色装饰 */
  ctx.strokeStyle = 'rgba(255,255,255,.16)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(600, 600, 156, 0, Math.PI * 2);
  ctx.stroke();
  return canvas;
}

/* A booklet front cover drawn from another picture of the release when one
   exists; otherwise a recomposed, zoomed treatment of the album photograph so
   it never repeats the front cover. */
function alternateBookletCover(album, cover) {
  const W = 1000;
  const H = 1000;
  const canvas = canvas2d(W, H, '#161311');
  const ctx = canvas.getContext('2d');
  if (cover) {
    try {
      ctx.save();
      ctx.filter = 'blur(28px) brightness(.42) saturate(.82)';
      drawContained(ctx, cover, -140, -140, W + 280, H + 280, true);
      ctx.restore();

      ctx.save();
      ctx.filter = 'contrast(1.05) brightness(.84) saturate(1.02)';
      const zoom = 1.58;
      const sw = W / zoom;
      const sh = H / zoom;
      ctx.drawImage(cover, (W - sw) * 0.68, (H - sh) * 0.24, sw, sh, 0, 0, W, H);
      ctx.restore();
    } catch {}
  }
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(10,8,7,.18)');
  shade.addColorStop(0.45, 'rgba(10,8,7,.04)');
  shade.addColorStop(0.72, 'rgba(10,8,7,.52)');
  shade.addColorStop(1, 'rgba(8,6,6,.92)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  const side = ctx.createLinearGradient(0, 0, W * 0.42, 0);
  side.addColorStop(0, 'rgba(8,6,6,.64)');
  side.addColorStop(1, 'rgba(8,6,6,0)');
  ctx.fillStyle = side;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.65)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#f4ede1';
  ctx.font = '500 30px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(ellipsize(ctx, album.artist || '', 720), 76, 800);
  ctx.font = '600 74px "Noto Serif SC", "Songti SC", "SimSun", serif';
  wrapLines(ctx, album.name || '', 840, 3).forEach((line, index) => {
    ctx.fillText(line, 74, 878 + index * 82);
  });
  ctx.restore();
  ctx.fillStyle = 'rgba(244,237,225,.34)';
  ctx.fillRect(78, 752, 138, 1.5);
  return canvas;
}

async function bookletCoverCanvas(album, manifest, cover) {
  const slots = ['tray', 'back', 'medium', 'spine'];
  for (const id of slots) {
    const asset = manifest?.assets?.[id];
    if (asset?.exists && asset.displayUrl) {
      try {
        const alt = await imageCanvas(asset.displayUrl, 1000, 1000, true, '#151311');
        if (alt) return alt;
      } catch {}
    }
  }
  return alternateBookletCover(album, cover);
}

function paperCanvas(tone = '#f4f0e7') {
  const canvas = canvas2d(1000, 1000, tone);
  const ctx = canvas.getContext('2d');
  const glow = ctx.createLinearGradient(0, 0, 0, 1000);
  glow.addColorStop(0, 'rgba(255,255,255,.26)');
  glow.addColorStop(0.55, 'rgba(255,255,255,0)');
  glow.addColorStop(1, 'rgba(112,92,70,.10)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1000, 1000);
  ctx.save();
  ctx.globalAlpha = 0.045;
  ctx.fillStyle = '#5a4a3b';
  for (let i = 0; i < 1300; i += 1) {
    const x = (i * 197.31 + 13) % 1000;
    const y = (i * 383.77 + 7) % 1000;
    ctx.fillRect(x, y, 1.3, 1.3);
  }
  ctx.restore();
  return canvas;
}

function gutterShade(ctx, side) {
  if (!side) return;
  const grad = side === 'right'
    ? ctx.createLinearGradient(1000, 0, 920, 0)
    : ctx.createLinearGradient(0, 0, 80, 0);
  grad.addColorStop(0, 'rgba(38,28,18,.16)');
  grad.addColorStop(0.45, 'rgba(38,28,18,.045)');
  grad.addColorStop(1, 'rgba(38,28,18,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(side === 'right' ? 920 : 0, 0, 80, 1000);
}

function wrapParagraphs(ctx, lines, maxWidth) {
  const out = [];
  for (const raw of lines) {
    const chars = [...String(raw)];
    let line = '';
    for (const ch of chars) {
      const next = line + ch;
      if (line && ctx.measureText(next).width > maxWidth) {
        out.push(line);
        line = ch;
      } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}

function parseLyricsText(raw) {
  const lines = [];
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (/^\[(ti|ar|al|au|by|offset|re|ve|length|id|tool|la):/i.test(line)) continue;
    line = line.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (!line) continue;
    if (lines[lines.length - 1] === line) continue;
    lines.push(line);
  }
  return lines;
}

function lyricPageCanvas(album, track, index, rawLyrics, side) {
  const canvas = paperCanvas(index % 2 ? '#f3efe6' : '#f5f1e8');
  const ctx = canvas.getContext('2d');
  gutterShade(ctx, side);
  const ink = '#2b2924';
  const soft = '#6f685d';

  const titleWrapped = [];
  ctx.font = '600 58px "Noto Serif SC", "Songti SC", "SimSun", serif';
  {
    let line = '';
    for (const ch of [...String(track.title || '')]) {
      if (line && ctx.measureText(line + ch).width > 820) { titleWrapped.push(line); line = ch; }
      else line += ch;
    }
    if (line) titleWrapped.push(line);
    if (titleWrapped.length > 2) { titleWrapped.length = 2; titleWrapped[1] = titleWrapped[1].slice(0, -1) + '…'; }
  }
  ctx.fillStyle = '#8f887c';
  ctx.font = '500 23px Consolas, monospace';
  ctx.fillText(String(index + 1).padStart(2, '0'), 94, 112);
  ctx.fillStyle = ink;
  ctx.font = '600 58px "Noto Serif SC", "Songti SC", "SimSun", serif';
  titleWrapped.forEach((line, i) => ctx.fillText(line, 90, 190 + i * 66));
  const afterTitle = 190 + (titleWrapped.length - 1) * 66;
  ctx.fillStyle = soft;
  ctx.font = '400 26px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(ellipsize(ctx, track.artist || album.artist || '', 800), 94, afterTitle + 48);
  const ruleY = afterTitle + 78;
  ctx.fillStyle = 'rgba(45,41,36,.22)';
  ctx.fillRect(94, ruleY, 812, 1.4);

  const startY = ruleY + 62;
  const bottomY = 924;
  const maxH = bottomY - startY;
  const lyrics = parseLyricsText(rawLyrics);

  if (lyrics.length) {
    let chosen = null;
    for (const size of [31, 29, 27, 25, 23, 21, 19]) {
      ctx.font = `400 ${size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
      const wrapped = wrapParagraphs(ctx, lyrics, 812);
      const lineH = Math.round(size * 1.68);
      if (wrapped.length * lineH <= maxH) {
        chosen = { mode: 1, size, lineH, lines: wrapped, cols: [[94, wrapped]] };
        break;
      }
    }
    if (!chosen) {
      const colW = 380;
      const colX = [94, 526];
      for (const size of [26, 24, 22, 20, 18]) {
        ctx.font = `400 ${size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
        const wrapped = wrapParagraphs(ctx, lyrics, colW);
        const perCol = Math.ceil(wrapped.length / 2);
        const lineH = Math.round(size * 1.62);
        if (perCol * lineH <= maxH) {
          chosen = { mode: 2, size, lineH, lines: wrapped, cols: [[colX[0], wrapped.slice(0, perCol)], [colX[1], wrapped.slice(perCol)]] };
          break;
        }
      }
    }
    if (!chosen) {
      const size = 18;
      ctx.font = `400 ${size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
      const wrapped = wrapParagraphs(ctx, lyrics, 382);
      const perCol = Math.ceil(wrapped.length / 2);
      const maxRows = Math.floor(maxH / Math.round(size * 1.6));
      const cols = [wrapped.slice(0, perCol), wrapped.slice(perCol)];
      chosen = {
        mode: 2, size, lineH: Math.round(size * 1.6),
        cols: [[94, cols[0].slice(0, maxRows)], [526, cols[1].slice(0, maxRows - 1)]]
      };
    }
    ctx.font = `400 ${chosen.size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.fillStyle = '#34312b';
    for (const [x, lines] of chosen.cols) {
      lines.forEach((line, i) => ctx.fillText(line, x, startY + chosen.size * 0.92 + i * chosen.lineH));
    }
  } else {
    /* No lyric text for this track: keep it as a quiet typographic page rather than filler copy. */
    ctx.save();
    ctx.fillStyle = 'rgba(45,41,36,.07)';
    ctx.font = '600 430px "Noto Serif SC", "Songti SC", "SimSun", serif';
    ctx.textAlign = 'right';
    ctx.fillText(String(index + 1).padStart(2, '0'), 932, 880);
    ctx.restore();
  }
  return canvas;
}

function bookletBackCanvas(album, side) {
  const canvas = paperCanvas('#eae5da');
  const ctx = canvas.getContext('2d');
  gutterShade(ctx, side);
  const ink = '#2b2924';
  const soft = '#6f685d';
  ctx.fillStyle = ink;
  ctx.font = '600 70px "Noto Serif SC", "Songti SC", "SimSun", serif';
  const titleLines = [];
  {
    let line = '';
    for (const ch of [...String(album.name || '')]) {
      if (line && ctx.measureText(line + ch).width > 820) { titleLines.push(line); line = ch; }
      else line += ch;
      if (titleLines.length >= 2) break;
    }
    if (line && titleLines.length < 2) titleLines.push(line);
  }
  titleLines.forEach((line, i) => ctx.fillText(line, 86, 170 + i * 76));
  const afterTitle = 170 + (titleLines.length - 1) * 76;
  ctx.fillStyle = soft;
  ctx.font = '400 30px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(ellipsize(ctx, album.artist || '', 820), 90, afterTitle + 52);
  ctx.fillStyle = 'rgba(45,41,36,.22)';
  ctx.fillRect(90, afterTitle + 88, 812, 1.4);

  const tracks = album.tracks || [];
  const startY = afterTitle + 160;
  const twoCols = tracks.length > 10;
  const rows = twoCols ? Math.ceil(tracks.length / 2) : tracks.length;
  const maxRows = Math.max(1, Math.min(rows, 18));
  const rowH = Math.min(50, Math.floor((910 - startY) / maxRows));
  tracks.slice(0, 36).forEach((track, index) => {
    const col = twoCols ? Math.floor(index / rows) : 0;
    const row = twoCols ? index % rows : index;
    if (row >= maxRows) return;
    const x = 92 + col * 426;
    const y = startY + row * rowH;
    ctx.fillStyle = '#948d81';
    ctx.font = '500 19px Consolas, monospace';
    ctx.fillText(String(index + 1).padStart(2, '0'), x, y);
    ctx.fillStyle = ink;
    ctx.font = '400 25px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText(ellipsize(ctx, track.title || '', twoCols ? 326 : 736), x + 46, y);
    ctx.fillStyle = 'rgba(45,41,36,.10)';
    ctx.fillRect(x, y + Math.round(rowH * 0.42), twoCols ? 378 : 808, 1);
  });
  return canvas;
}

/* Bare gold data side of the disc, visible through the clear tray from the
   back. The 太平盛世 photo shows a warm champagne-gold mirror surface with a
   soft green/orange/pink diffraction sheen rather than a printed grey tray. */
export function goldDataCanvas() {
  const S = 1024;
  const canvas = canvas2d(S, S, '#c9a55f');
  const ctx = canvas.getContext('2d');
  const base = ctx.createLinearGradient(0, 0, S, S);
  base.addColorStop(0, '#9d7a3e');
  base.addColorStop(0.28, '#e3c37d');
  base.addColorStop(0.52, '#f1d99d');
  base.addColorStop(0.74, '#c69c52');
  base.addColorStop(1, '#8f6c35');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);

  /* Broad diffraction arcs — kept soft so the gold mirror stays dominant. */
  try {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const conic = ctx.createConicGradient(0.35, S / 2, S / 2);
    conic.addColorStop(0.00, 'rgba(255,90,80,0)');
    conic.addColorStop(0.10, 'rgba(255,150,82,.32)');
    conic.addColorStop(0.21, 'rgba(150,255,165,.26)');
    conic.addColorStop(0.34, 'rgba(120,205,255,.24)');
    conic.addColorStop(0.48, 'rgba(255,120,215,.22)');
    conic.addColorStop(0.62, 'rgba(255,224,130,.25)');
    conic.addColorStop(0.78, 'rgba(255,140,120,.16)');
    conic.addColorStop(0.90, 'rgba(255,220,150,0)');
    conic.addColorStop(1.00, 'rgba(255,90,80,0)');
    ctx.fillStyle = conic;
    ctx.fillRect(0, 0, S, S);
    ctx.restore();
  } catch {}

  const sheen = ctx.createRadialGradient(S * 0.42, S * 0.38, 16, S * 0.5, S * 0.5, S * 0.62);
  sheen.addColorStop(0, 'rgba(255,248,222,.55)');
  sheen.addColorStop(0.34, 'rgba(255,226,166,.12)');
  sheen.addColorStop(1, 'rgba(92,64,24,.32)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, S, S);

  /* Very faint data-track rings for close viewing. */
  ctx.save();
  ctx.strokeStyle = 'rgba(255,244,210,.06)';
  ctx.lineWidth = 1.2;
  for (let r = 150; r < 500; r += 24) {
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  return canvas;
}

function squareCoverCanvas(source, size = 1000, bg = '#0b0b0c') {
  const canvas = canvas2d(size, size, bg);
  if (!source) return canvas;
  const ctx = canvas.getContext('2d');
  const scale = Math.max(size / source.width, size / source.height);
  const dw = source.width * scale;
  const dh = source.height * scale;
  ctx.drawImage(source, (size - dw) / 2, (size - dh) / 2, dw, dh);
  return canvas;
}

function darkLyricPageCanvas(album, track, index, rawLyrics, side) {
  const canvas = canvas2d(1000, 1000, '#0c0c0d');
  const ctx = canvas.getContext('2d');
  gutterShade(ctx, side);
  const ink = '#e9e4da';
  const soft = '#9a9388';
  const accent = '#d08b2a';

  ctx.fillStyle = accent;
  ctx.font = '500 22px Consolas, monospace';
  ctx.fillText(String(index + 1).padStart(2, '0'), 92, 108);
  ctx.fillStyle = ink;
  ctx.font = '600 56px "Noto Serif SC", "Songti SC", "SimSun", serif';
  ctx.fillText(ellipsize(ctx, track.title || '', 820), 90, 178);
  ctx.fillStyle = soft;
  ctx.font = '400 25px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(ellipsize(ctx, track.artist || album.artist || '', 800), 93, 224);
  ctx.fillStyle = 'rgba(208,139,42,.55)';
  ctx.fillRect(92, 250, 86, 2);

  const startY = 316;
  const bottomY = 916;
  const maxH = bottomY - startY;
  const lyrics = parseLyricsText(rawLyrics);
  if (lyrics.length) {
    let chosen = null;
    for (const size of [30, 28, 26, 24, 22, 20, 18]) {
      ctx.font = `400 ${size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
      const wrapped = wrapParagraphs(ctx, lyrics, 812);
      const lineH = Math.round(size * 1.66);
      if (wrapped.length * lineH <= maxH) { chosen = { size, lineH, lines: wrapped }; break; }
    }
    if (!chosen) {
      const size = 18;
      ctx.font = `400 ${size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
      const wrapped = wrapParagraphs(ctx, lyrics, 812);
      const lineH = 29;
      chosen = { size, lineH, lines: wrapped.slice(0, Math.floor(maxH / lineH)) };
    }
    ctx.font = `400 ${chosen.size}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.fillStyle = '#d3cdc3';
    chosen.lines.forEach((line, i) => ctx.fillText(line, 93, startY + chosen.size + i * chosen.lineH));
  } else {
    ctx.fillStyle = 'rgba(255,255,255,.055)';
    ctx.font = '600 420px "Noto Serif SC", "Songti SC", "SimSun", serif';
    ctx.textAlign = 'right';
    ctx.fillText(String(index + 1).padStart(2, '0'), 930, 890);
  }
  return canvas;
}

function darkBookletBackCanvas(album, side) {
  const canvas = canvas2d(1000, 1000, '#0b0b0c');
  const ctx = canvas.getContext('2d');
  gutterShade(ctx, side);
  ctx.fillStyle = '#e9e4da';
  ctx.font = '600 68px "Noto Serif SC", "Songti SC", "SimSun", serif';
  ctx.fillText(ellipsize(ctx, album.name || '', 800), 88, 780);
  ctx.fillStyle = '#9a9388';
  ctx.font = '400 30px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(ellipsize(ctx, album.artist || '', 800), 90, 832);
  ctx.fillStyle = 'rgba(208,139,42,.75)';
  ctx.fillRect(90, 864, 96, 2);
  return canvas;
}

async function taipingBookletCanvases(album, cover, lyricsByTrack) {
  const pages = [];
  /* Exterior: the real booklet front is the standard portrait cover. */
  try {
    pages.push(await imageCanvas(localRefUrl('refs/taiping-front.jpg'), 1000, 1000, true, '#0b0b0c'));
  } catch {
    pages.push(squareCoverCanvas(cover));
  }
  /* Real photo references of the booklet inner pages (not flat scans). */
  for (const name of ['taiping-booklet-1.jpg', 'taiping-booklet-2.jpg']) {
    try {
      pages.push(await imageCanvas(localRefUrl(`refs/${name}`), 1000, 1000, true, '#0a0a0b'));
    } catch {}
  }
  const tracks = album.tracks || [];
  tracks.forEach((track, index) => {
    const side = (pages.length % 2 === 1) ? 'right' : 'left';
    pages.push(darkLyricPageCanvas(album, track, index, lyricsByTrack[index] || track.lrc || '', side));
  });
  pages.push(darkBookletBackCanvas(album, pages.length % 2 === 1 ? 'right' : 'left'));
  return pages;
}

export async function bookletCanvases(album, manifest, cover, lyricsByTrack = []) {
  const assets = (manifest?.assets?.booklet || []).filter(asset => asset.exists && asset.displayUrl);
  const pages = [];
  if (assets.length) {
    const loaded = await Promise.allSettled(assets.map(asset => imageCanvas(asset.displayUrl, 1000, 1000, false, '#f4f1e9')));
    loaded.filter(result => result.status === 'fulfilled').forEach(result => pages.push(result.value));
    return pages;
  }
  if (String(album?.name || '').includes('太平盛世')) {
    const real = await taipingBookletCanvases(album, cover, lyricsByTrack);
    if (real?.length) return real;
  }
  pages.push(await bookletCoverCanvas(album, manifest, cover));
  const tracks = album.tracks || [];
  tracks.forEach((track, index) => {
    const pageIndex = pages.length;
    const side = pageIndex % 2 === 1 ? 'right' : 'left';
    pages.push(lyricPageCanvas(album, track, index, lyricsByTrack[index] || track.lrc || '', side));
  });
  pages.push(bookletBackCanvas(album, pages.length % 2 === 1 ? 'right' : 'left'));
  return pages;
}

export function bookletLyricsFromLrc(lrc) { return parseLyricsText(lrc); }

export function textureFromCanvas(canvas, anisotropy = 4) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

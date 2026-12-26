import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { canvas2d } from './textures.js';
import { buildCaseShell, clearJewelShell, jewelTray, paperEdge, CASE, COVER } from './case-shell.js';
import { referenceSpecFor } from './reference-specs.js';
import { obiStyle, obiBandCanvas, slipcaseSpineCanvas } from './scene.js';

/* Real jewel-case dimensions (cm): 10.4 mm thick, 12.5 cm wide, 14.2 cm tall.
   In the shelf row the case is rotated so its spine faces the room; its front
   cover faces +X until it is taken out and turned to face the viewer. */
const CASE_W = CASE.thickness;
const CASE_H = CASE.height;
const CASE_D = CASE.width;
const MID_Y = CASE_H / 2;
const SPACING = 1.08;
const BASE_YAW = Math.PI / 2;
const PULL_HOVER = 4.8;
const YAW_HOVER = -0.055;
const PULL_OUT = 7.5;
const SPINE_W = 112;
const SPINE_H = 896;
const SPINE_SCALE = 2;

/* Camera: centred in front of the row, slightly above, like the shelf photo.
   Top faces read clearly; the row fills the frame with the selected case centred. */
const CAM_Y = 20.6;
const CAM_Z = 38.6;
const LOOK_Y = 7.35;
const PRES_Y = 15.2;
const PRES_Z = 46.5;
const PRES_LOOK_Y = 6.25;
const PRES_LOOK_DX = -1.5;
const PRES_YAW = 0.035;
const FOV = 28;
const PULL_T = 0.46;
const TURN_T = 0.54;
const EXTRACT_TOTAL = 1.18;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function archiveVerticalText(ctx, text, x, top, bottom, size, weight = 500, family = '"KaiTi", "STKaiti", "Songti SC", serif') {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return;
  const hasCjk = token => /[\u3400-\u9fff]/.test(token);
  const gap = size * 0.42;
  ctx.save();
  ctx.font = `${weight} ${size}px ${family}`;
  const spans = tokens.map(token => hasCjk(token)
    ? Array.from(token).length * size * 1.13
    : ctx.measureText(token).width + size * 0.28);
  const total = spans.reduce((sum, span) => sum + span, 0) + gap * (tokens.length - 1);
  let cursor = top + Math.max(0, ((bottom - top) - total) / 2);
  tokens.forEach((token, index) => {
    if (hasCjk(token)) {
      const chars = Array.from(token);
      const step = size * 1.13;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      chars.forEach((char, charIndex) => ctx.fillText(char, x, cursor + charIndex * step + step * 0.5));
    } else {
      ctx.save();
      ctx.translate(x - size * 0.32, cursor + size * 0.06);
      ctx.rotate(Math.PI / 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(token, 0, 0);
      ctx.restore();
    }
    cursor += spans[index] + gap;
  });
  ctx.restore();
}

/* The shelf must show the same sleeve / OBI as the Focus model, while the
   archive still skips every interior part (tray, disc, booklet). */
function paintEditionSpine(canvas, entry, spec) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(SPINE_SCALE, 0, 0, SPINE_SCALE, 0, 0);
  ctx.clearRect(0, 0, SPINE_W, SPINE_H);
  const album = entry?.album || entry || {};
  const packaging = spec?.packaging;
  if (packaging === 'obi-jewel') {
    const st = spec.materials?.obiStyle || {};
    ctx.fillStyle = st.color || '#161412';
    ctx.fillRect(0, 0, SPINE_W, SPINE_H);
    ctx.fillStyle = st.edge || '#0c0b0b';
    ctx.fillRect(0, 0, 9, SPINE_H);
    ctx.fillStyle = st.accent || '#b89b63';
    ctx.fillRect(38, 30, 22, 46);
    ctx.fillRect(38, SPINE_H - 72, 30, 4);
    ctx.fillStyle = st.ink || '#f0e8d9';
    archiveVerticalText(ctx, st.vertical || `${album.artist || ''} ${album.name || ''}`, 64, 108, SPINE_H - 118, 30, 500);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '600 13px "Segoe UI", sans-serif';
    ctx.fillStyle = st.accent || '#b89b63';
    ctx.fillText(String(st.year || ''), 64, SPINE_H - 34);
  } else if (packaging === 'slipcase-jewel') {
    const cfg = spec.materials?.slipcaseSpine || {};
    ctx.fillStyle = cfg.color || '#151413';
    ctx.fillRect(0, 0, SPINE_W, SPINE_H);
    ctx.fillStyle = cfg.accent || '#8d7c63';
    ctx.fillRect(40, 34, 32, 5);
    ctx.fillRect(40, SPINE_H - 40, 32, 5);
    ctx.fillStyle = cfg.ink || '#ece4d6';
    archiveVerticalText(ctx, `${album.artist || ''} ${album.name || ''}`, 56, 100, SPINE_H - 106, 31, 500);
  } else {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return false;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return true;
}

function hashString(text) {
  let hash = 2166136261;
  const str = String(text || '');
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function hasCjk(text) {
  return /[\u2e80-\u9fff\uf900-\ufaff]/.test(String(text || ''));
}

function fitFont(ctx, text, family, weight, startSize, maxWidth, minSize = 16) {
  let size = startSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  ctx.font = `${weight} ${size}px ${family}`;
  return size;
}

function ellipsizeToFit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1) {
    chars.pop();
    const next = `${chars.join('')}…`;
    if (ctx.measureText(next).width <= maxWidth) return next;
  }
  return chars[0] || '';
}

/* Draw a printed spine insert: paper stock, ink, a layout variant derived from the album key. */
function paintSpine(canvas, entry, theme, variant) {
  const ctx = canvas.getContext('2d');
  const W = SPINE_W;
  const H = SPINE_H;
  const album = entry.album || {};
  const seed = hashString(entry.key || album.name || '0');
  const paper = theme?.paper || 'rgb(23,22,20)';
  const ink = theme?.ink || 'rgb(231,223,208)';
  const sub = theme?.sub || 'rgb(150,140,126)';
  const accent = theme?.accent || paper;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  /* Paper wrap shading — slight darkening where the insert bends around the spine. */
  const edge = ctx.createLinearGradient(0, 0, W, 0);
  edge.addColorStop(0, 'rgba(0,0,0,.34)');
  edge.addColorStop(0.11, 'rgba(0,0,0,.06)');
  edge.addColorStop(0.5, 'rgba(255,255,255,.045)');
  edge.addColorStop(0.89, 'rgba(0,0,0,.06)');
  edge.addColorStop(1, 'rgba(0,0,0,.38)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);
  const vert = ctx.createLinearGradient(0, 0, 0, H);
  vert.addColorStop(0, 'rgba(255,248,236,.09)');
  vert.addColorStop(0.05, 'rgba(255,248,236,0)');
  vert.addColorStop(0.93, 'rgba(0,0,0,0)');
  vert.addColorStop(1, 'rgba(0,0,0,.24)');
  ctx.fillStyle = vert;
  ctx.fillRect(0, 0, W, H);

  /* Fine print tooth — deterministic, subtle. */
  let s = seed || 1;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  ctx.save();
  for (let i = 0; i < 360; i += 1) {
    const x = rnd() * W;
    const y = rnd() * H;
    const light = rnd() > 0.52;
    ctx.fillStyle = light ? 'rgba(255,250,240,.032)' : 'rgba(0,0,0,.045)';
    ctx.fillRect(x, y, 1 + rnd() * 1.4, 1 + rnd() * 5);
  }
  ctx.restore();

  /* Variant ornament */
  const layout = variant?.layout ?? 0;
  let topStart = 74;
  if (layout === 2) {
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, W, 66);
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.fillRect(0, 64, W, 2);
    topStart = 108;
  } else if (layout === 3) {
    ctx.beginPath();
    ctx.arc(W / 2, 62, 15, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    topStart = 106;
  } else {
    ctx.fillStyle = accent;
    const lw = layout === 1 ? W * 0.46 : W * 0.3;
    ctx.globalAlpha = 0.88;
    ctx.fillRect((W - lw) / 2, 46, lw, 2);
    if (layout === 1) ctx.fillRect((W - lw) / 2, 53, lw * 0.55, 1);
    ctx.globalAlpha = 1;
    topStart = layout === 1 ? 86 : 74;
  }

  /* Title */
  const title = String(album.name || '未知专辑').trim();
  const serif = variant?.sans
    ? '"Microsoft YaHei", "Noto Sans SC", "Segoe UI", sans-serif'
    : '"Noto Serif SC", "Songti SC", "SimSun", serif';
  const year = (() => {
    const years = (album.tracks || []).map(t => Number(t.year)).filter(y => y >= 1850 && y <= 2100);
    if (years.length) return Math.min(...years);
    const d = Number(album.year);
    return d >= 1850 && d <= 2100 ? d : 0;
  })();
  const yearReserve = 44;
  const artistH = 150;
  const titleMaxH = H - topStart - yearReserve - artistH - 22;

  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (hasCjk(title)) {
    const chars = Array.from(title);
    let fs = layout === 1 ? 42 : 46;
    const gap = 1.03;
    if (chars.length * fs * gap > titleMaxH) fs = Math.max(22, Math.floor(titleMaxH / (chars.length * gap)));
    const fitCount = Math.max(1, Math.floor(titleMaxH / (fs * gap)));
    let list = chars;
    if (chars.length > fitCount) {
      list = chars.slice(0, fitCount);
      list[list.length - 1] = '…';
    }
    ctx.font = `600 ${fs}px ${serif}`;
    const total = list.length * fs * gap;
    let y = topStart + fs * 0.5 + Math.max(0, (titleMaxH - total) * 0.5);
    for (const ch of list) {
      ctx.fillText(ch, W / 2, y);
      y += fs * gap;
    }
  } else {
    const family = variant?.sans ? '"Segoe UI", "Helvetica Neue", sans-serif' : '"Georgia", "Times New Roman", serif';
    const weight = variant?.sans ? 600 : 600;
    const startSize = layout === 1 ? 40 : 44;
    const fs = fitFont(ctx, title, family, weight, startSize, titleMaxH, 16);
    const shown = ellipsizeToFit(ctx, title, titleMaxH);
    ctx.save();
    ctx.translate(W * 0.5 + fs * 0.33, topStart + Math.max(0, (titleMaxH - Math.min(ctx.measureText(shown).width, titleMaxH)) * 0.5));
    ctx.rotate(Math.PI / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(shown, 0, 0);
    ctx.restore();
  }

  /* Artist */
  const artist = String(album.artist || '').trim();
  if (artist && artist !== '未知艺术家') {
    ctx.fillStyle = sub;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (hasCjk(artist)) {
      const chars = Array.from(artist);
      let fs = 24;
      if (chars.length * fs * 1.04 > artistH) fs = Math.max(15, Math.floor(artistH / (chars.length * 1.04)));
      const maxCount = Math.max(1, Math.floor(artistH / (fs * 1.04)));
      const list = chars.length > maxCount ? chars.slice(0, maxCount) : chars;
      ctx.font = `500 ${fs}px ${serif}`;
      const total = list.length * fs * 1.04;
      let y = H - yearReserve - 10 - total + fs * 0.5;
      for (const ch of list) { ctx.fillText(ch, W / 2, y); y += fs * 1.04; }
    } else {
      const family = '"Segoe UI", "Microsoft YaHei", sans-serif';
      const fs = fitFont(ctx, artist.toUpperCase(), family, 600, 21, artistH - 10, 13);
      const shown = ellipsizeToFit(ctx, artist.toUpperCase(), artistH - 10);
      ctx.save();
      const startY = H - yearReserve - 14 - ctx.measureText(shown).width;
      ctx.translate(W * 0.5 + fs * 0.3, Math.max(topStart + 140, startY));
      ctx.rotate(Math.PI / 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(shown, 0, 0);
      ctx.restore();
    }
  }

  /* Year */
  if (year) {
    ctx.fillStyle = sub;
    ctx.globalAlpha = 0.82;
    ctx.font = '500 19px Consolas, "Cascadia Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(year), W / 2, H - 28);
    ctx.globalAlpha = 1;
  }
  return canvas;
}

function makeReflectionAlpha() {
  const canvas = canvas2d(8, 128, '#000');
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#cfcfcf');
  g.addColorStop(0.28, '#8a8a8a');
  g.addColorStop(0.7, '#2a2a2a');
  g.addColorStop(1, '#000000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 128);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

async function loadCoverCanvas(url) {
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`cover ${response.status}`);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const size = 768;
  const canvas = canvas2d(size, size, '#191714');
  const ctx = canvas.getContext('2d');
  const sw = bitmap.width;
  const sh = bitmap.height;
  const side = Math.min(sw, sh);
  ctx.drawImage(bitmap, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, size, size);
  bitmap.close?.();
  return canvas;
}

function buildEnvScene() {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x020202);
  const add = (w, h, color, pos, look) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    );
    mesh.position.set(...pos);
    mesh.lookAt(...look);
    env.add(mesh);
  };
  /* One large warm soft box upper-left-front, one dim amber strip far right, one cool rim behind. */
  add(34, 16, new THREE.Color(2.6, 1.8, 1.2), [-16, 22, 18], [0, 7, 0]);
  add(28, 3.2, new THREE.Color(1.15, 0.8, 0.48), [10, 12, 22], [0, 7, 0]);
  add(22, 8, new THREE.Color(0.26, 0.29, 0.36), [-8, 14, -24], [0, 7, 0]);
  add(14, 6, new THREE.Color(0.5, 0.22, 0.25), [24, 8, 2], [0, 7, 0]);
  return env;
}

export class ShelfArchive {
  constructor({ canvas, onHover, onSelect, onOpen }) {
    this.canvas = canvas;
    this.onHover = onHover || (() => {});
    this.onSelect = onSelect || (() => {});
    this.onOpen = onOpen || (() => {});
    this.entries = [];
    this.cases = [];
    this.hitMeshes = [];
    this.selected = 0;
    this.targetPos = 0;
    this.pos = 0;
    this.camFocus = 0;
    this.hover = -1;
    this.dragging = false;
    this.dragMoved = false;
    this.dragStartX = 0;
    this.dragStartPos = 0;
    this.pointerDown = false;
    this.pointer = { x: 0, y: 0, inside: false };
    this.lastPickCam = 0;
    this.active = true;
    this.raf = 0;
    this.lastT = 0;
    this.width = 1;
    this.height = 1;
    this.ready = false;
    this.spineTextures = new Map();
    this.extracting = null;
    this.extractDone = false;
    this.rowHidden = false;
    this.snapTimer = 0;
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._ndc = new THREE.Vector2();
    this._raycaster = new THREE.Raycaster();
    this._initScene();
    this._bindPointer();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas.parentElement);
    }
  }

  _initScene() {
    RectAreaLightUniformsLib.init();
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.8;
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0x070506, 1);
    this.renderer = renderer;
    this.maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070506);
    scene.fog = new THREE.FogExp2(0x070506, 0.0075);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.5, 240);
    camera.position.set(0, CAM_Y, CAM_Z);
    camera.lookAt(0, LOOK_Y, 0);
    this.camera = camera;

    /* Warm tungsten reflections; no cool studio white. */
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = buildEnvScene();
    const envRT = pmrem.fromScene(envScene, 0.045);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.34;
    this.environmentTarget = envRT;
    pmrem.dispose();

    /* The shelf cases use the shared jewel-case shell in its sealed lite
       form: one clear polycarbonate shell with the black tray inset inside,
       front/back paper inserts and the printed spine. No loose rails. */
    const shellShared = {
      geo: {},
      mats: {
        body: clearJewelShell(),
        tray: jewelTray(),
        edgeLight: paperEdge(0x4f4842),
        edgeDark: paperEdge(0x272322),
        backPaper: new THREE.MeshStandardMaterial({
          color: 0x151213, metalness: 0, roughness: 0.88, envMapIntensity: 0.12, side: THREE.DoubleSide
        })
      }
    };
    this.shellShared = shellShared;

    /* Fine paper grain shared by every printed slipcase face. */
    const grainCanvas = canvas2d(160, 160, '#808080');
    const grainCtx = grainCanvas.getContext('2d');
    const grain = grainCtx.getImageData(0, 0, 160, 160);
    for (let i = 0; i < grain.data.length; i += 4) {
      const d = Math.round((Math.random() - 0.5) * 44);
      grain.data[i] = 128 + d;
      grain.data[i + 1] = 128 + d;
      grain.data[i + 2] = 128 + d;
    }
    grainCtx.putImageData(grain, 0, 0);
    grainCtx.strokeStyle = 'rgba(255,255,255,.08)';
    grainCtx.lineWidth = 1;
    for (let i = 0; i < 26; i += 1) {
      const y = Math.random() * 160;
      grainCtx.beginPath();
      grainCtx.moveTo(0, y);
      grainCtx.lineTo(160, y + (Math.random() - 0.5) * 10);
      grainCtx.stroke();
    }
    const paperGrain = new THREE.CanvasTexture(grainCanvas);
    paperGrain.wrapS = THREE.RepeatWrapping;
    paperGrain.wrapT = THREE.RepeatWrapping;
    paperGrain.colorSpace = THREE.NoColorSpace;
    this.paperGrain = paperGrain;

    this.mat = {
      hit: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
      bookend: new THREE.MeshStandardMaterial({ color: 0x0c0a09, roughness: 0.62, metalness: 0.06, envMapIntensity: 0.25 }),
      coverPlaceholder: null
    };
    this.reflectionAlpha = makeReflectionAlpha();
    this.geo = {
      hit: new THREE.BoxGeometry(CASE_D + 0.2, CASE_H + 0.45, CASE_W * 1.02),
      spine: new THREE.PlaneGeometry(CASE_W * 0.86, CASE_H * 0.965),
      refl: new THREE.PlaneGeometry(SPACING * 0.86, 4.2),
      bookend: new THREE.BoxGeometry(1.15, CASE_H + 1.8, CASE_D + 0.5)
    };

    const floorMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a0908, roughness: 0.5, metalness: 0.05, clearcoat: 0.22, clearcoatRoughness: 0.35, envMapIntensity: 0.08
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(300, 180), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 16);
    floor.receiveShadow = true;
    scene.add(floor);
    this.floor = floor;

    const wall = new THREE.Mesh(new THREE.PlaneGeometry(300, 110), new THREE.MeshStandardMaterial({ color: 0x060505, roughness: 0.96, metalness: 0, envMapIntensity: 0 }));
    wall.position.set(0, 26, -18);
    scene.add(wall);
    this.wall = wall;

    /* Low, warm gallery lighting — softer and darker than before. */
    const hemi = new THREE.HemisphereLight(0x9b8c7e, 0x080606, 0.24);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff0e2, 1.2);
    scene.add(key);
    scene.add(key.target);
    this.keyLight = key;

    const soft = new THREE.RectAreaLight(0xffe3cd, 2.6, 26, 14);
    soft.position.set(0, 22, 28);
    soft.lookAt(0, 6.5, 6);
    scene.add(soft);
    this.softLight = soft;

    const magenta = new THREE.PointLight(0xff6f9c, 1.9, 38, 2);
    magenta.position.set(-17, 10, 18);
    scene.add(magenta);
    this.magentaLight = magenta;

    const rim = new THREE.DirectionalLight(0xffd7bc, 0.26);
    rim.position.set(-20, 14, -18);
    scene.add(rim);

    const doorGlow = new THREE.PointLight(0xffb27a, 2.2, 40, 2);
    doorGlow.position.set(22, 10, 18);
    scene.add(doorGlow);
    this.doorGlow = doorGlow;

    this.rowGroup = new THREE.Group();
    scene.add(this.rowGroup);
    this.reflectGroup = new THREE.Group();
    scene.add(this.reflectGroup);
  }

  _paintSpineCanvas(canvas, entry, theme, variant) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(SPINE_SCALE, 0, 0, SPINE_SCALE, 0, 0);
    paintSpine(canvas, entry, theme, variant);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  setEntries(entries, getTheme) {
    this.entries = entries || [];
    this.getTheme = getTheme || (() => null);
    this._disposeRow();
    this.cases = [];
    this.hitMeshes = [];
    this.spineTextures.clear();
    this.extracting = null;
    this.extractDone = false;
    this.rowHidden = false;
    const n = this.entries.length;
    if (!n) { this.ready = true; this.requestRender(); return; }

    for (let i = 0; i < n; i += 1) {
      const entry = this.entries[i];
      const baseX = (i - (n - 1) / 2) * SPACING;
      const group = new THREE.Group();
      group.position.set(baseX, MID_Y, 0);
      group.rotation.y = BASE_YAW;

      const coverMat = new THREE.MeshStandardMaterial({
        color: 0x151310, roughness: 0.72, metalness: 0, envMapIntensity: 0.25, side: THREE.DoubleSide
      });
      /* Square library art is cropped (never stretched) to the landscape print. */
      coverMat.userData.coverCropY = COVER.height / COVER.width;
      const shell = buildCaseShell({ coverMaterial: coverMat, shared: this.shellShared, lite: true });
      const detail = null;
      group.add(shell.root);

      /* Reference editions keep the same outer packaging in the shelf as in
         Focus: a printed art-paper slipcase (front / back / spine / folded top
         and bottom panels) or a wrap-around OBI band on the front, back and
         spine. Interiors are still skipped here. */
      const slipSpec = referenceSpecFor(entry?.album || entry);
      if (slipSpec?.clearTray) shell.backPaper.visible = false;
      const packaging = slipSpec?.packaging || 'jewel';
      const isSlip = packaging === 'slipcase-jewel';
      const isObi = packaging === 'obi-jewel';
      const ownedGeos = [];
      const ownedMats = [];
      const coverMats = [coverMat];
      const texFromCanvas = canvas => {
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        return tex;
      };

      /* Painted spine used for the floor reflection and as the fallback for
         editions without a dedicated reference print. */
      const spineCanvas = canvas2d(SPINE_W * SPINE_SCALE, SPINE_H * SPINE_SCALE, '#161412');
      const variant = this._variantFor(entry);
      const paintedBySpec = slipSpec && (isSlip || isObi) && paintEditionSpine(spineCanvas, entry, slipSpec);
      if (!paintedBySpec) this._paintSpineCanvas(spineCanvas, entry, this.getTheme(i) || entry.__theme, variant);
      const spineTex = texFromCanvas(spineCanvas);
      this.spineTextures.set(i, { canvas: spineCanvas, texture: spineTex, variant, spec: slipSpec });

      const spineMat = new THREE.MeshStandardMaterial({
        map: spineTex, roughness: (isSlip || isObi) ? 0.88 : 0.58, metalness: 0, envMapIntensity: 0.26, side: THREE.DoubleSide
      });
      let editionSpineTex = null;
      let spine = null;

      if (isSlip) {
        const dims = slipSpec.dimensions?.slipcase?.value || {};
        /* Reference dims describe the sleeve upright; rotate it to match the
           landscape case so the paper box stays a landscape rectangle. */
        const w = Math.max(Number(dims.height) || CASE.width + 0.4, CASE.width + 0.25);
        const h = Math.max(Number(dims.width) || CASE.height + 0.42, CASE.height + 0.25);
        const d = Math.max(Number(dims.depth) || CASE.thickness + 0.26, CASE.thickness + 0.22);
        const cfg = slipSpec.materials?.slipcaseSpine || {};
        const sleeveColor = new THREE.Color(cfg.archive || cfg.color || '#1a1715');
        const boardColor = sleeveColor.clone();
        const rimColor = sleeveColor.clone().lerp(new THREE.Color(0xb7ab97), 0.44);

        /* Printed sleeve front shares the lazily loaded cover artwork. */
        const slipFrontMat = new THREE.MeshStandardMaterial({
          color: sleeveColor.clone().multiplyScalar(0.72).getHex(), roughness: 0.9, metalness: 0, envMapIntensity: 0.16, side: THREE.DoubleSide,
          bumpMap: this.paperGrain, bumpScale: 0.035
        });
        slipFrontMat.userData.coverCropY = h / w;
        coverMats.push(slipFrontMat);
        const slipPaperMat = new THREE.MeshStandardMaterial({
          color: sleeveColor.clone().getHex(), roughness: 0.92, metalness: 0, envMapIntensity: 0.14, side: THREE.DoubleSide,
          bumpMap: this.paperGrain, bumpScale: 0.04
        });
        const boardMat = new THREE.MeshStandardMaterial({
          color: boardColor.getHex(), roughness: 0.9, metalness: 0, envMapIntensity: 0.16, side: THREE.DoubleSide,
          bumpMap: this.paperGrain, bumpScale: 0.05
        });
        const rimMat = new THREE.MeshStandardMaterial({
          color: rimColor.getHex(), roughness: 0.88, metalness: 0, envMapIntensity: 0.18, side: THREE.DoubleSide,
          bumpMap: this.paperGrain, bumpScale: 0.045
        });
        ownedMats.push(slipFrontMat, slipPaperMat, boardMat, rimMat);

        /* Same spine print as the Focus model, drawn at sleeve thickness. */
        editionSpineTex = texFromCanvas(slipcaseSpineCanvas(entry.album || entry, slipSpec));
        spineMat.map = editionSpineTex;
        spineMat.roughness = 0.9;

        const sheets = new THREE.Group();
        group.add(sheets);
        const addSheet = (geo, mat, x, y, z, rx = 0, ry = 0) => {
          ownedGeos.push(geo);
          const sheet = new THREE.Mesh(geo, mat);
          sheet.position.set(x, y, z);
          sheet.rotation.set(rx, ry, 0);
          sheet.castShadow = false;
          sheet.receiveShadow = false;
          sheets.add(sheet);
          return sheet;
        };
        addSheet(new THREE.PlaneGeometry(w, h), slipFrontMat, 0, 0, d / 2);
        addSheet(new THREE.PlaneGeometry(w, h), slipPaperMat, 0, 0, -d / 2, 0, Math.PI);
        spine = addSheet(new THREE.PlaneGeometry(d, h), spineMat, -w / 2, 0, 0, 0, -Math.PI / 2);
        addSheet(new THREE.PlaneGeometry(w, d), boardMat, 0, h / 2, 0, -Math.PI / 2);
        addSheet(new THREE.PlaneGeometry(w, d), boardMat, 0, -h / 2, 0, Math.PI / 2);
        /* Folded paper edge framing the printed front — visible even when the
           sleeve is viewed almost straight on during extraction. */
        const rimT = 0.04;
        const rimD = 0.026;
        const rimZ = d / 2;
        addSheet(new THREE.BoxGeometry(w + 0.008, rimT, rimD), rimMat, 0, h / 2 - rimT / 2, rimZ);
        addSheet(new THREE.BoxGeometry(w + 0.008, rimT, rimD), rimMat, 0, -h / 2 + rimT / 2, rimZ);
        addSheet(new THREE.BoxGeometry(rimT, h - rimT * 2, rimD), rimMat, -w / 2 + rimT / 2, 0, rimZ);
        addSheet(new THREE.BoxGeometry(rimT, h - rimT * 2, rimD), rimMat, w / 2 - rimT / 2, 0, rimZ);
      } else if (isObi) {
        const st = obiStyle(slipSpec);
        const bw = clamp(CASE.height * clamp(Number(st.frontRatio) || 0.3, 0.22, 0.38) * 0.86, 2.8, 3.6);
        const bh = CASE.height + 0.015;
        const bd = CASE.thickness + 0.025;
        editionSpineTex = texFromCanvas(obiBandCanvas(entry.album || entry, slipSpec, true));
        const bandFrontTex = texFromCanvas(obiBandCanvas(entry.album || entry, slipSpec, false));
        spineMat.map = editionSpineTex;
        spineMat.roughness = 0.86;

        const bandMat = new THREE.MeshStandardMaterial({
          map: bandFrontTex, roughness: 0.86, metalness: 0, envMapIntensity: 0.22, side: THREE.DoubleSide
        });
        ownedMats.push(bandMat);
        const obi = new THREE.Group();
        group.add(obi);

        const spineGeo = new THREE.PlaneGeometry(bd, bh);
        ownedGeos.push(spineGeo);
        spine = new THREE.Mesh(spineGeo, spineMat);
        spine.rotation.y = -Math.PI / 2;
        spine.position.set(-CASE_D / 2 - 0.014, 0, 0);
        obi.add(spine);

        const stripGeo = new THREE.PlaneGeometry(bw, bh);
        ownedGeos.push(stripGeo);
        const x = -CASE.width / 2 + bw / 2;
        const frontStrip = new THREE.Mesh(stripGeo, bandMat);
        frontStrip.position.set(x, 0, CASE.thickness / 2 + 0.012);
        obi.add(frontStrip);
        const backStrip = new THREE.Mesh(stripGeo, bandMat);
        backStrip.position.set(x, 0, -(CASE.thickness / 2 + 0.012));
        backStrip.rotation.y = Math.PI;
        obi.add(backStrip);
      } else {
        spine = new THREE.Mesh(this.geo.spine, spineMat);
        spine.rotation.y = -Math.PI / 2;
        spine.position.set(-CASE_D / 2 - 0.006, 0, 0);
        group.add(spine);
      }
      spine.castShadow = false;

      const hit = new THREE.Mesh(this.geo.hit, this.mat.hit);
      if (isSlip) hit.scale.set(1.04, 1.0, 1.3);
      if (isObi) hit.scale.set(1.0, 1.0, 1.05);
      hit.userData.index = i;
      group.add(hit);

      this.rowGroup.add(group);
      this.hitMeshes.push(hit);

      /* Mirror smear on the dark shelf. */
      const reflMat = new THREE.MeshBasicMaterial({
        map: editionSpineTex || spineTex, color: 0x4a4744, alphaMap: this.reflectionAlpha, transparent: true, opacity: 0.3,
        depthWrite: false, toneMapped: true
      });
      const refl = new THREE.Mesh(this.geo.refl, reflMat);
      refl.rotation.x = -Math.PI / 2;
      refl.rotation.z = Math.PI;
      refl.position.set(baseX, 0.012, CASE_D / 2 + 2.1);
      this.reflectGroup.add(refl);

      /* Push an already-resolved cover texture into every printed face. */
      this.cases.push({
        index: i, entry, baseX, group, shell, detail, coverMat, coverMats, coverTex: null, coverState: 'idle',
        spineCanvas, spineTex, editionSpineTex, spineMat, spine, hit, refl, reflMat, ownedGeos, ownedMats,
        pull: 0, yawOffset: 0, pullTarget: 0, yawTarget: 0
      });
    }

    for (const side of [-1, 1]) {
      const edgeIndex = side < 0 ? 0 : n - 1;
      const edgeBaseX = this.cases[edgeIndex].baseX;
      const block = new THREE.Mesh(this.geo.bookend, this.mat.bookend);
      block.position.set(edgeBaseX + side * (SPACING * 0.5 + 0.68), MID_Y + 0.2, 0);
      block.castShadow = true;
      block.receiveShadow = true;
      this.rowGroup.add(block);
    }

    this.ready = true;
    this.selected = clamp(this.selected, 0, n - 1);
    this.targetPos = this.selected;
    this.pos = this.selected;
    this.camFocus = this.cases[this.selected].baseX;
    this.lastPickCam = this.camFocus;
    this.hover = -1;
    this._applyTargets();
    for (const c of this.cases) {
      c.pull = c.pullTarget;
      c.yawOffset = c.yawTarget;
      this._syncCase(c);
    }
    this.resize();
    this.requestRender();
  }

  _variantFor(entry) {
    const hash = hashString(entry.key || entry.album?.name || '0');
    return { layout: hash % 4, sans: ((hash >> 3) % 6) === 0 };
  }

  _disposeRow() {
    for (const c of this.cases) {
      c.coverTex?.dispose?.();
      for (const t of c.coverTexClones || []) t.dispose?.();
      c.coverMat?.dispose?.();
      c.spineTex?.dispose?.();
      c.editionSpineTex?.dispose?.();
      c.spineMat?.dispose?.();
      c.reflMat?.dispose?.();
      for (const geo of c.ownedGeos || []) geo.dispose?.();
      for (const mat of c.ownedMats || []) mat.dispose?.();
    }
    for (const item of this.spineTextures.values()) item.texture.dispose?.();
    this.rowGroup?.clear();
    this.reflectGroup?.clear();
    this.spineTextures.clear();
  }

  updateTheme(index, colors) {
    const item = this.spineTextures.get(index);
    const c = this.cases[index];
    if (!item || !c) return;
    const spec = referenceSpecFor(c.entry?.album || c.entry);
    const painted = spec && paintEditionSpine(item.canvas, c.entry, spec);
    if (!painted) this._paintSpineCanvas(item.canvas, c.entry, colors, item.variant);
    item.texture.needsUpdate = true;
    this.requestRender();
  }

  _applyTargets() {
    if (this.extracting) return;
    for (const c of this.cases) {
      const hot = c.index === this.hover;
      c.pullTarget = hot ? PULL_HOVER : 0;
      c.yawTarget = hot ? YAW_HOVER : 0;
    }
  }

  _syncCase(c) {
    c.group.position.x = c.baseX;
    c.group.position.y = MID_Y;
    c.group.position.z = c.pull;
    c.group.rotation.y = BASE_YAW + c.yawOffset;
    if (c.refl) {
      c.refl.position.x = c.baseX;
      c.refl.position.z = CASE_D / 2 + 2.1 + c.pull * 0.35;
      c.reflMat.opacity = 0.3 * (1 - Math.min(1, c.pull / PULL_HOVER) * 0.65);
    }
    if (c.pull > 0.06 && c.coverState === 'idle') this._ensureCover(c);
  }

  _ensureCover(c) {
    if (c.coverState !== 'idle') return;
    const url = c.entry.album?.cover;
    if (!url) { c.coverState = 'none'; return; }
    c.coverState = 'loading';
    loadCoverCanvas(url).then(canvas => {
      if (!canvas || !this.cases[c.index]) return;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      c.coverTex = tex;
      c.coverTexClones = [];
      for (const mat of c.coverMats || [c.coverMat]) {
        if (!mat) continue;
        const cropY = Number(mat.userData?.coverCropY);
        if (cropY > 0 && cropY < 0.999) {
          /* Aspect-correct cover crop: show full width, trim top/bottom. */
          const cropped = tex.clone();
          cropped.needsUpdate = true;
          cropped.wrapS = THREE.ClampToEdgeWrapping;
          cropped.wrapT = THREE.ClampToEdgeWrapping;
          cropped.repeat.set(1, cropY);
          cropped.offset.set(0, (1 - cropY) / 2);
          mat.map = cropped;
          c.coverTexClones.push(cropped);
        } else {
          mat.map = tex;
        }
        mat.color.set(0xffffff);
        mat.needsUpdate = true;
      }
      c.coverState = 'ready';
      this._syncCase(c);
      this.requestRender();
    }).catch(() => { c.coverState = 'error'; });
  }

  _restoreRow() {
    this.extracting = null;
    this.extractDone = false;
    this.rowHidden = false;
    if (this.rowGroup) for (const child of this.rowGroup.children) child.visible = true;
    if (this.reflectGroup) this.reflectGroup.visible = true;
    if (this.floor) this.floor.visible = true;
    if (this.wall) this.wall.visible = true;
    for (const c of this.cases) {
      c.pull = c.pullTarget;
      c.yawOffset = c.yawTarget;
      this._syncCase(c);
    }
    this.canvas.classList.remove('dragging');
    this.pointerDown = false;
    this.dragging = false;
    this.dragMoved = false;
    this.raf && cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  select(index, { immediate = false } = {}) {
    const n = this.cases.length;
    if (!n) return;
    const idx = clamp(Math.round(index), 0, n - 1);
    if (immediate) this._restoreRow();
    this.targetPos = idx;
    this.selected = idx;
    this.hover = -1;
    if (immediate) {
      this.pos = idx;
      this.camFocus = this.cases[idx].baseX;
      this.lastPickCam = this.camFocus;
      this._applyTargets();
      for (const c of this.cases) {
        c.pull = c.pullTarget;
        c.yawOffset = c.yawTarget;
        this._syncCase(c);
      }
    } else {
      this._applyTargets();
    }
    this.requestRender();
  }

  step(direction) {
    const n = this.cases.length;
    if (!n || this.extracting) return false;
    const next = clamp(Math.round(this.targetPos) + direction, 0, n - 1);
    this.targetPos = next;
    this.selected = next;
    this.hover = -1;
    this._applyTargets();
    this.onHover(-1);
    this.onSelect(next);
    this.requestRender();
    return true;
  }

  scrollBy(delta) {
    const n = this.cases.length;
    if (!n || this.extracting || !this.ready) return;
    this.targetPos = clamp(this.targetPos + delta, 0, n - 1);
    this.selected = clamp(Math.round(this.targetPos), 0, n - 1);
    this.requestRender();
  }

  stop() {
    this.targetPos = clamp(Math.round(this.targetPos), 0, Math.max(0, this.cases.length - 1));
    this.requestRender();
  }

  setHover(index) {
    const next = index == null ? -1 : index;
    if (next === this.hover) return;
    this.hover = this.extracting ? -1 : next;
    this._applyTargets();
    if (this.hover >= 0) this._ensureCover(this.cases[this.hover]);
    this.onHover(this.hover);
    this.requestRender();
  }

  getPos() { return this.targetPos; }

  projectCase(index) {
    const c = this.cases[index];
    if (!c) return null;
    const pull = this.extracting ? c.pull : c.pullTarget;
    const yaw = BASE_YAW + (this.extracting ? c.yawOffset : c.yawTarget);
    const bob = this.extracting ? 0 : (c.pullTarget > 0 ? 0.1 : 0);
    /* Anchor at the far top edge of the pulled case: on a high camera the far
       top edge is the highest point on screen, so the caption floats above it. */
    const lx = CASE_D / 2 + 0.01;
    const ly = CASE_H / 2;
    const wx = c.baseX + lx * Math.cos(yaw);
    const wz = pull - lx * Math.sin(yaw);
    const p = this._v.set(wx, MID_Y + ly + bob, wz);
    this.camera.updateMatrixWorld();
    p.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    const x = rect.left + (p.x * 0.5 + 0.5) * rect.width;
    const y = rect.top + (-p.y * 0.5 + 0.5) * rect.height;
    const width = 40;
    return { x, y, width, height: rect.height * 0.04 };
  }

  _pxPerCase() {
    const rect = this.canvas.getBoundingClientRect();
    this.camera.updateMatrixWorld();
    const a = this._v.set(this.camFocus - SPACING / 2, MID_Y, CASE_D / 2);
    const b = this._v2.set(this.camFocus + SPACING / 2, MID_Y, CASE_D / 2);
    a.project(this.camera);
    b.project(this.camera);
    const px = Math.abs(b.x - a.x) * 0.5 * rect.width;
    return clamp(px, 26, 260);
  }

  _pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    this._ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hits = this._raycaster.intersectObjects(this.hitMeshes, false);
    for (const hit of hits) {
      const idx = hit.object.userData.index;
      if (idx >= 0 && this.cases[idx]?.group.visible) return idx;
    }
    return -1;
  }

  _refreshHover() {
    if (!this.pointer.inside || this.pointerDown || this.dragging || this.extracting) return;
    this.setHover(this._pick(this.pointer.x, this.pointer.y));
  }

  openCase(index) {
    const n = this.cases.length;
    if (!n || this.extracting || this.extractDone || !this.ready) return;
    const idx = clamp(index, 0, n - 1);
    const c = this.cases[idx];
    if (!c) return;
    this._ensureCover(c);
    this.selected = idx;
    this.targetPos = idx;
    this.hover = -1;
    this.onHover(-1);
    this.dragging = false;
    this.dragMoved = false;
    this.pointerDown = false;
    this.canvas.classList.remove('dragging');
    this.extracting = {
      index: idx,
      t: 0,
      notified: false,
      camX0: this.camFocus,
      pull0: c.pull,
      yaw0: c.yawOffset
    };
    this.requestRender();
  }

  _hideRowExcept(index) {
    for (const child of this.rowGroup.children) child.visible = child === this.cases[index].group;
    this.reflectGroup.visible = false;
    if (this.floor) this.floor.visible = false;
    if (this.wall) this.wall.visible = false;
  }

  _bindPointer() {
    const el = this.canvas;
    const stopSnap = () => { clearTimeout(this.snapTimer); this.snapTimer = 0; };
    this._stopSnap = stopSnap;

    el.addEventListener('wheel', event => {
      if (!this.active || this.extracting) return;
      event.preventDefault();
      const raw = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      const px = raw * (event.deltaMode === 1 ? 30 : 1);
      if (Math.abs(px) < 0.4) return;
      this.scrollBy(px / this._pxPerCase());
      stopSnap();
      this.snapTimer = window.setTimeout(() => {
        if (!this.extracting && !this.pointerDown) {
          this.targetPos = clamp(Math.round(this.targetPos), 0, this.cases.length - 1);
          this.requestRender();
        }
      }, 170);
    }, { passive: false });

    el.addEventListener('pointerenter', event => {
      this.pointer.inside = true;
      this.pointer.x = event.clientX;
      this.pointer.y = event.clientY;
    });

    el.addEventListener('pointermove', event => {
      if (!this.active || this.extracting) return;
      this.pointer.inside = true;
      this.pointer.x = event.clientX;
      this.pointer.y = event.clientY;
      if (this.pointerDown) {
        const dx = event.clientX - this.dragStartX;
        if (Math.abs(dx) > 4) this.dragMoved = true;
        if (this.dragMoved) {
          stopSnap();
          this.dragging = true;
          el.classList.add('dragging');
          this.targetPos = clamp(this.dragStartPos - dx / this._pxPerCase(), 0, Math.max(0, this.cases.length - 1));
          this.setHover(-1);
          this.requestRender();
        }
        return;
      }
      const idx = this._pick(event.clientX, event.clientY);
      el.style.cursor = idx >= 0 ? 'pointer' : 'grab';
      this.setHover(idx);
    });

    el.addEventListener('pointerdown', event => {
      if (!this.active || this.extracting || event.button !== 0) return;
      stopSnap();
      this.pointerDown = true;
      this.dragMoved = false;
      this.dragging = false;
      this.dragStartX = event.clientX;
      this.dragStartPos = this.targetPos;
      try { el.setPointerCapture(event.pointerId); } catch {}
    });

    const finish = event => {
      if (!this.pointerDown) return;
      const wasDrag = this.dragMoved;
      this.pointerDown = false;
      this.dragging = false;
      el.classList.remove('dragging');
      try { el.releasePointerCapture(event.pointerId); } catch {}
      if (this.extracting) return;
      if (wasDrag) {
        const snapped = clamp(Math.round(this.targetPos), 0, this.cases.length - 1);
        this.targetPos = snapped;
        this.selected = snapped;
        this.onSelect(snapped);
        this.requestRender();
        return;
      }
      const picked = this._pick(event.clientX, event.clientY);
      const idx = this.hover >= 0 ? this.hover : picked;
      if (idx >= 0) {
        this.setHover(idx);
        this.openCase(idx);
      }
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', () => {
      this.pointerDown = false;
      this.dragging = false;
      el.classList.remove('dragging');
    });
    el.addEventListener('pointerleave', () => {
      this.pointer.inside = false;
      if (!this.pointerDown && !this.extracting) { this.setHover(-1); el.style.cursor = 'grab'; }
    });
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent?.clientWidth || window.innerWidth);
    const h = Math.max(1, parent?.clientHeight || window.innerHeight);
    if (w === this.width && h === this.height) { this.requestRender(); return; }
    this.width = w;
    this.height = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  setActive(active) {
    const next = Boolean(active);
    if (next === this.active) { if (next) this.requestRender(); return; }
    this.active = next;
    if (next) {
      if (this.extracting || this.extractDone) {
        this._restoreRow();
        this.select(this.selected, { immediate: true });
      }
      this.resize();
      this.requestRender();
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  requestRender() {
    if (this.raf || !this.active) return;
    this.raf = requestAnimationFrame(this._tick);
  }

  _updateLights(cx) {
    this.keyLight.position.set(cx + 16, 30, 24);
    this.keyLight.target.position.set(cx, 5.5, 7);
    this.keyLight.target.updateMatrixWorld();
    this.softLight.position.set(cx - 2, 22, 28);
    this.softLight.lookAt(cx, 6.5, 6);
    this.magentaLight.position.set(cx - 17, 10, 18);
    this.doorGlow.position.set(cx + 22, 10, 18);
  }

  _tick = (time) => {
    this.raf = 0;
    if (!this.active) return;
    const dt = Math.min(0.05, this.lastT ? (time - this.lastT) / 1000 : 0.016);
    this.lastT = time;
    let animating = false;

    if (this.extracting) {
      animating = this._stepExtraction(dt);
      this.renderer.render(this.scene, this.camera);
      if (animating) this.requestRender();
      return;
    }

    const n = this.cases.length;
    if (n) {
      const diff = this.targetPos - this.pos;
      if (Math.abs(diff) > 0.0006) {
        this.pos += diff * (1 - Math.exp(-dt * 16));
        animating = true;
      } else {
        this.pos = this.targetPos;
      }
      const focusPos = clamp(this.pos, 0, n - 1);
      const targetFocus = (focusPos - (n - 1) / 2) * SPACING;
      const camDiff = targetFocus - this.camFocus;
      if (Math.abs(camDiff) > 0.0005) {
        this.camFocus += camDiff * (1 - Math.exp(-dt * 16));
        animating = true;
      } else {
        this.camFocus = targetFocus;
      }

      const ease = 1 - Math.exp(-dt * 17);
      for (const c of this.cases) {
        const dp = c.pullTarget - c.pull;
        const dy = c.yawTarget - c.yawOffset;
        if (Math.abs(dp) > 0.0015 || Math.abs(dy) > 0.0006) {
          c.pull += dp * ease;
          c.yawOffset += dy * ease;
          this._syncCase(c);
          animating = true;
        } else if (c.pull !== c.pullTarget || c.yawOffset !== c.yawTarget) {
          c.pull = c.pullTarget;
          c.yawOffset = c.yawTarget;
          this._syncCase(c);
        }
      }
    }

    this.camera.position.set(this.camFocus, CAM_Y, CAM_Z);
    this.camera.lookAt(this.camFocus, LOOK_Y, 0);
    this.camera.updateMatrixWorld();
    this._updateLights(this.camFocus);

    if (Math.abs(this.camFocus - this.lastPickCam) > 0.0008) {
      this.lastPickCam = this.camFocus;
      this._refreshHover();
    }

    this.renderer.render(this.scene, this.camera);
    if (animating) this.requestRender();
  };

  _stepExtraction(dt) {
    const e = this.extracting;
    const c = this.cases[e.index];
    if (!e || !c) return false;
    e.t = Math.min(EXTRACT_TOTAL, e.t + dt);
    const t = e.t;

    /* 1 — slide the case straight off the shelf towards the viewer. */
    const kPull = easeOutCubic(clamp(t / PULL_T, 0, 1));
    c.pull = e.pull0 + (PULL_OUT - e.pull0) * kPull;

    /* 2 — once it is clear of the row, hide everything else and turn it to face you. */
    if (t >= PULL_T && !this.rowHidden) {
      this._hideRowExcept(e.index);
      this.rowHidden = true;
    }
    const kTurn = easeInOutCubic(clamp((t - PULL_T) / TURN_T, 0, 1));
    const finalYaw = -BASE_YAW + PRES_YAW;
    c.yawOffset = e.yaw0 + (finalYaw - e.yaw0) * kTurn;

    /* Camera glides from the close shelf view to the presentation framing. */
    const cx = e.camX0 + (c.baseX - e.camX0) * easeOutCubic(clamp(t / 0.34, 0, 1));
    const kCam = easeInOutCubic(clamp((t - 0.08) / 0.92, 0, 1));
    const camZ = CAM_Z + (PRES_Z - CAM_Z) * kCam;
    const camY = CAM_Y + (PRES_Y - CAM_Y) * kCam;
    const lookY = LOOK_Y + (PRES_LOOK_Y - LOOK_Y) * kCam;
    const lookX = cx + PRES_LOOK_DX * kCam;
    const lookZ = c.pull * kCam;
    this.camera.position.set(cx, camY, camZ);
    this.camera.lookAt(lookX, lookY, lookZ);
    this.camera.updateMatrixWorld();
    this._updateLights(cx);

    this._syncCase(c);
    if (c.coverState === 'idle') this._ensureCover(c);

    if (t >= EXTRACT_TOTAL - 0.0001) {
      c.pull = PULL_OUT;
      c.yawOffset = finalYaw;
      this.camera.position.set(c.baseX, PRES_Y, PRES_Z);
      this.camera.lookAt(c.baseX + PRES_LOOK_DX, PRES_LOOK_Y, PULL_OUT);
      this.camera.updateMatrixWorld();
      this._syncCase(c);
      if (!e.notified) {
        e.notified = true;
        this.extractDone = true;
        this.onOpen(c.index);
      }
      return false;
    }
    return true;
  }

  dispose() {
    clearTimeout(this.snapTimer);
    window.removeEventListener('resize', this._onResize);
    this.resizeObserver?.disconnect?.();
    if (this.raf) cancelAnimationFrame(this.raf);
    this._disposeRow();
    for (const mat of Object.values(this.shellShared?.mats || {})) mat.dispose?.();
    for (const geo of Object.values(this.shellShared?.geo || {})) geo.dispose?.();
    Object.values(this.geo || {}).forEach(geo => geo.dispose?.());
    Object.values(this.mat || {}).forEach(mat => mat.dispose?.());
    this.environmentTarget?.dispose?.();
    this.paperGrain?.dispose?.();
    this.renderer?.dispose?.();
  }
}
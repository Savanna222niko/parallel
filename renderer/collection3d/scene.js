import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LeafThroughObject } from 'leafthrough';
import { frontCanvas, backCanvas, mediumCanvas, bookletCanvases, textureFromCanvas, imageCanvas, canvas2d, goldDataCanvas } from './textures.js';
import { buildCaseShell, clearPlastic, clearEdge, CASE, COVER, BOOKLET } from './case-shell.js';
import { referenceSpecFor } from './reference-specs.js';

const MAX_LID = Math.PI * 0.96;
const OPEN_LID = Math.PI * 0.88;
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const tmpVector = new THREE.Vector3();
const tmpQuaternion = new THREE.Quaternion();

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

function cssHex(value, fallback) {
  const parsed = parseInt(String(value || '').replace('#', ''), 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function obiStyle(spec) {
  return spec?.materials?.obiStyle || {
    color: '#141312',
    edge: '#0c0b0b',
    ink: '#efe7d8',
    accent: '#b89b63',
    vertical: `${spec?.artist || ''} ${spec?.album || ''}`.trim(),
    small: '',
    frontRatio: 0.3
  };
}

function drawVerticalText(ctx, text, x, top, bottom, size, weight = 500, family = '"Songti SC", "STSong", "SimSun", serif') {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return;
  const hasCjk = token => /[\u3400-\u9fff]/.test(token);
  const gap = size * 0.42;
  ctx.save();
  ctx.font = `${weight} ${size}px ${family}`;
  const spans = tokens.map(token => hasCjk(token)
    ? Array.from(token).length * size * 1.12
    : ctx.measureText(token).width + size * 0.3);
  const total = spans.reduce((sum, span) => sum + span, 0) + gap * (tokens.length - 1);
  let cursor = top + Math.max(0, ((bottom - top) - total) / 2);
  tokens.forEach((token, index) => {
    if (hasCjk(token)) {
      const chars = Array.from(token);
      const step = size * 1.12;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      chars.forEach((char, charIndex) => ctx.fillText(char, x, cursor + charIndex * step + step * 0.5));
    } else {
      /* Latin words and years are turned 90 degrees on real OBI strips
         instead of stacking one letter per line. */
      ctx.save();
      ctx.translate(x - size * 0.32, cursor + size * 0.08);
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

/* Slipcase spine print for reference editions: plain paper edge with the
   title set vertically, coloured from the actual outer sleeve, not a
   fabricated label/logo. */
export function slipcaseSpineCanvas(album, spec) {
  const cfg = spec?.materials?.slipcaseSpine || {};
  const base = cfg.color || '#151413';
  const ink = cfg.ink || '#ece4d6';
  const accent = cfg.accent || '#8d7c63';
  const canvas = canvas2d(180, 2048, base);
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(68, 110, 44, 8);
  ctx.fillRect(68, 1930, 44, 8);
  ctx.globalAlpha = 1;
  ctx.fillStyle = ink;
  const chars = Array.from(`${album?.artist || ''} ${album?.name || ''}`.trim());
  const step = Math.min(96, 1360 / Math.max(chars.length, 1));
  const start = 1024 - step * (chars.length - 1) / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '500 62px "KaiTi", "STKaiti", "Songti SC", serif';
  chars.forEach((char, index) => {
    if (char.trim()) ctx.fillText(char, 90, start + index * step);
  });
  ctx.restore();
  return canvas;
}

export function obiBandCanvas(album, spec, forSpine = false) {
  const style = obiStyle(spec);
  const W = forSpine ? 180 : 360;
  const H = forSpine ? 2048 : 1340;
  const canvas = canvas2d(W, H, style.color || '#141312');
  const ctx = canvas.getContext('2d');
  const edgeW = forSpine ? 30 : 56;
  ctx.fillStyle = style.edge || '#0c0b0b';
  ctx.fillRect(0, 0, edgeW, H);
  ctx.strokeStyle = 'rgba(255,255,255,.045)';
  ctx.lineWidth = 1;
  for (let x = edgeW + 14; x < W; x += 18) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  ctx.fillStyle = style.accent || '#b89b63';
  if (forSpine) {
    ctx.fillRect(72, 96, 36, 120);
    ctx.fillRect(72, H - 250, 36, 10);
    ctx.fillRect(72, H - 228, 36, 10);
    ctx.fillStyle = style.ink || '#efe7d8';
    drawVerticalText(ctx, style.vertical, 102, 330, H - 330, 56, 500);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 24px "Segoe UI", sans-serif';
    ctx.fillStyle = style.accent || '#b89b63';
    ctx.fillText(String(style.year || ''), 102, H - 160);
    return canvas;
  }
  ctx.fillRect(edgeW + 34, 84, 44, 9);
  ctx.fillStyle = style.ink || '#efe7d8';
  drawVerticalText(ctx, style.vertical, W * 0.59, 190, H - 280, 58, 500);
  ctx.fillStyle = style.accent || '#b89b63';
  ctx.fillRect(edgeW + 34, H - 238, W - edgeW - 68, 4);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '600 26px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = style.ink || '#efe7d8';
  ctx.fillText(String(style.year || ''), edgeW + 34, H - 188);
  ctx.font = '500 17px "Segoe UI", sans-serif';
  ctx.fillStyle = style.accent || '#b89b63';
  const small = String(style.small || '').toUpperCase();
  const rows = small.length > 26 ? [small.slice(0, 26), small.slice(26).trim()] : [small];
  rows.forEach((row, index) => ctx.fillText(row, edgeW + 34, H - 146 + index * 26));
  return canvas;
}

async function loadAlbumLyrics(album) {
  const tracks = album?.tracks || [];
  const inline = tracks.map(track => (track && track.lrc ? String(track.lrc) : ''));
  const api = window.api;
  if (!api?.fetchLyrics || !tracks.length) return inline;
  const jobs = tracks.slice(0, 24).map((track, index) => {
    if (inline[index]) return Promise.resolve(inline[index]);
    if (!track || !track.title) return Promise.resolve('');
    return Promise.resolve(api.fetchLyrics({
      id: track.id,
      title: track.title,
      artist: track.artist || album.artist,
      album: track.album || album.name,
      duration: track.duration
    })).then(res => (res && res.lrc ? String(res.lrc) : '')).catch(() => '');
  });
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), 1600));
  const all = Promise.all(jobs).catch(() => inline);
  const result = await Promise.race([all, timeout]);
  return result || inline;
}

/* Exterior shell comes from the shared jewel-case module so the shelf and the
   focus view are literally the same model. Clear polycarbonate, not smoke. */
function physicalPlastic(opacity = 0.3) {
  return clearPlastic(opacity);
}

function edgePlastic() {
  return clearEdge();
}

function rounded(width, height, depth, radius = 0.08) {
  return new RoundedBoxGeometry(width, height, depth, 3, radius);
}

function makeMesh(geometry, material, parent, part = '') {
  const object = new THREE.Mesh(geometry, material);
  object.castShadow = true;
  object.receiveShadow = true;
  if (part) object.userData.part = part;
  parent.add(object);
  return object;
}

function ringGeometry(inner, outer, segments = 192) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    positions.push(c * inner, s * inner, 0, c * outer, s * outer, 0);
    normals.push(0, 0, 1, 0, 0, 1);
    uvs.push(c * inner / 12 + 0.5, s * inner / 12 + 0.5, c * outer / 12 + 0.5, s * outer / 12 + 0.5);
    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/* 彩虹反光（衍射虹彩）暂时全部关闭：盘面只保留银白镜面高光与透明聚碳酸酯质感。
   恢复时把这里改回 true，并把下面 spectrum / iridescence 分支与盘缘 iridescence 一并恢复即可。 */
const DISC_RAINBOW_ENABLED = false;

function diffractionMaterial() {
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xdde7f2,
    metalness: 0.42,
    roughness: 0.1,
    transparent: true,
    opacity: 0.62,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    side: THREE.DoubleSide,
    envMapIntensity: 2.4,
    depthWrite: false
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDiscLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDiscLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDiscLocal;')
      .replace('#include <opaque_fragment>', `
        float radius = length(vDiscLocal.xy);
        float theta = atan(vDiscLocal.y, vDiscLocal.x);
        vec3 nrm = normalize(normal);
        vec3 viewDir = normalize(vViewPosition);
        float grazing = pow(1.0 - abs(dot(nrm, viewDir)), 1.35);
        float grooves = 0.94 + 0.06 * sin(radius * 1320.0);
        /* 无虹彩：只保留对置的窄光扇作为银色镜面反光的强弱变化 */
        float tilt = nrm.x * 0.9 + nrm.y * 0.58;
        float ang = theta + tilt + 0.62;
        float fanA = pow(abs(sin(ang)), 11.0);
        float fanB = pow(abs(sin(ang * 2.0 + 0.72)), 17.0) * 0.62;
        float fire = clamp(fanA + fanB, 0.0, 1.0);
        /* 透明聚碳酸酯的银白镜面底色 + 斜向窄高光 + 光扇银光 */
        vec3 reflDir = reflect(-viewDir, nrm);
        float streak = pow(max(dot(reflDir, normalize(vec3(0.27, 0.36, 1.0))), 0.0), 46.0);
        float rim = smoothstep(4.75, 6.0, radius);
        vec3 silver = vec3(0.64, 0.70, 0.78) * (0.38 + grazing * 0.9)
          + vec3(1.0, 0.985, 0.955) * (streak * 0.78 + fire * (0.26 + grazing * 0.22))
          + vec3(0.86, 0.93, 1.0) * rim * (0.1 + grazing * 0.34);
        outgoingLight = silver * grooves;
        diffuseColor.a = clamp(opacity * (0.46 + grazing * 0.62 + fire * 0.24), 0.0, 0.82);
        #include <opaque_fragment>
      `);
  };
  material.customProgramCacheKey = () => 'parallel-disc-diffraction-v5-silver-only';
  return material;
}

function disposeObject(object) {
  if (!object) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  object.traverse(child => {
    if (child.geometry) geometries.add(child.geometry);
    const list = Array.isArray(child.material) ? child.material : (child.material ? [child.material] : []);
    list.forEach(material => {
      materials.add(material);
      Object.values(material).forEach(value => { if (value?.isTexture) textures.add(value); });
    });
  });
  geometries.forEach(geometry => geometry.dispose());
  textures.forEach(texture => texture.dispose());
  materials.forEach(material => material.dispose());
  object.removeFromParent();
}

export class PhysicalCDScene {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.ready = false;
    this.active = false;
    this.album = null;
    this.manifest = null;
    this.albumToken = 0;
    this.lidOpen = 0;
    this.lidTarget = 0;
    this.lidVelocity = 0;
    this.openZoom = 1;
    this.interaction = '';
    this.discState = 'seated';
    this.discBaseQuat = new THREE.Quaternion();
    this.discHover = { x: 0, y: 0, tx: 0, ty: 0, active: false };
    this.discAngular = { x: 0, y: 0 };
    this.discInertia = false;
    this.launch = null;
    this.bookletState = 'stored';
    this.bookletPage = 0;
    this.booklet = null;
    this.bookletPages = [];
    this.tweens = [];
    this.abort = new AbortController();
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.dragPlane = new THREE.Plane();
    this.dragOffset = new THREE.Vector3();
    this.lastPointer = { x: 0, y: 0, time: 0 };
    this.lastStateKey = '';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 300);
    this.camera.position.set(6.1, 1.6, 32.2);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.72;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x000000, 0);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environmentTarget = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.environmentTarget.texture;
    this.scene.environmentIntensity = 0.17;
    room.dispose();
    pmrem.dispose();

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0.35, -0.1, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = false;
    this.controls.minDistance = 19;
    this.controls.maxDistance = 48;
    this.controls.minPolarAngle = Math.PI * 0.18;
    this.controls.maxPolarAngle = Math.PI * 0.74;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.update();
    this.controls.saveState();
    this.controls.addEventListener('change', () => this.requestRender());

    this.addStudio();
    this.bindInput();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement);
    this.resize();
    this.lastFrame = performance.now();
    this.frame = 0;
  }

  addStudio() {
    const hemisphere = new THREE.HemisphereLight(0xd6c3cb, 0x070506, 0.16);
    this.scene.add(hemisphere);
    // low warm key from upper-left, the same direction as the shelf photograph's pink light
    const key = new THREE.DirectionalLight(0xffd2d0, 0.6);
    key.position.set(-11, 14, 18);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -24;
    key.shadow.camera.right = 24;
    key.shadow.camera.top = 24;
    key.shadow.camera.bottom = -24;
    key.shadow.normalBias = 0.03;
    key.shadow.bias = -0.0004;
    if ('radius' in key.shadow) key.shadow.radius = 4;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xd06a90, 0.28);
    rim.position.set(-17, 2, 3);
    this.scene.add(rim);
    const backRim = new THREE.DirectionalLight(0xffd0c6, 0.1);
    backRim.position.set(11, 6, -12);
    this.scene.add(backRim);
    const fill = new THREE.DirectionalLight(0x9a8c94, 0.05);
    fill.position.set(14, 1, 18);
    this.scene.add(fill);
    const ground = makeMesh(new THREE.PlaneGeometry(160, 160), new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.3 }), this.scene);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -6.43;
    ground.receiveShadow = true;
    ground.castShadow = false;
    ground.visible = false;
    this.ground = ground;
  }

  resize() {
    const parent = this.canvas.parentElement;
    const width = Math.max(1, parent.clientWidth);
    const height = Math.max(1, parent.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    /* setSize 会清空绘制缓冲：交接滑屏时场景已暂停（active=false），这里补画一帧冻结画面，
       否则 Collection 那一屏会变成空黑底 */
    if (this.active) this.requestRender();
    if (!this.active && this.ready && this.scene && this.camera) {
      try { this.renderer.render(this.scene, this.camera); } catch {}
    }
  }

  async setAlbum(album, manifest) {
    const token = ++this.albumToken;
    this.ready = false;
    this.album = album;
    this.manifest = manifest;
    this.spec = referenceSpecFor(album);
    this.resetParts();
    this.callbacks.onBusy?.(true);
    try {
      const slipFront = this.spec?.packaging === 'slipcase-jewel';
      const [cover, slipCover, back, medium, spine, tray] = await Promise.all([
        frontCanvas(album, manifest),
        slipFront ? frontCanvas(album, manifest, 1400, 1240) : Promise.resolve(null),
        backCanvas(album, manifest),
        mediumCanvas(manifest, album),
        manifest?.assets?.spine?.exists ? imageCanvas(manifest.assets.spine.displayUrl, 512, 1024, true, '#ddd').catch(() => null) : null,
        manifest?.assets?.tray?.exists ? imageCanvas(manifest.assets.tray.displayUrl, 1200, 1100, true, '#222').catch(() => null) : null
      ]);
      if (token !== this.albumToken) return;
      this.coverCanvas = cover;
      this.slipcaseFrontCanvas = slipCover;
      this.backCanvas = back;
      this.mediumCanvas = medium;
      this.spineCanvas = spine;
      this.trayCanvas = tray;
      this.buildCase();
      this.buildDisc();
      const lyricsByTrack = await loadAlbumLyrics(album);
      if (token !== this.albumToken) return;
      this.bookletPages = await bookletCanvases(album, manifest, cover, lyricsByTrack);
      if (token !== this.albumToken) return;
      this.ready = true;
      this.callbacks.onReady?.();
      this.emitState(true);
    } finally {
      if (token === this.albumToken) this.callbacks.onBusy?.(false);
    }
  }

  resetParts() {
    this.interaction = '';
    this.controls.enabled = true;
    this.tweens = [];
    this.destroyBooklet();
    disposeObject(this.caseRoot);
    disposeObject(this.disc);
    this.caseRoot = null;
    this.disc = null;
    this.slipcase = null;
    this.obi = null;
    this.packProgress = 0;
    this.innerCover = null;
    this.slipcaseFrontCanvas = null;
    this.bookletProxy = null;
    this.bookletPages = [];
    this.lidOpen = this.lidTarget = this.lidVelocity = 0;
    this.discState = 'seated';
    this.discHover = { x: 0, y: 0, tx: 0, ty: 0, active: false };
    this.discAngular = { x: 0, y: 0 };
    this.discInertia = false;
    this.launch = null;
    this.bookletState = 'stored';
    this.bookletPage = 0;
  }

  buildCase() {
    disposeObject(this.caseRoot);
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const backTexture = textureFromCanvas(this.backCanvas, anisotropy);
    const coverTexture = textureFromCanvas(this.coverCanvas, anisotropy);

    /* Same outer shell geometry + materials as the shelf archive. */
    const clearTrayCase = !!this.spec?.clearTray;
    const shell = buildCaseShell({ coverTexture, backTexture, backPaperVisible: !clearTrayCase });
    const { root, base: shellBase, lid } = shell;
    /* Mark shell groups so clicking the closed cover picks the lid (not the
       booklet proxy hidden behind it), while the tray/body stays orbit-only. */
    shellBase.userData.part = 'case';
    lid.userData.part = 'lid';
    root.name = this.spec ? `Reference build — ${this.spec.id}` : 'Physical Jewel Case — shared shell';
    this.scene.add(root);
    this.caseRoot = root;
    this.base = shellBase;
    this.lid = lid;
    this.innerCover = shell.innerCover || null;

    const halfW = CASE.width / 2;
    const trayMaterial = clearTrayCase
      ? new THREE.MeshPhysicalMaterial({ color: 0xcfc8bd, roughness: 0.16, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.12, envMapIntensity: 0.8, transparent: true, opacity: 0.11, depthWrite: false })
      : new THREE.MeshPhysicalMaterial({ color: 0x0f0d0f, roughness: 0.6, metalness: 0.04, clearcoat: 0.12, clearcoatRoughness: 0.4, envMapIntensity: 0.32 });
    const tray = makeMesh(rounded(CASE.width - 0.34, CASE.height - 0.36, 0.25, 0.12), trayMaterial, this.base, 'case');
    tray.position.z = -0.22;
    if (this.trayCanvas && !clearTrayCase) {
      const trayTexture = textureFromCanvas(this.trayCanvas, anisotropy);
      const trayPaper = makeMesh(new THREE.PlaneGeometry(CASE.width - 0.62, CASE.height - 0.68), new THREE.MeshStandardMaterial({ map: trayTexture, roughness: 0.8, side: THREE.DoubleSide }), this.base, 'case');
      trayPaper.position.z = -0.082;
    }
    const seat = makeMesh(new THREE.RingGeometry(0.83, 6.02, 160), new THREE.MeshStandardMaterial({ color: clearTrayCase ? 0xbcb5aa : 0x0b0a0c, roughness: 0.5, side: THREE.DoubleSide, transparent: true, opacity: clearTrayCase ? 0.08 : (this.trayCanvas ? 0.18 : 1) }), this.base, 'case');
    seat.position.z = -0.075;
    const outerSeat = makeMesh(new THREE.TorusGeometry(6.01, 0.055, 10, 160), trayMaterial.clone(), this.base, 'case');
    outerSeat.position.z = -0.02;

    const hub = new THREE.Group();
    hub.position.z = 0.075;
    this.base.add(hub);
    this.hub = hub;
    const hubMaterial = clearTrayCase
      ? new THREE.MeshPhysicalMaterial({ color: 0xe6e0d4, roughness: 0.2, clearcoat: 0.55, clearcoatRoughness: 0.18, transparent: true, opacity: 0.5, envMapIntensity: 0.85 })
      : new THREE.MeshPhysicalMaterial({ color: 0x3e3338, roughness: 0.34, clearcoat: 0.32, clearcoatRoughness: 0.3, transparent: true, opacity: 0.62, envMapIntensity: 0.32 });
    const center = makeMesh(new THREE.CylinderGeometry(0.72, 0.78, 0.26, 48), hubMaterial, hub, 'case');
    center.rotation.x = Math.PI / 2;
    for (let i = 0; i < 8; i += 1) {
      const angle = i / 8 * Math.PI * 2;
      const tooth = makeMesh(rounded(0.16, 0.44, 0.24, 0.035), hubMaterial.clone(), hub, 'case');
      tooth.position.set(Math.cos(angle) * 0.72, Math.sin(angle) * 0.72, 0.08);
      tooth.rotation.z = angle - Math.PI / 2;
    }

    /* Square 120 × 120 mm booklet held behind the lid clips. The landscape
       front print is centre-cropped to square for the booklet proxy so the
       artwork is not squashed. */
    const bookletTexture = coverTexture.clone();
    bookletTexture.needsUpdate = true;
    bookletTexture.wrapS = THREE.ClampToEdgeWrapping;
    bookletTexture.wrapT = THREE.ClampToEdgeWrapping;
    const bookletCrop = COVER.height / COVER.width;
    bookletTexture.repeat.set(bookletCrop, 1);
    bookletTexture.offset.set((1 - bookletCrop) / 2, 0);
    const bookletMaterial = new THREE.MeshStandardMaterial({ map: bookletTexture, roughness: 0.94, side: THREE.DoubleSide });
    const proxy = makeMesh(rounded(BOOKLET.width, BOOKLET.height, 0.11, 0.025), bookletMaterial, lid, 'booklet');
    proxy.position.set(halfW, 0, -0.19);
    proxy.visible = true;
    this.bookletProxy = proxy;

    const spineTexture = textureFromCanvas(
      this.spineCanvas || slipcaseSpineCanvas(this.album, this.spec || {}),
      anisotropy
    );
    const spineMaterial = new THREE.MeshStandardMaterial({ color: spineTexture ? 0xffffff : 0x292a28, map: spineTexture, roughness: 0.82, side: THREE.DoubleSide });
    /* Only the left side wall carries a printed spine label; the right side
       is the clear opening edge with no text. Added to the un-scaled root so
       its width covers the thin case depth rather than the compressed shell. */
    const spine = makeMesh(new THREE.PlaneGeometry(CASE.thickness * 0.9, CASE.height - 0.58), spineMaterial, root, 'case');
    spine.position.set(-halfW + 0.02, 0, -0.01);
    spine.rotation.y = -Math.PI / 2;
    /* 太平盛世实拍：单侧黑脊标从书脊折进背面右缘（从背面看），
       在透明托盘下露出一条窄黑带，与正面封底不是同一张纸。 */
    if (this.spec?.clearTray) {
      const backSpine = makeMesh(new THREE.PlaneGeometry(1.06, CASE.height - 0.36), spineMaterial, root, 'case');
      backSpine.position.set(-halfW + 0.58, 0, -0.265);
      backSpine.rotation.y = Math.PI;
    }

    /* Edition-specific outer packaging. Only the sleeve type listed in the
       reference spec is built; no album silently falls back to another one. */
    const packaging = this.spec?.packaging || 'jewel';
    if (packaging === 'slipcase-jewel') {
      this.buildSlipcase({ root, coverTexture, backTexture, anisotropy });
    } else if (packaging === 'obi-jewel') {
      this.buildObi({ root, anisotropy });
    }

    root.rotation.set(-0.03, 0.085, 0);
    this.scene.updateMatrixWorld(true);
  }

  /* Hollow printed art-paper slipcase around the jewel case: fully printed
     front/back/left spine, open on the right so the case can slide out.
     Some editions add a dark bottom band (e.g. 11月的萧邦 outer box). */
  buildSlipcase({ root, coverTexture, backTexture, anisotropy }) {
    const dims = this.spec?.dimensions?.slipcase?.value || {};
    /* Reference dims describe the printed sleeve upright; rotate the sleeve
       into the same landscape orientation as the case inside it. */
    const w = Math.max(Number(dims.height) || CASE.width + 0.4, CASE.width + 0.25);
    const h = Math.max(Number(dims.width) || CASE.height + 0.42, CASE.height + 0.25);
    const d = Math.max(Number(dims.depth) || CASE.thickness + 0.26, CASE.thickness + 0.22);
    const group = new THREE.Group();
    group.name = 'Printed paper slipcase';

    const bandCfg = this.spec?.materials?.slipcaseBand;
    const slipCoverCanvas = this.slipcaseFrontCanvas || this.coverCanvas;
    let frontMap;
    if (bandCfg && slipCoverCanvas) {
      const canvas = canvas2d(1400, 1240, '#111');
      const ctx = canvas.getContext('2d');
      ctx.drawImage(slipCoverCanvas, 0, 0, 1400, 1240);
      const bandH = Math.round(1240 * clamp(Number(bandCfg.heightRatio) || 0.3, 0.16, 0.42));
      const top = 1240 - bandH;
      ctx.fillStyle = bandCfg.color || '#18151a';
      ctx.fillRect(0, top, 1400, bandH);
      ctx.fillStyle = bandCfg.accent || '#b78b73';
      ctx.fillRect(0, top, 1400, 4);
      ctx.fillStyle = bandCfg.ink || '#f1ebdf';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `italic 600 ${Math.round(bandH * 0.36)}px Georgia, "Times New Roman", serif`;
      ctx.fillText(bandCfg.title || '', 700, top + bandH * 0.33);
      ctx.font = `500 ${Math.round(bandH * 0.115)}px "Songti SC", "STSong", "SimSun", serif`;
      ctx.fillText(bandCfg.subtitle || '', 700, top + bandH * 0.64);
      ctx.font = '500 22px "Segoe UI", sans-serif';
      ctx.fillStyle = bandCfg.accent || '#b78b73';
      ctx.fillText(String(bandCfg.small || '').toUpperCase(), 700, top + bandH * 0.855);
      frontMap = textureFromCanvas(canvas, anisotropy);
    } else if (slipCoverCanvas) {
      frontMap = slipCoverCanvas === this.coverCanvas
        ? coverTexture.clone()
        : textureFromCanvas(slipCoverCanvas, anisotropy);
      frontMap.needsUpdate = true;
    } else {
      frontMap = coverTexture.clone();
      frontMap.needsUpdate = true;
    }
    const backMap = backTexture.clone();
    backMap.needsUpdate = true;
    const paper = (map, color = 0xffffff) => new THREE.MeshStandardMaterial({
      map: map || null,
      color,
      roughness: 0.9,
      metalness: 0,
      envMapIntensity: 0.2,
      side: THREE.DoubleSide
    });
    const spineCfg = this.spec?.materials?.slipcaseSpine || {};
    const edgeHex = cssHex(spineCfg.spineColor || spineCfg.archive, 0x2a2622);
    const edgeMat = paper(null, edgeHex);
    const liningMat = paper(null, new THREE.Color(edgeHex).multiplyScalar(0.72).getHex());
    const rimHex = new THREE.Color(edgeHex).lerp(new THREE.Color(0xb7ab97), 0.44).getHex();
    const rimMat = paper(null, rimHex);
    const frontMat = paper(frontMap, 0xf3efe8);
    const backMat = paper(backMap, 0xf3efe8);

    const addPanel = (geometry, material, x, y, z, rx = 0, ry = 0, part = 'lid') => {
      const panel = makeMesh(geometry, material, group, part);
      panel.position.set(x, y, z);
      panel.rotation.set(rx, ry, 0);
      panel.receiveShadow = true;
      return panel;
    };

    addPanel(new THREE.PlaneGeometry(w, h), frontMat, 0, 0, d / 2, 0, 0);
    addPanel(new THREE.PlaneGeometry(w, h), liningMat, 0, 0, d / 2 - 0.012, 0, Math.PI);
    addPanel(new THREE.PlaneGeometry(w, h), backMat, 0, 0, -d / 2, 0, Math.PI);
    addPanel(new THREE.PlaneGeometry(w, h), liningMat, 0, 0, -d / 2 + 0.012, 0, 0);

    const spineMap = textureFromCanvas(slipcaseSpineCanvas(this.album, this.spec), anisotropy);
    addPanel(new THREE.PlaneGeometry(d, h), paper(spineMap, 0xffffff), -w / 2, 0, 0, 0, -Math.PI / 2);
    addPanel(new THREE.PlaneGeometry(w, d), edgeMat, 0, h / 2, 0, -Math.PI / 2, 0, 'slipcase');
    addPanel(new THREE.PlaneGeometry(w, d), edgeMat, 0, -h / 2, 0, Math.PI / 2, 0, 'slipcase');

    /* Slim folded paper edge around the printed front, so the closed sleeve
       reads as a physical box even when viewed nearly straight on. */
    const rimT = 0.04;
    const rimD = 0.026;
    const rimZ = d / 2;
    addPanel(new THREE.BoxGeometry(w + 0.008, rimT, rimD), rimMat, 0, h / 2 - rimT / 2, rimZ);
    addPanel(new THREE.BoxGeometry(w + 0.008, rimT, rimD), rimMat, 0, -h / 2 + rimT / 2, rimZ);
    addPanel(new THREE.BoxGeometry(rimT, h - rimT * 2, rimD), rimMat, -w / 2 + rimT / 2, 0, rimZ);
    addPanel(new THREE.BoxGeometry(rimT, h - rimT * 2, rimD), rimMat, w / 2 - rimT / 2, 0, rimZ);

    group.visible = true;
    root.add(group);
    this.slipcase = group;
  }

  /* Wrap-around OBI paper band around the left spine: narrow front/back
     strips plus a full spine panel. It slides clear before the case opens. */
  buildObi({ root, anisotropy }) {
    const style = obiStyle(this.spec);
    const frontRatio = clamp(Number(style.frontRatio) || 0.3, 0.22, 0.38);
    /* Narrow OBI strip relative to the landscape case height (≈3.2 cm). */
    const bw = clamp(CASE.height * frontRatio * 0.86, 2.8, 3.6);
    const bh = CASE.height + 0.015;
    const bd = CASE.thickness + 0.025;
    const group = new THREE.Group();
    group.name = 'Wrap-around OBI band';

    const frontMap = textureFromCanvas(obiBandCanvas(this.album, this.spec, false), anisotropy);
    const spineMap = textureFromCanvas(obiBandCanvas(this.album, this.spec, true), anisotropy);
    const bandMat = map => new THREE.MeshStandardMaterial({
      map,
      roughness: 0.86,
      metalness: 0,
      envMapIntensity: 0.22,
      side: THREE.DoubleSide
    });

    const addPanel = (geometry, material, x, y, z, ry = 0) => {
      const panel = makeMesh(geometry, material, group, 'lid');
      panel.position.set(x, y, z);
      panel.rotation.y = ry;
      panel.receiveShadow = true;
      return panel;
    };

    const stripMat = bandMat(frontMap);
    const x = -CASE.width / 2 + bw / 2;
    addPanel(new THREE.PlaneGeometry(bw, bh), stripMat, x, 0, bd / 2, 0);
    addPanel(new THREE.PlaneGeometry(bw, bh), stripMat, x, 0, -bd / 2, Math.PI);
    addPanel(new THREE.PlaneGeometry(bd, bh), bandMat(spineMap), -CASE.width / 2 - 0.016, 0, 0, -Math.PI / 2);

    group.visible = true;
    root.add(group);
    this.obi = group;
  }

  buildDisc() {
    disposeObject(this.disc);
    const group = new THREE.Group();
    group.name = 'Independent 120 mm compact disc';
    this.scene.add(group);
    this.disc = group;
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const labelTexture = textureFromCanvas(this.mediumCanvas, anisotropy);
    const hasMediumPrint = !!this.manifest?.assets?.medium?.exists;
    const fullPrint = !!this.mediumCanvas?.__opaquePrint;
    const labelMaterial = new THREE.MeshPhysicalMaterial({
      map: labelTexture,
      color: 0xffffff,
      transparent: !fullPrint,
      opacity: fullPrint ? 1 : (hasMediumPrint ? 0.58 : 0.62),
      roughness: fullPrint ? 0.42 : 0.24,
      metalness: fullPrint ? 0.06 : 0.1,
      clearcoat: fullPrint ? 0.28 : 0.85,
      clearcoatRoughness: fullPrint ? 0.34 : 0.1,
      envMapIntensity: fullPrint ? 0.7 : 1.15,
      side: THREE.DoubleSide,
      depthWrite: fullPrint
    });
    const printed = makeMesh(ringGeometry(1.48, 5.99), labelMaterial, group, 'disc');
    printed.position.z = 0.045;
    /* 太平盛世实拍：透明托盘从背面能看到裸金数据面；满印黑盘只做正面，
       背面由这张独立金镜面层承担，避免从盒背看到黑色盘背。 */
    if (this.spec?.goldDataBack) {
      const goldTexture = textureFromCanvas(goldDataCanvas(), anisotropy);
      const goldMaterial = new THREE.MeshBasicMaterial({
        map: goldTexture,
        toneMapped: false,
        side: THREE.DoubleSide
      });
      const data = makeMesh(ringGeometry(1.48, 5.995), goldMaterial, group, 'disc');
      data.position.z = -0.052;
      data.rotation.y = Math.PI;
    }
    /* 不透明满印盘面（白底/黑底印刷、或透明聚碳酸酯银镜盘）不再在背后叠默认的镭射衍射盘：
       满印盘只保留自己的盘面，否则默认盘会从内圈/印刷透区里露出来，出现两层盘面冲突。 */
    if (!fullPrint) {
      const data = makeMesh(ringGeometry(0.77, 6.0), diffractionMaterial(), group, 'disc');
      data.position.z = -0.045;
    }
    const edge = makeMesh(new THREE.TorusGeometry(5.985, 0.045, 10, 192), new THREE.MeshPhysicalMaterial({
      color: 0xf2f8ff,
      metalness: 0.18,
      roughness: 0.05,
      transparent: true,
      opacity: 0.42,
      clearcoat: 1.0,
      envMapIntensity: 2.4,
      depthWrite: false
    }), group, 'disc');
    edge.position.z = 0;
    for (const radius of [0.77, 1.48, 5.72]) {
      const ring = makeMesh(new THREE.TorusGeometry(radius, radius === 5.72 ? 0.025 : 0.045, 8, 128), new THREE.MeshPhysicalMaterial({
        color: 0xf4f8ff,
        metalness: 0.2,
        roughness: 0.08,
        transparent: true,
        opacity: radius === 5.72 ? 0.36 : 0.52,
        clearcoat: 1.0,
        depthWrite: false
      }), group, 'disc');
      ring.position.z = 0.052;
    }
    const innerHole = makeMesh(new THREE.TorusGeometry(0.765, 0.035, 8, 96), physicalPlastic(0.55), group, 'disc');
    innerHole.position.z = 0;
    this.syncDiscToHub(true);
  }

  syncDiscToHub(updateMatrix = false) {
    if (!this.disc || !this.hub) return;
    this.hub.updateWorldMatrix(true, false);
    this.hub.getWorldPosition(this.disc.position);
    this.hub.getWorldQuaternion(this.disc.quaternion);
    this.disc.position.z += 0.12;
    if (updateMatrix) this.disc.updateMatrixWorld(true);
  }

  setActive(active) {
    const next = Boolean(active);
    if (next === this.active) {
      if (next) {
        this.resize();
        this.lastFrame = performance.now();
        this.requestRender();
      }
      return;
    }
    this.active = next;
    if (next) {
      this.resize();
      this.lastFrame = performance.now();
      if (this.bookletState === 'out' && this.booklet) this.booklet.enabled = true;
      this.requestRender();
    } else {
      if (this.frame) cancelAnimationFrame(this.frame);
      this.frame = 0;
      if (this.booklet) this.booklet.enabled = false;
    }
  }

  /* 按需渲染：静止时只保留最后一帧，不再每帧重画整个 3D 场景与阴影；
     交互、转场和动画期间由 tick 自己继续排下一帧。 */
  requestRender() {
    if (!this.active || this.frame) return;
    this.frame = requestAnimationFrame(time => this.tick(time));
  }

  resetCamera() {
    this.controls.reset();
    const openRatio = clamp(this.lidOpen / OPEN_LID, 0, 1);
    this.openZoom = 1 + openRatio * 0.34;
    const rootX = this.caseRoot ? this.caseRoot.position.x : 0;
    const baseTarget = { x: 0.2 - rootX * 0.16, y: 0.05, z: 0 };
    const baseOffset = { x: 7, y: 1.8, z: 31.4 };
    this.controls.target.set(baseTarget.x, baseTarget.y, baseTarget.z);
    this.camera.position.set(
      baseTarget.x + baseOffset.x * this.openZoom,
      baseTarget.y + baseOffset.y * this.openZoom,
      baseTarget.z + baseOffset.z * this.openZoom
    );
    this.controls.update();
    this.requestRender();
  }

  /* Leave the observation state cleanly: everything returns and the lid closes. */
  stowAll() {
    this.tweens = [];
    this.launch = null;
    if (this.booklet) { this.destroyBooklet(); if (this.bookletProxy) this.bookletProxy.visible = true; }
    this.bookletState = 'stored';
    this.bookletPage = 0;
    if (this.disc) {
      this.discState = 'seated';
      this.disc.visible = true;
      this.discHover.active = false;
      this.discHover.tx = 0;
      this.discHover.ty = 0;
      this.discInertia = false;
      this.discAngular.x = 0;
      this.discAngular.y = 0;
      this.syncDiscToHub(true);
    }
    this.pendingDiscReturn = false;
    this.interaction = '';
    this.lidTarget = 0;
    this.lidOpen = 0;
    this.lidVelocity = 0;
    this.openZoom = 1;
    this.controls.enabled = true;
    this.emitState(true);
  }

  toggleLid() {
    if (this.lidTarget > 0.5 && (this.discState !== 'seated' || this.bookletState !== 'stored')) return false;
    this.lidTarget = this.lidTarget > 0.5 ? 0 : OPEN_LID;
    this.emitState(true);
    return true;
  }

  openLid() { this.lidTarget = OPEN_LID; this.emitState(true); }
  closeLid() {
    if (this.discState !== 'seated' || this.bookletState !== 'stored') return false;
    this.lidTarget = 0;
    this.emitState(true);
    return true;
  }

  takeDisc() {
    if (!this.ready || !this.disc || this.discState !== 'seated' || this.lidOpen < 0.65) return false;
    this.discState = 'free';
    this.disc.position.add(this.camera.getWorldDirection(tmpVector).multiplyScalar(-1.8));
    this.discBaseQuat.copy(this.disc.quaternion);
    this.discHover.tx = 0;
    this.discHover.ty = 0;
    this.discHover.active = false;
    this.discAngular.x = 0;
    this.discAngular.y = 0;
    this.discInertia = false;
    this.emitState(true);
    return true;
  }

  flipDisc() {
    if (!this.disc || this.discState === 'seated' || this.discState === 'returning' || this.discState === 'launching') return;
    const from = this.disc.quaternion.clone();
    const to = from.clone().multiply(tmpQuaternion.setFromAxisAngle(X_AXIS, Math.PI));
    this.addTween(0.42, t => this.disc.quaternion.slerpQuaternions(from, to, easeOutCubic(t)), () => {
      this.discBaseQuat.copy(this.disc.quaternion);
    });
    this.discState = 'free';
  }

  /* Double-click on the loose disc: let it leave the tray, then hand the same disc over to the
     single-album immersive view while it is still visibly falling. */
  launchDisc() {
    if (!this.ready || !this.disc || this.discState !== 'free' || this.launch) return false;
    this.discState = 'launching';
    this.interaction = '';
    this.dragMoved = false;
    this.discHover.active = false;
    this.discInertia = false;
    this.controls.enabled = false;
    this.canvas.style.cursor = 'default';
    this.launch = {
      start: performance.now(),
      discStart: this.disc.position.clone(),
      discQuat: this.disc.quaternion.clone(),
      cameraStart: this.camera.position.clone(),
      targetStart: this.controls.target.clone(),
      prevAngle: null,
      prevAngleTime: 0,
      spinRate: 0,
      done: false
    };
    this.emitState(true);
    return true;
  }

  /* In-plane screen rotation (deg) of the disc face, used to keep the 2D handoff seamless. */
  discScreenAngle(rect) {
    const cam = this.camera;
    const world = tmpVector.copy(this.disc.position);
    this.disc.getWorldPosition(world);
    const quat = new THREE.Quaternion();
    this.disc.getWorldQuaternion(quat);
    const p0 = world.clone().project(cam);
    const edge = world.clone().add(new THREE.Vector3(1, 0, 0).applyQuaternion(quat).multiplyScalar(6)).project(cam);
    return Math.atan2(-(edge.y - p0.y) * 0.5 * rect.height, (edge.x - p0.x) * 0.5 * rect.width) * 180 / Math.PI;
  }

  /* Current disc pose in viewport (CSS px) for the 2D flow-view handoff. */
  captureLaunchHandoff(t) {
    const cam = this.camera;
    cam.updateMatrixWorld(true);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const rect = this.canvas.getBoundingClientRect();
    const world = new THREE.Vector3();
    this.disc.getWorldPosition(world);
    const project = point => {
      const p = point.clone().project(cam);
      return [rect.left + (p.x * 0.5 + 0.5) * rect.width, rect.top + (-p.y * 0.5 + 0.5) * rect.height];
    };
    const [x, y] = project(world);
    const camRight = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const camUp = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const radius = 6.0;
    const [rx, ry] = project(world.clone().addScaledVector(camRight, radius));
    const [ux, uy] = project(world.clone().addScaledVector(camUp, radius));
    const pxRadius = Math.max(10, (Math.hypot(rx - x, ry - y) + Math.hypot(ux - x, uy - y)) / 2);
    const [ux0, uy0] = project(world.clone().addScaledVector(camUp, 1));
    const pxPerUnit = Math.max(1, Math.hypot(ux0 - x, uy0 - y));
    let spin = this.launch?.spinRate || 0;
    if (!Number.isFinite(spin) || Math.abs(spin) < 30) spin = 150;
    return {
      x, y, radius: pxRadius,
      angle: this.discScreenAngle(rect),
      spin,
      /* 与 stepLaunch 的 3D 重力保持一致（这里给 2D 段的下坠初速度） */
      vy: 14 * t * pxPerUnit,
      viewport: [window.innerWidth, window.innerHeight]
    };
  }

  stepLaunch(time) {
    if (!this.launch || this.launch.done) return;
    const launch = this.launch;
    const t = Math.max(0, (time - launch.start) / 1000);
    const GRAVITY = 14;
    const drop = 0.5 * GRAVITY * t * t;
    const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
    const follow = drop * 0.34 * smooth(0.55, 1.3, t);
    this.disc.position.copy(launch.discStart);
    this.disc.position.y -= drop;
    /* In-plane spin only (the disc keeps facing the viewer, like it slipped straight out of the tray)
       plus a faint wobble, so the projected silhouette stays an almost perfect circle and the 2D
       continuation can pick up the exact same pose without any shape pop. */
    const spinQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), t * 3.4);
    const wobble = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(t * 17) * 0.035, Math.cos(t * 13) * 0.03, 0, 'XYZ'));
    this.disc.quaternion.copy(launch.discQuat).multiply(spinQ).multiply(wobble);
    this.camera.position.copy(launch.cameraStart);
    this.camera.position.y -= follow;
    this.controls.target.copy(launch.targetStart);
    this.controls.target.y -= follow;
    this.camera.lookAt(this.controls.target);

    /* Track in-plane spin rate across the first frames so the 2D disc keeps the same rotation. */
    const rect = this.canvas.getBoundingClientRect();
    const angleNow = this.discScreenAngle(rect);
    if (launch.prevAngle != null) {
      let delta = angleNow - launch.prevAngle;
      while (delta > 180) delta -= 360;
      while (delta < -180) delta += 360;
      const dtAngle = (time - launch.prevAngleTime) / 1000;
      if (dtAngle > 0.004) {
        const rate = clamp(delta / dtAngle, -420, 420);
        launch.spinRate = launch.spinRate ? launch.spinRate * 0.55 + rate * 0.45 : rate;
      }
    }
    launch.prevAngle = angleNow;
    launch.prevAngleTime = time;

    /* Hand off after the disc has visibly left the tray; the flow view continues the same fall. */
    const HANDOFF_T = 0.18;
    if (t >= HANDOFF_T) {
      launch.done = true;
      const handoff = this.captureLaunchHandoff(t);
      /* Leave the 3D disc out of the frozen frame: the live 2D disc takes its exact place. */
      this.disc.visible = false;
      this.discState = 'launched';
      this.emitState(true);
      this.callbacks.onDiscDrop?.(this.album, handoff);
    }
  }

  returnDisc() {
    if (!this.disc || this.discState === 'seated' || this.discState === 'returning' || this.discState === 'launching' || this.discState === 'launched') return;
    if (this.lidOpen < 0.85) {
      this.pendingDiscReturn = true;
      this.openLid();
      return;
    }
    const fromPosition = this.disc.position.clone();
    const fromQuaternion = this.disc.quaternion.clone();
    this.discState = 'returning';
    this.addTween(0.48, t => {
      const eased = easeOutCubic(t);
      const targetPosition = this.hub.getWorldPosition(new THREE.Vector3());
      const targetQuaternion = this.hub.getWorldQuaternion(new THREE.Quaternion());
      this.disc.position.lerpVectors(fromPosition, targetPosition, eased);
      this.disc.quaternion.slerpQuaternions(fromQuaternion, targetQuaternion, eased);
    }, () => {
      this.discState = 'seated';
      this.syncDiscToHub(true);
      this.emitState(true);
    });
  }

  async takeBooklet() {
    if (!this.ready || this.bookletState !== 'stored' || !this.bookletPages.length || this.lidOpen < 0.7) return false;
    this.bookletState = 'taking';
    this.scene.updateMatrixWorld(true);
    const startPosition = this.bookletProxy.getWorldPosition(new THREE.Vector3());
    const startQuaternion = this.bookletProxy.getWorldQuaternion(new THREE.Quaternion());
    this.bookletProxy.visible = false;
    const booklet = new LeafThroughObject(
      { renderer: this.renderer, camera: this.camera, domElement: this.canvas },
      {
        pages: this.bookletPages,
        layout: 'spread',
        pageAspect: 1,
        preload: true,
        paper: { grain: true, grainStrength: 0.1, roughness: 0.76, metalness: 0.02, sheetGap: 0.0007 },
        lighting: { shadows: false, ambient: { intensity: 0.74 }, sun: { intensity: 0.95 } },
        motion: { speed: 1, curl: 1, hoverLift: 0.02 },
        interaction: { drag: true, click: true, hold: true, hover: true, keyboard: false },
        onPageChange: detail => {
          this.bookletPage = detail.page || 0;
          this.emitState(true);
        }
      }
    );
    this.booklet = booklet;
    booklet.enabled = false;
    this.scene.add(booklet);
    booklet.scale.setScalar(0.1);
    booklet.position.copy(startPosition);
    booklet.quaternion.copy(startQuaternion);
    /* A real CD booklet is a 12 cm square, matching the disc diameter. */
    const BOOKLET_SCALE = 12;
    const targetPosition = new THREE.Vector3(1.6, -0.15, 8.2);
    const targetQuaternion = this.camera.quaternion.clone();
    this.addTween(0.52, t => {
      const eased = easeOutCubic(t);
      booklet.position.lerpVectors(startPosition, targetPosition, eased);
      booklet.quaternion.slerpQuaternions(startQuaternion, targetQuaternion, eased);
      booklet.scale.setScalar(0.1 + eased * (BOOKLET_SCALE - 0.1));
    }, () => {
      this.bookletState = 'out';
      booklet.enabled = this.active;
      /* 取出后直接翻开到第一组真实内页（而非停在封面）；用户仍可继续翻页。 */
      if (booklet.page === 0) booklet.goTo(1, { animate: false });
      this.bookletPage = booklet.page || 0;
      this.emitState(true);
    });
    this.emitState(true);
    return true;
  }

  returnBooklet() {
    if (!this.booklet || this.bookletState === 'stored' || this.bookletState === 'returning') return;
    this.bookletState = 'returning';
    this.booklet.enabled = false;
    const booklet = this.booklet;
    const fromPosition = booklet.position.clone();
    const fromQuaternion = booklet.quaternion.clone();
    const fromScale = booklet.scale.x;
    this.scene.updateMatrixWorld(true);
    const targetPosition = this.bookletProxy.getWorldPosition(new THREE.Vector3());
    const targetQuaternion = this.bookletProxy.getWorldQuaternion(new THREE.Quaternion());
    this.addTween(0.48, t => {
      const eased = easeOutCubic(t);
      booklet.position.lerpVectors(fromPosition, targetPosition, eased);
      booklet.quaternion.slerpQuaternions(fromQuaternion, targetQuaternion, eased);
      booklet.scale.setScalar(Math.max(0.05, fromScale * (1 - eased)));
    }, () => {
      this.destroyBooklet();
      this.bookletProxy.visible = true;
      this.bookletState = 'stored';
      this.bookletPage = 0;
      this.emitState(true);
    });
  }

  destroyBooklet() {
    if (!this.booklet) return;
    try { this.booklet.dispose(); } catch {}
    this.booklet = null;
  }

  addTween(duration, update, complete) {
    this.tweens.push({ start: performance.now(), duration: duration * 1000, update, complete });
  }

  pointerFromEvent(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  intersections(objects) {
    return this.raycaster.intersectObjects(objects.filter(Boolean), true);
  }

  hitPart(event) {
    this.pointerFromEvent(event);
    if (this.booklet && this.bookletState === 'out' && this.booklet.covers(event.clientX, event.clientY)) {
      return { part: 'pages', hit: null };
    }
    const candidates = [this.disc, this.caseRoot];
    const hits = this.intersections(candidates);
    for (const hit of hits) {
      let object = hit.object;
      while (object) {
        if (object.userData?.part) return { part: object.userData.part, hit };
        object = object.parent;
      }
    }
    return null;
  }

  bindInput() {
    const signal = this.abort.signal;
    this.canvas.addEventListener('contextmenu', event => event.preventDefault(), { signal });
    this.canvas.addEventListener('pointerdown', event => {
      if (!this.ready || event.button > 1) return;
      const result = this.hitPart(event);
      this.lastPointer = { x: event.clientX, y: event.clientY, time: performance.now() };
      if (result?.part === 'pages') {
        this.interaction = 'pages';
        this.controls.enabled = false;
        if (this.booklet) this.booklet.enabled = true;
        return;
      }
      if (!result || !['lid', 'disc', 'booklet'].includes(result.part)) {
        this.controls.enabled = true;
        return;
      }
      if (result.part === 'disc' && this.lidOpen < 0.65 && this.discState === 'seated') return;
      if (result.part === 'booklet' && this.lidOpen < 0.7) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.controls.enabled = false;
      if (this.booklet) this.booklet.enabled = false;
      this.interaction = result.part;
      this.dragStart = { x: event.clientX, y: event.clientY, lid: this.lidOpen };
      this.dragMoved = false;
      try { this.canvas.setPointerCapture?.(event.pointerId); } catch {}
      if (result.part === 'lid') this.lidVelocity = 0;
      if (result.part === 'disc') {
        if (this.discState === 'returning' || this.discState === 'launching' || this.discState === 'launched' || (this.discState === 'seated' && !this.takeDisc())) {
          this.interaction = '';
          this.controls.enabled = true;
          return;
        }
        this.discHover.active = false;
        this.discHover.x = 0;
        this.discHover.y = 0;
        this.discInertia = false;
        this.discAngular.x = 0;
        this.discAngular.y = 0;
      }
      this.canvas.style.cursor = 'grabbing';
      this.requestRender();
    }, { capture: true, signal });

    window.addEventListener('pointermove', event => {
      if (!this.interaction) {
        if (!this.ready || !this.active) return;
        const result = this.hitPart(event);
        if (this.discState === 'free') this.updateDiscHover(event);
        else {
          this.discHover.active = false;
          this.discHover.tx = 0;
          this.discHover.ty = 0;
        }
        this.canvas.style.cursor = result?.part === 'booklet' || result?.part === 'pages' ? 'pointer' : (result?.part === 'disc' || result?.part === 'lid' ? 'grab' : 'grab');
        this.requestRender();
        return;
      }
      if (this.interaction === 'pages') return;
      if (!['lid', 'disc', 'booklet'].includes(this.interaction)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const dx = event.clientX - this.dragStart.x;
      const dy = event.clientY - this.dragStart.y;
      if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
      if (this.interaction === 'lid') {
        const previous = this.lidOpen;
        this.lidOpen = clamp(this.dragStart.lid - dx * 0.008 + dy * 0.0015, 0, MAX_LID);
        const now = performance.now();
        const dt = Math.max(0.008, (now - this.lastPointer.time) / 1000);
        this.lidVelocity = (this.lidOpen - previous) / dt;
        this.lastPointer = { x: event.clientX, y: event.clientY, time: now };
      } else if (this.interaction === 'disc') {
        const now = performance.now();
        const dt = Math.max(0.008, (now - this.lastPointer.time) / 1000);
        const incX = event.clientX - this.lastPointer.x;
        const incY = event.clientY - this.lastPointer.y;
        const rotateX = incY * 0.0095;
        const rotateY = incX * 0.0115;
        this.rotateDiscBy(rotateX, rotateY);
        this.discAngular.x = clamp(rotateX / dt, -7, 7);
        this.discAngular.y = clamp(rotateY / dt, -8, 8);
        this.lastPointer = { x: event.clientX, y: event.clientY, time: now };
      }
      this.requestRender();
    }, { capture: true, signal });

    this.canvas.addEventListener('pointerleave', () => {
      if (this.discState === 'free' && this.interaction !== 'disc') {
        this.discHover.active = false;
        this.discHover.tx = 0;
        this.discHover.ty = 0;
        this.requestRender();
      }
    }, { signal });

    const release = event => {
      const interaction = this.interaction;
      if (!interaction) return;
      if (interaction === 'pages') {
        this.interaction = '';
        this.controls.enabled = true;
        return;
      }
      if (!['lid', 'disc', 'booklet'].includes(interaction)) return;
      event.stopImmediatePropagation();
      this.interaction = '';
      this.controls.enabled = true;
      this.canvas.style.cursor = 'grab';
      if (this.booklet && this.bookletState === 'out') this.booklet.enabled = true;
      if (interaction === 'lid') {
        if (!this.dragMoved) this.toggleLid();
        else {
          const projected = this.lidOpen + this.lidVelocity * 0.08;
          this.lidTarget = projected > 0.72 ? OPEN_LID : 0;
          this.lidVelocity *= 0.16;
        }
      } else if (interaction === 'disc') {
        if (this.dragMoved) {
          this.lastDiscDragAt = performance.now();
          this.discInertia = true;
        }
        this.discBaseQuat.copy(this.disc.quaternion);
      } else if (interaction === 'booklet' && !this.dragMoved) this.takeBooklet();
      this.emitState(true);
    };
    window.addEventListener('pointerup', release, { capture: true, signal });
    window.addEventListener('pointercancel', release, { capture: true, signal });
    this.canvas.addEventListener('dblclick', event => {
      const result = this.hitPart(event);
      if (result?.part === 'disc' && this.discState === 'free') {
        if (performance.now() - (this.lastDiscDragAt || 0) < 320) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.launchDisc();
      }
    }, { capture: true, signal });
  }

  rotateDiscBy(rotateX, rotateY) {
    if (!this.disc) return;
    tmpQuaternion.setFromEuler(new THREE.Euler(rotateX, rotateY, 0, 'XYZ'));
    this.disc.quaternion.premultiply(tmpQuaternion).normalize();
  }

  updateDiscHover(event) {
    if (!this.disc || !this.camera) return;
    const rect = this.canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const centerWorld = this.disc.getWorldPosition(new THREE.Vector3());
    const projected = centerWorld.clone().project(this.camera);
    const cx = rect.left + (projected.x * 0.5 + 0.5) * rect.width;
    const cy = rect.top + (-projected.y * 0.5 + 0.5) * rect.height;
    const rightWorld = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(6);
    const edge = centerWorld.add(rightWorld).project(this.camera);
    const radiusPx = Math.max(120, Math.abs((edge.x - projected.x) * 0.5 * rect.width));
    const nx = clamp((event.clientX - cx) / radiusPx, -1.4, 1.4);
    const ny = clamp((event.clientY - cy) / radiusPx, -1.4, 1.4);
    this.discHover.active = true;
    this.discHover.tx = clamp(ny * 0.26, -0.34, 0.34);
    this.discHover.ty = clamp(nx * 0.34, -0.44, 0.44);
  }

  emitState(force = false) {
    const state = this.getState();
    const key = `${Math.round(state.lidDegrees / 2)}|${state.discState}|${state.bookletState}|${state.bookletPage}|${state.ready}`;
    if (force || key !== this.lastStateKey) {
      this.lastStateKey = key;
      this.callbacks.onState?.(state);
    }
    if (force) this.requestRender();
  }

  getState() {
    return {
      ready: this.ready,
      renderer: 'Three.js / WebGL',
      lidDegrees: Math.round(this.lidOpen * 180 / Math.PI),
      lidTargetDegrees: Math.round(this.lidTarget * 180 / Math.PI),
      discState: this.discState,
      bookletState: this.bookletState,
      bookletPage: this.bookletPage,
      bookletPages: this.bookletPages.length,
      leafThrough: Boolean(this.booklet),
      packaging: this.spec?.packaging || 'jewel',
      specId: this.spec?.id || '',
      album: this.album?.name || ''
    };
  }

  tick(time) {
    this.frame = 0;
    if (!this.active) return;
    const dt = Math.min(0.035, Math.max(0.001, (time - this.lastFrame) / 1000));
    this.lastFrame = time;
    let animating = false;
    const launching = !!this.launch && !this.launch.done;
    if (launching) { animating = true; this.stepLaunch(time); }
    const hasOuter = !!(this.slipcase || this.obi);
    if (hasOuter && !launching) {
      const packBefore = this.packProgress || 0;
      /* Physical unpacking sequence: the OBI band slides down along the spine
         (or the printed slipcase slides off toward its open side) BEFORE the
         lid starts to open. Once removed it stays off while this album is
         open in Focus. */
      if (this.lidTarget > 0.5 && this.interaction !== 'lid') {
        this.packProgress = Math.min(1, (this.packProgress || 0) + dt / 0.72);
        if (this.packProgress < 1) {
          if (this.lidOpen < 0.02) { this.lidOpen = 0; this.lidVelocity = 0; }
        }
      }
      /* 封皮拆下后保持拆下状态：合盖不会自动把 OBI / 纸套重新包回去，
         这样合盖转到背面才能看到裸盒的黑脊标与金色数据面。重新进入 Focus
         时由 resetParts() 复位。 */
      if (Math.abs((this.packProgress || 0) - packBefore) > 1e-6) animating = true;
      const slide = easeOutCubic(clamp(this.packProgress || 0, 0, 1));
      for (const outer of [this.slipcase, this.obi]) {
        if (!outer) continue;
        if (outer === this.obi) {
          /* Wrap-around OBI: straight down the spine axis, kept intact. */
          outer.position.x = 0;
          outer.position.y = -slide * (CASE.height + 1.8);
          outer.position.z = slide * 0.1;
        } else {
          /* Open-ended paper sleeve: slide off sideways along the case width. */
          outer.position.x = -slide * (CASE.width + 2.4);
          outer.position.y = 0;
          outer.position.z = 0;
        }
        outer.visible = slide < 0.998;
      }
    }
    if (this.interaction !== 'lid') {
      const outerLocked = hasOuter && !launching && this.lidTarget > 0.5 && (this.packProgress || 0) < 1;
      if (!outerLocked) {
        const acceleration = (this.lidTarget - this.lidOpen) * 78 - this.lidVelocity * 14;
        this.lidVelocity += acceleration * dt;
        this.lidOpen = clamp(this.lidOpen + this.lidVelocity * dt, 0, MAX_LID);
        if (this.lidOpen === 0 || this.lidOpen === MAX_LID) this.lidVelocity *= 0.3;
      }
      if (Math.abs(this.lidTarget - this.lidOpen) > 0.0008 || Math.abs(this.lidVelocity) > 0.01) animating = true;
    }
    if (this.lid) this.lid.rotation.y = -this.lidOpen;
    if (this.innerCover && this.caseRoot && this.spec?.clearTray) {
      /* The inside liner and stored booklet proxy face the tray. When the
         closed case is inspected from the back they would otherwise show the
         front artwork through the clear tray instead of the real gold data
         side of the disc. */
      const fromBack = this.camera.position.z < this.caseRoot.position.z;
      const hideFromBack = fromBack && this.lidOpen < 0.25;
      this.innerCover.visible = !hideFromBack;
      if (this.bookletProxy && this.bookletState === 'stored') this.bookletProxy.visible = !hideFromBack;
    }
    if (this.caseRoot && !launching) {
      const openRatio = clamp(this.lidOpen / OPEN_LID, 0, 1);
      const targetX = openRatio * 6.9;
      const rootBefore = this.caseRoot.position.x;
      this.caseRoot.position.x += (targetX - this.caseRoot.position.x) * Math.min(1, dt * 8);
      if (Math.abs(this.caseRoot.position.x - rootBefore) > 1e-5) animating = true;
      const followX = 0.2 - this.caseRoot.position.x * 0.16;
      const panX = followX - this.controls.target.x;
      if (Math.abs(panX) > 0.0001) {
        this.controls.target.x = followX;
        this.camera.position.x += panX;
      }
      const desiredZoom = 1 + openRatio * 0.34;
      const zoomBefore = this.openZoom;
      const offset = this.camera.position.clone().sub(this.controls.target);
      offset.multiplyScalar(desiredZoom / this.openZoom);
      this.camera.position.copy(this.controls.target).add(offset);
      this.openZoom = desiredZoom;
      if (Math.abs(desiredZoom - zoomBefore) > 1e-6) animating = true;
    }
    if (this.pendingDiscReturn) animating = true;
    if (this.pendingDiscReturn && this.lidOpen > 0.9) {
      this.pendingDiscReturn = false;
      this.returnDisc();
    }
    if (this.discState === 'seated') this.syncDiscToHub();
    if (this.disc && this.discState === 'free') { animating = true; this.updateFreeDisc(dt); }
    if (this.tweens.length) animating = true;
    for (let i = this.tweens.length - 1; i >= 0; i -= 1) {
      const tween = this.tweens[i];
      const progress = clamp((time - tween.start) / tween.duration, 0, 1);
      tween.update(progress);
      if (progress >= 1) {
        this.tweens.splice(i, 1);
        tween.complete?.();
      }
    }
    if (this.booklet) { animating = true; this.booklet.tick(time); }
    if (!launching) {
      const px = this.camera.position.x, py = this.camera.position.y, pz = this.camera.position.z;
      const qx = this.camera.quaternion.x, qy = this.camera.quaternion.y, qz = this.camera.quaternion.z, qw = this.camera.quaternion.w;
      const tx = this.controls.target.x, ty = this.controls.target.y, tz = this.controls.target.z;
      this.controls.update();
      if (Math.abs(this.camera.position.x - px) > 1e-5 || Math.abs(this.camera.position.y - py) > 1e-5 || Math.abs(this.camera.position.z - pz) > 1e-5
        || Math.abs(this.camera.quaternion.x - qx) > 1e-5 || Math.abs(this.camera.quaternion.y - qy) > 1e-5
        || Math.abs(this.camera.quaternion.z - qz) > 1e-5 || Math.abs(this.camera.quaternion.w - qw) > 1e-5
        || Math.abs(this.controls.target.x - tx) > 1e-5 || Math.abs(this.controls.target.y - ty) > 1e-5 || Math.abs(this.controls.target.z - tz) > 1e-5) {
        animating = true;
      }
    }
    this.renderer.render(this.scene, this.camera);
    this.emitState();
    if (animating) this.requestRender();
  }

  updateFreeDisc(dt) {
    if (this.discInertia && this.interaction !== 'disc') {
      const speed = Math.hypot(this.discAngular.x, this.discAngular.y);
      if (speed > 0.02) {
        this.rotateDiscBy(this.discAngular.x * dt, this.discAngular.y * dt);
        const decay = Math.exp(-dt * 2.8);
        this.discAngular.x *= decay;
        this.discAngular.y *= decay;
        this.discBaseQuat.copy(this.disc.quaternion);
      } else {
        this.discInertia = false;
        this.discAngular.x = 0;
        this.discAngular.y = 0;
      }
    }
    if (this.interaction === 'disc') return;
    const targetX = this.discHover.active ? this.discHover.tx : 0;
    const targetY = this.discHover.active ? this.discHover.ty : 0;
    const follow = Math.min(1, dt * 9);
    this.discHover.x += (targetX - this.discHover.x) * follow;
    this.discHover.y += (targetY - this.discHover.y) * follow;
    if (Math.abs(this.discHover.x) < 0.0005 && Math.abs(this.discHover.y) < 0.0005) {
      if (!this.discInertia) this.disc.quaternion.copy(this.discBaseQuat);
      return;
    }
    const hoverQuat = tmpQuaternion.setFromEuler(new THREE.Euler(this.discHover.x, this.discHover.y, 0, 'XYZ'));
    const targetQuat = new THREE.Quaternion().multiplyQuaternions(hoverQuat, this.discBaseQuat);
    this.disc.quaternion.slerp(targetQuat, Math.min(1, dt * 12));
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.abort.abort();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.destroyBooklet();
    disposeObject(this.caseRoot);
    disposeObject(this.disc);
    disposeObject(this.ground);
    this.environmentTarget.dispose();
    this.renderer.dispose();
  }
}

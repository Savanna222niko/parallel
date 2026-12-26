import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* One jewel-case shell shared by the shelf (Collection) and the focus view.
   Landscape presentation: 142 mm wide × 125 mm tall × 9 mm thick, front
   faces +Z. The outer case is a landscape rectangle; the printed front insert
   is a 131 × 119 mm landscape print covering the face except for a narrow
   clear spine/hinge strip on the left — the extra left part carries no album
   image. The 120 mm disc and square booklet sit inside; the printed spine
   label runs down the left side only (the right edge is the clear opening).
   The back tray card is a 138 × 120.5 mm near-full sheet. The shelf uses the
   lite variant: one closed clear polycarbonate shell with the dark tray inset
   inside, the printed inserts and paper edges visible from above — no hinged
   lid or interior, so the row stays light while every shelf case is a closed
   object and the hand-off to Focus is continuous. */

export const CASE = { width: 14.2, height: 12.5, thickness: 0.9 };
export const COVER = { width: 13.1, height: 11.9 };
export const BACK_COVER = { width: 13.8, height: 12.05 };
export const BOOKLET = { width: 12.0, height: 12.0 };
/* Front print sits flush to the right clear rim, leaving one narrow strip on
   the left for the hinge/spine — not a symmetric pair of empty bands. */
export const COVER_X = (CASE.width - COVER.width) / 2 - 0.04;
/* The full Focus shell is authored around a 1.22 cm deep outer envelope; it is
   compressed to CASE.thickness so the bare case stays slim while slipcases and
   OBI bands (added outside this wrapper) remain slightly thicker. */
export const FULL_SHELL_DEPTH = 1.22;

/* Clear polycarbonate for the hinged lid: almost no colour and very low
   opacity so the printed cover stays crisp. */
export function clearPlastic(opacity = 0.12) {
  return new THREE.MeshPhysicalMaterial({
    color: 0x8f8680,
    metalness: 0,
    roughness: 0.1,
    transparent: true,
    opacity,
    clearcoat: 0.9,
    clearcoatRoughness: 0.07,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 0.32
  });
}

export function clearEdge() {
  return new THREE.MeshPhysicalMaterial({
    color: 0x9a918b,
    metalness: 0.04,
    roughness: 0.18,
    transparent: true,
    opacity: 0.2,
    clearcoat: 0.8,
    clearcoatRoughness: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 0.4
  });
}

/* Smoked polycarbonate body: a closed, solid jewel-case block with a soft
   polished rim instead of stacked transparent layers. */
export function smokedCase() {
  return new THREE.MeshPhysicalMaterial({
    color: 0x1a1718,
    metalness: 0.03,
    roughness: 0.22,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    envMapIntensity: 0.68
  });
}

/* Shelf jewel case: one closed clear polycarbonate shell with the dark tray
   sitting inside it. Front-face culling keeps it to a single plastic surface
   per case, so rows never accumulate stacked pale rails. */
export function clearJewelShell() {
  return new THREE.MeshPhysicalMaterial({
    color: 0xb0a59c,
    metalness: 0,
    roughness: 0.06,
    transparent: true,
    opacity: 0.18,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    envMapIntensity: 0.85,
    side: THREE.FrontSide,
    depthWrite: false
  });
}

export function jewelTray() {
  return new THREE.MeshStandardMaterial({
    color: 0x100e0f,
    metalness: 0.02,
    roughness: 0.68,
    envMapIntensity: 0.16
  });
}

export function paperEdge(color = 0xcfc6b8) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness: 0,
    roughness: 0.88,
    envMapIntensity: 0.12
  });
}

export function rounded(width, height, depth, radius = 0.08) {
  return new RoundedBoxGeometry(width, height, depth, 3, radius);
}

function mesh(geometry, material, parent) {
  const object = new THREE.Mesh(geometry, material);
  parent.add(object);
  return object;
}

export function buildCaseShell({ coverMaterial = null, coverTexture = null, backMaterial = null, backTexture = null, shared = null, lite = false, backPaperVisible = true } = {}) {
  const geoCache = shared?.geo || null;
  const mats = shared?.mats || null;
  const g = (key, factory) => {
    if (!geoCache) return factory();
    if (!geoCache[key]) geoCache[key] = factory();
    return geoCache[key];
  };

  const root = new THREE.Group();
  const base = new THREE.Group();
  const shellWrap = new THREE.Group();
  shellWrap.scale.z = lite ? 1 : CASE.thickness / FULL_SHELL_DEPTH;
  root.add(shellWrap);
  shellWrap.add(base);

  const coverMat = coverMaterial || new THREE.MeshPhysicalMaterial({
    map: coverTexture || null,
    color: coverTexture ? 0xffffff : 0x151310,
    roughness: 0.74,
    metalness: 0,
    clearcoat: 0.06,
    clearcoatRoughness: 0.5,
    envMapIntensity: 0.32,
    side: THREE.FrontSide
  });

  if (lite) {
    /* One closed clear shell, the black tray inside, and the printed inserts.
       No extra frames or stacked clear panels: the rounded shell itself is the
       clear plastic rim, the inset tray gives the top / fore-edge real depth,
       and two thin paper-edge strips show the front / back inserts from above. */
    const shellMat = mats?.body || clearJewelShell();
    const trayMat = mats?.tray || jewelTray();
    const edgeLight = mats?.edgeLight || paperEdge(0xcfc6b8);
    const edgeDark = mats?.edgeDark || paperEdge(0x272322);
    const shellGeo = g('shelfBody', () => rounded(CASE.width, CASE.height, CASE.thickness, 0.075));
    const trayGeo = g('shelfCore', () => rounded(CASE.width - 0.6, CASE.height - 0.6, 0.72, 0.055));
    const edgeGeo = g('shelfPaperEdge', () => new THREE.BoxGeometry(COVER.width - 0.08, 0.02, 0.04));
    const backEdgeGeo = g('shelfBackPaperEdge', () => new THREE.BoxGeometry(BACK_COVER.width - 0.08, 0.02, 0.04));

    const core = mesh(trayGeo, trayMat, base);
    core.position.z = -0.015;

    const lid = new THREE.Group();
    root.add(lid);
    const cover = mesh(g('cover', () => new THREE.PlaneGeometry(COVER.width, COVER.height)), coverMat, lid);
    cover.position.set(COVER_X, 0, CASE.thickness / 2 - 0.055);

    const backMat = mats?.backPaper || new THREE.MeshStandardMaterial({
      color: 0x151213, metalness: 0, roughness: 0.88, envMapIntensity: 0.12, side: THREE.DoubleSide
    });
    const backPaper = mesh(g('backPaper', () => new THREE.PlaneGeometry(BACK_COVER.width, BACK_COVER.height)), backMat, base);
    backPaper.position.set(0, 0, -(CASE.thickness / 2 - 0.055));
    backPaper.rotation.y = Math.PI;
    backPaper.visible = backPaperVisible;

    const coverEdge = mesh(edgeGeo, edgeLight, base);
    coverEdge.position.set(COVER_X, COVER.height / 2 - 0.01, CASE.thickness / 2 - 0.06);
    const backEdge = mesh(backEdgeGeo, edgeDark, base);
    backEdge.position.set(0, BACK_COVER.height / 2 - 0.01, -(CASE.thickness / 2 - 0.06));

    const body = mesh(shellGeo, shellMat, base);
    body.renderOrder = 5;
    return { root, base, lid, front: body, core, cover, backPaper, backPanel: core, coverEdge, backEdge };
  }

  const backPlastic = mats?.back || clearPlastic(0.08);
  const lidPlastic = mats?.lid || clearPlastic(0.045);

  /* Back of the case — one thin clear panel and the printed back sheet. */
  const backPanel = mesh(g('backPanel', () => rounded(CASE.width, CASE.height, 0.22, 0.1)), backPlastic, base);
  backPanel.position.z = -0.51;
  backPanel.renderOrder = 2;

  const paperMat = backMaterial || new THREE.MeshStandardMaterial({
    map: backTexture || null,
    color: backTexture ? 0xffffff : 0x141113,
    roughness: 0.88,
    envMapIntensity: 0.2,
    side: THREE.DoubleSide
  });
  const backPaper = mesh(g('backPaper', () => new THREE.PlaneGeometry(BACK_COVER.width, BACK_COVER.height)), paperMat, base);
  backPaper.position.z = -0.385;
  backPaper.visible = backPaperVisible;

  /* Front lid — hinged on the left edge just like the focus model. The
     rounded lid itself is the only outer rim; no extra frame or rails. */
  const hingeX = -CASE.width / 2;
  const lid = new THREE.Group();
  lid.position.set(hingeX, 0, 0.47);
  shellWrap.add(lid);

  const front = mesh(g('front', () => rounded(CASE.width, CASE.height, 0.18, 0.1)), lidPlastic, lid);
  front.position.set(-hingeX, 0.02, 0.04);
  front.renderOrder = 2;

  const cover = mesh(g('cover', () => new THREE.PlaneGeometry(COVER.width, COVER.height)), coverMat, lid);
  cover.position.set(-hingeX + COVER_X, 0.02, -0.075);

  /* Printed liner on the inside face of the lid, facing the tray. Keeps the
     artwork upright when the booklet is lifted out instead of exposing the
     reverse side of the outside cover print. */
  const innerCover = mesh(g('cover', () => new THREE.PlaneGeometry(COVER.width, COVER.height)), coverMat, lid);
  innerCover.position.set(-hingeX + COVER_X, 0.02, -0.088);
  innerCover.rotation.y = Math.PI;

  return { root, base, lid, front, cover, innerCover, backPaper, backPanel };
}

/* Kept for API compatibility: the shelf no longer attaches loose inner rails
   or hinges to the hero case, so there is nothing extra to toggle here. */
export function buildCaseDetails() {
  const group = new THREE.Group();
  group.visible = false;
  return group;
}
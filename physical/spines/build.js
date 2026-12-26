import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { resolvePackaging, STATUS_LABELS } from './standards.js';
import { LENGTH, renderSingleUpright, esc } from '../../renderer/spines/spine-core.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = __dirname;
const RELEASES_DIR = path.join(ROOT, 'releases');

const readJSON = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJSON = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
const writeText = (file, value) => fs.writeFileSync(file, value, 'utf8');
const ensureDir = dir => fs.mkdirSync(dir, { recursive: true });
const round = (value, precision = 2) => Number(Number(value).toFixed(precision));

function buildReconstructedSvg(release, profile) {
  const cfg = release.reconstruction;
  if (!cfg) return null;
  const scale = 20; // px per mm in the vector viewBox
  const W = Math.max(160, Math.round(profile.spine.widthMm * scale));
  const H = Math.max(1600, Math.round(profile.spine.heightMm * scale));
  const cx = W / 2;
  const ground = cfg.ground || '#151413';
  const ink = cfg.ink || '#ece4d6';
  const accent = cfg.accent || '#8d7c63';
  const muted = cfg.muted || '#9a9082';
  const artistChars = [...(release.artistCredit || '')];
  const titleChars = [...(release.albumTitle || '')];
  const titleSize = W * 0.46;
  const artistSize = W * 0.225;
  const startY = H * 0.19;
  const lineGap = 1.14;
  const gapAfterArtist = titleSize * 0.72;
  const artistBlock = artistChars.length * artistSize * lineGap;
  let y = startY;
  let chars = '';
  for (const ch of artistChars) {
    chars += `<text x="${round(cx)}" y="${round(y + artistSize * 0.82)}" text-anchor="middle" font-family="'KaiTi','STKaiti','Kaiti SC','Songti SC','STSong',serif" font-size="${round(artistSize)}" fill="${ink}" fill-opacity=".86">${esc(ch)}</text>`;
    y += artistSize * lineGap;
  }
  y += gapAfterArtist - artistSize * lineGap;
  for (const ch of titleChars) {
    chars += `<text x="${round(cx)}" y="${round(y + titleSize * 0.82)}" text-anchor="middle" font-family="'KaiTi','STKaiti','Kaiti SC','Songti SC','STSong',serif" font-size="${round(titleSize)}" fill="${ink}">${esc(ch)}</text>`;
    y += titleSize * lineGap;
  }
  const jayY = Math.min(H * 0.66, y + titleSize * 0.52);
  const footBase = H - W * 0.72;

  const grainId = 'paperGrain';
  const shadeId = 'paperShade';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${release.artistCredit} ${release.albumTitle} 侧脊重建`)}">
  <defs>
    <linearGradient id="${shadeId}" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#000" stop-opacity=".38"/>
      <stop offset=".12" stop-color="#000" stop-opacity=".08"/>
      <stop offset=".48" stop-color="#fff" stop-opacity=".055"/>
      <stop offset=".86" stop-color="#000" stop-opacity=".10"/>
      <stop offset="1" stop-color="#000" stop-opacity=".44"/>
    </linearGradient>
    <filter id="${grainId}" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="2" seed="11"/>
      <feColorMatrix values="0 0 0 0 .95 0 0 0 0 .9 0 0 0 0 .8 .45 .45 .45 0 -.58"/>
      <feComposite in2="SourceAlpha" operator="in"/>
    </filter>
  </defs>
  <rect width="${W}" height="${H}" fill="${ground}"/>
  <rect width="${W}" height="${H}" filter="url(#${grainId})" opacity=".34"/>
  <rect width="${W}" height="${H}" fill="url(#${shadeId})"/>
  <text x="${round(cx)}" y="${round(H * 0.052)}" text-anchor="middle" font-family="'Segoe UI','Helvetica Neue',Arial,sans-serif" font-size="${round(W * 0.082)}" font-weight="600" letter-spacing="${round(W * 0.022)}" fill="${ink}" fill-opacity=".64">${esc(cfg.topLine || '')}</text>
  <line x1="${round(W * 0.3)}" x2="${round(W * 0.7)}" y1="${round(H * 0.066)}" y2="${round(H * 0.066)}" stroke="${accent}" stroke-opacity=".55" stroke-width="1.5"/>
  ${chars}
  <text x="${round(cx)}" y="${round(jayY)}" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-style="italic" font-size="${round(W * 0.30)}" letter-spacing="1" fill="${ink}">${esc(cfg.titleSecondary || '')}</text>
  <line x1="${round(W * 0.34)}" x2="${round(W * 0.66)}" y1="${round(footBase - W * 0.36)}" y2="${round(footBase - W * 0.36)}" stroke="${accent}" stroke-opacity=".5" stroke-width="1.4"/>
  <text x="${round(cx)}" y="${round(footBase)}" text-anchor="middle" font-family="'Cascadia Mono',Consolas,ui-monospace,monospace" font-size="${round(W * 0.092)}" letter-spacing="${round(W * 0.008)}" fill="${muted}">${esc(release.release.catalogNumber || '')}</text>
  <text x="${round(cx)}" y="${round(footBase + W * 0.21)}" text-anchor="middle" font-family="'Segoe UI','Helvetica Neue',Arial,sans-serif" font-size="${round(W * 0.078)}" letter-spacing="${round(W * 0.012)}" fill="${muted}" fill-opacity=".82">${esc(cfg.footSub || '')}</text>
  <rect x=".6" y=".6" width="${W - 1.2}" height="${H - 1.2}" fill="none" stroke="#fff" stroke-opacity=".09" stroke-width="1.2"/>
</svg>
`;
}

function buildGeneratedSvg(release, profile) {
  const cfg = release.generated || {};
  const thickness = round((LENGTH * profile.spine.widthMm) / profile.spine.heightMm);
  const item = {
    title: release.release?.title || release.albumTitle,
    sub: cfg.sub || '',
    theme: cfg.theme || 'paper',
    paper: cfg.paper,
    ink: cfg.ink,
    accent: cfg.accent,
    thickness,
    shell: profile.shell
  };
  const svg = renderSingleUpright(item, 'gen');
  return { svg, widthPx: round(thickness, 2), heightPx: LENGTH };
}

function buildRelease(dir) {
  const sourceFile = path.join(dir, 'release.json');
  const release = readJSON(sourceFile);
  const profile = resolvePackaging(release.packaging, release.dimensions || {});
  const assetsDir = path.join(dir, 'assets');
  ensureDir(assetsDir);

  const reconstructedSvg = buildReconstructedSvg(release, profile);
  let reconstructed = { available: false, reason: '缺少重建素材' };
  if (reconstructedSvg) {
    const outFile = path.join(assetsDir, 'reconstructed.svg');
    writeText(outFile, reconstructedSvg);
    reconstructed = {
      available: true,
      label: 'RECONSTRUCTED',
      asset: `releases/${release.id}/assets/reconstructed.svg`,
      widthPx: Math.abs(Number((reconstructedSvg.match(/width="(\d+)/) || [])[1] || 0)),
      heightPx: Math.abs(Number((reconstructedSvg.match(/height="(\d+)/) || [])[1] || 0)),
      quality: 'vector',
      trust: 'reconstructed-from-real-material',
      method: '使用真实发行版封面/实拍证据、公开元数据与估算尺寸重建印刷侧脊；版式与字体为推定',
      evidence: release.designEvidence?.facts || [],
      basis: release.designEvidence?.reconstructionBasis || '',
      sources: (release.provenance?.sources || []).map(item => item.url).filter(Boolean)
    };
  }

  const generatedArt = buildGeneratedSvg(release, profile);
  const generatedFile = path.join(assetsDir, 'generated.svg');
  writeText(generatedFile, generatedArt.svg);
  const generated = {
    available: true,
    label: 'GENERATED',
    asset: `releases/${release.id}/assets/generated.svg`,
    widthPx: generatedArt.widthPx,
    heightPx: generatedArt.heightPx,
    quality: 'vector',
    trust: 'generated-fallback',
    method: 'stvlynn/spines 主题渲染器生成（纸色取自发行版证据色，非原版包装）',
    disclaimer: 'Generated 仅作资料不足时的视觉补充，不代表真实发行版本包装。'
  };

  const originalDecl = release.original || {};
  let original = { available: false, reason: originalDecl.reason || '缺少该发行版原版侧脊扫描' };
  if (originalDecl.asset) {
    const file = path.join(dir, originalDecl.asset);
    if (fs.existsSync(file)) {
      original = {
        available: true,
        label: 'ORIGINAL',
        asset: `releases/${release.id}/${originalDecl.asset}`,
        quality: 'scan-or-photo',
        trust: originalDecl.trust || 'authentic-release-asset',
        source: originalDecl.source || release.provenance?.sources?.find(item => item.kind === 'spine-scan')?.url || '',
        note: originalDecl.note || '用户提供/真实发行版侧脊扫描；与当前发行版绑定'
      };
    } else {
      original = { available: false, reason: `声明的原版侧脊文件不存在：${originalDecl.asset}` };
    }
  }

  const record = {
    schemaVersion: 'spine-record-1',
    id: release.id,
    albumKey: release.albumKey,
    albumTitle: release.release?.title || release.albumTitle,
    artistCredit: release.release?.artist || release.artistCredit,
    edition: release.edition || '',
    release: release.release,
    packaging: {
      type: profile.packaging,
      label: profile.label,
      material: profile.material,
      shell: profile.shell,
      spine: profile.spine,
      inner: profile.inner,
      source: profile.source
    },
    preferred: reconstructed.available ? 'reconstructed' : (original.available ? 'original' : 'generated'),
    variants: { original, reconstructed, generated },
    provenance: release.provenance || {},
    knownGaps: release.knownGaps || []
  };
  writeJSON(path.join(dir, 'spine.json'), record);
  return record;
}

export function buildAll({ quiet = false } = {}) {
  ensureDir(RELEASES_DIR);
  const dirs = fs.readdirSync(RELEASES_DIR, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && fs.existsSync(path.join(RELEASES_DIR, entry.name, 'release.json')))
    .map(entry => path.join(RELEASES_DIR, entry.name));
  const releases = dirs.map(buildRelease);
  const catalog = {
    schemaVersion: 'spine-catalog-1',
    builtAt: new Date().toISOString(),
    renderer: 'stvlynn/spines (adapted)',
    statuses: ['original', 'reconstructed', 'generated'],
    releases
  };
  writeJSON(path.join(ROOT, 'catalog.json'), catalog);
  if (!quiet) {
    console.log(`Built ${releases.length} spine release record(s).`);
    for (const record of releases) {
      const { packaging, variants } = record;
      console.log(`- ${record.albumKey} (${record.id})`);
      console.log(`  release: ${record.release.date || '—'} · ${record.release.country || '—'} · ${record.release.format || '—'} · ${record.release.catalogNumber || '—'}`);
      console.log(`  spine: ${packaging.spine.widthMm} × ${packaging.spine.heightMm} mm [${STATUS_LABELS[packaging.spine.status] || packaging.spine.status}]`);
      console.log(`  variants: original=${variants.original.available ? 'yes' : 'no'} reconstructed=${variants.reconstructed.available ? 'yes' : 'no'} generated=${variants.generated.available ? 'yes' : 'no'}`);
    }
  }
  return catalog;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === __filename) {
  buildAll();
}
'use strict';

const fs = require('fs');
const path = require('path');
const {
  ensureDir, safeName, sha1, sha256, atomicWriteJson, readJson,
  imageDimensions, nowIso, normalizeText, extForMime
} = require('./util');
const { classifyAsset } = require('./classifier');
const { evaluateCompleteness } = require('./completeness');
const { ASSET_TRUST, IMAGE_EXT } = require('./constants');

function createStore(baseDir) {
  const root = ensureDir(path.resolve(baseDir));
  const albumsRoot = ensureDir(path.join(root, 'albums'));

  function albumDir(albumKey) {
    const artist = albumKey?.artist || '';
    const album = albumKey?.album || '';
    const slug = `${safeName(album, 'album')}-${sha1(`${normalizeText(artist)}|${normalizeText(album)}`).slice(0, 8)}`;
    return path.join(albumsRoot, slug);
  }

  function bundleFile(albumKey) {
    return path.join(albumDir(albumKey), 'bundle.json');
  }

  function loadBundle(albumKey) {
    return readJson(bundleFile(albumKey), null);
  }

  function saveBundle(bundle) {
    bundle.updatedAt = nowIso();
    atomicWriteJson(bundleFile(bundle.albumKey), bundle);
    return bundle;
  }

  function listBundles() {
    const result = [];
    for (const entry of fs.readdirSync(albumsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const bundle = readJson(path.join(albumsRoot, entry.name, 'bundle.json'), null);
      if (bundle) result.push(bundle);
    }
    return result;
  }

  function saveAssetBuffer(bundle, { slot, buffer, mime = 'image/jpeg', kind = 'unknown', trust, source = {}, match = {}, classification = {}, page = null, note = '', needsReview = false }) {
    const hash = sha256(buffer);
    const existing = (bundle.assets || []).find(asset => asset.file?.sha256 === hash);
    if (existing) return { asset: existing, duplicate: true };

    const ext = path.extname(String(source.originalPath || '')).toLowerCase();
    const safeExt = IMAGE_EXT.includes(ext) ? ext : extForMime(mime);
    const relativePath = path.join('assets', slot, `${hash.slice(0, 16)}${safeExt}`);
    const absolutePath = path.join(albumDir(bundle.albumKey), relativePath);
    ensureDir(path.dirname(absolutePath));
    fs.writeFileSync(absolutePath, buffer);

    const dims = imageDimensions(buffer);
    const resolvedTrust = Number.isFinite(Number(trust)) ? Number(trust) : (ASSET_TRUST[kind] ?? 0.1);
    const asset = {
      id: `${slot}-${hash.slice(0, 12)}`,
      slot,
      page: page ?? classification.page ?? null,
      kind,
      trust: resolvedTrust,
      needsReview: Boolean(needsReview || classification.needsReview),
      file: {
        relativePath: relativePath.replace(/\\/g, '/'),
        bytes: buffer.length,
        sha256: hash,
        width: dims.width,
        height: dims.height,
        format: dims.format || safeExt.replace('.', '')
      },
      source: {
        provider: source.provider || 'unknown',
        url: source.url || '',
        sourceUrl: source.sourceUrl || '',
        sourcePage: source.sourcePage || '',
        platform: source.platform || '',
        sourceTitle: source.sourceTitle || '',
        releaseMbId: source.releaseMbId || bundle.release?.mbid || '',
        originalPath: source.originalPath || '',
        downloadedVia: source.downloadedVia || '',
        note: source.note || '',
        fetchedAt: source.fetchedAt || nowIso()
      },
      match: {
        status: match.status || 'unverified',
        releaseMbId: match.releaseMbId || bundle.release?.mbid || '',
        confidence: match.confidence ?? null,
        note: match.note || ''
      },
      classification: {
        method: classification.method || 'manual',
        confidence: classification.confidence ?? 1,
        needsReview: Boolean(classification.needsReview)
      },
      note
    };
    if (!Array.isArray(bundle.assets)) bundle.assets = [];
    bundle.assets.push(asset);
    return { asset, duplicate: false };
  }

  function recompute(bundle) {
    bundle.completeness = evaluateCompleteness(bundle);
    return bundle.completeness;
  }

  function assetAbsolutePath(bundle, asset) {
    return path.join(albumDir(bundle.albumKey), asset.file.relativePath);
  }

  function importManualUpload({ albumKey, releaseMbId, filePath, buffer, mime, slot, page, note = '', sourceUrl = '' }) {
    const bundle = loadBundle(albumKey);
    if (!bundle) throw new Error(`尚未收集专辑 ${albumKey.album} 的发行版本，无法关联手动上传`);
    if (releaseMbId && bundle.release?.mbid && releaseMbId !== bundle.release.mbid) {
      throw new Error(`手动上传指定的 Release (${releaseMbId}) 与当前已绑定版本 (${bundle.release.mbid}) 不一致`);
    }
    const raw = buffer || (filePath ? fs.readFileSync(filePath) : null);
    if (!raw || !raw.length) throw new Error('手动上传缺少文件');
    const filename = filePath ? path.basename(filePath) : (slot ? `${slot}.jpg` : 'upload.jpg');
    const classification = classifyAsset({ explicitSlot: slot || undefined, filename, provider: 'user-upload' });
    const inferred = !slot;
    const trust = inferred ? 0.75 : 0.95;
    const saved = saveAssetBuffer(bundle, {
      slot: classification.slot,
      buffer: raw,
      mime: mime || 'image/jpeg',
      kind: inferred ? 'user-upload' : 'user-scan',
      trust,
      source: {
        provider: 'user-upload',
        originalPath: filePath || '',
        sourceUrl,
        note: note || '用户手动上传并关联到当前发行版本',
        releaseMbId: bundle.release?.mbid || ''
      },
      match: {
        status: 'confirmed-by-user',
        releaseMbId: bundle.release?.mbid || '',
        confidence: 1,
        note: note || ''
      },
      classification,
      page: page ?? classification.page ?? null,
      note,
      needsReview: Boolean(inferred && classification.confidence < 0.8)
    });
    if (!saved.duplicate) {
      recompute(bundle);
      saveBundle(bundle);
    }
    return { bundle, asset: saved.asset, duplicate: saved.duplicate };
  }

  function importExistingFile(bundle, filePath, options = {}) {
    const raw = fs.readFileSync(filePath);
    const classification = classifyAsset({ explicitSlot: options.slot, filename: path.basename(filePath), provider: options.provider || 'existing-local' });
    const saved = saveAssetBuffer(bundle, {
      slot: classification.slot,
      buffer: raw,
      mime: options.mime || 'image/jpeg',
      kind: options.kind || 'web-reference',
      trust: options.trust,
      source: {
        provider: options.provider || 'existing-local',
        originalPath: filePath,
        sourceUrl: options.sourceUrl || '',
        note: options.note || '',
        releaseMbId: bundle.release?.mbid || ''
      },
      match: options.match || {
        status: 'unverified',
        releaseMbId: bundle.release?.mbid || '',
        confidence: null,
        note: '历史素材，未与该 Release 建立逐像素/逐页对应关系'
      },
      classification,
      page: options.page ?? classification.page ?? null,
      note: options.note || '',
      needsReview: options.needsReview ?? true
    });
    return saved;
  }

  return {
    root,
    albumsRoot,
    albumDir,
    bundleFile,
    loadBundle,
    saveBundle,
    listBundles,
    saveAssetBuffer,
    recompute,
    assetAbsolutePath,
    importManualUpload,
    importExistingFile
  };
}

module.exports = { createStore };
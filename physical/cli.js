#!/usr/bin/env node
'use strict';

/*
 * Phase 1 CLI
 *   node physical/cli.js collect qilixiang --data <dir> [--cover <file>] [--skip-refs]
 *   node physical/cli.js upload  qilixiang --data <dir> --file <file> --slot <slot> [--page N] [--note "..." ]
 *   node physical/cli.js summarize qilixiang --data <dir>
 */

const fs = require('fs');
const path = require('path');
const { collectAlbum } = require('./collector');
const { createStore } = require('./store');
const { buildMarkdownReport } = require('./report');
const { ensureDir, atomicWriteJson, nowIso } = require('./util');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PROFILES = {
  qilixiang: require('./profiles/qilixiang')
};

function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[index + 1];
      if (!next || next.startsWith('--')) flags[key] = true;
      else { flags[key] = next; index += 1; }
    } else args.push(token);
  }
  return { args, flags };
}

function writeReports(bundle, dataDir) {
  const reportsDir = ensureDir(path.join(dataDir, 'physical-media', 'reports'));
  const jsonPath = path.join(reportsDir, 'qilixiang-phase1.json');
  const mdPath = path.join(reportsDir, 'qilixiang-phase1.md');
  const report = {
    generatedAt: nowIso(),
    schemaVersion: bundle.schemaVersion,
    phase: bundle.phase,
    albumKey: bundle.albumKey,
    release: bundle.release,
    match: bundle.match,
    providerLog: bundle.providerLog,
    assets: bundle.assets,
    components: bundle.components,
    packaging: bundle.packaging,
    completeness: bundle.completeness,
    missing: bundle.missing,
    nextPlan: bundle.nextPlan,
    collectionLog: bundle.collectionLog
  };
  atomicWriteJson(jsonPath, report);
  fs.writeFileSync(mdPath, buildMarkdownReport(bundle), 'utf8');
  return { jsonPath, mdPath };
}

function summarize(bundle, dataDir, store) {
  return {
    bundlePath: store.bundleFile(bundle.albumKey),
    albumDir: store.albumDir(bundle.albumKey),
    reportPaths: writeReports(bundle, dataDir),
    artist: bundle.albumKey.artist,
    album: bundle.albumKey.album,
    release: {
      mbid: bundle.release.mbid,
      date: bundle.release.date,
      country: bundle.release.country,
      format: bundle.release.format,
      discCount: bundle.release.discCount,
      barcode: bundle.release.barcode,
      catalogNumber: bundle.release.catalogNumber,
      matchStatus: bundle.match.status,
      confidence: bundle.match.confidence,
      score: bundle.match.score
    },
    providers: Object.fromEntries(Object.entries(bundle.providerLog || {}).map(([name, log]) => [name, {
      status: log.status,
      via: log.via || '',
      reason: log.reason || log.note || '',
      imagesFound: log.imagesFound?.map(item => item.slot) || undefined,
      downloaded: log.downloaded?.length,
      itemsAudited: log.items?.length
    }])),
    assets: bundle.assets.map(asset => ({
      id: asset.id,
      slot: asset.slot,
      page: asset.page,
      kind: asset.kind,
      trust: asset.trust,
      file: asset.file,
      sourceProvider: asset.source.provider,
      downloadedVia: asset.source.downloadedVia || '',
      matchStatus: asset.match.status,
      needsReview: asset.needsReview
    })),
    completeness: {
      percent: bundle.completeness.coverage.percent,
      tier: bundle.completeness.tier,
      slots: Object.fromEntries(Object.entries(bundle.completeness.coverage.slots).map(([id, info]) => [id, {
        status: info.status,
        statusLabel: info.statusLabel,
        bestTrust: info.bestTrust,
        count: info.count
      }])),
      evidence: {
        verifiedScans: bundle.completeness.evidence.verifiedScans,
        communityScans: bundle.completeness.evidence.communityScans,
        auxiliaryPhotos: bundle.completeness.evidence.auxiliaryPhotos,
        coverOnly: bundle.completeness.evidence.coverOnly,
        missingSlots: bundle.completeness.evidence.missingSlots,
        reliableDimensions: bundle.completeness.evidence.reliableDimensions,
        estimatedDimensions: bundle.completeness.evidence.estimatedDimensions,
        unknownDimensions: bundle.completeness.evidence.unknownDimensions,
        knownParts: bundle.completeness.evidence.knownParts,
        estimatedParts: bundle.completeness.evidence.estimatedParts,
        unknownParts: bundle.completeness.evidence.unknownParts
      }
    },
    missing: bundle.missing.map(item => ({ slot: item.slot, label: item.label, status: item.status, required: item.required }))
  };
}

async function main() {
  const { args, flags } = parseArgs(process.argv.slice(2));
  const action = args[0] || 'collect';
  const profileKey = args[1] || 'qilixiang';
  const profile = PROFILES[profileKey];
  if (!profile) throw new Error(`未知测试档案：${profileKey}`);
  const dataDir = path.resolve(flags.data || path.join(process.env.TEMP || '/tmp', 'cz-physical-test'));
  const store = createStore(path.join(dataDir, 'physical-media'));

  if (action === 'collect') {
    console.error(`[physical] 开始收集 ${profile.albumKey.artist} - ${profile.albumKey.album}，数据目录 ${dataDir}`);
    const bundle = await collectAlbum({
      artist: profile.albumKey.artist,
      album: profile.albumKey.album,
      profile,
      dataDir,
      projectRoot: PROJECT_ROOT,
      discogsToken: flags['discogs-token'] || process.env.DISCOGS_TOKEN || '',
      auditExistingRefs: !flags['skip-refs'],
      existingCoverPath: flags.cover ? path.resolve(flags.cover) : '',
      log: entry => console.error(`[physical] ${entry.step}: ${entry.message}`)
    });
    const summary = summarize(bundle, dataDir, store);
    process.stdout.write(JSON.stringify(summary, null, 2));
    return;
  }

  if (action === 'upload') {
    if (!flags.file || !flags.slot) throw new Error('upload 需要 --file <file> 与 --slot <slot>');
    const filePath = path.resolve(flags.file);
    const result = store.importManualUpload({
      albumKey: profile.albumKey,
      releaseMbId: flags.release || '',
      filePath,
      slot: flags.slot,
      page: flags.page ? Number(flags.page) : undefined,
      note: typeof flags.note === 'string' ? flags.note : ''
    });
    const summary = summarize(result.bundle, dataDir, store);
    process.stdout.write(JSON.stringify({ duplicate: result.duplicate, importedAsset: result.asset, summary }, null, 2));
    return;
  }

  if (action === 'summarize') {
    const bundle = store.loadBundle(profile.albumKey);
    if (!bundle) throw new Error(`未找到 ${profileKey} 的 bundle，请先运行 collect`);
    process.stdout.write(JSON.stringify(summarize(bundle, dataDir, store), null, 2));
    return;
  }

  throw new Error(`未知 action：${action}`);
}

main().catch(error => {
  console.error(`[physical] 失败：${error.stack || error.message}`);
  process.exitCode = 1;
});
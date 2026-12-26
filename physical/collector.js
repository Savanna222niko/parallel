'use strict';

const fs = require('fs');
const path = require('path');
const { createStore } = require('./store');
const { nowIso } = require('./util');
const { searchReleaseGroups, getReleases } = require('./providers/musicbrainz');
const { fetchReleaseImages, downloadAssetImage } = require('./providers/coverart');
const { supplementDiscogs } = require('./providers/discogs');
const { collectPublicWebSources } = require('./providers/publicweb');
const { rankGroups, rankReleases, releaseHints } = require('./matcher');
const { classifyAsset } = require('./classifier');
const { evaluateCompleteness } = require('./completeness');

function releaseSummary(release) {
  return {
    mbid: release.id,
    groupId: release.groupId,
    title: release.title,
    artist: release.artist,
    date: release.date,
    year: release.year,
    country: release.country,
    status: release.status,
    barcode: release.barcode,
    catalogNumber: release.catalogNumber,
    labels: release.labels,
    format: release.format,
    media: release.media,
    discCount: release.discCount,
    trackCount: release.trackCount,
    packaging: release.packaging,
    source: 'musicbrainz',
    sourceUrl: release.sourceUrl
  };
}

function buildNextPlan(bundle) {
  const gaps = bundle.completeness?.gaps || [];
  const queue = gaps.map(gap => ({
    slot: gap.slot,
    label: gap.label,
    status: gap.status,
    required: gap.required,
    priority: gap.required && gap.status !== 'covered' ? 'P0' : gap.status === 'missing' ? 'P1' : 'P2',
    action: gap.recommendation,
    reason: gap.reason
  })).sort((a, b) => a.priority.localeCompare(b.priority));

  return {
    manualUploadQueue: queue,
    phase2Plan: [
      {
        id: '2A',
        title: '按已收集的真实素材重建独立的实体组件模型',
        prerequisites: ['按 queue 补齐 P0/P1 平扫或实拍', '每一份上传素材与当前 Release 绑定'],
        work: [
          '只对有实测尺寸+真实照片的组件出细节模型（滑套、盒壳、托盘、盘面、歌词本逐件独立建模）',
          '资料不足的组件保持“已知部分还原”，不补齐猜测细节、不用标准盒一套通吃',
          '所有未知尺寸继续显式标记 estimated / unknown，模型字段保留尺寸 provenance'
        ]
      },
      {
        id: '2B',
        title: '素材—组件映射与校验',
        prerequisites: ['Phase 1 bundle.json 中存在真实素材'],
        work: [
          '把 front/back/tray/disc/spine 的像素证据绑定到对应 3D 组件贴图与几何',
          '为每个组件输出“证据来源/可信度/尺寸状态”的可见数据（只在内部审计与交付说明中体现，不做弹窗式引导）'
        ]
      },
      {
        id: '2C',
        title: '在素材与建模通过验证后，再接入 Collection 展示层',
        prerequisites: ['至少一套发行版本达到 partial-real-evidence 及以上，并完成组件级验收'],
        work: [
          '按组件类型注册独立装配器，而不是单一通用包装模型',
          '先离线生成校验图，再回到展馆/鉴赏态接入；素材不足的专辑不伪造 3D 细节'
        ]
      }
    ]
  };
}

/**
 * Phase 1 collector: collect, classify, bind to a concrete MusicBrainz release,
 * record provenance/trust, audit existing local materials, optionally accept
 * manual uploads later through store.importManualUpload, and evaluate completeness.
 */
async function collectAlbum(options = {}) {
  const {
    artist, album, profile = null, dataDir, projectRoot, discogsToken = process.env.DISCOGS_TOKEN || '',
    auditExistingRefs = true, existingCoverPath = '', log = null, caaDownloadLimit = 6
  } = options;
  if (!artist || !album) throw new Error('collectAlbum requires artist and album');
  if (!dataDir) throw new Error('collectAlbum requires dataDir');
  const albumKey = { artist, album };
  const store = createStore(path.join(dataDir, 'physical-media'));
  const logs = [];
  const note = (step, message, data) => {
    const entry = { at: nowIso(), step, message, ...(data ? { data } : {}) };
    logs.push(entry);
    if (typeof log === 'function') log(entry);
  };

  const query = { artist, album, year: profile?.hints?.year || null };
  note('musicbrainz', `搜索 Release Group：${artist} - ${album}`);
  const rawGroups = await searchReleaseGroups({ artist, album });
  const rankedGroups = rankGroups(query, rawGroups);
  if (!rankedGroups.length) throw new Error(`MusicBrainz 未找到 ${artist} - ${album} 的 Release Group`);
  const group = rankedGroups.find(item => item.matchScore >= 50) || rankedGroups[0];
  if (group.matchScore < 50) {
    throw new Error(`MusicBrainz 未找到可信匹配的 Release Group（最高分 ${group.matchScore}：${group.title} / ${group.artist}）`);
  }
  note('musicbrainz', `选中 Release Group：${group.title} / ${group.artist}（${group.id}，匹配分 ${group.matchScore}）`, { score: group.matchScore, evidence: group.matchEvidence });

  note('musicbrainz', '拉取该 Release Group 下的具体发行版本…');
  const releases = await getReleases(group.id);
  const hints = releaseHints(profile, { artist, album });
  const rankedReleases = rankReleases(query, releases, hints);
  if (!rankedReleases.length) throw new Error('该 Release Group 下没有可用的发行版本');
  const selected = rankedReleases[0];
  const alternatives = rankedReleases.slice(0, 8).map(item => ({
    mbid: item.id,
    title: item.title,
    date: item.date,
    country: item.country,
    format: item.format,
    discCount: item.discCount,
    status: item.status,
    barcode: item.barcode,
    catalogNumber: item.catalogNumber,
    score: item.matchScore,
    confidence: item.matchConfidence,
    evidence: item.matchEvidence
  }));
  note('musicbrainz', `绑定发行版本：${selected.title} / ${selected.date || '日期未知'} / ${selected.country || '地区未知'} / ${selected.format || '格式未知'}（${selected.id}）`, { score: selected.matchScore, confidence: selected.matchConfidence });

  const bundle = {
    schemaVersion: '0.1.0',
    phase: 'phase-1-material-collection',
    createdAt: nowIso(),
    updatedAt: nowIso(),
    albumKey,
    query,
    releaseGroup: {
      id: group.id,
      title: group.title,
      artist: group.artist,
      firstReleaseDate: group.date,
      primaryType: group.primaryType,
      secondaryTypes: group.secondaryTypes,
      matchScore: group.matchScore,
      matchEvidence: group.matchEvidence,
      sourceUrl: group.sourceUrl,
      alternatives: rankedGroups.slice(0, 5).map(item => ({ id: item.id, title: item.title, artist: item.artist, date: item.date, score: item.matchScore }))
    },
    release: releaseSummary(selected),
    match: {
      status: selected.matchConfidence === 'high' ? 'probable-release' : 'needs-review',
      confidence: selected.matchConfidence,
      score: selected.matchScore,
      evidence: selected.matchEvidence,
      method: 'musicbrainz-release-ranking',
      hints: {
        year: hints.year || null,
        country: hints.country || null,
        format: hints.format || null,
        catalogNumber: hints.catalogNumber || null,
        barcode: hints.barcode || null,
        discCount: hints.discCount || null
      },
      alternatives,
      note: selected.matchConfidence === 'high'
        ? '高置信度匹配：标题/艺人/年份/地区/载体/目录号/条码等多项一致；最终仍可由人工指定其他 release mbid'
        : '匹配置信度未达 high，需要在后续人工确认发行版本'
    },
    packaging: profile?.packaging || null,
    components: (profile?.components || []).map(component => ({ ...component })),
    assets: [],
    providerLog: {},
    notes: [],
    completeness: null,
    missing: [],
    nextPlan: null
  };

  // 1) CAA (primary, release-bound)
  try {
    note('coverart', `查询 Cover Art Archive：release ${selected.id}`);
    const caa = await fetchReleaseImages(selected.id);
    const providerLog = {
      provider: 'cover-art-archive',
      releaseMbId: selected.id,
      status: caa.status,
      via: caa.via,
      imagesFound: caa.images.map(image => ({ id: image.id, slot: image.slot, types: image.types, url: image.url, discoveredVia: image.discoveredVia })),
      downloaded: [],
      failed: [],
      note: caa.note || ''
    };
    if (caa.status !== 'no-images') {
      let count = 0;
      for (const image of caa.images) {
        if (count >= caaDownloadLimit) break;
        const classification = classifyAsset({ types: image.types, comment: image.comment, filename: image.url, provider: 'cover-art-archive' });
        try {
          const downloaded = await downloadAssetImage({
            url: image.url,
            fallbackUrls: [image.thumbUrl].filter(Boolean),
            width: 1200
          });
          const saved = store.saveAssetBuffer(bundle, {
            slot: classification.slot,
            buffer: downloaded.buffer,
            mime: downloaded.mime,
            kind: 'caa-image',
            trust: 0.85,
            source: {
              provider: 'cover-art-archive',
              url: image.url,
              sourceUrl: image.url,
              releaseMbId: selected.id,
              downloadedVia: downloaded.via,
              note: image.comment || '',
              fetchedAt: nowIso()
            },
            match: {
              status: 'release-bound',
              releaseMbId: selected.id,
              confidence: 0.85,
              note: 'Cover Art Archive 图片直接挂载在该 Release 上；社区上传，非官方原始扫描'
            },
            classification,
            page: classification.page ?? null,
            note: `CAA ${image.types.join(',')} 图${downloaded.via === 'direct' ? '' : '（经 wsrv 图片代理下载）'}`
          });
          count += 1;
          providerLog.downloaded.push({ assetId: saved.asset.id, slot: classification.slot, bytes: saved.asset.file.bytes, width: saved.asset.file.width, height: saved.asset.file.height, via: downloaded.via });
        } catch (error) {
          providerLog.failed.push({ url: image.url, slot: classification.slot, error: error.message });
        }
      }
    }
    bundle.providerLog['cover-art-archive'] = providerLog;
    note('coverart', `CAA 完成：${caa.status}，发现 ${caa.images.length} 个可用部位，下载成功 ${providerLog.downloaded.length}，失败 ${providerLog.failed.length}`);
  } catch (error) {
    bundle.providerLog['cover-art-archive'] = { provider: 'cover-art-archive', status: 'error', reason: error.message };
    note('coverart', `CAA 查询失败：${error.message}`);
  }

  // 2) Discogs (optional supplement)
  try {
    note('discogs', 'Discogs 作为可选补充源…');
    const discogs = await supplementDiscogs({ token: discogsToken, release: bundle.release });
    bundle.providerLog.discogs = discogs;
    note('discogs', `Discogs：${discogs.status}${discogs.reason ? `（${discogs.reason}）` : ''}`);
  } catch (error) {
    bundle.providerLog.discogs = { provider: 'discogs', status: 'error', reason: error.message };
  }

  // 2b) Curated public photos / listings (supplemental, release-aware, needs review)
  if (profile?.webSources) {
    try {
      note('public-web', '拉取档案中审核过的公共销售/拍卖实拍（仅作同版旁证）…');
      await collectPublicWebSources({ store, bundle, sources: profile.webSources, log: note });
    } catch (error) {
      bundle.providerLog['public-web'] = { provider: 'public-web', status: 'error', reason: error.message };
      note('public-web', `公共实拍补充失败：${error.message}`);
    }
  }

  // 3) Audit existing local materials (labelled historical web reference / library cover)
  if (auditExistingRefs && profile?.existingInputs?.length) {
    const audited = [];
    for (const input of profile.existingInputs) {
      const absolute = path.isAbsolute(input.path) ? input.path : path.join(projectRoot || path.resolve(__dirname, '..'), input.path);
      if (!fs.existsSync(absolute)) {
        audited.push({ ...input, exists: false });
        continue;
      }
      const saved = store.importExistingFile(bundle, absolute, {
        slot: input.slotHint,
        provider: 'existing-local-ref',
        kind: 'web-reference',
        trust: 0.5,
        note: input.label,
        match: {
          status: 'unverified',
          releaseMbId: selected.id,
          confidence: null,
          note: '历史网络参考图/商品图整理，未与该 Release 建立逐像素对应关系；不能当作真实平扫'
        },
        needsReview: true
      });
      audited.push({ ...input, exists: true, assetId: saved.asset.id, duplicate: saved.duplicate, recordedKind: saved.asset.kind });
    }
    bundle.providerLog['existing-local-ref'] = { provider: 'existing-local-ref', status: 'audited', items: audited };
  }
  if (existingCoverPath && fs.existsSync(existingCoverPath)) {
    const saved = store.importExistingFile(bundle, existingCoverPath, {
      slot: 'front',
      provider: 'library-cover',
      kind: 'library-cover',
      trust: 0.25,
      note: '曲库封面缓存：仅为曲库视觉图，不代表实体扫描',
      match: { status: 'unverified', releaseMbId: selected.id, confidence: null, note: '曲库封面，仅作弱参考' },
      needsReview: true
    });
    bundle.providerLog['library-cover'] = {
      provider: 'library-cover',
      status: saved.duplicate ? 'duplicate-skipped' : 'audited',
      assetId: saved.asset.id,
      duplicate: saved.duplicate,
      existingKind: saved.asset.kind,
      existingTrust: saved.asset.trust,
      path: existingCoverPath,
      note: saved.duplicate
        ? `与已纳入素材 sha256 相同，未重复入库；该文件当前以 ${saved.asset.kind}(trust ${saved.asset.trust}) 记录，不重复计数`
        : '曲库封面缓存：仅为曲库视觉图，不代表实体扫描'
    };
  }

  bundle.completeness = evaluateCompleteness(bundle);
  bundle.missing = bundle.completeness.gaps.map(gap => ({
    slot: gap.slot, label: gap.label, status: gap.status, required: gap.required, reason: gap.reason, recommendation: gap.recommendation
  }));
  bundle.nextPlan = buildNextPlan(bundle);
  bundle.collectionLog = logs;
  store.saveBundle(bundle);

  note('complete', `完整度 ${bundle.completeness.coverage.percent}%（${bundle.completeness.tier.label}），缺失/待补槽位 ${bundle.missing.length} 个`);
  return bundle;
}

module.exports = {
  collectAlbum,
  buildNextPlan,
  releaseSummary
};
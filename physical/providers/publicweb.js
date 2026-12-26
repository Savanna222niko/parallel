'use strict';

const { downloadAssetImage } = require('./coverart');
const { nowIso } = require('../util');
const { SLOT_BY_ID } = require('../constants');

/*
 * Public web photo provider (supplemental evidence only).
 *
 * Discogs / CAA rarely hold back, booklet, tray, OBI or spine photos for
 * regional CD releases. Public record-shop listings and auction photos often
 * do, but they are NOT official scans. This provider ingests a curated,
 * per-profile list of public photo URLs; each source explicitly states:
 *   - which concrete physical slot it proves
 *   - source page + platform + listing title
 *   - match status / confidence / why it is (or is not) considered the same edition
 *   - whether it needs human review
 *   - for excluded photos: why they belong to another edition and must not be used
 *
 * Nothing is guessed or auto-matched to a release from image content alone.
 */
async function collectPublicWebSources({ store, bundle, sources, log = null } = {}) {
  const spec = Array.isArray(sources) ? { items: sources, excluded: [] } : (sources || {});
  const items = Array.isArray(spec.items) ? spec.items : [];
  const excluded = Array.isArray(spec.excluded) ? spec.excluded : [];
  const providerLog = {
    provider: 'public-web',
    status: 'ok',
    downloaded: [],
    failed: [],
    duplicates: [],
    excluded,
    note: '公共销售/拍卖/收藏实拍只作同版旁证（trust < 0.80，不视为官方或用户平扫）；不同发行版图片不得混入当前 Release'
  };

  for (const source of items) {
    if (!source || !source.url) {
      providerLog.failed.push({ id: source?.id || '', slot: source?.slot || '', error: 'missing url' });
      continue;
    }
    if (!SLOT_BY_ID[source.slot]) {
      providerLog.failed.push({ id: source.id, slot: source.slot, error: 'unknown slot' });
      continue;
    }
    try {
      const downloaded = await downloadAssetImage({
        url: source.url,
        fallbackUrls: source.fallbackUrls || [],
        width: source.width || 1600
      });
      const saved = store.saveAssetBuffer(bundle, {
        slot: source.slot,
        buffer: downloaded.buffer,
        mime: downloaded.mime,
        kind: source.kind || 'public-listing-photo',
        trust: source.trust,
        source: {
          provider: 'public-web',
          url: source.url,
          sourceUrl: source.sourcePage || source.url,
          sourcePage: source.sourcePage || '',
          platform: source.platform || '',
          sourceTitle: source.sourceTitle || '',
          releaseMbId: bundle.release?.mbid || '',
          downloadedVia: downloaded.via,
          note: source.sourceNote || '',
          fetchedAt: nowIso()
        },
        match: {
          status: source.matchStatus || 'probable-release',
          releaseMbId: bundle.release?.mbid || '',
          confidence: source.matchConfidence ?? null,
          note: source.matchNote || ''
        },
        classification: {
          method: 'provider-asserted',
          confidence: source.classificationConfidence ?? 0.9,
          needsReview: Boolean(source.needsReview)
        },
        page: source.page ?? null,
        note: source.note || '',
        needsReview: source.needsReview ?? true
      });
      const entry = {
        id: source.id || '',
        assetId: saved.asset.id,
        slot: saved.asset.slot,
        page: saved.asset.page,
        title: source.title || source.sourceTitle || '',
        sourcePage: source.sourcePage || '',
        bytes: saved.asset.file.bytes,
        width: saved.asset.file.width,
        height: saved.asset.file.height,
        via: downloaded.via,
        duplicate: saved.duplicate
      };
      if (saved.duplicate) providerLog.duplicates.push(entry);
      else providerLog.downloaded.push(entry);
    } catch (error) {
      providerLog.failed.push({ id: source.id || '', slot: source.slot, url: source.url, error: error.message });
    }
  }

  providerLog.status = providerLog.failed.length && !providerLog.downloaded.length ? 'failed'
    : providerLog.failed.length ? 'partial' : 'ok';
  bundle.providerLog['public-web'] = providerLog;
  if (typeof log === 'function') {
    log('public-web', `公共网络实拍补充：下载成功 ${providerLog.downloaded.length}、重复跳过 ${providerLog.duplicates.length}、失败 ${providerLog.failed.length}、主动排除不同版本 ${excluded.length}`);
  }
  return providerLog;
}

module.exports = {
  collectPublicWebSources
};
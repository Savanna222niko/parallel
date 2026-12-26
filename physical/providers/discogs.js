'use strict';

const { fetchWithTimeout, normalizeText } = require('../util');

const DISCOGS_ROOT = 'https://api.discogs.com';
const USER_AGENT = process.env.PHYSICAL_MEDIA_UA || 'ParallelPhysicalMedia/0.2 +https://example.invalid';

async function discogsFetch(path, token, timeoutMs = 16000) {
  const response = await fetchWithTimeout(`${DISCOGS_ROOT}${path}`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      Authorization: `Discogs token=${token}`
    }
  }, timeoutMs);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Discogs ${response.status}: ${text.slice(0, 120)}`);
  }
  return response.json();
}

function normalizeDiscogsRelease(detail) {
  return {
    id: String(detail.id || ''),
    title: detail.title || '',
    artist: (detail.artists || []).map(artist => artist.name).join(' / '),
    date: detail.released || '',
    year: String(detail.year || ''),
    country: detail.country || '',
    status: detail.status || '',
    format: (detail.formats || []).map(format => {
      const descriptions = format.descriptions?.length ? ` (${format.descriptions.join(', ')})` : '';
      return `${format.name || ''}${descriptions}`.trim();
    }).filter(Boolean).join(' + '),
    labels: (detail.labels || []).map(label => ({ name: label.name || '', catalogNumber: label.catno || '' })),
    catalogNumber: (detail.labels || []).map(label => label.catno).filter(value => value && value !== 'none').join(' / '),
    barcode: (detail.identifiers || []).find(item => /barcode/i.test(item.type || ''))?.value || '',
    uri: detail.uri || '',
    notes: detail.notes || '',
    images: (detail.images || []).map((image, index) => ({
      id: `${detail.id}:${index}`,
      type: image.type || '',
      url: image.uri || image.uri150 || '',
      thumbUrl: image.uri150 || '',
      width: image.width || 0,
      height: image.height || 0
    })),
    source: 'discogs',
    sourceUrl: detail.uri || (detail.id ? `https://www.discogs.com/release/${detail.id}` : '')
  };
}

async function supplementDiscogs({ token, release } = {}) {
  if (!token) {
    return {
      provider: 'discogs',
      status: 'skipped',
      reason: '未配置 DISCOGS_TOKEN；Discogs 仅作为可选补充源',
      release: null,
      images: []
    };
  }
  try {
    const query = new URLSearchParams({ type: 'release', per_page: '5' });
    if (release?.barcode) query.set('barcode', release.barcode);
    else if (release?.catalogNumber) query.set('catno', release.catalogNumber.split('/')[0].trim());
    else {
      query.set('release_title', release?.title || '');
      if (release?.artist) query.set('artist', release.artist);
    }
    const search = await discogsFetch(`/database/search?${query}`, token);
    const results = search.results || [];
    if (!results.length) {
      return { provider: 'discogs', status: 'not-found', reason: 'Discogs 搜索无结果', release: null, images: [] };
    }
    const barcode = String(release?.barcode || '').replace(/\s/g, '');
    const catno = normalizeText(release?.catalogNumber || '');
    let picked = null;
    let matchedBy = '';
    if (barcode) {
      picked = results.find(item => (item.barcode || []).some(code => String(code).replace(/\s/g, '') === barcode));
      if (picked) matchedBy = 'barcode';
    }
    if (!picked && catno) {
      picked = results.find(item => (item.catno || []).some(code => normalizeText(code) === catno || catno.includes(normalizeText(code))));
      if (picked) matchedBy = 'catalog-number';
    }
    if (!picked) {
      picked = results[0];
      matchedBy = 'title-search';
    }
    const detail = await discogsFetch(`/releases/${picked.id}`, token);
    const normalized = normalizeDiscogsRelease(detail);
    return {
      provider: 'discogs',
      status: 'ok',
      matchedBy,
      release: normalized,
      images: normalized.images,
      note: 'Discogs 图片授权与是否平扫独立核验；默认只作补充素材，不当作确认扫描'
    };
  } catch (error) {
    return {
      provider: 'discogs',
      status: 'error',
      reason: error.message,
      release: null,
      images: []
    };
  }
}

module.exports = {
  supplementDiscogs,
  normalizeDiscogsRelease
};
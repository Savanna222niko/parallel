'use strict';

const { fetchWithTimeout, retry, wait, sha256 } = require('../util');

const CAA_ROOT = 'https://coverartarchive.org';
const USER_AGENT = process.env.PHYSICAL_MEDIA_UA || 'ParallelPhysicalMedia/0.2 ( physical-media@example.com )';
const PROBE_TYPES = [
  { caaType: 'front', slot: 'front', size: 1200 },
  { caaType: 'back', slot: 'back', size: 1200 },
  { caaType: 'booklet', slot: 'booklet', size: 1200 },
  { caaType: 'medium', slot: 'disc', size: 1200 },
  { caaType: 'tray', slot: 'tray', size: 1200 },
  { caaType: 'spine', slot: 'spine', size: 1200 }
];

function isImageBuffer(buffer) {
  if (!buffer || buffer.length < 12) return false;
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const png = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const gif = buffer.slice(0, 3).toString('ascii') === 'GIF';
  const webp = buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';
  return jpeg || png || gif || webp;
}

function normalizeCaaImage(image, releaseMbId) {
  const types = (image.types || []).map(type => String(type).toLowerCase());
  const slot = types.includes('front') || image.front ? 'front'
    : types.includes('back') || image.back ? 'back'
      : types.includes('booklet') ? 'booklet'
        : types.includes('medium') ? 'disc'
          : types.includes('tray') ? 'tray'
            : types.includes('spine') ? 'spine'
              : 'other';
  return {
    id: image.id || `${releaseMbId}:${slot}:${image.image || ''}`,
    releaseMbId,
    slot,
    types,
    front: Boolean(image.front),
    back: Boolean(image.back),
    comment: image.comment || '',
    approved: image.approved !== false,
    url: image.image || '',
    thumbUrl: image.thumbnails?.large || image.thumbnails?.small || image.thumbnails?.['250'] || '',
    source: 'cover-art-archive',
    sourceUrl: image.image || `${CAA_ROOT}/release/${releaseMbId}`,
    discoveredVia: 'caa-index'
  };
}

/* Direct CAA JSON is preferred. On networks where CAA returns a 307 to
   archive.org and archive.org is blocked, probe the public CAA image-type
   endpoints (307 = exists, 404/400 = absent) so front/back/booklet/disc/tray/
   spine can still be audited without downloading anything. */
async function probeCoverTypes(releaseMbId) {
  const found = [];
  for (const item of PROBE_TYPES) {
    await wait(180);
    try {
      const response = await fetchWithTimeout(`${CAA_ROOT}/release/${releaseMbId}/${item.caaType}-500`, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT }
      }, 14000);
      const exists = [200, 301, 302, 303, 307, 308].includes(response.status);
      if (exists) {
        found.push({
          id: `${releaseMbId}:${item.caaType}`,
          releaseMbId,
          slot: item.slot,
          types: [item.caaType],
          front: item.slot === 'front',
          back: item.slot === 'back',
          comment: '',
          approved: true,
          url: `${CAA_ROOT}/release/${releaseMbId}/${item.caaType}-${item.size}`,
          thumbUrl: `${CAA_ROOT}/release/${releaseMbId}/${item.caaType}-500`,
          source: 'cover-art-archive',
          sourceUrl: `${CAA_ROOT}/release/${releaseMbId}/${item.caaType}-${item.size}`,
          discoveredVia: 'caa-type-probe'
        });
      }
    } catch (error) {
      return { images: found, probeError: error.message };
    }
  }
  return { images: found };
}

async function fetchReleaseImages(releaseMbId) {
  if (!releaseMbId) throw new Error('fetchReleaseImages requires releaseMbId');
  try {
    const response = await fetchWithTimeout(`${CAA_ROOT}/release/${encodeURIComponent(releaseMbId)}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    }, 12000);
    if (response.ok) {
      const data = await response.json();
      return {
        releaseMbId,
        status: 'ok',
        via: 'caa-index',
        images: (data.images || []).map(image => normalizeCaaImage(image, releaseMbId))
      };
    }
    if (response.status === 404) {
      return { releaseMbId, status: 'no-images', via: 'caa-index', images: [], note: 'CAA 返回 404：该发行无上传图片' };
    }
    throw new Error(`CAA ${response.status}`);
  } catch (error) {
    const probed = await probeCoverTypes(releaseMbId);
    return {
      releaseMbId,
      status: probed.images.length ? 'ok-via-probe' : 'unavailable',
      via: 'caa-type-probe',
      images: probed.images,
      note: `CAA 索引接口不可直连（${error.message}）；改用类型端点探测，仅能判断 front/back/booklet/medium/tray/spine 是否存在`,
      probeError: probed.probeError || ''
    };
  }
}

function proxyUrlFor(originalUrl, width = 1200) {
  return `https://wsrv.nl/?url=${encodeURIComponent(originalUrl)}&output=jpg&n=-1${width ? `&w=${width}` : ''}`;
}

async function fetchImageCandidate(url, timeoutMs = 30000) {
  const response = await fetchWithTimeout(url, {
    redirect: 'follow',
    headers: { 'User-Agent': USER_AGENT, Accept: 'image/*,*/*;q=0.8' }
  }, timeoutMs);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 1024 || !isImageBuffer(buffer)) {
    throw new Error(`not an image (${contentType || 'unknown type'}, ${buffer.length} bytes)`);
  }
  return { buffer, mime: contentType || 'image/jpeg', bytes: buffer.length };
}

async function downloadAssetImage({ url, fallbackUrls = [], width = 1200 } = {}) {
  if (!url && !fallbackUrls.length) throw new Error('no image URL');
  const directCandidates = [url, ...fallbackUrls].filter(Boolean);
  const proxyCandidates = directCandidates.map(candidate => proxyUrlFor(candidate, width));
  const attempts = [];
  for (const candidate of directCandidates) attempts.push({ fetchUrl: candidate, sourceUrl: candidate, via: 'direct' });
  for (let index = 0; index < directCandidates.length; index++) {
    attempts.push({ fetchUrl: proxyCandidates[index], sourceUrl: directCandidates[index], via: 'wsrv-proxy' });
  }
  let lastError;
  for (const attempt of attempts) {
    try {
      const result = await fetchImageCandidate(attempt.fetchUrl);
      return {
        ...result,
        sha256: sha256(result.buffer),
        via: attempt.via,
        sourceUrl: attempt.sourceUrl,
        proxied: attempt.via !== 'direct'
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`image download failed for ${url || fallbackUrls[0]}: ${lastError?.message || 'unknown'}`);
}

module.exports = {
  CAA_ROOT,
  fetchReleaseImages,
  probeCoverTypes,
  downloadAssetImage,
  isImageBuffer,
  normalizeCaaImage,
  proxyUrlFor
};
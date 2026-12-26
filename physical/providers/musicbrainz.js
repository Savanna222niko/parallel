'use strict';

const { fetchWithTimeout, retry, wait, normalizeText } = require('../util');

const MB_ROOT = 'https://musicbrainz.org/ws/2';
const USER_AGENT = process.env.PHYSICAL_MEDIA_UA || 'ParallelPhysicalMedia/0.2 ( physical-media@example.com )';
const MIN_INTERVAL_MS = Number(process.env.MB_MIN_INTERVAL_MS) || 1150;

let queue = Promise.resolve();
let lastRequestAt = 0;

async function mbFetch(path, { timeoutMs = 20000, attempts = 8 } = {}) {
  const run = async () => {
    const elapsed = Date.now() - lastRequestAt;
    if (elapsed < MIN_INTERVAL_MS) await wait(MIN_INTERVAL_MS - elapsed);
    lastRequestAt = Date.now();
    const response = await fetchWithTimeout(`${MB_ROOT}${path}`, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    }, timeoutMs);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const error = new Error(`MusicBrainz ${response.status}: ${text.slice(0, 120)}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  };

  const isRetryable = error => [408, 425, 429, 500, 502, 503, 504].includes(Number(error?.status))
    || /timeout|fetch failed|ECONN|ETIMEDOUT|socket/i.test(String(error?.message || ''));

  // Serialize the whole retry loop so backoff/retries stay behind the queue
  // and respect the MusicBrainz 1 request/second guideline. MusicBrainz may
  // return 503 "busy" in bursts, so use longer bounded backoff and never burn
  // retries on a deterministic 4xx such as 404.
  const task = async () => {
    let lastError;
    for (let index = 0; index < attempts; index++) {
      try {
        return await run();
      } catch (error) {
        lastError = error;
        if (!isRetryable(error) || index === attempts - 1) break;
        const delay = Math.min(15000, 1600 * Math.pow(1.6, index)) + Math.floor(Math.random() * 400);
        await wait(delay);
      }
    }
    throw lastError;
  };
  const result = queue.then(task, task);
  queue = result.catch(() => {});
  return result;
}

function artistCreditText(credits) {
  return (credits || []).map(credit => credit.name || credit.artist?.name || '').join(' / ');
}

function normalizeGroup(group) {
  const artist = artistCreditText(group['artist-credit']);
  return {
    id: group.id,
    title: group.title || '',
    artist,
    date: group['first-release-date'] || '',
    year: String(group['first-release-date'] || '').slice(0, 4),
    primaryType: group['primary-type'] || '',
    secondaryTypes: group['secondary-types'] || [],
    score: Number(group.score) || 0,
    source: 'musicbrainz',
    sourceUrl: `https://musicbrainz.org/release-group/${group.id}`
  };
}

/* Keep the Lucene query deliberately simple: compound fielded queries with
   CJK quotes can be rejected with 503 by MusicBrainz. We search the title
   first and do strict title + artist filtering locally. */
async function searchReleaseGroups({ artist, album, signal } = {}) {
  if (!album) throw new Error('searchReleaseGroups requires album');
  const data = await mbFetch(`/release-group/?query=${encodeURIComponent(`releasegroup:${album}`)}&fmt=json&limit=80`);
  const groups = (data['release-groups'] || []).map(normalizeGroup);
  const albumKey = normalizeText(album);
  const artistKey = normalizeText(artist);
  const filtered = groups.filter(group => {
    const titleKey = normalizeText(group.title);
    const artistMatch = !artistKey || normalizeText(group.artist).includes(artistKey)
      || artistKey.includes(normalizeText(group.artist));
    return artistMatch && (titleKey === albumKey || titleKey.includes(albumKey) || albumKey.includes(titleKey));
  });
  return filtered.length ? filtered : groups;
}

function mediaList(release) {
  return (release.media || []).map((media, index) => ({
    position: media.position || index + 1,
    format: media.format || '',
    name: media.title || '',
    trackCount: media['track-count'] || 0,
    discCount: media['disc-count'] || 0
  }));
}

function normalizeRelease(release, groupId) {
  const labels = (release['label-info'] || [])
    .map(info => ({
      name: info.label?.name || '',
      catalogNumber: info['catalog-number'] || ''
    }))
    .filter(item => item.name || item.catalogNumber);
  const media = mediaList(release);
  const artist = artistCreditText(release['artist-credit']);
  const catalogNumber = labels.map(label => label.catalogNumber).filter(Boolean).join(' / ');
  return {
    id: release.id,
    groupId: release['release-group']?.id || groupId || '',
    title: release.title || '',
    artist,
    date: release.date || '',
    year: String(release.date || '').slice(0, 4),
    country: release.country || '',
    status: release.status || '',
    barcode: release.barcode || '',
    catalogNumber,
    labels,
    format: media.map(item => item.format).filter(Boolean).join(' + '),
    media,
    discCount: media.length,
    trackCount: media[0]?.trackCount || 0,
    packaging: release.packaging || '',
    source: 'musicbrainz',
    sourceUrl: `https://musicbrainz.org/release/${release.id}`
  };
}

async function getReleases(groupId) {
  const data = await mbFetch(`/release/?release-group=${encodeURIComponent(groupId)}&inc=artist-credits+labels+media+release-groups&fmt=json&limit=100`);
  return (data.releases || []).map(release => normalizeRelease(release, groupId));
}

async function getRelease(releaseId) {
  const data = await mbFetch(`/release/${encodeURIComponent(releaseId)}?inc=artist-credits+labels+media+release-groups+recording-level-rels&fmt=json`);
  return normalizeRelease(data, data['release-group']?.id);
}

module.exports = {
  USER_AGENT,
  searchReleaseGroups,
  getReleases,
  getRelease,
  normalizeText
};
const MB_ROOT = 'https://musicbrainz.org/ws/2';
const CAA_ROOT = 'https://coverartarchive.org';
const DISCOGS_ROOT = 'https://api.discogs.com';

export const ASSET_SLOTS = [
  { id: 'front', label: 'Front', component: '盒盖 / 歌词本封面' },
  { id: 'back', label: 'Back', component: '底盒纸质曲目插页' },
  { id: 'medium', label: 'Medium', component: '光盘印刷面' },
  { id: 'booklet', label: 'Booklet', component: '歌词本纸张' },
  { id: 'spine', label: 'Spine', component: '盒体侧脊' },
  { id: 'tray', label: 'Tray', component: 'CD 托盘' }
];

let mbChain = Promise.resolve();
let lastMBRequest = 0;

function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function mbFetch(path, signal) {
  const run = async () => {
    const elapsed = Date.now() - lastMBRequest;
    if (elapsed < 1100) await wait(1100 - elapsed);
    lastMBRequest = Date.now();
    const response = await fetch(`${MB_ROOT}${path}`, {
      headers: { Accept: 'application/json' }, signal
    });
    if (!response.ok) throw new Error(`MusicBrainz ${response.status}`);
    return response.json();
  };
  const result = mbChain.then(run, run);
  mbChain = result.catch(() => {});
  return result;
}

function cleanQuery(value) {
  return String(value || '').replace(/[\\"]/g, ' ').trim();
}

export async function searchReleaseGroups(artist, album, signal) {
  const clauses = [];
  if (cleanQuery(album)) clauses.push(`releasegroup:"${cleanQuery(album)}"`);
  if (cleanQuery(artist)) clauses.push(`artist:"${cleanQuery(artist)}"`);
  if (!clauses.length) throw new Error('请输入艺术家或专辑名称');
  const data = await mbFetch(`/release-group/?query=${encodeURIComponent(clauses.join(' AND '))}&fmt=json&limit=12`, signal);
  return (data['release-groups'] || []).map(group => ({
    id: group.id,
    title: group.title || '未命名发行',
    artist: (group['artist-credit'] || []).map(credit => credit.name || credit.artist?.name || '').join(''),
    year: String(group['first-release-date'] || '').slice(0, 4),
    type: group['primary-type'] || 'Album',
    score: group.score || 0
  }));
}

export async function getReleases(groupId, signal) {
  const data = await mbFetch(`/release/?release-group=${encodeURIComponent(groupId)}&inc=artist-credits+labels+media&fmt=json&limit=100`, signal);
  return (data.releases || []).map(release => ({
    id: release.id,
    title: release.title || '未命名发行',
    artist: (release['artist-credit'] || []).map(credit => credit.name || credit.artist?.name || '').join(''),
    country: release.country || '',
    date: release.date || '',
    barcode: release.barcode || '',
    catalogNumber: release['label-info']?.map(info => info['catalog-number']).find(Boolean) || '',
    format: release.media?.map(media => `${media.format || 'CD'}${media['disc-count'] > 1 ? ` × ${media['disc-count']}` : ''}`).join(' + ') || '',
    status: release.status || '',
    groupId
  }));
}

function caaType(image, type) {
  return (image.types || []).some(value => value.toLowerCase() === type.toLowerCase());
}

function assetFromImage(image, slot, release) {
  return {
    exists: true,
    originalUrl: image.image,
    displayUrl: image.thumbnails?.large || image.thumbnails?.small || image.image,
    width: 0,
    height: 0,
    source: 'Cover Art Archive',
    license: '原始授权待核验',
    component: ASSET_SLOTS.find(item => item.id === slot)?.component || slot,
    releaseMbid: release.id,
    comment: image.comment || '',
    edit: image.edit || null
  };
}

export function manifestFromCAA(release, caa) {
  const images = caa.images || [];
  const manifest = {
    release,
    source: 'MusicBrainz Release + Cover Art Archive',
    fetchedAt: new Date().toISOString(),
    assets: {}
  };
  for (const slot of ASSET_SLOTS) {
    let matches = [];
    if (slot.id === 'front') matches = images.filter(image => image.front || caaType(image, 'Front'));
    else if (slot.id === 'back') matches = images.filter(image => image.back || caaType(image, 'Back'));
    else if (slot.id === 'medium') matches = images.filter(image => caaType(image, 'Medium'));
    else if (slot.id === 'booklet') matches = images.filter(image => caaType(image, 'Booklet'));
    else if (slot.id === 'spine') matches = images.filter(image => caaType(image, 'Spine'));
    else if (slot.id === 'tray') matches = images.filter(image => caaType(image, 'Tray'));
    const assets = matches.map(image => assetFromImage(image, slot.id, release));
    manifest.assets[slot.id] = slot.id === 'booklet'
      ? assets
      : (assets[0] || emptyAsset(slot.id, release.id));
  }
  return manifest;
}

export function emptyAsset(slot, releaseMbid = '') {
  return {
    exists: false,
    originalUrl: '',
    displayUrl: '',
    width: 0,
    height: 0,
    source: '未提供',
    license: '无图片 · 使用默认结构',
    component: ASSET_SLOTS.find(item => item.id === slot)?.component || slot,
    releaseMbid
  };
}

export function localManifest(album) {
  const release = {
    id: '', title: album.name, artist: album.artist, country: '', date: '',
    barcode: '', catalogNumber: '', format: 'Local library', status: 'Local metadata', groupId: ''
  };
  const manifest = {
    release,
    source: '本地曲库 · 尚未绑定具体发行版本',
    fetchedAt: new Date().toISOString(),
    assets: {}
  };
  for (const slot of ASSET_SLOTS) {
    if (slot.id === 'front' && album.cover) {
      manifest.assets.front = {
        ...emptyAsset('front'), exists: true, originalUrl: album.cover, displayUrl: album.cover,
        source: '本地音频封面 / 用户编辑封面', license: '本地素材 · 非发行扫描件'
      };
    } else manifest.assets[slot.id] = slot.id === 'booklet' ? [] : emptyAsset(slot.id);
  }
  return manifest;
}

export async function fetchReleaseManifest(release, signal) {
  const response = await fetch(`${CAA_ROOT}/release/${encodeURIComponent(release.id)}`, {
    headers: { Accept: 'application/json' }, signal
  });
  if (response.status === 404) {
    const empty = { release, source: 'MusicBrainz Release · CAA 无图片', assets: {} };
    for (const slot of ASSET_SLOTS) empty.assets[slot.id] = slot.id === 'booklet' ? [] : emptyAsset(slot.id, release.id);
    return empty;
  }
  if (!response.ok) throw new Error(`Cover Art Archive ${response.status}`);
  return manifestFromCAA(release, await response.json());
}

async function discogsFetch(path, token, signal) {
  if (!token) throw new Error('Discogs Token 未配置');
  const response = await fetch(`${DISCOGS_ROOT}${path}`, {
    headers: { Accept: 'application/json', Authorization: `Discogs token=${token}` }, signal
  });
  if (!response.ok) throw new Error(`Discogs ${response.status}`);
  return response.json();
}

export async function supplementWithDiscogs(release, token, signal) {
  if (!token) return { ...release, discogsStatus: '未配置 Token · 仅使用 MusicBrainz 元数据' };
  const query = new URLSearchParams({ type: 'release', per_page: '3' });
  if (release.barcode) query.set('barcode', release.barcode);
  else if (release.catalogNumber) query.set('catno', release.catalogNumber);
  else {
    query.set('release_title', release.title || '');
    if (release.artist) query.set('artist', release.artist);
  }
  const data = await discogsFetch(`/database/search?${query}`, token, signal);
  const exact = (data.results || []).find(item => {
    const barcode = (item.barcode || []).find(Boolean);
    return !release.barcode || (barcode && barcode.replace(/\s/g, '') === release.barcode.replace(/\s/g, ''));
  }) || data.results?.[0];
  if (!exact) return { ...release, discogsStatus: 'Discogs 未找到对应发行' };
  const detail = await discogsFetch(`/releases/${exact.id}`, token, signal);
  return {
    ...release,
    discogsId: String(detail.id),
    country: release.country || detail.country || '',
    catalogNumber: release.catalogNumber || detail.labels?.map(label => label.catno).find(value => value && value !== 'none') || '',
    format: release.format || detail.formats?.map(format => `${format.name}${format.descriptions?.length ? ` (${format.descriptions.join(', ')})` : ''}`).join(' + ') || '',
    discogsStatus: 'Discogs 元数据已补充 · 图片未混入 CAA 素材',
    discogsUri: detail.uri || '',
    discogsImageLicense: 'Discogs 图片授权独立核验，未自动用于 3D 部件'
  };
}

export async function measureManifest(manifest, onAsset) {
  const jobs = [];
  for (const slot of ASSET_SLOTS) {
    const value = manifest.assets[slot.id];
    const assets = Array.isArray(value) ? value : [value];
    assets.forEach((asset, index) => {
      if (!asset?.exists || !asset.originalUrl) return;
      jobs.push(measureImage(asset.originalUrl).then(size => {
        Object.assign(asset, size);
        onAsset?.(slot.id, index, asset);
      }).catch(() => {}));
    });
  }
  await Promise.all(jobs);
  return manifest;
}

function measureImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (/^https?:/i.test(url)) image.crossOrigin = 'anonymous';
    const timer = setTimeout(() => { image.src = ''; reject(new Error('image timeout')); }, 20000);
    image.onload = () => { clearTimeout(timer); resolve({ width: image.naturalWidth, height: image.naturalHeight }); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('image unavailable')); };
    image.src = url;
  });
}

export function manifestCompleteness(manifest) {
  if (!manifest) return { present: 0, total: ASSET_SLOTS.length };
  let present = 0;
  for (const slot of ASSET_SLOTS) {
    const value = manifest.assets?.[slot.id];
    if (Array.isArray(value) ? value.some(asset => asset.exists) : value?.exists) present += 1;
  }
  return { present, total: ASSET_SLOTS.length };
}

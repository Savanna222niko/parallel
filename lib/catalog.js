/* 在线音乐目录：只存元数据与来源 ID，不存音频。 */
const fs = require('fs');
const path = require('path');

const empty = () => ({ version: 1, albums: [], tracks: [], playlists: [], updatedAt: 0 });
const file = (userData) => path.join(userData, 'catalog.json');

function read(userData) {
  try {
    const raw = JSON.parse(fs.readFileSync(file(userData), 'utf8'));
    return {
      version: 1,
      albums: Array.isArray(raw.albums) ? raw.albums : [],
      tracks: Array.isArray(raw.tracks) ? raw.tracks : [],
      playlists: Array.isArray(raw.playlists) ? raw.playlists : [],
      updatedAt: Number(raw.updatedAt) || 0
    };
  } catch {
    return empty();
  }
}

function write(userData, data) {
  const next = { ...empty(), ...(data || {}), updatedAt: Date.now() };
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(file(userData), JSON.stringify(next));
  return next;
}

function normalizeAlbum(album) {
  if (!album || !album.id) return null;
  const tracks = Array.isArray(album.tracks) ? album.tracks.filter(Boolean) : [];
  const sources = [...new Set([
    ...(Array.isArray(album.sources) ? album.sources : []),
    ...tracks.map(t => t && t.source).filter(Boolean),
    album.primarySource
  ].filter(Boolean))];
  return {
    ...album,
    key: album.key || album.id,
    name: album.name || album.title || '未知专辑',
    artist: album.artist || '未知艺术家',
    cover: album.cover || (tracks[0] && (tracks[0].cover || tracks[0].artwork)) || '',
    releaseYear: String(album.releaseYear || album.year || ''),
    tracks,
    sources: sources.length ? sources : ['netease'],
    primarySource: album.primarySource || sources[0] || 'netease',
    addedBy: album.addedBy || 'auto'
  };
}

function upsertAlbums(userData, albums) {
  const store = read(userData);
  const next = (albums || []).map(normalizeAlbum).filter(Boolean);
  if (!next.length) return store;

  const byId = new Map(store.albums.map(a => [a.id, a]));
  for (const album of next) byId.set(album.id, album);
  store.albums = [...byId.values()];

  const tracks = new Map(store.tracks.map(t => [t.id, t]));
  for (const album of next) {
    for (const t of album.tracks) {
      if (t && t.id) tracks.set(t.id, { ...t, albumId: t.albumId || album.id, cover: t.cover || album.cover });
    }
  }
  store.tracks = [...tracks.values()];
  return write(userData, store);
}

function removeAlbum(userData, id) {
  const store = read(userData);
  store.albums = store.albums.filter(a => a.id !== id);
  const keep = new Set(store.albums.flatMap(a => (a.tracks || []).map(t => t.id)));
  store.tracks = store.tracks.filter(t => t.albumId !== id || keep.has(t.id));
  return write(userData, store);
}

function clear(userData) {
  return write(userData, empty());
}

module.exports = { read, write, upsertAlbums, removeAlbum, clear, normalizeAlbum };

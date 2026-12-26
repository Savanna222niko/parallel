/* 渲染层目录合并：本地库 + 手动导入 + 在线元数据目录，统一喂给 Cover Flow。 */
(function () {
  function normAlbum(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[（(][^)）]*[)）]/g, '')
      .replace(/[\s.·'’\-_]/g, '');
  }

  function trackKey(t) {
    if (!t) return '';
    if (t.source === 'local') return t.path || t.id || '';
    if (t.source === 'apple') return 'am:' + (t.amId || t.catalogId || t.id || '');
    return (t.source || 'x') + ':' + (t.sourceId || t.id || '');
  }

  function groupLocal(library, customAlbums) {
    const map = new Map();
    for (const t of (library || [])) {
      const name = t.album || '未知专辑';
      const key = normAlbum(name);
      if (!map.has(key)) {
        map.set(key, {
          key, id: key, name,
          artist: t.artist || '未知艺术家',
          tracks: [], cover: null,
          sources: ['local'], primarySource: 'local'
        });
      }
      const a = map.get(key);
      a.tracks.push(t);
      if (!a.cover && t.cover) a.cover = t.cover;
    }
    for (const c of (customAlbums || [])) {
      const key = c.key || normAlbum(c.name);
      if (!map.has(key)) {
        map.set(key, {
          key, id: key, name: c.name,
          artist: c.artist || '未知艺术家',
          tracks: [], cover: c.cover || null,
          custom: true, sources: ['local'], primarySource: 'local'
        });
      }
    }
    return [...map.values()];
  }

  function normalizeOnlineAlbum(album) {
    if (!album || !album.id) return null;
    const tracks = (album.tracks || []).map(t => ({
      ...t,
      source: t.source || 'netease',
      albumId: t.albumId || album.id,
      cover: t.cover || album.cover || ''
    }));
    const sources = [...new Set([...(album.sources || []), ...tracks.map(t => t.source), 'netease'])];
    return {
      ...album,
      id: album.id,
      key: album.id,
      name: album.name || '未知专辑',
      artist: album.artist || (tracks[0] && tracks[0].artist) || '未知艺术家',
      cover: album.cover || (tracks[0] && tracks[0].cover) || '',
      releaseYear: String(album.releaseYear || (tracks[0] && tracks[0].year) || ''),
      tracks,
      sources,
      primarySource: album.primarySource || 'netease',
      addedBy: album.addedBy || 'auto'
    };
  }

  function buildAlbums({ library = [], catalog = null, customAlbums = [], scope = 'all', source = 'all' } = {}) {
    const online = (catalog && Array.isArray(catalog.albums) ? catalog.albums : [])
      .map(normalizeOnlineAlbum).filter(Boolean);
    let albums = groupLocal(library, customAlbums);
    if (scope !== 'local') albums = albums.concat(online);
    if (source === 'local') albums = albums.filter(a => (a.sources || []).includes('local'));
    if (source === 'netease') albums = albums.filter(a => (a.sources || []).includes('netease'));
    return albums;
  }

  function findByTrack(albums, track) {
    if (!track) return null;
    if (track.albumId) {
      const hit = (albums || []).find(a => a.id === track.albumId || a.key === track.albumId);
      if (hit) return hit;
    }
    const norm = normAlbum(track.album || '');
    return (albums || []).find(a => normAlbum(a.name) === norm) || null;
  }

  window.CatalogStore = { normAlbum, trackKey, groupLocal, normalizeOnlineAlbum, buildAlbums, findByTrack };
})();

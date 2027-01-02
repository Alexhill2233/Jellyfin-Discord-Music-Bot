// Optional Lidarr hook. Everything comes from environment variables, so no keys live in the repo.
const BASE = (process.env.LIDARR_URL || '').replace(/\/$/, '');
const KEY = process.env.LIDARR_API_KEY || '';
const enabled = () => !!(BASE && KEY);
const MBID = /^[0-9a-f-]{36}$/i;

async function api(path, params = {}, method = 'GET', body) {
  const res = await fetch(`${BASE}/api/v1${path}?${new URLSearchParams(params)}`, {
    method, headers: { 'X-Api-Key': KEY, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`Lidarr returned ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res.status === 204 ? null : res.json();
}
const card = a => ({
  id: a.foreignAlbumId, title: a.title, artist: a.artist?.artistName || 'Unknown artist', year: (a.releaseDate || '').slice(0, 4),
  type: a.albumType || 'Album', art: a.images?.find(i => i.coverType === 'cover')?.remoteUrl || '', inLibrary: a.id > 0,
});
const need = () => { if (!enabled()) throw new Error('Music requests are not set up (Lidarr is missing)'); };

async function search(term, limit = 12) {
  need();
  return (await api('/album/lookup', { term })).slice(0, limit).map(card);
}

async function request(id) {
  need();
  if (!MBID.test(id)) throw new Error('That is not a valid album id');
  const [album] = await api('/album/lookup', { term: `lidarr:${id}` });
  if (!album) throw new Error('Lidarr could not find that album');
  if (album.id > 0) { // Lidarr already knows it: make sure it is monitored and search again
    await api('/album/monitor', {}, 'PUT', { albumIds: [album.id], monitored: true });
    await api('/command', {}, 'POST', { name: 'AlbumSearch', albumIds: [album.id] });
    return { ...card(album), status: 'search' };
  }
  const pick = async (path, env) => { const list = await api(path); return list.find(x => String(x.id) === process.env[env]) || list[0]; };
  const root = process.env.LIDARR_ROOT_FOLDER || (await api('/rootfolder'))[0]?.path;
  const quality = await pick('/qualityprofile', 'LIDARR_QUALITY_PROFILE_ID');
  const meta = await pick('/metadataprofile', 'LIDARR_METADATA_PROFILE_ID');
  if (!root || !quality || !meta) throw new Error('Lidarr needs a root folder plus quality and metadata profiles');
  await api('/album', {}, 'POST', {
    ...album, monitored: true, addOptions: { searchForNewAlbum: true },
    artist: { ...album.artist, monitored: true, qualityProfileId: quality.id, metadataProfileId: meta.id, rootFolderPath: root,
      addOptions: { monitor: 'none', searchForMissingAlbums: false } },
  });
  return { ...card(album), status: 'requested' };
}
module.exports = { enabled, search, request, MBID };

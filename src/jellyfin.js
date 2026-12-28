const BASE = (process.env.JELLYFIN_URL || '').replace(/\/$/, '');
const AUTH = `MediaBrowser Token="${process.env.JELLYFIN_API_KEY}"`;
let userId;
async function api(path, params = {}, method = 'GET', body) {
  const res = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
    method, headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Jellyfin returned ${res.status}`);
  return res.status === 204 ? null : res.json();
}
async function user() {
  if (userId) return userId;
  const name = (process.env.JELLYFIN_USERNAME || '').toLowerCase();
  const found = (await api('/Users')).find(u => u.Name.toLowerCase() === name);
  if (!found) throw new Error('JELLYFIN_USERNAME does not match a Jellyfin user');
  return (userId = found.Id);
}
const track = i => ({
  id: i.Id, title: i.Name,
  artist: i.Artists?.join(', ') || i.AlbumArtist || 'Unknown artist',
  duration: Math.floor((i.RunTimeTicks || 0) / 1e7),
  art: `${BASE}/Items/${i.AlbumId || i.Id}/Images/Primary?maxWidth=400`,
});
const items = async p => (await api('/Items', { userId: await user(), Recursive: true, ...p })).Items;
module.exports = {
  AUTH,
  streamUrl: id => `${BASE}/Audio/${encodeURIComponent(id)}/stream?static=true`,
  search: async (q, limit = 25) => (await items({ searchTerm: q, IncludeItemTypes: 'Audio', Limit: limit })).map(track),
  item: async id => (await items({ Ids: id, IncludeItemTypes: 'Audio' })).map(track),
  playlists: async () => (await items({ IncludeItemTypes: 'Playlist' })).map(p => ({ id: p.Id, name: p.Name })),
  playlistTracks: async id => (await api(`/Playlists/${encodeURIComponent(id)}/Items`, { userId: await user() }))
    .Items.filter(i => i.Type === 'Audio').map(track),
  createPlaylist: async (Name, Ids) => api('/Playlists', {}, 'POST', { Name, Ids, UserId: await user(), MediaType: 'Audio' }),
};

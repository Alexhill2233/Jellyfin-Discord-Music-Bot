const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { ShardingManager, ShardClientUtil, REST, Routes, SlashCommandBuilder } = require('discord.js');
const jf = require('./jellyfin');
const settings = require('./settings');
const stats = require('./stats');
const lidarr = require('./lidarr');
const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, PUBLIC_URL, SHARDS = 'auto' } = process.env;
const manager = new ShardingManager(path.join(__dirname, 'shard.js'), {
  token: DISCORD_TOKEN, totalShards: SHARDS === 'auto' ? 'auto' : Number(SHARDS),
});
manager.on('shardCreate', s => console.log(`Shard ${s.id} starting`));

const cmd = (name, text) => new SlashCommandBuilder().setName(name).setDescription(text);
const named = (c, what) => c.addStringOption(o => o.setName('name').setDescription(what).setRequired(true).setAutocomplete(true));
const commands = [
  named(cmd('play', 'Play a song'), 'Song'), named(cmd('playlist', 'Play a playlist'), 'Playlist'),
  cmd('volume', 'Set volume').addIntegerOption(o => o.setName('level').setDescription('0-150').setMinValue(0).setMaxValue(150).setRequired(true)),
  cmd('rewind', 'Rewind').addIntegerOption(o => o.setName('seconds').setDescription('Default 10').setMinValue(1)),
  cmd('skip', 'Next song'), cmd('previous', 'Previous song'), cmd('pause', 'Pause or resume'),
  cmd('stop', 'Stop and leave'), cmd('queue', 'Show queue'), cmd('nowplaying', 'Current song'),
  cmd('loop', 'Set repeat mode').addStringOption(o => o.setName('mode').setDescription('Leave empty to cycle')
    .addChoices({ name: 'Off', value: 'off' }, { name: 'Song', value: 'track' }, { name: 'Queue', value: 'queue' })),
  cmd('effect', 'Toggle an audio effect').addStringOption(o => o.setName('name').setDescription('Effect').setRequired(true)
    .addChoices(...['bassboost', 'treble', 'nightcore', 'vaporwave', '8d', 'karaoke', 'normalise', 'off'].map(v => ({ name: v, value: v })))),
  cmd('request', 'Request an album from Lidarr').addStringOption(o => o.setName('album').setDescription('Album or artist').setRequired(true).setAutocomplete(true)),
  cmd('clear', 'Clear the queue'), cmd('panel', 'Link to the web panel'),
].map(c => c.toJSON());

const app = express();
const sessions = new Map();
const base = (PUBLIC_URL || '').replace(/\/$/, '');
const redirect = `${base}/callback`;
const cookie = (req, name) => req.headers.cookie?.match(new RegExp(`(?:^|; )${name}=([^;]+)`))?.[1];
const opts = maxAge => ({ httpOnly: true, sameSite: 'lax', secure: base.startsWith('https'), maxAge });
const wrap = fn => (req, res) => fn(req, res).catch(e => res.status(400).json({ error: e.message }));
app.use(express.json());
app.get('/login', (req, res) => {
  const state = crypto.randomUUID();
  res.cookie('state', state, opts(600000));
  res.redirect(`https://discord.com/oauth2/authorize?${new URLSearchParams({
    client_id: DISCORD_CLIENT_ID, response_type: 'code', scope: 'identify guilds', redirect_uri: redirect, state })}`);
});
app.get('/callback', wrap(async (req, res) => {
  if (!req.query.state || req.query.state !== cookie(req, 'state')) throw new Error('Login expired, try again');
  const token = await (await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: DISCORD_CLIENT_ID, client_secret: DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code', code: req.query.code, redirect_uri: redirect }),
  })).json();
  const get = async p => {
    const r = await fetch(`https://discord.com/api${p}`, { headers: { Authorization: `Bearer ${token.access_token}` } });
    if (!r.ok) throw new Error('Discord login failed');
    return r.json();
  };
  const [user, guilds] = await Promise.all([get('/users/@me'), get('/users/@me/guilds')]);
  const sid = crypto.randomUUID();
  sessions.set(sid, { user, guilds, expires: Date.now() + 86400000 });
  res.cookie('sid', sid, opts(86400000)).redirect('/');
}));
app.get('/logout', (req, res) => { sessions.delete(cookie(req, 'sid')); res.redirect('/'); });
app.use('/api', (req, res, next) => {
  req.session = sessions.get(cookie(req, 'sid'));
  if (!req.session || req.session.expires < Date.now()) return res.status(401).json({ error: 'Log in' });
  next();
});
// Only people who share a server with the bot may browse the library
const shared = async session => {
  const ids = new Set((await manager.broadcastEval(c => [...c.guilds.cache.keys()])).flat());
  const list = session.guilds.filter(g => ids.has(g.id)).map(g => ({ id: g.id, name: g.name }));
  if (!list.length) throw new Error('You do not share a server with the bot');
  return list;
};
app.get('/api/guilds', wrap(async (req, res) => {
  const ids = new Set((await manager.broadcastEval(c => [...c.guilds.cache.keys()])).flat());
  const info = g => ({ id: g.id, name: g.name, icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128` : '' });
  const invite = id => `https://discord.com/oauth2/authorize?${new URLSearchParams({
    client_id: DISCORD_CLIENT_ID, scope: 'bot applications.commands', permissions: '3146752', guild_id: id, disable_guild_select: 'true' })}`;
  const mine = req.session.guilds;
  res.json({
    joined: mine.filter(g => ids.has(g.id)).map(info),
    invitable: mine.filter(g => !ids.has(g.id) && (g.owner || BigInt(g.permissions || 0) & 0x28n)).map(g => ({ ...info(g), invite: invite(g.id) })),
  });
}));
app.get('/api/stats', wrap(async (req, res) => {
  const g = String(req.query.guild || '');
  if (!req.session.guilds.some(x => x.id === g)) throw new Error('Not your server');
  res.json(stats.summary(g));
}));
app.get('/api/search', wrap(async (req, res) => { await shared(req.session); res.json(await jf.search(String(req.query.q || ''))); }));
app.get('/api/playlists', wrap(async (req, res) => { await shared(req.session); res.json(await jf.playlists()); }));
const control = wrap(async (req, res) => {
  const { guild, action = 'state' } = req.params;
  if (!req.session.guilds.some(g => g.id === guild)) throw new Error('Not your server');
  res.json(await manager.broadcastEval((c, x) => c.run(x.guild, x.action, x.args, x.user), {
    shard: ShardClientUtil.shardIdForGuildId(guild, manager.totalShards),
    context: { guild, action, args: req.body || {}, user: req.session.user.id },
  }));
});
app.get('/api/guild/:guild', control);
app.post('/api/guild/:guild/:action', control);
let owners = new Set();
app.get('/api/me', (req, res) => {
  const u = req.session.user;
  res.json({
    id: u.id, name: u.global_name || u.username, owner: owners.has(u.id), settings: settings.get(),
    avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64`
      : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png`,
  });
});
app.post('/api/settings', wrap(async (req, res) => {
  if (!owners.has(req.session.user.id)) throw new Error('Only the bot owner can change settings');
  const saved = settings.set(req.body || {});
  manager.broadcastEval(c => c.updatePresence?.()).catch(() => {});
  res.json(saved);
}));
const canRequest = req => settings.get().requests === 'everyone' || owners.has(req.session.user.id);
const lidarrGate = async req => {
  await shared(req.session);
  if (!lidarr.enabled()) throw new Error('Music requests are not set up on this bot');
  if (!canRequest(req)) throw new Error('Music requests are limited to the bot owner');
};
app.get('/api/lidarr', wrap(async (req, res) => res.json({ enabled: lidarr.enabled(), allowed: lidarr.enabled() && canRequest(req) })));
app.get('/api/lidarr/search', wrap(async (req, res) => { await lidarrGate(req); res.json(await lidarr.search(String(req.query.q || ''))); }));
app.post('/api/lidarr/request', wrap(async (req, res) => { await lidarrGate(req); res.json(await lidarr.request(String((req.body || {}).id || ''))); }));
app.use(express.static(path.join(__dirname, '..', 'public')));
(async () => {
  const rest = new REST().setToken(DISCORD_TOKEN);
  await rest.put(Routes.applicationCommands(DISCORD_CLIENT_ID), { body: commands });
  try {
    const a = await rest.get(Routes.oauth2CurrentApplication());
    owners = new Set([a.owner?.id, ...(a.team?.members || []).map(m => m.user.id)].filter(Boolean));
  } catch (e) { console.error('Could not look up the bot owner:', e.message); }
  await manager.spawn();
  app.listen(3000, () => console.log('Panel on port 3000'));
})().catch(e => { console.error(e); process.exit(1); });

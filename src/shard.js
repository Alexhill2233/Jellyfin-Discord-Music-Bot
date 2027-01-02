const { Client, GatewayIntentBits, EmbedBuilder, ActivityType, Events } = require('discord.js');
const getPlayer = require('./player');
const jf = require('./jellyfin');
const S = require('./settings');
const stats = require('./stats');
const lidarr = require('./lidarr');
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const panel = process.env.PUBLIC_URL || '';
const host = () => { try { return new URL(panel).host; } catch { return ''; } };
const fmt = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const isId = v => /^[0-9a-f]{32}$/i.test(v || '');
const fail = m => ({ embeds: [new EmbedBuilder().setColor(0xe5484d).setDescription('⚠️ ' + m)] });

let owners;
async function isOwner(id) {
  if (!owners) { const o = (await client.application.fetch()).owner; owners = new Set(o?.members ? [...o.members.keys()] : [o?.id]); }
  return owners.has(id);
}

// Shared by slash commands and the web panel
client.run = async (guildId, action, args, userId) => {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) throw new Error('Bot is not in that server');
  const member = await guild.members.fetch(userId);
  const p = getPlayer(guild);
  if (action !== 'state') stats.record('request', { guild: guildId, userId, user: member.displayName || member.user?.username || userId, action });
  const allowed = c => c?.isVoiceBased() && c.permissionsFor(member).has(['ViewChannel', 'Connect']);
  if (['join', 'add', 'playlist'].includes(action)) {
    const id = args.channelId || member.voice.channelId || p.channelId;
    if (!allowed(guild.channels.cache.get(id))) throw new Error('Join or pick a voice channel first');
    const tracks = action === 'add' ? await jf.item(args.id) : action === 'playlist' ? await jf.playlistTracks(args.id) : [];
    await p.connect(id);
    p.add(tracks, !!args.next);
  } else if (action === 'skip') p.next();
  else if (action === 'previous') p.previous();
  else if (action === 'seek' && p.current) p.start(Number(args.to ?? p.position + Number(args.by)) || 0);
  else if (action === 'pause') p.togglePause();
  else if (action === 'stop') p.destroy();
  else if (action === 'clear') p.queue = [];
  else if (action === 'effect') p.setEffects(args.name);
  else if (action === 'loop') {
    const modes = ['off', 'track', 'queue'];
    p.loop = modes.includes(args.mode) ? args.mode : modes[(modes.indexOf(p.loop) + 1) % 3];
  } else if (action === 'volume') {
    p.volume = Math.max(0, Math.min(150, Number(args.value) || 0));
    p.vol?.setVolume(p.volume / 100);
  } else if (action === 'remove') p.queue.splice(Number(args.index), 1);
  else if (action === 'shuffle') {
    for (let i = p.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [p.queue[i], p.queue[j]] = [p.queue[j], p.queue[i]];
    }
  } else if (action === 'save') {
    const ids = [p.current, ...p.queue].filter(Boolean).map(t => t.id);
    if (!ids.length || !args.name) throw new Error('Nothing to save');
    await jf.createPlaylist(String(args.name).slice(0, 80), ids);
  }
  return {
    current: p.current, queue: p.queue, position: p.position, paused: p.paused, volume: p.volume, loop: p.loop, effects: p.effects,
    channelId: p.channelId || member.voice.channelId,
    channels: guild.channels.cache.filter(allowed).map(c => ({ id: c.id, name: c.name })),
  };
};

function embed(title, s, { track = s.current, list } = {}) {
  const cfg = S.get();
  const e = new EmbedBuilder().setColor(cfg.embedColor).setTitle(title).setFooter({ text: cfg.name });
  if (panel) e.setURL(panel);
  if (list) return e.setDescription(list.length ? list.map((t, n) => `${n + 1}. **${t.title}** · ${t.artist} \`${fmt(t.duration)}\``).join('\n').slice(0, 4000) : 'The queue is empty.');
  if (!track) return e.setDescription('Nothing is playing. Use `/play` to start.');
  const live = track.id === s.current?.id;
  const done = live ? Math.round(Math.min(1, s.position / (track.duration || 1)) * 14) : 0;
  const line = live ? `${'▬'.repeat(done)}🔘${'▬'.repeat(14 - done)}\n${fmt(s.position)} / ${fmt(track.duration)}` : `\`${fmt(track.duration)}\``;
  e.setDescription(`**${track.title}**\n${track.artist}\n\n${line}`).setThumbnail(track.art);
  if (live) e.addFields({ name: 'Volume', value: `${s.volume}%`, inline: true }, { name: 'Loop', value: s.loop, inline: true }, { name: 'Up next', value: String(s.queue.length), inline: true });
  return e;
}

client.on('interactionCreate', async i => {
  if (i.isAutocomplete()) {
    let out = [];
    try {
      const q = i.options.getFocused();
      if (i.commandName === 'play' && q.length >= 2) out = (await jf.search(q, 15)).map(t => ({ name: `${t.title} · ${t.artist}`.slice(0, 100), value: t.id }));
      if (i.commandName === 'request' && lidarr.enabled() && q.length >= 3) out = (await lidarr.search(q, 10)).map(a => ({ name: `${a.title} · ${a.artist}${a.year ? ` (${a.year})` : ''}`.slice(0, 100), value: a.id }));
      if (i.commandName === 'playlist') out = (await jf.playlists()).filter(p => p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 25).map(p => ({ name: p.name.slice(0, 100), value: p.id }));
    } catch {}
    return i.respond(out).catch(() => {});
  }
  if (!i.isChatInputCommand() || !i.guildId) return;
  try {
    await i.deferReply();
    const run = (action, args = {}) => client.run(i.guildId, action, args, i.user.id);
    let name = i.commandName, track, title;
    const args = {};
    if (name === 'panel') {
      const cfg = S.get();
      return await i.editReply({ embeds: [new EmbedBuilder().setColor(cfg.embedColor).setTitle(`${cfg.name} web panel`).setURL(panel).setDescription(`Control the queue, playlists and volume from your browser:\n${panel}`)] });
    }
    if (name === 'request') {
      if (!lidarr.enabled()) return await i.editReply(fail('Music requests are not set up on this bot.'));
      if (S.get().requests !== 'everyone' && !(await isOwner(i.user.id))) return await i.editReply(fail('Only the bot owner can request music right now.'));
      const q = i.options.getString('album');
      const id = lidarr.MBID.test(q) ? q : (await lidarr.search(q, 1))[0]?.id;
      if (!id) return await i.editReply(fail('Lidarr found nothing for that search.'));
      const a = await lidarr.request(id), cfg = S.get();
      return await i.editReply({ embeds: [new EmbedBuilder().setColor(cfg.embedColor).setTitle(a.status === 'search' ? 'Already in Lidarr, searching again' : 'Requested').setThumbnail(a.art || null)
        .setDescription(`**${a.title}**\n${a.artist}${a.year ? ` (${a.year})` : ''}\n\nLidarr will download it and it will appear in Jellyfin after the next library scan.`).setFooter({ text: cfg.name })] });
    }
    if (name === 'play' || name === 'playlist') {
      const q = i.options.getString('name');
      args.channelId = i.member.voice.channelId;
      if (!args.channelId) return await i.editReply(fail('Join a voice channel first.'));
      if (name === 'play') {
        track = (isId(q) ? await jf.item(q) : await jf.search(q, 1))[0];
        if (!track) return await i.editReply(fail('Nothing found in Jellyfin.'));
        args.id = track.id; name = 'add';
      } else {
        const all = await jf.playlists();
        const pl = all.find(p => p.id === q) || all.find(p => p.name.toLowerCase().includes(q.toLowerCase()));
        if (!pl) return await i.editReply(fail('No playlist found with that name.'));
        args.id = pl.id; title = `Playlist loaded: ${pl.name}`;
      }
    } else if (!['queue', 'nowplaying'].includes(name)) {
      if (i.member.voice.channelId !== (await run('state')).channelId) return await i.editReply(fail('Join my voice channel first.'));
    }
    if (name === 'volume') args.value = i.options.getInteger('level');
    if (name === 'effect') args.name = i.options.getString('name');
    if (name === 'loop') args.mode = i.options.getString('mode');
    if (name === 'rewind') { name = 'seek'; args.by = -(i.options.getInteger('seconds') || 10); }
    const s = await run(name, args);
    const M = S.get().messages;
    const titles = {
      skip: M.skipped, previous: M.previous, pause: s.paused ? M.paused : M.resumed, seek: M.rewound, stop: M.stopped,
      loop: `Loop: ${s.loop}`, clear: M.cleared, volume: `Volume: ${s.volume}%`, queue: M.queue, nowplaying: M.nowPlaying,
      effect: `Effects: ${s.effects.join(', ') || 'off'}`,
    };
    if (name === 'add') title = s.current?.id === track.id && !s.queue.length ? M.nowPlaying : `${M.added} (position ${s.queue.length})`;
    await i.editReply({ embeds: [embed(titles[name] || title, s, { track: track || s.current, list: name === 'queue' ? s.queue.slice(0, 10) : undefined })], allowedMentions: { parse: [] } });
  } catch (e) {
    await i.editReply(fail(e.message)).catch(() => {});
  }
});

let tick = 0;
const TYPES = { playing: ActivityType.Playing, listening: ActivityType.Listening, watching: ActivityType.Watching, competing: ActivityType.Competing };
function presence() {
  const cfg = S.get(true);
  const active = [...getPlayer.all.values()].filter(p => p.current && !p.paused);
  const custom = { name: cfg.statusText.replaceAll('{panel}', host() || 'web panel').replaceAll('{servers}', String(client.guilds.cache.size)).slice(0, 128) || 'music', type: TYPES[cfg.statusType] };
  const song = active.length && { type: ActivityType.Listening, name: (active.length === 1 ? `${active[0].current.title} · ${active[0].current.artist}` : `music in ${active.length} servers`).slice(0, 128) };
  const options = cfg.status === 'custom' || !song ? [custom] : cfg.status === 'song' ? [song] : [song, custom];
  client.user.setPresence({ activities: [options[tick++ % options.length]], status: cfg.presence });
}
client.updatePresence = presence;
client.once(Events.ClientReady, () => { presence(); setInterval(presence, 20000); });
client.login(process.env.DISCORD_TOKEN);

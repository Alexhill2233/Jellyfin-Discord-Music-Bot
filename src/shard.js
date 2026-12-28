const { Client, GatewayIntentBits } = require('discord.js');
const getPlayer = require('./player');
const jf = require('./jellyfin');
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });

// Shared by slash commands and the web panel
client.run = async (guildId, action, args, userId) => {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) throw new Error('Bot is not in that server');
  const member = await guild.members.fetch(userId);
  const p = getPlayer(guild);
  const allowed = c => c?.isVoiceBased() && c.permissionsFor(member).has(['ViewChannel', 'Connect']);
  if (['join', 'add', 'playlist'].includes(action)) {
    const id = args.channelId || member.voice.channelId || p.channelId;
    if (!allowed(guild.channels.cache.get(id))) throw new Error('Join or pick a voice channel first');
    const tracks = action === 'add' ? await jf.item(args.id) : action === 'playlist' ? await jf.playlistTracks(args.id) : [];
    await p.connect(id);
    p.add(tracks);
  } else if (action === 'skip') p.next();
  else if (action === 'previous') p.previous();
  else if (action === 'seek' && p.current) p.start(Number(args.to ?? p.position + Number(args.by)) || 0);
  else if (action === 'pause') p.togglePause();
  else if (action === 'stop') p.destroy();
  else if (action === 'volume') {
    p.volume = Math.max(0, Math.min(150, Number(args.value) || 0));
    p.resource?.volume.setVolume(p.volume / 100);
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
    current: p.current, queue: p.queue, position: p.position, paused: p.paused, volume: p.volume,
    channelId: p.channelId || member.voice.channelId,
    channels: guild.channels.cache.filter(allowed).map(c => ({ id: c.id, name: c.name })),
  };
};

client.on('interactionCreate', async i => {
  if (!i.isChatInputCommand() || !i.guildId) return;
  try {
    await i.deferReply();
    const run = (action, args = {}) => client.run(i.guildId, action, args, i.user.id);
    let name = i.commandName;
    const args = {};
    if (name === 'play' || name === 'playlist') {
      const q = i.options.getString('name');
      const found = name === 'play' ? (await jf.search(q))[0]
        : (await jf.playlists()).find(p => p.name.toLowerCase().includes(q.toLowerCase()));
      if (!found) return await i.editReply('Nothing found in Jellyfin.');
      args.id = found.id;
      args.channelId = i.member.voice.channelId;
      if (!args.channelId) return await i.editReply('Join a voice channel first.');
      if (name === 'play') name = 'add';
    } else if (!['queue', 'nowplaying'].includes(name)) {
      if (i.member.voice.channelId !== (await run('state')).channelId) return await i.editReply('Join my voice channel first.');
    }
    if (name === 'volume') args.value = i.options.getInteger('level');
    if (name === 'rewind') { name = 'seek'; args.by = -(i.options.getInteger('seconds') || 10); }
    const s = await run(name, args);
    const now = s.current ? `Now playing: **${s.current.title}** by ${s.current.artist}` : 'Nothing is playing.';
    const list = i.commandName === 'queue' ? s.queue.slice(0, 10).map((t, n) => `\n${n + 1}. ${t.title}`).join('') : '';
    await i.editReply({ content: (now + list).slice(0, 2000), allowedMentions: { parse: [] } });
  } catch (e) {
    await i.editReply(e.message).catch(() => {});
  }
});
client.login(process.env.DISCORD_TOKEN);

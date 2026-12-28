const { spawn } = require('node:child_process');
const v = require('@discordjs/voice');
const jf = require('./jellyfin');
const players = new Map();
class Player {
  constructor(guild) {
    Object.assign(this, { guild, queue: [], history: [], current: null, volume: 50, offset: 0, loop: 'off' });
    this.audio = v.createAudioPlayer();
    this.audio.on(v.AudioPlayerStatus.Idle, () => this.current && this.next(true));
    this.audio.on('error', e => console.error('Playback:', e.message));
  }
  async connect(channelId) {
    const conn = v.joinVoiceChannel({ channelId, guildId: this.guild.id, adapterCreator: this.guild.voiceAdapterCreator, selfDeaf: true });
    this.channelId = channelId;
    if (this.connection !== conn) {
      this.connection = conn;
      conn.subscribe(this.audio);
      conn.on(v.VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([
            v.entersState(conn, v.VoiceConnectionStatus.Signalling, 5000),
            v.entersState(conn, v.VoiceConnectionStatus.Connecting, 5000),
          ]);
        } catch { this.destroy(); }
      });
    }
    try { await v.entersState(conn, v.VoiceConnectionStatus.Ready, 20000); }
    catch { this.destroy(); throw new Error('Could not join the voice channel'); }
  }
  togglePause() {
    const playing = v.AudioPlayerStatus.Playing;
    if (this.paused) return this.audio.unpause();
    if (this.pendingPause) { this.audio.off(playing, this.pendingPause); return (this.pendingPause = null); }
    // pause() is ignored while a new track is still buffering, so retry once it starts
    if (!this.audio.pause()) {
      this.pendingPause = () => { this.pendingPause = null; this.audio.pause(); };
      this.audio.once(playing, this.pendingPause);
    }
  }
  start(seconds = 0) {
    clearTimeout(this.idle);
    if (this.pendingPause) { this.audio.off(v.AudioPlayerStatus.Playing, this.pendingPause); this.pendingPause = null; }
    this.ffmpeg?.kill('SIGKILL');
    this.offset = Math.max(0, Math.min(seconds, this.current.duration || seconds));
    this.ffmpeg = spawn('ffmpeg', [
      '-loglevel', 'error', '-headers', `Authorization: ${jf.AUTH}\r\n`,
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      '-ss', String(this.offset), '-i', jf.streamUrl(this.current.id),
      '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'inherit'] });
    this.ffmpeg.on('error', e => console.error('ffmpeg:', e.message));
    this.resource = v.createAudioResource(this.ffmpeg.stdout, { inputType: v.StreamType.Raw, inlineVolume: true });
    this.resource.volume.setVolume(this.volume / 100);
    this.audio.play(this.resource);
  }
  next(auto = false) {
    if (auto && this.loop === 'track' && this.current) return this.start();
    if (this.current) {
      this.history = [...this.history.slice(-49), this.current];
      if (this.loop === 'queue') this.queue.push(this.current);
    }
    this.current = this.queue.shift() || null;
    if (this.current) return this.start();
    this.ffmpeg?.kill('SIGKILL');
    this.audio.stop(true);
    this.idle = setTimeout(() => this.destroy(), 300000).unref(); // leave after 5 idle minutes
  }
  previous() {
    if (!this.history.length) return this.current && this.start();
    if (this.current) this.queue.unshift(this.current);
    this.current = this.history.pop();
    this.start();
  }
  add(tracks, next = false) {
    next ? this.queue.unshift(...tracks) : this.queue.push(...tracks);
    if (!this.current) this.next();
  }
  get position() { return this.current ? this.offset + Math.floor((this.resource?.playbackDuration || 0) / 1000) : 0; }
  get paused() { return this.audio.state.status === v.AudioPlayerStatus.Paused; }
  destroy() {
    clearTimeout(this.idle);
    this.queue = [];
    this.current = null;
    this.ffmpeg?.kill('SIGKILL');
    this.audio.stop(true);
    if (this.connection && this.connection.state.status !== v.VoiceConnectionStatus.Destroyed) this.connection.destroy();
    players.delete(this.guild.id);
  }
}
module.exports = guild => players.get(guild.id) || players.set(guild.id, new Player(guild)).get(guild.id);
module.exports.all = players;

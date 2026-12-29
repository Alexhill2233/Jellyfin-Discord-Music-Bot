const { spawn } = require('node:child_process');
const v = require('@discordjs/voice');
const prism = require('prism-media');
const jf = require('./jellyfin');
const S = require('./settings');
const stats = require('./stats');
const FX = { // order matters: speed changes first
  nightcore: 'aresample=48000,asetrate=60000,aresample=48000', vaporwave: 'aresample=48000,asetrate=38400,aresample=48000',
  bassboost: 'bass=g=8:f=110:w=0.6,alimiter=limit=0.95', treble: 'treble=g=6', '8d': 'apulsator=hz=0.125',
  karaoke: 'stereotools=mlev=0.03', normalise: 'dynaudnorm=f=150:g=15',
};
const players = new Map();
class Player {
  constructor(guild) {
    Object.assign(this, { guild, queue: [], history: [], current: null, volume: S.get().defaultVolume, offset: 0, loop: 'off', effects: [], rate: 1 });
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
  start(seconds = 0, fresh = false) {
    clearTimeout(this.idle);
    if (this.pendingPause) { this.audio.off(v.AudioPlayerStatus.Playing, this.pendingPause); this.pendingPause = null; }
    this.ffmpeg?.kill('SIGKILL');
    this.vol?.destroy(); this.enc?.destroy();
    this.offset = Math.max(0, Math.min(seconds, this.current.duration || seconds));
    this.rate = this.effects.includes('nightcore') ? 1.25 : this.effects.includes('vaporwave') ? 0.8 : 1;
    const af = Object.keys(FX).filter(k => this.effects.includes(k)).map(k => FX[k]).join(',');
    this.ffmpeg = spawn('ffmpeg', [
      '-loglevel', 'error', '-headers', `Authorization: ${jf.AUTH}\r\n`,
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      '-ss', String(this.offset), '-i', jf.streamUrl(this.current.id),
      '-vn', ...(af ? ['-af', af] : []), '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'inherit'] });
    this.ffmpeg.on('error', e => console.error('ffmpeg:', e.message));
    // PCM -> volume -> Opus. The encoder is tuned for music at the configured bitrate
    // (prism-media's own setBitrate caps at 128 kbps, so the Opus controls are set directly).
    this.vol = new prism.VolumeTransformer({ type: 's16le', volume: this.volume / 100 });
    this.enc = new prism.opus.Encoder({ rate: 48000, channels: 2, frameSize: 960 });
    const o = this.enc.encoder, ctl = (c, x) => (o.applyEncoderCTL || o.encoderCTL).apply(o, [c, x]);
    ctl(4002, S.get().bitrate * 1000); ctl(4024, 3002); ctl(4010, 10); // bitrate, signal=music, complexity=10
    for (const st of [this.ffmpeg.stdout, this.vol, this.enc]) st.on('error', () => {});
    this.resource = v.createAudioResource(this.ffmpeg.stdout.pipe(this.vol).pipe(this.enc), { inputType: v.StreamType.Opus });
    this.audio.play(this.resource);
    if (fresh) stats.record('play', { guild: this.guild.id, id: this.current.id, title: this.current.title, artist: this.current.artist, duration: this.current.duration });
  }
  setEffects(name) {
    const was = this.position, clash = { nightcore: 'vaporwave', vaporwave: 'nightcore' };
    if (name === 'off') this.effects = [];
    else if (name in FX) {
      const on = this.effects.includes(name);
      this.effects = this.effects.filter(e => e !== name && e !== clash[name]);
      if (!on) this.effects.push(name);
    }
    if (this.current) this.start(was);
  }
  next(auto = false) {
    if (auto && this.loop === 'track' && this.current) return this.start(0, true);
    if (this.current) {
      this.history = [...this.history.slice(-49), this.current];
      if (this.loop === 'queue') this.queue.push(this.current);
    }
    this.current = this.queue.shift() || null;
    if (this.current) return this.start(0, true);
    this.ffmpeg?.kill('SIGKILL');
    this.audio.stop(true);
    this.idle = setTimeout(() => this.destroy(), S.get().idleMinutes * 60000).unref();
  }
  previous() {
    if (!this.history.length) return this.current && this.start();
    if (this.current) this.queue.unshift(this.current);
    this.current = this.history.pop();
    this.start(0, true);
  }
  add(tracks, next = false) {
    next ? this.queue.unshift(...tracks) : this.queue.push(...tracks);
    if (!this.current) this.next();
  }
  get position() { return this.current ? this.offset + Math.floor(((this.resource?.playbackDuration || 0) / 1000) * this.rate) : 0; }
  get paused() { return this.audio.state.status === v.AudioPlayerStatus.Paused; }
  destroy() {
    clearTimeout(this.idle);
    this.vol?.destroy(); this.enc?.destroy();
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

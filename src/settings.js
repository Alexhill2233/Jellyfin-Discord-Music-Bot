const fs = require('node:fs');
const path = require('node:path');
const FILE = path.join(process.env.DATA_DIR || '/data', 'settings.json');
const MESSAGES = {
  nowPlaying: 'Now playing', added: 'Added to queue', skipped: 'Skipped', previous: 'Previous track', paused: 'Paused',
  resumed: 'Resumed', stopped: 'Stopped', cleared: 'Queue cleared', queue: 'Queue', rewound: 'Rewound',
};
const DEFAULTS = {
  name: 'Jellybot', accent: '#7b5cd6', embedColor: '#7b5cd6', logo: '', favicon: '', theme: 'aurora',
  status: 'rotate', statusType: 'playing', statusText: '/play · {panel}', presence: 'online',
  bitrate: 128, defaultVolume: 50, idleMinutes: 5, requests: 'owner', messages: {},
};
const ONE_OF = {
  theme: ['aurora', 'midnight', 'sunset', 'forest', 'rose', 'custom'], status: ['rotate', 'song', 'custom'],
  statusType: ['playing', 'listening', 'watching', 'competing'], presence: ['online', 'idle', 'dnd'], requests: ['owner', 'everyone'],
};
const RANGE = { bitrate: [32, 384], defaultVolume: [0, 150], idleMinutes: [1, 60] };
let cache, at = 0;

function get(force) {
  if (!force && cache && Date.now() - at < 3000) return cache;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  at = Date.now();
  return (cache = { ...DEFAULTS, ...saved, messages: { ...MESSAGES, ...saved.messages } });
}

function set(input) {
  const next = { ...get(true) };
  for (const k of Object.keys(DEFAULTS)) {
    if (input[k] === undefined) continue;
    const v = typeof input[k] === 'string' ? input[k].trim() : input[k];
    if (k === 'accent' || k === 'embedColor') { if (!/^#[0-9a-f]{6}$/i.test(v)) throw new Error('Colours must look like #7b5cd6'); }
    else if (k === 'logo' || k === 'favicon') { if (v && !/^https?:\/\/[^\s"'<>]+$/i.test(v)) throw new Error('Logo and favicon must be http(s) links'); }
    else if (ONE_OF[k]) { if (!ONE_OF[k].includes(v)) throw new Error(`Invalid ${k}`); }
    else if (RANGE[k]) { if (!(Number(v) >= RANGE[k][0] && Number(v) <= RANGE[k][1])) throw new Error(`${k} must be ${RANGE[k][0]} to ${RANGE[k][1]}`); }
    else if (k === 'name' && !v) throw new Error('Name cannot be empty');
    else if (k === 'messages') {
      for (const [a, b] of Object.entries(v || {})) if (!(a in MESSAGES) || typeof b !== 'string' || b.length > 40) throw new Error('Invalid message text');
      next.messages = { ...next.messages, ...Object.fromEntries(Object.entries(v).map(([a, b]) => [a, b.trim() || MESSAGES[a]])) };
      continue;
    }
    next[k] = RANGE[k] ? Math.round(Number(v)) : k === 'name' ? v.slice(0, 32) : k === 'statusText' ? String(v).slice(0, 100) : v;
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  at = Date.now();
  return (cache = next);
}
module.exports = { get, set };

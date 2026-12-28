const fs = require('node:fs');
const path = require('node:path');
const FILE = path.join(process.env.DATA_DIR || '/data', 'settings.json');
const DEFAULTS = { name: 'Jellybot', accent: '#7b5cd6', embedColor: '#7b5cd6', logo: '', favicon: '' };
let cache, at = 0;

function get() {
  if (cache && Date.now() - at < 3000) return cache;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  at = Date.now();
  return (cache = { ...DEFAULTS, ...saved });
}

function set(input) {
  const next = { ...get() };
  for (const k of Object.keys(DEFAULTS)) {
    if (input[k] === undefined) continue;
    const v = String(input[k]).trim();
    if ((k === 'accent' || k === 'embedColor') && !/^#[0-9a-f]{6}$/i.test(v)) throw new Error('Colours must look like #7b5cd6');
    if ((k === 'logo' || k === 'favicon') && v && !/^https?:\/\/[^\s"'<>]+$/i.test(v)) throw new Error('Logo and favicon must be http(s) links');
    if (k === 'name' && !v) throw new Error('Name cannot be empty');
    next[k] = k === 'name' ? v.slice(0, 32) : v;
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  at = Date.now();
  return (cache = next);
}
module.exports = { get, set };

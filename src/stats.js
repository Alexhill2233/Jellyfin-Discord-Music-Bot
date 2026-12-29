const fs = require('node:fs');
const path = require('node:path');
const file = () => path.join(process.env.DATA_DIR || '/data', 'stats.jsonl');

// Append-only log, safe to write from every shard process
function record(type, data = {}) {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.appendFileSync(file(), JSON.stringify({ t: Date.now(), type, ...data }) + '\n');
  } catch {}
}

function top(list, key, label) {
  const m = new Map();
  for (const r of list) {
    if (!r[key]) continue;
    const e = m.get(r[key]) || { name: label(r), count: 0 };
    e.count++; m.set(r[key], e);
  }
  return [...m.values()].sort((a, b) => b.count - a.count).slice(0, 5);
}

function summary(guild) {
  const rows = [];
  try {
    for (const line of fs.readFileSync(file(), 'utf8').split('\n')) {
      try { const r = JSON.parse(line); if (r.guild === guild) rows.push(r); } catch {}
    }
  } catch {}
  const plays = rows.filter(r => r.type === 'play'), asks = rows.filter(r => r.type === 'request');
  const day = t => new Date(t).toISOString().slice(0, 10);
  return {
    plays: plays.length, requests: asks.length, minutes: Math.round(plays.reduce((n, r) => n + (r.duration || 0), 0) / 60),
    topSongs: top(plays, 'id', r => `${r.title} · ${r.artist}`), topArtists: top(plays, 'artist', r => r.artist),
    topUsers: top(asks, 'userId', r => r.user),
    perDay: Array.from({ length: 14 }, (_, i) => {
      const d = day(Date.now() - (13 - i) * 864e5);
      return { day: d, plays: plays.filter(r => day(r.t) === d).length };
    }),
  };
}
module.exports = { record, summary };

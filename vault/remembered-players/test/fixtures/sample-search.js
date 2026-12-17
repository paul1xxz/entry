'use strict';
// Made-up remembered players for the Player search page in sample-data mode.
// Same invented names as the sample matches in demo.js; who you "met" in which
// sample match is read from those scoreboards, so shared matches open.
// Tags live in memory only and reset when the app restarts.

const demo = require('./sample');

const started = Date.now();
const HOUR = 60 * 60 * 1000;
const MATCHES = 30; // demo-0 .. demo-29

// Fixed refs, so the sample live match can point at the same people.
const PEOPLE = [
  { ref: 'demo-ref-1', name: 'Brackish', tag: 'tide', past: [['saltmarsh', 'tide', 3144, 984], ['brine', '000', 8688, 3360]], tags: ['Good teammate', 'Entry'], rank: [15, 12, 40, 77, 19] },
  { ref: 'demo-ref-2', name: 'noodlearm', tag: '7777', tags: ['Smurf?'], rank: [14, 20, 28, 55, 15] },
  { ref: 'demo-ref-3', name: 'ovenmitt', tag: 'NA1', past: [['potholder', 'NA1', 600, 400]], rank: [12, 91, 12, 27, 12] },
  { ref: 'demo-ref-4', name: 'quietmango', tag: '0421', tags: ['Duo partner'], rank: [13, 82, 24, 41, 14] },
  { ref: 'demo-ref-5', name: 'Tessellate', tag: 'hex', rank: [15, 54, 44, 80, 22] },
  { ref: 'demo-ref-6', name: 'Half Past Six', tag: 'late', tags: ['Toxic'], rank: [13, 39, 17, 33, 13] },
  { ref: 'demo-ref-7', name: 'gravel', tag: 'road', rank: [14, 73, 26, 49, 17] },
  { ref: 'demo-ref-8', name: 'lampwick', tag: '0310', past: [['candlestub', '0310', 1500, 700]], rank: [11, 40, 9, 22, 13] },
  { ref: 'demo-ref-9', name: 'Cinder Toad', tag: 'frog', rank: [16, 5, 33, 60, 17] },
  { ref: 'demo-ref-10', name: 'mossbank', tag: 'NA1', rank: [12, 18, 14, 30, 14] },
  { ref: 'demo-ref-11', name: 'Velvet Fog', tag: '222', tags: ['Good teammate'], rank: [14, 61, 21, 38, 16] },
  { ref: 'demo-ref-12', name: 'orchard', tag: 'pear', rank: [13, 9, 18, 37, 13] },
  { ref: 'demo-ref-13', name: 'tin whistle', tag: 'toot', past: [['kazoo', 'toot', 1300, 600]], rank: [15, 77, 30, 52, 15] },
  { ref: 'demo-ref-14', name: 'Dune Hare', tag: 'sand', rank: [14, 33, 25, 47, 15] },
  { ref: 'demo-ref-15', name: 'pocketknife', tag: '4040', rank: [16, 48, 39, 70, 18] },
  { ref: 'demo-ref-16', name: 'Low Tide', tag: 'moon', rank: [12, 70, 11, 25, 12] },
  { ref: 'demo-ref-17', name: 'marigold', tag: 'NA2', rank: [13, 55, 20, 41, 14] },
  { ref: 'demo-ref-18', name: 'Coat Hanger', tag: 'zzz', tags: ['Smurf?'], rank: [3, 0, 2, 4, 3] },
  { ref: 'demo-ref-19', name: 'paperweight', tag: '1kg', rank: [11, 22, 8, 19, 11] },
];

function seeded(seed) {
  let x = (seed * 2654435761) % 4294967296 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

const key = (name, tag) => `${name}#${tag}`.toLowerCase();
let built = null;

/** Who appears in which sample match, read once from demo.js's scoreboards. */
function build() {
  if (built) return built;
  const byKey = new Map(PEOPLE.map((p) => [key(p.name, p.tag), p]));
  const meet = new Map(PEOPLE.map((p) => [p.ref, []]));
  const competitive = [];
  for (let n = 0; n < MATCHES; n++) {
    let r = null;
    try {
      r = typeof demo.matchDetail === 'function' ? demo.matchDetail('demo-' + n) : null;
    } catch {
      r = null;
    }
    const m = r && r.ok && r.match;
    if (!m) continue;
    if (m.mode === 'Competitive') competitive.push({ id: m.id, at: m.at, map: m.map });
    for (const team of m.teams || []) {
      if (team.key !== 'ally' && team.key !== 'enemy') continue; // free-for-all games aren't remembered
      for (const p of team.players || []) {
        if (p.isSelf || !p.shownName) continue; // never you, never hidden names
        const who = byKey.get(key(p.name, p.tag));
        if (who) meet.get(who.ref).push({ id: m.id, at: m.at, map: m.map, side: team.key });
      }
    }
  }
  const state = new Map();
  for (const p of PEOPLE) {
    const shared = meet.get(p.ref).sort((a, b) => (b.at || 0) - (a.at || 0));
    const firstAt = shared.length ? shared[shared.length - 1].at : started - 500 * HOUR;
    const lastAt = shared.length ? shared[0].at : started - 400 * HOUR;
    const past = (p.past || []).map(([name, tag, from, to]) => ({ name, tag, first: started - from * HOUR, last: started - to * HOUR }));
    state.set(p.ref, {
      person: p,
      tags: (p.tags || []).slice(),
      shared,
      firstAt: past.length ? Math.min(firstAt, past[past.length - 1].first) : firstAt,
      lastAt,
      past,
      currentFirst: firstAt,
    });
  }
  built = { state, competitive };
  return built;
}

function card(s) {
  const p = s.person;
  return {
    ref: p.ref,
    name: p.name,
    tag: p.tag,
    past: s.past.map((x) => Object.assign({}, x)),
    met: s.shared.length,
    ally: s.shared.filter((m) => m.side === 'ally').length,
    enemy: s.shared.filter((m) => m.side === 'enemy').length,
    lastAt: s.lastAt,
    firstSeen: s.firstAt,
    recent: s.shared.slice(0, 5).map((m) => ({ at: m.at, map: m.map, side: m.side })),
    tags: s.tags.slice(),
    hit: 'name',
  };
}

function search(q) {
  const { state } = build();
  const all = [...state.values()];
  const s = String(q == null ? '' : q).trim().toLowerCase().replace(/^#/, '');
  if (!s) return { results: [], total: all.length }; // the page shows your recent searches instead
  const [qName, qTag] = s.includes('#') ? [s.slice(0, s.indexOf('#')), s.slice(s.indexOf('#') + 1)] : [s, null];
  const score = (name, tag) => {
    const nm = name.toLowerCase();
    const tg = tag.toLowerCase();
    if (qTag !== null) {
      if (qTag && !tg.startsWith(qTag)) return -1;
      if (nm === qName && (!qTag || tg === qTag)) return 0;
      if (!qName) return 2;
      return nm.startsWith(qName) ? 1 : nm.includes(qName) ? 2 : -1;
    }
    if (nm === s) return 0;
    if (nm.startsWith(s)) return 1;
    return nm.includes(s) || `${nm}#${tg}`.includes(s) ? 2 : -1;
  };
  const out = [];
  for (const x of all) {
    let sc = score(x.person.name, x.person.tag);
    let hit = 'name';
    if (sc < 0) {
      const old = x.past.map((n) => score(n.name, n.tag)).filter((v) => v >= 0);
      if (old.length) {
        sc = 3 + Math.min(...old) / 10;
        hit = 'past';
      }
    }
    if (sc < 0 && qTag === null && s.length >= 2 && x.tags.some((t) => t.toLowerCase().includes(s))) {
      sc = 4;
      hit = 'tag';
    }
    if (sc >= 0) out.push({ sc, x, hit });
  }
  out.sort((a, b) => a.sc - b.sc || b.x.lastAt - a.x.lastAt);
  return { results: out.map((o) => Object.assign(card(o.x), { hit: o.hit })), total: all.length };
}

function sampleStats(s) {
  const { competitive } = build();
  const rnd = seeded(7 + Number(s.person.ref.replace(/\D/g, '')) * 31);
  const tier = s.person.rank[0];
  // "Coat Hanger" plays like a bought account: few games, poor numbers.
  const weak = tier <= 4;
  const games = competitive.slice(0, weak ? 3 : 10).map((m) => {
    const won = rnd() < (weak ? 0.25 : 0.5);
    const kd = weak ? 0.45 + rnd() * 0.35 : 0.7 + rnd() * 0.8 + (won ? 0.2 : 0);
    const acs = weak ? 110 + rnd() * 60 : 160 + rnd() * 130 + (won ? 20 : 0);
    return { id: m.id, at: m.at, map: m.map, agent: ['Jett', 'Omen', 'Sova', 'Killjoy', 'Sage', 'Raze', 'Viper'][Math.floor(rnd() * 7)], kd, acs, adr: acs * 0.64 + rnd() * 12, won };
  });
  const avg = (f) => games.reduce((a, g) => a + f(g), 0) / (games.length || 1);
  return {
    status: 'ready',
    games: games.length,
    wins: games.filter((g) => g.won).length,
    kd: avg((g) => g.kd),
    acs: avg((g) => g.acs),
    adr: avg((g) => g.adr),
    hs: weak ? 0.09 + rnd() * 0.05 : 0.16 + rnd() * 0.14,
    recent: games,
  };
}

function profile(ref) {
  const s = build().state.get(String(ref || ''));
  if (!s) return null;
  const c = card(s);
  const [tier, rr, wins, games, peak] = s.person.rank;
  return {
    ref: c.ref,
    name: c.name,
    tag: c.tag,
    past: c.past,
    names: [{ name: c.name, tag: c.tag, first: s.currentFirst, last: s.lastAt }].concat(c.past),
    met: c.met,
    ally: c.ally,
    enemy: c.enemy,
    firstAt: s.firstAt,
    lastAt: s.lastAt,
    tags: s.tags.slice(),
    shared: s.shared.map((m) => Object.assign({}, m)),
    rank: { tier, rr, peak, games, wins },
    stats: sampleStats(s),
    live: true,
  };
}

function setTags(ref, tags) {
  const s = build().state.get(String(ref || ''));
  if (!s) return false;
  const seen = new Set();
  s.tags = (Array.isArray(tags) ? tags : [])
    .map((t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 20))
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(0, 8);
  return true;
}

module.exports = { search, profile, setTags };

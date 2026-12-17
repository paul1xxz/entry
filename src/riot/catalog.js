'use strict';
// The public game catalogue for the Strategy board and Replays: maps (minimap
// picture, callouts, minimap transform) and agents (icon, role, abilities).
//
// It comes from valorant-api.com, a public community catalogue of game assets.
// The requests carry nothing about the user: no tokens, no account, no headers
// beyond what fetch sends anyway. Read in the main process only, slimmed to what
// the window draws, kept on disk for a day and used stale when offline. With no
// network and no copy on disk, a small built-in list (names, roles and minimap
// transforms, no pictures) keeps the board usable.
//
// Minimap position of a game coordinate (0..1 from the top-left of the minimap
// picture; note the axes are swapped):
//   u = location.y * xMultiplier + xScalarToAdd
//   v = location.x * yMultiplier + yScalarToAdd

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DAY = 24 * 60 * 60 * 1000;
const KINDS = Object.freeze(['maps', 'agents']);
const PATHS = Object.freeze({ maps: '/v1/maps', agents: '/v1/agents?isPlayableCharacter=true' });
// Pictures may only come from here (it is also the only image host the window's CSP allows).
const MEDIA = 'https://media.valorant-api.com/';
const FETCH_TIMEOUT_MS = 10000;
const CACHE_VERSION = 1;
const RETRY_MS = 60 * 1000; // after a failed download, wait this long before trying again

// The game's ability slots in keyboard order, and the key players know them by.
const SLOTS = Object.freeze([
  ['Grenade', 'C'],
  ['Ability1', 'Q'],
  ['Ability2', 'E'],
  ['Ultimate', 'X'],
]);
const ROLES = Object.freeze(['Duelist', 'Initiator', 'Controller', 'Sentinel']);

const str = (v, max = 80) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
const uuid = (v) => (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : null);
const media = (v) => (typeof v === 'string' && v.startsWith(MEDIA) && v.length < 300 && !/[\s"'<>\\]/.test(v) ? v : null);
const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round4 = (n) => Math.round(n * 10000) / 10000;

/**
 * The minimap transform of a raw or slim map, or null when the map has none
 * (all four numbers zero, as for the Range and team deathmatch maps).
 */
function transformOf(m) {
  if (!m || typeof m !== 'object') return null;
  const src = m.transform && typeof m.transform === 'object' ? m.transform : m;
  const t = {
    xMultiplier: finite(src.xMultiplier),
    yMultiplier: finite(src.yMultiplier),
    xScalarToAdd: finite(src.xScalarToAdd),
    yScalarToAdd: finite(src.yScalarToAdd),
  };
  if (Object.values(t).some((n) => n === null)) return null;
  if (t.xMultiplier === 0 || t.yMultiplier === 0) return null;
  return t;
}

/**
 * Game coordinates → minimap position { u, v } (0..1 from the top-left of the
 * minimap picture), or null without a transform or a location.
 * @param {object} transform { xMultiplier, yMultiplier, xScalarToAdd, yScalarToAdd } (or a map that has one)
 * @param {{ x: number, y: number }} location
 */
function toMinimap(transform, location) {
  const t = transformOf(transform);
  if (!t || !location) return null;
  const x = finite(location.x);
  const y = finite(location.y);
  if (x === null || y === null) return null;
  return { u: y * t.xMultiplier + t.xScalarToAdd, v: x * t.yMultiplier + t.yScalarToAdd };
}

/** "A Main", "Mid Courtyard", "Attacker Spawn": the name a callout is known by. */
function calloutName(region, superRegion) {
  const r = str(region, 40);
  let s = str(superRegion, 40).replace(/\s+Side$/i, '');
  if (!r) return s;
  if (!s || r.toLowerCase().startsWith(s.toLowerCase() + ' ') || r.toLowerCase() === s.toLowerCase()) return r;
  return `${s} ${r}`;
}

/** "A/B/C Sites" → "A/B/C"; anything else → null. */
function sitesOf(desc) {
  const m = /^([A-Z](?:\/[A-Z])*)\s+Sites?$/i.exec(str(desc, 40));
  return m ? m[1].toUpperCase() : null;
}

/** One map from valorant-api.com /v1/maps, slimmed; null if it isn't usable. */
function slimMap(m) {
  if (!m || typeof m !== 'object') return null;
  const id = uuid(m.uuid);
  const name = str(m.displayName, 40);
  if (!id || !name) return null;
  const transform = transformOf(m);
  const sites = sitesOf(m.tacticalDescription);
  const callouts = [];
  if (transform && Array.isArray(m.callouts)) {
    for (const c of m.callouts) {
      if (!c || typeof c !== 'object') continue;
      const p = toMinimap(transform, c.location);
      const label = calloutName(c.regionName, c.superRegionName);
      if (!p || !label) continue;
      if (p.u < -0.05 || p.u > 1.05 || p.v < -0.05 || p.v > 1.05) continue;
      callouts.push({ name: label, area: str(c.superRegionName, 20) || null, u: round4(p.u), v: round4(p.v) });
      if (callouts.length >= 80) break;
    }
  }
  return {
    id,
    name,
    url: str(m.mapUrl, 120) || null, // the game's map path, as match data names the map
    kind: transform && sites ? 'standard' : 'other',
    sites,
    image: media(m.displayIcon), // the minimap picture (square)
    thumb: media(m.listViewIcon),
    transform,
    callouts,
  };
}

/** One agent from valorant-api.com /v1/agents, slimmed; null if it isn't usable. */
function slimAgent(a) {
  if (!a || typeof a !== 'object') return null;
  if (a.isPlayableCharacter === false) return null;
  const id = uuid(a.uuid);
  const name = str(a.displayName, 30);
  if (!id || !name) return null;
  const roleName = str(a.role && a.role.displayName, 20);
  const abilities = [];
  const list = Array.isArray(a.abilities) ? a.abilities : [];
  for (const [slot, key] of SLOTS) {
    const ab = list.find((x) => x && x.slot === slot);
    if (!ab) continue;
    abilities.push({ key, slot, name: str(ab.displayName, 40) || key, icon: media(ab.displayIcon) });
  }
  const grad = Array.isArray(a.backgroundGradientColors) ? a.backgroundGradientColors[0] : null;
  const hex = typeof grad === 'string' && /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(grad) ? '#' + grad.slice(0, 6).toLowerCase() : null;
  return {
    id,
    name,
    role: ROLES.includes(roleName) ? roleName : roleName || null,
    roleIcon: media(a.role && a.role.displayIcon),
    icon: media(a.displayIconSmall) || media(a.displayIcon),
    color: hex,
    abilities,
  };
}

/** A raw API answer ({ status, data: [...] }) or a bare list → slim items, sorted for display. */
function slim(kind, raw) {
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.data) ? raw.data : null;
  if (!list) return null;
  const fn = kind === 'maps' ? slimMap : kind === 'agents' ? slimAgent : null;
  if (!fn) return null;
  const seen = new Set();
  const out = [];
  for (const x of list) {
    const s = fn(x);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  out.sort((a, b) => {
    if (kind === 'maps' && a.kind !== b.kind) return a.kind === 'standard' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return out;
}

/** Items read back from the cache file: every field checked again (the file could be anything). */
function recheck(kind, items) {
  if (!Array.isArray(items)) return null;
  const out = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    if (kind === 'maps') {
      const back = slimMap({
        uuid: it.id,
        displayName: it.name,
        mapUrl: it.url,
        tacticalDescription: it.sites ? it.sites + ' Sites' : null,
        displayIcon: it.image,
        listViewIcon: it.thumb,
        ...(it.transform || {}),
      });
      if (!back) continue;
      back.callouts = Array.isArray(it.callouts)
        ? it.callouts
            .filter((c) => c && str(c.name, 60) && finite(c.u) !== null && finite(c.v) !== null)
            .slice(0, 80)
            .map((c) => ({ name: str(c.name, 60), area: str(c.area, 20) || null, u: round4(c.u), v: round4(c.v) }))
        : [];
      out.push(back);
    } else {
      const back = slimAgent({
        uuid: it.id,
        displayName: it.name,
        role: { displayName: it.role, displayIcon: it.roleIcon },
        displayIcon: it.icon,
        backgroundGradientColors: it.color ? [String(it.color).replace(/^#/, '')] : [],
        abilities: (Array.isArray(it.abilities) ? it.abilities : []).map((ab) => ab && { slot: ab.slot, displayName: ab.name, displayIcon: ab.icon }),
      });
      if (back) out.push(back);
    }
  }
  return out.length ? out : null;
}

// ---------- built-in fallback: names, roles, transforms and spawn spots only (public data), no pictures ----------
// Map rows: [uuid, name, map path, sites, xMultiplier, yMultiplier, xScalarToAdd, yScalarToAdd, attacker spawn [x, y], defender spawn [x, y]]
const MAP_ICON = (id) => `${MEDIA}maps/${id}/displayicon.png`;
const BUILTIN_MAPS = [
  ['7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', 'Ascent', '/Game/Maps/Ascent/Ascent', 'A/B', 7e-5, -7e-5, 0.813895, 0.573242, [60, 50], [1995, -9745]],
  ['d960549e-485c-e861-8d71-aa9d1aed12a2', 'Split', '/Game/Maps/Bonsai/Bonsai', 'A/B', 7.8e-5, -7.8e-5, 0.842188, 0.697578, [1902, 60], [2142, -8965]],
  ['b529448b-4d60-346e-e89e-00a4c527a405', 'Fracture', '/Game/Maps/Canyon/Canyon', 'A/B', 7.8e-5, -7.8e-5, 0.556952, 1.155886, [4346, -948], [9156, -677]],
  ['2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba', 'Bind', '/Game/Maps/Duality/Duality', 'A/B', 5.9e-5, -5.9e-5, 0.576941, 0.967566, [162, 78], [14642, -1018]],
  ['2fb9a4fd-47b8-4e7d-a969-74b4046ebd53', 'Breeze', '/Game/Maps/Foxtrot/Foxtrot', 'A/B', 7e-5, -7e-5, 0.465123, 0.833078, [-575, -450], [8900, 3525]],
  ['224b0a95-48b9-f703-1bd8-67aca101a61f', 'Abyss', '/Game/Maps/Infinity/Infinity', 'A/B', 8.1e-5, -8.1e-5, 0.5, 0.5, [950, 4950], [950, -5275]],
  ['2fe4ed3a-450a-948b-6d6b-e89a78e680a9', 'Lotus', '/Game/Maps/Jam/Jam', 'A/B/C', 7.2e-5, -7.2e-5, 0.454789, 0.917752, [1401, 777], [9687, 1698]],
  ['92584fbe-486a-b1b2-9faa-39b0f486b498', 'Sunset', '/Game/Maps/Juliett/Juliett', 'A/B', 7.8e-5, -7.8e-5, 0.5, 0.515625, [-6025, -400], [3805, -1989]],
  ['fd267378-4d1d-484f-ff52-77821ed10dc2', 'Pearl', '/Game/Maps/Pitt/Pitt', 'A/B', 7.8e-5, -7.8e-5, 0.480469, 0.916016, [-550, -600], [11092, 379]],
  ['756da597-416b-c0f2-f47b-afbdf28670bc', 'Summit', '/Game/Maps/Plummet/Plummet', 'A/B', 7.5e-5, -7.5e-5, 0.047401, 0.978891, [1100, -100], [12075, 6175]],
  ['e2ad5c54-4114-a870-9641-8ea21279579a', 'Icebox', '/Game/Maps/Port/Port', 'A/B', 7.2e-5, -7.2e-5, 0.460214, 0.304687, [-3925, -4450], [-3750, 7075]],
  ['1c18ab1f-420d-0d8b-71d0-77ad3c439115', 'Corrode', '/Game/Maps/Rook/Rook', 'A/B', 7e-5, -7e-5, 0.526158, 0.5, [-25, 5675], [8, -5750]],
  ['2bee0dc9-4ffe-519b-1cbd-7fbe763a6047', 'Haven', '/Game/Maps/Triad/Triad', 'A/B/C', 7.5e-5, -7.5e-5, 1.09345, 0.642728, [1742, -2643], [2946, -12715]],
];
// [uuid, name, role, [C, Q, E, X] ability names]
const BUILTIN_AGENTS = [
  ['41fb69c1-4189-7b37-f117-bcaf1e96f1bf', 'Astra', 'Controller', ['Gravity Well', 'Nova Pulse', 'Nebula', 'Cosmic Divide']],
  ['5f8d3a7f-467b-97f3-062c-13acf203c006', 'Breach', 'Initiator', ['Aftershock', 'Flashpoint', 'Fault Line', 'Rolling Thunder']],
  ['9f0d8ba9-4140-b941-57d3-a7ad57c6b417', 'Brimstone', 'Controller', ['Stim Beacon', 'Incendiary', 'Sky Smoke', 'Orbital Strike']],
  ['22697a3d-45bf-8dd7-4fec-84a9e28c69d7', 'Chamber', 'Sentinel', ['Trademark', 'Headhunter', 'Rendezvous', 'Tour De Force']],
  ['1dbf2edd-4729-0984-3115-daa5eed44993', 'Clove', 'Controller', ['Pick-me-up', 'Meddle', 'Ruse', 'Not Dead Yet']],
  ['117ed9e3-49f3-6512-3ccf-0cada7e3823b', 'Cypher', 'Sentinel', ['Trapwire', 'Cyber Cage', 'Spycam', 'Neural Theft']],
  ['cc8b64c8-4b25-4ff9-6e7f-37b4da43d235', 'Deadlock', 'Sentinel', ['Barrier Mesh', 'Sonic Sensor', 'GravNet', 'Annihilation']],
  ['dade69b4-4f5a-8528-247b-219e5a1facd6', 'Fade', 'Initiator', ['Prowler', 'Seize', 'Haunt', 'Nightfall']],
  ['e370fa57-4757-3604-3648-499e1f642d3f', 'Gekko', 'Initiator', ['Mosh Pit', 'Wingman', 'Dizzy', 'Thrash']],
  ['95b78ed7-4637-86d9-7e41-71ba8c293152', 'Harbor', 'Controller', ['Storm Surge', 'High Tide', 'Cove', 'Reckoning']],
  ['ddd5a15c-4fbe-42fa-3789-11a55ca5ee04', 'Hush', 'Duelist', ['Flow', 'Flashbulb', 'Displacement', 'Suspension']],
  ['0e38b510-41a8-5780-5e8f-568b2a4f2d6c', 'Iso', 'Duelist', ['Contingency', 'Undercut', 'Double Tap', 'Kill Contract']],
  ['add6443a-41bd-e414-f6ad-e58d267f4e95', 'Jett', 'Duelist', ['Cloudburst', 'Updraft', 'Tailwind', 'Blade Storm']],
  ['601dbbe7-43ce-be57-2a40-4abd24953621', 'KAY/O', 'Initiator', ['FRAG/ment', 'FLASH/drive', 'ZERO/point', 'NULL/cmd']],
  ['1e58de9c-4950-5125-93e9-a0aee9f98746', 'Killjoy', 'Sentinel', ['Nanoswarm', 'ALARMBOT', 'TURRET', 'Lockdown']],
  ['7c8a4701-4de6-9355-b254-e09bc2a34b72', 'Miks', 'Controller', ['M-pulse', 'Harmonize', 'Waveform', 'Bassquake']],
  ['bb2a4828-46eb-8cd1-e765-15848195d751', 'Neon', 'Duelist', ['Fast Lane', 'Relay Bolt', 'High Gear', 'Overdrive']],
  ['8e253930-4c05-31dd-1b6c-968525494517', 'Omen', 'Controller', ['Shrouded Step', 'Paranoia', 'Dark Cover', 'From the Shadows']],
  ['eb93336a-449b-9c1b-0a54-a891f7921d69', 'Phoenix', 'Duelist', ['Blaze', 'Hot Hands', 'Curveball', 'Run it Back']],
  ['f94c3b30-42be-e959-889c-5aa313dba261', 'Raze', 'Duelist', ['Boom Bot', 'Blast Pack', 'Paint Shells', 'Showstopper']],
  ['a3bfb853-43b2-7238-a4f1-ad90e9e46bcc', 'Reyna', 'Duelist', ['Leer', 'Devour', 'Dismiss', 'Empress']],
  ['569fdd95-4d10-43ab-ca70-79becc718b46', 'Sage', 'Sentinel', ['Barrier Orb', 'Slow Orb', 'Healing Orb', 'Resurrection']],
  ['6f2a04ca-43e0-be17-7f36-b3908627744d', 'Skye', 'Initiator', ['Regrowth', 'Trailblazer', 'Guiding Light', 'Seekers']],
  ['320b2a48-4d9b-a075-30f1-1f93a9b638fa', 'Sova', 'Initiator', ['Owl Drone', 'Shock Bolt', 'Recon Bolt', "Hunter's Fury"]],
  ['b444168c-4e35-8076-db47-ef9bf368f384', 'Tejo', 'Initiator', ['Stealth Drone', 'Special Delivery', 'Guided Salvo', 'Armageddon']],
  ['92eeef5d-43b5-1d4a-8d03-b3927a09034b', 'Veto', 'Sentinel', ['Crosscut', 'Chokehold', 'Interceptor', 'Evolution']],
  ['707eab51-4836-f488-046a-cda6bf494859', 'Viper', 'Controller', ['Snake Bite', 'Poison Cloud', 'Toxic Screen', "Viper's Pit"]],
  ['efba5359-4016-a1e5-7626-b1ae76895940', 'Vyse', 'Sentinel', ['Razorvine', 'Shear', 'Arc Rose', 'Steel Garden']],
  ['df1cb487-4902-002e-5c17-d28e83e78588', 'Waylay', 'Duelist', ['Saturate', 'Lightspeed', 'Refract', 'Convergent Paths']],
  ['7f94d92c-4234-0a36-9646-3a87eb8b5c89', 'Yoru', 'Duelist', ['FAKEOUT', 'BLINDSIDE', 'GATECRASH', 'DIMENSIONAL DRIFT']],
];

/** The built-in lists in the API's own shape, so they go through the same slimming. */
function builtinRaw(kind) {
  if (kind === 'maps') {
    const spawn = (side, at) => ({ regionName: 'Spawn', superRegionName: side, location: { x: at[0], y: at[1] } });
    return BUILTIN_MAPS.map(([id, name, url, sites, xm, ym, xa, ya, att, def]) => ({
      uuid: id,
      displayName: name,
      mapUrl: url,
      tacticalDescription: sites + ' Sites',
      // Pictures are tried too: if they are in the browser's cache they show, otherwise the grid does.
      displayIcon: MAP_ICON(id),
      xMultiplier: xm,
      yMultiplier: ym,
      xScalarToAdd: xa,
      yScalarToAdd: ya,
      // the two spawns (game coordinates), so the board can turn the map to your side
      callouts: [spawn('Attacker Side', att), spawn('Defender Side', def)],
    }));
  }
  if (kind === 'agents') {
    return BUILTIN_AGENTS.map(([id, name, role, abs]) => ({
      uuid: id,
      displayName: name,
      role: { displayName: role },
      displayIcon: `${MEDIA}agents/${id}/displayicon.png`,
      abilities: SLOTS.map(([slot], i) => ({
        slot,
        displayName: abs[i],
        displayIcon: `${MEDIA}agents/${id}/abilities/${slot.toLowerCase()}/displayicon.png`,
      })),
    }));
  }
  return null;
}

class Catalog {
  /**
   * @param {object} [opts]
   * @param {string} [opts.dir] folder for the cache files (userData); none = memory only
   * @param {Function} [opts.fetch] fetch to use (tests pass a fake)
   * @param {string} [opts.baseUrl] 'https://valorant-api.com'
   * @param {() => number} [opts.now]
   * @param {number} [opts.maxAge] how long a downloaded copy counts as fresh (1 day)
   * @param {{ maps?: any, agents?: any }} [opts.fixtures] test runs: raw API answers used instead of the network
   */
  constructor(opts = {}) {
    this.dir = opts.dir || null;
    this.fetch = opts.fetch || (globalThis.fetch ? globalThis.fetch.bind(globalThis) : null);
    this.baseUrl = opts.baseUrl || 'https://valorant-api.com';
    this.now = opts.now || Date.now;
    this.maxAge = Number.isFinite(opts.maxAge) ? opts.maxAge : DAY;
    this.fixtures = opts.fixtures || null;
    this.mem = {}; // kind -> { at, items, source }
    this.loading = {}; // kind -> Promise
    this.failedAt = {}; // kind -> when the last download failed (no retry for a minute)
  }

  file(kind) {
    return this.dir ? path.join(this.dir, `catalog-${kind}.json`) : null;
  }

  readCache(kind) {
    const file = this.file(kind);
    if (!file) return null;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!j || j.v !== CACHE_VERSION || j.kind !== kind || !Number.isFinite(j.at)) return null;
      const items = recheck(kind, j.items);
      return items ? { at: j.at, items } : null;
    } catch {
      return null;
    }
  }

  writeCache(kind, at, items) {
    const file = this.file(kind);
    if (!file) return false;
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ v: CACHE_VERSION, kind, at, items }));
      fs.renameSync(tmp, file);
      return true;
    } catch {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* ignore */
      }
      return false;
    }
  }

  /** Download one kind and keep it (memory and disk). Resolves to the entry or null. Never throws. */
  download(kind) {
    if (this.loading[kind]) return this.loading[kind];
    const run = (async () => {
      if (!this.fetch) return null;
      if (this.failedAt[kind] && this.now() - this.failedAt[kind] < RETRY_MS && this.now() >= this.failedAt[kind]) return null;
      try {
        const res = await this.fetch(this.baseUrl + PATHS[kind], { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!res || !res.ok) throw new Error('catalog ' + (res && res.status));
        const items = slim(kind, await res.json());
        if (!items || !items.length) throw new Error('catalog empty');
        const entry = { at: this.now(), items, source: 'network' };
        this.mem[kind] = entry;
        this.writeCache(kind, entry.at, items);
        delete this.failedAt[kind];
        return entry;
      } catch {
        this.failedAt[kind] = this.now();
        return null;
      }
    })();
    this.loading[kind] = run.finally(() => {
      delete this.loading[kind];
    });
    return this.loading[kind];
  }

  /**
   * The catalogue for one kind ('maps' | 'agents'). Order of preference: a fresh
   * copy (memory, then disk); a download; a stale copy (and a quiet download for
   * next time); the built-in list. Never throws.
   * @returns {Promise<{ ok: true, kind, items, fetchedAt: number|null, stale: boolean, source: 'network'|'cache'|'builtin'|'fixtures' }
   *                  | { ok: false, code: 'BAD_KIND', message }>}
   */
  async get(kind) {
    if (!KINDS.includes(kind)) return { ok: false, code: 'BAD_KIND', message: 'Unknown catalogue.' };
    const answer = (e, stale) => ({ ok: true, kind, items: e.items, fetchedAt: e.at || null, stale: !!stale, source: e.source });
    if (this.fixtures) {
      if (!this.mem[kind]) this.mem[kind] = { at: this.now(), items: slim(kind, this.fixtures[kind]) || [], source: 'fixtures' };
      return answer(this.mem[kind], false);
    }
    const fresh = (e) => e && this.now() - e.at < this.maxAge && this.now() >= e.at - DAY;
    let have = this.mem[kind] || null;
    if (!have || have.source === 'builtin') {
      const disk = this.readCache(kind);
      if (disk) have = this.mem[kind] = { at: disk.at, items: disk.items, source: 'cache' };
    }
    if (have && have.source !== 'builtin' && fresh(have)) return answer(have, false);
    if (have && have.source !== 'builtin') {
      // A stale copy answers at once; a new one is fetched quietly for next time.
      this.download(kind);
      return answer(have, true);
    }
    const got = await this.download(kind);
    if (got) return answer(got, false);
    const items = slim(kind, builtinRaw(kind)) || [];
    this.mem[kind] = { at: 0, items, source: 'builtin' };
    return answer(this.mem[kind], true);
  }
}

module.exports = { Catalog, KINDS, SLOTS, slim, slimMap, slimAgent, toMinimap, transformOf, calloutName, sitesOf, recheck, builtinRaw, MEDIA };

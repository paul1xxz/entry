'use strict';
// Players you have met, kept only on this PC.
//
// Only players whose names the game showed you are recorded. Players who hide
// their name are never written here, so this file can't be used to work out
// who they are.

const fs = require('node:fs');
const crypto = require('node:crypto');

const MAX_PLAYERS = 20000;
const MAX_MEETINGS = 50;
const MAX_TAGS = 8;
const MAX_TAG_LEN = 20;
// Player notes and the watchlist were removed; old files may still carry these.
const RETIRED_FIELDS = ['note', 'watch', 'watchAt'];

/**
 * A random handle for one remembered player. The window only ever sees this,
 * never the account ID, and it says nothing about who the player is.
 */
function newRef(taken) {
  for (;;) {
    const r = BigInt('0x' + crypto.randomBytes(8).toString('hex')).toString(36).padStart(10, '0').slice(-10);
    if (!taken.has(r)) return r;
  }
}

function cleanTags(tags) {
  const out = [];
  const seen = new Set();
  for (const t of Array.isArray(tags) ? tags : []) {
    const v = String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LEN);
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

const lastMeetingAt = (rec) => (rec.meetings && rec.meetings.length ? rec.meetings[rec.meetings.length - 1].at : 0);

class History {
  /** @param {object} [opts] @param {string} [opts.file] */
  constructor(opts = {}) {
    this.file = opts.file || null;
    // puuid -> { ref, names: [{name, tag, first, last}], meetings: [{at, map, side}], matches: [matchId], tags? }
    this.players = {};
    this.refs = new Map(); // ref -> puuid
    this.saveTimer = null;
    this.load();
  }

  load() {
    this.players = {};
    if (this.file) {
      try {
        const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (data && data.version === 1 && data.players && typeof data.players === 'object') this.players = data.players;
      } catch {
        /* first run */
      }
    }
    // Files from before profiles have no refs: give every record one, once, and keep it.
    // Files from when Scoutboard had player notes and a watchlist still load;
    // those fields are dropped here, so they are gone from the file at the next save.
    this.refs = new Map();
    let changed = false;
    for (const [id, rec] of Object.entries(this.players)) {
      if (!rec || typeof rec !== 'object' || !Array.isArray(rec.names)) {
        delete this.players[id];
        continue;
      }
      if (!Array.isArray(rec.meetings)) rec.meetings = [];
      if (!Array.isArray(rec.matches)) rec.matches = [];
      for (const old of RETIRED_FIELDS) {
        if (old in rec) {
          delete rec[old];
          changed = true;
        }
      }
      if (typeof rec.ref !== 'string' || !rec.ref || this.refs.has(rec.ref)) {
        rec.ref = newRef(this.refs);
        changed = true;
      }
      this.refs.set(rec.ref, id);
    }
    if (changed) this.save();
  }

  save() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 1500);
  }

  flush() {
    if (!this.file) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      fs.writeFileSync(this.file, JSON.stringify({ version: 1, players: this.players }));
    } catch {
      /* history is optional */
    }
  }

  clear() {
    this.players = {};
    this.refs = new Map();
    this.flush();
  }

  get count() {
    return Object.keys(this.players).length;
  }

  /**
   * Record one match. `players` is [{ id, name, tag, side }] for visible
   * players only; the caller leaves out you and anyone hiding their name.
   */
  recordMatch(matchId, map, players, at = Date.now()) {
    let changed = false;
    for (const p of players) {
      if (!p.id || !p.name) continue;
      let rec = this.players[p.id];
      if (!rec) {
        rec = this.players[p.id] = { ref: newRef(this.refs), names: [], meetings: [], matches: [] };
        this.refs.set(rec.ref, p.id);
      }
      const last = rec.names[rec.names.length - 1];
      if (last && last.name === p.name && last.tag === p.tag) last.last = at;
      else rec.names.push({ name: p.name, tag: p.tag || '', first: at, last: at });
      if (!rec.matches.includes(matchId)) {
        rec.matches.push(matchId);
        rec.meetings.push({ at, map: map || null, side: p.side });
        if (rec.matches.length > MAX_MEETINGS) rec.matches.shift();
        if (rec.meetings.length > MAX_MEETINGS) rec.meetings.shift();
      }
      changed = true;
    }
    if (changed) {
      this.trim();
      this.save();
    }
  }

  trim() {
    const ids = Object.keys(this.players);
    if (ids.length <= MAX_PLAYERS) return;
    // Players you tagged are dropped last.
    const kept = (id) => {
      const r = this.players[id];
      return r.tags && r.tags.length ? 1 : 0;
    };
    ids.sort((a, b) => kept(a) - kept(b) || lastMeetingAt(this.players[a]) - lastMeetingAt(this.players[b]));
    for (const id of ids.slice(0, ids.length - MAX_PLAYERS)) {
      this.refs.delete(this.players[id].ref);
      delete this.players[id];
    }
  }

  // ---------- profiles: refs and tags ----------

  /** The window-safe handle for a remembered player, or null. */
  refFor(id) {
    const rec = id ? this.players[id] : null;
    return rec ? rec.ref : null;
  }

  /** The account behind a ref. Stays in the main process. */
  idForRef(ref) {
    const id = typeof ref === 'string' ? this.refs.get(ref) : undefined;
    return id && this.players[id] ? id : null;
  }

  /** The ref and your tags for a remembered player, or null. */
  profileFor(id) {
    const rec = id ? this.players[id] : null;
    if (!rec) return null;
    return { ref: rec.ref, tags: (rec.tags || []).slice() };
  }

  recByRef(ref) {
    const id = this.idForRef(ref);
    return id ? this.players[id] : null;
  }

  setTags(ref, tags) {
    const rec = this.recByRef(ref);
    if (!rec) return false;
    const v = cleanTags(tags);
    if (v.length) rec.tags = v;
    else delete rec.tags;
    this.save();
    return true;
  }

  /** Display data for one record: no account IDs. */
  card(rec) {
    const names = rec.names.slice().reverse();
    const cur = names[0];
    const meetings = rec.meetings || [];
    return {
      ref: rec.ref,
      name: cur.name,
      tag: cur.tag || '',
      past: names.slice(1).map((n) => ({ name: n.name, tag: n.tag || '', first: n.first, last: n.last })),
      firstSeen: rec.names[0].first,
      met: meetings.length,
      ally: meetings.filter((m) => m.side === 'ally').length,
      enemy: meetings.filter((m) => m.side === 'enemy').length,
      recent: meetings.slice(-5).reverse().map((m) => ({ at: m.at, map: m.map, side: m.side })),
      lastAt: meetings.length ? meetings[meetings.length - 1].at : cur.last,
      tags: (rec.tags || []).slice(),
    };
  }

  /** Everything remembered about one player, for their profile page. */
  details(ref) {
    const rec = this.recByRef(ref);
    if (!rec || !rec.names.length) return null;
    const c = this.card(rec);
    const meetings = rec.meetings || [];
    const matches = rec.matches || [];
    // matches[] and meetings[] line up from the end (see namesInMatch).
    const shared = [];
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = meetings[i + meetings.length - matches.length];
      shared.push({ id: matches[i], at: m ? m.at : null, map: m ? m.map : null, side: m ? m.side : null });
    }
    return {
      ref: c.ref,
      name: c.name,
      tag: c.tag,
      past: c.past,
      names: rec.names.slice().reverse().map((n) => ({ name: n.name, tag: n.tag || '', first: n.first, last: n.last })),
      met: c.met,
      ally: c.ally,
      enemy: c.enemy,
      firstAt: meetings.length ? meetings[0].at : c.firstSeen,
      lastAt: c.lastAt,
      tags: c.tags,
      shared,
    };
  }

  /** What to show next to a visible player in a live match. */
  summary(id, excludeMatch, currentName, currentTag) {
    const rec = this.players[id];
    if (!rec) return null;
    const meetings = rec.meetings.filter((_, i) => rec.matches[i] !== excludeMatch);
    const was = rec.names
      .filter((n) => !(n.name === currentName && n.tag === currentTag))
      .map((n) => (n.tag ? `${n.name}#${n.tag}` : n.name))
      .reverse();
    if (!meetings.length && !was.length) return null;
    return {
      met: meetings.length,
      ally: meetings.filter((m) => m.side === 'ally').length,
      enemy: meetings.filter((m) => m.side === 'enemy').length,
      lastAt: meetings.length ? meetings[meetings.length - 1].at : null,
      was: [...new Set(was)].slice(0, 5),
    };
  }

  /**
   * Players Scoutboard saw with a visible name in this exact match, with the
   * name they had then. Returns Map<puuid, { name, tag }>. Stays in the main
   * process: the account IDs never go to the window.
   */
  namesInMatch(matchId) {
    const out = new Map();
    if (!matchId) return out;
    for (const [id, rec] of Object.entries(this.players)) {
      const matches = rec.matches || [];
      const i = matches.indexOf(matchId);
      if (i < 0 || !rec.names || !rec.names.length) continue;
      // matches[] and meetings[] grow and shrink together; line them up from
      // the end in case an old file has them out of step.
      const meetings = rec.meetings || [];
      const meeting = meetings[i + meetings.length - matches.length];
      const at = meeting && typeof meeting.at === 'number' ? meeting.at : null;
      let pick = rec.names[0];
      if (at !== null) {
        for (const n of rec.names) if (n.first <= at) pick = n;
      }
      out.set(id, { name: pick.name, tag: pick.tag || '' });
    }
    return out;
  }

  /** Account for a player you met whose latest known name is this one. Stays inside the app. */
  findByCurrentName(name, tag) {
    const n = String(name).toLowerCase();
    const t = String(tag).toLowerCase();
    for (const [id, rec] of Object.entries(this.players)) {
      const cur = rec.names[rec.names.length - 1];
      if (cur && cur.name.toLowerCase() === n && (cur.tag || '').toLowerCase() === t) return id;
    }
    return null;
  }

  summaryById(id) {
    const rec = this.players[id];
    if (!rec) return null;
    return {
      names: rec.names.map((x) => ({ name: x.name, tag: x.tag, first: x.first, last: x.last })),
      met: rec.meetings.length,
      ally: rec.meetings.filter((m) => m.side === 'ally').length,
      enemy: rec.meetings.filter((m) => m.side === 'enemy').length,
      lastAt: rec.meetings.length ? rec.meetings[rec.meetings.length - 1].at : null,
    };
  }

  /**
   * Search by any current or past name, or by a tag you gave. Returns display
   * data only, no account IDs. Best matches first: exact name, then names that
   * start with the query, then anywhere in the name, then past names, then tags.
   */
  search(query, limit = 40) {
    const q = String(query || '').trim().toLowerCase().replace(/^#/, '');
    if (!q) return [];
    const [qName, qTag] = q.includes('#') ? [q.slice(0, q.indexOf('#')), q.slice(q.indexOf('#') + 1)] : [q, null];
    const scoreName = (n) => {
      const nm = n.name.toLowerCase();
      const tg = (n.tag || '').toLowerCase();
      if (qTag !== null) {
        if (qTag && !tg.startsWith(qTag)) return -1;
        if (nm === qName && (!qTag || tg === qTag)) return 0;
        if (!qName) return 2; // "#tag" alone
        if (nm.startsWith(qName)) return 1;
        return nm.includes(qName) ? 2 : -1;
      }
      if (nm === q) return 0;
      if (nm.startsWith(q)) return 1;
      if (nm.includes(q) || `${nm}#${tg}`.includes(q)) return 2;
      return -1;
    };
    const out = [];
    for (const rec of Object.values(this.players)) {
      if (!rec.names || !rec.names.length) continue;
      const cur = rec.names[rec.names.length - 1];
      let score = scoreName(cur);
      let hit = 'name';
      if (score < 0) {
        const old = rec.names.slice(0, -1).map(scoreName).filter((x) => x >= 0);
        if (old.length) {
          score = 3 + Math.min(...old) / 10;
          hit = 'past';
        }
      }
      if (score < 0 && qTag === null && q.length >= 2 && (rec.tags || []).some((t) => t.toLowerCase().includes(q))) {
        score = 4;
        hit = 'tag';
      }
      if (score < 0) continue;
      out.push(Object.assign(this.card(rec), { hit, score }));
    }
    out.sort((a, b) => a.score - b.score || (b.lastAt || 0) - (a.lastAt || 0));
    return out.slice(0, limit).map((r) => {
      delete r.score;
      return r;
    });
  }
}

module.exports = { History, cleanTags };

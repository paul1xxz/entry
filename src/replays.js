'use strict';
// Saved replays: one JSON file per match in userData/replays.
//
// A saved replay is the id-free match source from src/riot/replay.js (players are
// opaque refs p0..p11; every player's Riot ID from the match data, as the scoreboard shows them) plus your own
// layer on top: storyboard notes, drawings and moved dots. The match data itself
// is never changed by edits. Everything that comes from the window or from a file
// on disk is checked again here before it is kept or handed back.
//
//   const replays = new Replays({ dir });
//   replays.list()               → { ok, items: [{ id, name, matchId, map, mode, at, result, score, rounds, notes, savedAt, updatedAt }] }
//   replays.get(id)              → { ok, id, name, savedAt, updatedAt, replay: <source>, edits }
//   replays.has(matchId)         → true | false
//   replays.idFor(matchId)       → id | null
//   replays.save(source)         → { ok, id, item }   | { ok: false, code: 'EXISTS', id, message }
//   replays.rename(id, name)     → { ok, id, name }
//   replays.remove(id)           → { ok }
//   replays.saveEdits(id, edits) → { ok, id, edits, notes }
// Failures: { ok: false, code: 'NOT_FOUND' | 'BAD_INPUT' | 'EXISTS' | 'FULL' | 'WRITE', message }.
//
// Edits: {
//   notes: [{ id, round, t, ref: 'p3' | null, text, at }],     round = index from 0, t = ms in the round
//   marks: [{ round, t, drawing: [draw items], moved: { p3: { u, v } } }]   one per moment
// }

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('./riot/replay');
const draw = require('./ui/draw');

const VERSION = 1;
const MAX_REPLAYS = 200;
const MAX_NOTES = 300;
const MAX_MARKS = 300;
const MAX_NOTE_TEXT = 600;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_ROUND_MS = 160 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const REF_RE = /^p\d{1,2}$/;
// Only the drawing tools belong on a replay; agents come from the match itself.
const DRAW_TYPES = new Set(['pen', 'arrow', 'area', 'text']);

const fail = (code, message) => ({ ok: false, code, message });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const time = (v, fallback) => (isNum(v) && v > 0 && v < 8.64e15 ? Math.round(v) : fallback);
const line = (v, max) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
/** Note text: line breaks stay, other control characters go. */
const noteText = (v) =>
  typeof v === 'string'
    ? v
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, MAX_NOTE_TEXT)
    : '';
const unit = (v) => (isNum(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000 : null);

/** Your layer on a replay, checked and cleaned. Anything unknown is dropped. */
function cleanEdits(e, opts = {}) {
  const src = e && typeof e === 'object' && !Array.isArray(e) ? e : {};
  const rounds = Number.isInteger(opts.rounds) && opts.rounds >= 0 ? opts.rounds : 60;
  const now = time(opts.now, Date.now());
  const moment = (x) => {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.round) || x.round < 0 || x.round >= rounds || !isNum(x.t)) return null;
    return { round: x.round, t: Math.round(Math.min(MAX_ROUND_MS, Math.max(0, x.t))) };
  };
  const notes = [];
  const seen = new Set();
  for (const n of Array.isArray(src.notes) ? src.notes : []) {
    if (notes.length >= MAX_NOTES) break;
    const m = moment(n);
    const text = m ? noteText(n.text) : '';
    if (!m || !text) continue;
    let id = typeof n.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(n.id) ? n.id : null;
    if (!id || seen.has(id)) id = 'n' + crypto.randomBytes(5).toString('hex');
    seen.add(id);
    notes.push({ id, round: m.round, t: m.t, ref: typeof n.ref === 'string' && REF_RE.test(n.ref) ? n.ref : null, text, at: time(n.at, now) });
  }
  notes.sort((a, b) => a.round - b.round || a.t - b.t || a.at - b.at);
  const marks = [];
  const keys = new Set();
  for (const k of Array.isArray(src.marks) ? src.marks : []) {
    if (marks.length >= MAX_MARKS) break;
    const m = moment(k);
    if (!m) continue;
    const key = m.round + ':' + m.t;
    if (keys.has(key)) continue;
    const drawing = draw.sanitizeItems(Array.isArray(k.drawing) ? k.drawing.filter((it) => it && DRAW_TYPES.has(it.type)) : []);
    const moved = {};
    if (k.moved && typeof k.moved === 'object' && !Array.isArray(k.moved)) {
      for (const [ref, p] of Object.entries(k.moved).slice(0, 24)) {
        const u = p && unit(p.u);
        const v = p && unit(p.v);
        if (REF_RE.test(ref) && u !== null && v !== null && Object.keys(moved).length < 12) moved[ref] = { u, v };
      }
    }
    if (!drawing.length && !Object.keys(moved).length) continue;
    keys.add(key);
    marks.push({ round: m.round, t: m.t, drawing, moved });
  }
  marks.sort((a, b) => a.round - b.round || a.t - b.t);
  return { v: VERSION, notes, marks };
}

/** "Ascent 13–7" */
function defaultName(source) {
  const score = source.score ? ` ${source.score.us}–${source.score.them}` : '';
  return line(`${source.map || 'Replay'}${score}`, 80) || 'Replay';
}

/** The stored shape of one file, or null if it isn't a replay. */
function cleanDoc(d, o = {}) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const id = o.id || (typeof d.id === 'string' && ID_RE.test(d.id) ? d.id : null);
  const source = core.sanitizeSource(d.source);
  if (!id || !source) return null;
  const now = time(o.now, Date.now());
  const savedAt = time(d.savedAt, now);
  return {
    v: VERSION,
    id,
    name: line(d.name, 80) || defaultName(source),
    savedAt,
    updatedAt: time(d.updatedAt, savedAt),
    source,
    edits: cleanEdits(d.edits, { rounds: source.rounds.length, now }),
  };
}

/** What the list shows for one replay (no match data). */
function entryOf(d) {
  const s = d.source;
  return {
    id: d.id,
    name: d.name,
    matchId: s.matchId,
    map: s.map,
    mode: s.mode,
    at: s.at,
    result: s.result,
    score: s.score,
    rounds: s.rounds.length,
    notes: d.edits.notes.length,
    moments: core.storyboard(d.edits.notes, d.edits.marks).length,
    savedAt: d.savedAt,
    updatedAt: d.updatedAt,
  };
}

class Replays {
  /** @param {{ dir: string, now?: () => number }} opts */
  constructor(opts = {}) {
    if (!opts.dir || typeof opts.dir !== 'string') throw new Error('Replays needs a folder');
    this.dir = opts.dir;
    this.now = typeof opts.now === 'function' ? opts.now : Date.now;
    this.entries = null; // id → list entry, filled on first use (only this store writes the folder)
  }

  file(id) {
    return path.join(this.dir, id + '.json');
  }

  read(id) {
    if (!ID_RE.test(String(id))) return null;
    try {
      const f = this.file(id);
      if (fs.statSync(f).size > MAX_FILE_BYTES) return null;
      return cleanDoc(JSON.parse(fs.readFileSync(f, 'utf8')), { id, now: this.now() });
    } catch {
      return null;
    }
  }

  write(doc) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const text = JSON.stringify(doc);
      if (text.length > MAX_FILE_BYTES) return fail('BAD_INPUT', 'That replay is too big to save.');
      const tmp = this.file(doc.id) + '.tmp';
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, this.file(doc.id));
      this.index().set(doc.id, entryOf(doc));
      return null;
    } catch {
      return fail('WRITE', 'The replay could not be saved. Check that there is free space on the disk.');
    }
  }

  index() {
    if (this.entries) return this.entries;
    const map = new Map();
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      /* no folder yet: nothing saved */
    }
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      const id = n.slice(0, -5);
      const d = this.read(id);
      if (d) map.set(id, entryOf(d));
    }
    this.entries = map;
    return map;
  }

  list() {
    const items = [...this.index().values()].filter((e) => !core.isDeathmatch(e.mode)).sort((a, b) => b.savedAt - a.savedAt).map((e) => Object.assign({}, e, { score: e.score ? Object.assign({}, e.score) : null }));
    return { ok: true, items };
  }

  idFor(matchId) {
    if (typeof matchId !== 'string' || !matchId) return null;
    for (const e of this.index().values()) if (e.matchId === matchId) return e.id;
    return null;
  }

  has(matchId) {
    return this.idFor(matchId) !== null;
  }

  get(id) {
    const d = this.read(id);
    if (!d) return fail('NOT_FOUND', 'That replay is no longer saved.');
    return { ok: true, id: d.id, name: d.name, savedAt: d.savedAt, updatedAt: d.updatedAt, replay: d.source, edits: d.edits };
  }

  /** Keep a match. `input` is the source from replay.fromMatchDetails (or { replay|source, name, edits }). */
  save(input) {
    const wrapped = input && typeof input === 'object' && (input.replay || input.source);
    const source = core.sanitizeSource(wrapped || input);
    if (!source) return fail('BAD_INPUT', 'This match has nothing to replay.');
    if (core.isDeathmatch(source.mode, source.queue)) return fail('DEATHMATCH', 'Deathmatch games can’t be replayed.');
    const existing = source.matchId ? this.idFor(source.matchId) : null;
    if (existing) return { ok: false, code: 'EXISTS', id: existing, message: 'This match is already saved in Replays.' };
    if (this.index().size >= MAX_REPLAYS) return fail('FULL', `You have ${MAX_REPLAYS} saved replays. Delete one to save another.`);
    const now = this.now();
    let id;
    do id = 'r' + crypto.randomBytes(6).toString('hex');
    while (this.index().has(id));
    const doc = cleanDoc({ name: wrapped ? input.name : '', savedAt: now, updatedAt: now, source, edits: wrapped ? input.edits : null }, { id, now });
    const err = this.write(doc);
    if (err) return err;
    return { ok: true, id, item: entryOf(doc) };
  }

  rename(id, name) {
    const d = this.read(id);
    if (!d) return fail('NOT_FOUND', 'That replay is no longer saved.');
    const clean = line(name, 80);
    if (!clean) return fail('BAD_INPUT', 'Give the replay a name.');
    d.name = clean;
    d.updatedAt = this.now();
    const err = this.write(d);
    return err || { ok: true, id, name: clean };
  }

  remove(id) {
    if (!ID_RE.test(String(id)) || !this.index().has(id)) return fail('NOT_FOUND', 'That replay is no longer saved.');
    try {
      fs.unlinkSync(this.file(id));
    } catch (err) {
      if (!err || err.code !== 'ENOENT') return fail('WRITE', 'The replay could not be deleted.');
    }
    this.index().delete(id);
    return { ok: true };
  }

  /** Replace your layer (notes, drawings, moved dots). The match data is untouched. */
  saveEdits(id, edits) {
    const d = this.read(id);
    if (!d) return fail('NOT_FOUND', 'That replay is no longer saved.');
    d.edits = cleanEdits(edits, { rounds: d.source.rounds.length, now: this.now() });
    d.updatedAt = this.now();
    const err = this.write(d);
    return err || { ok: true, id, edits: d.edits, notes: d.edits.notes.length };
  }
}

module.exports = { Replays, cleanEdits, cleanDoc, entryOf, defaultName, MAX_REPLAYS, MAX_NOTES, MAX_NOTE_TEXT, VERSION };

'use strict';
// Saved strategy boards: one small JSON file per board in userData/boards.
//
// A board is only what the user drew: a map id, a side, and up to ten steps of
// items (agents, abilities, lines, areas, text) in map coordinates. Nothing about
// accounts or matches is in it. Everything that comes from the window or from a
// file on disk is checked again here before it is kept or handed back.
//
//   const boards = new Boards({ dir });
//   boards.list()            → { ok, items: [{ id, name, mapId, mapName, side, steps, count, createdAt, updatedAt }] }
//   boards.get(id)           → { ok, board }
//   boards.save(board)       → { ok, id, board: <list entry> }   (no id = a new board)
//   boards.rename(id, name)  → { ok, id, name }
//   boards.duplicate(id)     → { ok, id, name }
//   boards.remove(id)        → { ok }
// Failures: { ok: false, code: 'NOT_FOUND' | 'BAD_INPUT' | 'FULL' | 'WRITE', message }.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
// The item rules are the drawing layer's own (one place for them, also used in the window).
const draw = require('./ui/draw');

const VERSION = 1;
const MAX_STEPS = 10;
const MAX_BOARDS = 200;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (v, max) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
const fail = (code, message) => ({ ok: false, code, message });
const time = (v, fallback) => (Number.isFinite(v) && v > 0 && v < 8.64e15 ? Math.round(v) : fallback);

/** 'attack' | 'defence' (the board is drawn from that side's point of view). */
function side(v) {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  return s === 'defence' || s === 'defense' || s === 'defend' || s === 'defender' ? 'defence' : 'attack';
}

/** Steps as [{ items, note }], one to five of them. Accepts bare item lists too. */
function cleanSteps(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const out = [];
  for (const s of list) {
    if (out.length >= MAX_STEPS) break;
    const items = Array.isArray(s) ? s : s && typeof s === 'object' ? s.items : null;
    out.push({ items: draw.sanitizeItems(items || []), note: text(s && !Array.isArray(s) ? s.note : '', 80) });
  }
  if (!out.length) out.push({ items: [], note: '' });
  return out;
}

/**
 * A board checked and cleaned (the stored shape), or null if it isn't one.
 * @param {object} b anything
 * @param {{ id?: string, now?: number, createdAt?: number }} [o]
 */
function cleanBoard(b, o = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const now = time(o.now, Date.now());
  const id = o.id || (typeof b.id === 'string' && ID_RE.test(b.id) ? b.id : null);
  if (!id) return null;
  return {
    v: VERSION,
    id,
    name: text(b.name, 80) || 'Untitled board',
    mapId: typeof b.mapId === 'string' && UUID_RE.test(b.mapId) ? b.mapId.toLowerCase() : null,
    mapName: text(b.mapName, 40) || null,
    side: side(b.side),
    callouts: b.callouts !== false,
    trails: b.trails !== false,
    createdAt: time(o.createdAt, time(b.createdAt, now)),
    updatedAt: time(o.updatedAt, time(b.updatedAt, now)),
    steps: cleanSteps(b.steps),
  };
}

/** What the saved boards list shows for one board. */
function entryOf(b) {
  return {
    id: b.id,
    name: b.name,
    mapId: b.mapId,
    mapName: b.mapName,
    side: b.side,
    steps: b.steps.length,
    count: b.steps.reduce((n, s) => n + s.items.length, 0),
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

/** "Plan" → "Plan copy", "Plan copy" → "Plan copy 2", "Plan copy 2" → "Plan copy 3". */
function copyName(name, taken) {
  const base = text(name, 80).replace(/ copy( \d+)?$/i, '') || 'Untitled board';
  const has = new Set((taken || []).map((n) => String(n).toLowerCase()));
  for (let i = 1; i < 500; i++) {
    const suffix = i === 1 ? ' copy' : ` copy ${i}`;
    const candidate = base.slice(0, 80 - suffix.length) + suffix;
    if (!has.has(candidate.toLowerCase())) return candidate;
  }
  return base.slice(0, 70) + ' copy';
}

class Boards {
  /**
   * @param {object} opts
   * @param {string} opts.dir folder for the board files (userData/boards)
   * @param {() => number} [opts.now]
   */
  constructor(opts = {}) {
    if (!opts.dir || typeof opts.dir !== 'string') throw new Error('Boards needs a folder');
    this.dir = opts.dir;
    this.now = typeof opts.now === 'function' ? opts.now : Date.now;
  }

  file(id) {
    return path.join(this.dir, `${id}.json`);
  }

  /** One board from disk, cleaned; null if it is missing or not a board. */
  read(id) {
    if (!ID_RE.test(String(id))) return null;
    try {
      const file = this.file(id);
      if (fs.statSync(file).size > MAX_FILE_BYTES) return null;
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!j || j.v !== VERSION) return null;
      return cleanBoard(j, { id, now: this.now() });
    } catch {
      return null;
    }
  }

  write(board) {
    const file = this.file(board.id);
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(board));
      fs.renameSync(tmp, file);
      return true;
    } catch {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* nothing to tidy */
      }
      return false;
    }
  }

  ids() {
    try {
      return fs
        .readdirSync(this.dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5))
        .filter((id) => ID_RE.test(id));
    } catch {
      return [];
    }
  }

  /** Every saved board, newest change first (without the drawings). */
  list() {
    const items = [];
    for (const id of this.ids()) {
      const b = this.read(id);
      if (b) items.push(entryOf(b));
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
    return { ok: true, items };
  }

  get(id) {
    const board = this.read(id);
    return board ? { ok: true, board } : fail('NOT_FOUND', 'That board is no longer saved.');
  }

  /** Save a board: with the id of a saved board it replaces it, otherwise it becomes a new one. */
  save(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('BAD_INPUT', 'That board could not be saved.');
    const now = this.now();
    const givenId = typeof input.id === 'string' && ID_RE.test(input.id) ? input.id : null;
    const existing = givenId ? this.read(givenId) : null;
    if (!existing && this.ids().length >= MAX_BOARDS) return fail('FULL', `You have ${MAX_BOARDS} saved boards. Delete one to save another.`);
    const id = givenId || crypto.randomBytes(8).toString('hex');
    const board = cleanBoard(input, { id, now, createdAt: existing ? existing.createdAt : time(input.createdAt, now), updatedAt: now });
    if (!board) return fail('BAD_INPUT', 'That board could not be saved.');
    if (!this.write(board)) return fail('WRITE', 'The board could not be written to disk.');
    return { ok: true, id, board: entryOf(board) };
  }

  rename(id, name) {
    const clean = text(name, 80);
    if (!clean) return fail('BAD_INPUT', 'Give the board a name.');
    const board = this.read(id);
    if (!board) return fail('NOT_FOUND', 'That board is no longer saved.');
    board.name = clean;
    board.updatedAt = this.now();
    if (!this.write(board)) return fail('WRITE', 'The board could not be written to disk.');
    return { ok: true, id: board.id, name: clean };
  }

  duplicate(id) {
    const board = this.read(id);
    if (!board) return fail('NOT_FOUND', 'That board is no longer saved.');
    const all = this.list().items;
    if (all.length >= MAX_BOARDS) return fail('FULL', `You have ${MAX_BOARDS} saved boards. Delete one to save another.`);
    const now = this.now();
    const copy = Object.assign({}, board, { id: crypto.randomBytes(8).toString('hex'), name: copyName(board.name, all.map((b) => b.name)), createdAt: now, updatedAt: now });
    if (!this.write(copy)) return fail('WRITE', 'The board could not be written to disk.');
    return { ok: true, id: copy.id, name: copy.name };
  }

  remove(id) {
    if (!ID_RE.test(String(id))) return fail('NOT_FOUND', 'That board is no longer saved.');
    try {
      fs.rmSync(this.file(id));
      return { ok: true };
    } catch {
      return fail('NOT_FOUND', 'That board is no longer saved.');
    }
  }
}

module.exports = { Boards, cleanBoard, cleanSteps, entryOf, copyName, side, MAX_STEPS, MAX_BOARDS, VERSION };

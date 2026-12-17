'use strict';
// Made-up saved accounts for the Accounts page in the test-only fixture mode.
// Display information (name, tag, region, rank, level, note), a made-up
// username, and the "Stay signed in" and penalty lines, like the real list in
// accounts.js. Sample accounts never hold a password: saving one is refused,
// so copying or revealing a password answers NO_PASSWORD. Any field that isn't
// on the short list below is dropped. Everything lives in memory and resets
// when the app restarts.

const NAME_MAX = 16;
const TAG_MAX = 5;
const NOTE_MAX = 200;
const USERNAME_MAX = 64;
const LIMIT = 30;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const started = Date.now();

// The first one is the sample player from demo.js, as if Scoutboard had filled it in itself.
// Usernames are made up too. "Stay signed in" is known only for accounts that were signed in on this PC.
const accounts = [
  { id: 'demo-acc-1', name: 'PaperLantern', tag: 'moth', region: 'na', tier: 14, rr: 47, level: 142, note: 'Main account', username: 'paperlantern_sample', staySignedIn: true, sessionExpiresAt: started + 27 * DAY, penalty: 'Queue restriction', auto: true, current: true, updatedAt: started - 4 * 60 * 1000 },
  { id: 'demo-acc-2', name: 'Inkwell Otter', tag: 'draw', region: 'eu', tier: 16, rr: 37, level: 88, note: 'For playing with friends in Europe', username: 'inkwell.otter.sample', staySignedIn: false, sessionExpiresAt: null, penalty: null, auto: false, current: false, updatedAt: started - 52 * HOUR },
  { id: 'demo-acc-3', name: 'tinroof', tag: '0707', region: 'na', tier: 0, rr: null, level: 23, note: '', username: '', staySignedIn: null, sessionExpiresAt: null, penalty: null, auto: false, current: false, updatedAt: started - 400 * HOUR },
];
let nextId = accounts.length + 1;

const fail = (code, message) => ({ ok: false, code, message });

function line(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

function noteText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, NOTE_MAX)
    .trim();
}

function whole(value, min, max) {
  let n = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^\d{1,6}$/.test(value.trim())) n = Number(value.trim());
  return n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function tierOf(value) {
  const n = whole(value, 0, 27);
  return n === null || n === 1 || n === 2 ? 0 : n;
}

function regionOf(value) {
  const r = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[a-z]{2,5}$/.test(r) ? r : '';
}

/** A copy with exactly the fields the window gets. Sample accounts never have a password. */
function copy(a) {
  return {
    id: a.id,
    name: a.name,
    tag: a.tag,
    region: a.region,
    tier: a.tier,
    rr: a.rr,
    level: a.level,
    note: a.note,
    username: a.username,
    hasPassword: false,
    staySignedIn: a.staySignedIn,
    sessionExpiresAt: a.sessionExpiresAt,
    penalty: a.penalty,
    auto: a.auto,
    current: a.current,
    updatedAt: a.updatedAt,
  };
}

const NO_SAMPLE_PASSWORD = "Passwords can't be saved in test mode.";

/** Only the fields a form may set, cleaned up; fields that weren't sent stay out. */
function clean(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k) && input[k] !== undefined;
  const out = {};
  if (has('id') && input.id !== null && input.id !== '') out.id = typeof input.id === 'string' ? input.id : '?';
  if (has('name') || has('tag')) {
    let name = has('name') && typeof input.name === 'string' ? input.name : null;
    let tag = has('tag') && typeof input.tag === 'string' ? input.tag : null;
    // "Name#TAG" typed into the name box
    if (name !== null && name.includes('#')) {
      const at = name.lastIndexOf('#');
      if (!line(tag || '', 40).replace(/^#+/, '')) tag = name.slice(at + 1);
      name = name.slice(0, at);
    }
    if (name !== null) out.name = line(name.replace(/#/g, ' '), NAME_MAX);
    if (tag !== null) out.tag = line(tag.replace(/#/g, ' '), 40).replace(/\s+/g, '').slice(0, TAG_MAX);
  }
  if (has('region')) out.region = regionOf(input.region);
  if (has('tier')) out.tier = tierOf(input.tier);
  if (has('rr')) out.rr = whole(input.rr, 0, 9999);
  if (has('level')) out.level = whole(input.level, 1, 9999);
  if (has('note')) out.note = noteText(input.note);
  if (has('username')) out.username = line(typeof input.username === 'string' ? input.username : '', USERNAME_MAX);
  // only whether one was sent: the value itself is never kept, not even here
  if (has('password') && typeof input.password === 'string' && input.password !== '') out.password = true;
  return out;
}

const riotId = (a) => `${a.name}#${a.tag}`.toLowerCase();
const EDITABLE = ['name', 'tag', 'region', 'tier', 'rr', 'level', 'note', 'username'];

/** Every sample account, the signed-in one first. */
function list() {
  const out = accounts.map(copy);
  out.sort((a, b) => Number(b.current) - Number(a.current));
  return { ok: true, accounts: out };
}

/**
 * Add an account (no `id`) or change one (with `id`). The account Scoutboard
 * "filled in itself" only takes a new note, like the real one.
 */
function save(input) {
  const a = clean(input);
  if (!a) return fail('BAD_INPUT', 'Invalid account');
  if (a.password) return fail('DEMO', NO_SAMPLE_PASSWORD);

  if (a.id !== undefined) {
    const rec = accounts.find((r) => r.id === a.id);
    if (!rec) return fail('NOT_FOUND', 'That account is no longer saved');
    const next = Object.assign({}, rec);
    if (rec.auto) {
      if (a.note !== undefined) next.note = a.note;
      if (a.username !== undefined) next.username = a.username;
    } else {
      for (const f of EDITABLE) if (a[f] !== undefined) next[f] = a[f];
      if (!next.name) return fail('BAD_INPUT', 'Type the account name');
      if (accounts.some((r) => r !== rec && riotId(r) === riotId(next))) return fail('DUPLICATE', 'That account is already saved');
    }
    if (EDITABLE.some((f) => next[f] !== rec[f])) Object.assign(rec, next, { updatedAt: Date.now() });
    return { ok: true, account: copy(rec) };
  }

  if (!a.name) return fail('BAD_INPUT', 'Type the account name');
  const rec = {
    id: 'demo-acc-' + nextId,
    name: a.name,
    tag: a.tag || '',
    region: a.region || '',
    tier: a.tier || 0,
    rr: a.rr === undefined ? null : a.rr,
    level: a.level === undefined ? null : a.level,
    note: a.note || '',
    username: a.username || '',
    staySignedIn: null,
    sessionExpiresAt: null,
    penalty: null,
    auto: false,
    current: false,
    updatedAt: Date.now(),
  };
  if (accounts.some((r) => riotId(r) === riotId(rec))) return fail('DUPLICATE', 'That account is already saved');
  if (accounts.length >= LIMIT) return fail('LIMIT', `You can save up to ${LIMIT} accounts`);
  nextId++;
  accounts.push(rec);
  return { ok: true, account: copy(rec) };
}

/** Remove an account. Removing one that is already gone is fine. */
function remove(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(id)) return fail('BAD_INPUT', 'Invalid account');
  const at = accounts.findIndex((r) => r.id === id);
  if (at >= 0) accounts.splice(at, 1);
  return { ok: true };
}

/**
 * What "Copy username" / "Copy password" would put on the clipboard (main.js does
 * the copying). Sample accounts have no password, so that answers NO_PASSWORD.
 */
function login(id, field) {
  const rec = accounts.find((r) => r.id === id);
  if (!rec) return fail('NOT_FOUND', 'That account is no longer saved');
  if (field === 'username') return rec.username ? { ok: true, value: rec.username } : fail('NO_USERNAME', 'No username is saved for this account');
  if (field === 'password') return fail('NO_PASSWORD', 'No password is saved for this account');
  return fail('BAD_INPUT', 'Invalid field');
}

/** The eye button. Sample accounts have no password to show. */
function reveal(id) {
  if (!accounts.some((r) => r.id === id)) return fail('NOT_FOUND', 'That account is no longer saved');
  return fail('NO_PASSWORD', 'No password is saved for this account');
}

module.exports = { list, save, remove, login, reveal };

'use strict';
// Standalone checks for the saved-replays store (src/replays.js).
//   node test/replays.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Replays, cleanEdits, defaultName, MAX_NOTE_TEXT } = require('../src/replays');
const fx = require('./fixtures/sample-replay');

let failed = false;
const test = (name, fn) => {
  try {
    fn();
    console.log('ok', name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-replays-'));
let n = 0;
const T0 = 1_800_000_000_000;
const make = () => {
  const clock = { t: T0 };
  const dir = path.join(root, 'store-' + ++n);
  return { store: new Replays({ dir, now: () => clock.t }), clock, dir };
};
const EDITS = {
  notes: [
    { id: 'n2', round: 6, t: 42000, ref: 'p3', text: 'Rotate earlier' },
    { id: 'n1', round: 0, t: 20000.4, ref: 'p0', text: '  Peeked alone\r\nNo trade  ' },
  ],
  marks: [{ round: 0, t: 20000, drawing: [{ type: 'arrow', color: '#ffd23f', width: 'thin', a: [0.2, 0.2], b: [0.4, 0.4] }], moved: { p1: { u: 0.5, v: 0.25 } } }],
};

try {
  test('save: a slim id-free copy, listed with map, result, score and notes count', () => {
    const { store, dir } = make();
    assert.deepEqual(store.list(), { ok: true, items: [] });
    const r = store.save(fx.source('match-one'));
    assert.equal(r.ok, true);
    assert.match(r.id, /^r[0-9a-f]{12}$/);
    const { items } = store.list();
    assert.equal(items.length, 1);
    assert.deepEqual(items[0], {
      id: r.id,
      name: 'Ascent 13–7',
      matchId: 'match-one',
      map: 'Ascent',
      mode: items[0].mode,
      at: Date.UTC(2026, 11, 15, 19, 40),
      result: 'win',
      score: { us: 13, them: 7 },
      rounds: 20,
      notes: 0,
      moments: 0,
      savedAt: T0,
      updatedAt: T0,
    });
    const text = fs.readFileSync(path.join(dir, r.id + '.json'), 'utf8');
    assert.ok(!text.includes('00000000-0000-4000-8000') && !/party-fixture|subject|puuid/i.test(text), 'no account IDs on disk');
    assert.ok(text.length < 200 * 1024, 'slim');
    assert.equal(defaultName({ map: 'Bind' }), 'Bind');
  });

  test('save: the same match twice is EXISTS (with the saved id); rubbish is refused', () => {
    const { store } = make();
    const a = store.save(fx.source('match-one'));
    const again = store.save(fx.source('match-one'));
    assert.deepEqual([again.ok, again.code, again.id], [false, 'EXISTS', a.id]);
    assert.equal(store.has('match-one'), true);
    assert.equal(store.idFor('match-one'), a.id);
    assert.equal(store.has('match-two'), false);
    assert.equal(store.has(null), false);
    assert.equal(store.save(fx.source('match-two')).ok, true);
    assert.equal(store.list().items.length, 2);
    for (const bad of [null, {}, 'x', { players: [], rounds: [] }]) assert.equal(store.save(bad).code, 'BAD_INPUT');
    // unknown fields never reach the disk
    const dirty = fx.source('match-three');
    dirty.puuid = 'SECRET';
    dirty.players[0].subject = 'SECRET';
    const r = store.save(dirty);
    assert.ok(!JSON.stringify(store.get(r.id)).includes('SECRET'));
  });

  test('get: the source and your edits come back; a new store reads the same folder', () => {
    const { store, dir } = make();
    const { id } = store.save(fx.source('match-one'));
    const g = store.get(id);
    assert.equal(g.ok, true);
    assert.deepEqual(g.replay, fx.source('match-one'));
    assert.deepEqual(g.edits, { v: 1, notes: [], marks: [] });
    assert.equal(store.get('nope').code, 'NOT_FOUND');
    assert.equal(store.get('../x').code, 'NOT_FOUND');
    const other = new Replays({ dir });
    assert.equal(other.list().items[0].id, id);
    assert.equal(other.has('match-one'), true);
  });

  test('saveEdits: notes, drawings and moved dots are kept; the match data is untouched', () => {
    const { store, clock } = make();
    const { id } = store.save(fx.source('match-one'));
    const before = JSON.stringify(store.get(id).replay);
    clock.t = T0 + 5000;
    const r = store.saveEdits(id, EDITS);
    assert.deepEqual([r.ok, r.notes], [true, 2]);
    const g = store.get(id);
    assert.equal(JSON.stringify(g.replay), before);
    assert.deepEqual(g.edits.notes.map((x) => [x.id, x.round, x.t, x.ref, x.text]), [
      ['n1', 0, 20000, 'p0', 'Peeked alone\nNo trade'],
      ['n2', 6, 42000, 'p3', 'Rotate earlier'],
    ]);
    assert.equal(g.edits.marks.length, 1);
    assert.equal(g.edits.marks[0].drawing[0].type, 'arrow');
    assert.deepEqual(g.edits.marks[0].moved, { p1: { u: 0.5, v: 0.25 } });
    assert.equal(g.updatedAt, T0 + 5000);
    assert.deepEqual([store.list().items[0].notes, store.list().items[0].moments], [2, 2]);
    // clearing the layer
    store.saveEdits(id, { notes: [], marks: [] });
    assert.deepEqual(store.get(id).edits, { v: 1, notes: [], marks: [] });
    assert.equal(store.saveEdits('nope', EDITS).code, 'NOT_FOUND');
  });

  test('cleanEdits drops what does not belong', () => {
    const c = cleanEdits(
      {
        secret: 'x',
        notes: [
          { id: 'ok', round: 1, t: 1000, ref: 'p2', text: 'Fine', puuid: 'SECRET' },
          { id: 'ok', round: 1, t: 2000, text: 'Same id gets a new one' },
          { round: 1, t: 3000, ref: 'not-a-ref', text: 'x'.repeat(5000) },
          { round: 99, t: 1000, text: 'No such round' },
          { round: 1, t: 'soon', text: 'No time' },
          { round: 1, t: 1000, text: '   ' },
          null,
        ],
        marks: [
          { round: 1, t: 1000, drawing: [{ type: 'agent', agentId: 'add6443a-41bd-e414-f6ad-e58d267f4e95', team: 'ally', u: 0.5, v: 0.5 }, { type: 'pen', pts: [0.1, 0.1, 0.2, 0.2] }], moved: { p1: { u: 2, v: -1 }, bad: { u: 0.1, v: 0.1 }, p2: { u: 'x', v: 0 } } },
          { round: 1, t: 1000, drawing: [{ type: 'pen', pts: [0.1, 0.1, 0.2, 0.2] }] }, // the same moment again
          { round: 1, t: 5000, drawing: [], moved: {} }, // empty
          { round: -1, t: 0, drawing: [{ type: 'pen', pts: [0.1, 0.1, 0.2, 0.2] }] },
        ],
      },
      { rounds: 20, now: T0 }
    );
    assert.ok(!JSON.stringify(c).includes('SECRET') && !('secret' in c));
    assert.equal(c.notes.length, 3);
    assert.equal(new Set(c.notes.map((x) => x.id)).size, 3);
    assert.equal(c.notes[2].ref, null);
    assert.equal(c.notes[2].text.length, MAX_NOTE_TEXT);
    assert.equal(c.marks.length, 1);
    assert.deepEqual(c.marks[0].drawing.map((d) => d.type), ['pen']); // agents come from the match, not from edits
    assert.deepEqual(c.marks[0].moved, { p1: { u: 1, v: 0 } });
    assert.deepEqual(cleanEdits(null), { v: 1, notes: [], marks: [] });
    assert.deepEqual(cleanEdits('x'), { v: 1, notes: [], marks: [] });
  });

  test('rename and remove', () => {
    const { store, dir } = make();
    const { id } = store.save(fx.source('match-one'));
    assert.deepEqual(store.rename(id, '  Good\nretake  '), { ok: true, id, name: 'Good retake' });
    assert.equal(store.list().items[0].name, 'Good retake');
    assert.equal(store.get(id).name, 'Good retake');
    assert.equal(store.rename(id, '   ').code, 'BAD_INPUT');
    assert.equal(store.rename('nope', 'x').code, 'NOT_FOUND');
    assert.deepEqual(store.remove(id), { ok: true });
    assert.equal(store.list().items.length, 0);
    assert.equal(store.has('match-one'), false);
    assert.equal(fs.existsSync(path.join(dir, id + '.json')), false);
    assert.equal(store.remove(id).code, 'NOT_FOUND');
    assert.equal(store.save(fx.source('match-one')).ok, true); // can be saved again
  });

  test('files that are not replays are skipped, and a tampered file is cleaned on read', () => {
    const { store, dir } = make();
    const { id } = store.save(fx.source('match-one'));
    fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json');
    fs.writeFileSync(path.join(dir, 'other.json'), JSON.stringify({ hello: 1 }));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
    const doc = JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
    doc.source.players[0].subject = 'SECRET';
    doc.edits = { notes: [{ round: 0, t: 1, text: 'Kept' }, { round: 500, t: 1, text: 'Dropped' }], marks: 'x' };
    doc.name = 'A'.repeat(500);
    fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(doc));
    const fresh = new Replays({ dir });
    assert.deepEqual(fresh.list().items.map((x) => x.id), [id]);
    const g = fresh.get(id);
    assert.ok(!JSON.stringify(g).includes('SECRET'));
    assert.equal(g.name.length, 80);
    assert.deepEqual(g.edits.notes.map((x) => x.text), ['Kept']);
  });

  test('newest saved first', () => {
    const { store, clock } = make();
    const a = store.save(fx.source('match-a')).id;
    clock.t += 1000;
    const b = store.save(fx.source('match-b')).id;
    assert.deepEqual(store.list().items.map((x) => x.id), [b, a]);
    assert.throws(() => new Replays({}));
  });

  test('no deathmatch in Replays: not saved, not imported, not listed', () => {
    const core = require('../src/riot/replay');
    assert.equal(core.isDeathmatch('Deathmatch', ''), true);
    assert.equal(core.isDeathmatch('Team Deathmatch', ''), true);
    assert.equal(core.isDeathmatch('', 'hurm'), true);
    assert.equal(core.isDeathmatch('Match', 'deathmatch'), true);
    assert.equal(core.isDeathmatch('Competitive', 'competitive'), false);
    assert.equal(core.isDeathmatch(null, undefined), false);
    const { store, dir } = make();
    const dm = Object.assign({}, fx.source('match-dm'), { mode: 'Deathmatch' });
    const r = store.save(dm);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'DEATHMATCH');
    const tdm = store.save({ replay: Object.assign({}, fx.source('match-tdm'), { mode: 'Team Deathmatch', matchId: null }), name: 'shared file' });
    assert.equal(tdm.ok, false, 'an imported file of a deathmatch is refused too');
    const ok = store.save(fx.source('match-ok'));
    assert.equal(ok.ok, true);
    // a deathmatch replay saved by an older version is left out of the list
    const file = fs.readdirSync(dir).find((f) => f.endsWith('.json') && f.startsWith(ok.id));
    const doc = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    doc.id = 'r0123456789ab';
    doc.source.matchId = 'old-dm';
    doc.source.mode = 'Deathmatch';
    fs.writeFileSync(path.join(dir, 'r0123456789ab.json'), JSON.stringify(doc));
    const fresh = new Replays({ dir, now: () => T0 });
    assert.deepEqual(fresh.list().items.map((x) => x.id), [ok.id]);
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  if (failed) {
    console.error('\nreplays store tests FAILED');
    process.exitCode = 1;
  } else {
    console.log('\nreplays store tests passed');
  }
}

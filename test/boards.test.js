'use strict';
// Saved boards store (src/boards.js) and the pure rules of the drawing layer (src/ui/draw.js).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Boards, cleanBoard, copyName, side, MAX_STEPS } = require('../src/boards');
const draw = require('../src/ui/draw');
const cat = require('../src/riot/catalog');

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('ok ' + name);
  } catch (err) {
    failed += 1;
    console.log('FAIL ' + name + '\n  ' + (err && err.stack ? err.stack : err));
  }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sb-boards-'));
const JETT = 'add6443a-41bd-e414-f6ad-e58d267f4e95';
const ASCENT = '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319';
const agent = (u, v, team) => ({ type: 'agent', agentId: JETT, team, u, v });

test('draw: items are cleaned (bad ones dropped, values clamped, ids unique)', () => {
  const items = draw.sanitizeItems([
    { id: 'a', type: 'pen', color: '#FFD23F', width: 'thick', pts: [0, 0, 0.5, 'x', 0.2, 0.2] },
    { id: 'a', type: 'arrow', color: 'red', a: [0.1, 0.1], b: [5, 0.2] },
    { type: 'area', u: 0.5, v: 0.5, r: 9 },
    { type: 'text', u: 0.5, v: 0.5, text: '  push\u0007 A  ' },
    { type: 'text', u: 0.5, v: 0.5, text: '   ' },
    agent(0.3, 0.3, 'red'),
    { type: 'agent', agentId: 'nope', u: 0, v: 0 },
    { type: 'ability', agentId: JETT, slot: 'Z', u: 0, v: 0 },
    { type: 'ability', agentId: JETT, slot: 'Q', u: 0.1, v: 0.1 },
    { type: 'script', src: 'x' },
    null,
  ]);
  assert.deepEqual(items.map((i) => i.type), ['pen', 'arrow', 'area', 'text', 'agent', 'ability']);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  assert.deepEqual(items[0].pts, [0, 0, 0.2, 0.2]);
  assert.equal(items[0].color, '#ffd23f');
  assert.equal(items[1].color, draw.COLORS[0].hex);
  assert.equal(items[1].b[0], 1.1);
  assert.equal(items[2].r, 0.75);
  assert.equal(items[3].text, 'push A');
  assert.equal(items[4].team, 'enemy');
  assert.equal(items[5].team, 'ally');
  assert.equal(draw.sanitizeItems(new Array(500).fill(agent(0.5, 0.5))).length, draw.MAX_ITEMS);
});

test('draw: quarter turns map there and back', () => {
  assert.equal(draw.turns({}), 0);
  assert.equal(draw.turns({ flip: true }), 2);
  assert.equal(draw.turns({ rot: 90 }), 1);
  assert.equal(draw.turns({ rot: -90 }), 3);
  assert.equal(draw.turns({ rot: 450 }), 1);
  assert.deepEqual(draw.toView(1, 1, 0.5), [0.5, 1]); // right edge → bottom
  assert.deepEqual(draw.toView(3, 0, 0.5), [0.5, 1]); // left edge → bottom
  assert.deepEqual(draw.toView(2, 0.2, 0.1), [0.8, 0.9]);
  for (let k = 0; k < 4; k++) {
    const [x, y] = draw.toView(k, 0.3, 0.8);
    const [u, v] = draw.fromView(k, x, y);
    assert.ok(Math.abs(u - 0.3) < 1e-9 && Math.abs(v - 0.8) < 1e-9, 'turn ' + k);
  }
});

test('draw: simplify, translate, history, initials', () => {
  const line = [];
  for (let i = 0; i <= 50; i++) line.push(i / 100, 0.5);
  assert.deepEqual(draw.simplify(line), [0, 0.5, 0.5, 0.5]);
  const moved = draw.translateItem({ id: 'x', type: 'arrow', a: [0.1, 0.1], b: [0.2, 0.2] }, 0.1, -0.05);
  assert.deepEqual(moved.a, [0.2, 0.05]);
  assert.deepEqual(moved.b, [0.3, 0.15]);
  const h = draw.history(3);
  h.reset({ n: 0 });
  assert.equal(h.push({ n: 0 }), false);
  h.push({ n: 1 });
  h.push({ n: 2 });
  assert.deepEqual(h.undo(), { n: 1 });
  assert.deepEqual(h.redo(), { n: 2 });
  assert.equal(h.redo(), null);
  h.undo();
  h.push({ n: 9 });
  assert.equal(h.canRedo(), false);
  assert.equal(draw.initials('KAY/O'), 'KA');
  assert.equal(draw.initials(''), '?');
});

test('built-in maps carry both spawns, so the board can turn to a side', () => {
  const maps = cat.slim('maps', cat.builtinRaw('maps'));
  for (const m of maps) {
    const names = m.callouts.map((c) => c.name);
    assert.ok(names.includes('Attacker Spawn') && names.includes('Defender Spawn'), m.name);
  }
  const ascent = maps.find((m) => m.name === 'Ascent').callouts.find((c) => c.name === 'Attacker Spawn');
  assert.ok(ascent.u > 0.75 && Math.abs(ascent.v - 0.57) < 0.02); // attackers start on the right
});

test('cleanBoard: shape, limits, names', () => {
  assert.equal(cleanBoard(null), null);
  assert.equal(cleanBoard({ name: 'x' }), null); // no id
  const b = cleanBoard({ id: 'abc', name: ' My\nplan ', mapId: ASCENT.toUpperCase(), side: 'Defense', steps: new Array(14).fill([agent(0.5, 0.5)]), extra: 1, puuid: 'x' }, { now: 1000 });
  assert.equal(b.name, 'My plan');
  assert.equal(b.mapId, ASCENT);
  assert.equal(b.side, 'defence');
  assert.equal(b.steps.length, MAX_STEPS);
  assert.equal(b.steps[0].items[0].type, 'agent');
  assert.equal(b.createdAt, 1000);
  assert.ok(!('extra' in b) && !('puuid' in b));
  const empty = cleanBoard({ id: 'abc', mapId: 'javascript:1', steps: 'no' });
  assert.equal(empty.name, 'Untitled board');
  assert.equal(empty.mapId, null);
  assert.deepEqual(empty.steps, [{ items: [], note: '' }]);
  assert.equal(cleanBoard({ id: 'a', steps: [{ items: [], note: 'x'.repeat(200) }] }).steps[0].note.length, 80);
  assert.equal(side('attack'), 'attack');
  assert.equal(side(7), 'attack');
  assert.equal(copyName('Plan', ['Plan']), 'Plan copy');
  assert.equal(copyName('Plan copy', ['Plan', 'plan copy']), 'Plan copy 2');
});

test('Boards: save, list, get, rename, duplicate, remove', () => {
  const dir = tmp();
  let t = 1000;
  const boards = new Boards({ dir, now: () => (t += 1000) });
  assert.deepEqual(boards.list(), { ok: true, items: [] });
  const a = boards.save({ name: 'A split', mapId: ASCENT, mapName: 'Ascent', side: 'attack', steps: [{ items: [agent(0.2, 0.2, 'ally')], note: 'Default' }, { items: [] }] });
  assert.equal(a.ok, true);
  assert.match(a.id, /^[0-9a-f]{16}$/);
  assert.equal(a.board.steps, 2);
  assert.equal(a.board.count, 1);
  const b = boards.save({ name: 'B rush', steps: [] });
  assert.deepEqual(boards.list().items.map((x) => x.name), ['B rush', 'A split']);
  // saving again with the id replaces it and keeps when it was made
  const again = boards.save({ id: a.id, name: 'A split v2', mapId: ASCENT, steps: [{ items: [] }] });
  assert.equal(again.id, a.id);
  const got = boards.get(a.id);
  assert.equal(got.board.name, 'A split v2');
  assert.equal(got.board.createdAt, 2000);
  assert.ok(got.board.updatedAt > got.board.createdAt);
  assert.equal(boards.list().items.length, 2);
  assert.equal(boards.rename(a.id, '  Exec A ').name, 'Exec A');
  assert.equal(boards.rename(a.id, '   ').code, 'BAD_INPUT');
  assert.equal(boards.rename('missing', 'x').code, 'NOT_FOUND');
  const dup = boards.duplicate(a.id);
  assert.equal(dup.name, 'Exec A copy');
  assert.notEqual(dup.id, a.id);
  assert.equal(boards.duplicate(a.id).name, 'Exec A copy 2');
  assert.equal(boards.remove(b.id).ok, true);
  assert.equal(boards.remove(b.id).code, 'NOT_FOUND');
  assert.equal(boards.get(b.id).code, 'NOT_FOUND');
  assert.equal(boards.list().items.length, 3);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0);
});

test('Boards: bad input, bad ids and broken files are refused or ignored', () => {
  const dir = tmp();
  const boards = new Boards({ dir });
  assert.equal(boards.save(null).code, 'BAD_INPUT');
  assert.equal(boards.save([1]).code, 'BAD_INPUT');
  assert.equal(boards.get('../../etc/passwd').code, 'NOT_FOUND');
  assert.equal(boards.remove('..').code, 'NOT_FOUND');
  // an id that is not a safe file name is not used: the board gets a new one
  const r = boards.save({ id: '../x', name: 'n' });
  assert.match(r.id, /^[0-9a-f]{16}$/);
  fs.writeFileSync(path.join(dir, 'broken.json'), '{nope');
  fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify({ v: 99, id: 'old' }));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  assert.equal(boards.list().items.length, 1);
  assert.equal(boards.get('broken').code, 'NOT_FOUND');
  // what is on disk holds only board fields
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, r.id + '.json'), 'utf8'));
  assert.deepEqual(Object.keys(onDisk).sort(), ['callouts', 'createdAt', 'id', 'mapId', 'mapName', 'name', 'side', 'steps', 'trails', 'updatedAt', 'v']);
  assert.throws(() => new Boards({}));
});

if (failed) {
  console.log(`boards: ${failed} failed`);
  process.exit(1);
}
console.log('boards: all passed');

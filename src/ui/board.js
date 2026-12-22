(function () {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  const loc = () => (typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.locale ? window.ScoutI18n.locale() : undefined);
  // =====================================================================================
  // Strategy board (window.ScoutBoard): pick a map, drag agents and abilities onto it,
  // draw, and show a play in up to ten steps. Everything is local: the board is a small
  // JSON object (see src/boards.js) drawn with the shared drawing layer (draw.js).
  //
  //   ScoutBoard.view()                      → the page (one element, kept between visits)
  //   ScoutBoard.openFrom({ mapId, side, agents: [{ agentId, team, u, v }], drawing })
  //       → starts a new board from a replay frame and opens the tab. mapId may be the
  //         map's id, its game path or its name; u, v are minimap positions (0..1);
  //         drawing is a list of ScoutDraw items. Undo brings the previous board back.
  //
  // Nothing here runs on a timer while idle: the page redraws on input only, and ▶ uses
  // one short transition per step.
  // =====================================================================================

  const api = window.scoutboard || {};
  const D = window.ScoutDraw;
  const MAX_STEPS = 10;
  const DRAFT_KEY = 'scoutboard.board';
  const ROLES = ['All', 'Duelist', 'Initiator', 'Controller', 'Sentinel'];
  const roleName = (r) => ({ All: tr('bd.all', null, 'All'), Duelist: tr('bd.duelist', null, 'Duelist'), Initiator: tr('bd.initiator', null, 'Initiator'), Controller: tr('bd.controller', null, 'Controller'), Sentinel: tr('bd.sentinel', null, 'Sentinel') })[r] || r;
  const STAGE_BG = '#141217';
  const SHORTCUTS = { v: 'move', p: 'pen', a: 'arrow', c: 'area', t: 'text', e: 'eraser' };

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const ICONS = {
    chevron: 'M6 9l6 6 6-6',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    labels: 'M4 5h10l6 7-6 7H4zM8.5 12h.01',
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    share: 'M12 15V3M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5',
    play: 'M7 4.5v15l12-7.5z',
    stop: 'M7 7h10v10H7z',
    plus: 'M12 5v14M5 12h14',
    close: 'M18 6 6 18M6 6l12 12',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    pencil: 'M4 20l1-5L16 4l4 4L9 19z',
  };
  function icon(name) {
    if (name === 'undo' || name === 'redo') return D.icon(name);
    return D.el('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, D.el('path', { d: ICONS[name] || '' }));
  }
  const iconBtn = (name, label, onclick, cls) => h('button', { type: 'button', class: 'icon-btn ' + (cls || ''), title: label, 'aria-label': label, onclick }, icon(name));

  // ---------------------------------------------------------------------------
  // state
  // ---------------------------------------------------------------------------
  const emptyBoard = (mapId) => ({ id: null, name: '', mapId: mapId || null, side: 'attack', callouts: true, trails: true, steps: [{ items: [], note: '' }] });
  const S = {
    maps: [],
    agents: [],
    byAgent: new Map(),
    loaded: false,
    loading: null,
    board: emptyBoard(null),
    step: 0,
    dirty: false,
    team: 'ally',
    q: '',
    role: 'All',
    playing: false,
    pop: null,
    saved: null,
    note: '',
  };
  const hist = D ? D.history(80) : null;
  let ui = null; // the page's elements, once built
  let layer = null;
  let ro = null;
  let cam = null; // zoom and position of the map

  const clone = (v) => JSON.parse(JSON.stringify(v));
  const mapOf = (id) => S.maps.find((m) => m.id === id) || null;
  const curMap = () => mapOf(S.board.mapId);
  const curItems = () => S.board.steps[S.step].items;
  const sideName = (s) => (s === 'defence' ? tr('bd.defence', null, 'Defence') : tr('bd.attack', null, 'Attack'));
  const lookup = (agentId) => S.byAgent.get(agentId) || null;
  const isEmpty = () => S.board.steps.every((s) => !s.items.length);

  /** A board from anywhere (a file, a draft, a replay) in this page's shape. */
  function tidyBoard(b) {
    const out = emptyBoard(null);
    if (!b || typeof b !== 'object') return out;
    out.id = typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(b.id) ? b.id : null;
    out.name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    out.mapId = typeof b.mapId === 'string' ? b.mapId.toLowerCase() : null;
    out.side = b.side === 'defence' ? 'defence' : 'attack';
    out.callouts = b.callouts !== false;
    out.trails = b.trails !== false;
    const steps = Array.isArray(b.steps) ? b.steps.slice(0, MAX_STEPS) : [];
    out.steps = steps.map((s) => ({ items: D.sanitizeItems((s && s.items) || []), note: typeof (s && s.note) === 'string' ? s.note.slice(0, 80) : '' }));
    if (!out.steps.length) out.steps = [{ items: [], note: '' }];
    return out;
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ board: S.board, step: S.step, dirty: S.dirty }));
    } catch {
      /* the draft is a nicety */
    }
  }
  function loadDraft() {
    try {
      const j = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!j || !j.board) return;
      S.board = tidyBoard(j.board);
      S.step = Math.min(S.board.steps.length - 1, Math.max(0, j.step | 0));
      S.dirty = !!j.dirty;
    } catch {
      /* start empty */
    }
  }

  /** After any edit: remember it for undo, keep the draft, refresh the small things. */
  function commit(opts) {
    hist.push({ board: S.board, step: S.step });
    if (!(opts && opts.clean)) S.dirty = true;
    saveDraft();
    paintTop();
    paintSteps();
    paintHint();
  }
  function restore(state) {
    if (!state) return;
    stopPlay();
    S.board = tidyBoard(state.board);
    S.step = Math.min(S.board.steps.length - 1, Math.max(0, state.step | 0));
    S.dirty = true;
    saveDraft();
    paintAll();
  }

  // ---------------------------------------------------------------------------
  // the map
  // ---------------------------------------------------------------------------
  const spawnOf = (map, side) => {
    if (!map) return null;
    const re = side === 'defence' ? /^defender/i : /^attacker/i;
    return map.callouts.find((c) => /spawn/i.test(c.name) && (re.test(c.area || '') || re.test(c.name))) || null;
  };
  /** Quarter turns that put your side's spawn at the bottom of the view (as the game's minimap does). */
  function turnsFor(map, side) {
    const a = spawnOf(map, 'attack');
    const d = spawnOf(map, 'defence') || { u: 0.5, v: 0.5 };
    let k = 0;
    if (a) {
      const du = a.u - d.u;
      const dv = a.v - d.v;
      if (Math.abs(dv) >= Math.abs(du)) k = dv >= 0 ? 0 : 2;
      else k = du > 0 ? 1 : 3;
    }
    return side === 'defence' ? (k + 2) % 4 : k;
  }
  const curTurns = () => turnsFor(curMap(), S.board.side);

  function paintMap() {
    const map = curMap();
    const k = curTurns();
    const el = D.el;
    const kids = [el('rect', { x: 0, y: 0, width: 1000, height: 1000, fill: STAGE_BG })];
    let lines = '';
    for (let i = 100; i < 1000; i += 100) lines += `M${i} 0V1000M0 ${i}H1000`;
    const grid = el('path', { 'data-noexport': map && map.image ? '' : null, d: lines, stroke: '#ffffff', 'stroke-opacity': 0.05, 'stroke-width': 2, fill: 'none' });
    kids.push(grid);
    if (map && map.image) {
      const img = el('image', { href: map.image, x: 0, y: 0, width: 1000, height: 1000, transform: `rotate(${k * 90} 500 500)`, preserveAspectRatio: 'xMidYMid meet' });
      img.addEventListener('load', () => grid.remove(), { once: true }); // the lines are for a blank board
      img.addEventListener('error', () => img.remove(), { once: true });
      kids.push(img);
    }
    ui.names = el('g', { class: 'bd-callouts' });
    ui.trails = el('g', { class: 'bd-trails' });
    kids.push(ui.names, ui.trails);
    ui.bg.replaceChildren(...kids);
    layer.set({ rot: k * 90 });
    fitMap();
    paintTrails();
    // The floor comes from the picture a moment later: the map then fills the view and moves go round walls.
    if (map && !D.floorNow(map)) {
      D.floor(map).then((floor) => {
        if (!floor || !ui || curMap() !== map) return;
        fitMap();
        paintTrails();
      });
    }
  }

  /** The view: the part the map (and anything drawn beside it) fills. */
  function fitMap() {
    const pts = [];
    for (const step of S.board.steps) {
      for (const it of step.items) {
        if (Array.isArray(it.pts)) for (let i = 0; i + 1 < it.pts.length; i += 2) pts.push([it.pts[i], it.pts[i + 1]]);
        for (const q of [it.a, it.b]) if (Array.isArray(q)) pts.push(q);
        if (typeof it.u === 'number') pts.push([it.u, it.v]);
      }
    }
    cam.setBase(D.frame(D.floorNow(curMap()), curTurns(), pts.map(([u, v]) => [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))])));
    paintNames();
  }
  /** Place names, kept clear of each other and the same size at any zoom. */
  function paintNames() {
    if (!ui || !ui.names) return;
    const px = ui.svg.getBoundingClientRect().width;
    if (!S.board.callouts || !curMap()) ui.names.replaceChildren();
    else if (px > 0) D.callouts(ui.names, curMap(), { turns: curTurns(), view: cam.view(), px });
  }

  /** The way between two places over the floor (map points), or null: then it's a straight line. */
  function way(a, b) {
    const floor = D.floorNow(curMap());
    const path = floor && window.ScoutPaths ? window.ScoutPaths.findPath(floor, a, b) : null;
    // a very long way round means the person meant to go over or through something
    return path && path.pts.length > 2 && path.len < 3 * Math.hypot(a.u - b.u, a.v - b.v) + 0.06 ? path : null;
  }

  /** Faint dashed lines from where each agent stood in the step before. */
  function paintTrails() {
    if (!ui || !ui.trails) return;
    const out = [];
    if (S.board.trails && S.step > 0) {
      const k = curTurns();
      const before = new Map(S.board.steps[S.step - 1].items.filter((i) => i.type === 'agent').map((i) => [i.id, i]));
      for (const it of curItems()) {
        const was = it.type === 'agent' ? before.get(it.id) : null;
        if (!was || Math.hypot(was.u - it.u, was.v - it.v) < 0.02) continue;
        const [x0, y0] = D.toView(k, was.u, was.v).map((n) => +(n * 1000).toFixed(1));
        const [x1, y1] = D.toView(k, it.u, it.v).map((n) => +(n * 1000).toFixed(1));
        const c = D.TEAM[it.team] || D.TEAM.ally;
        const path = way(was, it);
        const pts = path ? path.pts.map((p) => D.toView(k, p.u, p.v).map((n) => (n * 1000).toFixed(1)).join(' ')) : [`${x0} ${y0}`, `${x1} ${y1}`];
        out.push(D.el('path', { d: 'M' + pts.join('L'), fill: 'none', stroke: c, 'stroke-width': 4, 'stroke-opacity': 0.6, 'stroke-dasharray': '2 11', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
        out.push(D.el('circle', { cx: x0, cy: y0, r: 9, fill: 'none', stroke: c, 'stroke-width': 3, 'stroke-opacity': 0.6 }));
      }
    }
    ui.trails.replaceChildren(...out);
  }

  function setMap(id) {
    if (S.board.mapId === id) return;
    S.board.mapId = id;
    paintMap();
    commit();
  }
  function setSide(side) {
    if (S.board.side === side) return;
    S.board.side = side;
    paintMap();
    commit();
  }

  // ---------------------------------------------------------------------------
  // steps and playback
  // ---------------------------------------------------------------------------
  function showStep(i, animate) {
    if (timeline) closeTimeline(false);
    const prev = layer.items();
    S.step = Math.min(S.board.steps.length - 1, Math.max(0, i));
    layer.setItems(curItems());
    paintTrails();
    paintSteps();
    paintSelected();
    saveDraft();
    if (!animate) return Promise.resolve();
    // Everyone goes round the walls, and a longer move takes a little longer to watch.
    let longest = 0;
    const ways = new Map();
    const before = new Map(prev.map((i) => [i.id, i]));
    for (const it of curItems()) {
      const was = it.type === 'agent' ? before.get(it.id) : null;
      if (!was || Math.hypot(was.u - it.u, was.v - it.v) < 0.02) continue;
      const path = way(was, it);
      if (path) ways.set(it.id, path.pts);
      longest = Math.max(longest, path ? path.len : Math.hypot(was.u - it.u, was.v - it.v));
    }
    return layer.animateFrom(prev, Math.round(Math.min(2200, 500 + longest * 2600)), (it) => ways.get(it.id) || null);
  }
  function addStep() {
    if (S.board.steps.length >= MAX_STEPS) return;
    // The next step starts with everyone where they are now (same markers, so ▶ glides them); drawings start fresh.
    const carry = clone(curItems().filter((i) => i.type === 'agent' || i.type === 'ability'));
    S.board.steps.splice(S.step + 1, 0, { items: carry, note: '' });
    showStep(S.step + 1, false);
    commit();
  }
  function removeStep() {
    if (S.board.steps.length <= 1) return;
    S.board.steps.splice(S.step, 1);
    showStep(Math.min(S.step, S.board.steps.length - 1), false);
    commit();
  }

  let playToken = 0;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function play() {
    if (S.playing) return stopPlay();
    if (S.board.steps.length < 2) return;
    const token = ++playToken;
    S.playing = true;
    layer.select(null);
    layer.set({ editable: false });
    ui.bar.sync();
    if (S.step >= S.board.steps.length - 1) await showStep(0, false);
    paintSteps();
    while (S.playing && token === playToken && S.step < S.board.steps.length - 1) {
      await pause(S.board.steps[S.step].note ? 1500 : 900);
      if (!S.playing || token !== playToken) break;
      await showStep(S.step + 1, true);
    }
    if (token === playToken) stopPlay();
  }
  function stopPlay() {
    if (!S.playing) return;
    playToken += 1;
    S.playing = false;
    if (layer) {
      layer.set({ editable: true });
      ui.bar.sync();
    }
    paintSteps();
  }

  // ---------------------------------------------------------------------------
  // agents and abilities
  // ---------------------------------------------------------------------------
  const clamp = (n) => Math.min(0.96, Math.max(0.04, n));
  function defaultSpot(teamName) {
    const mine = teamName === 'enemy' ? (S.board.side === 'attack' ? 'defence' : 'attack') : S.board.side;
    const sp = spawnOf(curMap(), mine);
    const n = curItems().filter((i) => i.type === 'agent' && i.team === teamName).length;
    const k = curTurns();
    // spread along the view's horizontal axis, whatever the turn
    const base = sp ? D.toView(k, sp.u, sp.v) : [0.5, teamName === 'enemy' ? 0.2 : 0.8];
    const [u, v] = D.fromView(k, clamp(base[0] + ((n % 5) - 2) * 0.06), clamp(base[1] - Math.floor(n / 5) * 0.06));
    return { u, v };
  }
  function place(payload, at) {
    if (S.playing) return;
    let item;
    if (payload.type === 'agent') {
      const spot = at || defaultSpot(S.team);
      item = { type: 'agent', agentId: payload.agentId, team: S.team, u: clamp(spot.u), v: clamp(spot.v) };
    } else {
      const owner = layer.selected();
      const spot = at || (owner ? { u: owner.u + 0.05, v: owner.v + 0.05 } : { u: 0.5, v: 0.5 });
      item = { type: 'ability', agentId: payload.agentId, slot: payload.slot, team: payload.team, u: clamp(spot.u), v: clamp(spot.v) };
    }
    const id = layer.add(item, { select: payload.type === 'agent' });
    if (!id) flash(tr('bd.aStepHoldsAt', { MAX_ITEMS: D.MAX_ITEMS }, 'A step holds at most {MAX_ITEMS} things.'));
  }

  /** Drag a tile from the side panel onto the map (pointer events; a plain click drops it at a sensible spot). */
  function dragSource(el, payload, ghostKid) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || S.playing) return;
      e.preventDefault();
      const sx = e.clientX;
      const sy = e.clientY;
      let ghost = null;
      const move = (ev) => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
          ghost = h('div', { class: 'bd-ghost' + (payload.type === 'ability' ? ' bd-ghost-sm' : '') }, ghostKid());
          document.body.append(ghost);
        }
        ghost.style.left = ev.clientX + 'px';
        ghost.style.top = ev.clientY + 'px';
        const r = ui.stage.getBoundingClientRect();
        ui.stage.classList.toggle('bd-drop', ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom);
      };
      const up = (ev) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        ui.stage.classList.remove('bd-drop');
        if (!ghost) {
          // A click picks it up: it follows the cursor until the next click places it (Esc cancels).
          if (ev.type === 'pointerup') carry(payload, ghostKid, ev);
          return;
        }
        ghost.remove();
        if (ev.type !== 'pointerup') return;
        const r = ui.stage.getBoundingClientRect();
        if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return;
        const p = layer.point(ev.clientX, ev.clientY);
        if (p) place(payload, p);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        place(payload, null);
      }
    });
  }

  // ----- B1: click once to pick up, click again to place, Esc cancels -----
  let carrying = null;
  function dropCarry() {
    if (!carrying) return;
    const c = carrying;
    carrying = null;
    window.removeEventListener('pointermove', c.move, true);
    window.removeEventListener('pointerdown', c.down, true);
    window.removeEventListener('keydown', c.key, true);
    c.ghost.remove();
    if (ui) ui.stage.classList.remove('bd-drop', 'bd-carrying');
  }
  function carry(payload, ghostKid, ev) {
    dropCarry();
    if (S.playing) return;
    const ghost = h('div', { class: 'bd-ghost bd-ghost-carry' + (payload.type === 'ability' ? ' bd-ghost-sm' : '') }, ghostKid());
    ghost.style.left = ev.clientX + 'px';
    ghost.style.top = ev.clientY + 'px';
    document.body.append(ghost);
    const inStage = (x, y) => {
      const r = ui.stage.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const c = {
      ghost,
      move: (e) => {
        ghost.style.left = e.clientX + 'px';
        ghost.style.top = e.clientY + 'px';
        ui.stage.classList.toggle('bd-drop', inStage(e.clientX, e.clientY));
      },
      down: (e) => {
        e.preventDefault();
        e.stopPropagation();
        const x = e.clientX;
        const y = e.clientY;
        dropCarry();
        if (e.button === 0 && inStage(x, y)) {
          const p = layer.point(x, y);
          if (p) place(payload, p);
        }
      },
      key: (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          dropCarry();
        }
      },
    };
    carrying = c;
    ui.stage.classList.add('bd-carrying');
    window.addEventListener('pointermove', c.move, true);
    window.addEventListener('pointerdown', c.down, true);
    window.addEventListener('keydown', c.key, true);
    flash(tr('bd.clickOnTheMap', null, 'Click on the map to place it. Esc cancels.'));
  }

  /** An agent's face (or initials when there is no picture). */
  function face(a, cls) {
    const box = h('span', { class: 'bd-face ' + (cls || '') }, h('span', { class: 'bd-face-txt', text: D.initials(a ? a.name : '?') }));
    if (a && a.color) box.style.setProperty('--bd-c', a.color);
    if (a && a.icon) {
      const img = h('img', { src: a.icon, alt: '', draggable: 'false', decoding: 'async', loading: 'lazy' });
      img.addEventListener('error', () => img.remove(), { once: true });
      box.append(img);
    }
    return box;
  }
  function abilityFace(ab) {
    const box = h('span', { class: 'bd-abil-ic' }, h('span', { text: ab.key }));
    if (ab.icon) {
      const img = h('img', { src: ab.icon, alt: '', draggable: 'false', decoding: 'async' });
      img.addEventListener('error', () => img.remove(), { once: true });
      img.addEventListener('load', () => box.classList.add('has-img'), { once: true });
      box.append(img);
    }
    return box;
  }

  function paintStrip() {
    const q = S.q.trim().toLowerCase();
    const list = S.agents.filter((a) => (S.role === 'All' || a.role === S.role) && (!q || a.name.toLowerCase().includes(q)));
    const tiles = list.map((a) => {
      const b = h('button', { type: 'button', class: 'bd-agent', title: tr('bd.dragOntoTheMap', { name: a.name, v: a.role ? ', ' + roleName(a.role) : '' }, '{name}{v}: drag onto the map, or click'), 'aria-label': tr('bd.add', { name: a.name }, 'Add {name}') }, face(a), h('span', { class: 'bd-agent-name', text: a.name }));
      dragSource(b, { type: 'agent', agentId: a.id }, () => face(a));
      return b;
    });
    if (!S.agents.length) ui.grid.replaceChildren(h('p', { class: 'note bd-none', text: S.loaded ? tr('bd.agentsCouldNotBe', null, 'Agents could not be loaded. You can still draw on the map.') : tr('bd.loadingAgents', null, 'Loading agents…') }));
    else if (!tiles.length) ui.grid.replaceChildren(h('p', { class: 'note bd-none', text: tr('bd.noAgentMatches', null, 'No agent matches.') }));
    else ui.grid.replaceChildren(...tiles);
    for (const b of ui.roles.children) b.setAttribute('aria-pressed', String(b.dataset.role === S.role));
    for (const b of ui.teamSeg.children) b.setAttribute('aria-pressed', String(b.dataset.team === S.team));
  }

  /** The card for what is selected on the map: an agent's team and abilities, or just Remove. */
  function paintSelected() {
    const it = layer ? layer.selected() : null;
    if (!it || S.playing) {
      ui.sel.hidden = true;
      ui.sel.replaceChildren();
      paintHint();
      return;
    }
    const a = it.agentId ? lookup(it.agentId) : null;
    const remove = h('button', { type: 'button', class: 'btn btn-quiet bd-small', onclick: () => layer.remove(it.id) }, tr('ac.remove2', null, 'Remove'));
    const kids = [];
    if (it.type === 'agent') {
      const seg = h('div', { class: 'seg bd-seg', role: 'group', 'aria-label': tr('bd.team', null, 'Team') });
      for (const [t, label] of [['ally', tr('page.yourTeam', null, 'Your team')], ['enemy', tr('bd.enemy', null, 'Enemy')]]) {
        seg.append(h('button', { type: 'button', class: 'seg-btn bd-team-' + t, 'aria-pressed': String(it.team === t), onclick: () => layer.update(it.id, { team: t }) }, label));
      }
      kids.push(h('div', { class: 'bd-sel-head' }, face(a, 'bd-face-sm'), h('strong', { text: a ? a.name : tr('bd.agent', null, 'Agent') }), remove), seg);
      const abs = a && a.abilities ? a.abilities : [];
      if (abs.length) {
        const row = h('div', { class: 'bd-abils' });
        for (const ab of abs) {
          const b = h('button', { type: 'button', class: 'bd-abil', title: tr('bd.dragOntoTheMap2', { name: ab.name, key: ab.key }, '{name} ({key}): drag onto the map, or click'), 'aria-label': tr('bd.add', { name: ab.name }, 'Add {name}') }, abilityFace(ab), h('span', { class: 'bd-abil-name', text: ab.name }));
          dragSource(b, { type: 'ability', agentId: it.agentId, slot: ab.key, team: it.team }, () => abilityFace(ab));
          row.append(b);
        }
        kids.push(row);
      }
    } else {
      const names = { pen: tr('bd.line', null, 'Line'), arrow: tr('bd.arrow', null, 'Arrow'), area: tr('bd.area', null, 'Area'), text: tr('bd.text', null, 'Text'), ability: tr('bd.ability', null, 'Ability') };
      let label = names[it.type] || tr('app.item', null, 'Item');
      if (it.type === 'ability' && a) label = ((a.abilities || []).find((x) => x.key === it.slot) || {}).name || label;
      kids.push(h('div', { class: 'bd-sel-head' }, h('strong', { text: label }), remove));
    }
    ui.sel.replaceChildren(...kids);
    ui.sel.hidden = false;
  }

  // ---------------------------------------------------------------------------
  // top row, steps row, popovers
  // ---------------------------------------------------------------------------
  function paintTop() {
    if (!ui) return;
    const map = curMap();
    ui.mapLabel.textContent = map ? map.name : S.maps.length ? tr('bd.chooseAMap', null, 'Choose a map') : tr('bd.blankMap', null, 'Blank map');
    ui.mapBtn.disabled = !S.maps.length;
    for (const b of ui.sideSeg.children) b.setAttribute('aria-pressed', String(b.dataset.side === S.board.side));
    if (document.activeElement !== ui.name) ui.name.value = S.board.name;
    ui.undo.disabled = !hist.canUndo() || S.playing;
    ui.redo.disabled = !hist.canRedo() || S.playing;
    ui.callouts.setAttribute('aria-pressed', String(S.board.callouts));
    ui.callouts.disabled = !map || !map.callouts.length;
    ui.status.textContent = S.note || (S.dirty ? (isEmpty() && !S.board.id ? '' : tr('bd.notSaved', null, 'Not saved')) : S.board.id ? tr('ac.saved', null, 'Saved') : '');
    ui.save.disabled = !S.dirty || (isEmpty() && !S.board.id);
  }
  let noteTimer = 0;
  /** A short line next to the name ("Saved", "Copied"), gone after a moment. */
  function flash(text) {
    S.note = text;
    paintTop();
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      S.note = '';
      paintTop();
    }, 3500);
  }

  function paintSteps() {
    if (!ui) return;
    const n = S.board.steps.length;
    const chips = S.board.steps.map((s, i) =>
      h('button', { type: 'button', class: 'bd-step', 'aria-pressed': String(i === S.step), title: s.note ? tr('bd.step', { v: i + 1, note: s.note }, 'Step {v}: {note}') : tr('bd.step2', { v: i + 1 }, 'Step {v}'), onclick: () => (S.playing ? null : showStep(i, true)) }, String(i + 1))
    );
    if (n < MAX_STEPS) chips.push(h('button', { type: 'button', class: 'bd-step bd-step-add', title: tr('bd.addAStepAgents', null, 'Add a step (agents stay where they are)'), 'aria-label': tr('bd.addAStep', null, 'Add a step'), disabled: S.playing, onclick: addStep }, icon('plus')));
    ui.stepList.replaceChildren(...chips);
    ui.play.disabled = n < 2;
    ui.play.replaceChildren(icon(S.playing ? 'stop' : 'play'), S.playing ? tr('bd.stop', null, 'Stop') : tr('navg.play', null, 'Play'));
    ui.play.title = n < 2 ? tr('bd.addAStepTo', null, 'Add a step to play your plan in order') : tr('bd.playTheStepsIn', null, 'Play the steps in order (Space)');
    if (document.activeElement !== ui.stepNote) ui.stepNote.value = S.board.steps[S.step].note;
    ui.stepNote.placeholder = tr('bd.noteForStepOptional', { v: S.step + 1 }, 'Note for step {v} (optional)');
    ui.stepNote.disabled = S.playing;
    ui.stepDel.hidden = n < 2;
    ui.stepDel.disabled = S.playing;
    ui.trailsBtn.hidden = n < 2;
    ui.trailsBtn.setAttribute('aria-pressed', String(S.board.trails));
    const note = S.board.steps[S.step].note;
    ui.caption.hidden = !note;
    ui.caption.textContent = note ? `${S.step + 1}, ${note}` : '';
  }
  function paintHint() {
    if (ui) ui.hint.hidden = !isEmpty() || S.playing || !ui.sel.hidden;
  }

  function closePop() {
    if (!S.pop) return;
    S.pop.el.remove();
    S.pop = null;
    document.removeEventListener('pointerdown', onDocDown, true);
  }
  function onDocDown(e) {
    if (S.pop && !S.pop.el.contains(e.target) && !S.pop.anchor.contains(e.target)) closePop();
  }
  /** One small panel under a button; opening another (or clicking elsewhere, or Esc) closes it. */
  function openPop(name, anchor, content, cls) {
    const same = S.pop && S.pop.name === name;
    closePop();
    if (same) return null;
    const el = h('div', { class: 'bd-pop ' + (cls || ''), role: 'dialog', 'aria-label': name }, content);
    anchor.parentElement.append(el);
    S.pop = { name, el, anchor };
    document.addEventListener('pointerdown', onDocDown, true);
    return el;
  }

  function openMaps() {
    const list = h('div', { class: 'bd-maps' });
    for (const m of S.maps) {
      const b = h('button', { type: 'button', class: 'bd-mapopt', 'aria-pressed': String(m.id === S.board.mapId), onclick: () => (closePop(), setMap(m.id)) }, h('span', { text: m.name }), m.sites ? h('span', { class: 'muted', text: m.sites.replace(/\//g, ' ') }) : null);
      list.append(b);
    }
    openPop(tr('bd.maps', null, 'Maps'), ui.mapBtn, list);
  }
  function openClear() {
    const one = S.board.steps.length < 2;
    const wipe = (all) => {
      closePop();
      if (all) {
        S.board.steps = [{ items: [], note: '' }];
        S.step = 0;
      } else S.board.steps[S.step].items = [];
      layer.setItems(curItems());
      paintTrails();
      paintSelected();
      commit();
    };
    openPop(
      tr('bd.clear', null, 'Clear'),
      ui.clear,
      [
        h('p', { class: 'bd-pop-q', text: one ? tr('bd.clearEverythingOnThe', null, 'Clear everything on the map?') : tr('bd.clearWhat', null, 'Clear what?') }),
        h('div', { class: 'bd-pop-row' }, one ? null : h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => wipe(false) }, tr('bd.step2', { v: S.step + 1 }, 'Step {v}')), h('button', { type: 'button', class: 'btn bd-danger', onclick: () => wipe(true) }, one ? tr('bd.clear', null, 'Clear') : tr('bd.allSteps', null, 'All steps')), h('button', { type: 'button', class: 'btn btn-quiet', onclick: closePop }, tr('ac.cancel', null, 'Cancel'))),
        h('p', { class: 'note', text: tr('bd.undoBringsItBack', null, 'Undo brings it back.') }),
      ],
      'bd-pop-right'
    );
  }

  const fileName = () => `${(S.board.name || (curMap() ? curMap().name + ' plan' : tr('nav.board', null, 'Strategy board'))).replace(/[^\w .-]+/g, ' ').trim() || 'board'}${S.board.steps.length > 1 ? ' step ' + (S.step + 1) : ''}.png`;
  async function picture() {
    layer.select(null);
    cam.reset(); // the whole map, whatever was zoomed in on
    const r = await D.toPng(ui.svg, { size: 1600, background: STAGE_BG });
    return r;
  }
  async function exportPng(copy) {
    closePop();
    try {
      const { blob, missing } = await picture();
      const without = missing ? tr('bd.withoutPicturesThatCould', null, ' (without pictures that could not be read)') : '';
      if (copy) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        flash(tr('bd.pictureCopied', null, 'Picture copied') + without);
      } else {
        D.download(blob, fileName());
        if (missing) flash(tr('ac.saved', null, 'Saved') + without);
      }
    } catch {
      flash(copy ? tr('bd.couldNotCopyUse', null, 'Could not copy. Use Save as PNG.') : tr('bd.thePictureCouldNot', null, 'The picture could not be made.'));
    }
  }
  function openShare() {
    openPop(
      tr('bd.picture', null, 'Picture'),
      ui.share,
      h(
        'div',
        { class: 'bd-menu' },
        h('button', { type: 'button', class: 'bd-menu-item', onclick: () => exportPng(false) }, icon('share'), tr('bd.saveAsPng', null, 'Save as PNG')),
        h('button', { type: 'button', class: 'bd-menu-item', onclick: () => exportPng(true) }, icon('copy'), tr('bd.copyPicture', null, 'Copy picture')),
        h('button', { type: 'button', class: 'bd-menu-item', onclick: exportFile }, icon('share'), tr('bd.saveAsScoutboardFile', null, 'Save as .scoutboard file')),
        h('button', { type: 'button', class: 'bd-menu-item', onclick: importFile }, icon('folder'), tr('bd.openAScoutboardFile', null, 'Open a .scoutboard file'))
      ),
      'bd-pop-right'
    );
  }

  // ----- B6: .scoutboard files (the board as JSON: map, side, steps; nothing personal) -----
  function exportFile() {
    closePop();
    const b = tidyBoard(S.board);
    const doc = { format: 'scoutboard', v: 1, name: b.name || defaultName(), mapId: b.mapId, mapName: curMap() ? curMap().name : null, side: b.side, callouts: b.callouts, trails: b.trails, steps: b.steps };
    D.download(new Blob([JSON.stringify(doc)], { type: 'application/json' }), `${(doc.name || 'board').replace(/[^A-Za-z0-9 _–-]+/g, '').trim() || 'board'}.scoutboard`);
  }
  function importFile() {
    closePop();
    const input = h('input', { type: 'file', accept: '.scoutboard,application/json', hidden: true });
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      let doc = null;
      try {
        if (f.size > 2 * 1024 * 1024) throw new Error('big');
        doc = JSON.parse(await f.text());
      } catch {
        doc = null;
      }
      if (!doc || doc.format !== 'scoutboard' || !Array.isArray(doc.steps)) return flash(tr('bd.thatFileIsNot', null, 'That file is not an Entry board (.scoutboard).'));
      stopPlay();
      closeTimeline();
      const b = tidyBoard(Object.assign({}, doc, { id: null }));
      if (!mapOf(b.mapId)) {
        const byName = S.maps.find((m) => doc.mapName && m.name.toLowerCase() === String(doc.mapName).toLowerCase());
        b.mapId = byName ? byName.id : S.maps.length ? S.maps[0].id : null;
      }
      S.board = b;
      S.step = 0;
      paintAll();
      commit({ clean: true });
      S.dirty = true;
      saveDraft();
      paintTop();
      flash(tr('bd.boardOpenedPressSave', null, 'Board opened. Press Save to keep it.'));
    });
    document.body.append(input);
    input.click();
  }

  // ----- B5: a round imported from a replay, played inside the board -----
  let timeline = null; // { duration, stepMs, t, tracks, playing, raf, last }
  function cleanTimeline(tl) {
    if (!tl || typeof tl !== 'object' || !Array.isArray(tl.tracks)) return null;
    const duration = Number(tl.duration);
    const stepMs = Number(tl.stepMs);
    if (!(duration > 0 && duration < 400000 && stepMs >= 50)) return null;
    const n = Math.floor(duration / stepMs) + 1;
    const tracks = tl.tracks
      .slice(0, 12)
      .filter((t) => t && typeof t.agentId === 'string' && Array.isArray(t.pts) && t.pts.length === n * 3 && t.pts.every((x) => typeof x === 'number' && Number.isFinite(x)))
      .map((t) => ({ agentId: t.agentId.toLowerCase(), team: t.team === 'enemy' ? 'enemy' : 'ally', pts: t.pts }));
    if (!tracks.length) return null;
    return { duration, stepMs, n, t: Math.min(duration, Math.max(0, Number(tl.t) || 0)), tracks, playing: false, raf: 0, last: 0 };
  }
  function timelineItems(t) {
    const tl = timeline;
    const f = Math.min(tl.n - 1, t / tl.stepMs);
    const i = Math.floor(f);
    const k = f - i;
    const out = curItems().filter((it) => it.type !== 'agent');
    tl.tracks.forEach((tr, j) => {
      const a = i * 3;
      const b = Math.min(tl.n - 1, i + 1) * 3;
      if (tr.pts[a] < 0) return;
      const ub = tr.pts[b] < 0 ? tr.pts[a] : tr.pts[b];
      const vb = tr.pts[b] < 0 ? tr.pts[a + 1] : tr.pts[b + 1];
      const item = { id: 'tl' + j, type: 'agent', agentId: tr.agentId, team: tr.team, u: tr.pts[a] + (ub - tr.pts[a]) * k, v: tr.pts[a + 1] + (vb - tr.pts[a + 1]) * k };
      if (!tr.pts[a + 2]) item.dead = true;
      out.push(item);
    });
    return out;
  }
  const mmss = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  function paintTimeline() {
    if (!ui) return;
    if (!timeline) {
      if (ui.tl) ui.tl.hidden = true;
      return;
    }
    const tl = timeline;
    if (!ui.tl) {
      const btn = h('button', { type: 'button', class: 'btn btn-quiet bd-tl-play' });
      const range = h('input', { type: 'range', class: 'bd-tl-range', min: '0', max: String(tl.duration), step: '50', 'aria-label': tr('bd.roundTime', null, 'Round time') });
      const time = h('span', { class: 'bd-tl-time muted' });
      const use = h('button', { type: 'button', class: 'btn btn-quiet', title: tr('bd.putTheAgentsWhere', null, 'Put the agents where they are at this moment into the step, then close the round'), onclick: () => closeTimeline(true) }, tr('bd.useThisMoment', null, 'Use this moment'));
      const close = h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => closeTimeline(false) }, tr('bd.closeRound', null, 'Close round'));
      btn.addEventListener('click', () => (timeline && timeline.playing ? pauseTimeline() : playTimeline()));
      range.addEventListener('input', () => {
        if (!timeline) return;
        pauseTimeline();
        timeline.t = Number(range.value);
        showTimeline();
      });
      ui.tl = h('div', { class: 'bd-tl' }, h('span', { class: 'seg-label', text: tr('bd.round', null, 'Round') }), btn, range, time, use, close);
      ui.tlBtn = btn;
      ui.tlRange = range;
      ui.tlTime = time;
      ui.root.insertBefore(ui.tl, ui.root.lastChild);
    }
    ui.tl.hidden = false;
    ui.tlBtn.textContent = tl.playing ? tr('bd.pause', null, 'Pause') : tl.t >= tl.duration ? tr('bd.replay', null, 'Replay') : tr('navg.play', null, 'Play');
    ui.tlRange.max = String(tl.duration);
    ui.tlRange.value = String(Math.round(tl.t));
    ui.tlTime.textContent = `${mmss(tl.t)} / ${mmss(tl.duration)}`;
  }
  function showTimeline() {
    if (!timeline || !layer) return;
    layer.set({ editable: false }); // the round is shown, not edited ("Use this moment" copies it into the step)
    layer.setItems(timelineItems(timeline.t));
    paintTimeline();
  }
  function playTimeline() {
    const tl = timeline;
    if (!tl || tl.playing) return;
    if (tl.t >= tl.duration) tl.t = 0;
    tl.playing = true;
    tl.last = performance.now();
    layer.set({ editable: false });
    const frame = (now) => {
      if (!timeline || !timeline.playing) return;
      tl.t = Math.min(tl.duration, tl.t + (now - tl.last));
      tl.last = now;
      showTimeline();
      if (tl.t >= tl.duration || !ui || !ui.root.isConnected) return pauseTimeline();
      tl.raf = requestAnimationFrame(frame);
    };
    tl.raf = requestAnimationFrame(frame);
    paintTimeline();
  }
  function pauseTimeline() {
    if (!timeline) return;
    timeline.playing = false;
    cancelAnimationFrame(timeline.raf);
    paintTimeline();
  }
  function closeTimeline(use) {
    if (!timeline) return;
    pauseTimeline();
    const items = use ? timelineItems(timeline.t).map((it) => Object.assign({}, it, { id: undefined })) : null;
    timeline = null;
    if (layer) {
      layer.set({ editable: true });
      if (items) {
        S.board.steps[S.step].items = D.sanitizeItems(items);
        commit();
      }
      layer.setItems(curItems());
    }
    paintTimeline();
  }

  // ----- saved boards -----
  const defaultName = () => (curMap() ? `${curMap().name} ${S.board.side === 'defence' ? 'defence' : 'attack'}` : tr('bd.untitledBoard', null, 'Untitled board'));
  async function save() {
    if (!api.boardSave) return flash(tr('bd.savingIsNotAvailable', null, 'Saving is not available.'));
    const map = curMap();
    if (!S.board.name) S.board.name = defaultName();
    const r = await api.boardSave(Object.assign({}, S.board, { id: S.board.id || undefined, mapName: map ? map.name : null })).catch(() => null);
    if (!r || !r.ok) return flash(kn(r && r.message) || tr('bd.theBoardCouldNot', null, 'The board could not be saved.'));
    S.board.id = r.id;
    S.dirty = false;
    S.saved = null;
    saveDraft();
    flash(tr('ac.saved', null, 'Saved'));
  }
  function newBoard() {
    closePop();
    stopPlay();
    closeTimeline(false);
    S.board = emptyBoard(S.board.mapId);
    S.step = 0;
    paintAll();
    commit({ clean: true });
    S.dirty = false;
    paintTop();
  }
  async function openSaved(id) {
    const r = await api.boardGet(id).catch(() => null);
    if (!r || !r.ok || !r.board) return flash(kn(r && r.message) || tr('bd.thatBoardCouldNot', null, 'That board could not be opened.'));
    closePop();
    stopPlay();
    closeTimeline(false);
    S.board = tidyBoard(r.board);
    if (!mapOf(S.board.mapId) && S.maps.length) S.board.mapId = S.maps[0].id;
    S.step = 0;
    paintAll();
    commit({ clean: true });
    S.dirty = false;
    saveDraft();
    paintTop();
  }
  const fmtDate = (ms) => {
    try {
      return new Date(ms).toLocaleDateString(loc(), { month: 'short', day: 'numeric' });
    } catch {
      return '';
    }
  };
  async function openBoards() {
    const body = h('div', { class: 'bd-saved' }, h('p', { class: 'note', text: tr('lg.loading', null, 'Loading…') }));
    const el = openPop(tr('bd.savedBoards', null, 'Saved boards'), ui.boards, [h('div', { class: 'bd-saved-head' }, h('strong', { text: tr('bd.savedBoards', null, 'Saved boards') }), h('button', { type: 'button', class: 'btn btn-quiet bd-small', onclick: newBoard }, icon('plus'), tr('bd.newBoard', null, 'New board'))), body], 'bd-pop-right bd-pop-wide');
    if (!el) return;
    const fill = async () => {
      const r = api.boardsList ? await api.boardsList().catch(() => null) : null;
      if (!S.pop || S.pop.el !== el) return;
      if (!r || !r.ok) return body.replaceChildren(h('p', { class: 'note', text: kn(r && r.message) || tr('bd.savedBoardsCouldNot', null, 'Saved boards could not be read.') }));
      if (!r.items.length) return body.replaceChildren(h('p', { class: 'note', text: tr('bd.nothingSavedYetPress', null, 'Nothing saved yet. Press Save to keep the board you are working on.') }));
      body.replaceChildren(...r.items.map(row));
    };
    const act = async (p) => {
      const r = await p.catch(() => null);
      if (!r || !r.ok) flash(kn(r && r.message) || tr('bd.thatDidNotWork', null, 'That did not work.'));
      await fill();
      return r;
    };
    const row = (b) => {
      const meta = [b.mapName, sideName(b.side), b.steps > 1 ? tr('bd.steps', { steps: b.steps }, '{steps} steps') : null, fmtDate(b.updatedAt)].filter(Boolean).join(', ');
      const main = h('button', { type: 'button', class: 'bd-saved-open', title: tr('bd.openThisBoard', null, 'Open this board'), onclick: () => openSaved(b.id) }, h('span', { class: 'bd-saved-name', text: b.name }), h('span', { class: 'muted', text: meta }));
      const line = h('div', { class: 'bd-saved-row' + (b.id === S.board.id ? ' on' : '') }, main);
      const rename = () => {
        const input = h('input', { type: 'text', class: 'bd-input', maxlength: '80', value: b.name, 'aria-label': tr('bd.boardName', null, 'Board name') });
        let done = false;
        const finish = async (ok) => {
          if (done) return;
          done = true;
          const name = input.value.trim();
          if (ok && name && name !== b.name) {
            const r = await act(api.boardRename(b.id, name));
            if (r && r.ok && b.id === S.board.id) {
              S.board.name = name;
              paintTop();
              saveDraft();
            }
          } else fill();
        };
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') finish(true);
          else if (e.key === 'Escape') finish(false);
        });
        input.addEventListener('blur', () => finish(true));
        main.replaceWith(input);
        input.focus();
        input.select();
      };
      const del = iconBtn('trash', tr('bd.delete', null, 'Delete'), () => {
        if (del.dataset.sure) {
          if (b.id === S.board.id) {
            S.board.id = null;
            S.dirty = true;
            paintTop();
            saveDraft();
          }
          return act(api.boardRemove(b.id));
        }
        del.dataset.sure = '1';
        del.classList.add('bd-sure');
        del.replaceChildren(tr('bd.delete2', null, 'Delete?'));
        del.title = tr('bd.clickAgainToDelete', null, 'Click again to delete');
      });
      line.append(iconBtn('pencil', tr('bd.rename', null, 'Rename'), rename), iconBtn('copy', tr('bd.duplicate', null, 'Duplicate'), () => act(api.boardDuplicate(b.id))), del);
      return line;
    };
    fill();
  }

  // ---------------------------------------------------------------------------
  // building the page
  // ---------------------------------------------------------------------------
  function build() {
    const sideSeg = h('div', { class: 'seg', role: 'group', 'aria-label': tr('bd.side', null, 'Side') });
    for (const s of ['attack', 'defence']) sideSeg.append(h('button', { type: 'button', class: 'seg-btn', 'data-side': s, title: s === 'attack' ? tr('bd.seeFromAttack', null, 'See the map from the attackers’ side') : tr('bd.seeFromDefence', null, 'See the map from the defenders’ side'), onclick: () => setSide(s) }, sideName(s)));
    const mapLabel = h('span', { text: tr('bd.map', null, 'Map') });
    const mapBtn = h('button', { type: 'button', class: 'btn btn-quiet bd-mapbtn', 'aria-haspopup': 'dialog', onclick: openMaps }, mapLabel, icon('chevron'));
    const name = h('input', { type: 'text', class: 'bd-name', maxlength: '80', placeholder: tr('bd.untitledBoard', null, 'Untitled board'), 'aria-label': tr('bd.boardName', null, 'Board name'), spellcheck: 'false' });
    name.addEventListener('input', () => {
      S.board.name = name.value.replace(/\s+/g, ' ').slice(0, 80);
      S.dirty = true;
      saveDraft();
      paintTop();
    });
    name.addEventListener('change', () => {
      S.board.name = S.board.name.trim();
      commit();
    });
    const status = h('span', { class: 'bd-status muted', role: 'status' });
    const undo = iconBtn('undo', tr('bd.undoCtrlZ', null, 'Undo (Ctrl+Z)'), () => restore(hist.undo()));
    const redo = iconBtn('redo', tr('bd.redoCtrlY', null, 'Redo (Ctrl+Y)'), () => restore(hist.redo()));
    const callouts = iconBtn('labels', tr('bd.calloutNames', null, 'Callout names'), () => {
      S.board.callouts = !S.board.callouts;
      paintMap();
      commit();
    });
    const clear = iconBtn('trash', tr('bd.clear2', null, 'Clear…'), openClear);
    const boards = h('button', { type: 'button', class: 'btn btn-quiet', 'aria-haspopup': 'dialog', onclick: openBoards }, icon('folder'), tr('bd.boards', null, 'Boards'));
    const share = h('button', { type: 'button', class: 'btn btn-quiet', 'aria-haspopup': 'dialog', title: tr('bd.saveOrCopyA', null, 'Save or copy a picture of the map'), onclick: openShare }, icon('share'), tr('bd.export', null, 'Export'));
    const saveBtn = h('button', { type: 'button', class: 'btn', onclick: save }, tr('ac.save', null, 'Save'));
    const anchor = (...kids) => h('span', { class: 'bd-anchor' }, kids);
    const top = h('div', { class: 'bd-top' }, anchor(mapBtn), sideSeg, name, status, h('span', { class: 'bd-tools-r' }, undo, redo, callouts, anchor(clear)), anchor(boards), anchor(share), saveBtn);

    // the map
    const svg = D.svgRoot('sd-svg bd-svg');
    const bg = D.el('g', { class: 'bd-bg' });
    svg.append(bg);
    const hint = h('p', { class: 'note bd-hint' }, tr('bd.dragAgentsOntoThe', null, 'Drag agents onto the map, or pick a tool and draw.'));
    const caption = h('div', { class: 'bd-caption', hidden: true });
    const stage = h('div', { class: 'bd-stage' }, svg, caption);
    layer = D.layer(svg, {
      items: curItems(),
      tool: 'move',
      lookup,
      markerScale: () => (cam ? cam.markerScale() : 1),
      // map units per metre, from the map's own transform (1 m = 100 game units)
      scale: () => {
        const t = curMap() && curMap().transform;
        return t && Number.isFinite(t.xMultiplier) && t.xMultiplier ? Math.abs(t.xMultiplier) * 100 : 0.007;
      },
      onChange(items) {
        S.board.steps[S.step].items = items;
        paintTrails();
        commit();
      },
      onSelect(item, info) {
        if (item && item.type === 'agent' && info && info.again && !info.moved) {
          layer.update(item.id, { team: item.team === 'enemy' ? 'ally' : 'enemy' }); // a click on the selected agent swaps its ring
        }
        paintSelected();
      },
    });
    cam = D.camera(svg, {
      onChange() {
        if (!ui) return;
        ui.zoom.sync();
        layer.render();
        paintNames();
      },
      canPan: () => layer.get().tool === 'move' || !layer.get().editable,
    });
    const zoom = D.zoomButtons(cam);
    stage.append(zoom);
    const bar = D.toolbar(layer, { tools: D.TOOLS });
    const keys = Object.fromEntries(Object.entries(SHORTCUTS).map(([k, t]) => [t, k.toUpperCase()]));
    for (const b of bar.querySelectorAll('[data-tool]')) b.title = `${b.title} (${keys[b.dataset.tool]})`;

    // agents
    const search = h('input', { type: 'search', class: 'bd-input', placeholder: tr('bd.findAnAgent', null, 'Find an agent'), 'aria-label': tr('bd.findAnAgent', null, 'Find an agent'), spellcheck: 'false' });
    search.addEventListener('input', () => {
      S.q = search.value;
      paintStrip();
    });
    const roles = h('div', { class: 'bd-roles', role: 'group', 'aria-label': tr('bd.role', null, 'Role') });
    for (const r of ROLES) roles.append(h('button', { type: 'button', class: 'chip', 'data-role': r, onclick: () => ((S.role = r), paintStrip()) }, roleName(r)));
    const teamSeg = h('div', { class: 'seg bd-seg', role: 'group', 'aria-label': tr('bd.addAgentsAs', null, 'Add agents as') });
    for (const [t, label] of [['ally', tr('page.yourTeam', null, 'Your team')], ['enemy', tr('bd.enemy', null, 'Enemy')]]) teamSeg.append(h('button', { type: 'button', class: 'seg-btn bd-team-' + t, 'data-team': t, title: t === 'ally' ? tr('bd.newAgentsGetA', null, 'New agents get a blue ring') : tr('bd.newAgentsGetA2', null, 'New agents get a red ring'), onclick: () => ((S.team = t), paintStrip()) }, label));
    const grid = h('div', { class: 'bd-grid' });
    const sel = h('div', { class: 'bd-sel', hidden: true });
    const side = h('aside', { class: 'bd-side', 'aria-label': tr('bd.agents', null, 'Agents') }, hint, sel, h('div', { class: 'bd-addas' }, h('span', { class: 'bd-label', text: tr('bd.addAgentsAs', null, 'Add agents as') }), teamSeg), search, roles, grid);

    // steps
    const stepList = h('div', { class: 'bd-steplist', role: 'group', 'aria-label': tr('bd.steps2', null, 'Steps') });
    const playBtn = h('button', { type: 'button', class: 'btn btn-quiet bd-play', onclick: play });
    const stepNote = h('input', { type: 'text', class: 'bd-input bd-stepnote', maxlength: '80', 'aria-label': tr('bd.noteForThisStep', null, 'Note for this step'), spellcheck: 'false' });
    stepNote.addEventListener('input', () => {
      S.board.steps[S.step].note = stepNote.value.slice(0, 80);
      S.dirty = true;
      saveDraft();
      paintSteps();
      paintTop();
    });
    stepNote.addEventListener('change', () => commit());
    const trailsBtn = h('button', { type: 'button', class: 'chip bd-trailsbtn', title: tr('bd.showWhereEachAgent', null, 'Show where each agent came from in the step before'), onclick: () => ((S.board.trails = !S.board.trails), paintTrails(), commit()) }, tr('bd.trails', null, 'Trails'));
    const stepDel = iconBtn('close', tr('bd.deleteThisStep', null, 'Delete this step'), removeStep);
    const steps = h('div', { class: 'bd-steps' }, h('span', { class: 'seg-label', text: tr('bd.steps2', null, 'Steps') }), stepList, playBtn, stepNote, trailsBtn, stepDel);

    const root = h('div', { class: 'bd' }, top, h('div', { class: 'bd-body' }, h('div', { class: 'bd-toolcol' }, bar), h('div', { class: 'bd-mapcell' }, stage), side), steps);
    ui = { root, top, mapBtn, mapLabel, sideSeg, name, status, undo, redo, callouts, clear, boards, share, save: saveBtn, svg, bg, stage, hint, caption, zoom, names: null, bar, grid, roles, teamSeg, sel, stepList, play: playBtn, stepNote, trailsBtn, stepDel, trails: null };
    document.addEventListener('keydown', onKey);
    ro = new ResizeObserver(() => requestAnimationFrame(paintNames));
    ro.observe(stage);
    return root;
  }

  function onKey(e) {
    if (!ui || !ui.root.isConnected) return;
    if (e.key === 'Escape' && S.pop) return closePop();
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.querySelector('.sheet')) return; // Settings is open over the page
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      restore(e.shiftKey ? hist.redo() : hist.undo());
    } else if (mod && key === 'y') {
      e.preventDefault();
      restore(hist.redo());
    } else if (mod && key === 's') {
      e.preventDefault();
      if (!ui.save.disabled) save();
    } else if (mod || e.altKey) {
      return;
    } else if (S.playing) {
      if (key === ' ' || key === 'escape') (e.preventDefault(), stopPlay());
    } else if (SHORTCUTS[key]) {
      layer.set({ tool: SHORTCUTS[key] });
      ui.bar.sync();
    } else if (key === 'delete' || key === 'backspace') {
      const it = layer.selected();
      if (it) (e.preventDefault(), layer.remove(it.id));
    } else if (key === ' ' && t === document.body) {
      e.preventDefault();
      play();
    } else if (key === 'escape') {
      layer.select(null);
    } else if (/^[1-9]$/.test(key) && +key <= S.board.steps.length) {
      showStep(+key - 1, true);
    }
  }

  function paintAll() {
    if (!ui) return;
    layer.setItems(curItems());
    paintMap();
    paintTop();
    paintStrip();
    paintSelected();
    paintSteps();
    paintHint();
  }

  /** Maps and agents, read once (main keeps them on disk; without them the board is a blank grid). */
  function loadCatalog() {
    if (S.loading) return S.loading;
    const get = (kind) => (api.catalog ? api.catalog(kind).catch(() => null) : Promise.resolve(null));
    S.loading = Promise.all([get('maps'), get('agents')]).then(([m, a]) => {
      S.maps = m && m.ok && Array.isArray(m.items) ? m.items.filter((x) => x.kind === 'standard') : [];
      S.agents = a && a.ok && Array.isArray(a.items) ? a.items : [];
      S.byAgent = new Map(S.agents.map((x) => [x.id, x]));
      const first = !S.loaded;
      const had = !!pending;
      S.loaded = true;
      if (!mapOf(S.board.mapId)) S.board.mapId = S.maps.length ? S.maps[0].id : null;
      if (first) hist.reset({ board: S.board, step: S.step });
      if (had) applyPending();
      if (ui) {
        layer.render();
        paintAll();
      }
      if (!S.maps.length || !S.agents.length) S.loading = null; // try again next time the tab opens
    });
    return S.loading;
  }

  // ---------------------------------------------------------------------------
  // public
  // ---------------------------------------------------------------------------
  let started = false;
  function view() {
    if (!D) return h('div', { class: 'empty' }, h('h2', { text: tr('app.theStrategyBoardIs', null, 'The strategy board is not available') }), h('p', { text: tr('bd.theDrawingToolsDid', null, 'The drawing tools did not load. Restart Entry to try again.') }));
    if (!started) {
      started = true;
      if (!pending) loadDraft();
      hist.reset({ board: S.board, step: S.step });
    }
    if (!ui) build();
    paintAll();
    if (!S.loaded || !S.loading) loadCatalog();
    return ui.root;
  }

  let pending = null;
  function resolveMap(ref) {
    const s = String(ref || '').toLowerCase();
    return S.maps.find((m) => m.id === s || (m.url || '').toLowerCase() === s || m.name.toLowerCase() === s) || null;
  }
  function applyPending() {
    const p = pending;
    pending = null;
    const board = emptyBoard(null);
    const map = resolveMap(p.mapId);
    board.mapId = map ? map.id : S.maps.length ? S.maps[0].id : null;
    board.side = /^def/i.test(String(p.side || '')) ? 'defence' : 'attack';
    const agents = (Array.isArray(p.agents) ? p.agents : []).map((a) => ({ type: 'agent', agentId: a && a.agentId, team: a && a.team, u: a && a.u, v: a && a.v, dead: !!(a && a.dead) }));
    board.steps[0].items = D.sanitizeItems([...(Array.isArray(p.drawing) ? p.drawing : []), ...agents]);
    S.board = board;
    S.step = 0;
    stopPlay();
    hist.push({ board: S.board, step: S.step }); // Undo brings the previous board back
    S.dirty = true;
    saveDraft();
    timeline = cleanTimeline(p.timeline);
    if (ui) paintAll();
    if (timeline) showTimeline();
  }
  /** Start a new board from a replay frame (see the header) and open the tab. */
  function openFrom(frame) {
    if (!D || !frame || typeof frame !== 'object') return false;
    if (!started) {
      started = true;
      loadDraft();
      hist.reset({ board: S.board, step: S.step });
    }
    pending = clone(frame);
    if (S.loaded) applyPending();
    else loadCatalog();
    if (window.ScoutUI && typeof window.ScoutUI.go === 'function') window.ScoutUI.go('board');
    return true;
  }

  // A new language: the page is built again (the board itself is kept; app.js draws it a tick later).
  window.addEventListener('scout:lang', () => {
    if (!ui) return;
    if (S.pop) closePop();
    if (layer && typeof layer.destroy === 'function') layer.destroy();
    if (cam) cam.destroy();
    if (ro) ro.disconnect();
    cam = null;
    ro = null;
    layer = null;
    ui = null;
  });
  window.ScoutBoard = { view, openFrom };
})();

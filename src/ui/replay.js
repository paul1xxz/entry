(function () {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  // =====================================================================================
  // Replays: a 2D replay of a match, built from match data (window.ScoutReplay).
  //
  //   ScoutReplay.view()     the page (app.js asks for it; the page keeps its own state)
  //   ScoutReplay.open(id)   open a saved replay and go to the page
  //
  // The timeline code is src/riot/replay.js (window.ScoutReplayCore), the same file the
  // main process uses; it is loaded here the first time the page opens. Drawing on top of
  // a paused frame uses the shared layer in draw.js (window.ScoutDraw).
  //
  // Nothing runs while paused: the requestAnimationFrame loop exists only while playing.
  // Players are opaque refs (p0..p11); a name is shown only where the scoreboard showed it.
  // =====================================================================================

  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;
  const D = () => window.ScoutDraw;
  const R = () => window.ScoutReplayCore;
  const h = (...a) => UI().h(...a);
  const NS = 'http://www.w3.org/2000/svg';
  const SIZE = 1000;
  const SPEEDS = [0.5, 1, 2, 4, 8];
  const FADE_MS = 450;
  const DOT_R = 21;
  const MAP_BG = '#16141a';
  const ALLY = '#3fa9ff';
  const ENEMY = '#ff4d5e';
  const PREFS_KEY = 'scoutboard.replay';

  const call = async (name, ...args) => {
    if (typeof api[name] !== 'function') return { ok: false, code: 'UNAVAILABLE', message: tr('rp.replaysAreNotAvailable', null, 'Replays are not available in this version.') };
    try {
      const r = await api[name](...args);
      return r && typeof r === 'object' ? r : { ok: false, code: 'ERROR', message: tr('fr.somethingWentWrong', null, 'Something went wrong.') };
    } catch {
      return { ok: false, code: 'ERROR', message: tr('fr.somethingWentWrong', null, 'Something went wrong.') };
    }
  };
  const msg = (r, fallback) => kn(r && typeof r.message === 'string' && r.message.trim()) || fallback;
  const clock = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const el = (tag, attrs, ...kids) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, String(v));
    for (const k of kids) if (k) e.append(k);
    return e;
  };
  const uid = () => 'n' + Date.now().toString(36).slice(-6) + Math.floor(Math.random() * 46656).toString(36).padStart(3, '0');

  // ---------- preferences (this PC, all replays) ----------
  const prefs = { showNotes: true, pauseAtNotes: false, speed: 1 };
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    if (p && typeof p === 'object') {
      if (typeof p.showNotes === 'boolean') prefs.showNotes = p.showNotes;
      if (typeof p.pauseAtNotes === 'boolean') prefs.pauseAtNotes = p.pauseAtNotes;
      if (SPEEDS.includes(p.speed)) prefs.speed = p.speed;
    }
  } catch {
    /* defaults */
  }
  const savePrefs = () => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* not kept, that's all */
    }
  };

  // ---------- state ----------
  const S = {
    screen: 'home', // 'home' | 'player'
    saved: null, // list of saved replays
    savedError: null,
    recent: null, // your recent matches (match picker)
    recentError: null,
    recentPage: 0,
    recentMore: false,
    loadingHome: false,
    busy: new Map(), // row key -> 'saving' | 'opening' | 'confirm' | 'rename'
    notice: null,
    opening: null, // text while a replay loads
    openError: null,
    cur: null, // the open replay: { id, matchId, name, source, replay, edits, cards }
    round: 0,
    t: 0,
    playing: false,
    scrubbing: false,
    popup: null, // { key, remain, fading } a note moment showing while playing
    editing: null, // { id|null, ref|null, text }
    saveState: '', // '' | 'saving' | 'saved' | error text
  };
  let P = null; // the player's DOM
  let root = null;
  let raf = 0;
  let lastNow = 0;
  let crossFrom = 0;
  let saveTimer = 0;
  let catalog = null; // { maps, agents } once loaded
  let catalogLoad = null;
  let coreLoad = null;

  function loadCore() {
    if (R()) return Promise.resolve(true);
    if (!coreLoad) {
      coreLoad = new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = '../riot/replay.js';
        s.addEventListener('load', () => resolve(!!R()), { once: true });
        s.addEventListener('error', () => resolve(false), { once: true });
        document.body.append(s);
      });
    }
    return coreLoad;
  }
  function loadCatalog() {
    if (catalog) return Promise.resolve(catalog);
    if (!catalogLoad) {
      catalogLoad = Promise.all([call('catalog', 'maps'), call('catalog', 'agents')]).then(([m, a]) => {
        catalog = { maps: m.ok && Array.isArray(m.items) ? m.items : [], agents: a.ok && Array.isArray(a.items) ? a.items : [] };
        if (!catalog.maps.length && !catalog.agents.length) catalogLoad = null; // try again next time
        return catalog;
      });
    }
    return catalogLoad;
  }
  const agentInfo = (agentId) => (catalog && agentId ? catalog.agents.find((a) => a.id === agentId) : null) || null;
  function mapFor(source) {
    if (!catalog) return null;
    const url = String(source.mapId || '').toLowerCase();
    return catalog.maps.find((m) => m.url && m.url.toLowerCase() === url) || catalog.maps.find((m) => m.name === source.map) || null;
  }

  // =====================================================================================
  // Home: saved replays and the match picker
  // =====================================================================================

  async function refreshHome(more) {
    if (S.loadingHome) return;
    S.loadingHome = true;
    drawHome();
    const page = more ? S.recentPage + 1 : 0;
    const [saved, recent] = await Promise.all([more ? null : call('replaysList'), call('matches', page)]);
    if (saved) {
      S.saved = (saved.ok ? saved.items || [] : S.saved || []).filter((e) => !isDM(e));
      S.savedError = saved.ok ? null : msg(saved, tr('rp.savedReplaysCouldNot', null, 'Saved replays could not be read.'));
    }
    if (recent.ok) {
      const items = (Array.isArray(recent.items) ? recent.items : []).filter((m) => !isDM(m));
      S.recent = more ? (S.recent || []).concat(items) : items;
      S.recentPage = page;
      S.recentMore = !!recent.hasMore;
      S.recentError = null;
    } else {
      if (!more) S.recent = [];
      S.recentError = msg(recent, tr('rp.yourMatchesCouldNot', null, 'Your matches could not be read.'));
    }
    S.loadingHome = false;
    drawHome();
  }

  // No deathmatch in Replays: those games have no rounds to replay.
  const isDM = (m) => !!m && (R() && typeof R().isDeathmatch === 'function' ? R().isDeathmatch(m.mode, m.queue) : /deathmatch/i.test(String(m.mode || '')));

  const resultWord = { get win() { return tr('app.win', null, 'Win'); }, get loss() { return tr('app.loss', null, 'Loss'); }, get draw() { return tr('mt.draw', null, 'Draw'); } };
  const scoreText = (s) => (s ? `\u2066${s.us}–${s.them}\u2069` : ''); // stays 13–9 in Arabic too
  const savedIdFor = (matchId) => {
    const e = (S.saved || []).find((x) => x.matchId === matchId);
    return e ? e.id : null;
  };

  function savedRow(e) {
    const { fmtDate } = UI();
    const state = S.busy.get('s:' + e.id);
    const res = e.result || 'none';
    if (state === 'rename') {
      const input = h('input', { type: 'text', class: 'rp-rename', maxlength: '80', value: e.name, 'aria-label': tr('rp.replayName', null, 'Replay name') });
      const done = async (keep) => {
        S.busy.delete('s:' + e.id);
        const name = input.value.trim();
        if (keep && name && name !== e.name) {
          const r = await call('replayRename', e.id, name);
          if (r.ok) e.name = r.name || name;
          else S.notice = msg(r, tr('rp.theReplayCouldNot', null, 'The replay could not be renamed.'));
        }
        drawHome();
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') done(true);
        else if (ev.key === 'Escape') done(false);
      });
      setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
      return h('div', { class: 'rp-row rp-row-edit' }, input, h('button', { class: 'btn btn-quiet', type: 'button', text: tr('ac.save', null, 'Save'), onclick: () => done(true) }), h('button', { class: 'btn btn-quiet', type: 'button', text: tr('ac.cancel', null, 'Cancel'), onclick: () => done(false) }));
    }
    const notes = e.notes ? (e.notes === 1 ? tr('rp.oneNote', null, '1 note') : tr('rp.notesN', { n: e.notes }, '{n} notes')) : tr('rp.noNotes', null, 'No notes');
    return h(
      'div',
      { class: 'rp-row rp-res-' + res },
      h(
        'button',
        { class: 'rp-row-main', type: 'button', title: tr('rp.openThisReplay', null, 'Open this replay'), onclick: () => openSaved(e.id) },
        h('span', { class: 'rp-row-name' }, h('strong', { text: e.name }), h('span', { class: 'muted', text: [e.map, kn(e.mode)].filter(Boolean).join(' · ') })),
        h('span', { class: 'rp-row-res' }, h('span', { class: 'rp-res', text: resultWord[e.result] || '' }), h('span', { class: 'rp-score', text: scoreText(e.score) })),
        h('span', { class: 'rp-row-notes' + (e.notes ? ' rp-has-notes' : ' muted'), text: notes }),
        h('span', { class: 'rp-row-when muted', text: e.at ? fmtDate(e.at) : '' })
      ),
      h('button', { class: 'linklike', type: 'button', text: tr('bd.rename', null, 'Rename'), onclick: () => (S.busy.set('s:' + e.id, 'rename'), drawHome()) }),
      state === 'confirm'
        ? h('span', { class: 'rp-confirm' }, h('button', { class: 'btn btn-quiet rp-danger', type: 'button', text: tr('rp.deleteReplayAndNotes', null, 'Delete replay and notes'), onclick: () => removeSaved(e.id) }), h('button', { class: 'linklike', type: 'button', text: tr('rp.keep', null, 'Keep'), onclick: () => (S.busy.delete('s:' + e.id), drawHome()) }))
        : h('button', { class: 'linklike', type: 'button', text: tr('bd.delete', null, 'Delete'), onclick: () => (S.busy.set('s:' + e.id, 'confirm'), drawHome()) })
    );
  }

  async function removeSaved(id) {
    S.busy.delete('s:' + id);
    const r = await call('replayRemove', id);
    if (r.ok || r.code === 'NOT_FOUND') S.saved = (S.saved || []).filter((x) => x.id !== id);
    else S.notice = msg(r, tr('rp.theReplayCouldNot2', null, 'The replay could not be deleted.'));
    drawHome();
  }

  function recentRow(m) {
    const { ago, agentChip } = UI();
    const savedId = savedIdFor(m.id);
    const state = S.busy.get('m:' + m.id);
    return h(
      'div',
      { class: 'rp-row rp-res-' + (m.result || 'none') },
      h(
        'button',
        { class: 'rp-row-main', type: 'button', title: savedId ? tr('rp.openTheSavedReplay', null, 'Open the saved replay') : tr('rp.watchThisMatchIn', null, 'Watch this match in 2D'), onclick: () => (savedId ? openSaved(savedId) : openMatch(m.id)) },
        h('span', { class: 'rp-row-agent' }, m.agent ? agentChip(m.agent, m.agent.name) : null),
        h('span', { class: 'rp-row-name' }, h('strong', { text: m.map || tr('page.unknownMap', null, 'Unknown map') }), h('span', { class: 'muted', text: kn(m.mode) || '' })),
        h('span', { class: 'rp-row-res' }, h('span', { class: 'rp-res', text: resultWord[m.result] || '' }), h('span', { class: 'rp-score', text: scoreText(m.score) })),
        h('span', { class: 'rp-row-when muted', text: m.at ? ago(m.at) : '' })
      ),
      savedId
        ? h('span', { class: 'rp-saved-tag', text: tr('ac.saved', null, 'Saved') })
        : h('button', { class: 'btn btn-quiet rp-save', type: 'button', disabled: state === 'saving', text: state === 'saving' ? tr('mt.saving', null, 'Saving…') : tr('mt.saveReplay', null, 'Save replay'), title: tr('rp.keepThisMatchIn', null, 'Keep this match in Replays, even after Riot’s match history drops it'), onclick: () => saveMatch(m.id) })
    );
  }

  async function saveMatch(matchId) {
    S.busy.set('m:' + matchId, 'saving');
    drawHome();
    const r = await call('replaySave', { matchId });
    S.busy.delete('m:' + matchId);
    if (r.ok || r.code === 'EXISTS') {
      const list = await call('replaysList');
      if (list.ok) S.saved = list.items || [];
    } else S.notice = msg(r, tr('rp.thisMatchCouldNot', null, 'This match could not be saved.'));
    drawHome();
  }

  function drawHome() {
    if (!root || S.screen !== 'home') return;
    const kids = [
      h('div', { class: 'section-head' }, h('h2', { text: tr('nav.replays', null, 'Replays') }), h('span', { class: 'muted rp-lead', text: '2D replays built from match data. Positions are exact at kills and estimated in between.' }), h('button', { class: 'btn btn-quiet', type: 'button', text: tr('rp.importFile', null, 'Import file'), title: tr('rp.openAScoutreplayFile', null, 'Open a .scoutreplay file a friend shared'), onclick: importReplayFile }), h('button', { class: 'btn btn-quiet', type: 'button', disabled: S.loadingHome, text: tr('ac.refresh', null, 'Refresh'), onclick: () => refreshHome(false) })),
    ];
    if (S.opening) kids.push(h('div', { class: 'rp-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: S.opening })));
    if (S.openError) kids.push(h('p', { class: 'rp-notice rp-notice-bad', role: 'alert', text: S.openError }));
    if (S.notice) kids.push(h('p', { class: 'rp-notice rp-notice-bad', role: 'alert', text: S.notice }));
    kids.push(h('div', { class: 'rp-sub' }, h('h3', { text: tr('rp.savedReplays', null, 'Saved replays') }), S.saved && S.saved.length ? h('span', { class: 'muted', text: String(S.saved.length) }) : null));
    if (S.saved === null) kids.push(h('div', { class: 'rp-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: tr('lg.loading', null, 'Loading…') })));
    else if (S.savedError) kids.push(h('p', { class: 'rp-notice rp-notice-bad', role: 'alert', text: S.savedError }));
    else if (!S.saved.length) kids.push(h('p', { class: 'rp-empty muted', text: tr('rp.nothingSavedYetSave', null, 'Nothing saved yet. Save a match below to keep it, with your notes, even after Riot’s match history drops it.') }));
    else kids.push(h('div', { class: 'rp-list' }, S.saved.map(savedRow)));
    kids.push(h('div', { class: 'rp-sub' }, h('h3', { text: tr('rp.yourRecentMatches', null, 'Your recent matches') })));
    if (S.recent === null) kids.push(h('div', { class: 'rp-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: tr('mt.loadingYourMatches', null, 'Loading your matches…') })));
    else {
      if (S.recentError) kids.push(h('p', { class: 'rp-empty muted', text: tr('rp.savedReplaysOpenWithout', { recentError: S.recentError }, '{recentError} Saved replays open without the game.') }));
      else if (!S.recent.length) kids.push(h('p', { class: 'rp-empty muted', text: tr('rp.noRecentMatches', null, 'No recent matches.') }));
      if (S.recent.length) kids.push(h('div', { class: 'rp-list' }, S.recent.map(recentRow)));
      if (S.recentMore) kids.push(h('button', { class: 'btn btn-quiet rp-more', type: 'button', disabled: S.loadingHome, text: S.loadingHome ? tr('lg.loading', null, 'Loading…') : tr('mt.loadMore', null, 'Load more'), onclick: () => refreshHome(true) }));
    }
    root.className = 'rp-root rp-home';
    root.replaceChildren(...kids.filter(Boolean));
  }

  // =====================================================================================
  // Opening a replay
  // =====================================================================================

  async function start(doc) {
    // doc: { id|null, matchId, name, source, edits }
    const [okCore] = await Promise.all([loadCore(), loadCatalog()]);
    if (!okCore) return tr('rp.theReplayPlayerDid', null, 'The replay player did not load. Restart Entry to try again.');
    const map = mapFor(doc.source);
    const replay = R().buildReplay(doc.source, map);
    if (!replay) return tr('rp.thisMatchHasNothing', null, 'This match has nothing to replay.');
    if (!replay.rounds.length) return tr('rp.thisMatchHasNo', null, 'This match has no rounds to replay (deathmatch games have no round data).');
    // An agent the match data gave no name for takes it from the public catalogue (never a player name).
    for (const p of replay.players) {
      const info = agentInfo(p.agentId);
      if (!p.agent && info) {
        p.agent = { name: info.name, icon: info.icon || null };
        if (!p.shownName) p.label = info.name;
      }
    }
    const edits = doc.edits && typeof doc.edits === 'object' ? doc.edits : {};
    S.cur = {
      id: doc.id || null,
      matchId: doc.matchId || replay.matchId,
      name: doc.name || [replay.map, scoreText(replay.score)].filter(Boolean).join(' '),
      replay,
      map,
      refs: replay.players.map((p) => p.ref),
      byRef: new Map(replay.players.map((p) => [p.ref, p])),
      edits: { notes: Array.isArray(edits.notes) ? edits.notes : [], marks: Array.isArray(edits.marks) ? edits.marks : [] },
      cards: [],
      source: doc.source,
    };
    S.cur.cards = R().storyboard(S.cur.edits.notes, S.cur.edits.marks);
    Object.assign(S, { screen: 'player', round: 0, t: 0, playing: false, scrubbing: false, popup: null, editing: null, saveState: '' });
    buildPlayer();
    return null;
  }

  async function openSaved(id) {
    if (S.opening) return;
    await leavePlayer();
    S.screen = 'home';
    S.opening = tr('rp.openingTheReplay', null, 'Opening the replay…');
    S.openError = null;
    drawHome();
    const r = await call('replayGet', id);
    let err = r.ok && r.replay ? null : msg(r, tr('rp.thatReplayCouldNot', null, 'That replay could not be opened.'));
    if (!err) err = await start({ id: r.id || id, matchId: r.replay.matchId, name: r.name, source: r.replay, edits: r.edits });
    S.opening = null;
    if (err) {
      S.openError = err;
      drawHome();
    }
  }

  async function openMatch(matchId) {
    if (S.opening) return;
    S.opening = tr('rp.buildingTheDReplay', null, 'Building the 2D replay…');
    S.openError = null;
    drawHome();
    const r = await call('replaySource', { matchId });
    let err = r.ok && r.replay ? null : msg(r, tr('rp.thatMatchCouldNot', null, 'That match could not be read.'));
    if (!err) err = await start({ id: null, matchId, name: '', source: r.replay, edits: null });
    S.opening = null;
    if (err) {
      S.openError = err;
      drawHome();
    }
  }

  async function leavePlayer() {
    stopLoop();
    S.playing = false;
    if (saveTimer) await flushSave();
    if (P && P.layer) P.layer.destroy();
    if (P && P.ro) P.ro.disconnect();
    P = null;
    S.cur = null;
    S.popup = null;
    S.editing = null;
  }

  async function backHome() {
    await leavePlayer();
    S.screen = 'home';
    S.saved = null;
    drawHome();
    refreshHome(false);
  }

  // =====================================================================================
  // Edits: notes, drawings, moved dots (a separate layer; saved with the replay)
  // =====================================================================================

  const curRound = () => S.cur.replay.rounds[S.round];
  const cardAt = (round, t) => S.cur.cards.find((c) => R().sameMoment(c, round, t)) || null;
  const cardHere = () => cardAt(S.round, S.t);
  const markAt = (round, t) => S.cur.edits.marks.find((m) => m.round === round && m.t === Math.round(t)) || null;
  /** The card on show: the one you are stopped at, else the one that popped up while playing. */
  function shownCard() {
    if (S.scrubbing) return null;
    if (S.popup) return S.cur.cards.find((c) => c.key === S.popup.key) || null;
    return S.playing ? null : cardHere();
  }

  function changed() {
    const c = S.cur;
    c.edits.marks = c.edits.marks.filter((m) => (m.drawing && m.drawing.length) || (m.moved && Object.keys(m.moved).length));
    c.cards = R().storyboard(c.edits.notes, c.edits.marks);
    renderStrip();
    renderMarkers();
    renderRounds();
    scheduleSave();
  }

  function scheduleSave() {
    S.saveState = 'saving';
    renderSaveState();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 600);
  }

  async function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    const c = S.cur;
    if (!c) return;
    const edits = JSON.parse(JSON.stringify(c.edits));
    if (!c.id) {
      // Notes are saved with the replay, so the first edit keeps the match.
      const r = await call('replaySave', { matchId: c.matchId });
      if (r.ok && r.id) c.id = r.id;
      else if (r.code === 'EXISTS') {
        const list = await call('replaysList');
        const e = list.ok ? (list.items || []).find((x) => x.matchId === c.matchId) : null;
        c.id = r.id || (e && e.id) || null;
      }
      if (!c.id) {
        S.saveState = msg(r, tr('rp.yourNotesCouldNot', null, 'Your notes could not be saved.'));
        return renderSaveState();
      }
      if (S.cur === c) renderHeader();
    }
    const r = await call('replaySaveEdits', c.id, edits);
    if (S.cur !== c) return;
    if (!saveTimer) S.saveState = r.ok ? 'saved' : msg(r, tr('rp.yourNotesCouldNot', null, 'Your notes could not be saved.'));
    renderSaveState();
  }

  function markHere(create) {
    let m = markAt(S.round, S.t);
    if (!m && create) {
      m = { round: S.round, t: Math.round(S.t), drawing: [], moved: {} };
      S.cur.edits.marks.push(m);
    }
    return m;
  }

  // =====================================================================================
  // The player
  // =====================================================================================

  function avatar(p, cls) {
    const info = agentInfo(p.agentId);
    const name = (p.agent && p.agent.name) || (info && info.name) || '?';
    const a = h('span', { class: 'rp-ava rp-' + p.side + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', text: D().initials(name) });
    if (info && info.color) a.style.setProperty('--c', info.color);
    const src = (p.agent && p.agent.icon) || (info && info.icon);
    if (src) {
      const img = h('img', { src, alt: '', decoding: 'async' });
      img.addEventListener('error', () => img.remove(), { once: true });
      a.append(img);
    }
    return a;
  }
  /** What a player is called: the name the scoreboard showed, else the agent. */
  const labelOf = (p) => p.label;
  const fullLabel = (p) => (p.shownName && p.agent ? `${p.label} · ${p.agent.name}` : p.label) + (p.isSelf ? tr('rp.you', null, ' (you)') : '');

  /** One dot as SVG (used on the live map and in storyboard pictures). */
  function dotNode(p, clipId) {
    const info = agentInfo(p.agentId);
    const name = (p.agent && p.agent.name) || (info && info.name) || '?';
    const ring = p.side === 'enemy' ? ENEMY : ALLY;
    const g = el('g', { class: 'rp-dot', 'data-ref': p.ref });
    const tick = el('path', { d: `M${DOT_R + 5} -7L${DOT_R + 17} 0L${DOT_R + 5} 7Z`, fill: ring, class: 'rp-tick' });
    const body = el('g', { class: 'rp-dot-body' });
    if (p.isSelf) body.append(el('circle', { r: DOT_R + 7, fill: 'none', stroke: '#ffffff', 'stroke-width': 3 }));
    body.append(el('circle', { r: DOT_R + 1, fill: (info && info.color) || '#2a2630', stroke: ring, 'stroke-width': 5, class: 'rp-ring' }));
    const t = el('text', { x: 0, y: 0, fill: '#ffffff', 'font-size': 17, 'font-weight': 700, 'font-family': 'Inter, Segoe UI, system-ui, sans-serif', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    t.textContent = D().initials(name);
    body.append(t);
    const src = (p.agent && p.agent.icon) || (info && info.icon);
    if (src && /^https:\/\/media\.valorant-api\.com\//.test(src)) {
      const img = el('image', { href: src, x: -DOT_R, y: -DOT_R, width: DOT_R * 2, height: DOT_R * 2, 'clip-path': `url(#${clipId})`, preserveAspectRatio: 'xMidYMid slice' });
      img.addEventListener('error', () => img.remove(), { once: true });
      body.append(img);
    }
    const cross = el('path', { d: 'M-11 -11L11 11M11 -11L-11 11', stroke: '#ffffff', 'stroke-width': 5, 'stroke-linecap': 'round', class: 'rp-cross', visibility: 'hidden' });
    const title = el('title');
    title.textContent = fullLabel(p);
    g.append(tick, body, cross, title);
    g._tick = tick;
    g._body = body;
    g._cross = cross;
    return g;
  }

  function placeDot(g, place, at) {
    if (!place) {
      g.setAttribute('visibility', 'hidden');
      return;
    }
    g.removeAttribute('visibility');
    g.setAttribute('transform', `translate(${(at.u * SIZE).toFixed(1)} ${(at.v * SIZE).toFixed(1)})`);
    g._body.setAttribute('opacity', place.alive ? 1 : 0.38);
    g._cross.setAttribute('visibility', place.alive ? 'hidden' : 'visible');
    if (place.alive && place.dir !== null && place.dir !== undefined) {
      g._tick.setAttribute('visibility', 'visible');
      g._tick.setAttribute('transform', `rotate(${((place.dir * 180) / Math.PI).toFixed(1)})`);
    } else g._tick.setAttribute('visibility', 'hidden');
  }

  /** The map under everything: dark square, the minimap picture, or a grid with callouts. */
  function mapBase(svg, map, opts = {}) {
    svg.append(el('rect', { x: 0, y: 0, width: SIZE, height: SIZE, fill: MAP_BG }));
    const grid = el('g', { class: 'rp-grid', stroke: '#2c2833', 'stroke-width': 2 });
    for (let i = 1; i < 10; i++) grid.append(el('line', { x1: i * 100, y1: 0, x2: i * 100, y2: SIZE }), el('line', { x1: 0, y1: i * 100, x2: SIZE, y2: i * 100 }));
    const names = el('g', { class: 'rp-callouts', fill: '#8d8696', 'font-size': 20, 'font-family': 'Inter, Segoe UI, system-ui, sans-serif', 'text-anchor': 'middle' });
    if (opts.callouts !== false) {
      for (const c of (map && map.callouts) || []) {
        const t = el('text', { x: (c.u * SIZE).toFixed(0), y: (c.v * SIZE).toFixed(0) });
        t.textContent = c.area && !/spawn/i.test(c.name) && !c.name.startsWith(c.area) ? `${c.area} ${c.name}` : c.name;
        names.append(t);
      }
    }
    svg.append(grid, names);
    if (map && map.image) {
      const img = el('image', { href: map.image, x: 0, y: 0, width: SIZE, height: SIZE, preserveAspectRatio: 'xMidYMid meet' });
      img.addEventListener('load', () => (grid.remove(), names.remove()), { once: true });
      img.addEventListener('error', () => img.remove(), { once: true });
      svg.append(img);
    }
  }

  function spikeNode(sp) {
    const x = (sp.u * SIZE).toFixed(1);
    const y = (sp.v * SIZE).toFixed(1);
    const color = sp.defused ? '#3ddc84' : sp.blown ? '#ff8a3d' : '#ffd23f';
    const g = el('g', { class: 'rp-spike', transform: `translate(${x} ${y})` });
    if (sp.blown) g.append(el('circle', { r: 70, fill: color, 'fill-opacity': 0.14, stroke: color, 'stroke-width': 3 }));
    g.append(el('rect', { x: -13, y: -13, width: 26, height: 26, transform: 'rotate(45)', fill: '#141217', stroke: color, 'stroke-width': 5 }));
    const t = el('text', { x: 0, y: 1, fill: color, 'font-size': 18, 'font-weight': 800, 'font-family': 'Inter, Segoe UI, system-ui, sans-serif', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    t.textContent = sp.site || '';
    const title = el('title');
    title.textContent = sp.defused ? tr('rp.spikeDefused', null, 'Spike defused') : sp.blown ? tr('rp.spikeDetonated', null, 'Spike detonated') : tr('rp.spikePlanted', null, 'Spike planted');
    g.append(t, title);
    return g;
  }

  /** Lines for moved dots: where the player really was → where you put them. */
  function movedNodes(round, card, ghosts) {
    const out = [];
    const moved = (card.mark && card.mark.moved) || {};
    for (const [ref, to] of Object.entries(moved)) {
      const from = R().placeAt(round, ref, card.t);
      const p = S.cur.byRef.get(ref);
      if (!from || !p) continue;
      const color = p.side === 'enemy' ? ENEMY : ALLY;
      const x0 = from.u * SIZE;
      const y0 = from.v * SIZE;
      const x1 = to.u * SIZE;
      const y1 = to.v * SIZE;
      out.push(el('line', { x1: x0.toFixed(1), y1: y0.toFixed(1), x2: x1.toFixed(1), y2: y1.toFixed(1), stroke: color, 'stroke-width': 4, 'stroke-dasharray': '10 9', 'stroke-linecap': 'round' }));
      out.push(el('circle', { cx: x0.toFixed(1), cy: y0.toFixed(1), r: DOT_R - 4, fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-dasharray': '6 6' }));
      if (ghosts) out.push(el('circle', { cx: x1.toFixed(1), cy: y1.toFixed(1), r: DOT_R + 1, fill: color, 'fill-opacity': 0.25, stroke: color, 'stroke-width': 4 }));
    }
    return out;
  }

  let clipSeq = 0;
  function newSvg(cls) {
    const svg = el('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: cls, xmlns: NS, preserveAspectRatio: 'xMidYMid meet' });
    const id = 'rpclip' + ++clipSeq;
    svg.append(el('defs', {}, el('clipPath', { id, clipPathUnits: 'objectBoundingBox', 'data-sd-clip': '' }, el('circle', { cx: 0.5, cy: 0.5, r: 0.5 }))));
    return { svg, clipId: id };
  }

  /** A finished picture of one moment (storyboard cards and exports): map, dots, spike, your marks. */
  function frameSvg(card, cls) {
    const c = S.cur;
    const round = c.replay.rounds[card.round];
    const { svg, clipId } = newSvg(cls || 'rp-thumb-svg');
    mapBase(svg, c.map, { callouts: false });
    if (!round) return svg;
    const f = R().frameAt(round, c.refs, card.t);
    const moved = (card.mark && card.mark.moved) || {};
    if (f.spike && f.spike.u !== null) svg.append(spikeNode(f.spike));
    for (const n of movedNodes(round, card, false)) svg.append(n);
    for (const p of c.replay.players) {
      const place = f.players[p.ref];
      if (!place) continue;
      const g = dotNode(p, clipId);
      placeDot(g, place, place.alive && moved[p.ref] ? moved[p.ref] : place);
      svg.append(g);
    }
    for (const it of (card.mark && card.mark.drawing) || []) {
      const n = D().drawItem(it, { flip: false, clipId, editable: false });
      if (n) svg.append(n);
    }
    return svg;
  }

  function buildPlayer() {
    const c = S.cur;
    const { svg, clipId } = newSvg('rp-svg sd-svg');
    mapBase(svg, c.map);
    const gMoved = el('g', { class: 'rp-moved' });
    const gFx = el('g', { class: 'rp-fx' });
    const gSpike = el('g');
    const gDots = el('g', { class: 'rp-dots' });
    svg.append(gSpike, gMoved, gFx, gDots);
    const dots = new Map();
    for (const p of c.replay.players) {
      const g = dotNode(p, clipId);
      g.addEventListener('pointerdown', (e) => dotDown(e, p));
      g.addEventListener('dblclick', () => resetMoved(p.ref));
      dots.set(p.ref, g);
      gDots.append(g);
    }
    const mapWrap = h('div', { class: 'rp-map' }, svg);
    const hud = h('div', { class: 'rp-hud' }, h('span', { class: 'rp-clock' }), h('span', { class: 'rp-exact' }));
    mapWrap.append(hud);
    const margin = h('div', { class: 'rp-margin', 'aria-label': tr('rp.notesForThisMoment', null, 'Notes for this moment') });
    const leaders = el('svg', { class: 'rp-leaders', 'aria-hidden': 'true' });
    const stage = h('div', { class: 'rp-stage' }, mapWrap, margin, leaders);
    // A click on the map while a popped-up note is frozen means "move on": it goes away first.
    stage.addEventListener('pointerdown', (e) => S.popup && !S.playing && !margin.contains(e.target) && dropPopup(), true);

    const layer = D().layer(svg, {
      items: [],
      tool: 'move',
      editable: false,
      onChange: (items) => {
        if (S.playing || S.popup) return;
        const m = markHere(true);
        m.drawing = items;
        changed();
        syncTools();
      },
    });
    const tools = D().toolbar(layer, { vertical: false, onChange: () => S.popup && !S.playing && dropPopup() });

    const scrub = h('div', { class: 'rp-scrub', role: 'slider', tabindex: '0', 'aria-label': tr('rp.timeInTheRound', null, 'Time in the round'), 'aria-valuemin': '0' }, h('div', { class: 'rp-track' }, h('div', { class: 'rp-fill' })), h('div', { class: 'rp-marks' }), h('div', { class: 'rp-knob' }));
    scrub.addEventListener('pointerdown', scrubDown);
    scrub.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 5000 : 1000;
      if (e.key === 'ArrowLeft') seek(S.t - step);
      else if (e.key === 'ArrowRight') seek(S.t + step);
      else if (e.key === 'Home') seek(0);
      else if (e.key === 'End') seek(curRound().duration);
      else return;
      e.preventDefault();
    });

    const btn = (cls, label, path, onclick) => {
      const b = h('button', { class: 'rp-btn ' + cls, type: 'button', title: label, 'aria-label': label, onclick });
      b.append(el('svg', { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true' }, el('path', { d: path, fill: 'currentColor' })));
      return b;
    };
    const playBtn = btn('rp-play', tr('navg.play', null, 'Play'), 'M7 4.5v15l12-7.5z', () => toggle());
    const speed = h('div', { class: 'seg rp-speed', role: 'group', 'aria-label': tr('rp.playbackSpeed', null, 'Playback speed') }, SPEEDS.map((s) => h('button', { class: 'seg-btn', type: 'button', 'data-speed': String(s), 'aria-pressed': String(s === prefs.speed), text: `${s}×`, onclick: () => setSpeed(s) })));
    const sw = (key, label, title) => {
      const input = h('input', { type: 'checkbox', class: 'switch', checked: prefs[key] });
      input.checked = prefs[key];
      input.addEventListener('change', () => {
        prefs[key] = input.checked;
        savePrefs();
        if (key === 'showNotes' && !prefs.showNotes && S.playing) dropPopup();
      });
      return h('label', { class: 'rp-opt', title }, input, h('span', { text: label }));
    };
    const controls = h(
      'div',
      { class: 'rp-controls' },
      h('div', { class: 'rp-ctl-row' }, btn('rp-prev', tr('rp.previousKill', null, 'Previous kill'), 'M6 5h2.5v14H6zM19 5v14L9.5 12z', () => stepKill(-1)), playBtn, btn('rp-next', tr('rp.nextKill', null, 'Next kill'), 'M15.5 5H18v14h-2.5zM5 5v14l9.5-7z', () => stepKill(1)), h('span', { class: 'rp-time' }), scrub, speed),
      h('div', { class: 'rp-ctl-row rp-ctl-sub' }, h('span', { class: 'rp-event muted' }), sw('showNotes', tr('rp.showNotesWhilePlaying', null, 'Show notes while playing'), tr('rp.yourNotesPopUp', null, 'Your notes pop up at their moment while you watch')), sw('pauseAtNotes', tr('rp.pauseAtMyNotes', null, 'Pause at my notes'), tr('rp.playbackStopsAtEach', null, 'Playback stops at each of your notes')))
    );

    const addNote = h('button', { class: 'btn btn-quiet rp-addnote', type: 'button', text: tr('rp.addNote', null, 'Add note'), title: tr('rp.aNoteForThis', null, 'A note for this moment that isn’t about one agent'), onclick: () => openNote(null) });
    const clearMark = h('button', { class: 'btn btn-quiet rp-clearmark', type: 'button', text: tr('rp.clearDrawings', null, 'Clear drawings'), title: tr('rp.removeTheDrawingsAnd', null, 'Remove the drawings and moved agents of this moment'), onclick: clearMoment });
    const editHint = h('span', { class: 'rp-edit-hint muted' });
    const editBar = h('div', { class: 'rp-editbar' }, tools, addNote, clearMark, editHint);

    P = {
      svg,
      dots,
      gMoved,
      gFx,
      gSpike,
      layer,
      tools,
      stage,
      mapWrap,
      margin,
      leaders,
      hud,
      scrub,
      playBtn,
      speed,
      controls,
      editBar,
      addNote,
      clearMark,
      editHint,
      header: h('div', { class: 'rp-head' }),
      rounds: h('div', { class: 'rp-rounds', role: 'group', 'aria-label': tr('rp.rounds', null, 'Rounds') }),
      roster: h('div', { class: 'rp-roster' }),
      strip: h('div', { class: 'rp-strip-wrap' }),
      shown: {},
      hadFx: false,
      deadKey: '',
    };
    let roQueued = false;
    P.ro = new ResizeObserver(() => {
      // once, after this layout pass (changing sizes inside the callback would loop)
      if (roQueued) return;
      roQueued = true;
      requestAnimationFrame(() => {
        roQueued = false;
        layoutNotes();
      });
    });
    P.ro.observe(stage);

    root.className = 'rp-root rp-player';
    root.replaceChildren(
      P.header,
      P.rounds,
      P.roster,
      P.stage,
      P.controls,
      P.editBar,
      h('p', { class: 'rp-foot muted', text: c.replay.exact ? tr('rp.positionsAreExactAt', null, 'Positions are exact at kills, the plant and the defuse, and estimated in between (straight lines).') : tr('rp.positionsAreExactAt2', null, 'Positions are exact at kills and estimated in between. This map’s picture isn’t available, so the layout is approximate.') }),
      P.strip
    );
    renderHeader();
    renderRoster();
    setRound(0, 0);
    renderStrip();
  }

  function renderHeader() {
    if (!P) return;
    const c = S.cur;
    const { fmtDate } = UI();
    const rp = c.replay;
    const sub = [rp.map, kn(rp.mode), rp.at ? fmtDate(rp.at) : null, rp.result ? `${resultWord[rp.result]} ${scoreText(rp.score)}` : scoreText(rp.score)].filter(Boolean).join(' · ');
    const board = window.ScoutBoard && typeof window.ScoutBoard.openFrom === 'function';
    P.saveEl = h('span', { class: 'rp-savestate muted', role: 'status' });
    P.header.replaceChildren(
      h('button', { class: 'btn btn-quiet rp-back', type: 'button', text: tr('rp.replays', null, '← Replays'), onclick: backHome }),
      h('div', { class: 'rp-title' }, h('h2', { text: c.name }), h('span', { class: 'muted', text: sub })),
      P.saveEl,
      c.id ? h('span', { class: 'rp-saved-tag', text: tr('ac.saved', null, 'Saved') }) : h('button', { class: 'btn btn-quiet rp-save', type: 'button', text: tr('mt.saveReplay', null, 'Save replay'), title: tr('rp.keepThisMatchIn', null, 'Keep this match in Replays, even after Riot’s match history drops it'), onclick: () => scheduleSave() }),
      h('button', { class: 'btn btn-quiet rp-export', type: 'button', text: tr('rp.exportFile', null, 'Export file'), title: tr('rp.saveThisReplayWith', null, 'Save this replay with your notes as a .scoutreplay file to share'), onclick: exportReplayFile }),
      h('button', { class: 'btn btn-quiet rp-toboard', type: 'button', disabled: !board, text: tr('rp.openInStrategyBoard', null, 'Open in Strategy board'), title: board ? tr('rp.copyThisFrameMap', null, 'Copy this frame (map, agents and positions) into a new board') : tr('rp.turnOnTheStrategy', null, 'Turn on the Strategy board tab in Settings to use this'), onclick: toBoard })
    );
    renderSaveState();
  }

  function renderSaveState() {
    if (!P || !P.saveEl) return;
    const s = S.saveState;
    P.saveEl.textContent = s === 'saving' ? tr('mt.saving', null, 'Saving…') : s === 'saved' ? tr('rp.notesSaved', null, 'Notes saved') : s;
    P.saveEl.classList.toggle('rp-bad', !!s && s !== 'saving' && s !== 'saved');
  }

  function renderRounds() {
    if (!P) return;
    const rp = S.cur.replay;
    const noted = new Set(S.cur.cards.map((c) => c.round));
    P.rounds.replaceChildren(
      h('span', { class: 'rp-rounds-label muted', text: tr('bd.round', null, 'Round') }),
      ...rp.rounds.map((r, i) => {
        const w = r.winner === 'ally' ? 'w' : r.winner === 'enemy' ? 'l' : 'n';
        const swap = i > 0 && rp.rounds[i - 1].youAttack !== r.youAttack;
        const title = tr('rp.round', { n: r.n, v: w === 'w' ? tr('app.won', null, 'Won') : w === 'l' ? tr('mt.lost', null, 'Lost') : tr('rp.noResult', null, 'No result'), v2: r.how ? ' · ' + kn(r.how) : '', v3: r.youAttack === null ? '' : r.youAttack ? tr('rp.youAttack', null, ' · you attack') : tr('rp.youDefend', null, ' · you defend'), v4: noted.has(i) ? tr('rp.hasNotes', null, ' · has notes') : '' }, 'Round {n} · {v}{v2}{v3}{v4}');
        return h(
          'button',
          { class: `rp-round rp-round-${w}${i === S.round ? ' on' : ''}${swap ? ' rp-round-swap' : ''}${noted.has(i) ? ' rp-round-noted' : ''}`, type: 'button', title, 'aria-label': title, 'aria-pressed': String(i === S.round), onclick: () => setRound(i, 0) },
          h('span', { class: 'rp-round-n', text: String(r.n) }),
          h('span', { class: 'rp-round-wl', text: w === 'w' ? tr('rp.winShort', null, 'W') : w === 'l' ? tr('rp.lossShort', null, 'L') : '–' })
        );
      })
    );
  }

  /** Whole-match utility casts ("C 4 · Q 9 · E 12 · X 2"): Riot's match data has no per-cast times. */
  function castsText(p) {
    const c = p && p.casts;
    if (!c) return '';
    return ['C', 'Q', 'E', 'X'].filter((k) => Number.isInteger(c[k])).map((k) => `${k} ${c[k]}`).join(' · ');
  }

  // ----- .scoutreplay files: the id-free replay data plus your notes and edits -----
  function exportReplayFile() {
    const c = S.cur;
    if (!c || !c.source) return;
    const doc = { format: 'scoutreplay', v: 1, name: c.name, source: Object.assign({}, c.source, { matchId: null }), edits: c.edits };
    const blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
    const name = (c.name || 'replay').replace(/[^A-Za-z0-9 _–-]+/g, '').trim().slice(0, 60) || 'replay';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name + '.scoutreplay';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function importReplayFile() {
    const input = h('input', { type: 'file', accept: '.scoutreplay,application/json', hidden: true });
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      S.notice = null;
      let doc = null;
      try {
        if (f.size > 4 * 1024 * 1024) throw new Error('big');
        doc = JSON.parse(await f.text());
      } catch {
        doc = null;
      }
      if (!doc || doc.format !== 'scoutreplay' || !doc.source) {
        S.notice = tr('rp.thatFileIsNot', null, 'That file is not an Entry replay (.scoutreplay).');
        return drawHome();
      }
      const r = await call('replayImport', { name: doc.name, source: doc.source, edits: doc.edits });
      if (!r.ok) {
        S.notice = kn(r.message) || tr('rp.theReplayCouldNot3', null, 'The replay could not be imported.');
        return drawHome();
      }
      await refreshHome(false);
      openSaved(r.id);
    });
    document.body.append(input);
    input.click();
  }

  function renderRoster() {
    const rp = S.cur.replay;
    const team = (side, label) =>
      h(
        'div',
        { class: 'rp-team rp-team-' + side },
        h('span', { class: 'rp-team-label', text: label }),
        rp.players
          .filter((p) => p.side === side)
          .map((p) => h('button', { class: 'rp-player-chip', type: 'button', 'data-ref': p.ref, title: tr('rp.pauseAndClickTo', { p: fullLabel(p) }, '{p}: pause and click to add a note') + (castsText(p) ? tr('rp.utilityUsedThisMatch', { p: castsText(p) }, '\nUtility used this match: {p}') : ''), onclick: () => (S.playing ? pause() : null, openNote(p.ref)) }, avatar(p), h('span', { class: 'rp-player-name', text: labelOf(p) }), castsText(p) ? h('span', { class: 'rp-casts muted', text: castsText(p) }) : null))
      );
    P.roster.replaceChildren(team('ally', tr('page.yourTeam', null, 'Your team')), team('enemy', tr('bd.enemy', null, 'Enemy')));
  }

  function renderMarkers() {
    if (!P) return;
    const round = curRound();
    const d = round.duration;
    const marks = P.scrub.querySelector('.rp-marks');
    const mk = (cls, t, title) => {
      const m = h('span', { class: 'rp-mk ' + cls, title });
      m.style.left = `${Math.min(100, (t / d) * 100).toFixed(2)}%`;
      return m;
    };
    const who = (ref) => (S.cur.byRef.get(ref) ? labelOf(S.cur.byRef.get(ref)) : tr('rp.someone', null, 'Someone'));
    const kids = [];
    for (const k of round.kills) {
      const side = k.killer && S.cur.byRef.get(k.killer) ? S.cur.byRef.get(k.killer).side : 'none';
      kids.push(mk('rp-mk-kill rp-mk-' + side, k.t, tr('rp.killed', { t: clock(k.t), v: k.killer ? who(k.killer) : tr('rp.theSpike', null, 'The spike'), victim: who(k.victim) }, '{t} · {v} killed {victim}')));
    }
    if (round.plant) kids.push(mk('rp-mk-spike', round.plant.t, (round.plant.site ? tr('rp.spikePlantedAt', { t: clock(round.plant.t), site: round.plant.site }, '{t} · Spike planted at {site}') : tr('rp.spikePlanted2', { t: clock(round.plant.t) }, '{t} · Spike planted'))));
    if (round.defuse) kids.push(mk('rp-mk-defuse', round.defuse.t, tr('rp.spikeDefused2', { t: clock(round.defuse.t) }, '{t} · Spike defused')));
    for (const c of S.cur.cards) if (c.round === S.round) kids.push(mk('rp-mk-note', c.t, `${clock(c.t)} · ${c.notes.length ? tr('rp.yourNote', null, 'Your note') : tr('rp.yourDrawing', null, 'Your drawing')}`));
    marks.replaceChildren(...kids);
    P.scrub.setAttribute('aria-valuemax', String(Math.round(d / 1000)));
  }

  // ---------- one frame ----------
  function renderFrame() {
    if (!P) return;
    const c = S.cur;
    const round = curRound();
    const f = R().frameAt(round, c.refs, S.t);
    const card = shownCard();
    const atMoment = !S.popup && card; // stopped at it: dots sit where you moved them
    const moved = atMoment && card.mark ? card.mark.moved || {} : {};
    let deadKey = '';
    for (const p of c.replay.players) {
      const place = f.players[p.ref];
      const at = place && place.alive && moved[p.ref] ? moved[p.ref] : place;
      placeDot(P.dots.get(p.ref), place, at);
      P.shown[p.ref] = place ? { u: at.u, v: at.v } : null;
      if (!place || !place.alive) deadKey += p.ref;
    }
    if (deadKey !== P.deadKey) {
      P.deadKey = deadKey;
      for (const chip of P.roster.querySelectorAll('.rp-player-chip')) {
        const pl = f.players[chip.dataset.ref];
        chip.classList.toggle('rp-out', !pl || !pl.alive);
      }
    }
    // kill lines
    if (f.flashes.length || P.hadFx) {
      const fx = [];
      for (const { kill, age } of f.flashes) {
        const o = (1 - age).toFixed(2);
        const killer = kill.killer ? c.byRef.get(kill.killer) : null;
        const color = killer && killer.side === 'enemy' ? ENEMY : ALLY;
        if (kill.from && kill.to) fx.push(el('line', { x1: (kill.from.u * SIZE).toFixed(1), y1: (kill.from.v * SIZE).toFixed(1), x2: (kill.to.u * SIZE).toFixed(1), y2: (kill.to.v * SIZE).toFixed(1), stroke: color, 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-opacity': o }));
        if (kill.to) fx.push(el('circle', { cx: (kill.to.u * SIZE).toFixed(1), cy: (kill.to.v * SIZE).toFixed(1), r: (DOT_R + 6 + age * 26).toFixed(1), fill: 'none', stroke: '#ffffff', 'stroke-width': 4, 'stroke-opacity': o }));
      }
      P.gFx.replaceChildren(...fx);
      P.hadFx = fx.length > 0;
    }
    // spike
    const spKey = f.spike ? `${f.spike.defused}${f.spike.blown}` : '';
    if (spKey !== P.spKey) {
      P.spKey = spKey;
      P.gSpike.replaceChildren(...(f.spike && f.spike.u !== null ? [spikeNode(f.spike)] : []));
    }
    // moved-dot lines of the card on show
    const mvKey = card && card.mark ? card.key + JSON.stringify(card.mark.moved) + (S.popup ? 'p' : '') : '';
    if (mvKey !== P.mvKey) {
      P.mvKey = mvKey;
      P.gMoved.replaceChildren(...(card && card.mark ? movedNodes(c.replay.rounds[card.round], card, !!S.popup) : []));
    }
    // clock, exact or estimated, time, scrub
    const exact = round.kills.some((k) => Math.abs(k.t - S.t) <= 60) || (round.plant && Math.abs(round.plant.t - S.t) <= 60) || (round.defuse && Math.abs(round.defuse.t - S.t) <= 60);
    const hudKey = `${f.clock.kind}${Math.ceil(f.clock.left / 1000)}${exact}`;
    if (hudKey !== P.hudKey) {
      P.hudKey = hudKey;
      P.hud.firstChild.textContent = (f.clock.kind === 'spike' ? tr('rp.spike', null, 'Spike ') : '') + clock(Math.ceil(f.clock.left / 1000) * 1000);
      P.hud.firstChild.classList.toggle('rp-clock-spike', f.clock.kind === 'spike');
      P.hud.lastChild.textContent = exact ? tr('rp.exactPositions', null, 'Exact positions') : tr('rp.estimatedPositions', null, 'Estimated positions');
      P.hud.lastChild.classList.toggle('rp-is-exact', !!exact);
    }
    const pct = `${Math.min(100, (S.t / round.duration) * 100).toFixed(2)}%`;
    P.scrub.querySelector('.rp-fill').style.width = pct;
    P.scrub.querySelector('.rp-knob').style.left = pct;
    const timeText = `${clock(S.t)} / ${clock(round.duration)}`;
    if (timeText !== P.timeText) {
      P.timeText = timeText;
      P.controls.querySelector('.rp-time').textContent = timeText;
      P.scrub.setAttribute('aria-valuenow', String(Math.round(S.t / 1000)));
      P.scrub.setAttribute('aria-valuetext', timeText);
    }
    if (f.killsSoFar !== P.killsShown) {
      P.killsShown = f.killsSoFar;
      const k = f.killsSoFar ? round.kills[f.killsSoFar - 1] : null;
      const who = (ref) => (c.byRef.get(ref) ? labelOf(c.byRef.get(ref)) : tr('rp.someone', null, 'Someone'));
      P.controls.querySelector('.rp-event').textContent = k ? tr('rp.killed', { t: clock(k.t), v: k.killer ? who(k.killer) : tr('rp.theSpike', null, 'The spike'), victim: who(k.victim) }, '{t} · {v} killed {victim}') : tr('rp.noKillsYetThis', null, 'No kills yet this round');
    }
    if (card) updateLeaders();
  }

  // ---------- notes in the margin ----------
  function noteBox(n, card, editing) {
    const p = n.ref ? S.cur.byRef.get(n.ref) : null;
    const head = h('div', { class: 'rp-note-head' }, p ? avatar(p, 'rp-ava-sm') : h('span', { class: 'rp-note-pin', 'aria-hidden': 'true' }), h('strong', { text: p ? labelOf(p) : tr('ac.note', null, 'Note') }), h('span', { class: 'muted rp-note-when', text: `R${S.cur.replay.rounds[card.round].n} · ${clock(card.t)}` }));
    const box = h('div', { class: 'rp-note' + (editing ? ' rp-note-editing' : ''), 'data-note': n.id || 'new' }, head);
    box._ref = n.ref || null;
    if (editing) {
      const ta = h('textarea', { class: 'rp-note-input', rows: '3', maxlength: '600', placeholder: p ? tr('rp.whatShouldHaveDone', { p: labelOf(p) }, 'What should {p} have done here?') : tr('rp.whatHappenedHere', null, 'What happened here?'), 'aria-label': tr('rp.noteText', null, 'Note text') });
      ta.value = S.editing.text;
      ta.addEventListener('input', () => (S.editing.text = ta.value));
      ta.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') closeNote(false);
        else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          closeNote(true);
        }
      });
      box.append(
        ta,
        h('div', { class: 'rp-note-actions' }, h('button', { class: 'btn rp-note-save', type: 'button', text: tr('rp.saveNote', null, 'Save note'), onclick: () => closeNote(true) }), h('button', { class: 'linklike', type: 'button', text: tr('ac.cancel', null, 'Cancel'), onclick: () => closeNote(false) }), n.id ? h('button', { class: 'linklike rp-danger', type: 'button', text: tr('bd.delete', null, 'Delete'), onclick: () => deleteNote(n.id) }) : null)
      );
      setTimeout(() => ta.isConnected && ta.focus(), 0);
    } else {
      box.append(h('p', { class: 'rp-note-text', text: n.text }));
      if (!S.playing && !S.popup) {
        box.classList.add('rp-note-click');
        box.title = tr('rp.clickToEdit', null, 'Click to edit');
        box.addEventListener('click', () => editNote(n.id));
      }
    }
    return box;
  }

  function renderNotes() {
    if (!P) return;
    const card = shownCard();
    const boxes = [];
    if (card) for (const n of card.notes) boxes.push(S.editing && S.editing.id === n.id ? noteBox(n, card, true) : noteBox(n, card, false));
    if (S.editing && !S.editing.id && !S.playing) boxes.push(noteBox({ id: null, ref: S.editing.ref }, { round: S.round, t: S.t }, true));
    if (!boxes.length && !S.playing && !S.scrubbing) boxes.push(h('p', { class: 'rp-margin-hint muted', text: tr('rp.pausedClickAnAgent', null, 'Paused. Click an agent to write a note about them here, drag an agent to show where they should have been, or draw on the map.') }));
    P.margin.replaceChildren(...boxes);
    P.margin.classList.toggle('rp-fading', !!(S.popup && S.popup.fading));
    layoutNotes();
    // the drawing layer follows the card on show
    const editable = !S.playing && !S.scrubbing;
    const items = card && card.mark ? card.mark.drawing || [] : [];
    P.layer.set({ editable });
    P.layer.setItems(items);
    P.layer.g.classList.toggle('rp-fading', !!(S.popup && S.popup.fading));
    P.gMoved.classList.toggle('rp-fading', !!(S.popup && S.popup.fading));
    P.mvKey = null;
    syncTools();
  }

  function layoutNotes() {
    if (!P) return;
    const mRect = P.margin.getBoundingClientRect();
    const sRect = P.svg.getBoundingClientRect();
    const items = [...P.margin.children]
      .filter((b) => b.classList.contains('rp-note'))
      .map((b) => {
        const at = b._ref ? P.shown[b._ref] : null;
        return { b, hgt: b.offsetHeight, want: at ? sRect.top - mRect.top + at.v * sRect.height - 22 : 0 };
      })
      .sort((a, b) => a.want - b.want);
    let y = 0;
    for (const it of items) {
      it.top = Math.max(it.want, y, 0);
      y = it.top + it.hgt + 8;
    }
    let bottom = Math.max(mRect.height, 0);
    for (let i = items.length - 1; i >= 0; i--) {
      items[i].top = Math.max(0, Math.min(items[i].top, bottom - items[i].hgt));
      bottom = items[i].top - 8;
    }
    y = 0;
    for (const it of items) {
      it.top = Math.max(it.top, y);
      y = it.top + it.hgt + 8;
      it.b.style.top = `${Math.round(it.top)}px`;
    }
    P.margin.style.minHeight = items.length ? `${Math.round(y)}px` : '';
    updateLeaders();
  }

  /** Thin lines from each agent's note to their dot. */
  function updateLeaders() {
    if (!P) return;
    const st = P.stage.getBoundingClientRect();
    const sRect = P.svg.getBoundingClientRect();
    const lines = [];
    for (const b of P.margin.children) {
      if (!b._ref || !P.shown[b._ref]) continue;
      const at = P.shown[b._ref];
      const r = b.getBoundingClientRect();
      const x0 = r.left - st.left;
      const y0 = r.top - st.top + 20;
      const x1 = sRect.left - st.left + at.u * sRect.width;
      const y1 = sRect.top - st.top + at.v * sRect.height;
      const mid = Math.max(x1 + 14, sRect.right - st.left + 6);
      lines.push(el('path', { d: `M${x0.toFixed(1)} ${y0.toFixed(1)}L${mid.toFixed(1)} ${y0.toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}`, class: 'rp-leader' }));
      lines.push(el('circle', { cx: x1.toFixed(1), cy: y1.toFixed(1), r: 3.5, class: 'rp-leader-end' }));
    }
    P.leaders.replaceChildren(...lines);
    P.leaders.classList.toggle('rp-fading', !!(S.popup && S.popup.fading));
  }

  function syncTools() {
    if (!P) return;
    const paused = !S.playing && !S.scrubbing;
    P.tools.sync();
    P.editBar.classList.toggle('rp-off', !paused);
    P.addNote.disabled = !paused;
    const m = paused && !S.popup ? markAt(S.round, S.t) : null;
    P.clearMark.disabled = !m;
    P.editHint.textContent = paused ? '' : tr('rp.pauseToDrawMove', null, 'Pause to draw, move agents or write notes.');
    P.stage.classList.toggle('rp-paused', paused);
    const board = P.header.querySelector('.rp-toboard');
    if (board && window.ScoutBoard) board.disabled = !paused;
  }

  // ---------- note editing ----------
  function openNote(ref) {
    if (!P || S.playing) return;
    dropPopup(true);
    if (S.editing) closeNote(true, true);
    const here = cardHere();
    const existing = here && ref ? here.notes.find((n) => n.ref === ref) : null;
    S.editing = existing ? { id: existing.id, ref, text: existing.text } : { id: null, ref: ref || null, text: '' };
    renderFrame();
    renderNotes();
  }
  function editNote(id) {
    const n = S.cur.edits.notes.find((x) => x.id === id);
    if (!n || S.playing) return;
    if (S.editing) closeNote(true, true);
    S.editing = { id, ref: n.ref, text: n.text };
    renderNotes();
  }
  function closeNote(keep, quiet) {
    const e = S.editing;
    if (!e) return;
    S.editing = null;
    const text = e.text.replace(/\r\n?/g, '\n').trim().slice(0, 600);
    let dirty = false;
    if (keep && e.id) {
      const n = S.cur.edits.notes.find((x) => x.id === e.id);
      if (n && !text) {
        S.cur.edits.notes = S.cur.edits.notes.filter((x) => x.id !== e.id);
        dirty = true;
      } else if (n && n.text !== text) {
        n.text = text;
        dirty = true;
      }
    } else if (keep && text) {
      S.cur.edits.notes.push({ id: uid(), round: S.round, t: Math.round(S.t), ref: e.ref, text, at: Date.now() });
      dirty = true;
    }
    if (dirty) changed();
    if (!quiet) {
      renderFrame();
      renderNotes();
    }
  }
  function deleteNote(id) {
    S.editing = null;
    S.cur.edits.notes = S.cur.edits.notes.filter((x) => x.id !== id);
    changed();
    renderFrame();
    renderNotes();
  }
  function clearMoment() {
    const m = markAt(S.round, S.t);
    if (!m) return;
    S.cur.edits.marks = S.cur.edits.marks.filter((x) => x !== m);
    changed();
    renderFrame();
    renderNotes();
  }
  function deleteCard(card) {
    const c = S.cur;
    c.edits.notes = c.edits.notes.filter((n) => !(n.round === card.round && n.t === card.t));
    c.edits.marks = c.edits.marks.filter((m) => !(m.round === card.round && m.t === card.t));
    if (S.editing && S.editing.id && !c.edits.notes.some((n) => n.id === S.editing.id)) S.editing = null;
    changed();
    renderFrame();
    renderNotes();
  }
  function clearAll() {
    S.cur.edits = { notes: [], marks: [] };
    S.editing = null;
    S.popup = null;
    changed();
    renderFrame();
    renderNotes();
  }

  // ---------- moving dots ("what should have happened") ----------
  function dotDown(e, p) {
    if (S.playing || S.scrubbing || e.button !== 0 || P.layer.get().tool !== 'move') return;
    e.preventDefault();
    e.stopPropagation();
    const g = P.dots.get(p.ref);
    const sx = e.clientX;
    const sy = e.clientY;
    let dragging = false;
    const alive = () => {
      const pl = R().placeAt(curRound(), p.ref, S.t);
      return !!pl && pl.alive;
    };
    const move = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      if (!dragging) {
        if (!alive()) return;
        dragging = true;
        if (S.editing) closeNote(true, true);
        g.classList.add('rp-dragging');
      }
      const pt = P.layer.point(ev.clientX, ev.clientY);
      if (!pt) return;
      markHere(true).moved[p.ref] = { u: Math.min(1, Math.max(0, pt.u)), v: Math.min(1, Math.max(0, pt.v)) };
      S.cur.cards = R().storyboard(S.cur.edits.notes, S.cur.edits.marks);
      P.mvKey = null;
      renderFrame();
    };
    const up = () => {
      g.removeEventListener('pointermove', move);
      g.removeEventListener('pointerup', up);
      g.removeEventListener('pointercancel', up);
      g.classList.remove('rp-dragging');
      if (dragging) {
        changed();
        renderNotes();
        renderFrame();
      } else openNote(p.ref);
    };
    try {
      g.setPointerCapture(e.pointerId);
    } catch {
      /* fine */
    }
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  }
  function resetMoved(ref) {
    const m = S.playing ? null : markAt(S.round, S.t);
    if (!m || !m.moved || !m.moved[ref]) return;
    delete m.moved[ref];
    S.editing = null;
    changed();
    renderFrame();
    renderNotes();
  }

  // ---------- playback ----------
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }
  function syncPlay() {
    if (!P) return;
    P.playBtn.title = S.playing ? tr('bd.pause', null, 'Pause') : tr('navg.play', null, 'Play');
    P.playBtn.setAttribute('aria-label', S.playing ? tr('bd.pause', null, 'Pause') : tr('navg.play', null, 'Play'));
    P.playBtn.querySelector('path').setAttribute('d', S.playing ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M7 4.5v15l12-7.5z');
    P.playBtn.classList.toggle('on', S.playing);
    root.classList.toggle('rp-is-playing', S.playing);
  }
  function dropPopup(quiet) {
    if (!S.popup) return;
    S.popup = null;
    if (!quiet) {
      renderFrame();
      renderNotes();
    }
  }
  function showPopup(card, remain) {
    S.popup = { key: card.key, remain, fading: false };
    renderNotes();
  }

  function play(fromScrub) {
    if (!P || S.playing) return;
    if (S.editing) closeNote(true, true);
    const rounds = S.cur.replay.rounds;
    if (S.t >= curRound().duration - 1) {
      // at the end: on to the next round (or again from the start of the last one)
      setRound(S.round < rounds.length - 1 ? S.round + 1 : S.round, 0, true);
    }
    const here = cardHere();
    crossFrom = here ? here.t : S.t === 0 ? -1 : S.t;
    S.playing = true;
    if (S.popup) {
      /* a frozen popup carries on with the time it had left */
    } else if (here && prefs.showNotes) {
      // the note you were stopped at: stays its full time after a scrub, fades as play goes on otherwise
      S.popup = { key: here.key, remain: fromScrub ? showTime(here) : 0, fading: false };
    }
    syncPlay();
    renderNotes();
    lastNow = performance.now();
    stopLoop();
    raf = requestAnimationFrame(tick);
  }

  function pause() {
    if (!P || !S.playing) return;
    S.playing = false;
    stopLoop();
    // stopping right at a note's moment means that moment
    const near = cardHere();
    if (near) {
      S.t = near.t;
      S.popup = null;
    } else if (S.popup && S.popup.fading) S.popup = null;
    syncPlay();
    renderFrame();
    renderNotes();
  }
  const toggle = () => (S.playing ? pause() : play());

  const showTime = (card) => Math.max(R().NOTE_SHOW_MS, ...card.notes.map((n) => R().noteShowMs(n.text)));

  function tick(now) {
    raf = 0;
    if (!S.playing || !P) return;
    const dt = Math.min(120, Math.max(0, now - lastNow));
    lastNow = now;
    const round = curRound();
    let t = Math.min(round.duration, S.t + dt * prefs.speed);
    // moments playback has just reached (scrubbing never comes through here)
    const crossed = R().notesCrossed(S.cur.cards, S.round, crossFrom, t);
    if (crossed.length) {
      if (prefs.pauseAtNotes) {
        S.t = crossed[0].t;
        crossFrom = S.t;
        S.popup = null;
        return pause();
      }
      if (prefs.showNotes) showPopup(crossed[crossed.length - 1], showTime(crossed[crossed.length - 1]));
    }
    crossFrom = t;
    // a note stays about 4 s of real time whatever the speed, then fades as play continues
    if (S.popup) {
      S.popup.remain -= dt;
      if (S.popup.remain <= 0 && !S.popup.fading) {
        S.popup.fading = true;
        P.margin.classList.add('rp-fading');
        P.leaders.classList.add('rp-fading');
        P.layer.g.classList.add('rp-fading');
        P.gMoved.classList.add('rp-fading');
      }
      if (S.popup.remain <= -FADE_MS) {
        S.popup = null;
        P.gMoved.classList.remove('rp-fading');
        renderNotes();
      }
    }
    S.t = t;
    renderFrame();
    if (t >= round.duration) {
      S.playing = false;
      S.popup = null;
      syncPlay();
      renderFrame();
      renderNotes();
      return;
    }
    raf = requestAnimationFrame(tick);
  }

  /** Jump to a time and stop there. */
  function seek(t) {
    if (!P) return;
    if (S.editing) closeNote(true, true);
    S.playing = false;
    stopLoop();
    S.popup = null;
    S.t = Math.min(curRound().duration, Math.max(0, t));
    const near = cardHere();
    if (near) S.t = near.t;
    syncPlay();
    renderFrame();
    renderNotes();
  }

  function setRound(i, t, keepPlaying) {
    if (!P) return;
    if (S.editing) closeNote(true, true);
    if (!keepPlaying) {
      S.playing = false;
      stopLoop();
    }
    S.round = Math.min(S.cur.replay.rounds.length - 1, Math.max(0, i));
    S.t = Math.min(curRound().duration, Math.max(0, t || 0));
    S.popup = null;
    Object.assign(P, { deadKey: null, spKey: null, mvKey: null, hudKey: null, timeText: null, killsShown: null, hadFx: true });
    renderRounds();
    renderMarkers();
    syncPlay();
    renderFrame();
    renderNotes();
  }

  function stepKill(dir) {
    const kills = curRound().kills;
    const slack = S.playing ? 400 : 50;
    const k = dir > 0 ? kills.find((x) => x.t > S.t + 50) : [...kills].reverse().find((x) => x.t < S.t - slack);
    if (k) seek(k.t);
    else if (dir < 0) seek(0);
    else seek(curRound().duration);
  }

  function setSpeed(s) {
    prefs.speed = s;
    savePrefs();
    for (const b of P.speed.querySelectorAll('.seg-btn')) b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === s));
  }

  // ---------- scrubbing: notes don't flash past; only the spot where you stop shows its note ----------
  function scrubDown(e) {
    if (e.button !== 0 || !P) return;
    e.preventDefault();
    const bar = P.scrub;
    const wasPlaying = S.playing;
    if (S.editing) closeNote(true, true);
    S.playing = false;
    stopLoop();
    S.scrubbing = true;
    S.popup = null;
    bar.classList.add('rp-scrubbing');
    const at = (ev) => {
      const r = bar.getBoundingClientRect();
      return Math.min(1, Math.max(0, (ev.clientX - r.left) / Math.max(1, r.width))) * curRound().duration;
    };
    const move = (ev) => {
      S.t = at(ev);
      renderFrame();
    };
    const up = (ev) => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      bar.classList.remove('rp-scrubbing');
      S.scrubbing = false;
      // letting go next to a marker lands on it (within 6 px, at least a quarter second)
      const within = Math.max(R().NOTE_TOLERANCE_MS, (6 / Math.max(1, bar.getBoundingClientRect().width)) * curRound().duration);
      S.t = R().snapToNote(S.cur.cards, S.round, ev.type === 'pointercancel' ? S.t : at(ev), within);
      syncPlay();
      renderFrame();
      renderNotes();
      if (wasPlaying) play(true);
    };
    try {
      bar.setPointerCapture(e.pointerId);
    } catch {
      /* fine */
    }
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
    move(e);
    renderNotes();
    syncPlay();
  }

  // ---------- storyboard strip ----------
  function renderStrip() {
    if (!P) return;
    const c = S.cur;
    const cards = c.cards;
    const head = h(
      'div',
      { class: 'rp-sub rp-strip-head' },
      h('h3', { text: tr('rp.storyboard', null, 'Storyboard') }),
      cards.length ? h('span', { class: 'muted', text: (cards.length === 1 ? tr('rp.oneMoment', null, '1 moment') : tr('rp.momentsN', { n: cards.length }, '{n} moments')) }) : null,
      h('span', { class: 'rp-strip-status muted', role: 'status' }),
      cards.length ? h('button', { class: 'btn btn-quiet', type: 'button', text: tr('rp.exportImages', null, 'Export images'), title: tr('rp.onePicturePerCard', null, 'One picture per card'), onclick: () => exportStoryboard('cards') }) : null,
      cards.length ? h('button', { class: 'btn btn-quiet', type: 'button', text: tr('rp.exportOneTallImage', null, 'Export one tall image'), onclick: () => exportStoryboard('tall') }) : null,
      cards.length
        ? P.confirmClear
          ? h('span', { class: 'rp-confirm' }, h('button', { class: 'btn btn-quiet rp-danger', type: 'button', text: tr('rp.removeAllNotesAnd', null, 'Remove all notes and drawings'), onclick: () => ((P.confirmClear = false), clearAll()) }), h('button', { class: 'linklike', type: 'button', text: tr('rp.keep', null, 'Keep'), onclick: () => ((P.confirmClear = false), renderStrip()) }))
          : h('button', { class: 'linklike', type: 'button', text: tr('rp.clearAll', null, 'Clear all'), onclick: () => ((P.confirmClear = true), renderStrip()) })
        : null
    );
    if (!cards.length) {
      P.strip.replaceChildren(head, h('p', { class: 'rp-empty muted', text: tr('rp.noNotesYetPause', null, 'No notes yet. Pause, then click an agent to write a note about them. Notes pop up at their moment when you watch the replay again.') }));
      return;
    }
    const strip = h(
      'div',
      { class: 'rp-strip', role: 'list' },
      cards.map((card) => {
        const round = c.replay.rounds[card.round];
        const first = card.notes.length ? card.notes[0].text.split('\n')[0] : tr('rp.drawing', null, 'Drawing');
        const who = [...new Set(card.notes.map((n) => n.ref).filter(Boolean))].map((ref) => c.byRef.get(ref)).filter(Boolean);
        const go = (edit) => {
          setRound(card.round, card.t);
          if (edit && card.notes.length) editNote(card.notes[0].id);
          P.stage.scrollIntoView({ block: 'nearest' });
        };
        return h(
          'div',
          { class: 'rp-card', role: 'listitem', 'data-key': card.key },
          h('button', { class: 'rp-card-main', type: 'button', title: tr('rp.jumpToThisMoment', null, 'Jump to this moment'), onclick: () => go(false) }, h('span', { class: 'rp-thumb' }, frameSvg(card)), h('span', { class: 'rp-card-meta' }, h('strong', { text: `R${round ? round.n : card.round + 1} · ${clock(card.t)}` }), h('span', { class: 'rp-card-who' }, who.map((p) => avatar(p, 'rp-ava-sm')))), h('span', { class: 'rp-card-text', text: first })),
          h(
            'div',
            { class: 'rp-card-actions' },
            card.notes.length ? h('button', { class: 'linklike', type: 'button', text: tr('ac.edit2', null, 'Edit'), onclick: () => go(true) }) : null,
            P.confirmCard === card.key ? h('button', { class: 'linklike rp-danger', type: 'button', text: tr('rp.reallyDelete', null, 'Really delete'), onclick: () => ((P.confirmCard = null), deleteCard(card)) }) : h('button', { class: 'linklike', type: 'button', text: tr('bd.delete', null, 'Delete'), onclick: () => ((P.confirmCard = card.key), renderStrip()) })
          )
        );
      })
    );
    P.strip.replaceChildren(head, strip);
  }

  // ---------- export the storyboard as pictures ----------
  const EXPORT_W = 900;
  function wrapText(ctx, text, width) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let lineText = '';
      for (const word of para.split(/\s+/)) {
        const next = lineText ? lineText + ' ' + word : word;
        if (ctx.measureText(next).width > width && lineText) {
          out.push(lineText);
          lineText = word;
        } else lineText = next;
      }
      out.push(lineText);
    }
    return out;
  }
  /** One card as a canvas: the frame, then "R7 · 0:42" and the notes. */
  async function cardCanvas(card) {
    const c = S.cur;
    const png = await D().toPng(frameSvg(card), { size: EXPORT_W, background: MAP_BG });
    const pic = await createImageBitmap(png && png.blob ? png.blob : png);
    const measure = document.createElement('canvas').getContext('2d');
    const FONT = '"Inter", "Segoe UI", system-ui, sans-serif';
    measure.font = `22px ${FONT}`;
    const blocks = card.notes.map((n) => {
      const p = n.ref ? c.byRef.get(n.ref) : null;
      return { who: p ? labelOf(p) : null, color: p ? (p.side === 'enemy' ? ENEMY : ALLY) : '#e83e8c', lines: wrapText(measure, n.text, EXPORT_W - 80) };
    });
    const textH = blocks.reduce((sum, b) => sum + (b.who ? 30 : 0) + b.lines.length * 30 + 14, 0);
    const canvas = document.createElement('canvas');
    canvas.width = EXPORT_W;
    canvas.height = EXPORT_W + 64 + textH + 16;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = MAP_BG;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(pic, 0, 0, EXPORT_W, EXPORT_W);
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 26px ${FONT}`;
    const round = c.replay.rounds[card.round];
    ctx.fillText(tr('rp.round2', { map: c.replay.map, v: round ? round.n : card.round + 1, t: clock(card.t) }, '{map} · Round {v} · {t}'), 32, EXPORT_W + 20);
    let y = EXPORT_W + 64;
    for (const b of blocks) {
      ctx.fillStyle = b.color;
      ctx.fillRect(32, y + 2, 4, (b.who ? 30 : 0) + b.lines.length * 30 - 6);
      if (b.who) {
        ctx.font = `700 20px ${FONT}`;
        ctx.fillText(b.who, 48, y);
        y += 30;
      }
      ctx.fillStyle = '#ece8f0';
      ctx.font = `22px ${FONT}`;
      for (const l of b.lines) {
        ctx.fillText(l, 48, y);
        y += 30;
      }
      y += 14;
    }
    return canvas;
  }
  const canvasBlob = (canvas) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no picture'))), 'image/png'));
  const fileBase = () => (S.cur.name || 'replay').replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'replay';

  /** The storyboard as PNG blobs: 'cards' → one per card, 'tall' → a single tall image. */
  async function storyboardImages(kind) {
    const c = S.cur;
    if (!c || !c.cards.length) return [];
    const canvases = [];
    for (const card of c.cards.slice(0, 60)) canvases.push(await cardCanvas(card));
    if (kind !== 'tall') {
      const out = [];
      for (let i = 0; i < canvases.length; i++) {
        const card = c.cards[i];
        const round = c.replay.rounds[card.round];
        out.push({ name: `${fileBase()} - ${String(i + 1).padStart(2, '0')} R${round ? round.n : card.round + 1} ${clock(card.t).replace(':', '.')}.png`, blob: await canvasBlob(canvases[i]) });
      }
      return out;
    }
    // one tall image; very long storyboards are cut where a canvas can still hold them
    const GAP = 12;
    let total = 0;
    const fit = [];
    for (const cv of canvases) {
      if (total + cv.height + GAP > 30000) break;
      fit.push(cv);
      total += cv.height + GAP;
    }
    const tall = document.createElement('canvas');
    tall.width = EXPORT_W;
    tall.height = Math.max(1, total - GAP);
    const ctx = tall.getContext('2d');
    ctx.fillStyle = '#0d0c10';
    ctx.fillRect(0, 0, tall.width, tall.height);
    let y = 0;
    for (const cv of fit) {
      ctx.drawImage(cv, 0, y);
      y += cv.height + GAP;
    }
    return [{ name: `${fileBase()} - storyboard.png`, blob: await canvasBlob(tall), cards: fit.length }];
  }

  async function exportStoryboard(kind) {
    const status = P && P.strip.querySelector('.rp-strip-status');
    const say = (t) => status && (status.textContent = t);
    say(tr('rp.makingThePictures', null, 'Making the pictures…'));
    try {
      const files = await storyboardImages(kind);
      for (const f of files) {
        D().download(f.blob, f.name);
        await new Promise((r) => setTimeout(r, 250));
      }
      say(files.length > 1 ? tr('rp.picturesExported', { length: files.length }, '{length} pictures exported') : tr('rp.pictureExported', null, 'Picture exported'));
    } catch {
      say(tr('rp.thePicturesCouldNot', null, 'The pictures could not be made.'));
    }
  }

  // ---------- Open in Strategy board ----------
  function toBoard() {
    const SB = window.ScoutBoard;
    if (!P || !SB || typeof SB.openFrom !== 'function' || S.playing) return;
    const c = S.cur;
    const round = curRound();
    const frame = R().frameAt(round, c.refs, S.t);
    const m = markAt(S.round, S.t);
    const payload = R().boardPayload(c.replay, round, frame, { mapId: c.map ? c.map.id : null, moved: m ? m.moved : null, drawing: m && m.drawing && m.drawing.length ? JSON.parse(JSON.stringify(m.drawing)) : [], refs: c.refs, t: S.t, sample: (t) => R().frameAt(round, c.refs, t) });
    Promise.resolve(flushSave())
      .then(() => SB.openFrom(payload))
      .then(() => UI().view() !== 'board' && UI().go('board'))
      .catch(() => {});
  }

  // =====================================================================================
  // The page
  // =====================================================================================

  function view() {
    if (!root) {
      root = h('div', { class: 'rp-root rp-home' });
      loadCore();
      loadCatalog();
    }
    if (S.screen === 'home') {
      drawHome();
      if (S.saved === null && !S.loadingHome) refreshHome(false);
    } else if (P) {
      // back on the page: the layout may have changed while it was away
      setTimeout(() => P && (renderFrame(), layoutNotes()), 0);
    }
    return root;
  }

  /** Open a saved replay (from "Saved to Replays · Open" on a scoreboard, for example). */
  async function open(id) {
    if (!root) view();
    if (UI().view() !== 'replays') UI().go('replays');
    if (typeof id === 'string' && id) await openSaved(id);
    else if (S.screen !== 'home') await backHome();
  }

  // Leaving the page or hiding the window stops playback; nothing runs in the background.
  window.addEventListener('scout:view', (e) => {
    if (e.detail && e.detail.from === 'replays' && S.screen === 'player') {
      if (S.playing) pause();
      if (S.editing) closeNote(true);
      if (saveTimer) flushSave();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && S.playing) pause();
  });
  // The sidebar item goes back to the list.
  const navItem = document.querySelector('.nav-item[data-view="replays"]');
  if (navItem) navItem.addEventListener('click', () => UI().view() === 'replays' && S.screen === 'player' && backHome());
  // Space plays and pauses (not while typing or on a button).
  document.addEventListener('keydown', (e) => {
    if (e.key !== ' ' || !P || S.screen !== 'player' || UI().view() !== 'replays') return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT') return;
    e.preventDefault();
    toggle();
  });

  // A new language: the list is drawn again; an open replay is built again at the same moment.
  window.addEventListener('scout:lang', () => {
    if (!root) return;
    if (S.screen === 'home') return drawHome();
    if (!P || !S.cur) return;
    const round = S.round;
    const t = S.t;
    stopLoop();
    S.playing = false;
    S.popup = null;
    S.editing = null;
    if (P.layer) P.layer.destroy();
    if (P.ro) P.ro.disconnect();
    P = null;
    buildPlayer();
    setRound(round, t);
  });
  window.ScoutReplay = { view, open, storyboardImages };
})();

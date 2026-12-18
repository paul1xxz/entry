(function () {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  // The "Reaction test" page. Everything happens in this window: nothing is sent
  // anywhere and nothing touches the game. app.js routes the 'reaction' view here.
  //
  //  - Reaction: the box is white; when it turns green, click or press Space. 5 tries.
  //  - Range: "Neon Rush", an abstract stim-style aim game (src/ui/rush.js): shapes
  //    stream down a neon tunnel; an automatic rifle with infinite ammo pops them.
  //
  // Times come from performance.now(). No timers or animation frames run unless a
  // round is going: a setTimeout for the random wait and one requestAnimationFrame per
  // colour change in Reaction; one requestAnimationFrame loop in Range (rush.js), only
  // while a run is playing (not when idle, paused or finished).
  // Best scores and the last 20 results are kept in localStorage 'scoutboard.reaction'.

  // ---------- pure scoring (also loaded by test/reaction.test.js under node) ----------
  const TRIES = 5;
  const RECENT_MAX = 20;
  const DELAY_MIN = 1500;
  const DELAY_MAX = 4000;
  const STORE_KEY = 'scoutboard.reaction';

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const round = (v) => Math.round(v);

  /** The random wait before the colour changes: 1.5 to 4 s. `rand` returns [0, 1). */
  function randomDelay(rand) {
    let r = typeof rand === 'function' ? Number(rand()) : 0.5;
    if (!Number.isFinite(r) || r < 0) r = 0;
    if (r >= 1) r = 0.999999;
    return Math.round(DELAY_MIN + r * (DELAY_MAX - DELAY_MIN));
  }

  /**
   * Average, best and worst of the reaction times (ms). Anything that isn't a sane
   * time (negative, not a number, over 10 s) is left out.
   */
  function summarizeReaction(times) {
    const ok = (Array.isArray(times) ? times : []).filter((t) => isNum(t) && t >= 0 && t <= 10000);
    if (!ok.length) return { count: 0, average: null, best: null, worst: null };
    const sum = ok.reduce((a, b) => a + b, 0);
    return { count: ok.length, average: round(sum / ok.length), best: round(Math.min(...ok)), worst: round(Math.max(...ok)) };
  }

  // Rating bands for the 5-try average. Most people land around 250 to 300 ms
  // on an ordinary 60 Hz screen.
  const BANDS = [
    { max: 180, key: 'exceptional', get label() { return tr('rx.exceptional', null, 'Exceptional'); } },
    { max: 220, key: 'fast', get label() { return tr('rx.fast', null, 'Fast'); } },
    { max: 260, key: 'above', get label() { return tr('rx.aboveAverage', null, 'Above average'); } },
    { max: 310, key: 'average', get label() { return tr('rx.average', null, 'Average'); } },
    { max: Infinity, key: 'below', get label() { return tr('rx.belowAverage', null, 'Below average'); } },
  ];
  /** A simple band for an average reaction time, or null when there is none. */
  function ratingBand(avg) {
    if (!isNum(avg) || avg < 0) return null;
    const b = BANDS.find((x) => avg < x.max);
    return { key: b.key, label: b.label };
  }

  // ---------- the range (pure parts) ----------
  // The rifle: a generic automatic rifle with numbers close to the game's Vandal.
  const WEAPON = {
    rpm: 585, // 9.75 rounds a second
    mag: 25,
    reloadMs: 2500,
    head: 160,
    body: 40,
    legs: 34,
    firstShotDeg: 0.25, // spread of the first shot
    resetMs: 380, // not firing this long makes the next shot a first shot again
  };
  const SHOT_MS = 60000 / WEAPON.rpm;
  const BOT_HP = 150;
  const EYE = 1.6; // camera height in metres; a dummy's head is at the same height
  const RUN_SECONDS = [30, 60];
  const BOT_KINDS = ['stand', 'strafe', 'popup'];
  const BOTS_AT_ONCE = 3;
  const DEG = Math.PI / 180;
  const RUSH_GAMES = ['endless', 'switch', 'track', 'micro'];
  const RUSH_ENDLESS = RUSH_GAMES; // every Neon Rush mode is endless: the time survived is the result
  const BADGE_MS = 600000; // 10:00 survived in Endless or Switch: the major achievement

  /**
   * Where bullet number `n` of a spray (0 = the first shot) goes relative to the aim,
   * in degrees: it climbs for the first eight bullets, then sways left and right.
   */
  function recoilOffset(n) {
    const i = Math.max(0, Math.floor(isNum(n) ? n : 0));
    const pitch = Math.min(i, 8) * 0.8 + Math.max(0, Math.min(i - 8, 16)) * 0.03;
    const yaw = i < 6 ? 0 : Math.sin((i - 6) * 0.55) * 2.1;
    return { pitch, yaw };
  }
  /** Random spread (degrees, radius of the cone) for bullet `n` of a spray. */
  function spreadDeg(n) {
    const i = Math.max(0, Math.floor(isNum(n) ? n : 0));
    return WEAPON.firstShotDeg + Math.min(i, 6) * 0.11;
  }
  /** Which bullet of the spray the next shot is: back to 0 after a short rest. */
  function sprayIndex(prevIndex, lastShotAt, now) {
    if (!isNum(lastShotAt) || !isNum(now) || now - lastShotAt >= WEAPON.resetMs) return 0;
    return (isNum(prevIndex) ? prevIndex : -1) + 1;
  }
  /** The direction a bullet flies: { yaw, pitch } in radians, from the aim, recoil and spread. */
  function shotDirection(aimYaw, aimPitch, n, rand) {
    const r = typeof rand === 'function' ? rand : Math.random;
    const off = recoilOffset(n);
    const rad = spreadDeg(n) * Math.sqrt(clamp01(r()));
    const ang = clamp01(r()) * Math.PI * 2;
    return { yaw: aimYaw + (off.yaw + rad * Math.cos(ang)) * DEG, pitch: aimPitch + (off.pitch + rad * Math.sin(ang)) * DEG };
  }

  /** A new dummy: { kind, x0, z, hp, bornAt, amp, speed, phase }. Distances 5 to 22 m. */
  function spawnBot(rand, now, kind) {
    const r = typeof rand === 'function' ? rand : Math.random;
    const k = BOT_KINDS.includes(kind) ? kind : BOT_KINDS[Math.min(2, Math.floor(clamp01(r()) * 3))];
    const z = 5 + clamp01(r()) * 17;
    const half = z * 0.42; // stays inside the view when you look straight ahead
    const amp = k === 'strafe' ? Math.min(half * 0.8, 1.2 + clamp01(r()) * 1.6) : 0;
    const x0 = (clamp01(r()) * 2 - 1) * Math.max(0, half - amp);
    return { kind: k, x0, z, hp: BOT_HP, bornAt: isNum(now) ? now : 0, amp, speed: 1.1 + clamp01(r()) * 0.9, phase: clamp01(r()) * Math.PI * 2 };
  }
  /** Where a dummy is at time `t`: { x, lift } (lift = metres its feet are above the floor; negative = sunk). */
  function botAt(bot, t) {
    const age = Math.max(0, (isNum(t) ? t : 0) - bot.bornAt);
    if (bot.kind === 'strafe') return { x: bot.x0 + bot.amp * Math.sin((age / 1000) * bot.speed + bot.phase), lift: 0 };
    if (bot.kind === 'popup') {
      // up for 1.5 s, down for 1 s, 150 ms to rise or sink
      const c = age % 2500;
      const up = c < 150 ? c / 150 : c < 1500 ? 1 : c < 1650 ? 1 - (c - 1500) / 150 : 0;
      return { x: bot.x0, lift: (up - 1) * 1.85 };
    }
    return { x: bot.x0, lift: 0 };
  }
  /**
   * Does a bullet flying along { yaw, pitch } from the eye hit this dummy (at { x, lift })?
   * Returns 'head' | 'body' | 'legs' | null. Parts sunk below the floor can't be hit.
   */
  function hitPart(dir, bot, at) {
    const dz = Math.cos(dir.yaw) * Math.cos(dir.pitch);
    if (!(dz > 1e-6)) return null;
    const t = bot.z / dz;
    const px = Math.sin(dir.yaw) * Math.cos(dir.pitch) * t;
    const py = EYE + Math.sin(dir.pitch) * t;
    if (py < 0) return null;
    const lx = px - at.x;
    const ly = py - at.lift;
    if (Math.hypot(lx, ly - 1.6) <= 0.15) return 'head';
    if (Math.abs(lx) <= 0.27 && ly >= 0.78 && ly <= 1.46) return 'body';
    if (Math.abs(lx) <= 0.2 && ly >= 0 && ly < 0.78) return 'legs';
    return null;
  }
  /** The nearest dummy a bullet hits: { index, part } or null. */
  function firstHit(dir, bots, t) {
    let best = null;
    (Array.isArray(bots) ? bots : []).forEach((b, index) => {
      if (!b || b.hp <= 0) return;
      const part = hitPart(dir, b, botAt(b, t));
      if (part && (!best || b.z < best.z)) best = { index, part, z: b.z };
    });
    return best ? { index: best.index, part: best.part } : null;
  }

  /**
   * A finished run. stats: { shots, hits, headHits, kills, headKills, seconds }.
   * Score: 100 a kill, 50 more for a headshot kill, scaled a little by accuracy.
   */
  function summarizeRange(stats) {
    const s = stats && typeof stats === 'object' ? stats : {};
    const n = (v) => (isNum(v) && v > 0 ? Math.floor(v) : 0);
    const shots = n(s.shots);
    const hits = Math.min(n(s.hits), shots);
    const headHits = Math.min(n(s.headHits), hits);
    const kills = n(s.kills);
    const headKills = Math.min(n(s.headKills), kills);
    const seconds = isNum(s.seconds) && s.seconds > 0 ? s.seconds : 0;
    const accuracy = shots ? hits / shots : null;
    const hsRate = hits ? headHits / hits : null;
    const perKill = kills && seconds ? Math.round((seconds * 1000) / kills) : null;
    const score = Math.round((kills * 100 + headKills * 50) * (0.5 + 0.5 * (accuracy || 0)));
    return { shots, hits, headHits, kills, headKills, seconds, accuracy, hsRate, perKill, score };
  }

  function clamp01(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return 0;
    return n > 1 ? 1 : n;
  }

  /** "231 ms", or an en dash when there is no time. */
  function fmtMs(ms) {
    return isNum(ms) ? tr('rx.ms', { ms: round(ms) }, '{ms} ms') : '–';
  }
  /** "95%" for a 0..1 rate. */
  function fmtRate(rate) {
    return isNum(rate) ? `${Math.round(rate * 100)}%` : '–';
  }

  function emptyStore() {
    return { v: 1, best: { reaction: null, targets: null, 'rush:endless': null, 'rush:switch': null, 'rush:track': null, 'rush:micro': null }, times: { endless: 0, switch: 0, track: 0, micro: 0 }, badges: [], recent: [], sens: 1, seconds: 30, game: 'endless' };
  }

  /** Read what localStorage held. Anything odd is dropped, never trusted. */
  function parseStore(raw) {
    const out = emptyStore();
    let data = null;
    try {
      data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return out;
    }
    if (!data || typeof data !== 'object') return out;
    const best = data.best && typeof data.best === 'object' ? data.best : {};
    out.best.reaction = cleanResult('reaction', best.reaction);
    out.best.targets = cleanResult('targets', best.targets);
    for (const gm of RUSH_GAMES) {
      const b = cleanResult('rush', best['rush:' + gm]);
      out.best['rush:' + gm] = b && b.game === gm ? b : null;
    }
    if (RUSH_GAMES.includes(data.game)) out.game = data.game;
    const times = data.times && typeof data.times === 'object' ? data.times : {};
    for (const gm of RUSH_ENDLESS) if (isNum(times[gm]) && times[gm] > 0) out.times[gm] = Math.min(864e5, round(times[gm]));
    if (Array.isArray(data.badges)) out.badges = data.badges.filter((b) => b === '10min');
    if (Array.isArray(data.recent)) out.recent = data.recent.map((r) => cleanResult(r && r.mode, r)).filter(Boolean).slice(0, RECENT_MAX);
    if (isNum(data.sens)) out.sens = Math.max(0.2, Math.min(3, Math.round(data.sens * 20) / 20));
    if (data.seconds === 60) out.seconds = 60;
    return out;
  }
  function cleanResult(mode, r) {
    if (!r || typeof r !== 'object') return null;
    const at = isNum(r.at) ? r.at : 0;
    if (mode === 'targets') {
      // a range run (older "20 clicks" results have no score and are dropped)
      if (!isNum(r.score) || r.score < 0) return null;
      const rate = (v) => (isNum(v) ? Math.max(0, Math.min(1, v)) : null);
      return { mode, at, score: round(r.score), kills: isNum(r.kills) && r.kills >= 0 ? round(r.kills) : 0, accuracy: rate(r.accuracy), hsRate: rate(r.hsRate), perKill: isNum(r.perKill) && r.perKill >= 0 ? round(r.perKill) : null, seconds: r.seconds === 60 ? 60 : 30 };
    }
    if (mode === 'rush') {
      // a Neon Rush run: the time survived is the result (no score)
      if (!RUSH_GAMES.includes(r.game)) return null;
      const rate = (v) => (isNum(v) ? Math.max(0, Math.min(1, v)) : null);
      const cnt = (v) => (isNum(v) && v >= 0 ? round(v) : 0);
      const survived = Math.min(864e5, cnt(r.survived));
      if (!survived) return null;
      return { mode, at, game: r.game, survived, pops: cnt(r.pops), bestCombo: cnt(r.bestCombo), accuracy: rate(r.accuracy), perfectRate: rate(r.perfectRate) };
    }
    if (!isNum(r.average) || r.average < 0) return null;
    if (mode === 'reaction') return { mode, at, average: round(r.average), best: isNum(r.best) ? round(r.best) : null };
    return null;
  }

  /** Is result `a` better than `b` (for the same mode)? */
  function isBetter(a, b) {
    if (!a) return false;
    if (!b) return true;
    if (a.mode === 'rush') {
      // the longer time survived wins; the same time goes to the better accuracy
      if (a.survived !== b.survived) return a.survived > b.survived;
      return (a.accuracy || 0) > (b.accuracy || 0);
    }
    if (a.mode === 'targets') {
      // the higher score wins; the same score goes to the better accuracy
      if (a.score !== b.score) return a.score > b.score;
      return (a.accuracy || 0) > (b.accuracy || 0);
    }
    if (a.average !== b.average) return a.average < b.average;
    return (a.best == null ? Infinity : a.best) < (b.best == null ? Infinity : b.best);
  }

  /** Where a result's best is kept: one per test, and one per Neon Rush game. */
  function bestKey(r) {
    return r.mode === 'rush' ? 'rush:' + r.game : r.mode;
  }

  /** A finished round goes into the store: newest first, at most 20 kept, best updated. */
  function addResult(store, result) {
    const s = parseStore(store);
    const r = cleanResult(result && result.mode, result);
    if (!r) return { store: s, newBest: false };
    s.recent = [r].concat(s.recent).slice(0, RECENT_MAX);
    const key = bestKey(r);
    const newBest = isBetter(r, s.best[key]);
    if (newBest) s.best[key] = r;
    // every mode keeps the longest time survived, and the 10:00 badge
    let newBestTime = false;
    let badge = false;
    if (r.mode === 'rush' && RUSH_ENDLESS.includes(r.game) && r.survived > 0) {
      newBestTime = r.survived > (s.times[r.game] || 0);
      if (newBestTime) s.times[r.game] = r.survived;
      if (r.survived >= BADGE_MS) {
        badge = !s.badges.includes('10min');
        if (badge) s.badges.push('10min');
      }
    }
    return { store: s, newBest, newBestTime, badge };
  }

  const Scoring = {
    TRIES,
    RECENT_MAX,
    DELAY_MIN,
    DELAY_MAX,
    STORE_KEY,
    randomDelay,
    summarizeReaction,
    ratingBand,
    WEAPON,
    SHOT_MS,
    BOT_HP,
    EYE,
    RUN_SECONDS,
    BOT_KINDS,
    recoilOffset,
    spreadDeg,
    sprayIndex,
    shotDirection,
    spawnBot,
    botAt,
    hitPart,
    firstHit,
    summarizeRange,
    fmtMs,
    fmtRate,
    emptyStore,
    parseStore,
    isBetter,
    addResult,
    bestKey,
    RUSH_GAMES,
    RUSH_ENDLESS,
    BADGE_MS,
  };
  if (typeof module === 'object' && module && module.exports) module.exports = Scoring;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // ---------- the page ----------
  const UI = () => window.ScoutUI;
  let mode = 'reaction'; // 'reaction' | 'targets' (the range)
  let store = load();
  let root = null;
  const $ = {};

  // the round in progress
  let rx = null; // reaction: { phase: 'idle'|'wait'|'go'|'early'|'result'|'done', times: [], startAt, timer, last, summary, newBest }
  let rush = null; // the Range game (rush.js), once mounted
  let frame = 0; // the one pending requestAnimationFrame, if any
  let clearArmed = false;
  let clearTimer = 0;

  function load() {
    try {
      return parseStore(window.localStorage.getItem(STORE_KEY));
    } catch {
      return emptyStore();
    }
  }
  function save() {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
      /* storage full or blocked: results just aren't kept */
    }
  }

  function stopClocks() {
    if (rx && rx.timer) clearTimeout(rx.timer);
    if (rx) rx.timer = 0;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  function resetRounds() {
    stopClocks();
    if (rush) rush.stop();
    rx = { phase: 'idle', times: [], startAt: 0, timer: 0, last: null, summary: null, newBest: false };
  }
  // the page left the window: drop anything running so nothing ticks in the background
  function alive() {
    if (root && root.isConnected) return true;
    resetRounds();
    return false;
  }

  // ---------- reaction mode ----------
  function rxPress(e) {
    if (e) e.preventDefault();
    const now = performance.now();
    switch (rx.phase) {
      case 'idle':
      case 'result':
      case 'early':
        rxArm();
        break;
      case 'done':
        rx = { phase: 'idle', times: [], startAt: 0, timer: 0, last: null, summary: null, newBest: false };
        rxArm();
        break;
      case 'wait':
        // clicked before the change: this try doesn't count
        stopClocks();
        rx.phase = 'early';
        paintPad();
        break;
      case 'go': {
        if (!rx.startAt) return; // the frame with the colour hasn't been drawn yet
        const ms = now - rx.startAt;
        rx.times.push(ms);
        rx.last = ms;
        if (rx.times.length >= TRIES) {
          rx.summary = summarizeReaction(rx.times);
          rx.phase = 'done';
          const res = addResult(store, { mode: 'reaction', at: Date.now(), average: rx.summary.average, best: rx.summary.best });
          store = keepPrefs(res.store);
          rx.newBest = res.newBest;
          save();
          paintSide();
        } else {
          rx.phase = 'result';
        }
        paintPad();
        break;
      }
      default:
        break;
    }
  }
  function rxArm() {
    stopClocks();
    rx.phase = 'wait';
    rx.startAt = 0;
    paintPad();
    rx.timer = setTimeout(() => {
      rx.timer = 0;
      if (!alive() || rx.phase !== 'wait') return;
      rx.phase = 'go';
      paintPad();
      // the clock starts on the frame that shows the new colour
      frame = requestAnimationFrame((t) => {
        frame = 0;
        if (rx.phase === 'go') rx.startAt = t;
      });
    }, randomDelay(Math.random));
  }
  function keepPrefs(next) {
    next.sens = store.sens;
    next.seconds = store.seconds;
    next.game = store.game;
    return next;
  }

  /**
   * A Neon Rush stage (canvas + message layer) wired to the saved bests. The Range page
   * uses one; Live match uses another (opts.compact: no long help text or slider).
   */
  function makeRush(extra) {
    const { h } = UI();
    const canvas = h('canvas', { class: 'rx-canvas', tabindex: '-1', 'aria-label': 'Neon Rush' });
    const msg = h('div', { class: 'rx-arena-msg' });
    const arena = h('div', { class: 'rx-arena rush-arena' }, canvas, msg);
    let api = null;
    if (window.ScoutRush) {
      api = window.ScoutRush.mount(
        Object.assign(
          {
            canvas,
            msg,
            arena,
            h,
            scoring: Scoring,
            game: store.game,
            getSens: () => store.sens,
            setSens: (v) => {
              store.sens = v;
              save();
            },
            getBests: (gm) => ({ time: store.times[gm] || 0, badge: store.badges.includes('10min') }),
            onPrefs: (p) => {
              store.game = p.game;
              save();
            },
            onResult: (sum) => {
              const res = addResult(store, { mode: 'rush', at: Date.now(), ...sum });
              store = keepPrefs(res.store);
              save();
              paintSide();
              return res;
            },
          },
          extra || {}
        )
      );
    }
    return { arena, api };
  }

  // ---------- building the page ----------
  function build() {
    const { h } = UI();
    $.modeBtns = {};
    const seg = h(
      'div',
      { class: 'seg rx-seg', role: 'group', 'aria-label': tr('set.test', null, 'Test') },
      ['reaction', 'targets'].map((m) =>
        ($.modeBtns[m] = h('button', {
          class: 'seg-btn',
          type: 'button',
          text: m === 'reaction' ? tr('rx.reaction', null, 'Reaction') : tr('rx.range', null, 'Range'),
          onclick: () => setMode(m),
        }))
      )
    );

    // Reaction pad: the whole area is the button.
    $.padTitle = h('strong', { class: 'rx-pad-title' });
    $.padSub = h('span', { class: 'rx-pad-sub' });
    $.dots = h('span', { class: 'rx-dots', 'aria-hidden': 'true' });
    $.pad = h(
      'div',
      {
        class: 'rx-pad',
        role: 'button',
        tabindex: '0',
        'aria-live': 'assertive',
        onpointerdown: (e) => {
          if (e.button !== 0) return;
          rxPress(e);
        },
        onkeydown: (e) => {
          if (e.repeat) return;
          if (e.key === ' ' || e.key === 'Enter') rxPress(e);
          else if (e.key === 'Escape') {
            resetRounds();
            paintPad();
          }
        },
      },
      $.padTitle,
      $.padSub,
      $.dots
    );

    // The range: one canvas and a message layer on top of it (the game is rush.js).
    const made = makeRush();
    $.arena = made.arena;
    rush = made.api;

    $.intro = h('p', { class: 'note rx-intro' });
    $.bestBox = h('div', { class: 'rx-best' });
    $.recentList = h('div', { class: 'rx-recent' });
    $.clearBtn = h('button', { class: 'btn btn-quiet rx-clear', type: 'button', text: tr('rx.clearResults', null, 'Clear results'), onclick: clearResults });

    root = h(
      'div',
      { class: 'rx-root' },
      h('div', { class: 'section-head rx-head' }, h('h2', { text: tr('nav.reaction', null, 'Reaction test') }), seg),
      $.intro,
      $.pad,
      $.arena,
      h(
        'div',
        { class: 'rx-cols' },
        h('section', { class: 'rx-col' }, h('div', { class: 'rx-col-head' }, h('h3', { text: tr('rx.yourBest', null, 'Your best') })), $.bestBox),
        h('section', { class: 'rx-col' }, h('div', { class: 'rx-col-head' }, h('h3', { text: tr('rx.recentResults', null, 'Recent results') }), $.clearBtn), $.recentList)
      ),
      h(
        'p',
        { class: 'note rx-foot' },
        tr('rx.yourTimesIncludeYour', null, 'Your times include your screen and your mouse or keyboard: a 60 Hz screen alone can add up to 17 ms, a 144 Hz one up to 7 ms. ') +
          tr('rx.compareYourResultsWith', null, 'Compare your results with each other rather than with other sites or other PCs. Everything stays on this PC.')
      )
    );
  }

  function setMode(m) {
    if (m === mode) return;
    resetRounds();
    mode = m;
    paint();
  }

  function paint() {
    if (!root) return;
    for (const [m, b] of Object.entries($.modeBtns)) {
      b.classList.toggle('on', m === mode);
      b.setAttribute('aria-pressed', m === mode ? 'true' : 'false');
    }
    $.intro.textContent =
      mode === 'reaction'
        ? tr('rx.theBoxIsWhite', { TRIES: TRIES }, 'The box is white. When it turns green, click it or press Space as fast as you can. {TRIES} tries; clicking too soon doesn\'t count.')
        : tr('rx.neonRushEveryMode', null, 'Neon Rush: every mode is endless, and how long you last is what counts. Pop the shapes before they reach you; each kill heals a little. 10:00 is a major achievement. Hold to fire (infinite ammo). Your mouse is captured while you play; Esc frees it, R restarts.');
    $.pad.hidden = mode !== 'reaction';
    $.arena.hidden = mode !== 'targets';
    paintPad();
    paintSide();
  }

  function paintPad() {
    if (!root) return;
    const { h } = UI();
    if (mode === 'reaction') {
      const p = rx.phase;
      $.pad.dataset.phase = p;
      const tryNo = Math.min(rx.times.length + 1, TRIES);
      let title = '';
      let sub = '';
      if (p === 'idle') {
        title = tr('rx.clickToStart', null, 'Click to start');
        sub = tr('rx.orPressSpace', null, 'or press Space');
      } else if (p === 'wait') {
        title = tr('rx.waitForGreen', null, 'Wait for green…');
        sub = tr('rx.tryOf', { tryNo: tryNo, TRIES: TRIES }, 'Try {tryNo} of {TRIES}');
      } else if (p === 'go') {
        title = tr('rx.click', null, 'Click!');
        sub = '';
      } else if (p === 'early') {
        title = tr('rx.tooSoon', null, 'Too soon');
        sub = tr('rx.thatOneDoesntCount', null, 'That one doesn’t count. Click to try again.');
      } else if (p === 'result') {
        title = fmtMs(rx.last);
        sub = tr('rx.tryOfClickTo', { length: rx.times.length, TRIES: TRIES }, 'Try {length} of {TRIES} · click to keep going');
      } else if (p === 'done') {
        const band = ratingBand(rx.summary.average);
        title = tr('rx.average2', { average: fmtMs(rx.summary.average) }, '{average} average');
        sub = tr('rx.bestClickToGo', { best: fmtMs(rx.summary.best), v: band ? band.label : '', v2: rx.newBest ? tr('rx.newPersonalBest', null, ' · new personal best') : '' }, 'Best {best} · {v}{v2} · click to go again');
      }
      $.padTitle.textContent = title;
      $.padSub.textContent = sub;
      $.dots.replaceChildren(
        ...Array.from({ length: TRIES }, (_, i) => {
          const el = document.createElement('i');
          if (i < rx.times.length) el.className = 'on';
          return el;
        })
      );
      if (p !== 'idle' && document.activeElement !== $.pad) $.pad.focus({ preventScroll: true });
      return;
    }
    // the range
    if (rush) rush.paint();
  }

  const RUSH_NAMES = { get endless() { return tr('rx.endless', null, 'Endless'); }, get switch() { return tr('rx.switch', null, 'Switch'); }, get track() { return tr('rx.track', null, 'Track'); }, get micro() { return tr('rx.micro', null, 'Micro'); } };
  const fmtClock = (ms) => {
    const s = Math.max(0, Math.floor((ms || 0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  function fmtRush(r) {
    return tr('rx.killsBestStreakAccuracy', { pops: r.pops, bestCombo: r.bestCombo, accuracy: fmtRate(r.accuracy) }, '{pops} kills · best streak {bestCombo} · {accuracy} accuracy');
  }
  function fmtRun(r) {
    return tr('rx.accuracyHeadshotsPerKill', { accuracy: fmtRate(r.accuracy), hsRate: fmtRate(r.hsRate), v: r.perKill == null ? '–' : (r.perKill / 1000).toFixed(2) + ' s', seconds: r.seconds }, '{accuracy} accuracy · {hsRate} headshots · {v} per kill · {seconds} s');
  }

  function paintSide() {
    if (!root) return;
    const { h, ago } = UI();
    const br = store.best.reaction;
    const band = br ? ratingBand(br.average) : null;
    $.bestBox.replaceChildren(
      h(
        'div',
        { class: 'rx-stat' + (mode === 'reaction' ? ' rx-stat-on' : '') },
        h('span', { class: 'stat-label', text: tr('rx.reactionAverageOf', null, 'Reaction · average of 5') }),
        h('strong', { class: 'rx-stat-value', text: br ? fmtMs(br.average) : '–' }),
        h('span', { class: 'rx-stat-sub muted', text: br ? tr('rx.fastestTry', { best: fmtMs(br.best), v: band ? ' · ' + band.label : '' }, 'Fastest try {best}{v}') : tr('rx.noResultYet', null, 'No result yet') })
      ),
      ...RUSH_GAMES.map((gm) => {
        const b = store.best['rush:' + gm];
        const time = store.times[gm] || 0;
        return h(
          'div',
          { class: 'rx-stat rx-stat-' + gm + (mode === 'targets' ? ' rx-stat-on' : '') },
          h('span', { class: 'stat-label', text: tr('rx.neonRush', { v: RUSH_NAMES[gm] }, 'Neon Rush · {v}') }),
          h('strong', { class: 'rx-stat-value', text: time ? fmtClock(time) : '–' }),
          h('span', { class: 'rx-stat-sub muted', text: time ? tr('rx.bestTime', { v: b ? ' · ' + fmtRush(b) : '', v2: store.badges.includes('10min') ? tr('rx.club', null, ' · ★ 10:00 club') : '' }, 'Best time{v}{v2}') : tr('rx.noResultYet', null, 'No result yet') })
        );
      })
    );
    if (!store.recent.length) {
      $.recentList.replaceChildren(h('p', { class: 'muted rx-none', text: tr('rx.finishedRoundsShowUp', null, 'Finished rounds show up here.') }));
    } else {
      $.recentList.replaceChildren(
        ...store.recent.map((r) =>
          h(
            'div',
            { class: 'rx-row' },
            h('span', { class: 'rx-row-mode rx-mode-' + (r.mode === 'rush' ? r.game : r.mode), text: r.mode === 'reaction' ? tr('rx.reaction', null, 'Reaction') : r.mode === 'rush' ? RUSH_NAMES[r.game] : tr('rx.rangeOld', null, 'Range (old)') }),
            h('strong', { class: 'rx-row-value', text: r.mode === 'reaction' ? fmtMs(r.average) : r.mode === 'rush' ? fmtClock(r.survived) : String(r.score) }),
            h('span', { class: 'rx-row-sub muted', text: r.mode === 'reaction' ? tr('rx.best', { best: fmtMs(r.best) }, 'best {best}') : r.mode === 'rush' ? fmtRush(r) : tr('rx.down', { kills: r.kills, r: fmtRun(r) }, '{kills} down · {r}') }),
            h('span', { class: 'rx-row-when muted', text: r.at ? ago(r.at) : '' })
          )
        )
      );
    }
    $.clearBtn.hidden = !store.recent.length && !br && !RUSH_GAMES.some((gm) => store.best['rush:' + gm]);
    $.clearBtn.textContent = clearArmed ? tr('rx.pressAgainToClear', null, 'Press again to clear') : tr('rx.clearResults', null, 'Clear results');
    $.clearBtn.classList.toggle('rx-armed', clearArmed);
  }

  function clearResults() {
    if (!clearArmed) {
      clearArmed = true;
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => {
        clearArmed = false;
        clearTimer = 0;
        paintSide();
      }, 4000);
      paintSide();
      return;
    }
    clearTimeout(clearTimer);
    clearTimer = 0;
    clearArmed = false;
    store = keepPrefs(emptyStore());
    save();
    paintSide();
  }

  function view() {
    if (!UI()) return null;
    if (!root) build();
    // coming back to the page (or the window redrawing it) starts fresh
    if (!root.isConnected) resetRounds();
    paint();
    // the canvas has no size until it is in the page: draw the still picture then
    return root;
  }

  // A new language: the page is built again (app.js draws it a tick later).
  window.addEventListener('scout:lang', () => {
    resetRounds();
    root = null;
  });
  resetRounds();
  window.ScoutReaction = { view, Scoring, makeRush };
})();

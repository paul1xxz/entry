(function () {
  'use strict';
  // The "Reaction test" page. Everything happens in this window: nothing is sent
  // anywhere and nothing touches the game. app.js routes the 'reaction' view here.
  //
  //  - Reaction: the box is white; when it turns green, click or press Space. 5 tries.
  //  - Range: a first-person practice range on a canvas. You hold a rifle (automatic,
  //    25 rounds, reload, an accurate first shot, recoil that climbs) and shoot practice
  //    dummies that stand, strafe or pop up at different distances, for 30 or 60 seconds.
  //    The mouse is captured while you play (Esc lets it go and pauses).
  //    The rifle and the dummies are Scoutboard's own simple drawings.
  //
  // Times come from performance.now(). No timers or animation frames run unless a
  // round is going: a setTimeout for the random wait and one requestAnimationFrame per
  // colour change in Reaction; one requestAnimationFrame loop in Range, only while a
  // run is playing (not when idle, paused or finished).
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
    { max: 180, key: 'exceptional', label: 'Exceptional' },
    { max: 220, key: 'fast', label: 'Fast' },
    { max: 260, key: 'above', label: 'Above average' },
    { max: 310, key: 'average', label: 'Average' },
    { max: Infinity, key: 'below', label: 'Below average' },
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
    return isNum(ms) ? `${round(ms)} ms` : '–';
  }
  /** "95%" for a 0..1 rate. */
  function fmtRate(rate) {
    return isNum(rate) ? `${Math.round(rate * 100)}%` : '–';
  }

  function emptyStore() {
    return { v: 1, best: { reaction: null, targets: null }, recent: [], sens: 1, seconds: 30 };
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
    if (!isNum(r.average) || r.average < 0) return null;
    if (mode === 'reaction') return { mode, at, average: round(r.average), best: isNum(r.best) ? round(r.best) : null };
    return null;
  }

  /** Is result `a` better than `b` (for the same mode)? */
  function isBetter(a, b) {
    if (!a) return false;
    if (!b) return true;
    if (a.mode === 'targets') {
      // the higher score wins; the same score goes to the better accuracy
      if (a.score !== b.score) return a.score > b.score;
      return (a.accuracy || 0) > (b.accuracy || 0);
    }
    if (a.average !== b.average) return a.average < b.average;
    return (a.best == null ? Infinity : a.best) < (b.best == null ? Infinity : b.best);
  }

  /** A finished round goes into the store: newest first, at most 20 kept, best updated. */
  function addResult(store, result) {
    const s = parseStore(store);
    const r = cleanResult(result && result.mode, result);
    if (!r) return { store: s, newBest: false };
    s.recent = [r].concat(s.recent).slice(0, RECENT_MAX);
    const newBest = isBetter(r, s.best[r.mode]);
    if (newBest) s.best[r.mode] = r;
    return { store: s, newBest };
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
  };
  if (typeof module === 'object' && module && module.exports) module.exports = Scoring;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // ---------- the page ----------
  const UI = () => window.ScoutUI;
  const FOV = 103 * DEG; // horizontal field of view
  const SENS_BASE = 0.0011; // radians per mouse count at sensitivity 1
  const YAW_MAX = 55 * DEG;
  const PITCH_MAX = 32 * DEG;

  let mode = 'reaction'; // 'reaction' | 'targets' (the range)
  let store = load();
  let root = null;
  const $ = {};

  // the round in progress
  let rx = null; // reaction: { phase: 'idle'|'wait'|'go'|'early'|'result'|'done', times: [], startAt, timer, last, summary, newBest }
  let rg = null; // range: see newRange()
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

  function newRange() {
    return {
      phase: 'idle', // 'idle' | 'run' | 'paused' | 'done'
      seconds: store.seconds,
      left: 0, // ms left in the run
      now: 0, // the run's own clock (ms), stopped while paused
      lastFrame: 0,
      yaw: 0,
      pitch: 0,
      kick: 0, // how far the view and rifle are kicked right now (0..1)
      ammo: WEAPON.mag,
      reloadUntil: 0,
      firing: false,
      nextShotAt: 0,
      lastShotAt: null,
      spray: -1,
      flashUntil: 0,
      bots: [],
      respawns: [], // run-clock times at which a new dummy appears
      marks: [], // bullet marks and hit markers: { yaw, pitch, until, part }
      stats: { shots: 0, hits: 0, headHits: 0, kills: 0, headKills: 0 },
      locked: false,
      noLock: false, // the mouse couldn't be captured: play on without it
      summary: null,
      newBest: false,
    };
  }

  function stopClocks() {
    if (rx && rx.timer) clearTimeout(rx.timer);
    if (rx) rx.timer = 0;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  function releaseMouse() {
    try {
      if ($.canvas && document.pointerLockElement === $.canvas) document.exitPointerLock();
    } catch {
      /* nothing to release */
    }
  }
  function resetRounds() {
    stopClocks();
    releaseMouse();
    rx = { phase: 'idle', times: [], startAt: 0, timer: 0, last: null, summary: null, newBest: false };
    rg = newRange();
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
    return next;
  }

  // ---------- the range ----------
  function rgStart(seconds) {
    stopClocks();
    store.seconds = seconds === 60 ? 60 : 30;
    save();
    rg = newRange();
    rg.phase = 'run';
    rg.left = rg.seconds * 1000;
    // one of each kind to begin with, then random ones
    BOT_KINDS.forEach((k) => rg.bots.push(spawnBot(Math.random, 0, k)));
    paintPad();
    grabMouse();
    rgLoop();
  }
  function grabMouse() {
    try {
      const p = $.canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => (rg.noLock = true));
    } catch {
      rg.noLock = true;
    }
    $.canvas.focus({ preventScroll: true });
  }
  function rgLoop() {
    if (frame) cancelAnimationFrame(frame);
    rg.lastFrame = 0;
    frame = requestAnimationFrame(rgFrame);
  }
  function rgFrame(t) {
    frame = 0;
    if (!alive() || rg.phase !== 'run') return;
    const dt = rg.lastFrame ? Math.min(100, t - rg.lastFrame) : 0;
    rg.lastFrame = t;
    rg.now += dt;
    rg.left -= dt;
    // fire as many shots as are due (normally none or one a frame)
    while (rg.firing && rg.now >= rg.nextShotAt && rg.left > 0 && rgShoot()) {
      /* rgShoot moved nextShotAt on */
    }
    if (rg.reloadUntil && rg.now >= rg.reloadUntil) {
      rg.reloadUntil = 0;
      rg.ammo = WEAPON.mag;
    }
    while (rg.respawns.length && rg.respawns[0] <= rg.now) {
      rg.respawns.shift();
      rg.bots.push(spawnBot(Math.random, rg.now));
    }
    rg.kick = Math.max(0, rg.kick - dt / 140);
    rg.marks = rg.marks.filter((m) => m.until > rg.now);
    if (rg.left <= 0) {
      rgFinish();
      return;
    }
    drawRange();
    frame = requestAnimationFrame(rgFrame);
  }
  function rgShoot() {
    if (rg.reloadUntil) return false;
    if (rg.ammo <= 0) {
      rgReload();
      return false;
    }
    const n = sprayIndex(rg.spray, rg.lastShotAt, rg.now);
    rg.spray = n;
    rg.lastShotAt = rg.now;
    rg.nextShotAt = Math.max(rg.nextShotAt + SHOT_MS, rg.now + SHOT_MS / 2);
    rg.ammo -= 1;
    rg.stats.shots += 1;
    rg.kick = Math.min(1, rg.kick + 0.55);
    rg.flashUntil = rg.now + 45;
    const dir = shotDirection(rg.yaw, rg.pitch, n, Math.random);
    const hit = firstHit(dir, rg.bots, rg.now);
    rg.marks.push({ yaw: dir.yaw, pitch: dir.pitch, until: rg.now + 260, part: hit ? hit.part : null });
    if (hit) {
      const bot = rg.bots[hit.index];
      rg.stats.hits += 1;
      if (hit.part === 'head') rg.stats.headHits += 1;
      bot.hp -= WEAPON[hit.part];
      bot.hitAt = rg.now;
      if (bot.hp <= 0) {
        rg.stats.kills += 1;
        if (hit.part === 'head') rg.stats.headKills += 1;
        rg.bots.splice(hit.index, 1);
        rg.respawns.push(rg.now + 350);
      }
    }
    if (rg.ammo <= 0) rgReload();
    return true;
  }
  function rgReload() {
    if (rg.phase !== 'run' || rg.reloadUntil || rg.ammo >= WEAPON.mag) return;
    rg.reloadUntil = rg.now + WEAPON.reloadMs;
  }
  function rgPause() {
    if (rg.phase !== 'run') return;
    stopClocks();
    rg.phase = 'paused';
    rg.firing = false;
    drawRange();
    paintPad();
  }
  function rgResume() {
    if (rg.phase !== 'paused') return;
    rg.phase = 'run';
    rg.nextShotAt = rg.now;
    paintPad();
    grabMouse();
    rgLoop();
  }
  function rgFinish() {
    stopClocks();
    rg.phase = 'done';
    rg.firing = false;
    rg.left = 0;
    rg.summary = summarizeRange({ ...rg.stats, seconds: rg.seconds });
    const s = rg.summary;
    if (s.shots > 0) {
      // a run without a single shot isn't a result
      const res = addResult(store, { mode: 'targets', at: Date.now(), score: s.score, kills: s.kills, accuracy: s.accuracy, hsRate: s.hsRate, perKill: s.perKill, seconds: rg.seconds });
      store = keepPrefs(res.store);
      rg.newBest = res.newBest && s.score > 0;
      save();
    }
    releaseMouse();
    drawRange();
    paintPad();
    paintSide();
  }
  function rgMouse(e) {
    if (rg.phase !== 'run') return;
    if (!rg.locked && !rg.noLock) return; // the mouse isn't captured (yet)
    const k = SENS_BASE * store.sens;
    rg.yaw = Math.max(-YAW_MAX, Math.min(YAW_MAX, rg.yaw + (e.movementX || 0) * k));
    rg.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, rg.pitch - (e.movementY || 0) * k));
  }
  function rgLockChange() {
    if (!$.canvas) return;
    const locked = document.pointerLockElement === $.canvas;
    rg.locked = locked;
    if (!locked && rg.phase === 'run' && !rg.noLock) rgPause(); // Esc let the mouse go
  }

  // ---------- drawing the range (one canvas; called once per frame while playing) ----------
  function fitCanvas() {
    const c = $.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(200, Math.round(c.clientWidth));
    const h = Math.max(150, Math.round(c.clientHeight));
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    return { w, h, dpr };
  }
  function drawRange() {
    if (!$.canvas || !$.canvas.isConnected) return;
    const { w, h, dpr } = fitCanvas();
    const g = $.canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = w / 2;
    const cy = h / 2;
    const f = cx / Math.tan(FOV / 2);
    const yaw = rg.yaw;
    const pitch = rg.pitch + rg.kick * 0.9 * DEG; // the view kicks up a little when firing
    const cyw = Math.cos(yaw);
    const syw = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    // world (x right, y up, z forward; the eye at 0, EYE, 0) -> screen
    const P = (x, y, z) => {
      const x1 = x * cyw - z * syw;
      const z1 = x * syw + z * cyw;
      const y1 = y - EYE;
      const z2 = y1 * sp + z1 * cp;
      if (z2 < 0.2) return null;
      const y2 = y1 * cp - z1 * sp;
      const k = f / z2;
      return { x: cx + x1 * k, y: cy - y2 * k, k };
    };
    const poly = (pts, fill) => {
      if (pts.some((p) => !p)) return;
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.fillStyle = fill;
      g.fill();
    };

    // the hall: ceiling light, floor, back wall, side walls, distance lines
    const horizon = cy + f * Math.tan(pitch);
    let grad = g.createLinearGradient(0, 0, 0, Math.max(1, horizon));
    grad.addColorStop(0, '#aeb9c6');
    grad.addColorStop(1, '#d9dfe6');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    grad = g.createLinearGradient(0, horizon, 0, Math.max(horizon + 1, h));
    grad.addColorStop(0, '#8d949d');
    grad.addColorStop(1, '#5d636c');
    g.fillStyle = grad;
    g.fillRect(0, horizon, w, h - horizon);
    const BACK = 36;
    const SIDE = 17;
    const WALL = 7;
    poly([P(-SIDE, 0, BACK), P(SIDE, 0, BACK), P(SIDE, WALL, BACK), P(-SIDE, WALL, BACK)], '#c3cad3');
    poly([P(-SIDE, 0, BACK), P(SIDE, 0, BACK), P(SIDE, 1.1, BACK), P(-SIDE, 1.1, BACK)], '#3f8f8a'); // a teal band
    for (const sx of [-SIDE, SIDE]) poly([P(sx, 0, 1), P(sx, 0, BACK), P(sx, WALL, BACK), P(sx, WALL, 1)], sx < 0 ? '#b3bbc5' : '#bcc4cd');
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = '600 10px system-ui, sans-serif';
    g.textAlign = 'left';
    for (let z = 5; z <= 35; z += 5) {
      const a = P(-SIDE, 0, z);
      const b = P(SIDE, 0, z);
      if (!a || !b) continue;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
      const l = P(-3.2, 0, z);
      if (l && z % 10 === 0) g.fillText(z + ' m', l.x, l.y - 2);
    }

    // lighting: strip lights on the ceiling and the pools of light they throw on the floor
    for (let z = 4; z <= 32; z += 7) {
      const a = P(-3.5, WALL, z);
      const b = P(3.5, WALL, z);
      const c2 = P(3.5, WALL, z + 0.6);
      const d = P(-3.5, WALL, z + 0.6);
      if (a && b && c2 && d) {
        g.save();
        g.shadowColor = 'rgba(255,250,235,0.9)';
        g.shadowBlur = 18;
        poly([a, b, c2, d], '#fffdf3');
        g.restore();
      }
      const fl = P(0, 0, z + 0.3);
      if (fl) {
        const r = 5.2 * fl.k;
        const pool = g.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, r);
        pool.addColorStop(0, 'rgba(255,250,232,0.32)');
        pool.addColorStop(1, 'rgba(255,250,232,0)');
        g.fillStyle = pool;
        g.save();
        g.translate(fl.x, fl.y);
        g.scale(1, 0.28);
        g.translate(-fl.x, -fl.y);
        g.beginPath();
        g.arc(fl.x, fl.y, r, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
    // depth: a soft haze toward the back wall
    const far = P(0, 0, BACK);
    if (far) {
      const haze = g.createLinearGradient(0, far.y - 80, 0, far.y + 40);
      haze.addColorStop(0, 'rgba(214,222,232,0)');
      haze.addColorStop(0.6, 'rgba(214,222,232,0.35)');
      haze.addColorStop(1, 'rgba(214,222,232,0)');
      g.fillStyle = haze;
      g.fillRect(0, far.y - 80, w, 120);
    }

    // the dummies, far ones first
    const bots = rg.bots.slice().sort((a, b) => b.z - a.z);
    for (const b of bots) drawDummy(g, P, b, botAt(b, rg.now), horizon);

    // bullet marks (where the shots went) and hit markers
    for (const m of rg.marks) {
      const t = 30;
      const p = P(Math.sin(m.yaw) * Math.cos(m.pitch) * t, EYE + Math.sin(m.pitch) * t, Math.cos(m.yaw) * Math.cos(m.pitch) * t);
      if (!p) continue;
      const a = Math.max(0, Math.min(1, (m.until - rg.now) / 260));
      g.globalAlpha = a;
      if (m.part) {
        // hit: an X-shaped hit marker at the crosshair, plus sparks and a ring where the bullet landed
        const head = m.part === 'head';
        const grow = 1 - a; // 0 → 1 over the marker's life
        g.strokeStyle = head ? '#ff5a4f' : '#ffffff';
        g.lineWidth = 2;
        g.beginPath();
        for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          g.moveTo(cx + dx * 5, cy + dy * 5);
          g.lineTo(cx + dx * 11, cy + dy * 11);
        }
        g.stroke();
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(p.x, p.y, 4 + grow * (head ? 18 : 12), 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = head ? '#ffd2a8' : '#fff4cf';
        g.beginPath();
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2 + (m.yaw * 40) % 1;
          const r0 = 3 + grow * 6;
          const r1 = r0 + 5 + grow * (head ? 12 : 7);
          g.moveTo(p.x + Math.cos(ang) * r0, p.y + Math.sin(ang) * r0);
          g.lineTo(p.x + Math.cos(ang) * r1, p.y + Math.sin(ang) * r1);
        }
        g.stroke();
        if (head) {
          g.font = '800 13px system-ui, sans-serif';
          g.fillStyle = '#ff5a4f';
          g.textAlign = 'center';
          g.fillText('HEADSHOT', p.x, p.y - 22 - grow * 14);
          g.textAlign = 'left';
        }
      } else {
        g.fillStyle = '#2b2f36';
        g.beginPath();
        g.arc(p.x, p.y, 2, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    drawRifle(g, w, h);

    // lighting falls off toward the corners
    const vig = g.createRadialGradient(cx, cy, Math.min(w, h) * 0.35, cx, cy, Math.hypot(cx, cy));
    vig.addColorStop(0, 'rgba(10,12,18,0)');
    vig.addColorStop(1, 'rgba(10,12,18,0.38)');
    g.fillStyle = vig;
    g.fillRect(0, 0, w, h);

    // crosshair
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(cx - 9, cy - 2, 18, 4);
    g.fillRect(cx - 2, cy - 9, 4, 18);
    g.fillStyle = '#35f58a';
    g.fillRect(cx - 8, cy - 1, 16, 2);
    g.fillRect(cx - 1, cy - 8, 2, 16);

    // heads-up display
    const s = rg.stats;
    const pill = (text, x, y, align, big) => {
      g.font = `${big ? 700 : 600} ${big ? 20 : 12.5}px system-ui, sans-serif`;
      const tw = g.measureText(text).width;
      const pw = tw + (big ? 24 : 18);
      const ph = big ? 32 : 24;
      const px = align === 'center' ? x - pw / 2 : align === 'right' ? x - pw : x;
      g.fillStyle = 'rgba(16,18,24,0.62)';
      g.beginPath();
      g.roundRect(px, y, pw, ph, ph / 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(text, px + (pw - tw) / 2, y + ph / 2 + 1);
      g.textBaseline = 'alphabetic';
    };
    const secs = Math.max(0, Math.ceil(rg.left / 1000));
    pill(`0:${String(secs).padStart(2, '0')}`, cx, 12, 'center', true);
    const live = summarizeRange({ ...s, seconds: rg.seconds });
    pill(`Score ${live.score} · ${s.kills} down`, 12, 12, 'left');
    pill(`Accuracy ${fmtRate(live.accuracy)} · Headshots ${fmtRate(live.hsRate)}`, w - 12, 12, 'right');
    pill(rg.reloadUntil ? 'Reloading…' : `${rg.ammo} / ${WEAPON.mag}`, w - 12, h - 44, 'right', true);
  }

  // A simple foam training dummy on a post: Scoutboard's own drawing.
  function drawDummy(g, P, bot, at, horizon) {
    const foot = P(at.x, 0, bot.z);
    const base = P(at.x, at.lift, bot.z);
    if (!foot || !base) return;
    const k = base.k; // pixels per metre at this distance
    const x = base.x;
    const y = (m) => base.y - m * k;
    const hurt = bot.hitAt != null && rg.now - bot.hitAt < 90;
    // contact shadow on the floor
    if (at.lift > -0.2) {
      g.save();
      g.fillStyle = 'rgba(20,22,28,0.28)';
      g.beginPath();
      g.ellipse(foot.x, foot.y, 0.42 * k, 0.09 * k, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.save();
    // nothing shows below the floor line where the dummy stands (pop-up dummies rise out of a slot)
    g.beginPath();
    g.rect(0, 0, g.canvas.width, foot.y);
    g.clip();
    // a rail for the strafing dummy, a slot for the pop-up one
    g.fillStyle = 'rgba(30,34,40,0.45)';
    if (bot.kind === 'strafe') g.fillRect(foot.x - (at.x - bot.x0 + bot.amp + 0.3) * k, foot.y - 0.03 * k, (bot.amp * 2 + 0.6) * k, Math.max(1.5, 0.05 * k));
    else g.fillRect(foot.x - 0.38 * k, foot.y - 0.03 * k, 0.76 * k, Math.max(1.5, 0.05 * k));
    // post and legs block
    g.fillStyle = '#4a4f58';
    g.fillRect(x - 0.05 * k, y(0.78), 0.1 * k, 0.78 * k);
    g.fillStyle = hurt ? '#ffffff' : '#7a6a58';
    g.beginPath();
    g.roundRect(x - 0.2 * k, y(0.78), 0.4 * k, 0.5 * k, 0.06 * k);
    g.fill();
    // torso pad with a ring on the chest
    const tone = bot.kind === 'strafe' ? ['#f2a35c', '#c66a24'] : bot.kind === 'popup' ? ['#ecc95a', '#b48a1e'] : ['#efb760', '#bf7f22'];
    const tg = g.createLinearGradient(x - 0.27 * k, y(1.46), x + 0.27 * k, y(0.78));
    tg.addColorStop(0, hurt ? '#ffffff' : tone[0]);
    tg.addColorStop(1, hurt ? '#ffe9e0' : tone[1]);
    g.fillStyle = tg;
    g.beginPath();
    g.roundRect(x - 0.27 * k, y(1.46), 0.54 * k, 0.68 * k, 0.12 * k);
    g.fill();
    // shoulder pads and a soft top light
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.beginPath();
    g.roundRect(x - 0.24 * k, y(1.44), 0.48 * k, 0.12 * k, 0.06 * k);
    g.fill();
    g.fillStyle = 'rgba(60,40,20,0.18)';
    g.fillRect(x - 0.27 * k, y(0.9), 0.54 * k, 0.12 * k);
    g.strokeStyle = 'rgba(70,45,15,0.55)';
    g.lineWidth = Math.max(1, 0.03 * k);
    g.beginPath();
    g.arc(x, y(1.14), 0.13 * k, 0, Math.PI * 2);
    g.stroke();
    // head pad
    const hg = g.createRadialGradient(x - 0.05 * k, y(1.66), 0.02 * k, x, y(1.6), 0.16 * k);
    hg.addColorStop(0, hurt ? '#ffffff' : '#fff1c4');
    hg.addColorStop(1, hurt ? '#ffe1d6' : '#d8b45a');
    g.fillStyle = hg;
    g.beginPath();
    g.arc(x, y(1.6), 0.15 * k, 0, Math.PI * 2);
    g.fill();
    // neck
    g.fillStyle = '#6c5a44';
    g.fillRect(x - 0.05 * k, y(1.48), 0.1 * k, 0.04 * k);
    g.strokeStyle = 'rgba(70,45,15,0.6)';
    g.beginPath();
    g.arc(x, y(1.6), 0.07 * k, 0, Math.PI * 2);
    g.stroke();
    g.restore();
    // farther dummies fade a little into the hall's haze
    const fog = Math.max(0, Math.min(0.35, (bot.z - 8) / 50));
    if (fog > 0.01) {
      g.save();
      g.globalAlpha = fog;
      g.fillStyle = '#d6dde6';
      g.beginPath();
      g.roundRect(x - 0.3 * k, y(1.78), 0.6 * k, Math.max(0, foot.y - y(1.78)), 0.1 * k);
      g.fill();
      g.restore();
    }
    // health bar once hurt
    if (bot.hp < BOT_HP && at.lift > -0.3) {
      const bw = Math.max(18, 0.6 * k);
      g.fillStyle = 'rgba(16,18,24,0.6)';
      g.fillRect(x - bw / 2, y(1.95), bw, 4);
      g.fillStyle = '#35f58a';
      g.fillRect(x - bw / 2, y(1.95), (bw * Math.max(0, bot.hp)) / BOT_HP, 4);
    }
    void horizon;
  }

  // A plain first-person rifle, bottom right: Scoutboard's own drawing (no game model).
  function drawRifle(g, w, h) {
    const u = Math.min(w / 900, h / 420) * 1.05; // drawing scale
    let dip = 0;
    if (rg.reloadUntil) {
      const p = 1 - (rg.reloadUntil - rg.now) / WEAPON.reloadMs;
      dip = Math.sin(Math.min(1, Math.max(0, p)) * Math.PI) * 120;
    }
    g.save();
    g.translate(w - 250 * u + rg.kick * 5 * u, h - 150 * u + (rg.kick * 12 + dip) * u);
    g.scale(u, u);
    const shape = (pts, fill) => {
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.fillStyle = fill;
      g.fill();
    };
    // muzzle flash
    if (rg.flashUntil > rg.now) {
      g.fillStyle = 'rgba(255,214,120,0.9)';
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const r = i % 2 ? 9 : 24;
        g.lineTo(-52 + Math.cos(a) * r, -18 + Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
    }
    shape([[-50, -24], [-10, -14], [-6, -2], [-48, -12]], '#2a2d33'); // barrel
    shape([[-58, -27], [-46, -24], [-44, -10], [-56, -13]], '#1c1e22'); // muzzle
    shape([[-14, -34], [-6, -32], [-4, -14], [-12, -16]], '#1c1e22'); // front sight
    const body = g.createLinearGradient(-12, -16, 120, 110);
    body.addColorStop(0, '#5d6570');
    body.addColorStop(0.55, '#454b54');
    body.addColorStop(1, '#2e3238');
    shape([[-12, -16], [110, 26], [150, 110], [60, 110], [-8, 2]], body); // handguard and body
    shape([[-12, -16], [110, 26], [116, 38], [-9, -6]], '#6a727d'); // top rail highlight
    // rail notches and vents: small details catch the light
    g.fillStyle = 'rgba(20,22,26,0.55)';
    for (let i = 0; i < 6; i++) {
      const t = i / 6;
      const x0 = -6 + t * 100;
      const y0 = -10 + t * 34;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x0 + 9, y0 + 3);
      g.lineTo(x0 + 9, y0 + 6);
      g.lineTo(x0, y0 + 3);
      g.closePath();
      g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(-8, 2);
    g.lineTo(60, 110);
    g.stroke();
    shape([[40, 4], [78, 16], [82, 30], [44, 18]], '#2a2d33'); // rear sight block
    shape([[48, 6], [56, 9], [57, 13], [49, 10]], '#57d6c3'); // a small teal sight dot
    shape([[70, 74], [112, 60], [150, 150], [96, 150]], '#30343b'); // magazine
    shape([[150, 110], [260, 150], [250, 150], [60, 150], [60, 110]], '#3c424b'); // stock side
    // gloved hand on the handguard
    const glove = g.createLinearGradient(0, 30, 70, 150);
    glove.addColorStop(0, '#3f8f89');
    glove.addColorStop(1, '#22514e');
    shape([[18, 30], [62, 44], [74, 80], [52, 150], [-10, 150], [0, 70]], glove);
    shape([[18, 30], [62, 44], [60, 56], [14, 42]], '#4ea59e');
    // fingers wrapped over the handguard
    g.strokeStyle = 'rgba(15,40,38,0.55)';
    g.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      g.moveTo(22 + i * 13, 34 + i * 4);
      g.lineTo(18 + i * 13, 52 + i * 4);
      g.stroke();
    }
    g.restore();
  }

  // ---------- building the page ----------
  function build() {
    const { h } = UI();
    $.modeBtns = {};
    const seg = h(
      'div',
      { class: 'seg rx-seg', role: 'group', 'aria-label': 'Test' },
      ['reaction', 'targets'].map((m) =>
        ($.modeBtns[m] = h('button', {
          class: 'seg-btn',
          type: 'button',
          text: m === 'reaction' ? 'Reaction' : 'Range',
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

    // The range: one canvas and a message layer on top of it.
    $.canvas = h('canvas', { class: 'rx-canvas', tabindex: '-1', 'aria-label': 'Practice range' });
    $.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || rg.phase !== 'run') return;
      e.preventDefault();
      if (!rg.locked && !rg.noLock) grabMouse();
      rg.firing = true;
      rg.nextShotAt = Math.max(rg.nextShotAt, rg.now);
    });
    $.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    $.onMove = (e) => rgMouse(e);
    $.onUp = (e) => {
      if (e.button === 0) rg.firing = false;
    };
    $.onKey = (e) => {
      if (mode !== 'targets' || !root || !root.isConnected) return;
      if (rg.phase === 'run' && (e.key === 'r' || e.key === 'R') && !e.repeat) rgReload();
      else if (rg.phase === 'run' && e.key === 'Escape') rgPause(); // also when the mouse wasn't captured
    };
    document.addEventListener('mousemove', $.onMove);
    document.addEventListener('mouseup', $.onUp);
    document.addEventListener('keydown', $.onKey);
    document.addEventListener('pointerlockchange', rgLockChange);
    document.addEventListener('pointerlockerror', () => {
      rg.noLock = true;
    });
    window.addEventListener('blur', () => rgPause());
    $.arenaMsg = h('div', { class: 'rx-arena-msg' });
    $.arena = h('div', { class: 'rx-arena' }, $.canvas, $.arenaMsg);

    $.intro = h('p', { class: 'note rx-intro' });
    $.bestBox = h('div', { class: 'rx-best' });
    $.recentList = h('div', { class: 'rx-recent' });
    $.clearBtn = h('button', { class: 'btn btn-quiet rx-clear', type: 'button', text: 'Clear results', onclick: clearResults });

    root = h(
      'div',
      { class: 'rx-root' },
      h('div', { class: 'section-head rx-head' }, h('h2', { text: 'Reaction test' }), seg),
      $.intro,
      $.pad,
      $.arena,
      h(
        'div',
        { class: 'rx-cols' },
        h('section', { class: 'rx-col' }, h('div', { class: 'rx-col-head' }, h('h3', { text: 'Your best' })), $.bestBox),
        h('section', { class: 'rx-col' }, h('div', { class: 'rx-col-head' }, h('h3', { text: 'Recent results' }), $.clearBtn), $.recentList)
      ),
      h(
        'p',
        { class: 'note rx-foot' },
        'Your times include your screen and your mouse or keyboard: a 60 Hz screen alone can add up to 17 ms, a 144 Hz one up to 7 ms. ' +
          'Compare your results with each other rather than with other sites or other PCs. Everything stays on this PC.'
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
        ? `The box is white. When it turns green, click it or press Space as fast as you can. ${TRIES} tries; clicking too soon doesn't count.`
        : `Shoot the practice dummies. Hold the mouse button to fire, R reloads (${WEAPON.mag} rounds). The first shot is accurate; a long spray climbs. A headshot takes a dummy down at once. Esc pauses and frees the mouse.`;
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
        title = 'Click to start';
        sub = 'or press Space';
      } else if (p === 'wait') {
        title = 'Wait for green…';
        sub = `Try ${tryNo} of ${TRIES}`;
      } else if (p === 'go') {
        title = 'Click!';
        sub = '';
      } else if (p === 'early') {
        title = 'Too soon';
        sub = 'That one doesn’t count. Click to try again.';
      } else if (p === 'result') {
        title = fmtMs(rx.last);
        sub = `Try ${rx.times.length} of ${TRIES} · click to keep going`;
      } else if (p === 'done') {
        const band = ratingBand(rx.summary.average);
        title = `${fmtMs(rx.summary.average)} average`;
        sub = `Best ${fmtMs(rx.summary.best)} · ${band ? band.label : ''}${rx.newBest ? ' · new personal best' : ''} · click to go again`;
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
    const p = rg.phase;
    $.arena.dataset.phase = p;
    $.arenaMsg.replaceChildren();
    const startBtns = (label) =>
      h(
        'div',
        { class: 'rx-start' },
        RUN_SECONDS.map((sec) => h('button', { class: 'btn' + (sec === store.seconds ? '' : ' btn-quiet'), type: 'button', 'data-seconds': sec, text: `${label} · ${sec} seconds`, onclick: () => rgStart(sec) }))
      );
    if (p === 'idle') {
      const out = h('output', { class: 'rx-sens-val', text: store.sens.toFixed(2) });
      const sens = h('input', { type: 'range', min: '0.2', max: '3', step: '0.05', value: String(store.sens), id: 'rx-sens', 'aria-label': 'Mouse sensitivity' });
      sens.addEventListener('input', () => {
        store.sens = Math.max(0.2, Math.min(3, Number(sens.value) || 1));
        out.textContent = store.sens.toFixed(2);
        save();
      });
      $.arenaMsg.append(
        h('strong', { class: 'rx-pad-title', text: 'Practice range' }),
        h('span', { class: 'rx-pad-sub', text: 'Dummies stand, strafe and pop up at 5 to 22 metres. Your mouse is captured while you play; Esc frees it.' }),
        startBtns('Start'),
        h('label', { class: 'rx-sens', for: 'rx-sens' }, h('span', { text: 'Mouse sensitivity' }), sens, out)
      );
    } else if (p === 'paused') {
      $.arenaMsg.append(
        h('strong', { class: 'rx-pad-title', text: 'Paused' }),
        h('span', { class: 'rx-pad-sub', text: `${Math.ceil(rg.left / 1000)} seconds left. The clock is stopped.` }),
        h('div', { class: 'rx-start' }, h('button', { class: 'btn', type: 'button', 'data-act': 'resume', text: 'Keep going', onclick: rgResume }), h('button', { class: 'btn btn-quiet', type: 'button', 'data-act': 'stop', text: 'Stop', onclick: () => { resetRounds(); paintPad(); } }))
      );
    } else if (p === 'done') {
      const s = rg.summary;
      $.arenaMsg.append(
        h('strong', { class: 'rx-pad-title', text: `Score ${s.score}${rg.newBest ? ' · new personal best' : ''}` }),
        h(
          'div',
          { class: 'rx-tiles' },
          [
            ['Dummies down', String(s.kills)],
            ['Accuracy', fmtRate(s.accuracy)],
            ['Headshots', fmtRate(s.hsRate)],
            ['Time per kill', s.perKill == null ? '–' : (s.perKill / 1000).toFixed(2) + ' s'],
          ].map(([k, v]) => h('div', { class: 'rx-tile' }, h('span', { text: k }), h('strong', { text: v })))
        ),
        startBtns('Go again')
      );
    }
    if (p === 'idle' || p === 'done' || p === 'paused') drawRange(); // one still picture behind the message
  }

  function fmtRun(r) {
    return `${fmtRate(r.accuracy)} accuracy · ${fmtRate(r.hsRate)} headshots · ${r.perKill == null ? '–' : (r.perKill / 1000).toFixed(2) + ' s'} per kill · ${r.seconds} s`;
  }

  function paintSide() {
    if (!root) return;
    const { h, ago } = UI();
    const br = store.best.reaction;
    const bt = store.best.targets;
    const band = br ? ratingBand(br.average) : null;
    $.bestBox.replaceChildren(
      h(
        'div',
        { class: 'rx-stat' + (mode === 'reaction' ? ' rx-stat-on' : '') },
        h('span', { class: 'stat-label', text: 'Reaction · average of 5' }),
        h('strong', { class: 'rx-stat-value', text: br ? fmtMs(br.average) : '–' }),
        h('span', { class: 'rx-stat-sub muted', text: br ? `Fastest try ${fmtMs(br.best)}${band ? ' · ' + band.label : ''}` : 'No result yet' })
      ),
      h(
        'div',
        { class: 'rx-stat' + (mode === 'targets' ? ' rx-stat-on' : '') },
        h('span', { class: 'stat-label', text: 'Range · best score' }),
        h('strong', { class: 'rx-stat-value', text: bt ? String(bt.score) : '–' }),
        h('span', { class: 'rx-stat-sub muted', text: bt ? `${bt.kills} down · ${fmtRun(bt)}` : 'No result yet' })
      )
    );
    if (!store.recent.length) {
      $.recentList.replaceChildren(h('p', { class: 'muted rx-none', text: 'Finished rounds show up here.' }));
    } else {
      $.recentList.replaceChildren(
        ...store.recent.map((r) =>
          h(
            'div',
            { class: 'rx-row' },
            h('span', { class: 'rx-row-mode', text: r.mode === 'reaction' ? 'Reaction' : 'Range' }),
            h('strong', { class: 'rx-row-value', text: r.mode === 'reaction' ? fmtMs(r.average) : String(r.score) }),
            h('span', { class: 'rx-row-sub muted', text: r.mode === 'reaction' ? `best ${fmtMs(r.best)}` : `${r.kills} down · ${fmtRun(r)}`, title: r.mode === 'reaction' ? '' : fmtRun(r) }),
            h('span', { class: 'rx-row-when muted', text: r.at ? ago(r.at) : '' })
          )
        )
      );
    }
    $.clearBtn.hidden = !store.recent.length && !br && !bt;
    $.clearBtn.textContent = clearArmed ? 'Press again to clear' : 'Clear results';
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
    if (mode === 'targets') requestAnimationFrame(() => rg.phase !== 'run' && drawRange());
    return root;
  }

  resetRounds();
  window.ScoutReaction = { view, Scoring };
})();

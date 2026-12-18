(() => {
  'use strict';
  const trParts = (k, els, fb) => { const s = tr(k, null, fb); const out = []; let last = 0; s.replace(/\{(\w+)\}/g, (m, name, at) => { out.push(s.slice(last, at), els[name] != null ? els[name] : m); last = at + m.length; return m; }); out.push(s.slice(last)); return out.filter((x) => x !== ''); };
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const loc = () => (typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.locale ? window.ScoutI18n.locale() : undefined);
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  // The "Dodge log" page: your queue restrictions (the short wait after a dodge, for
  // any queue and for Competitive), and every time agent select ended
  // without a match starting (you pressed Dodge, closed the game, or someone else
  // left), with how your rating moved, plus matches that ended by a remake.
  // app.js routes the 'dodgelog' view here.
  //
  // Reads with dodgeLog() and clears with clearDodgeLog(); nothing polls. The list is
  // read again when you come to the page, when a match phase changes while it is open,
  // and when a queue restriction runs out. Its countdowns use app.js's one clock
  // (.countdown[data-ends]), which only runs while the window can be seen.
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const NOT_LOADED = () => (tr('dl.theDodgeLogDidnt', null, 'The dodge log didn’t load. Restart Entry to try again.'));

  const S = {
    data: null, // { items, delays: { all: endsAt|null, competitive: endsAt|null }, checkedAt }
    loading: false,
    error: null,
    seq: 0,
    busy: false,
    notice: null,
    phase: null, // the match phase the list was read in
  };

  const str = (v) => (typeof v === 'string' ? v : '');
  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  function cleanItem(x) {
    if (!x || typeof x !== 'object') return null;
    const at = numOrNull(x.at);
    if (!at) return null;
    return {
      id: str(x.id) || String(at),
      at,
      how: x.how === 'button' ? 'button' : x.how === 'remake' ? 'remake' : 'agent-select-ended',
      map: str(x.map),
      mode: str(x.mode),
      rrChange: numOrNull(x.rrChange),
      likelyYou: x.likelyYou === true ? true : x.likelyYou === false ? false : null,
    };
  }

  // Only the short matchmaking queue delays matter here: the few minutes you have to
  // wait after a dodge before the Play button lets you queue again. Every other kind
  // of penalty (RR, Premier, bans, warnings) is left off this page.
  const QUEUES = [
    { key: 'all', get label() { return tr('dl.anyQueue', null, 'Any queue'); }, get hint() { return tr('dl.unratedSwiftplaySpikeRush', null, 'Unrated, Swiftplay, Spike Rush and every other queue'); } },
    { key: 'competitive', get label() { return tr('app.competitive', null, 'Competitive'); }, get hint() { return tr('dl.rankedGamesOnly', null, 'Ranked games only'); } },
  ];
  /** { queue: 'all'|'competitive', endsAt } from the new queueDelays list. */
  function cleanDelay(x) {
    if (!x || typeof x !== 'object') return null;
    const q = typeof x.queue === 'string' ? x.queue.toLowerCase() : '';
    const queue = q === 'competitive' || q === 'ranked' ? 'competitive' : q === 'all' || q === 'any' || q === '' ? 'all' : null;
    const endsAt = numOrNull(x.endsAt);
    return queue && endsAt ? { queue, endsAt } : null;
  }
  /** Older answers only have penalties[]: a timed queue penalty counts, nothing else. */
  function delayFromPenalty(p) {
    if (!p || typeof p !== 'object') return null;
    const endsAt = numOrNull(p.endsAt);
    if (!endsAt) return null;
    if (p.kind === 'queue') return { queue: 'all', endsAt };
    if (p.kind === 'ranked') return { queue: 'competitive', endsAt };
    return null;
  }
  /** The longest running delay per queue (a delay on every queue holds Competitive too). */
  function delaysFrom(r, now) {
    const raw = Array.isArray(r.queueDelays) ? r.queueDelays.map(cleanDelay) : Array.isArray(r.penalties) ? r.penalties.map(delayFromPenalty) : [];
    const out = { all: null, competitive: null };
    for (const d of raw) if (d && d.endsAt > now && (!out[d.queue] || d.endsAt > out[d.queue])) out[d.queue] = d.endsAt;
    return out;
  }

  /** { games, dodges, remakes } for "in your last 10 games", or null when the main process didn't count. */
  function cleanLast(r) {
    const l = [r.lastGames, r.last10, r.recent].find((x) => x && typeof x === 'object');
    if (!l) return null;
    const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
    const dodges = int(l.dodges);
    const remakes = int(l.remakes);
    if (dodges == null && remakes == null) return null;
    return { games: int(l.games) || 10, dodges, remakes };
  }
  /** "Last dodge RR loss": { rr (negative), at, gamesAgo|null }, or null. */
  function cleanLoss(v) {
    if (!v || typeof v !== 'object' || !Number.isInteger(v.rr) || v.rr >= 0) return null;
    return { rr: v.rr, at: numOrNull(v.at), gamesAgo: Number.isInteger(v.gamesAgo) && v.gamesAgo >= 0 ? v.gamesAgo : null };
  }
  /** Last-10 counts: yellow at 2, red at 3. */
  const levelCls = (n) => (n == null || n < 2 ? null : n >= 3 ? 'dl-count-bad' : 'dl-count-warn');
  /**
   * The projected next penalty, only when the main process sends one (it does so only
   * with a credible, recent public description of the escalation): a sentence, or
   * { text, source?, asOf? }. Nothing is ever worked out here.
   */
  function cleanProjection(v) {
    const o = typeof v === 'string' ? { text: v } : v && typeof v === 'object' ? v : null;
    const text = o ? str(o.text || o.next || o.label).trim().slice(0, 120) : '';
    if (!text) return null;
    return { text: text.replace(/^next dodge:\s*/i, '').replace(/[.]$/, ''), source: str(o.source).trim().slice(0, 80) || null, asOf: numOrNull(o.asOf) };
  }

  function failText(r) {
    if (r && r.code === 'MISSING') return NOT_LOADED();
    if (r && typeof r.message === 'string' && r.message.trim()) {
      const m = kn(r.message.trim());
      return /[.!?]$/.test(m) ? m : m + '.';
    }
    return tr('dl.couldntReadTheDodge', null, 'Couldn’t read the dodge log. Try again.');
  }

  async function call(name) {
    if (typeof api[name] !== 'function') return { ok: false, code: 'MISSING' };
    try {
      const r = await api[name]();
      return r && typeof r === 'object' ? r : { ok: false, code: 'ERROR' };
    } catch {
      return { ok: false, code: 'ERROR' };
    }
  }

  const currentSnap = () => {
    const ui = UI();
    return ui && typeof ui.snap === 'function' ? ui.snap() : null;
  };
  const phaseOf = (snap) => (snap && snap.status === 'connected' && snap.live && snap.live.phase) || 'none';

  // ---------- loading ----------
  let expiry = null; // one timer, set only while a queue restriction is running
  function watchExpiry() {
    if (expiry !== null) clearTimeout(expiry);
    expiry = null;
    const ends = S.data ? [S.data.delays.all, S.data.delays.competitive].filter((t) => t && t > Date.now()) : [];
    if (!ends.length) return;
    const wait = Math.min(...ends) - Date.now() + 1500;
    if (wait > 2 ** 31 - 1) return;
    expiry = setTimeout(() => {
      expiry = null;
      if (root && root.isConnected) load();
    }, wait);
  }

  async function load() {
    const seq = ++S.seq;
    S.loading = true;
    S.phase = phaseOf(currentSnap());
    const r = await call('dodgeLog');
    if (seq !== S.seq) return;
    S.loading = false;
    if (r.ok) {
      const now = Date.now();
      S.data = {
        items: (Array.isArray(r.items) ? r.items : []).map(cleanItem).filter(Boolean).sort((a, b) => b.at - a.at),
        delays: delaysFrom(r, now),
        last: cleanLast(r),
        loss: cleanLoss(r.lastLoss),
        projection: cleanProjection(r.projection),
        checkedAt: numOrNull(r.checkedAt),
      };
      S.error = null;
    } else if (S.data === null) {
      S.error = failText(r);
    } else {
      say('bad', failText(r));
    }
    watchExpiry();
    refresh();
  }

  // A dodge is noticed when agent select ends: read the list again when the phase changes.
  if (typeof api.onSnapshot === 'function') {
    api.onSnapshot((snap) => {
      if (!root || !root.isConnected || S.loading || S.busy) return;
      const phase = phaseOf(snap);
      if (phase !== S.phase) load();
    });
  }

  function say(tone, text) {
    S.notice = text ? { tone, text } : null;
  }

  async function clearLog() {
    if (S.busy) return;
    S.busy = true;
    paint();
    const r = await call('clearDodgeLog');
    S.busy = false;
    if (r.ok) {
      if (S.data) S.data.items = [];
      say('ok', tr('dl.theDodgeLogIs', null, 'The dodge log is empty now.'));
      await load();
    } else {
      say('bad', r.code === 'MISSING' || (typeof r.message === 'string' && r.message.trim()) ? failText(r) : tr('dl.couldntClearTheDodge', null, 'Couldn’t clear the dodge log. Try again.'));
      refresh();
    }
  }

  // ---------- pieces ----------
  /**
   * "Can you queue right now?": one line for any queue and one for Competitive,
   * each with the time left on a running delay.
   */
  function penaltyBlock() {
    const { h, ago, countdown } = UI();
    const d = S.data;
    const checked = d.checkedAt ? h('span', { class: 'muted dl-checked', title: new Date(d.checkedAt).toLocaleString(loc()), text: Date.now() - d.checkedAt < 60 * 1000 ? tr('dl.checkedJustNow', null, 'Checked just now') : tr('dl.checked', { checkedAt: ago(d.checkedAt) }, 'Checked {checkedAt}') }) : null;
    const snap = currentSnap();
    const online = !!(snap && snap.status === 'connected');
    const now = Date.now();
    const all = d.delays.all && d.delays.all > now ? d.delays.all : null;
    // a delay on every queue holds Competitive back too
    const comp = Math.max(all || 0, d.delays.competitive && d.delays.competitive > now ? d.delays.competitive : 0) || null;
    const anyOn = !!(all || comp);
    if (!anyOn && (!online || !d.checkedAt)) {
      // Delays are read from the Riot Client: without it, "none" would be a guess.
      return h(
        'div',
        { class: 'dl-pen dl-pen-unknown' },
        h('div', { class: 'dl-pen-top' }, h('span', { class: 'dl-pen-dot', 'aria-hidden': 'true' }), h('strong', { text: tr('dl.queueRestrictionsCantBe', null, 'Queue restrictions can’t be checked right now') })),
        h('span', { class: 'muted', text: tr('dl.openTheRiotClient', null, 'Open the Riot Client and sign in, then press Check again.') })
      );
    }
    const line = (q, endsAt) => {
      const on = !!endsAt;
      return h(
        'li',
        { class: 'dl-q' + (on ? ' dl-q-on' : ' dl-q-off') },
        h('span', { class: 'dl-pen-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'dl-q-name', title: q.hint, text: q.label }),
        on
          ? h('span', { class: 'dl-q-state' }, ...(window.ScoutI18n ? trParts('dl.restrictedLeft', { time: h('span', { class: 'countdown dl-q-left', 'data-ends': String(endsAt), text: countdown(endsAt - Date.now()) }) }, 'Restricted · {time} left') : []))
          : h('span', { class: 'dl-q-state', text: tr('dl.youCanQueue', null, 'You can queue') })
      );
    };
    return h(
      'div',
      { class: 'dl-pen ' + (anyOn ? 'dl-pen-on' : 'dl-pen-none'), role: 'status' },
      h('div', { class: 'dl-pen-top' }, h('strong', { text: anyOn ? tr('dl.queueRestrictionRunning', null, 'Queue restriction running') : tr('dl.noQueueRestriction', null, 'No queue restriction') }), checked),
      h('ul', { class: 'dl-pen-list', 'aria-label': tr('dl.queueRestrictions', null, 'Queue restrictions') }, line(QUEUES[0], all), line(QUEUES[1], comp)),
      h('p', { class: 'muted dl-pen-note', text: tr('dl.theShortWaitUsually', null, 'The short wait (usually a few minutes) you get after a dodge, the same one the Play button shows.') }),
      d.projection
        ? h(
            'p',
            { class: 'dl-proj', title: [d.projection.source ? tr('dl.from', { source: d.projection.source }, 'From {source}') : null, d.projection.asOf ? tr('dl.asOf', { asOf: UI().fmtDate(d.projection.asOf) }, 'as of {asOf}') : null].filter(Boolean).join(', ') || null },
            h('span', { class: 'dl-proj-label', text: tr('dl.nextDodge', null, 'Next dodge') }),
            h('span', { class: 'dl-proj-text', text: d.projection.text }),
            h('span', { class: 'muted dl-proj-note', text: tr('dl.anEstimateRiotDoesnt', null, 'An estimate: Riot doesn’t publish the exact steps.') })
          )
        : null
    );
  }

  function summary() {
    const { h } = UI();
    const last = S.data.last;
    const loss = S.data.loss;
    const tile = (label, value, cls, title) => h('div', { class: 'stat', title }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'stat-value' + (cls ? ' ' + cls : ''), text: value }));
    const n = last ? last.games : 10;
    const count = (v) => (v == null ? '–' : String(v));
    const unknown = last ? null : tr('dl.countedFromYourMatch', null, 'Counted from your match history, which couldn’t be read right now');
    return h(
      'div',
      { class: 'stats dl-stats' },
      tile(tr('dl.dodgesInYourLast', { n: n }, 'Dodges in your last {n} games'), count(last && last.dodges), levelCls(last && last.dodges), unknown || tr('dl.agentSelectsThatEnded', { n: n }, 'Agent selects that ended without a match since the oldest of your last {n} games. Yellow at 2, red at 3.')),
      tile(tr('dl.remakesInYourLast', { n: n }, 'Remakes in your last {n} games'), count(last && last.remakes), levelCls(last && last.remakes), unknown || tr('dl.howManyOfYour', { n: n }, 'How many of your last {n} games ended by a remake vote (read from your match history). Yellow at 2, red at 3.')),
      tile(
        tr('dl.lastDodgeRrLoss', null, 'Last dodge RR loss'),
        loss ? tr('dl.rr', { v: -loss.rr }, '−{v} RR') + (loss.gamesAgo != null ? (loss.gamesAgo === 1 ? tr('dl.oneGameAgo', null, ', 1 game ago') : tr('dl.gamesAgo', { n: loss.gamesAgo }, ', {n} games ago')) : '') : tr('dl.none', null, 'None'),
        loss ? 'down' : null,
        tr('dl.theNewestDodgeIn', null, 'The newest dodge in this log that cost you RR, and how many games you have played since')
      )
    );
  }

  function whoText(v) {
    if (v === true) return [tr('dl.probablyYou', null, 'Probably you'), 'dl-who-you'];
    if (v === false) return [tr('dl.someoneElse', null, 'Someone else'), 'dl-who-other'];
    return [tr('dl.notSure', null, 'Not sure'), 'dl-who-unsure'];
  }

  function itemRow(x) {
    const { h, fmtDate } = UI();
    const d = new Date(x.at);
    const time = d.toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' });
    const sameDay = new Date().toDateString() === d.toDateString();
    const remake = x.how === 'remake';
    const [who, whoCls] = remake ? [tr('dl.remakeVote', null, 'Remake vote'), 'dl-who-other'] : whoText(x.likelyYou);
    const rr = x.rrChange;
    return h(
      'div',
      { class: 'dl-row' + (remake ? ' dl-row-remake' : ''), role: 'row' },
      h('div', { class: 'dl-cell', role: 'cell', title: d.toLocaleString(loc()) }, h('span', { class: 'dl-time', text: sameDay ? tr('dl.today', { time: time }, 'Today, {time}') : `${fmtDate(x.at)}, ${time}` })),
      h('div', { class: 'dl-cell', role: 'cell' }, h('span', { class: 'dl-map', text: x.map || tr('page.unknownMap', null, 'Unknown map') }), x.mode ? h('span', { class: 'muted dl-mode', text: kn(x.mode) }) : null),
      h('div', { class: 'dl-cell', role: 'cell' }, remake ? h('span', { class: 'badge dl-remake', title: tr('dl.theMatchEndedEarly', null, 'The match ended early by a remake vote'), text: tr('dl.remake', null, 'Remake') }) : x.how === 'button' ? tr('dl.dodgeButton', null, 'Dodge button') : tr('dl.agentSelectEnded', null, 'Agent select ended')),
      h(
        'div',
        { class: 'dl-cell dl-num', role: 'cell' },
        rr == null ? h('span', { class: 'muted', title: remake ? tr('dl.aRemakeDoesntChange', null, 'A remake doesn’t change your rating') : tr('dl.yourRatingWasntRead', null, 'Your rating wasn’t read again afterwards'), text: '–' }) : h('span', { class: 'delta ' + (rr < 0 ? 'down' : rr > 0 ? 'up' : 'dl-flat'), text: rr > 0 ? `+${rr}` : rr < 0 ? `−${-rr}` : '0' })
      ),
      h('div', { class: 'dl-cell', role: 'cell' }, h('span', { class: 'dl-who ' + whoCls, text: who }))
    );
  }

  function clearButton() {
    const { h } = UI();
    const label = tr('dl.clearLog', null, 'Clear log');
    const btn = h('button', { class: 'btn btn-quiet dl-clear', type: 'button', 'data-fk': 'clear', disabled: S.busy || !S.data || !S.data.items.length, text: label });
    const disarm = () => {
      if (!btn.classList.contains('dl-armed')) return;
      btn.classList.remove('dl-armed');
      btn.textContent = label;
    };
    btn.addEventListener('click', () => {
      if (btn.classList.contains('dl-armed')) clearLog();
      else {
        btn.classList.add('dl-armed');
        btn.textContent = tr('dl.clickAgainToClear', null, 'Click again to clear');
      }
    });
    btn.addEventListener('blur', disarm);
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') disarm();
    });
    return btn;
  }

  function bodyKids() {
    const { h } = UI();
    if (S.data === null) {
      if (S.error) {
        return [
          h(
            'div',
            { class: 'dl-state dl-state-error', role: 'alert' },
            h('strong', { text: tr('dl.couldntLoadTheDodge', null, 'Couldn’t load the dodge log') }),
            h('p', { text: S.error }),
            h('button', {
              class: 'btn btn-quiet',
              type: 'button',
              text: tr('ac.tryAgain', null, 'Try again'),
              onclick: () => {
                S.error = null;
                load();
                paint();
              },
            })
          ),
        ];
      }
      return [h('div', { class: 'dl-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: tr('dl.loadingTheDodgeLog', null, 'Loading the dodge log…') }))];
    }
    const kids = [penaltyBlock(), summary()];
    kids.push(h('div', { class: 'dl-sub' }, h('h3', { text: tr('page.dodgesRemakes', null, 'Dodges and remakes') }), S.data.items.length ? h('span', { class: 'muted', text: String(S.data.items.length) }) : null, clearButton()));
    if (S.notice) kids.push(h('p', { class: 'dl-notice dl-notice-' + S.notice.tone, role: 'status', text: S.notice.text }));
    if (!S.data.items.length) {
      kids.push(h('p', { class: 'dl-empty muted', text: tr('dl.nothingHereForThis', null, 'Nothing here for this account yet. When agent select ends without the match starting, it is added here by itself, with how your rating moved. Remakes are read from your match history. Entries are kept for 30 days.') }));
    } else {
      kids.push(
        h(
          'div',
          { class: 'dl-table', role: 'table', 'aria-label': tr('page.dodgesRemakes', null, 'Dodges and remakes') },
          h(
            'div',
            { class: 'dl-row dl-head', role: 'row' },
            [tr('dl.when', null, 'When'), tr('bd.map', null, 'Map'), tr('dl.whatHappened', null, 'What happened'), 'RR', tr('dl.whoDodged', null, 'Who dodged')].map((t, i) => h('div', { class: 'dl-cell' + (i === 3 ? ' dl-num' : ''), role: 'columnheader', text: t }))
          ),
          S.data.items.map(itemRow)
        )
      );
    }
    kids.push(h('p', { class: 'note', text: tr('dl.rrChangeIsYour', null, 'RR change is your rating before and after; Riot doesn’t say who dodged.') }));
    return kids;
  }

  // ---------- page ----------
  let root = null;
  let body = null;

  function build() {
    const { h } = UI();
    body = h('div', { class: 'dl-body' });
    root = h(
      'div',
      { class: 'dl-root' },
      h(
        'div',
        { class: 'section-head' },
        h('h2', { text: tr('page.dodgelog', null, 'Dodge log') }),
        h('button', {
          class: 'btn btn-quiet',
          type: 'button',
          'data-fk': 'refresh',
          text: tr('dl.checkAgain', null, 'Check again'),
          onclick: () => {
            say(null);
            load();
          },
        })
      ),
      body
    );
  }

  function paint() {
    if (!root) return;
    const act = document.activeElement;
    const fk = act && root.contains(act) ? act.getAttribute('data-fk') : null;
    body.replaceChildren(...bodyKids());
    if (fk && !root.contains(act)) {
      const el = root.querySelector(`[data-fk="${fk}"]`);
      if (el && !el.disabled) el.focus({ preventScroll: true });
    }
  }

  function refresh() {
    if (root && root.isConnected) paint();
    else if (UI()) UI().render();
  }

  function view() {
    const ui = UI();
    if (!ui) return null;
    if (!root) build();
    const arriving = !root.isConnected;
    if (arriving) say(null);
    if (!S.loading && !S.busy && (arriving || (S.data === null && !S.error))) load();
    paint();
    return root;
  }

  // A new language: the page is built again (app.js draws it a tick later).
  window.addEventListener('scout:lang', () => {
    root = null;
  });
  window.ScoutDodgeLog = { view };
})();

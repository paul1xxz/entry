(() => {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const loc = () => (typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.locale ? window.ScoutI18n.locale() : undefined);
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  // Dodge log: can you queue, what a dodge costs you, and your own dodges on the account
  // you're on: what each one cost and the lineup at the time.
  // app.js routes the 'dodgelog' view here.
  //
  // Reads with dodgeLog() and clears with clearDodgeLog(); nothing polls. The list is read
  // again when you come to the page, when the match phase changes while it is open, and when
  // a queue lock runs out. Countdowns use app.js's one clock (.countdown[data-ends]).
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const S = {
    data: null, // { items, delays: { all, competitive }, summary, account, savedAt, checkedAt }
    loading: false,
    error: null,
    seq: 0,
    busy: false,
    notice: null,
    phase: null, // the match phase and account the list was read in
  };

  const str = (v) => (typeof v === 'string' ? v : '');
  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  function cleanItem(x) {
    if (!x || typeof x !== 'object') return null;
    const at = numOrNull(x.at);
    if (!at || x.who !== 'you') return null; // someone else's dodge is not yours to see here
    return {
      id: str(x.id) || String(at),
      at,
      map: str(x.map),
      mode: str(x.mode),
      side: str(x.side),
      left: numOrNull(x.left),
      rrChange: numOrNull(x.rrChange),
      waitMs: numOrNull(x.waitMs),
      team: (Array.isArray(x.team) ? x.team : []).filter((p) => p && typeof p === 'object').slice(0, 5),
    };
  }

  /** The longest running lock per queue: { all, competitive } (end times, or null). */
  function delaysFrom(r, now) {
    const out = { all: null, competitive: null };
    for (const d of Array.isArray(r.queueDelays) ? r.queueDelays : []) {
      const endsAt = numOrNull(d && d.endsAt);
      const q = d && d.queue === 'competitive' ? 'competitive' : 'all';
      if (endsAt && endsAt > now && (!out[q] || endsAt > out[q])) out[q] = endsAt;
    }
    return out;
  }

  const SPAN = { mine: 0, rr: 0, waitMs: 0 };
  function cleanSummary(v) {
    const o = v && typeof v === 'object' ? v : {};
    const span = (x) => Object.fromEntries(Object.keys(SPAN).map((k) => [k, (x && numOrNull(x[k])) || 0]));
    const l = o.last && typeof o.last === 'object' ? o.last : null;
    return { day: span(o.day), week: span(o.week), month: span(o.month), last: l && numOrNull(l.at) ? { at: l.at, rr: numOrNull(l.rr), waitMs: numOrNull(l.waitMs) } : null };
  }

  function failText(r) {
    if (r && r.code === 'MISSING') return tr('dl.theDodgeLogDidnt', null, 'The dodge log didn’t load. Restart Entry to try again.');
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
  const whoOf = (snap) => (snap && snap.account && snap.account.name ? `${snap.account.name}#${snap.account.tag || ''}` : '');

  // ---------- loading ----------
  let expiry = null; // one timer, set only while a queue lock is running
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
    S.who = whoOf(currentSnap());
    const r = await call('dodgeLog');
    if (seq !== S.seq) return;
    S.loading = false;
    if (r.ok) {
      S.data = {
        items: (Array.isArray(r.items) ? r.items : []).map(cleanItem).filter(Boolean).sort((a, b) => b.at - a.at),
        delays: delaysFrom(r, Date.now()),
        summary: cleanSummary(r.summary),
        account: r.account && str(r.account.name) ? { name: str(r.account.name), tag: str(r.account.tag) } : null,
        savedAt: numOrNull(r.savedAt),
        checkedAt: numOrNull(r.checkedAt),
      };
      S.error = null;
    } else if (S.data === null) S.error = failText(r);
    else say('bad', failText(r));
    watchExpiry();
    refresh();
  }

  // A dodge is noticed when agent select ends: read the list again when the phase changes or
  // you switch accounts, and once more later, when Riot has taken the RR and set the wait.
  let later = null;
  if (typeof api.onSnapshot === 'function') {
    api.onSnapshot((snap) => {
      if (!root || !root.isConnected || S.busy) return;
      const phase = phaseOf(snap);
      const who = whoOf(snap);
      if (who && S.who && who !== S.who) S.data = null; // never another account's dodges on screen
      if (phase === S.phase && who === S.who) return;
      const was = S.phase;
      load();
      if (was === 'pregame' && phase === 'menus') {
        clearTimeout(later);
        later = setTimeout(() => root && root.isConnected && load(), 30000);
      }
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
  /** "6 min", "1 h 30 min" */
  function dur(ms) {
    const min = Math.max(1, Math.round(ms / 60000));
    const hr = Math.floor(min / 60);
    return hr ? tr('dl.hours', { h: hr }, '{h} h') + (min % 60 ? ' ' + tr('dl.minutes', { m: min % 60 }, '{m} min') : '') : tr('dl.minutes', { m: min }, '{m} min');
  }
  const costText = (rr, waitMs) => [rr ? `−${Math.abs(rr)} RR` : null, waitMs ? dur(waitMs) : null].filter(Boolean).join(', ');

  /** Can you queue right now, and what would a dodge cost? */
  function queueCard() {
    const { h, countdown, ago } = UI();
    const d = S.data;
    const snap = currentSnap();
    const online = !!(snap && snap.status === 'connected');
    const now = Date.now();
    const all = d.delays.all && d.delays.all > now ? d.delays.all : null;
    const comp = d.delays.competitive && d.delays.competitive > now ? d.delays.competitive : null;
    const ends = all || comp;
    const known = !!ends || (online && !!d.checkedAt); // read from the Riot Client: without it, "yes" would be a guess
    const state = ends ? 'locked' : known ? 'free' : 'unknown';
    const title = ends
      ? [h('strong', { text: all ? tr('dl.queueLocked', null, 'Queue locked') : tr('dl.rankedLocked', null, 'Ranked locked') }), h('span', { class: 'countdown dl-left', 'data-ends': String(ends), text: countdown(ends - now) })]
      : [h('strong', { text: known ? tr('dl.youCanQueue', null, 'You can queue') : tr('dl.queueRestrictionsCantBe', null, 'Queue restrictions can’t be checked right now') })];
    const last = d.summary.last;
    const cost = last ? costText(last.rr, last.waitMs) : '';
    const n = d.summary.day.mine;
    return h(
      'section',
      { class: 'dl-card dl-card-' + state },
      h('div', { class: 'dl-status', role: 'status' }, h('span', { class: 'dl-dot', 'aria-hidden': 'true' }), title),
      h('h3', { text: tr('dl.ifYouDodgeNow', null, 'If you dodge now') }),
      last
        ? h('p', { class: 'dl-cost' }, h('b', { text: cost || '–' }), h('span', { class: 'muted', text: tr('dl.yourLastOne', { ago: ago(last.at) }, 'what your last one cost, {ago}') }))
        : h('p', { class: 'dl-cost' }, h('b', { text: '6–24 RR' }), h('span', { class: 'muted', text: tr('dl.noneIn30', null, 'you haven’t dodged in 30 days') })),
      h('p', { class: 'muted dl-rule', text: tr('dl.riotRule', null, 'Riot takes 6–24 RR in ranked and locks the queue for 3 min to 4 h. Each repeat costs more.') + (n ? ' ' + (n === 1 ? tr('dl.oneToday', null, 'You’ve dodged once in the last 24 hours.') : tr('dl.manyToday', { n }, 'You’ve dodged {n} times in the last 24 hours.')) : '') })
    );
  }

  /** Your dodges and what they cost, per span. */
  function totals() {
    const { h } = UI();
    const s = S.data.summary;
    const row = (label, v) =>
      h(
        'tr',
        null,
        h('th', { scope: 'row', text: label }),
        h('td', { class: v.mine ? 'dl-t-you' : 'muted', text: String(v.mine) }),
        h('td', { class: v.rr ? 'dl-t-you' : 'muted', text: v.rr ? `−${v.rr}` : '0' }),
        h('td', { class: v.waitMs ? '' : 'muted', text: v.waitMs ? dur(v.waitMs) : '–' })
      );
    return h(
      'section',
      { class: 'dl-card dl-totals' },
      h(
        'table',
        null,
        h('thead', null, h('tr', null, h('td'), h('th', { scope: 'col', text: tr('dl.yourDodges', null, 'Your dodges') }), h('th', { scope: 'col', text: tr('dl.rrLost', null, 'RR lost') }), h('th', { scope: 'col', text: tr('dl.lockedOut', null, 'Locked out') }))),
        h('tbody', null, row(tr('dl.last24h', null, 'Last 24 hours'), s.day), row(tr('dl.last7d', null, 'Last 7 days'), s.week), row(tr('dl.last30d', null, 'Last 30 days'), s.month))
      )
    );
  }

  function when(at) {
    const d = new Date(at);
    const time = d.toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' });
    return new Date().toDateString() === d.toDateString() ? tr('dl.today', { time }, 'Today, {time}') : `${UI().fmtDate(at)}, ${time}`;
  }

  function lineup(x) {
    const { h, agentChip, tierIcon, tierInfo } = UI();
    if (!x.team.length) return h('div', { class: 'dl-team' });
    return h(
      'div',
      { class: 'dl-team', role: 'list', 'aria-label': tr('dl.lineup', null, 'Your team in that agent select') },
      x.team.map((p) => {
        const rank = p.tier ? tierInfo(p.tier).name : null;
        const chip = agentChip(p.agent ? { name: p.agent, icon: str(p.icon) || null } : null, '');
        chip.title = [p.self ? tr('app.you', null, 'You') : null, p.agent || tr('app.noAgentYet', null, 'No agent yet'), rank].filter(Boolean).join(', ');
        const src = p.tier ? tierIcon(p.tier) : null;
        return h('span', { class: 'dl-mate' + (p.self ? ' dl-mate-you' : '') + (p.locked ? '' : ' dl-mate-open'), role: 'listitem', 'aria-label': chip.title }, chip, src ? h('img', { class: 'dl-mate-rank', src, alt: '' }) : null);
      })
    );
  }

  function itemRow(x) {
    const { h, mapThumb } = UI();
    const cost = costText(x.rrChange < 0 ? x.rrChange : null, x.waitMs);
    return h(
      'li',
      { class: 'dl-item' },
      mapThumb(x.map),
      h('div', { class: 'dl-main' }, h('strong', { text: x.map || tr('page.unknownMap', null, 'Unknown map') }), h('span', { class: 'muted', text: [kn(x.mode), when(x.at)].filter(Boolean).join(', ') })),
      lineup(x),
      h(
        'div',
        { class: 'dl-out' },
        cost ? h('b', { class: 'dl-minus', text: cost }) : h('span', { class: 'muted', text: tr('dl.costUnknown', null, 'Cost not known') }),
        x.left != null ? h('span', { class: 'muted', text: tr('dl.leftToLock', { s: x.left }, '{s} s left to lock in') }) : null
      )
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
    const { items, account, savedAt } = S.data;
    const kids = [
      h('div', { class: 'section-head' }, h('h2', { text: tr('nav.dodgelog', null, 'Dodge log') }), account ? h('span', { class: 'dl-acct' }, h('strong', { text: account.name }), account.tag ? h('span', { class: 'muted', text: '#' + account.tag }) : null) : null, items.length ? clearButton() : null),
    ];
    if (savedAt && UI().savedNote) kids.push(UI().savedNote(savedAt));
    kids.push(h('div', { class: 'dl-top' }, queueCard(), totals()));
    if (S.notice) kids.push(h('p', { class: 'dl-notice dl-notice-' + S.notice.tone, role: 'status', text: S.notice.text }));
    kids.push(items.length ? h('ul', { class: 'dl-list' }, items.map(itemRow)) : h('p', { class: 'dl-empty muted', text: tr('dl.emptyLog', null, 'No dodges on this account in the last 30 days.') }));
    kids.push(h('p', { class: 'note', text: tr('dl.ownOnly', null, 'Only your own dodges, for the account you’re on. Kept for 30 days.') }));
    return kids;
  }

  // ---------- page ----------
  let root = null;
  let body = null;

  function build() {
    const { h } = UI();
    body = h('div', { class: 'dl-body' });
    root = h('div', { class: 'dl-root' }, body);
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

(function (root, factory) {
  const logic = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = logic;
  else root.ScoutAimRoutinesLogic = logic;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Pure helpers for the "Aim routines" page (search and filters). No DOM here.

  /** Lower case, accents dropped (LEVIATÁN → leviatan, Türkiye → turkiye), spaces squeezed. */
  function norm(s) {
    return String(s == null ? '' : s)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  const codesOf = (r) => [...(Array.isArray(r.kovaaks) ? r.kovaaks : []), ...(Array.isArray(r.aimlab) ? r.aimlab : [])];

  /**
   * Entries matching the search text (player, team, country or a code; every word must match)
   * and the team / country filters ('' = any). Sorted by player name, case-insensitively.
   */
  function filterRoutines(list, opts) {
    const o = opts || {};
    const words = norm(o.q).split(' ').filter(Boolean);
    const team = norm(o.team);
    const country = norm(o.country);
    return (Array.isArray(list) ? list : [])
      .filter((r) => r && typeof r.player === 'string')
      .filter((r) => !team || norm(r.team || '') === team)
      .filter((r) => !country || norm(r.country) === country)
      .filter((r) => {
        if (!words.length) return true;
        const hay = norm([r.player, r.team, r.country, ...codesOf(r).map((c) => c.code)].join(' '));
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => norm(a.player).localeCompare(norm(b.player)));
  }

  /** Teams for the filter: named teams A→Z, then "Free agent" last. Entries without a team are left out. */
  function teamsOf(list) {
    const set = new Set();
    for (const r of list || []) if (r && r.team) set.add(r.team);
    const named = [...set].filter((t) => t !== 'Free agent').sort((a, b) => norm(a).localeCompare(norm(b)));
    return set.has('Free agent') ? [...named, 'Free agent'] : named;
  }

  /** Countries for the filter, A→Z, each with how many players. */
  function countriesOf(list) {
    const m = new Map();
    for (const r of list || []) if (r && r.country) m.set(r.country, (m.get(r.country) || 0) + 1);
    return [...m.entries()].sort((a, b) => norm(a[0]).localeCompare(norm(b[0]))).map(([name, count]) => ({ name, count }));
  }

  /** How many share codes in total (a code listed under two players counts twice). */
  const codeCount = (list) => (list || []).reduce((n, r) => n + codesOf(r).length, 0);

  /** Is the text a KovaaK's share code (KovaaKs + letters/digits)? */
  const isKovaaksCode = (s) => /^KovaaKs[A-Za-z0-9]{3,80}$/.test(String(s || ''));

  /** A tag shown next to a code, or null: warmup → "Warm-up"; flick, micro; a year stays as is. */
  function tagLabel(tag) {
    if (!tag) return null;
    const t = String(tag).toLowerCase();
    if (t === 'warmup' || t === 'warm-up') return 'Warm-up';
    if (/^\d{4}$/.test(t)) return t;
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  return { norm, filterRoutines, teamsOf, countriesOf, codeCount, isKovaaksCode, tagLabel, codesOf };
});

// ---------------- the page (browser only) ----------------
(() => {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  // The "Aim routines" page: aim-trainer playlists VALORANT pros are reported to use,
  // with search, team and country filters and a Copy button per share code.
  // app.js routes the 'aimroutines' view here (window.ScoutAimRoutines.view).
  // Static data (aimroutines-data.js); no network, no timers except the 1.6 s "Copied" label.
  const UI = () => window.ScoutUI;
  const L = window.ScoutAimRoutinesLogic;
  const D = window.ScoutAimRoutinesData || { ROUTINES: [], COUNTRY_CODES: {} };
  const tr = (key, fallback) => (window.ScoutI18n ? window.ScoutI18n.t(key, null, fallback) : fallback);

  let root = null;
  const state = { q: '', team: '', country: '' };
  let $list = null;
  let $count = null;

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('aria-hidden', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  function copyButton(text, label, aria) {
    const { h } = UI();
    const b = h('button', { class: 'btn btn-quiet ar-copy', type: 'button', text: label, 'aria-label': aria });
    let timer = null;
    b.addEventListener('click', async () => {
      const ok = await copy(text);
      b.textContent = ok ? 'Copied' : 'Press Ctrl+C';
      b.classList.toggle('ar-copied', ok);
      clearTimeout(timer);
      timer = setTimeout(() => {
        b.textContent = label;
        b.classList.remove('ar-copied');
      }, 1600);
    });
    return b;
  }

  function codeRow(c, player, game) {
    const { h } = UI();
    const tag = L.tagLabel(c.tag);
    return h(
      'li',
      { class: 'ar-code' },
      h('span', { class: 'ar-game', text: game }),
      h('code', { class: 'ar-code-text', text: c.code, title: c.code }),
      tag ? h('span', { class: 'chip ar-tag' + (tag === 'Warm-up' ? ' chip-pink' : ''), text: tag }) : h('span'),
      copyButton(c.code, 'Copy', `Copy ${player}'s code ${c.code}`)
    );
  }

  function card(r) {
    const { h } = UI();
    const k = Array.isArray(r.kovaaks) ? r.kovaaks : [];
    const a = Array.isArray(r.aimlab) ? r.aimlab : [];
    const all = [...k, ...a];
    const cc = D.COUNTRY_CODES[r.country] || '';
    const teamFree = !r.team || r.team === 'Free agent';
    return h(
      'article',
      { class: 'ar-card' },
      h(
        'header',
        { class: 'ar-card-head' },
        h('div', { class: 'ar-avatar', 'aria-hidden': 'true', text: r.player.slice(0, 2).toUpperCase() }),
        h(
          'div',
          { class: 'ar-who' },
          h('h3', { class: 'ar-player', text: r.player }),
          h(
            'div',
            { class: 'ar-meta' },
            h('span', { class: 'ar-team' + (teamFree ? ' muted' : ''), text: r.team || 'No team' }),
            h('span', { class: 'ar-dot', 'aria-hidden': 'true', text: '·' }),
            cc ? h('span', { class: 'ar-cc', text: cc, 'aria-hidden': 'true' }) : null,
            h('span', { class: 'ar-country muted', text: r.country })
          )
        ),
        all.length > 1 ? copyButton(all.map((c) => c.code).join('\n'), `Copy all ${all.length}`, `Copy all ${all.length} of ${r.player}'s codes`) : null
      ),
      h('ul', { class: 'ar-codes' }, ...k.map((c) => codeRow(c, r.player, "KovaaK's")), ...a.map((c) => codeRow(c, r.player, 'Aim Lab')))
    );
  }

  function paint() {
    const { h } = UI();
    const rows = L.filterRoutines(D.ROUTINES, state);
    $count.textContent = `${rows.length} player${rows.length === 1 ? '' : 's'} · ${L.codeCount(rows)} codes`;
    $list.replaceChildren(
      ...(rows.length
        ? rows.map(card)
        : [h('div', { class: 'empty ar-empty' }, h('h3', { text: tr('aim.empty', 'No players match') }), h('p', { class: 'muted', text: 'Try another name, team or country.' }))])
    );
  }

  function select(label, options, key) {
    const { h } = UI();
    const s = h('select', { class: 'ar-select', 'aria-label': label });
    s.append(h('option', { value: '', text: label }));
    for (const o of options) s.append(h('option', { value: o.value, text: o.text }));
    s.addEventListener('change', () => {
      state[key] = s.value;
      paint();
    });
    return s;
  }

  function howTo() {
    const { h } = UI();
    const hasAimLab = D.ROUTINES.some((r) => Array.isArray(r.aimlab) && r.aimlab.length);
    return h(
      'details',
      { class: 'ar-how' },
      h('summary', { text: tr('aim.howTo', 'How to add a playlist') }),
      h(
        'ol',
        { class: 'ar-steps' },
        h('li', null, 'Press ', h('strong', { text: 'Copy' }), ' next to a code.'),
        h('li', null, 'In ', h('strong', { text: "KovaaK's" }), ', open ', h('strong', { text: 'Playlists' }), ' and paste the code (Ctrl+V) into the search box at the top.'),
        h('li', null, 'Pick the playlist that appears and press ', h('strong', { text: 'Play' }), '. Save it to keep it in your list.')
      ),
      hasAimLab
        ? h(
            'ol',
            { class: 'ar-steps' },
            h('li', null, 'In ', h('strong', { text: 'Aim Lab' }), ', open ', h('strong', { text: 'Playlists' }), ' and choose ', h('strong', { text: 'Import' }), ' (or open the playlist from the Steam Workshop).'),
            h('li', null, 'Paste the code and press ', h('strong', { text: 'Import' }), '.')
          )
        : null,
      h('p', { class: 'muted ar-tip', text: 'Codes tagged Warm-up are what these players open first. Play each scenario a few times before judging your score; sensitivity and FOV should match VALORANT (KovaaK\u2019s: Settings → Sensitivity → VALORANT).' })
    );
  }

  function build() {
    const { h } = UI();
    $count = h('span', { class: 'muted ar-count' });
    $list = h('div', { class: 'ar-grid' });
    const search = h('input', { class: 'search-input ar-search', type: 'search', placeholder: tr('aim.search', 'Search player, team or code'), 'aria-label': tr('aim.search', 'Search player, team or code') });
    search.addEventListener('input', () => {
      state.q = search.value;
      paint();
    });
    const teams = select(tr('aim.allTeams', 'All teams'), L.teamsOf(D.ROUTINES).map((t) => ({ value: t, text: t })), 'team');
    const countries = select(tr('aim.allCountries', 'All countries'), L.countriesOf(D.ROUTINES).map((c) => ({ value: c.name, text: `${c.name} (${c.count})` })), 'country');
    root = h(
      'section',
      { class: 'ar-root' },
      h('div', { class: 'section-head' }, h('h2', { text: tr('nav.aimroutines', 'Aim routines') }), $count),
      h('p', { class: 'muted ar-intro', text: 'Aim-trainer playlists VALORANT pros use. Copy a share code and paste it into your aim trainer.' }),
      h('div', { class: 'search-bar ar-bar' }, search, teams, countries),
      howTo(),
      $list
    );
  }

  function view() {
    if (!UI() || !L) return null;
    if (!root) build();
    paint();
    return root;
  }

  window.ScoutAimRoutines = { view, Logic: L };
})();

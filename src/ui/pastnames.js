(() => {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  const loc = () => (typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.locale ? window.ScoutI18n.locale() : undefined);
  // The "Past names" page (Tools): type a Riot ID, see every name that account has gone
  // by, newest first, with the date and act each was last seen. The main process asks
  // HenrikDev's public API (stored matches); this page only shows names, dates and acts.
  //   pastNamesStatus()            → { ok, hasKey, canSaveKey, region, regions }
  //   pastNamesLookup(text, region) → { ok, id: {name, tag}, region, names: [{ name, tag, current, lastSeen, act, matches }], matches }
  //                                   or { ok: false, code, message, retryIn? }
  //   setHenrikKey(key|'')          → the status (the key itself never comes back)
  //   openHenrikDashboard()
  // Nothing here runs on its own: a lookup happens only when Look up is pressed.
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;
  const REGION_NAMES = { na: 'NA', eu: 'EU', ap: 'AP', kr: 'KR', latam: 'LATAM', br: 'BR' };

  const S = {
    status: null,
    region: null,
    text: '',
    busy: false,
    result: null, // the last answer
    keyOpen: false,
    keyBusy: false,
    keyNote: null,
    copied: null,
    keyDraft: '', // what's typed in the key box
    progress: null, // { checked, total, waiting, names } while a lookup runs
  };

  if (typeof api.onPastNamesProgress === 'function') {
    api.onPastNamesProgress((p) => {
      if (!S.busy || !p || typeof p !== 'object') return;
      const names = Array.isArray(p.names) ? p.names : S.progress && S.progress.names ? S.progress.names : [];
      S.progress = { checked: Number(p.checked) || 0, total: Number.isFinite(p.total) ? p.total : null, waiting: Number(p.waiting) || 0, monthsLeft: Number.isFinite(p.monthsLeft) ? p.monthsLeft : null, refining: p.refining === true, names };
      if (S.progress.waiting) startCountdown(S.progress.waiting);
      else stopCountdown();
      paintResult(); // only the results: the form and key box keep what was typed
    });
  }

  let tick = null;
  function stopCountdown() {
    if (tick) clearInterval(tick);
    tick = null;
  }
  function startCountdown(secs) {
    stopCountdown();
    let left = secs;
    tick = setInterval(() => {
      left -= 1;
      if (!S.progress || left < 0) return stopCountdown();
      S.progress.waiting = left;
      paintResult(); // only the results: the form and key box keep what was typed
    }, 1000);
  }

  async function call(name, ...args) {
    if (typeof api[name] !== 'function') return { ok: false, code: 'MISSING' };
    try {
      const r = await api[name](...args);
      return r && typeof r === 'object' ? r : { ok: false, code: 'ERROR' };
    } catch {
      return { ok: false, code: 'ERROR' };
    }
  }

  const riotId = (n) => `${n.name}#${n.tag}`;

  function actText(a) {
    if (!a || typeof a !== 'object') return '';
    if (Number.isFinite(a.episode) && Number.isFinite(a.act)) return tr('pn.episodeAct', { e: a.episode, a: a.act }, 'Episode {e} Act {a}');
    if (Number.isFinite(a.season) && Number.isFinite(a.act)) return tr('pn.seasonAct', { s: a.season, a: a.act }, 'Season {s} Act {a}');
    return typeof a.raw === 'string' ? a.raw.toUpperCase() : '';
  }
  const dateText = (t) => (Number.isFinite(t) ? new Date(t).toLocaleDateString(loc(), { year: 'numeric', month: 'short', day: 'numeric' }) : '');

  async function copy(text, which) {
    try {
      await navigator.clipboard.writeText(text);
      S.copied = which;
      paintResult(); // only the results: the form and key box keep what was typed
      setTimeout(() => {
        if (S.copied === which) {
          S.copied = null;
          paintResult(); // only the results: the form and key box keep what was typed
        }
      }, 1500);
    } catch {
      /* nothing to do */
    }
  }

  async function loadStatus() {
    const r = await call('pastNamesStatus');
    if (r.ok !== false) {
      S.status = r;
      if (buildChip && typeof r.build === 'string' && r.build) {
        buildChip.textContent = r.build;
        buildChip.hidden = false;
      }
      if (!S.region) S.region = typeof r.region === 'string' ? r.region : 'na';
    } else {
      S.status = { ok: false, message: r.code === 'MISSING' ? tr('pn.didntLoad', null, 'Past names didn’t load. Restart Entry to try again.') : kn(r.message) || '' };
    }
    paint();
  }

  async function lookup() {
    const text = S.text.trim();
    if (!text || S.busy) return;
    if (!/.#./.test(text)) {
      S.result = { ok: false, code: 'BAD_ID', message: tr('pn.typeRiotId', null, 'Type a Riot ID like name#tag.') };
      paint();
      return;
    }
    S.busy = true;
    S.result = null;
    S.progress = null;
    paint();
    const r = await call('pastNamesLookup', text, S.region || 'na');
    S.busy = false;
    S.progress = null;
    stopCountdown();
    S.result = r;
    if (r.ok === false && (r.code === 'NEEDS_KEY' || r.code === 'BAD_KEY')) S.keyOpen = true;
    paint();
  }

  async function saveKey(value) {
    if (S.keyBusy) return;
    S.keyBusy = true;
    S.keyNote = null;
    paint();
    const r = await call('setHenrikKey', value);
    S.keyBusy = false;
    if (r && typeof r.hasKey === 'boolean') S.status = Object.assign({}, S.status, { hasKey: r.hasKey, canSaveKey: r.canSaveKey !== false });
    if (r.ok !== false) S.keyDraft = ''; // saved or removed: clear the box
    if (r.ok === false) S.keyNote = { bad: true, text: kn(r.message) || tr('pn.keyNotSaved', null, 'The key wasn’t saved.') };
    else S.keyNote = { bad: false, text: value ? tr('pn.keySaved', null, 'Key saved. It’s encrypted on this PC.') : tr('pn.keyRemoved', null, 'Key removed.') };
    paint();
  }

  function namesTable(names, copyable) {
    const { h } = UI();
    return h(
      'table',
      { class: 'pn-table' },
      h('thead', null, h('tr', null, h('th', { text: tr('pn.colName', null, 'Name') }), h('th', { text: tr('pn.colLastSeen', null, 'Last seen') }), h('th', { text: tr('pn.colAct', null, 'Act') }), h('th', { text: tr('pn.colMatches', null, 'Matches') }), h('th', null))),
      h(
        'tbody',
        null,
        names.map((n, i) =>
          h(
            'tr',
            null,
            h('td', { class: 'pn-name' }, riotId(n), n.current ? h('span', { class: 'chip chip-pink', text: tr('pn.current', null, 'current') }) : null),
            h('td', { class: 'pn-num', text: dateText(n.lastSeen) }),
            h('td', { class: 'pn-act', text: actText(n.act) }),
            h('td', { class: 'pn-num', text: String(n.matches || '') }),
            h('td', null, copyable ? h('button', { class: 'btn btn-quiet pn-copy-one', type: 'button', 'aria-label': tr('pn.copyName', { id: riotId(n) }, 'Copy {id}'), text: S.copied === 'n' + i ? tr('pn.copied', null, 'Copied') : tr('pn.copy', null, 'Copy'), onclick: () => copy(riotId(n), 'n' + i) }) : null)
          )
        )
      )
    );
  }

  const cleanNames = (list) => (Array.isArray(list) ? list.filter((n) => n && typeof n.name === 'string' && typeof n.tag === 'string') : []);

  // ---------- drawing ----------
  function form() {
    const { h } = UI();
    const regions = (S.status && Array.isArray(S.status.regions) && S.status.regions.length ? S.status.regions : Object.keys(REGION_NAMES)).filter((r) => REGION_NAMES[r]);
    const input = h('input', {
      class: 'pn-input',
      type: 'text',
      'data-fk': 'id',
      maxlength: '40',
      spellcheck: 'false',
      autocomplete: 'off',
      placeholder: tr('pn.placeholder', null, 'name#tag'),
      'aria-label': tr('pn.riotId', null, 'Riot ID'),
      value: S.text,
    });
    input.addEventListener('input', () => {
      S.text = input.value;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        lookup();
      }
    });
    const sel = h('select', { class: 'pn-select', 'data-fk': 'region', 'aria-label': tr('pn.region', null, 'Region') }, regions.map((r) => h('option', { value: r, text: REGION_NAMES[r], selected: r === S.region })));
    sel.addEventListener('change', () => {
      S.region = sel.value;
    });
    return h(
      'div',
      { class: 'pn-form' },
      input,
      sel,
      h('button', { class: 'btn', type: 'button', 'data-fk': 'go', disabled: S.busy, text: S.busy ? tr('pn.lookingUp', null, 'Looking up…') : tr('pn.lookUp', null, 'Look up'), onclick: lookup })
    );
  }

  function resultBlock() {
    const { h } = UI();
    if (S.busy) {
      const p = S.progress;
      let text = tr('pn.searching', null, 'Going through stored matches… this can take a few seconds.');
      if (p && p.checked) text = p.total ? tr('pn.checkedOf', { c: p.checked.toLocaleString(loc()), t: p.total.toLocaleString(loc()) }, 'Checked {c} of {t} stored matches') : tr('pn.checked', { c: p.checked.toLocaleString(loc()) }, 'Checked {c} stored matches');
      if (p && Number.isFinite(p.monthsLeft)) text = p.monthsLeft > 0 ? tr('pn.monthsLeft', { n: p.monthsLeft }, 'Reading names month by month · {n} months left to check') : tr('pn.finishing', null, 'Finishing up…');
      if (p && p.refining) text = tr('pn.refining', null, 'Finding exactly when each name changed…');
      if (p && p.waiting > 0) text += ' · ' + tr('pn.waiting', { s: p.waiting }, 'waiting {s}s for HenrikDev');
      const found = cleanNames(p && p.names);
      return h(
        'div',
        { class: 'pn-result' },
        h('div', { class: 'pn-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text })),
        found.length ? h('p', { class: 'pn-summary', text: tr('pn.foundSoFar', { n: found.length }, 'Names found so far: {n}. Older names show up as the search goes back.') }) : null,
        found.length ? namesTable(found, false) : null
      );
    }
    const r = S.result;
    if (!r) return null;
    if (r.ok === false) {
      let title = tr('pn.couldntLookUp', null, 'Couldn’t look that up');
      let text = kn(r.message) || '';
      if (r.code === 'NOT_FOUND') {
        title = tr('pn.notFound', null, 'No account found');
        text = tr('pn.notFoundText', null, 'Check the spelling and the region. Riot IDs are name#tag.');
      } else if (r.code === 'NEEDS_KEY') {
        title = tr('pn.needsKey', null, 'HenrikDev needs an API key');
        text = tr('pn.needsKeyText', null, 'Add a free HenrikDev API key below, then look up again.');
      } else if (r.code === 'BAD_KEY') {
        title = tr('pn.badKey', null, 'Your API key wasn’t accepted');
        text = tr('pn.badKeyText', null, 'Check the key on the HenrikDev dashboard and save it again below.');
      } else if (r.code === 'RATE_LIMITED') {
        title = tr('pn.tooMany', null, 'Too many lookups');
        text = r.retryIn ? tr('pn.tryAgainIn', { s: r.retryIn }, 'Try again in {s} seconds.') : tr('pn.tryAgainSoon', null, 'Try again in a moment.');
      } else if (r.code === 'NO_MATCHES') {
        title = tr('pn.noMatches', null, 'No stored matches yet');
        text = tr('pn.noMatchesText', null, 'HenrikDev hasn’t stored any matches for this player. Try again after they play a few games.');
      } else if (r.code === 'BAD_ID') {
        title = tr('pn.typeRiotId', null, 'Type a Riot ID like name#tag.');
        text = '';
      }
      return h('div', { class: 'pn-error', role: 'alert' }, h('strong', { text: title }), text ? h('p', { text }) : null);
    }
    const names = cleanNames(r.names);
    const cur = names.find((n) => n.current) || names[0];
    const all = names.map(riotId).join('\n');
    return h(
      'div',
      { class: 'pn-result' },
      h('p', { class: 'pn-summary', text: tr('pn.summary', { n: names.length, m: r.matches || 0, r: REGION_NAMES[r.region] || String(r.region || '').toUpperCase() }, 'Names: {n} · Stored matches: {m} · {r}') }),
      r.partial ? h('p', { class: 'note', text: tr('pn.partial', null, 'HenrikDev kept Entry waiting too long, so these are the names found so far. Look up again in a few minutes to find older ones.') }) : null,
      h(
        'div',
        { class: 'pn-head' },
        h('h3', { class: 'pn-name', text: cur ? riotId(cur) : '' }),
        h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': 'copyall', text: S.copied === 'all' ? tr('pn.copied', null, 'Copied') : tr('pn.copyAll', null, 'Copy all'), onclick: () => copy(all, 'all') })
      ),
      namesTable(names, true)
    );
  }

  function keyBlock() {
    const { h } = UI();
    const st = S.status || {};
    const has = st.hasKey === true;
    if (!S.keyOpen) {
      return h(
        'p',
        { class: 'note' },
        has ? tr('pn.usingKey', null, 'Using your HenrikDev API key. ') : tr('pn.noKeyNeeded', null, 'Works without a key. '),
        h('button', { class: 'linklike', type: 'button', 'data-fk': 'keyopen', text: has ? tr('pn.changeKey', null, 'Change key') : tr('pn.addKey', null, 'Add a HenrikDev API key'), onclick: () => { S.keyOpen = true; paint(); } })
      );
    }
    const input = h('input', { class: 'pn-input', type: 'password', 'data-fk': 'key', maxlength: '200', autocomplete: 'off', spellcheck: 'false', placeholder: has ? tr('pn.keySavedPh', null, 'A key is saved. Paste a new one to replace it.') : tr('pn.pasteKey', null, 'Paste your API key'), 'aria-label': tr('pn.apiKey', null, 'HenrikDev API key') });
    input.value = S.keyDraft;
    input.addEventListener('input', () => {
      S.keyDraft = input.value;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input.value.trim()) {
        e.preventDefault();
        saveKey(input.value.trim());
      }
    });
    return h(
      'div',
      { class: 'pn-key' },
      h('span', { class: 'pn-key-title', text: tr('pn.apiKey', null, 'HenrikDev API key') }),
      h('p', { class: 'note', text: tr('pn.keyWhy', null, 'Optional. Only needed if HenrikDev asks for one. It’s free: sign in on the HenrikDev dashboard and make a key under API Keys. Entry encrypts it on this PC and only sends it to HenrikDev.') }),
      h(
        'div',
        { class: 'pn-key-row' },
        input,
        h('button', { class: 'btn', type: 'button', disabled: S.keyBusy || st.canSaveKey === false, text: tr('pn.save', null, 'Save'), onclick: () => input.value.trim() && saveKey(input.value.trim()) }),
        has ? h('button', { class: 'btn btn-quiet', type: 'button', disabled: S.keyBusy, text: tr('pn.remove', null, 'Remove'), onclick: () => saveKey('') }) : null
      ),
      S.keyNote ? h('p', { class: S.keyNote.bad ? 'pn-error' : 'pn-key-saved', role: 'status', text: S.keyNote.text }) : null,
      h('p', { class: 'note' }, h('button', { class: 'linklike', type: 'button', text: tr('pn.openDashboard', null, 'Open the HenrikDev dashboard'), onclick: () => call('openHenrikDashboard') }))
    );
  }

  let root = null;
  let body = null;
  let buildChip = null; // test builds: which version this is

  function build() {
    const { h } = UI();
    formBox = h('div', { class: 'pn-part' });
    resultBox = h('div', { class: 'pn-part' });
    keyBox = h('div', { class: 'pn-part' });
    body = h('div', { class: 'pn-root' }, formBox, resultBox, keyBox);
    root = h(
      'div',
      { class: 'pn-page' },
      h('div', { class: 'section-head' }, h('h2', { text: tr('nav.pastnames', null, 'Past names') }), (buildChip = h('span', { class: 'chip chip-pink pn-build', hidden: true }))),
      h('p', { class: 'note pn-intro', text: tr('pn.intro', null, 'Every Riot ID an account has gone by, from its stored matches. Type a name#tag you know.') }),
      body
    );
  }

  // The page is three parts drawn separately, so progress updates (every second during a
  // long search) redraw only the results and never what is being typed or clicked.
  let formBox = null;
  let resultBox = null;
  let keyBox = null;

  function redraw(box, make) {
    if (!box) return;
    const act = document.activeElement;
    const fk = act && box.contains(act) ? act.getAttribute('data-fk') : null;
    const sel = fk && typeof act.selectionStart === 'number' ? [act.selectionStart, act.selectionEnd] : null;
    const el = make();
    box.replaceChildren(...[el].flat().filter(Boolean));
    if (fk) {
      const again = [...box.querySelectorAll('[data-fk]')].find((x) => x.getAttribute('data-fk') === fk);
      if (again && !again.disabled) {
        again.focus({ preventScroll: true });
        if (sel && typeof again.setSelectionRange === 'function') {
          try {
            again.setSelectionRange(sel[0], sel[1]);
          } catch {
            /* not a text field */
          }
        }
      }
    }
  }

  function failed() {
    return S.status && S.status.ok === false;
  }

  function paintResult() {
    redraw(resultBox, () => (failed() ? null : resultBlock()));
  }

  function paint() {
    if (!root) return;
    if (failed()) {
      redraw(formBox, () => UI().h('div', { class: 'pn-error', role: 'alert' }, UI().h('p', { text: S.status.message || tr('pn.didntLoad', null, 'Past names didn’t load. Restart Entry to try again.') })));
      redraw(resultBox, () => null);
      redraw(keyBox, () => null);
      return;
    }
    redraw(formBox, form);
    paintResult();
    redraw(keyBox, keyBlock);
  }

  function view() {
    const ui = UI();
    if (!ui) return null;
    if (!root) build();
    if (!S.status) loadStatus();
    paint();
    return root;
  }

  window.addEventListener('scout:lang', () => {
    root = null;
  });
  window.ScoutPastNames = { view };
})();

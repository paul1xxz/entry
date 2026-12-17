(() => {
  'use strict';
  // The "Accounts" page: the accounts you keep track of, each with its Riot ID,
  // region, rank, level, your note, and optionally its login (username, and a
  // password kept encrypted by the main process). app.js routes the 'accounts'
  // view here. Clicking an account opens its match history (matches.js).
  //
  // Passwords never come to this page in lists: an account only says
  // `hasPassword`. Copying happens in the main process (which clears the
  // clipboard again after 30 seconds), and the eye button asks for the password
  // once and hides it again after 10 seconds. Scoutboard never signs in for you.
  // The account you're signed in to is filled in by the app itself; others are
  // typed in by hand.
  // Helpers come from window.ScoutUI (set by app.js, which loads after this
  // file), so they are looked up when needed, never at load time.
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const REGIONS = [
    ['na', 'NA', 'North America'],
    ['eu', 'EU', 'Europe'],
    ['ap', 'AP', 'Asia Pacific'],
    ['kr', 'KR', 'Korea'],
    ['latam', 'LATAM', 'Latin America'],
    ['br', 'BR', 'Brazil'],
  ];
  const TIERS = [0].concat(Array.from({ length: 25 }, (_, i) => i + 3)); // Unranked, then Iron 1 (3) to Radiant (27)
  const NAME_MAX = 16;
  const TAG_MAX = 5;
  const NOTE_MAX = 200;
  const USERNAME_MAX = 64;
  const PASSWORD_MAX = 128;
  const REVEAL_MS = 10 * 1000;
  const DAY = 24 * 60 * 60 * 1000;
  const UNKNOWN_ACCOUNT = 'Sign in to this account once with Scoutboard open, and its matches show here.';
  const NOT_LOADED = 'The account list did not load. Restart Scoutboard to try again.';

  // ---------- state ----------
  const S = {
    list: null, // saved accounts, or null before the first answer
    loading: false,
    error: null, // why the list couldn't be loaded
    source: null, // what the list was loaded for (see sourceKey)
    seq: 0,
    adding: false, // the "Add account" form is open
    editId: null, // the account whose form is open
    busy: false, // a save or a removal is on its way
    notice: null, // { tone: 'ok' | 'bad', text }
    revealed: null, // { id, value } while the eye button shows a password
    detailId: null, // the account whose match history is open
  };

  /** The first of these preload calls that exists (names are checked when used, never at load time). */
  const fn = (...names) => {
    for (const n of names) if (typeof api[n] === 'function') return api[n];
    return null;
  };

  // A friendly sentence for every failure the main process can answer with.
  const MESSAGES = {
    NO_ENCRYPTION: 'Windows can’t encrypt passwords on this PC, so Scoutboard won’t keep one. Leave the password empty to save the rest.',
    NO_PASSWORD: 'No password is saved for this account. Use Edit to add one.',
    NO_USERNAME: 'No username is saved for this account. Use Edit to add one.',
    NOT_FOUND: 'That account is no longer saved.',
    UNKNOWN_ACCOUNT,
  };
  const UNLOCK_FAILED = 'Windows can’t unlock the saved password on this PC. Use Edit to type it again.';
  function failText(r, fallback, reading) {
    const code = r && typeof r.code === 'string' ? r.code : null;
    if (reading && code === 'NO_ENCRYPTION') return UNLOCK_FAILED; // copying or showing a saved password
    if (code && MESSAGES[code]) return MESSAGES[code];
    if (r && typeof r.message === 'string' && r.message.trim()) {
      const m = r.message.trim();
      return /[.!?]$/.test(m) ? m : m + '.';
    }
    return fallback;
  }

  const riotId = (a) => (a.tag ? `${a.name}#${a.tag}` : a.name);
  const regionLabel = (r) => {
    const hit = REGIONS.find((x) => x[0] === r);
    return hit ? hit[1] : String(r || '').toUpperCase();
  };
  const wholeOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

  /** An account as this page uses it: the display fields and nothing else. */
  function clean(a) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id) return null;
    const tier = wholeOrNull(a.tier);
    return {
      id: a.id,
      name: typeof a.name === 'string' ? a.name : '',
      tag: typeof a.tag === 'string' ? a.tag : '',
      region: typeof a.region === 'string' ? a.region.toLowerCase() : '',
      tier: tier !== null && tier >= 3 && tier <= 27 ? tier : 0,
      rr: wholeOrNull(a.rr),
      level: wholeOrNull(a.level),
      note: typeof a.note === 'string' ? a.note : '',
      username: typeof a.username === 'string' ? a.username : '',
      hasPassword: a.hasPassword === true,
      staySignedIn: a.staySignedIn === true ? true : a.staySignedIn === false ? false : null,
      sessionExpiresAt: wholeOrNull(a.sessionExpiresAt),
      penalty: typeof a.penalty === 'string' && a.penalty.trim() ? a.penalty.trim() : null,
      auto: a.auto === true,
      current: a.current === true,
      updatedAt: wholeOrNull(a.updatedAt) || 0,
    };
  }

  /** Changes when the list may have changed by itself: another account, a new rank or level. */
  function sourceKey(snap) {
    if (!snap) return 'none';
    const a = snap.account;
    const rank = a && a.rank;
    return [snap.status === 'connected' ? 'on' : 'off', a ? `${a.name}#${a.tag}` : '', a ? a.level : '', rank ? `${rank.tier}/${rank.rr}` : ''].join('|');
  }
  const currentSnap = () => {
    const ui = UI();
    return ui && typeof ui.snap === 'function' ? ui.snap() : null;
  };

  // ---------- loading ----------
  async function load(key) {
    const seq = ++S.seq;
    const forKey = key || sourceKey(currentSnap());
    if (typeof api.accountsList !== 'function') {
      S.loading = false;
      S.error = NOT_LOADED;
      return;
    }
    S.loading = true;
    S.error = null;
    let r;
    try {
      r = await api.accountsList();
    } catch {
      r = null;
    }
    if (seq !== S.seq) return; // a newer request is on its way
    S.loading = false;
    S.source = forKey;
    if (r && r.ok && Array.isArray(r.accounts)) {
      S.list = r.accounts.map(clean).filter(Boolean);
      if (S.editId && !S.list.some((a) => a.id === S.editId)) closeEdit();
    } else if (S.list === null) {
      // A list that is already showing stays; only a first load can fail visibly.
      S.error = (r && typeof r.message === 'string' && r.message) || 'Could not load your accounts.';
    }
    refresh();
  }

  // The signed-in account is kept up to date by the app. When what the app
  // knows about it changes while this page is open, read the list again.
  if (typeof api.onSnapshot === 'function') {
    api.onSnapshot((snap) => {
      if (!root || !root.isConnected || S.list === null || S.loading) return;
      const key = sourceKey(snap);
      if (key !== S.source) load(key);
    });
  }

  // ---------- the page (built once, then only updated) ----------
  let root = null;
  let addForm = null;
  let editForm = null;
  const $ = { count: null, addBtn: null, addBox: null, notice: null, list: null };

  /** Where focus is, so it can be put back after rows are redrawn or the page is re-attached. */
  function mark() {
    const act = document.activeElement;
    if (!root || !act || !root.contains(act)) return null;
    let sel = null;
    try {
      if (typeof act.selectionStart === 'number') sel = [act.selectionStart, act.selectionEnd];
    } catch {
      sel = null;
    }
    return { el: act, fk: act.getAttribute('data-fk'), sel };
  }

  const byKey = (fk) => (root ? [...root.querySelectorAll('[data-fk]')].find((el) => el.getAttribute('data-fk') === fk) || null : null);
  const shown = (el) => !!el && el.isConnected && !el.closest('[hidden]') && !el.disabled;

  function restore(m) {
    if (!m) return;
    const el = shown(m.el) ? m.el : m.fk ? byKey(m.fk) : null;
    if (!shown(el) || document.activeElement === el) return;
    el.focus({ preventScroll: true });
    if (m.sel && el.setSelectionRange) {
      try {
        el.setSelectionRange(m.sel[0], m.sel[1]);
      } catch {
        /* not a text field */
      }
    }
  }

  function focusKey(fk) {
    const el = byKey(fk);
    if (shown(el)) el.focus({ preventScroll: true });
  }

  function say(tone, text) {
    S.notice = text ? { tone, text } : null;
  }

  // ---------- add / edit form ----------
  /**
   * A form for a new account (no argument) or for changing one. For an account
   * Scoutboard filled in itself only the note can be changed.
   */
  function makeForm(acc) {
    const { h, tierInfo } = UI();
    const auto = !!(acc && acc.auto);
    const pre = acc ? 'edit' : 'add';
    const f = {};
    const text = (name, props) =>
      (f[name] = h('input', Object.assign({ class: 'ac-input', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'data-fk': `${pre}:${name}` }, props)));
    const field = (label, control, cls) => h('label', { class: 'ac-field' + (cls ? ' ' + cls : '') }, h('span', { class: 'ac-label', text: label }), control);
    const digitsOnly = (el) => {
      const v = el.value.replace(/\D+/g, '');
      if (v !== el.value) el.value = v;
    };

    const kids = [];
    if (!auto) {
      const splitId = (value) => {
        const at = value.lastIndexOf('#');
        f.name.value = value.slice(0, at).replace(/#/g, ' ').trim().slice(0, NAME_MAX);
        const tag = value.slice(at + 1).replace(/\s+/g, '').slice(0, TAG_MAX);
        if (tag) f.tag.value = tag;
        f.tag.focus();
      };
      text('name', {
        maxlength: String(NAME_MAX),
        placeholder: 'Name',
        // "Name#TAG" typed or pasted here goes into both boxes
        oninput: () => {
          if (f.name.value.includes('#')) splitId(f.name.value);
        },
        onpaste: (e) => {
          const pasted = e.clipboardData ? e.clipboardData.getData('text') : '';
          if (!pasted.includes('#')) return;
          e.preventDefault();
          splitId(pasted.replace(/\s+/g, ' ').trim());
        },
      });
      text('tag', {
        class: 'ac-input ac-input-tag',
        maxlength: String(TAG_MAX),
        placeholder: 'TAG',
        oninput: () => {
          const v = f.tag.value.replace(/[#\s]+/g, '');
          if (v !== f.tag.value) f.tag.value = v;
        },
      });
      const region = acc ? acc.region : '';
      const regions = REGIONS.map(([value, short, long]) => [value, `${short} · ${long}`]);
      // an account saved without a region, or with one that isn't on the list, keeps it unless you change it
      if (acc && !region) regions.unshift(['', 'Not set']);
      else if (region && !REGIONS.some((r) => r[0] === region)) regions.push([region, region.toUpperCase()]);
      f.region = h('select', { class: 'ac-select', 'data-fk': `${pre}:region` }, regions.map(([value, label]) => h('option', { value, text: label })));
      f.tier = h('select', { class: 'ac-select', 'data-fk': `${pre}:tier` }, TIERS.map((t) => h('option', { value: String(t), text: tierInfo(t).name })));
      text('rr', { class: 'ac-input ac-input-num', inputmode: 'numeric', maxlength: '4', placeholder: 'e.g. 47', oninput: () => digitsOnly(f.rr) });
      text('level', { class: 'ac-input ac-input-num', inputmode: 'numeric', maxlength: '4', placeholder: 'e.g. 142', oninput: () => digitsOnly(f.level) });
      kids.push(
        h(
          'div',
          { class: 'ac-fields' },
          field('Name', f.name, 'ac-field-name'),
          field('Tag', h('span', { class: 'ac-tagbox' }, h('span', { class: 'ac-hash', 'aria-hidden': 'true', text: '#' }), f.tag), 'ac-field-tag'),
          field('Region', h('span', { class: 'ac-selectbox' }, f.region)),
          field('Rank', h('span', { class: 'ac-selectbox' }, f.tier)),
          field('RR', f.rr, 'ac-field-num'),
          field('Level', f.level, 'ac-field-num')
        )
      );
    } else {
      kids.push(h('p', { class: 'note', text: `${riotId(acc)} is updated automatically: its name, rank and level follow the game. You can add its login and a note.` }));
    }

    // The login: the username is shown; the password is never filled in from the saved one.
    const saved = !!(acc && acc.hasPassword);
    text('username', { maxlength: String(USERNAME_MAX), placeholder: 'Riot sign-in username' });
    f.password = h('input', {
      class: 'ac-input',
      type: 'password',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      maxlength: String(PASSWORD_MAX),
      placeholder: saved ? 'Saved' : 'Optional',
      'aria-label': saved ? 'Password (saved; type a new one to replace it)' : 'Password',
      'data-fk': `${pre}:password`,
    });
    const pwKids = [f.password];
    if (saved) pwKids.push(h('span', { class: 'acl-saved', 'aria-hidden': 'true', text: '✓ Saved' }));
    const loginKids = [field('Username', f.username, 'ac-field-name'), field(saved ? 'Password (type to replace)' : 'Password', h('span', { class: 'acl-pw' }, pwKids), 'ac-field-name')];
    kids.push(h('div', { class: 'ac-fields' }, loginKids));
    if (saved) {
      f.clearPw = h('input', { type: 'checkbox', 'data-fk': `${pre}:clear-password` });
      f.clearPw.addEventListener('change', () => {
        f.password.disabled = f.clearPw.checked;
        if (f.clearPw.checked) f.password.value = '';
      });
      kids.push(h('label', { class: 'acl-check' }, f.clearPw, 'Remove the saved password'));
    }
    kids.push(h('p', { class: 'note', text: 'Passwords are encrypted with your Windows account and never leave this PC. Scoutboard never signs in for you.' }));

    const counter = h('span', { class: 'ac-count', 'aria-hidden': 'true' });
    f.note = h('textarea', {
      class: 'ac-input ac-note-input',
      rows: '2',
      maxlength: String(NOTE_MAX),
      placeholder: 'Optional, e.g. who you play with on this account',
      autocomplete: 'off',
      spellcheck: 'false',
      'data-fk': `${pre}:note`,
      oninput: () => count(),
    });
    const count = () => {
      counter.textContent = `${f.note.value.length}/${NOTE_MAX}`;
    };
    kids.push(h('label', { class: 'ac-field ac-field-note' }, h('span', { class: 'ac-label' }, 'Note', counter), f.note));

    const error = h('p', { class: 'ac-form-error', role: 'alert' });
    error.hidden = true;
    const saveBtn = h('button', { class: 'btn', type: 'submit', 'data-fk': `${pre}:save`, text: acc ? 'Save' : 'Add account' });
    const cancelBtn = h('button', { class: 'btn btn-quiet', type: 'button', 'data-fk': `${pre}:cancel`, text: 'Cancel', onclick: () => cancel() });
    kids.push(h('div', { class: 'ac-form-actions' }, saveBtn, cancelBtn, error));

    const form = {
      acc: acc || null,
      el: null,
      fill(a) {
        if (!auto) {
          f.name.value = a ? a.name : '';
          f.tag.value = a ? a.tag : '';
          f.region.value = a ? a.region : defaultRegion();
          if (f.region.selectedIndex < 0) f.region.selectedIndex = 0;
          f.tier.value = String(a ? a.tier : 0);
          f.rr.value = a && a.rr != null ? String(a.rr) : '';
          f.level.value = a && a.level != null ? String(a.level) : '';
        }
        f.note.value = a ? a.note : '';
        f.username.value = a ? a.username : '';
        f.password.value = '';
        f.password.disabled = false;
        if (f.clearPw) f.clearPw.checked = false;
        count();
        form.fail(null);
      },
      /** What the form says, or which box needs attention. */
      read() {
        const note = f.note.value.replace(/\r\n?/g, '\n').trim().slice(0, NOTE_MAX);
        const login = { username: f.username.value.replace(/\s+/g, ' ').trim().slice(0, USERNAME_MAX) };
        const pw = f.password.value;
        if (f.clearPw && f.clearPw.checked) login.clearPassword = true;
        else if (pw) {
          if (pw.length > PASSWORD_MAX) return { error: `Passwords here can be up to ${PASSWORD_MAX} characters.`, at: f.password };
          login.password = pw; // empty means: keep the saved one
        }
        if (auto) return { account: Object.assign({ id: acc.id, note }, login) };
        const name = f.name.value.replace(/\s+/g, ' ').trim();
        const tag = f.tag.value.replace(/[#\s]+/g, '');
        if (!name) return { error: 'Type the account name.', at: f.name };
        if (!tag) return { error: 'Type the tag: the part after the # in the Riot ID.', at: f.tag };
        const rr = f.rr.value === '' ? null : Number(f.rr.value);
        const level = f.level.value === '' ? null : Number(f.level.value);
        if (rr !== null && !(Number.isInteger(rr) && rr >= 0 && rr <= 9999)) return { error: 'RR is a whole number, or leave it empty.', at: f.rr };
        if (level !== null && !(Number.isInteger(level) && level >= 1 && level <= 9999)) return { error: 'Level is a whole number from 1, or leave it empty.', at: f.level };
        const account = Object.assign({ name, tag, region: f.region.value, tier: Number(f.tier.value) || 0, rr, level, note }, login);
        if (acc) account.id = acc.id;
        return { account };
      },
      fail(message) {
        error.textContent = message || '';
        error.hidden = !message;
      },
      busy(on) {
        saveBtn.disabled = on;
        cancelBtn.disabled = on;
      },
      first: () => (auto ? f.note : f.name),
    };

    async function submit(e) {
      e.preventDefault();
      if (S.busy) return;
      const got = form.read();
      if (got.error) {
        form.fail(got.error);
        got.at.focus();
        return;
      }
      form.fail(null);
      await save(form, got.account);
    }

    function cancel() {
      if (S.busy) return;
      if (acc) {
        closeEdit();
        paint();
        focusKey(`${acc.id}:edit`);
      } else {
        S.adding = false;
        form.fill(null);
        paint();
        focusKey('add-open');
      }
    }

    form.el = h(
      'form',
      {
        class: 'ac-form' + (acc ? ' ac-form-edit' : ''),
        novalidate: true,
        autocomplete: 'off',
        'aria-label': acc ? `Change ${riotId(acc)}` : 'Add an account',
        onsubmit: submit,
        // a complaint about a box goes away once something is typed
        oninput: () => form.fail(null),
        onchange: () => form.fail(null),
        onkeydown: (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          }
        },
      },
      kids
    );
    form.fill(acc || null);
    return form;
  }

  function defaultRegion() {
    const snap = currentSnap();
    const r = snap && snap.account && typeof snap.account.region === 'string' ? snap.account.region.toLowerCase() : '';
    return REGIONS.some((x) => x[0] === r) ? r : 'na';
  }

  function closeEdit() {
    S.editId = null;
    editForm = null;
  }

  function openAdd() {
    if (S.list === null || S.busy) return;
    if (S.adding) {
      S.adding = false;
      paint();
      return;
    }
    closeEdit();
    S.adding = true;
    say(null);
    paint();
    addForm.first().focus();
  }

  function openEdit(a) {
    if (S.busy) return;
    S.adding = false;
    S.editId = a.id;
    editForm = makeForm(a);
    say(null);
    paint();
    editForm.first().focus();
  }

  // ---------- actions ----------
  async function save(form, account) {
    if (typeof api.accountSave !== 'function') {
      form.fail(NOT_LOADED);
      return;
    }
    S.busy = true;
    form.busy(true);
    let r;
    try {
      r = await api.accountSave(account);
    } catch {
      r = null;
    }
    S.busy = false;
    form.busy(false);
    const saved = r && r.ok ? clean(r.account) : null;
    if (!saved) {
      form.fail(failText(r, 'Could not save the account. Try again.'));
      refresh();
      return;
    }
    const list = S.list || [];
    const at = list.findIndex((a) => a.id === saved.id);
    if (at >= 0) list[at] = saved;
    else list.push(saved);
    S.list = list;
    let next;
    if (form.acc) {
      closeEdit();
      say('ok', `Saved ${riotId(saved)}.`);
      next = `${saved.id}:edit`;
    } else {
      S.adding = false;
      form.fill(null);
      say('ok', `Added ${riotId(saved)}.`);
      next = 'add-open';
    }
    refresh();
    focusKey(next);
  }

  async function remove(a) {
    if (S.busy) return;
    if (typeof api.accountRemove !== 'function') {
      say('bad', NOT_LOADED);
      paint();
      return;
    }
    S.busy = true;
    let r;
    try {
      r = await api.accountRemove(a.id);
    } catch {
      r = null;
    }
    S.busy = false;
    if (r && r.ok) {
      const list = S.list || [];
      const at = list.findIndex((x) => x.id === a.id);
      if (at >= 0) list.splice(at, 1);
      if (S.editId === a.id) closeEdit();
      say('ok', a.auto ? `Removed ${riotId(a)}. Scoutboard won't add it again by itself; add it by hand if you want it back.` : `Removed ${riotId(a)}.`);
      refresh();
      const after = list[Math.min(at, list.length - 1)];
      focusKey(after ? `${after.id}:copy` : 'add-open');
    } else {
      say('bad', failText(r, `Could not remove ${riotId(a)}. Try again.`));
      refresh();
    }
  }

  async function copy(a, btn) {
    const id = riotId(a);
    let ok = false;
    try {
      await navigator.clipboard.writeText(id);
      ok = true;
    } catch {
      ok = false;
    }
    if (ok) {
      // The button itself says so until you move on; nothing is timed.
      btn.textContent = 'Copied';
      btn.classList.add('ac-copied');
      say(null);
    } else {
      say('bad', `Could not copy. The Riot ID is ${id}: select it in the list and press Ctrl+C.`);
    }
    paintNotice();
  }

  // ---------- login: copy and reveal (both answered by the main process) ----------
  async function copyLogin(a, field, btn) {
    const copyFn = fn('accountCopyLogin', 'copyLogin');
    let r;
    if (!copyFn) r = { ok: false, code: 'MISSING' };
    else {
      try {
        r = await copyFn(a.id, field);
      } catch {
        r = null;
      }
    }
    if (r && r.ok) {
      btn.textContent = 'Copied';
      btn.classList.add('acl-done');
      say('ok', `Copied the ${field} of ${riotId(a)}. Scoutboard clears the clipboard again after 30 seconds.`);
    } else {
      say('bad', r && r.code === 'MISSING' ? NOT_LOADED : failText(r, `Could not copy the ${field}. Try again.`, true));
    }
    paintNotice();
  }

  let revealTimer = null;
  function hideSecret() {
    if (revealTimer !== null) clearTimeout(revealTimer);
    revealTimer = null;
    if (!S.revealed) return;
    S.revealed = null;
    refresh();
  }

  async function reveal(a) {
    if (S.revealed && S.revealed.id === a.id) {
      hideSecret();
      focusKey(`${a.id}:reveal`);
      return;
    }
    hideSecret();
    const revealFn = fn('accountReveal', 'revealPassword');
    let r;
    if (!revealFn) r = { ok: false, code: 'MISSING' };
    else {
      try {
        r = await revealFn(a.id);
      } catch {
        r = null;
      }
    }
    const value = r && r.ok ? (typeof r.password === 'string' ? r.password : typeof r.value === 'string' ? r.value : null) : null;
    if (value === null) {
      say('bad', r && r.code === 'MISSING' ? NOT_LOADED : failText(r && !r.ok ? r : null, 'Could not show the password. Try again.', true));
      paintNotice();
      return;
    }
    say(null);
    S.revealed = { id: a.id, value };
    revealTimer = setTimeout(hideSecret, REVEAL_MS);
    refresh();
    focusKey(`${a.id}:reveal`);
  }

  // An eye drawn with lines, like the app's other icons; crossed out while the password shows.
  function eyeIcon(open) {
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };
    const box = el('svg', { viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ico' });
    box.append(el('path', { d: 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z' }), el('circle', { cx: '12', cy: '12', r: '3' }));
    if (open) box.append(el('path', { d: 'M3 3l18 18' }));
    return box;
  }

  function dayText(ts) {
    const d = new Date(ts);
    const opts = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString(undefined, opts);
  }

  /** "Stay signed in: on · expires Jan 14", "off" or "unknown". */
  function staySignedInLine(a) {
    const { h } = UI();
    const k = h('span', { class: 'acl-k', text: 'Stay signed in:' });
    if (a.staySignedIn === true) {
      const kids = [k, h('span', { class: 'acl-on', text: 'on' })];
      if (a.sessionExpiresAt) {
        const left = a.sessionExpiresAt - Date.now();
        const exact = new Date(a.sessionExpiresAt).toLocaleString();
        if (left <= 0) kids.push(h('span', { class: 'acl-soon', title: exact, text: `· expired ${dayText(a.sessionExpiresAt)}` }));
        else kids.push(h('span', { class: left < 3 * DAY ? 'acl-soon' : 'muted', title: exact, text: `· expires ${dayText(a.sessionExpiresAt)}` }));
      }
      return h('div', { class: 'acl-line' }, kids);
    }
    if (a.staySignedIn === false) return h('div', { class: 'acl-line', title: 'The Riot Client asks for your password the next time you open it.' }, k, h('span', { class: 'acl-off', text: 'off' }));
    return h('div', { class: 'acl-line', title: 'Known once this account has been signed in on this PC while Scoutboard was open.' }, k, h('span', { class: 'acl-off', text: 'unknown' }));
  }

  function loginLines(a) {
    const { h } = UI();
    const lines = [];
    const copyBtn = (field, label) => {
      const btn = h('button', { class: 'btn btn-quiet acl-btn', type: 'button', 'data-fk': `${a.id}:copy-${field}`, 'aria-label': `${label} of ${riotId(a)}`, text: label });
      const reset = () => {
        if (!btn.classList.contains('acl-done')) return;
        btn.classList.remove('acl-done');
        btn.textContent = label;
      };
      btn.addEventListener('click', () => copyLogin(a, field, btn));
      btn.addEventListener('blur', reset);
      btn.addEventListener('pointerleave', reset);
      return btn;
    };
    if (a.username) {
      lines.push(h('div', { class: 'acl-line' }, h('span', { class: 'acl-k', text: 'Username' }), h('span', { class: 'acl-user', text: a.username }), copyBtn('username', 'Copy username')));
    }
    if (a.hasPassword) {
      const open = !!(S.revealed && S.revealed.id === a.id);
      lines.push(
        h(
          'div',
          { class: 'acl-line' },
          h('span', { class: 'acl-k', text: 'Password' }),
          h('span', { class: 'acl-secret', text: open ? S.revealed.value : '••••••••••' }),
          h('button', {
            class: 'btn btn-quiet acl-btn acl-eye',
            type: 'button',
            'data-fk': `${a.id}:reveal`,
            title: open ? 'Hide the password' : 'Show the password for 10 seconds',
            'aria-label': open ? `Hide the password of ${riotId(a)}` : `Show the password of ${riotId(a)} for 10 seconds`,
            'aria-pressed': open ? 'true' : 'false',
            onclick: () => reveal(a),
          }, eyeIcon(open)),
          copyBtn('password', 'Copy password')
        )
      );
    }
    lines.push(staySignedInLine(a));
    if (a.penalty) lines.push(h('div', { class: 'acl-line' }, h('span', { class: 'acl-k', text: 'Active penalty:' }), h('span', { class: 'acl-penalty', text: a.penalty })));
    return h('div', { class: 'acl-lines' }, lines);
  }

  // ---------- rows ----------
  function row(a) {
    const { h, rankPill, ago } = UI();
    const id = riotId(a);

    if (S.editId === a.id && editForm) {
      return h(
        'div',
        { class: 'ac-row ac-row-editing', role: 'listitem' },
        h('div', { class: 'ac-rank' }, rankPill({ tier: a.tier })),
        h('div', { class: 'ac-main' }, h('div', { class: 'ac-line' }, h('span', { class: 'ac-name', text: a.name }), a.tag ? h('span', { class: 'ac-tag', text: '#' + a.tag }) : null), editForm.el)
      );
    }

    const meta = [a.region ? regionLabel(a.region) : null, a.level != null ? `Level ${a.level}` : null, a.rr != null && a.tier >= 3 ? `${a.rr} RR` : null].filter(Boolean);
    const badges = [];
    if (a.current) badges.push(h('span', { class: 'badge badge-you ac-badge', text: 'Signed in now' }));
    if (a.auto) badges.push(h('span', { class: 'badge ac-badge', title: a.updatedAt ? `Last updated ${ago(a.updatedAt)}` : null, text: 'Updated automatically' }));

    const copyBtn = h('button', { class: 'btn btn-quiet ac-btn', type: 'button', 'data-fk': `${a.id}:copy`, 'aria-label': `Copy Riot ID ${id}`, text: 'Copy Riot ID' });
    const uncopy = () => {
      if (!copyBtn.classList.contains('ac-copied')) return;
      copyBtn.classList.remove('ac-copied');
      copyBtn.textContent = 'Copy Riot ID';
    };
    copyBtn.addEventListener('click', () => copy(a, copyBtn));
    copyBtn.addEventListener('blur', uncopy);
    copyBtn.addEventListener('pointerleave', uncopy);

    // Removing takes two clicks: the first one only arms the button.
    const removeBtn = h('button', { class: 'btn btn-quiet ac-btn ac-remove', type: 'button', 'data-fk': `${a.id}:remove`, 'aria-label': `Remove ${id}`, text: 'Remove' });
    const disarm = () => {
      if (!removeBtn.classList.contains('ac-armed')) return;
      removeBtn.classList.remove('ac-armed');
      removeBtn.textContent = 'Remove';
      removeBtn.setAttribute('aria-label', `Remove ${id}`);
    };
    removeBtn.addEventListener('click', () => {
      if (S.busy) return;
      if (removeBtn.classList.contains('ac-armed')) {
        remove(a);
        return;
      }
      removeBtn.classList.add('ac-armed');
      removeBtn.textContent = 'Click again to remove';
      removeBtn.setAttribute('aria-label', `Click again to remove ${id}`);
    });
    removeBtn.addEventListener('blur', disarm);
    removeBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') disarm();
    });

    // Clicking the account (anywhere but its buttons and text you may want to select) opens its match history.
    const openHistory = (e) => {
      if (e && e.target && e.target.closest('button, a, input, select, textarea, label, .acl-user, .acl-secret, .ac-note')) return;
      openDetail(a);
    };
    return h(
      'div',
      { class: 'ac-row acl-open' + (a.current ? ' ac-row-current' : ''), role: 'listitem', onclick: openHistory },
      h('div', { class: 'ac-rank' }, rankPill({ tier: a.tier })),
      h(
        'div',
        { class: 'ac-main' },
        h(
          'div',
          { class: 'ac-line' },
          h(
            'button',
            { class: 'linklike ac-id', type: 'button', 'data-fk': `${a.id}:open`, title: 'Open match history', 'aria-label': `Open the match history of ${id}`, onclick: () => openDetail(a) },
            h('span', { class: 'ac-name', text: a.name }),
            a.tag ? h('span', { class: 'ac-tag', text: '#' + a.tag }) : null
          ),
          badges
        ),
        meta.length ? h('div', { class: 'ac-meta muted', text: meta.join(' · ') }) : null,
        loginLines(a),
        a.note ? h('p', { class: 'ac-note', text: a.note }) : null
      ),
      h(
        'div',
        { class: 'ac-actions' },
        copyBtn,
        h('button', { class: 'btn btn-quiet ac-btn', type: 'button', 'data-fk': `${a.id}:edit`, 'aria-label': `Edit ${id}`, text: 'Edit', onclick: () => openEdit(a) }),
        removeBtn
      )
    );
  }

  function listKids() {
    const { h } = UI();
    if (S.list === null) {
      if (S.error) {
        return [
          h(
            'div',
            { class: 'ac-state ac-state-error', role: 'alert' },
            h('strong', { text: 'Couldn’t load your accounts' }),
            h('p', { text: S.error }),
            h('button', {
              class: 'btn btn-quiet',
              type: 'button',
              'data-fk': 'retry',
              text: 'Try again',
              onclick: () => {
                load();
                paint();
              },
            })
          ),
        ];
      }
      return [h('div', { class: 'ac-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: 'Loading your accounts…' }))];
    }
    if (!S.list.length) {
      return [
        h(
          'div',
          { class: 'ac-empty' },
          h('strong', { text: 'No saved accounts yet' }),
          h('p', { class: 'muted', text: 'The account you’re signed in to appears here by itself while VALORANT or the Riot Client is open. Add your other accounts by hand to keep their Riot ID and rank at hand.' })
        ),
      ];
    }
    return S.list.map(row);
  }

  function build() {
    const { h } = UI();
    $.count = h('span', { class: 'muted ac-total' });
    $.addBtn = h('button', { class: 'btn', type: 'button', 'data-fk': 'add-open', 'aria-expanded': 'false', text: 'Add account', onclick: openAdd });
    addForm = makeForm(null);
    $.addBox = h('section', { class: 'ac-add', 'aria-label': 'Add an account' }, h('h3', { text: 'Add an account' }), addForm.el);
    $.notice = h('p', { class: 'ac-notice', role: 'status' });
    $.list = h('div', { class: 'ac-list', role: 'list', 'aria-label': 'Saved accounts' });
    root = h(
      'div',
      { class: 'ac-root' },
      h('div', { class: 'section-head' }, h('h2', { text: 'Accounts' }), $.count, $.addBtn),
      h('p', { class: 'note ac-promise', text: 'Passwords are encrypted with your Windows account and never leave this PC. Scoutboard never signs in for you. Click an account to see its match history.' }),
      $.addBox,
      $.notice,
      $.list
    );
  }

  function paintNotice() {
    if (!root) return;
    $.notice.textContent = S.notice ? S.notice.text : '';
    $.notice.className = 'ac-notice' + (S.notice ? ' ac-notice-' + S.notice.tone : '');
    $.notice.hidden = !S.notice;
  }

  /** Bring the page in line with the state. The forms keep what is typed in them. */
  function paint() {
    if (!root) return;
    const keep = mark();
    const n = S.list ? S.list.length : 0;
    $.count.textContent = S.list ? (n === 1 ? '1 saved' : `${n} saved`) : '';
    $.addBtn.disabled = S.list === null;
    $.addBtn.setAttribute('aria-expanded', String(S.adding));
    $.addBtn.textContent = S.adding ? 'Close' : 'Add account';
    $.addBtn.classList.toggle('btn-quiet', S.adding);
    $.addBox.hidden = !S.adding;
    paintNotice();
    $.list.replaceChildren(...listKids());
    restore(keep);
  }

  /** After something finished in the background: update the page if it is showing. */
  function refresh() {
    if (root && root.isConnected) paint();
    else if (UI()) UI().render();
  }

  // ---------- one account's match history (the list and scoreboards from matches.js) ----------
  const browsers = new Map(); // account id -> match browser, the most recent last
  let listScroll = 0;

  function browserFor(a) {
    const id = a.id;
    let b = browsers.get(id);
    if (b) {
      browsers.delete(id);
      browsers.set(id, b);
      return b;
    }
    const { h } = UI();
    const call = async (names, arg) => {
      const f = fn(...names);
      if (!f) return { ok: false, code: 'MISSING', message: NOT_LOADED };
      return f(arg);
    };
    b = window.ScoutMatches.browser({
      fetchPage: (page) => call(['accountMatches'], { id, page }),
      fetchMatch: (matchId) => call(['accountMatch'], { id, matchId }),
      // "Save replay" on this account's scoreboards (Replays), when the app has it.
      saveReplay: fn('replaySave') ? (matchId) => call(['replaySave'], { matchId, account: id }) : null,
      show: () => UI().render(),
      head: (info) =>
        h(
          'div',
          { class: 'section-head' },
          h('h3', { text: 'Match history' }),
          info.loaded ? h('span', { class: 'muted', text: `${info.count} loaded · every queue` }) : null,
          info.loaded ? h('button', { class: 'btn btn-quiet', type: 'button', text: 'Refresh', disabled: info.loading, onclick: info.refresh }) : null
        ),
      firstError: (err) =>
        err.code === 'UNKNOWN_ACCOUNT'
          ? h('div', { class: 'empty' }, h('div', { class: 'empty-mark', 'aria-hidden': 'true' }), h('h2', { text: 'No match history yet' }), h('p', { text: UNKNOWN_ACCOUNT }))
          : null,
      backLabel: '← Match history',
      loadingText: 'Loading the matches…',
      errorTitle: 'Couldn’t load the matches',
      emptyTitle: 'No matches yet',
      emptyBody: 'Matches this account plays in any queue are listed here with their full scoreboards.',
    });
    browsers.set(id, b);
    while (browsers.size > 4) browsers.delete(browsers.keys().next().value);
    return b;
  }

  function openDetail(a) {
    if (S.busy || !window.ScoutMatches || typeof window.ScoutMatches.browser !== 'function') return;
    const v = document.getElementById('view');
    listScroll = v ? v.scrollTop : 0;
    hideSecret();
    S.detailId = a.id;
    browserFor(a).reset(); // back to the list; a failed first load is tried again
    UI().render();
    if (v) v.scrollTop = 0;
    queueMicrotask(() => {
      const back = document.querySelector('.acl-back');
      if (back) back.focus({ preventScroll: true });
    });
  }

  function closeDetail() {
    const id = S.detailId;
    S.detailId = null;
    UI().render();
    const v = document.getElementById('view');
    if (v) v.scrollTop = listScroll;
    if (id) focusKey(`${id}:open`);
  }

  function detailView() {
    const { h, rankPill, tierInfo } = UI();
    const a = (S.list || []).find((x) => x.id === S.detailId);
    if (!a) {
      S.detailId = null;
      return null;
    }
    const meta = [tierInfo(a.tier).name, a.region ? regionLabel(a.region) : null, a.level != null ? `Level ${a.level}` : null, a.rr != null && a.tier >= 3 ? `${a.rr} RR` : null].filter(Boolean);
    const head = h(
      'div',
      { class: 'acl-head' },
      h('div', { class: 'acl-head-rank' }, rankPill({ tier: a.tier })),
      h(
        'div',
        { class: 'ac-main' },
        h('div', { class: 'ac-line' }, h('h2', {}, h('span', { class: 'ac-name', text: a.name }), a.tag ? h('span', { class: 'ac-tag', text: '#' + a.tag }) : null), a.current ? h('span', { class: 'badge badge-you ac-badge', text: 'Signed in now' }) : null),
        meta.length ? h('div', { class: 'ac-meta muted', text: meta.join(' · ') }) : null
      )
    );
    const b = browserFor(a);
    const back = b.isOpen() ? null : h('button', { class: 'btn btn-quiet gm-back acl-back', type: 'button', text: '← All accounts', onclick: closeDetail });
    return [back, head, b.view()];
  }

  /** Back to the list of accounts (the Accounts item in the sidebar does this). */
  function reset() {
    if (S.detailId === null) return;
    S.detailId = null;
    listScroll = 0;
  }
  // The sidebar's Accounts item always goes back to the list, even from a match history.
  // (This file loads before app.js, so this runs before app.js draws the page.)
  const navItem = document.querySelector('.nav-item[data-view="accounts"]');
  if (navItem) navItem.addEventListener('click', reset);

  function view() {
    const ui = UI();
    if (!ui) return null;
    if (S.detailId !== null) {
      const detail = detailView();
      if (detail) return detail;
    }
    if (!root) build();
    // Coming to the page, or the app now shows another account or sample data: read the list again.
    const arriving = !root.isConnected;
    const key = sourceKey(currentSnap());
    if (!S.loading && (arriving || (S.list === null && !S.error) || (S.list !== null && key !== S.source))) load(key);
    const keep = mark();
    paint();
    // app.js puts the same page back into the window, which drops focus: hand it back.
    if (keep) queueMicrotask(() => restore(keep));
    return root;
  }

  window.ScoutAccounts = { view, reset };
})();

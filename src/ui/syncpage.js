(() => {
  'use strict';
  const trParts = (k, els, fb) => { const s = tr(k, null, fb); const out = []; let last = 0; s.replace(/\{(\w+)\}/g, (m, name, at) => { out.push(s.slice(last, at), els[name] != null ? els[name] : m); last = at + m.length; return m; }); out.push(s.slice(last)); return out.filter((x) => x !== ''); };
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  // The "Settings sync" page: save the VALORANT settings of the account you're
  // signed in to, and copy them onto another account with one button.
  // app.js routes the 'sync' view here (window.ScoutSync.view).
  //
  // The page only asks the main process (syncList, syncSave, syncApply, syncUndo,
  // syncRename, syncRemove, syncSetDefault); it never talks to the game itself.
  // Before every copy the main process keeps one hidden copy of the account's
  // settings (replaced on every copy), so the notice right after a copy offers Undo.
  // There is no list of backups.
  // Helpers come from window.ScoutUI (set by app.js, which loads after this file),
  // so they are looked up when needed, never at load time.
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const NAME_MAX = 40;
  const NOT_LOADED = () => (tr('sy.settingsSyncDidntLoad', null, 'Settings sync didn’t load. Restart Entry to try again.'));
  const GAME_OPEN = () => (tr('sy.closeValorantFirstKeep', null, 'Close VALORANT first (keep the Riot Client open), then press Copy settings again.'));

  // A friendly sentence for every failure the main process can answer with.
  const MESSAGES = {
    get NOT_SIGNED_IN() { return tr('sy.signInToThe', null, 'Sign in to the Riot Client first, then try again.'); },
    get NOT_FOUND() { return tr('sy.thoseSettingsArentSaved', null, 'Those settings aren’t saved any more. The list has been refreshed.'); },
    get GAME_OPEN() { return GAME_OPEN(); },
    get NETWORK() { return tr('sy.couldntReachRiotsSettings', null, 'Couldn’t reach Riot’s settings service. Check your internet connection, then try again.'); },
    get WRITE() { return tr('sy.couldntWriteTheSettings', null, 'Couldn’t write the settings. Try again in a moment; if it keeps happening, restart Entry.'); },
    get MISSING() { return NOT_LOADED(); },
  };
  function failText(r, fallback) {
    const code = r && typeof r.code === 'string' ? r.code : null;
    if (code && MESSAGES[code]) return MESSAGES[code];
    if (r && typeof r.message === 'string' && r.message.trim()) {
      const m = kn(r.message.trim());
      return /[.!?]$/.test(m) ? m : m + '.';
    }
    return fallback || tr('sy.somethingWentWrongTry', null, 'Something went wrong. Try again.');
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

  // ---------- state ----------
  const S = {
    data: null, // { profiles, defaultId, current } from the last good syncList()
    loading: false,
    error: null, // why the first load failed
    source: null,
    seq: 0,
    busy: null, // what is on its way: e.g. 'apply:<id>'
    notice: null, // { tone: 'ok' | 'bad', text, undo?: { id: backupId|null, account } }
    renameId: null,
  };

  const str = (v) => (typeof v === 'string' ? v : '');
  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  function cleanProfile(p) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) return null;
    const s = p.summary && typeof p.summary === 'object' ? p.summary : {};
    return {
      id: p.id,
      name: str(p.name) || tr('sy.untitled', null, 'Untitled'),
      kind: p.kind === 'backup' ? 'backup' : 'saved',
      fromAccount: str(p.fromAccount) || null,
      createdAt: numOrNull(p.createdAt) || 0,
      summary: {
        sensitivity: numOrNull(s.sensitivity),
        adsSensitivity: numOrNull(s.adsSensitivity),
        scopedSensitivity: numOrNull(s.scopedSensitivity),
        crosshairCode: str(s.crosshairCode) || null,
        keybindCount: numOrNull(s.keybindCount),
        settingCount: numOrNull(s.settingCount),
      },
    };
  }

  function cleanList(r) {
    const cur = r.current && typeof r.current === 'object' ? r.current : {};
    return {
      // the hidden undo copy is never listed, even if an older main process sends it
      profiles: (Array.isArray(r.profiles) ? r.profiles : []).map(cleanProfile).filter((p) => p && p.kind === 'saved'),
      defaultId: str(r.defaultId) || null,
      current: { account: str(cur.account) || null, canApply: cur.canApply === true, reason: str(cur.reason) || null },
    };
  }

  /** Changes when what the page shows may have changed by itself: another account, the game opened or closed. */
  function sourceKey(snap) {
    if (!snap) return 'none';
    const a = snap.account;
    return [snap.status, snap.clientOnly ? 'client' : 'game', a ? `${a.name}#${a.tag}` : ''].join('|');
  }
  const currentSnap = () => {
    const ui = UI();
    return ui && typeof ui.snap === 'function' ? ui.snap() : null;
  };

  // ---------- loading ----------
  async function load(key) {
    const seq = ++S.seq;
    const forKey = key || sourceKey(currentSnap());
    S.loading = true;
    const r = await call('syncList');
    if (seq !== S.seq) return; // a newer request is on its way
    S.loading = false;
    S.source = forKey;
    if (r.ok) {
      S.data = cleanList(r);
      S.error = null;
      if (S.renameId && !S.data.profiles.some((p) => p.id === S.renameId)) S.renameId = null;
    } else if (S.data === null) {
      S.error = failText(r, tr('sy.couldntReadYourSaved', null, 'Couldn’t read your saved settings.'));
    }
    refresh();
  }

  if (typeof api.onSnapshot === 'function') {
    api.onSnapshot((snap) => {
      if (!root || !root.isConnected || S.loading || S.busy) return;
      const key = sourceKey(snap);
      if (key !== S.source) load(key);
    });
  }

  // ---------- formatting ----------
  function sens(v) {
    if (v == null) return '–';
    const t = Number(v.toFixed(3));
    return t.toFixed(Math.max(2, (String(t).split('.')[1] || '').length));
  }

  function summaryLine(s) {
    const parts = [];
    if (s.sensitivity != null) parts.push(tr('sy.sensitivity', { sensitivity: sens(s.sensitivity) }, 'Sensitivity {sensitivity}'));
    if (s.adsSensitivity != null) parts.push(tr('sy.aimDownSights', { adsSensitivity: sens(s.adsSensitivity) }, 'Aim down sights {adsSensitivity}'));
    if (s.scopedSensitivity != null) parts.push(tr('sy.scoped', { scopedSensitivity: sens(s.scopedSensitivity) }, 'Scoped {scopedSensitivity}'));
    if (s.keybindCount != null) parts.push((s.keybindCount === 1 ? tr('sy.oneKeybind', null, '1 keybind') : tr('sy.keybindsN', { n: s.keybindCount }, '{n} keybinds')));
    if (s.settingCount != null) parts.push((s.settingCount === 1 ? tr('sy.oneSetting', null, '1 setting in all') : tr('sy.settingsN', { n: s.settingCount }, '{n} settings in all')));
    return parts.length ? parts.join(' · ') : tr('sy.noSummaryForThese', null, 'No summary for these settings');
  }

  const when = (ts) => (ts ? UI().fmtDate(ts) : tr('sy.unknownDate', null, 'unknown date'));

  // ---------- focus kept across redraws ----------
  let root = null;
  const $ = {};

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

  function say(tone, text, undo) {
    S.notice = text ? { tone, text, undo: undo || null } : null;
  }

  // ---------- actions ----------
  async function run(busyKey, fn) {
    if (S.busy) return;
    S.busy = busyKey;
    paint();
    try {
      await fn();
    } finally {
      S.busy = null;
    }
    refresh();
  }

  function saveCurrent(e) {
    e.preventDefault();
    const name = $.saveName.value.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    if (!name) {
      say('bad', tr('sy.giveTheseSettingsA', null, 'Give these settings a name first, for example “Main”.'));
      paint();
      $.saveName.focus();
      return;
    }
    run('save', async () => {
      const r = await call('syncSave', name);
      if (r.ok) {
        $.saveName.value = '';
        say('ok', tr('sy.savedSwitchAccountsIn', { name: name }, 'Saved “{name}”. Switch accounts in the Riot Client, then press Copy to this account.'));
      } else {
        say('bad', failText(r, tr('sy.couldntSaveTheSettings', null, 'Couldn’t save the settings. Try again.')));
      }
      await load();
    });
  }

  function apply(p) {
    const account = S.data && S.data.current.account;
    run('apply:' + p.id, async () => {
      const r = await call('syncApply', p.id);
      if (r.ok) {
        // Undo needs the id of the hidden copy, or a main process that undoes the last copy by itself.
        const id = str(r.backupId) || null;
        const canUndo = !!id || r.canUndo === true;
        say('ok', tr('sy.copiedToStartValorant', { name: p.name, v: account || tr('sy.thisAccount', null, 'this account') }, 'Copied “{name}” to {v}. Start VALORANT to play with them.') + (canUndo ? tr('sy.changedYourMindUndo', null, ' Changed your mind? Undo puts back what it had before.') : ''), canUndo ? { id, account } : null);
      } else {
        say('bad', failText(r, tr('sy.couldntCopyTheSettings', null, 'Couldn’t copy the settings. Nothing was changed.')));
      }
      await load();
    });
  }

  function undo(u) {
    run('undo', async () => {
      const r = u.id ? await call('syncUndo', u.id) : await call('syncUndo');
      if (r.ok) say('ok', tr('sy.putBackTheSettings', { v: u.account || tr('sy.thisAccount', null, 'this account') }, 'Put back the settings {v} had before. Start VALORANT to play with them.'));
      else say('bad', failText(r, tr('sy.couldntPutTheSettings', null, 'Couldn’t put the settings back. Try again.')), r.code === 'GAME_OPEN' || r.code === 'NETWORK' || r.code === 'WRITE' ? u : null);
      await load();
    });
  }

  function makeDefault(p) {
    run('default:' + p.id, async () => {
      const r = await call('syncSetDefault', p.id);
      if (r.ok) say('ok', tr('sy.isYourDefaultWhen', { name: p.name }, '“{name}” is your default. When you switch to another account, Entry offers to copy it there with one button.'));
      else say('bad', failText(r, tr('sy.couldntMakeTheseThe', null, 'Couldn’t make these the default. Try again.')));
      await load();
    });
  }

  function rename(p, input) {
    const name = input.value.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    if (!name) {
      say('bad', tr('sy.typeANameOr', null, 'Type a name, or press Cancel.'));
      paintNotice();
      input.focus();
      return;
    }
    if (name === p.name) {
      S.renameId = null;
      paint();
      focusKey(`${p.id}:rename`);
      return;
    }
    run('rename:' + p.id, async () => {
      const r = await call('syncRename', p.id, name);
      if (r.ok) {
        S.renameId = null;
        say('ok', tr('sy.renamedTo', { name: name }, 'Renamed to “{name}”.'));
      } else {
        say('bad', failText(r, tr('sy.couldntRenameThemTry', null, 'Couldn’t rename them. Try again.')));
      }
      await load();
    });
  }

  function remove(p) {
    run('remove:' + p.id, async () => {
      const r = await call('syncRemove', p.id);
      if (r.ok) say('ok', tr('xh.deleted', { name: p.name }, 'Deleted “{name}”.'));
      else say('bad', failText(r, tr('sy.couldntDeleteThemTry', null, 'Couldn’t delete them. Try again.')));
      await load();
    });
  }

  async function copyCode(code, btn) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(code);
      ok = true;
    } catch {
      ok = false;
    }
    if (ok) {
      btn.textContent = tr('ac.copied', null, 'Copied');
      btn.classList.add('sy-copied');
      say(null);
    } else {
      say('bad', tr('sy.couldntCopySelectThe', null, 'Couldn’t copy. Select the crosshair code and press Ctrl+C.'));
    }
    paintNotice();
  }

  // ---------- pieces ----------
  /** A button that needs a second click (Delete). */
  function twoStep(label, armedLabel, fk, action, extra) {
    const { h } = UI();
    const btn = h('button', Object.assign({ class: 'btn btn-quiet sy-btn sy-remove', type: 'button', 'data-fk': fk, text: label }, extra || {}));
    const disarm = () => {
      if (!btn.classList.contains('sy-armed')) return;
      btn.classList.remove('sy-armed');
      btn.textContent = label;
    };
    btn.addEventListener('click', () => {
      if (S.busy) return;
      if (btn.classList.contains('sy-armed')) action();
      else {
        btn.classList.add('sy-armed');
        btn.textContent = armedLabel;
      }
    });
    btn.addEventListener('blur', disarm);
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') disarm();
    });
    return btn;
  }

  function crosshairLine(s, p) {
    const { h } = UI();
    if (!s.crosshairCode) return h('div', { class: 'sy-cross' }, h('span', { class: 'sy-k', text: tr('nav.crosshair', null, 'Crosshair') }), h('span', { class: 'muted', text: tr('sy.notReadFromThese', null, 'Not read from these settings') }));
    const btn = h('button', { class: 'btn btn-quiet sy-btn sy-copy', type: 'button', 'data-fk': `${p.id}:code`, 'aria-label': tr('sy.copyTheCrosshairCode', { name: p.name }, 'Copy the crosshair code of {name}'), text: tr('xh.copyCode', null, 'Copy code') });
    const reset = () => {
      if (!btn.classList.contains('sy-copied')) return;
      btn.classList.remove('sy-copied');
      btn.textContent = tr('xh.copyCode', null, 'Copy code');
    };
    btn.addEventListener('click', () => copyCode(s.crosshairCode, btn));
    btn.addEventListener('blur', reset);
    btn.addEventListener('pointerleave', reset);
    return h('div', { class: 'sy-cross' }, h('span', { class: 'sy-k', text: tr('nav.crosshair', null, 'Crosshair') }), h('code', { class: 'sy-code', title: s.crosshairCode, text: s.crosshairCode }), btn);
  }

  function renameForm(p) {
    const { h } = UI();
    const input = h('input', {
      class: 'sy-input',
      type: 'text',
      value: p.name,
      maxlength: String(NAME_MAX),
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': tr('sy.newNameFor', { name: p.name }, 'New name for {name}'),
      'data-fk': `${p.id}:rename-input`,
    });
    const cancel = () => {
      if (S.busy) return;
      S.renameId = null;
      say(null);
      paint();
      focusKey(`${p.id}:rename`);
    };
    return h(
      'form',
      {
        class: 'sy-rename',
        autocomplete: 'off',
        onsubmit: (e) => {
          e.preventDefault();
          rename(p, input);
        },
        onkeydown: (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          }
        },
      },
      input,
      h('button', { class: 'btn sy-btn', type: 'submit', 'data-fk': `${p.id}:rename-save`, disabled: !!S.busy, text: tr('sy.saveName', null, 'Save name') }),
      h('button', { class: 'btn btn-quiet sy-btn', type: 'button', 'data-fk': `${p.id}:rename-cancel`, text: tr('ac.cancel', null, 'Cancel'), onclick: cancel })
    );
  }

  function profileRow(p) {
    const { h, ago } = UI();
    const d = S.data;
    const cur = d.current.account;
    const isDefault = d.defaultId === p.id;
    const busy = !!S.busy;
    const mine = !!cur && p.fromAccount === cur;
    const s = p.summary;

    const badges = [];
    if (isDefault) badges.push(h('span', { class: 'badge badge-you', title: tr('sy.offeredWithOneButton', null, 'Offered with one button when you switch to another account'), text: tr('sy.default', null, '★ Default') }));
    if (mine) badges.push(h('span', { class: 'badge', text: tr('sy.fromThisAccount', null, 'From this account') }));

    const applying = S.busy === 'apply:' + p.id;
    const actions = [
      h('button', {
        class: 'btn sy-btn',
        type: 'button',
        'data-fk': `${p.id}:apply`,
        disabled: busy || !cur,
        title: !cur ? tr('sy.signInToThe2', null, 'Sign in to the Riot Client first') : null,
        'aria-label': tr('sy.copyTo', { name: p.name, v: cur || tr('sy.thisAccount', null, 'this account') }, 'Copy {name} to {v}'),
        text: applying ? tr('app.copying', null, 'Copying…') : tr('sy.copyToThisAccount', null, 'Copy to this account'),
        onclick: () => apply(p),
      }),
    ];
    if (!isDefault) {
      actions.push(h('button', { class: 'btn btn-quiet sy-btn', type: 'button', 'data-fk': `${p.id}:default`, disabled: busy, title: tr('sy.offerTheseWithOne', null, 'Offer these with one button when you switch to another account'), text: tr('sy.makeDefault', null, '★ Make default'), onclick: () => makeDefault(p) }));
    }
    actions.push(
      h('button', {
        class: 'btn btn-quiet sy-btn',
        type: 'button',
        'data-fk': `${p.id}:rename`,
        disabled: busy,
        text: tr('bd.rename', null, 'Rename'),
        onclick: () => {
          S.renameId = p.id;
          say(null);
          paint();
          focusKey(`${p.id}:rename-input`);
        },
      }),
      twoStep(tr('bd.delete', null, 'Delete'), tr('bd.clickAgainToDelete', null, 'Click again to delete'), `${p.id}:remove`, () => remove(p), { disabled: busy, 'aria-label': tr('xh.delete', { name: p.name }, 'Delete {name}') })
    );

    return h(
      'div',
      { class: 'sy-row' + (isDefault ? ' sy-row-default' : ''), role: 'listitem' },
      h(
        'div',
        { class: 'sy-main' },
        S.renameId === p.id ? renameForm(p) : h('div', { class: 'sy-line' }, h('span', { class: 'sy-name', text: p.name }), badges),
        h('div', { class: 'sy-meta', text: summaryLine(s) }),
        crosshairLine(s, p),
        h('div', { class: 'sy-meta muted', title: p.createdAt ? ago(p.createdAt) : null, text: tr('sy.savedFrom', { v: p.fromAccount || tr('sy.anUnknownAccount', null, 'an unknown account'), createdAt: when(p.createdAt) }, 'Saved from {v} · {createdAt}') })
      ),
      h('div', { class: 'sy-actions' }, actions)
    );
  }

  function statusKids() {
    const { h } = UI();
    if (!S.data) return [];
    const c = S.data.current;
    if (!c.account) {
      return [h('span', { class: 'sy-dot sy-dot-off', 'aria-hidden': 'true' }), h('span', { text: tr('sy.notSignedInOpen', null, 'Not signed in. Open the Riot Client and sign in to save or copy settings.') })];
    }
    return [
      h('span', { class: 'sy-dot' + (c.canApply ? ' sy-dot-on' : ' sy-dot-warn'), 'aria-hidden': 'true' }),
      h('span', {}, ...trParts('sy.signedInAsName', { name: h('strong', { text: c.account }) }, 'Signed in as {name}.'), ' ', c.canApply ? h('span', { class: 'sy-good', text: tr('sy.youCanCopySettings', null, 'You can copy settings to this account now.') }) : h('span', { class: 'sy-warn', text: c.reason || GAME_OPEN() })),
    ];
  }

  function listKids() {
    const { h } = UI();
    if (S.data === null) {
      if (S.error) {
        return [
          h(
            'div',
            { class: 'sy-state sy-state-error', role: 'alert' },
            h('strong', { text: tr('sy.couldntLoadSettingsSync', null, 'Couldn’t load Settings sync') }),
            h('p', { text: S.error }),
            h('button', {
              class: 'btn btn-quiet',
              type: 'button',
              'data-fk': 'retry',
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
      return [h('div', { class: 'sy-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: tr('sy.loadingYourSavedSettings', null, 'Loading your saved settings…') }))];
    }
    const saved = S.data.profiles;
    const kids = [h('div', { class: 'sy-sub' }, h('h3', { text: tr('sy.savedSettings', null, 'Saved settings') }), saved.length ? h('span', { class: 'muted', text: String(saved.length) }) : null)];
    if (!saved.length) {
      kids.push(h('p', { class: 'sy-empty muted', text: tr('sy.nothingSavedYetSign', null, 'Nothing saved yet. Sign in to the account whose settings you like and press Save current settings.') }));
    } else {
      kids.push(h('div', { class: 'sy-list', role: 'list', 'aria-label': tr('sy.savedSettings', null, 'Saved settings') }, saved.map(profileRow)));
    }
    return kids;
  }

  function build() {
    const { h } = UI();
    $.status = h('p', { class: 'sy-status', role: 'status' });
    $.saveName = h('input', { class: 'sy-input', type: 'text', maxlength: String(NAME_MAX), placeholder: tr('sy.nameEGMain', null, 'Name, e.g. Main'), autocomplete: 'off', spellcheck: 'false', 'aria-label': tr('sy.nameForTheseSettings', null, 'Name for these settings'), 'data-fk': 'save-name' });
    $.saveBtn = h('button', { class: 'btn', type: 'submit', 'data-fk': 'save', text: tr('sy.saveCurrentSettings', null, 'Save current settings') });
    $.saveLabel = h('span', { class: 'sy-label' });
    $.saveForm = h(
      'form',
      {
        class: 'sy-save',
        autocomplete: 'off',
        onsubmit: saveCurrent,
        oninput: () => {
          if (S.notice && S.notice.tone === 'bad') {
            say(null);
            paintNotice();
          }
        },
      },
      $.saveLabel,
      h('div', { class: 'sy-save-row' }, $.saveName, $.saveBtn)
    );
    $.notice = h('div', { class: 'sy-notice', role: 'status' });
    $.list = h('div', { class: 'sy-lists' });
    const step = (n, text) => h('li', {}, h('span', { class: 'sy-step-n', 'aria-hidden': 'true', text: String(n) }), h('span', { text }));
    root = h(
      'div',
      { class: 'sy-root' },
      h('div', { class: 'section-head' }, h('h2', { text: tr('nav.sync', null, 'Settings sync') })),
      h('p', { class: 'note sy-intro', text: tr('sy.copiesYourValorantSettings', null, 'Copies your VALORANT settings (sensitivity, crosshair, keybinds, HUD, minimap, audio and most of the Settings menu) from one of your accounts to another.') }),
      h('p', { class: 'note sy-warn', text: tr('sy.itWillNotChange', null, 'It will not change your graphics settings or your enemy highlight (player outline) colour. Set those in the game on each account.') }),
      $.status,
      h(
        'ol',
        { class: 'sy-steps', 'aria-label': tr('sy.howItWorks', null, 'How it works') },
        step(1, tr('sy.signInToThe3', null, 'Sign in to the account with the settings you like → Save.')),
        step(2, tr('sy.switchAccountsInThe', null, 'Switch accounts in the Riot Client.')),
        step(3, tr('sy.pressCopySettings', null, 'Press Copy settings.')),
        step(4, tr('sy.startValorant', null, 'Start VALORANT.'))
      ),
      $.saveForm,
      $.notice,
      $.list
    );
  }

  function paintNotice() {
    if (!root) return;
    const { h } = UI();
    const n = S.notice;
    $.notice.hidden = !n;
    $.notice.className = 'sy-notice' + (n ? ' sy-notice-' + n.tone : '');
    if (!n) {
      $.notice.replaceChildren();
      return;
    }
    const kids = [h('span', { text: n.text })];
    if (n.undo) {
      const u = n.undo;
      // Undo belongs to the account the copy went to; after a switch it would hit the wrong one.
      const cur = S.data && S.data.current.account;
      const other = !!u.account && !!cur && u.account !== cur;
      kids.push(
        h('button', {
          class: 'btn btn-quiet sy-btn sy-undo',
          type: 'button',
          'data-fk': 'notice-undo',
          disabled: !!S.busy || other || !cur,
          title: other ? tr('sy.signInToAgain', { account: u.account }, 'Sign in to {account} again to undo.') : tr('sy.putBackTheSettings2', { v: u.account || tr('sy.thisAccount', null, 'this account') }, 'Put back the settings {v} had before the copy'),
          text: S.busy === 'undo' ? tr('sy.undoing', null, 'Undoing…') : tr('app.undo', null, 'Undo'),
          onclick: () => undo(u),
        })
      );
    }
    $.notice.replaceChildren(...kids);
  }

  function paint() {
    if (!root) return;
    const keep = mark();
    const d = S.data;
    const account = d && d.current.account;
    $.status.hidden = !d;
    $.status.replaceChildren(...statusKids());
    $.saveLabel.textContent = account ? tr('sy.saveTheSettingsHas', { account: account }, 'Save the settings {account} has right now') : tr('sy.signInToThe4', null, 'Sign in to the Riot Client to save its settings');
    $.saveName.disabled = !account || !!S.busy;
    $.saveBtn.disabled = !account || !!S.busy;
    $.saveBtn.textContent = S.busy === 'save' ? tr('mt.saving', null, 'Saving…') : tr('sy.saveCurrentSettings', null, 'Save current settings');
    paintNotice();
    $.list.replaceChildren(...listKids());
    restore(keep);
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
    const key = sourceKey(currentSnap());
    if (!S.loading && !S.busy && (arriving || (S.data === null && !S.error) || key !== S.source)) load(key);
    const keep = mark();
    paint();
    if (keep) queueMicrotask(() => restore(keep));
    return root;
  }

  // A new language: the page is built again (app.js draws it a tick later).
  window.addEventListener('scout:lang', () => {
    root = null;
  });
  window.ScoutSync = { view };
})();

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutUpdateNote = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // The pink update card's text for each state. `t(key, vars, fallback)` is the i18n lookup.
  //   note        { version, url }                               → "New update available · v1.3.1"  [Download]
  //   downloading { kind:'auto', phase:'downloading', version, percent } → "Downloading update · v1.3.1 · 42%"
  //   ready       { kind:'auto', phase:'ready', version }        → "Update ready · v1.3.1"  [Restart]

  const okVersion = (v) => {
    const s = String(v == null ? '' : v).replace(/^v/i, '').trim();
    return /^[0-9A-Za-z.+-]{1,40}$/.test(s) ? s : '';
  };
  const plain = (key, vars, fallback) => String(fallback).replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] != null ? vars[k] : ''));

  /** The state a value from the main process stands for, or null when it isn't usable. */
  function normalize(u) {
    if (!u || typeof u !== 'object') return null;
    const version = okVersion(u.version);
    if (!version) return null;
    if (u.kind === 'auto') {
      if (u.phase === 'downloading') {
        const n = Number(u.percent);
        const percent = Number.isFinite(n) ? Math.max(0, Math.min(100, Math.floor(n))) : 0;
        return { state: 'downloading', version, percent };
      }
      if (u.phase === 'ready') return { state: 'ready', version };
      return null;
    }
    const url = typeof u.url === 'string' && /^https:\/\/github\.com\//.test(u.url) ? u.url : null;
    return { state: 'note', version, url };
  }

  /** { text, action, actionTitle, autoHide } for a normalized state. action: 'download' | 'restart' | null. */
  function noteText(n, t) {
    const tr = typeof t === 'function' ? t : plain;
    if (!n) return null;
    const v = n.version;
    if (n.state === 'downloading') {
      return { text: tr('upd.downloading', { v, p: n.percent }, `Downloading update · v${v} · ${n.percent}%`), action: null, autoHide: false };
    }
    if (n.state === 'ready') {
      return { text: tr('upd.ready', { v }, `Update ready · v${v}`), action: 'restart', actionText: tr('upd.restart', null, 'Restart'), autoHide: false };
    }
    return { text: tr('upd.available', { v }, `New update available · v${v}`), action: n.url ? 'download' : null, actionText: tr('upd.download', null, 'Download'), autoHide: true };
  }

  return { normalize, noteText };
});

'use strict';
// Entry's troubleshooting log: %AppData%\Entry\logs\entry.log, at most ~1 MB per
// file and 3 files (entry.log, entry.1.log, entry.2.log). It records which step
// of connecting worked or failed and, per request, the service, the path with
// IDs taken out, the status, Riot's error code and how long it took.
//
// It never holds tokens, passwords, cookies or account IDs: every line goes
// through redact() before it is written, whatever the caller passed in.

const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 1024 * 1024;
const FILES = 3;

const RULES = [
  // JSON Web Tokens (access and entitlements tokens)
  [/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g, '<token>'],
  // Authorization headers and the like
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 <token>'],
  // key=value or "key": "value" pairs that name a secret
  [/((?:access_?token|entitlements?_?token|id_?token|token|password|passwd|secret|cookie|set-cookie|ssid|clid|csid|tdid|sub|puuid|subject|authorization)["']?\s*[:=]\s*["']?)[^"',;&\s}]+/gi, '$1<redacted>'],
  // account IDs and any other UUID
  [/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, '<id>'],
  // Windows user folders
  [/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"']+/gi, '$1<user>'],
  // long opaque strings (keys, hashes, base64 blobs)
  [/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '<redacted>'],
];

/** The text with tokens, IDs, cookies and user names taken out. */
function redact(text) {
  let s = String(text == null ? '' : text);
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s;
}

/** One log line from an event object: "2026-12-18T10:00:00.000Z request kind=pd path=… status=429". */
function format(ev, now = new Date()) {
  const e = ev && typeof ev === 'object' ? ev : { message: String(ev) };
  const parts = [now.toISOString(), String(e.area || 'app')];
  for (const [k, v] of Object.entries(e)) {
    if (k === 'area' || v === undefined || v === null || v === '') continue;
    const val = typeof v === 'object' ? JSON.stringify(v) : String(v);
    parts.push(`${k}=${/\s/.test(val) ? JSON.stringify(val) : val}`);
  }
  return redact(parts.join(' ')).replace(/[\r\n]+/g, ' ') + '\n';
}

class Logger {
  /**
   * @param {object} opts
   * @param {string} opts.dir         the logs folder (created when needed)
   * @param {number} [opts.maxBytes]  rotate once entry.log reaches this size
   * @param {number} [opts.files]     files kept, entry.log included
   */
  constructor({ dir, maxBytes = MAX_BYTES, files = FILES, now = () => new Date() } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'entry.log');
    this.maxBytes = maxBytes;
    this.files = Math.max(1, files);
    this.now = now;
    this.size = null;
    this.recent = []; // the last lines, for "Copy diagnostics"
  }

  rotate() {
    for (let i = this.files - 1; i >= 1; i--) {
      const from = i === 1 ? this.file : path.join(this.dir, `entry.${i - 1}.log`);
      const to = path.join(this.dir, `entry.${i}.log`);
      try {
        if (fs.existsSync(from)) fs.renameSync(from, to);
      } catch {
        /* a locked file: keep writing to the current one */
      }
    }
    if (this.files === 1) {
      try {
        fs.unlinkSync(this.file);
      } catch {
        /* nothing to remove */
      }
    }
    this.size = 0;
  }

  /** Write one event. Never throws. */
  log(ev) {
    let line;
    try {
      line = format(ev, this.now());
    } catch {
      return;
    }
    this.recent.push(line.trimEnd());
    if (this.recent.length > 200) this.recent.shift();
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      if (this.size === null) {
        try {
          this.size = fs.statSync(this.file).size;
        } catch {
          this.size = 0;
        }
      }
      if (this.size + Buffer.byteLength(line) > this.maxBytes) this.rotate();
      fs.appendFileSync(this.file, line);
      this.size += Buffer.byteLength(line);
    } catch {
      /* a full disk or a locked file never stops the app */
    }
  }

  /** The last `n` lines written this run (already redacted). */
  tail(n = 40) {
    return this.recent.slice(-n);
  }
}

module.exports = { Logger, redact, format, MAX_BYTES, FILES };

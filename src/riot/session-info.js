'use strict';
// "Stay signed in" for the account signed in to the Riot Client on this PC: on or off, and
// until when the saved sign-in lasts. Read-only, local, no network.
//
// Where it comes from: %LocalAppData%\Riot Games\Riot Client\Data\RiotGamesPrivateSettings.yaml.
// The Riot Client writes the saved ("Stay signed in") login there. Two layouts are known from
// public sources (account switchers that read this file: klNuno/accshift session.rs and yaml.rs,
// ArtemChig/LeagueSwitcher docs/RESEARCH.md, a TcNo-Acc-Switcher fork's riotkeepalive/store.go,
// zayKenyon/VALORANT-rank-yoinker account_config.py, ValUtils/ValChange riot/cookies.py):
//
//   Riot Client 137 and later ("PSL"):
//     psl:
//       authorization:
//         riot-client:
//           last_token_creation_time: <Unix ms, the last sign-in or refresh>
//           max_duration_between_restores: <seconds, about 453 days>
//           refresh_token: <present only while a sign-in is saved>
//   Older clients:
//     riot-login:
//       persist:
//         session:
//           cookies:
//           - name: "ssid"        <- the saved sign-in cookie
//             value: <...>
//
// A saved sign-in lasts until last_token_creation_time + max_duration_between_restores. The
// client renews it each time it signs in with it, so the date moves forward with use. The older
// layout has no expiry in the file, so expiresAt stays null there.
//
// Privacy: the file holds tokens and cookies. This module reads it one line at a time and keeps
// only yes/no flags and the two numbers above. A token or cookie value is checked for being
// non-empty and then dropped with the line; nothing is decoded, kept, logged or sent anywhere.

const fs = require('node:fs');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');

const MAX_BYTES = 2 * 1024 * 1024; // the real file is a few KB; anything far bigger isn't it
const SECONDS_CUTOFF = 1e10; // below this a creation time is in seconds, not milliseconds

function defaultFile() {
  const base = process.env.LOCALAPPDATA || '';
  if (!base) return null;
  return path.join(base, 'Riot Games', 'Riot Client', 'Data', 'RiotGamesPrivateSettings.yaml');
}

/** The value part of a YAML scalar, without quotes or a trailing comment. */
function scalar(raw) {
  let v = String(raw == null ? '' : raw).trim();
  // a trailing " # comment" outside quotes
  if (v[0] !== '"' && v[0] !== "'") {
    const hash = v.search(/\s#/);
    if (hash >= 0) v = v.slice(0, hash).trim();
  } else {
    const q = v[0];
    const end = v.indexOf(q, 1);
    if (end > 0) v = v.slice(1, end);
  }
  return v;
}

/** True when a YAML value is empty: nothing, '', "", ~, null, {} or []. */
function isEmptyValue(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (t === "''" || t === '""') return true;
  const v = scalar(raw);
  return v === '' || v === '~' || v === '{}' || v === '[]' || v.toLowerCase() === 'null';
}

/** A non-negative whole number from a YAML value, or null. */
function numberValue(raw) {
  const v = scalar(raw);
  if (!/^\d{1,16}$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

/** `key: value` on one line (after any "- "), or null. Only plain keys count. */
function keyValue(trimmed) {
  const m = /^([A-Za-z0-9_.-]+)\s*:(?:\s+(.*)|\s*)$/.exec(trimmed);
  if (!m) return null;
  return { key: m[1], value: m[2] == null ? '' : m[2] };
}

/**
 * Fold the file's lines into a few flags. Only booleans and two numbers survive a line.
 * @param {Iterable<string>} lines
 * @returns {{ known: boolean, psl: { token: boolean, created: number|null, windowS: number|null }, legacySsid: boolean, legacyPersistNull: boolean }}
 */
function scanLines(lines) {
  const out = {
    known: false, // the file looks like the Riot Client's own (one of its top-level sections)
    psl: { token: false, created: null, windowS: null },
    legacySsid: false,
    legacyPersistNull: false,
  };
  let top = null; // current top-level section
  let clientIndent = null; // indent of "riot-client:" under psl
  let persistIndent = null; // indent of "persist:" under riot-login
  let cookiesIndent = null; // indent of "cookies:" under persist.session
  let entry = null; // the cookie list item being read: { indent, ssid, hasValue }

  const closeEntry = () => {
    if (entry && entry.ssid && entry.hasValue) out.legacySsid = true;
    entry = null;
  };

  for (const rawLine of lines) {
    const line = String(rawLine).replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] === '#') continue;
    const indent = line.length - line.trimStart().length;

    // A new top-level section.
    if (indent === 0 && trimmed[0] !== '-') {
      closeEntry();
      clientIndent = persistIndent = cookiesIndent = null;
      const kv = keyValue(trimmed);
      top = kv ? kv.key : null;
      if (top === 'psl' || top === 'riot-login' || top === 'rso-authenticator') out.known = true;
      continue;
    }

    if (top === 'psl') {
      if (clientIndent !== null && indent <= clientIndent) clientIndent = null;
      if (trimmed === 'riot-client:') {
        clientIndent = indent;
        continue;
      }
      if (clientIndent === null) continue;
      const kv = keyValue(trimmed);
      if (!kv) continue;
      if (kv.key === 'refresh_token') out.psl.token = !isEmptyValue(kv.value);
      else if (kv.key === 'last_token_creation_time') out.psl.created = numberValue(kv.value);
      else if (kv.key === 'max_duration_between_restores') out.psl.windowS = numberValue(kv.value);
      continue;
    }

    if (top === 'riot-login') {
      if (persistIndent !== null && indent <= persistIndent) {
        closeEntry();
        persistIndent = cookiesIndent = null;
      }
      if (persistIndent === null) {
        const kv = keyValue(trimmed);
        if (kv && kv.key === 'persist') {
          if (isEmptyValue(kv.value)) {
            if (kv.value.trim()) out.legacyPersistNull = true; // "persist: null"
            else persistIndent = indent; // "persist:" with a block below
          }
        }
        continue;
      }
      if (cookiesIndent !== null && indent < cookiesIndent) {
        closeEntry();
        cookiesIndent = null;
      }
      if (cookiesIndent === null) {
        if (trimmed === 'cookies:') cookiesIndent = indent;
        continue;
      }
      // Inside the cookie list: "- key: value" starts an entry, deeper lines continue it.
      let body = trimmed;
      if (trimmed[0] === '-') {
        closeEntry();
        entry = { indent, ssid: false, hasValue: false };
        body = trimmed.slice(1).trim();
      } else if (!entry || indent <= entry.indent) {
        closeEntry();
        continue;
      }
      const kv = keyValue(body);
      if (!kv) continue;
      if (kv.key === 'name') entry.ssid = scalar(kv.value) === 'ssid';
      else if (kv.key === 'value') entry.hasValue = !isEmptyValue(kv.value);
    }
  }
  closeEntry();
  return out;
}

/**
 * What the flags say, as the app shows it.
 * @returns {{ staySignedIn: boolean|null, expiresAt: number|null, source: string }}
 */
function interpret(scan, now = Date.now()) {
  if (scan.psl.token) {
    let expiresAt = null;
    const { created, windowS } = scan.psl;
    if (created > 0 && windowS > 0) {
      const createdMs = created < SECONDS_CUTOFF ? created * 1000 : created;
      expiresAt = createdMs + windowS * 1000;
    }
    return { staySignedIn: true, expiresAt, expired: expiresAt != null ? expiresAt < now : null, source: 'riot-client' };
  }
  if (scan.legacySsid) return { staySignedIn: true, expiresAt: null, expired: null, source: 'riot-client-legacy' };
  // The file is the Riot Client's, and it holds no saved sign-in: "Stay signed in" is off
  // (or you signed out).
  if (scan.known) return { staySignedIn: false, expiresAt: null, expired: null, source: 'riot-client' };
  return unknown('unrecognised');
}

/** Parse a whole file body (a string). Pure. */
function parseSessionText(text, now) {
  return interpret(scanLines(String(text == null ? '' : text).split('\n')), now);
}

function unknown(source) {
  return { staySignedIn: null, expiresAt: null, expired: null, source };
}

/**
 * Read the Riot Client's saved sign-in state. Never throws.
 * @param {{ file?: string, now?: number }} [opts]
 * @returns {{ staySignedIn: boolean|null, expiresAt: number|null, expired: boolean|null, source: string }}
 */
function readSessionInfo(opts = {}) {
  const file = opts.file || defaultFile();
  const now = opts.now != null ? opts.now : Date.now();
  if (!file) return unknown('no-file');
  let fd = null;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return unknown('no-file');
    if (st.size > MAX_BYTES) return unknown('unrecognised');
    // Read in small pieces and fold each finished line into the flags straight away, so
    // the file's contents are never held as a whole.
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(16 * 1024);
    const decoder = new StringDecoder('utf8'); // a character split across two reads stays whole
    let rest = '';
    const lines = {
      *[Symbol.iterator]() {
        let n;
        while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
          const chunk = rest + decoder.write(buf.subarray(0, n));
          const parts = chunk.split('\n');
          rest = parts.pop();
          for (const p of parts) yield p;
        }
        buf.fill(0);
        rest += decoder.end();
        if (rest) yield rest;
        rest = '';
      },
    };
    return interpret(scanLines(lines), now);
  } catch (e) {
    return unknown(e && e.code === 'ENOENT' ? 'no-file' : 'unreadable');
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* already closed */
      }
    }
  }
}

module.exports = { readSessionInfo, parseSessionText, scanLines, interpret, defaultFile, isEmptyValue, numberValue, scalar };

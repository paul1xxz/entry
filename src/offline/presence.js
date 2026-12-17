'use strict';
// Appear offline: the pure part. Recognises your own outgoing <presence> stanzas in the
// XMPP stream the Riot Client sends to Riot's chat server, and rewrites them to show you
// as offline or on mobile. Nothing else in the stream is read: the scanner only follows
// the tag structure (where each stanza starts and ends) so it can tell a top-level
// <presence> apart from everything else, and it never keeps, logs or returns any other bytes.
//
// Written for Scoutboard from the publicly documented approach of Deceive
// (github.com/molenzwiebel/Deceive). No Deceive code is used.

const MODES = ['online', 'offline', 'mobile'];
const isMode = (m) => MODES.includes(m);

// ---------- a tiny XML reader/writer for one presence stanza ----------
// Keeps attributes and text exactly as they came (raw), so an unchanged part of the
// stanza is written back byte for byte.

function parseFragment(xml) {
  const root = { name: null, attrs: '', children: [] };
  const stack = [root];
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      if (i < n) stack[stack.length - 1].children.push(xml.slice(i));
      break;
    }
    if (lt > i) stack[stack.length - 1].children.push(xml.slice(i, lt));
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt);
      if (end === -1) throw new Error('bad xml');
      stack[stack.length - 1].children.push(xml.slice(lt, end + 3));
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt);
      if (end === -1) throw new Error('bad xml');
      stack[stack.length - 1].children.push(xml.slice(lt, end + 3));
      i = end + 3;
      continue;
    }
    // find the end of the tag, outside quotes
    let j = lt + 1;
    let q = 0;
    for (; j < n; j++) {
      const c = xml.charCodeAt(j);
      if (q) {
        if (c === q) q = 0;
      } else if (c === 34 || c === 39) q = c;
      else if (c === 62) break; // >
    }
    if (j >= n) throw new Error('bad xml');
    const inner = xml.slice(lt + 1, j);
    i = j + 1;
    if (inner[0] === '/') {
      const name = inner.slice(1).trim();
      const top = stack.pop();
      if (!top || top.name !== name || stack.length === 0) throw new Error('bad xml');
      continue;
    }
    if (inner[0] === '?' || inner[0] === '!') {
      stack[stack.length - 1].children.push('<' + inner + '>');
      continue;
    }
    const selfClosing = inner.endsWith('/');
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const m = /^([^\s/>]+)([\s\S]*)$/.exec(body);
    if (!m) throw new Error('bad xml');
    const el = { name: m[1], attrs: m[2], children: [], selfClosing };
    stack[stack.length - 1].children.push(el);
    if (!selfClosing) stack.push(el);
  }
  if (stack.length !== 1) throw new Error('bad xml');
  return root.children;
}

function serialize(nodes) {
  let out = '';
  for (const node of nodes) {
    if (typeof node === 'string') out += node;
    else if (node.selfClosing && node.children.length === 0) out += `<${node.name}${node.attrs}/>`;
    else out += `<${node.name}${node.attrs}>${serialize(node.children)}</${node.name}>`;
  }
  return out;
}

function attrsOf(raw) {
  const out = {};
  const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(raw || ''))) out[m[1]] = m[2] != null ? m[2] : m[3];
  return out;
}

const elements = (node) => node.children.filter((c) => typeof c !== 'string');
const child = (node, name) => elements(node).find((c) => c.name === name) || null;
function removeChildren(node, test) {
  node.children = node.children.filter((c) => typeof c === 'string' || !test(c));
}
function setText(node, text) {
  node.children = [text];
  node.selfClosing = false;
}

/**
 * Is this your own global presence (the one friends see)? Presence sent to a specific
 * address (a party or match chat room) and typed presence (unavailable, subscribe, ...)
 * are left alone, so party, agent select and match chat keep working.
 */
function isGlobalPresence(stanza) {
  const s = typeof stanza === 'string' ? stanza : String(stanza || '');
  const m = /^\s*<presence(\s[^>]*?)?\s*\/?>/.exec(s);
  if (!m) return false;
  const a = attrsOf(m[1] || '');
  return a.to == null && a.type == null;
}

/**
 * Rewrites one presence stanza for a mode.
 *  online  → unchanged
 *  offline → <show>offline</show>, no status text, no game entries
 *  mobile  → <show>mobile</show>, no status text, no game entries except a stripped
 *            league_of_legends entry (that's how Riot Mobile shows up)
 * Returns the new stanza, or null when it can't be read safely (the caller then drops it
 * rather than letting an "online" presence through by mistake). Directed and typed
 * presences come back unchanged.
 */
function rewritePresence(stanza, mode) {
  const s = typeof stanza === 'string' ? stanza : String(stanza || '');
  if (!isMode(mode)) return null;
  if (mode === 'online') return s;
  if (!isGlobalPresence(s)) return s;
  let nodes;
  try {
    nodes = parseFragment(s);
  } catch {
    return null;
  }
  const els = nodes.filter((x) => typeof x !== 'string');
  if (els.length !== 1 || els[0].name !== 'presence') return null;
  const p = els[0];
  // <show>
  const show = child(p, 'show');
  if (show) setText(show, mode);
  else {
    p.children.unshift({ name: 'show', attrs: '', children: [mode], selfClosing: false });
    p.selfClosing = false;
  }
  // status text (the "message" line friends see)
  removeChildren(p, (c) => c.name === 'status');
  // per-game entries
  const games = child(p, 'games');
  if (games) {
    removeChildren(games, (c) => !(mode === 'mobile' && c.name === 'league_of_legends'));
    const lol = child(games, 'league_of_legends');
    if (lol) {
      removeChildren(lol, (c) => c.name === 'p' || c.name === 'm');
      const st = child(lol, 'st');
      if (st) setText(st, mode);
    }
  }
  return serialize(nodes);
}

// ---------- the stream scanner ----------
// Follows the client → server XMPP stream tag by tag. Top-level <presence> stanzas are
// held until complete and handed to onPresence(buffer) → buffer|null (null drops it).
// Every other byte is passed on as soon as it is scanned, except a tag whose closing ">"
// hasn't arrived yet (a top-level one might be a <presence). Works on bytes: all XML markup is ASCII, so
// UTF-8 text split across chunks is never cut or changed.

const LT = 0x3c; // <
const GT = 0x3e; // >
const SLASH = 0x2f;
const QMARK = 0x3f;
const BANG = 0x21;
const DQ = 0x22;
const SQ = 0x27;
const PRESENCE = Buffer.from('presence');
const MAX_STANZA = 512 * 1024;

const S_TEXT = 0;
const S_TAG = 1; // inside <...> (start, end, <?...?> or <!...>)
const S_COMMENT = 2; // <!-- ... -->
const S_CDATA = 3; // <![CDATA[ ... ]]>

function isSpace(c) {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
}

class PresenceScanner {
  /** @param {{ onPresence: (buf: Buffer) => (Buffer|string|null) }} opts */
  constructor(opts = {}) {
    this.onPresence = typeof opts.onPresence === 'function' ? opts.onPresence : (b) => b;
    this.buf = Buffer.alloc(0);
    this.pos = 0; // next byte to scan
    this.emitted = 0; // bytes before this have been passed on
    this.state = S_TEXT;
    this.quote = 0;
    this.tagStart = -1;
    this.depth = 0; // 0 = before <stream:stream>, 1 = between stanzas
    this.capture = -1; // start of a presence being held
    this.captureDepth = 0;
    this.queue = []; // presences to send at the next stanza boundary
    this.out = [];
  }

  /** True when a whole stanza could be written into the stream right now. */
  atBoundary() {
    return this.depth === 1 && this.state === S_TEXT && this.capture === -1;
  }

  /** Writes `data` at the next stanza boundary; returns what can go out now. */
  inject(data) {
    const b = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    if (this.atBoundary() && this.emitted === this.pos) return [b];
    this.queue.push(b);
    return [];
  }

  /** Feed bytes from the client; returns the buffers to send to the server, in order. */
  push(chunk) {
    const c = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    // keep only what hasn't gone out yet
    const keep = this.emitted;
    this.buf = keep >= this.buf.length ? c : Buffer.concat([this.buf.subarray(keep), c]);
    this.pos -= keep;
    if (this.tagStart >= 0) this.tagStart -= keep;
    if (this.capture >= 0) this.capture -= keep;
    this.emitted = 0;
    this.out = [];
    this.scan();
    // pass on what's safe
    let bound = this.pos;
    if (this.capture >= 0) bound = this.capture;
    else if (this.state === S_TAG && this.tagStart >= 0) bound = this.tagStart; // tags are short: hold until whole
    if (bound > this.emitted) {
      this.out.push(this.buf.subarray(this.emitted, bound));
      this.emitted = bound;
    }
    // a runaway hold (never happens with a real client): stop holding and pass it on
    if (this.pos - this.emitted > MAX_STANZA) {
      this.out.push(this.buf.subarray(this.emitted, this.pos));
      this.emitted = this.pos;
      this.capture = -1;
      if (this.state === S_TAG) {
        this.state = S_TEXT;
        this.tagStart = -1;
      }
    }
    const out = this.out.filter((b) => b.length);
    this.out = [];
    return out;
  }

  flushTo(i) {
    if (i > this.emitted) {
      this.out.push(this.buf.subarray(this.emitted, i));
      this.emitted = i;
    }
  }

  scan() {
    const b = this.buf;
    const n = b.length;
    let i = this.pos;
    while (i < n) {
      const ch = b[i];
      if (this.state === S_TEXT) {
        if (ch === LT) {
          // what kind of markup? needs up to 9 bytes to tell <![CDATA[ and <!-- apart
          if (i + 1 >= n) break;
          const nx = b[i + 1];
          if (nx === BANG) {
            if (i + 4 > n) break;
            if (b[i + 2] === 0x2d && b[i + 3] === 0x2d) {
              this.state = S_COMMENT;
              i += 4;
              continue;
            }
            if (b[i + 2] === 0x5b) {
              if (i + 9 > n) break;
              if (b.toString('latin1', i, i + 9) === '<![CDATA[') {
                this.state = S_CDATA;
                i += 9;
                continue;
              }
            }
          }
          this.state = S_TAG;
          this.quote = 0;
          this.tagStart = i;
          i += 1;
          continue;
        }
        i++;
        continue;
      }
      if (this.state === S_COMMENT || this.state === S_CDATA) {
        const end = this.state === S_COMMENT ? '-->' : ']]>';
        const at = b.indexOf(end, i, 'latin1');
        if (at === -1) {
          i = Math.max(i, n - 2);
          break;
        }
        i = at + 3;
        this.state = S_TEXT;
        continue;
      }
      // S_TAG
      if (this.quote) {
        if (ch === this.quote) this.quote = 0;
        i++;
        continue;
      }
      if (ch === DQ || ch === SQ) {
        this.quote = ch;
        i++;
        continue;
      }
      if (ch !== GT) {
        i++;
        continue;
      }
      // a complete tag: b[tagStart .. i]
      const start = this.tagStart;
      const end = i + 1;
      this.state = S_TEXT;
      this.tagStart = -1;
      i = end;
      this.onTag(start, end);
    }
    this.pos = i;
  }

  onTag(start, end) {
    const b = this.buf;
    const first = b[start + 1];
    if (first === QMARK || first === BANG) return; // <?xml ...?>, <!...>
    const closing = first === SLASH;
    let k = start + (closing ? 2 : 1);
    const nameStart = k;
    while (k < end - 1 && !isSpace(b[k]) && b[k] !== SLASH && b[k] !== GT) k++;
    const name = b.toString('latin1', nameStart, k);
    const isStream = name === 'stream' || name.endsWith(':stream');
    if (closing) {
      if (isStream) {
        this.depth = 0;
        this.capture = -1;
        return;
      }
      this.depth = Math.max(0, this.depth - 1);
      if (this.capture >= 0 && this.depth === this.captureDepth) this.finishPresence(this.capture, end);
      else if (this.depth === 1) this.boundary(end);
      return;
    }
    const selfClosing = b[end - 2] === SLASH;
    if (isStream) {
      // a new stream (also after sign-in, when the old one is never closed)
      this.depth = 1;
      this.capture = -1;
      this.boundary(end);
      return;
    }
    const topLevel = this.depth <= 1 && this.capture === -1;
    if (topLevel && k - nameStart === PRESENCE.length && b.compare(PRESENCE, 0, PRESENCE.length, nameStart, k) === 0) {
      if (selfClosing) {
        this.finishPresence(start, end);
        return;
      }
      this.capture = start;
      this.captureDepth = this.depth;
      this.depth++;
      return;
    }
    if (!selfClosing) this.depth++;
    else if (this.depth === 1 && this.capture === -1) this.boundary(end);
  }

  finishPresence(start, end) {
    this.flushTo(start);
    this.capture = -1;
    const raw = Buffer.from(this.buf.subarray(start, end));
    let rewritten = null;
    try {
      rewritten = this.onPresence(raw);
    } catch {
      rewritten = null;
    }
    if (rewritten != null) this.out.push(Buffer.isBuffer(rewritten) ? rewritten : Buffer.from(String(rewritten)));
    this.emitted = end;
    this.boundary(end);
  }

  boundary(end) {
    if (!this.queue.length || this.depth !== 1) return;
    this.flushTo(end);
    for (const q of this.queue) this.out.push(q);
    this.queue = [];
  }
}

module.exports = { MODES, isMode, rewritePresence, isGlobalPresence, PresenceScanner, parseFragment, serialize };

'use strict';
// Appear offline: a self-signed certificate for the local chat proxy, made at runtime with
// node:crypto only (no libraries, nothing shipped). node:crypto makes keys and signatures but
// has no "create certificate" call, so the X.509 structure is written here by hand (DER).
// The certificate is for localhost / 127.0.0.1 only, kept in memory for this run of
// Scoutboard and never written to disk.

const crypto = require('node:crypto');

// ---------- DER ----------
function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...parts) => tlv(0x30, Buffer.concat(parts));
const set = (...parts) => tlv(0x31, Buffer.concat(parts));
const ctx = (n, body) => tlv(0xa0 + n, body); // [n] EXPLICIT, constructed
const octets = (b) => tlv(0x04, b);
const bits = (b, unused = 0) => tlv(0x03, Buffer.concat([Buffer.from([unused]), b]));
const NULL = Buffer.from([0x05, 0x00]);
const TRUE = Buffer.from([0x01, 0x01, 0xff]);
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));

function int(b) {
  let x = Buffer.from(b);
  while (x.length > 1 && x[0] === 0 && !(x[1] & 0x80)) x = x.subarray(1);
  if (x[0] & 0x80) x = Buffer.concat([Buffer.from([0]), x]);
  return tlv(0x02, x);
}

function oid(str) {
  const p = str.split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) {
    const enc = [v & 0x7f];
    let x = Math.floor(v / 128);
    while (x > 0) {
      enc.unshift((x & 0x7f) | 0x80);
      x = Math.floor(x / 128);
    }
    out.push(...enc);
  }
  return tlv(0x06, Buffer.from(out));
}

function time(d) {
  // UTCTime up to 2049, GeneralizedTime after
  const y = d.getUTCFullYear();
  const pad = (v) => String(v).padStart(2, '0');
  const rest = `${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  if (y < 2050) return tlv(0x17, Buffer.from(String(y).slice(2) + rest, 'latin1'));
  return tlv(0x18, Buffer.from(String(y) + rest, 'latin1'));
}

const OID = {
  sha256WithRSA: '1.2.840.113549.1.1.11',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  subjectKeyId: '2.5.29.14',
  keyUsage: '2.5.29.15',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
};

const ext = (id, value, critical = false) => seq(oid(id), ...(critical ? [TRUE] : []), octets(value));

function toPem(der, label) {
  const b64 = der.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

/**
 * Builds a self-signed certificate (RSA 2048, SHA-256) for localhost and 127.0.0.1.
 * Pure apart from the key: pass `keys` ({ publicKey, privateKey } KeyObjects) and `now`.
 * Returns { cert, key } as PEM strings, ready for tls.createServer.
 */
function buildCertificate({ keys, now = Date.now(), days = 30, commonName = 'Scoutboard local chat proxy', hosts = ['localhost'], ips = ['127.0.0.1'], serial } = {}) {
  if (!keys || !keys.privateKey || !keys.publicKey) throw new Error('keys needed');
  const algo = seq(oid(OID.sha256WithRSA), NULL);
  const name = seq(set(seq(oid(OID.commonName), utf8(commonName))), set(seq(oid(OID.organization), utf8('Scoutboard'))));
  const notBefore = new Date(now - 24 * 3600 * 1000); // allow a little clock drift
  const notAfter = new Date(now + days * 24 * 3600 * 1000);
  const spki = keys.publicKey.export({ type: 'spki', format: 'der' });
  const keyBits = keyBitsOf(spki);
  const sans = Buffer.concat([
    ...hosts.map((h) => tlv(0x82, Buffer.from(h, 'latin1'))), // dNSName
    ...ips.map((ip) => tlv(0x87, Buffer.from(ip.split('.').map(Number)))), // iPAddress (v4)
  ]);
  const extensions = ctx(
    3,
    seq(
      ext(OID.basicConstraints, seq(), true), // not a CA
      ext(OID.keyUsage, bits(Buffer.from([0xa0]), 5), true), // digitalSignature, keyEncipherment
      ext(OID.extKeyUsage, seq(oid(OID.serverAuth))),
      ext(OID.subjectAltName, seq(sans)),
      ext(OID.subjectKeyId, octets(crypto.createHash('sha1').update(keyBits).digest()))
    )
  );
  const sn = serial ? Buffer.from(serial) : crypto.randomBytes(16);
  sn[0] &= 0x7f; // positive
  if (sn[0] === 0) sn[0] = 1;
  const tbs = seq(ctx(0, int(Buffer.from([2]))), int(sn), algo, name, seq(time(notBefore), time(notAfter)), name, spki, extensions);
  const signature = crypto.sign('sha256', tbs, keys.privateKey);
  const der = seq(tbs, algo, bits(signature));
  return {
    cert: toPem(der, 'CERTIFICATE'),
    key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    notAfter: notAfter.getTime(),
  };
}

// the subjectPublicKey BIT STRING contents inside a SubjectPublicKeyInfo
function keyBitsOf(spki) {
  // SEQUENCE { SEQUENCE algo, BIT STRING key }
  let i = 1;
  i += lenSize(spki, i);
  // skip algo
  const algoLenAt = i + 1;
  i = algoLenAt + lenSize(spki, algoLenAt) + lenValue(spki, algoLenAt);
  // BIT STRING
  const bsLenAt = i + 1;
  const start = bsLenAt + lenSize(spki, bsLenAt) + 1; // + unused-bits byte
  return spki.subarray(start, bsLenAt + lenSize(spki, bsLenAt) + lenValue(spki, bsLenAt));
}
function lenSize(b, at) {
  return b[at] & 0x80 ? 1 + (b[at] & 0x7f) : 1;
}
function lenValue(b, at) {
  if (!(b[at] & 0x80)) return b[at];
  let v = 0;
  for (let k = 1; k <= (b[at] & 0x7f); k++) v = v * 256 + b[at + k];
  return v;
}

function generateKeys() {
  return new Promise((resolve, reject) =>
    crypto.generateKeyPair('rsa', { modulusLength: 2048, publicExponent: 0x10001 }, (err, publicKey, privateKey) => (err ? reject(err) : resolve({ publicKey, privateKey })))
  );
}

let cached = null;
/** One certificate per run of Scoutboard (in memory), renewed if it gets within a day of expiry. */
async function localCertificate({ now = Date.now } = {}) {
  if (cached && cached.notAfter - now() > 24 * 3600 * 1000) return cached;
  const keys = await generateKeys();
  cached = buildCertificate({ keys, now: now() });
  return cached;
}

module.exports = { buildCertificate, localCertificate, generateKeys, _der: { seq, oid, int, time, len } };

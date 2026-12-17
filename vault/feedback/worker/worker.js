// Entry feedback relay (DRAFT, not deployed): a Cloudflare Worker that turns a POST from the
// Entry app into a GitHub issue on Paul1xxz/entry. The GitHub token lives only here, as a
// Worker secret (GITHUB_TOKEN); the app never sees it.
//
// Request:  POST /feedback  JSON { text, appVersion?, windowsVersion?, website? }
//           `website` is a honeypot: a hidden field real users leave empty.
// Response: { ok: true, number } or { ok: false, code } with a 4xx/5xx status.
//
// Limits: text 10–4000 characters, whole body ≤ 8 KB, 5 reports per IP per hour (KV counter).
// Nothing is stored except the per-IP counter (a hash of the IP, expiring after an hour).

const REPO = 'Paul1xxz/entry';
const MAX_BYTES = 8 * 1024;
const MAX_TEXT = 4000;
const MIN_TEXT = 10;
const PER_HOUR = 5;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const clean = (v, max) =>
  typeof v === 'string'
    ? v
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '')
        .trim()
        .slice(0, max)
    : '';
const VERSION = /^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/;
const WINVER = /^[0-9A-Za-z .()-]{1,40}$/;

async function hashIp(ip, salt) {
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/feedback') return json(404, { ok: false, code: 'NOT_FOUND' });
    if (request.method !== 'POST') return json(405, { ok: false, code: 'METHOD' });
    if (!(request.headers.get('content-type') || '').includes('application/json')) return json(415, { ok: false, code: 'TYPE' });

    // size limit before parsing
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_BYTES) return json(413, { ok: false, code: 'TOO_BIG' });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { ok: false, code: 'BAD_JSON' });
    }
    if (!body || typeof body !== 'object') return json(400, { ok: false, code: 'BAD_JSON' });

    // honeypot: bots fill every field; pretend it worked
    if (typeof body.website === 'string' && body.website.trim()) return json(200, { ok: true, number: 0 });

    const text = clean(body.text, MAX_TEXT);
    if (text.length < MIN_TEXT) return json(400, { ok: false, code: 'TOO_SHORT' });
    const appVersion = typeof body.appVersion === 'string' && VERSION.test(body.appVersion) ? body.appVersion : null;
    const winVersion = typeof body.windowsVersion === 'string' && WINVER.test(body.windowsVersion) ? body.windowsVersion : null;

    // rate limit per IP (hashed, kept one hour)
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const key = 'rl:' + (await hashIp(ip, env.IP_SALT || 'entry'));
    const used = Number((await env.RATE.get(key)) || 0);
    if (used >= PER_HOUR) return json(429, { ok: false, code: 'RATE_LIMIT' });
    await env.RATE.put(key, String(used + 1), { expirationTtl: 3600 });

    const firstLine = text.split('\n')[0].slice(0, 100);
    const title = 'Feedback: ' + firstLine;
    const meta = [appVersion ? `Entry ${appVersion}` : null, winVersion ? `Windows ${winVersion}` : null].filter(Boolean).join(' · ');
    const issueBody = text + (meta ? `\n\n---\n${meta}` : '') + '\n\n_Sent from the app._';

    const gh = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'entry-feedback-worker',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ title, body: issueBody, labels: ['feedback'] }),
    });
    if (!gh.ok) return json(502, { ok: false, code: 'GITHUB_' + gh.status });
    const issue = await gh.json();
    return json(201, { ok: true, number: issue.number });
  },
};

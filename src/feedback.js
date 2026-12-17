'use strict';
// Feedback: a pre-filled "new issue" page on GitHub, opened in the browser. Only the
// text the user typed (and the app version) goes in; nothing personal is added.

const REPO = 'Paul1xxz/scoutboard';
const MAX_TITLE = 120;
const MAX_BODY = 4000;

const clean = (v, max) =>
  typeof v === 'string'
    ? v
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '')
        .trim()
        .slice(0, max)
    : '';

/**
 * { ok: true, url, title, body } for the typed text, or { ok: false, code, message }.
 * The title is the first line (cut to 120 characters) unless one is given.
 */
function feedbackUrl({ text, title, version } = {}) {
  const body0 = clean(text, MAX_BODY);
  if (!body0) return { ok: false, code: 'EMPTY', message: 'Write something first.' };
  const firstLine = body0.split('\n')[0];
  const t = clean(title, MAX_TITLE) || clean('Feedback: ' + firstLine, MAX_TITLE);
  const v = typeof version === 'string' && /^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(version) ? version : null;
  const body = body0 + (v ? `\n\n---\nScoutboard ${v}` : '');
  const url = `https://github.com/${REPO}/issues/new?` + new URLSearchParams({ title: t, body }).toString();
  // Only ever this one page on github.com.
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.pathname !== `/${REPO}/issues/new`) return { ok: false, code: 'BAD_URL', message: 'Could not build the link.' };
  return { ok: true, url, title: t, body };
}

module.exports = { feedbackUrl, REPO, MAX_TITLE, MAX_BODY };

'use strict';
// "What's new": shown once, the first time a new version opens. Newest version first.

const WHATSNEW = Object.freeze([
  {
    version: '0.7.0',
    items: [
      'Live match: the lobby shows your queue and party, agent select has a lock-in countdown, and a Game mode switch (on by default) pauses background work while you play.',
      'Matches: a tab per game mode, agent and map filters, and stats coloured by how good they are.',
      'Ranked history and the top bar were redesigned; the top bar shows your session, VP and the store reset.',
      'Store: pictures fit their tiles, plus your wallet, the Kingdom Credits store and an estimate of your account’s worth.',
      'Dodge log: per account, kept 30 days, with your last dodge’s RR loss; remakes are read from your match history.',
      'Strategy board, Replays, Crosshair and Reaction test improvements; a Feedback tab.',
      'Removed: Appear offline, Range in queue, remembered players and Player search, Friends favourites and the Free to play filter.',
    ],
  },
]);

/** The card to show for `version` when `seen` (the last version the card was shown for) is older, or null. */
function whatsNewFor(version, seen) {
  if (typeof version !== 'string' || !version) return null;
  if (seen === version) return null;
  const entry = WHATSNEW.find((e) => e.version === version);
  return entry ? { version: entry.version, items: entry.items.slice() } : null;
}

module.exports = { WHATSNEW, whatsNewFor };

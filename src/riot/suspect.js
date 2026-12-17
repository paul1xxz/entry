'use strict';
// "Suspicious activity" check. The rule is the user's, applied to this act only:
// a player is flagged only when ALL THREE are true across their competitive
// matches this act (the last 10, or however many they have if fewer):
//
//   K/D under 0.8  AND  win rate under 40%  AND  ADR under 120
//
// Having few games is not a reason by itself. A player with no competitive
// matches this act has nothing to measure and is not flagged.
//
// Pure function: no I/O, no names, no account IDs.

const MIN_ACT_GAMES = 10; // kept for older callers; no longer a reason to flag
const SAMPLE = 10; // matches looked at for the stats part
const MAX_KD = 0.8; // flagged when K/D is lower than this
const MAX_WR = 0.4; // ... and win rate is under this (0..1)
const MAX_ADR = 120; // ... and ADR is under this

/**
 * @param {object} input
 * @param {number|null} input.actGames competitive games this act (rank.games)
 * @param {Array<{seasonId?:string|null,k:number,d:number,rounds:number,dmg:number,won:boolean}>} [input.matches]
 *   the player's recent competitive matches, newest first
 * @param {string|null} [input.seasonId] the current act; when unknown, every match counts
 * @returns {{ flagged: boolean, reason: 'stats'|null, games: number, kd: number|null, wr: number|null, adr: number|null, sample: number }}
 */
function evaluateSuspect({ actGames, matches, seasonId } = {}) {
  const games = Number.isFinite(actGames) ? actGames : 0;
  // Only matches from this act. A match whose act isn't known is kept: real
  // match details always carry it, so this only matters for partial data.
  const act = (Array.isArray(matches) ? matches : [])
    .filter((m) => m && (!seasonId || !m.seasonId || m.seasonId === seasonId))
    .slice(0, SAMPLE);

  let kd = null;
  let wr = null;
  let adr = null;
  if (act.length) {
    const sum = (f) => act.reduce((a, m) => a + (Number(f(m)) || 0), 0);
    const k = sum((m) => m.k);
    const d = sum((m) => m.d);
    const rounds = sum((m) => m.rounds);
    kd = d ? k / d : k;
    wr = act.filter((m) => m.won).length / act.length;
    adr = rounds ? sum((m) => m.dmg) / rounds : 0;
  }

  let reason = null;
  if (act.length && kd < MAX_KD && wr < MAX_WR && adr < MAX_ADR) reason = 'stats';

  return { flagged: reason !== null, reason, games, kd, wr, adr, sample: act.length };
}

module.exports = { evaluateSuspect, MIN_ACT_GAMES, SAMPLE, MAX_KD, MAX_WR, MAX_ADR };

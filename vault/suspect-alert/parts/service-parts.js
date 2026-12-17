// Cut from src/riot/service.js in 0.8.x (suspect alert vaulted). Paste back to restore.

// ---- src/riot/service.js: replaced with '' ----
const { evaluateSuspect } = require('./suspect');


// ---- src/riot/service.js: replaced with '        stats: this.stats.get(p.Subject),\n' ----
        stats: this.stats.get(p.Subject),
        suspect: this.suspectFor(p.Subject),


// ---- src/riot/service.js: methods suspectFor and liveExtras ----
  /**
   * Suspicious activity (see suspect.js): flagged only when K/D, win rate and
   * ADR are all under the limits across the player's ranked games this act.
   * 'loading' until BOTH the rank and the recent stats are in; having few games
   * decides nothing by itself. null for you, outside Competitive, or when the
   * rank or the stats could not be read.
   */
  suspectFor(id) {
    // The rule is about ranked accounts, so it only applies in Competitive.
    if (this.matchQueue && this.matchQueue !== 'competitive') return null;
    if (id === this.selfId || !this.seasonId) return null;
    const rank = this.ranks.get(id);
    const st = this.stats.get(id);
    if (st && st.status === 'failed') return null;
    const loading = (games) => ({ status: 'loading', flagged: false, reason: null, games, kd: null, wr: null, adr: null, sample: 0 });
    if (!rank) return (this.rankTries.get(id) || 0) >= 2 ? null : loading(0);
    if (!st || st.status !== 'ready') return loading(rank.games);
    const matches = typeof this.stats.matchesFor === 'function' ? this.stats.matchesFor(id) : [];
    return Object.assign({ status: 'ready' }, evaluateSuspect({ actGames: rank.games, matches, seasonId: this.seasonId }));
  }

  /**
   * Suspect alert for this match.
   * rows: [{ id, player (described), team: 'ally'|'enemy' }].
   * The alert key changes per match and when another player gets flagged, so
   * the window pops up again for a new suspect; it is a short hash, never an ID.
   */
  liveExtras(rows) {
    const flagged = rows.filter((r) => r.player.suspect && r.player.suspect.status === 'ready' && r.player.suspect.flagged);
    let alert = null;
    if (flagged.length) {
      const sig = [this.matchId || ''].concat(flagged.map((r) => r.id).sort()).join('|');
      alert = {
        key: 'a' + crypto.createHash('sha1').update(sig).digest('hex').slice(0, 8),
        players: flagged.map(({ player: d, team }) => ({
          name: d.name, // already follows the hidden-name rule
          agent: d.agent ? d.agent.name : null,
          team,
          reason: d.suspect.reason,
          games: d.suspect.games,
          kd: d.suspect.kd,
          wr: d.suspect.wr,
          adr: d.suspect.adr,
          sample: d.suspect.sample, // ranked games this act the numbers cover
        })),
      };
    }
    return { alert };
  }


// ---- src/riot/service.js: replaced with '' ----
    const { alert } = this.liveExtras(list.map((p, i) => ({ id: p.Subject, player: players[i], team: 'ally' })));


// ---- src/riot/service.js: replaced with "      teams: [{ key: 'ally', title: 'Your team', players }],\n" ----
      teams: [{ key: 'ally', title: 'Your team', players }],
      alert,


// ---- src/riot/service.js: replaced with "      return Object.assign(base, { teams: [{ key: 'all', title: 'Players', players }] });" ----
      const extras = this.liveExtras(all.map((p, i) => ({ id: p.Subject, player: players[i], team: 'enemy' })));
      return Object.assign(base, { teams: [{ key: 'all', title: 'Players', players }] }, extras);

// ---- src/riot/service.js: replaced with '' ----
    const extras = this.liveExtras(
      all.map((p, i) => ({ id: p.Subject, player: described[i], team: p.TeamID === me.TeamID ? 'ally' : 'enemy' }))
    );


// ---- src/riot/service.js: replaced with "        { key: 'enemy', title: 'Enemy team', players: enemy },\n      ],\n    });" ----
        { key: 'enemy', title: 'Enemy team', players: enemy },
      ],
    }, extras);


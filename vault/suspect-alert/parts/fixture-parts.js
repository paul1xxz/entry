// Cut from test/fixtures/sample.js: the sample suspect flags and the alert.
// Wrap ally/enemy in withSuspect(...) again and set ingame.alert = alertFor([['ally', ally], ['enemy', enemy]]).

// The suspect check, worked out the same way as the real one (src/riot/suspect.js): flagged only
// when all three are true over their ranked games this act (the last 10, or fewer if that's all
// they have): K/D < 0.8, win rate < 40% and ADR < 120. Having few games flags nobody.
function withSuspect(list) {
  for (const p of list) {
    if (p.isSelf) {
      p.suspect = null;
      continue;
    }
    if (p.suspectLoading) {
      delete p.suspectLoading;
      p.suspect = { status: 'loading', flagged: false, reason: null, games: p.rank.games, kd: null, wr: null, adr: null, sample: 0 };
      continue;
    }
    const st = p.stats;
    const games = p.rank.games;
    const wr = st.games ? st.wins / st.games : null;
    const reason = st.games && st.kd < 0.8 && wr < 0.4 && st.adr < 120 ? 'stats' : null;
    p.suspect = { status: 'ready', flagged: !!reason, reason, games, kd: round2(st.kd), wr, adr: Math.round(st.adr), sample: Math.min(games, st.games) };
  }
  return list;
}


function alertFor(teams) {
  const players = [];
  for (const [team, list] of teams) {
    for (const p of list) {
      if (!p.suspect || p.suspect.status !== 'ready' || !p.suspect.flagged) continue;
      const s = p.suspect;
      players.push({ name: p.hidden ? p.agent.name : p.tag ? `${p.name}#${p.tag}` : p.name, agent: p.agent.name, team, reason: s.reason, games: s.games, kd: s.kd, wr: s.wr, adr: s.adr, sample: s.sample });
    }
  }
  return players.length ? { key: 'demo-alert-1', players } : null;
}


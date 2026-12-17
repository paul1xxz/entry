(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutEsportsAdapter = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Esports tab (vault): turns a data source's answers into the tab's model (see esports-logic.js).
  //
  // Source chosen (researched 17 Dec 2026, see the vault README):
  //   Schedule and series results: Riot's official VALORANT esports schedule (the data behind
  //   valorantesports.com), read through HenrikDev's public API, which documents it as
  //   GET https://api.henrikdev.xyz/valorant/v1/esports/schedule?region=&league=
  //   → { status, data: [{ date, state, type, vod, league: { name, identifier, icon, region },
  //        tournament: { name, season }, match: { id, game_type: { count, type },
  //        teams: [{ name, code, icon, has_won, game_wins, record: { wins, losses } }] } }] }
  //   (docs.henrikdev.xyz/api-reference/valorant/get-valorantv1esportsschedule). Per-map scores,
  //   vetoes and scoreboards are not in that answer; HenrikDev's vlr.gg endpoints (v2 events /
  //   team matches) are the planned source for those. Neither host was reachable from the build
  //   workspace, so the tab runs on made-up fixtures (esports-fixtures.js).
  //   Not wired: HenrikDev asks for a free API key on most endpoints; decide before shipping.
  //
  // Nothing here touches the network: fetching is the main process's job when this is wired in.

  const STATE = { completed: 'done', unstarted: 'upcoming', inProgress: 'live', inprogress: 'live' };
  const LEAGUE_REGION = { vct_americas: 'Americas', vct_emea: 'EMEA', vct_pacific: 'Pacific', vct_china: 'China' };

  const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  /**
   * HenrikDev schedule answer → { teams, events, matches }. Series without per-map data get
   * placeholder maps (score 1–0 per map won, flagged `placeholder`) so series scores still add up.
   */
  function fromHenrikSchedule(json) {
    const items = json && Array.isArray(json.data) ? json.data : [];
    const teams = new Map();
    const events = new Map();
    const matches = [];
    for (const it of items) {
      if (!it || it.type !== 'match' || !it.match || !Array.isArray(it.match.teams) || it.match.teams.length !== 2) continue;
      const start = Date.parse(it.date);
      if (!Number.isFinite(start)) continue;
      const lg = it.league || {};
      const evId = slug(`${lg.identifier || lg.name}-${(it.tournament && it.tournament.name) || ''}`);
      if (!events.has(evId)) {
        const kind = /champions/i.test(lg.name || '') ? 'champions' : /masters/i.test(lg.name || '') ? 'masters' : 'league';
        events.set(evId, { id: evId, name: lg.name || 'VCT', kind, region: LEAGUE_REGION[lg.identifier] || lg.region || null, season: it.tournament && it.tournament.season });
      }
      const ids = it.match.teams.map((t) => {
        const id = slug(t.code || t.name);
        if (!teams.has(id)) teams.set(id, { id, name: t.name || t.code || '?', code: t.code || (t.name || '?').slice(0, 3).toUpperCase(), region: events.get(evId).region, icon: t.icon || null });
        return id;
      });
      const wins = it.match.teams.map((t) => Math.max(0, Number(t.game_wins) || 0));
      const maps = [];
      for (let i = 0; i < wins[0]; i++) maps.push({ name: null, score: [1, 0], done: true, placeholder: true });
      for (let i = 0; i < wins[1]; i++) maps.push({ name: null, score: [0, 1], done: true, placeholder: true });
      const bo = it.match.game_type && it.match.game_type.count ? Number(it.match.game_type.count) : 3;
      matches.push({
        id: String(it.match.id || `${evId}-${ids.join('-')}-${start}`),
        event: evId,
        stage: (it.tournament && it.tournament.name) || '',
        bestOf: bo,
        start,
        teams: ids,
        state: STATE[it.state] || undefined,
        maps,
        vod: it.vod || null,
      });
    }
    return { teams: [...teams.values()], events: [...events.values()], matches };
  }

  /** Where "Watch" goes: the official channels (opened in the browser). */
  const WATCH = Object.freeze({
    twitch: 'https://www.twitch.tv/valorant',
    youtube: 'https://www.youtube.com/@VALORANTEsports',
    site: 'https://valorantesports.com',
  });

  return { fromHenrikSchedule, slug, WATCH };
});

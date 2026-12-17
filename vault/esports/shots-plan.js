'use strict';
// Screens for the Esports tab (vault/harness.js esports <folder>).
module.exports = {
  files: { css: ['esports.css'], js: ['esports-logic.js', 'esports-adapter.js', 'esports-fixtures.js', 'esports.js'] },
  global: 'ScoutEsports',
  async run(c, theme) {
    const show = async (o) => {
      await c.run(`window.ScoutEsports.show(${JSON.stringify(o)})`);
      await c.wait(250);
    };
    const n = (s) => `${theme}-${s}`;
    await show({ spoilerFree: false, detail: null, tab: 'home' });
    await c.shotAll(n('01-today'));
    await show({ tab: 'schedule', league: 'emea-s2' });
    await c.shotAll(n('02-schedule-emea'));
    await show({ tab: 'schedule', league: 'americas-s2', onlyMine: true });
    await c.shot(n('03-schedule-americas-my-teams'));
    await show({ onlyMine: false, tab: 'standings', league: 'emea-s2' });
    await c.shotAll(n('04-standings-emea'));
    await show({ tab: 'standings', league: 'pacific-s2' });
    await c.shot(n('05-standings-pacific'));
    await show({ tab: 'brackets', bracket: 'masters' });
    await c.shotAll(n('06-bracket-masters'));
    await show({ tab: 'brackets', bracket: 'emea-s2' });
    await c.shot(n('07-bracket-emea-playoffs'));
    await show({ tab: 'brackets', bracket: 'champions' });
    await c.shotAll(n('08-bracket-champions'));
    await show({ tab: 'teams' });
    await c.shotAll(n('09-teams'));
    await show({ tab: 'pickem' });
    await c.shotAll(n('10-pickem'));
    await show({ tab: 'news' });
    await c.shot(n('11-news'));
    // match pages: live, finished (each map + all maps), upcoming
    const ids = await c.run(`(() => {
      const d = window.ScoutEsports.data(), L = window.ScoutEsportsLogic;
      const live = d.matches.find((m) => L.matchState(m, d.now) === 'live');
      const done = d.matches.filter((m) => m.event === 'masters').pop();
      const up = d.matches.filter((m) => L.matchState(m, d.now) === 'upcoming').sort((a, b) => a.start - b.start)[0];
      const fnc = 'fnc';
      const player = d.players.find((p) => p.team === 'fnc').id;
      return { live: live.id, done: done.id, up: up.id, team: fnc, player, doneMaps: done.maps.length };
    })()`);
    await show({ detail: { type: 'match', id: ids.live }, mapTab: 1 });
    await c.shotAll(n('12-match-live'));
    await show({ detail: { type: 'match', id: ids.done }, mapTab: 0 });
    await c.shotAll(n('13-match-final-map1'));
    await show({ mapTab: ids.doneMaps - 1 });
    await c.shot(n('14-match-final-last-map'));
    await show({ mapTab: 'all' });
    await c.shot(n('15-match-final-all-maps'));
    await show({ detail: { type: 'match', id: ids.up } });
    await c.shotAll(n('16-match-upcoming-pickem'));
    await show({ detail: { type: 'team', id: ids.team } });
    await c.shotAll(n('17-team-page'));
    await show({ detail: { type: 'player', id: ids.player } });
    await c.shotAll(n('18-player-page'));
    // spoiler-free on
    await show({ detail: null, tab: 'home', spoilerFree: true });
    await c.shot(n('20-spoiler-free-today'));
    await show({ tab: 'standings', league: 'emea-s2' });
    await c.shot(n('21-spoiler-free-standings'));
    await show({ tab: 'brackets', bracket: 'masters' });
    await c.shot(n('22-spoiler-free-bracket'));
    await show({ detail: { type: 'match', id: ids.done } });
    await c.shot(n('23-spoiler-free-match'));
    await show({ detail: { type: 'team', id: ids.team } });
    await c.shot(n('24-spoiler-free-team'));
    await show({ detail: null, tab: 'pickem' });
    await c.shot(n('25-spoiler-free-pickem'));
    await show({ detail: null, tab: 'home', spoilerFree: false });
  },
};

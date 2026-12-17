'use strict';
// Screens for the Improvement tab (vault/harness.js improvement <folder>).
module.exports = {
  files: { css: ['improve.css'], js: ['improve-logic.js', 'improve-fixtures.js', 'improve.js'] },
  global: 'ScoutImprove',
  async run(c, theme) {
    const set = async (k) => {
      await c.run(`window.ScoutImprove.setView(${JSON.stringify(k)})`);
      await c.wait(300);
    };
    for (const [k, n] of [['month', '1-monthly'], ['act', '2-per-act'], ['week', '3-weekly'], ['game', '4-per-game']]) {
      await set(k);
      await c.shotAll(`${theme}-${n}`);
    }
    // hover tooltip (monthly and per game)
    await set('game');
    await c.run(`window.ScoutImprove.hoverAt(-5)`);
    await c.shot(`${theme}-5-per-game-hover`);
    await set('month');
    await c.run(`window.ScoutImprove.hoverAt(-3)`);
    await c.shot(`${theme}-5-monthly-hover`);
    // table view open
    await c.run(`document.querySelector('.im-table').open = true`);
    await c.scrollTo('.im-table');
    await c.shot(`${theme}-6-monthly-table`);
    await set('month');
    // sparklines and weights close up
    await c.scrollTo('.im-stats');
    await c.shot(`${theme}-7-sparklines`);
    await c.scrollTo('.im-weights');
    await c.shot(`${theme}-8-weights`);
    // empty state
    await c.run(`window.ScoutImprove.setData({ games: [], acts: [], now: Date.now() })`);
    await c.shot(`${theme}-9-no-games`);
    await c.run(`window.ScoutImprove.setData({ games: window.ScoutImproveFixtures.games(), acts: window.ScoutImproveFixtures.ACTS, now: window.ScoutImproveFixtures.NOW })`);
    await set('month');
  },
};

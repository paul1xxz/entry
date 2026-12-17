# Cut from src/ui/app.js (suspect alert vaulted)

## Helpers and banner (were above "copy and tracker icons, right of a visible name")
```js
  // ---------- suspicious activity ----------
  const SUSPECT_TITLE = 'Suspicious activity possibly detected';
  const SUSPECT_RULE = 'Under 0.8 K/D, under 40% win rate and under 120 ADR across their ranked games this act (up to the last 10).';
  /** The numbers behind a flag, in one line. Works for a player's `suspect` and an alert entry. */
  function suspectWhy(s) {
    if (!s) return '';
    // `sample` is how many games the numbers cover; older data only has the act total.
    const n = s.sample > 0 ? s.sample : s.games > 0 ? Math.min(FORM_GAMES, s.games) : 0;
    const over = n ? ` over ${n} game${n === 1 ? '' : 's'} this act` : ' this act';
    return `K/D ${fmt1(s.kd)} · Win rate ${pct(s.wr)} · ADR ${s.adr == null ? '–' : Math.round(s.adr)}${over}`;
  }
  const isFlagged = (p) => !!(p && p.suspect && p.suspect.status === 'ready' && p.suspect.flagged);

  const dismissedAlerts = new Set(); // alert keys the user dismissed (this session only)
  const seenAlerts = new Set(); // alert keys already shown once
  const alertsWanted = () => !(settings && settings.alerts && settings.alerts.enabled === false);

  /** The alert to show right now, or null. */
  function activeAlert() {
    if (!snap || snap.status !== 'connected' || !snap.live) return null;
    const a = snap.live.alert;
    if (!a || !a.key || !a.players || !a.players.length) return null;
    if (dismissedAlerts.has(a.key) || !alertsWanted()) return null;
    return a;
  }

  function syncAlert() {
    const a = activeAlert();
    document.body.classList.toggle('alert-mode', !!a);
    if (a && !seenAlerts.has(a.key)) {
      seenAlerts.add(a.key);
      // A new warning: show the live match, unless the user is typing somewhere.
      const el = document.activeElement;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
      if (view !== 'live' && !typing && !sheetOpen()) {
        view = 'live';
        $view.scrollTop = 0;
      }
    }
  }

  function alertBanner(live) {
    const a = activeAlert();
    if (!a) {
      if (live.alert && live.alert.key && dismissedAlerts.has(live.alert.key) && alertsWanted()) {
        return h('div', { class: 'alert-dismissed' }, icon('warning'),
          h('span', { text: `${SUSPECT_TITLE}: ${live.alert.players.length} player${live.alert.players.length === 1 ? '' : 's'} in this match.` }),
          h('button', { class: 'linklike', type: 'button', text: 'Show warning', onclick: () => { dismissedAlerts.delete(live.alert.key); syncAlert(); render(); } }));
      }
      return null;
    }
    const agentName = (x) => (typeof x === 'string' ? x : x && x.name) || '';
    return h('section', { class: 'alert-banner', role: 'alert' },
      h('div', { class: 'alert-mark' }, icon('warning')),
      h('div', { class: 'alert-body' },
        h('h2', { class: 'alert-title', text: SUSPECT_TITLE }),
        h('p', { class: 'alert-sub', text: SUSPECT_RULE }),
        h('ul', { class: 'alert-list' }, a.players.map((p) => {
          const agent = agentName(p.agent);
          return h('li', { class: 'alert-item' },
            h('span', { class: 'alert-team alert-team-' + (p.team === 'ally' ? 'ally' : 'enemy'), text: p.team === 'ally' ? 'Your team' : 'Enemy' }),
            h('strong', { class: 'alert-name', text: p.name }),
            agent && agent !== p.name ? h('span', { class: 'alert-agent', text: agent }) : null,
            h('span', { class: 'alert-why', text: suspectWhy(p) }));
        }))),
      h('button', { class: 'btn alert-dismiss', type: 'button', text: 'Dismiss', onclick: () => { dismissedAlerts.add(a.key); syncAlert(); render(); } }));
  }
```

## Call sites
- statsCard: `{ class: 'pcard' + (isFlagged(p) ? ' pcard-suspect' : '') }` and in `.pcard-head`:
  `isFlagged(p) ? h('span', { class: 'pcard-why', text: `${SUSPECT_TITLE} · ${suspectWhy(p.suspect)}` }) : null`
- playerRow: `const flagged = isFlagged(p);`,
  `if (flagged) badges.push(h('span', { class: 'badge badge-suspect', title: `${SUSPECT_TITLE}. ${suspectWhy(p.suspect)}.` }, icon('warning'), 'Suspect'));`
  and `+ (flagged ? ' row-suspect' : '')` in the row class.
- teamTable: `const flagged = team.players.filter(isFlagged).length;` and in the head:
  `flagged ? h('span', { class: 'badge badge-suspect', text: `${flagged} suspect${flagged === 1 ? '' : 's'}` }) : null,`
- live view: `const out = [alertBanner(live), head, ...]`
- on each snapshot (before `render({ fromSnapshot: true })`): `syncAlert();`
- top bar tools: `const alert = activeAlert(); if (alert && view !== 'live') tools.push(h('button', { class: 'alert-chip', type: 'button', onclick: () => go('live') }, icon('warning'), `${SUSPECT_TITLE} · ${tr('top.view', null, 'View')}`));`

## Settings (buildSheetBody)
```js
    const st = settings || { alerts: { enabled: true, popup: true }, tabInOnMatch: false };
    const alerts = Object.assign({ enabled: true, popup: true }, st.alerts || {});
    const canAlerts = typeof api.setAlerts === 'function';
    // Alerts
    const alertsWarn = switchRow(tr('set.alertsWarn', null, 'Warn me about suspicious activity'), 'Turns the window red and lists the players when someone in your match is under 0.8 K/D, under 40% win rate and under 120 ADR across their ranked games this act (up to the last 10).', alerts.enabled, (on) => setAlerts({ enabled: on, popup: alerts.popup }), !canAlerts);
    const alertsFront = switchRow(tr('set.alertsFront', null, 'Bring Scoutboard to the front when that happens'), 'Opens the Scoutboard window over your other windows when that warning appears.', alerts.popup, (on) => setAlerts({ enabled: alerts.enabled, popup: on }), !canAlerts || !alerts.enabled);
    async function setAlerts(next) {
      try {
        const r = await api.setAlerts(next);
        settings = Object.assign({}, settings, r && r.alerts ? r : { alerts: next });
      } catch {
        settings = Object.assign({}, settings, { alerts: next });
      }
      syncAlert();
      render();
      drawBody(body, next.enabled !== alerts.enabled ? 'alertsWarn' : 'alertsFront');
    }
    // focus keys
    alertsWarn.input.dataset.focus = 'alertsWarn';
    alertsFront.input.dataset.focus = 'alertsFront';
    // section
    settingsSection([tr('set.alerts', null, 'Alerts'), 'Alerts'], alertsWarn.el, alertsFront.el, canAlerts ? null : h('p', { class: 'set-desc muted', text: 'Alert settings are not available in this version.' })),
```

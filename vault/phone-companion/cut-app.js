  // ---------- Settings → Phone companion (off by default) ----------
  let phoneInfo = null;
  let phoneTick = null;
  const canPhone = () => typeof api.phone === 'function';
  async function loadPhone() {
    if (!canPhone()) return null;
    try {
      phoneInfo = await api.phone();
    } catch {
      /* keeps what it had */
    }
    return phoneInfo;
  }
  if (typeof api.onPhone === 'function') {
    // A phone just paired: the QR code is spent, the list grows.
    api.onPhone((info) => {
      phoneInfo = info;
      if (sheetBody && $sheet) drawBody(sheetBody, 'phoneOn');
    });
  }
  function phoneLeft(at) {
    const s = Math.max(0, Math.round((at - Date.now()) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function syncPhoneTick() {
    const live = phoneInfo && phoneInfo.pairing && $sheet;
    if (!live) {
      if (phoneTick) clearInterval(phoneTick);
      phoneTick = null;
      return;
    }
    if (phoneTick) return;
    phoneTick = setInterval(() => {
      const el = sheetBody && sheetBody.querySelector('[data-phone-left]');
      if (!phoneInfo || !phoneInfo.pairing || !$sheet) return syncPhoneTick();
      if (phoneInfo.pairing.expiresAt <= Date.now()) {
        phoneInfo = Object.assign({}, phoneInfo, { pairing: null });
        syncPhoneTick();
        if (sheetBody) drawBody(sheetBody);
        return;
      }
      if (el) el.textContent = tr('set.phoneLeft', { t: phoneLeft(phoneInfo.pairing.expiresAt) }, `This code works once, for ${phoneLeft(phoneInfo.pairing.expiresAt)}.`);
    }, 1000);
  }
  function qrPicture(rows) {
    const n = rows.length + 8;
    let d = '';
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] !== '1') continue;
        let w = 1;
        while (row[x + w] === '1') w++;
        d += `M${x + 4} ${y + 4}h${w}v1h-${w}z`;
        x += w - 1;
      }
    });
    return svg('svg', { viewBox: `0 0 ${n} ${n}`, width: '200', height: '200', class: 'phone-qr', role: 'img', 'aria-label': tr('set.phoneQr', null, 'QR code for pairing your phone'), 'shape-rendering': 'crispEdges' }, svg('rect', { width: String(n), height: String(n), fill: '#ffffff' }), svg('path', { d, fill: '#1d1a22' }));
  }
  function phoneSection(body) {
    const p = phoneInfo || {};
    const can = canPhone() && p.available !== false;
    const redraw = (next, focus) => {
      if (next && typeof next === 'object') phoneInfo = next;
      drawBody(body, focus);
      syncPhoneTick();
    };
    const onRow = switchRow(
      tr('set.phoneOn', null, 'Let my phone connect'),
      tr('set.phoneDesc', null, 'Open Entry on your phone over your home Wi-Fi: Live match, rank, matches, store, dodge log and friends. Read-only.'),
      can && p.enabled === true,
      async (on, input) => {
        input.disabled = true;
        let r = null;
        try {
          r = await api.setPhone(on);
        } catch {
          /* unchanged */
        }
        redraw(r, 'phoneOn');
      },
      !can
    );
    onRow.input.dataset.focus = 'phoneOn';
    const kids = [onRow.el];
    if (can && p.enabled) {
      if (!p.running) {
        const why = p.error === 'NO_NETWORK' ? tr('set.phoneNoNet', null, 'This PC isn’t on a home network right now (no private network address). Connect to your Wi-Fi or router and turn this off and on again.') : tr('set.phoneFail', null, 'Couldn’t start. Turn it off and on again.');
        kids.push(h('p', { class: 'set-desc phone-warn', text: why }));
      } else {
        kids.push(h('div', { class: 'set-inline set-between' }, h('span', { class: 'set-desc' }, h('span', { class: 'muted', text: tr('set.phoneAddr', null, 'Address on your network:') + ' ' }), h('strong', { class: 'phone-url', text: p.url })), p.pairing ? null : h('button', { class: 'btn', type: 'button', 'data-focus': 'phonePair', onclick: async () => redraw(await api.phonePair().catch(() => null), 'phoneDone') }, tr('set.phonePair', null, 'Pair a phone'))));
        if (p.pairing) {
          kids.push(
            h(
              'div',
              { class: 'phone-pair' },
              p.pairing.qr ? qrPicture(p.pairing.qr) : null,
              h(
                'div',
                { class: 'phone-pair-text' },
                h('strong', { text: tr('set.phoneScan', null, 'Scan with your phone’s camera') }),
                h('p', { class: 'set-desc muted', text: tr('set.phoneScanBody', null, 'Your phone must be on the same Wi-Fi as this PC. Or open the address above on your phone and type this code:') }),
                h('div', { class: 'phone-code', 'aria-label': tr('set.phoneCode', { c: p.pairing.code.split('').join(' ') }, 'Pairing code {c}') }, p.pairing.code.slice(0, 3), h('span', { class: 'phone-code-gap' }), p.pairing.code.slice(3)),
                h('p', { class: 'set-desc muted', 'data-phone-left': '', text: tr('set.phoneLeft', { t: phoneLeft(p.pairing.expiresAt) }, `This code works once, for ${phoneLeft(p.pairing.expiresAt)}.`) }),
                h('button', { class: 'btn btn-quiet', type: 'button', 'data-focus': 'phoneDone', onclick: async () => redraw(await api.phoneEndPair().catch(() => null), 'phonePair') }, tr('set.phoneCancel', null, 'Cancel'))
              )
            )
          );
        }
      }
      const devs = Array.isArray(p.devices) ? p.devices : [];
      kids.push(
        h('strong', { class: 'phone-list-head', text: devs.length ? tr('set.phoneList', null, 'Paired phones') : tr('set.phoneNone', null, 'No phones paired yet.') }),
        devs.length
          ? h(
              'ul',
              { class: 'phone-list' },
              devs.map((d) =>
                h(
                  'li',
                  { class: 'phone-dev' },
                  h('span', { class: 'phone-dev-text' }, h('strong', { text: d.name || 'Phone' }), h('span', { class: 'muted', text: tr('set.phonePaired', { d: fmtDate(d.addedAt) }, `Paired ${fmtDate(d.addedAt)}`) + (d.lastSeen ? ' · ' + tr('set.phoneUsed', { t: ago(d.lastSeen) }, `last used ${ago(d.lastSeen)}`) : '') })),
                  h('button', { class: 'btn btn-quiet', type: 'button', 'data-focus': 'phoneRm-' + d.id, onclick: async () => redraw(await api.phoneRemove(d.id).catch(() => null), 'phoneOn') }, tr('set.phoneRemove', null, 'Remove'))
                )
              )
            )
          : null
      );
    }
    kids.push(
      h('p', { class: 'set-desc muted', text: canPhone() ? tr('set.phoneAbout', null, 'Off by default. Entry listens on this PC’s home network address only and answers only devices on your home network. Your phone never signs in to Riot: it shows what Entry on this PC shows, read-only. It can’t dodge or change settings, gets no passwords or account IDs, and hidden names stay hidden.') : tr('set.phoneNA', null, 'Phone companion is not available in this version.') }),
      canPhone() ? h('p', { class: 'set-desc muted', text: tr('set.phoneLan', null, 'The connection isn’t encrypted (a home network has no HTTPS certificate), so use it only on a Wi-Fi you trust. The first time, Windows may ask whether Entry can use the network: allow Private networks only.') }) : null
    );
    return settingsSection([tr('set.phone', null, 'Phone companion'), 'Phone companion'], kids);
  }



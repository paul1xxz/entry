    // ---------- Phone companion (off by default; read-only, home network only) ----------
    const phoneMod = optional('./phone');
    if (phoneMod && typeof phoneMod.PhoneServer === 'function') {
      const sendPhone = (info) => {
        if (win && !win.isDestroyed()) win.webContents.send('phone', phoneView(info));
      };
      phone = new phoneMod.PhoneServer({
        store: { get: () => settings.getPhone(), set: (v) => settings.setPhone(v) },
        // Test runs only: this cloud workspace has no home network, so the fixtures listen on this PC.
        host: FIXTURES && process.env.SCOUTBOARD_PHONE_HOST === '127.0.0.1' ? '127.0.0.1' : null,
        onChange: sendPhone,
        providers: {
          snapshot: () => current(),
          matches: (page) => matchesRead(page),
          match: (id) => matchRead(id),
          dodgelog: () => dodgeLogRead(),
          friends: () => (friendsState.last && Date.now() - friendsState.lastAt < 10000 ? friendsState.last : readFriends()),
          held: () => gameModeHolds(),
          tabOn: (id) => tabOn(id),
        },
      });
      phone.apply().catch(() => {});
    }
    // What Settings shows: never the device keys (only their hashes are kept, and those stay here too).
    const phoneView = (info) => {
      const i = info || (phone ? phone.info() : null);
      if (!i) return { available: false };
      let qr = null;
      if (i.pairing) {
        try {
          qr = require('./qr').encode(i.pairing.url, 'M').rows;
        } catch {
          qr = null;
        }
      }
      return Object.assign({ available: true }, i, { pairing: i.pairing ? Object.assign({}, i.pairing, { qr }) : null });
    };
    ipcMain.handle('phone:get', () => phoneView());
    ipcMain.handle('phone:set', async (_e, on) => (phone && typeof on === 'boolean' ? phoneView(await phone.setEnabled(on)) : phoneView()));
    ipcMain.handle('phone:pair', () => {
      if (phone) phone.beginPairing();
      return phoneView();
    });
    ipcMain.handle('phone:endPair', () => {
      if (phone) phone.endPairing();
      return phoneView();
    });
    ipcMain.handle('phone:remove', (_e, id) => (phone && typeof id === 'string' && /^[0-9a-f]{16}$/.test(id) ? phoneView(phone.removeDevice(id)) : phoneView()));



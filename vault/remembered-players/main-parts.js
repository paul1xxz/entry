// Parts removed from src/main.js in 0.7.0 (remembered players / Player search). See README.md.

    ipcMain.handle('search', (_e, q) => {
      const query = typeof q === 'string' ? q.slice(0, 40) : '';
      if (FIXTURES) {
        const sample = fixture('sample');
        return sample ? sample.search(query) : { results: [], total: 0 };
      }
      return { results: service.search(query), total: history.count };
    });

// ----- next part -----
    // ---------- Player search and profiles. Players are only ever named by an opaque ref. ----------
    let profiles = null;
    const getProfiles = () => {
      if (!profiles) {
        const { Profiles } = require('./riot/profiles');
        profiles = new Profiles({ client, history, service });
      }
      return profiles;
    };
    const players = () => (FIXTURES && fixture('sample-search') ? fixture('sample-search') : getProfiles());
    const validRef = (ref) => typeof ref === 'string' && /^[a-z0-9-]{1,40}$/.test(ref);

    ipcMain.handle('players:search', async (_e, q) => {
      if (q != null && typeof q !== 'string') return badInput('Invalid search');
      const query = (q || '').slice(0, 40);
      try {
        const r = (await players().search(query)) || {};
        return { ok: true, results: Array.isArray(r.results) ? r.results : [], total: Number(r.total) || 0 };
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('players:profile', async (_e, ref) => {
      if (!validRef(ref)) return badInput('Invalid player');
      try {
        const profile = await players().profile(ref);
        if (!profile) return { ok: false, code: 'NOT_FOUND', message: 'Player not found' };
        return { ok: true, profile };
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('players:tags', async (_e, ref, tags) => {
      if (!validRef(ref)) return badInput('Invalid player');
      if (!Array.isArray(tags) || tags.length > 8 || !tags.every((t) => typeof t === 'string' && t.length <= 20)) {
        return badInput('Up to 8 tags of up to 20 characters');
      }
      const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
      try {
        await players().setTags(ref, clean);
        return { ok: true };
      } catch (err) {
        return failed(err);
      }
    });

// ----- next part -----

// ----- next part -----
    // The last five player searches. Fixture-mode searches are kept apart and forgotten on exit.
    let fixtureSearches = [];
    const searchesView = () => ({ items: FIXTURES ? fixtureSearches.slice() : settings.getSearches() });
    ipcMain.handle('searches:get', () => searchesView());
    ipcMain.handle('searches:add', (_e, text) => {
      if (typeof text === 'string' && text.length <= 200) {
        if (FIXTURES) fixtureSearches = addRecent(fixtureSearches, text);
        else settings.addSearch(text);
      }
      return searchesView();
    });
    ipcMain.handle('searches:clear', () => {
      if (FIXTURES) fixtureSearches = [];
      else settings.clearSearches();
      return searchesView();
    });


// ----- next part -----
    /** Games together from Scoutboard's own history: { games, wins|null }, or null. */
    const togetherWith = (id) => {
      try {
        const ref = history.refFor(id);
        const d = ref ? history.details(ref) : null;
        if (!d || !d.ally) return null;
        return { games: d.ally, wins: null };
      } catch {
        return null;
      }
    };

// ----- next part -----
    // Your tags for a friend you have played with (kept with Scoutboard's player history).
    ipcMain.handle('friends:tags', async (_e, ref, tags) => {
      if (!validFriendRef(ref)) return badInput('Invalid friend');
      if (!Array.isArray(tags) || tags.length > 8 || !tags.every((t) => typeof t === 'string' && t.length <= 20)) {
        return badInput('Up to 8 tags of up to 20 characters');
      }
      const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
      if (FIXTURES) return { ok: true, tags: clean };
      const id = friendId(ref);
      if (!id) return unknownFriend;
      const hRef = history.refFor(id);
      if (!hRef) return { ok: false, code: 'NOT_MET', message: 'Tags can be added once you have played a match with this friend.' };
      try {
        await getProfiles().setTags(hRef, clean);
        return { ok: true, tags: clean };
      } catch (err) {
        return failed(err);
      }
    });


'use strict';
// Names and pictures for agents, maps and skins.
// These come from valorant-api.com, a public community catalogue of game
// assets. No account data is sent there: the requests carry no tokens.

const fs = require('node:fs');

const DAY = 24 * 60 * 60 * 1000;

/**
 * valorant-api.com /v1/competitivetiers -> { [tier]: { name, icon, large, color } }
 * using the last entry (the current episode's set). `icon` is the small badge,
 * `large` the full-size one the game itself shows (crisp at any size we draw).
 */
function parseTiers(sets) {
  if (!Array.isArray(sets) || !sets.length) return null;
  const last = sets[sets.length - 1];
  const out = {};
  for (const t of (last && last.tiers) || []) {
    if (!t || !Number.isInteger(t.tier)) continue;
    const name = typeof t.tierName === 'string' ? t.tierName : '';
    if (!name || /^unused/i.test(name)) continue;
    const hex = typeof t.color === 'string' ? t.color.replace(/^#/, '').slice(0, 6) : '';
    out[t.tier] = {
      name: name.charAt(0) + name.slice(1).toLowerCase(),
      icon: typeof t.smallIcon === 'string' ? t.smallIcon : null,
      large: typeof t.largeIcon === 'string' ? t.largeIcon : null,
      color: /^[0-9a-f]{6}$/i.test(hex) ? '#' + hex : null,
    };
  }
  return Object.keys(out).length ? out : null;
}

class Assets {
  /**
   * @param {object} [opts]
   * @param {string} [opts.cacheFile] where to keep a copy between runs
   * @param {string} [opts.baseUrl]
   * @param {Function} [opts.fetch]
   */
  constructor(opts = {}) {
    this.cacheFile = opts.cacheFile || null;
    this.baseUrl = opts.baseUrl || 'https://valorant-api.com';
    this.fetch = opts.fetch || globalThis.fetch.bind(globalThis);
    this.data = { at: 0, version: null, agents: {}, maps: {}, skins: {}, tiers: {} };
    this.loading = null;
  }

  get loaded() {
    return this.data.at > 0;
  }

  get version() {
    return this.data.version;
  }

  agent(id) {
    return (id && this.data.agents[String(id).toLowerCase()]) || null;
  }

  map(url) {
    if (!url) return null;
    const hit = this.data.maps[String(url).toLowerCase()];
    if (hit) return hit;
    const last = String(url).split('/').filter(Boolean).pop();
    return last ? { name: last } : null;
  }

  /** Map pictures by map name (lower case): { thumb, splash } links. */
  mapPictures() {
    const out = {};
    for (const m of Object.values(this.data.maps || {})) if (m && typeof m.name === 'string' && (m.thumb || m.splash)) out[m.name.toLowerCase()] = { thumb: m.thumb || null, splash: m.splash || null };
    return out;
  }

  skin(id) {
    return (id && this.data.skins[String(id).toLowerCase()]) || null;
  }

  /** Rank tiers of the current episode: { [tier]: { name, icon, large, color } }. May be {}. */
  tiers() {
    return this.data.tiers || {};
  }

  tier(t) {
    const all = this.data.tiers || {};
    return t != null && Object.prototype.hasOwnProperty.call(all, t) ? all[t] : null;
  }

  async json(pathname) {
    const res = await this.fetch(this.baseUrl + pathname, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('assets ' + res.status);
    const j = await res.json();
    return j && j.data;
  }

  /** Load from the cache file if it is recent, otherwise download. Never throws. */
  load(force = false) {
    if (this.loading) return this.loading;
    this.loading = this._load(force).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /**
   * Extra lists, fetched only when a page needs them and kept for the day (memory only):
   * 'skinTiers' (skin level id → content tier id), 'contractSkins' (skin level ids from battle
   * passes and contracts) and 'accessories' (buddy levels, sprays,
   * cards and titles: id → { name, icon }).
   */
  async extra(kind) {
    this.extras = this.extras || {};
    const have = this.extras[kind];
    if (have && Date.now() - have.at < DAY) return have.value;
    if (!this.extraLoads) this.extraLoads = {};
    if (!this.extraLoads[kind]) {
      this.extraLoads[kind] = (async () => {
        let value = null;
        if (kind === 'skinTiers') {
          const skins = await this.json('/v1/weapons/skins');
          value = {};
          for (const s of skins || []) {
            if (!s || !s.contentTierUuid) continue;
            // the skin itself is its first level; upgrades (levels 2+) are bought with Radianite, not VP
            const l = (s.levels || [])[0];
            if (l && l.uuid) value[String(l.uuid).toLowerCase()] = String(s.contentTierUuid).toLowerCase();
          }
        } else if (kind === 'contractSkins') {
          // skins given out by battle passes, agent contracts and event passes (skin level ids):
          // they were never sold in the store, so account worth leaves them out
          const contracts = await this.json('/v1/contracts');
          const ids = new Set();
          for (const c of contracts || []) {
            for (const ch of (c && c.content && c.content.chapters) || []) {
              for (const lv of [...((ch && ch.levels) || []), ...((ch && ch.freeRewards) || [])]) {
                const r = lv && (lv.reward || lv);
                if (r && r.type === 'EquippableSkinLevel' && r.uuid) ids.add(String(r.uuid).toLowerCase());
              }
            }
          }
          value = [...ids];
        } else if (kind === 'accessories') {
          const [buddies, sprays, cards, titles] = await Promise.all(['/v1/buddies/levels', '/v1/sprays', '/v1/playercards', '/v1/playertitles'].map((u) => this.json(u).catch(() => [])));
          value = { buddy: {}, spray: {}, card: {}, title: {} };
          for (const b of buddies || []) if (b && b.uuid) value.buddy[String(b.uuid).toLowerCase()] = { name: b.displayName, icon: b.displayIcon || null };
          for (const x of sprays || []) if (x && x.uuid) value.spray[String(x.uuid).toLowerCase()] = { name: x.displayName, icon: x.fullTransparentIcon || x.displayIcon || null };
          for (const c of cards || []) if (c && c.uuid) value.card[String(c.uuid).toLowerCase()] = { name: c.displayName, icon: c.smallArt || c.displayIcon || null };
          for (const t of titles || []) if (t && t.uuid) value.title[String(t.uuid).toLowerCase()] = { name: t.titleText || t.displayName, icon: null };
        }
        if (value) this.extras[kind] = { at: Date.now(), value };
        return value;
      })().finally(() => {
        this.extraLoads[kind] = null;
      });
    }
    try {
      return await this.extraLoads[kind];
    } catch {
      return have ? have.value : null;
    }
  }

  async _load(force) {
    if (!this.loaded && this.cacheFile) {
      try {
        const cached = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
        if (cached && cached.at && cached.agents) {
          this.data = cached;
          // Caches written before rank icons existed: download again soon.
          if (!cached.tiers || !Object.keys(cached.tiers).length) {
            this.data.tiers = {};
            force = true;
          } else if (Object.values(cached.tiers).some((t) => !t || t.large === undefined)) {
            // Written before the large rank icons were kept: usable (every tier still
            // gets a `large` field, empty for now), but refresh now.
            for (const t of Object.values(cached.tiers)) {
              if (t && t.large === undefined) t.large = null;
            }
            force = true;
          }
        }
      } catch {
        /* no cache yet */
      }
    }
    if (!force && this.loaded && Date.now() - this.data.at < DAY) return;
    try {
      const [version, agents, maps, skins, tierSets] = await Promise.all([
        this.json('/v1/version'),
        this.json('/v1/agents?isPlayableCharacter=true'),
        this.json('/v1/maps'),
        this.json('/v1/weapons/skinlevels'),
        // Rank icons are nice to have: never let them block the rest.
        this.json('/v1/competitivetiers').catch(() => null),
      ]);
      const next = {
        at: Date.now(),
        version: (version && version.riotClientVersion) || null,
        agents: {},
        maps: {},
        skins: {},
        tiers: parseTiers(tierSets) || (this.data && this.data.tiers) || {},
      };
      for (const a of agents || []) {
        next.agents[String(a.uuid).toLowerCase()] = { name: a.displayName, icon: a.displayIconSmall || a.displayIcon || null };
      }
      for (const m of maps || []) {
        if (m.mapUrl) next.maps[String(m.mapUrl).toLowerCase()] = { name: m.displayName, thumb: m.listViewIcon || null, splash: m.splash || null };
      }
      for (const s of skins || []) {
        next.skins[String(s.uuid).toLowerCase()] = { name: s.displayName, icon: s.displayIcon || null };
      }
      this.data = next;
      if (this.cacheFile) {
        try {
          fs.writeFileSync(this.cacheFile, JSON.stringify(next));
        } catch {
          /* cache is optional */
        }
      }
    } catch {
      /* offline: keep whatever we had */
    }
  }
}

module.exports = { Assets, parseTiers };

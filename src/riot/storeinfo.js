'use strict';
// Store extras (0.7.0): wallet balances, the Kingdom Credits (accessory) store and an
// estimate of what your skins are worth. Pure helpers; the reads are in service.js.

const CURRENCY = Object.freeze({
  vp: '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741', // VALORANT Points
  kc: '85ca954a-41f2-ce94-9b45-8ca3dd39a00d', // Kingdom Credits
  rad: 'e59aa87c-4cbf-517a-5983-6e81511be9b7', // Radianite Points
});
const ITEM_TYPE = Object.freeze({
  skin: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433', // skin levels (owned skins)
  buddy: 'dd3bf334-87f3-40bd-b043-682a57a8dc3a',
  spray: 'd5f120f8-ff8c-4aac-92ea-f2b5acbe9475',
  card: '3f296c07-64c3-494c-923b-fe692a4fa1bd',
  title: 'de7caa6b-adf7-4588-bbd1-143831e786c6',
});
const KIND_BY_TYPE = Object.freeze(Object.fromEntries(Object.entries(ITEM_TYPE).map(([k, v]) => [v, k])));
// The usual store price of a skin by its content tier (valorant-api.com contentTierUuid).
const TIER_PRICE = Object.freeze({
  '12683d76-48d7-84a3-4e09-6985794f0445': 875, // Select
  '0cebb8be-46d7-c12a-d306-e9907bfc5a25': 1275, // Deluxe
  '60bca009-4182-7998-dee7-b8a2558dc369': 1775, // Premium
  'e046854e-406c-37f4-6607-19a9ba8426fc': 2175, // Exclusive (varies; the most common price)
  '411e4a55-4e59-7757-41f0-86a53f101bb5': 2475, // Ultra
});

const lower = (v) => String(v || '').toLowerCase();
const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/** { vp, kc, rad } from a store/v1/wallet answer (null for a missing balance). */
function parseWallet(w) {
  const b = (w && w.Balances) || {};
  const get = (id) => count(b[id] != null ? b[id] : b[id.toUpperCase()]);
  return { vp: get(CURRENCY.vp), kc: get(CURRENCY.kc), rad: get(CURRENCY.rad) };
}

/**
 * The Kingdom Credits store from a storefront answer: { items: [{ name, icon, kind, price }], endsAt } or null.
 * describe(kind, itemId) → { name, icon } or null.
 */
function parseAccessoryStore(storefront, now, describe) {
  const acc = storefront && storefront.AccessoryStore;
  if (!acc || !Array.isArray(acc.AccessoryStoreOffers)) return null;
  const items = [];
  for (const entry of acc.AccessoryStoreOffers.slice(0, 12)) {
    const o = (entry && entry.Offer) || {};
    const r = (Array.isArray(o.Rewards) && o.Rewards[0]) || {};
    const kind = KIND_BY_TYPE[lower(r.ItemTypeID)] || 'item';
    const cost = o.Cost || {};
    const kc = count(cost[CURRENCY.kc] != null ? cost[CURRENCY.kc] : Object.values(cost)[0]);
    let d = null;
    try {
      d = describe ? describe(kind, lower(r.ItemID)) : null;
    } catch {
      d = null;
    }
    items.push({ name: (d && d.name) || KIND_NAME[kind], icon: (d && d.icon) || null, kind, price: kc });
  }
  const secs = Number(acc.AccessoryStoreRemainingDurationInSeconds);
  return { items, endsAt: Number.isFinite(secs) && secs > 0 ? now + secs * 1000 : null };
}
const KIND_NAME = { buddy: 'Gun buddy', spray: 'Spray', card: 'Player card', title: 'Player title', skin: 'Skin', item: 'Item' };

/** Skin prices from store/v1/offers: Map skin level id → VP. */
function offerPrices(offers) {
  const out = new Map();
  for (const o of (offers && offers.Offers) || []) {
    const vp = count(o && o.Cost && o.Cost[CURRENCY.vp]);
    if (!vp) continue;
    for (const r of (o && o.Rewards) || []) {
      if (lower(r.ItemTypeID) === ITEM_TYPE.skin && r.ItemID) out.set(lower(r.ItemID), vp);
    }
  }
  return out;
}

/** Owned skin level ids from an entitlements answer. */
function ownedSkins(ent) {
  const ids = new Set();
  const lists = (ent && ent.EntitlementsByTypes) || (ent && ent.Entitlements ? [{ ItemTypeID: ITEM_TYPE.skin, Entitlements: ent.Entitlements }] : []);
  for (const t of lists) {
    if (t && t.ItemTypeID && lower(t.ItemTypeID) !== ITEM_TYPE.skin) continue;
    for (const e of (t && t.Entitlements) || []) if (e && e.ItemID) ids.add(lower(e.ItemID));
  }
  return [...ids];
}

/**
 * Account worth, an estimate: { vp, skins, fromStore, fromTier, unpriced }. Each owned skin
 * counts at its store price when known, else the usual price of its tier (tierOf(id) → tier
 * uuid), else not at all (free and battle pass skins have no price).
 */
function accountWorth(owned, prices, tierOf) {
  let vp = 0;
  let fromStore = 0;
  let fromTier = 0;
  let unpriced = 0;
  for (const id of owned || []) {
    const p = prices && prices.get(lower(id));
    if (p) {
      vp += p;
      fromStore++;
      continue;
    }
    const t = tierOf ? TIER_PRICE[lower(tierOf(lower(id)))] : null;
    if (t) {
      vp += t;
      fromTier++;
    } else unpriced++;
  }
  return { vp, skins: (owned || []).length, fromStore, fromTier, unpriced };
}

module.exports = { CURRENCY, ITEM_TYPE, TIER_PRICE, parseWallet, parseAccessoryStore, offerPrices, ownedSkins, accountWorth };

'use strict';
// node test/storeinfo.test.js — wallet, Kingdom Credits store, account worth (src/riot/storeinfo.js)
const assert = require('node:assert/strict');
const { CURRENCY, ITEM_TYPE, TIER_PRICE, parseWallet, parseAccessoryStore, offerPrices, ownedSkins, accountWorth } = require('../src/riot/storeinfo');
const { isAllowed } = require('../src/riot/client');

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

assert.deepEqual(parseWallet({ Balances: { [CURRENCY.vp]: 1240, [CURRENCY.kc]: 8650, [CURRENCY.rad]: 35, other: 9 } }), { vp: 1240, kc: 8650, rad: 35 });
assert.deepEqual(parseWallet(null), { vp: null, kc: null, rad: null });
assert.deepEqual(parseWallet({ Balances: { [CURRENCY.vp]: -5 } }).vp, null);
console.log('ok wallet');

const now = 1_800_000_000_000;
const sf = {
  AccessoryStore: {
    AccessoryStoreRemainingDurationInSeconds: 3600,
    AccessoryStoreOffers: [
      { Offer: { Cost: { [CURRENCY.kc]: 2000 }, Rewards: [{ ItemTypeID: ITEM_TYPE.buddy, ItemID: U(1).toUpperCase() }] } },
      { Offer: { Cost: { [CURRENCY.kc]: 1500 }, Rewards: [{ ItemTypeID: ITEM_TYPE.title, ItemID: U(2) }] } },
    ],
  },
};
const acc = parseAccessoryStore(sf, now, (kind, id) => (kind === 'buddy' && id === U(1) ? { name: 'Paw', icon: 'p.png' } : null));
assert.deepEqual(acc, { endsAt: now + 3600000, items: [{ name: 'Paw', icon: 'p.png', kind: 'buddy', price: 2000 }, { name: 'Player title', icon: null, kind: 'title', price: 1500 }] });
assert.equal(parseAccessoryStore({}, now, null), null);
assert.ok(!JSON.stringify(acc).includes(U(1)));
console.log('ok accessory store, no ids');

const prices = offerPrices({ Offers: [{ Cost: { [CURRENCY.vp]: 1775 }, Rewards: [{ ItemTypeID: ITEM_TYPE.skin, ItemID: U(10) }] }, { Cost: {}, Rewards: [{ ItemTypeID: ITEM_TYPE.skin, ItemID: U(11) }] }] });
assert.deepEqual([...prices], [[U(10), 1775]]);
const owned = ownedSkins({ EntitlementsByTypes: [{ ItemTypeID: ITEM_TYPE.skin, Entitlements: [{ ItemID: U(10) }, { ItemID: U(12) }, { ItemID: U(13) }, { ItemID: U(10) }] }] });
assert.deepEqual(owned, [U(10), U(12), U(13)]);
const SELECT = Object.keys(TIER_PRICE).find((k) => TIER_PRICE[k] === 875);
const w = accountWorth(owned, prices, (id) => (id === U(12) ? SELECT : null));
assert.deepEqual(w, { vp: 1775 + 875, skins: 3, fromStore: 1, fromTier: 1, unpriced: 1 });
console.log('ok account worth: store price first, then the tier, free skins not counted');

const P = U(99);
assert.ok(isAllowed('pd', 'GET', `store/v1/wallet/${P}`));
assert.ok(isAllowed('pd', 'GET', `store/v1/entitlements/${P}/${ITEM_TYPE.skin}`));
assert.ok(isAllowed('pd', 'GET', 'store/v1/offers/'));
assert.ok(!isAllowed('pd', 'POST', `store/v1/wallet/${P}`));
assert.ok(!isAllowed('pd', 'GET', `store/v1/entitlements/${P}/${ITEM_TYPE.buddy}`));
assert.ok(!isAllowed('pd', 'POST', 'store/v2/storefront/' + P + '/purchase'));
console.log('ok new store reads are on the read-only allowlist, nothing else');
console.log('storeinfo tests passed');

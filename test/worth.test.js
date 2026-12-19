'use strict';
// Account worth (1.3.5): only skins sold in the store count. Battle pass, contract and
// event pass skins count 0 even when Riot's price list names them.   node test/worth.test.js
const assert = require('node:assert/strict');
const { Service } = require('../src/riot/service');
const { ITEM_TYPE, CURRENCY } = require('../src/riot/storeinfo');

const STORE = 'aaaaaaaa-0000-4000-8000-000000000001'; // a store skin (Deluxe)
const BP = 'aaaaaaaa-0000-4000-8000-000000000002'; // a battle pass skin, has a tier too
const FREE = 'aaaaaaaa-0000-4000-8000-000000000003'; // a default skin, no tier
const DELUXE = '0cebb8be-46d7-c12a-d306-e9907bfc5a25';

const offer = (id, vp) => ({ Cost: { [CURRENCY.vp]: vp }, Rewards: [{ ItemTypeID: ITEM_TYPE.skin, ItemID: id }] });
const fake = ({ offers = true, contracts = [BP] } = {}) => ({
  selfId: 'me',
  snapshot: { status: 'connected' },
  worth: null,
  client: {
    remote: async (_svc, p) => {
      if (p.startsWith('store/v1/entitlements')) return { EntitlementsByTypes: [{ ItemTypeID: ITEM_TYPE.skin, Entitlements: [STORE, BP, FREE].map((ItemID) => ({ ItemID })) }] };
      if (p.startsWith('store/v1/offers')) {
        if (!offers) throw new Error('no offers');
        return { Offers: [offer(STORE, 1275), offer(BP, 1775), offer(FREE, 875)] };
      }
      throw new Error('unexpected ' + p);
    },
  },
  assets: {
    extra: async (kind) => (kind === 'skinTiers' ? { [STORE]: DELUXE, [BP]: DELUXE } : kind === 'contractSkins' ? contracts : null),
  },
});

(async () => {
  const w = await Service.prototype.accountWorth.call(fake());
  assert.equal(w.vp, 1275, 'only the store skin counts');
  assert.equal(w.fromStore, 1);
  assert.equal(w.skins, 3);

  // No price list from Riot: tier prices, still without the battle pass skin
  const t = await Service.prototype.accountWorth.call(fake({ offers: false }));
  assert.equal(t.vp, 1275);

  // Contract list unavailable: still leaves out tierless skins
  const u = await Service.prototype.accountWorth.call(fake({ contracts: null }));
  assert.equal(u.vp, 1275 + 1775);

  console.log('worth: all checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

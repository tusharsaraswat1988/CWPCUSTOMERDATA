'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const catalogue = require('../services/catalogueService');
const pricing = require('../services/pricingService');
const entitlement = require('../services/entitlementService');
const contracts = require('../services/contractService');

test('canonical package quantities keep DCC and wash benefits distinct', () => {
  assert.equal(catalogue.resolveActualWashCount({ items: [{ category: 'dcc', quantity: 20 }, { category: 'car_wash', quantity: 3 }] }), 3);
  assert.throws(() => catalogue.validateAddonCap({ totalAddonUnits: 4, washCount: 3 }));
});

test('purchased package snapshot and entitlement balances survive catalogue changes', () => {
  const cat = catalogue.createCatalogueEngine(), ent = entitlement.createEntitlementEngine();
  const draft = cat.createPackageDraft({ code: 'TEST-WASH', name: 'Test wash', category: 'Car Washing',
    cityIds: ['city'], validityDays: 30, pricing: { price5Seater: 1200 },
    includedServices: [{ serviceCode: 'WASH', quantity: 3, frequency: 'one_time' }] });
  cat.publishPackageVersion(draft.id);
  const quote = pricing.calculateQuote({ packageVersion: draft, cityId: 'city' });
  const issued = ent.issueEntitlements({ saleReference: 'TEST-SALE', customerId: 'customer', businessUnitId: 'unit',
    cityId: 'city', assetId: 'vehicle', packageVersion: draft, pricingQuote: quote });
  const accountId = issued.accounts[0].id;
  ent.reserveCredit({ accountId, qty: 1, idempotencyKey: 'reserve' });
  const consumed = ent.consumeCredit({ accountId, qty: 1, idempotencyKey: 'consume' });
  assert.equal(consumed.account.consumedQty, 1);
  assert.equal(ent.consumeCredit({ accountId, qty: 1, idempotencyKey: 'consume' }).idempotentReplay, true);
  assert.equal(ent.reverseConsumption({ accountId, qty: 1, idempotencyKey: 'reverse' }).account.remainingQty, 3);
  assert.equal(issued.snapshot.pricingSnapshot.totalAmount, 1200);
});

test('canonical contracts retain terminal states and renewal transitions', () => {
  assert.ok(contracts.ALLOWED_CONTRACT_TRANSITIONS.active.includes('expired'));
  assert.ok(contracts.ALLOWED_CONTRACT_TRANSITIONS.expired.includes('renewal_pending'));
  assert.deepEqual(contracts.ALLOWED_CONTRACT_TRANSITIONS.terminated, []);
});

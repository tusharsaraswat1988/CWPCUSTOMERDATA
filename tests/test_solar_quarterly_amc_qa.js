'use strict';

const assert = require('assert');
const catalogRepo = require('../db/repositories/catalogRepo');
const pricingService = require('../services/pricingService');
const entitlementEligibilityService = require('../services/entitlementEligibilityService');

function run() {
  // 1. resolveSolarVisitCount for quarterly/semi_annual/annual/explicit quantity
  assert.strictEqual(
    catalogRepo.resolveSolarVisitCount({ frequency: 'quarterly', validityDays: 365 }),
    4,
    'Quarterly over 365 days should resolve to 4 visits'
  );
  assert.strictEqual(
    catalogRepo.resolveSolarVisitCount({ frequency: 'semi_annual', validityDays: 365 }),
    2,
    'Semi-annual over 365 days should resolve to 2 visits'
  );
  assert.strictEqual(
    catalogRepo.resolveSolarVisitCount({ frequency: 'annual', validityDays: 365 }),
    1,
    'Annual over 365 days should resolve to 1 visit'
  );
  assert.strictEqual(
    catalogRepo.resolveSolarVisitCount({ frequency: 'quarterly', quantity: 4, validityDays: 365 }),
    4,
    'Explicit quantity=4 should resolve to 4 visits'
  );

  // 2. Solar 34-panel AMC pricing with 4 quarterly visits
  const tiers = [
    { tier_name: 'Residential 1-20', min_panels: 1, max_panels: 20, per_panel_rate: 30, min_billing_onetime: 499, min_billing_amc: 399, is_active: true },
    { tier_name: 'Commercial 21-50', min_panels: 21, max_panels: 50, per_panel_rate: 25, min_billing_onetime: 999, min_billing_amc: 799, is_active: true }
  ];

  const solarRes = pricingService.calculateSolarPrice({
    panelCount: 34,
    tiers,
    mode: 'single_slab',
    isAmc: true,
    visitCount: 4
  });
  // 34 * 25 = 850 per visit (> 799 min_billing_amc), 4 visits = 3400
  assert.strictEqual(solarRes.perVisitAmount, 850);
  assert.strictEqual(solarRes.visitCount, 4);
  assert.strictEqual(solarRes.baseAmount, 3400);
  assert.strictEqual(solarRes.minFloorApplied, false);

  // With minimum AMC floor applied (e.g. 22 panels * 25 = 550 < 799)
  const floorRes = pricingService.calculateSolarPrice({
    panelCount: 22,
    tiers,
    mode: 'single_slab',
    isAmc: true,
    visitCount: 4
  });
  assert.strictEqual(floorRes.perVisitAmount, 799);
  assert.strictEqual(floorRes.baseAmount, 3196);
  assert.strictEqual(floorRes.minFloorApplied, true);

  // 3. Entitlement eligibility enforces next_due_date for quarterly cadence
  const baseConsumable = {
    id: 'cons-1',
    status: 'active',
    total_qty: 4,
    reserved_qty: 0,
    consumed_qty: 1,
    valid_from: '2026-12-19',
    valid_until: '2027-12-19',
    cadence_mode: 'cadence_scheduled',
    frequency: 'quarterly',
    interval_days: 90,
    next_due_date: '2027-03-19'
  };
  const service = { id: 'svc-solar', duration_minutes: 90 };

  const tooEarly = entitlementEligibilityService.evaluateEntitlementEligibility({
    consumable: baseConsumable,
    service,
    targetDateStr: '2027-02-01',
    existingVisits: []
  });
  assert.strictEqual(tooEarly.eligible, false);
  assert.strictEqual(tooEarly.status, 'frequency_limit_reached');

  const onDueDate = entitlementEligibilityService.evaluateEntitlementEligibility({
    consumable: baseConsumable,
    service,
    targetDateStr: '2027-03-19',
    existingVisits: []
  });
  assert.strictEqual(onDueDate.eligible, true);
  assert.strictEqual(onDueDate.status, 'eligible');

  console.log('PASS: Solar quarterly AMC (34 panels, 4 visits, 365d) QA checks passed.');
}

run();

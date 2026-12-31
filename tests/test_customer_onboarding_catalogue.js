'use strict';

const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  console.log('===============================================================');
  console.log('🚀 CUSTOMER ONBOARDING, CATALOGUE & SERVICE OPS REGRESSION SUITE');
  console.log('===============================================================');

  const modUrl = pathToFileURL(path.resolve(__dirname, '../admin-react/src/lib/serviceClassification.js')).href;
  const sc = await import(modUrl);

  // 1. Standalone services & eligibility
  const foamWash = {
    id: 'svc-foam',
    name: 'Foam Wash (One Time)',
    category: 'car_wash',
    service_model: 'one_time',
    asset_type: 'vehicle',
    price_5_seater: 600,
    price_5_plus_seater: 700,
    duration_minutes: 60,
    is_active: true,
    status: 'active',
    city_zone_applicability: { all_cities: true, cities: [] },
  };
  const draftSvc = { ...foamWash, id: 'svc-draft', status: 'draft' };
  const archivedSvc = { ...foamWash, id: 'svc-arch', archived_at: '2026-12-01T00:00:00Z' };
  const inactiveSvc = { ...foamWash, id: 'svc-inact', is_active: false };
  const cityRestrictedSvc = {
    ...foamWash,
    id: 'svc-city',
    city_zone_applicability: { all_cities: false, cities: ['city-varanasi'] },
  };

  assert.strictEqual(sc.isServiceEligible(foamWash), true, 'Active Foam Wash must be eligible');
  assert.strictEqual(sc.isServiceEligible(draftSvc), false, 'Draft service must be excluded');
  assert.strictEqual(sc.isServiceEligible(archivedSvc), false, 'Archived service must be excluded');
  assert.strictEqual(sc.isServiceEligible(inactiveSvc), false, 'Inactive service must be excluded');
  assert.strictEqual(sc.isServiceEligible(cityRestrictedSvc, { cityId: 'city-varanasi' }), true);
  assert.strictEqual(sc.isServiceEligible(cityRestrictedSvc, { cityId: 'city-noida' }), false);
  console.log('✅ PASS 1: Service active/published/city eligibility filtering');

  // 2. Pricing resolution (5-seater, 5+ seater, solar tiers, missing never ₹0)
  const p5 = sc.resolveItemPricing(foamWash, { kind: 'service', vehicle: { seaterType: '5_seater' } });
  const p5p = sc.resolveItemPricing(foamWash, { kind: 'service', vehicle: { seaterType: '5_plus_seater' } });
  const pNone = sc.resolveItemPricing(foamWash, { kind: 'service', vehicle: null });
  assert.strictEqual(p5.amount, 600);
  assert.strictEqual(p5p.amount, 700);
  assert.strictEqual(pNone.label.includes('600') && pNone.label.includes('700'), true);

  const zeroOrMissingPkg = {
    id: 'pkg-quote',
    name: 'Custom Plan',
    status: 'active',
    is_active: true,
    price_5_seater: 0,
    price_5_plus_seater: null,
    base_price: null,
    items: [{ service_category: 'car_wash', service_name: 'Foam Wash', quantity: 1 }],
  };
  const quoteRes = sc.resolveItemPricing(zeroOrMissingPkg, { kind: 'package' });
  assert.strictEqual(quoteRes.amount, null);
  assert.strictEqual(quoteRes.status, 'quote_required');
  assert.strictEqual(quoteRes.label.includes('₹0'), false, 'Missing price must never display ₹0');

  const solarSvc = {
    id: 'svc-solar',
    name: 'Solar Panel Cleaning',
    category: 'solar',
    service_model: 'site_quantity',
    asset_type: 'solar_installation',
    is_active: true,
    status: 'active',
  };
  const solarTiers = [
    { min_panels: 1, max_panels: 10, per_panel_rate: 25, min_billing_onetime: 300, min_billing_amc: 250, is_active: true },
    { min_panels: 11, max_panels: 30, per_panel_rate: 20, min_billing_onetime: 400, min_billing_amc: 350, is_active: true },
  ];
  const solarPrice5 = sc.resolveItemPricing(solarSvc, { kind: 'service', solar: { panelCount: '5' }, solarTiers });
  const solarPrice20 = sc.resolveItemPricing(solarSvc, { kind: 'service', solar: { panelCount: '20' }, solarTiers });
  assert.strictEqual(solarPrice5.amount, 300, 'Minimum billing floor 300 should apply for 5 panels * 25 = 125');
  assert.strictEqual(solarPrice20.amount, 400, '20 panels * 20 = 400');

  // Auto-estimate solar panel count from kW capacity (540W default) when panelCount is blank
  assert.strictEqual(sc.DEFAULT_SOLAR_PANEL_WATTS, 540);
  assert.strictEqual(sc.estimatePanelsFromKw(5), 10, '5 kW @ 540W = ceil(9.26) = 10 panels');
  assert.strictEqual(sc.estimatePanelsFromKw(10), 19, '10 kW @ 540W = ceil(18.52) = 19 panels');
  assert.strictEqual(sc.estimatePanelsFromKw(''), null);
  assert.strictEqual(sc.estimatePanelsFromKw(0), null);
  const estInfo = sc.resolveSolarPanelInfo({ panelCount: '', kwLoad: '5' });
  assert.strictEqual(estInfo.panelCount, 10);
  assert.strictEqual(estInfo.isEstimated, true);
  assert.strictEqual(sc.formatSolarPanelsLabel({ panelCount: '', kwLoad: '5' }), '~10 panels est.');
  assert.strictEqual(sc.formatSolarPanelsLabel({ panelCount: '12', kwLoad: '5' }), '12 panels');
  assert.strictEqual(sc.formatSolarPanelsLabel({ panelCount: '', kwLoad: '' }), 'panel count pending');
  const solarPriceEst10 = sc.resolveItemPricing(solarSvc, { kind: 'service', solar: { panelCount: '', kwLoad: '5' }, solarTiers });
  assert.strictEqual(solarPriceEst10.status, 'resolved');
  assert.strictEqual(solarPriceEst10.isEstimated, true);
  assert.strictEqual(solarPriceEst10.amount, 300, '10 est. panels * 25 = 250 -> floor 300');
  assert.strictEqual(solarPriceEst10.label.includes('~10 panels est.'), true);
  console.log('✅ PASS 2: Canonical 5-seater, 5+ seater, solar tier, kW auto-estimate, and non-zero missing price resolution');

  // 3. Domain classification & operational rules (NO string matching on package name!)
  const carWashSubPkg = {
    id: 'pkg-wash-sub',
    name: 'Super Saver DCC-sounding Name Trap', // Intentionally misleading name to prove no string matching!
    status: 'active',
    is_active: true,
    validity_days: 30,
    price_5_seater: 1800,
    price_5_plus_seater: 2100,
    items: [{ service_category: 'car_wash', service_name: 'Foam Wash', quantity: 4 }],
    includes_dcc: false,
    includes_car: true,
    includes_solar: false,
  };
  const domWashSub = sc.resolveOperationalDomains({ selectedServices: [], selectedPackages: [carWashSubPkg] });
  assert.strictEqual(domWashSub.hasDcc, false, 'Car wash subscription must NOT trigger DCC domain');
  assert.strictEqual(domWashSub.hasCarWash, true);
  assert.strictEqual(domWashSub.requiresSolar, false);

  const dccPkg = {
    id: 'pkg-dcc-only',
    name: 'Daily Clean Plan',
    status: 'active',
    is_active: true,
    validity_days: 30,
    price_5_seater: 1200,
    price_5_plus_seater: 1200,
    items: [{ service_category: 'dcc', service_name: 'Daily Exterior', quantity: 30 }],
    includes_dcc: true,
    includes_car: true,
    includes_solar: false,
  };
  const domDcc = sc.resolveOperationalDomains({ selectedServices: [], selectedPackages: [dccPkg] });
  assert.strictEqual(domDcc.hasDcc, true);
  assert.strictEqual(domDcc.hasCarWash, false);

  const mixedPkg = {
    id: 'pkg-dcc-gold',
    name: 'DCC Gold',
    status: 'active',
    is_active: true,
    validity_days: 30,
    price_5_seater: 2000,
    price_5_plus_seater: 2200,
    items: [
      { service_category: 'dcc', service_name: 'Daily Exterior', quantity: 30 },
      { service_category: 'car_wash', service_name: 'Foam Wash', quantity: 2 },
    ],
    includes_dcc: true,
    includes_car: true,
    includes_solar: false,
  };
  const domMixed = sc.resolveOperationalDomains({ selectedServices: [], selectedPackages: [mixedPkg] });
  assert.strictEqual(domMixed.hasDcc, true);
  assert.strictEqual(domMixed.hasCarWash, true);
  assert.strictEqual(domMixed.hasVehicleWashOrDetailing, true);

  const solarAmcPkg = {
    id: 'pkg-solar-amc',
    name: '12-Month Solar AMC',
    status: 'active',
    is_active: true,
    validity_days: 365,
    items: [],
    includes_solar: true,
    versions: [{ status: 'published', pricing_json: { assetType: 'solar' } }],
  };
  const domSolarAmc = sc.resolveOperationalDomains({ selectedServices: [], selectedPackages: [solarAmcPkg] });
  assert.strictEqual(domSolarAmc.hasSolar, true);
  assert.strictEqual(domSolarAmc.hasSolarAmc, true);
  assert.strictEqual(domSolarAmc.hasDcc, false);
  assert.strictEqual(domSolarAmc.requiresVehicle, false);

  const unresolvedPkg = { id: 'pkg-unres', name: 'Empty Plan', status: 'active', is_active: true, items: [] };
  const domUnres = sc.resolveOperationalDomains({ selectedServices: [], selectedPackages: [unresolvedPkg] });
  assert.strictEqual(domUnres.unresolvedPackages.length, 1);

  const noSel = sc.resolveOperationalDomains({ selectedServices: [], selectedPackages: [] });
  assert.strictEqual(noSel.hasAny, false);
  assert.strictEqual(noSel.hasDcc, false);
  assert.strictEqual(noSel.hasSolar, false);
  console.log('✅ PASS 3: Domain classification, mixed packages, Solar AMC, unresolved, and empty selection');

  // 4. Staff eligibility filtering (capability + active status + BU/city scope + multi-skilled)
  const staffPool = [
    { id: 'st-1', name: 'DCC Only VNS', status: 'active', can_dcc: true, can_car_wash: false, can_solar: false, business_unit_id: 'bu-1', city_id: 'vns' },
    { id: 'st-2', name: 'Multi VNS', status: 'active', can_dcc: true, can_car_wash: true, can_solar: true, business_unit_id: 'bu-1', city_id: 'vns' },
    { id: 'st-3', name: 'Inactive Wash', status: 'inactive', can_dcc: false, can_car_wash: true, can_solar: false, business_unit_id: 'bu-1', city_id: 'vns' },
    { id: 'st-4', name: 'Other City Wash', status: 'active', can_dcc: false, can_car_wash: true, can_solar: false, business_unit_id: 'bu-1', city_id: 'noi' },
    { id: 'st-5', name: 'Other BU Solar', status: 'active', can_dcc: false, can_car_wash: false, can_solar: true, business_unit_id: 'bu-2', city_id: 'vns' },
  ];

  const dccEligible = sc.filterEligibleStaff(staffPool, { domain: 'dcc', businessUnitId: 'bu-1', cityId: 'vns' });
  assert.deepStrictEqual(dccEligible.map((s) => s.id), ['st-1', 'st-2']);

  const washEligible = sc.filterEligibleStaff(staffPool, { domain: 'car_wash', businessUnitId: 'bu-1', cityId: 'vns' });
  assert.deepStrictEqual(washEligible.map((s) => s.id), ['st-2']);

  const solarEligible = sc.filterEligibleStaff(staffPool, { domain: 'solar', businessUnitId: 'bu-1', cityId: 'vns' });
  assert.deepStrictEqual(solarEligible.map((s) => s.id), ['st-2']);
  console.log('✅ PASS 4: Staff capability, active status, multi-skill, and BU/City scope filtering');

  // 5. DB-DEV live catalogRepo.hydratePackages verification (read-only)
  process.loadEnvFile();
  const dbUrl = process.env.DATABASE_URL || '';
  if (!dbUrl || !new URL(dbUrl).hostname.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error('DB-DEV URL missing or does not match ep-weathered-frost-bi6gwflo');
  }
  const db = require('../db');
  const catalogRepo = require('../db/repositories/catalogRepo');
  const pkgs = await catalogRepo.findAllPackages({ activeOnly: true });
  assert(Array.isArray(pkgs), 'findAllPackages should return an array');
  if (pkgs.length > 0) {
    const sample = pkgs[0];
    assert('base_price' in sample, 'hydratePackages must include base_price');
    assert('city_zone_eligibility' in sample, 'hydratePackages must include city_zone_eligibility');
    assert('effective_from' in sample, 'hydratePackages must include effective_from');
    assert('effective_to' in sample, 'hydratePackages must include effective_to');
  }
  await db.closePool?.();
  console.log('✅ PASS 5: DB-DEV catalogRepo.hydratePackages returns canonical pricing & eligibility fields');

  console.log('\n🎉 ALL CUSTOMER ONBOARDING & CATALOGUE REGRESSION TESTS PASSED!');
  process.exit(0);
})().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});

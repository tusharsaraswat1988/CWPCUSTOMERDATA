'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Load .env and assert DB-DEV host before importing db
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
assert.ok(dbUrl, 'DB_DEV_DATABASE_URL or DATABASE_URL must be set');
const dbHost = new URL(dbUrl).host;
console.log('Target DB Host:', dbHost);
assert.ok(dbHost.includes('ep-weathered-frost-bi6gwflo'), `Unsafe DB host: ${dbHost}`);

const db = require('../db');
const adminService = require('../services/adminService');
const crmService = require('../services/crmService');
const { handleCrmRoute } = require('../routes/v1/crmRouter');
const orgScopeService = require('../services/orgScopeService');

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    writeHead(code, hdrs) {
      this.statusCode = code;
      if (hdrs) Object.assign(this.headers, hdrs);
    },
    end(payload) {
      try {
        this.body = payload ? JSON.parse(payload) : null;
      } catch (_) {
        this.body = payload;
      }
    }
  };
}

function makeMockReq(method, url, bodyObj = null) {
  const { Readable } = require('stream');
  const raw = bodyObj ? JSON.stringify(bodyObj) : '';
  const req = Readable.from(raw ? [raw] : []);
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };
  return req;
}

const createdIds = [];

async function run() {
  let passed = 0;
  function ok(label) {
    passed++;
    console.log(`✅ PASS ${passed}: ${label}`);
  }

  try {
    // Seed a test Business Unit & existing customer for referral & scope tests
    const buRes = await db.query('SELECT id FROM public.business_units LIMIT 1');
    const buId = buRes.rows[0]?.id || null;
    const otherBuId = '00000000-0000-4000-8000-000000000099';

    // Create an existing customer to act as referrer
    const randSuffix = String(Math.floor(1000000 + Math.random() * 8999999));
    const referrerPhone = `987${randSuffix}`;
    const refCustRes = await adminService.saveCustomer({
      customerName: 'Test Referrer Customer',
      customerNumber: referrerPhone,
      address: 'Sigra, Varanasi',
      businessUnitId: buId,
      isLead: false,
    }, 'test-runner');
    assert.strictEqual(refCustRes.success, true, `Referrer customer creation failed: ${refCustRes.error}`);
    const refCustId = refCustRes.customerId || refCustRes.customer?.id || refCustRes.id;
    assert.ok(refCustId, 'Referrer customer ID must exist');
    createdIds.push(refCustId);

    // 1. Lead creation with Facebook source
    const phone1 = `981${randSuffix}`;
    const fbRes = await adminService.saveCustomer({
      customerName: 'FB Lead Test',
      customerNumber: phone1,
      isLead: true,
      tag: 'lead',
      leadStatus: 'new',
      leadSource: 'facebook',
      businessUnitId: buId,
    }, 'test-runner');
    assert.strictEqual(fbRes.success, true, `FB lead failed: ${fbRes.error}`);
    createdIds.push(fbRes.id);
    assert.strictEqual(fbRes.lead.lead_source, 'facebook');
    assert.strictEqual(fbRes.lead.quotation_discussed, false);
    assert.strictEqual(fbRes.lead.quoted_amount, null);
    ok('1. Lead creation with facebook source');

    // 2. Lead creation with instagram, google, justdial sources
    for (const [idx, src] of ['instagram', 'google', 'justdial'].entries()) {
      const p = `98${idx + 2}${randSuffix}`;
      const r = await adminService.saveCustomer({
        customerName: `Lead ${src}`,
        customerNumber: p,
        isLead: true,
        tag: 'lead',
        leadSource: src,
        businessUnitId: buId,
      }, 'test-runner');
      assert.strictEqual(r.success, true, `${src} lead failed: ${r.error}`);
      createdIds.push(r.id);
      assert.strictEqual(r.lead.lead_source, src);
    }
    ok('2. Lead creation with instagram, google, and justdial sources');

    // 3. Reference selection using an existing customer
    const phoneRefExisting = `985${randSuffix}`;
    const refLeadRes = await adminService.saveCustomer({
      customerName: 'Ref Existing Lead',
      customerNumber: phoneRefExisting,
      isLead: true,
      tag: 'lead',
      leadSource: 'reference',
      referrerCustomerId: refCustId,
      referrerNameSnapshot: 'Test Referrer Customer',
      businessUnitId: buId,
    }, 'test-runner');
    assert.strictEqual(refLeadRes.success, true, `Ref existing lead failed: ${refLeadRes.error}`);
    createdIds.push(refLeadRes.id);
    assert.strictEqual(refLeadRes.lead.lead_source, 'reference');
    assert.strictEqual(refLeadRes.lead.referrer_customer_id, refCustId);
    assert.strictEqual(refLeadRes.lead.referrer_name_snapshot, 'Test Referrer Customer');
    ok('3. Reference selection using an existing customer');

    // 4. Reference using a manually entered name (no customer created)
    const countBeforeRes = await db.query('SELECT COUNT(*)::int AS cnt FROM public.customers WHERE is_lead = FALSE');
    const phoneRefManual = `986${randSuffix}`;
    const manualRefRes = await adminService.saveCustomer({
      customerName: 'Ref Manual Lead',
      customerNumber: phoneRefManual,
      isLead: true,
      tag: 'lead',
      leadSource: 'reference',
      referrerCustomerId: null,
      referrerNameSnapshot: 'External Friend Ramesh',
      businessUnitId: buId,
    }, 'test-runner');
    assert.strictEqual(manualRefRes.success, true, `Manual ref lead failed: ${manualRefRes.error}`);
    createdIds.push(manualRefRes.id);
    assert.strictEqual(manualRefRes.lead.lead_source, 'reference');
    assert.strictEqual(manualRefRes.lead.referrer_customer_id, null);
    assert.strictEqual(manualRefRes.lead.referrer_name_snapshot, 'External Friend Ramesh');
    const countAfterRes = await db.query('SELECT COUNT(*)::int AS cnt FROM public.customers WHERE is_lead = FALSE');
    assert.strictEqual(countAfterRes.rows[0].cnt, countBeforeRes.rows[0].cnt, 'Manual referrer must not create a customer record');
    ok('4. Reference using a manually entered name without creating a customer record');

    // 5. Other source with custom source name
    const phoneOther = `971${randSuffix}`;
    const otherRes = await adminService.saveCustomer({
      customerName: 'Other Source Lead',
      customerNumber: phoneOther,
      isLead: true,
      tag: 'lead',
      leadSource: 'other',
      otherSourceName: 'Society Notice Board',
      businessUnitId: buId,
    }, 'test-runner');
    assert.strictEqual(otherRes.success, true, `Other source lead failed: ${otherRes.error}`);
    createdIds.push(otherRes.id);
    assert.strictEqual(otherRes.lead.lead_source, 'other');
    assert.strictEqual(otherRes.lead.other_source_name, 'Society Notice Board');
    ok('5. Other source with custom source name');

    // 6. Quotation Discussed = Yes with amount (+ negative validation)
    const badQuoteRes = await adminService.saveCustomer({
      customerName: 'Bad Quote Lead',
      customerNumber: `972${randSuffix}`,
      isLead: true,
      tag: 'lead',
      quotationDiscussed: true,
      quotedAmount: -100,
    }, 'test-runner');
    assert.strictEqual(badQuoteRes.success, false, 'Negative quoted amount must be rejected');

    const phoneQuoteYes = `973${randSuffix}`;
    const quoteYesRes = await adminService.saveCustomer({
      customerName: 'Quoted Yes Lead',
      customerNumber: phoneQuoteYes,
      isLead: true,
      tag: 'lead',
      leadSource: 'google',
      quotationDiscussed: true,
      quotedAmount: 2499.5,
      businessUnitId: buId,
    }, 'test-runner');
    assert.strictEqual(quoteYesRes.success, true, `Quoted yes lead failed: ${quoteYesRes.error}`);
    createdIds.push(quoteYesRes.id);
    assert.strictEqual(quoteYesRes.lead.quotation_discussed, true);
    assert.strictEqual(Number(quoteYesRes.lead.quoted_amount), 2499.5);
    ok('6. Quotation Discussed = Yes with valid numeric amount & negative amount rejected');

    // 7. Quotation Discussed = No with NULL amount
    const phoneQuoteNo = `974${randSuffix}`;
    const quoteNoRes = await adminService.saveCustomer({
      customerName: 'Quoted No Lead',
      customerNumber: phoneQuoteNo,
      isLead: true,
      tag: 'lead',
      quotationDiscussed: false,
      quotedAmount: 9999, // must be forced to NULL when quotationDiscussed is false
      businessUnitId: buId,
    }, 'test-runner');
    assert.strictEqual(quoteNoRes.success, true, `Quoted no lead failed: ${quoteNoRes.error}`);
    createdIds.push(quoteNoRes.id);
    assert.strictEqual(quoteNoRes.lead.quotation_discussed, false);
    assert.strictEqual(quoteNoRes.lead.quoted_amount, null);
    ok('7. Quotation Discussed = No forces NULL amount');

    // 8. Editing an existing lead without losing attribution
    const editRes = await adminService.updateLead({
      id: refLeadRes.id,
      customerName: 'Ref Existing Lead Updated',
      phone: phoneRefExisting,
      notes: 'Followed up on WhatsApp',
    }, 'test-runner');
    assert.strictEqual(editRes.success, true, `Update lead failed: ${editRes.error}`);
    const afterEditRow = await db.query('SELECT * FROM public.customers WHERE id = $1', [refLeadRes.id]);
    assert.strictEqual(afterEditRow.rows[0].name, 'Ref Existing Lead Updated');
    assert.strictEqual(afterEditRow.rows[0].lead_source, 'reference');
    assert.strictEqual(afterEditRow.rows[0].referrer_customer_id, refCustId);
    assert.strictEqual(afterEditRow.rows[0].referrer_name_snapshot, 'Test Referrer Customer');
    ok('8. Editing an existing lead without losing attribution');

    // 9. Existing leads without source information continue working
    const phoneNoSrc = `975${randSuffix}`;
    const noSrcRes = await adminService.saveCustomer({
      customerName: 'No Source Lead',
      customerNumber: phoneNoSrc,
      isLead: true,
      tag: 'lead',
      businessUnitId: buId,
    }, 'test-runner');
    assert.strictEqual(noSrcRes.success, true);
    createdIds.push(noSrcRes.id);
    const noSrcEdit = await adminService.updateLead({
      id: noSrcRes.id,
      customerName: 'No Source Lead Edited',
      phone: phoneNoSrc,
    }, 'test-runner');
    assert.strictEqual(noSrcEdit.success, true);
    ok('9. Existing leads without source information continue working');

    // 10 & 11. Lead conversion does NOT copy attribution into customer operational profile,
    //          while original lead attribution remains preserved in DB & structured address carries over
    const phoneStructLead = `976${randSuffix}`;
    const structLeadRes = await adminService.saveCustomer({
      customerName: 'Structured Addr Lead',
      customerNumber: phoneStructLead,
      isLead: true,
      tag: 'lead',
      leadSource: 'instagram',
      businessUnitId: buId,
      locations: [{
        addressVersion: 'v1',
        label: 'Home',
        addressType: 'flat_apartment',
        houseUnitDetails: 'Flat 402, Tower A',
        buildingSociety: 'Shubham Residency',
        locality: 'Sigra',
        landmark: 'Near IP Mall',
        isPrimary: true,
      }],
    }, 'test-runner');
    assert.strictEqual(structLeadRes.success, true, `Structured address lead failed: ${structLeadRes.error}`);
    createdIds.push(structLeadRes.id);

    // Edit structured address via updateLead (and verify optionality when omitted)
    const editStructRes = await adminService.updateLead({
      id: structLeadRes.id,
      customerName: 'Structured Addr Lead Updated',
      phone: phoneStructLead,
      locations: [{
        addressVersion: 'v1',
        label: 'Office',
        addressType: 'commercial',
        houseUnitDetails: 'Shop 12, Ground Floor',
        locality: 'Mahmoorganj',
        isPrimary: true,
      }],
    }, 'test-runner');
    assert.strictEqual(editStructRes.success, true, `Structured address edit failed: ${editStructRes.error}`);

    const convStructRes = await crmService.convertLead(structLeadRes.id, {}, { actor: 'test-runner' });
    assert.strictEqual(convStructRes.success, true, 'Structured address lead conversion must succeed');
    assert.ok(Array.isArray(convStructRes.locations) && convStructRes.locations.length > 0, 'Converted customer must retain structured location');
    assert.strictEqual(convStructRes.locations[0].label, 'Office');
    assert.strictEqual(convStructRes.locations[0].address_type, 'commercial');
    assert.strictEqual(convStructRes.locations[0].house_unit_details, 'Shop 12, Ground Floor');
    assert.strictEqual(convStructRes.locations[0].locality, 'Mahmoorganj');
    ok('9b. Optional structured address on lead create/edit carries over cleanly on conversion');

    const convRes = await crmService.convertLead(quoteYesRes.id, {
      name: 'Quoted Yes Customer Edited',
      email: 'quoted.edited@example.com',
      interestedService: 'Car Washing',
      locations: [{
        addressVersion: 'v1',
        label: 'Home',
        addressType: 'house',
        houseUnitDetails: 'House 22B',
        locality: 'Lanka',
        isPrimary: true,
      }],
    }, { actor: 'test-runner' });
    assert.strictEqual(convRes.success, true, 'Lead conversion must succeed');
    assert.strictEqual(convRes.customer.name, 'Quoted Yes Customer Edited');
    assert.strictEqual(convRes.customer.email, 'quoted.edited@example.com');
    assert.strictEqual(convRes.customer.interested_service, 'Car Washing');
    assert.strictEqual(convRes.locations[0].house_unit_details, 'House 22B');
    assert.strictEqual(convRes.locations[0].locality, 'Lanka');

    // Check operational customer profile API & list
    const adminScope = orgScopeService.buildActorScope({ username: 'admin', role: 'superadmin' });
    const reqProfile = makeMockReq('GET', `/api/v1/crm/customers/${quoteYesRes.id}/profile`);
    const resProfile = makeMockRes();
    await handleCrmRoute({
      method: 'GET',
      subPath: `/customers/${quoteYesRes.id}/profile`,
      req: reqProfile,
      res: resProfile,
      authContext: { actorType: 'admin', actor: { username: 'admin', role: 'superadmin' }, scope: adminScope }
    });
    assert.strictEqual(resProfile.statusCode, 200);
    const profileCust = resProfile.body?.data?.profile?.customer || resProfile.body?.profile?.customer;
    assert.ok(profileCust, 'Profile customer must be returned');
    assert.strictEqual('lead_source' in profileCust, false, 'Customer operational profile must not expose lead_source');
    assert.strictEqual('referrer_customer_id' in profileCust, false, 'Customer operational profile must not expose referrer_customer_id');
    assert.strictEqual('referrer_name_snapshot' in profileCust, false, 'Customer operational profile must not expose referrer_name_snapshot');
    assert.strictEqual('quotation_discussed' in profileCust, false, 'Customer operational profile must not expose quotation_discussed');
    assert.strictEqual('quoted_amount' in profileCust, false, 'Customer operational profile must not expose quoted_amount');
    ok('10. Lead conversion does not copy/expose attribution fields in customer operational profile');

    const dbConvRow = (await db.query('SELECT * FROM public.customers WHERE id = $1', [quoteYesRes.id])).rows[0];
    assert.strictEqual(dbConvRow.is_lead, false);
    assert.strictEqual(dbConvRow.lead_stage, 'converted');
    assert.strictEqual(dbConvRow.lead_source, 'google');
    assert.strictEqual(dbConvRow.quotation_discussed, true);
    assert.strictEqual(Number(dbConvRow.quoted_amount), 2499.5);
    assert.ok(dbConvRow.original_lead_code, 'original_lead_code must be preserved');
    assert.ok(dbConvRow.converted_from_lead_at, 'converted_from_lead_at must be preserved');
    ok('11. Original lead attribution & conversion relationship preserved in database');

    // 12. Unauthorized / out-of-scope access is denied
    const unauthReq = makeMockReq('GET', '/api/v1/crm/leads');
    const unauthRes = makeMockRes();
    await handleCrmRoute({
      method: 'GET',
      subPath: '/leads',
      req: unauthReq,
      res: unauthRes,
      authContext: null,
    });
    assert.strictEqual(unauthRes.statusCode, 401, 'Unauthenticated request must return 401');

    // Cross-BU referrer denial
    const crossBuAttr = await adminService.normalizeLeadAttributionAndQuotation({
      leadSource: 'reference',
      referrerCustomerId: refCustId,
    }, {
      leadBuId: otherBuId,
    });
    assert.strictEqual(crossBuAttr.valid, false);
    assert.strictEqual(crossBuAttr.statusCode, 403, 'Cross-BU referral must be denied with 403');
    ok('12. Unauthorized users & cross-BU referrals are rejected');

    console.log(`\n🎉 ALL ${passed} LEAD ATTRIBUTION & QUOTATION TESTS PASSED!`);
  } finally {
    if (createdIds.length > 0) {
      await db.query('DELETE FROM public.service_locations WHERE customer_id = ANY($1::uuid[])', [createdIds]).catch(() => {});
      await db.query('DELETE FROM public.customers WHERE id = ANY($1::uuid[])', [createdIds]).catch(() => {});
    }
    await db.pool?.end?.().catch(() => {});
  }
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});

'use strict';

/**
 * Comprehensive Automated Verification for U1–U8:
 *   - Notification branding assets (alpha transparency, dimensions, URLs, payload safety)
 *   - Business-language approval presenter (zero UUID leaks, entity resolution, templates)
 *   - Notes append vs replace vs clear honesty
 *   - WhatsApp recipients, exclusions & privacy
 *   - Batch business-language presentation
 *   - Missing entity, stale snapshot & cross-BU isolation
 *   - Digest immutability (presenter NEVER modifies action_payload or action_digest)
 *   - Pending approval count (single-count batch rule, expiry/lockdown exclusion)
 *   - Reminder lifecycle (dedup, cooldown, max limit, rate limit, expiry, revoked, lockdown)
 *   - Execution receipts (completed, WhatsApp queued, failed rollback)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const presenter = require('../services/aiBusinessReviewPresenter');
const { actionDigest } = require('../services/aiApprovalPolicy');
const pushSvc = require('../services/aiOwnerPushService');
const { createAiGovernanceService } = require('../services/aiGovernanceService');

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_OWNER = '22222222-2222-4222-8222-222222222222';
const BU_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_BU = '44444444-4444-4444-8444-444444444444';
const CUST_ID = '55555555-5555-4555-8555-555555555555';
const OP_ID = '66666666-6666-4666-8666-666666666666';
const DEV_ID = '77777777-7777-4777-8777-777777777777';
const TEST_ID = '88888888-8888-4888-8888-888888888888';
const BATCH_ID = '99999999-9999-4999-8999-999999999999';

function decodePngStats(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${filePath} must be valid PNG`);
  let pos = 8;
  let w = 0, h = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') idats.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  assert.equal(colorType, 6, `${filePath} must be RGBA (alpha channel required)`);
  const bpp = 4;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = w * bpp;
  const px = Buffer.alloc(w * h * bpp);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const ro = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= bpp ? px[(y - 1) * stride + x - bpp] : 0;
      const v = raw[ro + x];
      let out = v;
      if (f === 1) out = (v + a) & 255;
      else if (f === 2) out = (v + b) & 255;
      else if (f === 3) out = (v + Math.floor((a + b) / 2)) & 255;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        out = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      px[y * stride + x] = out;
    }
  }
  let trans = 0;
  const n = w * h;
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] === 0) trans++;
  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([cx, cy]) => px[(cy * w + cx) * 4 + 3]);
  return { w, h, pctTrans: (trans * 100) / n, corners };
}

async function runTests() {
  const root = path.resolve(__dirname, '..');

  // 1. U1 — Notification branding assets & payload hygiene
  const badgePath = path.join(root, 'icons', 'cwp-notification-badge-v1.png');
  const iconPath = path.join(root, 'icons', 'cwp-notification-icon-v1.png');
  assert.ok(fs.existsSync(badgePath), 'Transparent monochrome badge asset must exist');
  assert.ok(fs.existsSync(iconPath), 'Full-color notification icon asset must exist');
  const badgeStats = decodePngStats(badgePath);
  assert.equal(badgeStats.w, 96);
  assert.equal(badgeStats.h, 96);
  assert.ok(badgeStats.pctTrans >= 50, `Badge must be mostly transparent, got ${badgeStats.pctTrans.toFixed(1)}%`);
  assert.deepEqual(badgeStats.corners, [0, 0, 0, 0], 'All badge corners must be fully transparent (alpha=0)');
  const iconStats = decodePngStats(iconPath);
  assert.equal(iconStats.w, 192);
  assert.equal(iconStats.h, 192);
  assert.deepEqual(iconStats.corners, [0, 0, 0, 0], 'Notification icon outer corners must be transparent');

  for (const payload of [
    pushSvc.buildGenericApprovalPayload(OP_ID),
    pushSvc.buildReminderNotificationPayload(OP_ID, 2),
    pushSvc.buildBatchApprovalPayload(BATCH_ID),
    pushSvc.buildTestNotificationPayload({ testId: TEST_ID, deviceId: DEV_ID }),
  ]) {
    assert.equal(payload.icon, '/icons/cwp-notification-icon-v1.png');
    assert.equal(payload.badge, '/icons/cwp-notification-badge-v1.png');
    assert.ok(!JSON.stringify(payload).toLowerCase().includes('approve_now'));
    assert.ok(Array.isArray(payload.actions) && payload.actions.every((a) => a.action === 'review'));
    // Lock-screen privacy: zero customer data
    assert.ok(!/rahul|sharma|98\d{8}|₹/i.test(payload.title + ' ' + payload.body));
  }

  const swSource = fs.readFileSync(path.join(root, 'admin-sw.js'), 'utf8');
  assert.ok(swSource.includes('cwp-notification-badge-v1.png'));
  assert.ok(swSource.includes('notificationclose'));
  assert.ok(!swSource.includes('verify-and-execute') && !swSource.includes('/approve-direct') && !/\bfetch\s*\(/.test(swSource), 'SW must never call execute/approve endpoints');

  const adminPushSrc = fs.readFileSync(path.join(root, 'services', 'adminPushService.js'), 'utf8');
  assert.ok(adminPushSrc.includes('/icons/cwp-notification-badge-v1.png'));
  assert.ok(adminPushSrc.includes('/icons/cwp-notification-icon-v1.png'));
  console.log('PASS [U1] Notification branding assets, transparency, payloads & SW safety');

  // 2. U2 — Customer update UUID resolution, BU scoping, digest immutability
  const updatePayload = {
    kind: 'crm.customers.update',
    businessUnitId: BU_ID,
    target: { customerId: CUST_ID, phone: '9999911111' },
    before: { id: CUST_ID, code: 'CUST-105', name: 'Rahul Sharma', phone: '9888811111', email: null, isLead: false, isActive: true, stage: null, notes: null, altPhone: null, leadSource: null, interestedService: null },
    review: { summary: 'Update existing customer profile', changes: [{ label: 'Business unit ID', value: BU_ID }] },
  };
  const origDigest = actionDigest(updatePayload);
  const origSnapshot = JSON.stringify(updatePayload);

  const scopedDb = {
    async query(sql, params) {
      if (sql.includes('FROM public.business_units')) return { rows: params[0] === BU_ID ? [{ name: 'CWP Detailers' }] : [] };
      if (sql.includes('FROM public.customers') && sql.includes('business_unit_id = $2')) {
        if (params[1] !== BU_ID) return { rows: [] };
        return {
          rows: [{
            name: 'Rahul Sharma', customer_code: 'CUST-105', phone: '9888811111', email: null,
            is_lead: false, is_active: true, lead_stage: null, notes: null, alt_phone: null,
            lead_source: null, interested_service: null, deleted_at: null,
          }],
        };
      }
      return { rows: [] };
    },
  };

  const presentedUpd = await presenter.presentApprovalReview({
    db: scopedDb,
    operationId: OP_ID,
    capabilityKey: 'crm.customers.update',
    actionPayload: updatePayload,
    actionDigestHex: origDigest,
    risk: { tier: 'R2', policyVersion: 'v1', reversible: true, materialSideEffects: [] },
    status: 'pending_approval',
    businessUnitId: BU_ID,
    agentName: 'ChatGPT',
    occurredAt: new Date().toISOString(),
  });

  // Zero digest mutation!
  assert.equal(actionDigest(updatePayload), origDigest);
  assert.equal(JSON.stringify(updatePayload), origSnapshot);
  // Zero UUIDs anywhere in businessReview!
  assert.equal(presenter.containsUuid(JSON.stringify(presentedUpd.businessReview)), false);
  assert.equal(presentedUpd.businessReview.title, 'Update Customer Mobile Number');
  assert.equal(presentedUpd.businessReview.businessUnitName, 'CWP Detailers');
  assert.equal(presentedUpd.businessReview.entity.name, 'Rahul Sharma');
  assert.equal(presentedUpd.businessReview.entity.code, 'CUST-105');
  assert.equal(presentedUpd.businessReview.changes[0].before, '9888811111');
  assert.equal(presentedUpd.businessReview.changes[0].after, '9999911111');
  assert.equal(presentedUpd.businessReview.staleSnapshot, false);
  // Technical details remain cleanly isolated
  assert.equal(presentedUpd.technicalDetails.operationId, OP_ID);
  assert.equal(presentedUpd.technicalDetails.capabilityKey, 'crm.customers.update');
  console.log('PASS [U2.1] Customer UUID resolution, BU name, before/after diff & digest immutability');

  // 3. U2 — Customer & Lead creation (never fabricate customer code!)
  const createCust = await presenter.presentApprovalReview({
    db: scopedDb,
    operationId: OP_ID,
    capabilityKey: 'crm.customers.create',
    actionPayload: {
      kind: 'crm.customers.create',
      businessUnitId: BU_ID,
      customer: { name: 'Priya Verma', phone: '9876543210', email: 'priya@example.com', isLead: false },
      review: { summary: 'Create', changes: [] },
    },
    actionDigestHex: 'a'.repeat(64),
    risk: { tier: 'R2', policyVersion: 'v1', reversible: true },
    status: 'pending_approval',
    businessUnitId: BU_ID,
    agentName: 'ChatGPT',
    occurredAt: new Date().toISOString(),
  });
  assert.equal(createCust.businessReview.entity.code, null, 'Must never fabricate customer code before creation');
  assert.equal(createCust.businessReview.title, 'Create New Customer');
  assert.ok(createCust.businessReview.impacts.some((x) => /No bookings/i.test(x)));
  assert.equal(presenter.containsUuid(JSON.stringify(createCust.businessReview)), false);

  const createLead = await presenter.presentApprovalReview({
    db: scopedDb,
    operationId: OP_ID,
    capabilityKey: 'crm.leads.create',
    actionPayload: {
      kind: 'crm.leads.create',
      businessUnitId: BU_ID,
      customer: { name: 'Amit', phone: '9876500000', interestedService: 'Ceramic Coating', leadSource: 'instagram', leadStage: 'qualified', isLead: true },
      review: { summary: 'Create lead', changes: [] },
    },
    actionDigestHex: 'b'.repeat(64),
    risk: { tier: 'R2', policyVersion: 'v1', reversible: true },
    status: 'pending_approval',
    businessUnitId: BU_ID,
    agentName: 'ChatGPT',
    occurredAt: new Date().toISOString(),
  });
  assert.equal(createLead.businessReview.title, 'Create New Lead');
  assert.ok(createLead.businessReview.changes.some((c) => c.label === 'Lead source' && c.after === 'Instagram'));
  assert.ok(createLead.businessReview.changes.some((c) => c.label === 'Initial lead stage' && c.after === 'Qualified'));
  console.log('PASS [U2.2] Customer & Lead creation presentation (no fabricated codes, clean labels)');

  // 4. U2 — Notes append vs replace vs clear
  const noteAppend = presenter.describeNoteChange('Prefers morning slot', 'Prefers morning slot\nCall before arriving');
  assert.equal(noteAppend.mode, 'append');
  assert.equal(noteAppend.addedText, 'Call before arriving');
  assert.equal(noteAppend.warning, null);

  const noteReplace = presenter.describeNoteChange('Prefers morning slot', 'Evening only');
  assert.equal(noteReplace.mode, 'replace');
  assert.ok(noteReplace.warning.includes('overwritten'));

  const noteClear = presenter.describeNoteChange('Important note', '');
  assert.equal(noteClear.mode, 'clear');
  assert.ok(noteClear.warning.includes('cleared'));
  console.log('PASS [U2.3] Notes append vs replace vs clear distinction');

  // 5. U2 — WhatsApp dispatch presentation (recipients, INR formatting, exclusions)
  const waReview = await presenter.presentApprovalReview({
    db: {
      async query(sql) {
        if (sql.includes('business_units')) return { rows: [{ name: 'CWP Detailers' }] };
        if (sql.includes('customers')) return { rows: [{ id: CUST_ID, name: 'Rahul Sharma', customer_code: 'CUST-105' }] };
        return { rows: [] };
      },
    },
    operationId: OP_ID,
    capabilityKey: 'comm.whatsapp.dispatch',
    actionPayload: {
      kind: 'comm.whatsapp.dispatch',
      businessUnitId: BU_ID,
      input: { purpose: 'payment_reminder', customerCodes: ['CUST-105'] },
      entries: [{ customerId: CUST_ID, customerCode: 'CUST-105', lang: 'en', vars: { customerName: 'Rahul Sharma', amount: '1250.00' }, renderedBody: 'Hi Rahul, Rs 1250 due.' }],
      excluded: [{ customerCode: 'CUST-109', reason: 'whatsapp_consent_not_recorded' }],
      review: { summary: 'Queue 1 WA', changes: [] },
    },
    actionDigestHex: 'c'.repeat(64),
    risk: { tier: 'R3', policyVersion: 'v1', reversible: false },
    status: 'pending_approval',
    businessUnitId: BU_ID,
    agentName: 'ChatGPT',
    occurredAt: new Date().toISOString(),
  });
  assert.equal(waReview.businessReview.communication.eligibleCount, 1);
  assert.equal(waReview.businessReview.communication.excludedCount, 1);
  assert.equal(waReview.businessReview.communication.recipients[0].name, 'Rahul Sharma');
  assert.equal(waReview.businessReview.communication.recipients[0].amount, '₹1,250');
  assert.ok(waReview.businessReview.communication.excluded[0].reason.includes('opt-in'));
  assert.equal(presenter.containsUuid(JSON.stringify(waReview.businessReview)), false);
  console.log('PASS [U2.4] WhatsApp recipient, INR amount & exclusion presentation');

  // 6. U2 — Stale snapshot, missing entity & cross-BU isolation
  const staleDb = {
    async query(sql, params) {
      if (sql.includes('business_units')) return { rows: [{ name: 'CWP Detailers' }] };
      if (sql.includes('FROM public.customers')) {
        return {
          rows: [{
            name: 'Rahul Sharma', customer_code: 'CUST-105', phone: '9000099999', // changed!
            email: null, is_lead: false, is_active: true, lead_stage: null, notes: null,
            alt_phone: null, lead_source: null, interested_service: null, deleted_at: null,
          }],
        };
      }
      return { rows: [] };
    },
  };
  const staleReview = await presenter.presentApprovalReview({
    db: staleDb,
    operationId: OP_ID,
    capabilityKey: 'crm.customers.update',
    actionPayload: updatePayload,
    actionDigestHex: origDigest,
    risk: { tier: 'R2', policyVersion: 'v1', reversible: true },
    status: 'pending_approval',
    businessUnitId: BU_ID,
    agentName: 'ChatGPT',
    occurredAt: new Date().toISOString(),
  });
  assert.equal(staleReview.businessReview.staleSnapshot, true);
  assert.ok(staleReview.businessReview.warnings.some((w) => w.includes('changed since')));

  const crossBuDb = {
    async query(sql, params) {
      if (sql.includes('FROM public.customers')) {
        assert.equal(params[1], OTHER_BU, 'Lookup must always bind the proposal BU ID');
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const missingReview = await presenter.presentApprovalReview({
    db: crossBuDb,
    operationId: OP_ID,
    capabilityKey: 'crm.customers.update',
    actionPayload: { ...updatePayload, businessUnitId: OTHER_BU },
    actionDigestHex: 'd'.repeat(64),
    risk: { tier: 'R2', policyVersion: 'v1', reversible: true },
    status: 'pending_approval',
    businessUnitId: OTHER_BU,
    agentName: 'ChatGPT',
    occurredAt: new Date().toISOString(),
  });
  assert.equal(missingReview.businessReview.targetMissing, true);
  assert.equal(missingReview.businessReview.businessUnitName, 'Unavailable business unit');
  console.log('PASS [U2.5] Stale snapshot detection, missing entity & cross-BU isolation');

  // 7. U2 — Batch business-language translation
  const atomicBatch = presenter.presentBatch({
    execution_mode: 'atomic',
    status: 'pending_approval',
    effective_risk_tier: 'R2',
    items: [{ seq: 1, operationId: OP_ID, capabilityKey: 'crm.customers.update', itemStatus: 'pending', riskTier: 'R2', review: { changes: [{ label: 'Customer / lead code', value: 'CUST-105' }, { label: 'Existing name', value: 'Rahul Sharma' }, { label: 'Business unit ID', value: BU_ID }] } }],
  });
  assert.equal(atomicBatch.executionModeLabel, 'All changes must succeed together.');
  assert.equal(atomicBatch.items[0].entityName, 'Rahul Sharma');
  assert.equal(atomicBatch.items[0].entityCode, 'CUST-105');
  assert.ok(!JSON.stringify(atomicBatch.items[0].changes).includes(BU_ID));

  const perItemBatch = presenter.presentBatch({
    execution_mode: 'per_item',
    status: 'partial',
    items: [
      { seq: 1, operationId: OP_ID, capabilityKey: 'crm.customers.update', itemStatus: 'completed', receipt: { customerCode: 'CUST-105' } },
      { seq: 2, operationId: OTHER_BU, capabilityKey: 'crm.customers.update', itemStatus: 'failed', errorMessage: 'Record changed since proposal' },
    ],
  });
  assert.equal(perItemBatch.executionModeLabel, 'Each change is processed separately; some may succeed while others fail.');
  assert.equal(perItemBatch.completedCount, 1);
  assert.equal(perItemBatch.failedCount, 1);
  assert.ok(perItemBatch.items[1].errorMessage.includes('changed since'));
  console.log('PASS [U2.6] Batch business-language mode labels & item receipts');

  // 8. U7 — Execution receipt & error translations
  const failedReceipt = presenter.presentReceipt({
    status: 'failed',
    capabilityKey: 'crm.customers.update',
    action: updatePayload,
    eventCode: 'STALE_SNAPSHOT',
    finishedAt: new Date().toISOString(),
  });
  assert.equal(failedReceipt.dataChanged, false);
  assert.ok(failedReceipt.rollbackNotice.includes('No business data was changed'));
  assert.equal(presenter.translateErrorMessage('AI_GATEWAY_LOCKED'), 'AI execution is currently disabled by Emergency Lockdown.');
  assert.equal(presenter.translateErrorMessage('DIGEST_MISMATCH'), 'The proposed changes no longer match the original request. Approval has been blocked.');
  assert.equal(presenter.translateErrorMessage('APPROVAL_EXPIRED'), 'This approval request has expired. Ask the AI assistant to prepare a new request.');
  console.log('PASS [U7] Business-language failure receipts & error translations');

  // 9. U5 — Pending approval count (batch counts as 1, lockdown returns 0)
  const lockedSvc = createAiGovernanceService({
    async query() { return { rows: [{ locked: true }] }; },
  });
  const lockedCount = await lockedSvc.pendingApprovalCount(OWNER_ID);
  assert.equal(lockedCount.pendingCount, 0);
  assert.equal(lockedCount.locked, true);

  const unlockedSvc = createAiGovernanceService({
    async query(sql) {
      if (sql.includes('FROM public.ai_owner_security_policy WHERE singleton')) return { rows: [{ locked: false }] };
      if (sql.includes('FROM public.ai_operation_requests')) return { rows: [{ cnt: 2 }] };
      if (sql.includes('FROM public.ai_action_batches')) return { rows: [{ cnt: 1 }] };
      return { rows: [] };
    },
  });
  const openCount = await unlockedSvc.pendingApprovalCount(OWNER_ID);
  assert.equal(openCount.pendingCount, 3, '2 standalone ops + 1 batch = 3 (no double counting)');
  assert.equal(openCount.pendingSingleCount, 2);
  assert.equal(openCount.pendingBatchCount, 1);
  console.log('PASS [U5] Pending approval count accuracy & lockdown exclusion');

  // 10. U6 — Reminder guardrails (lockdown, cross-owner, expired, completed, cooldown, max limit, no device, idempotency)
  async function mockTxDb(state) {
    return {
      async withTransaction(fn) {
        const c = {
          async query(sql) {
            if (sql.includes('ai_owner_security_policy')) return { rows: [{ locked: state.locked }] };
            if (sql.includes('FROM public.admin_users')) return { rows: state.isOwner ? [{ id: OWNER_ID }] : [] };
            if (sql.includes('FROM public.ai_operation_requests')) return { rows: state.op ? [state.op] : [] };
            if (sql.includes('idempotency_key = $3')) return { rows: state.replay || [] };
            if (sql.includes('FROM public.ai_owner_approval_devices')) return { rows: state.devices || [] };
            if (sql.includes('COALESCE(MAX(reminder_number)')) return { rows: [{ max_seq: state.maxSeq || 0, last_created_at: state.lastCreatedAt || null }] };
            if (sql.includes('COUNT(DISTINCT')) return { rows: [{ cnt: state.hourlyCount || 0 }] };
            if (sql.includes('INSERT INTO public.ai_owner_push_reminders')) return { rows: [{ id: TEST_ID, device_id: DEV_ID, reminder_number: (state.maxSeq || 0) + 1, status: 'queued' }] };
            return { rows: [] };
          },
        };
        return fn(c);
      },
    };
  }

  const baseOp = { id: OP_ID, status: 'pending_approval', occurred_at: new Date().toISOString(), proposal_expires_at: new Date(Date.now() + 3600000).toISOString(), proposal_expired: false };
  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: true, isOwner: true, op: baseOp }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'AI_GATEWAY_LOCKED'
  );
  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: baseOp }), OTHER_OWNER, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'OWNER_MISMATCH'
  );
  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: { ...baseOp, proposal_expired: true } }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'APPROVAL_EXPIRED'
  );
  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: { ...baseOp, status: 'completed' } }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'REQUEST_NOT_PENDING'
  );
  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: { ...baseOp, status: 'blocked' } }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'REQUEST_NOT_PENDING'
  );
  const noDev = await pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: baseOp, devices: [] }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID });
  assert.equal(noDev.status, 'device_registration_required');

  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: baseOp, devices: [{ id: DEV_ID }], maxSeq: 3 }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'REMINDER_LIMIT_REACHED'
  );
  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: baseOp, devices: [{ id: DEV_ID }], maxSeq: 1, lastCreatedAt: new Date(Date.now() - 10_000).toISOString() }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'REMINDER_COOLDOWN_ACTIVE' && e.retryAfterSeconds > 0
  );
  await assert.rejects(
    pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: baseOp, devices: [{ id: DEV_ID }], maxSeq: 0, hourlyCount: pushSvc.MAX_OWNER_REMINDERS_PER_HOUR }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID }),
    (e) => e.code === 'REMINDER_RATE_LIMITED'
  );
  const replay = await pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: baseOp, replay: [{ id: TEST_ID, reminder_number: 1, status: 'provider_accepted' }] }), OWNER_ID, OP_ID, { idempotencyKey: 'req-1' }, { AI_CONNECTION_OWNER_ID: OWNER_ID });
  assert.equal(replay.status, 'idempotent_replay');
  const queuedOk = await pushSvc.queueReminderNotification(await mockTxDb({ locked: false, isOwner: true, op: baseOp, devices: [{ id: DEV_ID }], maxSeq: 1, lastCreatedAt: new Date(Date.now() - 200_000).toISOString(), hourlyCount: 1 }), OWNER_ID, OP_ID, {}, { AI_CONNECTION_OWNER_ID: OWNER_ID });
  assert.equal(queuedOk.status, 'queued');
  assert.equal(queuedOk.reminderNumber, 2);
  console.log('PASS [U6] Reminder lockdown, cross-owner, expiry, terminal status, cooldown, max limit, rate limit & idempotency');

  console.log('\nALL APPROVAL UX, BRANDING, PRESENTER, INBOX & REMINDER TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

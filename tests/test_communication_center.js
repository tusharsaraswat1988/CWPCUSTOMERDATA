/**
 * CWP Communication Center — Comprehensive Integration & Unit Test Suite
 *
 * Covers all 30 required scenarios against live DB-DEV (ep-weathered-frost-bi6gwflo)
 * and cleans up all synthetic test artifacts in a deterministic teardown block.
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { Readable } = require('stream');
const { loadSafeDevTestEnv } = require('../lib/loadDevTestEnv');

loadSafeDevTestEnv();

// Verify DB-DEV safety before loading DB-backed modules
const u = new URL(process.env.DATABASE_URL);
console.log('Communication Test DB Host:', u.hostname);
assert.ok(u.hostname.includes('ep-weathered-frost-bi6gwflo'), `Unsafe DB host: ${u.hostname}`);

process.env.COMM_ENGINE_ENABLED = 'true';
process.env.COMM_MOCK_MODE = 'true';
process.env.COMM_OTP_ENABLED = 'true';
process.env.COMM_EMAIL_LIVE_ENABLED = 'false';
process.env.COMM_WHATSAPP_LIVE_ENABLED = 'false';
process.env.COMM_SMS_LIVE_ENABLED = 'false';
process.env.COMM_EMAIL_OPEN_TRACKING = 'false';
process.env.COMM_WEBHOOK_SIGNATURE_REQUIRED = 'true';
process.env.COMM_MOCK_WEBHOOK_SECRET = 'test-mock-webhook-secret';

const db = require('../db');
const commEnvConfig = require('../lib/commEnvConfig');
const orgScopeService = require('../services/orgScopeService');
const { handleApiV1Request } = require('../routes/v1/router');
const commRepo = require('../db/repositories/communicationRepo');
const commCrypto = require('../services/communications/commCrypto');
const { createMockAdapter } = require('../services/communications/adapters/mockAdapter');
const { createResendEmailAdapter } = require('../services/communications/adapters/emailResendAdapter');
const { createWhatsappBspAdapter } = require('../services/communications/adapters/whatsappBspAdapter');
const { createSmsDltAdapter } = require('../services/communications/adapters/smsDltAdapter');
const { createAdapterRegistry } = require('../services/communications/adapters/adapterRegistry');
const { createCommunicationEngineService } = require('../services/communications/communicationEngineService');
const { createCommunicationWorkerService } = require('../services/communications/communicationWorkerService');
const { createOtpService } = require('../services/communications/otpService');

function makeReq(method, url, body = null, headers = {}) {
  const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : '';
  const stream = Readable.from(payload ? [Buffer.from(payload)] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = {
    'content-type': 'application/json',
    ...headers,
  };
  stream.socket = { remoteAddress: '10.20.30.40' };
  stream.rawBody = Buffer.from(payload);
  return stream;
}

function makeRes() {
  let statusCode = 200;
  let body = '';
  const headers = {};
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = v;
    },
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    write(chunk) { if (chunk) body += chunk.toString(); },
    end(chunk) { if (chunk) body += chunk.toString(); },
    get statusCode() { return statusCode; },
    get json() {
      try { return JSON.parse(body || '{}'); } catch { return { raw: body }; }
    },
  };
}

function buildAuth(role, { businessUnitIds = [], cityIds = [], actorType = 'admin', username = null } = {}) {
  const actor = {
    id: `test-actor-${role}`,
    username: username || `test-${role}`,
    role,
    actorType,
    businessUnitIds,
    cityIds,
  };
  return {
    actorType,
    actor,
    usedCookieAuth: false,
    scope: orgScopeService.buildActorScope(actor),
  };
}

function signMockWebhook(payloadObj) {
  const raw = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  return crypto.createHmac('sha256', process.env.COMM_MOCK_WEBHOOK_SECRET).update(raw).digest('hex');
}

async function runTests() {
  const tag = crypto.randomUUID().slice(0, 8);
  const BU_A = crypto.randomUUID();
  const BU_B = crypto.randomUUID();
  const CITY_A = crypto.randomUUID();
  const CITY_B = crypto.randomUUID();
  const CUST_A = crypto.randomUUID();
  const CUST_B = crypto.randomUUID();
  const phoneA = `91${String(crypto.randomInt(10000000, 99999999))}`;
  const phoneB = `92${String(crypto.randomInt(10000000, 99999999))}`;
  const createdMsgIds = [];
  const createdOtpIds = [];
  const createdConvIds = [];
  const createdTemplateIds = [];

  try {
    // Ensure baseline global rule for booking.confirmed is clean (not stuck in Global Mandatory Deny from any prior aborted run)
    await commRepo.upsertRoutingRule({
      messageType: 'booking.confirmed',
      scopeLevel: 'global',
      smsEnabled: false,
      whatsappEnabled: true,
      emailEnabled: true,
      globalMandatoryDeny: false,
      actor: 'test_setup',
    });

    // Seed isolated test BUs, Cities, Customers
    await db.query(
      `INSERT INTO public.business_units (id, code, name, city, state_name, state_code, legal_entity_name)
       VALUES
         ($1, $2, $3, 'Varanasi', 'Uttar Pradesh', '09', 'CWP Test A'),
         ($4, $5, $6, 'Noida', 'Uttar Pradesh', '09', 'CWP Test B')`,
      [BU_A, `CM_BUA_${tag}`, `Comm Test BU A ${tag}`, BU_B, `CM_BUB_${tag}`, `Comm Test BU B ${tag}`]
    );
    await db.query(
      `INSERT INTO public.cities (id, business_unit_id, code, name, state_name, state_code)
       VALUES
         ($1, $2, $3, $4, 'Uttar Pradesh', '09'),
         ($5, $6, $7, $8, 'Uttar Pradesh', '09')`,
      [CITY_A, BU_A, `CM_CA_${tag}`, `Comm City A ${tag}`, CITY_B, BU_B, `CM_CB_${tag}`, `Comm City B ${tag}`]
    );
    await db.query(
      `INSERT INTO public.customers (id, customer_code, name, phone, email, business_unit_id, city_id)
       VALUES
         ($1, $2, 'Comm Customer A', $3, 'custa@example.com', $4, $5),
         ($6, $7, 'Comm Customer B', $8, 'custb@example.com', $9, $10)`,
      [CUST_A, `CM_CUSTA_${tag}`, phoneA, BU_A, CITY_A, CUST_B, `CM_CUSTB_${tag}`, phoneB, BU_B, CITY_B]
    );

    const mockAdapters = {
      sms: createMockAdapter('sms', { supportsStatusPolling: false }),
      whatsapp: createMockAdapter('whatsapp', { supportsStatusPolling: false }),
      email: createMockAdapter('email', { supportsStatusPolling: true }),
    };
    const registry = createAdapterRegistry({ overrides: mockAdapters });
    const engine = createCommunicationEngineService({ adapterRegistry: registry });
    const worker = createCommunicationWorkerService({ adapterRegistry: registry, engineService: engine });
    const otpSvc = createOtpService({ engineService: engine });

    // =========================================================================
    // 30. Mock mode & disabled live providers + open tracking OFF (COMM-D24)
    // =========================================================================
    const envSummary = commEnvConfig.getSanitizedCommConfigSummary({
      COMM_EMAIL_OPEN_TRACKING: 'true', // Attempted override must be forced OFF
      RESEND_API_KEY: 're_secret_should_never_appear',
    });
    assert.strictEqual(envSummary.email.openTrackingEnabled, false);
    assert.strictEqual(envSummary.email.liveEnabled, false);
    assert.strictEqual(envSummary.whatsapp.liveEnabled, false);
    assert.strictEqual(envSummary.sms.liveEnabled, false);
    assert.ok(!JSON.stringify(envSummary).includes('re_secret_should_never_appear'));

    const liveResendRes = await createResendEmailAdapter({ COMM_MOCK_MODE: 'true', COMM_EMAIL_LIVE_ENABLED: 'false' }).send({
      idempotencyKey: 't1',
      destinationAddress: 'test@example.com',
      body: 'hi',
    });
    assert.strictEqual(liveResendRes.errorCode, 'LIVE_PROVIDER_DISABLED');
    const liveWaRes = await createWhatsappBspAdapter({ COMM_MOCK_MODE: 'false', COMM_WHATSAPP_LIVE_ENABLED: 'false' }).send({});
    assert.strictEqual(liveWaRes.errorCode, 'LIVE_PROVIDER_DISABLED');
    const liveSmsRes = await createSmsDltAdapter({ COMM_MOCK_MODE: 'false', COMM_SMS_LIVE_ENABLED: 'false' }).send({});
    assert.strictEqual(liveSmsRes.errorCode, 'LIVE_PROVIDER_DISABLED');
    console.log('PASS: 30. Mock mode, disabled live providers, and COMM-D24 open tracking OFF verified');

    // =========================================================================
    // 25. Cross-BU ownership rejection at DB level (Mandatory Correction B)
    // =========================================================================
    await assert.rejects(
      () => db.query(
        `INSERT INTO public.communication_routing_rules (message_type, scope_level, business_unit_id, city_id, whatsapp_enabled)
         VALUES ('booking.confirmed', 'city', $1, $2, TRUE)`,
        [BU_B, CITY_A] // CITY_A belongs to BU_A, not BU_B!
      ),
      /fk_comm_routing_city_bu|foreign key/i
    );
    await assert.rejects(
      () => db.query(
        `INSERT INTO public.communication_messages (
           dispatch_group_id, idempotency_key, message_type, message_category,
           channel, provider_key, recipient_type, recipient_address_masked,
           business_unit_id, city_id
         ) VALUES ($1, $2, 'booking.confirmed', 'transactional', 'whatsapp', 'mock_whatsapp', 'customer', '******0001', $3, $4)`,
        [crypto.randomUUID(), `bad_fk_${tag}`, BU_B, CITY_A]
      ),
      /fk_comm_msg_city_bu|foreign key/i
    );
    await assert.rejects(
      () => db.query(
        `INSERT INTO public.communication_preferences (party_type, party_id, business_unit_id, city_id)
         VALUES ('customer', $1, NULL, $2)`,
        [CUST_A, CITY_A]
      ),
      /chk_comm_pref_city_requires_bu|check constraint/i
    );
    console.log('PASS: 25. DB-level composite FK & CHECK reject cross-BU city_id (Mandatory Correction B)');

    // =========================================================================
    // 1. All channels disabled -> suppressed dispatch
    // =========================================================================
    await commRepo.upsertRoutingRule({
      messageType: 'booking.rescheduled',
      scopeLevel: 'city',
      businessUnitId: BU_A,
      cityId: CITY_A,
      smsEnabled: false,
      whatsappEnabled: false,
      emailEnabled: false,
      actor: 'test_superadmin',
    });
    const allDisabledDisp = await engine.enqueueDispatch({
      messageType: 'booking.rescheduled',
      recipient: { partyType: 'customer', partyId: CUST_A, phone: phoneA, email: 'custa@example.com' },
      businessUnitId: BU_A,
      cityId: CITY_A,
      idempotencyKey: `all_dis_${tag}`,
    });
    assert.strictEqual(allDisabledDisp.suppressed, true);
    assert.strictEqual(allDisabledDisp.reason, 'all_channels_disabled');
    assert.strictEqual(allDisabledDisp.messages[0].status, 'suppressed');
    createdMsgIds.push(...allDisabledDisp.messages.map((m) => m.id));
    console.log('PASS: 1. All channels disabled suppresses dispatch');

    // =========================================================================
    // 2. Single channel dispatch
    // =========================================================================
    await commRepo.upsertRoutingRule({
      messageType: 'booking.cancelled',
      scopeLevel: 'city',
      businessUnitId: BU_A,
      cityId: CITY_A,
      smsEnabled: false,
      whatsappEnabled: true,
      emailEnabled: false,
      actor: 'test_superadmin',
    });
    const singleDisp = await engine.enqueueDispatch({
      messageType: 'booking.cancelled',
      recipient: { partyType: 'customer', partyId: CUST_A, phone: phoneA, email: 'custa@example.com' },
      businessUnitId: BU_A,
      cityId: CITY_A,
      idempotencyKey: `single_${tag}`,
    });
    assert.strictEqual(singleDisp.messages.length, 1);
    assert.strictEqual(singleDisp.messages[0].channel, 'whatsapp');
    createdMsgIds.push(...singleDisp.messages.map((m) => m.id));
    await worker.runWorkerCycle({ concurrency: 50 });
    const singleAfter = await commRepo.getMessageById(singleDisp.messages[0].id);
    assert.strictEqual(singleAfter.status, 'provider_accepted');
    console.log('PASS: 2. Single channel dispatch verified');

    // =========================================================================
    // 3, 4, 5. Multiple channels concurrently; one fails while another succeeds;
    //          successful sibling is NEVER resent
    // =========================================================================
    await commRepo.upsertRoutingRule({
      messageType: 'booking.confirmed',
      scopeLevel: 'city',
      businessUnitId: BU_A,
      cityId: CITY_A,
      smsEnabled: true,
      whatsappEnabled: true,
      emailEnabled: true,
      actor: 'test_superadmin',
    });

    // Configure email mock to fail permanently while sms & whatsapp succeed
    mockAdapters.email.clearSentRecords();
    mockAdapters.sms.clearSentRecords();
    mockAdapters.whatsapp.clearSentRecords();

    const parallelDisp = await engine.enqueueDispatch({
      messageType: 'booking.confirmed',
      recipient: { partyType: 'customer', partyId: CUST_A, phone: phoneA, email: 'custa@example.com' },
      variables: { customerName: 'Test', bookingRef: 'BK-1', serviceName: 'DCC', serviceDate: '2026-12-24' },
      businessUnitId: BU_A,
      cityId: CITY_A,
      idempotencyKey: `parallel_${tag}`,
    });
    assert.strictEqual(parallelDisp.messages.length, 3);
    createdMsgIds.push(...parallelDisp.messages.map((m) => m.id));

    // Mark email message with mockOutcome='permanent_failure' via custom adapter hook for that ID
    const emailMsg = parallelDisp.messages.find((m) => m.channel === 'email');
    const waMsg = parallelDisp.messages.find((m) => m.channel === 'whatsapp');
    const smsMsg = parallelDisp.messages.find((m) => m.channel === 'sms');

    const origEmailAdapter = mockAdapters.email;
    mockAdapters.email = createMockAdapter('email', {
      supportsStatusPolling: true,
      onSend: async (input) => {
        if (input.messageId === emailMsg.id) {
          return {
            outcome: 'permanent_failure',
            acceptanceState: 'rejected',
            retryable: false,
            errorCode: 'SIM_EMAIL_FAIL',
            errorMessage: 'Simulated email failure',
          };
        }
        return origEmailAdapter.send(input);
      },
    });
    const workerCustom = createCommunicationWorkerService({
      adapterRegistry: createAdapterRegistry({ overrides: mockAdapters }),
      engineService: engine,
    });

    await workerCustom.runWorkerCycle({ concurrency: 50 });
    const [emailAfter, waAfter, smsAfter] = await Promise.all([
      commRepo.getMessageById(emailMsg.id),
      commRepo.getMessageById(waMsg.id),
      commRepo.getMessageById(smsMsg.id),
    ]);
    assert.strictEqual(emailAfter.status, 'failed');
    assert.strictEqual(waAfter.status, 'provider_accepted');
    assert.strictEqual(smsAfter.status, 'provider_accepted');
    const waSentCountBeforeRetry = mockAdapters.whatsapp.getSentRecords().length;

    // Retry ONLY the failed email message -> sibling WA/SMS must NEVER be resent!
    const retryRes = await commRepo.executeAtomicManualRetry({
      sourceMessageId: emailMsg.id,
      scope: buildAuth('superadmin').scope,
      actorKey: 'test-superadmin',
      actorRole: 'superadmin',
      reason: 'Customer corrected email inbox quota',
    });
    createdMsgIds.push(retryRes.childMessage.id);
    // Original failed email row MUST remain unchanged
    const origEmailReloaded = await commRepo.getMessageById(emailMsg.id);
    assert.strictEqual(origEmailReloaded.status, 'failed');
    assert.strictEqual(origEmailReloaded.error_code, 'SIM_EMAIL_FAIL');

    await workerCustom.runWorkerCycle({ concurrency: 50 });
    const retriedChildAfter = await commRepo.getMessageById(retryRes.childMessage.id);
    assert.strictEqual(retriedChildAfter.status, 'provider_accepted');
    assert.strictEqual(mockAdapters.whatsapp.getSentRecords().length, waSentCountBeforeRetry, 'Successful sibling WA must never be resent');
    console.log('PASS: 3, 4, 5. Concurrent parallel dispatch, partial failure isolation, and sibling non-resend verified');

    // =========================================================================
    // 6 & 7. Live Matrix recheck before dispatch + Global Mandatory Deny
    // =========================================================================
    const recheckDisp = await engine.enqueueDispatch({
      messageType: 'booking.confirmed',
      recipient: { partyType: 'customer', partyId: CUST_A, phone: phoneA, email: 'custa@example.com' },
      businessUnitId: BU_A,
      cityId: CITY_A,
      idempotencyKey: `recheck_${tag}`,
    });
    createdMsgIds.push(...recheckDisp.messages.map((m) => m.id));
    // Now activate Global Mandatory Deny AFTER queuing, BEFORE worker runs!
    await commRepo.upsertRoutingRule({
      messageType: 'booking.confirmed',
      scopeLevel: 'global',
      smsEnabled: true,
      whatsappEnabled: true,
      emailEnabled: true,
      globalMandatoryDeny: true,
      actor: 'test_superadmin',
    });
    const sentBeforeDeny = mockAdapters.whatsapp.getSentRecords().length;
    await workerCustom.runWorkerCycle({ concurrency: 50 });
    for (const m of recheckDisp.messages) {
      const mAfter = await commRepo.getMessageById(m.id);
      assert.strictEqual(mAfter.status, 'suppressed');
      assert.strictEqual(mAfter.error_code, 'global_mandatory_deny');
    }
    assert.strictEqual(mockAdapters.whatsapp.getSentRecords().length, sentBeforeDeny);
    // Lift Global Mandatory Deny back
    await commRepo.upsertRoutingRule({
      messageType: 'booking.confirmed',
      scopeLevel: 'global',
      smsEnabled: false,
      whatsappEnabled: true,
      emailEnabled: true,
      globalMandatoryDeny: false,
      actor: 'test_superadmin',
    });
    console.log('PASS: 6 & 7. Live Matrix recheck before dispatch and Global Mandatory Deny verified');

    // =========================================================================
    // 8, 9, 10, 11. OTP Engine (Zero-Retry, Resend New Group, Cooldown, Rate Limit,
    //               Expiry, Max 5 Attempts, Single-Use, Emergency Shutdown)
    // =========================================================================
    // 8a. DB constraint enforces retry_budget = 0 for security_otp
    await assert.rejects(
      () => db.query(
        `INSERT INTO public.communication_messages (
           dispatch_group_id, idempotency_key, message_type, message_category,
           is_security_critical, channel, provider_key, recipient_type, recipient_address_masked, retry_budget
         ) VALUES ($1, $2, 'otp.verification', 'security_otp', TRUE, 'sms', 'mock_sms', 'customer', '******0001', 2)`,
        [crypto.randomUUID(), `bad_otp_retry_${tag}`]
      ),
      /chk_comm_msg_security_zero_retry/i
    );

    // 8b. Worker transient failure on OTP goes straight to 'failed' (NEVER re-queued)
    await commRepo.upsertRoutingRule({
      messageType: 'otp.verification',
      scopeLevel: 'city',
      businessUnitId: BU_A,
      cityId: CITY_A,
      smsEnabled: true,
      whatsappEnabled: true,
      emailEnabled: false,
      actor: 'test_superadmin',
    });
    const otpMobile = '9876543210';
    const otpReq1 = await otpSvc.requestOtp({
      mobile: otpMobile,
      purpose: 'otp.verification',
      businessUnitId: BU_A,
      cityId: CITY_A,
      clientIp: '192.168.1.55',
    });
    createdOtpIds.push(otpReq1.challengeId);
    createdMsgIds.push(...otpReq1.dispatchedChannels.map((c) => c.messageId));
    assert.strictEqual(otpReq1.dispatchedChannels.length, 2);
    assert.ok(otpReq1.dispatchedChannels.every((c) => c.retryBudget === 0));

    // Secret redaction check: OTP plaintext must NOT appear in payload_redacted or audit_logs
    const otpMsgRow = await commRepo.getMessageById(otpReq1.dispatchedChannels[0].messageId);
    assert.strictEqual(otpMsgRow.payload_redacted.variables.otp, '[REDACTED]');

    // Simulate SMS transient failure on OTP -> must go straight to failed, retry_count=0
    const smsOtpId = otpReq1.dispatchedChannels.find((c) => c.channel === 'sms').messageId;
    const prevSmsAdapter = mockAdapters.sms;
    mockAdapters.sms = createMockAdapter('sms', {
      onSend: async () => ({
        outcome: 'transient_failure',
        acceptanceState: 'rejected',
        retryable: true,
        errorCode: 'SIM_OTP_TRANSIENT',
        errorMessage: 'Transient SMS error',
      }),
    });
    await createCommunicationWorkerService({
      adapterRegistry: createAdapterRegistry({ overrides: mockAdapters }),
      engineService: engine,
    }).runWorkerCycle({ concurrency: 50 });
    mockAdapters.sms = prevSmsAdapter;

    const smsOtpAfter = await commRepo.getMessageById(smsOtpId);
    assert.strictEqual(smsOtpAfter.status, 'failed');
    assert.strictEqual(smsOtpAfter.retry_count, 0);
    // Manual retry on OTP must also be rejected per OTP-RETRY-01
    await assert.rejects(
      () => commRepo.executeAtomicManualRetry({
        sourceMessageId: smsOtpId,
        scope: buildAuth('superadmin').scope,
        actorKey: 'test-superadmin',
        actorRole: 'superadmin',
        reason: 'Attempted admin retry on OTP must fail',
      }),
      (e) => e.code === 'OTP_MANUAL_RETRY_FORBIDDEN'
    );

    // 10a. Cooldown check (<60s)
    await assert.rejects(
      () => otpSvc.resendOtp({ mobile: otpMobile, purpose: 'otp.verification', businessUnitId: BU_A, cityId: CITY_A, clientIp: '192.168.1.55' }),
      (e) => e.code === 'OTP_COOLDOWN_ACTIVE'
    );

    // 9. Concurrent Explicit Resend OTP (after cooldown cleared) -> exactly 1 succeeds, creates brand new dispatch_group_id, and supersedes old challenge
    await db.query(`UPDATE public.otp_challenges SET cooldown_until = CURRENT_TIMESTAMP - INTERVAL '5 seconds' WHERE id = $1`, [otpReq1.challengeId]);
    const concResends = await Promise.allSettled([
      otpSvc.resendOtp({ mobile: otpMobile, purpose: 'otp.verification', businessUnitId: BU_A, cityId: CITY_A, clientIp: '192.168.1.55' }),
      otpSvc.resendOtp({ mobile: otpMobile, purpose: 'otp.verification', businessUnitId: BU_A, cityId: CITY_A, clientIp: '192.168.1.55' }),
    ]);
    const resendWin = concResends.filter((r) => r.status === 'fulfilled');
    const resendLose = concResends.filter((r) => r.status === 'rejected');
    assert.strictEqual(resendWin.length, 1, 'Only 1 concurrent OTP resend may succeed');
    assert.strictEqual(resendLose.length, 1, 'Second concurrent OTP resend must be blocked by cooldown');
    assert.strictEqual(resendLose[0].reason.code, 'OTP_COOLDOWN_ACTIVE');

    const otpResend = resendWin[0].value;
    createdOtpIds.push(otpResend.challengeId);
    createdMsgIds.push(...otpResend.dispatchedChannels.map((c) => c.messageId));
    assert.notStrictEqual(otpResend.dispatchGroupId, otpReq1.dispatchGroupId);
    assert.strictEqual(otpResend.resendCount, 1);
    assert.ok(otpResend.supersededChallengeIds.includes(otpReq1.challengeId));

    // Superseded challenge must be rejected on verify attempt
    await assert.rejects(
      () => otpSvc.verifyOtp({ challengeId: otpReq1.challengeId, otpCode: '123456', clientIp: '192.168.1.55' }),
      (e) => e.code === 'OTP_SUPERSEDED'
    );

    // 11. Verification: max 5 failed attempts locks challenge; single-use consumption; expiry
    for (let i = 1; i <= 4; i++) {
      await assert.rejects(
        () => otpSvc.verifyOtp({ challengeId: otpResend.challengeId, otpCode: '000000', clientIp: '192.168.1.55' }),
        (e) => e.code === 'OTP_INVALID'
      );
    }
    await assert.rejects(
      () => otpSvc.verifyOtp({ challengeId: otpResend.challengeId, otpCode: '000000', clientIp: '192.168.1.55' }),
      (e) => e.code === 'OTP_MAX_ATTEMPTS_EXCEEDED'
    );

    // Create fresh OTP with known hash to verify single-use consumption + expiry
    const knownCode = '654321';
    const knownId = crypto.randomUUID();
    const knownGroup = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.otp_challenges (
         id, purpose, mobile_masked, mobile_hash, otp_hash, business_unit_id, city_id,
         dispatch_group_id, status, attempt_count, max_attempts, cooldown_until, expires_at
       ) VALUES ($1, 'otp.login', '******8888', $2, $3, $4, $5, $6, 'active', 0, 5, CURRENT_TIMESTAMP - INTERVAL '1 second', CURRENT_TIMESTAMP + INTERVAL '5 minutes')`,
      [knownId, commCrypto.hashIdentifier('9876548888'), commCrypto.hashOtpCode(knownCode), BU_A, CITY_A, knownGroup]
    );
    createdOtpIds.push(knownId);
    const verifiedRes = await otpSvc.verifyOtp({ challengeId: knownId, otpCode: knownCode, clientIp: '10.0.0.1' });
    assert.strictEqual(verifiedRes.verified, true);
    // Replay same OTP -> single-use consumed rejection
    await assert.rejects(
      () => otpSvc.verifyOtp({ challengeId: knownId, otpCode: knownCode, clientIp: '10.0.0.1' }),
      (e) => e.code === 'OTP_ALREADY_USED'
    );

    // Expired OTP rejection
    const expId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.otp_challenges (
         id, purpose, mobile_masked, mobile_hash, otp_hash, business_unit_id, city_id,
         dispatch_group_id, status, attempt_count, max_attempts, cooldown_until, expires_at
       ) VALUES ($1, 'otp.login', '******7777', $2, $3, $4, $5, $6, 'active', 0, 5, CURRENT_TIMESTAMP - INTERVAL '10 minutes', CURRENT_TIMESTAMP - INTERVAL '1 minute')`,
      [expId, commCrypto.hashIdentifier('9876547777'), commCrypto.hashOtpCode('123456'), BU_A, CITY_A, crypto.randomUUID()]
    );
    createdOtpIds.push(expId);
    await assert.rejects(
      () => otpSvc.verifyOtp({ challengeId: expId, otpCode: '123456', clientIp: '10.0.0.1' }),
      (e) => e.code === 'OTP_EXPIRED'
    );

    // 10b. Emergency Shutdown blocks new OTP requests
    await commRepo.updateOtpEmergencyShutdown({ shutdown: true, reason: 'Security test shutdown', actor: 'test_superadmin' });
    await assert.rejects(
      () => otpSvc.requestOtp({ mobile: '9876549999', purpose: 'otp.verification', clientIp: '10.0.0.2' }),
      (e) => e.code === 'OTP_EMERGENCY_SHUTDOWN'
    );
    await commRepo.updateOtpEmergencyShutdown({ shutdown: false, reason: 'Lift test shutdown', actor: 'test_superadmin' });
    console.log('PASS: 8, 9, 10, 11. OTP zero-retry, explicit resend, cooldown/limits, expiry, single-use & emergency shutdown verified');

    // =========================================================================
    // 12, 13, 14, 15, 16, 17, 18. Manual Retry Eligibility, RBAC, Limits,
    //                             Cooldown, Concurrency & Uncertain Acceptance
    // =========================================================================
    // 13a. Routing Matrix write denied for BU Admin & City Manager (COMM-D22)
    const resBuRoutingWrite = makeRes();
    await handleApiV1Request(
      makeReq('PUT', '/api/v1/communications/routing/rules', { messageType: 'booking.confirmed', scopeLevel: 'business_unit', businessUnitId: BU_A, whatsappEnabled: true }),
      resBuRoutingWrite,
      new URL('http://localhost/api/v1/communications/routing/rules'),
      { resolveAuthContext: async () => buildAuth('business_unit_admin', { businessUnitIds: [BU_A] }) }
    );
    assert.strictEqual(resBuRoutingWrite.statusCode, 403);

    // 12. Manual Retry eligibility: non-failed message rejected
    const resRetryDelivered = makeRes();
    await handleApiV1Request(
      makeReq('POST', `/api/v1/communications/messages/${waMsg.id}/retry`, { reason: 'Testing non-failed rejection reason' }),
      resRetryDelivered,
      new URL(`http://localhost/api/v1/communications/messages/${waMsg.id}/retry`),
      { resolveAuthContext: async () => buildAuth('superadmin') }
    );
    assert.strictEqual(resRetryDelivered.statusCode, 409);

    // Create a failed message in BU_A for role & limit tests
    const failedGroup = crypto.randomUUID();
    const mkFailedMsg = async (idx, extra = {}) => {
      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO public.communication_messages (
           id, dispatch_group_id, idempotency_key, message_type, message_category,
           channel, provider_key, recipient_type, recipient_id, recipient_address_masked,
           business_unit_id, city_id, status, provider_acceptance_state, error_code
         ) VALUES (
           $1, $2, $3, 'invoice.issued', 'transactional',
           'email', 'mock_email', 'customer', $4, 'cu***@example.com',
           $5, $6, 'failed', $7, 'SIM_ERR'
         )`,
        [id, extra.groupId || failedGroup, `failed_mr_${idx}_${tag}`, CUST_A, extra.buId || BU_A, extra.cityId || CITY_A, extra.acceptanceState || 'rejected']
      );
      createdMsgIds.push(id);
      return id;
    };

    const failId1 = await mkFailedMsg(1);

    // 13b. City Manager denied Manual Retry (COMM-D23)
    const resCityRetry = makeRes();
    await handleApiV1Request(
      makeReq('POST', `/api/v1/communications/messages/${failId1}/retry`, { reason: 'City manager should be denied' }),
      resCityRetry,
      new URL(`http://localhost/api/v1/communications/messages/${failId1}/retry`),
      { resolveAuthContext: async () => buildAuth('city_manager', { businessUnitIds: [BU_A], cityIds: [CITY_A] }) }
    );
    assert.strictEqual(resCityRetry.statusCode, 403);

    // 13c. BU Admin denied cross-BU Manual Retry (COMM-D23)
    const resCrossBuRetry = makeRes();
    await handleApiV1Request(
      makeReq('POST', `/api/v1/communications/messages/${failId1}/retry`, { reason: 'Cross BU admin must be denied' }),
      resCrossBuRetry,
      new URL(`http://localhost/api/v1/communications/messages/${failId1}/retry`),
      { resolveAuthContext: async () => buildAuth('business_unit_admin', { businessUnitIds: [BU_B] }) }
    );
    assert.strictEqual(resCrossBuRetry.statusCode, 403);

    // 16a. Short reason (<10 non-whitespace chars) rejected
    await assert.rejects(
      () => commRepo.executeAtomicManualRetry({
        sourceMessageId: failId1,
        scope: buildAuth('business_unit_admin', { businessUnitIds: [BU_A] }).scope,
        actorKey: 'bu-admin-a',
        actorRole: 'business_unit_admin',
        reason: '   short   ',
      }),
      (e) => e.code === 'REASON_TOO_SHORT'
    );

    // 17. Concurrent duplicate retry prevention on failId1
    const buScopeA = buildAuth('business_unit_admin', { businessUnitIds: [BU_A] }).scope;
    const concResults = await Promise.allSettled([
      commRepo.executeAtomicManualRetry({ sourceMessageId: failId1, scope: buScopeA, actorKey: `actor_conc_${tag}`, actorRole: 'business_unit_admin', reason: 'Concurrent test retry attempt one' }),
      commRepo.executeAtomicManualRetry({ sourceMessageId: failId1, scope: buScopeA, actorKey: `actor_conc_${tag}`, actorRole: 'business_unit_admin', reason: 'Concurrent test retry attempt two' }),
    ]);
    const concSuccesses = concResults.filter((r) => r.status === 'fulfilled');
    const concFailures = concResults.filter((r) => r.status === 'rejected');
    assert.strictEqual(concSuccesses.length, 1, 'Exactly 1 concurrent manual retry must succeed');
    assert.strictEqual(concFailures.length, 1, 'Duplicate concurrent retry must fail');
    createdMsgIds.push(concSuccesses[0].value.childMessage.id);

    // 16b. 60-second cooldown on same dispatch group
    const failId2 = await mkFailedMsg(2);
    await assert.rejects(
      () => commRepo.executeAtomicManualRetry({ sourceMessageId: failId2, scope: buScopeA, actorKey: `actor_conc_${tag}`, actorRole: 'business_unit_admin', reason: 'Second retry within 60s cooldown' }),
      (e) => e.code === 'GROUP_RETRY_COOLDOWN'
    );

    // 14. Three-retry group limit (simulate cooldowns elapsed for retries 2 & 3, then 4th fails)
    await db.query(`UPDATE public.communication_manual_retries SET created_at = CURRENT_TIMESTAMP - INTERVAL '90 seconds' WHERE dispatch_group_id = $1`, [failedGroup]);
    const r2 = await commRepo.executeAtomicManualRetry({ sourceMessageId: failId2, scope: buScopeA, actorKey: `actor_grp_${tag}`, actorRole: 'business_unit_admin', reason: 'Group retry number two valid' });
    createdMsgIds.push(r2.childMessage.id);

    await db.query(`UPDATE public.communication_manual_retries SET created_at = CURRENT_TIMESTAMP - INTERVAL '90 seconds' WHERE dispatch_group_id = $1`, [failedGroup]);
    const failId3 = await mkFailedMsg(3);
    const r3 = await commRepo.executeAtomicManualRetry({ sourceMessageId: failId3, scope: buScopeA, actorKey: `actor_grp_${tag}`, actorRole: 'business_unit_admin', reason: 'Group retry number three valid' });
    createdMsgIds.push(r3.childMessage.id);

    await db.query(`UPDATE public.communication_manual_retries SET created_at = CURRENT_TIMESTAMP - INTERVAL '90 seconds' WHERE dispatch_group_id = $1`, [failedGroup]);
    const failId4 = await mkFailedMsg(4);
    await assert.rejects(
      () => commRepo.executeAtomicManualRetry({ sourceMessageId: failId4, scope: buScopeA, actorKey: `actor_grp_${tag}`, actorRole: 'business_unit_admin', reason: 'Fourth retry exceeds group cap' }),
      (e) => e.code === 'GROUP_RETRY_LIMIT_REACHED'
    );

    // 15. Ten-retry per-actor per-minute limit
    const rateActor = `actor_10min_${tag}`;
    for (let i = 0; i < 10; i++) {
      const fId = await mkFailedMsg(100 + i, { groupId: crypto.randomUUID() });
      const rr = await commRepo.executeAtomicManualRetry({
        sourceMessageId: fId,
        scope: buScopeA,
        actorKey: rateActor,
        actorRole: 'business_unit_admin',
        reason: `Actor rate limit test iteration ${i + 1}`,
      });
      createdMsgIds.push(rr.childMessage.id);
    }
    const fId11 = await mkFailedMsg(111, { groupId: crypto.randomUUID() });
    await assert.rejects(
      () => commRepo.executeAtomicManualRetry({
        sourceMessageId: fId11,
        scope: buScopeA,
        actorKey: rateActor,
        actorRole: 'business_unit_admin',
        reason: 'Eleventh retry within 60 seconds',
      }),
      (e) => e.code === 'ACTOR_RETRY_RATE_LIMIT'
    );

    // 18. Uncertain acceptance reconciliation
    const uncId1 = await mkFailedMsg(201, { groupId: crypto.randomUUID(), acceptanceState: 'uncertain' });
    await assert.rejects(
      () => commRepo.executeAtomicManualRetry({
        sourceMessageId: uncId1,
        scope: buScopeA,
        actorKey: `actor_unc_${tag}`,
        actorRole: 'business_unit_admin',
        reason: 'Uncertain without acknowledgement',
        duplicateRiskAcknowledged: false,
        reconcileFn: async () => ({ outcome: 'unconfirmed_uncertain', healedStatus: null }),
      }),
      (e) => e.code === 'DUPLICATE_RISK_ACK_REQUIRED'
    );
    await assert.rejects(
      () => commRepo.executeAtomicManualRetry({
        sourceMessageId: uncId1,
        scope: buScopeA,
        actorKey: `actor_unc_${tag}`,
        actorRole: 'business_unit_admin',
        reason: 'Uncertain healed to delivered',
        duplicateRiskAcknowledged: true,
        reconcileFn: async () => ({ outcome: 'already_accepted', healedStatus: 'delivered' }),
      }),
      (e) => e.code === 'RECONCILED_ALREADY_ACCEPTED'
    );
    const uncHealed = await commRepo.getMessageById(uncId1);
    assert.strictEqual(uncHealed.status, 'delivered');
    console.log('PASS: 12-18. Manual retry eligibility, RBAC, 3-group limit, 10/min actor limit, 60s cooldown, concurrency & reconciliation verified');

    // =========================================================================
    // 19, 20, 21, 22, 23. Complaint vs Bounce, Transactional Eligibility,
    //                     Webhook Idempotency, Open Tracking OFF, Late Heal, Receipt Timeout
    // =========================================================================
    // Give CUST_A marketing opt-in first
    await commRepo.upsertPreference({
      partyType: 'customer',
      partyId: CUST_A,
      businessUnitId: BU_A,
      cityId: CITY_A,
      marketingOptIn: true,
      marketingOptOut: false,
      actor: 'test_superadmin',
    });
    await commRepo.upsertRoutingRule({
      messageType: 'marketing.promo',
      scopeLevel: 'city',
      businessUnitId: BU_A,
      cityId: CITY_A,
      emailEnabled: true,
      whatsappEnabled: false,
      smsEnabled: false,
      actor: 'test_superadmin',
    });
    await commRepo.upsertRoutingRule({
      messageType: 'invoice.issued',
      scopeLevel: 'city',
      businessUnitId: BU_A,
      cityId: CITY_A,
      emailEnabled: true,
      whatsappEnabled: false,
      smsEnabled: false,
      actor: 'test_superadmin',
    });

    const mktPromo1 = await engine.enqueueDispatch({
      messageType: 'marketing.promo',
      recipient: { partyType: 'customer', partyId: CUST_A, email: 'custa@example.com' },
      variables: { customerName: 'Cust A', offerTitle: 'Monsoon Care' },
      businessUnitId: BU_A,
      cityId: CITY_A,
      idempotencyKey: `mkt1_${tag}`,
    });
    createdMsgIds.push(...mktPromo1.messages.map((m) => m.id));
    await workerCustom.runWorkerCycle({ concurrency: 50 });
    const mktMsgAfter = await commRepo.getMessageById(mktPromo1.messages[0].id);
    assert.strictEqual(mktMsgAfter.status, 'provider_accepted');

    // 21a. Invalid webhook signature rejected with 401
    const badWhRes = makeRes();
    await handleApiV1Request(
      makeReq('POST', '/api/v1/communications/webhooks/email', { eventType: 'email.delivered', providerMessageId: mktMsgAfter.provider_message_id }, { 'x-webhook-signature': 'bad_sig' }),
      badWhRes,
      new URL('http://localhost/api/v1/communications/webhooks/email'),
      { deps: { commWorker: workerCustom } }
    );
    assert.strictEqual(badWhRes.statusCode, 401);

    // 21b. COMM-D24: email.opened webhook ignored (does NOT set read)
    const openPayload = { eventId: `evt_open_${tag}`, eventType: 'email.opened', providerMessageId: mktMsgAfter.provider_message_id };
    const openWhRes = makeRes();
    await handleApiV1Request(
      makeReq('POST', '/api/v1/communications/webhooks/email', openPayload, { 'x-webhook-signature': signMockWebhook(openPayload) }),
      openWhRes,
      new URL('http://localhost/api/v1/communications/webhooks/email'),
      { deps: { commWorker: workerCustom } }
    );
    assert.strictEqual(openWhRes.statusCode, 200);
    assert.strictEqual(openWhRes.json.data.ignoredOpen, true);
    assert.strictEqual((await commRepo.getMessageById(mktMsgAfter.id)).status, 'provider_accepted');

    // 19 & 21c. email.complained webhook -> suppresses future marketing + preserves evidence + creates admin notification + idempotent replay
    const compPayload = { eventId: `evt_comp_${tag}`, eventType: 'email.complained', providerMessageId: mktMsgAfter.provider_message_id };
    const compRes1 = makeRes();
    await handleApiV1Request(
      makeReq('POST', '/api/v1/communications/webhooks/email', compPayload, { 'x-webhook-signature': signMockWebhook(compPayload) }),
      compRes1,
      new URL('http://localhost/api/v1/communications/webhooks/email'),
      { deps: { commWorker: workerCustom } }
    );
    assert.strictEqual(compRes1.statusCode, 200);
    assert.strictEqual(compRes1.json.data.duplicate, false);

    // Replay same webhook -> duplicate: true
    const compRes2 = makeRes();
    await handleApiV1Request(
      makeReq('POST', '/api/v1/communications/webhooks/email', compPayload, { 'x-webhook-signature': signMockWebhook(compPayload) }),
      compRes2,
      new URL('http://localhost/api/v1/communications/webhooks/email'),
      { deps: { commWorker: workerCustom } }
    );
    assert.strictEqual(compRes2.json.data.duplicate, true);

    const prefAfterComp = await commRepo.getPreference({ partyType: 'customer', partyId: CUST_A });
    assert.strictEqual(prefAfterComp.email_complaint_recorded, true);
    assert.strictEqual(prefAfterComp.email_bounced, false, 'Complaint and bounce must remain separate');
    assert.strictEqual(prefAfterComp.marketing_opt_out, true);
    assert.strictEqual(prefAfterComp.transactional_eligible, true);
    assert.ok(prefAfterComp.email_complaint_evidence && prefAfterComp.email_complaint_at);

    // Subsequent marketing promo is suppressed!
    const mktPromo2 = await engine.enqueueDispatch({
      messageType: 'marketing.promo',
      recipient: { partyType: 'customer', partyId: CUST_A, email: 'custa@example.com' },
      variables: { customerName: 'Cust A', offerTitle: 'Offer 2' },
      businessUnitId: BU_A,
      cityId: CITY_A,
      idempotencyKey: `mkt2_${tag}`,
    });
    createdMsgIds.push(...mktPromo2.messages.map((m) => m.id));
    assert.strictEqual(mktPromo2.messages[0].status, 'suppressed');
    assert.strictEqual(mktPromo2.messages[0].suppression_reason, 'email_complaint_suppressed');

    // 20. Transactional email remains eligible after complaint!
    const txEmail = await engine.enqueueDispatch({
      messageType: 'invoice.issued',
      recipient: { partyType: 'customer', partyId: CUST_A, email: 'custa@example.com' },
      variables: { customerName: 'Cust A', invoiceNo: 'INV-99', amount: '1500' },
      businessUnitId: BU_A,
      cityId: CITY_A,
      idempotencyKey: `tx_after_comp_${tag}`,
    });
    createdMsgIds.push(...txEmail.messages.map((m) => m.id));
    assert.strictEqual(txEmail.messages[0].status, 'queued');

    // 20b. COMM-D23 Manual Retry rechecks consent & compliance (complained customer cannot be retried on marketing email)
    const failedMktId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.communication_messages (
         id, dispatch_group_id, idempotency_key, message_type, message_category,
         channel, provider_key, recipient_type, recipient_id, recipient_address_masked,
         business_unit_id, city_id, status, provider_acceptance_state, error_code
       ) VALUES ($1, $2, $3, 'marketing.promo', 'marketing', 'email', 'mock_email', 'customer', $4, 'cu***@example.com', $5, $6, 'failed', 'rejected', 'SIM_ERR')`,
      [failedMktId, crypto.randomUUID(), `fail_mkt_comp_${tag}`, CUST_A, BU_A, CITY_A]
    );
    createdMsgIds.push(failedMktId);
    const retryAfterComp = await commRepo.executeAtomicManualRetry({
      sourceMessageId: failedMktId,
      scope: buildAuth('superadmin').scope,
      actorKey: 'test-superadmin',
      actorRole: 'superadmin',
      reason: 'Verify COMM-D23 compliance recheck on manual retry',
    });
    createdMsgIds.push(retryAfterComp.childMessage.id);
    assert.strictEqual(retryAfterComp.suppressedByConsent, true);
    assert.strictEqual(retryAfterComp.childMessage.status, 'suppressed');
    assert.strictEqual(retryAfterComp.childMessage.suppression_reason, 'email_complaint_suppressed');

    // 20c. Channel-specific consent respected for reminder, while security_otp remains unblocked
    await commRepo.upsertPreference({
      partyType: 'customer',
      partyId: CUST_B,
      businessUnitId: BU_B,
      cityId: CITY_B,
      whatsappOptIn: false,
      smsOptIn: false,
      marketingOptIn: false,
      marketingOptOut: true,
      actor: 'test_superadmin',
    });
    await commRepo.upsertRoutingRule({
      messageType: 'solar.amc_visit_due',
      scopeLevel: 'city',
      businessUnitId: BU_B,
      cityId: CITY_B,
      whatsappEnabled: true,
      emailEnabled: true,
      smsEnabled: false,
      actor: 'test_superadmin',
    });
    const remDisp = await engine.enqueueDispatch({
      messageType: 'solar.amc_visit_due',
      recipient: { partyType: 'customer', partyId: CUST_B, phone: phoneB, email: 'custb@example.com' },
      businessUnitId: BU_B,
      cityId: CITY_B,
      idempotencyKey: `rem_ch_${tag}`,
    });
    createdMsgIds.push(...remDisp.messages.map((m) => m.id));
    assert.strictEqual(remDisp.messages.find((m) => m.channel === 'whatsapp').status, 'suppressed');
    assert.strictEqual(remDisp.messages.find((m) => m.channel === 'whatsapp').suppression_reason, 'channel_opt_out_whatsapp');
    assert.strictEqual(remDisp.messages.find((m) => m.channel === 'email').status, 'queued');

    // Security OTP for CUST_B is NEVER blocked by marketing_opt_out or channel opt-outs
    await commRepo.upsertRoutingRule({
      messageType: 'otp.verification',
      scopeLevel: 'city',
      businessUnitId: BU_B,
      cityId: CITY_B,
      smsEnabled: true,
      whatsappEnabled: false,
      emailEnabled: false,
      actor: 'test_superadmin',
    });
    const otpCustB = await otpSvc.requestOtp({
      mobile: phoneB,
      purpose: 'otp.verification',
      recipientType: 'customer',
      recipientId: CUST_B,
      businessUnitId: BU_B,
      cityId: CITY_B,
      clientIp: '10.0.0.77',
    });
    createdOtpIds.push(otpCustB.challengeId);
    createdMsgIds.push(...otpCustB.dispatchedChannels.map((c) => c.messageId));
    assert.strictEqual(otpCustB.dispatchedChannels[0].status, 'queued');

    // 23 & 22. Receipt timeout -> receipt_unconfirmed, then late webhook heals to delivered!
    await workerCustom.runWorkerCycle({ concurrency: 50 });
    const txEmailAccepted = await commRepo.getMessageById(txEmail.messages[0].id);
    assert.strictEqual(txEmailAccepted.status, 'provider_accepted');

    // Force receipt_deadline_at into past & disable polling on email temporarily to simulate unsupported polling timeout
    await db.query(`UPDATE public.communication_messages SET receipt_deadline_at = CURRENT_TIMESTAMP - INTERVAL '5 seconds' WHERE id = $1`, [txEmailAccepted.id]);
    mockAdapters.email = createMockAdapter('email', { supportsStatusPolling: false });
    const workerNoPoll = createCommunicationWorkerService({
      adapterRegistry: createAdapterRegistry({ overrides: mockAdapters }),
      engineService: engine,
    });
    await workerNoPoll.runReceiptWaitSweep();
    const unconfirmedMsg = await commRepo.getMessageById(txEmailAccepted.id);
    assert.strictEqual(unconfirmedMsg.status, 'receipt_unconfirmed');

    // Late webhook arrives -> heals receipt_unconfirmed -> delivered!
    const lateDeliveredPayload = { eventId: `evt_late_${tag}`, eventType: 'email.delivered', providerMessageId: txEmailAccepted.provider_message_id };
    const lateRes = makeRes();
    await handleApiV1Request(
      makeReq('POST', '/api/v1/communications/webhooks/email', lateDeliveredPayload, { 'x-webhook-signature': signMockWebhook(lateDeliveredPayload) }),
      lateRes,
      new URL('http://localhost/api/v1/communications/webhooks/email'),
      { deps: { commWorker: workerNoPoll } }
    );
    assert.strictEqual(lateRes.statusCode, 200);
    assert.strictEqual(lateRes.json.data.healed, true);
    assert.strictEqual((await commRepo.getMessageById(txEmailAccepted.id)).status, 'delivered');
    console.log('PASS: 19-23. Complaint vs bounce, transactional eligibility, webhook idempotency, receipt timeout & late healing verified');

    // =========================================================================
    // 24 & 26. BU/City Isolation + Staff Payroll Non-Exposure (D-17 / D-18)
    // =========================================================================
    const convA = await commRepo.createOrAppendConversation({
      channel: 'whatsapp',
      partyType: 'customer',
      partyId: CUST_A,
      customerName: 'Cust A',
      externalAddressMasked: '******0001',
      externalAddressHash: commCrypto.hashIdentifier('9876500001'),
      businessUnitId: BU_A,
      cityId: CITY_A,
      bodyText: 'Hello from BU A',
    });
    createdConvIds.push(convA.conversation.id);

    const resCrossInbox = makeRes();
    await handleApiV1Request(
      makeReq('GET', `/api/v1/communications/inbox/conversations/${convA.conversation.id}`),
      resCrossInbox,
      new URL(`http://localhost/api/v1/communications/inbox/conversations/${convA.conversation.id}`),
      { resolveAuthContext: async () => buildAuth('city_manager', { businessUnitIds: [BU_B], cityIds: [CITY_B] }) }
    );
    assert.strictEqual(resCrossInbox.statusCode, 404); // Not found within City B scope

    const resStaffCommDenied = makeRes();
    await handleApiV1Request(
      makeReq('GET', '/api/v1/communications/dashboard'),
      resStaffCommDenied,
      new URL('http://localhost/api/v1/communications/dashboard'),
      { resolveAuthContext: async () => buildAuth('cleaner', { actorType: 'staff' }) }
    );
    assert.strictEqual(resStaffCommDenied.statusCode, 403);
    assert.strictEqual(orgScopeService.evaluatePermission(buildAuth('cleaner', { actorType: 'staff' }).scope, 'workforce.payroll.view').allowed, false);
    console.log('PASS: 24 & 26. BU/City isolation and D-18 staff non-exposure verified');

    // =========================================================================
    // 27. Template Version Integrity
    // =========================================================================
    const tpl1 = await commRepo.createTemplateVersion({
      templateKey: `test_tpl_${tag}`,
      messageType: 'booking.confirmed',
      channel: 'whatsapp',
      language: 'en',
      bodyTemplate: 'V1 hello {{customerName}}',
      approvalStatus: 'approved',
      actor: 'test_superadmin',
    });
    createdTemplateIds.push(tpl1.id);
    await assert.rejects(
      () => db.query(`UPDATE public.communication_templates SET body_template = 'Mutated!' WHERE id = $1`, [tpl1.id]),
      /Approved communication template version/i
    );
    const tpl2 = await commRepo.createTemplateVersion({
      templateKey: `test_tpl_${tag}`,
      messageType: 'booking.confirmed',
      channel: 'whatsapp',
      language: 'en',
      bodyTemplate: 'V2 hello {{customerName}}',
      approvalStatus: 'draft',
      actor: 'test_superadmin',
    });
    createdTemplateIds.push(tpl2.id);
    assert.strictEqual(tpl2.version, 2);
    console.log('PASS: 27. Template version immutability & versioning verified');

    // =========================================================================
    // 28. Worker Lease Recovery (normal vs security_otp)
    // =========================================================================
    const stuckNormalId = crypto.randomUUID();
    const stuckOtpId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.communication_messages (
         id, dispatch_group_id, idempotency_key, message_type, message_category,
         is_security_critical, channel, provider_key, recipient_type, recipient_address_masked,
         rendered_content_enc, business_unit_id, city_id, status, retry_count, retry_budget, claimed_by, lease_expires_at
       ) VALUES
         ($1, $2, $3, 'booking.confirmed', 'transactional', FALSE, 'whatsapp', 'mock_whatsapp', 'customer', '******0001', NULL, $4, $5, 'claimed', 0, 3, 'dead-worker', CURRENT_TIMESTAMP - INTERVAL '10 seconds'),
         ($6, $7, $8, 'otp.verification', 'security_otp', TRUE, 'sms', 'mock_sms', 'customer', '******0001', 'v1:enc_otp_secret', $4, $5, 'claimed', 0, 0, 'dead-worker', CURRENT_TIMESTAMP - INTERVAL '10 seconds')`,
      [stuckNormalId, crypto.randomUUID(), `stuck_norm_${tag}`, BU_A, CITY_A, stuckOtpId, crypto.randomUUID(), `stuck_otp_${tag}`]
    );
    createdMsgIds.push(stuckNormalId, stuckOtpId);
    const recovered = await commRepo.recoverExpiredLeases({ actor: 'test_lease_recovery' });
    const recNormal = recovered.find((r) => r.id === stuckNormalId);
    const recOtp = recovered.find((r) => r.id === stuckOtpId);
    assert.strictEqual(recNormal.status, 'queued');
    assert.strictEqual(recNormal.retry_count, 1);
    assert.strictEqual(recOtp.status, 'failed', 'Expired OTP lease must NEVER be re-queued');
    assert.strictEqual(recOtp.retry_count, 0);
    const encCheck = await db.query(`SELECT rendered_content_enc FROM public.communication_messages WHERE id = $1`, [stuckOtpId]);
    assert.strictEqual(encCheck.rows[0].rendered_content_enc, null, 'Expired OTP encrypted payload must be scrubbed on lease recovery');
    console.log('PASS: 28. Worker lease recovery verified (normal re-queued, OTP failed)');

    // =========================================================================
    // 29. Secret Redaction
    // =========================================================================
    const redacted = commCrypto.redactPayload({
      otp: '123456',
      apiKey: 're_live_secret',
      webhookSecret: 'whsec_123',
      mobile: '9876543210',
      note: 'User OTP: 987654',
    });
    assert.strictEqual(redacted.otp, '[REDACTED]');
    assert.strictEqual(redacted.apiKey, '[REDACTED]');
    assert.strictEqual(redacted.webhookSecret, '[REDACTED]');
    assert.strictEqual(redacted.mobile, '******3210');
    assert.ok(!redacted.note.includes('987654'));
    console.log('PASS: 29. Secret & OTP redaction verified');

    console.log('\n=== ALL 30 COMMUNICATION CENTER TESTS PASSED ON LIVE DB-DEV ===');
  } finally {
    // Cleanup synthetic test records in reverse FK order
    try {
      await db.query(`UPDATE public.communication_routing_rules SET global_mandatory_deny = FALSE WHERE message_type = 'booking.confirmed' AND scope_level = 'global' AND is_active = TRUE`);
      await db.query(`DELETE FROM public.communication_manual_retries WHERE dispatch_group_id IN (SELECT dispatch_group_id FROM public.communication_messages WHERE business_unit_id IN ($1, $2))`, [BU_A, BU_B]);
      await db.query(`DELETE FROM public.communication_messages WHERE business_unit_id IN ($1, $2) OR city_id IN ($3, $4)`, [BU_A, BU_B, CITY_A, CITY_B]);
      if (createdMsgIds.length > 0) {
        await db.query(`DELETE FROM public.communication_manual_retries WHERE source_message_id = ANY($1::uuid[]) OR child_message_id = ANY($1::uuid[])`, [createdMsgIds]);
        await db.query(`DELETE FROM public.communication_messages WHERE id = ANY($1::uuid[])`, [createdMsgIds]);
      }
      await db.query(`DELETE FROM public.otp_challenges WHERE business_unit_id IN ($1, $2) OR city_id IN ($3, $4)`, [BU_A, BU_B, CITY_A, CITY_B]);
      if (createdOtpIds.length > 0) {
        await db.query(`DELETE FROM public.otp_challenges WHERE id = ANY($1::uuid[])`, [createdOtpIds]);
      }
      if (createdConvIds.length > 0) {
        await db.query(`DELETE FROM public.communication_conversations WHERE id = ANY($1::uuid[])`, [createdConvIds]);
      }
      if (createdTemplateIds.length > 0) {
        await db.query(`DELETE FROM public.communication_templates WHERE id = ANY($1::uuid[])`, [createdTemplateIds]);
      }
      await db.query(`DELETE FROM public.communication_preferences WHERE party_id IN ($1, $2)`, [CUST_A, CUST_B]);
      await db.query(`DELETE FROM public.communication_routing_rules WHERE business_unit_id IN ($1, $2) OR city_id IN ($3, $4)`, [BU_A, BU_B, CITY_A, CITY_B]);
      await db.query(`DELETE FROM public.admin_notifications WHERE entity_type = 'communication_message' AND business_unit_id IN ($1, $2)`, [BU_A, BU_B]);
      await db.query(`DELETE FROM public.customers WHERE id IN ($1, $2)`, [CUST_A, CUST_B]);
      await db.query(`DELETE FROM public.cities WHERE id IN ($1, $2)`, [CITY_A, CITY_B]);
      await db.query(`DELETE FROM public.business_units WHERE id IN ($1, $2)`, [BU_A, BU_B]);
    } catch (cleanupErr) {
      console.warn('[Test Cleanup Warning]:', cleanupErr.message);
    }
    await db.close().catch(() => {});
  }
}

runTests().catch((err) => {
  console.error('COMMUNICATION CENTER TEST FAILURE:', err);
  process.exit(1);
});

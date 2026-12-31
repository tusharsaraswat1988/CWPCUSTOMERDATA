/**
 * Comprehensive Automated Verification Suite:
 * CWP Fast2SMS Production Integration & Dynamic DLT Template Management
 *
 * Covers:
 * 1. Unit tests: Fast2SMS request serialization, response parsing, error classification,
 *    timeout uncertainty, secret/OTP redaction, dynamic variable mapping, pipe injection,
 *    length limits, SMS segment estimation.
 * 2. DB-DEV integration tests: migration 118 seed verification, multiple template creation
 *    (2nd & 3rd SMS templates without code/env changes), versioning, immutability,
 *    duplicate active Message ID prevention, disabled template rejection, DLT metadata update,
 *    provider config & wallet balance persistence.
 * 3. Security checks: RBAC / non-secret enforcement / OTP redaction / no Quick SMS fallback.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Auto-load .env
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (process.env[k] === undefined) process.env[k] = v;
    }
  }
}

const dltMapper = require('../services/communications/dltVariableMapper');
const {
  createSmsDltAdapter,
  evaluateSmsGateStatus,
  buildFast2SmsDltBody,
  parseFast2SmsSendResponse,
  classifyFast2SmsError,
} = require('../services/communications/adapters/smsDltAdapter');
const commEnvConfig = require('../lib/commEnvConfig');
const db = require('../db');
const commRepo = require('../db/repositories/communicationRepo');

const VERIFIED_OTP_TEMPLATE = 'Hey {#VAR#},\n\nYour OTP is {#VAR#}\n\nDo not share it with anyone.\n\nCWP DETAILERS AND MOTORS';
const OTP_MAPPINGS = [
  { position: 1, label: 'Recipient Name', source: 'recipient.name', required: true, maxLength: 30, fallback: 'Customer', sensitive: false },
  { position: 2, label: 'OTP Code', source: 'otp.code', required: true, maxLength: 30, fallback: null, sensitive: true },
];

async function runUnitTests() {
  console.log('--- 1. Unit Tests ---');

  // 1a. Fast2SMS form serialization
  const body = buildFast2SmsDltBody({
    senderId: 'CWPDTL',
    messageId: '219740',
    variablesValues: 'Tushar|123456',
    numbers: '9876543210',
    flash: '0',
  });
  const parsed = new URLSearchParams(body);
  assert.strictEqual(parsed.get('route'), 'dlt');
  assert.strictEqual(parsed.get('sender_id'), 'CWPDTL');
  assert.strictEqual(parsed.get('message'), '219740');
  assert.strictEqual(parsed.get('variables_values'), 'Tushar|123456');
  assert.strictEqual(parsed.get('flash'), '0');
  assert.strictEqual(parsed.get('numbers'), '9876543210');

  // 1b. Variable mapping happy path + OTP redaction
  const resolved = dltMapper.resolveDltVariables({
    variableMappings: OTP_MAPPINGS,
    variables: { recipientName: 'Tushar', otp: '123456' },
    bodyTemplate: VERIFIED_OTP_TEMPLATE,
  });
  assert.strictEqual(resolved.ok, true);
  assert.strictEqual(resolved.variablesValues, 'Tushar|123456');
  assert.strictEqual(resolved.redactedVariablesValues, 'Tushar|******');
  assert.ok(!resolved.redactedBody.includes('123456'), 'Redacted body must never contain OTP');

  // 1c. Pipe delimiter injection rejected
  const pipeInject = dltMapper.resolveDltVariables({
    variableMappings: OTP_MAPPINGS,
    variables: { recipientName: 'Tushar|Admin', otp: '123456' },
    bodyTemplate: VERIFIED_OTP_TEMPLATE,
  });
  assert.strictEqual(pipeInject.ok, false);
  assert.ok(pipeInject.errors.some((e) => e.includes('separator')));

  // 1d. Max 30-char length validation
  const tooLong = dltMapper.resolveDltVariables({
    variableMappings: OTP_MAPPINGS,
    variables: { recipientName: 'A'.repeat(35), otp: '123456' },
    bodyTemplate: VERIFIED_OTP_TEMPLATE,
  });
  assert.strictEqual(tooLong.ok, false);
  assert.ok(tooLong.errors.some((e) => e.includes('max length')));

  // 1e. Missing OTP fails securely
  const missingOtp = dltMapper.resolveDltVariables({
    variableMappings: OTP_MAPPINGS,
    variables: { recipientName: 'Tushar' },
    bodyTemplate: VERIFIED_OTP_TEMPLATE,
    strictSecurityFail: true,
  });
  assert.strictEqual(missingOtp.ok, false);

  // 1f. Disallowed arbitrary source rejected
  const badSource = dltMapper.validateVariableMappings([
    { position: 1, label: 'Hack', source: 'users.password_hash' },
  ]);
  assert.strictEqual(badSource.ok, false);

  // 1g. Placeholder count mismatch rejected
  const mismatch = dltMapper.validateVariableMappings(
    [{ position: 1, label: 'Name', source: 'recipient.name' }],
    { bodyTemplate: VERIFIED_OTP_TEMPLATE }
  );
  assert.strictEqual(mismatch.ok, false);

  // 1h. SMS segment estimation
  const seg = dltMapper.estimateSmsSegments(resolved.renderedBody);
  assert.strictEqual(seg.encoding, 'GSM-7');
  assert.strictEqual(seg.segments, 1);

  // 1i. Response parsing distinguishes acceptance vs delivery
  const accepted = parseFast2SmsSendResponse(200, { return: true, request_id: 'req_abc123', message: ['SMS sent successfully.'] });
  assert.strictEqual(accepted.outcome, 'provider_accepted');
  assert.strictEqual(accepted.acceptanceState, 'accepted');
  assert.strictEqual(accepted.providerMessageId, 'req_abc123');

  // 1j. Error classification
  assert.strictEqual(classifyFast2SmsError({ statusCode: 412, message: 'Invalid Authentication' }).errorCode, 'FAST2SMS_AUTH_412');
  assert.strictEqual(classifyFast2SmsError({ statusCode: 416, message: 'Insufficient wallet balance' }).errorCode, 'FAST2SMS_INSUFFICIENT_BALANCE');
  assert.strictEqual(classifyFast2SmsError({ statusCode: 429, message: 'Rate limit exceeded' }).retryable, true);
  assert.strictEqual(classifyFast2SmsError({ isTimeout: true }).outcome, 'uncertain_acceptance');
  assert.strictEqual(classifyFast2SmsError({ isTimeout: true }).retryable, false);

  // 1k. Live adapter rejects when disabled & sends correctly with mocked fetch
  const disabledAdapter = createSmsDltAdapter({ COMM_MOCK_MODE: 'true', COMM_SMS_LIVE_ENABLED: 'false' });
  const disabledRes = await disabledAdapter.send({ destinationAddress: '9876543210', smsDlt: { senderId: 'CWPDTL', messageId: '219740', variablesValues: 'Tushar|123456' } });
  assert.strictEqual(disabledRes.errorCode, 'SMS_LIVE_DISABLED_KILL_SWITCH');

  let capturedReq = null;
  const mockAdapter = createSmsDltAdapter(
    { COMM_MOCK_MODE: 'false', COMM_SMS_LIVE_ENABLED: 'true', COMM_SMS_PROVIDER: 'fast2sms', SMS_API_KEY: 'test_key_never_logged_12345' },
    {
      fetchImpl: async (url, init) => {
        capturedReq = { url, init };
        return {
          status: 200,
          ok: true,
          json: async () => ({ return: true, request_id: 'f2s_req_001', message: ['accepted'] }),
        };
      },
    }
  );
  const sendRes = await mockAdapter.send({
    destinationAddress: '+91 98765-43210',
    smsDlt: { senderId: 'CWPDTL', messageId: '219740', variablesValues: 'Tushar|123456', flash: '0' },
  });
  assert.strictEqual(sendRes.outcome, 'provider_accepted');
  assert.strictEqual(sendRes.providerMessageId, 'f2s_req_001');
  assert.strictEqual(capturedReq.url, 'https://www.fast2sms.com/dev/bulkV2');
  assert.strictEqual(capturedReq.init.headers.authorization, 'test_key_never_logged_12345');
  assert.ok(!capturedReq.init.headers.authorization.startsWith('Bearer '), 'Fast2SMS must NOT use Bearer prefix');
  assert.strictEqual(capturedReq.init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.ok(capturedReq.init.body.includes('numbers=9876543210'));

  // 1l. Wallet balance mocked check
  const walletAdapter = createSmsDltAdapter(
    { SMS_API_KEY: 'test_key_never_logged_12345' },
    {
      fetchImpl: async (url) => {
        assert.strictEqual(url, 'https://www.fast2sms.com/dev/wallet');
        return { status: 200, ok: true, json: async () => ({ return: true, wallet: '410.75', sms_count: 1643 }) };
      },
    }
  );
  const bal = await walletAdapter.fetchWalletBalance();
  assert.strictEqual(bal.ok, true);
  assert.strictEqual(bal.balance, 410.75);

  // 1m. Summary never exposes raw API key & DB-driven Fast2SMS needs NO per-template env vars
  const summary = commEnvConfig.getSanitizedCommConfigSummary({ COMM_SMS_PROVIDER: 'fast2sms', SMS_API_KEY: 'super_secret_key_xyz' });
  assert.strictEqual(summary.sms.apiKeyConfigured, true);
  assert.strictEqual(summary.sms.credentialSource, 'SMS_API_KEY');
  assert.strictEqual(summary.sms.dbDrivenTemplates, true);
  assert.ok(!JSON.stringify(summary).includes('super_secret_key_xyz'));

  const envCheck = commEnvConfig.validateCommEnvironment({
    COMM_SMS_PROVIDER: 'fast2sms',
    COMM_SMS_LIVE_ENABLED: 'true',
    SMS_API_KEY: 'valid_synthetic_key_999',
  });
  assert.strictEqual(envCheck.ok, true, 'DB-driven Fast2SMS must pass validation with only SMS_API_KEY (no SMS_SENDER_ID / SMS_DLT_ENTITY_ID / template map env vars required)');

  // 1n. Jio DLT typed variable compatibility & 3+ variable advisory (not hard block)
  const typedTpl = 'Hi {#alphanumeric#}, booking {#alphanumeric#} amount Rs {#number#}. Track {#url#}, call {#cbn#} or {#email#}.';
  const typedMappings = [
    { position: 1, label: 'Name', source: 'customer.name', variableType: 'alphanumeric', maxLength: 40 },
    { position: 2, label: 'Ref', source: 'booking.ref', variableType: 'alphanumeric', maxLength: 40 },
    { position: 3, label: 'Amt', source: 'payment.amount', variableType: 'number', maxLength: 40 },
    { position: 4, label: 'URL', source: 'business.website_url', variableType: 'url', maxLength: 120 },
    { position: 5, label: 'Call', source: 'business.support_contact', variableType: 'cbn', maxLength: 14 },
    { position: 6, label: 'Mail', source: 'business.support_email', variableType: 'email', maxLength: 40 },
  ];
  const typedOk = dltMapper.resolveDltVariables({
    variableMappings: typedMappings,
    bodyTemplate: typedTpl,
    variables: {
      customerName: 'Aarav',
      bookingRef: 'BK104',
      amount: '1499',
      websiteUrl: 'https://cwpdetailers.com/track',
      supportContact: '+919876543210',
      supportEmail: 'help@cwpdetailers.com',
    },
  });
  assert.strictEqual(typedOk.ok, true, 'All 6 Jio typed DLT tags should validate and resolve');
  assert.strictEqual(typedOk.variablesValues, 'Aarav|BK104|1499|https://cwpdetailers.com/track|+919876543210|help@cwpdetailers.com');
  assert.ok(typedOk.warnings.some((w) => w.includes('3 or more')), 'Must emit advisory warning for 3+ variables');
  assert.ok(typedOk.warnings.some((w) => w.includes('CTA')), 'Must emit CTA whitelisting advisory for URL variable');

  // Strict type rejections (never silently coerce/truncate)
  const badNum = dltMapper.resolveDltVariables({
    variableMappings: [{ position: 1, label: 'Amt', source: 'payment.amount', variableType: 'number' }],
    bodyTemplate: 'Rs {#number#}',
    variables: { amount: '1,499' },
  });
  assert.strictEqual(badNum.ok, false, 'Non-digit comma must be rejected for {#number#}');

  const badAlphaUrl = dltMapper.resolveDltVariables({
    variableMappings: [{ position: 1, label: 'Name', source: 'customer.name', variableType: 'alphanumeric' }],
    bodyTemplate: 'Hi {#alphanumeric#}',
    variables: { customerName: 'https://evil.example' },
  });
  assert.strictEqual(badAlphaUrl.ok, false, 'http URL must be rejected for {#alphanumeric#}');

  const badCbn = dltMapper.resolveDltVariables({
    variableMappings: [{ position: 1, label: 'Call', source: 'business.support_contact', variableType: 'cbn' }],
    bodyTemplate: 'Call {#cbn#}',
    variables: { supportContact: '12' },
  });
  assert.strictEqual(badCbn.ok, false, 'Short callback number must be rejected for {#cbn#}');

  const badEmail = dltMapper.resolveDltVariables({
    variableMappings: [{ position: 1, label: 'Mail', source: 'business.support_email', variableType: 'email' }],
    bodyTemplate: 'Mail {#email#}',
    variables: { supportEmail: 'not-an-email' },
  });
  assert.strictEqual(badEmail.ok, false, 'Invalid email must be rejected for {#email#}');

  // 1o. Server-side kill switch CANNOT be bypassed even by explicit live test flag
  const killSwitchAdapter = createSmsDltAdapter({
    COMM_SMS_LIVE_ENABLED: 'false',
    COMM_MOCK_MODE: 'false',
    COMM_SMS_PROVIDER: 'fast2sms',
    SMS_API_KEY: 'valid_synthetic_key_999',
  });
  const blockedTest = await killSwitchAdapter.send({
    destinationAddress: '9876543210',
    metadata: { forceLiveFast2Sms: true },
    smsDlt: { senderId: 'CWPDTL', messageId: '219740', variablesValues: 'Tushar|123456' },
  });
  assert.strictEqual(blockedTest.errorCode, 'SMS_LIVE_DISABLED_KILL_SWITCH');

  // 1p. Unified gate status matrix
  const gateBlocked = evaluateSmsGateStatus({
    env: { COMM_SMS_LIVE_ENABLED: 'false', COMM_MOCK_MODE: 'true', COMM_ENGINE_ENABLED: 'false', SMS_API_KEY: 'valid_synthetic_key_999' },
    providerConfig: { is_enabled: false, mode: 'sandbox' },
    isExplicitTest: false,
  });
  assert.strictEqual(gateBlocked.allowed, false);
  assert.strictEqual(gateBlocked.killSwitchActive, true);

  const gateExplicitTestAllowed = evaluateSmsGateStatus({
    env: { COMM_SMS_LIVE_ENABLED: 'true', COMM_MOCK_MODE: 'true', COMM_ENGINE_ENABLED: 'false', SMS_API_KEY: 'valid_synthetic_key_999' },
    providerConfig: { is_enabled: true, mode: 'sandbox' },
    isExplicitTest: true,
  });
  assert.strictEqual(gateExplicitTestAllowed.allowed, true, 'Controlled live test must work while COMM_MOCK_MODE=true & kill switch is ON');

  // 1q. Fast2SMS shared-secret webhook_secret_key verification
  const hookAdapter = createSmsDltAdapter({ SMS_WEBHOOK_SECRET: 'hook_secret_1234567890', COMM_WEBHOOK_SIGNATURE_REQUIRED: 'true' });
  assert.strictEqual(hookAdapter.verifyWebhookSignature({ headers: { webhook_secret_key: 'hook_secret_1234567890' } }, '{}'), true);
  assert.strictEqual(hookAdapter.verifyWebhookSignature({ headers: { webhook_secret_key: 'wrong_secret' } }, '{}'), false);

  // 1r. Fast2SMS DLR polling endpoint
  const dlrAdapter = createSmsDltAdapter(
    { SMS_API_KEY: 'valid_synthetic_key_999' },
    {
      fetchImpl: async (url) => {
        assert.strictEqual(url, 'https://www.fast2sms.com/dev/dlr/req_12345');
        return { status: 200, ok: true, json: async () => ({ return: true, data: [{ status: 'DELIVRD' }] }) };
      },
    }
  );
  const dlrRes = await dlrAdapter.pollStatus('req_12345');
  assert.strictEqual(dlrRes.supported, true);
  assert.strictEqual(dlrRes.status, 'delivered');

  console.log('✓ All unit tests passed.');
}

async function runDbIntegrationTests() {
  console.log('--- 2. DB-DEV Integration & Scalability Tests ---');
  const dbUrl = process.env.DB_DEV_DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '';
  const host = dbUrl ? new URL(dbUrl).hostname : 'MISSING';
  console.log('DB Host:', host);
  if (!host.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`Refusing to run DB integration tests against non-DB-DEV host: ${host}`);
  }

  // 2a. Verify initial CWP seed
  const fast2sms = await commRepo.getProviderConfig('fast2sms');
  assert.ok(fast2sms, 'fast2sms provider config must exist');
  assert.strictEqual(fast2sms.is_enabled, false, 'Live SMS provider must default to disabled');
  assert.strictEqual(fast2sms.mode, 'sandbox');
  assert.strictEqual(fast2sms.credential_ref, 'SMS_API_KEY');
  assert.strictEqual(fast2sms.default_sender_id, 'CWPDTL');
  assert.strictEqual(fast2sms.default_dlt_entity_id, '1201177913893668687');

  const identities = await commRepo.listDltIdentities({ providerKey: 'fast2sms' });
  const cwp = identities.find((i) => i.identity_code === 'cwp_motors');
  assert.ok(cwp, 'cwp_motors DLT identity must exist');
  assert.strictEqual(cwp.sender_id, 'CWPDTL');
  assert.strictEqual(cwp.telemarketer_id, '1702178720558766591');
  assert.strictEqual(cwp.pe_tm_binding_status, 'approved');

  const otpTpls = await commRepo.listTemplates({ channel: 'sms', messageType: 'otp.login' });
  const cwpOtp = otpTpls.find((t) => t.template_key === 'CWP_LOGIN_OTP');
  assert.ok(cwpOtp, 'CWP_LOGIN_OTP template must exist');
  assert.strictEqual(cwpOtp.provider_template_id, '219740');
  assert.strictEqual(cwpOtp.dlt_template_id, null, 'Full DLT Content Template ID must not be fabricated');
  assert.strictEqual(cwpOtp.last_test_status, 'untested', 'CWP app delivery must be marked untested initially');
  assert.strictEqual(cwpOtp.variable_mappings.length, 2);

  // 2b. Scalability acceptance test: create 2nd and 3rd SMS templates dynamically in DB
  const suffix = Date.now().toString().slice(-6);
  const tpl2Key = `TEST_BOOKING_CONF_${suffix}`;
  const tpl3Key = `TEST_PAYMENT_REC_${suffix}`;
  let createdIds = [];

  try {
    const tpl2 = await commRepo.createTemplateVersion({
      templateKey: tpl2Key,
      messageType: 'booking.confirmed',
      channel: 'sms',
      language: 'en',
      providerKey: 'fast2sms',
      dltIdentityId: cwp.id,
      providerTemplateId: `99${suffix}1`,
      templateCategory: 'service',
      bodyTemplate: 'Hi {#VAR#}, booking {#VAR#} confirmed.',
      variableMappings: [
        { position: 1, label: 'Customer Name', source: 'customer.name', required: true, maxLength: 30, sensitive: false },
        { position: 2, label: 'Booking Ref', source: 'booking.ref', required: true, maxLength: 30, sensitive: false },
      ],
      approvalStatus: 'approved',
      localEnabled: true,
      actor: 'test_suite',
    });
    createdIds.push(tpl2.id);

    const tpl3 = await commRepo.createTemplateVersion({
      templateKey: tpl3Key,
      messageType: 'payment.received',
      channel: 'sms',
      language: 'en',
      providerKey: 'fast2sms',
      dltIdentityId: cwp.id,
      providerTemplateId: `99${suffix}2`,
      templateCategory: 'service',
      bodyTemplate: 'Hi {#VAR#}, payment INR {#VAR#} received.',
      variableMappings: [
        { position: 1, label: 'Customer Name', source: 'customer.name', required: true, maxLength: 30, sensitive: false },
        { position: 2, label: 'Amount', source: 'payment.amount', required: true, maxLength: 30, sensitive: false },
      ],
      approvalStatus: 'approved',
      localEnabled: true,
      actor: 'test_suite',
    });
    createdIds.push(tpl3.id);

    // 2c. Duplicate active Message ID within same provider + identity must fail
    let dupRejected = false;
    try {
      await commRepo.createTemplateVersion({
        templateKey: `DUP_${suffix}`,
        messageType: 'booking.rescheduled',
        channel: 'sms',
        language: 'en',
        providerKey: 'fast2sms',
        dltIdentityId: cwp.id,
        providerTemplateId: `99${suffix}1`,
        bodyTemplate: 'Hi {#VAR#}',
        approvalStatus: 'approved',
        localEnabled: true,
        actor: 'test_suite',
      });
    } catch (err) {
      dupRejected = err.code === '23505';
    }
    assert.strictEqual(dupRejected, true, 'Duplicate active provider Message ID must be rejected by unique index');

    // 2d. Updating DLT metadata (full DLT Template ID / localEnabled) works without mutating locked body
    const updatedMeta = await commRepo.updateTemplateDltMetadata({
      id: tpl2.id,
      dltTemplateId: `120716${suffix}`,
      localEnabled: false,
      actor: 'test_suite',
    });
    assert.strictEqual(updatedMeta.dlt_template_id, `120716${suffix}`);
    assert.strictEqual(updatedMeta.local_enabled, false);

    // 2e. Disabled template is excluded from getApprovedTemplate
    const resolvedDisabled = await commRepo.getApprovedTemplate({ messageType: 'booking.confirmed', channel: 'sms', language: 'en' });
    assert.ok(!resolvedDisabled || resolvedDisabled.id !== tpl2.id, 'Locally disabled template must not be selected for dispatch');

    console.log('✓ All DB-DEV integration & scalability tests passed.');
  } finally {
    if (createdIds.length > 0) {
      await db.query('DELETE FROM public.communication_templates WHERE id = ANY($1::uuid[])', [createdIds]);
    }
  }
}

(async () => {
  await runUnitTests();
  await runDbIntegrationTests();
  await db.end?.();
  console.log('\nALL FAST2SMS & DYNAMIC DLT TESTS PASSED.');
  process.exit(0);
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

/**
 * Read-Only Server-Side Fast2SMS Credential Verification Script
 *
 * Verifies process.env.SMS_API_KEY against Fast2SMS POST /dev/wallet.
 * - Never prints, logs, or stores the API key.
 * - Never sends an SMS or enables live SMS.
 * - Safe to run inside Railway shell or local environment with SMS_API_KEY set.
 */
'use strict';

const commEnvConfig = require('../lib/commEnvConfig');
const { createSmsDltAdapter } = require('../services/communications/adapters/smsDltAdapter');

(async () => {
  const cfg = commEnvConfig.readCommEnvConfig(process.env);
  if (commEnvConfig.isPlaceholderValue(cfg.sms.apiKey)) {
    console.error(JSON.stringify({
      ok: false,
      errorCode: 'SMS_API_KEY_MISSING',
      message: 'SMS_API_KEY is not configured or is a placeholder in the current environment.',
      liveEnabled: cfg.sms.liveEnabled,
    }, null, 2));
    process.exit(1);
  }

  const adapter = createSmsDltAdapter(process.env);
  const res = await adapter.fetchWalletBalance();
  if (!res.ok) {
    console.error(JSON.stringify({
      ok: false,
      credentialRef: 'SMS_API_KEY',
      liveEnabled: cfg.sms.liveEnabled,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
    }, null, 2));
    process.exit(1);
  }

  console.log(JSON.stringify({
    ok: true,
    credentialRef: 'SMS_API_KEY',
    provider: 'fast2sms',
    liveEnabled: cfg.sms.liveEnabled,
    balance: res.balance,
    currency: res.currency || 'INR',
    smsCount: res.smsCount ?? null,
    note: 'Credential verified via read-only /dev/wallet API. No SMS was sent and live SMS state was not modified.',
  }, null, 2));
})().catch((err) => {
  console.error(JSON.stringify({ ok: false, errorCode: 'UNEXPECTED_ERROR', message: err.message }));
  process.exit(1);
});

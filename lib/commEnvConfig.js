/**
 * CWP Communication Center — Environment Configuration & Validation Module
 *
 * Enforces:
 * - Safe defaults with live external providers DISABLED unless explicitly enabled
 * - Independent mock/test adapter selection per channel
 * - COMM-D24: Email open tracking permanently forced OFF
 * - COMM-D25: Exact default receipt wait windows (WA=900s, SMS=900s, Email=3600s, OTP=90s)
 * - Zero secret leakage in config summaries or logs
 */
'use strict';

const crypto = require('crypto');

const EPHEMERAL_DEV_KEY = crypto.randomBytes(32);

function parseBool(val, defaultVal = false) {
  if (val === undefined || val === null || String(val).trim() === '') return defaultVal;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return defaultVal;
}

function parseClampedInt(val, defaultVal, min, max) {
  if (val === undefined || val === null || String(val).trim() === '') return defaultVal;
  const n = Number.parseInt(String(val).trim(), 10);
  if (!Number.isFinite(n)) return defaultVal;
  return Math.min(Math.max(n, min), max);
}

function parseJsonObjectSafe(raw, fallback = {}) {
  if (!raw || !String(raw).trim()) return { ok: true, value: fallback };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, value: fallback, error: 'Must be a JSON object' };
    }
    return { ok: true, value: parsed };
  } catch (err) {
    return { ok: false, value: fallback, error: err.message };
  }
}

function isPlaceholderValue(val) {
  if (!val) return true;
  const s = String(val).trim().toLowerCase();
  return (
    !s ||
    s.includes('placeholder') ||
    s.includes('your_') ||
    s.includes('replace_with') ||
    s.includes('xxxx') ||
    s === 'changeme'
  );
}

function readCommEnvConfig(env = process.env) {
  const isProd = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const dltMapParsed = parseJsonObjectSafe(env.SMS_DLT_TEMPLATE_MAP_JSON, {});

  // COMM-D24: Email open tracking is permanently OFF regardless of env override.
  const openTrackingRequested = parseBool(env.COMM_EMAIL_OPEN_TRACKING, false);

  const mockMode = parseBool(env.COMM_MOCK_MODE, true);
  const emailProvider = String(env.COMM_EMAIL_PROVIDER || 'mock').trim().toLowerCase();
  const whatsappProvider = String(env.COMM_WHATSAPP_PROVIDER || 'mock').trim().toLowerCase();
  const smsProvider = String(env.COMM_SMS_PROVIDER || 'mock').trim().toLowerCase();

  return {
    core: {
      engineEnabled: parseBool(env.COMM_ENGINE_ENABLED, false),
      workerEnabled: parseBool(env.COMM_WORKER_ENABLED, false),
      mockMode,
      workerPollIntervalMs: parseClampedInt(env.COMM_WORKER_POLL_INTERVAL_MS, 5000, 500, 60000),
      workerConcurrency: parseClampedInt(env.COMM_WORKER_CONCURRENCY, 5, 1, 50),
      workerLeaseSeconds: parseClampedInt(env.COMM_WORKER_LEASE_SECONDS, 60, 15, 300),
      receiptWaitWindowsSeconds: {
        whatsapp: parseClampedInt(env.COMM_RECEIPT_WAIT_WHATSAPP_SECONDS, 900, 60, 86400),
        sms: parseClampedInt(env.COMM_RECEIPT_WAIT_SMS_SECONDS, 900, 60, 86400),
        email: parseClampedInt(env.COMM_RECEIPT_WAIT_EMAIL_SECONDS, 3600, 60, 86400),
        otp: parseClampedInt(env.COMM_RECEIPT_WAIT_OTP_SECONDS, 90, 30, 600),
      },
      payloadEncryptionKey: env.COMM_PAYLOAD_ENCRYPTION_KEY || null,
    },
    otp: {
      enabled: parseBool(env.COMM_OTP_ENABLED, false),
      expirySeconds: parseClampedInt(env.COMM_OTP_EXPIRY_SECONDS, 300, 60, 1800),
      resendCooldownSeconds: parseClampedInt(env.COMM_OTP_RESEND_COOLDOWN_SECONDS, 60, 10, 600),
      maxVerifyAttempts: parseClampedInt(env.COMM_OTP_MAX_VERIFY_ATTEMPTS, 5, 1, 5),
      mobileRateLimitPerHour: parseClampedInt(env.COMM_OTP_MOBILE_RATE_LIMIT_PER_HOUR, 5, 1, 50),
      ipRateLimitPerHour: parseClampedInt(env.COMM_OTP_IP_RATE_LIMIT_PER_HOUR, 20, 1, 500),
      emergencyShutdown: parseBool(env.COMM_OTP_EMERGENCY_SHUTDOWN, false),
      hashSecret: env.COMM_OTP_HASH_SECRET || null,
    },
    email: {
      provider: emailProvider,
      liveEnabled: parseBool(env.COMM_EMAIL_LIVE_ENABLED, false),
      apiKey: env.RESEND_API_KEY || null,
      fromEmail: env.RESEND_FROM_EMAIL || '',
      fromName: env.RESEND_FROM_NAME || 'CWP Detailers & Motors',
      webhookSecret: env.RESEND_WEBHOOK_SECRET || null,
      openTrackingEnabled: false, // Locked OFF per COMM-D24
      openTrackingRequested,
    },
    whatsapp: {
      provider: whatsappProvider,
      liveEnabled: parseBool(env.COMM_WHATSAPP_LIVE_ENABLED, false),
      providerKey: env.WHATSAPP_BSP_PROVIDER_KEY || '',
      apiBaseUrl: env.WHATSAPP_API_BASE_URL || '',
      accessToken: env.WHATSAPP_ACCESS_TOKEN || null,
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
      webhookVerifyToken: env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || null,
      webhookSigningSecret: env.WHATSAPP_WEBHOOK_SIGNING_SECRET || null,
    },
    sms: {
      provider: smsProvider,
      liveEnabled: parseBool(env.COMM_SMS_LIVE_ENABLED, false),
      providerKey: env.SMS_PROVIDER_KEY || (smsProvider === 'fast2sms' ? 'fast2sms' : ''),
      apiBaseUrl: env.SMS_API_BASE_URL || (smsProvider === 'fast2sms' ? 'https://www.fast2sms.com/dev/bulkV2' : ''),
      apiKey: env.SMS_API_KEY || null,
      credentialSource: !isPlaceholderValue(env.SMS_API_KEY) ? 'SMS_API_KEY' : null,
      // Legacy env fields retained strictly for backward compatibility (optional for DB-driven Fast2SMS)
      senderId: env.SMS_SENDER_ID || '',
      dltEntityId: env.SMS_DLT_ENTITY_ID || '',
      dltTemplateMap: dltMapParsed.value,
      dltTemplateMapValid: dltMapParsed.ok,
      dltTemplateMapError: dltMapParsed.error || null,
    },
    security: {
      webhookSignatureRequired: parseBool(env.COMM_WEBHOOK_SIGNATURE_REQUIRED, true),
      providerRequestTimeoutMs: parseClampedInt(env.COMM_PROVIDER_REQUEST_TIMEOUT_MS, 10000, 1000, 60000),
      statusPollingTimeoutMs: parseClampedInt(env.COMM_STATUS_POLLING_TIMEOUT_MS, 8000, 1000, 30000),
      reconciliationIntervalMs: parseClampedInt(env.COMM_RECONCILIATION_INTERVAL_MS, 30000, 5000, 600000),
      logRedactionStrict: parseBool(env.COMM_LOG_REDACTION_STRICT, true),
      isProduction: isProd,
    },
  };
}

function isSupportedWhatsappProvider(provider) {
  return provider === 'meta_cloud' || provider === 'kv_techmedia';
}

function isAllowedWhatsappBaseUrl(provider, baseUrl) {
  if (!isSupportedWhatsappProvider(provider)) return false;
  const rule = provider === 'meta_cloud'
    ? /^https:\/\/graph\.facebook\.com\/v[0-9]+\.[0-9]+\/?$/
    : /^https:\/\/crmapi\.kvtmedia\.com\/api\/meta\/v[0-9]+\.[0-9]+\/?$/;
  return rule.test(baseUrl || '');
}

function validateCommEnvironment(env = process.env) {
  const cfg = readCommEnvConfig(env);
  const errors = [];
  const warnings = [];

  if (cfg.email.openTrackingRequested) {
    warnings.push('COMM_EMAIL_OPEN_TRACKING=true is ignored: email open tracking is permanently disabled by COMM-D24.');
  }

  if (!cfg.sms.dltTemplateMapValid) {
    errors.push(`SMS_DLT_TEMPLATE_MAP_JSON is invalid JSON: ${cfg.sms.dltTemplateMapError}`);
  }

  if (!cfg.security.webhookSignatureRequired) {
    warnings.push('COMM_WEBHOOK_SIGNATURE_REQUIRED=false disables webhook signature enforcement (allowed only in controlled local testing).');
  }

  if (cfg.email.liveEnabled) {
    if (cfg.email.provider !== 'resend') {
      errors.push(`COMM_EMAIL_LIVE_ENABLED=true requires supported COMM_EMAIL_PROVIDER (e.g. 'resend'), got '${cfg.email.provider}'.`);
    }
    if (isPlaceholderValue(cfg.email.apiKey)) {
      errors.push('COMM_EMAIL_LIVE_ENABLED=true requires a non-placeholder RESEND_API_KEY.');
    }
    if (!cfg.email.fromEmail || !cfg.email.fromEmail.includes('@')) {
      errors.push('COMM_EMAIL_LIVE_ENABLED=true requires a valid RESEND_FROM_EMAIL.');
    }
  }

  if (cfg.whatsapp.liveEnabled) {
    if (!isSupportedWhatsappProvider(cfg.whatsapp.provider) || isPlaceholderValue(cfg.whatsapp.accessToken) ||
        !/^[0-9]{5,30}$/.test(cfg.whatsapp.phoneNumberId) ||
        !isAllowedWhatsappBaseUrl(cfg.whatsapp.provider, cfg.whatsapp.apiBaseUrl) ||
        isPlaceholderValue(cfg.whatsapp.webhookVerifyToken) || isPlaceholderValue(cfg.whatsapp.webhookSigningSecret)) {
      errors.push('Live WhatsApp requires meta_cloud or kv_techmedia, provider-specific versioned HTTPS URL, phone number ID, access token and both webhook secrets.');
    }
    if (cfg.core.mockMode) errors.push('Live WhatsApp requires COMM_MOCK_MODE=false.');
    if (!cfg.security.webhookSignatureRequired) errors.push('Live WhatsApp requires signed webhooks.');
  }

  if (cfg.sms.liveEnabled) {
    if (cfg.sms.provider === 'fast2sms') {
      // DB-driven Fast2SMS only requires the existing SMS_API_KEY secret in env;
      // sender IDs, entity IDs, message IDs, and templates live in the database.
      if (isPlaceholderValue(cfg.sms.apiKey)) {
        errors.push('COMM_SMS_LIVE_ENABLED=true with fast2sms requires a non-placeholder SMS_API_KEY.');
      }
    } else if (!cfg.sms.providerKey || isPlaceholderValue(cfg.sms.apiKey) || !cfg.sms.senderId || !cfg.sms.dltEntityId) {
      errors.push('COMM_SMS_LIVE_ENABLED=true requires SMS_PROVIDER_KEY, SMS_API_KEY, SMS_SENDER_ID, and SMS_DLT_ENTITY_ID.');
    }
  }

  if (cfg.security.isProduction && cfg.core.engineEnabled) {
    if (isPlaceholderValue(cfg.core.payloadEncryptionKey)) {
      errors.push('COMM_PAYLOAD_ENCRYPTION_KEY must be configured in production when COMM_ENGINE_ENABLED=true.');
    }
    if (isPlaceholderValue(cfg.otp.hashSecret)) {
      errors.push('COMM_OTP_HASH_SECRET must be configured in production when COMM_ENGINE_ENABLED=true.');
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    config: cfg,
  };
}

function getEncryptionKey(env = process.env) {
  const raw = env.COMM_PAYLOAD_ENCRYPTION_KEY;
  if (raw && !isPlaceholderValue(raw)) {
    return crypto.createHash('sha256').update(String(raw)).digest();
  }
  const fallbackSeed = env.ADMIN_PASSWORD || '';
  if (fallbackSeed) {
    return crypto.createHash('sha256').update(`cwp-comm-dev-enc:${fallbackSeed}`).digest();
  }
  return EPHEMERAL_DEV_KEY;
}

function getOtpHashSecret(env = process.env) {
  const raw = env.COMM_OTP_HASH_SECRET;
  if (raw && !isPlaceholderValue(raw)) return String(raw);
  return env.ADMIN_PASSWORD || 'cwp-dev-otp-fallback-secret';
}

function getSanitizedCommConfigSummary(env = process.env) {
  const cfg = readCommEnvConfig(env);
  return {
    core: {
      engineEnabled: cfg.core.engineEnabled,
      workerEnabled: cfg.core.workerEnabled,
      mockMode: cfg.core.mockMode,
      workerPollIntervalMs: cfg.core.workerPollIntervalMs,
      workerConcurrency: cfg.core.workerConcurrency,
      workerLeaseSeconds: cfg.core.workerLeaseSeconds,
      receiptWaitWindowsSeconds: cfg.core.receiptWaitWindowsSeconds,
      payloadEncryptionKeyConfigured: !isPlaceholderValue(cfg.core.payloadEncryptionKey),
    },
    otp: {
      enabled: cfg.otp.enabled,
      expirySeconds: cfg.otp.expirySeconds,
      resendCooldownSeconds: cfg.otp.resendCooldownSeconds,
      maxVerifyAttempts: cfg.otp.maxVerifyAttempts,
      mobileRateLimitPerHour: cfg.otp.mobileRateLimitPerHour,
      ipRateLimitPerHour: cfg.otp.ipRateLimitPerHour,
      emergencyShutdown: cfg.otp.emergencyShutdown,
      hashSecretConfigured: !isPlaceholderValue(cfg.otp.hashSecret),
    },
    email: {
      provider: cfg.email.provider,
      liveEnabled: cfg.email.liveEnabled,
      apiKeyConfigured: !isPlaceholderValue(cfg.email.apiKey),
      fromEmailConfigured: Boolean(cfg.email.fromEmail),
      fromName: cfg.email.fromName,
      webhookSecretConfigured: !isPlaceholderValue(cfg.email.webhookSecret),
      openTrackingEnabled: false,
    },
    whatsapp: {
      provider: cfg.whatsapp.provider,
      liveEnabled: cfg.whatsapp.liveEnabled,
      providerKeyConfigured: Boolean(cfg.whatsapp.providerKey),
      apiBaseUrlConfigured: Boolean(cfg.whatsapp.apiBaseUrl),
      accessTokenConfigured: !isPlaceholderValue(cfg.whatsapp.accessToken),
      phoneNumberIdConfigured: Boolean(cfg.whatsapp.phoneNumberId),
      webhookVerifyTokenConfigured: !isPlaceholderValue(cfg.whatsapp.webhookVerifyToken),
      webhookSigningSecretConfigured: !isPlaceholderValue(cfg.whatsapp.webhookSigningSecret),
    },
    sms: {
      provider: cfg.sms.provider,
      liveEnabled: cfg.sms.liveEnabled,
      providerKeyConfigured: Boolean(cfg.sms.providerKey),
      apiBaseUrlConfigured: Boolean(cfg.sms.apiBaseUrl),
      apiKeyConfigured: !isPlaceholderValue(cfg.sms.apiKey),
      credentialSource: cfg.sms.credentialSource,
      senderIdConfigured: Boolean(cfg.sms.senderId),
      dltEntityIdConfigured: Boolean(cfg.sms.dltEntityId),
      dbDrivenTemplates: cfg.sms.provider === 'fast2sms',
    },
    security: {
      webhookSignatureRequired: cfg.security.webhookSignatureRequired,
      providerRequestTimeoutMs: cfg.security.providerRequestTimeoutMs,
      statusPollingTimeoutMs: cfg.security.statusPollingTimeoutMs,
      reconciliationIntervalMs: cfg.security.reconciliationIntervalMs,
      logRedactionStrict: cfg.security.logRedactionStrict,
    },
  };
}

module.exports = {
  readCommEnvConfig,
  isSupportedWhatsappProvider,
  isAllowedWhatsappBaseUrl,
  validateCommEnvironment,
  getEncryptionKey,
  getOtpHashSecret,
  getSanitizedCommConfigSummary,
  isPlaceholderValue,
};

/**
 * CWP Communication Center — Native Fast2SMS Indian DLT Provider Adapter
 *
 * Implements the verified Fast2SMS DLT v2 HTTP API contract:
 *   POST https://www.fast2sms.com/dev/bulkV2
 *   Authorization: <SMS_API_KEY>   (NO "Bearer " prefix!)
 *   Content-Type: application/x-www-form-urlencoded
 *   Parameters: route=dlt, sender_id, message, variables_values, flash=0, numbers
 *
 * Wallet Balance API:
 *   POST https://www.fast2sms.com/dev/wallet
 *   Authorization: <SMS_API_KEY>
 *
 * Security & Reliability:
 * - Zero hardcoded Sender IDs, Entity IDs, Message IDs, or OTP values.
 * - Never falls back to Quick SMS (route=q).
 * - Never logs authorization keys, raw headers, or OTP-bearing payloads.
 * - Distinguishes HTTP 200 API acceptance from actual delivery confirmation.
 * - Timeouts & aborted requests are classified as UNCERTAIN_ACCEPTANCE (no blind retry).
 */
'use strict';

const crypto = require('crypto');
const { ADAPTER_OUTCOMES, verifyHmacSha256Signature } = require('./baseAdapter');
const commEnvConfig = require('../../../lib/commEnvConfig');
const { normalizeIndianMobile, isValidIndianMobile } = require('../../../utils/phoneUtils');
const logger = require('../../../lib/logger');

const DEFAULT_BULK_ENDPOINT = 'https://www.fast2sms.com/dev/bulkV2';
const DEFAULT_WALLET_ENDPOINT = 'https://www.fast2sms.com/dev/wallet';
const DEFAULT_DLR_BASE_ENDPOINT = 'https://www.fast2sms.com/dev/dlr';

function timingSafeEqualsString(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a).trim(), 'utf8');
  const bufB = Buffer.from(String(b).trim(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Single authoritative live-activation gate evaluation shared across API, worker, and UI.
 * Note: COMM_SMS_LIVE_ENABLED=false acts as an absolute server-side kill switch that
 * even explicit live test requests CANNOT bypass.
 */
function evaluateSmsGateStatus({
  env = process.env,
  providerConfig = null,
  dltIdentity = null,
  template = null,
  routingEnabled = null,
  isExplicitTest = false,
} = {}) {
  const cfg = commEnvConfig.readCommEnvConfig(env);
  const blockers = [];

  if (!cfg.sms.liveEnabled) {
    blockers.push('COMM_SMS_LIVE_ENABLED=false (server-side SMS kill switch active)');
  }
  if (!isExplicitTest) {
    if (!cfg.core.engineEnabled) blockers.push('COMM_ENGINE_ENABLED=false');
    if (cfg.core.mockMode) blockers.push('COMM_MOCK_MODE=true (global mock mode active)');
  }
  if (commEnvConfig.isPlaceholderValue(cfg.sms.apiKey)) {
    blockers.push('SMS_API_KEY missing or placeholder');
  }
  if (providerConfig) {
    if (!providerConfig.is_enabled) blockers.push('DB provider config disabled');
    if (providerConfig.mode !== 'live' && !isExplicitTest) blockers.push(`DB provider mode is '${providerConfig.mode}'`);
  }
  if (dltIdentity) {
    if (!dltIdentity.is_enabled) blockers.push('DLT business identity disabled');
    if (dltIdentity.approval_status !== 'approved') blockers.push(`DLT identity approval status is '${dltIdentity.approval_status}'`);
  }
  if (template) {
    if (!template.is_active) blockers.push('Template archived/inactive');
    if (template.local_enabled === false) blockers.push('Template locally disabled');
    if (template.approval_status !== 'approved') blockers.push(`Template approval status is '${template.approval_status}'`);
    if (!template.provider_template_id) blockers.push('Fast2SMS Message ID missing');
  }
  if (routingEnabled === false && !isExplicitTest) {
    blockers.push('Routing rule disabled for event');
  }

  return {
    allowed: blockers.length === 0,
    killSwitchActive: !cfg.sms.liveEnabled,
    mockModeActive: cfg.core.mockMode,
    engineEnabled: cfg.core.engineEnabled,
    credentialConfigured: !commEnvConfig.isPlaceholderValue(cfg.sms.apiKey),
    blockers,
  };
}

function sanitizeErrorText(text) {
  if (!text) return '';
  return String(text)
    .replace(/[A-Za-z0-9_-]{32,}/g, '[REDACTED]')
    .replace(/\b\d{6}\b/g, '[REDACTED]')
    .slice(0, 240);
}

function classifyFast2SmsError({ httpStatus = 0, statusCode = null, message = '', isTimeout = false } = {}) {
  const msg = String(message || '').toLowerCase();
  const code = Number(statusCode || httpStatus || 0);

  if (isTimeout) {
    return {
      outcome: ADAPTER_OUTCOMES.UNCERTAIN_ACCEPTANCE,
      acceptanceState: 'uncertain',
      retryable: false,
      errorCode: 'FAST2SMS_TIMEOUT_UNCERTAIN',
      errorMessage: 'Fast2SMS request timed out before acceptance confirmation; do not blindly retry.',
    };
  }

  if (code === 401 || code === 412 || code === 413 || msg.includes('invalid authentication') || msg.includes('authorization')) {
    return {
      outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
      acceptanceState: 'rejected',
      retryable: false,
      errorCode: `FAST2SMS_AUTH_${code || '401'}`,
      errorMessage: sanitizeErrorText(message || 'Fast2SMS authentication failed.'),
    };
  }

  if (code === 403 || code === 433 || msg.includes('permission')) {
    return {
      outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
      acceptanceState: 'rejected',
      retryable: false,
      errorCode: `FAST2SMS_PERMISSION_${code || '403'}`,
      errorMessage: sanitizeErrorText(message || 'Fast2SMS API key lacks required permission.'),
    };
  }

  if (code === 416 || msg.includes('balance') || msg.includes('insufficient') || msg.includes('wallet')) {
    return {
      outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
      acceptanceState: 'rejected',
      retryable: false,
      errorCode: 'FAST2SMS_INSUFFICIENT_BALANCE',
      errorMessage: sanitizeErrorText(message || 'Insufficient Fast2SMS wallet balance.'),
    };
  }

  if (code === 411 || code === 415 || msg.includes('invalid sender') || msg.includes('invalid message') || msg.includes('template') || msg.includes('dlt')) {
    return {
      outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
      acceptanceState: 'rejected',
      retryable: false,
      errorCode: 'FAST2SMS_INVALID_TEMPLATE',
      errorMessage: sanitizeErrorText(message || 'Invalid Fast2SMS DLT sender or message ID.'),
    };
  }

  if (msg.includes('number') || msg.includes('recipient')) {
    return {
      outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
      acceptanceState: 'rejected',
      retryable: false,
      errorCode: 'FAST2SMS_INVALID_RECIPIENT',
      errorMessage: sanitizeErrorText(message || 'Invalid recipient mobile number.'),
    };
  }

  if (code === 429 || msg.includes('rate limit') || msg.includes('spamming') || msg.includes('too many')) {
    return {
      outcome: ADAPTER_OUTCOMES.TRANSIENT_FAILURE,
      acceptanceState: 'rejected',
      retryable: true,
      errorCode: 'FAST2SMS_RATE_LIMIT',
      errorMessage: sanitizeErrorText(message || 'Fast2SMS rate limit reached.'),
    };
  }

  if (code >= 500 && code < 600) {
    if (code === 504) {
      return {
        outcome: ADAPTER_OUTCOMES.UNCERTAIN_ACCEPTANCE,
        acceptanceState: 'uncertain',
        retryable: false,
        errorCode: 'FAST2SMS_GATEWAY_TIMEOUT',
        errorMessage: 'Fast2SMS gateway timeout; acceptance uncertain.',
      };
    }
    return {
      outcome: ADAPTER_OUTCOMES.TRANSIENT_FAILURE,
      acceptanceState: 'rejected',
      retryable: true,
      errorCode: `FAST2SMS_SERVER_${code}`,
      errorMessage: sanitizeErrorText(message || 'Fast2SMS temporary server error.'),
    };
  }

  return {
    outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
    acceptanceState: 'rejected',
    retryable: false,
    errorCode: `FAST2SMS_ERROR_${code || 'UNKNOWN'}`,
    errorMessage: sanitizeErrorText(message || 'Fast2SMS rejected the SMS request.'),
  };
}

function buildFast2SmsDltBody({ senderId, messageId, variablesValues, numbers, flash = '0' }) {
  const params = new URLSearchParams();
  params.set('route', 'dlt');
  params.set('sender_id', String(senderId).trim());
  params.set('message', String(messageId).trim());
  params.set('variables_values', String(variablesValues ?? ''));
  params.set('flash', String(flash ?? '0'));
  params.set('numbers', String(numbers).trim());
  return params.toString();
}

function parseFast2SmsSendResponse(httpStatus, json) {
  const body = json && typeof json === 'object' ? json : {};
  const returnedTrue = body.return === true;
  const requestId = body.request_id ? String(body.request_id).trim() : null;
  const msgText = Array.isArray(body.message)
    ? body.message.join('; ')
    : (body.message ? String(body.message) : '');

  // HTTP 200 with return: true & request_id means API ACCEPTED (NOT yet confirmed delivered!)
  if (httpStatus >= 200 && httpStatus < 300 && returnedTrue && requestId) {
    return {
      outcome: ADAPTER_OUTCOMES.PROVIDER_ACCEPTED,
      acceptanceState: 'accepted',
      providerMessageId: requestId,
      rawMeta: {
        provider: 'fast2sms',
        httpStatus,
        return: true,
        requestId,
        note: 'Accepted by Fast2SMS API; delivery confirmation pending.',
      },
    };
  }

  return classifyFast2SmsError({
    httpStatus,
    statusCode: body.status_code || httpStatus,
    message: msgText || `Unexpected Fast2SMS response (HTTP ${httpStatus})`,
  });
}

function createSmsDltAdapter(env = process.env, { fetchImpl = globalThis.fetch } = {}) {
  function resolveApiKey(activeEnv = env) {
    const cfg = commEnvConfig.readCommEnvConfig(activeEnv);
    return cfg.sms.apiKey;
  }

  return {
    channel: 'sms',
    providerKey: 'fast2sms',
    isMock: false,
    capabilities: Object.freeze({
      supportsSend: true,
      supportsStatusPolling: true,
      supportsWebhooks: true,
      supportsTemplates: true,
      supportsWalletBalance: true,
      supportsOpenTracking: false,
      webhookAuthMethod: 'shared_secret_header',
    }),

    async send(dispatchInput = {}) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      const isExplicitLiveTest = Boolean(dispatchInput.metadata?.forceLiveFast2Sms);

      // Server-side kill switch COMM_SMS_LIVE_ENABLED=false can NEVER be bypassed,
      // even by an explicit Admin live test request.
      if (!cfg.sms.liveEnabled) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'SMS_LIVE_DISABLED_KILL_SWITCH',
          errorMessage: 'Fast2SMS live sending is blocked by server-side kill switch (COMM_SMS_LIVE_ENABLED=false).',
        };
      }

      if (!isExplicitLiveTest && cfg.core.mockMode) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'LIVE_PROVIDER_DISABLED',
          errorMessage: 'Fast2SMS automated live sending is disabled while COMM_MOCK_MODE=true.',
        };
      }

      const apiKey = resolveApiKey(env);
      if (commEnvConfig.isPlaceholderValue(apiKey)) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'SMS_API_KEY_MISSING',
          errorMessage: 'SMS_API_KEY is not configured in server environment.',
        };
      }

      const smsDlt = dispatchInput.smsDlt || {};
      const senderId = String(smsDlt.senderId || '').trim();
      const messageId = String(smsDlt.messageId || '').trim();
      const variablesValues = smsDlt.variablesValues !== undefined ? String(smsDlt.variablesValues) : '';
      const endpoint = String(smsDlt.endpoint || cfg.sms.apiBaseUrl || DEFAULT_BULK_ENDPOINT).trim();
      const flash = String(smsDlt.flash ?? '0');

      if (!senderId || !messageId) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'FAST2SMS_TEMPLATE_INCOMPLETE',
          errorMessage: 'Active DLT Sender ID and Fast2SMS Message ID are required to dispatch SMS.',
        };
      }

      const normalizedMobile = normalizeIndianMobile(dispatchInput.destinationAddress);
      if (!normalizedMobile || !isValidIndianMobile(normalizedMobile)) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'FAST2SMS_INVALID_RECIPIENT',
          errorMessage: 'Recipient mobile number must be a valid 10-digit Indian mobile number.',
        };
      }

      // Guard: enforce official Fast2SMS HTTPS bulkV2 endpoint (never Quick SMS)
      if (!/^https:\/\/www\.fast2sms\.com\/dev\/bulkV2\/?$/i.test(endpoint)) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'FAST2SMS_INVALID_ENDPOINT',
          errorMessage: 'Endpoint must be the official Fast2SMS HTTPS bulkV2 URL.',
        };
      }

      const formBody = buildFast2SmsDltBody({
        senderId,
        messageId,
        variablesValues,
        numbers: normalizedMobile,
        flash,
      });

      const timeoutMs = cfg.security.providerRequestTimeoutMs || 10000;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            authorization: String(apiKey).trim(),
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: formBody,
          signal: controller.signal,
        });

        let parsed = null;
        try {
          parsed = await response.json();
        } catch {
          parsed = { return: false, message: `Non-JSON response (HTTP ${response.status})` };
        }

        const result = parseFast2SmsSendResponse(response.status, parsed);
        logger.info('fast2sms_dlt_send_attempt', {
          messageId: dispatchInput.messageId || null,
          senderId,
          providerTemplateId: messageId,
          httpStatus: response.status,
          outcome: result.outcome,
          providerMessageId: result.providerMessageId || null,
        });
        return result;
      } catch (err) {
        const isTimeout = err?.name === 'AbortError' || err?.code === 'ETIMEDOUT' || err?.code === 'ESOCKETTIMEDOUT';
        const classified = classifyFast2SmsError({
          isTimeout,
          message: err?.message || 'Network failure connecting to Fast2SMS',
        });
        logger.warn('fast2sms_dlt_send_error', {
          messageId: dispatchInput.messageId || null,
          senderId,
          providerTemplateId: messageId,
          isTimeout,
          errorCode: classified.errorCode,
        });
        return classified;
      } finally {
        clearTimeout(timer);
      }
    },

    async fetchWalletBalance({ endpoint = DEFAULT_WALLET_ENDPOINT } = {}) {
      const apiKey = resolveApiKey(env);
      if (commEnvConfig.isPlaceholderValue(apiKey)) {
        return {
          ok: false,
          errorCode: 'SMS_API_KEY_MISSING',
          errorMessage: 'SMS_API_KEY is not configured in server environment.',
        };
      }

      if (!/^https:\/\/www\.fast2sms\.com\/dev\/wallet\/?$/i.test(endpoint)) {
        return {
          ok: false,
          errorCode: 'FAST2SMS_INVALID_ENDPOINT',
          errorMessage: 'Wallet endpoint must be the official Fast2SMS HTTPS URL.',
        };
      }

      const cfg = commEnvConfig.readCommEnvConfig(env);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.security.statusPollingTimeoutMs || 8000);

      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            authorization: String(apiKey).trim(),
            Accept: 'application/json',
          },
          signal: controller.signal,
        });

        const parsed = await response.json().catch(() => null);
        if (response.ok && parsed && parsed.return === true && parsed.wallet !== undefined) {
          const bal = Number(parsed.wallet);
          if (Number.isFinite(bal)) {
            return {
              ok: true,
              balance: bal,
              currency: 'INR',
              smsCount: parsed.sms_count !== undefined ? Number(parsed.sms_count) : null,
            };
          }
        }

        const errMsg = Array.isArray(parsed?.message)
          ? parsed.message.join('; ')
          : (parsed?.message || `Wallet API returned HTTP ${response.status}`);
        return {
          ok: false,
          errorCode: `FAST2SMS_WALLET_${parsed?.status_code || response.status}`,
          errorMessage: sanitizeErrorText(errMsg),
        };
      } catch (err) {
        return {
          ok: false,
          errorCode: err?.name === 'AbortError' ? 'FAST2SMS_WALLET_TIMEOUT' : 'FAST2SMS_WALLET_NETWORK_ERROR',
          errorMessage: sanitizeErrorText(err?.message || 'Unable to reach Fast2SMS wallet API.'),
        };
      } finally {
        clearTimeout(timer);
      }
    },

    async pollStatus(providerMessageId) {
      const reqId = String(providerMessageId || '').trim();
      if (!reqId || !/^[A-Za-z0-9_-]{4,80}$/.test(reqId)) {
        return { supported: true, status: null, errorCode: 'INVALID_REQUEST_ID' };
      }
      const apiKey = resolveApiKey(env);
      if (commEnvConfig.isPlaceholderValue(apiKey)) {
        return { supported: true, status: null, errorCode: 'SMS_API_KEY_MISSING' };
      }
      const cfg = commEnvConfig.readCommEnvConfig(env);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.security.statusPollingTimeoutMs || 8000);
      try {
        const response = await fetchImpl(`${DEFAULT_DLR_BASE_ENDPOINT}/${encodeURIComponent(reqId)}`, {
          method: 'GET',
          headers: {
            authorization: String(apiKey).trim(),
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        const parsed = await response.json().catch(() => null);
        if (!response.ok || !parsed || parsed.return !== true) {
          return { supported: true, status: null, httpStatus: response.status };
        }
        const entries = Array.isArray(parsed.data) ? parsed.data : [];
        const rawStatus = String(entries[0]?.status || parsed.status || '').toLowerCase();
        const mapped = rawStatus === 'delivrd' || rawStatus === 'delivered'
          ? 'delivered'
          : (rawStatus === 'failed' || rawStatus === 'undeliv' || rawStatus === 'undelivered' || rawStatus === 'rejectd' || rawStatus === 'rejected')
            ? 'failed'
            : null;
        return { supported: true, status: mapped, rawStatus: rawStatus || null };
      } catch {
        return { supported: true, status: null, errorCode: 'FAST2SMS_DLR_NETWORK_ERROR' };
      } finally {
        clearTimeout(timer);
      }
    },

    verifyWebhookSignature(req, rawBody) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (!cfg.security.webhookSignatureRequired) return true;
      const secret = env.SMS_WEBHOOK_SECRET || cfg.sms.apiKey;
      if (commEnvConfig.isPlaceholderValue(secret)) return false;
      // Fast2SMS official webhook verification uses a shared-secret header `webhook_secret_key`
      const sharedHeader = req.headers?.webhook_secret_key || req.headers?.['x-webhook-token'];
      if (sharedHeader) {
        return timingSafeEqualsString(sharedHeader, secret);
      }
      // Backward-compatible HMAC fallback for generic SMS webhook proxies
      const sig = req.headers?.['x-sms-signature'] || req.headers?.['x-webhook-signature'];
      return verifyHmacSha256Signature(rawBody, sig, secret);
    },

    mapWebhookEvent(payload = {}) {
      const eventType = String(payload.status || payload.eventType || '').toLowerCase();
      const providerEventId = payload.eventId || payload.id || null;
      const providerMessageId = payload.providerMessageId || payload.request_id || payload.messageId || null;
      const map = {
        accepted: 'provider_accepted',
        submitted: 'submitted',
        sent: 'submitted',
        delivrd: 'delivered',
        delivered: 'delivered',
        failed: 'failed',
        undelivered: 'failed',
        undeliv: 'failed',
        rejected: 'failed',
        rejectd: 'failed',
      };
      const status = map[eventType] || null;
      return {
        action: status ? 'status_update' : 'unknown',
        status,
        eventType: status || eventType,
        providerEventId,
        providerMessageId,
        errorCode: payload.errorCode || null,
        errorMessage: payload.errorMessage ? sanitizeErrorText(payload.errorMessage) : null,
      };
    },
  };
}

module.exports = {
  createSmsDltAdapter,
  evaluateSmsGateStatus,
  buildFast2SmsDltBody,
  parseFast2SmsSendResponse,
  classifyFast2SmsError,
  sanitizeErrorText,
  DEFAULT_BULK_ENDPOINT,
  DEFAULT_WALLET_ENDPOINT,
  DEFAULT_DLR_BASE_ENDPOINT,
};

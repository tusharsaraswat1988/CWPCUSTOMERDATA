/**
 * CWP Communication Center — Vendor-Neutral Indian DLT SMS Adapter Scaffold
 *
 * Owner DLT SMS provider selection is pending; live sending defaults to DISABLED.
 * Never embeds BIDWAR sender IDs, entity IDs, or templates.
 */
'use strict';

const { ADAPTER_OUTCOMES, verifyHmacSha256Signature } = require('./baseAdapter');
const commEnvConfig = require('../../../lib/commEnvConfig');

function createSmsDltAdapter(env = process.env) {
  return {
    channel: 'sms',
    providerKey: 'sms_dlt',
    isMock: false,
    capabilities: Object.freeze({
      supportsSend: true,
      supportsStatusPolling: false,
      supportsWebhooks: true,
      supportsTemplates: true,
      supportsOpenTracking: false,
    }),

    async send() {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (cfg.core.mockMode || !cfg.sms.liveEnabled) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'LIVE_PROVIDER_DISABLED',
          errorMessage: 'SMS DLT live sending is disabled pending Owner provider selection.',
        };
      }
      return {
        outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
        acceptanceState: 'rejected',
        retryable: false,
        errorCode: 'SMS_PROVIDER_PENDING_SELECTION',
        errorMessage: 'SMS DLT transport implementation awaits Owner vendor selection.',
      };
    },

    async pollStatus() {
      return { supported: false, status: null };
    },

    verifyWebhookSignature(req, rawBody) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (!cfg.security.webhookSignatureRequired) return true;
      const secret = cfg.sms.apiKey;
      if (commEnvConfig.isPlaceholderValue(secret)) return false;
      const sig = req.headers?.['x-sms-signature'] || req.headers?.['x-webhook-signature'];
      return verifyHmacSha256Signature(rawBody, sig, secret);
    },

    mapWebhookEvent(payload = {}) {
      const eventType = String(payload.status || payload.eventType || '').toLowerCase();
      const providerEventId = payload.eventId || payload.id || null;
      const providerMessageId = payload.providerMessageId || payload.messageId || null;
      const map = {
        accepted: 'provider_accepted',
        submitted: 'submitted',
        sent: 'submitted',
        delivered: 'delivered',
        failed: 'failed',
        undelivered: 'failed',
      };
      const status = map[eventType] || null;
      return {
        action: status ? 'status_update' : 'unknown',
        status,
        eventType: status || eventType,
        providerEventId,
        providerMessageId,
        errorCode: payload.errorCode || null,
        errorMessage: payload.errorMessage || null,
      };
    },
  };
}

module.exports = {
  createSmsDltAdapter,
};

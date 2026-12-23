/**
 * CWP Communication Center — Vendor-Neutral WhatsApp BSP Adapter Scaffold
 *
 * Owner BSP selection is pending; live sending defaults to DISABLED.
 * Never embeds BIDWAR identities or vendor-specific credentials.
 */
'use strict';

const { ADAPTER_OUTCOMES, verifyHmacSha256Signature } = require('./baseAdapter');
const commEnvConfig = require('../../../lib/commEnvConfig');

function createWhatsappBspAdapter(env = process.env) {
  return {
    channel: 'whatsapp',
    providerKey: 'whatsapp_bsp',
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
      if (cfg.core.mockMode || !cfg.whatsapp.liveEnabled) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'LIVE_PROVIDER_DISABLED',
          errorMessage: 'WhatsApp BSP live sending is disabled pending Owner BSP selection.',
        };
      }
      return {
        outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
        acceptanceState: 'rejected',
        retryable: false,
        errorCode: 'WHATSAPP_BSP_PENDING_SELECTION',
        errorMessage: 'WhatsApp BSP transport implementation awaits Owner BSP selection.',
      };
    },

    async pollStatus() {
      return { supported: false, status: null };
    },

    verifyWebhookSignature(req, rawBody) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (!cfg.security.webhookSignatureRequired) return true;
      const secret = cfg.whatsapp.webhookSigningSecret;
      if (commEnvConfig.isPlaceholderValue(secret)) return false;
      const sig = req.headers?.['x-hub-signature-256'] || req.headers?.['x-webhook-signature'];
      const prefix = req.headers?.['x-hub-signature-256'] ? 'sha256=' : '';
      return verifyHmacSha256Signature(rawBody, sig, secret, prefix);
    },

    mapWebhookEvent(payload = {}) {
      const eventType = String(payload.status || payload.eventType || '').toLowerCase();
      const providerEventId = payload.eventId || payload.id || null;
      const providerMessageId = payload.providerMessageId || payload.messageId || null;
      const map = {
        accepted: 'provider_accepted',
        sent: 'submitted',
        submitted: 'submitted',
        delivered: 'delivered',
        read: 'read',
        failed: 'failed',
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
  createWhatsappBspAdapter,
};

/**
 * CWP Communication Center — Mock / Test Provider Adapter
 *
 * Allows full local development and automated verification without live provider
 * credentials or vendor selection.
 */
'use strict';

const crypto = require('crypto');
const { ADAPTER_OUTCOMES, verifyHmacSha256Signature } = require('./baseAdapter');
const commEnvConfig = require('../../../lib/commEnvConfig');

function createMockAdapter(channel, options = {}) {
  const providerKey = `mock_${channel}`;
  const supportsStatusPolling = Boolean(options.supportsStatusPolling ?? false);
  const pollStatusMap = new Map();
  const sentRecords = [];

  return {
    channel,
    providerKey,
    isMock: true,
    capabilities: Object.freeze({
      supportsSend: true,
      supportsStatusPolling,
      supportsWebhooks: true,
      supportsTemplates: true,
      supportsOpenTracking: false,
    }),

    async send(dispatchInput) {
      const {
        messageId,
        destinationAddress,
        subject = null,
        body = '',
        metadata = {},
      } = dispatchInput;

      sentRecords.push({
        messageId,
        channel,
        destinationAddress,
        subject,
        bodyLength: String(body || '').length,
        metadata,
        sentAt: new Date().toISOString(),
      });

      if (typeof options.onSend === 'function') {
        return options.onSend(dispatchInput);
      }

      const simMode = String(metadata?.mockOutcome || '').toLowerCase();
      if (simMode === 'transient_failure') {
        return {
          outcome: ADAPTER_OUTCOMES.TRANSIENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: true,
          errorCode: 'MOCK_TRANSIENT_503',
          errorMessage: 'Simulated transient provider timeout',
        };
      }
      if (simMode === 'permanent_failure') {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'MOCK_PERMANENT_400',
          errorMessage: 'Simulated permanent recipient failure',
        };
      }
      if (simMode === 'uncertain_acceptance') {
        return {
          outcome: ADAPTER_OUTCOMES.UNCERTAIN_ACCEPTANCE,
          acceptanceState: 'uncertain',
          retryable: false,
          errorCode: 'MOCK_ACCEPTANCE_UNCERTAIN',
          errorMessage: 'Request timed out before provider acceptance confirmation',
        };
      }

      const providerMessageId = `mock_${channel}_${crypto.randomUUID().slice(0, 12)}`;
      if (simMode === 'delivered') {
        pollStatusMap.set(providerMessageId, { status: 'delivered', providerMessageId });
        return {
          outcome: ADAPTER_OUTCOMES.DELIVERED,
          acceptanceState: 'accepted',
          providerMessageId,
          rawMeta: { mock: true, channel },
        };
      }

      pollStatusMap.set(providerMessageId, {
        status: simMode === 'poll_delivered' ? 'delivered' : 'provider_accepted',
        providerMessageId,
      });

      return {
        outcome: ADAPTER_OUTCOMES.PROVIDER_ACCEPTED,
        acceptanceState: 'accepted',
        providerMessageId,
        rawMeta: { mock: true, channel },
      };
    },

    async pollStatus(providerMessageId) {
      if (!supportsStatusPolling) {
        return { supported: false, status: null };
      }
      if (typeof options.onPollStatus === 'function') {
        return options.onPollStatus(providerMessageId);
      }
      const entry = pollStatusMap.get(providerMessageId);
      return {
        supported: true,
        status: entry ? entry.status : 'provider_accepted',
        providerMessageId,
      };
    },

    verifyWebhookSignature(req, rawBody, env = process.env) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (!cfg.security.webhookSignatureRequired) return true;
      const sig = req.headers?.['x-webhook-signature'] || req.headers?.['x-mock-signature'];
      const secret = options.webhookSecret || process.env.COMM_MOCK_WEBHOOK_SECRET || 'cwp-mock-webhook-secret';
      return verifyHmacSha256Signature(rawBody, sig, secret);
    },

    mapWebhookEvent(payload = {}) {
      const eventType = String(payload.eventType || payload.type || '').toLowerCase();
      const providerEventId = payload.eventId || payload.id || null;
      const providerMessageId = payload.providerMessageId || payload.messageId || null;

      if (channel === 'email' && (eventType === 'email.opened' || eventType === 'opened')) {
        return {
          action: 'ignore_open_event',
          eventType: 'read_ignored',
          providerEventId,
          providerMessageId,
        };
      }
      if (channel === 'email' && (eventType === 'email.complained' || eventType === 'complained')) {
        return {
          action: 'complaint',
          status: 'failed',
          eventType: 'complained',
          providerEventId,
          providerMessageId,
        };
      }
      if (channel === 'email' && (eventType === 'email.bounced' || eventType === 'bounced')) {
        return {
          action: 'bounce',
          status: 'failed',
          eventType: 'bounced',
          providerEventId,
          providerMessageId,
        };
      }

      const statusMap = {
        accepted: 'provider_accepted',
        provider_accepted: 'provider_accepted',
        sent: 'submitted',
        'email.sent': 'submitted',
        'email.delivery_delayed': 'submitted',
        submitted: 'submitted',
        delivered: 'delivered',
        'email.delivered': 'delivered',
        read: channel === 'email' ? 'ignore_open' : 'read',
        failed: 'failed',
        'email.failed': 'failed',
        undelivered: 'failed',
      };

      const mapped = statusMap[eventType] || null;
      if (mapped === 'ignore_open') {
        return {
          action: 'ignore_open_event',
          eventType: 'read_ignored',
          providerEventId,
          providerMessageId,
        };
      }

      return {
        action: mapped ? 'status_update' : 'unknown',
        status: mapped,
        eventType: mapped || eventType,
        providerEventId,
        providerMessageId,
        errorCode: payload.errorCode || null,
        errorMessage: payload.errorMessage || null,
      };
    },

    getSentRecords() {
      return [...sentRecords];
    },

    clearSentRecords() {
      sentRecords.length = 0;
    },
  };
}

module.exports = {
  createMockAdapter,
};

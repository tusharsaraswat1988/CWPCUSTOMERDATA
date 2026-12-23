/**
 * CWP Communication Center — Email Adapter (Resend-ready, Live Disabled by Default)
 *
 * Enforces:
 * - COMM-D24: Resend open tracking permanently OFF (`open_tracking: false` / never requested).
 * - COMM-D26: Separate mapping for `email.bounced` vs `email.complained`; `email.opened` ignored.
 * - Live external sending strictly disabled unless COMM_EMAIL_LIVE_ENABLED=true AND COMM_MOCK_MODE=false.
 */
'use strict';

const crypto = require('crypto');
const { ADAPTER_OUTCOMES, classifyHttpError } = require('./baseAdapter');
const commEnvConfig = require('../../../lib/commEnvConfig');

function createResendEmailAdapter(env = process.env) {
  return {
    channel: 'email',
    providerKey: 'resend',
    isMock: false,
    capabilities: Object.freeze({
      supportsSend: true,
      supportsStatusPolling: true,
      supportsWebhooks: true,
      supportsTemplates: true,
      supportsOpenTracking: false, // Locked OFF per COMM-D24
    }),

    async send(dispatchInput) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (cfg.core.mockMode || !cfg.email.liveEnabled) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'LIVE_PROVIDER_DISABLED',
          errorMessage: 'Resend live sending is disabled (COMM_EMAIL_LIVE_ENABLED=false or COMM_MOCK_MODE=true).',
        };
      }
      if (commEnvConfig.isPlaceholderValue(cfg.email.apiKey) || !cfg.email.fromEmail) {
        return {
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          retryable: false,
          errorCode: 'RESEND_CONFIG_INCOMPLETE',
          errorMessage: 'RESEND_API_KEY and RESEND_FROM_EMAIL are required for live email dispatch.',
        };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.security.providerRequestTimeoutMs);
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.email.apiKey}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': dispatchInput.idempotencyKey,
          },
          body: JSON.stringify({
            from: cfg.email.fromName ? `${cfg.email.fromName} <${cfg.email.fromEmail}>` : cfg.email.fromEmail,
            to: [dispatchInput.destinationAddress],
            subject: dispatchInput.subject || 'CWP Notification',
            text: dispatchInput.body || '',
            // COMM-D24: Never enable open tracking headers/tags
          }),
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const classified = classifyHttpError(res.status, data?.name || '');
          return {
            outcome: classified.uncertainAcceptance
              ? ADAPTER_OUTCOMES.UNCERTAIN_ACCEPTANCE
              : classified.retryable
                ? ADAPTER_OUTCOMES.TRANSIENT_FAILURE
                : ADAPTER_OUTCOMES.PERMANENT_FAILURE,
            acceptanceState: classified.uncertainAcceptance ? 'uncertain' : 'rejected',
            retryable: classified.retryable,
            errorCode: `RESEND_HTTP_${res.status}`,
            errorMessage: data?.message || `Resend returned HTTP ${res.status}`,
          };
        }
        return {
          outcome: ADAPTER_OUTCOMES.PROVIDER_ACCEPTED,
          acceptanceState: 'accepted',
          providerMessageId: data?.id || null,
          rawMeta: { provider: 'resend' },
        };
      } catch (err) {
        const classified = classifyHttpError(0, err?.name === 'AbortError' ? 'ABORT_ERR' : err?.code);
        return {
          outcome: classified.uncertainAcceptance
            ? ADAPTER_OUTCOMES.UNCERTAIN_ACCEPTANCE
            : ADAPTER_OUTCOMES.TRANSIENT_FAILURE,
          acceptanceState: classified.uncertainAcceptance ? 'uncertain' : 'rejected',
          retryable: classified.retryable,
          errorCode: err?.name === 'AbortError' ? 'RESEND_TIMEOUT' : 'RESEND_NETWORK_ERROR',
          errorMessage: err?.message || 'Resend request error',
        };
      } finally {
        clearTimeout(timer);
      }
    },

    async pollStatus(providerMessageId) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (cfg.core.mockMode || !cfg.email.liveEnabled || commEnvConfig.isPlaceholderValue(cfg.email.apiKey)) {
        return { supported: false, status: null };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.security.statusPollingTimeoutMs);
      try {
        const res = await fetch(`https://api.resend.com/emails/${encodeURIComponent(providerMessageId)}`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${cfg.email.apiKey}` },
          signal: controller.signal,
        });
        if (!res.ok) return { supported: true, status: 'provider_accepted', providerMessageId };
        const data = await res.json().catch(() => ({}));
        const lastEvt = String(data?.last_event || '').toLowerCase();
        const mapped = lastEvt === 'delivered' ? 'delivered'
          : (lastEvt === 'bounced' || lastEvt === 'complained' || lastEvt === 'failed') ? 'failed'
          : lastEvt === 'sent' ? 'submitted'
          : 'provider_accepted';
        return { supported: true, status: mapped, providerMessageId };
      } catch {
        return { supported: true, status: 'provider_accepted', providerMessageId };
      } finally {
        clearTimeout(timer);
      }
    },

    verifyWebhookSignature(req, rawBody) {
      const cfg = commEnvConfig.readCommEnvConfig(env);
      if (!cfg.security.webhookSignatureRequired) return true;
      const secret = cfg.email.webhookSecret;
      if (commEnvConfig.isPlaceholderValue(secret)) return false;

      // Support Svix/Resend format (`svix-id`, `svix-timestamp`, `svix-signature`) or HMAC fallback
      const svixId = req.headers?.['svix-id'];
      const svixTs = req.headers?.['svix-timestamp'];
      const svixSig = req.headers?.['svix-signature'];
      if (svixId && svixTs && svixSig) {
        const cleanSecret = String(secret).startsWith('whsec_') ? String(secret).slice(6) : String(secret);
        const keyBuf = Buffer.from(cleanSecret, 'base64');
        const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
        const signedContent = `${svixId}.${svixTs}.${bodyStr}`;
        const expected = crypto.createHmac('sha256', keyBuf).update(signedContent).digest('base64');
        const sigTokens = String(svixSig).split(/\s+/).map((s) => s.replace(/^v1,/, ''));
        return sigTokens.some((tok) => {
          const a = Buffer.from(expected, 'utf8');
          const b = Buffer.from(tok, 'utf8');
          return a.length === b.length && crypto.timingSafeEqual(a, b);
        });
      }

      const hmacHeader = req.headers?.['x-resend-signature'] || req.headers?.['x-webhook-signature'];
      if (!hmacHeader) return false;
      const expectedHex = crypto.createHmac('sha256', String(secret)).update(rawBody).digest('hex');
      const a = Buffer.from(expectedHex, 'utf8');
      const b = Buffer.from(String(hmacHeader).trim(), 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },

    mapWebhookEvent(payload = {}) {
      const eventType = String(payload.type || payload.eventType || '').toLowerCase();
      const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      const providerEventId = payload.eventId || payload.id || data.email_id ? `${eventType}:${data.email_id || payload.id}` : null;
      const providerMessageId = data.email_id || payload.providerMessageId || null;

      // COMM-D24: Email-open events must NEVER be treated as proof of reading
      if (eventType === 'email.opened' || eventType === 'email.clicked') {
        return {
          action: 'ignore_open_event',
          eventType: 'read_ignored',
          providerEventId: payload.eventId || providerEventId,
          providerMessageId,
        };
      }

      // COMM-D26: Bounce and complaint are separate events
      if (eventType === 'email.complained') {
        return {
          action: 'complaint',
          status: 'failed',
          eventType: 'complained',
          providerEventId: payload.eventId || providerEventId,
          providerMessageId,
          errorCode: 'EMAIL_COMPLAINT',
          errorMessage: 'Recipient marked email as spam/complaint',
        };
      }
      if (eventType === 'email.bounced') {
        return {
          action: 'bounce',
          status: 'failed',
          eventType: 'bounced',
          providerEventId: payload.eventId || providerEventId,
          providerMessageId,
          errorCode: 'EMAIL_BOUNCED',
          errorMessage: data?.bounce?.message || 'Email bounced',
        };
      }
      if (eventType === 'email.delivered') {
        return {
          action: 'status_update',
          status: 'delivered',
          eventType: 'delivered',
          providerEventId: payload.eventId || providerEventId,
          providerMessageId,
        };
      }
      if (eventType === 'email.sent') {
        return {
          action: 'status_update',
          status: 'submitted',
          eventType: 'submitted',
          providerEventId: payload.eventId || providerEventId,
          providerMessageId,
        };
      }
      if (eventType === 'email.delivery_delayed') {
        return {
          action: 'status_update',
          status: 'submitted',
          eventType: 'delivery_delayed',
          providerEventId: payload.eventId || providerEventId,
          providerMessageId,
        };
      }

      return {
        action: 'unknown',
        eventType,
        providerEventId: payload.eventId || providerEventId,
        providerMessageId,
      };
    },
  };
}

module.exports = {
  createResendEmailAdapter,
};

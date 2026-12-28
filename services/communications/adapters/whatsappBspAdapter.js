/** Meta Cloud API / KVTechMedia transport. No live traffic without explicit configuration. */
'use strict';
const crypto = require('node:crypto');
const { ADAPTER_OUTCOMES: O, verifyHmacSha256Signature } = require('./baseAdapter');
const config = require('../../../lib/commEnvConfig');

const denied = (errorCode, errorMessage) => ({ outcome: O.PERMANENT_FAILURE, acceptanceState: 'rejected', retryable: false, errorCode, errorMessage });
const uncertain = () => ({ outcome: O.UNCERTAIN_ACCEPTANCE, acceptanceState: 'uncertain', retryable: false, errorCode: 'META_ACCEPTANCE_UNKNOWN', errorMessage: 'Meta acceptance is uncertain; do not automatically resend.' });
function normalizeDestination(value) {
  const raw = String(value || '').trim();
  if (!/^\+?[0-9 ()-]+$/.test(raw)) return null;
  let n = raw.replace(/[^0-9]/g, '');
  if (/^[6-9][0-9]{9}$/.test(n)) n = '91' + n;
  return /^[1-9][0-9]{10,14}$/.test(n) ? n : null;
}
function endpoint(cfg) {
  const url = new URL(cfg.apiBaseUrl);
  if (!config.isAllowedWhatsappBaseUrl(cfg.provider, cfg.apiBaseUrl) || url.username || url.password || url.search || url.hash || !/^[0-9]{5,30}$/.test(cfg.phoneNumberId)) throw Error('Invalid Meta endpoint');
  return url.origin + url.pathname.replace(/\/$/, '') + '/' + cfg.phoneNumberId + '/messages';
}
function templatePayload(msg, cfg, env) {
  const to = normalizeDestination(msg.destinationAddress);
  const t = msg.whatsappTemplate;
  if (!to || !t || !/^[a-z][a-z0-9_]{0,149}$/.test(t.name || '') || !['en','en_US','en_GB','hi'].includes(t.language) || !Array.isArray(t.parameters) || t.parameters.length > 30 || t.parameters.some(p => typeof p !== 'string' || !p.trim() || p.length > 1024 || /[\r\n\t]/.test(p))) return null;
  // Never send arbitrary free-text or caller-controlled attachment URLs.
  const components = [];
  if (msg.messageType === 'ai.whatsapp.payment_reminder' && env.WHATSAPP_PAYMENT_QR_MEDIA_ID) {
    // Explicitly configured media ID must belong to the verified CWP receiving account.
    const mediaId = env.WHATSAPP_PAYMENT_QR_MEDIA_ID;
    if (!/^[0-9]{5,30}$/.test(mediaId)) return null;
    components.push({ type: 'header', parameters: [{ type: 'image', image: { id: mediaId } }] });
  }
  if (t.parameters.length) components.push({ type: 'body', parameters: t.parameters.map(text => ({ type: 'text', text })) });
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) } };
}
function mapMetaWebhookEvents(payload, phoneNumberId) {
  const result = [];
  const statusMap = { sent: 'submitted', delivered: 'delivered', read: 'read', failed: 'failed' };
  if (payload?.object !== 'whatsapp_business_account') return result;
  for (const entry of Array.isArray(payload.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      const v = change.value;
      if (change.field !== 'messages' || String(v?.metadata?.phone_number_id || '') !== String(phoneNumberId)) continue;
      for (const s of Array.isArray(v.statuses) ? v.statuses : []) {
        if (!s || typeof s.id !== 'string' || !s.id || s.id.length > 200 || !Object.hasOwn(statusMap, s.status)) continue;
        const status = statusMap[s.status];
        const eventId = crypto.createHash('sha256').update([phoneNumberId,s.id,s.status,String(s.timestamp || '')].join(':')).digest('hex');
        const code = s.errors?.[0]?.code;
        result.push({ action: 'status_update', status, eventType: status, providerEventId: eventId, providerMessageId: s.id, errorCode: status === 'failed' && Number.isInteger(code) ? 'META_' + code : null, errorMessage: status === 'failed' ? 'Meta reported delivery failure' : null });
      }
    }
  }
  return result;
}
function createWhatsappBspAdapter(env = process.env, { fetchImpl = globalThis.fetch } = {}) {
  return {
    channel: 'whatsapp', providerKey: 'whatsapp_bsp', isMock: false,
    capabilities: Object.freeze({ supportsSend: true, supportsStatusPolling: false, supportsWebhooks: true, supportsTemplates: true, supportsOpenTracking: false }),
    async send(msg = {}) {
      const cfg = config.readCommEnvConfig(env);
      if (cfg.core.mockMode || !cfg.whatsapp.liveEnabled) return denied('LIVE_PROVIDER_DISABLED', 'WhatsApp live sending is disabled.');
      if (!config.isSupportedWhatsappProvider(cfg.whatsapp.provider)) return denied('WHATSAPP_BSP_PENDING_SELECTION', 'Select a supported WhatsApp provider.');
      if (config.isPlaceholderValue(cfg.whatsapp.accessToken) || config.isPlaceholderValue(cfg.whatsapp.webhookSigningSecret) || config.isPlaceholderValue(cfg.whatsapp.webhookVerifyToken)) return denied('META_CONFIG_MISSING', 'Meta credentials or webhook configuration missing.');
      let url;
      try { url = endpoint(cfg.whatsapp); } catch { return denied('META_CONFIG_INVALID', 'Meta Cloud API endpoint or sender ID invalid.'); }
      if (/^otp\./.test(msg.messageType||'')) return denied('META_AUTH_TEMPLATE_NOT_CONFIGURED','Authentication templates require separate verified button mapping.');
      const payload = templatePayload(msg, cfg.whatsapp, env);
      if (!payload) return denied('META_TEMPLATE_INVALID', 'An approved Meta template with complete parameters and valid recipient is required.');
      try {
        const res = await fetchImpl(url, { method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer ' + cfg.whatsapp.accessToken, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(cfg.security.providerRequestTimeoutMs) });
        if (res.status === 429) return { outcome: O.TRANSIENT_FAILURE, acceptanceState: 'rejected', retryable: true, errorCode: 'META_RATE_LIMIT', errorMessage: 'Meta rate limit; retry according to queue policy.' };
        if (res.status >= 500) return uncertain();
        if (!res.ok) return denied('META_HTTP_' + res.status, 'Meta rejected template request.');
        const body = await res.json();
        // KVTechMedia wraps genuine provider message IDs in several response envelopes.
        // Never invent an ID or report success when acceptance cannot be established.
        const id = cfg.whatsapp.provider === 'kv_techmedia'
          ? body?.messages?.[0]?.id ?? body?.data?.messages?.[0]?.id ?? body?.data?.message_id ?? body?.data?.messageId ?? body?.data?.wamid ?? body?.data?.id ?? body?.message_id ?? body?.messageId ?? body?.wamid ?? body?.result?.messages?.[0]?.id ?? body?.result?.message_id ?? body?.result?.id ?? body?.id
          : body?.messages?.[0]?.id;
        if (body?.error || body?.success === false) return uncertain();
        if (typeof id !== 'string' || !id || id.length > 200) return uncertain();
        return { outcome: O.PROVIDER_ACCEPTED, acceptanceState: 'accepted', providerMessageId: id, retryable: false };
      } catch { return uncertain(); }
    },
    async pollStatus() { return { supported: false, status: null }; },
    verifyWebhookSignature(req, rawBody) {
      const cfg = config.readCommEnvConfig(env);
      if (config.isPlaceholderValue(cfg.whatsapp.webhookSigningSecret)) return false;
      return verifyHmacSha256Signature(rawBody, req.headers?.['x-hub-signature-256'], cfg.whatsapp.webhookSigningSecret, 'sha256=');
    },
    mapOptOuts(payload) {
      const matches = [];
      const senderId = config.readCommEnvConfig(env).whatsapp.phoneNumberId;
      if (payload?.object !== 'whatsapp_business_account') return matches;
      for (const entry of Array.isArray(payload.entry) ? payload.entry : []) for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
        const v=change.value;
        if (change.field!=='messages' || String(v?.metadata?.phone_number_id||'')!==senderId || !senderId) continue;
        for (const msg of Array.isArray(v.messages) ? v.messages : []) {
          if (msg?.type==='text' && /^(stop|unsubscribe|opt[ -]?out|बंद|रोकें)$/iu.test(String(msg.text?.body||'').trim())) {
            const phone=normalizeDestination(msg.from); if (phone) matches.push(phone);
          }
        }
      }
      return [...new Set(matches)];
    },
    mapWebhookEvents(payload) { return mapMetaWebhookEvents(payload, config.readCommEnvConfig(env).whatsapp.phoneNumberId); },
    mapWebhookEvent(payload) { return this.mapWebhookEvents(payload)[0] || { action: 'unknown', providerMessageId: null }; },
  };
}
function verifyMetaChallenge(query, env = process.env) {
  const token = config.readCommEnvConfig(env).whatsapp.webhookVerifyToken;
  const supplied = query?.get('hub.verify_token');
  const challenge = query?.get('hub.challenge');
  if (query?.get('hub.mode') !== 'subscribe' || config.isPlaceholderValue(token) || typeof supplied !== 'string' || typeof challenge !== 'string' || !/^[0-9]{1,100}$/.test(challenge)) return null;
  const a = Buffer.from(token), b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a,b) ? challenge : null;
}
module.exports = { createWhatsappBspAdapter, normalizeDestination, endpoint, templatePayload, mapMetaWebhookEvents, verifyMetaChallenge };

/**
 * CWP Communication Center — Central Dispatch & Routing Engine
 *
 * Enforces:
 * - COMM-D21: Universal Parallel Delivery (zero sequential fallback, independent rows per channel)
 * - COMM-D26: Marketing opt-out/complaint never disables transactional communication
 * - Mandatory Correction A: security_otp & security-critical messages always have retry_budget = 0
 * - Zero OTP plaintext or secret exposure in redacted payloads
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../../db');
const defaultCommRepo = require('../../db/repositories/communicationRepo');
const defaultOutboxRepo = require('../../db/repositories/outboxRepo');
const outboxService = require('../outboxService');
const commCrypto = require('./commCrypto');
const templateRenderService = require('./templateRenderService');
const { createAdapterRegistry } = require('./adapters/adapterRegistry');
const commEnvConfig = require('../../lib/commEnvConfig');
const requestContext = require('../../lib/requestContext');

const CHANNELS = Object.freeze(['sms', 'whatsapp', 'email']);

function createCommunicationEngineService({
  db = defaultDb,
  commRepo = defaultCommRepo,
  outboxRepo = defaultOutboxRepo,
  adapterRegistry = createAdapterRegistry(),
} = {}) {
  function resolveRecipientAddressForChannel(channel, recipient = {}) {
    if (channel === 'email') {
      return recipient.email || recipient.address || null;
    }
    return recipient.phone || recipient.mobile || recipient.whatsappPhone || recipient.address || null;
  }

  function evaluateChannelConsent({ messageTypeRecord, channel, preference, destinationAddress }) {
    if (!destinationAddress || !String(destinationAddress).trim()) {
      return { eligible: false, reason: 'missing_recipient_address' };
    }

    const category = messageTypeRecord.message_category;
    const isMarketing = category === 'marketing' || Boolean(messageTypeRecord.respects_marketing_opt_out);

    // Security OTP & transactional messages remain eligible even if customer opted out or complained on marketing (COMM-D26)
    if (!isMarketing) {
      if (channel === 'email' && preference && preference.email_bounced) {
        return { eligible: false, reason: 'email_hard_bounced' };
      }
      return { eligible: true, reason: null };
    }

    // Marketing eligibility requires explicit consent and absence of email complaint / opt-out
    if (!preference) {
      return { eligible: false, reason: 'marketing_consent_not_granted' };
    }
    if (channel === 'email' && preference.email_complaint_recorded) {
      return { eligible: false, reason: 'email_complaint_suppressed' };
    }
    if (preference.marketing_opt_out) {
      return { eligible: false, reason: 'marketing_opted_out' };
    }
    if (!preference.marketing_opt_in) {
      return { eligible: false, reason: 'marketing_consent_not_granted' };
    }
    if (channel === 'email' && preference.email_bounced) {
      return { eligible: false, reason: 'email_hard_bounced' };
    }
    if (channel === 'sms' && !preference.sms_opt_in) {
      return { eligible: false, reason: 'channel_opt_out_sms' };
    }
    if (channel === 'whatsapp' && !preference.whatsapp_opt_in) {
      return { eligible: false, reason: 'channel_opt_out_whatsapp' };
    }
    if (channel === 'email' && !preference.email_opt_in) {
      return { eligible: false, reason: 'channel_opt_out_email' };
    }

    return { eligible: true, reason: null };
  }

  /**
   * Dispatches a communication request across ALL currently enabled channels
   * in the live Routing Matrix concurrently (COMM-D21).
   */
  async function enqueueDispatch({
    messageType,
    recipient = {},
    variables = {},
    language = null,
    businessUnitId = null,
    cityId = null,
    linkedEntityType = null,
    linkedEntityId = null,
    idempotencyKey = null,
    correlationId = null,
    dispatchGroupId = null,
    outboxEventId = null,
    metadata = {},
    actor = 'communication_engine',
    client = null,
  }) {
    const cfg = commEnvConfig.readCommEnvConfig(process.env);
    if (!cfg.core.engineEnabled && metadata?.forceEngineForTest !== true) {
      return {
        suppressed: true,
        reason: 'communication_engine_disabled',
        dispatchGroupId: dispatchGroupId || crypto.randomUUID(),
        messages: [],
      };
    }

    const runner = client || db;
    const msgTypeRec = await commRepo.getMessageType(messageType, runner);
    if (!msgTypeRec || !msgTypeRec.is_active) {
      const err = new Error(`Unsupported or inactive messageType: ${messageType}`);
      err.statusCode = 400;
      err.code = 'UNKNOWN_MESSAGE_TYPE';
      throw err;
    }

    const groupId = dispatchGroupId || crypto.randomUUID();
    const corrId = correlationId || requestContext.getRequestId() || crypto.randomUUID();
    const baseIdemKey = idempotencyKey || `${messageType}:${groupId}`;

    // Mandatory Correction A: Security OTP & security-critical messages NEVER get automatic retries
    const enforcedRetryBudget = (msgTypeRec.message_category === 'security_otp' || msgTypeRec.is_security_critical)
      ? 0
      : Number(msgTypeRec.retry_budget ?? 3);

    // Recheck live Routing Matrix (COMM-D21)
    const routing = await commRepo.resolveEffectiveRouting({
      messageType: msgTypeRec.message_type,
      businessUnitId,
      cityId,
    }, runner);

    const partyType = recipient.partyType || recipient.recipientType || 'customer';
    const partyId = recipient.partyId || recipient.recipientId || null;
    const preference = (partyId && ['customer', 'staff', 'lead'].includes(partyType))
      ? await commRepo.getPreference({ partyType, partyId }, runner)
      : null;

    const resolvedLang = ['en', 'hi'].includes(language)
      ? language
      : (preference && ['en', 'hi'].includes(preference.preferred_language) ? preference.preferred_language : 'en');

    const redactedVars = commCrypto.redactPayload(variables);

    // Case 1: Global Mandatory Deny or all channels disabled -> create suppressed record (no dispatch)
    if (routing.globalMandatoryDeny || routing.enabledChannels.length === 0) {
      const suppressionReason = routing.globalMandatoryDeny ? 'global_mandatory_deny' : 'all_channels_disabled';
      const fallbackChannel = (Array.isArray(msgTypeRec.default_channels) && msgTypeRec.default_channels[0]) || 'whatsapp';
      const destAddr = resolveRecipientAddressForChannel(fallbackChannel, recipient);
      const adapter = adapterRegistry.resolveAdapter(fallbackChannel);

      const suppressedRes = await commRepo.createMessage({
        dispatchGroupId: groupId,
        outboxEventId,
        idempotencyKey: `${baseIdemKey}:suppressed`,
        messageType: msgTypeRec.message_type,
        messageCategory: msgTypeRec.message_category,
        isSecurityCritical: msgTypeRec.is_security_critical,
        channel: fallbackChannel,
        providerKey: adapter ? adapter.providerKey : `mock_${fallbackChannel}`,
        recipientType: partyType,
        recipientId: partyId,
        recipientAddressMasked: commCrypto.maskAddress(fallbackChannel, destAddr),
        recipientAddressHash: destAddr ? commCrypto.hashIdentifier(destAddr) : null,
        renderedContentEnc: null,
        payloadRedacted: { variables: redactedVars, metadata: commCrypto.redactPayload(metadata) },
        businessUnitId,
        cityId,
        language: resolvedLang,
        linkedEntityType,
        linkedEntityId,
        correlationId: corrId,
        status: 'suppressed',
        retryBudget: enforcedRetryBudget,
        suppressionReason,
        actor,
      }, runner);

      return {
        suppressed: true,
        reason: suppressionReason,
        dispatchGroupId: groupId,
        routing,
        messages: suppressedRes.message ? [suppressedRes.message] : [],
      };
    }

    // Case 2: Universal Parallel Delivery — create independent message row per enabled channel
    const createdMessages = [];
    for (const channel of CHANNELS) {
      if (!routing.channels[channel]) continue;

      const destAddr = resolveRecipientAddressForChannel(channel, recipient);
      const consentCheck = evaluateChannelConsent({
        messageTypeRecord: msgTypeRec,
        channel,
        preference,
        destinationAddress: destAddr,
      });

      const adapter = adapterRegistry.resolveAdapter(channel);
      const tpl = await commRepo.getApprovedTemplate({
        messageType: msgTypeRec.message_type,
        channel,
        language: resolvedLang,
      }, runner);

      const rendered = tpl
        ? templateRenderService.renderTemplate({
            subjectTemplate: tpl.subject_template,
            bodyTemplate: tpl.body_template,
            variables,
          })
        : {
            subject: msgTypeRec.display_name,
            body: variables?.fallbackBody || `${msgTypeRec.display_name}`,
          };

      const encryptedPayload = consentCheck.eligible
        ? commCrypto.encryptPayload({
            destinationAddress: destAddr,
            subject: rendered.subject,
            body: rendered.body,
            metadata: metadata || {},
            templateKey: tpl?.template_key || null,
            providerTemplateId: tpl?.provider_template_id || null,
            dltTemplateId: tpl?.dlt_template_id || null,
          })
        : null;

      const msgRes = await commRepo.createMessage({
        dispatchGroupId: groupId,
        outboxEventId,
        idempotencyKey: `${baseIdemKey}:${channel}`,
        messageType: msgTypeRec.message_type,
        messageCategory: msgTypeRec.message_category,
        isSecurityCritical: msgTypeRec.is_security_critical,
        channel,
        providerKey: adapter ? adapter.providerKey : `mock_${channel}`,
        recipientType: partyType,
        recipientId: partyId,
        recipientAddressMasked: commCrypto.maskAddress(channel, destAddr),
        recipientAddressHash: destAddr ? commCrypto.hashIdentifier(destAddr) : null,
        renderedContentEnc: encryptedPayload,
        payloadRedacted: {
          variables: redactedVars,
          metadata: commCrypto.redactPayload(metadata),
          templateKey: tpl?.template_key || null,
        },
        businessUnitId,
        cityId,
        templateId: tpl?.id || null,
        templateVersion: tpl?.version || null,
        language: resolvedLang,
        linkedEntityType,
        linkedEntityId,
        correlationId: corrId,
        status: consentCheck.eligible ? 'queued' : 'suppressed',
        retryBudget: enforcedRetryBudget,
        suppressionReason: consentCheck.eligible ? null : consentCheck.reason,
        actor,
      }, runner);

      if (msgRes.message) {
        createdMessages.push(msgRes.message);
      }
    }

    return {
      suppressed: createdMessages.every((m) => m.status === 'suppressed'),
      dispatchGroupId: groupId,
      routing,
      messages: createdMessages,
    };
  }

  /**
   * Enqueues a transactional domain outbox event inside the caller's DB transaction.
   * The communication worker drains domain_outbox_events asynchronously.
   */
  async function enqueueViaOutbox({
    aggregateType,
    aggregateId,
    eventType,
    messageType,
    recipient,
    variables = {},
    language = null,
    businessUnitId = null,
    cityId = null,
    idempotencyKey = null,
    correlationId = null,
    metadata = {},
  }, client = null) {
    const envelope = outboxService.buildOutboxEnvelope({
      aggregateType,
      aggregateId,
      eventType,
      businessUnitId,
      cityId,
      idempotencyKey,
      correlationId,
      payload: {
        messageType,
        recipient,
        variables,
        language,
        metadata,
      },
    });
    return outboxRepo.enqueueEvent(envelope, client);
  }

  return {
    enqueueDispatch,
    enqueueViaOutbox,
    evaluateChannelConsent,
  };
}

module.exports = {
  createCommunicationEngineService,
  ...createCommunicationEngineService(),
};

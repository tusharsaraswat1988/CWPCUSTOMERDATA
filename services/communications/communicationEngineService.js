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
const consentPolicy = require('./consentPolicy');
const templateRenderService = require('./templateRenderService');
const dltVariableMapper = require('./dltVariableMapper');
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
    return consentPolicy.evaluateChannelConsent({
      messageTypeRecord,
      channel,
      preference,
      destinationAddress,
      requireDestinationAddress: true,
    });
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

      // Bind the approved template name and ordered placeholders to the encrypted queue payload.
      // Provider template approval is distinct from internal template approval.
      let whatsappTemplate = null;
      if (channel === 'whatsapp' && tpl?.provider_template_id) {
        const keys = templateRenderService.extractPlaceholders(tpl.body_template);
        if (keys.every(k => typeof variables[k] === 'string' || typeof variables[k] === 'number')) {
          whatsappTemplate = { name: tpl.provider_template_id, language: tpl.language || resolvedLang, parameters: keys.map(k => String(variables[k])) };
        }
      }

      // Build dynamic Fast2SMS / DLT positional payload from DB template + identity (no hardcoded IDs!)
      let smsDlt = null;
      let dltValidationFailed = null;
      let finalRenderedBody = rendered.body;
      if (channel === 'sms' && tpl && tpl.provider_template_id && Array.isArray(tpl.variable_mappings) && tpl.variable_mappings.length > 0) {
        const dltResult = dltVariableMapper.resolveDltVariables({
          variableMappings: tpl.variable_mappings,
          variables: {
            ...variables,
            'recipient.name': variables.recipientName || variables.customerName || recipient.name || undefined,
            'otp.code': variables.otp || variables.otpCode || undefined,
            'otp.expiry_minutes': variables.expiryMinutes || undefined,
          },
          bodyTemplate: tpl.body_template,
          separator: '|',
          strictSecurityFail: msgTypeRec.message_category === 'security_otp' || msgTypeRec.is_security_critical,
        });
        if (!dltResult.ok) {
          dltValidationFailed = `dlt_variable_error: ${dltResult.errors.join('; ')}`;
        } else if (!tpl.dlt_sender_id || !tpl.dlt_identity_enabled || tpl.dlt_identity_approval_status !== 'approved') {
          dltValidationFailed = 'dlt_identity_inactive_or_unapproved';
        } else {
          finalRenderedBody = dltResult.renderedBody;
          smsDlt = {
            providerKey: tpl.provider_key || 'fast2sms',
            senderId: tpl.dlt_sender_id,
            messageId: String(tpl.provider_template_id),
            dltEntityId: tpl.dlt_entity_id || null,
            dltTemplateId: tpl.dlt_template_id || null,
            variablesValues: dltResult.variablesValues,
            flash: '0',
          };
        }
      }

      const isEligible = consentCheck.eligible && !dltValidationFailed;
      const resolvedSuppressionReason = !consentCheck.eligible
        ? consentCheck.reason
        : dltValidationFailed;

      const encryptedPayload = isEligible
        ? commCrypto.encryptPayload({
            destinationAddress: destAddr,
            subject: rendered.subject,
            body: finalRenderedBody,
            metadata: metadata || {},
            templateKey: tpl?.template_key || null,
            providerTemplateId: tpl?.provider_template_id || null,
            whatsappTemplate,
            smsDlt,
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
          senderId: smsDlt?.senderId || null,
          providerTemplateId: smsDlt?.messageId || null,
        },
        businessUnitId,
        cityId,
        templateId: tpl?.id || null,
        templateVersion: tpl?.version || null,
        language: resolvedLang,
        linkedEntityType,
        linkedEntityId,
        correlationId: corrId,
        status: isEligible ? 'queued' : 'suppressed',
        retryBudget: enforcedRetryBudget,
        suppressionReason: isEligible ? null : resolvedSuppressionReason,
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

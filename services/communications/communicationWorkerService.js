/**
 * CWP Communication Center — Three-Phase Worker, Outbox Consumer,
 * Receipt Wait Monitor & Webhook Processor
 *
 * Three-Phase Worker Architecture:
 * 1. Short transaction to claim queued messages using FOR UPDATE SKIP LOCKED + 60s lease.
 * 2. External provider request WITHOUT holding any database locks (concurrent across siblings).
 * 3. Short transaction to persist acceptance, failures, retry scheduling, or dead-letter.
 *
 * Enforces:
 * - COMM-D21: Universal Parallel Delivery & live Routing Matrix recheck before every dispatch
 * - COMM-D24: Email open events ignored (`read_ignored`)
 * - COMM-D25: Receipt wait windows (WA=15m, SMS=15m, Email=60m, OTP=90s) + unconfirmed receipts
 * - COMM-D26: Separate bounce & complaint handling + immutable audit + admin alert
 * - OTP-RETRY-01: Zero automatic retries for security_otp
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../../db');
const defaultCommRepo = require('../../db/repositories/communicationRepo');
const outboxService = require('../outboxService');
const realtimeEventService = require('../realtimeEventService');
const commCrypto = require('./commCrypto');
const consentPolicy = require('./consentPolicy');
const { createCommunicationEngineService } = require('./communicationEngineService');
const { createAdapterRegistry } = require('./adapters/adapterRegistry');
const { ADAPTER_OUTCOMES } = require('./adapters/baseAdapter');
const commEnvConfig = require('../../lib/commEnvConfig');
const logger = require('../../lib/logger');

function createCommunicationWorkerService({
  db = defaultDb,
  commRepo = defaultCommRepo,
  adapterRegistry = createAdapterRegistry(),
  engineService = null,
} = {}) {
  const engine = engineService || createCommunicationEngineService({ db, commRepo, adapterRegistry });

  function getReceiptWaitSeconds(msg, env = process.env) {
    const cfg = commEnvConfig.readCommEnvConfig(env);
    if (msg.message_category === 'security_otp' || msg.is_security_critical) {
      return cfg.core.receiptWaitWindowsSeconds.otp;
    }
    return cfg.core.receiptWaitWindowsSeconds[msg.channel] || 900;
  }

  /**
   * Claims pending domain_outbox_events for communication dispatch using FOR UPDATE SKIP LOCKED
   * and converts them into communication_messages rows.
   */
  async function drainDomainOutboxBatch({ workerId = 'comm-worker', limit = 20 } = {}) {
    const claimedEvents = await db.withTransaction(async (tx) => {
      const res = await tx.query(
        `WITH candidate AS (
           SELECT id
           FROM public.domain_outbox_events
           WHERE status IN ('pending', 'failed')
             AND next_retry_at <= CURRENT_TIMESTAMP
             AND (payload ? 'messageType')
           ORDER BY created_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE public.domain_outbox_events e
         SET status = 'processing',
             claimed_by = $2,
             claimed_at = CURRENT_TIMESTAMP,
             lease_expires_at = CURRENT_TIMESTAMP + INTERVAL '60 seconds'
         FROM candidate
         WHERE e.id = candidate.id
         RETURNING e.*`,
        [Math.min(Math.max(Number(limit) || 20, 1), 100), workerId]
      );
      return res.rows;
    });

    const results = [];
    for (const evt of claimedEvents) {
      try {
        const p = evt.payload || {};
        const dispatched = await engine.enqueueDispatch({
          messageType: p.messageType,
          recipient: p.recipient || {},
          variables: p.variables || {},
          language: p.language || null,
          businessUnitId: evt.business_unit_id || null,
          cityId: evt.city_id || null,
          linkedEntityType: evt.aggregate_type,
          linkedEntityId: evt.aggregate_id,
          idempotencyKey: evt.idempotency_key || `outbox:${evt.id}`,
          correlationId: evt.correlation_id,
          outboxEventId: evt.id,
          metadata: { ...(p.metadata || {}), forceEngineForTest: Boolean(p.metadata?.forceEngineForTest) },
          actor: workerId,
        });
        await db.query(
          `UPDATE public.domain_outbox_events
           SET status = 'dispatched', dispatched_at = CURRENT_TIMESTAMP, claimed_by = NULL, lease_expires_at = NULL
           WHERE id = $1`,
          [evt.id]
        );
        results.push({ outboxEventId: evt.id, status: 'dispatched', dispatchGroupId: dispatched.dispatchGroupId });
      } catch (err) {
        const next = outboxService.evaluateFailureTransition({ retryCount: evt.retry_count }, err.message);
        await db.query(
          `UPDATE public.domain_outbox_events
           SET status = $2, retry_count = $3, last_error = $4, next_retry_at = $5, claimed_by = NULL, lease_expires_at = NULL
           WHERE id = $1`,
          [evt.id, next.status, next.retryCount, next.lastError, next.nextRetryAt]
        );
        results.push({ outboxEventId: evt.id, status: next.status, error: err.message });
      }
    }
    return results;
  }

  /**
   * Phase 2 + Phase 3 for a single claimed message (runs concurrently with siblings, ZERO DB locks held during HTTP send).
   */
  async function processSingleClaimedMessage(claimedMsg, { workerId = 'comm-worker', env = process.env } = {}) {
    const isOtpOrSecurity = claimedMsg.message_category === 'security_otp' || claimedMsg.is_security_critical;

    try {
      // COMM-D21: Recheck live Routing Matrix immediately before dispatch
      const liveRouting = await commRepo.resolveEffectiveRouting({
        messageType: claimedMsg.message_type,
        businessUnitId: claimedMsg.business_unit_id,
        cityId: claimedMsg.city_id,
      });

      const channelEnabled = Boolean(
        liveRouting.found &&
        !liveRouting.globalMandatoryDeny &&
        liveRouting.channels[claimedMsg.channel]
      );

      if (!channelEnabled) {
        return await commRepo.persistWorkerSendOutcome({
          messageId: claimedMsg.id,
          workerId,
          outcome: 'suppressed',
          acceptanceState: 'none',
          errorCode: liveRouting.globalMandatoryDeny ? 'global_mandatory_deny' : 'routing_matrix_disabled_before_dispatch',
          errorMessage: 'Suppressed by live Routing Matrix recheck prior to provider send',
          rawMeta: { effectiveSource: liveRouting.effectiveSource },
          clearEncryptedContent: isOtpOrSecurity,
        });
      }

      // Recheck consent & compliance for all categories immediately before send
      if (!isOtpOrSecurity && liveRouting.messageTypeRecord) {
        const pref = (claimedMsg.recipient_id && ['customer', 'staff', 'lead'].includes(claimedMsg.recipient_type))
          ? await commRepo.getPreference({
              partyType: claimedMsg.recipient_type,
              partyId: claimedMsg.recipient_id,
            })
          : null;
        const liveConsent = consentPolicy.evaluateChannelConsent({
          messageTypeRecord: liveRouting.messageTypeRecord,
          channel: claimedMsg.channel,
          preference: pref,
          requireDestinationAddress: false,
        });
        if (!liveConsent.eligible) {
          return await commRepo.persistWorkerSendOutcome({
            messageId: claimedMsg.id,
            workerId,
            outcome: 'suppressed',
            acceptanceState: 'none',
            errorCode: liveConsent.reason,
            errorMessage: 'Suppressed by live consent/compliance check prior to provider send',
            clearEncryptedContent: isOtpOrSecurity,
          });
        }
      }

      // Decrypt rendered payload for adapter dispatch
      const decrypted = claimedMsg.rendered_content_enc
        ? commCrypto.decryptPayload(claimedMsg.rendered_content_enc, env)
        : null;

      if (!decrypted || !decrypted.destinationAddress) {
        return await commRepo.persistWorkerSendOutcome({
          messageId: claimedMsg.id,
          workerId,
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          errorCode: 'MISSING_ENCRYPTED_PAYLOAD',
          errorMessage: 'Destination address or rendered payload unavailable',
          clearEncryptedContent: isOtpOrSecurity,
        });
      }

      if (String(claimedMsg.message_type||'').startsWith('ai.whatsapp.')) {
        let valid = false;
        try { valid = await require('../aiCommunicationActions').validateQueued(db,claimedMsg,decrypted,env); } catch {}
        if (!valid) return commRepo.persistWorkerSendOutcome({messageId:claimedMsg.id,workerId,outcome:'suppressed',acceptanceState:'none',errorCode:'AI_MESSAGE_STALE_OR_DENIED',errorMessage:'Approved audience, consent, source facts or security policy no longer valid'});
      }
      const adapter = adapterRegistry.resolveAdapter(claimedMsg.channel, claimedMsg.provider_key);
      if (!adapter) {
        return await commRepo.persistWorkerSendOutcome({
          messageId: claimedMsg.id,
          workerId,
          outcome: ADAPTER_OUTCOMES.PERMANENT_FAILURE,
          acceptanceState: 'rejected',
          errorCode: 'ADAPTER_NOT_FOUND',
          errorMessage: `No adapter registered for channel ${claimedMsg.channel}`,
          clearEncryptedContent: isOtpOrSecurity,
        });
      }

      // Phase 2: External Provider Call (NO DB lock held!)
      const sendResult = await adapter.send({
        messageId: claimedMsg.id,
        dispatchGroupId: claimedMsg.dispatch_group_id,
        idempotencyKey: claimedMsg.idempotency_key,
        channel: claimedMsg.channel,
        messageType: claimedMsg.message_type,
        destinationAddress: decrypted.destinationAddress,
        subject: decrypted.subject || null,
        body: decrypted.body || '',
        metadata: decrypted.metadata || {},
        whatsappTemplate: decrypted.whatsappTemplate || null,
        smsDlt: decrypted.smsDlt || null,
      });

      const receiptWaitSeconds = getReceiptWaitSeconds(claimedMsg, env);

      // Phase 3: Short transaction persisting outcome
      return await commRepo.persistWorkerSendOutcome({
        messageId: claimedMsg.id,
        workerId,
        outcome: sendResult.outcome,
        acceptanceState: sendResult.acceptanceState || 'none',
        providerKey: adapter.providerKey,
        providerMessageId: sendResult.providerMessageId || null,
        receiptWaitSeconds,
        errorCode: sendResult.errorCode || null,
        errorMessage: sendResult.errorMessage || null,
        rawMeta: commCrypto.redactPayload(sendResult.rawMeta || {}),
        clearEncryptedContent: isOtpOrSecurity,
      });
    } catch (err) {
      logger.error('comm_worker_message_error', {
        messageId: claimedMsg.id,
        channel: claimedMsg.channel,
        error: err.message,
      });
      return await commRepo.persistWorkerSendOutcome({
        messageId: claimedMsg.id,
        workerId,
        outcome: ADAPTER_OUTCOMES.TRANSIENT_FAILURE,
        acceptanceState: 'uncertain',
        errorCode: err.code || 'WORKER_EXCEPTION',
        errorMessage: err.message,
        clearEncryptedContent: isOtpOrSecurity,
      }).catch(() => null);
    }
  }

  /**
   * Executes one full three-phase worker cycle:
   * 1) Recover expired 60s leases
   * 2) Drain pending domain_outbox_events
   * 3) Claim queued communication_messages (FOR UPDATE SKIP LOCKED)
   * 4) Dispatch all claimed messages concurrently (independent per-channel lifecycles)
   */
  async function runWorkerCycle({ workerId = `worker-${crypto.randomUUID().slice(0, 8)}`, concurrency = 5, leaseSeconds = 60, env = process.env } = {}) {
    const recoveredLeases = await commRepo.recoverExpiredLeases({ actor: `${workerId}:lease_recovery` });
    const outboxProcessed = await drainDomainOutboxBatch({ workerId, limit: concurrency * 2 });
    const claimed = await commRepo.claimDueMessages({ workerId, limit: concurrency, leaseSeconds });

    const settled = await Promise.allSettled(
      claimed.map((msg) => processSingleClaimedMessage(msg, { workerId, env }))
    );

    const processedMessages = settled.map((r, idx) =>
      r.status === 'fulfilled' ? r.value : { id: claimed[idx].id, error: r.reason?.message }
    );

    return {
      workerId,
      recoveredLeasesCount: recoveredLeases.length,
      outboxProcessedCount: outboxProcessed.length,
      claimedCount: claimed.length,
      processedMessages,
    };
  }

  /**
   * COMM-D25 Receipt Wait Monitor:
   * Checks messages past receipt_deadline_at (15m WA/SMS, 60m Email, 90s OTP).
   * Polls provider ONLY if adapter supports polling; otherwise marks receipt_unconfirmed.
   */
  async function runReceiptWaitSweep({ limit = 50 } = {}) {
    const expired = await commRepo.listExpiredReceiptMessages({ limit });
    const results = [];

    for (const msg of expired) {
      const adapter = adapterRegistry.resolveAdapter(msg.channel, msg.provider_key);
      if (adapter && adapter.capabilities?.supportsStatusPolling && msg.provider_message_id) {
        const poll = await adapter.pollStatus(msg.provider_message_id).catch(() => ({ supported: false }));
        if (poll && poll.supported && ['delivered', 'failed'].includes(poll.status)) {
          const updated = await commRepo.applyExternalStatusUpdate({
            messageId: msg.id,
            providerKey: msg.provider_key,
            action: 'status_update',
            nextStatus: poll.status,
            eventType: `polled_${poll.status}`,
            rawPayloadRedacted: { polled: true, status: poll.status },
            actor: 'receipt_monitor_poll',
          });
          results.push({ messageId: msg.id, outcome: poll.status, updated });
          continue;
        }
      }

      const unconfirmed = await commRepo.markReceiptUnconfirmed(msg.id, {
        actor: 'receipt_monitor',
        note: adapter?.capabilities?.supportsStatusPolling
          ? 'Receipt wait window elapsed; provider status still unconfirmed'
          : 'Provider status polling unsupported; marked receipt_unconfirmed per COMM-D25',
      });
      results.push({ messageId: msg.id, outcome: 'receipt_unconfirmed', updated: unconfirmed });
    }

    return { checkedCount: expired.length, results };
  }

  /**
   * Processes inbound provider webhook callbacks with signature verification,
   * deduplication, COMM-D24 open-tracking suppression, and COMM-D26 complaint handling.
   */
  async function processWebhook({ channel, providerHint = null, req, rawBody, payload = {} }) {
    const adapter = adapterRegistry.resolveWebhookAdapter(channel, providerHint);
    if (!adapter) {
      const err = new Error(`Unsupported webhook channel '${channel}'`);
      err.statusCode = 400;
      err.code = 'UNSUPPORTED_CHANNEL';
      throw err;
    }

    const sigOk = adapter.verifyWebhookSignature(req, rawBody);
    if (!sigOk) {
      const err = new Error('Invalid or missing webhook signature');
      err.statusCode = 401;
      err.code = 'INVALID_WEBHOOK_SIGNATURE';
      throw err;
    }

    if (typeof adapter.mapWebhookEvents === 'function') {
      const results = [];
      for (const mapped of adapter.mapWebhookEvents(payload)) {
        const msg = await commRepo.findMessageByProviderRef({ providerKey: adapter.providerKey, providerMessageId: mapped.providerMessageId });
        if (msg && msg.channel === 'whatsapp') results.push(await applyMappedWebhookToMessage(msg, adapter, mapped, { status: mapped.status, providerEventId: mapped.providerEventId }));
      }
      let optOutCount=0;
      const unit=process.env.WHATSAPP_BUSINESS_UNIT_ID || process.env.AI_CONNECTION_UNIT_ID;
      if (typeof adapter.mapOptOuts==='function' && /^[0-9a-f-]{36}$/i.test(unit||'')) {
        for (const phone of adapter.mapOptOuts(payload)) {
          // Verified Meta sender only. Scope by configured CWP BU; never disable transactional eligibility.
          optOutCount+=await db.withTransaction(async tx=>{
            const matches=await tx.query("SELECT id,city_id FROM public.customers WHERE business_unit_id=$1 AND deleted_at IS NULL AND merged_at IS NULL AND NOT is_lead AND (regexp_replace(phone,'[^0-9]','','g')=$2 OR ($2 LIKE '91%' AND regexp_replace(phone,'[^0-9]','','g')=substring($2 from 3))) FOR UPDATE",[unit,phone]);
            let changed=0;
            for (const customer of matches.rows) {
              const pref=await commRepo.getPreference({partyType:'customer',partyId:customer.id},tx);
              if (pref?.marketing_opt_out===true) continue;
              await commRepo.upsertPreference({partyType:'customer',partyId:customer.id,businessUnitId:unit,cityId:customer.city_id,preferredLanguage:pref?.preferred_language||'en',smsOptIn:pref?.sms_opt_in===true,whatsappOptIn:pref?.whatsapp_opt_in===true,emailOptIn:pref?.email_opt_in===true,marketingOptIn:false,marketingOptOut:true,marketingOptOutReason:'WhatsApp recipient STOP',consentSource:'whatsapp_webhook',actor:'webhook:whatsapp_bsp'},tx);
              changed++;
            }
            return changed;
          });
        }
      }
      return { processed: true, eventCount: results.length, optOutCount };
    }
    const mapped = adapter.mapWebhookEvent(payload);
    if (!mapped.providerMessageId) {
      return { processed: false, reason: 'missing_provider_message_id', mapped };
    }

    const msg = await commRepo.findMessageByProviderRef({
      providerKey: providerHint || adapter.providerKey,
      providerMessageId: mapped.providerMessageId,
    });

    if (!msg) {
      // Also check without strict providerKey match in case mock vs configured key differs
      const fallbackMsg = await commRepo.findMessageByProviderRef({
        providerKey: null,
        providerMessageId: mapped.providerMessageId,
      });
      if (!fallbackMsg) {
        return { processed: false, reason: 'message_not_found', providerMessageId: mapped.providerMessageId };
      }
      return applyMappedWebhookToMessage(fallbackMsg, adapter, mapped, payload);
    }

    return applyMappedWebhookToMessage(msg, adapter, mapped, payload);
  }

  async function applyMappedWebhookToMessage(msg, adapter, mapped, rawPayload) {
    const redactedRaw = commCrypto.redactPayload(rawPayload);

    const applied = await commRepo.applyExternalStatusUpdate({
      messageId: msg.id,
      providerKey: adapter.providerKey,
      providerEventId: mapped.providerEventId || null,
      action: mapped.action,
      nextStatus: mapped.status || null,
      eventType: mapped.eventType || 'webhook_event',
      errorCode: mapped.errorCode || null,
      errorMessage: mapped.errorMessage || null,
      rawPayloadRedacted: redactedRaw,
      actor: `webhook:${adapter.providerKey}`,
    });

    // COMM-D26: Separate Email Bounce vs Complaint handling
    if (!applied.duplicate && (mapped.action === 'complaint' || mapped.action === 'bounce')) {
      if (msg.recipient_id && ['customer', 'staff', 'lead'].includes(msg.recipient_type)) {
        await commRepo.recordEmailBounceOrComplaint({
          partyType: msg.recipient_type,
          partyId: msg.recipient_id,
          businessUnitId: msg.business_unit_id,
          cityId: msg.city_id,
          eventType: mapped.action,
          reason: mapped.errorMessage || mapped.eventType,
          evidence: {
            providerKey: adapter.providerKey,
            providerEventId: mapped.providerEventId,
            providerMessageId: mapped.providerMessageId,
            messageId: msg.id,
            occurredAt: new Date().toISOString(),
            payload: redactedRaw,
          },
          actor: `webhook:${adapter.providerKey}`,
        });
      }

      if (mapped.action === 'complaint') {
        await realtimeEventService.emitAdminNotification({
          dedupeKey: `comm_email_complaint:${msg.id}`,
          severity: 'high',
          category: 'communication_complaint',
          title: 'Email Complaint Recorded',
          message: `Email complaint received for ${msg.recipient_address_masked}. Marketing suppressed; transactional email remains eligible per COMM-D26.`,
          entityType: 'communication_message',
          entityId: msg.id,
          businessUnitId: msg.business_unit_id,
          cityId: msg.city_id,
          targetRoles: ['superadmin', 'business_unit_admin'],
          metadata: {
            channel: msg.channel,
            messageType: msg.message_type,
            providerMessageId: mapped.providerMessageId,
          },
          createdBy: 'communication_webhook',
        });
      }
    }

    return {
      processed: true,
      duplicate: Boolean(applied.duplicate),
      healed: Boolean(applied.healed),
      ignoredOpen: Boolean(applied.ignoredOpen),
      message: applied.message,
    };
  }

  /**
   * Reconciles uncertain acceptance messages before manual retry.
   */
  async function reconcileUncertainMessage(msg) {
    const adapter = adapterRegistry.resolveAdapter(msg.channel, msg.provider_key);
    if (adapter && adapter.capabilities?.supportsStatusPolling && msg.provider_message_id) {
      const poll = await adapter.pollStatus(msg.provider_message_id).catch(() => ({ supported: false }));
      if (poll && poll.supported) {
        if (['delivered', 'provider_accepted', 'submitted'].includes(poll.status)) {
          return { outcome: 'already_accepted', healedStatus: poll.status };
        }
        if (poll.status === 'failed') {
          return { outcome: 'confirmed_failed', healedStatus: null };
        }
      }
    }
    return { outcome: 'unconfirmed_uncertain', healedStatus: null };
  }

  return {
    drainDomainOutboxBatch,
    processSingleClaimedMessage,
    runWorkerCycle,
    runReceiptWaitSweep,
    processWebhook,
    reconcileUncertainMessage,
  };
}

module.exports = {
  createCommunicationWorkerService,
  ...createCommunicationWorkerService(),
};

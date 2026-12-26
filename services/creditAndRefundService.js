/**
 * Customer Credit Pools, Refunds, Write-Offs & Payment Lifecycle Service (Billing v2.3)
 *
 * Implements:
 * - Credit pool lifecycle (apply to other doc, reapply to parent, reverse application)
 * - Strictly isolated refund sources (customer_credit vs unallocated_payment)
 * - Split refund APIs (request -> approve/reject -> execute -> reverse)
 * - Write-off with policy gating
 * - Atomic 1:1 payment_receipt projection into billing_documents
 * - Payment allocation (Hierarchy 2 locking) & payment reversal/correction via v_payments_effective
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../db');
const defaultRepos = require('../db/repositories');
const operationalCalendarService = require('./operationalCalendarService');
const orgScopeService = require('./orgScopeService');
const { round2 } = require('./financialLedgerService');
const {
  normalizeAllocationItems,
  lockAndValidateAllocationTargets,
  lockAllocationTargetsForReversal,
} = require('./paymentAllocationIntegrity');
const { getIndianFinancialYear, normalizeIsoDateOnly } = require('./billingSeriesService');

function makeCrError(message, statusCode = 409, code = 'CREDIT_REFUND_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function deriveSettlementStatusAfterChange(doc) {
  if (doc.document_status === 'cancelled' || doc.document_status === 'void_draft') {
    return 'not_applicable';
  }
  if (['credit_note', 'advance_receipt', 'payment_receipt', 'gst_receipt_voucher', 'gst_refund_voucher'].includes(doc.doc_type)) {
    return 'not_applicable';
  }
  if (doc.doc_type === 'commercial_adjustment_note' && doc.adjustment_direction === 'credit') {
    return 'not_applicable';
  }
  const out = Number(doc.outstanding_balance || 0);
  const wo = Number(doc.written_off_amount || 0);
  const settled = Number(doc.allocated_amount || 0) + Number(doc.credited_amount || 0) + Number(doc.external_credit_applied_amount || 0);
  if (out <= 0.001) {
    return wo > 0 && settled <= 0.001 ? 'written_off' : 'paid';
  }
  if (settled > 0.001 || wo > 0) {
    return 'partially_paid';
  }
  return 'unpaid';
}

function createCreditAndRefundService({ db = defaultDb, repos = defaultRepos, policyOverrides = null } = {}) {
  async function getPolicyConfig(client, policyKey, businessUnitId = null) {
    if (policyOverrides && policyOverrides[policyKey]) {
      return policyOverrides[policyKey];
    }
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.billing_policy_configs
       WHERE policy_key = $1
         AND (business_unit_id = $2 OR business_unit_id IS NULL)
       ORDER BY business_unit_id NULLS LAST
       LIMIT 1`,
      [policyKey, businessUnitId]
    );
    return res.rows[0] || null;
  }

  async function listCustomerCredits({ customerId = null, businessUnitId = null, scope = null } = {}) {
    const conds = ['1=1'];
    const params = [];
    if (customerId) { params.push(customerId); conds.push(`ccb.customer_id = $${params.length}`); }
    if (businessUnitId && businessUnitId !== 'all') {
      params.push(businessUnitId);
      conds.push(`ccb.business_unit_id = $${params.length}`);
    } else if (scope && !scope.isSuperadmin && scope.businessUnitIds?.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      conds.push(`ccb.business_unit_id = ANY($${params.length}::uuid[])`);
    }

    const res = await db.query(
      `SELECT ccb.*,
              c.name AS customer_name,
              c.phone AS customer_phone,
              sc.document_number AS source_credit_document_number,
              sc.doc_type AS source_credit_doc_type,
              sc.issue_date AS source_credit_issue_date,
              pd.document_number AS parent_document_number,
              pd.doc_type AS parent_doc_type
       FROM public.customer_credit_balances ccb
       JOIN public.customers c ON c.id = ccb.customer_id
       JOIN public.billing_documents sc ON sc.id = ccb.source_credit_document_id
       JOIN public.billing_documents pd ON pd.id = ccb.parent_document_id
       WHERE ${conds.join(' AND ')}
       ORDER BY ccb.created_at DESC`,
      params
    );
    return res.rows;
  }

  async function getCustomerCreditEvents(creditId) {
    const poolRes = await db.query(
      `SELECT ccb.*,
              sc.document_number AS source_credit_document_number,
              pd.document_number AS parent_document_number
       FROM public.customer_credit_balances ccb
       JOIN public.billing_documents sc ON sc.id = ccb.source_credit_document_id
       JOIN public.billing_documents pd ON pd.id = ccb.parent_document_id
       WHERE ccb.id = $1
       LIMIT 1`,
      [creditId]
    );
    const credit = poolRes.rows[0];
    if (!credit) throw makeCrError('Customer credit pool not found', 404, 'CREDIT_NOT_FOUND');

    const evRes = await db.query(
      `SELECT cce.*,
              td.document_number AS target_document_number
       FROM public.customer_credit_events cce
       LEFT JOIN public.billing_documents td ON td.id = cce.target_document_id
       WHERE cce.credit_balance_id = $1
          OR (cce.credit_document_id = $2 AND cce.credit_balance_id IS NULL)
       ORDER BY cce.created_at ASC, cce.id ASC`,
      [creditId, credit.source_credit_document_id]
    );

    return { credit, events: evRes.rows };
  }

  async function applyCreditToOtherDoc(client, { creditId, targetDocumentId, amount, idempotencyKey, actor = 'admin' }) {
    const amt = round2(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw makeCrError('amount must be greater than zero', 400, 'VALIDATION_ERROR');
    }

    const poolRes = await client.query(
      `SELECT * FROM public.customer_credit_balances WHERE id = $1 FOR UPDATE`,
      [creditId]
    );
    const pool = poolRes.rows[0];
    if (!pool) throw makeCrError('Customer credit pool not found', 404, 'CREDIT_NOT_FOUND');

    const pol = await getPolicyConfig(client, 'credit_carry_forward_policy', pool.business_unit_id);
    if (!pol || !pol.is_configured || !pol.policy_json?.enabled) {
      throw makeCrError(
        'Customer excess-credit carry-forward policy is not confirmed by Owner/CA.',
        409,
        'CARRY_FORWARD_POLICY_UNCONFIRMED'
      );
    }

    if (String(targetDocumentId) === String(pool.parent_document_id)) {
      throw makeCrError(
        'Cannot use /apply on the originating parent document; use /reapply-to-parent instead.',
        409,
        'USE_REAPPLY_TO_PARENT'
      );
    }

    const targetRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [targetDocumentId]
    );
    const target = targetRes.rows[0];
    if (!target) throw makeCrError('Target document not found', 404, 'DOCUMENT_NOT_FOUND');

    if (String(target.customer_id) !== String(pool.customer_id)) {
      throw makeCrError('Target document belongs to a different customer', 409, 'CUSTOMER_MISMATCH');
    }
    if (String(target.business_unit_id) !== String(pool.business_unit_id)) {
      throw makeCrError('Target document belongs to a different business unit', 409, 'BU_MISMATCH');
    }
    if (target.document_status !== 'issued') {
      throw makeCrError(`Target document must be issued (current: '${target.document_status}')`, 409, 'INVALID_DOCUMENT_STATE');
    }
    if (amt > Number(pool.remaining_unapplied_credit) + 0.001) {
      throw makeCrError('Requested amount exceeds remaining unapplied credit in this pool', 409, 'INSUFFICIENT_UNAPPLIED_CREDIT');
    }
    if (amt > Number(target.outstanding_balance) + 0.001) {
      throw makeCrError('Requested amount exceeds target document outstanding balance', 409, 'EXCEEDS_DOCUMENT_OUTSTANDING');
    }

    const updPoolRes = await client.query(
      `UPDATE public.customer_credit_balances
       SET credit_applied_to_other_docs = credit_applied_to_other_docs + $2,
           remaining_unapplied_credit = remaining_unapplied_credit - $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [pool.id, amt]
    );

    const newTargetOut = round2(Number(target.outstanding_balance) - amt);
    const nextTargetStatus = deriveSettlementStatusAfterChange({
      ...target,
      external_credit_applied_amount: round2(Number(target.external_credit_applied_amount) + amt),
      outstanding_balance: newTargetOut,
    });

    const updTargetRes = await client.query(
      `UPDATE public.billing_documents
       SET external_credit_applied_amount = external_credit_applied_amount + $2,
           outstanding_balance = $3,
           settlement_status = $4
       WHERE id = $1
       RETURNING *`,
      [target.id, amt, newTargetOut, nextTargetStatus]
    );

    const evRes = await client.query(
      `INSERT INTO public.customer_credit_events (
         business_unit_id, customer_id, credit_document_id, parent_document_id,
         credit_balance_id, event_type, amount, target_document_id, actor, reason, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, 'credit_applied_to_other_doc', $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        pool.business_unit_id,
        pool.customer_id,
        pool.source_credit_document_id,
        pool.parent_document_id,
        pool.id,
        amt,
        target.id,
        actor,
        `Applied customer credit to ${target.document_number}`,
        idempotencyKey || `apply-${pool.id}-${target.id}-${Date.now()}`,
      ]
    );

    await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, city_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key, metadata
       ) VALUES ($1, $2, $3, $4, 'customer_credit', $5, 'credit_carry_forward', 'credit', $6, $7::date, $8, $9, $10, $11::jsonb)`,
      [
        `CCF-${pool.id.slice(0, 8)}-${Date.now()}`,
        pool.business_unit_id,
        target.city_id,
        pool.customer_id,
        pool.id,
        amt,
        operationalCalendarService.formatIstDate(),
        actor,
        target.document_number,
        `ccf-ledger:${evRes.rows[0].id}`,
        JSON.stringify({ targetDocumentId: target.id, creditBalanceId: pool.id }),
      ]
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'customer_credit',
        entityId: pool.id,
        action: 'CUSTOMER_CREDIT_APPLIED',
        changedBy: actor,
        afterState: { targetDocumentId: target.id, amount: amt, remainingCredit: updPoolRes.rows[0].remaining_unapplied_credit },
      }, client);
    }

    return { creditBalance: updPoolRes.rows[0], targetDocument: updTargetRes.rows[0], event: evRes.rows[0] };
  }

  async function reapplyCreditToParent(client, { creditId, amount, reason, idempotencyKey, actor = 'admin' }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw makeCrError('Reapplication reason is required', 400, 'REASON_REQUIRED');
    const amt = round2(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw makeCrError('amount must be greater than zero', 400, 'VALIDATION_ERROR');
    }

    const poolRes = await client.query(
      `SELECT * FROM public.customer_credit_balances WHERE id = $1 FOR UPDATE`,
      [creditId]
    );
    const pool = poolRes.rows[0];
    if (!pool) throw makeCrError('Customer credit pool not found', 404, 'CREDIT_NOT_FOUND');

    const pol = await getPolicyConfig(client, 'credit_reapplication_policy', pool.business_unit_id);
    if (!pol || !pol.is_configured || !pol.policy_json?.mode) {
      throw makeCrError(
        'Excess-credit reapplication policy after payment reversal is not confirmed by Owner/CA.',
        409,
        'REAPPLICATION_POLICY_UNCONFIRMED'
      );
    }

    const parentRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [pool.parent_document_id]
    );
    const parent = parentRes.rows[0];
    if (!parent) throw makeCrError('Parent document not found', 404, 'DOCUMENT_NOT_FOUND');
    if (parent.document_status !== 'issued') {
      throw makeCrError(`Parent document must be issued (current: '${parent.document_status}')`, 409, 'INVALID_DOCUMENT_STATE');
    }
    if (amt > Number(pool.remaining_unapplied_credit) + 0.001) {
      throw makeCrError('Amount exceeds remaining unapplied credit in this pool', 409, 'INSUFFICIENT_UNAPPLIED_CREDIT');
    }
    if (amt > Number(parent.outstanding_balance) + 0.001) {
      throw makeCrError('Amount exceeds parent document outstanding balance', 409, 'EXCEEDS_DOCUMENT_OUTSTANDING');
    }

    const updPoolRes = await client.query(
      `UPDATE public.customer_credit_balances
       SET credit_reapplied_to_parent = credit_reapplied_to_parent + $2,
           remaining_unapplied_credit = remaining_unapplied_credit - $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [pool.id, amt]
    );

    const newParentOut = round2(Number(parent.outstanding_balance) - amt);
    const newParentCredited = round2(Number(parent.credited_amount) + amt);
    const nextParentStatus = deriveSettlementStatusAfterChange({
      ...parent,
      credited_amount: newParentCredited,
      outstanding_balance: newParentOut,
    });

    const updParentRes = await client.query(
      `UPDATE public.billing_documents
       SET credit_reapplied_to_parent = credit_reapplied_to_parent + $2,
           credited_amount = credited_amount + $2,
           outstanding_balance = $3,
           settlement_status = $4
       WHERE id = $1
       RETURNING *`,
      [parent.id, amt, newParentOut, nextParentStatus]
    );

    const evRes = await client.query(
      `INSERT INTO public.customer_credit_events (
         business_unit_id, customer_id, credit_document_id, parent_document_id,
         credit_balance_id, event_type, amount, actor, reason, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, 'excess_credit_reapplied_to_parent', $6, $7, $8, $9)
       RETURNING *`,
      [
        pool.business_unit_id,
        pool.customer_id,
        pool.source_credit_document_id,
        pool.parent_document_id,
        pool.id,
        amt,
        actor,
        cleanReason,
        idempotencyKey || `reapply-${pool.id}-${Date.now()}`,
      ]
    );

    await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, city_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key, metadata
       ) VALUES ($1, $2, $3, $4, 'customer_credit', $5, 'credit_reapplication', 'credit', $6, $7::date, $8, $9, $10, $11::jsonb)`,
      [
        `REAPP-${pool.id.slice(0, 8)}-${Date.now()}`,
        pool.business_unit_id,
        parent.city_id,
        pool.customer_id,
        pool.id,
        amt,
        operationalCalendarService.formatIstDate(),
        actor,
        parent.document_number,
        `reapp-ledger:${evRes.rows[0].id}`,
        JSON.stringify({ parentDocumentId: parent.id, creditBalanceId: pool.id, reason: cleanReason }),
      ]
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'customer_credit',
        entityId: pool.id,
        action: 'EXCESS_CREDIT_REAPPLIED_TO_PARENT',
        changedBy: actor,
        afterState: { parentDocumentId: parent.id, amount: amt, reason: cleanReason },
      }, client);
    }

    return { creditBalance: updPoolRes.rows[0], parentDocument: updParentRes.rows[0], event: evRes.rows[0] };
  }

  async function reverseCreditApplication(client, { creditId, applicationEventId, reason, idempotencyKey, actor = 'admin' }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw makeCrError('Reversal reason is required', 400, 'REASON_REQUIRED');

    const origRes = await client.query(
      `SELECT * FROM public.customer_credit_events WHERE id = $1 FOR UPDATE`,
      [applicationEventId]
    );
    const orig = origRes.rows[0];
    if (!orig || String(orig.credit_balance_id) !== String(creditId) || orig.event_type !== 'credit_applied_to_other_doc') {
      throw makeCrError('Credit application event not found for this credit pool', 404, 'NOT_FOUND');
    }

    const pol = await getPolicyConfig(client, 'credit_carry_forward_policy', orig.business_unit_id);
    if (!pol || !pol.is_configured || !pol.policy_json?.allowApplicationReversal) {
      throw makeCrError(
        'Reversal of cross-document credit application is not confirmed by CA/Owner.',
        409,
        'APPLICATION_REVERSAL_UNCONFIRMED'
      );
    }

    const dupRev = await client.query(
      `SELECT id FROM public.customer_credit_events
       WHERE related_event_id = $1 AND event_type = 'credit_application_reversed'
       LIMIT 1`,
      [orig.id]
    );
    if (dupRev.rows[0]) {
      throw makeCrError('This credit application event has already been reversed', 409, 'ALREADY_REVERSED');
    }

    const poolRes = await client.query(
      `SELECT * FROM public.customer_credit_balances WHERE id = $1 FOR UPDATE`,
      [creditId]
    );
    const pool = poolRes.rows[0];

    const targetRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`,
      [orig.target_document_id]
    );
    const target = targetRes.rows[0];
    if (Number(target.written_off_amount) > 0) {
      throw makeCrError('Cannot reverse credit application on a document with write-offs', 409, 'WRITE_OFF_EXISTS');
    }

    const amt = Number(orig.amount);
    const revEvRes = await client.query(
      `INSERT INTO public.customer_credit_events (
         business_unit_id, customer_id, credit_document_id, parent_document_id,
         credit_balance_id, event_type, amount, target_document_id, related_event_id,
         actor, reason, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, 'credit_application_reversed', $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        pool.business_unit_id,
        pool.customer_id,
        pool.source_credit_document_id,
        pool.parent_document_id,
        pool.id,
        amt,
        target.id,
        orig.id,
        actor,
        cleanReason,
        idempotencyKey || `rev-app-${orig.id}`,
      ]
    );

    const updPoolRes = await client.query(
      `UPDATE public.customer_credit_balances
       SET credit_applied_to_other_docs = credit_applied_to_other_docs - $2,
           remaining_unapplied_credit = remaining_unapplied_credit + $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [pool.id, amt]
    );

    const newTargetOut = round2(Number(target.outstanding_balance) + amt);
    const newExtCred = round2(Number(target.external_credit_applied_amount) - amt);
    const nextStatus = deriveSettlementStatusAfterChange({
      ...target,
      external_credit_applied_amount: newExtCred,
      outstanding_balance: newTargetOut,
    });

    const updTargetRes = await client.query(
      `UPDATE public.billing_documents
       SET external_credit_applied_amount = $2,
           outstanding_balance = $3,
           settlement_status = $4
       WHERE id = $1
       RETURNING *`,
      [target.id, newExtCred, newTargetOut, nextStatus]
    );

    await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, city_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key, metadata
       ) VALUES ($1, $2, $3, $4, 'customer_credit', $5, 'credit_application_reversal', 'debit', $6, $7::date, $8, $9, $10, $11::jsonb)`,
      [
        `CCFR-${orig.id.slice(0, 8)}-${Date.now()}`,
        pool.business_unit_id,
        target.city_id,
        pool.customer_id,
        pool.id,
        amt,
        operationalCalendarService.formatIstDate(),
        actor,
        cleanReason,
        `ccfr-ledger:${revEvRes.rows[0].id}`,
        JSON.stringify({ targetDocumentId: target.id, originalEventId: orig.id }),
      ]
    );

    return {
      creditBalance: updPoolRes.rows[0],
      targetDocument: updTargetRes.rows[0],
      reversalEvent: revEvRes.rows[0],
    };
  }

  /**
   * Request a refund from ONE isolated source: customer_credit OR unallocated_payment.
   */
  async function requestRefund(client, { sourceType, sourceId, amount, reason, idempotencyKey, actor = 'admin', mixedSourceIds = null }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw makeCrError('Refund reason is required', 400, 'REASON_REQUIRED');
    if (mixedSourceIds && Array.isArray(mixedSourceIds) && mixedSourceIds.length > 1) {
      throw makeCrError('Cannot combine multiple refund sources in one refund request', 409, 'REFUND_SOURCE_MISMATCH');
    }
    if (!['customer_credit', 'unallocated_payment'].includes(sourceType)) {
      throw makeCrError("sourceType must be 'customer_credit' or 'unallocated_payment'", 400, 'VALIDATION_ERROR');
    }
    const amt = round2(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw makeCrError('Refund amount must be greater than zero', 400, 'VALIDATION_ERROR');
    }

    if (sourceType === 'customer_credit') {
      const poolRes = await client.query(
        `SELECT * FROM public.customer_credit_balances WHERE id = $1 FOR UPDATE`,
        [sourceId]
      );
      const pool = poolRes.rows[0];
      if (!pool) {
        // Check if caller passed a paymentId under sourceType='customer_credit'
        const payCheck = await client.query(`SELECT id FROM public.payments WHERE id = $1 LIMIT 1`, [sourceId]);
        if (payCheck.rows[0]) {
          throw makeCrError('Payment ID supplied for customer_credit refund source', 409, 'REFUND_SOURCE_MISMATCH');
        }
        throw makeCrError('Customer credit pool not found', 404, 'CREDIT_NOT_FOUND');
      }

      const pol = await getPolicyConfig(client, 'refund_policy', pool.business_unit_id);
      if (!pol || !pol.is_configured) {
        throw makeCrError(
          'D-13 refund policy and approval thresholds are not configured by Owner.',
          409,
          'D13_REFUND_POLICY_UNCONFIRMED'
        );
      }

      if (amt > Number(pool.remaining_unapplied_credit) + 0.001) {
        throw makeCrError(
          `Refund amount (${amt}) exceeds available unapplied credit (${pool.remaining_unapplied_credit})`,
          409,
          'REFUND_EXCEEDS_AVAILABLE_CREDIT'
        );
      }

      const refundNumber = `REF-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const refRes = await client.query(
        `INSERT INTO public.refund_requests (
           refund_number, business_unit_id, customer_id, source_type, credit_balance_id, payment_id,
           amount, status, reason, requested_by, idempotency_key
         ) VALUES ($1, $2, $3, 'customer_credit', $4, NULL, $5, 'requested', $6, $7, $8)
         RETURNING *`,
        [refundNumber, pool.business_unit_id, pool.customer_id, pool.id, amt, cleanReason, actor, idempotencyKey || null]
      );
      const refundReq = refRes.rows[0];

      const updPoolRes = await client.query(
        `UPDATE public.customer_credit_balances
         SET credit_reserved_for_refund = credit_reserved_for_refund + $2,
             remaining_unapplied_credit = remaining_unapplied_credit - $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [pool.id, amt]
      );

      await client.query(
        `INSERT INTO public.customer_credit_events (
           business_unit_id, customer_id, credit_document_id, parent_document_id,
           credit_balance_id, event_type, amount, refund_request_id, actor, reason, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, 'credit_reserved_for_refund', $6, $7, $8, $9, $10)`,
        [
          pool.business_unit_id,
          pool.customer_id,
          pool.source_credit_document_id,
          pool.parent_document_id,
          pool.id,
          amt,
          refundReq.id,
          actor,
          cleanReason,
          `${idempotencyKey || refundReq.id}:reserve`,
        ]
      );

      if (repos?.auditLogs?.logChange) {
        await repos.auditLogs.logChange({
          entityType: 'refund_request',
          entityId: refundReq.id,
          action: 'REFUND_REQUESTED',
          changedBy: actor,
          afterState: { sourceType: 'customer_credit', creditBalanceId: pool.id, amount: amt },
        }, client);
      }

      return { refundRequest: refundReq, sourceBalance: updPoolRes.rows[0] };
    }

    // Source 2: unallocated_payment
    const payRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [sourceId]);
    const payment = payRes.rows[0];
    if (!payment) {
      const poolCheck = await client.query(`SELECT id FROM public.customer_credit_balances WHERE id = $1 LIMIT 1`, [sourceId]);
      if (poolCheck.rows[0]) {
        throw makeCrError('Customer credit pool ID supplied for unallocated_payment refund source', 409, 'REFUND_SOURCE_MISMATCH');
      }
      throw makeCrError('Payment not found', 404, 'PAYMENT_NOT_FOUND');
    }

    const pol = await getPolicyConfig(client, 'refund_policy', payment.business_unit_id);
    if (!pol || !pol.is_configured) {
      throw makeCrError(
        'D-13 refund policy and approval thresholds are not configured by Owner.',
        409,
        'D13_REFUND_POLICY_UNCONFIRMED'
      );
    }

    if (payment.verification_status !== 'confirmed') {
      throw makeCrError('Only confirmed payments can be refunded', 409, 'PAYMENT_NOT_CONFIRMED');
    }

    const allocAgg = await client.query(
      `SELECT COALESCE(SUM(allocated_amount), 0)::numeric AS alloc_total
       FROM public.payment_allocations WHERE payment_id = $1 AND status = 'active'`,
      [payment.id]
    );
    const refAgg = await client.query(
      `SELECT COALESCE(SUM(amount), 0)::numeric AS ref_locked
       FROM public.refund_requests
       WHERE source_type = 'unallocated_payment' AND payment_id = $1
         AND status IN ('requested', 'approved', 'processing', 'completed')`,
      [payment.id]
    );
    const unallocated = round2(Number(payment.amount) - Number(allocAgg.rows[0].alloc_total) - Number(refAgg.rows[0].ref_locked));
    if (amt > unallocated + 0.001) {
      throw makeCrError(
        `Refund amount (${amt}) exceeds unallocated payment balance (${unallocated})`,
        409,
        'REFUND_EXCEEDS_UNALLOCATED_PAYMENT'
      );
    }

    const refundNumber = `REF-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const refRes = await client.query(
      `INSERT INTO public.refund_requests (
         refund_number, business_unit_id, customer_id, source_type, credit_balance_id, payment_id,
         amount, status, reason, requested_by, idempotency_key
       ) VALUES ($1, $2, $3, 'unallocated_payment', NULL, $4, $5, 'requested', $6, $7, $8)
       RETURNING *`,
      [refundNumber, payment.business_unit_id, payment.customer_id, payment.id, amt, cleanReason, actor, idempotencyKey || null]
    );
    const refundReq = refRes.rows[0];

    const effRes = await client.query(`SELECT * FROM public.v_payments_effective WHERE id = $1 LIMIT 1`, [payment.id]);
    return { refundRequest: refundReq, sourceBalance: effRes.rows[0] };
  }

  async function decideRefund(client, { refundId, decision, reason = null, idempotencyKey, actor = 'admin', actorRole = 'superadmin' }) {
    const act = String(decision || '').toLowerCase().trim();
    if (!['approve', 'reject'].includes(act)) {
      throw makeCrError("decision must be 'approve' or 'reject'", 400, 'VALIDATION_ERROR');
    }
    if (act === 'reject' && (!reason || !String(reason).trim())) {
      throw makeCrError('Rejection reason is required', 400, 'REASON_REQUIRED');
    }

    const refRes = await client.query(`SELECT * FROM public.refund_requests WHERE id = $1 FOR UPDATE`, [refundId]);
    const rf = refRes.rows[0];
    if (!rf) throw makeCrError('Refund request not found', 404, 'NOT_FOUND');
    if (rf.status !== 'requested') {
      throw makeCrError(`Refund request in status '${rf.status}' cannot be ${act}d`, 409, 'INVALID_REFUND_STATE');
    }
    if (String(rf.requested_by) === String(actor)) {
      throw makeCrError('Self-approval of refund requests is forbidden', 403, 'SELF_APPROVAL_FORBIDDEN');
    }

    const pol = await getPolicyConfig(client, 'refund_policy', rf.business_unit_id);
    const maxThreshold = Number(pol?.policy_json?.maxThreshold ?? 0);
    if (act === 'approve' && actorRole !== 'superadmin') {
      if (!pol || !pol.is_configured || !Number.isFinite(maxThreshold) || maxThreshold <= 0 || Number(rf.amount) > maxThreshold) {
        throw makeCrError(
          'Refund approval exceeds configured D-13 threshold (fails closed until Owner configures threshold).',
          409,
          'D13_THRESHOLD_EXCEEDED'
        );
      }
    }

    const nextStatus = act === 'approve' ? 'approved' : 'rejected';
    const updRes = await client.query(
      `UPDATE public.refund_requests
       SET status = $2::varchar,
           approved_by = $3,
           approved_at = CURRENT_TIMESTAMP,
           failure_reason = CASE WHEN $2::varchar = 'rejected' THEN COALESCE($4, failure_reason) ELSE failure_reason END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [refundId, nextStatus, actor, reason ? String(reason).trim() : null]
    );

    if (rf.source_type === 'customer_credit' && rf.credit_balance_id) {
      const poolRes = await client.query(
        `SELECT * FROM public.customer_credit_balances WHERE id = $1 FOR UPDATE`,
        [rf.credit_balance_id]
      );
      const pool = poolRes.rows[0];
      if (act === 'reject') {
        await client.query(
          `UPDATE public.customer_credit_balances
           SET credit_reserved_for_refund = credit_reserved_for_refund - $2,
               remaining_unapplied_credit = remaining_unapplied_credit + $2,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [pool.id, Number(rf.amount)]
        );
      }
      await client.query(
        `INSERT INTO public.customer_credit_events (
           business_unit_id, customer_id, credit_document_id, parent_document_id,
           credit_balance_id, event_type, amount, refund_request_id, actor, reason, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          pool.business_unit_id,
          pool.customer_id,
          pool.source_credit_document_id,
          pool.parent_document_id,
          pool.id,
          act === 'approve' ? 'refund_approved' : 'refund_rejected',
          Number(rf.amount),
          rf.id,
          actor,
          reason ? String(reason).trim() : 'Approved',
          `${idempotencyKey || rf.id}:${nextStatus}`,
        ]
      );
    }

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'refund_request',
        entityId: rf.id,
        action: act === 'approve' ? 'REFUND_APPROVED' : 'REFUND_REJECTED',
        changedBy: actor,
        afterState: { status: nextStatus, reason: reason || null },
      }, client);
    }

    return { refundRequest: updRes.rows[0] };
  }

  async function executeRefund(client, { refundId, refundMode, payoutReference, executionDate = null, idempotencyKey, actor = 'admin' }) {
    if (!payoutReference || !String(payoutReference).trim()) {
      throw makeCrError('payoutReference is required', 400, 'VALIDATION_ERROR');
    }

    const refRes = await client.query(`SELECT * FROM public.refund_requests WHERE id = $1 FOR UPDATE`, [refundId]);
    const rf = refRes.rows[0];
    if (!rf) throw makeCrError('Refund request not found', 404, 'NOT_FOUND');
    if (rf.status !== 'approved') {
      throw makeCrError(`Refund must be 'approved' before execution (current: '${rf.status}')`, 409, 'INVALID_REFUND_STATE');
    }

    // Source 3 statutory advance check: if unallocated_payment has an active gst_receipt_voucher, require CA policy
    if (rf.source_type === 'unallocated_payment' && rf.payment_id) {
      const voucherRes = await client.query(
        `SELECT id FROM public.billing_documents
         WHERE payment_id = $1 AND doc_type = 'gst_receipt_voucher' AND document_status = 'issued'
         LIMIT 1`,
        [rf.payment_id]
      );
      if (voucherRes.rows[0]) {
        throw makeCrError(
          'Statutory GST Refund Voucher policy is required for refunding a GST Receipt Voucher advance (D-12).',
          409,
          'TAX_POLICY_INCOMPLETE'
        );
      }
    }

    const effDate = executionDate || operationalCalendarService.formatIstDate();
    const updRes = await client.query(
      `UPDATE public.refund_requests
       SET status = 'completed',
           refund_mode = $2,
           payout_reference = $3,
           execution_date = $4::date,
           processed_by = $5,
           completed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [refundId, refundMode || 'bank_transfer', String(payoutReference).trim(), effDate, actor]
    );

    if (rf.source_type === 'customer_credit' && rf.credit_balance_id) {
      const poolRes = await client.query(
        `SELECT * FROM public.customer_credit_balances WHERE id = $1 FOR UPDATE`,
        [rf.credit_balance_id]
      );
      const pool = poolRes.rows[0];
      await client.query(
        `UPDATE public.customer_credit_balances
         SET credit_reserved_for_refund = credit_reserved_for_refund - $2,
             credit_refunded_amount = credit_refunded_amount + $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [pool.id, Number(rf.amount)]
      );
      await client.query(
        `INSERT INTO public.customer_credit_events (
           business_unit_id, customer_id, credit_document_id, parent_document_id,
           credit_balance_id, event_type, amount, refund_request_id, actor, reason, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, 'refund_executed', $6, $7, $8, $9, $10)`,
        [
          pool.business_unit_id,
          pool.customer_id,
          pool.source_credit_document_id,
          pool.parent_document_id,
          pool.id,
          Number(rf.amount),
          rf.id,
          actor,
          `Payout ${payoutReference}`,
          `${idempotencyKey || rf.id}:executed`,
        ]
      );
    }

    const ledRes = await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key, metadata
       ) VALUES ($1, $2, $3, 'refund', $4, 'refund', 'debit', $5, $6::date, $7, $8, $9, $10::jsonb)
       RETURNING *`,
      [
        `REFEX-${rf.id.slice(0, 8)}-${Date.now()}`,
        rf.business_unit_id,
        rf.customer_id,
        rf.id,
        Number(rf.amount),
        effDate,
        actor,
        String(payoutReference).trim(),
        `refund-exec-ledger:${rf.id}`,
        JSON.stringify({ sourceType: rf.source_type, refundMode }),
      ]
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'refund_request',
        entityId: rf.id,
        action: 'REFUND_EXECUTED',
        changedBy: actor,
        afterState: { status: 'completed', payoutReference, amount: rf.amount },
      }, client);
    }

    return { refundRequest: updRes.rows[0], ledgerEntry: ledRes.rows[0] };
  }

  async function reverseRefund(client, { refundId, reason, payoutFailureReference = null, idempotencyKey, actor = 'admin' }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw makeCrError('Refund reversal reason is required', 400, 'REASON_REQUIRED');

    const refRes = await client.query(`SELECT * FROM public.refund_requests WHERE id = $1 FOR UPDATE`, [refundId]);
    const rf = refRes.rows[0];
    if (!rf) throw makeCrError('Refund request not found', 404, 'NOT_FOUND');

    const pol = await getPolicyConfig(client, 'refund_reversal_policy', rf.business_unit_id);
    if (!pol || !pol.is_configured || !pol.policy_json?.enabled) {
      throw makeCrError(
        'Refund execution reversal policy is not confirmed by CA/Owner.',
        409,
        'REFUND_REVERSAL_UNCONFIRMED'
      );
    }
    if (rf.status === 'reversed') {
      throw makeCrError('Refund is already reversed', 409, 'ALREADY_REVERSED');
    }
    if (rf.status !== 'completed') {
      throw makeCrError(`Only completed refunds can be reversed (current: '${rf.status}')`, 409, 'INVALID_REFUND_STATE');
    }

    const updRes = await client.query(
      `UPDATE public.refund_requests
       SET status = 'reversed',
           reversed_by = $2,
           reversed_at = CURRENT_TIMESTAMP,
           reversal_reason = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [refundId, actor, cleanReason]
    );

    let sourceBalance = null;
    if (rf.source_type === 'customer_credit' && rf.credit_balance_id) {
      const poolRes = await client.query(
        `SELECT * FROM public.customer_credit_balances WHERE id = $1 FOR UPDATE`,
        [rf.credit_balance_id]
      );
      const pool = poolRes.rows[0];
      const updPool = await client.query(
        `UPDATE public.customer_credit_balances
         SET credit_refunded_amount = credit_refunded_amount - $2,
             remaining_unapplied_credit = remaining_unapplied_credit + $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [pool.id, Number(rf.amount)]
      );
      sourceBalance = updPool.rows[0];
      await client.query(
        `INSERT INTO public.customer_credit_events (
           business_unit_id, customer_id, credit_document_id, parent_document_id,
           credit_balance_id, event_type, amount, refund_request_id, actor, reason, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, 'refund_execution_reversed', $6, $7, $8, $9, $10)`,
        [
          pool.business_unit_id,
          pool.customer_id,
          pool.source_credit_document_id,
          pool.parent_document_id,
          pool.id,
          Number(rf.amount),
          rf.id,
          actor,
          cleanReason,
          `${idempotencyKey || rf.id}:reversed`,
        ]
      );
    } else if (rf.payment_id) {
      const effRes = await client.query(`SELECT * FROM public.v_payments_effective WHERE id = $1 LIMIT 1`, [rf.payment_id]);
      sourceBalance = effRes.rows[0];
    }

    const ledRes = await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key, metadata
       ) VALUES ($1, $2, $3, 'refund', $4, 'refund_reversal', 'credit', $5, $6::date, $7, $8, $9, $10::jsonb)
       RETURNING *`,
      [
        `REFREV-${rf.id.slice(0, 8)}-${Date.now()}`,
        rf.business_unit_id,
        rf.customer_id,
        rf.id,
        Number(rf.amount),
        operationalCalendarService.formatIstDate(),
        actor,
        cleanReason,
        `refund-rev-ledger:${rf.id}`,
        JSON.stringify({ payoutFailureReference }),
      ]
    );

    return { refundRequest: updRes.rows[0], compensatingLedgerEntry: ledRes.rows[0], sourceBalance };
  }

  async function writeOffDocument(client, { documentId, amount = null, reason, idempotencyKey, actor = 'admin' }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw makeCrError('Write-off reason is required', 400, 'REASON_REQUIRED');

    const docRes = await client.query(`SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`, [documentId]);
    const doc = docRes.rows[0];
    if (!doc) throw makeCrError('Document not found', 404, 'DOCUMENT_NOT_FOUND');

    const pol = await getPolicyConfig(client, 'write_off_policy', doc.business_unit_id);
    if (!pol || !pol.is_configured || !pol.policy_json?.enabled) {
      throw makeCrError(
        'Write-off policy is not configured by Owner/Accountant.',
        409,
        'WRITE_OFF_POLICY_UNCONFIRMED'
      );
    }

    if (doc.document_status !== 'issued') {
      throw makeCrError(`Only issued documents can be written off (current: '${doc.document_status}')`, 409, 'INVALID_DOCUMENT_STATE');
    }
    const amt = amount !== null && amount !== undefined ? round2(amount) : Number(doc.outstanding_balance);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw makeCrError('Write-off amount must be greater than zero', 400, 'VALIDATION_ERROR');
    }
    if (amt > Number(doc.outstanding_balance) + 0.001) {
      throw makeCrError('Write-off amount exceeds document outstanding balance', 409, 'EXCEEDS_DOCUMENT_OUTSTANDING');
    }

    const today = operationalCalendarService.formatIstDate();
    const ledRes = await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, city_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key
       ) VALUES ($1, $2, $3, $4, 'write_off', $5, 'write_off', 'credit', $6, $7::date, $8, $9, $10)
       RETURNING *`,
      [
        `WO-${doc.id.slice(0, 8)}-${Date.now()}`,
        doc.business_unit_id,
        doc.city_id,
        doc.customer_id,
        doc.id,
        amt,
        today,
        actor,
        cleanReason,
        idempotencyKey ? `wo-ledger:${idempotencyKey}` : `wo-ledger:${doc.id}-${Date.now()}`,
      ]
    );

    const woRes = await client.query(
      `INSERT INTO public.write_off_records (
         business_unit_id, customer_id, invoice_id, amount, reason, ledger_entry_id, approved_by, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [doc.business_unit_id, doc.customer_id, doc.id, amt, cleanReason, ledRes.rows[0].id, actor, idempotencyKey || null]
    );

    const newOut = round2(Number(doc.outstanding_balance) - amt);
    const newWo = round2(Number(doc.written_off_amount) + amt);
    const nextStatus = deriveSettlementStatusAfterChange({
      ...doc,
      written_off_amount: newWo,
      outstanding_balance: newOut,
    });

    const updDoc = await client.query(
      `UPDATE public.billing_documents
       SET written_off_amount = $2,
           outstanding_balance = $3,
           settlement_status = $4
       WHERE id = $1
       RETURNING *`,
      [doc.id, newWo, newOut, nextStatus]
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: doc.id,
        action: 'BILLING_DOCUMENT_WRITTEN_OFF',
        changedBy: actor,
        afterState: { writeOffAmount: amt, reason: cleanReason, outstandingBalance: newOut },
      }, client);
    }

    return { writeOffRecord: woRes.rows[0], document: updDoc.rows[0], ledgerEntry: ledRes.rows[0] };
  }

  /**
   * Synchronous 1:1 projection of a confirmed payment into billing_documents as payment_receipt.
   * Executes inside the exact same transaction as payment creation/verification.
   */
  async function projectPaymentReceipt(client, paymentRow, actor = 'admin') {
    const existing = await client.query(
      `SELECT * FROM public.billing_documents
       WHERE payment_id = $1 AND doc_type = 'payment_receipt'
       LIMIT 1`,
      [paymentRow.id]
    );
    if (existing.rows[0]) {
      throw makeCrError(
        `Payment receipt already projected for payment ${paymentRow.id}`,
        409,
        'DUPLICATE_PAYMENT_RECEIPT'
      );
    }

    const pDate = paymentRow.payment_date
      ? normalizeIsoDateOnly(paymentRow.payment_date)
      : operationalCalendarService.formatIstDate();
    const fy = getIndianFinancialYear(pDate);

    const buRes = await client.query(`SELECT * FROM public.business_units WHERE id = $1 LIMIT 1`, [paymentRow.business_unit_id]);
    const custRes = await client.query(`SELECT * FROM public.customers WHERE id = $1 LIMIT 1`, [paymentRow.customer_id]);
    const raRes = await client.query(`SELECT * FROM public.receiving_accounts WHERE id = $1 LIMIT 1`, [paymentRow.receiving_account_id]);
    const bu = buRes.rows[0] || {};
    const cust = custRes.rows[0] || {};
    const ra = raRes.rows[0] || {};

    const sellerSnapshot = {
      legal_business_name: bu.legal_entity_name || bu.name || 'CWP Detailers & Motors',
      trade_name: bu.name || 'CWP',
      registered_address: bu.city ? `${bu.city}, ${bu.state_name || ''}` : '',
      gstin: null,
      state_name: bu.state_name || '',
      state_code: bu.state_code || '',
    };

    const immutableSnapshot = {
      documentNumber: paymentRow.receipt_number,
      financialYear: fy,
      docType: 'payment_receipt',
      issueDate: pDate,
      paymentId: paymentRow.id,
      paymentMode: paymentRow.payment_mode,
      receivingAccountId: paymentRow.receiving_account_id,
      receivingAccountName: ra.name || null,
      referenceNo: paymentRow.reference_no || null,
      amount: Number(paymentRow.amount),
      sellerSnapshot,
      buyerSnapshot: {
        customerId: cust.id,
        customerCode: cust.customer_code,
        name: cust.name,
        phone: cust.phone,
      },
      issuedAt: new Date().toISOString(),
    };

    const insRes = await client.query(
      `INSERT INTO public.billing_documents (
         document_number, financial_year, doc_type, billing_trigger, document_status, settlement_status,
         numbering_scope_id, series_id, business_unit_id, customer_id, booking_id, payment_id,
         subtotal, total_amount, outstanding_balance, issue_date, due_date,
         customer_notes, seller_snapshot, tax_treatment, template_key, paper_size_default,
         immutable_snapshot, version, created_by, issued_by, issued_at
       ) VALUES (
         $1, $2, 'payment_receipt', 'one_time', 'issued', 'not_applicable',
         $3, NULL, $3, $4, $5, $6,
         $7, $7, 0, $8::date, $8::date,
         NULL, $9::jsonb, 'not_applicable', 'payment_receipt', 'A5',
         $10::jsonb, 1, $11, $11, CURRENT_TIMESTAMP
       ) RETURNING *`,
      [
        paymentRow.receipt_number,
        fy,
        paymentRow.business_unit_id,
        paymentRow.customer_id,
        paymentRow.booking_id || null,
        paymentRow.id,
        Number(paymentRow.amount),
        pDate,
        JSON.stringify(sellerSnapshot),
        JSON.stringify(immutableSnapshot),
        actor,
      ]
    );

    return insRes.rows[0];
  }

  /**
   * Allocates a confirmed payment to one or multiple billing documents (v2.3 locking & invariants).
   */
  async function allocatePaymentToDocuments(client, { paymentId, allocations = [], idempotencyKey = null, actor = 'admin', scope = null }) {
    if (!Array.isArray(allocations) || allocations.length === 0) {
      throw makeCrError('allocations array is required', 400, 'VALIDATION_ERROR');
    }

    const seenDocIds = new Set();
    for (const a of allocations) {
      const docId = a && (a.documentId || a.invoiceId || a.document_id || a.invoice_id);
      if (docId) {
        if (seenDocIds.has(String(docId))) {
          throw makeCrError(`Duplicate documentId '${docId}' in allocation request`, 400, 'DUPLICATE_DOCUMENT_IN_REQUEST');
        }
        seenDocIds.add(String(docId));
      }
    }

    // Lock payments row FIRST
    const pRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [paymentId]);
    const payment = pRes.rows[0];
    if (!payment) throw makeCrError('Payment not found', 404, 'NOT_FOUND');
    if (scope && !scope.isSuperadmin) {
      if (!payment.business_unit_id) {
        throw makeCrError('Forbidden: Payment is outside assigned business unit scope', 403, 'CROSS_BU_DENIED');
      }
      orgScopeService.assertBusinessUnitAccess(scope, payment.business_unit_id);
    }
    if (payment.verification_status !== 'confirmed') {
      throw makeCrError('Only confirmed payments can be allocated', 409, 'PAYMENT_NOT_CONFIRMED');
    }

    const lockedAllocs = await client.query(
      `SELECT id, allocated_amount FROM public.payment_allocations WHERE payment_id = $1 AND status = 'active' ORDER BY id FOR UPDATE`,
      [paymentId]
    );
    const alreadyAllocated = lockedAllocs.rows.reduce((s, r) => s + Number(r.allocated_amount || 0), 0);

    const refLockedRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0)::numeric AS ref_locked
       FROM public.refund_requests
       WHERE source_type = 'unallocated_payment' AND payment_id = $1
         AND status IN ('requested', 'approved', 'processing', 'completed')`,
      [paymentId]
    );
    const refundLocked = Number(refLockedRes.rows[0]?.ref_locked || 0);
    const availableUnallocated = round2(Number(payment.amount) - alreadyAllocated - refundLocked);

    const normalizedItems = normalizeAllocationItems(
      allocations.map((a) => ({
        ...a,
        invoiceId: a.documentId || a.invoiceId || a.document_id || a.invoice_id || null,
      })),
      payment
    );

    const requestedTotal = round2(normalizedItems.reduce((s, i) => s + i.amt, 0));
    if (requestedTotal > availableUnallocated + 0.001) {
      throw makeCrError(
        `Requested allocation (${requestedTotal}) exceeds unallocated payment balance (${availableUnallocated})`,
        409,
        'INSUFFICIENT_UNALLOCATED_BALANCE'
      );
    }

    // Lock target contracts -> bookings -> billing_documents ordered by id ASC
    const { contractMap, bookingMap, invoiceMap: docMap } = await lockAndValidateAllocationTargets(client, {
      payment,
      items: normalizedItems,
    });

    // Defense-in-depth: verify every destination entity belongs to actor scope & payment BU
    if (scope && !scope.isSuperadmin) {
      for (const item of normalizedItems) {
        const doc = item.invoiceId ? docMap.get(String(item.invoiceId)) : null;
        const booking = item.bookingId ? bookingMap.get(String(item.bookingId)) : null;
        const contract = item.contractId ? contractMap.get(String(item.contractId)) : null;
        for (const [label, target] of [['document', doc], ['booking', booking], ['contract', contract]]) {
          if (target) {
            if (!target.business_unit_id || String(target.business_unit_id) !== String(payment.business_unit_id)) {
              throw makeCrError(`Business unit mismatch between payment and ${label}`, 403, 'CROSS_BU_DENIED');
            }
            orgScopeService.assertBusinessUnitAccess(scope, target.business_unit_id);
          }
        }
      }
    }

    for (const item of normalizedItems) {
      if (item.invoiceId) {
        const doc = docMap.get(String(item.invoiceId));
        if (!doc || doc.document_status !== 'issued') {
          throw makeCrError('Target document must be issued', 409, 'INVALID_DOCUMENT_STATE');
        }
        if (['credit_note', 'payment_receipt', 'gst_receipt_voucher', 'gst_refund_voucher'].includes(doc.doc_type)
            || (doc.doc_type === 'commercial_adjustment_note' && doc.adjustment_direction === 'credit')) {
          throw makeCrError(`Document type '${doc.doc_type}' cannot receive payment allocations`, 409, 'INVALID_DOCUMENT_STATE');
        }
        if (doc.currency_code && payment.currency_code && doc.currency_code !== payment.currency_code) {
          throw makeCrError('Currency mismatch between payment and target document', 409, 'CURRENCY_MISMATCH');
        }
        if (item.amt > Number(doc.outstanding_balance) + 0.001) {
          throw makeCrError('Allocation exceeds document outstanding balance', 409, 'EXCEEDS_DOCUMENT_OUTSTANDING');
        }
      }
    }

    const createdAllocs = [];
    const updatedDocuments = [];

    for (const item of normalizedItems) {
      const doc = item.invoiceId ? docMap.get(String(item.invoiceId)) : null;
      const booking = item.bookingId ? bookingMap.get(String(item.bookingId)) : null;
      const contract = item.contractId ? contractMap.get(String(item.contractId)) : null;

      if (doc) {
        const newAlloc = round2(Number(doc.allocated_amount) + item.amt);
        const newOut = round2(Number(doc.outstanding_balance) - item.amt);
        const nextStatus = deriveSettlementStatusAfterChange({
          ...doc,
          allocated_amount: newAlloc,
          outstanding_balance: newOut,
        });
        const upd = await client.query(
          `UPDATE public.billing_documents
           SET allocated_amount = $2,
               outstanding_balance = $3,
               settlement_status = $4
           WHERE id = $1
           RETURNING *`,
          [doc.id, newAlloc, newOut, nextStatus]
        );
        doc.allocated_amount = newAlloc;
        doc.outstanding_balance = newOut;
        updatedDocuments.push(upd.rows[0]);
      }

      const paRes = await client.query(
        `INSERT INTO public.payment_allocations (
           payment_id, booking_id, invoice_id, contract_id, allocated_amount, status, allocated_by
         ) VALUES ($1, $2, $3, $4, $5, 'active', $6)
         RETURNING *`,
        [paymentId, item.bookingId || null, item.invoiceId || null, item.contractId || null, item.amt, actor]
      );
      const allocRow = paRes.rows[0];
      createdAllocs.push(allocRow);

      if (item.bookingId && repos?.payments?.recalculateBookingPaymentSummary) {
        await repos.payments.recalculateBookingPaymentSummary(item.bookingId, client);
      }

      await client.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, city_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, 'payment_allocation', 'credit', $7, $8::date, $9, $10, $11, $12::jsonb)`,
        [
          `PALL-${allocRow.id.slice(0, 8)}-${Date.now()}`,
          payment.business_unit_id,
          booking?.city_id || doc?.city_id || contract?.city_id || null,
          payment.customer_id,
          item.invoiceId ? 'invoice' : (item.contractId ? 'contract' : 'booking'),
          item.invoiceId || item.contractId || item.bookingId,
          item.amt,
          operationalCalendarService.formatIstDate(),
          actor,
          payment.receipt_number,
          `alloc-ledger:${allocRow.id}`,
          JSON.stringify({ paymentId, allocationId: allocRow.id, documentId: item.invoiceId || null }),
        ]
      );
    }

    const effPayRes = await client.query(`SELECT * FROM public.v_payments_effective WHERE id = $1 LIMIT 1`, [paymentId]);
    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'payment',
        entityId: paymentId,
        action: 'PAYMENT_ALLOCATED',
        changedBy: actor,
        afterState: { allocationsCount: createdAllocs.length, totalAllocated: requestedTotal },
      }, client);
    }

    return { payment: effPayRes.rows[0], allocations: createdAllocs, updatedDocuments };
  }

  /**
   * Reverses an active payment allocation while preserving original payment & allocation rows
   * and leaving any excess customer credit untouched (fail-closed / manual reapplication unless policy configured).
   */
  async function reverseAllocationV23(client, { allocationId, reason, actor = 'admin', scope = null }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw makeCrError('Reversal reason is required', 400, 'REASON_REQUIRED');

    const lookupRes = await client.query(`SELECT id, payment_id FROM public.payment_allocations WHERE id = $1 LIMIT 1`, [allocationId]);
    const lookup = lookupRes.rows[0];
    if (!lookup) throw makeCrError('Allocation not found', 404, 'NOT_FOUND');

    const pRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [lookup.payment_id]);
    const payment = pRes.rows[0];
    if (!payment) throw makeCrError('Payment not found', 404, 'NOT_FOUND');
    if (scope && !scope.isSuperadmin) orgScopeService.assertBusinessUnitAccess(scope, payment.business_unit_id);

    const aRes = await client.query(`SELECT * FROM public.payment_allocations WHERE id = $1 FOR UPDATE`, [allocationId]);
    const alloc = aRes.rows[0];
    if (!alloc) throw makeCrError('Allocation not found', 404, 'NOT_FOUND');
    if (alloc.status !== 'active') {
      throw makeCrError('Allocation is already reversed', 409, 'ALREADY_REVERSED');
    }

    await lockAllocationTargetsForReversal(client, [alloc]);

    const revRes = await client.query(
      `UPDATE public.payment_allocations
       SET status = 'reversed', reversed_by = $2, reversed_at = CURRENT_TIMESTAMP, reversal_reason = $3
       WHERE id = $1 AND status = 'active'
       RETURNING *`,
      [allocationId, actor, cleanReason]
    );

    let updatedDoc = null;
    if (alloc.invoice_id) {
      const docRes = await client.query(`SELECT * FROM public.billing_documents WHERE id = $1`, [alloc.invoice_id]);
      const doc = docRes.rows[0];
      if (doc) {
        const amt = Number(alloc.allocated_amount);
        const newAlloc = round2(Math.max(0, Number(doc.allocated_amount) - amt));
        const newOut = round2(Number(doc.outstanding_balance) + amt);
        const nextStatus = deriveSettlementStatusAfterChange({
          ...doc,
          allocated_amount: newAlloc,
          outstanding_balance: newOut,
        });
        const updDoc = await client.query(
          `UPDATE public.billing_documents
           SET allocated_amount = $2,
               outstanding_balance = $3,
               settlement_status = $4
           WHERE id = $1
           RETURNING *`,
          [doc.id, newAlloc, newOut, nextStatus]
        );
        updatedDoc = updDoc.rows[0];
      }
    }

    const affectedBookingId = alloc.booking_id || updatedDoc?.booking_id;
    if (affectedBookingId && repos?.payments?.recalculateBookingPaymentSummary) {
      await repos.payments.recalculateBookingPaymentSummary(affectedBookingId, client);
    }

    await client.query(
      `INSERT INTO public.financial_ledger_entries (
         transaction_ref, business_unit_id, customer_id,
         source_document_type, source_document_id, entry_type, direction,
         amount, effective_date, actor, audit_ref, idempotency_key, metadata
       ) VALUES ($1, $2, $3, 'payment', $4, 'allocation_reversal', 'debit', $5, $6::date, $7, $8, $9, $10::jsonb)`,
      [
        `AREV-${allocationId.slice(0, 8)}-${Date.now()}`,
        payment.business_unit_id,
        payment.customer_id,
        payment.id,
        Number(alloc.allocated_amount),
        operationalCalendarService.formatIstDate(),
        actor,
        cleanReason,
        `alloc-rev:${allocationId}`,
        JSON.stringify({ allocationId, documentId: alloc.invoice_id || null }),
      ]
    );

    const effPayRes = await client.query(`SELECT * FROM public.v_payments_effective WHERE id = $1 LIMIT 1`, [payment.id]);
    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'payment_allocation',
        entityId: allocationId,
        action: 'PAYMENT_ALLOCATION_REVERSED',
        changedBy: actor,
        afterState: { reason: cleanReason, amount: alloc.allocated_amount },
      }, client);
    }

    return { reversal: revRes.rows[0], payment: effPayRes.rows[0], updatedDocument: updatedDoc };
  }

  async function reverseOrCorrectPayment(client, {
    paymentId,
    eventType,
    effectiveReceivingAccountId = null,
    effectivePaymentDate = null,
    reason,
    idempotencyKey = null,
    actor = 'admin',
  }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw makeCrError('Correction/reversal reason is required', 400, 'REASON_REQUIRED');
    const validTypes = [
      'false_confirmation_reversal',
      'bank_upi_bounce',
      'data_entry_reversal',
      'account_reclassification',
      'date_correction',
    ];
    if (!validTypes.includes(eventType)) {
      throw makeCrError(`Invalid eventType '${eventType}'`, 400, 'VALIDATION_ERROR');
    }

    const pRes = await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [paymentId]);
    const payment = pRes.rows[0];
    if (!payment) throw makeCrError('Payment not found', 404, 'NOT_FOUND');

    const isReversal = ['false_confirmation_reversal', 'bank_upi_bounce', 'data_entry_reversal'].includes(eventType);

    if (payment.verification_status !== 'confirmed') {
      throw makeCrError(
        `Only confirmed payments can be reversed/corrected (current: '${payment.verification_status}')`,
        409,
        'INVALID_PAYMENT_STATE'
      );
    }

    if (isReversal) {
      const activeAllocRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM public.payment_allocations WHERE payment_id = $1 AND status = 'active'`,
        [paymentId]
      );
      if (Number(activeAllocRes.rows[0]?.cnt || 0) > 0) {
        throw makeCrError(
          'Active payment allocations exist. Reverse all allocations before reversing the payment.',
          409,
          'ACTIVE_ALLOCATIONS_EXIST'
        );
      }
      const refundRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM public.refund_requests
         WHERE payment_id = $1 AND source_type = 'unallocated_payment'
           AND status IN ('requested', 'approved', 'processing', 'completed')`,
        [paymentId]
      );
      if (Number(refundRes.rows[0]?.cnt || 0) > 0) {
        throw makeCrError(
          'Resolve the payment refund before reversing this payment.',
          409,
          'PAYMENT_REFUND_EXISTS'
        );
      }
    }

    if (effectiveReceivingAccountId) {
      const raRes = await client.query(
        `SELECT id, business_unit_id, is_active FROM public.receiving_accounts WHERE id = $1 LIMIT 1`,
        [effectiveReceivingAccountId]
      );
      const ra = raRes.rows[0];
      if (!ra || !ra.is_active || String(ra.business_unit_id) !== String(payment.business_unit_id)) {
        throw makeCrError('Valid active receiving account in same BU is required', 409, 'INACTIVE_RECEIVING_ACCOUNT');
      }
    }

    const corrRes = await client.query(
      `INSERT INTO public.payment_correction_events (
         payment_id, event_type, effective_receiving_account_id, effective_payment_date, reason, actor, idempotency_key
       ) VALUES ($1, $2, $3, $4::date, $5, $6, NULL)
       RETURNING *`,
      [paymentId, eventType, effectiveReceivingAccountId || null, effectivePaymentDate || null, cleanReason, actor]
    );
    const correctionEvent = corrRes.rows[0];

    let updatedPayment = payment;
    if (isReversal) {
      const updP = await client.query(
        `UPDATE public.payments SET verification_status = 'reversed' WHERE id = $1 RETURNING *`,
        [paymentId]
      );
      updatedPayment = updP.rows[0];

      await client.query(
        `INSERT INTO public.financial_ledger_entries (
           transaction_ref, business_unit_id, customer_id,
           source_document_type, source_document_id, entry_type, direction,
           amount, effective_date, actor, audit_ref, idempotency_key, metadata
         ) VALUES ($1, $2, $3, 'payment', $4, 'adjustment', 'debit', $5, $6::date, $7, $8, $9, $10::jsonb)`,
        [
          `PREV-${paymentId.slice(0, 8)}-${Date.now()}`,
          payment.business_unit_id,
          payment.customer_id,
          paymentId,
          Number(payment.amount),
          operationalCalendarService.formatIstDate(),
          actor,
          cleanReason,
          `pay-rev-ledger:${paymentId}`,
          JSON.stringify({ eventType }),
        ]
      );
    }

    const effRes = await client.query(`SELECT * FROM public.v_payments_effective WHERE id = $1 LIMIT 1`, [paymentId]);
    const rcptRes = await client.query(
      `SELECT * FROM public.billing_documents WHERE payment_id = $1 AND doc_type = 'payment_receipt' LIMIT 1`,
      [paymentId]
    );

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'payment',
        entityId: paymentId,
        action: isReversal ? 'PAYMENT_REVERSED' : 'PAYMENT_CORRECTED',
        changedBy: actor,
        afterState: { eventType, reason: cleanReason, effectiveReceivingAccountId, effectivePaymentDate },
      }, client);
    }

    return {
      payment: updatedPayment,
      correctionEvent,
      effectiveProjection: effRes.rows[0],
      receiptDocument: rcptRes.rows[0] || null,
    };
  }

  return {
    getPolicyConfig,
    listCustomerCredits,
    getCustomerCreditEvents,
    applyCreditToOtherDoc,
    reapplyCreditToParent,
    reverseCreditApplication,
    requestRefund,
    decideRefund,
    executeRefund,
    reverseRefund,
    writeOffDocument,
    projectPaymentReceipt,
    allocatePaymentToDocuments,
    reverseAllocationV23,
    reverseOrCorrectPayment,
  };
}

module.exports = {
  deriveSettlementStatusAfterChange,
  createCreditAndRefundService,
};

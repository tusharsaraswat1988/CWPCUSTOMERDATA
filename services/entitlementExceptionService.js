/**
 * Canonical Admin Entitlement Exception Service
 *
 * Supports genuine operational exceptions involving unused entitlements from
 * expired package periods (e.g., Foam Wash, Detailing, Add-on, Solar AMC visits).
 *
 * Two explicit operations:
 *   1. 'schedule_pending'  -> expired_qty - 1, reserved_qty + 1, creates pending service_job
 *   2. 'record_completed'  -> expired_qty - 1, consumed_qty + 1, creates completed historical service_job
 *
 * Safety & Accounting Invariants:
 *   - NEVER reactivates the expired contract or alters valid_to.
 *   - NEVER carries forward expired credits into current/future periods.
 *   - NEVER touches current-period active entitlement balances.
 *   - NEVER creates invoices, payments, or receivables (payment_status = 'package_covered').
 *   - NEVER fabricates GPS, live-camera flags, timestamps, or proof photos.
 *   - Maintains exact balance invariant:
 *     remaining_qty = purchased_qty + adjusted_qty - reserved_qty - consumed_qty - expired_qty - refunded_qty
 *     (remaining_qty stays 0 so expired credit NEVER becomes available to ordinary booking!)
 *   - Transactional FOR UPDATE locking + advisory-lock idempotency + immutable ledger & audit trail.
 *   - Safe reversal restores credits strictly back to expired_qty (never to remaining_qty).
 */
'use strict';

const defaultDb = require('../db');
const { createMultiAssetPackageService } = require('./multiAssetPackageService');

const ALLOWED_EXCEPTION_KINDS = new Set([
  'wash_credit',
  'detailing_visit',
  'addon_credit',
  'solar_visit',
  'custom',
]);

function createExceptionError(message, statusCode = 409, code = 'ENTITLEMENT_EXCEPTION_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function toIstYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(val);
  }
  return String(val).slice(0, 10);
}

function resolveServiceCategoryFromEntitlement(ea) {
  const kind = String(ea?.entitlement_kind || '').toLowerCase();
  const cat = String(ea?.service_category || '').toLowerCase();
  if (kind === 'solar_visit' || cat === 'solar' || cat === 'solar_cleaning') return 'solar';
  if (kind === 'detailing_visit' || cat === 'detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') return 'detailing';
  return 'car_wash';
}

function createEntitlementExceptionService({ db = defaultDb } = {}) {
  const multiAssetSvc = createMultiAssetPackageService({ db });

  /**
   * Lists expired entitlement accounts that have unconsumed expired credits
   * eligible for an Admin-authorized previous-period exception.
   */
  async function listExpiredPeriodExceptions({ customerId, client = null } = {}) {
    const runner = client || db;
    const todayIst = toIstYmd(new Date());
    const res = await runner.query(
      `SELECT ea.*,
              s.name AS service_name,
              s.category AS service_category,
              s.duration_minutes,
              ps.sale_reference,
              ps.package_id,
              p.name AS package_name,
              cnt.contract_number,
              cnt.status AS contract_status,
              cnt.start_date AS contract_start_date,
              cnt.end_date AS contract_end_date,
              cnt.asset_sharing_mode,
              v.registration_no AS vehicle_registration_no,
              si.site_label AS solar_site_label,
              GREATEST(0, (ea.purchased_qty + ea.adjusted_qty - ea.consumed_qty - ea.reserved_qty - ea.refunded_qty))::int AS unconsumed_total,
              CASE
                WHEN ea.expired_qty > 0 THEN ea.expired_qty
                WHEN (ea.status = 'expired' OR (ea.valid_to IS NOT NULL AND (ea.valid_to AT TIME ZONE 'Asia/Kolkata')::date < $2::date))
                  THEN GREATEST(0, ea.purchased_qty + ea.adjusted_qty - ea.consumed_qty - ea.reserved_qty - ea.refunded_qty)
                ELSE 0
              END::int AS exception_eligible_qty
       FROM public.entitlement_accounts ea
       LEFT JOIN public.services s ON s.id = ea.service_id
       LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
       LEFT JOIN public.packages p ON p.id = ps.package_id
       LEFT JOIN public.contracts cnt ON cnt.id = ea.contract_id
       LEFT JOIN public.vehicles v ON v.id = COALESCE(ea.vehicle_id, ea.asset_id) AND ea.contract_id IS NULL OR (v.id = ea.vehicle_id)
       LEFT JOIN public.solar_installations si ON si.id = ea.asset_id AND ea.entitlement_kind = 'solar_visit'
       WHERE ea.customer_id = $1
         AND ea.entitlement_kind <> 'dcc_daily'
         AND ea.status <> 'cancelled'
         AND (
           ea.expired_qty > 0
           OR ea.status = 'expired'
           OR (ea.valid_to IS NOT NULL AND (ea.valid_to AT TIME ZONE 'Asia/Kolkata')::date < $2::date)
         )
       ORDER BY COALESCE(ea.valid_to, ea.created_at) DESC, ea.created_at DESC`,
      [customerId, todayIst]
    );

    const out = [];
    for (const row of res.rows) {
      if (Number(row.exception_eligible_qty || 0) <= 0) continue;
      const eligibleAssetIds = await multiAssetSvc.getEligibleAssetIdsForEntitlement(row, { client: runner });
      out.push({
        id: row.id,
        entitlement_account_id: row.id,
        contract_id: row.contract_id,
        contract_number: row.contract_number || null,
        contract_status: row.contract_status || null,
        package_name: row.package_name || row.service_name || 'Package',
        service_id: row.service_id,
        service_name: row.service_name || 'Service',
        service_category: row.service_category || resolveServiceCategoryFromEntitlement(row),
        entitlement_kind: row.entitlement_kind,
        cycle_number: Number(row.cycle_number || 1),
        valid_from: row.valid_from,
        valid_to: row.valid_to,
        purchased_qty: Number(row.purchased_qty || 0),
        consumed_qty: Number(row.consumed_qty || 0),
        reserved_qty: Number(row.reserved_qty || 0),
        expired_qty: Number(row.expired_qty || 0),
        remaining_qty: Number(row.remaining_qty || 0),
        exception_eligible_qty: Number(row.exception_eligible_qty || 0),
        status: row.status,
        asset_sharing_mode: row.asset_sharing_mode || 'single',
        vehicle_id: row.vehicle_id || null,
        vehicle_registration_no: row.vehicle_registration_no || null,
        solar_site_label: row.solar_site_label || null,
        location_id: row.location_id || null,
        eligible_asset_ids: eligibleAssetIds,
      });
    }
    return out;
  }

  /**
   * Executes an Admin-authorized previous-period entitlement exception.
   */
  async function executeEntitlementException({
    entitlementAccountId,
    operation, // 'schedule_pending' | 'record_completed'
    assetType = null,
    assetId = null,
    locationId = null,
    actualServiceDate,
    scheduledTime = null,
    staffId = null,
    reason,
    remarks = null,
    idempotencyKey,
    actor = 'admin',
    approvalRef = null,
    assertScope = null,
  }) {
    if (!['schedule_pending', 'record_completed'].includes(operation)) {
      throw createExceptionError('operation must be schedule_pending or record_completed', 400, 'INVALID_OPERATION');
    }
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) {
      throw createExceptionError('A clear exception reason (at least 5 characters) is required', 400, 'REASON_REQUIRED');
    }
    const serviceDate = toIstYmd(actualServiceDate);
    if (!serviceDate || !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
      throw createExceptionError('Valid actualServiceDate (YYYY-MM-DD) is required', 400, 'INVALID_SERVICE_DATE');
    }
    const todayIst = toIstYmd(new Date());
    if (operation === 'record_completed' && serviceDate > todayIst) {
      throw createExceptionError('Completed service date cannot be in the future', 400, 'FUTURE_DATE_NOT_ALLOWED');
    }
    if (operation === 'schedule_pending' && serviceDate < todayIst) {
      throw createExceptionError('Scheduled pending service date must be today or later', 400, 'PAST_DATE_NOT_ALLOWED');
    }
    if (!staffId && operation === 'record_completed') {
      throw createExceptionError('Actual executing staff member is required when recording a completed service', 400, 'STAFF_REQUIRED');
    }
    const idemKey = String(idempotencyKey || '').trim();
    if (!idemKey) {
      throw createExceptionError('Idempotency key is required for entitlement exception operations', 400, 'IDEMPOTENCY_KEY_REQUIRED');
    }

    return db.withTransaction(async (client) => {
      // Advisory lock guarantees idempotency across concurrent retries
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`cwp:ent-exc:${idemKey}`]);

      // Replay check on canonical ledger
      const dupLedger = await client.query(
        `SELECT * FROM public.entitlement_ledger WHERE idempotency_key = $1 LIMIT 1`,
        [`exc:${idemKey}`]
      );
      if (dupLedger.rows[0]) {
        const prevJobRes = dupLedger.rows[0].reference_id
          ? await client.query(`SELECT * FROM public.service_jobs WHERE id = $1 LIMIT 1`, [dupLedger.rows[0].reference_id])
          : { rows: [] };
        const prevAccRes = await client.query(`SELECT * FROM public.entitlement_accounts WHERE id = $1 LIMIT 1`, [entitlementAccountId]);
        return {
          idempotentReplay: true,
          operation,
          serviceJob: prevJobRes.rows[0] || null,
          entitlementAccount: prevAccRes.rows[0] || null,
          ledgerEntry: dupLedger.rows[0],
        };
      }

      // Lock entitlement account FOR UPDATE to prevent concurrent overconsumption
      const eaRes = await client.query(
        `SELECT ea.*,
                s.name AS service_name,
                s.category AS service_category,
                ps.sale_reference,
                ps.location_id AS snapshot_location_id,
                c.business_unit_id AS cust_bu_id,
                c.city_id AS cust_city_id
         FROM public.entitlement_accounts ea
         JOIN public.customers c ON c.id = ea.customer_id
         LEFT JOIN public.services s ON s.id = ea.service_id
         LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
         WHERE ea.id = $1
         FOR UPDATE OF ea`,
        [entitlementAccountId]
      );
      const ea = eaRes.rows[0];
      if (!ea) {
        throw createExceptionError('Entitlement account not found', 404, 'ENTITLEMENT_NOT_FOUND');
      }
      if (typeof assertScope === 'function') {
        assertScope({
          business_unit_id: ea.business_unit_id || ea.cust_bu_id || null,
          city_id: ea.city_id || ea.cust_city_id || null,
          customer_id: ea.customer_id,
        });
      }

      if (!ALLOWED_EXCEPTION_KINDS.has(String(ea.entitlement_kind || '').toLowerCase())) {
        throw createExceptionError(
          `Entitlement kind '${ea.entitlement_kind}' does not support previous-period service exceptions (recurring daily cleaning cannot be booked here).`,
          400,
          'UNSUPPORTED_ENTITLEMENT_KIND'
        );
      }

      // Must actually be an expired period (never bypass active-period ordinary booking)
      const validFromYmd = toIstYmd(ea.valid_from);
      const validToYmd = toIstYmd(ea.valid_to);
      const isPeriodExpired =
        ea.status === 'expired' ||
        Number(ea.expired_qty || 0) > 0 ||
        Boolean(validToYmd && validToYmd < todayIst);

      if (!isPeriodExpired) {
        throw createExceptionError(
          'This entitlement belongs to an active period. Use the normal booking flow instead of an expired-period exception.',
          409,
          'ENTITLEMENT_NOT_EXPIRED'
        );
      }
      if (ea.status === 'cancelled') {
        throw createExceptionError('Cancelled entitlements cannot be used for exceptions', 409, 'ENTITLEMENT_CANCELLED');
      }
      if (validFromYmd && serviceDate < validFromYmd) {
        throw createExceptionError(
          `Service date (${serviceDate}) cannot precede package start date (${validFromYmd})`,
          400,
          'DATE_BEFORE_PACKAGE_START'
        );
      }

      // Determine unused expired pool strictly without risking negative balances
      const currentExpired = Number(ea.expired_qty || 0);
      const currentRemaining = Number(ea.remaining_qty || 0);
      const currentReserved = Number(ea.reserved_qty || 0);
      const currentConsumed = Number(ea.consumed_qty || 0);
      const currentAdjusted = Number(ea.adjusted_qty || 0);
      const currentRefunded = Number(ea.refunded_qty || 0);
      const purchased = Number(ea.purchased_qty || 0);

      // An expired account may have credits either in expired_qty (rolled over)
      // OR still sitting in remaining_qty (past valid_to before batch expiry ran).
      let sourceBucket = null;
      if (currentExpired >= 1) {
        sourceBucket = 'expired';
      } else if (currentRemaining >= 1 && validToYmd && validToYmd < todayIst) {
        sourceBucket = 'unexpired_past_valid_to';
      } else {
        throw createExceptionError(
          'No unused credits remain on this expired package period.',
          409,
          'NO_UNUSED_EXPIRED_CREDITS'
        );
      }

      const serviceCategory = resolveServiceCategoryFromEntitlement(ea);
      const resolvedAssetType = assetType || (serviceCategory === 'solar' ? 'solar' : 'vehicle');
      const resolvedAssetId = assetId || (resolvedAssetType === 'solar' ? ea.asset_id : (ea.vehicle_id || ea.asset_id));

      // Validate customer ownership & contract asset eligibility
      await multiAssetSvc.validateAssetOwnershipAndEligibility(client, {
        customerId: ea.customer_id,
        entitlementAccount: ea,
        assetType: resolvedAssetType,
        assetId: resolvedAssetId,
        onDate: validToYmd || validFromYmd,
      });

      // Validate location ownership
      let resolvedLocationId = locationId || ea.location_id || ea.snapshot_location_id || null;
      if (!resolvedLocationId && resolvedAssetType === 'vehicle' && resolvedAssetId) {
        const vl = await client.query(`SELECT location_id FROM public.vehicles WHERE id = $1 LIMIT 1`, [resolvedAssetId]);
        resolvedLocationId = vl.rows[0]?.location_id || null;
      }
      if (!resolvedLocationId && resolvedAssetType === 'solar' && resolvedAssetId) {
        const sl = await client.query(`SELECT location_id FROM public.solar_installations WHERE id = $1 LIMIT 1`, [resolvedAssetId]);
        resolvedLocationId = sl.rows[0]?.location_id || null;
      }
      if (!resolvedLocationId) {
        const pl = await client.query(
          `SELECT id FROM public.service_locations WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY is_primary DESC LIMIT 1`,
          [ea.customer_id]
        );
        resolvedLocationId = pl.rows[0]?.id || null;
      }
      if (!resolvedLocationId) {
        throw createExceptionError('Valid customer service location is required', 400, 'LOCATION_REQUIRED');
      }
      const locCheck = await client.query(
        `SELECT id, customer_id FROM public.service_locations WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
        [resolvedLocationId]
      );
      if (!locCheck.rows[0] || String(locCheck.rows[0].customer_id) !== String(ea.customer_id)) {
        throw createExceptionError('Service location does not belong to this customer', 403, 'LOCATION_OWNERSHIP_DENIED');
      }

      // Validate staff member if provided
      let staffRow = null;
      if (staffId) {
        const stRes = await client.query(
          `SELECT id, name, staff_code, is_active, deleted_at, can_car_wash, can_solar, can_detailing, can_dcc
           FROM public.staff WHERE id = $1 LIMIT 1`,
          [staffId]
        );
        staffRow = stRes.rows[0];
        if (!staffRow || staffRow.deleted_at) {
          throw createExceptionError('Selected staff member not found', 404, 'STAFF_NOT_FOUND');
        }
        if (!staffRow.is_active) {
          throw createExceptionError('Selected staff member is inactive', 409, 'STAFF_INACTIVE');
        }
      }

      // Compute exact updated counters — NEVER allow negative balance, NEVER alter valid_to
      const nextExpired = sourceBucket === 'expired' ? currentExpired - 1 : currentExpired;
      const nextReserved = operation === 'schedule_pending' ? currentReserved + 1 : currentReserved;
      const nextConsumed = operation === 'record_completed' ? currentConsumed + 1 : currentConsumed;
      const nextRemaining = purchased + currentAdjusted - nextReserved - nextConsumed - nextExpired - currentRefunded;

      if (nextRemaining < 0 || nextExpired < 0) {
        throw createExceptionError('Entitlement balance check failed (negative balance prevented)', 409, 'ENTITLEMENT_OVERDRAWN');
      }

      // Insert honest service_jobs record — zero fabricated GPS, camera flags, or photos!
      const isCompleted = operation === 'record_completed';
      const entrySource = isCompleted ? 'admin_exception_completed' : 'admin_exception_scheduled';
      const jobStatus = isCompleted ? 'completed' : (staffRow ? 'assigned' : 'scheduled');
      const fullReason = remarks ? `${cleanReason} — ${String(remarks).trim()}` : cleanReason;

      const jobRes = await client.query(
        `INSERT INTO public.service_jobs (
           customer_id, service_id, service_category, service_name_snapshot,
           entitlement_account_id, purchase_snapshot_id,
           asset_type, vehicle_id, solar_id, location_id,
           assigned_staff_id, actual_staff_id,
           status, scheduled_date, scheduled_time, actual_service_date,
           completed_at, completion_notes,
           payment_status, is_billable, entitlement_consumed,
           booking_source, entry_source, exception_reason, exception_approved_by,
           notes, idempotency_key
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6,
           $7, $8, $9, $10,
           $11, $12,
           $13, $14::date, $15::time, $14::date,
           $16, $17,
           'package_covered', FALSE, $18,
           'admin', $19, $20, $21,
           $22, $23
         ) RETURNING *`,
        [
          ea.customer_id,
          ea.service_id,
          serviceCategory,
          ea.service_name || 'Package Service',
          ea.id,
          ea.purchase_snapshot_id,
          resolvedAssetType,
          resolvedAssetType === 'vehicle' ? resolvedAssetId : null,
          resolvedAssetType === 'solar' ? resolvedAssetId : null,
          resolvedLocationId,
          staffRow ? staffRow.id : null,
          isCompleted && staffRow ? staffRow.id : null,
          jobStatus,
          serviceDate,
          scheduledTime ? String(scheduledTime).slice(0, 5) : null,
          isCompleted ? `${serviceDate}T12:00:00+05:30` : null,
          isCompleted ? `Admin historical exception: ${fullReason}` : null,
          isCompleted,
          entrySource,
          fullReason,
          actor,
          `Previous-period exception (${validFromYmd || '—'} to ${validToYmd || '—'}): ${fullReason}`,
          `exc-job:${idemKey}`,
        ]
      );
      const serviceJob = jobRes.rows[0];

      // Update entitlement account counters while keeping status = 'expired' (NEVER reactivate!)
      const updAcc = await client.query(
        `UPDATE public.entitlement_accounts
         SET reserved_qty = $2,
             consumed_qty = $3,
             expired_qty = $4,
             remaining_qty = $5,
             status = 'expired',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [ea.id, nextReserved, nextConsumed, nextExpired, nextRemaining]
      );
      const updatedAccount = updAcc.rows[0];

      // Append immutable ledger record using canonical entitlement_ledger table
      const ledgerRes = await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, entry_type, event_type, quantity, balance_after,
           reference_type, reference_id, sale_reference, work_occurrence_id,
           idempotency_key, actor, reason,
           exception_reason, actual_service_date, entry_source, metadata
         ) VALUES (
           $1, 'adjust', $2, 1, $3,
           'service_job', $4::text, $5, $4::uuid,
           $6, $7, $8,
           $9, $10::date, $11, $12::jsonb
         ) RETURNING *`,
        [
          ea.id,
          isCompleted ? 'consume' : 'reserve',
          nextRemaining,
          serviceJob.id,
          ea.sale_reference || null,
          `exc:${idemKey}`,
          actor,
          `Previous-period ${isCompleted ? 'completed' : 'scheduled'} exception for ${serviceDate}: ${fullReason}`,
          fullReason,
          serviceDate,
          entrySource,
          JSON.stringify({
            operation,
            sourceBucket,
            previousValidFrom: validFromYmd,
            previousValidTo: validToYmd,
            contractId: ea.contract_id,
            staffId: staffRow ? staffRow.id : null,
            staffName: staffRow ? staffRow.name : null,
            assetType: resolvedAssetType,
            assetId: resolvedAssetId,
            approvalRef: approvalRef || null,
            gpsVerified: false,
            liveCameraEvidence: false,
          }),
        ]
      );

      // Immutable audit log
      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('entitlement_account', $1, $2, $3, $4::jsonb, $5::jsonb)`,
        [
          String(ea.id),
          isCompleted ? 'ENTITLEMENT_EXCEPTION_RECORDED_COMPLETED' : 'ENTITLEMENT_EXCEPTION_SCHEDULED',
          actor,
          JSON.stringify({
            status: ea.status,
            purchased_qty: purchased,
            reserved_qty: currentReserved,
            consumed_qty: currentConsumed,
            expired_qty: currentExpired,
            remaining_qty: currentRemaining,
            valid_to: ea.valid_to,
          }),
          JSON.stringify({
            status: updatedAccount.status,
            reserved_qty: nextReserved,
            consumed_qty: nextConsumed,
            expired_qty: nextExpired,
            remaining_qty: nextRemaining,
            valid_to: updatedAccount.valid_to,
            serviceJobId: serviceJob.id,
            actualServiceDate: serviceDate,
            staffId: staffRow ? staffRow.id : null,
            reason: fullReason,
            approvalRef: approvalRef || null,
          }),
        ]
      );

      return {
        idempotentReplay: false,
        operation,
        serviceJob,
        entitlementAccount: updatedAccount,
        ledgerEntry: ledgerRes.rows[0],
      };
    });
  }

  /**
   * Reverses an entitlement exception service job safely back to the expired pool
   * (NEVER returns expired credit to active/available remaining_qty).
   */
  async function reverseEntitlementException({
    serviceJobId,
    reason,
    idempotencyKey,
    actor = 'admin',
    assertScope = null,
  }) {
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) {
      throw createExceptionError('Reversal reason (at least 5 characters) is required', 400, 'REASON_REQUIRED');
    }
    const idemKey = String(idempotencyKey || `rev:${serviceJobId}`).trim();

    return db.withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`cwp:ent-exc-rev:${serviceJobId}`]);

      const jRes = await client.query(
        `SELECT sj.*, c.business_unit_id AS cust_bu_id, c.city_id AS cust_city_id
         FROM public.service_jobs sj
         JOIN public.customers c ON c.id = sj.customer_id
         WHERE sj.id = $1 FOR UPDATE OF sj`,
        [serviceJobId]
      );
      const job = jRes.rows[0];
      if (!job) throw createExceptionError('Service job not found', 404, 'JOB_NOT_FOUND');
      if (typeof assertScope === 'function') {
        assertScope({ business_unit_id: job.cust_bu_id, city_id: job.cust_city_id, customer_id: job.customer_id });
      }
      if (!['admin_exception_scheduled', 'admin_exception_completed'].includes(String(job.entry_source || ''))) {
        throw createExceptionError('Only previous-period entitlement exception jobs can be reversed here', 409, 'NOT_AN_EXCEPTION_JOB');
      }
      if (job.status === 'cancelled') {
        return { idempotentReplay: true, serviceJob: job };
      }
      if (!job.entitlement_account_id) {
        throw createExceptionError('Exception job is missing linked entitlement_account_id', 409, 'MISSING_ENTITLEMENT');
      }

      const eaRes = await client.query(
        `SELECT * FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE`,
        [job.entitlement_account_id]
      );
      const ea = eaRes.rows[0];
      if (!ea) throw createExceptionError('Linked entitlement account not found', 404, 'ENTITLEMENT_NOT_FOUND');

      const wasConsumed = Boolean(job.entitlement_consumed) || job.status === 'completed';
      const nextConsumed = wasConsumed ? Math.max(0, Number(ea.consumed_qty || 0) - 1) : Number(ea.consumed_qty || 0);
      const nextReserved = !wasConsumed ? Math.max(0, Number(ea.reserved_qty || 0) - 1) : Number(ea.reserved_qty || 0);
      const nextExpired = Number(ea.expired_qty || 0) + 1;
      const nextRemaining = Number(ea.purchased_qty || 0) + Number(ea.adjusted_qty || 0) - nextReserved - nextConsumed - nextExpired - Number(ea.refunded_qty || 0);

      if (nextRemaining < 0) {
        throw createExceptionError('Reversal would produce negative entitlement balance', 409, 'ENTITLEMENT_OVERDRAWN');
      }

      const updJob = await client.query(
        `UPDATE public.service_jobs
         SET status = 'cancelled',
             entitlement_consumed = FALSE,
             cancelled_at = CURRENT_TIMESTAMP,
             cancelled_by = $2,
             cancellation_reason = 'entitlement_exception_reversed',
             cancellation_remarks = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [job.id, actor, cleanReason]
      );

      const updAcc = await client.query(
        `UPDATE public.entitlement_accounts
         SET reserved_qty = $2,
             consumed_qty = $3,
             expired_qty = $4,
             remaining_qty = $5,
             status = 'expired',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [ea.id, nextReserved, nextConsumed, nextExpired, nextRemaining]
      );

      const ledgerRes = await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, entry_type, event_type, quantity, balance_after,
           reference_type, reference_id, work_occurrence_id,
           idempotency_key, actor, reason,
           exception_reason, actual_service_date, entry_source, metadata
         ) VALUES (
           $1, 'reverse', 'reverse', 1, $2,
           'service_job', $3::text, $3::uuid,
           $4, $5, $6,
           $7, $8, $9, $10::jsonb
         ) RETURNING *`,
        [
          ea.id,
          nextRemaining,
          job.id,
          `exc-rev:${idemKey}`,
          actor,
          `Reversed previous-period exception job back to expired pool: ${cleanReason}`,
          cleanReason,
          toIstYmd(job.actual_service_date || job.scheduled_date),
          job.entry_source,
          JSON.stringify({ reversedFrom: wasConsumed ? 'consumed' : 'reserved', returnedTo: 'expired' }),
        ]
      );

      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('entitlement_account', $1, 'ENTITLEMENT_EXCEPTION_REVERSED', $2, $3::jsonb, $4::jsonb)`,
        [
          String(ea.id),
          actor,
          JSON.stringify({ jobStatus: job.status, consumed_qty: ea.consumed_qty, reserved_qty: ea.reserved_qty, expired_qty: ea.expired_qty }),
          JSON.stringify({ jobStatus: 'cancelled', consumed_qty: nextConsumed, reserved_qty: nextReserved, expired_qty: nextExpired, reason: cleanReason }),
        ]
      );

      return {
        idempotentReplay: false,
        serviceJob: updJob.rows[0],
        entitlementAccount: updAcc.rows[0],
        ledgerEntry: ledgerRes.rows[0],
      };
    });
  }

  return {
    listExpiredPeriodExceptions,
    executeEntitlementException,
    reverseEntitlementException,
  };
}

module.exports = {
  createEntitlementExceptionService,
  resolveServiceCategoryFromEntitlement,
};

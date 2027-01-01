/**
 * =========================================================================
 * CWP B5-C — Canonical DCC Entitlement Lifecycle Service
 *
 * Implements:
 *   - Pre-cutover legacy vs post-cutover canonical contract classification
 *   - Dual-date Asia/Kolkata (IST) validity window enforcement (job_date + completed_at)
 *   - Global Lock Hierarchy 1:
 *       contracts -> bookings -> dcc_daily_jobs -> entitlement_accounts
 *       -> work_occurrences -> service_jobs -> slot_reservations -> entitlement_ledger
 *   - Idempotent completion consumption, photo retake preservation, and reversal (dcc-reverse:<L.id>)
 *   - Reservation record release + superadmin-only mismatch reconciliation
 *   - Cycle-end expiry sweep (no carry-forward; consumed credits stay exhausted)
 *   - Contract & entitlement cancellation (non-monetary void; cancelled job status)
 * =========================================================================
 */
'use strict';

const defaultDb = require('../db/index');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');

function createDccEntError(message, statusCode = 409, code = 'DCC_ENTITLEMENT_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function toIstDateStr(val = null) {
  if (!val) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  if (val instanceof Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(val);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return s.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

function createDccEntitlementService({ db = defaultDb } = {}) {
  const entRepo = createCatalogueEntitlementsPgRepo({ db });

  /**
   * Resolves candidate contract/booking/account IDs non-locking before entering lock order.
   */
  async function findCandidateIds(client, { vehicleId, jobDateIst, existingJob = null, bookingId = null, contractId = null }) {
    const effBookingId = bookingId || existingJob?.booking_id || null;
    let effContractId = contractId || existingJob?.contract_id || null;

    if (!effContractId && effBookingId) {
      const bRes = await client.query(`SELECT contract_id FROM public.bookings WHERE id = $1 LIMIT 1`, [effBookingId]);
      effContractId = bRes.rows[0]?.contract_id || null;
    }

    if (!effContractId && vehicleId) {
      const cRes = await client.query(
        `SELECT id, status FROM public.contracts
         WHERE contract_type = 'dcc'
           AND (
             asset_id = $1
             OR (
               asset_sharing_mode = 'shared_multi_asset'
               AND EXISTS (
                 SELECT 1 FROM public.contract_assets ca
                 WHERE ca.contract_id = public.contracts.id
                   AND ca.asset_id = $1
                   AND ca.is_active = TRUE
                   AND ca.effective_from <= $2::date
                   AND (ca.effective_to IS NULL OR ca.effective_to >= $2::date)
               )
             )
           )
           AND status IN ('active', 'renewal_pending', 'renewed', 'cancelled', 'expired')
           AND start_date <= $2::date
           AND end_date >= $2::date
         ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, created_at DESC`,
        [vehicleId, jobDateIst]
      );
      const activeContracts = cRes.rows.filter((r) => ['active', 'renewal_pending', 'renewed'].includes(r.status));
      if (activeContracts.length > 1) {
        throw createDccEntError(
          `Ambiguous overlapping active DCC contracts (${activeContracts.length}) for vehicle on ${jobDateIst}`,
          409,
          'DCC_ENTITLEMENT_AMBIGUOUS'
        );
      }
      effContractId = activeContracts[0]?.id || cRes.rows[0]?.id || null;
    }

    return { effContractId, effBookingId };
  }

  /**
   * Computes tracked open reservation records for an entitlement account from
   * append-only entitlement_ledger events and linked work_occurrences / service_jobs.
   */
  async function inspectTrackedReservations(client, account) {
    const resRows = await client.query(
      `SELECT id, COALESCE(entry_type, event_type) AS kind, quantity, work_occurrence_id,
              reference_type, reference_id, idempotency_key, created_at
       FROM public.entitlement_ledger
       WHERE entitlement_account_id = $1
         AND COALESCE(entry_type, event_type) IN ('reserve', 'release', 'consume')
       ORDER BY created_at ASC, id ASC`,
      [account.id]
    );

    const openByKey = new Map();
    const reserveKeys = [];
    for (const row of resRows.rows) {
      const key = row.work_occurrence_id
        ? `occ:${row.work_occurrence_id}`
        : (row.reference_id ? `ref:${row.reference_type || 'generic'}:${row.reference_id}` : `led:${row.id}`);

      if (row.kind === 'reserve') {
        const cur = openByKey.get(key) || {
          resKey: key,
          ledgerId: row.id,
          workOccurrenceId: row.work_occurrence_id || null,
          referenceType: row.reference_type || 'entitlement_ledger',
          referenceId: row.reference_id || row.id,
          openQty: 0,
        };
        cur.openQty += Number(row.quantity || 0);
        if (!openByKey.has(key)) reserveKeys.push(cur);
        openByKey.set(key, cur);
      } else if (row.kind === 'release') {
        let target = openByKey.get(key);
        if (!target && row.reference_id) {
          target = reserveKeys.find((r) => String(r.ledgerId) === String(row.reference_id));
        }
        if (target) {
          target.openQty = Math.max(0, target.openQty - Number(row.quantity || 0));
        }
      } else if (row.kind === 'consume' && row.work_occurrence_id) {
        const target = openByKey.get(`occ:${row.work_occurrence_id}`);
        if (target && target.openQty > 0) {
          target.openQty = Math.max(0, target.openQty - Number(row.quantity || 0));
        }
      }
    }

    const openReservations = reserveKeys.filter((r) => r.openQty > 0);
    const trackedOpenQty = openReservations.reduce((sum, r) => sum + r.openQty, 0);
    return { openReservations, trackedOpenQty };
  }

  /**
   * Releases all tracked reservations (or a specific target reservation) atomically
   * following Global Lock Hierarchy 1:
   *   entitlement_accounts (locked) -> work_occurrences -> service_jobs -> slot_reservations -> entitlement_ledger
   */
  async function releaseAccountReservations(client, {
    account,
    targetWorkOccurrenceId = null,
    targetLedgerId = null,
    actor = 'system',
    reason = 'Release reserved credits',
    cancelLinkedWork = false,
    reconcileReservationMismatch = false,
    isSuperadmin = false,
    idempotencyPrefix = 'dcc-release',
  }) {
    const accountReserved = Number(account.reserved_qty || 0);
    if (accountReserved === 0) {
      return { releasedQty: 0, idempotentReplay: true, reconciledMismatch: false };
    }

    const { openReservations, trackedOpenQty } = await inspectTrackedReservations(client, account);

    // Filter to specific reservation if partial release requested
    let targets = openReservations;
    if (targetWorkOccurrenceId || targetLedgerId) {
      targets = openReservations.filter((r) =>
        (targetWorkOccurrenceId && String(r.workOccurrenceId) === String(targetWorkOccurrenceId)) ||
        (targetLedgerId && String(r.ledgerId) === String(targetLedgerId))
      );
      if (targets.length === 0) {
        const alreadyReleased = await client.query(
          `SELECT id FROM public.entitlement_ledger
           WHERE entitlement_account_id = $1
             AND COALESCE(entry_type, event_type) = 'release'
             AND (
               ($2::uuid IS NOT NULL AND work_occurrence_id = $2::uuid)
               OR ($3::text IS NOT NULL AND reference_id = $3::text)
             )
           LIMIT 1`,
          [account.id, targetWorkOccurrenceId || null, targetLedgerId ? String(targetLedgerId) : null]
        );
        if (alreadyReleased.rows[0]) {
          return { releasedQty: 0, idempotentReplay: true, reconciledMismatch: false };
        }
        throw createDccEntError(
          'Reservation record missing or unmatched for partial release',
          409,
          'ENTITLEMENT_RESERVATION_MISMATCH',
          { accountId: account.id, accountReservedQty: accountReserved, trackedOpenQty }
        );
      }
    } else if (trackedOpenQty !== accountReserved) {
      if (!reconcileReservationMismatch) {
        throw createDccEntError(
          `Entitlement reservation mismatch: account reserved_qty=${accountReserved} vs trackedOpenQty=${trackedOpenQty}`,
          409,
          'ENTITLEMENT_RESERVATION_MISMATCH',
          { accountId: account.id, accountReservedQty: accountReserved, trackedOpenQty }
        );
      }
      if (!isSuperadmin) {
        throw createDccEntError(
          'Forbidden: Only Superadmin may reconcile reservation quantity mismatches',
          403,
          'ROLE_PERMISSION_DENIED'
        );
      }
      if (!actor || !reason || !String(reason).trim()) {
        throw createDccEntError(
          'Mandatory actor and reason are required for reservation mismatch reconciliation',
          400,
          'REASON_REQUIRED'
        );
      }
    }

    // Lock work_occurrences -> service_jobs -> slot_reservations in canonical Hierarchy 1 order
    const occIds = [...new Set(targets.map((t) => t.workOccurrenceId).filter(Boolean))].sort();
    if (occIds.length > 0) {
      await client.query(
        `SELECT id FROM public.work_occurrences WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [occIds]
      );
      if (cancelLinkedWork) {
        await client.query(
          `UPDATE public.work_occurrences
           SET work_status = 'cancelled', updated_at = CURRENT_TIMESTAMP
           WHERE id = ANY($1::uuid[]) AND work_status IN ('unassigned', 'assigned', 'rescheduled')`,
          [occIds]
        );
      }
    }

    const sjRes = await client.query(
      `SELECT id, slot_reservation_id FROM public.service_jobs
       WHERE entitlement_account_id = $1 AND deleted_at IS NULL
         AND status IN ('scheduled', 'assigned', 'enrolled', 'pending', 'requested', 'booked', 'in_progress')
       ORDER BY id FOR UPDATE`,
      [account.id]
    );
    const sjIds = sjRes.rows.map((r) => r.id);
    const slotIds = [...new Set(sjRes.rows.map((r) => r.slot_reservation_id).filter(Boolean))].sort();

    if (cancelLinkedWork && sjIds.length > 0) {
      await client.query(
        `UPDATE public.service_jobs
         SET status = 'cancelled',
             cancellation_reason = $2,
             cancelled_at = CURRENT_TIMESTAMP,
             cancelled_by = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ANY($1::uuid[])`,
        [sjIds, String(reason).slice(0, 255), actor]
      );
    }

    if (slotIds.length > 0) {
      await client.query(
        `SELECT id FROM public.slot_reservations WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [slotIds]
      );
      if (cancelLinkedWork) {
        await client.query(
          `UPDATE public.slot_reservations
           SET status = 'released'
           WHERE id = ANY($1::uuid[]) AND status IN ('reserved', 'confirmed')`,
          [slotIds]
        );
      }
    }

    let releasedQty = 0;
    for (const r of targets) {
      const key = `${idempotencyPrefix}:${account.id}:${r.ledgerId}`;
      const rel = await entRepo.applyEntitlementEvent({
        entitlementAccountId: account.id,
        eventType: 'release',
        quantity: r.openQty,
        workOccurrenceId: r.workOccurrenceId,
        referenceType: r.referenceType,
        referenceId: r.referenceId,
        idempotencyKey: key,
        actor,
        reason,
        client,
      });
      if (!rel.idempotentReplay) releasedQty += r.openQty;
    }

    let reconciledMismatch = false;
    if (!targetWorkOccurrenceId && !targetLedgerId && trackedOpenQty !== accountReserved && reconcileReservationMismatch) {
      const diff = accountReserved - trackedOpenQty;
      if (diff > 0) {
        const recKey = `${idempotencyPrefix}-reconcile:${account.id}`;
        await entRepo.applyEntitlementEvent({
          entitlementAccountId: account.id,
          eventType: 'release',
          quantity: diff,
          referenceType: 'reservation_reconciliation',
          referenceId: account.id,
          idempotencyKey: recKey,
          actor,
          reason,
          client,
        });
        await client.query(
          `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
           VALUES ('entitlement_account', $1, 'RESERVATION_MISMATCH_RECONCILED', $2, $3::jsonb, $4::jsonb)`,
          [
            String(account.id),
            String(actor),
            JSON.stringify({ accountReservedQty: accountReserved, trackedOpenQty }),
            JSON.stringify({ reconciledDiff: diff, reason: String(reason).trim() }),
          ]
        );
        releasedQty += diff;
        reconciledMismatch = true;
      }
    }

    return { releasedQty, idempotentReplay: releasedQty === 0, reconciledMismatch };
  }

  /**
   * Resolves canonical vs pre-cutover legacy eligibility inside an active transaction,
   * acquiring locks strictly in Hierarchy 1 order:
   *   contracts -> bookings -> dcc_daily_jobs -> entitlement_accounts
   */
  async function resolveAndLockDccEntitlement(client, {
    vehicleId,
    customerId = null,
    jobDateIst,
    existingJob = null,
    bookingId = null,
    contractId = null,
  }) {
    const { effContractId, effBookingId } = await findCandidateIds(client, {
      vehicleId,
      jobDateIst,
      existingJob,
      bookingId,
      contractId,
    });

    let lockedContract = null;
    if (effContractId) {
      const cRes = await client.query(
        `SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`,
        [effContractId]
      );
      lockedContract = cRes.rows[0] || null;
    }

    let lockedBooking = null;
    if (effBookingId) {
      const bRes = await client.query(
        `SELECT b.*, s.category AS service_category
         FROM public.bookings b
         LEFT JOIN public.services s ON s.id = b.service_id
         WHERE b.id = $1 FOR UPDATE OF b`,
        [effBookingId]
      );
      lockedBooking = bRes.rows[0] || null;
    }

    if ((effBookingId && !lockedBooking) || (effContractId && !lockedContract)) {
      throw createDccEntError('Linked booking or contract not found', 409, 'DCC_LINK_NOT_FOUND');
    }
    if (lockedBooking && (String(lockedBooking.vehicle_id) !== String(vehicleId) || (customerId && String(lockedBooking.customer_id) !== String(customerId)))) {
      throw createDccEntError('Booking does not belong to this vehicle and customer', 409, 'DCC_BOOKING_MISMATCH');
    }
    if (lockedContract && (String(lockedContract.asset_id) !== String(vehicleId) || (customerId && String(lockedContract.customer_id) !== String(customerId)))) {
      throw createDccEntError('Contract does not belong to this vehicle and customer', 409, 'DCC_CONTRACT_MISMATCH');
    }
    // Also inspect any active/covering DCC bookings on vehicle when bookingId not supplied
    if (!lockedBooking && vehicleId) {
      const vbRes = await client.query(
        `SELECT b.*, s.category AS service_category
         FROM public.bookings b
         LEFT JOIN public.services s ON s.id = b.service_id
         LEFT JOIN public.packages p ON p.id = b.package_id
         WHERE b.vehicle_id = $1
           AND b.asset_type = 'vehicle'
           AND (
             s.category = 'dcc'
             OR b.frequency IN ('daily', 'alternate')
             OR p.name ILIKE '%DCC%'
             OR p.name ILIKE '%Daily Car Cleaning%'
           )
         ORDER BY CASE WHEN b.status = 'active' THEN 0 ELSE 1 END, b.created_at DESC
         LIMIT 1
         FOR UPDATE OF b`,
        [vehicleId]
      );
      lockedBooking = vbRes.rows[0] || null;
    }

    // Lock existing job row if present or caller already holds it
    let lockedJob = existingJob;
    if (existingJob?.id) {
      const jRes = await client.query(`SELECT * FROM public.dcc_daily_jobs WHERE id = $1 FOR UPDATE`, [existingJob.id]);
      lockedJob = jRes.rows[0] || existingJob;
    } else if (vehicleId && jobDateIst) {
      const jRes = await client.query(
        `SELECT * FROM public.dcc_daily_jobs WHERE job_date = $1::date AND vehicle_id = $2 FOR UPDATE`,
        [jobDateIst, vehicleId]
      );
      lockedJob = jRes.rows[0] || null;
    }

    // Resolve and lock matching dcc_daily entitlement_accounts
    let matchingAccounts = [];
    if (lockedContract) {
      const eaRes = await client.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE contract_id = $1
           AND entitlement_kind = 'dcc_daily'
           AND (
             COALESCE(vehicle_id, asset_id) = $2
             OR $3::text = 'shared_multi_asset'
           )
           AND status <> 'cancelled'
         ORDER BY id FOR UPDATE`,
        [lockedContract.id, vehicleId, lockedContract.asset_sharing_mode || 'single']
      );
      matchingAccounts = eaRes.rows;

      if (matchingAccounts.length === 0) {
        if (lockedContract.status === 'cancelled' || lockedContract.status === 'terminated') {
          throw createDccEntError('DCC contract is cancelled; consumption blocked', 409, 'DCC_ENTITLEMENT_CANCELLED');
        }
        throw createDccEntError(
          `Canonical DCC contract '${lockedContract.contract_number || lockedContract.id}' has no active entitlement account`,
          409,
          'DCC_CANONICAL_ENTITLEMENT_MISSING'
        );
      }
    } else {
      // Check for any non-cancelled dcc_daily entitlement accounts covering (vehicleId, jobDateIst)
      const eaRes = await client.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE entitlement_kind = 'dcc_daily'
           AND COALESCE(vehicle_id, asset_id) = $1
           AND status <> 'cancelled'
           AND (valid_from AT TIME ZONE 'Asia/Kolkata')::date <= $2::date
           AND (valid_to IS NULL OR (valid_to AT TIME ZONE 'Asia/Kolkata')::date >= $2::date)
         ORDER BY id FOR UPDATE`,
        [vehicleId, jobDateIst]
      );
      matchingAccounts = eaRes.rows;
    }

    if (matchingAccounts.length > 1) {
      throw createDccEntError(
        `Ambiguous overlapping dcc_daily entitlement accounts (${matchingAccounts.length}) for vehicle on ${jobDateIst}`,
        409,
        'DCC_ENTITLEMENT_AMBIGUOUS'
      );
    }

    if (matchingAccounts.length === 1) {
      const acc = matchingAccounts[0];
      if (!lockedContract && acc.contract_id) {
        const cCheck = await client.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [acc.contract_id]);
        lockedContract = cCheck.rows[0] || null;
      }
      return {
        mode: 'canonical',
        contract: lockedContract,
        booking: lockedBooking,
        existingJob: lockedJob,
        account: acc,
      };
    }

    // Check if there is a cancelled account / cancelled contract for this vehicle covering jobDateIst
    if (!lockedContract) {
      const cancelledCheck = await client.query(
        `SELECT id FROM public.entitlement_accounts
         WHERE entitlement_kind = 'dcc_daily'
           AND COALESCE(vehicle_id, asset_id) = $1
           AND status = 'cancelled'
           AND (valid_from AT TIME ZONE 'Asia/Kolkata')::date <= $2::date
           AND (valid_to IS NULL OR (valid_to AT TIME ZONE 'Asia/Kolkata')::date >= $2::date)
         LIMIT 1`,
        [vehicleId, jobDateIst]
      );
      if (cancelledCheck.rows[0] && (!lockedBooking || lockedBooking.status !== 'active' || lockedBooking.contract_id)) {
        throw createDccEntError('DCC entitlement is cancelled; consumption blocked', 409, 'DCC_ENTITLEMENT_CANCELLED');
      }
    }

    // Pre-cutover legacy eligibility gate (strict status + coverage period check)
    if (lockedBooking) {
      if (lockedBooking.contract_id) {
        throw createDccEntError('Booking is linked to canonical contract without an entitlement account', 409, 'DCC_CANONICAL_ENTITLEMENT_MISSING');
      }
      if (lockedBooking.status !== 'active') {
        throw createDccEntError(
          `Legacy DCC booking status '${lockedBooking.status}' is not active for ${jobDateIst}`,
          409,
          'DCC_LEGACY_BOOKING_OUT_OF_COVERAGE'
        );
      }
      const startIst = toIstDateStr(lockedBooking.start_date);
      const endIst = lockedBooking.end_date ? toIstDateStr(lockedBooking.end_date) : null;
      if (jobDateIst < startIst || (endIst && jobDateIst > endIst)) {
        throw createDccEntError(
          `Job date ${jobDateIst} is outside legacy DCC booking coverage (${startIst} .. ${endIst || 'open'})`,
          409,
          'DCC_LEGACY_BOOKING_OUT_OF_COVERAGE'
        );
      }
      return {
        mode: 'legacy',
        contract: null,
        booking: lockedBooking,
        existingJob: lockedJob,
        account: null,
      };
    }

    // If vehicle has an existing Dec 2026 / active job on a route without explicit booking row,
    // allow ONLY if it is pre-cutover historical/legacy eligible or fail closed for new post-cutover without booking.
    if (lockedJob && toIstDateStr(lockedJob.job_date) <= '2026-12-31' && !lockedJob.contract_id) {
      return { mode: 'legacy', contract: null, booking: null, existingJob: lockedJob, account: null };
    }

    throw createDccEntError(
      `No active canonical DCC contract or in-coverage legacy DCC booking covers vehicle on ${jobDateIst}`,
      409,
      'DCC_ELIGIBILITY_MISSING'
    );
  }

  /**
   * Validates dual-date IST window (job_date AND completed_at) against entitlement account.
   */
  function assertIstValidityWindow(account, { jobDateIst, completedAt }) {
    if (account.status === 'cancelled') {
      throw createDccEntError('DCC entitlement account is cancelled', 409, 'DCC_ENTITLEMENT_CANCELLED');
    }
    if (account.status === 'suspended') {
      throw createDccEntError('DCC entitlement account is suspended', 409, 'DCC_ENTITLEMENT_SUSPENDED');
    }
    if (account.status === 'expired') {
      throw createDccEntError('DCC entitlement cycle has expired', 409, 'DCC_ENTITLEMENT_EXPIRED');
    }
    const validFromIst = toIstDateStr(account.valid_from);
    const validToIst = account.valid_to ? toIstDateStr(account.valid_to) : null;
    const completionIst = toIstDateStr(completedAt || new Date());

    if (jobDateIst < validFromIst || (validToIst && jobDateIst > validToIst)) {
      throw createDccEntError(
        `Scheduled job date ${jobDateIst} is outside entitlement cycle (${validFromIst}..${validToIst || 'open'})`,
        409,
        'DCC_ENTITLEMENT_EXPIRED'
      );
    }
    if (completionIst < validFromIst || (validToIst && completionIst > validToIst)) {
      throw createDccEntError(
        `Completion date ${completionIst} (IST) is outside entitlement cycle (${validFromIst}..${validToIst || 'open'})`,
        409,
        'DCC_ENTITLEMENT_EXPIRED'
      );
    }
    if (account.status === 'exhausted' || Number(account.remaining_qty || 0) < 1) {
      throw createDccEntError('Monthly DCC entitlement quota (26 cleans) is exhausted', 409, 'DCC_ENTITLEMENT_EXHAUSTED');
    }
  }

  /**
   * Consumes 1 entitlement credit for a completed DCC daily job inside caller transaction.
   */
  async function consumeForCompletedJob(client, { job, account, completedAt, actor = 'staff' }) {
    const jobDateIst = toIstDateStr(job.job_date);
    assertIstValidityWindow(account, { jobDateIst, completedAt });

    // Never double-consume if job already holds an unreversed ledger link
    if (job.entitlement_ledger_id) {
      return { ledgerEntry: null, account, idempotentReplay: true };
    }

    const cntRes = await client.query(
      `SELECT COUNT(*)::int AS cnt
       FROM public.entitlement_ledger
       WHERE entitlement_account_id = $1
         AND COALESCE(entry_type, event_type) = 'consume'
         AND execution_reference = $2`,
      [account.id, String(job.id)]
    );
    const seq = Number(cntRes.rows[0]?.cnt || 0) + 1;
    const idempotencyKey = `dcc-consume:${job.id}:${seq}`;

    const res = await entRepo.applyEntitlementEvent({
      entitlementAccountId: account.id,
      eventType: 'consume',
      entryType: 'consume',
      quantity: 1,
      referenceType: 'dcc_daily_job',
      referenceId: String(job.id),
      executionReference: String(job.id),
      idempotencyKey,
      actor,
      reason: `DCC job completed for ${jobDateIst}`,
      consumeFromReserved: false,
      client,
    });

    await client.query(
      `UPDATE public.dcc_daily_jobs
       SET contract_id = COALESCE(contract_id, $2),
           entitlement_account_id = $3,
           entitlement_ledger_id = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [job.id, account.contract_id || null, account.id, res.ledgerEntry.id]
    );

    return { ledgerEntry: res.ledgerEntry, account: res.account, idempotentReplay: res.idempotentReplay };
  }

  /**
   * Reverses a prior DCC completion's entitlement consumption using the single
   * deterministic identity `dcc-reverse:<L.id>` + clears `entitlement_ledger_id`.
   */
  async function reverseForDccJobOverride(client, { job, actor, reason }) {
    let targetLedgerId = job.entitlement_ledger_id || null;
    if (!targetLedgerId && job.entitlement_account_id) {
      const lRes = await client.query(
        `SELECT l.id
         FROM public.entitlement_ledger l
         WHERE l.entitlement_account_id = $1
           AND COALESCE(l.entry_type, l.event_type) = 'consume'
           AND l.execution_reference = $2
           AND NOT EXISTS (
             SELECT 1 FROM public.entitlement_ledger r
             WHERE r.entitlement_account_id = l.entitlement_account_id
               AND COALESCE(r.entry_type, r.event_type) = 'reverse'
               AND r.reference_type = 'entitlement_ledger'
               AND r.reference_id = l.id::text
           )
         ORDER BY l.created_at DESC
         LIMIT 1`,
        [job.entitlement_account_id, String(job.id)]
      );
      targetLedgerId = lRes.rows[0]?.id || null;
    }

    if (!targetLedgerId) {
      return { reversed: false, account: null, ledgerEntry: null };
    }

    const accRes = await client.query(
      `SELECT * FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE`,
      [job.entitlement_account_id]
    );
    const account = accRes.rows[0];
    if (!account) {
      throw createDccEntError('Linked entitlement account not found for reversal', 404, 'ENTITLEMENT_NOT_FOUND');
    }

    const todayIst = toIstDateStr();
    const validToIst = account.valid_to ? toIstDateStr(account.valid_to) : null;
    if (account.status === 'expired' || account.status === 'cancelled' || (validToIst && todayIst > validToIst)) {
      throw createDccEntError(
        `Cannot reverse DCC completion after cycle end/cancellation (${account.status}, valid_to=${validToIst})`,
        409,
        'DCC_CYCLE_EXPIRED_REVERSAL_BLOCKED'
      );
    }

    const revRes = await entRepo.applyEntitlementEvent({
      entitlementAccountId: account.id,
      eventType: 'reverse',
      entryType: 'reverse',
      quantity: 1,
      referenceType: 'entitlement_ledger',
      referenceId: String(targetLedgerId),
      executionReference: String(job.id),
      idempotencyKey: `dcc-reverse:${targetLedgerId}`,
      actor,
      reason,
      reverseToReserved: false,
      client,
    });

    return { reversed: true, account: revRes.account, ledgerEntry: revRes.ledgerEntry, idempotentReplay: revRes.idempotentReplay };
  }

  /**
   * Executes a field DCC punch (`recordDailyCleanWithPhoto`) atomically with canonical
   * entitlement checks, Hierarchy 1 locking, and photo-retake timestamp preservation.
   */
  async function punchDccJobWithEntitlement(client, {
    jobDateIst,
    completedAt,
    mutationId = null,
    bookingId = null,
    contractId = null,
    routeId = null,
    routeStopId = null,
    vehicleId,
    customerId,
    locationId,
    assignedStaffId,
    actualStaffId = null,
    frequency = 'daily',
    status,
    photoUrl = null,
    gpsLat = null,
    gpsLng = null,
    gpsAccuracy = null,
    gpsDistanceMeters = null,
    gpsVerified = null,
    notes = null,
    isAdmin = false,
    actor = 'staff',
    captureSessionIssuedAt = null,
  }) {
    if (mutationId) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:dcc-punch:' + String(mutationId)]);
      const existingByMut = await dccDailyJobsRepo.findByClientMutationId(mutationId, client);
      if (existingByMut) {
        if (String(existingByMut.vehicle_id || '') !== String(vehicleId) || String(existingByMut.customer_id || '') !== String(customerId)) {
          throw createDccEntError(`clientMutationId '${mutationId}' has already been used for another vehicle.`, 400, 'CLIENT_MUTATION_CONFLICT');
        }
        return { log: existingByMut, job: existingByMut, idempotent: true, entitlementConsumed: false };
      }
    }

    const ctx = await resolveAndLockDccEntitlement(client, {
      vehicleId,
      customerId,
      jobDateIst,
      bookingId,
      contractId,
    });
    const existingDaily = ctx.existingJob;

    // Prevent offline replay against a superseded assignment where this vehicle was substituted out
    if (!isAdmin && vehicleId && jobDateIst) {
      const subCheck = await client.query(
        `SELECT id, vehicle_id FROM public.dcc_daily_jobs
         WHERE job_date = $1::date
           AND substituted_from_vehicle_id = $2
           AND status <> 'cancelled'
         LIMIT 1`,
        [jobDateIst, vehicleId]
      );
      if (subCheck.rows[0] && (!existingDaily || String(existingDaily.id) !== String(subCheck.rows[0].id))) {
        throw createDccEntError(
          'This vehicle was substituted by an administrator for today. Please refresh your job list before recording completion.',
          409,
          'JOB_ASSET_SUBSTITUTED'
        );
      }
    }

    // Protect Admin corrections against stale offline or client-timestamp-spoofed staff overwrites.
    // A fresh legitimate staff execution IS allowed ONLY after Admin reopened the job
    // to 'auto_generated' (Pending Cleaning) AND:
    //  1) If a server-issued capture session is present, its TRUSTED server `issued_at`
    //     timestamp MUST be strictly newer than `existingDaily.corrected_at` (cannot be forged).
    //  2) If no server-issued capture session is present (e.g., unverified offline submission),
    //     reject with 409 FRESH_CAPTURE_SESSION_REQUIRED_AFTER_CORRECTION so a client cannot
    //     bypass Admin correction protection by spoofing `completedAt`.
    if (!isAdmin && existingDaily && existingDaily.corrected_at) {
      if (existingDaily.status !== 'auto_generated') {
        throw createDccEntError(
          'This cleaning record was corrected by an administrator and cannot be overwritten by staff. Contact an administrator if a change is required.',
          409,
          'ADMIN_CORRECTION_LOCKED'
        );
      }
      const correctedMs = Date.parse(String(existingDaily.corrected_at));
      const serverSessionIssuedMs = captureSessionIssuedAt ? Date.parse(String(captureSessionIssuedAt)) : NaN;
      if (Number.isFinite(serverSessionIssuedMs) && Number.isFinite(correctedMs)) {
        if (serverSessionIssuedMs <= correctedMs) {
          throw createDccEntError(
            'This capture session predates a newer administrator correction and was rejected. Please capture a fresh live photo.',
            409,
            'STALE_SUBMISSION_AFTER_CORRECTION'
          );
        }
      } else {
        throw createDccEntError(
          'This job was reopened by an administrator. Please reconnect and capture a fresh live camera photo to complete it.',
          409,
          'FRESH_CAPTURE_SESSION_REQUIRED_AFTER_CORRECTION'
        );
      }
    }

    if (existingDaily && existingDaily.status === 'completed' && status !== 'completed' && !isAdmin) {
      throw createDccEntError('Cannot overwrite already completed daily clean without admin authorization', 400, 'ADMIN_OVERRIDE_REQUIRED');
    }

    const isPhotoRetake = Boolean(existingDaily && existingDaily.status === 'completed' && status === 'completed');

    if (ctx.mode === 'canonical' && status === 'completed' && !isPhotoRetake) {
      assertIstValidityWindow(ctx.account, { jobDateIst, completedAt });
    }

    const punchRes = await dccDailyJobsRepo.punchDccJob({
      jobDate: jobDateIst,
      bookingId: bookingId || existingDaily?.booking_id || ctx.booking?.id || null,
      contractId: ctx.contract?.id || existingDaily?.contract_id || null,
      entitlementAccountId: ctx.account?.id || existingDaily?.entitlement_account_id || null,
      routeId,
      routeStopId,
      vehicleId,
      customerId,
      locationId,
      assignedStaffId,
      actualStaffId,
      frequency,
      status,
      photoUrl,
      gpsLat,
      gpsLng,
      gpsAccuracy,
      gpsDistanceMeters,
      gpsVerified,
      clientMutationId: mutationId,
      notes,
      completedAt: isPhotoRetake ? (existingDaily.completed_at || completedAt) : completedAt,
    }, client);

    let updatedJob = punchRes.job;
    let entitlementConsumed = false;
    let ledgerEntry = null;

    if (ctx.mode === 'canonical' && status === 'completed' && !isPhotoRetake && !punchRes.idempotent) {
      const cons = await consumeForCompletedJob(client, {
        job: updatedJob,
        account: ctx.account,
        completedAt: updatedJob.completed_at || completedAt,
        actor,
      });
      entitlementConsumed = !cons.idempotentReplay;
      ledgerEntry = cons.ledgerEntry;
      updatedJob = await dccDailyJobsRepo.findById(updatedJob.id, client) || updatedJob;
    }

    return {
      log: updatedJob,
      job: updatedJob,
      idempotent: punchRes.idempotent,
      entitlementMode: ctx.mode,
      entitlementConsumed,
      ledgerEntry,
      isPhotoRetake,
    };
  }

  /**
   * Executes Admin override (`updateDailyCleanReportStatus`) atomically with Hierarchy 1
   * locks, consuming on transition into 'completed' and reversing on transition out.
   */
  async function overrideDccJobStatusWithEntitlement(client, {
    jobId,
    targetStatus,
    reason,
    actor,
    completedAt = null,
  }) {
    const preRowRes = await client.query(`SELECT * FROM public.dcc_daily_jobs WHERE id = $1 LIMIT 1`, [jobId]);
    const preRow = preRowRes.rows[0];
    if (!preRow) return null;

    const jobDateIst = toIstDateStr(preRow.job_date);
    const ctx = await resolveAndLockDccEntitlement(client, {
      vehicleId: preRow.vehicle_id,
      customerId: preRow.customer_id,
      jobDateIst,
      existingJob: preRow,
      bookingId: preRow.booking_id,
      contractId: preRow.contract_id,
    });
    const existingRow = ctx.existingJob;
    const prevStatus = existingRow.status;

    if (prevStatus === 'completed' && targetStatus !== 'completed' && existingRow.entitlement_ledger_id) {
      await reverseForDccJobOverride(client, { job: existingRow, actor, reason });
    }

    let effCompletedAt = null;
    if (targetStatus === 'completed') {
      if (prevStatus === 'completed') {
        effCompletedAt = existingRow.completed_at || completedAt || new Date().toISOString();
      } else {
        effCompletedAt = completedAt || new Date().toISOString();
      }
      if (ctx.mode === 'canonical') {
        assertIstValidityWindow(ctx.account, { jobDateIst, completedAt: effCompletedAt });
      }
    }

    let updated = await dccDailyJobsRepo.updateStatusByAdmin(jobId, {
      status: targetStatus,
      adminNotes: reason,
      cancelledBy: targetStatus === 'cancelled' ? actor : null,
      cancellationReason: targetStatus === 'cancelled' ? reason : null,
      completedAt: effCompletedAt,
      contractId: ctx.contract?.id ?? existingRow.contract_id ?? null,
      entitlementAccountId: ctx.account?.id ?? existingRow.entitlement_account_id ?? null,
      entitlementLedgerId: targetStatus === 'completed' ? existingRow.entitlement_ledger_id : null,
    }, client);

    if (targetStatus === 'completed' && prevStatus !== 'completed' && ctx.mode === 'canonical') {
      const cons = await consumeForCompletedJob(client, {
        job: updated,
        account: ctx.account,
        completedAt: updated.completed_at || effCompletedAt,
        actor,
      });
      updated = await dccDailyJobsRepo.findById(updated.id, client) || updated;
      return { job: updated, before: existingRow, ledgerEntry: cons.ledgerEntry };
    }

    return { job: updated, before: existingRow, ledgerEntry: null };
  }

  /**
   * Cycle-end IST expiry sweep (`expireElapsedDccEntitlements`):
   *   - Locks expired active/suspended dcc_daily accounts with FOR UPDATE SKIP LOCKED
   *   - Releases tracked reservations first if reserved_qty > 0
   *   - Expires remaining_qty -> expired_qty (status = 'expired')
   *   - Normalizes 0-remaining, 0-reserved rows to status = 'exhausted' (never creates fake expired_qty)
   */
  async function expireElapsedDccEntitlements({
    asOfIst = toIstDateStr(),
    actor = 'system_scheduler',
    reconcileReservationMismatch = false,
    isSuperadmin = false,
  } = {}, externalClient = null) {
    const run = async (client) => {
      const candidates = await client.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE entitlement_kind = 'dcc_daily'
           AND status IN ('active', 'suspended')
           AND valid_to IS NOT NULL
           AND (valid_to AT TIME ZONE 'Asia/Kolkata')::date < $1::date
         ORDER BY id
         FOR UPDATE SKIP LOCKED`,
        [asOfIst]
      );

      const expiredAccounts = [];
      const exhaustedAccounts = [];
      const skippedMismatch = [];

      for (const acc of candidates.rows) {
        await client.query(`SAVEPOINT sp_exp_acc`);
        try {
          let currentAcc = acc;
          if (Number(currentAcc.reserved_qty || 0) > 0) {
            await releaseAccountReservations(client, {
              account: currentAcc,
              actor,
              reason: `Cycle ended on ${toIstDateStr(currentAcc.valid_to)}; release reservation before expiry`,
              cancelLinkedWork: true,
              reconcileReservationMismatch,
              isSuperadmin,
              idempotencyPrefix: 'dcc-expire-release',
            });
            currentAcc = (await client.query(`SELECT * FROM public.entitlement_accounts WHERE id = $1`, [acc.id])).rows[0];
          }

          const rem = Number(currentAcc.remaining_qty || 0);
          if (rem > 0) {
            const expRes = await entRepo.applyEntitlementEvent({
              entitlementAccountId: currentAcc.id,
              eventType: 'expire',
              entryType: 'expire',
              quantity: rem,
              referenceType: 'entitlement_cycle_expiry',
              referenceId: String(currentAcc.id),
              idempotencyKey: `dcc-expire:${currentAcc.id}`,
              actor,
              reason: `DCC cycle ended (${toIstDateStr(currentAcc.valid_to)}); ${rem} unused credits lapsed (no carry-forward)`,
              reconcileReservationMismatch,
              client,
            });
            expiredAccounts.push(expRes.account);
          } else {
            const upd = await client.query(
              `UPDATE public.entitlement_accounts
               SET status = 'exhausted', updated_at = CURRENT_TIMESTAMP
               WHERE id = $1
               RETURNING *`,
              [currentAcc.id]
            );
            exhaustedAccounts.push(upd.rows[0]);
          }
          await client.query(`RELEASE SAVEPOINT sp_exp_acc`);
        } catch (err) {
          await client.query(`ROLLBACK TO SAVEPOINT sp_exp_acc`);
          if (err.code === 'ENTITLEMENT_RESERVATION_MISMATCH') {
            skippedMismatch.push({ accountId: acc.id, error: err.message });
          } else {
            throw err;
          }
        }
      }

      return { asOfIst, expiredAccounts, exhaustedAccounts, skippedMismatch };
    };

    return externalClient ? run(externalClient) : defaultDb.withTransaction(run);
  }

  /**
   * Cancels a DCC contract and its active entitlement accounts atomically:
   *   - Canonical Hierarchy 1 locks: contracts -> bookings -> dcc_daily_jobs -> entitlement_accounts -> work_occurrences -> service_jobs -> slot_reservations
   *   - Transitions future/today auto_generated dcc_daily_jobs to 'cancelled' (mandatory audit columns)
   *   - Preserves completed/missed/car_not_available/customer_skipped historical jobs
   *   - Releases tracked reservations via 'release' ledger events
   *   - Voids unused balance via non-monetary 'entitlement_cancelled' adjustment (refunded_qty stays 0; 0 monetary refunds)
   */
  async function cancelDccContractAndEntitlements({
    contractId,
    actor,
    reason,
    todayIst = toIstDateStr(),
    effectiveDate = null,
    settlements = null,
    previewVersion = null,
    idempotencyKey = null,
    actorScope = null,
    reconcileReservationMismatch = false,
    isSuperadmin = false,
    assertScope = null,
  }, externalClient = null) {
    if (!actor || !String(actor).trim() || !reason || !String(reason).trim()) {
      throw createDccEntError('Mandatory actor and cancellation reason are required', 400, 'CANCELLATION_AUDIT_REQUIRED');
    }
    const effDateIst = (effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(String(effectiveDate).trim()))
      ? String(effectiveDate).trim()
      : todayIst;
    const cleanIdemKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 160) : null;

    const run = async (client) => {
      const pre = (await client.query(`SELECT asset_id FROM public.contracts WHERE id = $1`, [contractId])).rows[0];
      if (pre?.asset_id) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:dcc-vehicle:' + String(pre.asset_id).toLowerCase()]);
      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 OR (parent_contract_id=$1 AND status='renewal_pending') ORDER BY id FOR UPDATE`, [contractId]);
      const contract = cRes.rows.find(c => String(c.id) === String(contractId));
      if (!contract) {
        throw createDccEntError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      }
      if (typeof assertScope === 'function') {
        assertScope(contract);
      }
      if (contract.contract_type !== 'dcc' || ['terminated','renewed'].includes(contract.status)) {
        throw createDccEntError(`Cannot cancel DCC contract in '${contract.status}' status`, 409, 'INVALID_CONTRACT_TRANSITION');
      }

      // Idempotency replay guard: repeating the exact same key returns previous result with zero duplicate mutations.
      if (cleanIdemKey) {
        const replayRes = await client.query(
          `SELECT id, metadata FROM public.contract_events
           WHERE contract_id = $1 AND metadata->>'idempotencyKey' = $2
           ORDER BY id DESC LIMIT 1`,
          [contractId, cleanIdemKey]
        ).catch(() => ({ rows: [] }));
        if (replayRes.rows[0]) {
          const prevMeta = replayRes.rows[0].metadata || {};
          return {
            contract,
            cancelledDailyJobsCount: Number(prevMeta.cancelledDailyJobsCount || 0),
            relinkedDailyJobsCount: Number(prevMeta.relinkedDailyJobsCount || 0),
            cancelledAccounts: [],
            cancelledServiceJobs: Number(prevMeta.cancelledServiceJobs || 0),
            cancelledBookingIds: prevMeta.cancelledBookingIds || [],
            removedRouteStops: Number(prevMeta.removedRouteStops || 0),
            cancelledDocuments: prevMeta.cancelledDocuments || [],
            adjustedDocuments: prevMeta.adjustedDocuments || [],
            replacementDocuments: prevMeta.replacementDocuments || [],
            financeReview: prevMeta.financeReview || [],
            settlementRecords: prevMeta.settlements || [],
            pendingChildIds: prevMeta.pendingChildIds || [],
            duplicateCoverageReview: Boolean(prevMeta.duplicateCoverageReview),
            idempotentReplay: true,
          };
        }
      }

      const alreadyCancelled = contract.status === 'cancelled';
      const { loadCancellationImpact } = require('./dccCancellationImpactService');
      const settlementSvc = require('./dccCancellationSettlementService');
      const impact = await loadCancellationImpact(client, contract, effDateIst, {lock:true});

      // Optimistic concurrency check against previewVersion under locks.
      if (previewVersion) {
        const liveVersion = settlementSvc.computePreviewVersion(contract, impact);
        if (String(previewVersion) !== String(liveVersion)) {
          const freshPreview = await settlementSvc.enrichCancellationPreview(client, {
            contract,
            impact,
            actorScope: actorScope || (isSuperadmin ? { role: 'superadmin', isSuperadmin: true } : null),
            todayIst: effDateIst,
          });
          throw createDccEntError(
            'Contract usage, payments, or billing status changed since preview. Review the updated summary before confirming.',
            409,
            'CANCELLATION_PREVIEW_STALE',
            { preview: freshPreview, impact }
          );
        }
      }

      // Billing-only settlement mode for already-cancelled contracts when explicit settlements are supplied:
      // NEVER repeat operational cancellation events, stop notices, or route changes.
      const hasOperationalLeftovers = contract.auto_renew !== false || impact.pendingJobIds.length > 0 || impact.routeStops.length > 0 || impact.pendingChildIds.length > 0;
      const canManageOps = !actorScope || Boolean(actorScope.isSuperadmin || isSuperadmin) || (() => {
        try {
          return require('./orgScopeService').evaluatePermission(actorScope, 'ops.contracts.manage').allowed;
        } catch (_) {
          return false;
        }
      })();
      if (alreadyCancelled && hasOperationalLeftovers && !canManageOps) {
        throw createDccEntError(
          'This cancelled contract still has active route stops or pending cleanings. A contract manager must finish operational cleanup before billing settlement.',
          409,
          'OPERATIONAL_REPAIR_REQUIRED'
        );
      }
      const billingOnlyMode = alreadyCancelled && Array.isArray(settlements) && !hasOperationalLeftovers;
      if (billingOnlyMode) {
        const effectiveScope = actorScope || (isSuperadmin ? { role: 'superadmin', isSuperadmin: true } : null);
        const settlementOut = await settlementSvc.applyDocumentSettlements(client, {
          contract,
          impact,
          settlements,
          actor: String(actor).trim(),
          actorScope: effectiveScope,
          reason: String(reason).trim(),
          effectiveDate: effDateIst,
          idempotencyKey: cleanIdemKey,
          db,
        });
        await client.query(
          `INSERT INTO public.contract_events (
             contract_id, event_type, from_status, to_status, actor, reason, metadata
           ) VALUES ($1, $2, 'cancelled', 'cancelled', $3, $4, $5::jsonb)`,
          [
            contractId,
            settlementOut.financeReview.length > 0 && settlementOut.cancelledDocuments.length === 0 && settlementOut.adjustedDocuments.length === 0 && settlementOut.replacementDocuments.length === 0
              ? 'billing_settlement_deferred'
              : 'billing_settled',
            String(actor).trim(),
            String(reason).trim(),
            JSON.stringify({
              mode: 'billing_only',
              effectiveDate: effDateIst,
              idempotencyKey: cleanIdemKey,
              previewVersion: previewVersion || settlementSvc.computePreviewVersion(contract, impact),
              cancelledDocuments: settlementOut.cancelledDocuments,
              adjustedDocuments: settlementOut.adjustedDocuments,
              replacementDocuments: settlementOut.replacementDocuments,
              financeReview: settlementOut.financeReview,
              settlements: settlementOut.settlementRecords,
            }),
          ]
        );
        await client.query(
          `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
           VALUES ('contract', $1, 'DCC_BILLING_SETTLED', $2, $3::jsonb, $4::jsonb)`,
          [
            String(contractId),
            String(actor).trim(),
            JSON.stringify({ status: 'cancelled', documents: impact.documents.map((d) => ({ id: d.id, documentNumber: d.document_number, status: d.document_status, outstanding: Number(d.outstanding_balance || 0) })) }),
            JSON.stringify({ reason: String(reason).trim(), effectiveDate: effDateIst, settlements: settlementOut.settlementRecords }),
          ]
        );
        return {
          contract,
          cancelledDailyJobsCount: 0,
          relinkedDailyJobsCount: 0,
          cancelledAccounts: [],
          cancelledServiceJobs: 0,
          cancelledBookingIds: [],
          removedRouteStops: 0,
          cancelledDocuments: settlementOut.cancelledDocuments,
          adjustedDocuments: settlementOut.adjustedDocuments,
          replacementDocuments: settlementOut.replacementDocuments,
          financeReview: settlementOut.financeReview,
          settlementRecords: settlementOut.settlementRecords,
          pendingChildIds: [],
          duplicateCoverageReview: impact.independentCoverage,
          billingOnly: true,
          idempotentReplay: false,
        };
      }

      const jobsRes = { rows: impact.pendingJobIds.map(id => ({id})) };
      let cancelledDailyJobsCount = 0;
      let relinkedDailyJobsCount=0;
      let survivingBookingId=null, survivingContractId=null;
      if(impact.independentCoverage){
        if(impact.otherBookingIds.length===1 && impact.otherContractIds.length<=1) {
          survivingBookingId=impact.otherBookingIds[0];
          survivingContractId=impact.otherBookingLinks[0]?.contract_id||null;
          if(impact.otherContractIds.length===1 && String(impact.otherContractIds[0])!==String(survivingContractId||'')) throw createDccEntError('Multiple surviving DCC sources require review',409,'DCC_CANCELLATION_ROUTE_AMBIGUOUS');
        } else if(impact.otherBookingIds.length===0 && impact.otherContractIds.length===1) survivingContractId=impact.otherContractIds[0];
        else throw createDccEntError('Multiple surviving DCC sources require review',409,'DCC_CANCELLATION_ROUTE_AMBIGUOUS');
      }
      if (jobsRes.rows.length > 0) {
        const jobIds = jobsRes.rows.map((r) => r.id);
        if(impact.independentCoverage){
          const relink=await client.query(`UPDATE public.dcc_daily_jobs dj SET booking_id=$2,contract_id=$3,entitlement_account_id=(SELECT a.id FROM public.entitlement_accounts a WHERE a.contract_id=$3 AND a.entitlement_kind='dcc_daily' AND a.status='active' AND a.remaining_qty>0 AND a.valid_from<=(dj.job_date::timestamp AT TIME ZONE 'Asia/Kolkata') AND a.valid_to>=(dj.job_date::timestamp AT TIME ZONE 'Asia/Kolkata') LIMIT 1),updated_at=CURRENT_TIMESTAMP WHERE dj.id=ANY($1::uuid[]) RETURNING id`,[jobIds,survivingBookingId,survivingContractId]);
          relinkedDailyJobsCount=relink.rowCount||0;
        } else {
          const updJobs = await client.query(
            `UPDATE public.dcc_daily_jobs SET status='cancelled',contract_id=COALESCE(contract_id,$2),cancelled_at=CURRENT_TIMESTAMP,cancelled_by=$3,cancellation_reason=$4,updated_at=CURRENT_TIMESTAMP WHERE id=ANY($1::uuid[]) RETURNING id`,
            [jobIds,contractId,String(actor).trim(),String(reason).trim()]
          );
          cancelledDailyJobsCount=updJobs.rowCount||0;
        }
      }

      // Lock entitlement_accounts
      const eaRes = await client.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE (contract_id=ANY($1::uuid[]) OR (contract_id IS NULL AND $2::uuid IS NOT NULL AND purchase_snapshot_id=$2)) AND status <> 'cancelled'
         ORDER BY id FOR UPDATE`,
        [[contractId,...impact.pendingChildIds],contract.purchase_snapshot_id||null]
      );

      const cancelledAccounts = [];
      for (let acc of eaRes.rows) {
        if (Number(acc.reserved_qty || 0) > 0) {
          await releaseAccountReservations(client, {
            account: acc,
            actor,
            reason,
            cancelLinkedWork: true,
            reconcileReservationMismatch,
            isSuperadmin,
            idempotencyPrefix: 'dcc-cancel-release',
          });
          acc = (await client.query(`SELECT * FROM public.entitlement_accounts WHERE id = $1`, [acc.id])).rows[0];
        }

        const rem = Number(acc.remaining_qty || 0);
        if (rem > 0) {
          const voidRes = await entRepo.applyEntitlementEvent({
            entitlementAccountId: acc.id,
            eventType: 'entitlement_cancelled',
            entryType: 'adjust',
            quantity: rem,
            referenceType: 'contract',
            referenceId: String(contractId),
            idempotencyKey: `dcc-cancel-void:${acc.id}`,
            actor,
            reason: `Non-monetary entitlement void on contract cancellation: ${String(reason).trim()}`,
            nonMonetaryCancel: true,
            reconcileReservationMismatch,
            client,
          });
          cancelledAccounts.push(voidRes.account);
        } else {
          const updAcc = await client.query(
            `UPDATE public.entitlement_accounts
             SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
             WHERE id = $1
             RETURNING *`,
            [acc.id]
          );
          cancelledAccounts.push(updAcc.rows[0]);
        }
      }

      const openLinkedJobs=await client.query(`SELECT id,slot_reservation_id FROM public.service_jobs WHERE id=ANY($1::uuid[]) AND status IN ('scheduled','assigned','enrolled','pending','requested','booked') ORDER BY id FOR UPDATE`,[impact.pendingServiceJobIds]);
      let cancelledServiceJobs=0;
      if(openLinkedJobs.rows.length){
        const scheduling=require('./schedulingPolicyService');
        for(const job of openLinkedJobs.rows) await scheduling.releaseStaffTimeReservation(client,{sourceType:'service_job',sourceId:job.id,status:'cancelled'});
        const slotIds=openLinkedJobs.rows.map(j=>j.slot_reservation_id).filter(Boolean);
        if(slotIds.length) await client.query(`UPDATE public.slot_reservations SET status='released' WHERE id=ANY($1::uuid[])`,[slotIds]);
        const stopped=await client.query(`UPDATE public.service_jobs SET status='cancelled',assigned_staff_id=NULL,notes=COALESCE(notes || E'\\n','') || $2,updated_at=CURRENT_TIMESTAMP WHERE id=ANY($1::uuid[]) RETURNING id`,[openLinkedJobs.rows.map(j=>j.id),String(reason).trim()]);
        cancelledServiceJobs=stopped.rowCount||0;
      }
      const cancelledBookings = await client.query(`UPDATE public.bookings SET status='cancelled',assigned_dcc_staff_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=ANY($1::uuid[]) AND status NOT IN ('cancelled','expired','completed') RETURNING id`,[impact.bookingIds]);
      // Keep a route for independently active DCC coverage, otherwise deactivate without deleting historical links.
      let removedRouteStops = 0;
      if (impact.routeStops.length) {
        const stopIds=impact.routeStops.map(x=>x.id);
        if (impact.independentCoverage) {
          await client.query('UPDATE public.route_stops SET booking_id=$2,updated_at=CURRENT_TIMESTAMP WHERE id=ANY($1::uuid[])',[stopIds,survivingBookingId]);
        } else {
          await require('./dccStopNoticeService').captureStopNotices(client,{sourceType:'contract',sourceId:contractId,routeStopIds:stopIds,effectiveDate:effDateIst,reasonType:'cancelled'});
          const stopped=await client.query('UPDATE public.route_stops SET is_active=FALSE,updated_at=CURRENT_TIMESTAMP WHERE id=ANY($1::uuid[]) AND is_active=TRUE RETURNING id',[stopIds]);
          removedRouteStops=stopped.rowCount||0;
        }
      }
      if (impact.pendingChildIds.length) {
        await client.query(`UPDATE public.contracts SET status='cancelled',auto_renew=FALSE,updated_by=$2,updated_at=CURRENT_TIMESTAMP WHERE id=ANY($1::uuid[]) AND status='renewal_pending'`,[impact.pendingChildIds,actor]);
        await client.query(`UPDATE public.contract_renewal_runs SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE child_contract_id=ANY($1::uuid[])`,[impact.pendingChildIds]);
        for (const childId of impact.pendingChildIds) await client.query(`INSERT INTO public.contract_events (contract_id,event_type,from_status,to_status,actor,reason) VALUES ($1,'cancelled','renewal_pending','cancelled',$2,$3)`,[childId,actor,reason]);
      }
      const updContract = await client.query(
        `UPDATE public.contracts SET status='cancelled',auto_renew=FALSE,updated_by=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING *`,[contractId,String(actor).trim()]
      );

      let financeReview = [];
      let cancelledDocuments = [];
      let adjustedDocuments = [];
      let replacementDocuments = [];
      let settlementRecords = [];

      if (Array.isArray(settlements)) {
        const effectiveScope = actorScope || (isSuperadmin ? { role: 'superadmin', isSuperadmin: true } : null);
        const settlementOut = await settlementSvc.applyDocumentSettlements(client, {
          contract: updContract.rows[0],
          impact,
          settlements,
          actor: String(actor).trim(),
          actorScope: effectiveScope,
          reason: String(reason).trim(),
          effectiveDate: effDateIst,
          idempotencyKey: cleanIdemKey,
          db,
        });
        cancelledDocuments = settlementOut.cancelledDocuments;
        adjustedDocuments = settlementOut.adjustedDocuments;
        replacementDocuments = settlementOut.replacementDocuments;
        financeReview = settlementOut.financeReview;
        settlementRecords = settlementOut.settlementRecords;
      } else {
        // Legacy direct service callers without explicit settlements map:
        // cancel unused unallocated advance receipts only; guard everything else.
        const billingEngine = require('./billingEngineService').createBillingEngineService({db});
        const handledFinanceCodes = new Set(['ALLOCATED_PAYMENTS_EXIST','CREDIT_ADJUSTMENTS_EXIST','WRITE_OFF_EXISTS','LINKED_ADJUSTMENTS_EXIST','DOCUMENT_ALREADY_CANCELLED','INVALID_DOCUMENT_STATE']);
        for(const doc of impact.documents) {
          if(doc.disposition!=='cancel_unused_advance') { financeReview.push({documentId:doc.id,documentNumber:doc.document_number,reason:'Finance review required: used service, payments, adjustments, or non-advance bill'});continue; }
          try {
            await billingEngine.cancelDocument(client,{documentId:doc.id,reason:`DCC cancellation: ${String(reason).trim()}`,actor});
            cancelledDocuments.push({documentId:doc.id,documentNumber:doc.document_number});
          } catch(err) {
            if(!handledFinanceCodes.has(err.code)) throw err;
            financeReview.push({documentId:doc.id,documentNumber:doc.document_number,reason:err.message,code:err.code});
          }
        }
      }

      if (!alreadyCancelled || contract.auto_renew || cancelledDailyJobsCount || relinkedDailyJobsCount || cancelledServiceJobs || cancelledAccounts.length || cancelledBookings.rowCount || removedRouteStops || impact.pendingChildIds.length || cancelledDocuments.length || adjustedDocuments.length || replacementDocuments.length || settlementRecords.length) await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, $2, $3, 'cancelled', $4, $5, $6::jsonb)`,
        [
          contractId,
          alreadyCancelled ? 'billing_settled' : 'cancelled',
          contract.status,
          String(actor).trim(),
          String(reason).trim(),
          JSON.stringify({
            cancelledDailyJobsCount, relinkedDailyJobsCount,
            cancelledEntitlementAccountIds: cancelledAccounts.map((a) => a.id),
            nonMonetaryVoid: true,
            cancelledServiceJobs, cancelledBookingIds: cancelledBookings.rows.map(b=>b.id),
            removedRouteStops, pendingChildIds: impact.pendingChildIds,
            cancelledDocuments, adjustedDocuments, replacementDocuments, financeReview,
            settlements: settlementRecords,
            effectiveDate: effDateIst,
            idempotencyKey: cleanIdemKey,
            duplicateCoverageReview: impact.independentCoverage,
            previewVersion: previewVersion || settlementSvc.computePreviewVersion(contract, impact),
          }),
        ]
      );

      if (settlementRecords.length > 0) {
        await client.query(
          `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
           VALUES ('contract', $1, 'DCC_CANCELLATION_SETTLED', $2, $3::jsonb, $4::jsonb)`,
          [
            String(contractId),
            String(actor).trim(),
            JSON.stringify({ status: contract.status, documents: impact.documents.map((d) => ({ id: d.id, documentNumber: d.document_number, status: d.document_status, outstanding: Number(d.outstanding_balance || 0) })) }),
            JSON.stringify({ reason: String(reason).trim(), effectiveDate: effDateIst, settlements: settlementRecords }),
          ]
        ).catch(() => null);
      }

      return {
        contract: updContract.rows[0],
        cancelledDailyJobsCount, relinkedDailyJobsCount,
        cancelledAccounts,
        cancelledServiceJobs, cancelledBookingIds:cancelledBookings.rows.map(b=>b.id), removedRouteStops,
        cancelledDocuments, adjustedDocuments, replacementDocuments, financeReview, settlementRecords,
        pendingChildIds:impact.pendingChildIds, duplicateCoverageReview:impact.independentCoverage,
        idempotentReplay:alreadyCancelled && settlementRecords.length === 0,
      };
    };

    return externalClient ? run(externalClient) : db.withTransaction(run);
  }

  return {
    toIstDateStr,
    inspectTrackedReservations,
    releaseAccountReservations,
    resolveAndLockDccEntitlement,
    assertIstValidityWindow,
    consumeForCompletedJob,
    reverseForDccJobOverride,
    punchDccJobWithEntitlement,
    overrideDccJobStatusWithEntitlement,
    expireElapsedDccEntitlements,
    cancelDccContractAndEntitlements,
  };
}

module.exports = {
  createDccEntError,
  toIstDateStr,
  createDccEntitlementService,
};

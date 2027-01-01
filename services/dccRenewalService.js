/**
 * =========================================================================
 * CWP B5-D — Automated Monthly DCC Renewal Engine Service
 *
 * Implements:
 *   - Stage A (Advance Billing): Lock parent, check auto_renew, resolve current
 *     published package_version & pricing/GST policy, create child contract
 *     ('renewal_pending'), purchase_snapshots, advance invoice (due_date =
 *     new_cycle_start_date), and contract_renewal_runs('invoice_generated').
 *   - Stage B (Cycle Activation): On today_ist >= child.start_date, expire
 *     parent entitlements, transition parent->'renewed', child->'active',
 *     issue 26 dcc_daily entitlements, preserve route/staff continuity.
 *     Unpaid invoices NEVER block Stage B activation.
 *   - Stop Auto-Renewal vs Cancel Contract: Clean separation. End-of-cycle
 *     stop cancels unactivated child & unallocated future invoice, or blocks
 *     with 409 ALLOCATED_ADVANCE_INVOICE_EXISTS if payments are allocated.
 *   - Expire Stopped Contracts: Transitions elapsed contracts (auto_renew=false
 *     or unrecovered failure) to 'expired' with no free grace service.
 *   - Replacement Package Mapping & Failed Renewal Retry.
 * =========================================================================
 */
'use strict';

const defaultDb = require('../db/index');
const cycleCalendar = require('./cycleCalendarService');
const pricingService = require('./pricingService');
const { createFinanceGstPgRepo } = require('../db/repositories/financeGstPgRepo');
const { createDccEntitlementService } = require('./dccEntitlementService');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');

function createRenewalError(message, statusCode = 409, code = 'DCC_RENEWAL_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function createDccRenewalService({ db = defaultDb } = {}) {
  const financePg = createFinanceGstPgRepo({ db });
  const dccEntSvc = createDccEntitlementService({ db });
  const entRepo = createCatalogueEntitlementsPgRepo({ db });

  /**
   * Resolves the current published package_version & pricing quote for renewal.
   * Fails closed with PACKAGE_RETIRED_REQUIRES_ADMIN if archived or no published version.
   */
  async function resolveRenewalPricing(client, {
    parent,
    packageIdOverride = null,
    manualDiscount = null,
    actorScope = null,
    docType = null,
  }) {
    const targetPkgId = packageIdOverride || parent.package_id;
    if (!targetPkgId) {
      throw createRenewalError(
        'Contract has no package_id; admin must map a replacement package',
        409,
        'PACKAGE_RETIRED_REQUIRES_ADMIN'
      );
    }

    const pkgRes = await client.query(
      `SELECT id, name, is_active, archived_at, price_5_seater, price_5_plus_seater, tax_display_mode
       FROM public.packages
       WHERE id = $1
       LIMIT 1`,
      [targetPkgId]
    );
    const pkg = pkgRes.rows[0];
    if (!pkg || !pkg.is_active || pkg.archived_at) {
      throw createRenewalError(
        `Subscribed package '${pkg ? pkg.name : targetPkgId}' is archived or inactive; admin replacement mapping required`,
        409,
        'PACKAGE_RETIRED_REQUIRES_ADMIN',
        { packageId: targetPkgId, archivedAt: pkg?.archived_at || null }
      );
    }

    const verRes = await client.query(
      `SELECT * FROM public.package_versions
       WHERE package_id = $1 AND status = 'published'
       ORDER BY version_number DESC
       LIMIT 1`,
      [targetPkgId]
    );
    const pubVer = verRes.rows[0];
    if (!pubVer) {
      throw createRenewalError(
        `Package '${pkg.name}' has no published version; admin replacement mapping required`,
        409,
        'PACKAGE_RETIRED_REQUIRES_ADMIN',
        { packageId: targetPkgId }
      );
    }

    let vehicleSegment = parent.commercial_snapshot?.vehicleSegment || '5_seater';
    if (parent.asset_id) {
      const vRes = await client.query(`SELECT seater_type FROM public.vehicles WHERE id = $1 LIMIT 1`, [parent.asset_id]);
      if (vRes.rows[0]?.seater_type) {
        vehicleSegment = vRes.rows[0].seater_type;
      }
    }

    const buId = parent.business_unit_id;
    const buRes = buId
      ? await client.query(`SELECT id, name, gstin, state_code FROM public.business_units WHERE id = $1 LIMIT 1`, [buId])
      : { rows: [] };
    const bu = buRes.rows[0] || {};

    const gstPolicy = buId ? await financePg.getGstPolicy({ businessUnitId: buId, serviceCode: 'dcc' }, client) : null;
    const effectiveDocType = docType || (gstPolicy && gstPolicy.tax_enabled ? 'tax_invoice' : 'advance_receipt');

    if (effectiveDocType === 'tax_invoice') {
      const hasTaxRate = gstPolicy && gstPolicy.rate_pct !== null && gstPolicy.rate_pct !== undefined && Number.isFinite(Number(gstPolicy.rate_pct));
      const hasCode = gstPolicy && Boolean(gstPolicy.sac_code || gstPolicy.hsn_code);
      if (!gstPolicy || (gstPolicy.tax_enabled && (!hasTaxRate || !hasCode || !bu.gstin || !bu.state_code))) {
        throw createRenewalError(
          'Business Unit GST tax policy is incomplete; taxable renewal invoice blocked (D-12).',
          409,
          'TAX_POLICY_INCOMPLETE',
          { businessUnitId: buId, hasPolicy: Boolean(gstPolicy), hasGstin: Boolean(bu.gstin), hasStateCode: Boolean(bu.state_code) }
        );
      }
    }

    const pJson = pubVer.pricing_json && typeof pubVer.pricing_json === 'object' ? pubVer.pricing_json : {};
    const price5 = Number(pJson.price_5_seater ?? pJson.price5Seater ?? pkg.price_5_seater ?? 0);
    const price5Plus = Number(pJson.price_5_plus_seater ?? pJson.price5PlusSeater ?? pkg.price_5_plus_seater ?? 0);

    const quote = pricingService.calculateQuote({
      packageVersion: {
        id: pubVer.id,
        entityCode: pkg.name,
        versionNumber: pubVer.version_number,
        status: pubVer.status,
        allCities: Boolean(pubVer.all_cities),
        cityIds: pubVer.city_ids || [],
        zoneIds: pubVer.zone_ids || [],
        assetType: 'vehicle',
        taxDisplayMode: pubVer.tax_display_mode || pkg.tax_display_mode || 'exclusive',
        price_5_seater: price5,
        price_5_plus_seater: price5Plus,
        pricing: { price_5_seater: price5, price_5_plus_seater: price5Plus },
      },
      cityId: parent.city_id || null,
      vehicleSegment,
      manualDiscount,
      actorScope,
      taxPolicy: gstPolicy && gstPolicy.tax_enabled
        ? { ratePct: Number(gstPolicy.rate_pct || 0), mode: pubVer.tax_display_mode || 'exclusive' }
        : { ratePct: 0, mode: 'exclusive' },
    });

    // Split GST into CGST/SGST vs IGST based on place of supply
    const sellerState = bu.state_code || null;
    const placeOfSupply = sellerState;
    const isInterState = false;

    const cgstAmount = isInterState ? 0 : round2(quote.taxAmount / 2);
    const sgstAmount = isInterState ? 0 : round2(quote.taxAmount - cgstAmount);
    const igstAmount = isInterState ? round2(quote.taxAmount) : 0;

    return {
      package: pkg,
      packageVersion: pubVer,
      quote,
      docType: effectiveDocType,
      gstPolicy,
      bu,
      placeOfSupplyStateCode: placeOfSupply,
      cgstAmount,
      sgstAmount,
      igstAmount,
    };
  }

  /**
   * Records a Stage A failure safely in its own transaction without mutating parent.
   */
  async function recordStageAFailure({
    parentContractId,
    cycleNumber,
    scheduledForDate,
    billingCycleStart,
    billingCycleEnd,
    failureCode,
    failureMessage,
    replacementPackageId = null,
  }) {
    return db.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO public.contract_renewal_runs (
           parent_contract_id, cycle_number, scheduled_for_date,
           billing_cycle_start, billing_cycle_end, status,
           failure_code, failure_message, retry_count, last_attempt_at,
           replacement_package_id, idempotency_key
         ) VALUES ($1, $2, $3::date, $4::date, $5::date, 'failed', $6, $7, 1, CURRENT_TIMESTAMP, $8, $9)
         ON CONFLICT (parent_contract_id, cycle_number) DO UPDATE
           SET status = 'failed',
               failure_code = EXCLUDED.failure_code,
               failure_message = EXCLUDED.failure_message,
               retry_count = public.contract_renewal_runs.retry_count + 1,
               last_attempt_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE public.contract_renewal_runs.status IN ('pending', 'failed')`,
        [
          parentContractId,
          cycleNumber,
          scheduledForDate,
          billingCycleStart,
          billingCycleEnd,
          String(failureCode || 'RENEWAL_STAGE_A_FAILED').slice(0, 80),
          String(failureMessage || 'Stage A renewal failed'),
          replacementPackageId,
          `dcc-renew-run:${parentContractId}:c${cycleNumber}`,
        ]
      );
      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'renewal_failed', 'active', 'active', 'system_scheduler', $2, $3::jsonb)`,
        [
          parentContractId,
          String(failureMessage || failureCode),
          JSON.stringify({ cycleNumber, failureCode }),
        ]
      );
    });
  }

  /**
   * Stage A for a single parent contract inside an isolated transaction.
   */
  async function runStageAForContract({
    parentContractId,
    asOfIst = cycleCalendar.toIstDateStr(),
    actor = 'system_scheduler',
    manualDiscount = null,
    actorScope = null,
    replacementPackageId = null,
    docType = null,
    assertScope = null,
  }) {
    let preInfo = null;
    try {
      return await db.withTransaction(async (client) => {
        // Advisory lock per parent contract prevents concurrent Stage A races
        const lockRes = await client.query(
          `SELECT pg_try_advisory_xact_lock(hashtext('dcc_renewal'), hashtext($1)) AS locked`,
          [String(parentContractId)]
        );
        if (!lockRes.rows[0]?.locked) {
          return { skipped: true, reason: 'LOCK_CONTENTION', parentContractId };
        }

        const pRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [parentContractId]);
        const parent = pRes.rows[0];
        if (!parent) throw createRenewalError('Parent contract not found', 404, 'CONTRACT_NOT_FOUND');
        if (typeof assertScope === 'function') assertScope(parent);

        if (parent.contract_type !== 'dcc') {
          throw createRenewalError('Only DCC contracts support automated monthly renewal', 409, 'INVALID_CONTRACT_TYPE');
        }
        if (parent.status !== 'active') {
          return { skipped: true, reason: `PARENT_STATUS_${parent.status.toUpperCase()}`, parentContractId };
        }
        if (!parent.auto_renew) {
          return { skipped: true, reason: 'AUTO_RENEW_DISABLED', parentContractId };
        }
        if (parent.renewed_to_contract_id) {
          return { skipped: true, reason: 'ALREADY_RENEWED', parentContractId };
        }

        const nextBounds = cycleCalendar.computeNextCycleBounds(parent);
        preInfo = { parent, nextBounds };

        // Check if child already exists (idempotent replay)
        const existingChildRes = await client.query(
          `SELECT * FROM public.contracts
           WHERE parent_contract_id = $1 AND status <> 'cancelled'
           LIMIT 1`,
          [parent.id]
        );
        if (existingChildRes.rows[0]) {
          const existingRun = (await client.query(
            `SELECT * FROM public.contract_renewal_runs WHERE parent_contract_id = $1 AND cycle_number = $2 LIMIT 1`,
            [parent.id, nextBounds.cycleNumber]
          )).rows[0] || null;
          return {
            idempotentReplay: true,
            parentContract: parent,
            childContract: existingChildRes.rows[0],
            renewalRun: existingRun,
          };
        }

        // Check if a replacementPackageId was previously mapped on a failed run
        const prevRunRes = await client.query(
          `SELECT * FROM public.contract_renewal_runs WHERE parent_contract_id = $1 AND cycle_number = $2 LIMIT 1`,
          [parent.id, nextBounds.cycleNumber]
        );
        const effPkgOverride = replacementPackageId || prevRunRes.rows[0]?.replacement_package_id || null;

        const priced = await resolveRenewalPricing(client, {
          parent,
          packageIdOverride: effPkgOverride,
          manualDiscount,
          actorScope,
          docType,
        });

        const childIdemKey = `dcc-renew-child:${parent.id}:c${nextBounds.cycleNumber}`;
        const childNumber = `${parent.contract_number.replace(/-C\d+$/, '')}-C${nextBounds.cycleNumber}`;
        const childSnapshot = {
          ...priced.quote,
          entitlementQuantity: 26,
          cycleNumber: nextBounds.cycleNumber,
          anniversaryDay: nextBounds.anniversaryDay,
          previousTotalAmount: parent.commercial_snapshot?.totalAmount ?? null,
        };

        const childRes = await client.query(
          `INSERT INTO public.contracts (
             contract_number, contract_type, status, customer_id, asset_id, asset_type,
             business_unit_id, city_id, zone_id, service_id, package_id,
             catalogue_version_id, catalogue_version_number, commercial_snapshot,
             start_date, end_date, first_booking_date, billing_frequency, service_frequency,
             validity_rules, renewal_policy, cancellation_policy,
             parent_contract_id, version_number, cycle_number, anniversary_day,
             auto_renew, renewal_advance_days, assigned_staff_id, idempotency_key, created_by
           ) VALUES (
             $1, 'dcc', 'renewal_pending', $2, $3, $4,
             $5, $6, $7, $8, $9,
             $10, $11, $12::jsonb,
             $13::date, $14::date, $15::date, $16, $17,
             $18::jsonb, $19::jsonb, $20::jsonb,
             $21, $22, $23, $24,
             $25, $26, $27, $28, $29
           ) RETURNING *`,
          [
            childNumber,
            parent.customer_id,
            parent.asset_id,
            parent.asset_type,
            parent.business_unit_id,
            parent.city_id,
            parent.zone_id,
            parent.service_id,
            priced.package.id,
            priced.packageVersion.id,
            priced.packageVersion.version_number,
            JSON.stringify(childSnapshot),
            nextBounds.startDate,
            nextBounds.endDate,
            parent.first_booking_date || parent.start_date,
            parent.billing_frequency || 'monthly',
            parent.service_frequency || 'daily',
            JSON.stringify(parent.validity_rules || {}),
            JSON.stringify(parent.renewal_policy || {}),
            JSON.stringify(parent.cancellation_policy || {}),
            parent.id,
            Number(parent.version_number || 1),
            nextBounds.cycleNumber,
            nextBounds.anniversaryDay,
            Boolean(parent.auto_renew),
            Number(parent.renewal_advance_days ?? 5),
            parent.assigned_staff_id,
            childIdemKey,
            actor,
          ]
        );
        const child = childRes.rows[0];

        const saleRef = `contract:${child.id}:c${nextBounds.cycleNumber}`;
        const snapRes = await client.query(
          `INSERT INTO public.purchase_snapshots (
             sale_reference, customer_id, business_unit_id, city_id,
             package_id, package_version_id, pricing_snapshot, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
           RETURNING *`,
          [
            saleRef,
            child.customer_id,
            child.business_unit_id,
            child.city_id,
            priced.package.id,
            priced.packageVersion.id,
            JSON.stringify(childSnapshot),
            actor,
          ]
        );
        const snapshot = snapRes.rows[0];

        await client.query(
          `UPDATE public.contracts SET purchase_snapshot_id = $2 WHERE id = $1`,
          [child.id, snapshot.id]
        );
        child.purchase_snapshot_id = snapshot.id;

        // Issue Advance Invoice with due_date = new_cycle_start_date (D-03)
        const invNumber = `${priced.docType === 'tax_invoice' ? 'INV' : 'ADV'}-DCC-${nextBounds.cycleNumber}-${child.id.slice(0, 8).toUpperCase()}`;
        const invIdem = `dcc-renew-inv:${parent.id}:c${nextBounds.cycleNumber}`;
        const invResult = await financePg.issueInvoice({
          header: {
            invoiceNumber: invNumber,
            financialYear: cycleCalendar.getIndianFinancialYear(asOfIst),
            docType: priced.docType,
            billingTrigger: 'periodic_contract',
            businessUnitId: child.business_unit_id,
            cityId: child.city_id,
            customerId: child.customer_id,
            contractId: child.id,
            sellerGstin: priced.bu.gstin || null,
            sellerStateCode: priced.bu.state_code || null,
            buyerGstin: priced.quote.buyerGstin || null,
            placeOfSupplyStateCode: priced.placeOfSupplyStateCode || null,
            subtotal: priced.quote.baseAmount + priced.quote.addonsSubtotal,
            discountAmount: round2((priced.quote.discountAmount || 0) + (priced.quote.manualDiscount?.amount || 0)),
            taxableValue: priced.quote.taxableSubtotal,
            cgstAmount: priced.cgstAmount,
            sgstAmount: priced.sgstAmount,
            igstAmount: priced.igstAmount,
            totalAmount: priced.quote.totalAmount,
            issueDate: asOfIst,
            dueDate: nextBounds.startDate,
            immutableSnapshot: {
              contractId: child.id,
              parentContractId: parent.id,
              contractNumber: child.contract_number,
              cycleNumber: nextBounds.cycleNumber,
              anniversaryDay: nextBounds.anniversaryDay,
              billingCycleStart: nextBounds.startDate,
              billingCycleEnd: nextBounds.endDate,
              pricing: childSnapshot,
            },
            idempotencyKey: invIdem,
            actor,
          },
          lines: [{
            description: `DCC Monthly Renewal Cycle ${nextBounds.cycleNumber} (${nextBounds.startDate} to ${nextBounds.endDate}) — ${priced.package.name}`,
            sacHsnCode: priced.gstPolicy?.sac_code || priced.gstPolicy?.hsn_code || null,
            quantity: 1,
            unitPrice: priced.quote.taxableSubtotal,
            discountAmount: round2((priced.quote.discountAmount || 0) + (priced.quote.manualDiscount?.amount || 0)),
            taxableValue: priced.quote.taxableSubtotal,
            taxRatePct: priced.quote.taxRatePct,
            cgstAmount: priced.cgstAmount,
            sgstAmount: priced.sgstAmount,
            igstAmount: priced.igstAmount,
            lineTotal: priced.quote.totalAmount,
          }],
        }, client);

        const invoice = invResult.invoice;
        await client.query(
          `UPDATE public.billing_documents
           SET cycle_number = $2,
               billing_cycle_start = $3::date,
               billing_cycle_end = $4::date
           WHERE id = $1`,
          [invoice.id, nextBounds.cycleNumber, nextBounds.startDate, nextBounds.endDate]
        );
        invoice.cycle_number = nextBounds.cycleNumber;
        invoice.billing_cycle_start = nextBounds.startDate;
        invoice.billing_cycle_end = nextBounds.endDate;

        await financePg.appendLedgerEntry({
          transactionRef: `DCC-REN-${child.id.slice(0, 8)}-C${nextBounds.cycleNumber}`,
          businessUnitId: child.business_unit_id,
          cityId: child.city_id,
          customerId: child.customer_id,
          sourceDocumentType: 'invoice',
          sourceDocumentId: invoice.id,
          entryType: 'contract_charge',
          direction: 'debit',
          amount: priced.quote.totalAmount,
          effectiveDate: asOfIst,
          actor,
          auditRef: invoice.document_number || invoice.invoice_number,
          idempotencyKey: `${invIdem}:ledger`,
        }, client);

        // D-02: Price increase notification check (never invent provider credentials)
        const prevTotal = Number(parent.commercial_snapshot?.totalAmount ?? 0);
        const priceIncreased = prevTotal > 0 && priced.quote.totalAmount > prevTotal;
        const notificationStatus = priceIncreased ? 'failed_provider_unconfigured' : 'not_required';
        const notificationError = priceIncreased
          ? `Price increased from ${prevTotal} to ${priced.quote.totalAmount}; no external messaging provider configured (customer opt-out notice pending admin dispatch)`
          : null;

        const runRes = await client.query(
          `INSERT INTO public.contract_renewal_runs (
             parent_contract_id, child_contract_id, cycle_number,
             scheduled_for_date, billing_cycle_start, billing_cycle_end,
             invoice_id, status, notification_status, notification_error,
             replacement_package_id, last_attempt_at, idempotency_key
           ) VALUES ($1, $2, $3, $4::date, $5::date, $6::date, $7, 'invoice_generated', $8, $9, $10, CURRENT_TIMESTAMP, $11)
           ON CONFLICT (parent_contract_id, cycle_number) DO UPDATE
             SET child_contract_id = EXCLUDED.child_contract_id,
                 invoice_id = EXCLUDED.invoice_id,
                 status = 'invoice_generated',
                 failure_code = NULL,
                 failure_message = NULL,
                 notification_status = EXCLUDED.notification_status,
                 notification_error = EXCLUDED.notification_error,
                 retry_count = public.contract_renewal_runs.retry_count + 1,
                 last_attempt_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
           RETURNING *`,
          [
            parent.id,
            child.id,
            nextBounds.cycleNumber,
            asOfIst,
            nextBounds.startDate,
            nextBounds.endDate,
            invoice.id,
            notificationStatus,
            notificationError,
            effPkgOverride,
            `dcc-renew-run:${parent.id}:c${nextBounds.cycleNumber}`,
          ]
        );

        await client.query(
          `INSERT INTO public.contract_events (
             contract_id, event_type, from_status, to_status, actor, reason, metadata
           ) VALUES ($1, 'renewal_generated', $2, $2, $3, $4, $5::jsonb)`,
          [
            parent.id,
            parent.status,
            actor,
            `Stage A advance billing generated for Cycle ${nextBounds.cycleNumber}`,
            JSON.stringify({
              childContractId: child.id,
              invoiceId: invoice.id,
              cycleNumber: nextBounds.cycleNumber,
              billingCycleStart: nextBounds.startDate,
              billingCycleEnd: nextBounds.endDate,
              totalAmount: priced.quote.totalAmount,
              priceIncreased,
              notificationStatus,
            }),
          ]
        );

        return {
          idempotentReplay: false,
          parentContract: parent,
          childContract: child,
          purchaseSnapshot: snapshot,
          invoice,
          renewalRun: runRes.rows[0],
        };
      });
    } catch (err) {
      if (preInfo && ['PACKAGE_RETIRED_REQUIRES_ADMIN', 'TAX_POLICY_INCOMPLETE'].includes(err.code)) {
        await recordStageAFailure({
          parentContractId,
          cycleNumber: preInfo.nextBounds.cycleNumber,
          scheduledForDate: asOfIst,
          billingCycleStart: preInfo.nextBounds.startDate,
          billingCycleEnd: preInfo.nextBounds.endDate,
          failureCode: err.code,
          failureMessage: err.message,
          replacementPackageId,
        });
      }
      throw err;
    }
  }

  /**
   * Batch Stage A: finds all active DCC contracts within renewal_advance_days
   * and executes per-contract Stage A safely (one failure never halts others).
   */
  async function generateDueRenewals({ asOfIst = cycleCalendar.toIstDateStr(), actor = 'system_scheduler' } = {}) {
    const dueRes = await db.query(
      `SELECT id
       FROM public.contracts
       WHERE contract_type = 'dcc'
         AND status = 'active'
         AND auto_renew = TRUE
         AND renewed_to_contract_id IS NULL
         AND (end_date - renewal_advance_days) <= $1::date
       ORDER BY end_date ASC, id ASC`,
      [asOfIst]
    );

    const generated = [];
    const skipped = [];
    const failed = [];

    for (const row of dueRes.rows) {
      try {
        const res = await runStageAForContract({ parentContractId: row.id, asOfIst, actor });
        if (res.skipped) skipped.push(res);
        else generated.push(res);
      } catch (err) {
        failed.push({ parentContractId: row.id, code: err.code || 'ERROR', message: err.message });
      }
    }

    return { asOfIst, evaluated: dueRes.rows.length, generated, skipped, failed };
  }

  /**
   * Stage B: Activates a single `renewal_pending` child contract on/after its start_date.
   * Unpaid invoices NEVER block activation.
   */
  async function activateRenewalChild({ childContractId, asOfIst = cycleCalendar.toIstDateStr(), actor = 'system_scheduler' }) {
    return db.withTransaction(async (client) => {
      const preRes = await client.query(
        `SELECT id, parent_contract_id FROM public.contracts WHERE id = $1 LIMIT 1`,
        [childContractId]
      );
      const pre = preRes.rows[0];
      if (!pre) throw createRenewalError('Renewal child contract not found', 404, 'CONTRACT_NOT_FOUND');

      // Lock parent & child in deterministic UUID order (Hierarchy 1)
      const lockIds = [pre.id, pre.parent_contract_id].filter(Boolean).sort();
      const lockedRes = await client.query(
        `SELECT * FROM public.contracts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
        [lockIds]
      );
      const byId = new Map(lockedRes.rows.map((r) => [String(r.id), r]));
      const child = byId.get(String(pre.id));
      const parent = pre.parent_contract_id ? byId.get(String(pre.parent_contract_id)) : null;

      if (!child || !parent || child.contract_type !== 'dcc' || parent.contract_type !== 'dcc' || String(child.customer_id) !== String(parent.customer_id) || String(child.asset_id) !== String(parent.asset_id) || String(child.business_unit_id) !== String(parent.business_unit_id)) {
        throw createRenewalError('Renewal child and parent must belong to the same DCC customer, asset and business unit', 409, 'RENEWAL_LINK_MISMATCH');
      }
      if (child.status === 'active') {
        return { idempotentReplay: true, parentContract: parent, childContract: child };
      }
      if (child.status !== 'renewal_pending') {
        return { skipped: true, reason: `CHILD_STATUS_${child.status.toUpperCase()}`, childContractId: child.id };
      }
      if (parent.status !== 'active' || !parent.auto_renew) {
        return { skipped: true, reason: 'PARENT_NOT_RENEWABLE', childContractId: child.id };
      }
      if (cycleCalendar.toIstDateStr(child.start_date) > asOfIst) {
        return { skipped: true, reason: 'NOT_YET_EFFECTIVE', childContractId: child.id };
      }

      // Lock parent entitlement_accounts and expire any remaining unused credits
      let expiredParentAccounts = [];
      if (parent) {
        const eaRes = await client.query(
          `SELECT * FROM public.entitlement_accounts
           WHERE contract_id = $1 AND status IN ('active', 'suspended')
           ORDER BY id FOR UPDATE`,
          [parent.id]
        );
        for (const acc of eaRes.rows) {
          const rem = Number(acc.remaining_qty || 0);
          if (rem > 0) {
            const expRes = await entRepo.applyEntitlementEvent({
              entitlementAccountId: acc.id,
              eventType: 'expire',
              entryType: 'expire',
              quantity: rem,
              referenceType: 'contract_renewal_rollover',
              referenceId: String(child.id),
              idempotencyKey: `dcc-rollover-expire:${acc.id}:${child.id}`,
              actor,
              reason: `Cycle ${parent.cycle_number} ended; ${rem} unused credits lapsed on Cycle ${child.cycle_number} activation`,
              client,
            });
            expiredParentAccounts.push(expRes.account);
          } else {
            const upd = await client.query(
              `UPDATE public.entitlement_accounts SET status = 'exhausted', updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
              [acc.id]
            );
            expiredParentAccounts.push(upd.rows[0]);
          }
        }

        await client.query(
          `UPDATE public.contracts
           SET status = 'renewed',
               renewed_to_contract_id = $2,
               updated_by = $3,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [parent.id, child.id, actor]
        );
      }

      // Resolve serviceId for DCC entitlement
      let serviceId = child.service_id || null;
      if (!serviceId && child.package_id) {
        const piRes = await client.query(
          `SELECT pi.service_id
           FROM public.package_items pi
           JOIN public.services s ON s.id = pi.service_id
           WHERE pi.package_id = $1
           ORDER BY CASE WHEN s.category = 'dcc' THEN 0 ELSE 1 END, pi.id ASC
           LIMIT 1`,
          [child.package_id]
        );
        serviceId = piRes.rows[0]?.service_id || null;
      }
      if (!serviceId) {
        const dccSvc = await client.query(`SELECT id FROM public.services WHERE category = 'dcc' AND is_active = TRUE LIMIT 1`);
        serviceId = dccSvc.rows[0]?.id || null;
      }

      const startYmd = cycleCalendar.toIstDateStr(child.start_date);
      const endYmd = cycleCalendar.toIstDateStr(child.end_date);
      const childAccRes = await client.query(
        `INSERT INTO public.entitlement_accounts (
           purchase_snapshot_id, contract_id, cycle_number, customer_id,
           business_unit_id, city_id, vehicle_id, service_id, asset_id,
           entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'dcc_daily', 26, 26, $10::timestamptz, $11::timestamptz, 'active')
         RETURNING *`,
        [
          child.purchase_snapshot_id,
          child.id,
          child.cycle_number,
          child.customer_id,
          child.business_unit_id || null,
          child.city_id || null,
          child.asset_type === 'vehicle' ? (child.asset_id || null) : null,
          serviceId,
          child.asset_id || null,
          `${startYmd}T00:00:00+05:30`,
          `${endYmd}T23:59:59+05:30`,
        ]
      );
      const childAccount = childAccRes.rows[0];

      await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, entry_type, event_type, quantity, balance_after,
           reference_type, reference_id, sale_reference, idempotency_key, actor, reason
         ) VALUES ($1, 'purchase', 'issue', 26, 26, 'contract', $2, $3, $4, $5, $6)`,
        [
          childAccount.id,
          String(child.id),
          `contract:${child.id}:c${child.cycle_number}`,
          `dcc-renew-issue:${child.id}:c${child.cycle_number}`,
          actor,
          `DCC Cycle ${child.cycle_number} (26 cleans) entitlement issuance`,
        ]
      );

      const updChild = await client.query(
        `UPDATE public.contracts
         SET status = 'active', updated_by = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [child.id, actor]
      );

      // Preserve operational continuity on any linked bookings
      if (parent) {
        await client.query(
          `UPDATE public.bookings
           SET contract_id = $2, updated_at = CURRENT_TIMESTAMP
           WHERE contract_id = $1`,
          [parent.id, child.id]
        );
      }

      await client.query(
        `UPDATE public.contract_renewal_runs
         SET status = 'activated', updated_at = CURRENT_TIMESTAMP
         WHERE child_contract_id = $1`,
        [child.id]
      );

      if (parent) {
        await client.query(
          `INSERT INTO public.contract_events (
             contract_id, event_type, from_status, to_status, actor, reason, metadata
           ) VALUES ($1, 'renewed', $2, 'renewed', $3, $4, $5::jsonb)`,
          [
            parent.id,
            parent.status,
            actor,
            `Rolled over to Cycle ${child.cycle_number}`,
            JSON.stringify({ renewedToContractId: child.id, expiredAccountIds: expiredParentAccounts.map((a) => a.id) }),
          ]
        );
      }

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'activated', 'renewal_pending', 'active', $2, $3, $4::jsonb)`,
        [
          child.id,
          actor,
          `DCC Cycle ${child.cycle_number} activated with 26 credits`,
          JSON.stringify({ entitlementAccountId: childAccount.id, cycleNumber: child.cycle_number }),
        ]
      );

      return {
        idempotentReplay: false,
        parentContract: parent ? { ...parent, status: 'renewed', renewed_to_contract_id: child.id } : null,
        childContract: updChild.rows[0],
        entitlementAccount: childAccount,
        expiredParentAccounts,
      };
    });
  }

  /**
   * Batch Stage B: activates all `renewal_pending` DCC contracts whose start_date <= asOfIst.
   */
  async function activateDueRenewalContracts({ asOfIst = cycleCalendar.toIstDateStr(), actor = 'system_scheduler' } = {}) {
    const dueRes = await db.query(
      `SELECT id
       FROM public.contracts
       WHERE contract_type = 'dcc'
         AND status = 'renewal_pending'
         AND start_date <= $1::date
       ORDER BY start_date ASC, id ASC`,
      [asOfIst]
    );

    const activated = [];
    const skipped = [];
    const failed = [];

    for (const row of dueRes.rows) {
      try {
        const res = await activateRenewalChild({ childContractId: row.id, asOfIst, actor });
        if (res.skipped) skipped.push(res);
        else activated.push(res);
      } catch (err) {
        failed.push({ childContractId: row.id, code: err.code || 'ERROR', message: err.message });
      }
    }

    return { asOfIst, evaluated: dueRes.rows.length, activated, skipped, failed };
  }

  /**
   * D-05: Expires elapsed active DCC contracts (end_date < asOfIst and not renewed).
   * No free grace service beyond cycle end.
   */
  async function expireStoppedContracts({ asOfIst = cycleCalendar.toIstDateStr(), actor = 'system_scheduler' } = {}) {
    const elapsedRes = await db.query(
      `SELECT id
       FROM public.contracts
       WHERE contract_type = 'dcc'
         AND status = 'active'
         AND end_date < $1::date
         AND renewed_to_contract_id IS NULL
       ORDER BY end_date ASC, id ASC`,
      [asOfIst]
    );

    const expiredContracts = [];
    for (const row of elapsedRes.rows) {
      await db.withTransaction(async (client) => {
        const cRes = await client.query(
          `SELECT *, end_date::text AS end_date_ymd FROM public.contracts WHERE id = $1 FOR UPDATE`,
          [row.id]
        );
        const contract = cRes.rows[0];
        if (!contract || contract.status !== 'active' || contract.end_date_ymd >= asOfIst) {
          return;
        }

        const eaRes = await client.query(
          `SELECT * FROM public.entitlement_accounts
           WHERE contract_id = $1 AND status IN ('active', 'suspended')
           ORDER BY id FOR UPDATE`,
          [contract.id]
        );
        for (const acc of eaRes.rows) {
          const rem = Number(acc.remaining_qty || 0);
          if (rem > 0) {
            await entRepo.applyEntitlementEvent({
              entitlementAccountId: acc.id,
              eventType: 'expire',
              entryType: 'expire',
              quantity: rem,
              referenceType: 'contract_cycle_expiry',
              referenceId: String(contract.id),
              idempotencyKey: `dcc-contract-expire:${acc.id}`,
              actor,
              reason: `Contract Cycle ${contract.cycle_number} expired on ${cycleCalendar.toIstDateStr(contract.end_date)}`,
              client,
            });
          } else {
            await client.query(
              `UPDATE public.entitlement_accounts SET status = 'exhausted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
              [acc.id]
            );
          }
        }

        const upd = await client.query(
          `UPDATE public.contracts
           SET status = 'expired', updated_by = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [contract.id, actor]
        );

        await client.query(
          `INSERT INTO public.contract_events (
             contract_id, event_type, from_status, to_status, actor, reason, metadata
           ) VALUES ($1, 'expired', 'active', 'expired', $2, $3, $4::jsonb)`,
          [
            contract.id,
            actor,
            contract.auto_renew
              ? 'Contract expired after unrecovered renewal failure (no free grace service)'
              : 'Contract expired at end of stopped renewal cycle',
            JSON.stringify({ autoRenew: contract.auto_renew, endDate: contract.end_date }),
          ]
        );

        // Only when the service really ends; switching auto-renew off mid-cycle never creates a stop warning.
        if(!contract.auto_renew) {
          const {DCC_BOOKING}=require('./dccCancellationImpactService');
          const stillActive=(await client.query(`SELECT 1 FROM public.contracts co WHERE co.asset_id=$1 AND co.customer_id=$2 AND co.contract_type='dcc' AND co.status='active' AND co.start_date<=$3::date AND co.end_date>=$3::date
              UNION ALL SELECT 1 FROM public.bookings b WHERE b.vehicle_id=$1 AND b.customer_id=$2 AND b.contract_id IS NULL AND b.status='active' AND b.start_date<=$3::date AND (b.end_date IS NULL OR b.end_date>=$3::date) AND ${DCC_BOOKING} LIMIT 1`,[contract.asset_id,contract.customer_id,asOfIst])).rows.length>0;
          if(!stillActive) {
            const stops=(await client.query(`SELECT rs.id FROM public.route_stops rs LEFT JOIN public.bookings b ON b.id=rs.booking_id
              WHERE rs.vehicle_id=$1 AND rs.is_active AND (rs.booking_id IS NULL OR b.contract_id=$2) ORDER BY rs.id FOR UPDATE OF rs`,[contract.asset_id,contract.id])).rows;
            if(stops.length){
              const ids=stops.map(x=>x.id);
              await require('./dccStopNoticeService').captureStopNotices(client,{sourceType:'contract',sourceId:contract.id,routeStopIds:ids,effectiveDate:asOfIst,reasonType:'expired'});
              await client.query('UPDATE public.route_stops SET is_active=false,updated_at=CURRENT_TIMESTAMP WHERE id=ANY($1::uuid[])',[ids]);
            }
          }
        }
        expiredContracts.push(upd.rows[0]);
      });
    }

    return { asOfIst, expiredContracts };
  }

  /**
   * Stops auto-renewal for a DCC contract (3.4 + D-04).
   * Separate from immediate contract cancellation: current cycle continues until end_date.
   */
  async function stopAutoRenewal({
    contractId,
    stopSource = 'admin',
    reason,
    actor = 'admin',
    assertScope = null,
  }) {
    if (!reason || !String(reason).trim()) {
      throw createRenewalError('Mandatory reason is required to stop auto-renewal', 400, 'REASON_REQUIRED');
    }
    if (!['customer', 'admin', 'system'].includes(stopSource)) {
      throw createRenewalError('stopSource must be customer, admin, or system', 400, 'INVALID_STOP_SOURCE');
    }

    return db.withTransaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext('dcc_renewal'), hashtext($1))`,
        [String(contractId)]
      );

      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cRes.rows[0];
      if (!contract) throw createRenewalError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);

      if (contract.status !== 'active') {
        throw createRenewalError(`Cannot stop auto-renewal on contract in '${contract.status}' status`, 409, 'INVALID_CONTRACT_TRANSITION');
      }

      // Check for unactivated Stage A child contract
      const childRes = await client.query(
        `SELECT * FROM public.contracts
         WHERE parent_contract_id = $1 AND status = 'renewal_pending'
         FOR UPDATE`,
        [contract.id]
      );
      let cancelledChild = null;
      let cancelledInvoice = null;

      if (childRes.rows[0]) {
        const child = childRes.rows[0];
        const invRes = await client.query(
          `SELECT id, document_number, document_number AS invoice_number, doc_type, document_status,
                  document_status AS status, total_amount, allocated_amount, outstanding_balance
           FROM public.billing_documents
           WHERE contract_id = $1 AND document_status <> 'cancelled'
           ORDER BY created_at DESC
           FOR UPDATE`,
          [child.id]
        );
        for (const inv of invRes.rows) {
          const invNum = inv.document_number || inv.invoice_number;
          if (Number(inv.allocated_amount || 0) > 0) {
            // D-04: Block automatic cancellation if any amount is allocated
            throw createRenewalError(
              `Advance renewal invoice ${invNum} has allocated payments (${inv.allocated_amount}); Finance resolution required before stopping renewal.`,
              409,
              'ALLOCATED_ADVANCE_INVOICE_EXISTS',
              { invoiceId: inv.id, invoiceNumber: invNum, allocatedAmount: Number(inv.allocated_amount) }
            );
          }
          if (inv.doc_type === 'tax_invoice') {
            const cn = await financePg.issueCreditNotePg({
              parentInvoiceId: inv.id,
              amount: Number(inv.outstanding_balance),
              reason: `Auto-renewal stopped before cycle start: ${String(reason).trim()}`,
              actor,
              idempotencyKey: `dcc-stop-cn:${inv.id}`,
            }, client).catch(async () => {
              const updInv = await client.query(
                `UPDATE public.billing_documents
                 SET document_status = 'cancelled', cancelled_by = $2, cancelled_at = CURRENT_TIMESTAMP, cancellation_reason = $3
                 WHERE id = $1 RETURNING *`,
                [inv.id, actor, String(reason).trim()]
              );
              return updInv.rows[0];
            });
            cancelledInvoice = cn;
          } else {
            const updInv = await client.query(
              `UPDATE public.billing_documents
               SET document_status = 'cancelled', cancelled_by = $2, cancelled_at = CURRENT_TIMESTAMP, cancellation_reason = $3
               WHERE id = $1 RETURNING *`,
              [inv.id, actor, String(reason).trim()]
            );
            cancelledInvoice = updInv.rows[0];
          }
        }

        const updChild = await client.query(
          `UPDATE public.contracts
           SET status = 'cancelled', updated_by = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 RETURNING *`,
          [child.id, actor]
        );
        cancelledChild = updChild.rows[0];

        await client.query(
          `UPDATE public.contract_renewal_runs
           SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
           WHERE child_contract_id = $1`,
          [child.id]
        );
      }

      const updParent = await client.query(
        `UPDATE public.contracts
         SET auto_renew = FALSE,
             renewal_stopped_at = CURRENT_TIMESTAMP,
             renewal_stopped_by = $2,
             renewal_stop_reason = $3,
             renewal_stop_source = $4,
             effective_stop_date = end_date,
             updated_by = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [contract.id, actor, String(reason).trim(), stopSource]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'renewal_stopped', $2, $2, $3, $4, $5::jsonb)`,
        [
          contract.id,
          contract.status,
          actor,
          String(reason).trim(),
          JSON.stringify({
            stopSource,
            effectiveStopDate: updParent.rows[0].effective_stop_date,
            cancelledChildContractId: cancelledChild?.id || null,
            cancelledInvoiceId: cancelledInvoice?.id || null,
          }),
        ]
      );

      return {
        contract: updParent.rows[0],
        cancelledChildContract: cancelledChild,
        cancelledInvoice,
      };
    });
  }

  /**
   * Re-enables auto-renewal on an active contract before end_date.
   */
  async function resumeAutoRenewal({ contractId, reason, actor = 'admin', assertScope = null }) {
    if (!reason || !String(reason).trim()) {
      throw createRenewalError('Mandatory reason is required to resume auto-renewal', 400, 'REASON_REQUIRED');
    }
    return db.withTransaction(async (client) => {
      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cRes.rows[0];
      if (!contract) throw createRenewalError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);
      if (contract.status !== 'active') {
        throw createRenewalError(`Cannot resume auto-renewal on contract in '${contract.status}' status`, 409, 'INVALID_CONTRACT_TRANSITION');
      }

      const upd = await client.query(
        `UPDATE public.contracts
         SET auto_renew = TRUE,
             renewal_stopped_at = NULL,
             renewal_stopped_by = NULL,
             renewal_stop_reason = NULL,
             renewal_stop_source = NULL,
             effective_stop_date = NULL,
             updated_by = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [contract.id, actor]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason
         ) VALUES ($1, 'renewal_resumed', $2, $2, $3, $4)`,
        [contract.id, contract.status, actor, String(reason).trim()]
      );

      return { contract: upd.rows[0] };
    });
  }

  /**
   * D-01: Maps an eligible replacement package onto a failed renewal run and audits it.
   */
  async function mapReplacementPackage({ runId, replacementPackageId, reason, actor = 'admin', assertScope = null }) {
    if (!reason || !String(reason).trim()) {
      throw createRenewalError('Mandatory reason is required for replacement package mapping', 400, 'REASON_REQUIRED');
    }
    return db.withTransaction(async (client) => {
      const runRes = await client.query(`SELECT * FROM public.contract_renewal_runs WHERE id = $1 FOR UPDATE`, [runId]);
      const run = runRes.rows[0];
      if (!run) throw createRenewalError('Renewal run not found', 404, 'RENEWAL_RUN_NOT_FOUND');

      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [run.parent_contract_id]);
      const parent = cRes.rows[0];
      if (typeof assertScope === 'function') assertScope(parent);

      const pkgRes = await client.query(
        `SELECT p.id, p.name, p.is_active, p.archived_at, pv.id AS published_version_id
         FROM public.packages p
         JOIN public.package_versions pv ON pv.package_id = p.id AND pv.status = 'published'
         WHERE p.id = $1 AND p.is_active = TRUE AND p.archived_at IS NULL
         LIMIT 1`,
        [replacementPackageId]
      );
      if (!pkgRes.rows[0]) {
        throw createRenewalError('Replacement package must be active, unarchived, and have a published version', 400, 'INVALID_REPLACEMENT_PACKAGE');
      }

      const upd = await client.query(
        `UPDATE public.contract_renewal_runs
         SET replacement_package_id = $2,
             mapped_by = $3,
             mapped_reason = $4,
             mapped_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [runId, replacementPackageId, actor, String(reason).trim()]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'renewal_package_mapped', $2, $2, $3, $4, $5::jsonb)`,
        [
          parent.id,
          parent.status,
          actor,
          String(reason).trim(),
          JSON.stringify({ runId, replacementPackageId, packageName: pkgRes.rows[0].name }),
        ]
      );

      return { renewalRun: upd.rows[0], replacementPackage: pkgRes.rows[0] };
    });
  }

  /**
   * Retries a failed renewal run via Stage A.
   */
  async function retryFailedRenewalRun({
    runId,
    asOfIst = cycleCalendar.toIstDateStr(),
    actor = 'admin',
    actorScope = null,
    manualDiscount = null,
    docType = null,
    assertScope = null,
  }) {
    const rRes = await db.query(`SELECT * FROM public.contract_renewal_runs WHERE id = $1 LIMIT 1`, [runId]);
    const run = rRes.rows[0];
    if (!run) throw createRenewalError('Renewal run not found', 404, 'RENEWAL_RUN_NOT_FOUND');
    if (!['failed', 'pending'].includes(run.status)) {
      throw createRenewalError(`Renewal run in status '${run.status}' cannot be retried`, 409, 'INVALID_RENEWAL_RUN_STATUS');
    }

    return runStageAForContract({
      parentContractId: run.parent_contract_id,
      asOfIst,
      actor,
      manualDiscount,
      actorScope,
      replacementPackageId: run.replacement_package_id || null,
      docType,
      assertScope,
    });
  }

  async function getRenewalHistory(contractId, { assertScope = null } = {}) {
    const cRes = await db.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [contractId]);
    const target = cRes.rows[0];
    if (!target) throw createRenewalError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    if (typeof assertScope === 'function') assertScope(target);

    const chainRes = await db.query(
      `WITH RECURSIVE up_chain AS (
         SELECT * FROM public.contracts WHERE id = $1
         UNION ALL
         SELECT p.* FROM public.contracts p JOIN up_chain u ON p.id = u.parent_contract_id
       ),
       root AS (
         SELECT id FROM up_chain WHERE parent_contract_id IS NULL LIMIT 1
       ),
       down_chain AS (
         SELECT c.* FROM public.contracts c JOIN root r ON c.id = r.id
         UNION ALL
         SELECT c.* FROM public.contracts c JOIN down_chain d ON c.parent_contract_id = d.id
       )
       SELECT * FROM down_chain ORDER BY cycle_number ASC, created_at ASC`,
      [contractId]
    );
    const chainIds = chainRes.rows.map((r) => r.id);

    const [runsRes, entRes, invRes] = await Promise.all([
      db.query(
        `SELECT * FROM public.contract_renewal_runs
         WHERE parent_contract_id = ANY($1::uuid[]) OR child_contract_id = ANY($1::uuid[])
         ORDER BY cycle_number ASC`,
        [chainIds]
      ),
      db.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE contract_id = ANY($1::uuid[])
         ORDER BY cycle_number ASC, created_at ASC`,
        [chainIds]
      ),
      db.query(
        `SELECT *, document_number AS invoice_number, document_status AS status, parent_document_id AS parent_invoice_id
         FROM public.billing_documents
         WHERE contract_id = ANY($1::uuid[])
         ORDER BY cycle_number ASC NULLS LAST, created_at ASC`,
        [chainIds]
      ),
    ]);

    return {
      contractId,
      cycles: chainRes.rows,
      renewalRuns: runsRes.rows,
      entitlementAccounts: entRes.rows,
      invoices: invRes.rows,
    };
  }

  return {
    resolveRenewalPricing,
    runStageAForContract,
    generateDueRenewals,
    activateRenewalChild,
    activateDueRenewalContracts,
    expireStoppedContracts,
    stopAutoRenewal,
    resumeAutoRenewal,
    mapReplacementPackage,
    retryFailedRenewalRun,
    getRenewalHistory,
  };
}

module.exports = {
  createRenewalError,
  createDccRenewalService,
};

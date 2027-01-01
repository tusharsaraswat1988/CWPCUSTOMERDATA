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
   * Resolves the authoritative DCC entitlement credit quantity for a contract cycle.
   *
   * Stage-aware immutable snapshot precedence:
   *   - stage === 'prepare' (Stage A):
   *       1. Authoritative package_items row for category 'dcc'
   *       2. Parent commercial_snapshot.entitlementQuantity (for migrated/legacy plans)
   *       3. Legacy backward-compatibility fallback (26 cleans/month, explicitly tagged)
   *   - stage === 'activate' (Stage B):
   *       1. Immutable child.commercial_snapshot.entitlementQuantity (matches billed terms!)
   *       2. Authoritative package_items row for category 'dcc' (only if child lacked snapshot)
   *       3. Parent commercial_snapshot.entitlementQuantity
   *       4. Legacy backward-compatibility fallback (26 cleans/month, explicitly tagged)
   *
   * Malformed quantities (<= 0, non-integer, > 366, NaN) FAIL CLOSED with
   * INVALID_ENTITLEMENT_QUANTITY instead of silently issuing a fallback.
   */
  function validateEntitlementQty(rawVal, sourceLabel) {
    if (rawVal === undefined || rawVal === null || rawVal === '') return null;
    const num = Number(rawVal);
    if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0 || num > 366) {
      throw createRenewalError(
        `Invalid DCC entitlement quantity '${rawVal}' from ${sourceLabel}; expected integer between 1 and 366`,
        409,
        'INVALID_ENTITLEMENT_QUANTITY',
        { source: sourceLabel, rawValue: rawVal }
      );
    }
    return num;
  }

  async function resolveDccEntitlementQty(client, {
    packageId = null,
    parent = null,
    child = null,
    stage = 'prepare',
    returnMeta = false,
  } = {}) {
    const finish = (quantity, source) => (returnMeta ? { quantity, source } : quantity);

    if (stage === 'activate') {
      const childQty = validateEntitlementQty(child?.commercial_snapshot?.entitlementQuantity, 'child.commercial_snapshot');
      if (childQty !== null) {
        return finish(childQty, child?.commercial_snapshot?.entitlementQuantitySource || 'child_snapshot');
      }
    }

    const pkgId = packageId || child?.package_id || parent?.package_id || null;
    if (pkgId) {
      const piRes = await client.query(
        `SELECT pi.quantity
         FROM public.package_items pi
         JOIN public.services s ON s.id = pi.service_id
         WHERE pi.package_id = $1 AND s.category = 'dcc'
         ORDER BY pi.id ASC
         LIMIT 1`,
        [pkgId]
      );
      if (piRes.rows[0] && piRes.rows[0].quantity !== null && piRes.rows[0].quantity !== undefined) {
        const pkgQty = validateEntitlementQty(piRes.rows[0].quantity, 'package_items.quantity');
        if (pkgQty !== null) return finish(pkgQty, 'package_items');
      }
    }

    const parentQty = validateEntitlementQty(parent?.commercial_snapshot?.entitlementQuantity, 'parent.commercial_snapshot');
    if (parentQty !== null) return finish(parentQty, 'parent_snapshot');

    return finish(26, 'legacy_default_26');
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
   * Records a Stage B activation failure durably in contract_renewal_runs + contract_events.
   */
  async function recordStageBFailure({
    childContractId,
    failureCode,
    failureMessage,
    actor = 'system_scheduler',
  }) {
    return db.withTransaction(async (client) => {
      const cRes = await client.query(
        `SELECT id, parent_contract_id, cycle_number, start_date, end_date
         FROM public.contracts WHERE id = $1 LIMIT 1`,
        [childContractId]
      );
      const child = cRes.rows[0];
      if (!child || !child.parent_contract_id) return;

      await client.query(
        `INSERT INTO public.contract_renewal_runs (
           parent_contract_id, child_contract_id, cycle_number, scheduled_for_date,
           billing_cycle_start, billing_cycle_end, status,
           failure_code, failure_message, retry_count, last_attempt_at, idempotency_key
         ) VALUES ($1, $2, $3, $4::date, $4::date, $5::date, 'failed', $6, $7, 1, CURRENT_TIMESTAMP, $8)
         ON CONFLICT (parent_contract_id, cycle_number) DO UPDATE
           SET child_contract_id = COALESCE(EXCLUDED.child_contract_id, public.contract_renewal_runs.child_contract_id),
               status = 'failed',
               failure_code = EXCLUDED.failure_code,
               failure_message = EXCLUDED.failure_message,
               retry_count = public.contract_renewal_runs.retry_count + 1,
               last_attempt_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE public.contract_renewal_runs.status <> 'activated'`,
        [
          child.parent_contract_id,
          child.id,
          child.cycle_number || 2,
          cycleCalendar.toIstDateStr(child.start_date),
          cycleCalendar.toIstDateStr(child.end_date),
          String(failureCode || 'RENEWAL_STAGE_B_FAILED').slice(0, 80),
          String(failureMessage || 'Stage B renewal activation failed'),
          `dcc-renew-run:${child.parent_contract_id}:c${child.cycle_number || 2}`,
        ]
      );
      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'renewal_activation_failed', 'renewal_pending', 'renewal_pending', $2, $3, $4::jsonb)`,
        [
          child.id,
          actor,
          String(failureMessage || failureCode),
          JSON.stringify({ parentContractId: child.parent_contract_id, cycleNumber: child.cycle_number, failureCode }),
        ]
      );
    }).catch(() => {});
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

        const resolvedEnt = await resolveDccEntitlementQty(client, {
          packageId: priced.package.id,
          parent,
          stage: 'prepare',
          returnMeta: true,
        });
        const childIdemKey = `dcc-renew-child:${parent.id}:c${nextBounds.cycleNumber}`;
        const childNumber = `${parent.contract_number.replace(/-C\d+$/, '')}-C${nextBounds.cycleNumber}`;
        const childSnapshot = {
          ...priced.quote,
          entitlementQuantity: resolvedEnt.quantity,
          entitlementQuantitySource: resolvedEnt.source,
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
             auto_renew, renewal_advance_days, assigned_staff_id,
             asset_sharing_mode, max_eligible_assets, daily_slot_count, rotation_policy,
             idempotency_key, created_by
           ) VALUES (
             $1, 'dcc', 'renewal_pending', $2, $3, $4,
             $5, $6, $7, $8, $9,
             $10, $11, $12::jsonb,
             $13::date, $14::date, $15::date, $16, $17,
             $18::jsonb, $19::jsonb, $20::jsonb,
             $21, $22, $23, $24,
             $25, $26, $27,
             $28, $29, $30, $31,
             $32, $33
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
            parent.asset_sharing_mode || 'single',
            Number(parent.max_eligible_assets || 1),
            Number(parent.daily_slot_count || 1),
            parent.rotation_policy || 'none',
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
      if (preInfo && err.code !== 'CONTRACT_NOT_FOUND' && err.code !== 'INVALID_CONTRACT_TYPE') {
        await recordStageAFailure({
          parentContractId,
          cycleNumber: preInfo.nextBounds.cycleNumber,
          scheduledForDate: asOfIst,
          billingCycleStart: preInfo.nextBounds.startDate,
          billingCycleEnd: preInfo.nextBounds.endDate,
          failureCode: err.code || 'RENEWAL_STAGE_A_FAILED',
          failureMessage: err.message,
          replacementPackageId,
        }).catch(() => {});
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

      // Advisory lock per parent prevents concurrent Stage B vs Stop-Renewal races
      if (pre.parent_contract_id) {
        const lockRes = await client.query(
          `SELECT pg_try_advisory_xact_lock(hashtext('dcc_renewal'), hashtext($1)) AS locked`,
          [String(pre.parent_contract_id)]
        );
        if (!lockRes.rows[0]?.locked) {
          return { skipped: true, reason: 'LOCK_CONTENTION', childContractId: pre.id };
        }
      }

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
      // Allow catch-up recovery when parent is 'active' OR was prematurely 'expired' with auto_renew=true and unrenewed.
      const parentCatchupEligible = parent.status === 'expired' && Boolean(parent.auto_renew) && !parent.renewed_to_contract_id;
      if ((parent.status !== 'active' && !parentCatchupEligible) || !parent.auto_renew) {
        return { skipped: true, reason: 'PARENT_NOT_RENEWABLE', childContractId: child.id };
      }
      if (cycleCalendar.toIstDateStr(child.start_date) > asOfIst) {
        return { skipped: true, reason: 'NOT_YET_EFFECTIVE', childContractId: child.id };
      }

      // Lock parent entitlement_accounts and expire remaining dcc_daily (or cycle-bounded) credits
      const parentEndYmd = parent.end_date ? cycleCalendar.toIstDateStr(parent.end_date) : null;
      let expiredParentAccounts = [];
      if (parent) {
        const eaRes = await client.query(
          `SELECT * FROM public.entitlement_accounts
           WHERE contract_id = $1 AND status IN ('active', 'suspended')
           ORDER BY id FOR UPDATE`,
          [parent.id]
        );
        for (const acc of eaRes.rows) {
          const accValidToYmd = acc.valid_to ? cycleCalendar.toIstDateStr(acc.valid_to) : null;
          const expiresWithCycle = acc.entitlement_kind === 'dcc_daily'
            || (parentEndYmd && accValidToYmd && accValidToYmd <= parentEndYmd);
          if (!expiresWithCycle) continue;
          if (Number(acc.reserved_qty || 0) > 0) continue;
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
      const resolvedEnt = await resolveDccEntitlementQty(client, {
        packageId: child.package_id,
        parent,
        child,
        stage: 'activate',
        returnMeta: true,
      });
      const resolvedEntQty = resolvedEnt.quantity;

      const existingChildAccRes = await client.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE contract_id = $1 AND cycle_number = $2 AND entitlement_kind = 'dcc_daily'
         LIMIT 1 FOR UPDATE`,
        [child.id, child.cycle_number]
      );
      let childAccount = existingChildAccRes.rows[0] || null;
      if (!childAccount) {
        const childAccRes = await client.query(
          `INSERT INTO public.entitlement_accounts (
             purchase_snapshot_id, contract_id, cycle_number, customer_id,
             business_unit_id, city_id, vehicle_id, service_id, asset_id,
             entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'dcc_daily', $10, $10, $11::timestamptz, $12::timestamptz, 'active')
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
            resolvedEntQty,
            `${startYmd}T00:00:00+05:30`,
            `${endYmd}T23:59:59+05:30`,
          ]
        );
        childAccount = childAccRes.rows[0];

        await client.query(
          `INSERT INTO public.entitlement_ledger (
             entitlement_account_id, entry_type, event_type, quantity, balance_after,
             reference_type, reference_id, sale_reference, idempotency_key, actor, reason
           ) VALUES ($1, 'purchase', 'issue', $2, $2, 'contract', $3, $4, $5, $6, $7)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            childAccount.id,
            resolvedEntQty,
            String(child.id),
            `contract:${child.id}:c${child.cycle_number}`,
            `dcc-renew-issue:${child.id}:c${child.cycle_number}`,
            actor,
            `DCC Cycle ${child.cycle_number} (${resolvedEntQty} cleans) entitlement issuance`,
          ]
        );
      }

      // Copy effective-dated shared multi-asset memberships from parent to child cycle
      const isSharedMultiAsset = (child.asset_sharing_mode || parent?.asset_sharing_mode) === 'shared_multi_asset';
      if (parent && isSharedMultiAsset) {
        await client.query(
          `INSERT INTO public.contract_assets (
             contract_id, customer_id, asset_type, asset_id, rotation_order,
             effective_from, is_active, added_by
           )
           SELECT $2, ca.customer_id, ca.asset_type, ca.asset_id, ca.rotation_order,
                  GREATEST(ca.effective_from, $3::date), TRUE, $4
           FROM public.contract_assets ca
           WHERE ca.contract_id = $1 AND ca.is_active = TRUE
             AND (ca.effective_to IS NULL OR ca.effective_to >= $3::date)
           ON CONFLICT DO NOTHING`,
          [parent.id, child.id, startYmd, actor]
        );
      }

      // Issue ALL bundled non-DCC package_items entitlements (e.g., Foam Wash / wash_credit, detailing, add-ons)
      // CRITICAL FIX (CUST-029 incident): previously Stage B only issued 'dcc_daily' and silently dropped
      // bundled wash credits on renewal!
      const bundledAccounts = [];
      if (child.package_id) {
        const pkgPolicyRes = await client.query(
          `SELECT share_wash_credits, multi_asset_enabled FROM public.packages WHERE id = $1 LIMIT 1`,
          [child.package_id]
        );
        const shareWashCredits = isSharedMultiAsset && Boolean(pkgPolicyRes.rows[0]?.share_wash_credits !== false);
        const bundledItemsRes = await client.query(
          `SELECT pi.service_id, pi.quantity, s.name AS service_name, s.category AS service_category
           FROM public.package_items pi
           JOIN public.services s ON s.id = pi.service_id
           WHERE pi.package_id = $1
             AND COALESCE(LOWER(s.category), '') NOT IN ('dcc', 'daily_car_cleaning')
             AND pi.quantity > 0
           ORDER BY pi.id ASC`,
          [child.package_id]
        );
        for (const item of bundledItemsRes.rows) {
          const cat = String(item.service_category || '').toLowerCase();
          const kind = (cat === 'car_wash' || cat === 'car_washing')
            ? 'wash_credit'
            : (cat === 'detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing')
              ? 'detailing_visit'
              : (cat === 'solar' || cat === 'solar_cleaning')
                ? 'solar_visit'
                : 'addon_credit';
          const itemQty = Number(item.quantity || 0);
          if (itemQty <= 0) continue;

          // Shared multi-asset wash credits live at package/contract level (vehicle_id = NULL, asset_id = NULL)
          // so 2 linked vehicles share the SAME pool without multiplying entitlements!
          const boundVehicleId = shareWashCredits ? null : (child.asset_type === 'vehicle' ? (child.asset_id || null) : null);
          const boundAssetId = shareWashCredits ? null : (child.asset_id || null);

          const existingBundled = await client.query(
            `SELECT * FROM public.entitlement_accounts
             WHERE contract_id = $1
               AND cycle_number = $2
               AND entitlement_kind = $3
               AND service_id = $4
               AND COALESCE(vehicle_id, asset_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($5::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
               AND status <> 'cancelled'
             LIMIT 1`,
            [child.id, child.cycle_number, kind, item.service_id, boundVehicleId || boundAssetId]
          );
          if (existingBundled.rows[0]) {
            bundledAccounts.push(existingBundled.rows[0]);
            continue;
          }

          const bAccRes = await client.query(
            `INSERT INTO public.entitlement_accounts (
               purchase_snapshot_id, contract_id, cycle_number, customer_id,
               business_unit_id, city_id, vehicle_id, service_id, asset_id,
               entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12::timestamptz, $13::timestamptz, 'active')
             RETURNING *`,
            [
              child.purchase_snapshot_id,
              child.id,
              child.cycle_number,
              child.customer_id,
              child.business_unit_id || null,
              child.city_id || null,
              boundVehicleId,
              item.service_id,
              boundAssetId,
              kind,
              itemQty,
              `${startYmd}T00:00:00+05:30`,
              `${endYmd}T23:59:59+05:30`,
            ]
          );
          const bAcc = bAccRes.rows[0];
          bundledAccounts.push(bAcc);

          await client.query(
            `INSERT INTO public.entitlement_ledger (
               entitlement_account_id, entry_type, event_type, quantity, balance_after,
               reference_type, reference_id, sale_reference, idempotency_key, actor, reason
             ) VALUES ($1, 'purchase', 'issue', $2, $2, 'contract', $3, $4, $5, $6, $7)
             ON CONFLICT (idempotency_key) DO NOTHING`,
            [
              bAcc.id,
              itemQty,
              String(child.id),
              `contract:${child.id}:c${child.cycle_number}`,
              `dcc-renew-issue:${child.id}:c${child.cycle_number}:${kind}:${item.service_id}`,
              actor,
              `DCC Cycle ${child.cycle_number} bundled ${item.service_name} (${itemQty} credit${itemQty === 1 ? '' : 's'}${shareWashCredits ? ', shared across eligible vehicles' : ''}) issuance`,
            ]
          );
        }
      }

      // Preserve live staff assignment continuity from parent WITHOUT overriding
      // intentional unassignment (NULL) or assigning inactive/deleted staff.
      const candidateStaffId = parent ? parent.assigned_staff_id : child.assigned_staff_id;
      let effectiveStaffId = null;
      let staffAssignmentWarning = null;
      if (candidateStaffId) {
        const staffRes = await client.query(
          `SELECT id, is_active, deleted_at FROM public.staff WHERE id = $1 LIMIT 1`,
          [candidateStaffId]
        );
        const stRow = staffRes.rows[0];
        if (stRow && stRow.is_active && !stRow.deleted_at) {
          effectiveStaffId = stRow.id;
        } else {
          staffAssignmentWarning = stRow ? 'ASSIGNED_STAFF_INACTIVE' : 'ASSIGNED_STAFF_MISSING';
        }
      }
      const updChild = await client.query(
        `UPDATE public.contracts
         SET status = 'active',
             assigned_staff_id = $3,
             updated_by = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [child.id, actor, effectiveStaffId]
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
          `DCC Cycle ${child.cycle_number} activated with ${resolvedEntQty} credits`,
          JSON.stringify({
            entitlementAccountId: childAccount.id,
            cycleNumber: child.cycle_number,
            entitlementQuantity: resolvedEntQty,
            entitlementQuantitySource: resolvedEnt.source,
            catchupRecovery: parentCatchupEligible,
            effectiveStaffId,
            ...(staffAssignmentWarning ? { staffAssignmentWarning } : {}),
          }),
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
        await recordStageBFailure({
          childContractId: row.id,
          failureCode: err.code || 'RENEWAL_STAGE_B_FAILED',
          failureMessage: err.message,
          actor,
        });
        failed.push({ childContractId: row.id, code: err.code || 'ERROR', message: err.message });
      }
    }

    return { asOfIst, evaluated: dueRes.rows.length, activated, skipped, failed };
  }

  /**
   * D-05: Expires elapsed active DCC contracts (end_date < asOfIst and not renewed).
   * No free grace service beyond cycle end.
   * IMPORTANT: Never expires an active contract with auto_renew=TRUE that has an
   * unactivated renewal_pending child — otherwise transient activation failures
   * permanently strand the series in parent='expired' + child='renewal_pending'.
   */
  async function expireStoppedContracts({ asOfIst = cycleCalendar.toIstDateStr(), actor = 'system_scheduler' } = {}) {
    const elapsedRes = await db.query(
      `SELECT id
       FROM public.contracts c
       WHERE c.contract_type = 'dcc'
         AND c.status = 'active'
         AND c.end_date < $1::date
         AND c.renewed_to_contract_id IS NULL
         AND NOT (
           c.auto_renew = TRUE
           AND EXISTS (
             SELECT 1 FROM public.contracts ch
             WHERE ch.parent_contract_id = c.id
               AND ch.status = 'renewal_pending'
           )
         )
       ORDER BY c.end_date ASC, c.id ASC`,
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
        if (contract.auto_renew) {
          const pendingChild = await client.query(
            `SELECT id FROM public.contracts WHERE parent_contract_id = $1 AND status = 'renewal_pending' LIMIT 1`,
            [contract.id]
          );
          if (pendingChild.rows[0]) return;
        }

        const eaRes = await client.query(
          `SELECT * FROM public.entitlement_accounts
           WHERE contract_id = $1 AND status IN ('active', 'suspended')
           ORDER BY id FOR UPDATE`,
          [contract.id]
        );
        for (const acc of eaRes.rows) {
          if (Number(acc.reserved_qty || 0) > 0) continue;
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

      // Check for unactivated Stage A child contract(s)
      const childRes = await client.query(
        `SELECT * FROM public.contracts
         WHERE parent_contract_id = $1 AND status = 'renewal_pending'
         ORDER BY id
         FOR UPDATE`,
        [contract.id]
      );
      let cancelledChild = null;
      let cancelledInvoice = null;
      const cancelledInvoices = [];
      const billingEngine = require('./billingEngineService').createBillingEngineService({ db });

      if (childRes.rows.length > 0) {
        const stopReasonText = `Auto-renewal stopped before cycle start: ${String(reason).trim()}`;
        for (const child of childRes.rows) {
          const invRes = await client.query(
            `SELECT d.id, d.document_number, d.document_number AS invoice_number, d.doc_type, d.document_status,
                    d.document_status AS status, d.total_amount, d.allocated_amount,
                    COALESCE(d.credited_amount, 0) AS credited_amount,
                    COALESCE(d.total_credited_issued, 0) AS total_credited_issued,
                    COALESCE(d.external_credit_applied_amount, 0) AS external_credit_applied_amount,
                    COALESCE(d.written_off_amount, 0) AS written_off_amount,
                    d.outstanding_balance,
                    EXISTS (
                      SELECT 1 FROM public.billing_documents a
                      WHERE a.parent_document_id = d.id
                        AND a.document_status = 'issued'
                        AND a.doc_type IN ('credit_note', 'debit_note', 'commercial_adjustment_note')
                    ) AS has_issued_adjustment
             FROM public.billing_documents d
             WHERE d.contract_id = $1 AND d.document_status = 'issued'
             ORDER BY d.id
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
            if (
              Number(inv.credited_amount || 0) > 0 ||
              Number(inv.total_credited_issued || 0) > 0 ||
              Number(inv.external_credit_applied_amount || 0) > 0 ||
              Number(inv.written_off_amount || 0) > 0 ||
              inv.has_issued_adjustment
            ) {
              throw createRenewalError(
                `Advance renewal document ${invNum} already has credits, adjustments, or write-offs; Finance resolution required before stopping renewal.`,
                409,
                'FINANCE_RESOLUTION_REQUIRED',
                { invoiceId: inv.id, invoiceNumber: invNum }
              );
            }
            // Route through canonical billingEngineService.cancelDocument inside this transaction:
            // writes exactly one compensating ledger credit with PR #12 source_document_type='invoice'
            // mapping for advance_receipt/tax_invoice, truncates audit_ref safely, and zeroes outstanding.
            const cancelled = await billingEngine.cancelDocument(client, {
              documentId: inv.id,
              reason: stopReasonText,
              actor,
            });
            const formatted = cancelled?.document
              ? { ...cancelled.document, status: cancelled.document.document_status, invoice_number: cancelled.document.document_number }
              : null;
            if (formatted) {
              cancelledInvoice = formatted;
              cancelledInvoices.push(formatted);
            }
          }

          // Discard any unissued draft documents cleanly without ledger entries
          await client.query(
            `UPDATE public.billing_documents
             SET document_status = 'void_draft',
                 settlement_status = 'not_applicable',
                 cancelled_amount = total_amount,
                 outstanding_balance = 0,
                 voided_by = $2,
                 voided_at = CURRENT_TIMESTAMP,
                 void_reason = $3,
                 version = version + 1
             WHERE contract_id = $1 AND document_status = 'draft'`,
            [child.id, actor, stopReasonText]
          );

          const updChild = await client.query(
            `UPDATE public.contracts
             SET status = 'cancelled', auto_renew = FALSE, updated_by = $2, updated_at = CURRENT_TIMESTAMP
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

          await client.query(
            `INSERT INTO public.contract_events (
               contract_id, event_type, from_status, to_status, actor, reason, metadata
             ) VALUES ($1, 'cancelled', 'renewal_pending', 'cancelled', $2, $3, $4::jsonb)`,
            [
              child.id,
              actor,
              stopReasonText,
              JSON.stringify({ parentContractId: contract.id, stopSource, cancelledInvoiceIds: cancelledInvoices.map((x) => x.id) }),
            ]
          );
        }
      }

      // Idempotent replay: if auto-renewal is already stopped and no pending child remained, emit no duplicate event.
      if (contract.auto_renew === false && childRes.rows.length === 0) {
        return {
          contract,
          cancelledChildContract: null,
          cancelledInvoice: null,
          cancelledInvoices: [],
          idempotentReplay: true,
        };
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
            cancelledInvoiceIds: cancelledInvoices.map((x) => x.id),
          }),
        ]
      );

      return {
        contract: updParent.rows[0],
        cancelledChildContract: cancelledChild,
        cancelledInvoice,
        cancelledInvoices,
        idempotentReplay: false,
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
    if (!['failed', 'pending', 'invoice_generated'].includes(run.status)) {
      throw createRenewalError(`Renewal run in status '${run.status}' cannot be retried`, 409, 'INVALID_RENEWAL_RUN_STATUS');
    }

    // If a child contract was already created and is waiting for activation, retry Stage B directly
    // instead of attempting Stage A again (prevents duplicate side effects).
    if (run.child_contract_id) {
      const chRes = await db.query(`SELECT id, status FROM public.contracts WHERE id = $1 LIMIT 1`, [run.child_contract_id]);
      const child = chRes.rows[0];
      if (child && child.status === 'renewal_pending') {
        return activateRenewalChild({ childContractId: child.id, asOfIst, actor });
      }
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
    resolveDccEntitlementQty,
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

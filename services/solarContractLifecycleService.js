'use strict';

/**
 * B6-B: Canonical Solar Contract & Visit Lifecycle Service (PostgreSQL)
 *
 * Lifecycle:
 *   draft -> quoted -> accepted -> active -> visits_due -> completed | expired -> renewal_pending -> renewed -> closed
 *   (also supports suspended / cancelled where applicable)
 *
 * Integrates with:
 *   - public.solar_quotes (immutable quote snapshots)
 *   - public.contracts & public.contract_events
 *   - public.purchase_snapshots & public.entitlement_accounts & public.entitlement_ledger
 *   - public.work_occurrences & public.work_substitution_history & public.solar_visit_addons
 *   - public.solar_inspection_records
 *   - financeGstPgRepo (advance or per-visit invoicing & GST)
 */

const crypto = require('crypto');
const defaultDb = require('../db');
const { createFinanceGstPgRepo } = require('../db/repositories/financeGstPgRepo');
const operationalCalendarService = require('./operationalCalendarService');
const { getIndianFinancialYear, toIstDateStr } = require('./cycleCalendarService');
const mediaSecurityService = require('./mediaSecurityService');
const mediaUploadService = require('./mediaUploadService');

const SOLAR_CONTRACT_TRANSITIONS = Object.freeze({
  draft: ['quoted', 'accepted', 'cancelled'],
  quoted: ['accepted', 'expired', 'cancelled'],
  accepted: ['active', 'cancelled'],
  pending_confirmation: ['accepted', 'active', 'cancelled'],
  active: ['visits_due', 'completed', 'expired', 'suspended', 'renewal_pending', 'cancelled'],
  visits_due: ['active', 'completed', 'expired', 'suspended', 'renewal_pending', 'cancelled'],
  suspended: ['active', 'visits_due', 'cancelled', 'expired'],
  completed: ['renewal_pending', 'renewed', 'closed'],
  expired: ['renewal_pending', 'renewed', 'closed'],
  renewal_pending: ['renewed', 'closed', 'expired'],
  renewed: ['closed'],
  cancelled: ['closed'],
  closed: []
});

function createSolarLifecycleError(message, statusCode = 400, code = 'SOLAR_LIFECYCLE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function addDaysYmd(ymd, days) {
  const dt = new Date(`${String(ymd).slice(0, 10)}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0));
  return dt.toISOString().slice(0, 10);
}

function generateVisitDates({ startDate, endDate, plannedVisits, serviceFrequency = 'quarterly', customVisitDates = null }) {
  if (Array.isArray(customVisitDates) && customVisitDates.length > 0) {
    return customVisitDates.slice(0, plannedVisits).map((d) => String(d).slice(0, 10));
  }
  const count = Math.max(1, Number(plannedVisits || 1));
  const start = String(startDate).slice(0, 10);
  const end = String(endDate || addDaysYmd(start, 365)).slice(0, 10);
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const totalDays = Math.max(1, Math.round((endMs - startMs) / 86400000));

  if (count === 1) return [start];

  let intervalDays = Math.floor(totalDays / count);
  if (serviceFrequency === 'monthly') intervalDays = Math.min(intervalDays || 30, 30);
  else if (serviceFrequency === 'quarterly') intervalDays = Math.min(intervalDays || 90, 90);
  else if (serviceFrequency === 'semi_annual') intervalDays = Math.min(intervalDays || 180, 180);

  const dates = [];
  for (let i = 0; i < count; i++) {
    const candidate = addDaysYmd(start, i * Math.max(1, intervalDays));
    dates.push(candidate > end ? end : candidate);
  }
  return dates;
}

function createSolarContractLifecycleService({ db = defaultDb } = {}) {
  const finRepo = createFinanceGstPgRepo({ db });

  function assertTransition(fromStatus, toStatus) {
    const allowed = SOLAR_CONTRACT_TRANSITIONS[fromStatus] || [];
    if (!allowed.includes(toStatus)) {
      throw createSolarLifecycleError(
        `Invalid solar contract transition from '${fromStatus}' to '${toStatus}'`,
        409,
        'INVALID_CONTRACT_TRANSITION'
      );
    }
  }

  /**
   * Accepts an immutable quote from solar_quotes and creates a solar_amc contract in 'accepted' status.
   */
  async function createContractFromQuote({
    quoteId,
    startDate = null,
    endDate = null,
    billingFrequency = 'annual',
    serviceFrequency = 'quarterly',
    billingModel = 'advance', // 'advance' | 'per_visit'
    idempotencyKey = null,
    actor = 'admin',
    assertScope = null
  }) {
    return db.withTransaction(async (client) => {
      const qRes = await client.query(`SELECT * FROM public.solar_quotes WHERE id = $1 FOR UPDATE`, [quoteId]);
      const quote = qRes.rows[0];
      if (!quote) throw createSolarLifecycleError('Solar quote not found', 404, 'QUOTE_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(quote);

      if (quote.status === 'accepted' && quote.contract_id) {
        const existing = await client.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [quote.contract_id]);
        if (existing.rows[0]) return { contract: existing.rows[0], quote, idempotentReplay: true };
      }
      if (!['draft', 'quoted'].includes(quote.status)) {
        throw createSolarLifecycleError(`Cannot accept quote in status '${quote.status}'`, 409, 'INVALID_QUOTE_STATUS');
      }
      if (quote.valid_until) {
        const validYmd = toIstDateStr(quote.valid_until);
        const todayYmd = operationalCalendarService.formatIstDate();
        if (validYmd && validYmd < todayYmd) {
          throw createSolarLifecycleError(`Solar quote expired on ${validYmd}`, 409, 'QUOTE_EXPIRED');
        }
      }

      const effStart = startDate || operationalCalendarService.formatIstDate();
      const planType = quote.quote_snapshot?.solarMeta?.planType || null;
      const defaultValidityDays = planType === 'one_time' ? 30 : (planType === '6_month' ? 180 : 365);
      const validityDays = Number(defaultValidityDays);
      const effEnd = endDate || addDaysYmd(effStart, validityDays);
      const contractNumber = `SOL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const commercialSnapshot = {
        ...(quote.quote_snapshot || {}),
        quoteId: quote.id,
        quoteNumber: quote.quote_number,
        panelCountSnapshot: Number(quote.panel_count_snapshot),
        pricingModel: quote.pricing_model,
        billingModel,
        entitlementQuantity: Number(quote.visit_count || 1)
      };

      const cRes = await client.query(
        `INSERT INTO public.contracts (
           contract_number, contract_type, status, customer_id, asset_id, asset_type,
           business_unit_id, city_id, zone_id, catalogue_version_id,
           commercial_snapshot, start_date, end_date, billing_frequency, service_frequency,
           quote_id, pricing_model, panel_count_snapshot, planned_visits,
           idempotency_key, created_by, updated_by
         ) VALUES (
           $1, 'solar_amc', 'accepted', $2, $3, 'solar_installation',
           $4, $5, $6, $7,
           $8::jsonb, $9::date, $10::date, $11, $12,
           $13, $14, $15, $16,
           $17, $18, $18
         ) RETURNING *`,
        [
          contractNumber,
          quote.customer_id,
          quote.solar_installation_id,
          quote.business_unit_id,
          quote.city_id,
          quote.zone_id,
          quote.package_version_id || quote.service_version_id || null,
          JSON.stringify(commercialSnapshot),
          effStart,
          effEnd,
          billingFrequency,
          serviceFrequency,
          quote.id,
          quote.pricing_model,
          Number(quote.panel_count_snapshot),
          Number(quote.visit_count || 1),
          idempotencyKey || `quote:${quote.id}`,
          actor
        ]
      );
      const contract = cRes.rows[0];

      await client.query(
        `UPDATE public.solar_quotes
         SET status = 'accepted', accepted_at = CURRENT_TIMESTAMP, accepted_by = $2, contract_id = $3
         WHERE id = $1`,
        [quote.id, actor, contract.id]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'quote_accepted', 'quoted', 'accepted', $2, $3, $4::jsonb)`,
        [
          contract.id,
          actor,
          `Accepted quote ${quote.quote_number}`,
          JSON.stringify({ quoteId: quote.id, panelCountSnapshot: quote.panel_count_snapshot, pricingHash: quote.pricing_hash })
        ]
      );

      return { contract, quote: { ...quote, status: 'accepted', contract_id: contract.id }, idempotentReplay: false };
    });
  }

  /**
   * Activates a solar contract: creates immutable purchase_snapshot, issues solar_visit entitlement_account,
   * generates scheduled work_occurrences (idempotently), and optionally issues advance invoice.
   */
  async function activateSolarContract({
    contractId,
    customVisitDates = null,
    issueAdvanceInvoice = true,
    checkout = null,
    scope = null,
    idempotencyKey = null,
    actor = 'admin',
    assertScope = null
  }) {
    return db.withTransaction(async (client) => {
      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cRes.rows[0];
      if (!contract) throw createSolarLifecycleError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (contract.contract_type !== 'solar_amc') {
        throw createSolarLifecycleError('Only solar_amc contracts are supported here', 400, 'NOT_SOLAR_CONTRACT');
      }
      if (typeof assertScope === 'function') assertScope(contract);

      if (contract.status === 'active' && contract.purchase_snapshot_id) {
        const visitsRes = await client.query(
          `SELECT * FROM public.work_occurrences WHERE contract_id = $1 ORDER BY contract_visit_number ASC`,
          [contract.id]
        );
        return { contract, visits: visitsRes.rows, idempotentReplay: true };
      }
      assertTransition(contract.status, 'active');

      const saleReference = `contract:${contract.id}:v${contract.version_number || 1}`;
      let snap = (await client.query(`SELECT * FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`, [saleReference])).rows[0];
      if (!snap) {
        snap = (await client.query(
          `INSERT INTO public.purchase_snapshots (
             sale_reference, customer_id, business_unit_id, city_id,
             package_id, package_version_id, pricing_snapshot,
             base_price, discount_amount, final_price, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
           RETURNING *`,
          [
            saleReference,
            contract.customer_id,
            contract.business_unit_id || null,
            contract.city_id || null,
            contract.package_id || null,
            contract.catalogue_version_id || null,
            JSON.stringify(contract.commercial_snapshot || {}),
            Number(contract.commercial_snapshot?.baseAmount || 0),
            Number((contract.commercial_snapshot?.discountAmount || 0) + (contract.commercial_snapshot?.manualDiscount?.amount || 0)),
            Number(contract.commercial_snapshot?.totalAmount || 0),
            actor
          ]
        )).rows[0];
      }

      const plannedVisits = Math.max(1, Number(contract.planned_visits || contract.commercial_snapshot?.visitCount || 1));
      const startYmd = toIstDateStr(contract.start_date);
      const endYmd = toIstDateStr(contract.end_date);

      // Issue entitlement account idempotently
      let entAcc = (await client.query(
        `SELECT * FROM public.entitlement_accounts WHERE contract_id = $1 AND entitlement_kind = 'solar_visit' AND status <> 'cancelled' LIMIT 1`,
        [contract.id]
      )).rows[0];

      let effectiveServiceId = contract.service_id || null;
      if (!effectiveServiceId && contract.package_id) {
        const piRes = await client.query(
          `SELECT pi.service_id FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id
           WHERE pi.package_id = $1 ORDER BY CASE WHEN s.category = 'solar' THEN 0 ELSE 1 END LIMIT 1`,
          [contract.package_id]
        );
        effectiveServiceId = piRes.rows[0]?.service_id || null;
      }
      if (!effectiveServiceId) {
        const solSvc = await client.query(
          `SELECT id FROM public.services WHERE category = 'solar' ORDER BY is_active DESC, created_at ASC LIMIT 1`
        );
        effectiveServiceId = solSvc.rows[0]?.id || null;
      }

      if (!entAcc) {
        entAcc = (await client.query(
          `INSERT INTO public.entitlement_accounts (
             purchase_snapshot_id, contract_id, cycle_number, customer_id,
             business_unit_id, city_id, service_id, asset_id,
             entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status
           ) VALUES ($1, $2, 1, $3, $4, $5, $6, $7, 'solar_visit', $8, $8, $9::timestamptz, $10::timestamptz, 'active')
           RETURNING *`,
          [
            snap.id,
            contract.id,
            contract.customer_id,
            contract.business_unit_id || null,
            contract.city_id || null,
            effectiveServiceId,
            contract.asset_id || null,
            plannedVisits,
            `${startYmd}T00:00:00+05:30`,
            `${endYmd}T23:59:59+05:30`
          ]
        )).rows[0];

        await client.query(
          `INSERT INTO public.entitlement_ledger (
             entitlement_account_id, entry_type, event_type, quantity, balance_after,
             reference_type, reference_id, sale_reference, idempotency_key, actor, reason
           ) VALUES ($1, 'purchase', 'issue', $2, $2, 'contract', $3, $4, $5, $6, $7)
           ON CONFLICT DO NOTHING`,
          [
            entAcc.id,
            plannedVisits,
            String(contract.id),
            saleReference,
            idempotencyKey ? `${idempotencyKey}:issue` : `issue:${saleReference}:solar`,
            actor,
            `Solar AMC (${plannedVisits} visits) entitlement issuance`
          ]
        );
      }

      // Generate visits idempotently in work_occurrences
      const visitDates = generateVisitDates({
        startDate: startYmd,
        endDate: endYmd,
        plannedVisits,
        serviceFrequency: contract.service_frequency || 'quarterly',
        customVisitDates
      });

      const visits = [];
      for (let i = 0; i < visitDates.length; i++) {
        const visitNum = i + 1;
        const existingVisit = (await client.query(
          `SELECT * FROM public.work_occurrences
           WHERE contract_id = $1 AND contract_visit_number = $2 AND work_status <> 'cancelled'
           LIMIT 1`,
          [contract.id, visitNum]
        )).rows[0];

        if (existingVisit) {
          visits.push(existingVisit);
          continue;
        }

        const vIns = await client.query(
          `INSERT INTO public.work_occurrences (
             booking_id, contract_id, contract_visit_number, customer_id,
             solar_installation_id, entitlement_account_id,
             business_unit_id, city_id, zone_id,
             scheduled_date, assigned_staff_id, work_status
           ) VALUES (
             NULL, $1, $2, $3,
             $4, $5,
             $6, $7, $8,
             $9::date, $10, $11
           ) RETURNING *`,
          [
            contract.id,
            visitNum,
            contract.customer_id,
            contract.asset_id || null,
            entAcc.id,
            contract.business_unit_id || null,
            contract.city_id || null,
            contract.zone_id || null,
            visitDates[i],
            contract.assigned_staff_id || null,
            contract.assigned_staff_id ? 'assigned' : 'unassigned'
          ]
        );
        visits.push(vIns.rows[0]);
      }

      // Insert scheduled add-ons from commercial_snapshot onto visit 1 (or specified visits)
      const addonLines = Array.isArray(contract.commercial_snapshot?.addonLines) ? contract.commercial_snapshot.addonLines : [];
      if (addonLines.length > 0 && visits.length > 0) {
        const existingAddons = await client.query(
          `SELECT id FROM public.solar_visit_addons WHERE contract_id = $1 LIMIT 1`,
          [contract.id]
        );
        if (existingAddons.rows.length === 0) {
          for (const al of addonLines) {
            await client.query(
              `INSERT INTO public.solar_visit_addons (
                 contract_id, work_occurrence_id, entitlement_account_id,
                 addon_version_id, addon_name, quantity, unit_price, is_free, status
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'scheduled')`,
              [
                contract.id,
                visits[0].id,
                entAcc.id,
                al.versionId || null,
                al.addonCode || 'Solar Add-on',
                Number(al.quantity || 1),
                Number(al.unitPrice || 0),
                Number(al.unitPrice || 0) === 0
              ]
            );
          }
        }
      }

      const nextVisitDate = visitDates[0] || null;
      const updContract = (await client.query(
        `UPDATE public.contracts
         SET status = 'active',
             purchase_snapshot_id = $2,
             next_visit_date = $3::date,
             updated_by = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [contract.id, snap.id, nextVisitDate, actor]
      )).rows[0];

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'activated', $2, 'active', $3, $4, $5::jsonb)`,
        [
          contract.id,
          contract.status,
          actor,
          `Solar contract activated with ${visits.length} scheduled visits`,
          JSON.stringify({ purchaseSnapshotId: snap.id, entitlementAccountId: entAcc.id, visitCount: visits.length })
        ]
      );

      // Optional advance invoice or universal commercial checkout (inside SAME transaction!)
      let invoice = null;
      let settlement = null;
      const billingModel = contract.commercial_snapshot?.billingModel || 'advance';
      const totalAmt = Number(contract.commercial_snapshot?.totalAmount || 0);
      if (checkout && typeof checkout === 'object' && contract.business_unit_id) {
        const bookingCheckoutService = require('./bookingCheckoutService');
        const custRes = await client.query(`SELECT * FROM public.customers WHERE id = $1 LIMIT 1`, [contract.customer_id]);
        const custRow = custRes.rows[0];
        if (!custRow) {
          throw createSolarLifecycleError('Customer not found for checkout settlement', 404, 'CUSTOMER_NOT_FOUND');
        }
        const snapBase = Number(contract.commercial_snapshot?.baseAmount ?? totalAmt);
        settlement = await bookingCheckoutService.settleBookingCheckoutInTransaction(client, {
          customer: custRow,
          businessUnitId: contract.business_unit_id,
          cityId: contract.city_id || null,
          contractId: contract.id,
          lineItems: [{
            itemName: `Solar AMC (${contract.panel_count_snapshot || ''} panels, ${plannedVisits} visits)`,
            description: `Solar AMC Contract ${contract.contract_number || ''} (${contract.panel_count_snapshot || ''} panels, ${plannedVisits} visits)`,
            quantity: 1,
            unitPrice: snapBase,
          }],
          checkoutInput: checkout,
          actor,
          scope,
          idempotencyKey: idempotencyKey || `solar-activate:${contract.id}`,
          db,
        });
        invoice = settlement?.billingDocument || null;
      } else if (issueAdvanceInvoice && billingModel === 'advance' && totalAmt > 0 && contract.business_unit_id) {
        const buRow = (await client.query(
          `SELECT id, gstin, state_code, receipt_prefix FROM public.business_units WHERE id = $1 LIMIT 1`,
          [contract.business_unit_id]
        )).rows[0];
        if (!buRow) {
          throw createSolarLifecycleError('Business unit not found for invoice issuance', 404, 'BU_NOT_FOUND');
        }
        const taxableVal = Number(contract.commercial_snapshot?.taxableSubtotal ?? totalAmt);
        const taxAmt = Number(contract.commercial_snapshot?.taxAmount || 0);
        const discAmt = Number((contract.commercial_snapshot?.discountAmount || 0) + (contract.commercial_snapshot?.manualDiscount?.amount || 0));
        const taxRate = Number(contract.commercial_snapshot?.taxRatePct || 0);
        const halfTax = Math.round((taxAmt / 2 + Number.EPSILON) * 100) / 100;
        const cgst = halfTax;
        const sgst = Math.round((taxAmt - halfTax + Number.EPSILON) * 100) / 100;
        const fy = getIndianFinancialYear(startYmd);
        const prefix = buRow.receipt_prefix || 'SOL';
        const invNum = `${prefix}/${fy}/${String(Date.now()).slice(-6)}`;
        const invIdem = `solar-adv-inv:${contract.id}`;

        const invRes = await finRepo.issueInvoice({
          header: {
            invoiceNumber: invNum,
            financialYear: fy,
            docType: 'tax_invoice',
            billingTrigger: 'advance',
            businessUnitId: contract.business_unit_id,
            cityId: contract.city_id || null,
            customerId: contract.customer_id,
            contractId: contract.id,
            sellerGstin: buRow.gstin || null,
            sellerStateCode: buRow.state_code || null,
            placeOfSupplyStateCode: buRow.state_code || null,
            subtotal: Number(contract.commercial_snapshot?.baseAmount ?? taxableVal),
            discountAmount: discAmt,
            taxableValue: taxableVal,
            cgstAmount: cgst,
            sgstAmount: sgst,
            igstAmount: 0,
            roundOffAmount: 0,
            totalAmount: totalAmt,
            issueDate: startYmd,
            dueDate: startYmd,
            immutableSnapshot: {
              contractId: contract.id,
              contractNumber: contract.contract_number,
              purchaseSnapshotId: snap.id,
              panelCountSnapshot: contract.panel_count_snapshot,
              pricingModel: contract.pricing_model,
              commercialSnapshot: contract.commercial_snapshot
            },
            idempotencyKey: invIdem,
            actor
          },
          lines: [{
            description: `Solar AMC (${contract.panel_count_snapshot || ''} panels, ${plannedVisits} visits)`,
            quantity: 1,
            unitPrice: taxableVal,
            discountAmount: 0,
            taxableValue: taxableVal,
            taxRatePct: taxRate,
            cgstAmount: cgst,
            sgstAmount: sgst,
            igstAmount: 0,
            lineTotal: totalAmt
          }]
        }, client);
        invoice = invRes?.invoice || null;

        if (invoice && !invRes.idempotentReplay) {
          await finRepo.appendLedgerEntry({
            transactionRef: `TXN-${invoice.document_number || invoice.invoice_number}`,
            businessUnitId: contract.business_unit_id,
            cityId: contract.city_id || null,
            customerId: contract.customer_id,
            sourceDocumentType: 'invoice',
            sourceDocumentId: invoice.id,
            entryType: 'contract_charge',
            direction: 'debit',
            amount: totalAmt,
            effectiveDate: startYmd,
            actor,
            idempotencyKey: `ledger:${invIdem}`,
            metadata: { contractId: contract.id, invoiceNumber: invoice.document_number || invoice.invoice_number }
          }, client);
        }
      }

      return {
        contract: updContract,
        purchaseSnapshot: snap,
        entitlementAccount: entAcc,
        visits,
        invoice,
        settlement,
        idempotentReplay: false
      };
    });
  }

  /**
   * Assign or reassign staff to a solar work occurrence with audit history.
   */
  async function assignVisitStaff({ workOccurrenceId, staffId, reason = 'Staff assignment', actor = 'admin', assertScope = null }) {
    return db.withTransaction(async (client) => {
      const occRes = await client.query(`SELECT * FROM public.work_occurrences WHERE id = $1 FOR UPDATE`, [workOccurrenceId]);
      const occ = occRes.rows[0];
      if (!occ) throw createSolarLifecycleError('Solar visit not found', 404, 'VISIT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(occ);
      if (['completed', 'cancelled'].includes(occ.work_status)) {
        throw createSolarLifecycleError(`Cannot assign staff to '${occ.work_status}' visit`, 409, 'INVALID_VISIT_STATE');
      }

      // BC-11 / F-03: Enforce unified scheduling policy & DB staff_time_reservations on Solar visit assignment
      const schedulingPolicy = require('./schedulingPolicyService');
      const occTime = occ.scheduled_time ? String(occ.scheduled_time).slice(0, 5) : null;
      const policyRes = await schedulingPolicy.validateAndLockSchedule(client, {
        businessUnitId: occ.business_unit_id || null,
        cityId: occ.city_id || null,
        zoneId: occ.zone_id || null,
        serviceCategory: 'solar',
        scheduledDate: occ.scheduled_date,
        scheduledTime: occTime,
        durationMinutes: occ.duration_minutes || null,
        staffId,
        excludeWorkOccurrenceId: workOccurrenceId,
        checkCalendar: true,
        checkSlotCapacity: false,
        checkLeave: true,
        checkOverlap: Boolean(occTime),
        allowMissingDuration: !occTime,
      });
      if (occTime) {
        await schedulingPolicy.syncStaffTimeReservation(client, {
          staffId: policyRes.staffRow ? policyRes.staffRow.id : staffId,
          sourceType: 'work_occurrence',
          sourceId: workOccurrenceId,
          bookingId: occ.booking_id || null,
          businessUnitId: occ.business_unit_id || null,
          cityId: occ.city_id || null,
          zoneId: occ.zone_id || null,
          scheduledDate: policyRes.dateYmd,
          scheduledTime: occTime,
          durationMinutes: policyRes.durationMinutes,
          bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
          bufferAfterMinutes: policyRes.bufferAfterMinutes,
          status: 'confirmed',
        });
      }

      const prevStaffId = occ.assigned_staff_id;
      const upd = (await client.query(
        `UPDATE public.work_occurrences
         SET assigned_staff_id = $2,
             work_status = 'assigned',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [workOccurrenceId, policyRes.staffRow ? policyRes.staffRow.id : staffId]
      )).rows[0];

      if (prevStaffId && String(prevStaffId) !== String(staffId)) {
        await client.query(
          `INSERT INTO public.work_substitution_history (
             work_occurrence_id, original_staff_id, substitute_staff_id, reason, authorized_by, preserves_original_ownership
           ) VALUES ($1, $2, $3, $4, $5, TRUE)`,
          [workOccurrenceId, prevStaffId, staffId, reason, actor]
        );
      }

      if (occ.contract_id) {
        await client.query(
          `INSERT INTO public.contract_events (
             contract_id, event_type, from_status, to_status, actor, reason, metadata
           ) VALUES ($1, 'visit_staff_assigned', NULL, NULL, $2, $3, $4::jsonb)`,
          [occ.contract_id, actor, reason, JSON.stringify({ workOccurrenceId, prevStaffId, staffId })]
        );
      }

      return { visit: upd };
    });
  }

  /**
   * Reschedule a solar visit to a new date.
   */
  async function rescheduleVisit({ workOccurrenceId, newDate, reason, actor = 'admin', assertScope = null }) {
    if (!newDate || !String(reason || '').trim()) {
      throw createSolarLifecycleError('newDate and reason are required to reschedule a visit', 400, 'VALIDATION_ERROR');
    }
    return db.withTransaction(async (client) => {
      const occ = (await client.query(`SELECT * FROM public.work_occurrences WHERE id = $1 FOR UPDATE`, [workOccurrenceId])).rows[0];
      if (!occ) throw createSolarLifecycleError('Solar visit not found', 404, 'VISIT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(occ);
      if (['completed', 'cancelled'].includes(occ.work_status)) {
        throw createSolarLifecycleError(`Cannot reschedule '${occ.work_status}' visit`, 409, 'INVALID_VISIT_STATE');
      }

      // BC-11 / F-03: Enforce unified scheduling policy & DB staff_time_reservations on Solar visit reschedule
      const schedulingPolicy = require('./schedulingPolicyService');
      const occTime = occ.scheduled_time ? String(occ.scheduled_time).slice(0, 5) : null;
      const reschedYmd = schedulingPolicy.toIstYmd(newDate);
      const policyRes = await schedulingPolicy.validateAndLockSchedule(client, {
        businessUnitId: occ.business_unit_id || null,
        cityId: occ.city_id || null,
        zoneId: occ.zone_id || null,
        serviceCategory: 'solar',
        scheduledDate: reschedYmd,
        scheduledTime: occTime,
        durationMinutes: occ.duration_minutes || null,
        staffId: occ.assigned_staff_id || null,
        excludeWorkOccurrenceId: workOccurrenceId,
        checkCalendar: true,
        checkSlotCapacity: false,
        checkLeave: Boolean(occ.assigned_staff_id),
        checkOverlap: Boolean(occ.assigned_staff_id && occTime),
        allowMissingDuration: !occTime,
      });
      if (occ.assigned_staff_id && occTime) {
        await schedulingPolicy.syncStaffTimeReservation(client, {
          staffId: occ.assigned_staff_id,
          sourceType: 'work_occurrence',
          sourceId: workOccurrenceId,
          bookingId: occ.booking_id || null,
          businessUnitId: occ.business_unit_id || null,
          cityId: occ.city_id || null,
          zoneId: occ.zone_id || null,
          scheduledDate: policyRes.dateYmd,
          scheduledTime: occTime,
          durationMinutes: policyRes.durationMinutes,
          bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
          bufferAfterMinutes: policyRes.bufferAfterMinutes,
          status: 'confirmed',
        });
      }

      const nextStatus = occ.assigned_staff_id ? 'assigned' : 'rescheduled';
      const upd = (await client.query(
        `UPDATE public.work_occurrences
         SET rescheduled_from_date = COALESCE(rescheduled_from_date, scheduled_date),
             scheduled_date = $2::date,
             reschedule_reason = $3,
             work_status = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [workOccurrenceId, reschedYmd, String(reason).trim(), nextStatus]
      )).rows[0];

      if (occ.contract_id) {
        const nextRes = await client.query(
          `SELECT MIN(scheduled_date) AS next_dt FROM public.work_occurrences
           WHERE contract_id = $1 AND work_status IN ('unassigned', 'assigned', 'rescheduled')`,
          [occ.contract_id]
        );
        await client.query(`UPDATE public.contracts SET next_visit_date = $2 WHERE id = $1`, [occ.contract_id, nextRes.rows[0]?.next_dt || null]);
      }

      return { visit: upd };
    });
  }

  /**
   * Cancel a solar visit without consuming entitlement.
   */
  async function cancelVisit({ workOccurrenceId, reason, actor = 'admin', assertScope = null }) {
    if (!String(reason || '').trim()) {
      throw createSolarLifecycleError('Cancellation reason is required', 400, 'VALIDATION_ERROR');
    }
    return db.withTransaction(async (client) => {
      const occ = (await client.query(`SELECT * FROM public.work_occurrences WHERE id = $1 FOR UPDATE`, [workOccurrenceId])).rows[0];
      if (!occ) throw createSolarLifecycleError('Solar visit not found', 404, 'VISIT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(occ);
      if (occ.work_status === 'completed') {
        throw createSolarLifecycleError('Cannot cancel a completed visit', 409, 'INVALID_VISIT_STATE');
      }
      if (occ.work_status === 'cancelled') return { visit: occ, idempotentReplay: true };

      const upd = (await client.query(
        `UPDATE public.work_occurrences
         SET work_status = 'cancelled', cancellation_reason = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [workOccurrenceId, String(reason).trim()]
      )).rows[0];

      await client.query(
        `UPDATE public.solar_visit_addons SET status = 'cancelled' WHERE work_occurrence_id = $1 AND status = 'scheduled'`,
        [workOccurrenceId]
      );
      await require('./schedulingPolicyService').releaseStaffTimeReservation(client, {
        sourceType: 'work_occurrence',
        sourceId: workOccurrenceId,
        status: 'cancelled',
      });

      return { visit: upd, idempotentReplay: false };
    });
  }

  /**
   * Record company_missed or customer_unavailable without consuming entitlement.
   */
  async function markVisitOutcome({ workOccurrenceId, outcome, notes = null, actor = 'staff', assertScope = null }) {
    if (!['company_missed', 'customer_unavailable'].includes(outcome)) {
      throw createSolarLifecycleError('outcome must be company_missed or customer_unavailable', 400, 'INVALID_OUTCOME');
    }
    return db.withTransaction(async (client) => {
      const occ = (await client.query(`SELECT * FROM public.work_occurrences WHERE id = $1 FOR UPDATE`, [workOccurrenceId])).rows[0];
      if (!occ) throw createSolarLifecycleError('Solar visit not found', 404, 'VISIT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(occ);
      if (['completed', 'cancelled'].includes(occ.work_status)) {
        throw createSolarLifecycleError(`Cannot mark '${outcome}' on '${occ.work_status}' visit`, 409, 'INVALID_VISIT_STATE');
      }
      const upd = (await client.query(
        `UPDATE public.work_occurrences
         SET work_status = $2, outcome_notes = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [workOccurrenceId, outcome, notes ? String(notes).trim() : null]
      )).rows[0];
      return { visit: upd };
    });
  }

  /**
   * Transition an assigned/rescheduled solar visit to in_progress when staff starts work.
   */
  async function startVisit({ workOccurrenceId, actor = 'staff', assertScope = null }) {
    return db.withTransaction(async (client) => {
      const occ = (await client.query(`SELECT * FROM public.work_occurrences WHERE id = $1 FOR UPDATE`, [workOccurrenceId])).rows[0];
      if (!occ) throw createSolarLifecycleError('Solar visit not found', 404, 'VISIT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(occ);
      if (occ.work_status === 'in_progress') {
        return { visit: occ, idempotentReplay: true };
      }
      if (!['assigned', 'rescheduled'].includes(occ.work_status)) {
        throw createSolarLifecycleError(`Cannot start visit in status '${occ.work_status}'`, 409, 'INVALID_VISIT_STATE');
      }
      if (occ.assigned_staff_id) {
        const activeJobRes = await client.query(
          `SELECT j.id, c.name AS customer_name, j.service_category, 'special_job' AS source
           FROM public.service_jobs j
           JOIN public.customers c ON c.id = j.customer_id
           WHERE j.assigned_staff_id = $1
             AND j.status = 'in_progress'
           ORDER BY j.started_at ASC NULLS LAST, j.updated_at ASC NULLS LAST
           LIMIT 1`,
          [occ.assigned_staff_id]
        );
        const activeOccRes = activeJobRes.rows[0]
          ? { rows: [] }
          : await client.query(
              `SELECT wo.id, c.name AS customer_name, 'solar' AS service_category, 'solar_visit' AS source
               FROM public.work_occurrences wo
               JOIN public.customers c ON c.id = wo.customer_id
               WHERE wo.assigned_staff_id = $1
                 AND wo.work_status = 'in_progress'
                 AND wo.id::text <> $2::text
               ORDER BY wo.updated_at ASC NULLS LAST
               LIMIT 1`,
              [occ.assigned_staff_id, String(workOccurrenceId)]
            );
        const activeRow = activeJobRes.rows[0] || activeOccRes.rows[0] || null;
        if (activeRow) {
          const custName = activeRow.customer_name || 'Customer';
          throw createSolarLifecycleError(
            `First close your previous job of ${custName}`,
            409,
            'ACTIVE_JOB_ALREADY_OPEN',
            {
              activeJob: {
                id: activeRow.id,
                customerName: custName,
                serviceCategory: activeRow.service_category || null,
                source: activeRow.source
              }
            }
          );
        }
      }
      const upd = (await client.query(
        `UPDATE public.work_occurrences
         SET work_status = 'in_progress', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [workOccurrenceId]
      )).rows[0];
      if (occ.contract_id) {
        await client.query(
          `INSERT INTO public.contract_events (
             contract_id, event_type, from_status, to_status, actor, reason, metadata
           ) VALUES ($1, 'visit_started', $2, 'in_progress', $3, 'Staff started solar visit', $4::jsonb)`,
          [occ.contract_id, occ.work_status, actor, JSON.stringify({ workOccurrenceId })]
        );
      }
      return { visit: upd, idempotentReplay: false };
    });
  }

  /**
   * Complete a solar visit with required proof, consuming 1 visit entitlement idempotently,
   * recording solar_inspection_records, and confirming only performed add-ons.
   */
  async function completeVisit({
    workOccurrenceId,
    completionProof,
    inspection = {},
    performedAddonIds = [],
    idempotencyKey = null,
    actor = 'staff',
    assertScope = null
  }) {
    if (!completionProof || (typeof completionProof === 'object' && !completionProof.photoBase64 && !completionProof.photoUrl && !(Array.isArray(completionProof.photoUrls) && completionProof.photoUrls.length > 0) && !completionProof.notes)) {
      throw createSolarLifecycleError('Completion proof (photo or verified inspection proof) is required', 400, 'PROOF_REQUIRED');
    }

    // Validate & upload any base64 / data-URI proof photo before opening DB transaction
    // so raw Base64 is never persisted into work_occurrences.completion_proof.
    let normalizedProof = completionProof && typeof completionProof === 'object' ? { ...completionProof } : completionProof;
    if (normalizedProof && typeof normalizedProof === 'object') {
      const resolvePhotoRef = async (rawVal, mimeHint = 'image/jpeg') => {
        if (!rawVal || typeof rawVal !== 'string') return null;
        if (/^(https?:\/\/|\/uploads\/)/i.test(rawVal.trim())) {
          throw createSolarLifecycleError(
            'External photo URLs are not permitted. Capture a live photo inside the app.',
            400,
            'EXTERNAL_PHOTO_URL_FORBIDDEN'
          );
        }
        const check = mediaSecurityService.validateUploadPayload({ base64: rawVal, mimeType: mimeHint }, { allowPdf: false });
        if (!check.valid) {
          throw createSolarLifecycleError(check.error || 'Invalid solar proof photo', 400, 'INVALID_PROOF_PHOTO');
        }
        const uploadedUrl = await mediaUploadService.uploadToCloudinary({ base64: check.dataUri, mimeType: check.mimeType });
        if (!uploadedUrl) {
          throw createSolarLifecycleError('Failed to upload solar proof photo', 502, 'PHOTO_UPLOAD_FAILED');
        }
        return uploadedUrl;
      };

      if (normalizedProof.photoBase64) {
        const url = await resolvePhotoRef(normalizedProof.photoBase64, normalizedProof.mimeType || 'image/jpeg');
        if (url) normalizedProof.photoUrl = url;
        delete normalizedProof.photoBase64;
        delete normalizedProof.mimeType;
      } else if (typeof normalizedProof.photoUrl === 'string' && normalizedProof.photoUrl.startsWith('data:')) {
        normalizedProof.photoUrl = await resolvePhotoRef(normalizedProof.photoUrl);
      }

      if (Array.isArray(normalizedProof.photoUrls) && normalizedProof.photoUrls.length > 0) {
        const resolvedList = [];
        for (const u of normalizedProof.photoUrls.slice(0, 2)) {
          const resolved = await resolvePhotoRef(u);
          if (resolved) resolvedList.push(resolved);
        }
        normalizedProof.photoUrls = resolvedList;
        if (!normalizedProof.photoUrl && resolvedList[0]) {
          normalizedProof.photoUrl = resolvedList[0];
        }
      }
    }

    return db.withTransaction(async (client) => {
      const occ = (await client.query(`SELECT * FROM public.work_occurrences WHERE id = $1 FOR UPDATE`, [workOccurrenceId])).rows[0];
      if (!occ) throw createSolarLifecycleError('Solar visit not found', 404, 'VISIT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(occ);

      if (occ.work_status === 'completed') {
        const storedProofMutId = occ.completion_proof && typeof occ.completion_proof === 'object'
          ? (occ.completion_proof.clientMutationId || occ.completion_proof.idempotencyKey || null)
          : null;
        if (idempotencyKey && storedProofMutId && String(storedProofMutId) !== String(idempotencyKey)) {
          throw createSolarLifecycleError('Visit was already completed by another submission.', 409, 'VISIT_ALREADY_COMPLETED');
        }
        return { visit: occ, idempotentReplay: true };
      }
      if (occ.work_status === 'cancelled') {
        throw createSolarLifecycleError('Cannot complete a cancelled visit', 409, 'INVALID_VISIT_STATE');
      }

      const storedCompletionProof = (normalizedProof && typeof normalizedProof === 'object' && idempotencyKey && !normalizedProof.clientMutationId)
        ? { ...normalizedProof, clientMutationId: idempotencyKey }
        : normalizedProof;

      const consumeIdem = idempotencyKey || `solar-visit-consume:${occ.id}`;
      let ledgerRow = (await client.query(
        `SELECT * FROM public.entitlement_ledger WHERE idempotency_key = $1 LIMIT 1`,
        [consumeIdem]
      )).rows[0];

      if (!ledgerRow && occ.entitlement_account_id) {
        const acc = (await client.query(
          `SELECT * FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE`,
          [occ.entitlement_account_id]
        )).rows[0];
        if (!acc) throw createSolarLifecycleError('Entitlement account not found', 404, 'ENTITLEMENT_NOT_FOUND');
        if (Number(acc.remaining_qty) < 1) {
          throw createSolarLifecycleError('No remaining solar visit credits on contract entitlement', 409, 'ENTITLEMENT_EXHAUSTED');
        }
        const nextBal = Number(acc.remaining_qty) - 1;
        const nextConsumed = Number(acc.consumed_qty || 0) + 1;
        await client.query(
          `UPDATE public.entitlement_accounts SET remaining_qty = $2, consumed_qty = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [acc.id, nextBal, nextConsumed]
        );
        ledgerRow = (await client.query(
          `INSERT INTO public.entitlement_ledger (
             entitlement_account_id, entry_type, event_type, quantity, balance_after,
             reference_type, reference_id, idempotency_key, actor, reason
           ) VALUES ($1, 'consume', 'consume', -1, $2, 'work_occurrence', $3, $4, $5, $6)
           RETURNING *`,
          [acc.id, nextBal, String(occ.id), consumeIdem, actor, `Solar visit #${occ.contract_visit_number || 1} completed`]
        )).rows[0];
      }

      const updVisit = (await client.query(
        `UPDATE public.work_occurrences
         SET work_status = 'completed',
             entitlement_ledger_id = COALESCE(entitlement_ledger_id, $2),
             completion_proof = $3::jsonb,
             completed_at = CURRENT_TIMESTAMP,
             completed_by = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [occ.id, ledgerRow ? ledgerRow.id : null, JSON.stringify(storedCompletionProof), actor]
      )).rows[0];

      const panelCountChecked = Number(inspection.panelCountChecked || 1);
      const cleanedPanelCount = inspection.cleanedPanelCount != null && inspection.cleanedPanelCount !== ''
        ? Math.max(0, Number(inspection.cleanedPanelCount))
        : null;
      const panelAccessException = inspection.panelAccessException ? String(inspection.panelAccessException).trim() : null;
      const inspRow = (await client.query(
        `INSERT INTO public.solar_inspection_records (
           contract_id, customer_id, asset_id, work_occurrence_id,
           panel_count_checked, cleaned_panel_count, panel_access_exception,
           pre_clean_output_kw, post_clean_output_kw,
           inverter_status, hotspot_detected, water_used_liters, technician_id, notes
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING *`,
        [
          occ.contract_id,
          occ.customer_id,
          occ.solar_installation_id,
          occ.id,
          panelCountChecked,
          cleanedPanelCount,
          panelAccessException,
          inspection.preCleanOutputKw != null ? Number(inspection.preCleanOutputKw) : null,
          inspection.postCleanOutputKw != null ? Number(inspection.postCleanOutputKw) : null,
          inspection.inverterStatus || 'normal',
          Boolean(inspection.hotspotDetected),
          inspection.waterUsedLiters != null ? Number(inspection.waterUsedLiters) : null,
          occ.assigned_staff_id || null,
          inspection.notes || completionProof.notes || null
        ]
      )).rows[0];

      // Confirm only explicitly performed add-ons (never consume unperformed/cancelled add-ons, idempotent on retry)
      const confirmedAddons = [];
      if (Array.isArray(performedAddonIds) && performedAddonIds.length > 0) {
        for (const addonRowId of performedAddonIds) {
          const addonIdem = `solar-addon-consume:${occ.id}:${addonRowId}`;
          const addonRes = await client.query(
            `UPDATE public.solar_visit_addons
             SET status = 'performed',
                 performed_at = CURRENT_TIMESTAMP,
                 performed_by = $2,
                 idempotency_key = COALESCE(idempotency_key, $3)
             WHERE id = $1 AND work_occurrence_id = $4 AND status = 'scheduled'
             RETURNING *`,
            [addonRowId, actor, addonIdem, occ.id]
          );
          if (addonRes.rows[0]) confirmedAddons.push(addonRes.rows[0]);
        }
      }

      // Update contract next_visit_date and check completion
      if (occ.contract_id) {
        const remRes = await client.query(
          `SELECT COUNT(*)::int AS open_cnt, MIN(scheduled_date) AS next_dt
           FROM public.work_occurrences
           WHERE contract_id = $1 AND work_status IN ('unassigned', 'assigned', 'in_progress', 'rescheduled', 'company_missed', 'customer_unavailable')`,
          [occ.contract_id]
        );
        const openCnt = Number(remRes.rows[0]?.open_cnt || 0);
        const nextDt = remRes.rows[0]?.next_dt || null;
        await client.query(
          `UPDATE public.contracts
           SET next_visit_date = $2,
               status = CASE WHEN $3 = 0 AND status IN ('active', 'visits_due') THEN 'completed' ELSE status END,
               updated_by = $4,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [occ.contract_id, nextDt, openCnt, actor]
        );
      }

      return { visit: updVisit, inspection: inspRow, ledger: ledgerRow, confirmedAddons, idempotentReplay: false };
    });
  }

  /**
   * Transitions expired contracts past end_date and prepares renewal readiness.
   */
  async function evaluateExpiry({ contractId, asOfDate = operationalCalendarService.formatIstDate(), actor = 'system' }) {
    return db.withTransaction(async (client) => {
      const c = (await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId])).rows[0];
      if (!c) throw createSolarLifecycleError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      const endYmd = toIstDateStr(c.end_date);
      if (['active', 'visits_due'].includes(c.status) && endYmd < asOfDate) {
        const upd = (await client.query(
          `UPDATE public.contracts SET status = 'expired', updated_by = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
          [c.id, actor]
        )).rows[0];
        await client.query(
          `INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason)
           VALUES ($1, 'expired', $2, 'expired', $3, 'Contract validity end_date elapsed')`,
          [c.id, c.status, actor]
        );
        return { contract: upd, expired: true };
      }
      return { contract: c, expired: false };
    });
  }

  /**
   * Books/schedules a visit against an existing active Solar AMC contract without creating a second AMC or charging again.
   * Enforces remaining_qty > 0 and prevents over-scheduling beyond purchased_qty.
   */
  async function bookExistingContractVisit({
    contractId,
    scheduledDate = operationalCalendarService.formatIstDate(),
    scheduledTime = null,
    assignedStaffId = null,
    notes = null,
    actor = 'admin',
    assertScope = null
  }) {
    return db.withTransaction(async (client) => {
      const c = (await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId])).rows[0];
      if (!c) throw createSolarLifecycleError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (c.contract_type !== 'solar_amc') {
        throw createSolarLifecycleError('Only solar_amc contracts support solar visit booking', 400, 'NOT_SOLAR_CONTRACT');
      }
      if (typeof assertScope === 'function') assertScope(c);
      if (!['active', 'visits_due'].includes(c.status)) {
        throw createSolarLifecycleError(`Cannot book visit against contract in status '${c.status}'`, 409, 'INVALID_CONTRACT_STATUS');
      }

      const endYmd = toIstDateStr(c.end_date);
      const targetDate = String(scheduledDate).slice(0, 10);
      if (endYmd && targetDate > endYmd) {
        throw createSolarLifecycleError(`Scheduled date ${targetDate} exceeds contract end date ${endYmd}`, 409, 'CONTRACT_EXPIRED_FOR_DATE');
      }

      const acc = (await client.query(
        `SELECT * FROM public.entitlement_accounts WHERE contract_id = $1 AND entitlement_kind = 'solar_visit' AND status = 'active' LIMIT 1 FOR UPDATE`,
        [c.id]
      )).rows[0];
      if (!acc || Number(acc.remaining_qty) < 1) {
        throw createSolarLifecycleError('No remaining visit entitlements on this Solar AMC contract', 409, 'ENTITLEMENT_EXHAUSTED');
      }

      const occStats = (await client.query(
        `SELECT COUNT(*)::int AS active_cnt, COALESCE(MAX(contract_visit_number), 0)::int AS max_num
         FROM public.work_occurrences
         WHERE contract_id = $1 AND work_status <> 'cancelled'`,
        [c.id]
      )).rows[0];
      if (Number(occStats.active_cnt) >= Number(acc.purchased_qty)) {
        throw createSolarLifecycleError(
          `All ${acc.purchased_qty} included visits are already scheduled or completed for this contract`,
          409,
          'ALL_VISITS_ALREADY_SCHEDULED'
        );
      }

      const visitNum = Number(occStats.max_num) + 1;
      const schedulingPolicyService = require('./schedulingPolicyService');
      let effStaffId = assignedStaffId || null;
      let effTime = scheduledTime ? String(scheduledTime).slice(0, 5) : null;
      if (effTime || effStaffId) {
        const policyRes = await schedulingPolicyService.validateAndLockSchedule(client, {
          businessUnitId: c.business_unit_id || null,
          cityId: c.city_id || null,
          zoneId: c.zone_id || null,
          serviceId: c.service_id || null,
          serviceCategory: 'solar',
          scheduledDate: targetDate,
          scheduledTime: effTime,
          staffId: effStaffId,
          checkCalendar: true,
          checkSlotCapacity: Boolean(effTime),
          checkLeave: Boolean(effStaffId),
          checkOverlap: Boolean(effStaffId && effTime),
          allowMissingDuration: true,
        });
        effStaffId = policyRes.staffRow ? policyRes.staffRow.id : effStaffId;
        effTime = policyRes.timeHhmm || effTime;
      }

      const vIns = (await client.query(
        `INSERT INTO public.work_occurrences (
           booking_id, contract_id, contract_visit_number, customer_id,
           solar_installation_id, entitlement_account_id,
           business_unit_id, city_id, zone_id,
           scheduled_date, scheduled_time, assigned_staff_id, work_status, outcome_notes
         ) VALUES (
           NULL, $1, $2, $3,
           $4, $5,
           $6, $7, $8,
           $9::date, $10::time, $11, $12, $13
         ) RETURNING *`,
        [
          c.id,
          visitNum,
          c.customer_id,
          c.asset_id || null,
          acc.id,
          c.business_unit_id || null,
          c.city_id || null,
          c.zone_id || null,
          targetDate,
          effTime || null,
          effStaffId,
          effStaffId ? 'assigned' : 'unassigned',
          notes ? String(notes).trim() : null
        ]
      )).rows[0];

      const nextRes = await client.query(
        `SELECT MIN(scheduled_date) AS next_dt FROM public.work_occurrences
         WHERE contract_id = $1 AND work_status IN ('unassigned', 'assigned', 'rescheduled')`,
        [c.id]
      );
      await client.query(
        `UPDATE public.contracts SET next_visit_date = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [c.id, nextRes.rows[0]?.next_dt || null, actor]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'visit_booked_against_amc', $2, $2, $3, $4, $5::jsonb)`,
        [c.id, c.status, actor, notes || `Booked visit #${visitNum} against active AMC`, JSON.stringify({ workOccurrenceId: vIns.id, scheduledDate: targetDate })]
      );

      return { visit: vIns, contract: c, remainingEntitlements: Number(acc.remaining_qty) };
    });
  }

  /**
   * Renews a Solar AMC contract from an accepted/quoted solar_quotes row while preserving the prior contract snapshot.
   */
  async function renewSolarContract({
    contractId,
    quoteId,
    startDate = null,
    endDate = null,
    billingFrequency = 'annual',
    serviceFrequency = 'quarterly',
    billingModel = 'advance',
    idempotencyKey = null,
    actor = 'admin',
    assertScope = null
  }) {
    const oldContract = (await db.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [contractId])).rows[0];
    if (!oldContract) throw createSolarLifecycleError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    if (typeof assertScope === 'function') assertScope(oldContract);
    if (!['active', 'completed', 'expired', 'renewal_pending'].includes(oldContract.status)) {
      throw createSolarLifecycleError(`Cannot renew contract in status '${oldContract.status}'`, 409, 'INVALID_CONTRACT_STATUS');
    }

    const created = await createContractFromQuote({
      quoteId,
      startDate: startDate || addDaysYmd(toIstDateStr(oldContract.end_date), 1),
      endDate,
      billingFrequency,
      serviceFrequency,
      billingModel,
      idempotencyKey: idempotencyKey || `renew:${oldContract.id}:${quoteId}`,
      actor,
      assertScope
    });

    await db.withTransaction(async (client) => {
      await client.query(
        `UPDATE public.contracts SET parent_contract_id = $2, version_number = $3 WHERE id = $1`,
        [created.contract.id, oldContract.id, Number(oldContract.version_number || 1) + 1]
      );
      await client.query(
        `UPDATE public.contracts SET status = 'renewed', renewed_to_contract_id = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [oldContract.id, created.contract.id, actor]
      );
      await client.query(
        `INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason, metadata)
         VALUES ($1, 'renewed', $2, 'renewed', $3, $4, $5::jsonb)`,
        [oldContract.id, oldContract.status, actor, `Renewed to ${created.contract.contract_number}`, JSON.stringify({ renewedToContractId: created.contract.id })]
      );
    });

    return { previousContractId: oldContract.id, renewedContract: { ...created.contract, parent_contract_id: oldContract.id } };
  }

  return {
    SOLAR_CONTRACT_TRANSITIONS,
    createSolarLifecycleError,
    createContractFromQuote,
    activateSolarContract,
    assignVisitStaff,
    rescheduleVisit,
    cancelVisit,
    markVisitOutcome,
    startVisit,
    completeVisit,
    evaluateExpiry,
    bookExistingContractVisit,
    renewSolarContract
  };
}

module.exports = {
  SOLAR_CONTRACT_TRANSITIONS,
  createSolarContractLifecycleService
};

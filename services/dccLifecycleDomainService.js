/**
 * =========================================================================
 * CWP DCC Lifecycle Domain Model Service (Pure / Shared)
 *
 * Single authoritative read-model helper for:
 *   - Grouping flat DCC contract rows into Customer + Vehicle + Series records
 *   - Selecting the currently effective cycle (never letting a future
 *     renewal_pending child hide the active cycle)
 *   - Deriving user-friendly operational display states without mutating
 *     canonical database enums
 *   - Consistent billing bucket classification for AR invoices and upcoming
 *     advance renewal documents (Asia/Kolkata business date semantics)
 * =========================================================================
 */
'use strict';

const cycleCalendar = require('./cycleCalendarService');

const RECEIVABLE_DOC_TYPES = Object.freeze([
  'standard_service_bill',
  'tax_invoice',
  'bill_of_supply',
  'debit_note',
]);

const ADVANCE_DOC_TYPES = Object.freeze([
  'advance_receipt',
]);

function daysBetweenIst(fromYmd, toYmd) {
  if (!fromYmd || !toYmd) return null;
  const a = cycleCalendar.toIstDateStr(fromYmd);
  const b = cycleCalendar.toIstDateStr(toYmd);
  const aMs = Date.parse(`${a}T00:00:00Z`);
  const bMs = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(aMs) || Number.isNaN(bMs)) return null;
  return Math.round((bMs - aMs) / 86400000);
}

/**
 * Classifies a billing document into a clear operational payment bucket.
 * Never fabricates settlement status or treats unpaid advance receipts as paid.
 */
function classifyBillingDocument(doc, todayIst = cycleCalendar.toIstDateStr()) {
  if (!doc) {
    return {
      bucket: 'none',
      label: 'No document',
      tone: 'neutral',
      isReceivable: false,
      isAdvance: false,
      outstanding: 0,
      allocated: 0,
      total: 0,
    };
  }
  const status = String(doc.document_status || doc.status || '').toLowerCase();
  const docType = String(doc.doc_type || '').toLowerCase();
  const isReceivable = RECEIVABLE_DOC_TYPES.includes(docType);
  const isAdvance = ADVANCE_DOC_TYPES.includes(docType);
  const total = Number(doc.total_amount || 0);
  const allocated = Number(doc.allocated_amount || 0);
  const outstanding = Number(doc.outstanding_balance ?? Math.max(0, total - allocated));
  const dueYmd = doc.due_date ? cycleCalendar.toIstDateStr(doc.due_date) : null;
  const daysToDue = dueYmd ? daysBetweenIst(todayIst, dueYmd) : null;

  if (status === 'cancelled' || status === 'void_draft') {
    return { bucket: 'cancelled', label: 'Cancelled', tone: 'neutral', isReceivable, isAdvance, outstanding: 0, allocated, total, dueYmd, daysToDue };
  }
  if (status === 'draft') {
    return { bucket: 'draft', label: 'Draft', tone: 'neutral', isReceivable, isAdvance, outstanding, allocated, total, dueYmd, daysToDue };
  }
  if (outstanding <= 0.001 && total > 0) {
    return { bucket: 'paid', label: 'Paid', tone: 'success', isReceivable, isAdvance, outstanding: 0, allocated, total, dueYmd, daysToDue };
  }
  if (allocated > 0 && outstanding > 0.001) {
    const overdue = dueYmd && dueYmd < todayIst;
    return {
      bucket: overdue ? 'overdue' : 'partially_paid',
      label: overdue ? 'Partially paid · Overdue' : 'Partially paid',
      tone: overdue ? 'danger' : 'warning',
      isReceivable,
      isAdvance,
      outstanding,
      allocated,
      total,
      dueYmd,
      daysToDue,
    };
  }
  if (outstanding > 0.001) {
    if (dueYmd && dueYmd < todayIst) {
      return { bucket: 'overdue', label: 'Overdue', tone: 'danger', isReceivable, isAdvance, outstanding, allocated, total, dueYmd, daysToDue };
    }
    if (dueYmd && dueYmd === todayIst) {
      return { bucket: 'due_today', label: 'Due today', tone: 'warning', isReceivable, isAdvance, outstanding, allocated, total, dueYmd, daysToDue };
    }
    return {
      bucket: 'upcoming',
      label: isAdvance ? 'Upcoming advance' : 'Upcoming',
      tone: 'info',
      isReceivable,
      isAdvance,
      outstanding,
      allocated,
      total,
      dueYmd,
      daysToDue,
    };
  }
  return { bucket: 'none', label: '—', tone: 'neutral', isReceivable, isAdvance, outstanding, allocated, total, dueYmd, daysToDue };
}

/**
 * Resolves the root contract ID of any cycle row in a contract series.
 */
function buildSeriesGroups({
  contracts = [],
  entitlementAccounts = [],
  billingDocuments = [],
  renewalRuns = [],
  todayIst = cycleCalendar.toIstDateStr(),
} = {}) {
  const byId = new Map();
  for (const c of contracts) {
    byId.set(String(c.id), c);
  }

  // Group linked entities by contract_id
  const accountsByContract = new Map();
  for (const ea of entitlementAccounts) {
    const key = String(ea.contract_id || '');
    if (!key) continue;
    if (!accountsByContract.has(key)) accountsByContract.set(key, []);
    accountsByContract.get(key).push(ea);
  }

  const docsByContract = new Map();
  for (const doc of billingDocuments) {
    const key = String(doc.contract_id || '');
    if (!key) continue;
    if (!docsByContract.has(key)) docsByContract.set(key, []);
    docsByContract.get(key).push(doc);
  }

  const runsByParent = new Map();
  const runsByChild = new Map();
  for (const rr of renewalRuns) {
    if (rr.parent_contract_id) {
      const pk = String(rr.parent_contract_id);
      if (!runsByParent.has(pk)) runsByParent.set(pk, []);
      runsByParent.get(pk).push(rr);
    }
    if (rr.child_contract_id) {
      const ck = String(rr.child_contract_id);
      if (!runsByChild.has(ck)) runsByChild.set(ck, []);
      runsByChild.get(ck).push(rr);
    }
  }

  // Walk parent_contract_id up to root with cycle guard
  function findRootId(contractId) {
    let cur = String(contractId);
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const row = byId.get(cur);
      if (!row || !row.parent_contract_id || !byId.has(String(row.parent_contract_id))) {
        return cur;
      }
      cur = String(row.parent_contract_id);
    }
    return String(contractId);
  }

  const groups = new Map();
  for (const c of contracts) {
    const rootId = findRootId(c.id);
    if (!groups.has(rootId)) groups.set(rootId, []);
    groups.get(rootId).push(c);
  }

  const seriesList = [];
  for (const [rootId, rawCycles] of groups.entries()) {
    const cycles = [...rawCycles].sort((a, b) => {
      const ca = Number(a.cycle_number || 1);
      const cb = Number(b.cycle_number || 1);
      if (ca !== cb) return ca - cb;
      return String(a.start_date || '').localeCompare(String(b.start_date || ''));
    });

    // Determine effective current cycle:
    // 1. Active cycle covering todayIst (or any active cycle)
    // 2. Otherwise latest renewed/expired/cancelled cycle (not a future renewal_pending)
    const activeCycles = cycles.filter((c) => c.status === 'active');
    const effectiveActive = activeCycles.find((c) => {
      const s = cycleCalendar.toIstDateStr(c.start_date);
      const e = c.end_date ? cycleCalendar.toIstDateStr(c.end_date) : '9999-12-31';
      return s <= todayIst && e >= todayIst;
    }) || activeCycles[activeCycles.length - 1] || null;

    const nonPendingHistory = cycles.filter((c) => c.status !== 'renewal_pending');
    const currentCycle = effectiveActive
      || nonPendingHistory[nonPendingHistory.length - 1]
      || cycles[0];

    // Upcoming scheduled renewal (prefer renewal_pending child of currentCycle or latest renewal_pending)
    const pendingChildren = cycles.filter((c) => c.status === 'renewal_pending');
    const upcomingCycle = pendingChildren.find((c) => String(c.parent_contract_id) === String(currentCycle.id))
      || pendingChildren[pendingChildren.length - 1]
      || null;

    const cycleIds = new Set(cycles.map((c) => String(c.id)));
    const seriesRuns = renewalRuns
      .filter((r) => cycleIds.has(String(r.parent_contract_id)) || cycleIds.has(String(r.child_contract_id)))
      .sort((a, b) => Number(b.cycle_number || 0) - Number(a.cycle_number || 0));

    const latestRun = seriesRuns[0] || null;
    // Only flag a renewal failure when the latest run for a cycle AFTER the current active cycle is still failed.
    const latestFailedRun = (latestRun && latestRun.status === 'failed' && Number(latestRun.cycle_number || 0) >= Number(currentCycle.cycle_number || 1))
      ? latestRun
      : null;

    const currentAccounts = accountsByContract.get(String(currentCycle.id)) || [];
    const currentDccAccount = currentAccounts.find((a) => a.entitlement_kind === 'dcc_daily' && a.status !== 'cancelled')
      || currentAccounts.find((a) => a.entitlement_kind === 'dcc_daily')
      || null;
    const currentWashAccount = currentAccounts.find((a) => a.entitlement_kind === 'wash_credit' && a.status !== 'cancelled')
      || currentAccounts.find((a) => a.entitlement_kind === 'wash_credit')
      || null;

    const upcomingAccounts = upcomingCycle ? (accountsByContract.get(String(upcomingCycle.id)) || []) : [];

    // Billing docs (exclude cancelled when selecting primary active doc)
    const currentDocs = docsByContract.get(String(currentCycle.id)) || [];
    const primaryCurrentDoc = currentDocs.find((d) => d.document_status !== 'cancelled' && RECEIVABLE_DOC_TYPES.includes(d.doc_type))
      || currentDocs.find((d) => d.document_status !== 'cancelled')
      || currentDocs[0]
      || null;
    const currentBilling = classifyBillingDocument(primaryCurrentDoc, todayIst);

    const upcomingDocs = upcomingCycle ? (docsByContract.get(String(upcomingCycle.id)) || []) : [];
    const primaryUpcomingDoc = upcomingDocs.find((d) => d.document_status !== 'cancelled')
      || upcomingDocs[0]
      || null;
    const upcomingBilling = classifyBillingDocument(primaryUpcomingDoc, todayIst);

    const upcomingStartYmd = upcomingCycle ? cycleCalendar.toIstDateStr(upcomingCycle.start_date) : null;
    const daysUntilUpcoming = upcomingStartYmd ? daysBetweenIst(todayIst, upcomingStartYmd) : null;
    const currentEndYmd = currentCycle.end_date ? cycleCalendar.toIstDateStr(currentCycle.end_date) : null;
    const daysUntilCurrentEnd = currentEndYmd ? daysBetweenIst(todayIst, currentEndYmd) : null;

    // Derive operational states cleanly from authoritative DB state + IST clock
    const hasOverlappingActive = activeCycles.length > 1;
    const isCurrentActive = currentCycle.status === 'active';
    const isEntitlementError = isCurrentActive && (!currentDccAccount || currentDccAccount.status === 'cancelled');
    const isOrphanedPending = Boolean(upcomingCycle && !upcomingCycle.parent_contract_id);
    const isActivationDue = Boolean(upcomingCycle && upcomingStartYmd && upcomingStartYmd <= todayIst);
    const isActivationDueToday = Boolean(upcomingCycle && upcomingStartYmd && upcomingStartYmd === todayIst);
    const isRenewalFailed = Boolean(latestFailedRun);
    const isEnding = isCurrentActive && currentCycle.auto_renew === false && !upcomingCycle;
    const isPendingWithNonActiveParent = Boolean(
      upcomingCycle && !isCurrentActive && ['expired', 'cancelled', 'terminated'].includes(currentCycle.status)
    );

    let displayStatus = 'active';
    let displayLabel = 'Active';
    let displayTone = 'success';

    if (isRenewalFailed) {
      displayStatus = 'renewal_failed';
      displayLabel = 'Renewal failed';
      displayTone = 'danger';
    } else if (isActivationDue) {
      displayStatus = 'activation_pending';
      displayLabel = 'Activation pending';
      displayTone = 'warning';
    } else if (isEnding) {
      displayStatus = 'ending';
      displayLabel = currentEndYmd ? `Ending on ${currentEndYmd}` : 'Ending';
      displayTone = 'warning';
    } else if (isCurrentActive) {
      displayStatus = 'active';
      displayLabel = 'Active';
      displayTone = 'success';
    } else if (currentCycle.status === 'expired') {
      displayStatus = 'expired';
      displayLabel = 'Expired';
      displayTone = 'neutral';
    } else if (currentCycle.status === 'cancelled' || currentCycle.status === 'terminated') {
      displayStatus = 'cancelled';
      displayLabel = 'Cancelled';
      displayTone = 'danger';
    } else if (currentCycle.status === 'renewal_pending') {
      displayStatus = isActivationDue ? 'activation_pending' : 'renewal_scheduled';
      displayLabel = isActivationDue ? 'Activation pending' : 'Renewal scheduled';
      displayTone = isActivationDue ? 'warning' : 'info';
    } else {
      displayStatus = currentCycle.status;
      displayLabel = String(currentCycle.status || 'unknown').replace(/_/g, ' ');
      displayTone = 'neutral';
    }

    const flags = {
      hasOverlappingActive,
      isEntitlementError,
      isOrphanedPending,
      isActivationDue,
      isActivationDueToday,
      isRenewalFailed,
      isEnding,
      isPendingWithNonActiveParent,
      hasUpcomingRenewal: Boolean(upcomingCycle && !isActivationDue),
    };

    const enrichedCycles = cycles.map((cy) => ({
      ...cy,
      entitlementAccounts: accountsByContract.get(String(cy.id)) || [],
      billingDocuments: (docsByContract.get(String(cy.id)) || []).map((d) => ({
        ...d,
        billingClassification: classifyBillingDocument(d, todayIst),
      })),
      renewalRunsAsParent: runsByParent.get(String(cy.id)) || [],
      renewalRunsAsChild: runsByChild.get(String(cy.id)) || [],
    }));

    seriesList.push({
      seriesId: rootId,
      rootContractId: rootId,
      customerId: currentCycle.customer_id,
      customerName: currentCycle.customer_name || upcomingCycle?.customer_name || null,
      customerPhone: currentCycle.customer_phone || upcomingCycle?.customer_phone || null,
      customerAltPhone: currentCycle.customer_alt_phone || upcomingCycle?.customer_alt_phone || null,
      customerCode: currentCycle.customer_code || upcomingCycle?.customer_code || null,
      vehicleId: currentCycle.asset_id,
      vehicleRegistrationNo: currentCycle.vehicle_registration_no || upcomingCycle?.vehicle_registration_no || null,
      vehicleMake: currentCycle.vehicle_make || upcomingCycle?.vehicle_make || null,
      vehicleModel: currentCycle.vehicle_model || upcomingCycle?.vehicle_model || null,
      packageId: currentCycle.package_id,
      packageName: currentCycle.package_name || upcomingCycle?.package_name || null,
      businessUnitId: currentCycle.business_unit_id,
      cityId: currentCycle.city_id,
      zoneId: currentCycle.zone_id,
      assignedStaffId: currentCycle.assigned_staff_id || upcomingCycle?.assigned_staff_id || null,
      assignedStaffName: currentCycle.assigned_staff_name || upcomingCycle?.assigned_staff_name || null,
      autoRenew: Boolean(currentCycle.auto_renew),
      anniversaryDay: currentCycle.anniversary_day ?? upcomingCycle?.anniversary_day ?? null,
      displayStatus,
      displayLabel,
      displayTone,
      flags,
      cycleCount: cycles.length,
      currentCycle: {
        ...currentCycle,
        daysUntilEnd: daysUntilCurrentEnd,
        entitlementAccounts: currentAccounts,
        dccAccount: currentDccAccount,
        washAccount: currentWashAccount,
        billingDocument: primaryCurrentDoc,
        billing: currentBilling,
      },
      upcomingCycle: upcomingCycle
        ? {
            ...upcomingCycle,
            daysUntilStart: daysUntilUpcoming,
            entitlementAccounts: upcomingAccounts,
            entitlementDisplayLabel: upcomingAccounts.length > 0
              ? `${upcomingAccounts[0].remaining_qty}/${upcomingAccounts[0].purchased_qty} left`
              : `Activates on ${upcomingStartYmd}`,
            statusLabel: isActivationDue ? 'Activation pending' : 'Renewal scheduled',
            statusTone: isActivationDue ? 'warning' : 'info',
            billingDocument: primaryUpcomingDoc,
            billing: upcomingBilling,
          }
        : null,
      latestRenewalRun: latestRun,
      latestFailedRun,
      cycles: enrichedCycles,
    });
  }

  // Sort operationally: failures & activation due first, then active with upcoming, then active, then ending, then historical
  const rank = (s) => {
    if (s.flags.isRenewalFailed) return 1;
    if (s.flags.isActivationDue) return 2;
    if (s.flags.isEntitlementError) return 3;
    if (s.flags.hasOverlappingActive) return 4;
    if (s.currentCycle.status === 'active' && s.upcomingCycle) return 5;
    if (s.flags.isEnding) return 6;
    if (s.currentCycle.status === 'active') return 7;
    if (s.currentCycle.status === 'expired') return 8;
    return 9;
  };
  seriesList.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const da = a.upcomingCycle?.start_date || a.currentCycle?.end_date || '';
    const db = b.upcomingCycle?.start_date || b.currentCycle?.end_date || '';
    return String(da).localeCompare(String(db));
  });

  const summary = {
    todayIst,
    totalSeries: seriesList.length,
    activeSeries: seriesList.filter((s) => s.currentCycle.status === 'active').length,
    upcomingRenewals: seriesList.filter((s) => s.upcomingCycle && !s.flags.isActivationDue).length,
    renewalsDueToday: seriesList.filter((s) => s.flags.isActivationDueToday).length,
    activationPending: seriesList.filter((s) => s.flags.isActivationDue).length,
    renewalFailures: seriesList.filter((s) => s.flags.isRenewalFailed).length,
    endingContracts: seriesList.filter((s) => s.flags.isEnding).length,
    entitlementExceptions: seriesList.filter((s) => s.flags.isEntitlementError).length,
    overlappingActiveSeries: seriesList.filter((s) => s.flags.hasOverlappingActive).length,
    expiredSeries: seriesList.filter((s) => s.currentCycle.status === 'expired').length,
    cancelledSeries: seriesList.filter((s) => ['cancelled', 'terminated'].includes(s.currentCycle.status)).length,
  };

  return { series: seriesList, summary };
}

module.exports = {
  RECEIVABLE_DOC_TYPES,
  ADVANCE_DOC_TYPES,
  daysBetweenIst,
  classifyBillingDocument,
  buildSeriesGroups,
};

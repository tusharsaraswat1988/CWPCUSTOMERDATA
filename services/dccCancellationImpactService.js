'use strict';

const DCC_BOOKING = `(b.frequency IN ('daily','alternate') OR EXISTS (SELECT 1 FROM public.services s WHERE s.id=b.service_id AND s.category='dcc') OR EXISTS (SELECT 1 FROM public.packages p LEFT JOIN public.package_items pi ON pi.package_id=p.id LEFT JOIN public.services s ON s.id=pi.service_id WHERE p.id=b.package_id AND (s.category='dcc' OR p.name ILIKE '%DCC%' OR p.name ILIKE '%Daily Car Cleaning%')))`;

function financeDisposition(doc, usedQty) {
  if (doc.document_status !== 'issued') return 'none';
  if (
    doc.doc_type !== 'advance_receipt' ||
    doc.has_issued_adjustment ||
    usedQty > 0 ||
    Number(doc.allocated_amount || 0) > 0 ||
    Number(doc.credited_amount || 0) > 0 ||
    Number(doc.total_credited_issued || 0) > 0 ||
    Number(doc.external_credit_applied_amount || 0) > 0 ||
    Number(doc.written_off_amount || 0) > 0
  ) {
    return 'finance_review';
  }
  return 'cancel_unused_advance';
}

async function safeQuery(client, sql, params, fallbackRows = []) {
  try {
    return await client.query(sql, params);
  } catch (err) {
    if (err && (err.code === '42P01' || err.code === '42703')) {
      return { rows: fallbackRows, rowCount: 0 };
    }
    throw err;
  }
}

async function loadCancellationImpact(client, contract, todayIst, { lock = false } = {}) {
  const suffix = lock ? ' FOR UPDATE' : '';
  const bookings = (await client.query(
    `SELECT id,customer_id,vehicle_id,status,contract_id,paid_amount FROM public.bookings WHERE contract_id=$1 ORDER BY id${suffix}`,
    [contract.id]
  )).rows;
  if (bookings.some((b) => String(b.customer_id) !== String(contract.customer_id) || String(b.vehicle_id) !== String(contract.asset_id))) {
    const e = new Error('Linked booking does not match contract customer and vehicle. Repair linkage before cancellation.');
    e.code = 'DCC_CANCELLATION_LINK_MISMATCH';
    e.statusCode = 409;
    throw e;
  }
  const bookingIds = bookings.map((b) => b.id);
  const other = (await client.query(
    `SELECT b.id,b.contract_id FROM public.bookings b LEFT JOIN public.contracts c ON c.id=b.contract_id WHERE b.vehicle_id=$1 AND b.customer_id=$2 AND b.status='active' AND b.start_date<=$3::date AND (b.end_date IS NULL OR b.end_date>=$3::date) AND NOT(b.id=ANY($4::uuid[])) AND ${DCC_BOOKING} AND (b.contract_id IS NULL OR (c.status='active' AND c.start_date<=$3::date AND c.end_date>=$3::date)) ORDER BY b.id`,
    [contract.asset_id, contract.customer_id, todayIst, bookingIds]
  )).rows;
  const otherContracts = (await client.query(
    `SELECT id FROM public.contracts WHERE asset_id=$1 AND customer_id=$2 AND business_unit_id=$3 AND contract_type='dcc' AND id<>$4 AND status='active' AND start_date<=$5::date AND end_date>=$5::date`,
    [contract.asset_id, contract.customer_id, contract.business_unit_id, contract.id, todayIst]
  )).rows;
  const independentCoverage = other.length > 0 || otherContracts.length > 0;
  const child = (await client.query(
    `SELECT id,customer_id,asset_id,business_unit_id,status,contract_number,start_date,end_date,cycle_number FROM public.contracts WHERE parent_contract_id=$1 AND status='renewal_pending' ORDER BY id${suffix}`,
    [contract.id]
  )).rows;
  if (child.some((c) => String(c.customer_id) !== String(contract.customer_id) || String(c.asset_id) !== String(contract.asset_id) || String(c.business_unit_id) !== String(contract.business_unit_id))) {
    const e = new Error('Renewal child scope mismatch');
    e.code = 'DCC_CANCELLATION_LINK_MISMATCH';
    e.statusCode = 409;
    throw e;
  }
  const contractIds = [contract.id, ...child.map((c) => c.id)];
  const jobs = (await client.query(
    `SELECT id FROM public.dcc_daily_jobs WHERE customer_id=$1 AND vehicle_id=$2 AND job_date>=$3::date AND status='auto_generated' AND actual_staff_id IS NULL AND photo_url IS NULL AND (contract_id=$4 OR (contract_id IS NULL AND booking_id=ANY($5::uuid[])) OR (NOT $6::boolean AND contract_id IS NULL AND booking_id IS NULL)) ORDER BY id${suffix}`,
    [contract.customer_id, contract.asset_id, todayIst, contract.id, bookingIds, independentCoverage]
  )).rows;
  const openServiceJobs = (await client.query(
    `SELECT id,slot_reservation_id FROM public.service_jobs WHERE booking_id=ANY($1::uuid[]) AND deleted_at IS NULL AND scheduled_date>=$2::date AND status IN ('scheduled','assigned','enrolled','pending','requested','booked') ORDER BY id`,
    [bookingIds, todayIst]
  )).rows;
  const routeStops = (await client.query(
    `SELECT id,booking_id FROM public.route_stops WHERE vehicle_id=$1 AND is_active=TRUE AND (booking_id=ANY($2::uuid[]) OR (booking_id IS NULL AND NOT $3::boolean)) ORDER BY id${suffix}`,
    [contract.asset_id, bookingIds, independentCoverage]
  )).rows;
  const docs = (await client.query(
    `SELECT d.id,d.contract_id,d.booking_id,d.business_unit_id,d.city_id,d.customer_id,
            d.document_number,d.doc_type,d.document_status,d.settlement_status,d.billing_trigger,
            d.parent_document_id,d.cycle_number,d.billing_cycle_start,d.billing_cycle_end,d.issue_date,
            d.total_amount,d.allocated_amount,d.credited_amount,d.total_credited_issued,
            d.external_credit_applied_amount,d.written_off_amount,d.outstanding_balance,
            d.cgst_amount,d.sgst_amount,d.igst_amount,d.tax_treatment,d.tax_policy_snapshot,
            d.supplier_gst_registration_id,d.seller_state_code,d.place_of_supply_state_code,
            d.paper_size_default,d.immutable_snapshot,
            EXISTS (SELECT 1 FROM public.billing_documents a WHERE a.parent_document_id=d.id AND a.document_status='issued' AND a.doc_type IN ('credit_note','debit_note','commercial_adjustment_note')) AS has_issued_adjustment,
            EXISTS (SELECT 1 FROM public.billing_documents r WHERE r.parent_document_id=d.id AND r.document_status='issued' AND r.billing_trigger='cancellation_charge') AS has_replacement_bill
     FROM public.billing_documents d
     WHERE d.contract_id=ANY($1::uuid[]) AND d.document_status='issued'
     ORDER BY d.id${suffix}`,
    [contractIds]
  )).rows;
  const usageRows = (await safeQuery(
    client,
    `SELECT id,contract_id,purchase_snapshot_id,service_id,addon_id,entitlement_kind,
            COALESCE(purchased_qty,0)::int AS purchased_qty,
            COALESCE(consumed_qty,0)::int AS consumed_qty,
            COALESCE(remaining_qty,0)::int AS remaining_qty,
            COALESCE(reserved_qty,0)::int AS reserved_qty,
            status
     FROM public.entitlement_accounts
     WHERE contract_id=$1 OR ($2::uuid IS NOT NULL AND purchase_snapshot_id=$2 AND contract_id IS NULL)
     ORDER BY entitlement_kind ASC NULLS LAST, id ASC`,
    [contract.id, contract.purchase_snapshot_id || null],
    []
  )).rows;
  const usage = usageRows.reduce(
    (acc, r) => ({
      purchased: acc.purchased + Number(r.purchased_qty || 0),
      consumed: acc.consumed + Number(r.consumed_qty || 0),
      remaining: acc.remaining + Number(r.remaining_qty || 0),
      reserved: acc.reserved + Number(r.reserved_qty || 0),
    }),
    { purchased: 0, consumed: 0, remaining: 0, reserved: 0 }
  );
  const dccAccounts = usageRows.filter((r) => !r.entitlement_kind || r.entitlement_kind === 'dcc_daily');
  const nonDccAccounts = usageRows.filter((r) => r.entitlement_kind && r.entitlement_kind !== 'dcc_daily');

  const delivered = (await client.query(
    `SELECT count(*)::int AS completed FROM public.dcc_daily_jobs WHERE status='completed' AND customer_id=$1 AND vehicle_id=$2 AND job_date BETWEEN $3::date AND $4::date AND (contract_id=$5 OR (contract_id IS NULL AND booking_id=ANY($6::uuid[])))`,
    [contract.customer_id, contract.asset_id, contract.start_date, contract.end_date, contract.id, bookingIds]
  )).rows[0] || {};
  const completedServices = (await client.query(
    `SELECT count(*)::int AS completed FROM public.service_jobs WHERE booking_id=ANY($1::uuid[]) AND scheduled_date BETWEEN $2::date AND $3::date AND status IN ('completed','verified')`,
    [bookingIds, contract.start_date, contract.end_date]
  )).rows[0] || {};

  const dccPurchasedQty = dccAccounts.reduce((s, r) => s + Number(r.purchased_qty || 0), 0);
  const dccConsumedFromAcc = dccAccounts.reduce((s, r) => s + Number(r.consumed_qty || 0), 0);
  const dccConsumedQty = Math.max(dccConsumedFromAcc, Number(delivered.completed || 0));
  const nonDccConsumedQty = Math.max(
    nonDccAccounts.reduce((s, r) => s + Number(r.consumed_qty || 0), 0),
    Number(completedServices.completed || 0)
  );
  const usedQty = Math.max(Number(usage.consumed || 0), Number(delivered.completed || 0), Number(completedServices.completed || 0));
  const hasLinkedBookingPayment = bookings.some((b) => Number(b.paid_amount || 0) > 0);
  const totalLinkedBookingPaid = bookings.reduce((s, b) => s + Number(b.paid_amount || 0), 0);

  const enrichedDocs = docs.map((d) => {
    const isCurrentCycle = String(d.contract_id) === String(contract.id);
    const effectiveUsedForDisp = isCurrentCycle ? (hasLinkedBookingPayment ? Math.max(usedQty, 1) : usedQty) : 0;
    return {
      ...d,
      cycleRole: isCurrentCycle ? 'current_cycle' : 'upcoming_renewal',
      disposition: financeDisposition(d, effectiveUsedForDisp),
    };
  });

  // Load party, vehicle & package context for plain-language UI (read-only; tolerates minimal test fixtures)
  const customerRow = (await safeQuery(client, `SELECT id, name, phone, customer_code FROM public.customers WHERE id=$1 LIMIT 1`, [contract.customer_id])).rows[0] || null;
  const vehicleRow = (await safeQuery(client, `SELECT id, registration_no, car_model, seater_type FROM public.vehicles WHERE id=$1 LIMIT 1`, [contract.asset_id])).rows[0] || null;
  const packageRow = contract.package_id
    ? ((await safeQuery(client, `SELECT id, name, validity_days FROM public.packages WHERE id=$1 LIMIT 1`, [contract.package_id])).rows[0] || null)
    : null;
  const pkgItems = contract.package_id
    ? (await safeQuery(
        client,
        `SELECT pi.service_id, s.category, s.name FROM public.package_items pi LEFT JOIN public.services s ON s.id = pi.service_id WHERE pi.package_id = $1`,
        [contract.package_id]
      )).rows
    : [];

  return {
    contractId: contract.id,
    customerId: contract.customer_id,
    customerName: customerRow?.name || null,
    customerPhone: customerRow?.phone || null,
    vehicleId: contract.asset_id,
    vehicleRegistration: vehicleRow?.registration_no || null,
    packageId: contract.package_id || null,
    packageName: packageRow?.name || null,
    contractNumber: contract.contract_number,
    contractStatus: contract.status,
    autoRenew: contract.auto_renew !== false,
    cycleNumber: contract.cycle_number || 1,
    startDate: contract.start_date,
    endDate: contract.end_date,
    bookingIds,
    linkedBookings: bookings,
    independentCoverage,
    otherBookingIds: other.map((b) => b.id),
    otherBookingLinks: other,
    otherContractIds: otherContracts.map((c) => c.id),
    pendingChildIds: child.map((c) => c.id),
    pendingChildren: child,
    pendingJobIds: jobs.map((j) => j.id),
    pendingServiceJobIds: openServiceJobs.map((x) => x.id),
    routeStops,
    usedQty,
    dccPurchasedQty,
    dccConsumedQty,
    dccRemainingQty: Math.max(0, dccAccounts.reduce((s, r) => s + Number(r.remaining_qty || 0), 0)),
    nonDccConsumedQty,
    completedCleanings: Number(delivered.completed || 0),
    completedServices: Number(completedServices.completed || 0),
    remainingCredits: Number(usage.remaining || 0),
    reservedCredits: Number(usage.reserved || 0),
    hasLinkedBookingPayment,
    totalLinkedBookingPaid,
    entitlementAccounts: usageRows,
    nonDccAccounts,
    packageItems: pkgItems,
    documents: enrichedDocs,
    currentCycleDocuments: enrichedDocs.filter((d) => d.cycleRole === 'current_cycle'),
    upcomingRenewalDocuments: enrichedDocs.filter((d) => d.cycleRole === 'upcoming_renewal'),
  };
}

module.exports = { loadCancellationImpact, financeDisposition, DCC_BOOKING };

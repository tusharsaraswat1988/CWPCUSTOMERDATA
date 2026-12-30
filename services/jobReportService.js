'use strict';
const db = require('../db');
const jobs = require('../db/repositories/serviceJobsRepo');
const org = require('./orgScopeService');
const evidenceSecurityService = require('./evidenceSecurityService');
const EVIDENCE_STATUS_LABELS = {
  checks_passed: 'Evidence Checks Passed',
  pending_verification: 'Pending Verification',
  location_unverified: 'Location Unverified',
  suspicious_evidence: 'Suspicious Evidence',
  offline_evidence: 'Offline Evidence',
  admin_exception: 'Administrative Exception',
  legacy_evidence: 'Legacy Evidence',
  rejected_evidence: 'Rejected Evidence',
};
const same = (a,b) => a != null && b != null && String(a) === String(b);
function error(message,statusCode,code){return Object.assign(new Error(message),{statusCode,code});}
function summarizeLedger(events, accountId, completed){
  const relevant = events.filter(e=>same(e.entitlement_account_id,accountId));
  const net = relevant.reduce((n,e)=>n+(e.event_type==='consume'?Number(e.quantity):e.event_type==='reverse'?-Number(e.quantity):0),0);
  const consumes = relevant.filter(e=>e.event_type==='consume');
  const last = consumes[consumes.length-1];
  const ambiguous = last && relevant.some(e=>e.id!==last.id && e.event_type==='reverse' && new Date(e.created_at)>=new Date(last.created_at));
  return {netConsumed:net, afterCompletion:completed && net===1 && last && !ambiguous ? {available:last.balance_after,quantity:last.quantity,recordedAt:last.created_at} : null};
}
function reviewFlags(job){
  const flags=[];
  const complete=['completed','verified'].includes(job.status);
  const start=job.started_at ? Date.parse(job.started_at):NaN, end=job.completed_at?Date.parse(job.completed_at):NaN;
  const elapsed=Number.isFinite(start)&&Number.isFinite(end)&&end>=start ? Math.floor((end-start)/1000):null;
  if(complete && elapsed===null) flags.push('Actual duration unavailable or timestamps invalid');
  if(complete && elapsed!==null && elapsed<60) flags.push('Work duration below one minute; manual review required');
  if(complete && job.proof_requirements?.required){
    for(const [field,min,label] of [['before_photos','before_min','Before photos'],['after_photos','after_min','After photos']]){
      if((Array.isArray(job[field])?job[field].length:0)<Number(job.proof_requirements[min]||0)) flags.push(label+' below recorded requirement');
    }
  }
  if(complete && job.start_gps_verified!==true) flags.push('Start GPS not verified');
  if(complete && job.complete_gps_verified!==true) flags.push('Completion GPS not verified');
  return {elapsedSeconds:elapsed,flags};
}
function buildEntitlementBreakdown(accounts, events, completed, linkedAccountId) {
  const sameId = (a, b) => a != null && b != null && String(a) === String(b);
  return (accounts || []).map((a) => {
    const purchased = Number(a.purchased_qty || 0);
    const totalConsumed = Number(a.consumed_qty || 0);
    const reserved = Number(a.reserved_qty || 0);
    const remaining = Number(a.remaining_qty || 0);
    const jobEvents = (events || []).filter((e) => sameId(e.entitlement_account_id, a.id));
    const isLinked = sameId(a.id, linkedAccountId) || (a.entitlement_kind === 'addon_credit' && jobEvents.length > 0);
    const consumedByThisJob = isLinked && completed
      ? Math.max(0, jobEvents.reduce((n, e) => n + (e.event_type === 'consume' ? Number(e.quantity) : e.event_type === 'reverse' ? -Number(e.quantity) : 0), 0))
      : 0;
    const previouslyConsumed = Math.max(0, totalConsumed - consumedByThisJob);
    return {
      accountId: a.id,
      serviceId: a.service_id || null,
      addonId: a.addon_id || null,
      serviceName: a.service_name || a.entitlement_kind || 'Service',
      entitlementKind: a.entitlement_kind,
      isLinkedToThisJob: isLinked,
      totalPurchased: purchased,
      previouslyConsumed,
      consumedByThisJob,
      reserved,
      remaining,
      validFrom: a.valid_from || null,
      validTo: a.valid_to || null,
      status: a.status || 'active',
    };
  });
}

async function getJobReport(id,scope,{database=db,repository=jobs}={}){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw error('Invalid job ID',400,'INVALID_JOB_ID');
  org.assertPermission(scope,'ops.work.verify');
  return database.withTransaction(async client=>{
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const job=await repository.findById(id,client);
    if(!job || job.deleted_at) throw error('Job not found',404,'NOT_FOUND');
    const customer=(await client.query('SELECT c.business_unit_id,c.city_id,l.zone_id,l.id AS resolved_location_id FROM public.customers c LEFT JOIN public.service_locations l ON l.id=$2 AND l.customer_id=c.id WHERE c.id=$1',[job.customer_id,job.location_id])).rows[0];
    if(!customer) throw error('Job scope unavailable',403,'ORG_SCOPE_DENIED');
    const effBuId = customer.business_unit_id || null;
    const effCityId = customer.city_id || null;
    const effZoneId = customer.zone_id || null;
    if(!scope.isSuperadmin){
      org.assertBusinessUnitAccess(scope,effBuId);
      org.assertCityAccess(scope,effCityId,effBuId);
      const decision=org.assertPermission(scope,'ops.work.verify',{businessUnitId:effBuId,cityId:effCityId,zoneId:effZoneId});
      if(decision.boundary==='zone_team_route' && (!effZoneId || !scope.zoneIds.has(String(effZoneId)))) throw error('Job zone scope unavailable',403,'ORG_SCOPE_DENIED');
    }
    const canRead=org.evaluatePermission(scope,'crm.customers.read',{businessUnitId:effBuId,cityId:effCityId,zoneId:effZoneId}).allowed;
    const canReadFinance=org.evaluatePermission(scope,'finance.ar.view',{businessUnitId:effBuId,cityId:effCityId,zoneId:effZoneId}).allowed;
    const audit=(await client.query("SELECT id,action,changed_by,created_at,after_state->>'overrideReason' AS override_reason,after_state->>'reason' AS reason,after_state->>'customerConfirmed' AS customer_confirmed,after_state->>'notes' AS notes FROM public.audit_logs WHERE entity_type='service_job' AND entity_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100",[id])).rows;
    const review=reviewFlags(job);
    const addonRows=(await client.query(`SELECT id,addon_id,addon_name_snapshot,execution_mode,status,completed_at
      FROM public.service_job_addons WHERE job_id=$1 ORDER BY created_at,id LIMIT 101`,[id])).rows;
    const scheduledService = {
      bookingId: job.booking_id || null,
      scheduledDate: job.scheduled_date || null,
      scheduledTime: job.scheduled_time || null,
      plannedDurationMinutes: job.duration_minutes != null ? Number(job.duration_minutes) : null,
      assignedStaffId: job.assigned_staff_id || null,
      assignedStaffName: job.assigned_staff_name || null,
      assetType: job.asset_type || null,
      vehicleReg: job.registration_no || null,
      panelCount: job.panel_count != null ? Number(job.panel_count) : null,
      locationLabel: job.location_label || null,
      addressText: (job.address_snapshot && job.address_snapshot.addressText) || job.address_text || null,
    };
    const actualExecution = {
      serviceName: job.service_name_snapshot || job.service_name || job.service_category || null,
      status: job.status,
      startedAt: job.started_at || null,
      completedAt: job.completed_at || null,
      elapsedSeconds: review.elapsedSeconds,
      activeWorkingSeconds: review.elapsedSeconds,
      staffId: job.assigned_staff_id || null,
      staffName: job.assigned_staff_name || null,
      beforePhotos: Array.isArray(job.before_photos) ? job.before_photos : [],
      afterPhotos: Array.isArray(job.after_photos) ? job.after_photos : [],
      startGps: { lat: job.start_gps_lat ?? null, lng: job.start_gps_lng ?? null, verified: job.start_gps_verified ?? null, distanceMeters: job.start_gps_distance_meters ?? null },
      completeGps: { lat: job.complete_gps_lat ?? null, lng: job.complete_gps_lng ?? null, verified: job.complete_gps_verified ?? null, distanceMeters: job.complete_gps_distance_meters ?? null },
      notes: job.completion_notes || job.notes || null,
    };
    const evidenceRecords = await evidenceSecurityService.getEvidenceRecordsForTarget('service_job', id, client);
    const hasEvidenceRecords = evidenceRecords.length > 0;
    const latestStatus = hasEvidenceRecords
      ? (evidenceRecords.some((r) => r.verification_status === 'rejected_evidence')
          ? 'rejected_evidence'
          : evidenceRecords.some((r) => r.verification_status === 'suspicious_evidence')
          ? 'suspicious_evidence'
          : evidenceRecords.some((r) => r.verification_status === 'offline_evidence')
          ? 'offline_evidence'
          : evidenceRecords.some((r) => r.verification_status === 'location_unverified')
          ? 'location_unverified'
          : evidenceRecords.every((r) => r.verification_status === 'checks_passed')
          ? 'checks_passed'
          : 'pending_verification')
      : ((actualExecution.beforePhotos.length > 0 || actualExecution.afterPhotos.length > 0) ? 'legacy_evidence' : 'pending_verification');
    const evidenceSummary = {
      status: latestStatus,
      label: EVIDENCE_STATUS_LABELS[latestStatus] || 'Pending Verification',
      recordCount: evidenceRecords.length,
      duplicateCount: evidenceRecords.filter((r) => r.duplicate_of_evidence_id != null).length,
      fraudFlagCount: evidenceRecords.reduce((n, r) => n + (Array.isArray(r.fraud_flags) ? r.fraud_flags.length : 0), 0),
      source: hasEvidenceRecords ? evidenceRecords[0].evidence_source : (actualExecution.afterPhotos.length > 0 ? 'legacy_migrated' : null),
    };
    const response={job, audit, review, addons:addonRows.slice(0,100), addonsHasMore:addonRows.length>100,
      evidenceRecords, evidenceSummary,
      packageRestricted:!canRead, financialRestricted:!canReadFinance,
      purchasedService:null, scheduledService, actualExecution, entitlementSummary:[], financialPosition:null,
      booking:null, accounts:[], linkage:'unlinked', ledger:null};
    if(!canRead)return response;
    const booking=job.booking_id?(await client.query('SELECT b.id,b.contract_id,b.purchase_snapshot_id,b.total_count,b.remaining_count,b.total_amount,b.paid_amount,b.due_amount,b.payment_status,b.service_id,b.vehicle_id,b.solar_id,b.location_id,p.name AS package_name,s.name AS service_name FROM public.bookings b LEFT JOIN public.packages p ON p.id=b.package_id LEFT JOIN public.services s ON s.id=b.service_id WHERE b.id=$1 AND b.customer_id=$2',[job.booking_id,job.customer_id])).rows[0]:null;
    response.booking=booking||null;
    if (canReadFinance && booking) {
      let invRows = [];
      const bdReady = (await client.query("SELECT to_regclass('public.billing_documents') IS NOT NULL AS ready")).rows[0]?.ready;
      if (bdReady) {
        invRows = (await client.query(
          `SELECT id, document_number, doc_type, document_status, total_amount, allocated_amount, credited_amount, written_off_amount, outstanding_balance, settlement_status, issue_date
           FROM public.billing_documents
           WHERE customer_id = $1
             AND document_status = 'issued'
             AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply', 'debit_note')
             AND (booking_id = $2 OR ($3::uuid IS NOT NULL AND contract_id = $3::uuid))
           ORDER BY created_at DESC, id DESC`,
          [job.customer_id, booking.id, booking.contract_id || null]
        )).rows;
      }
      if (invRows.length > 0) {
        const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
        const amountBilled = round2(invRows.reduce((s, r) => s + Number(r.total_amount || 0), 0));
        const outstandingBalance = round2(invRows.reduce((s, r) => s + Number(r.outstanding_balance || 0), 0));
        const amountPaid = round2(invRows.reduce((s, r) => s + Number(r.allocated_amount || 0), 0));
        response.financialPosition = {
          source: 'billing_documents',
          invoiceNumbers: invRows.map((r) => r.document_number).filter(Boolean),
          documents: invRows,
          amountBilled,
          amountPaid,
          outstandingBalance,
          settlementStatus: outstandingBalance <= 0.001 ? 'paid' : (amountPaid > 0 ? 'partially_paid' : 'unpaid'),
        };
      } else {
        const totalAmt = Number(booking.total_amount || 0);
        const paidAmt = Number(booking.paid_amount || 0);
        const dueAmt = Math.max(0, Number(booking.due_amount != null ? booking.due_amount : (totalAmt - paidAmt)));
        response.financialPosition = {
          source: 'booking_balance',
          invoiceNumbers: [],
          documents: [],
          amountBilled: totalAmt,
          amountPaid: paidAmt,
          outstandingBalance: dueAmt,
          settlementStatus: booking.payment_status || (dueAmt <= 0 ? 'paid' : (paidAmt > 0 ? 'partial' : 'unpaid')),
        };
      }
    }
    const events=(await client.query("SELECT e.id,e.entitlement_account_id,e.event_type,e.quantity,e.balance_after,e.created_at,a.entitlement_kind FROM public.entitlement_ledger e JOIN public.entitlement_accounts a ON a.id=e.entitlement_account_id WHERE a.customer_id=$2 AND (e.work_occurrence_id=$1::uuid OR (e.reference_type='service_job' AND e.reference_id=$1::text)) ORDER BY e.created_at,e.id",[id,job.customer_id])).rows;
    const serviceEvents=events.filter(e=>e.entitlement_kind!=='addon_credit');
    const eventIds=[...new Set(serviceEvents.map(e=>e.entitlement_account_id))];
    const explicit=job.entitlement_account_id;
    const candidate=explicit || (eventIds.length===1?eventIds[0]:null);
    if(eventIds.length>1 || (explicit && eventIds.some(x=>!same(x,explicit)))){response.linkage='conflicting';return response;}
    let account=null;
    if(candidate) account=(await client.query('SELECT * FROM public.entitlement_accounts WHERE id=$1 AND customer_id=$2',[candidate,job.customer_id])).rows[0];
    if(candidate && (!account || (job.service_id && !same(account.service_id,job.service_id)) || (job.vehicle_id && !same(account.vehicle_id||account.asset_id,job.vehicle_id)) || (job.solar_id && !same(account.asset_id,job.solar_id)) || (job.purchase_snapshot_id && !same(account.purchase_snapshot_id,job.purchase_snapshot_id)))){response.linkage='conflicting';return response;}
    let snapshot=account?.purchase_snapshot_id||job.purchase_snapshot_id||booking?.purchase_snapshot_id;
    if(!snapshot && booking) snapshot=(await client.query('SELECT id FROM public.purchase_snapshots WHERE sale_reference=$1 AND customer_id=$2',['BOOKING:'+booking.id,job.customer_id])).rows[0]?.id;
    if(!snapshot){response.linkage=job.booking_id?'legacy_unresolved':'unlinked';return response;}
    if(booking?.purchase_snapshot_id && !same(booking.purchase_snapshot_id,snapshot)){response.linkage='conflicting';return response;}
    const accounts=(await client.query('SELECT a.*,p.package_name AS snapshot_package_name,p.sale_reference,COALESCE(s.name,ad.name) AS service_name FROM public.entitlement_accounts a JOIN public.purchase_snapshots p ON p.id=a.purchase_snapshot_id AND p.customer_id=a.customer_id LEFT JOIN public.services s ON s.id=a.service_id LEFT JOIN public.addons ad ON ad.id=a.addon_id WHERE a.purchase_snapshot_id=$1 AND a.customer_id=$2 ORDER BY a.created_at,a.id',[snapshot,job.customer_id])).rows;
    if(!accounts.length){response.linkage='legacy_unresolved';return response;}
    response.accounts=accounts;
    response.linkage=explicit?'explicit':account?'ledger_resolved':'snapshot_only';
    response.accountId=account?.id||null;
    const isCompleted = ['completed', 'verified'].includes(job.status);
    response.entitlementSummary = buildEntitlementBreakdown(accounts, events, isCompleted, account?.id || null);
    response.purchasedService = {
      packageName: accounts[0].snapshot_package_name || booking?.package_name || booking?.service_name || actualExecution.serviceName,
      saleReference: accounts[0].sale_reference || null,
      includedServices: response.entitlementSummary.map((es) => ({
        serviceName: es.serviceName,
        entitlementKind: es.entitlementKind,
        totalPurchased: es.totalPurchased,
        validFrom: es.validFrom,
        validTo: es.validTo,
      })),
    };
    if(account) response.ledger=summarizeLedger(serviceEvents,account.id,isCompleted);
    if(isCompleted && (!response.ledger||response.ledger.netConsumed!==1)) review.flags.push('Job consumption requires ledger reconciliation');
    return response;
  });
}
module.exports={getJobReport,summarizeLedger,reviewFlags};

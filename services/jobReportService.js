'use strict';
const db = require('../db');
const jobs = require('../db/repositories/serviceJobsRepo');
const org = require('./orgScopeService');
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
    const audit=(await client.query("SELECT id,action,changed_by,created_at,after_state->>'overrideReason' AS override_reason,after_state->>'reason' AS reason,after_state->>'customerConfirmed' AS customer_confirmed,after_state->>'notes' AS notes FROM public.audit_logs WHERE entity_type='service_job' AND entity_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100",[id])).rows;
    const review=reviewFlags(job);
    const addonRows=(await client.query(`SELECT id,addon_id,addon_name_snapshot,execution_mode,status,completed_at
      FROM public.service_job_addons WHERE job_id=$1 ORDER BY created_at,id LIMIT 101`,[id])).rows;
    const response={job, audit, review, addons:addonRows.slice(0,100), addonsHasMore:addonRows.length>100,
      packageRestricted:!canRead, booking:null, accounts:[], linkage:'unlinked', ledger:null};
    if(!canRead)return response;
    const booking=job.booking_id?(await client.query('SELECT b.id,b.purchase_snapshot_id,b.total_count,b.remaining_count,b.service_id,b.vehicle_id,b.solar_id,b.location_id,p.name AS package_name,s.name AS service_name FROM public.bookings b LEFT JOIN public.packages p ON p.id=b.package_id LEFT JOIN public.services s ON s.id=b.service_id WHERE b.id=$1 AND b.customer_id=$2',[job.booking_id,job.customer_id])).rows[0]:null;
    response.booking=booking||null;
    const events=(await client.query("SELECT e.id,e.entitlement_account_id,e.event_type,e.quantity,e.balance_after,e.created_at FROM public.entitlement_ledger e JOIN public.entitlement_accounts a ON a.id=e.entitlement_account_id WHERE a.customer_id=$2 AND (e.work_occurrence_id=$1::uuid OR (e.reference_type='service_job' AND e.reference_id=$1::text)) ORDER BY e.created_at,e.id",[id,job.customer_id])).rows;
    const eventIds=[...new Set(events.map(e=>e.entitlement_account_id))];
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
    const accounts=(await client.query('SELECT a.*,p.package_name AS snapshot_package_name,p.sale_reference,s.name AS service_name FROM public.entitlement_accounts a JOIN public.purchase_snapshots p ON p.id=a.purchase_snapshot_id AND p.customer_id=a.customer_id LEFT JOIN public.services s ON s.id=a.service_id WHERE a.purchase_snapshot_id=$1 AND a.customer_id=$2 ORDER BY a.created_at,a.id',[snapshot,job.customer_id])).rows;
    if(!accounts.length){response.linkage='legacy_unresolved';return response;}
    response.accounts=accounts;
    response.linkage=explicit?'explicit':account?'ledger_resolved':'snapshot_only';
    response.accountId=account?.id||null;
    if(account) response.ledger=summarizeLedger(events,account.id,['completed','verified'].includes(job.status));
    if(['completed','verified'].includes(job.status) && (!response.ledger||response.ledger.netConsumed!==1)) review.flags.push('Job consumption requires ledger reconciliation');
    return response;
  });
}
module.exports={getJobReport,summarizeLedger,reviewFlags};

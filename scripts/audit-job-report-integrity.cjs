'use strict';
const {readFileSync}=require('node:fs');
const {parseEnv}=require('node:util');
const {Pool}=require('pg');
const {resolveVerifiedMigrationDatabaseUrl}=require('../lib/testDbGuard');
function createAuditPool(){
 const env={...parseEnv(readFileSync('.env','utf8')),...process.env};
 const {url}=resolveVerifiedMigrationDatabaseUrl(env);
 const target=new URL(url);target.searchParams.set('sslmode','verify-full');
 return new Pool({connectionString:target.toString(),ssl:{rejectUnauthorized:true},max:1,connectionTimeoutMillis:15000});
}
(async()=>{
 const pool=createAuditPool();let client;
 try{
  client=await pool.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const sql=`WITH job_events AS (
 SELECT j.id, j.status, j.booking_id, j.entitlement_account_id,
 count(DISTINCT e.entitlement_account_id) AS account_count,
 COALESCE(sum(CASE WHEN e.event_type='consume' THEN e.quantity WHEN e.event_type='reverse' THEN -e.quantity ELSE 0 END),0) AS net,
 bool_or(e.entitlement_account_id<>j.entitlement_account_id) AS conflicting
 FROM public.service_jobs j LEFT JOIN public.entitlement_ledger e ON e.work_occurrence_id=j.id
 WHERE j.deleted_at IS NULL GROUP BY j.id
 ), legacy AS (
 SELECT b.id,b.total_count,b.remaining_count,sum(a.purchased_qty) AS purchased,sum(a.remaining_qty) AS available,sum(a.reserved_qty) AS reserved
 FROM public.bookings b JOIN public.purchase_snapshots p ON p.customer_id=b.customer_id AND (p.id=b.purchase_snapshot_id OR p.sale_reference='BOOKING:'||b.id::text)
 JOIN public.entitlement_accounts a ON a.purchase_snapshot_id=p.id AND a.customer_id=b.customer_id
 GROUP BY b.id
 )
 SELECT (SELECT count(*) FROM job_events) AS jobs,
 (SELECT count(*) FROM job_events WHERE entitlement_account_id IS NULL AND booking_id IS NOT NULL) AS missing_direct_link,
 (SELECT count(*) FROM job_events WHERE entitlement_account_id IS NULL AND account_count=1) AS ledger_resolvable,
 (SELECT count(*) FROM job_events WHERE account_count>1 OR conflicting) AS conflicting_link,
 (SELECT count(*) FROM job_events WHERE status IN ('completed','verified') AND (entitlement_account_id IS NOT NULL OR account_count>0) AND net<>1) AS completed_net_mismatch,
 (SELECT count(*) FROM legacy WHERE total_count=purchased AND remaining_count<>available+reserved) AS comparable_legacy_counter_mismatch,
 (SELECT count(*) FROM legacy WHERE total_count<>purchased) AS noncomparable_legacy_counter,
 (SELECT count(*) FROM public.entitlement_accounts WHERE remaining_qty<>purchased_qty+adjusted_qty-reserved_qty-consumed_qty-expired_qty-refunded_qty) AS canonical_balance_mismatch`;
  const counts=(await client.query(sql)).rows[0];console.log(JSON.stringify(counts,null,2));
  await client.query('ROLLBACK');
 }finally{client?.release();await pool.end();}
})().catch(e=>{console.error(e.message);process.exitCode=1});

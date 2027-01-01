'use strict';
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');const path=require('node:path');
const pglitePath=process.env.DCC_PGLITE_MODULE;
const schema=`
CREATE TABLE contracts(id uuid primary key default gen_random_uuid(), customer_id uuid,asset_id uuid,business_unit_id uuid,contract_type text,status text,contract_number text,start_date date,end_date date,auto_renew boolean,parent_contract_id uuid,purchase_snapshot_id uuid,updated_by text,updated_at timestamptz default now());
CREATE TABLE bookings(id uuid primary key default gen_random_uuid(),customer_id uuid,vehicle_id uuid,contract_id uuid,frequency text,service_id uuid,package_id uuid,status text,start_date date,end_date date,paid_amount numeric default 0,assigned_dcc_staff_id uuid,updated_at timestamptz default now());
CREATE TABLE services(id uuid primary key,category text,name text); CREATE TABLE packages(id uuid primary key,name text);CREATE TABLE package_items(id uuid primary key,package_id uuid,service_id uuid);
CREATE TABLE dcc_daily_jobs(id uuid primary key default gen_random_uuid(),customer_id uuid,vehicle_id uuid,contract_id uuid,entitlement_account_id uuid,booking_id uuid,job_date date,status text,actual_staff_id uuid,photo_url text,cancelled_at timestamptz,cancelled_by text,cancellation_reason text,updated_at timestamptz default now());
CREATE TABLE service_jobs(id uuid primary key default gen_random_uuid(),booking_id uuid,slot_reservation_id uuid,scheduled_date date,deleted_at timestamptz,status text,assigned_staff_id uuid,notes text,updated_at timestamptz default now());
CREATE TABLE slot_reservations(id uuid PRIMARY KEY,status text);CREATE TABLE staff_time_reservations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_type text,source_id uuid,status text,updated_at timestamptz default now());
CREATE TABLE route_stops(id uuid primary key default gen_random_uuid(),vehicle_id uuid,booking_id uuid,route_id uuid,sequence_order int,is_active boolean,updated_at timestamptz default now());
CREATE TABLE customers(id uuid PRIMARY KEY,business_unit_id uuid,city_id uuid,zone_id uuid,deleted_at timestamptz,name text,name_hi text,phone text,customer_code text);
CREATE TABLE vehicles(id uuid PRIMARY KEY,customer_id uuid,location_id uuid,is_active boolean,deleted_at timestamptz,registration_no text,seater_type text,car_model text,car_color text,photo_url text);
CREATE TABLE routes(id uuid PRIMARY KEY,name text,staff_id uuid,assigned_staff_id uuid,business_unit_id uuid,city_id uuid);
CREATE TABLE staff(id uuid PRIMARY KEY,name text);
CREATE TABLE route_temp_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),route_id uuid,cover_staff_id uuid,start_date date,end_date date,is_active boolean);
CREATE TABLE staff_weekly_off_schedules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),staff_id uuid,weekly_off_days int[],effective_from date,effective_to date,reason text,created_by text,created_at timestamptz DEFAULT now());
CREATE TABLE staff_weekly_off_substitutions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),staff_id uuid,original_off_date date,substitute_off_date date,reason text,authorized_by text,created_at timestamptz DEFAULT now());
CREATE TABLE leave_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),staff_id uuid,start_date date,end_date date,status text);
CREATE TABLE service_versions(id uuid);CREATE TABLE package_versions(id uuid);CREATE TABLE addon_versions(id uuid);CREATE TABLE purchase_snapshots(id uuid primary key);
CREATE TABLE entitlement_accounts(id uuid primary key default gen_random_uuid(),contract_id uuid,purchase_snapshot_id uuid,entitlement_kind text,valid_from timestamptz,valid_to timestamptz,status text,purchased_qty int,remaining_qty int,reserved_qty int default 0,consumed_qty int default 0,adjusted_qty int default 0,expired_qty int default 0,refunded_qty int default 0,updated_at timestamptz default now());
CREATE TABLE entitlement_ledger(id uuid primary key default gen_random_uuid(),entitlement_account_id uuid,entry_type text,event_type text,quantity int,balance_after int,reference_type text,reference_id text,sale_reference text,execution_reference text,work_occurrence_id uuid,idempotency_key text unique,actor text,reason text);
CREATE TABLE billing_documents(id uuid primary key default gen_random_uuid(),contract_id uuid,customer_id uuid,business_unit_id uuid,city_id uuid,document_number text,doc_type text,document_status text,settlement_status text,total_amount numeric,allocated_amount numeric default 0,credited_amount numeric default 0,total_credited_issued numeric default 0,external_credit_applied_amount numeric default 0,written_off_amount numeric default 0,outstanding_balance numeric,cancelled_amount numeric,cancelled_by text,cancelled_at timestamptz,cancellation_reason text,parent_document_id uuid,cgst_amount numeric default 0,sgst_amount numeric default 0,igst_amount numeric default 0);
CREATE TABLE financial_ledger_entries(id uuid primary key default gen_random_uuid(),transaction_ref text,business_unit_id uuid,city_id uuid,customer_id uuid,source_document_type varchar(40) CHECK(source_document_type IN ('booking','contract','invoice','payment','refund','credit_note','debit_note','write_off','adjustment','standard_service_bill','commercial_adjustment_note','bill_of_supply','gst_receipt_voucher','gst_refund_voucher','customer_credit')),source_document_id uuid,entry_type text,direction text,amount numeric,effective_date date,actor text,audit_ref varchar(120),idempotency_key text UNIQUE,metadata jsonb);
CREATE TABLE audit_logs(id uuid primary key default gen_random_uuid(),entity_type text,entity_id text,action text,changed_by text,before_state jsonb,after_state jsonb,ip_address text);
CREATE TABLE contract_events(id uuid primary key default gen_random_uuid(),contract_id uuid,event_type text,from_status text,to_status text,actor text,reason text,metadata jsonb);
CREATE TABLE contract_renewal_runs(id uuid primary key default gen_random_uuid(),child_contract_id uuid,status text,updated_at timestamptz default now());
`;
async function setup({used=0,paid=0,alreadyCancelled=false}={}) {
 const {PGlite}=require(pglitePath);const pg=new PGlite();await pg.exec(schema);await pg.exec(fs.readFileSync(path.join(__dirname,"../migrations/120_dcc_stop_notices.sql"),"utf8"));
 const q=async(sql,args=[])=>{const r=await pg.query(sql,args);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length}};
 const db={query:q,withTransaction:async fn=>{await pg.exec('BEGIN');try {const r=await fn({query:q});await pg.exec('COMMIT');return r}catch(e){await pg.exec('ROLLBACK');throw e;}}};
 const [customer,bu,v1,v2,old,c,currentBooking,otherBooking,job1,job2,oldJob,stop1,stop2,acc,janBill,decBill,child,childBill,pkg]=Array.from({length:19},randomUUID);
 await q(`INSERT INTO contracts(id,customer_id,asset_id,business_unit_id,contract_type,status,contract_number,start_date,end_date,auto_renew,parent_contract_id) VALUES ($1,$2,$3,$4,'dcc','renewed','DEC','2026-12-01','2026-12-31',true,NULL),($5,$2,$3,$4,'dcc',$6,'JAN','2027-01-01','2027-01-31',true,$1),($7,$2,$3,$4,'dcc','renewal_pending','FEB','2027-02-01','2027-02-28',true,$5)`,[old,customer,v1,bu,c,alreadyCancelled?'cancelled':'active',child]);
 await q(`INSERT INTO packages VALUES ($1,'DCC Gold')`,[pkg]);
 await q(`INSERT INTO bookings(id,customer_id,vehicle_id,contract_id,frequency,package_id,status,start_date,end_date) VALUES ($1,$2,$3,$4,'daily',$5,'active','2027-01-01','2027-01-31'),($6,$2,$7,NULL,'one_time',$5,'active','2026-12-29','2027-01-28')`,[currentBooking,customer,v1,c,pkg,otherBooking,v2]);
 await q(`INSERT INTO dcc_daily_jobs(id,customer_id,vehicle_id,contract_id,booking_id,job_date,status,photo_url) VALUES ($1,$2,$3,$4,$5,'2027-01-01','auto_generated',NULL),($6,$2,$7,NULL,$8,'2027-01-01','auto_generated',NULL),($9,$2,$3,$10,NULL,'2026-12-31','completed','proof')`,[job1,customer,v1,c,currentBooking,job2,v2,otherBooking,oldJob,old]);
 await q(`INSERT INTO route_stops(id,vehicle_id,booking_id,is_active) VALUES($1,$2,$3,true),($4,$5,$6,true)`,[stop1,v1,currentBooking,stop2,v2,otherBooking]);
 await q(`INSERT INTO entitlement_accounts(id,contract_id,status,purchased_qty,remaining_qty,consumed_qty) VALUES($1,$2,'active',26,$3,$4)`,[acc,c,26-used,used]);
 await q(`INSERT INTO billing_documents(id,contract_id,customer_id,business_unit_id,document_number,doc_type,document_status,total_amount,allocated_amount,outstanding_balance) VALUES($1,$2,$3,$4,'ADV-JAN','advance_receipt','issued',1900,$5::numeric,1900-$5::numeric),($6,$7,$3,$4,'DEC','standard_service_bill','issued',1900,0,1900),($8,$9,$3,$4,'ADV-FEB','advance_receipt','issued',1900,0,1900)`,[janBill,c,customer,bu,paid,decBill,old,childBill,child]);
 await q('INSERT INTO contract_renewal_runs(child_contract_id,status) VALUES($1,\'invoice_generated\')',[child]);
 return {pg,db,q,ids:{customer,bu,v1,v2,old,c,currentBooking,otherBooking,job1,job2,oldJob,stop1,stop2,acc,janBill,decBill,child,childBill}};
}

module.exports={setup};

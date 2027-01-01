'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {setup}=require('./dcc-cancellation-fixture.cjs');
const {createDccEntitlementService}=require('../services/dccEntitlementService');
const {createDccRenewalService}=require('../services/dccRenewalService');
const {listStaffStopNotices,acknowledgeStopNotice,historyForSource,workingDayNumber}=require('../services/dccStopNoticeService');
const skip=!process.env.DCC_PGLITE_MODULE;
async function seed(f){
 const {q,ids:i}=f;const worker=randomUUID(),other=randomUUID(),route=randomUUID();
 await q("INSERT INTO customers(id,name,business_unit_id) VALUES($1,'DEV Customer',$2)",[i.customer,i.bu]);
 await q("INSERT INTO vehicles(id,customer_id,registration_no) VALUES($1,$2,'QA-STOP'),($3,$2,'QA-KEEP')",[i.v1,i.customer,i.v2]);
 await q("INSERT INTO staff(id,name) VALUES($1,'DEV Cleaner'),($2,'DEV Other')",[worker,other]);
 await q("INSERT INTO routes(id,name,staff_id,business_unit_id) VALUES($1,'Test Route',$2,$3)",[route,worker,i.bu]);
 await q("UPDATE route_stops SET route_id=$1,sequence_order=CASE WHEN id=$2 THEN 5 ELSE 6 END",[route,i.stop1]);
 await q("INSERT INTO staff_weekly_off_schedules(staff_id,weekly_off_days,effective_from) VALUES($1,ARRAY[6],'2026-12-01')",[worker]);
 await q("INSERT INTO leave_requests(staff_id,start_date,end_date,status) VALUES($1,'2027-01-04','2027-01-04','approved')",[worker]);
 return {worker,other};
}
test('calendar counter skips weekly off, substitutes and approved leave; expires after third working date',()=>{const sched=[{weeklyOffDays:[6],effectiveFrom:'2026-12-01'}],sub=[{originalOffDate:'2027-01-02',substituteOffDate:'2027-01-03'}],leave=[{start_date:'2027-01-04',end_date:'2027-01-04'}];assert.equal(workingDayNumber('2027-01-01','2027-01-01',sched,sub,leave),1);assert.equal(workingDayNumber('2027-01-01','2027-01-02',sched,sub,leave),2);assert.equal(workingDayNumber('2027-01-01','2027-01-03',sched,sub,leave),0);assert.equal(workingDayNumber('2027-01-01','2027-01-05',sched,sub,leave),3);assert.equal(workingDayNumber('2027-01-01','2027-01-06',sched,sub,leave),4);});
test('real cancellation creates original-position notice; three independent daily acknowledgments, no weekly off/leave days, unauthorized denied, retry idempotent',{skip},async()=>{const f=await setup();try{
 const {db,q,ids:i}=f;const {worker,other}=await seed(f);const service=createDccEntitlementService({db});
 await service.cancelDccContractAndEntitlements({contractId:i.c,actor:'qa',reason:'synthetic cancellation',todayIst:'2027-01-01'});
 assert.equal((await q('SELECT is_active FROM route_stops WHERE id=$1',[i.stop1])).rows[0].is_active,false);
 let notices=await listStaffStopNotices(db,worker,'2027-01-01');assert.equal(notices.length,1);assert.equal(notices[0].sequenceOrder,5);assert.equal(notices[0].vehicle,'QA-STOP');
 const id=notices[0].id;
 assert.deepEqual(await listStaffStopNotices(db,other,'2027-01-01'),[]);
 await assert.rejects(acknowledgeStopNotice(db,{staffId:other,noticeId:id,expectedDate:'2027-01-01',today:'2027-01-01'}),{code:'STOP_NOTICE_NOT_AVAILABLE'});
 await assert.rejects(acknowledgeStopNotice(db,{staffId:worker,noticeId:id,expectedDate:'2026-12-31',today:'2027-01-01'}),{code:'STOP_NOTICE_DATE_CHANGED'});
 for(const [date,day] of [['2027-01-01',1],['2027-01-03',2],['2027-01-05',3]]){
  const [row]=await listStaffStopNotices(db,worker,date);assert.equal(row.dayNumber,day);assert.equal(row.acknowledged,false);
  await acknowledgeStopNotice(db,{staffId:worker,noticeId:id,expectedDate:date,today:date});
  await acknowledgeStopNotice(db,{staffId:worker,noticeId:id,expectedDate:date,today:date});
  const [stillVisible]=await listStaffStopNotices(db,worker,date);assert.equal(stillVisible.acknowledged,true);
 }
 assert.deepEqual(await listStaffStopNotices(db,worker,'2027-01-02'),[]);assert.deepEqual(await listStaffStopNotices(db,worker,'2027-01-04'),[]);assert.deepEqual(await listStaffStopNotices(db,worker,'2027-01-06'),[]);
 const history=await historyForSource(db,'contract',i.c);assert.equal(history[0].acknowledgements.length,3);
 await service.cancelDccContractAndEntitlements({contractId:i.c,actor:'qa',reason:'repeat',todayIst:'2027-01-01'});
 assert.equal((await q('SELECT count(*)::int n FROM dcc_stop_notices')).rows[0].n,1);
 assert.equal((await q('SELECT status FROM dcc_daily_jobs WHERE id=$1',[i.job2])).rows[0].status,'auto_generated');
 }finally{await f.pg.close()}});
test('no warning while auto-renew stopped mid-cycle; actual expiry creates notice, and no acknowledgement still expires after 3 working dates',{skip},async()=>{const f=await setup();try{
 const {db,q,pg,ids:i}=f;const {worker}=await seed(f);
 await pg.exec("ALTER TABLE contracts ADD COLUMN IF NOT EXISTS renewal_stopped_at timestamptz,ADD COLUMN IF NOT EXISTS renewal_stopped_by text,ADD COLUMN IF NOT EXISTS renewal_stop_reason text,ADD COLUMN IF NOT EXISTS renewal_stop_source text,ADD COLUMN IF NOT EXISTS effective_stop_date date,ADD COLUMN IF NOT EXISTS renewed_to_contract_id uuid,ADD COLUMN IF NOT EXISTS cycle_number int DEFAULT 1; ALTER TABLE billing_documents ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now()");
 const service=createDccRenewalService({db});
 await service.stopAutoRenewal({contractId:i.c,actor:'qa',reason:'stop renewal',stopSource:'admin'});
 assert.equal((await q('SELECT count(*)::int n FROM dcc_stop_notices')).rows[0].n,0);
 const r=await service.expireStoppedContracts({asOfIst:'2027-02-01',actor:'qa'});assert.equal(r.expiredContracts.length,1);
 const [row]=await listStaffStopNotices(db,worker,'2027-02-01');assert.equal(row.reasonType,'expired');assert.equal(row.dayNumber,1);
 const [third]=await listStaffStopNotices(db,worker,'2027-02-03');assert.equal(third.dayNumber,3);assert.equal(third.acknowledged,false);
 assert.deepEqual(await listStaffStopNotices(db,worker,'2027-02-04'),[]);
 }finally{await f.pg.close()}});

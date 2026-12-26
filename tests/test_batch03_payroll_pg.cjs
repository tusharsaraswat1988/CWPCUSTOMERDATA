'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {createBatch03Pool, configureBatch03Environment} = require('./helpers/batch03Db.cjs');
configureBatch03Environment();
const {createWorkforcePayrollPgRepo} = require('../db/repositories/workforcePayrollPgRepo');
async function main() {
  const pool = createBatch03Pool(), c = await pool.connect();
  let seq = 0;
  const db = {query: (...args) => c.query(...args), withTransaction: async fn => {
    const sp = 'payroll_test_' + (++seq);
    await c.query('SAVEPOINT ' + sp);
    try {const r = await fn(c); await c.query('RELEASE SAVEPOINT ' + sp); return r;}
    catch(e) {await c.query('ROLLBACK TO SAVEPOINT ' + sp); await c.query('RELEASE SAVEPOINT ' + sp); throw e;}
  }};
  try {
    await c.query('BEGIN');
    const code = randomUUID().slice(0,8);
    const bu = (await c.query("INSERT INTO public.business_units(code,name,legal_entity_name,city,state_name,state_code) VALUES($1,'Batch 03','Batch 03','Test','Test','TS') RETURNING id",['B03'+code])).rows[0].id;
    const staff = (await c.query("INSERT INTO public.staff(staff_code,name,phone,business_unit_id,shift_start_time,shift_end_time,is_active) VALUES($1,'Batch 03 fixture',$2,$3,'09:00','17:00',TRUE) RETURNING id",['B03-'+code,'9'+String(parseInt(code,16)).padStart(9,'0').slice(-9),bu])).rows[0].id;
    async function shift(name,start,end,overnight) {
      return (await c.query("INSERT INTO public.shift_definitions(business_unit_id,code,name,start_time,end_time,is_overnight) VALUES($1,$2,$2,$3,$4,$5) RETURNING id",[bu,name,start,end,overnight])).rows[0].id;
    }
    const day = await shift('DAY','09:00','17:00',false), night = await shift('NIGHT','22:00','06:00',true);
    const assignment = (await c.query("INSERT INTO public.staff_shift_assignments(staff_id,shift_id,effective_from,created_by) VALUES($1,$2,'2026-12-02','batch03') RETURNING id",[staff,day])).rows[0].id;
    await c.query("INSERT INTO public.staff_shift_assignments(staff_id,shift_id,assignment_type,effective_from,effective_to,created_by) VALUES($1,$2,'temporary','2026-12-04','2026-12-04','batch03')",[staff,night]);
    async function punch(date,ins,outs,verification) {
      await c.query("INSERT INTO public.staff_attendance_logs(staff_id,attendance_date,checkin_at,checkout_at,status,verification_status) VALUES($1,$2,$3,$4,'present',$5)",[staff,date,ins,outs,verification]);
    }
    await punch('2026-12-02','2026-12-02T09:00:00+05:30','2026-12-02T17:00:00+05:30','pending');
    await punch('2026-12-03','2026-12-03T09:00:00+05:30','2026-12-03T17:00:00+05:30','verified');
    await punch('2026-12-04','2026-12-04T22:00:00+05:30','2026-12-05T06:00:00+05:30','verified');
    await c.query("INSERT INTO public.staff_weekly_off_schedules(staff_id,weekly_off_days,effective_from,created_by) VALUES($1,ARRAY[0],'2026-12-01','batch03')",[staff]);
    await c.query("INSERT INTO public.operational_closures(business_unit_id,start_date,end_date,closure_name,status,created_by) VALUES($1,'2026-12-07','2026-12-07','Batch 03 holiday','active','batch03')",[bu]);
    const leaveCode = 'B03-' + code;
    await c.query("INSERT INTO public.leave_types(code,name,is_paid) VALUES($1,'Batch 03 paid leave',TRUE)",[leaveCode]);
    await c.query("INSERT INTO public.leave_requests(staff_id,business_unit_id,leave_type_code,start_date,end_date,days_count,reason,status) VALUES($1,$2,$3,'2026-12-08','2026-12-08',1,'Batch 03 fixture','approved')",[staff,bu,leaveCode]);
    const unpaidCode = 'U03-' + code;
    await c.query("INSERT INTO public.leave_types(code,name,is_paid) VALUES($1,'Batch 03 unpaid leave',FALSE)",[unpaidCode]);
    await c.query("INSERT INTO public.leave_requests(staff_id,business_unit_id,leave_type_code,start_date,end_date,days_count,reason,status) VALUES($1,$2,$3,'2026-12-09','2026-12-09',1,'Batch 03 fixture','approved')",[staff,bu,unpaidCode]);
    const repo = createWorkforcePayrollPgRepo({db});
    await repo.createCompensationConfig({businessUnitId:bu,designationCode:'cleaner',ruleName:'Batch 03',modelType:'fixed_monthly',baseAmount:15000,effectiveFrom:'2026-12-01',actor:'batch03'});
    const run = await repo.createPayrollRun({businessUnitId:bu,periodCode:'2026-12',periodType:'monthly',startDate:'2026-12-01',endDate:'2026-12-09',actor:'batch03'});
    const calc = () => repo.calculatePayrollRunPg({payrollRunId:run.id,actor:'batch03'});
    const transition = action => repo.transitionPayrollRunStatusPg({payrollRunId:run.id,action,actor:'batch03'});
    const deduction = async () => Number((await c.query("SELECT COALESCE(sum(amount),0) AS amount FROM public.payroll_items WHERE payroll_run_id=$1 AND staff_id=$2 AND status='active' AND is_deduction",[run.id,staff])).rows[0].amount);
    await calc();
    assert.equal(await deduction(),1000,'only genuine absence and approved unpaid leave should deduct');
    let summary = await repo.getPayrollRunSummaryPg(run.id);
    assert.deepEqual(summary.configurationExceptions.filter(x=>x.resolutionStatus==='unresolved').map(x=>x.code).sort(),['ATTENDANCE_UNVERIFIED','SHIFT_NOT_CONFIGURED']);
    await transition('submit');
    await assert.rejects(transition('approve'),{code:'SHIFT_NOT_CONFIGURED_EXCEPTION'});
    console.log('PASS pending, missing shift, overnight, weekly off, holiday, paid/unpaid leave and genuine absence');
    await c.query("UPDATE public.staff_shift_assignments SET effective_from='2026-12-01' WHERE id=$1",[assignment]);
    await c.query("UPDATE public.staff_attendance_logs SET verification_status='verified' WHERE staff_id=$1 AND attendance_date='2026-12-02'",[staff]);
    await punch('2026-12-01','2026-12-01T09:00:00+05:30','2026-12-01T17:00:00+05:30','verified');
    summary = await repo.getPayrollRunSummaryPg(run.id);
    assert.equal(summary.isStale,true);
    await assert.rejects(transition('approve'),{code:'STALE_PAYROLL_CALCULATION'});
    await calc();
    assert.equal(await deduction(),1000);
    await transition('submit'); await transition('approve');
    await c.query("UPDATE public.staff_attendance_logs SET verification_status='pending' WHERE staff_id=$1 AND attendance_date='2026-12-02'",[staff]);
    await assert.rejects(transition('finalize'),{code:'SHIFT_NOT_CONFIGURED_EXCEPTION'});
    await c.query("UPDATE public.staff_attendance_logs SET verification_status='verified' WHERE staff_id=$1 AND attendance_date='2026-12-02'",[staff]);
    const finalized = await transition('finalize');
    assert.equal(finalized.status,'finalized');
    await assert.rejects(calc,{code:'PAYROLL_IMMUTABLE'});
    console.log('PASS fingerprint change, recalculation, approval and finalized immutability');
  } finally {
    try {await c.query('ROLLBACK');} finally {c.release(); await pool.end();}
  }
}
main().catch(e=>{console.error('Payroll integration failed',e.code || e.name,e.message);process.exitCode=1;});

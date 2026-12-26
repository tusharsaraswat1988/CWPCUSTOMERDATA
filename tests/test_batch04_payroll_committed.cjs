'use strict';
// Synthetic committed payroll fixtures retain their immutable history after archival.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const {createBatch03Pool,configureBatch03Environment}=require('./helpers/batch03Db.cjs');
configureBatch03Environment();
const {createWorkforcePayrollPgRepo}=require('../db/repositories/workforcePayrollPgRepo');
const ctx=new AsyncLocalStorage();
async function main(){
  const pool=createBatch03Pool(),a=await pool.connect(),b=await pool.connect(),seed=await pool.connect();
  let bu,staff,seq=0;
  const db={query:(...args)=>pool.query(...args),withTransaction:async fn=>{
    const c=ctx.getStore(); if(!c) throw Error('Missing transaction');
    const sp='p04_'+(++seq);await c.query('SAVEPOINT '+sp);
    try{const r=await fn(c);await c.query('RELEASE SAVEPOINT '+sp);return r;}
    catch(e){await c.query('ROLLBACK TO SAVEPOINT '+sp);await c.query('RELEASE SAVEPOINT '+sp);throw e;}
  }};
  const repo=createWorkforcePayrollPgRepo({db}),tag='B04-'+randomUUID().slice(0,8);
  async function tx(c,fn){await c.query('BEGIN');try{const r=await ctx.run(c,fn);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
  async function race(fn,other=fn){
    await a.query('BEGIN');await b.query('BEGIN');
    try{
      const first=await ctx.run(a,fn);
      const second=ctx.run(b,other).then(value=>({value}),error=>({error}));
      await new Promise(r=>setTimeout(r,250));
      await a.query('COMMIT');
      const result=await second;
      await b.query(result.error?'ROLLBACK':'COMMIT');
      return [first,result];
    }catch(e){await Promise.allSettled([a.query('ROLLBACK'),b.query('ROLLBACK')]);throw e;}
  }
  try{
    await tx(seed,async()=>{
      bu=(await seed.query("INSERT INTO public.business_units(code,name,legal_entity_name,city,state_name,state_code,receipt_prefix) VALUES($1,$1,$1,'Test','Test','TS',$1) RETURNING id",[tag])).rows[0].id;
      staff=(await seed.query("INSERT INTO public.staff(staff_code,name,phone,business_unit_id,shift_start_time,shift_end_time,is_active) VALUES($1,$1,$2,$3,'09:00','17:00',TRUE) RETURNING id",[tag,'9'+String(parseInt(randomUUID().slice(0,8),16)).padStart(9,'0').slice(-9),bu])).rows[0].id;
      const shift=(await seed.query("INSERT INTO public.shift_definitions(business_unit_id,code,name,start_time,end_time) VALUES($1,'DAY','Day','09:00','17:00') RETURNING id",[bu])).rows[0].id;
      await seed.query("INSERT INTO public.staff_shift_assignments(staff_id,shift_id,effective_from,created_by) VALUES($1,$2,'2026-12-01','batch04')",[staff,shift]);
      await seed.query("INSERT INTO public.staff_attendance_logs(staff_id,attendance_date,checkin_at,checkout_at,status,verification_status) VALUES($1,'2026-12-01','2026-12-01T09:00:00+05:30','2026-12-01T17:00:00+05:30','present','verified')",[staff]);
      await repo.createCompensationConfig({businessUnitId:bu,designationCode:'cleaner',ruleName:tag,modelType:'fixed_monthly',baseAmount:15000,effectiveFrom:'2026-12-01',actor:'batch04'},seed);
    });
    const run=await tx(a,()=>repo.createPayrollRun({businessUnitId:bu,periodCode:'2026-12',periodType:'monthly',startDate:'2026-12-01',endDate:'2026-12-01',actor:'batch04'}));
    const calc=()=>repo.calculatePayrollRunPg({payrollRunId:run.id,actor:'batch04'});
    const action=action=>()=>repo.transitionPayrollRunStatusPg({payrollRunId:run.id,action,actor:'batch04'});
    let [first,second]=await race(calc);assert.equal(first.status,'calculated');assert.equal(second.value.status,'calculated');
    let counts=await seed.query("SELECT count(*)::int AS n FROM public.payroll_items WHERE payroll_run_id=$1 AND status='active' AND staff_id=$2",[run.id,staff]);
    assert.equal(counts.rows[0].n,1);
    [first,second]=await race(action('submit'));assert.equal(first.status,'pending_approval');assert.equal(second.error.code,'INVALID_PAYROLL_TRANSITION');
    // An attendance writer holds its transaction open while approval starts.
    await b.query('BEGIN');await a.query('BEGIN');
    await b.query("UPDATE public.staff_attendance_logs SET verification_status='pending' WHERE staff_id=$1",[staff]);
    let approvalFinished=false;
    const approval=ctx.run(a,action('approve')).then(value=>({value}),error=>({error})).finally(()=>{approvalFinished=true;});
    await new Promise(r=>setTimeout(r,500));
    const finishedBeforeAttendanceCommit=approvalFinished;
    await b.query('COMMIT');
    const approvalResult=await approval;await a.query('ROLLBACK');
    assert.equal(finishedBeforeAttendanceCommit,false,'Approval must wait for an in-flight attendance change');
    assert.equal(approvalResult.error?.code,'SHIFT_NOT_CONFIGURED_EXCEPTION');
    await assert.rejects(tx(a,action('approve')),{code:'SHIFT_NOT_CONFIGURED_EXCEPTION'});
    await tx(seed,()=>seed.query("UPDATE public.staff_attendance_logs SET verification_status='verified' WHERE staff_id=$1",[staff]));
    await tx(a,calc);await tx(a,action('submit'));
    [first,second]=await race(action('approve'));assert.equal(first.status,'approved');assert.equal(second.error.code,'INVALID_PAYROLL_TRANSITION');
    await tx(a,calc);await tx(a,action('submit'));await tx(a,action('approve'));
    [first,second]=await race(action('finalize'));assert.equal(first.status,'finalized');assert.equal(second.error.code,'INVALID_PAYROLL_TRANSITION');
    await assert.rejects(tx(a,calc),{code:'PAYROLL_IMMUTABLE'});
    counts=await seed.query("SELECT count(*)::int AS n FROM public.payroll_items WHERE payroll_run_id=$1 AND status='active' AND staff_id=$2",[run.id,staff]);
    assert.equal(counts.rows[0].n,1);
    console.log('PASS committed payroll calculation, submission, approval, recalculation and finalization races');
  }finally{
    await Promise.allSettled([a.query('ROLLBACK'),b.query('ROLLBACK'),seed.query('ROLLBACK')]);
    if(bu) {
      try{await tx(seed,async()=>{
        if(staff) await seed.query('UPDATE public.staff SET is_active=FALSE WHERE id=$1 AND business_unit_id=$2',[staff,bu]);
        await seed.query('UPDATE public.business_units SET is_active=FALSE WHERE id=$1 AND code=$2',[bu,tag]);
      });console.log('Archived synthetic payroll fixture; immutable history retained');}
      catch(e){console.error('Payroll fixture archival failed',bu,e.code||e.message);process.exitCode=1;}
    }
    a.release();b.release();seed.release();await pool.end();
  }
}
main().catch(e=>{console.error('Committed payroll test failed',e.code||e.name,e.message);process.exitCode=1;});

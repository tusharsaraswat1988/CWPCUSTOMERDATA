'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createBatch03Pool,configureBatch03Environment}=require('./helpers/batch03Db.cjs');
configureBatch03Environment();
const {createWorkforcePayrollPgRepo}=require('../db/repositories/workforcePayrollPgRepo');
const vehicles=require('../db/repositories/vehiclesRepo');
async function main(){
  const pool=createBatch03Pool(),c=await pool.connect();let seq=0;
  const db={query:(...args)=>c.query(...args),withTransaction:async fn=>{
    const sp='piece04_'+(++seq);await c.query('SAVEPOINT '+sp);
    try{const r=await fn(c);await c.query('RELEASE SAVEPOINT '+sp);return r;}
    catch(e){await c.query('ROLLBACK TO SAVEPOINT '+sp);await c.query('RELEASE SAVEPOINT '+sp);throw e;}
  }};
  try{
    await c.query('BEGIN');const tag='B04-'+randomUUID().slice(0,8);
    const bu=(await c.query("INSERT INTO public.business_units(code,name,legal_entity_name,city,state_name,state_code) VALUES($1,$1,$1,'Test','Test','TS') RETURNING id",[tag])).rows[0].id;
    const staff=(await c.query("INSERT INTO public.staff(staff_code,name,phone,business_unit_id,is_active) VALUES($1,$1,$2,$3,TRUE) RETURNING id",[tag,'9'+String(parseInt(tag.slice(4),16)).padStart(9,'0').slice(-9),bu])).rows[0].id;
    const customer=(await c.query("INSERT INTO public.customers(customer_code,business_unit_id,name,is_lead) VALUES($1,$2,$1,FALSE) RETURNING id",[tag,bu])).rows[0].id;
    const loc=(await c.query("INSERT INTO public.service_locations(customer_id,label,address_text,is_primary) VALUES($1,'Home','Batch 04 fixture',TRUE) RETURNING id",[customer])).rows[0].id;
    const veh=await vehicles.createVehicle({customerId:customer,locationId:loc,registrationNo:tag,seaterType:'5_seater'},c);
    for(const status of ['completed','verified','in_progress']){
      await c.query("INSERT INTO public.service_jobs(customer_id,location_id,vehicle_id,asset_type,service_category,assigned_staff_id,status,scheduled_date) VALUES($1,$2,$3,'vehicle','car_wash',$4,$5,'2026-12-01')",[customer,loc,veh.id,staff,status]);
    }
    const repo=createWorkforcePayrollPgRepo({db});
    await repo.createCompensationConfig({businessUnitId:bu,staffId:staff,ruleName:tag,modelType:'per_job',perUnitRate:100,effectiveFrom:'2026-12-01',actor:'batch04'},c);
    const run=await repo.createPayrollRun({businessUnitId:bu,periodCode:'2026-12',periodType:'monthly',startDate:'2026-12-01',endDate:'2026-12-01',actor:'batch04'});
    await repo.calculatePayrollRunPg({payrollRunId:run.id,actor:'batch04'});
    const facts=(await c.query("SELECT COALESCE(sum(amount) FILTER (WHERE NOT is_deduction),0) AS gross,COALESCE(sum(amount) FILTER (WHERE is_deduction),0) AS deductions FROM public.payroll_items WHERE payroll_run_id=$1 AND staff_id=$2 AND status='active'",[run.id,staff])).rows[0];
    assert.equal(Number(facts.gross),200);assert.equal(Number(facts.deductions),0);
    const attr=(await c.query("SELECT count(*)::int AS n FROM public.payroll_work_attributions WHERE payroll_run_id=$1 AND status='active'",[run.id])).rows[0];
    assert.equal(attr.n,2);
    const summary=await repo.getPayrollRunSummaryPg(run.id);
    assert.ok(summary.configurationExceptions.some(e=>e.code==='SHIFT_NOT_CONFIGURED'));
    console.log('PASS PostgreSQL piece-rate earnings, completed-only attribution and missing-shift protection');
  }finally{try{await c.query('ROLLBACK');}finally{c.release();await pool.end();}}
}
main().catch(e=>{console.error('Piece-rate test failed',e.code||e.name,e.message);process.exitCode=1;});

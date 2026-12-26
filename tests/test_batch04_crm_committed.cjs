'use strict';
const assert=require('node:assert/strict');
const {randomUUID,randomInt}=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const {Readable}=require('node:stream');
const {createBatch03Pool,configureBatch03Environment}=require('./helpers/batch03Db.cjs');
configureBatch03Environment();
const db=require('../db');
const {convertLead,transitionLeadStage}=require('../services/crmService');
const {handleCrmRoute}=require('../routes/v1/crmRouter');
const {sendError}=require('../routes/v1/apiResponse');
const customers=require('../db/repositories/customersRepo');
const ctx=new AsyncLocalStorage();
async function main(){
  const pool=createBatch03Pool(),a=await pool.connect(),b=await pool.connect(),seed=await pool.connect();
  const oldQuery=db.query,oldTx=db.withTransaction;
  db.query=(...args)=>(ctx.getStore()||pool).query(...args);
  let seq=0,bu;const ids=[],tag='B04-'+randomUUID().slice(0,8);
  db.withTransaction=async fn=>{
    const c=ctx.getStore();if(!c)throw Error('Missing transaction');
    const sp='crm04_'+(++seq);await c.query('SAVEPOINT '+sp);
    try{const r=await fn(c);await c.query('RELEASE SAVEPOINT '+sp);return r;}
    catch(e){await c.query('ROLLBACK TO SAVEPOINT '+sp);await c.query('RELEASE SAVEPOINT '+sp);throw e;}
  };
  const deps={db};
  async function tx(c,fn){await c.query('BEGIN');try{const r=await ctx.run(c,fn);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}}
  async function race(fn,other=fn){
    await a.query('BEGIN');await b.query('BEGIN');
    try{
      const first=await ctx.run(a,fn);
      const pending=ctx.run(b,other).then(value=>({value}),error=>({error}));
      await new Promise(r=>setTimeout(r,250));await a.query('COMMIT');
      const result=await pending;await b.query(result.error||result.value?.status>=400?'ROLLBACK':'COMMIT');
      return [first,result];
    }catch(e){await Promise.allSettled([a.query('ROLLBACK'),b.query('ROLLBACK')]);throw e;}
  }
  async function vehicle(body){
    const req=Readable.from([Buffer.from(JSON.stringify(body))]);req.headers={};let status,result;
    const res={getHeader:()=>undefined,setHeader:()=>{},writeHead:n=>{status=n;},end:d=>{result=JSON.parse(d);}};
    try{await handleCrmRoute({method:'POST',subPath:'/vehicles',req,res,authContext:{actorType:'admin',actor:{role:'superadmin'},scope:{actorType:'admin',isSuperadmin:true,role:'superadmin',username:'batch04'}}});}
    catch(e){sendError(res,e);}
    return {status,...result};
  }
  try{
    await tx(seed,async()=>{
      bu=(await seed.query("INSERT INTO public.business_units(code,name,legal_entity_name,city,state_name,state_code,receipt_prefix) VALUES($1,$1,$1,'Test','Test','TS',$1) RETURNING id",[tag])).rows[0].id;
      for(let i=0;i<3;i++){
        const id=(await seed.query("INSERT INTO public.customers(customer_code,business_unit_id,name,is_lead,lead_stage,phone) VALUES($1,$2,$1,TRUE,'new',$3) RETURNING id",[tag+'-'+i,bu,'9'+randomInt(100000000,999999999)])).rows[0].id;ids.push(id);
      }
    });
    const reg='B04'+randomUUID().slice(0,8).toUpperCase();
    const convert=()=>convertLead(ids[0],{vehicle:reg,addressText:'Batch 04 fixture'}, {deps});
    let [first,second]=await race(convert);
    assert.equal(first.idempotentReplay,false);assert.equal(second.value.idempotentReplay,true);
    assert.equal(first.customer.id,second.value.customer.id);
    const facts=(await seed.query("SELECT (SELECT count(*)::int FROM public.vehicles WHERE customer_id=$1 AND deleted_at IS NULL) AS vehicles,(SELECT count(*)::int FROM public.audit_logs WHERE entity_id=$2 AND action='convert') AS audits,(SELECT count(*)::int FROM public.service_locations WHERE customer_id=$1) AS locations",[ids[0],ids[0]])).rows[0];
    assert.equal(facts.vehicles,1);assert.equal(facts.audits,1);assert.equal(facts.locations,1);
    const loc=first.locations[0].id;
    const add=()=>vehicle({customerId:ids[0],locationId:loc,registrationNo:reg+'X',seaterType:'5_seater'});
    [first,second]=await race(add);
    assert.equal(first.status,200,JSON.stringify(first.error));assert.equal(second.value.status,409,JSON.stringify(second.value.error));
    assert.equal(second.value.error.code,'DUPLICATE_VEHICLE');
    [first,second]=await race(()=>transitionLeadStage(ids[1],'contacted',{deps}),()=>transitionLeadStage(ids[1],'qualified',{deps}));
    assert.equal(first.stage,'contacted');assert.equal(second.value.stage,'qualified');
    await assert.rejects(tx(a,()=>convertLead(ids[2],{locations:[{addressVersion:'v1',houseUnitDetails:'Incomplete'}]}, {deps})),{code:'INVALID_ADDRESS'});
    const failed=(await seed.query("SELECT is_lead,lead_stage,(SELECT count(*)::int FROM public.vehicles WHERE customer_id=$1) AS vehicles,(SELECT count(*)::int FROM public.audit_logs WHERE entity_id=$2 AND action='convert') AS audits FROM public.customers WHERE id=$1",[ids[2],ids[2]])).rows[0];
    assert.equal(failed.is_lead,true);assert.equal(failed.lead_stage,'new');assert.equal(failed.vehicles,0);assert.equal(failed.audits,0);
    console.log('PASS committed lead conversion replay, vehicle duplicate, stage transitions and failed conversion rollback');
  }finally{
    await Promise.allSettled([a.query('ROLLBACK'),b.query('ROLLBACK'),seed.query('ROLLBACK')]);
    if(bu)try{
      await tx(seed,async()=>{
        for(const id of ids)await customers.softDelete(id,{deletedBy:'batch04',deletionReason:'Batch 04 fixture cleanup'},seed);
        await seed.query('UPDATE public.vehicles SET is_active=FALSE WHERE customer_id=ANY($1::uuid[])',[ids]);
        await seed.query('UPDATE public.service_locations SET is_active=FALSE WHERE customer_id=ANY($1::uuid[])',[ids]);
        await seed.query('UPDATE public.business_units SET is_active=FALSE WHERE id=$1 AND code=$2',[bu,tag]);
      });console.log('Archived synthetic CRM fixture; audit history retained');
    }catch(e){console.error('CRM fixture archival failed',bu,e.code||e.message);process.exitCode=1;}
    db.query=oldQuery;db.withTransaction=oldTx;a.release();b.release();seed.release();await pool.end();
  }
}
main().catch(e=>{console.error('Committed CRM test failed',e.code||e.name,e.message);process.exitCode=1;});

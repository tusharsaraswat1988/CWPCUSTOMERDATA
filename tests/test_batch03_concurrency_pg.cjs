'use strict';
const assert = require('node:assert/strict');
const { randomUUID, randomInt } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { Readable } = require('node:stream');
const { createBatch03Pool, configureBatch03Environment } = require('./helpers/batch03Db.cjs');
configureBatch03Environment();
const db = require('../db');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { sendError } = require('../routes/v1/apiResponse');
const { convertLead, transitionLeadStage } = require('../services/crmService');
const context = new AsyncLocalStorage();
let serial = 0;
async function inSavepoint(fn) {
  const c = context.getStore();
  if (!c) throw Error('Missing test transaction');
  const sp = 'batch03c_' + (++serial);
  await c.query('SAVEPOINT ' + sp);
  try { const r = await fn(c); await c.query('RELEASE SAVEPOINT ' + sp); return r; }
  catch(e) { await c.query('ROLLBACK TO SAVEPOINT ' + sp); await c.query('RELEASE SAVEPOINT ' + sp); throw e; }
}
async function payment(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]); req.headers = {};
  let status, result;
  const res = { getHeader:()=>undefined, setHeader:()=>{}, writeHead:n=>{status=n}, end:d=>{result=JSON.parse(d)} };
  try { await handleFinanceRoute({ method:'POST', subPath:'/payments', req, res,
    authContext:{ actor:{role:'superadmin'}, scope:{isSuperadmin:true,role:'superadmin',username:'batch03'} } }); }
  catch(e) { sendError(res,e); }
  return {status,...result};
}
async function waitForBlock(promise) {
  let finished = false;
  promise.then(()=>{finished=true},()=>{finished=true});
  await new Promise(r=>setTimeout(r,600));
  assert.equal(finished,false,'Second transaction should wait for the first');
}
async function main() {
  const pool=createBatch03Pool(), seed=await pool.connect(), a=await pool.connect(), b=await pool.connect();
  const original=db.withTransaction; db.withTransaction=inSavepoint;
  const customer=randomUUID(), lead=randomUUID(), account=randomUUID(), suffix=randomUUID().slice(0,8);
  let seeded=false;
  try {
    const bu=(await seed.query('SELECT id FROM public.business_units WHERE is_active=TRUE LIMIT 1')).rows[0]?.id;
    assert.ok(bu);
    await seed.query('BEGIN');
    await seed.query('INSERT INTO public.customers(id,customer_code,business_unit_id,name,is_lead,lead_stage,phone) VALUES($1,$2,$3,$4,TRUE,$5,$6)',
      [lead,'LEAD-B03-'+suffix,bu,'Batch 03 lead fixture','new','9'+String(randomInt(100000000,999999999))]);
    await seed.query('INSERT INTO public.customers(id,customer_code,business_unit_id,name,is_lead) VALUES($1,$2,$3,$4,FALSE)',
      [customer,'B03-'+suffix,bu,'Batch 03 payment fixture']);
    await seed.query('INSERT INTO public.receiving_accounts(id,business_unit_id,name,account_type,account_identifier,is_active) VALUES($1,$2,$3,$4,$5,TRUE)',
      [account,bu,'Batch 03 account','bank','B03-'+suffix]);
    await seed.query('COMMIT'); seeded=true;
    async function begin(c) { await c.query('BEGIN'); await c.query("SET LOCAL lock_timeout='15s'"); }
    await begin(a); await begin(b);
    const payload={customerId:customer,businessUnitId:bu,receivingAccountId:account,paymentMode:'upi',amount:10,
      paymentDate:'2026-12-26',idempotencyKey:randomUUID()};
    const first=await context.run(a,()=>payment(payload)); assert.equal(first.status,201);
    const second=context.run(b,()=>payment(payload));
    await waitForBlock(second);
    await a.query('ROLLBACK');
    const next=await second; assert.equal(next.status,201);
    const replay=await context.run(b,()=>payment(payload)); assert.equal(replay.data.payment.id,next.data.payment.id);
    await b.query('ROLLBACK');
    console.log('PASS independent payment transactions serialize; rollback and in-transaction replay');
    const crmDb={withTransaction:fn=>inSavepoint(fn)};
    await begin(a); await begin(b);
    const args={deps:{db:crmDb}};
    const converted=await context.run(a,()=>convertLead(lead,{vehicle:'UP01B03'+suffix.slice(0,4).toUpperCase(),addressText:'Batch 03 fixture address'},args));
    assert.equal(converted.idempotentReplay,false);
    const conversion2=context.run(b,()=>convertLead(lead,{vehicle:'UP01B03'+suffix.slice(0,4).toUpperCase(),addressText:'Batch 03 fixture address'},args));
    await waitForBlock(conversion2); await a.query('ROLLBACK');
    const converted2=await conversion2; assert.equal(converted2.idempotentReplay,false);
    const replayLead=await context.run(b,()=>convertLead(lead,{},args)); assert.equal(replayLead.idempotentReplay,true);
    const counts=await b.query("SELECT (SELECT count(*)::int FROM public.vehicles WHERE customer_id=$1) AS vehicles, (SELECT count(*)::int FROM public.audit_logs WHERE entity_id=$2 AND action='convert') AS audits",[lead,String(lead)]);
    assert.equal(counts.rows[0].vehicles,1); assert.equal(counts.rows[0].audits,1);
    await b.query('ROLLBACK');
    console.log('PASS independent lead conversions serialize; rollback and replay yield one vehicle and audit');
    await begin(a); await begin(b);
    await context.run(a,()=>transitionLeadStage(lead,'contacted',args));
    const stage2=context.run(b,()=>transitionLeadStage(lead,'qualified',args));
    await waitForBlock(stage2); await a.query('ROLLBACK');
    assert.equal((await stage2).stage,'qualified');
    await b.query('ROLLBACK');
    console.log('PASS independent lead stage transitions serialize');
  } finally {
    await Promise.allSettled([a.query('ROLLBACK'),b.query('ROLLBACK'),seed.query('ROLLBACK')]);
    if(seeded) {
      await seed.query('BEGIN');
      try {
        await seed.query('DELETE FROM public.receiving_accounts WHERE id=$1',[account]);
        await seed.query('DELETE FROM public.customers WHERE id=ANY($1::uuid[])',[[customer,lead]]);
        await seed.query('COMMIT');
      } catch(e) { await seed.query('ROLLBACK'); throw e; }
    }
    db.withTransaction=original; a.release();b.release();seed.release();await pool.end();
  }
}
main().catch(e=>{console.error('Concurrency integration failed:',e.code||e.name,e.message);process.exitCode=1});

'use strict';
// Committed DB-DEV fixtures retain the application's immutable audit history.
// Cleanup reverses payments/allocations, credits invoices and archives the isolated BU.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {AsyncLocalStorage} = require('node:async_hooks');
const {Readable} = require('node:stream');
const {createBatch03Pool,configureBatch03Environment} = require('./helpers/batch03Db.cjs');
configureBatch03Environment();
const db = require('../db');
const {handleFinanceRoute} = require('../routes/v1/financeRouter');
const {sendError} = require('../routes/v1/apiResponse');
const {createFinanceGstPgRepo} = require('../db/repositories/financeGstPgRepo');
const {createCreditAndRefundService} = require('../services/creditAndRefundService');
const customers = require('../db/repositories/customersRepo');
const ctx = new AsyncLocalStorage();
const scope = {isSuperadmin:true,role:'superadmin',username:'batch04'};
async function main() {
  const pool=createBatch03Pool(), a=await pool.connect(), b=await pool.connect(), seed=await pool.connect();
  const oldQuery=db.query, oldTx=db.withTransaction;
  db.query=(...args)=>pool.query(...args);
  let savepoint=0;
  db.withTransaction=async fn=>{
    const c=ctx.getStore(); if(!c) throw Error('Missing fixture transaction');
    const sp='b04_'+(++savepoint);
    await c.query('SAVEPOINT '+sp);
    try {const result=await fn(c);await c.query('RELEASE SAVEPOINT '+sp);return result;}
    catch(e){await c.query('ROLLBACK TO SAVEPOINT '+sp);await c.query('RELEASE SAVEPOINT '+sp);throw e;}
  };
  const tag='B04-'+randomUUID().slice(0,8);
  let bu,customer,account;
  const pg=createFinanceGstPgRepo({db}), credits=createCreditAndRefundService({db});
  async function tx(c,fn) {
    await c.query('BEGIN');
    try {const r=await ctx.run(c,()=>fn(c)); await c.query('COMMIT'); return r;}
    catch(e){await c.query('ROLLBACK');throw e;}
  }
  async function call(path,body) {
    const req=Readable.from([Buffer.from(JSON.stringify(body))]);req.headers={};
    let status,result;
    const res={getHeader:()=>undefined,setHeader:()=>{},writeHead:n=>{status=n;},end:d=>{result=JSON.parse(d);}};
    try {await handleFinanceRoute({method:'POST',subPath:path,req,res,authContext:{actor:{role:'superadmin'},scope}});}
    catch(e){sendError(res,e);}
    return {status,...result};
  }
  async function race(first,second) {
    await a.query('BEGIN'); await b.query('BEGIN');
    try {
      const x=await ctx.run(a,first);
      let finished=false;
      const pending=ctx.run(b,second).then(r=>{finished=true;return r;});
      await new Promise(r=>setTimeout(r,250));
      // Some idempotent responses can finish without waiting on the first transaction.
      await a.query('COMMIT');
      const y=await pending;
      await b.query('COMMIT');
      return [x,y,!finished];
    } catch(e) {await Promise.allSettled([a.query('ROLLBACK'),b.query('ROLLBACK')]);throw e;}
  }
  async function record(amount,allocations=[],key=randomUUID()) {
    return call('/payments',{customerId:customer,businessUnitId:bu,receivingAccountId:account,
      paymentMode:'upi',amount,allocations,idempotencyKey:key,paymentDate:'2026-12-26'});
  }
  async function verify(id,decision,key=randomUUID(),extra={}) {
    return call('/payments/'+id+'/verify',{decision,idempotencyKey:key,reason:'Batch 04 fixture decision',...extra});
  }
  async function invoice(n) {
    const r=await tx(seed,c=>pg.issueInvoice({header:{invoiceNumber:tag+'-'+n,financialYear:'2026-27',
      docType:'standard_service_bill',billingTrigger:'advance',businessUnitId:bu,customerId:customer,
      subtotal:100,taxableValue:100,totalAmount:100,issueDate:'2026-12-26',dueDate:'2026-12-30',
      idempotencyKey:randomUUID(),actor:'batch04'},lines:[{description:'Batch 04 fixture',quantity:1,unitPrice:100,taxableValue:100,lineTotal:100}]},c));
    return r.invoice.id;
  }
  async function cleanup() {
    if(!bu) return;
    await tx(seed,async c=>{
      const pays=(await c.query('SELECT id,verification_status FROM public.payments WHERE business_unit_id=$1 AND customer_id=$2',[bu,customer])).rows;
      for(const p of pays) {
        if(p.verification_status==='pending_verification') {
          await ctx.run(c,()=>verify(p.id,'reject'));
        } else if(p.verification_status==='confirmed') {
          const allocs=(await c.query("SELECT id FROM public.payment_allocations WHERE payment_id=$1 AND status='active'",[p.id])).rows;
          for(const al of allocs) await credits.reverseAllocationV23(c,{allocationId:al.id,reason:'Batch 04 fixture cleanup',actor:'batch04',scope});
          await credits.reverseOrCorrectPayment(c,{paymentId:p.id,eventType:'data_entry_reversal',reason:'Batch 04 fixture cleanup',actor:'batch04'});
          const reversal=(await c.query("SELECT count(*)::int AS n,COALESCE(sum(amount),0) AS amount FROM public.financial_ledger_entries WHERE source_document_type='payment' AND source_document_id=$1 AND entry_type='adjustment' AND direction='debit'",[p.id])).rows[0];
          assert.equal(reversal.n,1);
        }
      }
      const docs=(await c.query("SELECT id,outstanding_balance FROM public.billing_documents WHERE business_unit_id=$1 AND customer_id=$2 AND doc_type='standard_service_bill' AND outstanding_balance>0",[bu,customer])).rows;
      for(const d of docs) await pg.issueCreditNotePg({parentInvoiceId:d.id,amount:Number(d.outstanding_balance),
        reason:'Batch 04 fixture cleanup',actor:'batch04',idempotencyKey:randomUUID()},c);
      if(customer) await customers.softDelete(customer,{deletedBy:'batch04',deletionReason:'Batch 04 fixture cleanup'},c);
      if(account) await c.query('UPDATE public.receiving_accounts SET is_active=FALSE WHERE id=$1 AND business_unit_id=$2',[account,bu]);
      await c.query('UPDATE public.business_units SET is_active=FALSE WHERE id=$1 AND code=$2',[bu,tag]);
    });
  }
  try {
    await tx(seed,async c=>{
      bu=(await c.query("INSERT INTO public.business_units(code,name,legal_entity_name,city,state_name,state_code,receipt_prefix) VALUES($1,$1,$1,'Test','Test','TS',$1) RETURNING id",[tag])).rows[0].id;
      customer=(await c.query("INSERT INTO public.customers(customer_code,business_unit_id,name,is_lead) VALUES($1,$2,$1,FALSE) RETURNING id",[tag,bu])).rows[0].id;
      account=(await c.query("INSERT INTO public.receiving_accounts(business_unit_id,name,account_type,account_identifier,is_active) VALUES($1,$2,'upi',$2,TRUE) RETURNING id",[bu,tag])).rows[0].id;
    });
    const i1=await invoice(1), i2=await invoice(2), i3=await invoice(3);
    const create=async (amount,allocs,key)=>{const r=await tx(a,()=>record(amount,allocs,key));assert.equal(r.status,201,JSON.stringify(r.error));return r.data.payment.id;};
    const p1=await create(40,[{invoiceId:i1,amount:40}]);
    const key=randomUUID();
    let [x,y]=await race(()=>verify(p1,'confirm',key),()=>verify(p1,'confirm',key));
    assert.equal(x.status,200);assert.equal(y.status,200);assert.equal(y.data.idempotentReplay,true);
    const replay=await tx(a,()=>verify(p1,'confirm',key));assert.equal(replay.data.idempotentReplay,true);
    const p2=await create(10);
    [x,y]=await race(()=>verify(p2,'confirm',randomUUID(),{allocations:[]}),()=>verify(p2,'reject'));
    assert.equal(x.status,200);assert.equal(y.status,409);
    const p3=await create(70,[{invoiceId:i2,amount:70}]), p4=await create(70,[{invoiceId:i2,amount:70}]);
    await assert.rejects(tx(a,c=>credits.allocatePaymentToDocuments(c,{paymentId:p3,allocations:[{invoiceId:i2,amount:1}],scope})),{code:'PAYMENT_NOT_CONFIRMED'});
    [x,y]=await race(()=>verify(p3,'confirm'),()=>verify(p4,'confirm'));
    assert.equal(x.status,200);assert.equal(y.status,409);
    const override=await tx(a,()=>verify(p4,'confirm',randomUUID(),{allocations:[{invoiceId:i3,amount:50}]}));
    assert.equal(override.status,200,JSON.stringify(override.error));
    const p5=await create(3),p6=await create(4);
    [x,y]=await race(()=>verify(p5,'confirm',randomUUID(),{allocations:[]}),()=>verify(p6,'confirm',randomUUID(),{allocations:[]}));
    assert.equal(x.status,200);assert.equal(y.status,200);
    const credit=(await seed.query("SELECT COALESCE(sum(unallocated_balance),0) AS amount FROM public.v_payments_effective WHERE customer_id=$1 AND verification_status='confirmed'",[customer])).rows[0];
    assert.equal(Number(credit.amount),37);
    const dupKey=randomUUID();
    [x,y]=await race(()=>record(5,[],dupKey),()=>record(5,[],dupKey));
    assert.equal(x.status,201);assert.equal(y.data.payment.id,x.data.payment.id);
    const mismatch=await tx(a,()=>record(6,[],dupKey));assert.equal(mismatch.status,409);
    const reconciliation=(await seed.query(
      "SELECT COALESCE(sum(p.amount),0) AS received, COALESCE(sum(l.amount),0) AS posted FROM public.payments p LEFT JOIN public.financial_ledger_entries l ON l.source_document_type='payment' AND l.source_document_id=p.id AND l.entry_type='manual_payment' WHERE p.receiving_account_id=$1 AND p.customer_id=$2 AND p.verification_status='confirmed'",
      [account,customer])).rows[0];
    assert.equal(Number(reconciliation.received),197);
    assert.equal(Number(reconciliation.posted),197);
    const facts=await seed.query("SELECT id,outstanding_balance FROM public.billing_documents WHERE id=ANY($1::uuid[])",[[i1,i2,i3]]);
    const balances=new Map(facts.rows.map(r=>[r.id,Number(r.outstanding_balance)]));
    assert.equal(balances.get(i1),60);assert.equal(balances.get(i2),30);assert.equal(balances.get(i3),50);
    const counts=await seed.query("SELECT count(*)::int AS n FROM public.financial_ledger_entries WHERE source_document_type='payment' AND source_document_id=$1 AND entry_type='manual_payment'",[p1]);
    assert.equal(counts.rows[0].n,1);
    const ev=await seed.query("SELECT event_type,count(*)::int AS n FROM public.payment_verification_events WHERE payment_id=$1 GROUP BY event_type",[p1]);
    assert.equal(ev.rows.find(r=>r.event_type==='confirmed_by_admin')?.n,1);
    const p4state=await seed.query('SELECT verification_status FROM public.payments WHERE id=$1',[p4]);
    assert.equal(p4state.rows[0].verification_status,'confirmed');
    // Exercise the existing refund-reservation invariant without executing a payout.
    await a.query('BEGIN');
    try {
      await a.query("INSERT INTO public.refund_requests(refund_number,business_unit_id,customer_id,source_type,payment_id,amount,status,reason,requested_by) VALUES($1,$2,$3,'unallocated_payment',$4,1,'requested','Batch 04 fixture','batch04')",[tag+'-REF',bu,customer,p2]);
      await assert.rejects(credits.reverseOrCorrectPayment(a,{paymentId:p2,eventType:'data_entry_reversal',reason:'Batch 04 fixture',actor:'batch04'}),{code:'PAYMENT_REFUND_EXISTS'});
    } finally {await a.query('ROLLBACK');}
    // Test-only policy values exercise the existing refund lifecycle in a
    // rolled-back transaction. No owner policy or real payout is changed.
    const refundFixture=createCreditAndRefundService({db,policyOverrides:{
      refund_policy:{is_configured:true,policy_json:{maxThreshold:100}},
      refund_reversal_policy:{is_configured:true,policy_json:{enabled:true}}
    }});
    await a.query('BEGIN');
    try {
      await assert.rejects(refundFixture.requestRefund(a,{sourceType:'unallocated_payment',sourceId:p3,amount:1,reason:'Batch 04 fixture',actor:'batch04'}),{code:'REFUND_EXCEEDS_UNALLOCATED_PAYMENT'});
      await assert.rejects(refundFixture.requestRefund(a,{sourceType:'unallocated_payment',sourceId:x.data.payment.id,amount:1,reason:'Batch 04 fixture',actor:'batch04'}),{code:'PAYMENT_NOT_CONFIRMED'});
      const req=await refundFixture.requestRefund(a,{sourceType:'unallocated_payment',sourceId:p2,amount:2,reason:'Batch 04 fixture',actor:'batch04'});
      const rid=req.refundRequest.id;
      await refundFixture.decideRefund(a,{refundId:rid,decision:'approve',actor:'batch04-approver'});
      await refundFixture.executeRefund(a,{refundId:rid,refundMode:'bank_transfer',payoutReference:'B04-SIMULATED',actor:'batch04'});
      const rev=await refundFixture.reverseRefund(a,{refundId:rid,reason:'Batch 04 fixture',actor:'batch04'});
      assert.equal(rev.refundRequest.status,'reversed');
      const ledger=(await a.query("SELECT direction,count(*)::int AS n FROM public.financial_ledger_entries WHERE source_document_type='refund' AND source_document_id=$1 GROUP BY direction",[rid])).rows;
      assert.deepEqual(ledger.sort((l,r)=>l.direction.localeCompare(r.direction)),[{direction:'credit',n:1},{direction:'debit',n:1}]);
    } finally {await a.query('ROLLBACK');}
    await a.query('BEGIN');
    try {
      const discounted=await pg.issueInvoice({header:{invoiceNumber:tag+'-DISC',financialYear:'2026-27',
        docType:'standard_service_bill',billingTrigger:'advance',businessUnitId:bu,customerId:customer,
        subtotal:100,discountAmount:10,taxableValue:90,totalAmount:90,issueDate:'2026-12-26',
        dueDate:'2026-12-30',idempotencyKey:randomUUID(),actor:'batch04'},
        lines:[{description:'Batch 04 discounted fixture',quantity:1,unitPrice:100,discountAmount:10,taxableValue:90,lineTotal:90}]},a);
      assert.equal(Number(discounted.invoice.discount_amount),10);
      const note=await pg.issueCreditNotePg({parentInvoiceId:discounted.invoice.id,amount:20,reason:'Batch 04 fixture',actor:'batch04',idempotencyKey:randomUUID()},a);
      assert.equal(Number(note.parentInvoice.outstanding_balance),70);
    } finally {await a.query('ROLLBACK');}
    console.log('PASS committed verification replay, competing decisions, invoice conflicts, overrides and recording idempotency');
    console.log('PASS rolled-back refund, reversal, discount and credit-note lifecycle checks');
  } finally {
    try {await cleanup();console.log('Fixture cleanup completed through reversals, credit notes and archival');}
    catch(e){console.error('Fixture cleanup failed for isolated BU',bu||tag,e.code||e.message);process.exitCode=1;}
    db.query=oldQuery;db.withTransaction=oldTx;
    a.release();b.release();seed.release();await pool.end();
  }
}
main().catch(e=>{console.error('Committed finance test failed',e.code||e.name,e.message);process.exitCode=1;});

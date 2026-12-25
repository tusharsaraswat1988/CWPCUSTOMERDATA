 'use strict';
const assert = require('node:assert/strict');
const lifecycle = require('../services/bookingLifecycleService');
const bookingRepo = require('../db/repositories/bookingsRepo');
const cust = {id:'c1', business_unit_id:'bu1'};
const veh = {id:'v1',customer_id:'c1',location_id:'l1',seater_type:'5_seater'};
const booking = {id:'b1',customer_id:'c1',vehicle_id:'v1',solar_id:null,location_id:'l1',service_id:'s1',package_id:null,business_unit_id:'bu1',frequency:'one_time'};
const payload = {customerId:'c1',serviceId:'s1',vehicleId:'v1',scheduledDate:'2026-12-25',idempotencyKey:'test-key'};
function setup(existing) {
 const calls=[];
 const client={query:async(sql,args)=>{calls.push([sql,args]);if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};if(sql.includes('purchase_snapshots'))return {rows:[{sale_reference:'BOOKING:b1'}]};if(sql.includes('service_jobs'))return {rows:[{id:'j1'}]};throw Error('Unexpected query: '+sql);}};
 const repos={customers:{findById:async()=>cust},catalog:{findServiceById:async()=>({id:'s1',category:'car_wash',price_5_seater:500})},vehicles:{findById:async()=>veh},serviceLocations:{findById:async()=>({id:'l1',customer_id:'c1'})},bookings:{findById:async()=>existing},routes:{getTodayIstDate:()=> '2026-12-25'}};
 return {calls,deps:{db:{isConfigured:()=>true,withTransaction:fn=>fn(client)},repos,schedulingPolicyService:{validateAndLockSchedule:()=>{throw Error('Replay must not reserve slots');}}}};
}
(async()=>{
 let x=setup(booking);
 const result=await lifecycle.createAtomicOneTimeBooking(payload,{deps:x.deps});
 assert.equal(result.idempotentReplay,true);
 assert.match(x.calls[0][0],/pg_advisory_xact_lock/);
 assert.equal(x.calls[0][1][0],'cwp:booking-request:test-key');
 console.log('PASS same-key retry acquires lock and returns existing booking without schedule mutation');
 for(const patch of [{customer_id:'c2'},{business_unit_id:'bu2'},{vehicle_id:'v2'},{service_id:'s2'},{location_id:'l2'},{package_id:'p1'},{frequency:'daily'}]){
  x=setup({...booking,...patch});
  await assert.rejects(()=>lifecycle.createAtomicOneTimeBooking(payload,{deps:x.deps}),e=>e.code==='IDEMPOTENCY_CONFLICT'&&e.statusCode===409);
  assert.equal(x.calls.length,2);
 }
 console.log('PASS seven mismatched replay identities rejected before job lookup');
 x=setup(booking);
 await assert.rejects(()=>lifecycle.createBooking({...payload,assetType:'invalid'},{deps:x.deps}),e=>e.code==='VALIDATION_ERROR');
 await assert.rejects(()=>lifecycle.createBooking({...payload,assetType:'solar'},{deps:x.deps}),e=>e.code==='VALIDATION_ERROR');
 console.log('PASS invalid or incompatible asset types rejected');
 const queries=[];
 const client={query:async(sql,args)=>{queries.push([sql,args]);if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};if(sql.includes('to_regclass'))return {rows:[{ready:false}]};throw Error('Unexpected query: '+sql);}};
 await assert.rejects(()=>bookingRepo.createBooking({customerId:'c1',locationId:'l1',assetType:'vehicle',vehicleId:'v1',serviceId:'s1',idempotencyKey:'k'},[],client),e=>e.code==='ENTITLEMENT_SCHEMA_NOT_READY');
 assert.match(queries[0][0],/pg_advisory_xact_lock/);
 console.log('PASS missing entitlement schema fails closed after request lock');
 const dccQueries=[];
 const dccClient={query:async(sql,args)=>{dccQueries.push([sql,args]);if(sql.includes('SELECT category, name'))return {rows:[{category:'car_wash',name:'Wash'}]};if(sql.includes('AS is_dcc'))return {rows:[{is_dcc:true}]};if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};if(sql.includes('FROM public.bookings b'))return {rows:[{id:'existing',registration_no:'TEST',plan_name:'DCC'}]};throw Error('Unexpected query: '+sql);}};
 await assert.rejects(()=>bookingRepo.createBooking({customerId:'c1',locationId:'l1',assetType:'vehicle',vehicleId:'v1',serviceId:'s1',packageId:'p1'},[],dccClient),e=>e.code==='DUPLICATE_ACTIVE_DCC_BOOKING');
 assert.equal(dccQueries[2][1][0],'cwp:dcc-vehicle:v1');
 console.log('PASS hybrid DCC classification and vehicle lock precede duplicate lookup');
})().catch(e=>{console.error(e);process.exitCode=1;});

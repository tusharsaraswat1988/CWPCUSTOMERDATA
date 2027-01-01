'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const evidence = require('../services/evidenceSecurityService');
const BU = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CUSTOMER = '33333333-3333-4333-8333-333333333333';
const STAFF = '44444444-4444-4444-8444-444444444444';
const VEHICLE = '55555555-5555-4555-8555-555555555555';
function captureDeps(unit) {
  const insertions=[];
  return { insertions, repos: {
    staff: { findByStaffCode: async () => ({ id:STAFF }) },
    customers: { findById: async id => { assert.equal(id,CUSTOMER); return { id, business_unit_id:unit }; } },
    vehicles: { findById: async () => ({ id:VEHICLE, customer_id:CUSTOMER }) },
    dccDailyJobs: { computeIstServiceDate: () => '2027-01-01', findByDateAndVehicle: async () => ({ assigned_staff_id:STAFF }) },
    routes: {},
    serviceJobs: { findById: async id => ({id, assigned_staff_id:STAFF, customer_id:CUSTOMER, status:'enrolled'}) },
  }, db: { isConfigured:()=>true, query:async(sql,args)=> { assert.match(sql,/INSERT INTO public.evidence_capture_sessions/); insertions.push(args);return {rows:[{id:'session',nonce:args[1],target_type:args[4],target_id:args[5],evidence_type:args[11],stage:args[12]}]}; } } };
}
test('DCC capture session uses canonical customer BU, not absent vehicle/DCC fields', async()=>{
  const d=captureDeps(BU);await evidence.issueCaptureSession({staffCodeOrId:'STF01',targetType:'dcc_job',targetId:VEHICLE,evidenceType:'dcc_after',deps:d});assert.equal(d.insertions[0][3],BU);
});
test('service-job capture session uses canonical customer BU', async()=>{
  const d=captureDeps(BU);await evidence.issueCaptureSession({staffCodeOrId:'STF01',targetType:'service_job',targetId:'service',evidenceType:'job_before',deps:d});assert.equal(d.insertions[0][3],BU);
});
test('unscoped customer rejects capture session before any insert',async()=>{
  const d=captureDeps(null);await assert.rejects(evidence.issueCaptureSession({staffCodeOrId:'STF01',targetType:'dcc_job',targetId:VEHICLE,evidenceType:'dcc_after',deps:d}),{code:'EVIDENCE_BUSINESS_UNIT_REQUIRED'});assert.equal(d.insertions.length,0);
});
function ledgerClient(unit){const inserted=[];return {inserted,query:async(sql,args)=>{if(sql.includes('FROM public.customers'))return {rows:[{id:CUSTOMER,business_unit_id:unit}]};assert.match(sql,/INSERT INTO public.service_evidence_records/);inserted.push(args);return {rows:[{id:'record',business_unit_id:args[10]}]};}}}
function ledgerArgs(client,businessUnitId){return {client,businessUnitId,customerId:CUSTOMER,vehicleId:VEHICLE,targetType:'dcc_job',targetId:VEHICLE,evidenceType:'dcc_after',storageRef:'test-ref',sha256Hash:'a'.repeat(64)}}
test('ledger write re-resolves customer scope inside transaction',async()=>{const c=ledgerClient(BU);const r=await evidence.recordEvidence(ledgerArgs(c,null));assert.equal(r.business_unit_id,BU);assert.equal(c.inserted.length,1)});
test('ledger rejects foreign BU without insert',async()=>{const c=ledgerClient(BU);await assert.rejects(evidence.recordEvidence(ledgerArgs(c,OTHER)),{code:'EVIDENCE_BUSINESS_UNIT_MISMATCH'});assert.equal(c.inserted.length,0)});
test('ledger rejects absent customer BU without insert',async()=>{const c=ledgerClient(null);await assert.rejects(evidence.recordEvidence(ledgerArgs(c,null)),{code:'EVIDENCE_BUSINESS_UNIT_REQUIRED'});assert.equal(c.inserted.length,0)});

'use strict';
const assert=require('node:assert/strict');
const {recordOwnerGap}=require('../services/aiGapCapture');
(async()=>{
 const owner='80000000-0000-4000-8000-000000000001',unit='80000000-0000-4000-8000-000000000002';
 assert.throws(()=>require('../services/aiGapCapture').normalize('too short'));
 let count=0,incidentCount=0,created=0;
 const db={withTransaction:async fn=>fn({query:async(sql,p)=>{
  if(sql.startsWith('SELECT id FROM public.admin_users'))return {rows:[{id:owner}]};
  if(sql.startsWith('SELECT id FROM public.business_units'))return {rows:[{id:unit}]};
  if(sql.startsWith('SELECT id FROM public.business_capability_gaps'))return {rows:count?[{id:'gap'}]:[]};
  if(sql.startsWith('INSERT INTO public.business_capability_gaps')){created++;count++;return {rows:[{id:'gap'}]};}
  if(sql.startsWith('UPDATE public.business_capability_gaps')){count++;return {rowCount:1};}
  if(sql.startsWith('INSERT INTO public.business_gap_incidents')){incidentCount++;return {rowCount:1};}
  throw Error('Unexpected SQL');
 }})};
 const payload={ownerId:owner,businessUnitId:unit,capability:'ops.staff.assign',description:'Assign a cleaning task to a selected staff member'};
 await assert.rejects(recordOwnerGap(db,{...payload,capability:'sql.execute'}),/Unknown/);
 const first=await recordOwnerGap(db,payload),second=await recordOwnerGap(db,payload);
 assert.deepEqual(first,second);assert.equal(created,1);assert.equal(incidentCount,2);
 console.log('PASS owner feature request recording, classification, dedup and separate incident history');
})().catch(e=>{console.error(e);process.exitCode=1});

'use strict';
const assert=require('node:assert/strict');
const {recordOwnerGap}=require('../services/aiGapCapture');
(async()=>{
 const owner='80000000-0000-4000-8000-000000000001',unit='80000000-0000-4000-8000-000000000002';
 assert.throws(()=>require('../services/aiGapCapture').normalize('too short'));
 let incidentCount=0,created=0;
 const gaps=[];
 const db={withTransaction:async fn=>fn({query:async(sql,p)=>{
  if(sql.startsWith('SELECT id FROM public.admin_users'))return {rows:[{id:owner}]};
  if(sql.startsWith('SELECT id FROM public.business_units'))return {rows:[{id:unit}]};
  if(sql.startsWith('SELECT id FROM public.business_capability_gaps')) {
   const [unitId,title,capability,scenario]=p;
   const match=gaps.find(g=>g.unitId===unitId && (capability==='other'
    ? g.title.toLowerCase()===title.toLowerCase() && g.scenario.toLowerCase()===scenario.toLowerCase()
    : g.title===title));
   return {rows:match?[{id:match.id}]:[]};
  }
  if(sql.startsWith('INSERT INTO public.business_capability_gaps')){
   created++;const id=`gap-${created}`;
   gaps.push({id,title:p[0],scenario:p[5],unitId:p[7]});
   return {rows:[{id}]};
  }
  if(sql.startsWith('UPDATE public.business_capability_gaps'))return {rowCount:1};
  if(sql.startsWith('INSERT INTO public.business_gap_incidents')){incidentCount++;return {rowCount:1};}
  throw Error('Unexpected SQL');
 }})};
 const payload={ownerId:owner,businessUnitId:unit,capability:'ops.staff.assign',description:'Assign a cleaning task to a selected staff member'};
 await assert.rejects(recordOwnerGap(db,{...payload,capability:'sql.execute'}),/Unknown/);
 const first=await recordOwnerGap(db,payload),second=await recordOwnerGap(db,payload);
 assert.deepEqual(first,second);assert.equal(created,1);assert.equal(incidentCount,2);
 const other={...payload,capability:'other',description:'Show booking volume by service type'};
 const third=await recordOwnerGap(db,other);
 const fourth=await recordOwnerGap(db,{...other,description:'Show overdue contract renewals'});
 const repeat=await recordOwnerGap(db,{...other,description:'  Show booking volume by service type  '});
 assert.notEqual(third.requirementId,fourth.requirementId);
 assert.equal(third.requirementId,repeat.requirementId);
 assert.equal(created,3);assert.equal(incidentCount,5);
 console.log('PASS owner feature request recording, classification, dedup and separate incident history');
})().catch(e=>{console.error(e);process.exitCode=1});

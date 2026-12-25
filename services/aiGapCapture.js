'use strict';
const ALLOWED=new Set(['crm.leads.create','crm.customers.read','ops.staff.assign','finance.dues.view','finance.payment.record','other']);
const DEPARTMENTS={crm:'CRM',ops:'Operations',finance:'Finance',other:'General'};
const names={'crm.leads.create':'Add a lead using AI','crm.customers.read':'Find customer details using AI','ops.staff.assign':'Assign cleaning jobs using AI','finance.dues.view':'Read customer dues using AI','finance.payment.record':'Record a customer payment using AI',other:'Requested AI business capability'};
function normalize(value){const v=String(value||'').trim().replace(/\s+/g,' ');if(v.length<12||v.length>500)throw Error('Describe the requested business action in 12-500 characters');return v;}
async function recordOwnerGap(db,{ownerId,businessUnitId,capability,description}){
 if(!ALLOWED.has(capability))throw Error('Unknown capability');
 const objective=normalize(description);
 return db.withTransaction(async c=>{
  const owner=await c.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active AND role='superadmin' FOR UPDATE",[ownerId]);
  if(owner.rows.length!==1)throw Error('Owner unavailable');
  const unit=await c.query('SELECT id FROM public.business_units WHERE id=$1',[businessUnitId]);
  if(unit.rows.length!==1)throw Error('Business unit unavailable');
  const category=capability.split('.')[0],name=names[capability],department=DEPARTMENTS[category]||'General';
  const found=await c.query("SELECT id FROM public.business_capability_gaps WHERE business_unit_id=$1 AND business_title=$2 AND status NOT IN ('verified_resolved','rejected') ORDER BY created_at LIMIT 1 FOR UPDATE",[businessUnitId,name]);
  let gapId=found.rows[0]?.id;
  if(gapId){await c.query('UPDATE public.business_capability_gaps SET occurrence_count=occurrence_count+1,updated_at=clock_timestamp() WHERE id=$1',[gapId]);}
  else{const created=await c.query("INSERT INTO public.business_capability_gaps(business_title,department,business_objective,current_limitation,expected_outcome,example_scenario,priority,business_unit_id,occurrence_count) VALUES($1,$2,$3,$4,$5,$6,'medium',$7,1) RETURNING id",[name,department,objective,'AI connector has no verified executable adapter for this business action','Implement a validated, audited business workflow with owner-controlled permissions',objective,businessUnitId]);gapId=created.rows[0].id;}
  await c.query("INSERT INTO public.business_gap_incidents(gap_id,business_unit_id,incident_summary,original_intent_summary,failure_classification,source_provider) VALUES($1,$2,$3,$4,'capability_missing','openai_chatgpt')",[gapId,businessUnitId,name,objective]);
  return {recorded:true,requirementId:gapId,businessTitle:name};
 });
}
module.exports={recordOwnerGap,ALLOWED,normalize};

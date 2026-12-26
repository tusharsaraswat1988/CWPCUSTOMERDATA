'use strict';
const {createHash}=require('node:crypto');
const {beginApproval,finishApproval}=require('./aiActionApproval');
const {actionDigest,equalDigest}=require('./aiApprovalPolicy');
const {relyingParty}=require('./aiPasskeyVerifier');
function identity(auth){
 if(!auth?.token||!auth.actor?.adminId)throw new Error('Owner session required');
 return {ownerId:auth.actor.adminId,sessionHash:createHash('sha256').update(auth.token).digest('hex')};
}
async function reviewProposal(db,auth,operationId){
 const {ownerId}=identity(auth);
 const r=await db.query("SELECT p.action_payload,p.action_digest,o.business_summary,o.risk_level,o.status,o.capability_key,s.locked,EXISTS(SELECT 1 FROM public.ai_owner_credentials k WHERE k.owner_id=p.owner_id AND k.revoked_at IS NULL) AS has_key FROM public.ai_action_proposals p JOIN public.ai_operation_requests o ON o.id=p.operation_id JOIN public.admin_users u ON u.id=p.owner_id CROSS JOIN public.ai_owner_security_policy s WHERE p.operation_id=$1 AND p.owner_id=$2 AND o.status IN ('pending_approval','approved') AND u.is_active=TRUE AND u.role='superadmin' AND s.singleton=TRUE",[operationId,ownerId]);
 const p=r.rows[0];
 if(!p||!equalDigest(actionDigest(p.action_payload),p.action_digest))throw new Error('Proposal unavailable');
 // Only a separately validated display snapshot may be exposed, never raw action parameters.
 const review=p.action_payload.review;
 if(!review||typeof review.summary!=='string'||!Array.isArray(review.changes)||review.changes.length>30||review.changes.some(x=>!x||typeof x.label!=='string'||typeof x.value!=='string'))throw new Error('Review unavailable');
 let configured=false;try{relyingParty(process.env.AI_OWNER_ORIGIN);configured=true;}catch{}
 return {summary:review.summary,changes:review.changes.map(x=>({label:x.label,value:x.value})),risk:p.risk_level,status:p.status,executionEnabled:p.status==='approved'&&p.locked===false&&process.env.AI_CRM_EXECUTION_ENABLED==='true'&&(['crm.customers.create','crm.leads.create'].includes(p.capability_key)||(process.env.AI_CRM_MUTATIONS_ENABLED==='true'&&Object.hasOwn(require('./aiCrmMutations').KINDS,p.capability_key))),approvalEnabled:p.status!=='approved'&&configured&&p.has_key&&p.locked===false&&process.env.AI_APPROVAL_UI_ENABLED==='true'};
}
async function approvalAction(db,auth,operationId,stage,body){
 if(process.env.AI_APPROVAL_UI_ENABLED!=='true')throw new Error('Approval disabled');
 const who=identity(auth),origin=relyingParty(process.env.AI_OWNER_ORIGIN).origin;
 const review=await reviewProposal(db,auth,operationId);
 if(!review.approvalEnabled)throw new Error('Approval unavailable');
 if(stage==='start')return beginApproval(db,{...who,operationId},origin);
 return finishApproval(db,{...who,operationId,challenge:body.challenge,response:body.response},origin);
}
module.exports={reviewProposal,approvalAction};

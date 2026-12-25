'use strict';
const assert=require('node:assert/strict');
const {reviewProposal,approvalAction}=require('../services/aiApprovalEndpoint');
const {actionDigest}=require('../services/aiApprovalPolicy');
(async()=>{
 const auth={token:'test-session',actor:{adminId:'owner'}};
 const payload={secret:'never return',review:{summary:'Record payment',changes:[{label:'Amount',value:'500'}]}};
 const db={query:async(sql,args)=>{assert.deepEqual(args,['operation','owner']);return {rows:[{action_payload:payload,action_digest:actionDigest(payload),locked:true,has_key:true,risk_level:'high'}]};}};
 const r=await reviewProposal(db,auth,'operation');
 assert.equal(r.approvalEnabled,false);assert.equal(r.changes[0].value,'500');assert.equal(JSON.stringify(r).includes('never return'),false);
 await assert.rejects(reviewProposal(db,{},'operation'),/session required/);
 await assert.rejects(approvalAction(db,auth,'operation','start',{}));
 console.log('PASS approval review owner binding, redaction and default lock');
})().catch(e=>{console.error(e);process.exitCode=1});

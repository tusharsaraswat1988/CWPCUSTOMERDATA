'use strict';
const assert=require('node:assert/strict');
const {customerRecordSummary}=require('../services/aiBusinessRead');
const {rejectProposal,expireApproval}=require('../services/aiApprovalLifecycle');
(async()=>{
 const result=await customerRecordSummary({query:async sql=>{assert.match(sql,/COUNT\(c.id\)/);return {rows:[{business_unit:'Test',record_count:3}]}}});
 assert.equal(result.externalAccessEnabled,false);assert.equal(result.rows[0].record_count,3);
 const db={withTransaction:async fn=>fn({query:async sql=>({rows:sql.startsWith('SELECT')?[{security_epoch:1}]:[]})})};
 await assert.rejects(rejectProposal(db,'owner','operation'),/unavailable/);
 await assert.rejects(expireApproval(db,'owner','operation'),/unavailable/);
 console.log('PASS read-only preview and approval lifecycle rejection guards');
})().catch(e=>{console.error(e);process.exitCode=1});

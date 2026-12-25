'use strict';
const {boundedLimit}=require('./aiGovernanceService');
async function securityHistory(db,ownerId,limit){
 if(typeof ownerId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ownerId))throw new TypeError('Owner required');
 const result=await db.query('SELECT id,event_kind,business_description,recorded_at FROM public.ai_owner_security_events WHERE owner_id=$1 ORDER BY recorded_at DESC,id DESC LIMIT $2',[ownerId,boundedLimit(limit)]);
 return {events:result.rows,limit:boundedLimit(limit)};
}
module.exports={securityHistory};

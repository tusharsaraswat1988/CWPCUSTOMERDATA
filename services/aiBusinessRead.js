'use strict';
// Owner-only internal preview; not an external agent endpoint.
async function customerRecordSummary(db){
 const r=await db.query(`SELECT b.id AS business_unit_id,b.name AS business_unit,COUNT(c.id)::integer AS record_count FROM public.business_units b LEFT JOIN public.customers c ON c.business_unit_id=b.id GROUP BY b.id,b.name ORDER BY b.name,b.id`);
 return {title:'Customer and lead records by business unit',definition:'Counts all CRM customer-table records assigned to each business unit, including leads; not a count of active paying customers.',rows:r.rows,asOf:new Date().toISOString(),externalAccessEnabled:false};
}
module.exports={customerRecordSummary};

'use strict';
const {createContractsPgRepo}=require('../db/repositories/contractsPgRepo');
const cal=require('./cycleCalendarService');
const err=(message,code)=>Object.assign(new Error(message),{statusCode:409,code});
/** A fresh DCC sale gets one canonical contract in the existing booking transaction. */
async function linkNewDccBooking({db,client,booking,snapshot,pricingSnapshot,frequency,autoRenew=true,actor='admin',location=null}) {
 const customer=(await client.query('SELECT id,business_unit_id,city_id,zone_id FROM public.customers WHERE id=$1 AND deleted_at IS NULL',[booking.customer_id])).rows[0];
 const asset=(await client.query('SELECT id,customer_id,location_id FROM public.vehicles WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL',[booking.vehicle_id])).rows[0];
 if(!customer?.business_unit_id || String(customer.business_unit_id)!==String(booking.business_unit_id) || !asset || String(asset.customer_id)!==String(customer.id)) throw err('DCC booking customer/vehicle business scope mismatch','DCC_BOOKING_SCOPE_MISMATCH');
 if(!snapshot?.id || (booking.package_id && !snapshot.package_version_id)) throw err('DCC requires a published catalogue version and purchase snapshot','DCC_PUBLISHED_PACKAGE_REQUIRED');
 const lifecycle=createContractsPgRepo({db});
 const start=cal.toIstDateStr(booking.start_date),end=cal.toIstDateStr(booking.end_date);
 const monthlyBounds=cal.computeCycleBounds(start,1);
 if (booking.package_id && autoRenew!==false && end!==monthlyBounds.endDate) throw err('Auto-renew DCC must use an exact monthly cycle; correct the validity period or disable automatic renewal','DCC_RENEWAL_PERIOD_MISMATCH');
 const serviceFrequency=String(frequency||'').toLowerCase()==='alternate'?'alternate':'daily';
 const created=await lifecycle.createContract({contractNumber:`CNT-DCC-${booking.id}`,contractType:'dcc',status:'draft',customerId:booking.customer_id,assetType:'vehicle',assetId:booking.vehicle_id,businessUnitId:customer.business_unit_id,cityId:location?.city_id||customer.city_id||null,zoneId:customer.zone_id||null,packageId:booking.package_id,serviceId:booking.service_id,catalogueVersionId:snapshot.package_version_id,purchaseSnapshotId:snapshot.id,commercialSnapshot:pricingSnapshot,startDate:start,endDate:end,firstBookingDate:start,billingFrequency:'monthly',serviceFrequency,assignedStaffId:booking.assigned_dcc_staff_id,autoRenew:Boolean(booking.package_id)&&autoRenew!==false,idempotencyKey:`dcc-booking:${booking.id}`,actor},client);
 // Link before activation so the canonical guard recognizes the same purchase.
 await client.query('UPDATE public.bookings SET contract_id=$2,frequency=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$1',[booking.id,created.contract.id,serviceFrequency]);
 const activation=await lifecycle.activateContract({contractId:created.contract.id,entitlementQuantity:26,actor,idempotencyKey:`dcc-booking-activate:${booking.id}`},client);
 return activation;
}
module.exports={linkNewDccBooking};

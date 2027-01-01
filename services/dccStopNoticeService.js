'use strict';
const calendar=require('./cycleCalendarService');
const schedule=require('./workforceScheduleResolver');
const { DCC_BOOKING }=require('./dccCancellationImpactService');
const err=(message,code,statusCode=409)=>Object.assign(new Error(message),{code,statusCode});
const ymd=d=>calendar.toIstDateStr(d);

// Capture before route removal. Retain the permanent worker, plus any cover assigned on the stop date.
async function captureStopNotices(client,{sourceType,sourceId,routeStopIds,effectiveDate,reasonType='cancelled'}){
  if(!routeStopIds?.length)return 0;
  const result=await client.query(`
   INSERT INTO public.dcc_stop_notices(source_type,source_id,business_unit_id,city_id,route_id,route_stop_id,staff_id,customer_id,vehicle_id,sequence_order,customer_name,registration_no,reason_type,effective_date)
   SELECT $1,$2,COALESCE(r.business_unit_id,c.business_unit_id),r.city_id,r.id,rs.id,rec.staff_id,v.customer_id,v.id,rs.sequence_order,COALESCE(c.name,''),COALESCE(v.registration_no,''),$4,$5::date
   FROM public.route_stops rs JOIN public.routes r ON r.id=rs.route_id
   JOIN public.vehicles v ON v.id=rs.vehicle_id JOIN public.customers c ON c.id=v.customer_id
   CROSS JOIN LATERAL (
     SELECT COALESCE(r.staff_id,r.assigned_staff_id) AS staff_id
     UNION SELECT a.cover_staff_id FROM public.route_temp_assignments a
       WHERE a.route_id=r.id AND a.is_active AND a.start_date<=$5::date AND a.end_date>=$5::date
   ) rec
   WHERE rs.id=ANY($3::uuid[]) AND rec.staff_id IS NOT NULL
   ON CONFLICT(source_type,source_id,route_stop_id,staff_id) DO NOTHING RETURNING id`,[sourceType,sourceId,routeStopIds,reasonType,effectiveDate]);
  return result.rowCount||0;
}

// No calendar-day counter. Schedule and approved leave changes are respected; acknowledge does not shorten display.
function workingDayNumber(start,today,schedules,substitutions,leaves){
  if(today<start)return 0;
  let num=0;
  for(let d=start;d<=today;d=calendar.addDaysIst(d,1)){
    const off=schedule.resolveWeeklyOffOnDate(schedules,substitutions,d).isWeeklyOff;
    const leave=leaves.some(l=>ymd(l.start_date)<=d&&ymd(l.end_date)>=d);
    if(!off&&!leave)num++;
    if(d===today)return off||leave?0:num;
    if(num>=3)return 4;
  }
  return 0;
}
async function listStaffStopNotices(client,staffId,today=calendar.toIstDateStr()){
  // For deployment compatibility, reads are no-op before the migration; mutations are transactional.
  const ready=(await client.query("SELECT to_regclass('public.dcc_stop_notices') IS NOT NULL AS ready")).rows[0]?.ready;
  if(!ready)return [];
  const rows=(await client.query(`
   SELECT n.*,a.acknowledged_at
   FROM public.dcc_stop_notices n
   LEFT JOIN public.dcc_stop_notice_acknowledgements a ON a.notice_id=n.id AND a.acknowledged_on=$2::date
   WHERE n.staff_id=$1 AND n.effective_date<=$2::date
   AND NOT EXISTS (SELECT 1 FROM public.contracts co WHERE co.asset_id=n.vehicle_id AND co.customer_id=n.customer_id
      AND co.contract_type='dcc' AND co.status='active' AND co.start_date<=$2::date AND co.end_date>=$2::date)
   AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.vehicle_id=n.vehicle_id AND b.customer_id=n.customer_id
      AND b.contract_id IS NULL AND b.status='active' AND b.start_date<=$2::date AND (b.end_date IS NULL OR b.end_date>=$2::date) AND ${DCC_BOOKING})
   ORDER BY n.sequence_order,n.created_at DESC`,[staffId,today])).rows;
  if(!rows.length)return [];
  const earliest=rows.map(n=>ymd(n.effective_date)).sort()[0];
  const {schedules,substitutions}=await schedule.loadWeeklyOffForRange(client,staffId,earliest,today);
  const leaves=(await client.query("SELECT start_date,end_date FROM public.leave_requests WHERE staff_id=$1 AND status='approved' AND start_date<=$2::date AND end_date>=$3::date",[staffId,today,earliest])).rows;
  const seen=new Set(),out=[];
  for(const n of rows){
    const day=workingDayNumber(ymd(n.effective_date),today,schedules,substitutions,leaves);
    if(day<1||day>3||seen.has(String(n.vehicle_id)))continue;
    seen.add(String(n.vehicle_id));
    out.push({id:n.id,vehicleId:n.vehicle_id,customerName:n.customer_name,vehicle:n.registration_no,sequenceOrder:Number(n.sequence_order),reasonType:n.reason_type,dayNumber:day,serviceDate:today,acknowledged:Boolean(n.acknowledged_at)});
  }
  return out;
}
async function acknowledgeStopNotice(client,{staffId,noticeId,expectedDate,today=calendar.toIstDateStr()}){
  if(expectedDate!==today)throw err('Refresh today’s route before acknowledging','STOP_NOTICE_DATE_CHANGED');
  const active=(await listStaffStopNotices(client,staffId,today)).find(n=>String(n.id)===String(noticeId));
  if(!active)throw err('Warning is not assigned to you or is no longer active','STOP_NOTICE_NOT_AVAILABLE',404);
  await client.query('INSERT INTO public.dcc_stop_notice_acknowledgements(notice_id,acknowledged_on) VALUES($1,$2::date) ON CONFLICT DO NOTHING',[noticeId,today]);
  return {...active,acknowledged:true};
}
async function historyForSource(client,sourceType,sourceId){
  return (await client.query(`SELECT n.id,n.staff_id,s.name AS staff_name,n.registration_no,n.customer_name,n.effective_date,n.reason_type,
    COALESCE(jsonb_agg(jsonb_build_object('date',a.acknowledged_on,'at',a.acknowledged_at) ORDER BY a.acknowledged_on) FILTER(WHERE a.notice_id IS NOT NULL),'[]'::jsonb) AS acknowledgements
    FROM public.dcc_stop_notices n LEFT JOIN public.staff s ON s.id=n.staff_id
    LEFT JOIN public.dcc_stop_notice_acknowledgements a ON a.notice_id=n.id
    WHERE n.source_type=$1 AND n.source_id=$2 GROUP BY n.id,s.name ORDER BY n.created_at,n.staff_id`,[sourceType,sourceId])).rows;
}
module.exports={captureStopNotices,workingDayNumber,listStaffStopNotices,acknowledgeStopNotice,historyForSource};

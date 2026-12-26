// Staff presentation only: never infer payroll classification from punches.
export function getPunchAction({known, checkedIn, checkedOut, pendingCheckin, pendingCheckout, failedPunch, awaitingConfirmation}) {
  if (!known || pendingCheckin || pendingCheckout || failedPunch || awaitingConfirmation || checkedOut) return null;
  return checkedIn ? 'checkout' : 'checkin';
}
export function attendanceCategory(day) {
  if (day.isFuture && day.category === 'remaining') return 'remaining';
  if (day.category === 'present' && day.halfDay) return 'half';
  if (day.category === 'today_pending') return day.checkinAt ? 'today_pending' : 'today_not_started';
  const allowed = ['present','half','absent','weekly_off','paid_leave','unpaid_leave','holiday','training','remaining','missing_punch','pending_verification','rejected','shift_unconfigured','outside_employment'];
  return allowed.includes(day.category) ? day.category : 'unknown';
}
/** @returns {Record<string, number> & { unresolved: number }} */
export function summarizeAttendance(days) {
  const counts = {};
  for (const day of days) {
    const k=attendanceCategory(day);
    counts[k]=(counts[k]||0)+1;
  }
  const unresolved=['missing_punch','pending_verification','shift_unconfigured','unknown','rejected'].reduce((n,k)=>n+(counts[k]||0),0);
  return {...counts, unresolved};
}

export function inclusiveLeaveDays(from,to) {
  function parse(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return NaN;const n=Date.parse(v+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===v?n:NaN;}
  const a=parse(from),b=parse(to);
  return Number.isFinite(a)&&Number.isFinite(b)&&b>=a?Math.round((b-a)/86400000)+1:0;
}

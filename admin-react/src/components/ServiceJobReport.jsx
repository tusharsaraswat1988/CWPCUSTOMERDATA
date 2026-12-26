import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { useAuth } from '../lib/authContext';
import { restRequest, formatIstDateTime } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { StatusBadge } from './ui';

const present = v => v !== null && v !== undefined && v !== '';
const dateTime = v => present(v) ? formatIstDateTime(v, { includeSeconds: true }) : 'Not recorded';
const dateOnly = v => present(v) ? formatIstDateDisplay(v) : 'Not recorded';
function duration(start, end) {
  if (!start || !end) return 'Not available';
  const seconds = Math.floor((Date.parse(end) - Date.parse(start)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return 'Invalid timestamps';
  return [Math.floor(seconds / 3600) ? Math.floor(seconds / 3600) + 'h' : '', Math.floor(seconds % 3600 / 60) + 'm', seconds % 60 + 's'].filter(Boolean).join(' ');
}
function photos(array, legacy) {
  return [...new Set([...(Array.isArray(array) ? array : []), legacy].filter(v => typeof v === 'string' && /^https?:\/\//i.test(v)))];
}
function Section({title, children}) {
  return <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"><h3 className="text-sm font-semibold text-slate-900">{title}</h3>{children}</section>;
}
function Field({label, children}) {
  return <div className="min-w-0"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 font-medium text-slate-900 break-words">{children}</div></div>;
}
function Gps({job, prefix, label}) {
  const lat = job[prefix + '_gps_lat'], lng = job[prefix + '_gps_lng'];
  const valid = present(lat) && present(lng) && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180;
  const verified = job[prefix + '_gps_verified'];
  const accuracy = job[prefix + '_gps_accuracy'], distance = job[prefix + '_gps_distance_meters'];
  return <div className="rounded-lg bg-slate-50 p-3 space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{label}</strong><StatusBadge label={verified === true ? 'GPS verified' : verified === false ? 'GPS not verified' : 'GPS not recorded'} tone={verified === true ? 'success' : verified === false ? 'warning' : 'neutral'}/></div>{valid ? <a className="text-blue-700 underline break-all" href={'https://www.google.com/maps?q=' + encodeURIComponent(lat + ',' + lng)} target="_blank" rel="noopener noreferrer">View recorded location</a> : <p className="text-slate-500">Coordinates not recorded</p>}<div className="text-slate-600">Accuracy: {present(accuracy) ? accuracy + ' m' : 'Not recorded'} · Distance from service site: {present(distance) ? distance + ' m' : 'Not recorded'}</div></div>;
}
export function ServiceJobReport({job: selectedJob, status, overdue}) {
  const {hasPermission} = useAuth();
  const canRead = hasPermission('crm.customers.read');
  const report = useQuery({queryKey:['service-job-report',selectedJob.id],queryFn:({signal})=>restRequest('/api/v1/bookings/special-jobs/'+encodeURIComponent(selectedJob.id)+'/report',{signal}),enabled:Boolean(selectedJob.id),staleTime:0,refetchOnMount:'always'});
  const data = report.data;
  const job = data?.job || selectedJob;
  const packageAccounts = data?.accounts || [];
  const account = packageAccounts.find(a=>String(a.id)===String(data?.accountId));
  const booking = data?.booking;
  const linked = packageAccounts.length > 0;
  const before = photos(job.before_photos ?? job.beforePhotos, job.before_photo_url);
  const after = photos(job.after_photos ?? job.afterPhotos, job.after_photo_url);
  const service = job.service_name_snapshot || job.service_name || job.service_category || 'Not recorded';
  const addrSnap = job.address_snapshot && typeof job.address_snapshot === 'object' ? job.address_snapshot : null;
  const scheduledAddress = addrSnap?.addressText || job.address_text || job.address || job.location_label || 'Not recorded';
  const snapshotHasCoords = addrSnap && present(addrSnap.latitude) && present(addrSnap.longitude);
  const actualSeconds = (job.started_at && job.completed_at) ? Math.floor((Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000) : null;
  const plannedDeltaMin = (present(job.duration_minutes) && actualSeconds !== null && actualSeconds >= 0)
    ? Math.round(actualSeconds / 60 - Number(job.duration_minutes))
    : null;
  const prettyEntitlementKind = (k) => k ? String(k).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Service visit';
  return <div className="space-y-3 text-sm">
    {report.isLoading && <p role="status" className="text-slate-500">Loading authoritative job report...</p>}
    {report.isError && <div role="alert" className="rounded-lg border border-amber-300 p-3">Job report could not be loaded. Showing selected list record only. <button className="underline" onClick={()=>report.refetch()}>Retry</button></div>}
    {job.mismatch_exception_type && <div role="alert" className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-amber-900"><strong>Site mismatch reported:</strong> {String(job.mismatch_exception_type).replace(/_/g, ' ')}{job.mismatch_exception_notes ? ' — ' + job.mismatch_exception_notes : ''}</div>}
    <Section title="Job overview">
      <div className="flex flex-wrap items-center gap-2"><StatusBadge label={status.label} tone={status.tone} dot/>{overdue && <StatusBadge label="Overdue" tone="danger"/>}</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Customer">{job.customer_name || 'Not recorded'} {job.customer_code && <span className="text-xs text-slate-500">({job.customer_code})</span>}</Field>
        <Field label="Vehicle / asset">{[job.registration_no,job.car_model,job.car_color].filter(Boolean).join(' · ') || (present(job.panel_count) ? job.panel_count + ' solar panels' : 'Not recorded')}</Field>
        <Field label={addrSnap ? 'Scheduled address (snapshot)' : 'Service location'}>{scheduledAddress}{!addrSnap && <div className="text-[11px] font-normal text-amber-700 mt-0.5">Incomplete historical location snapshot — showing current reference</div>}{snapshotHasCoords && <a className="block text-[11px] font-normal text-blue-700 underline mt-0.5" href={'https://www.google.com/maps?q=' + encodeURIComponent(addrSnap.latitude + ',' + addrSnap.longitude)} target="_blank" rel="noopener noreferrer">Open booked map pin</a>}</Field>
        <Field label="Assigned staff">{job.assigned_staff_name || 'Unassigned'}</Field>
      </div>
      {canRead && job.customer_id && <Link href={'/customers?customerId='+encodeURIComponent(job.customer_id)+'&tab=overview'} className="text-blue-700 underline text-xs">Open customer profile and account</Link>}
    </Section>
    <Section title="Booking & scheduled work">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Booked service">{service}</Field>
        <Field label="Booking / package">{booking?.package_name || booking?.service_name || (job.booking_id ? report.isError ? 'Booking could not be loaded' : report.isLoading ? 'Loading booking…' : 'Linked booking' : 'No booking reference recorded')}</Field>
        <Field label="Scheduled date">{dateOnly(job.scheduled_date)}</Field>
        <Field label="Scheduled time">{job.scheduled_time ? formatIstTime(job.scheduled_time,{includeSeconds:false}) : 'Flexible'}</Field>
        <Field label="Planned duration">{present(job.duration_minutes) ? job.duration_minutes+' min' : 'Not recorded'}</Field>
      </div>
    </Section>
    <Section title="Actual execution">
      <div className="rounded-lg bg-slate-50 p-3 flex flex-wrap items-end justify-between gap-2"><div><div className="text-xs text-slate-500">Actual work duration (start to finish)</div><div className="text-xl font-semibold text-slate-900 tabular-nums">{duration(job.started_at,job.completed_at)}</div></div>{plannedDeltaMin !== null && <span className={`text-xs font-medium ${plannedDeltaMin > 15 ? 'text-amber-700' : 'text-slate-600'}`}>{plannedDeltaMin > 0 ? `+${plannedDeltaMin}m vs plan` : plannedDeltaMin < 0 ? `${plannedDeltaMin}m vs plan` : 'On plan'}</span>}</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Started (IST)">{dateTime(job.started_at)}</Field>
        <Field label="Completed (IST)">{dateTime(job.completed_at)}</Field>
        <Field label="Recorded job service">{service}</Field>
        <Field label="Verified (IST)">{dateTime(job.verified_at)}</Field>
        {job.verified_by && <Field label="Verified by">{job.verified_by === 'auto_verify' ? 'Automatic verification' : job.verified_by}</Field>}
      </div>
      {job.notes && <Field label="Job notes">{job.notes}</Field>}{data?.review?.flags?.length > 0 && <div className="rounded-lg border border-amber-300 p-3"><strong>Review required</strong>{data.review.flags.map(flag=><p key={flag} className="mt-1 text-xs">{flag}</p>)}</div>}
    </Section>
    <Section title="Photo evidence">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{[['Before service',before],['After service',after]].map(([label,items])=><div key={label} className="space-y-2"><h4 className="font-medium">{label} ({items.length})</h4>{items.length ? <div className="grid grid-cols-2 gap-2">{items.map((url,i)=><a key={url} href={url} target="_blank" rel="noopener noreferrer" aria-label={label+' photo '+(i+1)}><img src={url} loading="lazy" alt={label+' '+(i+1)} className="w-full aspect-square object-cover rounded-lg border border-slate-200"/></a>)}</div> : <p className="rounded-lg bg-slate-50 p-3 text-slate-500">No photo recorded</p>}</div>)}</div>
    </Section>
    <Section title="GPS & location evidence"><Gps job={job} prefix="start" label="Start location"/><Gps job={job} prefix="complete" label="Completion location"/></Section>
    <Section title="Work checklist & verification history"><Field label="Recorded checklist results">{job.checklist_results && Object.keys(job.checklist_results).length ? <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(job.checklist_results,null,2)}</pre> : "No checklist results recorded"}</Field>{data?.audit?.length ? <div className="space-y-2">{data.audit.map(e=><div key={e.id} className="rounded-lg border border-slate-200 p-2"><strong>{e.action.replace(/_/g," ")}</strong><p className="text-xs text-slate-500">{dateTime(e.created_at)} · {e.changed_by}</p>{(e.override_reason || e.reason) && <p>{e.override_reason || e.reason}</p>}{e.customer_confirmed != null && <p>Customer confirmed: {e.customer_confirmed === "true" ? "Yes" : "No"}</p>}{e.notes && <p>{e.notes}</p>}</div>)}</div> : <p className="text-slate-500">No audit history available</p>}</Section><Section title="Linked package & service balance">
      {report.isLoading ? <p>Loading package balance...</p> : report.isError ? <p>Package balance could not be loaded.</p> : !canRead || data?.packageRestricted ? <p>Package details restricted by permissions.</p> : !linked ? <p className="text-slate-600">{data?.linkage === "conflicting" ? "Conflicting entitlement linkage. Review required." : data?.linkage === "legacy_unresolved" ? "Legacy booking could not be linked to a canonical entitlement." : "No linked package recorded."}</p> : <>
        <div><strong>{packageAccounts[0].snapshot_package_name || packageAccounts[0].package_name || 'Linked service purchase'}</strong><div className="text-xs text-slate-500">{packageAccounts[0].sale_reference || ''} · Current balance, not historical balance at completion</div></div>
        {!account && <p className="text-amber-700">Specific service entitlement could not be resolved.</p>}{data?.linkage === "ledger_resolved" && <p className="text-xs">Link resolved from job ledger evidence.</p>}{data?.ledger?.afterCompletion ? <div className="rounded-lg bg-slate-50 p-3"><Field label="Available balance immediately after this job">{data.ledger.afterCompletion.available}</Field><p className="text-xs">Ledger recorded: {dateTime(data.ledger.afterCompletion.recordedAt)}</p></div> : <p className="text-xs text-slate-500">Historical balance not established from job ledger.</p>}
        {packageAccounts.map(a=><div key={a.id} className="rounded-lg border border-slate-200 p-3 space-y-2"><div className="flex flex-wrap gap-2 justify-between"><strong>{a.service_name || prettyEntitlementKind(a.entitlement_kind)}</strong>{account?.id===a.id && <StatusBadge label="Linked to this job" tone="info"/>}</div><div className="text-xs text-slate-500">{dateOnly(a.valid_from)} – {dateOnly(a.valid_to)} · {String(a.status || '').replace(/_/g, ' ')}</div><div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{[['Purchased',a.purchased_qty],['Used',a.consumed_qty],['Reserved',a.reserved_qty],['Available',a.remaining_qty]].map(([label,value])=><Field key={label} label={label}>{present(value) ? value : 'Not recorded'}</Field>)}</div>{[['Adjustments',a.adjusted_qty],['Expired',a.expired_qty],['Refunded',a.refunded_qty]].filter(([,v])=>Number(v)!==0 && present(v)).map(([l,v])=><span className="text-xs mr-3" key={l}>{l}: {v}</span>)}</div>)}
      </>}
    </Section>
  </div>;
}

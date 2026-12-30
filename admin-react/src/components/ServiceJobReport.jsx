import React, { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { formatCurrency, restRequest } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstDateTime } from '../lib/dateTime';
import { formatBusinessStatus, getDomainStatusMeta } from '../lib/businessLanguage';
import { useAuth } from '../lib/authContext';
import { AppIcon, Button, Dialog, StatusBadge, statusToneFor } from './ui';

const hasValue = (v) => v !== null && v !== undefined && v !== '';
const formatDateTime = (v) => (hasValue(v) ? formatIstDateTime(v, { includeSeconds: true }) : 'Not recorded');
const formatDateOnly = (v) => (hasValue(v) ? formatIstDateDisplay(v) : 'Not recorded');

function normalizePhotoUrls(list, single) {
  const raw = Array.isArray(list) ? list : list ? [list] : single ? [single] : [];
  return raw
    .map((x) => (typeof x === 'string' ? x : x && (x.url || x.src || x.path || '')))
    .filter(Boolean);
}

function formatDuration(startedAt, completedAt, elapsedSecondsFallback = null) {
  const start = hasValue(startedAt) ? Date.parse(startedAt) : NaN;
  const end = hasValue(completedAt) ? Date.parse(completedAt) : NaN;
  const sec =
    Number.isFinite(start) && Number.isFinite(end) && end >= start
      ? Math.floor((end - start) / 1000)
      : Number.isFinite(Number(elapsedSecondsFallback))
        ? Math.floor(Number(elapsedSecondsFallback))
        : null;
  if (sec === null) return 'Not recorded';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  return hrs > 0 ? `${hrs}h ${mins}m ${remSec}s` : `${mins}m ${remSec}s`;
}

function formatAuditAction(action) {
  const raw = String(action || '').trim();
  if (!raw) return 'Update recorded';
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function parseChecklistEntries(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item, idx) => {
      if (typeof item === 'string') return { label: item, done: true, detail: '' };
      if (item && typeof item === 'object') {
        const label = item.label || item.name || item.title || item.step || `Step ${idx + 1}`;
        const done =
          item.checked !== undefined
            ? Boolean(item.checked)
            : item.done !== undefined
              ? Boolean(item.done)
              : item.completed !== undefined
                ? Boolean(item.completed)
                : item.status
                  ? !['pending', 'skipped', 'failed', 'false', 'no'].includes(String(item.status).toLowerCase())
                  : true;
        const detail = item.notes || item.note || item.value || '';
        return { label, done, detail: typeof detail === 'object' ? '' : String(detail || '') };
      }
      return { label: String(item), done: true, detail: '' };
    });
  }
  if (typeof raw === 'object') {
    return Object.entries(raw).map(([key, val]) => {
      const label = String(key).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      if (typeof val === 'boolean') return { label, done: val, detail: val ? 'Completed' : 'Not marked' };
      if (val && typeof val === 'object') {
        const done = val.checked ?? val.done ?? val.completed ?? true;
        const note = val.note || val.notes || val.status || '';
        return { label, done: Boolean(done), detail: String(note || '') };
      }
      return { label, done: Boolean(val), detail: hasValue(val) ? String(val) : '' };
    });
  }
  return [{ label: String(raw), done: true, detail: '' }];
}

function ReportSection({ code, title, subtitle, badge, children }) {
  return (
    <section className="cwp-print-section rounded-xl border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cwp-border)]">
        <div className="flex items-center gap-2 min-w-0">
          {code ? (
            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-[var(--cwp-status-info-bg)] text-[var(--cwp-status-info-ink)] border border-[var(--cwp-status-info-border)] shrink-0">
              {code}
            </span>
          ) : null}
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[var(--cwp-ink)] leading-snug">{title}</h3>
            {subtitle ? <p className="text-[11px] text-slate-500">{subtitle}</p> : null}
          </div>
        </div>
        {badge}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium text-slate-500">{label}</div>
      <div className="mt-0.5 text-xs sm:text-sm font-medium text-[var(--cwp-ink)] break-words">{children}</div>
    </div>
  );
}

function GpsEvidenceCard({ gps, legacyJob, prefix, label }) {
  const lat = gps?.lat ?? legacyJob?.[`${prefix}_gps_lat`];
  const lng = gps?.lng ?? legacyJob?.[`${prefix}_gps_lng`];
  const verified = gps?.verified !== undefined ? gps.verified : legacyJob?.[`${prefix}_gps_verified`];
  const accuracy = gps?.accuracy ?? legacyJob?.[`${prefix}_gps_accuracy`];
  const distance = gps?.distanceMeters ?? legacyJob?.[`${prefix}_gps_distance_meters`];

  const valid =
    hasValue(lat) &&
    hasValue(lng) &&
    Number.isFinite(Number(lat)) &&
    Number.isFinite(Number(lng)) &&
    Math.abs(Number(lat)) <= 90 &&
    Math.abs(Number(lng)) <= 180;

  // Never show verified solely because coordinates exist; honor backend verification explicitly.
  const badgeLabel = verified === true ? 'GPS verified' : verified === false ? 'GPS unverified' : 'GPS not verified';
  const badgeTone = verified === true ? 'success' : verified === false ? 'warning' : 'neutral';

  return (
    <div className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-[var(--cwp-ink)] inline-flex items-center gap-1.5">
          <AppIcon name="my_location" size={14} className="text-slate-500" />
          {label}
        </span>
        <StatusBadge label={badgeLabel} tone={badgeTone} dot />
      </div>
      {valid ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 tabular-nums">
            {Number(lat).toFixed(5)}, {Number(lng).toFixed(5)}
          </span>
          <a
            href={`https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline print:hidden"
          >
            <AppIcon name="map" size={14} />
            Open Map
          </a>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Coordinates not recorded</p>
      )}
      <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
        <span>Accuracy: {hasValue(accuracy) ? `${Math.round(Number(accuracy))} m` : 'Not recorded'}</span>
        <span>Distance from site: {hasValue(distance) ? `${Math.round(Number(distance))} m` : 'Not recorded'}</span>
      </div>
    </div>
  );
}

export function ServiceJobReport({ job: selectedJob, status, overdue }) {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('crm.customers.read');
  const [lightboxIndex, setLightboxIndex] = useState(null);

  const report = useQuery({
    queryKey: ['job-report', selectedJob?.id],
    queryFn: () => restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(selectedJob.id)}/report`),
    enabled: Boolean(selectedJob?.id),
    staleTime: 20_000,
  });

  const data = report.data;
  const job = data?.job || selectedJob || {};
  const purchased = data?.purchasedService || null;
  const scheduled = data?.scheduledService || null;
  const actual = data?.actualExecution || null;
  const entitlementSummary = useMemo(
    () => (Array.isArray(data?.entitlementSummary) ? data.entitlementSummary : []),
    [data?.entitlementSummary]
  );
  const accounts = useMemo(() => (Array.isArray(data?.accounts) ? data.accounts : []), [data?.accounts]);
  const linkedAccountId = data?.accountId || null;

  const evidenceSummary = data?.evidenceSummary || null;
  const evidenceRecords = useMemo(
    () => (Array.isArray(data?.evidenceRecords) ? data.evidenceRecords : []),
    [data?.evidenceRecords]
  );
  const evidenceTone =
    evidenceSummary?.status === 'checks_passed'
      ? 'success'
      : evidenceSummary?.status === 'suspicious_evidence' || evidenceSummary?.status === 'rejected_evidence'
      ? 'danger'
      : evidenceSummary?.status === 'location_unverified' || evidenceSummary?.status === 'offline_evidence'
      ? 'warning'
      : 'neutral';

  const beforePhotos = normalizePhotoUrls(actual?.beforePhotos ?? job.before_photos ?? job.beforePhotos, job.before_photo_url);
  const afterPhotos = normalizePhotoUrls(actual?.afterPhotos ?? job.after_photos ?? job.afterPhotos, job.after_photo_url);
  const galleryItems = useMemo(
    () => [
      ...beforePhotos.map((url, idx) => ({ url, phase: 'Before Service', caption: `Before photo ${idx + 1}`, tone: 'neutral' })),
      ...afterPhotos.map((url, idx) => ({ url, phase: 'After Service', caption: `After photo ${idx + 1}`, tone: 'success' })),
    ],
    [beforePhotos, afterPhotos]
  );

  const serviceName = actual?.serviceName || job.service_name_snapshot || job.service_name || job.service_category || 'Service visit';
  const addrSnap = job.address_snapshot && typeof job.address_snapshot === 'object' ? job.address_snapshot : null;
  const addressText = scheduled?.addressText || addrSnap?.addressText || job.address_text || job.location_address || 'Not recorded';
  const locationLabel = scheduled?.locationLabel || job.location_label || addrSnap?.label || 'Service location';
  const scheduledStaff = scheduled?.assignedStaffName || job.assigned_staff_name || job.staff_name || 'Unassigned';
  const performingStaff = actual?.staffName || scheduledStaff;

  const startedAt = actual?.startedAt || job.started_at;
  const completedAt = actual?.completedAt || job.completed_at;
  const elapsedSeconds = data?.review?.elapsedSeconds ?? actual?.elapsedSeconds;
  const actualMinutes = Number.isFinite(elapsedSeconds)
    ? Math.round(elapsedSeconds / 60)
    : hasValue(startedAt) && hasValue(completedAt) && Date.parse(completedAt) >= Date.parse(startedAt)
      ? Math.round((Date.parse(completedAt) - Date.parse(startedAt)) / 60000)
      : null;
  const plannedMinutes = scheduled?.plannedDurationMinutes ?? (hasValue(job.duration_minutes) ? Number(job.duration_minutes) : null);
  const plannedDeltaMin = plannedMinutes != null && actualMinutes != null ? actualMinutes - plannedMinutes : null;

  const checklistEntries = useMemo(() => parseChecklistEntries(job.checklist_results), [job.checklist_results]);
  const addons = Array.isArray(data?.addons) ? data.addons : [];
  const reviewFlags = Array.isArray(data?.review?.flags) ? data.review.flags : [];

  const assetLabel =
    [scheduled?.vehicleReg || job.registration_no, job.car_model, job.car_color].filter(Boolean).join(' · ') ||
    (hasValue(scheduled?.panelCount ?? job.panel_count)
      ? `${scheduled?.panelCount ?? job.panel_count} solar panels`
      : 'Asset not specified');

  const jobRef = job.job_code || job.reference_code || (job.id ? `JOB-${String(job.id).slice(0, 8).toUpperCase()}` : 'Job Report');

  return (
    <div className="space-y-4 text-xs sm:text-sm">
      {/* Report Header */}
      <header className="cwp-print-section rounded-xl border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-[var(--cwp-border)]">
                {jobRef}
              </span>
              {status ? <StatusBadge label={status.label} tone={status.tone} dot /> : null}
              {overdue ? <StatusBadge label="Overdue" tone="danger" /> : null}
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--cwp-ink)] leading-snug">
              {job.customer_name || 'Customer'} — {serviceName}
            </h2>
            <p className="text-xs text-slate-500">
              {assetLabel} · Staff: <strong className="text-[var(--cwp-ink)]">{performingStaff}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2 print:hidden shrink-0">
            {canRead && job.customer_id ? (
              <Link href={`/customers?customerId=${encodeURIComponent(job.customer_id)}&tab=overview`}>
                <Button size="sm" variant="secondary" icon="person">
                  Customer 360
                </Button>
              </Link>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              icon="print"
              onClick={() => window.print()}
            >
              Print Report
            </Button>
          </div>
        </div>

        {job.mismatch_exception_type ? (
          <div role="alert" className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-xs text-amber-950">
            <strong>Site mismatch reported:</strong> {String(job.mismatch_exception_type).replace(/_/g, ' ')}
            {job.mismatch_exception_notes ? ` — ${job.mismatch_exception_notes}` : ''}
          </div>
        ) : null}

        {reviewFlags.length > 0 ? (
          <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50/80 p-3 text-xs text-amber-950 space-y-1">
            <div className="font-bold inline-flex items-center gap-1.5">
              <AppIcon name="flag" size={15} className="text-amber-600" />
              Supervisor Review Notes
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
              {reviewFlags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </header>

      {/* Section A — What was purchased */}
      <ReportSection
        code="Section A"
        title="What was purchased"
        subtitle="Original customer service or package order"
      >
        {report.isLoading ? (
          <p className="text-xs text-slate-500">Loading purchase details...</p>
        ) : data?.packageRestricted ? (
          <p className="text-xs text-slate-500">Package &amp; purchase details are restricted by your role permissions.</p>
        ) : purchased ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Package / Plan Purchased">{purchased.packageName || serviceName}</Field>
              <Field label="Booking Reference">{purchased.saleReference ? String(purchased.saleReference).replace(/^BOOKING:/i, 'Booking ') : 'Linked plan'}</Field>
            </div>
            {(purchased.includedServices || []).length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500">Included Services &amp; Original Quantities</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {purchased.includedServices.map((inc, idx) => (
                    <div key={`${inc.serviceName}-${idx}`} className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold text-[var(--cwp-ink)]">{inc.serviceName}</div>
                        <div className="text-[11px] text-slate-500">
                          Valid: {formatDateOnly(inc.validFrom)} – {formatDateOnly(inc.validTo)}
                        </div>
                      </div>
                      <span className="font-bold text-[var(--cwp-ink)] tabular-nums shrink-0">
                        {inc.totalPurchased} included
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Service Purchased">{serviceName}</Field>
            <Field label="Purchase Type">Single / Individual Service Booking</Field>
          </div>
        )}
      </ReportSection>

      {/* Section B — What was booked */}
      <ReportSection
        code="Section B"
        title="What was booked"
        subtitle="Scheduled visit window, location & assigned staff"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Scheduled Date">{formatDateOnly(scheduled?.scheduledDate || job.scheduled_date)}</Field>
          <Field label="Scheduled Time">{scheduled?.scheduledTime || job.scheduled_time || 'Not fixed'}</Field>
          <Field label="Assigned Staff">{scheduledStaff}</Field>
          <Field label="Planned Duration">{plannedMinutes != null ? `${plannedMinutes} min` : 'Not specified'}</Field>
          <div className="sm:col-span-2">
            <Field label={`Service Location (${locationLabel})`}>{addressText}</Field>
          </div>
        </div>
      </ReportSection>

      {/* Section C — What was actually performed */}
      <ReportSection
        code="Section C"
        title="What was actually performed"
        subtitle="Execution timestamps, performed add-ons, checklist & notes"
        badge={
          plannedDeltaMin !== null ? (
            <StatusBadge
              label={plannedDeltaMin > 0 ? `+${plannedDeltaMin}m vs plan` : plannedDeltaMin < 0 ? `${plannedDeltaMin}m vs plan` : 'On time'}
              tone={plannedDeltaMin > 15 ? 'warning' : 'success'}
            />
          ) : null
        }
      >
        <div className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] p-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-slate-500">Total Service Duration</div>
            <div className="text-lg font-bold text-[var(--cwp-ink)] tabular-nums">
              {formatDuration(startedAt, completedAt, elapsedSeconds)}
            </div>
          </div>
          <div className="text-right text-xs">
            <div className="text-[11px] text-slate-500">Performed By</div>
            <div className="font-semibold text-[var(--cwp-ink)]">{performingStaff}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Actual Service">{serviceName}</Field>
          <Field label="Execution Status">{status?.label || formatBusinessStatus(actual?.status || job.status)}</Field>
          <Field label="Started At">{formatDateTime(startedAt)}</Field>
          <Field label="Completed At">{formatDateTime(completedAt)}</Field>
        </div>

        {addons.length > 0 ? (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500">Add-ons ({addons.length})</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {addons.map((ad) => {
                const adStatus = formatBusinessStatus(ad.status || ad.execution_mode || 'recorded');
                return (
                  <div key={ad.id} className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--cwp-ink)] truncate">
                      {ad.addon_name_snapshot || ad.addon_name || 'Service Add-on'}
                    </span>
                    <StatusBadge label={adStatus} tone={statusToneFor(ad.status)} />
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">Work Checklist</div>
          {checklistEntries.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {checklistEntries.map((item, idx) => (
                <div key={`${item.label}-${idx}`} className="rounded-lg border border-[var(--cwp-border)] px-2.5 py-2 flex items-start gap-2 text-xs">
                  <AppIcon
                    name={item.done ? 'check_circle' : 'radio_button_unchecked'}
                    size={16}
                    className={item.done ? 'text-emerald-600 shrink-0 mt-0.5' : 'text-slate-400 shrink-0 mt-0.5'}
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--cwp-ink)]">{item.label}</div>
                    {item.detail ? <div className="text-[11px] text-slate-500">{item.detail}</div> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">No checklist items recorded.</p>
          )}
        </div>

        {(actual?.notes || job.notes || job.completion_notes) ? (
          <Field label="Completion Notes">{actual?.notes || job.completion_notes || job.notes}</Field>
        ) : null}

        {(data?.audit || []).length > 0 ? (
          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-medium text-slate-500">Verification &amp; Review History</div>
            <div className="space-y-1.5">
              {data.audit.slice(0, 6).map((e) => (
                <div key={e.id} className="rounded-lg border border-[var(--cwp-border)] px-3 py-2 text-xs space-y-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-[var(--cwp-ink)]">{formatAuditAction(e.action)}</strong>
                    <span className="text-[11px] text-slate-500">
                      {formatDateTime(e.created_at)}{e.changed_by ? ` · ${e.changed_by}` : ''}
                    </span>
                  </div>
                  {(e.override_reason || e.reason) ? <p className="text-slate-600">{e.override_reason || e.reason}</p> : null}
                  {e.customer_confirmed != null ? (
                    <p className="text-[11px] text-slate-500">Customer confirmed: {String(e.customer_confirmed) === 'true' ? 'Yes' : 'No'}</p>
                  ) : null}
                  {e.notes ? <p className="text-slate-600">{e.notes}</p> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </ReportSection>

      {/* Section D — Photographic & GPS evidence */}
      <ReportSection
        code="Section D"
        title="Photographic & GPS evidence"
        subtitle="Side-by-side Before & After photos with click-to-zoom viewer and GPS verification status"
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            {evidenceSummary?.label ? (
              <StatusBadge label={evidenceSummary.label} tone={evidenceTone} />
            ) : null}
            {galleryItems.length > 0 ? (
              <StatusBadge label={`${beforePhotos.length} Before · ${afterPhotos.length} After`} tone="info" />
            ) : null}
          </div>
        }
      >
        {evidenceRecords.length > 0 ? (
          <div className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] p-2.5 text-[11px] space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-[var(--cwp-ink)]">Evidence Integrity Summary</strong>
              <span className="text-slate-500">
                Source: {evidenceSummary?.source === 'live_camera_pwa'
                  ? 'Live Camera (PWA)'
                  : evidenceSummary?.source === 'offline_live_camera'
                  ? 'Offline Live Camera'
                  : evidenceSummary?.source === 'admin_exception'
                  ? 'Administrative Exception'
                  : 'Legacy Evidence'}
              </span>
            </div>
            {(evidenceSummary?.duplicateCount > 0 || evidenceSummary?.fraudFlagCount > 0) ? (
              <p className="text-amber-700 font-medium">
                {evidenceSummary.duplicateCount > 0 ? `Duplicate match detected (${evidenceSummary.duplicateCount}). ` : ''}
                {evidenceSummary.fraudFlagCount > 0 ? `${evidenceSummary.fraudFlagCount} integrity flag(s) recorded.` : ''}
              </p>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
              {evidenceRecords.slice(0, 4).map((rec) => (
                <div key={rec.id} className="rounded border border-[var(--cwp-border)] bg-white/60 dark:bg-black/20 px-2 py-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-[var(--cwp-ink)] capitalize">{String(rec.evidence_type || '').replace(/_/g, ' ')}</span>
                    <span className="text-[10px] text-slate-500 tabular-nums">
                      {rec.gps_accuracy_meters != null ? `±${Math.round(rec.gps_accuracy_meters)}m` : 'No GPS acc'}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Captured: {rec.client_captured_at ? formatDateTime(rec.client_captured_at) : '—'} · Received: {rec.server_received_at ? formatDateTime(rec.server_received_at) : '—'}
                  </div>
                  {Array.isArray(rec.fraud_flags) && rec.fraud_flags.length > 0 ? (
                    <div className="text-[10px] text-amber-700 truncate">Flags: {rec.fraud_flags.join(', ')}</div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[
            { title: 'Before Service', timestamp: startedAt, items: beforePhotos, offset: 0 },
            { title: 'After Service', timestamp: completedAt, items: afterPhotos, offset: beforePhotos.length },
          ].map((col) => (
            <div key={col.title} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-[var(--cwp-ink)]">
                  {col.title} ({col.items.length})
                </h4>
                {hasValue(col.timestamp) ? (
                  <span className="text-[10.5px] text-slate-500 tabular-nums">{formatDateTime(col.timestamp)}</span>
                ) : null}
              </div>
              {col.items.length > 0 ? (
                <div className="flex sm:grid sm:grid-cols-2 gap-2 overflow-x-auto snap-x snap-mandatory pb-1 sm:pb-0">
                  {col.items.map((url, idx) => (
                    <button
                      key={`${url}-${idx}`}
                      type="button"
                      onClick={() => setLightboxIndex(col.offset + idx)}
                      aria-label={`View full size ${col.title} photo ${idx + 1}`}
                      className="group relative shrink-0 w-44 sm:w-full snap-start aspect-square rounded-lg overflow-hidden border border-[var(--cwp-border)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#05EAF5]"
                    >
                      <img
                        src={url}
                        loading="lazy"
                        alt={`${col.title} ${idx + 1}`}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-150"
                      />
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 text-white px-1.5 py-0.5 text-[10px] font-semibold inline-flex items-center gap-0.5 print:hidden">
                        <AppIcon name="zoom_in" size={12} />
                        Zoom
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] p-3 text-xs text-slate-500">
                  No photos recorded
                </p>
              )}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <GpsEvidenceCard gps={actual?.startGps} legacyJob={job} prefix="start" label="Start Location" />
          <GpsEvidenceCard gps={actual?.completeGps} legacyJob={job} prefix="complete" label="Completion Location" />
        </div>
      </ReportSection>

      {/* Section E — Package balance */}
      <ReportSection
        code="Section E"
        title="Package balance"
        subtitle="Purchased, previously used, used on this visit & remaining services"
      >
        {report.isLoading ? (
          <p className="text-xs text-slate-500">Loading package balance...</p>
        ) : report.isError ? (
          <p className="text-xs text-rose-700">Package balance details could not be loaded.</p>
        ) : !canRead || data?.packageRestricted ? (
          <p className="text-xs text-slate-500">Package balance details are restricted by your role permissions.</p>
        ) : entitlementSummary.length === 0 && accounts.length === 0 ? (
          <p className="text-xs text-slate-500">
            {data?.linkage === 'conflicting'
              ? 'Service balance linkage needs review.'
              : 'Individual service booking — no multi-visit package balance attached.'}
          </p>
        ) : (
          <div className="space-y-2.5">
            {(entitlementSummary.length > 0 ? entitlementSummary : accounts).map((item, idx) => {
              const id = item.accountId || item.id || idx;
              const name = item.serviceName || item.service_name || 'Included Service';
              const isLinked = Boolean(item.isLinkedToThisJob || (linkedAccountId && String(linkedAccountId) === String(id)));
              const totalPurchased = item.totalPurchased ?? item.purchased_qty ?? 0;
              const consumedNow = item.consumedByThisJob ?? (isLinked && ['completed', 'verified'].includes(job.status) ? 1 : 0);
              const totalUsed = item.previouslyConsumed != null ? item.previouslyConsumed : Math.max(0, Number(item.consumed_qty || 0) - Number(consumedNow || 0));
              const remaining = item.remaining ?? item.remaining_qty ?? 0;
              const expiry = item.validTo ?? item.valid_to;
              return (
                <div key={id} className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-xs sm:text-sm text-[var(--cwp-ink)]">{name}</strong>
                    <div className="flex items-center gap-1.5">
                      {isLinked ? <StatusBadge label="Used for this visit" tone="info" /> : null}
                      <StatusBadge label={`Expires ${formatDateOnly(expiry)}`} tone="neutral" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <Field label="Total Purchased">{totalPurchased}</Field>
                    <Field label="Previously Used">{totalUsed}</Field>
                    <Field label="Used This Visit">{consumedNow}</Field>
                    <Field label="Remaining">{remaining}</Field>
                  </div>
                </div>
              );
            })}
            {data?.ledger?.afterCompletion ? (
              <p className="text-[11px] text-slate-500">
                Available balance recorded immediately upon completion: <strong>{data.ledger.afterCompletion.available}</strong> (recorded {formatDateTime(data.ledger.afterCompletion.recordedAt)}).
              </p>
            ) : null}
          </div>
        )}
      </ReportSection>

      {/* Section F — Financial summary (D-17 restricted) */}
      <ReportSection
        code="Section F"
        title="Financial summary"
        subtitle="Authorized billing, collection & outstanding receivable status"
      >
        {report.isLoading ? (
          <p className="text-xs text-slate-500">Loading financial summary...</p>
        ) : data?.financialRestricted ? (
          <p className="text-xs text-slate-500">Financial summary is restricted by your role permissions.</p>
        ) : !data?.financialPosition ? (
          <p className="text-xs text-slate-500">No linked invoice or receivable summary recorded.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-start">
            <Field label="Invoice Reference">
              {data.financialPosition.invoiceNumbers?.length > 0
                ? data.financialPosition.invoiceNumbers.join(', ')
                : 'Uninvoiced booking'}
            </Field>
            <Field label="Billed Amount">{formatCurrency(data.financialPosition.amountBilled || 0)}</Field>
            <Field label="Paid Amount">{formatCurrency(data.financialPosition.amountPaid || 0)}</Field>
            <Field label="Outstanding">
              <span className={Number(data.financialPosition.outstandingBalance || 0) > 0.01 ? 'text-rose-700 font-bold' : ''}>
                {formatCurrency(data.financialPosition.outstandingBalance || 0)}
              </span>
            </Field>
            <Field label="Payment Status">
              <StatusBadge
                label={getDomainStatusMeta(data.financialPosition.settlementStatus || 'unpaid', 'payment').label}
                tone={getDomainStatusMeta(data.financialPosition.settlementStatus || 'unpaid', 'payment').tone}
              />
            </Field>
          </div>
        )}
      </ReportSection>

      {/* Full-size Photo Lightbox */}
      <Dialog
        open={lightboxIndex !== null && Boolean(galleryItems[lightboxIndex])}
        onClose={() => setLightboxIndex(null)}
        title={lightboxIndex !== null && galleryItems[lightboxIndex] ? `${galleryItems[lightboxIndex].phase} — ${galleryItems[lightboxIndex].caption}` : 'Photo Viewer'}
        size="lg"
        footer={
          lightboxIndex !== null && galleryItems[lightboxIndex] ? (
            <div className="flex items-center justify-between gap-2 w-full">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon="chevron_left"
                  disabled={lightboxIndex <= 0}
                  onClick={() => setLightboxIndex((i) => Math.max(0, (i ?? 0) - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="chevron_right"
                  disabled={lightboxIndex >= galleryItems.length - 1}
                  onClick={() => setLightboxIndex((i) => Math.min(galleryItems.length - 1, (i ?? 0) + 1))}
                >
                  Next
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={galleryItems[lightboxIndex].url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-blue-600 hover:underline px-2"
                >
                  Open Original
                </a>
                <Button size="sm" variant="primary" onClick={() => setLightboxIndex(null)}>
                  Close
                </Button>
              </div>
            </div>
          ) : null
        }
      >
        {lightboxIndex !== null && galleryItems[lightboxIndex] ? (
          <div className="space-y-2 text-center">
            <img
              src={galleryItems[lightboxIndex].url}
              alt={galleryItems[lightboxIndex].caption}
              className="max-h-[70vh] w-auto mx-auto rounded-xl border border-[var(--cwp-border)] object-contain bg-black/5"
            />
            <p className="text-xs text-slate-500">
              {lightboxIndex + 1} of {galleryItems.length} · {galleryItems[lightboxIndex].phase}
            </p>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

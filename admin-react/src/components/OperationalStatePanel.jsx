import React from 'react';
import { AppIcon, Button, Card, StatusBadge } from './ui';

export function PersistenceStatusPill({ persistenceMode = 'unknown' }) {
  if (persistenceMode === 'postgresql') {
    return null;
  }
  if (persistenceMode === 'unavailable') {
    return (
      <StatusBadge
        label="Service Unavailable"
        tone="danger"
        dot
      />
    );
  }
  return null;
}

export function NotIntegratedNotice({
  title = 'Feature Setup Pending',
  description = 'This capability is awaiting business policy configuration before it can be enabled.',
  tone = 'warning',
}) {
  const palette =
    tone === 'danger'
      ? 'bg-rose-50/80 border-rose-200 text-rose-900'
      : 'bg-amber-50/70 border-amber-200 text-amber-950';

  return (
    <div
      role="region"
      aria-label={title}
      className={`rounded-2xl border p-4 ${palette}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2">
          <AppIcon name="info" size={20} />
          <h4 className="font-semibold text-sm">{title}</h4>
        </div>
        <StatusBadge label="Pending Setup" tone={tone === 'danger' ? 'danger' : 'warning'} dot />
      </div>
      <p className="text-xs leading-relaxed opacity-90">{description}</p>
    </div>
  );
}

export function DatabaseUnavailableCard({ title = 'Service Temporarily Unavailable', onRetry }) {
  return (
    <Card
      title={title}
      subtitle="Live records could not be loaded"
      actions={onRetry ? <Button variant="secondary" size="sm" onClick={onRetry}>Retry</Button> : null}
    >
      <div className="flex items-start gap-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-4">
        <AppIcon name="cloud_off" size={20} className="mt-0.5" />
        <div>
          <p className="font-medium">Unable to connect to live records right now.</p>
          <p className="text-xs text-rose-700 mt-1">
            Please check your connection and click Retry.
          </p>
        </div>
      </div>
    </Card>
  );
}

const FILTER_VALUE_LABELS = {
  auto_generated: 'Pending Cleaning',
  car_not_available: 'Customer Unavailable',
  car_not_present: 'Customer Unavailable',
  customer_skipped: 'Customer Skipped',
  missed: 'Company Missed',
  completed: 'Completed',
  done: 'Completed & Verified',
  pending: 'Pending Jobs',
  attention: 'Attention Required',
  verified: 'Verified',
  in_progress: 'In Progress',
  scheduled: 'Scheduled',
  assigned: 'Staff Assigned',
  cancelled: 'Cancelled',
  overdue: 'Overdue',
  unpaid: 'Payment Due',
  partial: 'Partial Payment',
  paid: 'Paid',
  legacy_unverified: 'Legacy Unverified',
  unassigned: 'Awaiting Assignment',
  dcc: 'Daily Cleaning (DCC)',
  car_wash: 'Car Wash',
  detailing: 'Detailing',
  solar: 'Solar Cleaning',
};

function humanizeFilterValue(raw) {
  const key = String(raw || '').toLowerCase().trim();
  if (FILTER_VALUE_LABELS[key]) return FILTER_VALUE_LABELS[key];
  return String(raw || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function DrillDownScopeBanner({ params = {}, onClear }) {
  const parts = [];
  if (params.date) parts.push(`Date: ${params.date}`);
  if (params.startDate || params.endDate) {
    parts.push(`Range: ${params.startDate || '…'} → ${params.endDate || '…'}`);
  }
  if (params.status && params.status !== 'all') parts.push(`Status: ${humanizeFilterValue(params.status)}`);
  if (params.paymentStatus && params.paymentStatus !== 'all') parts.push(`Payment: ${humanizeFilterValue(params.paymentStatus)}`);
  if (params.category && params.category !== 'all') parts.push(`Service: ${humanizeFilterValue(params.category)}`);
  if (params.assigned && params.assigned !== 'all') parts.push(`Assignment: ${humanizeFilterValue(params.assigned)}`);
  if (params.businessUnitId) parts.push(`BU: ${params.businessUnitId}`);
  if (params.cityId) parts.push(`City: ${params.cityId}`);
  if (params.zoneId) parts.push(`Zone: ${params.zoneId}`);

  if (parts.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700">
      <div className="flex items-center gap-1.5 flex-wrap">
        <AppIcon name="filter_alt" size={14} className="text-slate-400" />
        <span className="font-medium text-slate-500">Filtered:</span>
        {parts.map((part) => (
          <span key={part} className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-medium text-slate-800">
            {part}
          </span>
        ))}
      </div>
      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer"
        >
          Clear
        </button>
      ) : null}
    </div>
  );
}

export function DependencyErrorBanner({
  title = 'Some required data could not be loaded',
  message,
  lastUpdatedAt = null,
  onRetry,
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
    >
      <div className="flex items-start gap-2 min-w-0">
        <AppIcon name="warning" size={16} className="mt-0.5 shrink-0 text-amber-700" />
        <div className="min-w-0">
          <div className="font-semibold">{title}</div>
          {message ? <div className="text-[11px] text-amber-900 mt-0.5">{message}</div> : null}
          {lastUpdatedAt ? (
            <div className="text-[10px] text-amber-800 mt-0.5">
              Last successful refresh: {new Date(lastUpdatedAt).toLocaleString()}
            </div>
          ) : null}
        </div>
      </div>
      {onRetry ? (
        <Button size="sm" variant="secondary" icon="refresh" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

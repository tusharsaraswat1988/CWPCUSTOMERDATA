import React from 'react';
import { Button, Card, StatusBadge } from './ui';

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
          <span className="material-symbols-outlined text-[20px]">info</span>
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
        <span className="material-symbols-outlined text-[20px] mt-0.5">cloud_off</span>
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

export function DrillDownScopeBanner({ params = {}, onClear }) {
  const parts = [];
  if (params.date) parts.push(`Date: ${params.date}`);
  if (params.startDate || params.endDate) {
    parts.push(`Range: ${params.startDate || '…'} → ${params.endDate || '…'}`);
  }
  if (params.status && params.status !== 'all') parts.push(`Status: ${params.status}`);
  if (params.paymentStatus && params.paymentStatus !== 'all') parts.push(`Payment: ${params.paymentStatus}`);
  if (params.category && params.category !== 'all') parts.push(`Category: ${params.category}`);
  if (params.assigned && params.assigned !== 'all') parts.push(`Queue: ${params.assigned}`);
  if (params.businessUnitId) parts.push(`BU: ${params.businessUnitId}`);
  if (params.cityId) parts.push(`City: ${params.cityId}`);
  if (params.zoneId) parts.push(`Zone: ${params.zoneId}`);

  if (parts.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-blue-50/80 border border-blue-200 text-xs text-blue-900">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="material-symbols-outlined text-[16px]">filter_alt</span>
        <span className="font-semibold">Active Drill-Down Scope:</span>
        {parts.map((part) => (
          <span key={part} className="px-2 py-0.5 rounded-md bg-white border border-blue-200 font-medium">
            {part}
          </span>
        ))}
      </div>
      {onClear ? (
        <Button size="sm" variant="ghost" onClick={onClear}>
          Clear Filters
        </Button>
      ) : null}
    </div>
  );
}

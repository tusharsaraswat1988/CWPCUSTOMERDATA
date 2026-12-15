import React from 'react';
import { Button, Card, StatusBadge } from './ui';

export function PersistenceStatusPill({ persistenceMode = 'unknown', sourceLabel = 'PG /api' }) {
  if (persistenceMode === 'postgresql') {
    return (
      <StatusBadge
        label={`PostgreSQL (${sourceLabel})`}
        tone="success"
        dot
      />
    );
  }
  if (persistenceMode === 'unavailable') {
    return (
      <StatusBadge
        label="Database Unavailable"
        tone="danger"
        dot
      />
    );
  }
  return (
    <StatusBadge
      label="Pending Integration"
      tone="warning"
      dot
    />
  );
}

export function NotIntegratedNotice({
  title = 'PostgreSQL Integration Pending',
  migrationId = '052–054',
  description = 'This capability currently uses an in-memory Phase 3–7 engine and is awaiting PostgreSQL migration execution and repository wiring.',
  endpoints = [],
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
          <span className="material-symbols-outlined text-[20px]">database_off</span>
          <h4 className="font-semibold text-sm">{title}</h4>
        </div>
        <StatusBadge label={`Not Integrated (${migrationId})`} tone={tone === 'danger' ? 'danger' : 'warning'} dot />
      </div>
      <p className="text-xs leading-relaxed opacity-90">{description}</p>
      {endpoints.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {endpoints.map((ep) => (
            <code
              key={ep}
              className="text-[11px] font-mono bg-white/80 border border-amber-300/70 px-2 py-0.5 rounded-md"
            >
              {ep}
            </code>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function DatabaseUnavailableCard({ title = 'Database Persistence Unavailable', onRetry }) {
  return (
    <Card
      title={title}
      subtitle="PostgreSQL connection is currently unavailable"
      actions={onRetry ? <Button variant="secondary" size="sm" onClick={onRetry}>Retry</Button> : null}
    >
      <div className="flex items-start gap-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-4">
        <span className="material-symbols-outlined text-[20px] mt-0.5">cloud_off</span>
        <div>
          <p className="font-medium">Live PostgreSQL records could not be loaded (`persistenceMode: unavailable`).</p>
          <p className="text-xs text-rose-700 mt-1">
            No fabricated counts or fallback records are shown. Check database configuration and retry.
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

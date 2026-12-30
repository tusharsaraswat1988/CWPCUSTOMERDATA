import React, { useState } from 'react';
import { formatCurrency } from '../../lib/apiClient';
import { AppIcon } from '../../components/ui';
import { CHART_SERIES } from '../../lib/chartTokens';

/**
 * Reusable compact segmented progress bar with hover tooltip support.
 */
export function SegmentedProgressBar({ segments = [], total = 0, heightClass = 'h-2.5', emptyLabel = 'No scheduled items' }) {
  const safeTotal = total > 0 ? total : segments.reduce((acc, s) => acc + (Number(s.value) || 0), 0);
  if (safeTotal <= 0) {
    return (
      <div className="space-y-1.5">
        <div className={`w-full ${heightClass} rounded-full bg-slate-100 overflow-hidden`} role="img" aria-label={emptyLabel} />
        <p className="text-[11px] text-[var(--cwp-text-muted)]">{emptyLabel}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        className={`w-full ${heightClass} rounded-full bg-slate-100 overflow-hidden flex`}
        role="img"
        aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(', ')}
      >
        {segments.map((seg) => {
          const val = Number(seg.value) || 0;
          if (val <= 0) return null;
          const pct = Math.max((val / safeTotal) * 100, 2);
          return (
            <div
              key={seg.key || seg.label}
              className="h-full cwp-cc-bar-grow first:rounded-l-full last:rounded-r-full transition-opacity hover:opacity-85"
              style={{ width: `${pct}%`, backgroundColor: seg.color }}
              title={`${seg.label}: ${val} (${Math.round((val / safeTotal) * 100)}%)`}
            />
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {segments.map((seg) => (
          <span key={seg.key || seg.label} className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 tabular-nums">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: seg.color }} aria-hidden="true" />
            <span>{seg.label}:</span>
            <strong className="font-semibold text-slate-900">{seg.value}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Stacked Bar Chart: Daily Work Completion (DCC vs Other Service Bookings)
 */
export function DailyWorkCompletionChart({ dccMetrics, otherMetrics }) {
  const [hoveredRow, setHoveredRow] = useState(null);

  const rows = [];
  if (dccMetrics) {
    rows.push({
      id: 'dcc',
      label: 'DCC Daily',
      total: Number(dccMetrics.totalJobs || 0),
      segments: [
        { key: 'completed', label: 'Completed', value: Number(dccMetrics.completed || 0), color: CHART_SERIES.completed },
        { key: 'pending', label: 'Pending', value: Number(dccMetrics.pending || 0), color: CHART_SERIES.pending },
        { key: 'cna', label: 'Car Not Avail', value: Number(dccMetrics.carNotAvailable || 0), color: CHART_SERIES.unavailable },
        { key: 'missed', label: 'Missed', value: Number(dccMetrics.missed || 0), color: CHART_SERIES.missed },
      ],
    });
  }
  if (otherMetrics) {
    rows.push({
      id: 'other',
      label: 'Special Services',
      total: Number(otherMetrics.totalJobs || 0),
      segments: [
        { key: 'done', label: 'Done (Comp / Ver)', value: Number(otherMetrics.done || 0), color: CHART_SERIES.completed },
        { key: 'in_progress', label: 'In Progress', value: Number(otherMetrics.inProgress || 0), color: CHART_SERIES.inProgress },
        { key: 'pending', label: 'Pending', value: Number(otherMetrics.pending || 0), color: CHART_SERIES.pending },
      ],
    });
  }

  const maxTotal = Math.max(...rows.map((r) => r.total), 1);
  const allEmpty = rows.every((r) => r.total === 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Daily Work Completion</h4>
          <p className="text-xs text-slate-500 mt-0.5">Stacked execution breakdown for selected date</p>
        </div>
        {!allEmpty && (
          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
            Total: {rows.reduce((s, r) => s + r.total, 0)} jobs
          </span>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">Daily work telemetry is restricted or pending setup.</p>
      ) : allEmpty ? (
        <div className="rounded-xl bg-slate-50 border border-slate-200/70 px-3.5 py-5 text-center">
          <p className="text-xs font-medium text-slate-600">No scheduled DCC or special service jobs for this date.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => {
            const barWidthPct = row.total > 0 ? Math.max((row.total / maxTotal) * 100, 4) : 0;
            return (
              <div
                key={row.id}
                onMouseEnter={() => setHoveredRow(row.id)}
                onMouseLeave={() => setHoveredRow(null)}
                className="rounded-xl bg-slate-50/70 border border-slate-200/70 p-3 space-y-2"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">{row.label}</span>
                  <span className="font-bold text-slate-900 tabular-nums">{row.total} scheduled</span>
                </div>
                <div className="w-full h-3.5 rounded-full bg-slate-200/60 overflow-hidden">
                  {row.total > 0 && (
                    <div className="h-full flex rounded-full overflow-hidden cwp-cc-bar-grow" style={{ width: `${barWidthPct}%` }}>
                      {row.segments.map((seg) => {
                        if (seg.value <= 0) return null;
                        const pct = (seg.value / row.total) * 100;
                        return (
                          <div
                            key={seg.key}
                            style={{ width: `${pct}%`, backgroundColor: seg.color }}
                            title={`${row.label} · ${seg.label}: ${seg.value}`}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {row.segments.map((seg) => (
                    <span
                      key={seg.key}
                      className={`inline-flex items-center gap-1.5 text-[11px] tabular-nums transition-opacity ${
                        hoveredRow && hoveredRow !== row.id ? 'opacity-65' : 'opacity-100'
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: seg.color }} />
                      <span className="text-slate-600">{seg.label}:</span>
                      <strong className="text-slate-900">{seg.value}</strong>
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Horizontal Bar Chart: Service-Wise Workload
 */
export function ServiceWorkloadChart({ dccMetrics, otherMetrics }) {
  const categories = [
    { key: 'dcc', label: 'DCC Daily', value: dccMetrics ? Number(dccMetrics.totalJobs || 0) : null, color: '#0284C7' },
    { key: 'car_wash', label: 'Car Wash', value: otherMetrics ? Number(otherMetrics.carWash || 0) : null, color: '#05EAF5' },
    { key: 'solar', label: 'Solar Cleaning', value: otherMetrics ? Number(otherMetrics.solar || 0) : null, color: '#10B981' },
    { key: 'detailing', label: 'Detailing', value: otherMetrics ? Number(otherMetrics.detailing || 0) : null, color: '#2563EB' },
  ].filter((c) => c.value !== null);

  const maxVal = Math.max(...categories.map((c) => c.value || 0), 1);
  const total = categories.reduce((sum, c) => sum + (c.value || 0), 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Service-Wise Workload</h4>
          <p className="text-xs text-slate-500 mt-0.5">Scheduled volume by service line</p>
        </div>
        <span className="text-[11px] font-medium text-slate-500 tabular-nums">{total} total</span>
      </div>

      {categories.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">Service workload data is restricted or pending setup.</p>
      ) : (
        <div className="space-y-2.5">
          {categories.map((cat) => {
            const pct = total > 0 ? Math.round((cat.value / total) * 100) : 0;
            const barPct = cat.value > 0 ? Math.max((cat.value / maxVal) * 100, 3) : 0;
            return (
              <div key={cat.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">{cat.label}</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {cat.value} <span className="text-[11px] font-normal text-slate-400">({pct}%)</span>
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                  {cat.value > 0 && (
                    <div
                      className="h-full rounded-full cwp-cc-bar-grow"
                      style={{ width: `${barPct}%`, backgroundColor: cat.color }}
                      title={`${cat.label}: ${cat.value} jobs (${pct}%)`}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Independent Horizontal Indicators: Workforce Attendance Categories
 * Uses activeStaffTotal as reference context without assuming a mutually exclusive partition.
 */
export function AttendanceDistributionChart({ staffMetrics }) {
  if (!staffMetrics) return null;
  const total = Number(staffMetrics.activeStaffTotal || 0);
  const categories = [
    { key: 'checked_in', label: 'Checked In', value: staffMetrics.checkedIn, color: '#10B981' },
    { key: 'on_leave', label: 'On Leave', value: staffMetrics.onLeave, color: '#05EAF5' },
    { key: 'weekly_off', label: 'Weekly Off', value: staffMetrics.weeklyOff, color: '#94A3B8' },
    { key: 'absent', label: 'Absent', value: staffMetrics.absent, color: '#E11D48' },
    { key: 'unlogged', label: 'Unlogged Staff', value: staffMetrics.unloggedStaff, color: '#F59E0B' },
  ];

  const numericValues = categories
    .map((c) => (typeof c.value === 'number' && Number.isFinite(c.value) ? c.value : 0));
  const scaleMax = Math.max(total, ...numericValues, 1);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-700">Crew Attendance Breakdown</span>
        <span className="text-[11px] text-slate-500 tabular-nums">Reference: {total} active crew</span>
      </div>

      {total <= 0 && numericValues.every((v) => v === 0) ? (
        <div className="rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2.5 text-xs text-slate-500">
          No active field crew in selected scope.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {categories.map((cat) => {
            const hasVal = cat.value !== null && cat.value !== undefined && Number.isFinite(Number(cat.value));
            const num = hasVal ? Number(cat.value) : 0;
            const barPct = hasVal && num > 0 ? Math.max((num / scaleMax) * 100, 3) : 0;
            return (
              <div key={cat.key} className="rounded-lg bg-slate-50/80 border border-slate-200/70 px-2.5 py-2 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-600 font-medium truncate">{cat.label}</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {hasVal ? num : 'Unavailable'}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-200/70 overflow-hidden">
                  {hasVal && num > 0 && (
                    <div
                      className="h-full rounded-full cwp-cc-bar-grow"
                      style={{ width: `${Math.min(barPct, 100)}%`, backgroundColor: cat.color }}
                      title={`${cat.label}: ${num} (Active crew reference: ${total})`}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Independent Comparative Horizontal Bars: Confirmed Collections vs Pending Verification vs Active Dues.
 * Unallocated Credit is displayed separately as a supporting metric (never summed with cash or receivables).
 */
export function FinancialMixBar({ financeMetrics }) {
  if (!financeMetrics) return null;

  const items = [
    { key: 'confirmed', label: 'Confirmed Collections', value: financeMetrics.confirmedCollections, color: '#10B981' },
    { key: 'pending', label: 'Pending Verification', value: financeMetrics.pendingVerificationAmount, color: '#F59E0B' },
    {
      key: 'dues',
      label: 'Total Receivables (Bills + Bookings)',
      value: financeMetrics.totalReceivablesAmount ?? financeMetrics.activeDuesAmount,
      color: '#E11D48',
    },
  ];

  const numericAmounts = items
    .map((item) => (item.value !== null && item.value !== undefined && Number.isFinite(Number(item.value)) ? Number(item.value) : 0));
  const maxAmount = Math.max(...numericAmounts, 0);
  const creditVal = financeMetrics.unallocatedCreditAmount;
  const hasCredit = creditVal !== null && creditVal !== undefined && Number.isFinite(Number(creditVal));

  if (maxAmount <= 0 && (!hasCredit || Number(creditVal) <= 0)) {
    return (
      <div className="rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2.5 text-xs text-slate-500">
        No recorded collections, pending verifications, or open booking dues in this scope.
      </div>
    );
  }

  const scaleMax = Math.max(maxAmount, 1);

  return (
    <div className="space-y-2.5">
      <div className="space-y-2">
        {items.map((item) => {
          const hasVal = item.value !== null && item.value !== undefined && Number.isFinite(Number(item.value));
          const num = hasVal ? Number(item.value) : 0;
          const barPct = hasVal && num > 0 ? Math.max((num / scaleMax) * 100, 3) : 0;
          return (
            <div key={item.key} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-600">{item.label}</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {hasVal ? formatCurrency(num) : 'Unavailable'}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                {hasVal && num > 0 && (
                  <div
                    className="h-full rounded-full cwp-cc-bar-grow"
                    style={{ width: `${Math.min(barPct, 100)}%`, backgroundColor: item.color }}
                    title={`${item.label}: ${formatCurrency(num)}`}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#05EAF5] shrink-0" aria-hidden="true" />
          <span>Unallocated Customer Credit (Supporting)</span>
        </span>
        <strong className="font-semibold text-slate-900 tabular-nums">
          {hasCredit ? formatCurrency(Number(creditVal)) : 'Unavailable'}
        </strong>
      </div>
    </div>
  );
}

/**
 * Honest note for multi-day historical line charts when backend only returns snapshot + 7d total.
 */
export function UnavailableTrendNotice() {
  return (
    <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 flex items-start gap-2.5">
      <AppIcon name="info" size={16} className="text-slate-400 shrink-0 mt-0.5" />
      <p className="text-[11px] text-slate-600 leading-relaxed">
        <strong>7-Day Trend Charts:</strong> The current Command Centre overview provides single-date operational snapshots and 7-day aggregate counts (e.g., Unavailable 7d) without a daily historical series, so multi-day line trends are omitted rather than estimated.
      </p>
    </div>
  );
}

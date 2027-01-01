import React, { useMemo, useState } from 'react';
import {
  formatCurrency,
  extractIstDate,
  formatIstDate,
  formatIstDateTime,
} from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { formatIndianPhone } from '../lib/customerDisplay';
import {
  AppIcon,
  Button,
  Card,
  Drawer,
  Input,
  Select,
  StatusBadge,
  statusToneFor,
} from './ui';

function formatShortCountdown(days) {
  if (days === null || days === undefined) return '';
  if (days === 0) return 'Starts today';
  if (days === 1) return 'Starts tomorrow';
  if (days > 1) return `Starts in ${days} days`;
  return `${Math.abs(days)}d overdue`;
}

function formatCompactCurrency(amount) {
  const num = Number(amount || 0);
  if (Number.isInteger(num)) {
    return `₹${num.toLocaleString('en-IN')}`;
  }
  return formatCurrency(num);
}

function formatBillingBadge(billing) {
  if (!billing || billing.bucket === 'none') return null;
  const dueStr = billing.dueYmd ? formatIstDateDisplay(billing.dueYmd, { compact: true }).replace(/\s+\d{4}$/, '') : null;
  if (billing.bucket === 'paid') {
    return { label: `${formatCompactCurrency(billing.total)} paid`, tone: 'success' };
  }
  if (billing.bucket === 'cancelled') {
    return { label: 'Cancelled', tone: 'neutral' };
  }
  if (billing.bucket === 'overdue') {
    return { label: `${formatCompactCurrency(billing.outstanding)} overdue`, tone: 'danger' };
  }
  if (billing.bucket === 'due_today') {
    return { label: `${formatCompactCurrency(billing.outstanding)} due today`, tone: 'warning' };
  }
  if (billing.bucket === 'partially_paid') {
    return { label: `${formatCompactCurrency(billing.outstanding)} left${dueStr ? ` · ${dueStr}` : ''}`, tone: 'warning' };
  }
  if (billing.bucket === 'upcoming') {
    return {
      label: `${formatCompactCurrency(billing.outstanding)}${billing.isAdvance ? ' adv' : ''}${dueStr ? ` · ${dueStr}` : ''}`,
      tone: 'info',
    };
  }
  return { label: billing.label || 'Open', tone: billing.tone || 'neutral' };
}

function SummaryChip({ label, count, tone = 'neutral', active = false, onClick }) {
  const toneClasses = {
    neutral: active
      ? 'border-slate-800 bg-slate-900 text-white'
      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
    success: active
      ? 'border-emerald-700 bg-emerald-700 text-white'
      : 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100',
    info: active
      ? 'border-blue-700 bg-blue-700 text-white'
      : 'border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100',
    warning: active
      ? 'border-amber-600 bg-amber-600 text-white'
      : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100',
    danger: active
      ? 'border-rose-700 bg-rose-700 text-white'
      : 'border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${toneClasses[tone] || toneClasses.neutral}`}
    >
      <span className="truncate font-medium">{label}</span>
      <span className="font-bold tabular-nums text-sm leading-none">{count ?? 0}</span>
    </button>
  );
}

function SeriesActionMenu({
  series,
  canManageContracts,
  canViewFinance,
  onOpenDetails,
  onOpenHistory,
  onOpenEvents,
  onStopRenewal,
  onResumeRenewal,
  onCancelContract,
  onRetryRenewal,
}) {
  const [open, setOpen] = useState(false);
  const current = series.currentCycle;
  const st = String(current?.status || '').toLowerCase();
  const canStop = canManageContracts && st === 'active' && current.auto_renew !== false;
  const canResume = canManageContracts && st === 'active' && current.auto_renew === false;
  const canCancel = (canManageContracts && ['active', 'suspended', 'cancelled'].includes(st)) || (canViewFinance && st === 'cancelled');
  const canRetry = canManageContracts && series.latestFailedRun;

  return (
    <div className="relative inline-flex items-center gap-1 justify-end">
      <Button size="sm" variant="secondary" onClick={() => onOpenDetails(series)}>
        Details
      </Button>
      <button
        type="button"
        aria-label={`More actions for ${series.customerName || series.vehicleRegistrationNo || 'contract series'}`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        <AppIcon name="more_vert" size={16} />
      </button>
      {open ? (
        <>
          <div
            className="fixed inset-0 z-20"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            role="menu"
            className="absolute right-0 top-9 z-30 min-w-[188px] rounded-lg border border-slate-200 bg-white py-1 shadow-lg text-xs"
          >
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 cursor-pointer"
              onClick={() => { setOpen(false); onOpenHistory(current); }}
            >
              <AppIcon name="history" size={14} /> Cycle history
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 cursor-pointer"
              onClick={() => { setOpen(false); onOpenEvents(current); }}
            >
              <AppIcon name="timeline" size={14} /> Audit events
            </button>
            {canRetry ? (
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-blue-700 hover:bg-blue-50 cursor-pointer"
                onClick={() => { setOpen(false); onRetryRenewal(series.latestFailedRun); }}
              >
                <AppIcon name="refresh" size={14} /> Retry renewal
              </button>
            ) : null}
            {canStop ? (
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-amber-800 hover:bg-amber-50 cursor-pointer"
                onClick={() => { setOpen(false); onStopRenewal(current); }}
              >
                <AppIcon name="event_busy" size={14} /> Stop auto-renew
              </button>
            ) : null}
            {canResume ? (
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                onClick={() => { setOpen(false); onResumeRenewal(current); }}
              >
                <AppIcon name="autorenew" size={14} /> Resume auto-renew
              </button>
            ) : null}
            {canCancel ? (
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 border-t border-slate-100 mt-1 pt-1.5 px-3 py-1.5 text-left text-rose-700 hover:bg-rose-50 cursor-pointer"
                onClick={() => { setOpen(false); onCancelContract(current); }}
              >
                <AppIcon name="cancel" size={14} /> {st === 'cancelled' ? 'Review / settle remaining bill' : 'Cancel contract'}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

export default function DccLifecycleTab({
  series = [],
  summary = {},
  renewalRuns = [],
  loading = false,
  error = null,
  runsLoading = false,
  search = '',
  onSearchChange,
  statusFilter = 'all',
  onStatusFilterChange,
  autoRenewFilter = 'all',
  onAutoRenewFilterChange,
  includeHistorical = false,
  onIncludeHistoricalChange,
  canManageContracts = false,
  canViewFinance = false,
  onPreviewCutover,
  cutoverLoading = false,
  onRunRenewalCycle,
  runCycleLoading = false,
  onOpenHistory,
  onOpenEvents,
  onStopRenewal,
  onResumeRenewal,
  onCancelContract,
  onRetryRenewal,
  retryLoading = false,
  onMapPackage,
}) {
  const [selectedSeries, setSelectedSeries] = useState(null);
  const [opsMenuOpen, setOpsMenuOpen] = useState(false);
  const todayIst = summary.todayIst || formatIstDate();

  const failedRuns = useMemo(
    () => (renewalRuns || []).filter((r) => r.status === 'failed' || r.notification_status === 'failed_provider_unconfigured'),
    [renewalRuns]
  );

  const displaySummaryChips = [
    { key: 'all', label: 'Active', count: summary.activeSeries ?? 0, tone: 'success' },
    { key: 'upcoming', label: 'Upcoming', count: summary.upcomingRenewals ?? 0, tone: 'info' },
    { key: 'due_today', label: 'Due Today', count: summary.renewalsDueToday ?? 0, tone: (summary.renewalsDueToday || 0) > 0 ? 'warning' : 'neutral' },
    { key: 'renewal_failed', label: 'Failures', count: summary.renewalFailures ?? 0, tone: (summary.renewalFailures || 0) > 0 ? 'danger' : 'neutral' },
    { key: 'ending', label: 'Ending', count: summary.endingContracts ?? 0, tone: (summary.endingContracts || 0) > 0 ? 'warning' : 'neutral' },
    { key: 'entitlement_error', label: 'Entitlement Err', count: summary.entitlementExceptions ?? 0, tone: (summary.entitlementExceptions || 0) > 0 ? 'danger' : 'neutral' },
  ];

  const activeFiltersCount = [
    Boolean(search.trim()),
    statusFilter !== 'all',
    autoRenewFilter !== 'all',
    includeHistorical,
  ].filter(Boolean).length;

  return (
    <div className="space-y-3">
      {/* Compact Operational Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2" role="group" aria-label="DCC lifecycle summary counts (by contract series)">
        {displaySummaryChips.map((chip) => (
          <SummaryChip
            key={chip.key}
            label={chip.label}
            count={chip.count}
            tone={chip.tone}
            active={statusFilter === chip.key}
            onClick={() => onStatusFilterChange(statusFilter === chip.key ? 'all' : chip.key)}
          />
        ))}
      </div>

      <Card
        title="DCC Contract Series & Renewal Lifecycle"
        subtitle={`Grouped by customer, vehicle & series · Business date ${formatIstDateDisplay(todayIst, { compact: true })} (IST)`}
        actions={
          canManageContracts ? (
            <div className="relative">
              <Button
                size="sm"
                variant="secondary"
                icon="tune"
                onClick={() => setOpsMenuOpen((v) => !v)}
              >
                Scheduler Tools
              </Button>
              {opsMenuOpen ? (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setOpsMenuOpen(false)} aria-hidden="true" />
                  <div
                    role="menu"
                    className="absolute right-0 top-9 z-30 w-64 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg text-xs space-y-1"
                  >
                    <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Superadmin Operations (Idempotent)
                    </p>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={cutoverLoading}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                      onClick={() => { setOpsMenuOpen(false); onPreviewCutover(); }}
                    >
                      <AppIcon name="visibility" size={14} />
                      <div>
                        <div className="font-medium">Preview Legacy Cutover</div>
                        <div className="text-[10px] text-slate-500">Read-only dry run manifest</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={runCycleLoading}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                      onClick={() => { setOpsMenuOpen(false); onRunRenewalCycle(); }}
                    >
                      <AppIcon name="play_arrow" size={14} />
                      <div>
                        <div className="font-medium">Run Renewal Cycle Now</div>
                        <div className="text-[10px] text-slate-500">Stage B → Expire → Stage A (safe replay)</div>
                      </div>
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          ) : null
        }
      >
        {/* Compact Filter Bar */}
        <div className="mb-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 items-end">
          <div className="lg:col-span-5">
            <Input
              label="Search"
              placeholder="Customer, phone, vehicle, staff, contract or doc #…"
              aria-label="Search DCC contract series"
              value={search}
              leadingIcon="search"
              trailingAction={
                search ? (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    aria-label="Clear search"
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  >
                    <AppIcon name="close" size={14} />
                  </button>
                ) : null
              }
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
          <div className="lg:col-span-3">
            <Select
              label="Status"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value)}
              options={[
                { value: 'all', label: 'All States' },
                { value: 'active', label: 'Active' },
                { value: 'upcoming', label: 'Has Upcoming Renewal' },
                { value: 'activation_pending', label: 'Activation Pending' },
                { value: 'due_today', label: 'Due Today' },
                { value: 'renewal_failed', label: 'Renewal Failed' },
                { value: 'ending', label: 'Ending (Auto-Renew Off)' },
                { value: 'entitlement_error', label: 'Entitlement Error' },
                { value: 'expired', label: 'Expired' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
            />
          </div>
          <div className="lg:col-span-2">
            <Select
              label="Auto-Renew"
              value={autoRenewFilter}
              onChange={(e) => onAutoRenewFilterChange(e.target.value)}
              options={[
                { value: 'all', label: 'All' },
                { value: 'enabled', label: 'Enabled' },
                { value: 'disabled', label: 'Disabled' },
              ]}
            />
          </div>
          <div className="lg:col-span-2 flex flex-col gap-1">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none h-9 px-2 rounded-lg border border-slate-200 bg-slate-50/70">
              <input
                type="checkbox"
                checked={includeHistorical}
                onChange={(e) => onIncludeHistoricalChange(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span className="truncate">
                Historical ({(summary.expiredSeries ?? 0) + (summary.cancelledSeries ?? 0)})
              </span>
            </label>
          </div>
        </div>

        <div className="mb-2 flex items-center justify-between text-[11px] text-slate-500">
          <span className="tabular-nums">
            Showing <strong>{series.length}</strong> series
            {!includeHistorical && ((summary.expiredSeries ?? 0) + (summary.cancelledSeries ?? 0)) > 0
              ? ` · ${(summary.expiredSeries ?? 0) + (summary.cancelledSeries ?? 0)} expired/cancelled hidden`
              : ''}
          </span>
          {activeFiltersCount > 0 ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                onStatusFilterChange('all');
                onAutoRenewFilterChange('all');
                onIncludeHistoricalChange(false);
              }}
              className="text-blue-700 hover:underline font-medium cursor-pointer"
            >
              Reset filters
            </button>
          ) : null}
        </div>

        {error ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            Failed to load DCC lifecycle series: {error}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[900px] border-collapse text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-2.5 py-2">Customer &amp; Vehicle</th>
                  <th className="px-2.5 py-2">Current Cycle</th>
                  <th className="px-2.5 py-2">Entitlements</th>
                  <th className="px-2.5 py-2">Upcoming Renewal</th>
                  <th className="px-2.5 py-2">Billing</th>
                  <th className="px-2.5 py-2">Auto-Renew</th>
                  <th className="px-2.5 py-2 text-right sticky right-0 bg-slate-50">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                      Loading DCC contract series…
                    </td>
                  </tr>
                ) : series.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                      {search.trim() || statusFilter !== 'all'
                        ? 'No matching DCC contract series. Adjust your filters or include historical cycles.'
                        : 'No active DCC contract series found.'}
                    </td>
                  </tr>
                ) : (
                  series.map((s) => {
                    const cur = s.currentCycle;
                    const up = s.upcomingCycle;
                    const dccAcc = cur.dccAccount;
                    const washAcc = cur.washAccount;
                    const curBadge = formatBillingBadge(cur.billing);
                    const upBadge = up ? formatBillingBadge(up.billing) : null;
                    const vehicleLine = [
                      [s.vehicleMake, s.vehicleModel].filter(Boolean).join(' '),
                      s.vehicleRegistrationNo,
                    ].filter(Boolean).join(' · ');

                    const displayLabelText = s.displayStatus === 'ending' && cur.end_date
                      ? `Ending ${formatIstDateDisplay(cur.end_date, { compact: true })}`
                      : s.displayLabel;

                    return (
                      <tr
                        key={s.seriesId}
                        className="hover:bg-slate-50/70 transition-colors align-top"
                      >
                        {/* Customer & Vehicle */}
                        <td className="px-2.5 py-2 min-w-[165px]">
                          <div className="font-semibold text-slate-900 leading-snug">
                            {s.customerName || '—'}
                          </div>
                          {vehicleLine ? (
                            <div className="text-[11px] font-mono text-slate-600 leading-snug">{vehicleLine}</div>
                          ) : null}
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10px] text-slate-500">
                            {s.customerPhone ? (
                              <span className="tabular-nums whitespace-nowrap">{formatIndianPhone(s.customerPhone)}</span>
                            ) : null}
                            {s.assignedStaffName ? (
                              <span className="whitespace-nowrap">· {s.assignedStaffName}</span>
                            ) : null}
                          </div>
                        </td>

                        {/* Current Cycle */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <StatusBadge label={displayLabelText.replace(/\s+\d{4}$/, '')} tone={s.displayTone} dot />
                            <span className="text-[10px] font-medium text-slate-500">C#{cur.cycle_number || 1}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-700 tabular-nums">
                            {formatIstDateDisplay(cur.start_date, { compact: true }).replace(/\s+\d{4}$/, '')} – {cur.end_date ? formatIstDateDisplay(cur.end_date, { compact: true }).replace(/\s+\d{4}$/, '') : 'Open'}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 truncate max-w-[140px]" title={cur.contract_number}>
                            {cur.contract_number}
                          </div>
                        </td>

                        {/* Entitlements */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          {dccAcc ? (
                            <div className="space-y-0.5 tabular-nums text-[11px]">
                              <div className="font-medium text-slate-800">
                                {dccAcc.consumed_qty ?? 0}/{dccAcc.purchased_qty} used ·{' '}
                                <span className={Number(dccAcc.remaining_qty || 0) > 0 ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                                  {dccAcc.remaining_qty ?? 0} left
                                </span>
                              </div>
                              {washAcc ? (
                                <div className="text-[10px] text-slate-600">
                                  Wash: {washAcc.consumed_qty ?? 0}/{washAcc.purchased_qty} · {washAcc.remaining_qty ?? 0} left
                                </div>
                              ) : null}
                            </div>
                          ) : s.flags.isEntitlementError ? (
                            <StatusBadge label="Entitlement error" tone="danger" />
                          ) : up && !cur.dccAccount ? (
                            <span className="text-[11px] text-slate-500">
                              Activates {formatIstDateDisplay(up.start_date, { compact: true }).replace(/\s+\d{4}$/, '')}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>

                        {/* Upcoming Renewal */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          {up ? (
                            <div className="space-y-0.5">
                              <StatusBadge label={up.statusLabel} tone={up.statusTone} />
                              <div className="text-[11px] text-slate-700 tabular-nums">
                                {formatIstDateDisplay(up.start_date, { compact: true }).replace(/\s+\d{4}$/, '')} – {formatIstDateDisplay(up.end_date, { compact: true }).replace(/\s+\d{4}$/, '')}
                              </div>
                              <div className="text-[10px] text-slate-500 tabular-nums">
                                {formatShortCountdown(up.daysUntilStart)}
                                {up.entitlementAccounts.length === 0 ? ` · Credits ${formatIstDateDisplay(up.start_date, { compact: true }).replace(/\s+\d{4}$/, '')}` : ''}
                              </div>
                            </div>
                          ) : s.flags.isRenewalFailed && s.latestFailedRun ? (
                            <div className="space-y-0.5">
                              <StatusBadge label="Renewal failed" tone="danger" />
                              <div className="text-[10px] text-rose-700 max-w-[140px] truncate" title={s.latestFailedRun.failure_message}>
                                {s.latestFailedRun.failure_code}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>

                        {/* Billing */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="space-y-1">
                            {curBadge ? (
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-500">C#{cur.cycle_number || 1}:</span>
                                <StatusBadge label={curBadge.label} tone={curBadge.tone} />
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">C#{cur.cycle_number || 1}: —</span>
                            )}
                            {up && upBadge ? (
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-500">C#{up.cycle_number}:</span>
                                <StatusBadge label={upBadge.label} tone={upBadge.tone} />
                              </div>
                            ) : null}
                          </div>
                        </td>

                        {/* Auto-Renew */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          {['cancelled', 'terminated'].includes(cur.status) ? (
                            <StatusBadge label="Off" tone="neutral" />
                          ) : s.autoRenew ? (
                            <StatusBadge label="Enabled" tone="success" />
                          ) : (
                            <StatusBadge label="Disabled" tone="warning" />
                          )}
                        </td>

                        {/* Actions */}
                        <td className="px-2.5 py-2 text-right whitespace-nowrap sticky right-0 bg-white group-hover:bg-slate-50">
                          <SeriesActionMenu
                            series={s}
                            canManageContracts={canManageContracts}
                            canViewFinance={canViewFinance}
                            onOpenDetails={setSelectedSeries}
                            onOpenHistory={onOpenHistory}
                            onOpenEvents={onOpenEvents}
                            onStopRenewal={onStopRenewal}
                            onResumeRenewal={onResumeRenewal}
                            onCancelContract={onCancelContract}
                            onRetryRenewal={onRetryRenewal}
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Renewal Failures & Exceptions Queue (compact — only prominent when items exist) */}
      {(runsLoading || failedRuns.length > 0) ? (
        <Card
          title={`Renewal Exceptions & Pending Notices (${failedRuns.length})`}
          subtitle="Failed Stage A/B renewal runs and price-increase notifications requiring admin action"
        >
          {runsLoading ? (
            <div className="text-xs text-slate-500 py-2">Loading renewal exceptions…</div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {failedRuns.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="space-y-0.5">
                    <div className="font-medium text-slate-900">
                      {r.customer_name || '—'} · <span className="font-mono">{r.parent_contract_number}</span> (Cycle #{r.cycle_number})
                    </div>
                    <div className="text-[11px] text-rose-700">
                      {r.status === 'failed'
                        ? `${r.failure_code}: ${r.failure_message}`
                        : 'Price-increase notice pending (messaging provider unconfigured)'}
                    </div>
                  </div>
                  {canManageContracts && r.status === 'failed' ? (
                    <div className="flex items-center gap-1.5">
                      {r.failure_code === 'PACKAGE_RETIRED_REQUIRES_ADMIN' ? (
                        <Button size="sm" variant="secondary" onClick={() => onMapPackage(r)}>
                          Map Package
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="primary"
                        loading={retryLoading}
                        onClick={() => onRetryRenewal(r)}
                      >
                        Retry
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      {/* Compact Series Detail Drawer */}
      <Drawer
        open={Boolean(selectedSeries)}
        onClose={() => setSelectedSeries(null)}
        title={selectedSeries ? `${selectedSeries.customerName || 'DCC Series'} · ${selectedSeries.vehicleRegistrationNo || ''}` : 'Series Details'}
        subtitle={
          selectedSeries
            ? `${selectedSeries.packageName || 'DCC Package'} · Anchor day ${selectedSeries.anniversaryDay || '—'} · ${selectedSeries.cycleCount} cycle(s)`
            : ''
        }
      >
        {selectedSeries ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Status</div>
                <div className="mt-0.5"><StatusBadge label={selectedSeries.displayLabel} tone={selectedSeries.displayTone} dot /></div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Auto-Renew</div>
                <div className="mt-0.5 font-semibold text-slate-800">{selectedSeries.autoRenew ? 'Enabled' : 'Disabled'}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Assigned Staff</div>
                <div className="mt-0.5 font-medium text-slate-800">{selectedSeries.assignedStaffName || 'Unassigned'}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Vehicle</div>
                <div className="mt-0.5 font-mono text-slate-800">
                  {[selectedSeries.vehicleMake, selectedSeries.vehicleModel, selectedSeries.vehicleRegistrationNo].filter(Boolean).join(' · ') || '—'}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Contract Cycles</p>
              {selectedSeries.cycles.map((cy) => {
                const isUpcoming = cy.status === 'renewal_pending';
                return (
                  <div key={cy.id} className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">Cycle #{cy.cycle_number || 1}</span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500">{cy.contract_number}</span>
                      </div>
                      <StatusBadge
                        label={isUpcoming ? (extractIstDate(cy.start_date) <= todayIst ? 'Activation pending' : 'Renewal scheduled') : cy.status}
                        tone={isUpcoming ? 'info' : statusToneFor(cy.status)}
                      />
                    </div>
                    <div className="text-[11px] text-slate-600 tabular-nums">
                      {formatIstDateDisplay(cy.start_date, { compact: true })} → {cy.end_date ? formatIstDateDisplay(cy.end_date, { compact: true }) : 'Open'}
                    </div>
                    {cy.entitlementAccounts.length > 0 ? (
                      <div className="space-y-0.5 border-t border-slate-100 pt-1.5">
                        {cy.entitlementAccounts.map((ea) => (
                          <div key={ea.id} className="flex justify-between text-[11px] tabular-nums">
                            <span className="text-slate-600">{ea.entitlement_kind === 'dcc_daily' ? 'Daily cleaning' : ea.entitlement_kind === 'wash_credit' ? 'Foam wash' : ea.entitlement_kind}</span>
                            <span className="text-slate-800 font-medium">
                              {ea.consumed_qty ?? 0}/{ea.purchased_qty} used · {ea.remaining_qty ?? 0} left ({ea.status})
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : isUpcoming ? (
                      <div className="border-t border-slate-100 pt-1.5 text-[11px] text-slate-500">
                        Entitlements activate on {formatIstDateDisplay(cy.start_date, { compact: true })}
                      </div>
                    ) : (
                      <div className="border-t border-slate-100 pt-1.5 text-[11px] text-rose-700 font-medium">
                        No entitlement account recorded
                      </div>
                    )}
                    {cy.billingDocuments.length > 0 ? (
                      <div className="space-y-0.5 border-t border-slate-100 pt-1.5">
                        {cy.billingDocuments.map((doc) => (
                          <div key={doc.id} className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                            <span className="font-mono text-slate-700">
                              {doc.document_number} <span className="text-slate-400">({doc.doc_type})</span>
                            </span>
                            <StatusBadge
                              label={`${formatCurrency(doc.outstanding_balance > 0 ? doc.outstanding_balance : doc.total_amount)} · ${doc.billingClassification?.label || doc.status}`}
                              tone={doc.billingClassification?.tone || 'neutral'}
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {(cy.renewalRunsAsParent.length > 0 || cy.renewalRunsAsChild.length > 0) ? (
                      <div className="border-t border-slate-100 pt-1.5 text-[10px] text-slate-500">
                        {[...cy.renewalRunsAsParent, ...cy.renewalRunsAsChild]
                          .filter((r, i, arr) => arr.findIndex((x) => x.id === r.id) === i)
                          .map((rr) => (
                            <div key={rr.id}>
                              Run C#{rr.cycle_number}: <strong>{rr.status}</strong>
                              {rr.failure_code ? ` (${rr.failure_code})` : ''} · {formatIstDateTime(rr.last_attempt_at || rr.updated_at)}
                            </div>
                          ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}

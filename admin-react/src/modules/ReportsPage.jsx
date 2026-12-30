import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  formatCurrency,
  getCsrfToken,
  restRequest,
} from '../lib/apiClient';
import { formatIstDateDisplay, formatIstDateTime, getCurrentIstDate } from '../lib/dateTime';
import { formatBusinessStatus, getDomainStatusMeta } from '../lib/businessLanguage';
import { useAuth } from '../lib/authContext';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  DatePicker,
  Select,
  StatusBadge,
  useToast,
} from '../components/ui';

const REPORT_DESCRIPTIONS = {
  crm_customers: 'Customer directory with cities, categories, asset counts, and status.',
  crm_leads: 'Sales enquiries with lead stages, service interest, cities, and created dates.',
  bookings_register: 'Booked plans and individual bookings with due balances.',
  special_jobs: 'Scheduled Car Wash, Detailing, and Solar service visits.',
  dcc_daily_reports: 'Daily Car Cleaning execution logs by vehicle, route, and staff.',
  solar_visits: 'Solar AMC visit schedule and completion tracking.',
  workforce_attendance: 'Daily staff attendance, check-in/out times, and geofence status.',
  workforce_staff: 'Staff roster with designations and employment status.',
  finance_payments: 'Recorded and verified payments with payment modes and references.',
  finance_invoices: 'GST invoices, bills, open balances, and due dates.',
  finance_receivables: 'Receivables summary combining open invoices and uninvoiced booking dues.',
  payroll_runs: 'Monthly payroll runs with approval status and net payable totals.',
};

const CURRENCY_KEYS = new Set([
  'amount',
  'due_amount',
  'total_amount',
  'outstanding_balance',
  'total_net_payable',
  'invoiceOutstandingTotal',
  'bookingDueTotal',
  'totalOutstanding',
]);

const MONEY_LABELS = {
  amount: 'Total Amount',
  due_amount: 'Total Dues',
  total_amount: 'Total Billed',
  outstanding_balance: 'Total Outstanding',
  total_net_payable: 'Total Net Pay',
  invoiceOutstandingTotal: 'Invoice Outstanding',
  bookingDueTotal: 'Booking Dues',
  totalOutstanding: 'Total Receivables',
};

function formatReportCell(key, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (key === 'is_active') return value === false ? 'Inactive' : 'Active';
  if (CURRENCY_KEYS.has(key)) {
    const n = Number(value);
    return Number.isFinite(n) ? formatCurrency(n) : String(value);
  }
  if (key === 'recorded_at' || key === 'checkin_at' || key === 'checkout_at') {
    return formatIstDateTime(value, { includeSeconds: false });
  }
  if (key === 'created_at' || key.endsWith('_date')) {
    return formatIstDateDisplay(value, { compact: true });
  }
  if (key === 'verification_status') return getDomainStatusMeta(value, 'payment').label;
  if (key === 'lead_stage') return getDomainStatusMeta(value, 'lead').label;
  if (key === 'work_status') return getDomainStatusMeta(value, 'job').label;
  if (key === 'status') return formatBusinessStatus(value);
  if ((key === 'id' || key.endsWith('_id')) && /^[0-9a-f-]{32,}$/i.test(String(value))) {
    return String(value).slice(0, 8).toUpperCase();
  }
  return String(value);
}

export default function ReportsPage() {
  const { user, hasPermission } = useAuth();
  const toast = useToast();
  const today = getCurrentIstDate();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [selectedReportId, setSelectedReportId] = useState('');
  const [buId, setBuId] = useState('');
  const [cityId, setCityId] = useState('');
  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [previewData, setPreviewData] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);

  const defsQuery = useQuery({
    queryKey: ['report-definitions'],
    queryFn: () => restRequest('/api/v1/reports/definitions'),
    staleTime: 60_000,
  });

  const definitions = useMemo(
    () => (Array.isArray(defsQuery.data?.definitions) ? defsQuery.data.definitions : []),
    [defsQuery.data]
  );

  useEffect(() => {
    if (!definitions.length) return;
    if (!selectedReportId || !definitions.some((d) => d.id === selectedReportId)) {
      setSelectedReportId(definitions[0].id);
    }
  }, [definitions, selectedReportId]);

  const activeDef = useMemo(
    () => definitions.find((d) => d.id === selectedReportId) || null,
    [definitions, selectedReportId]
  );

  const buQuery = useQuery({
    queryKey: ['reports-bu-list'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    enabled: hasPermission('org.read') && Boolean(activeDef?.supportsBu),
    staleTime: 60_000,
  });

  const cityQuery = useQuery({
    queryKey: ['reports-city-list'],
    queryFn: () => restRequest('/api/v1/org/cities'),
    enabled: hasPermission('org.read') && Boolean(activeDef?.supportsCity),
    staleTime: 60_000,
  });

  const businessUnits = useMemo(
    () => (buQuery.data?.businessUnits || []).filter((b) => b.is_active !== false),
    [buQuery.data]
  );

  const cities = useMemo(() => {
    const all = (cityQuery.data?.cities || []).filter((c) => c.is_active !== false);
    if (!buId) return all;
    return all.filter((c) => String(c.business_unit_id || c.businessUnitId) === String(buId));
  }, [cityQuery.data, buId]);

  useEffect(() => {
    if (cityId && !cities.some((c) => String(c.id) === String(cityId))) {
      setCityId('');
    }
  }, [cities, cityId]);

  // Reset unsupported filter inputs whenever report changes so stale values never confuse users
  useEffect(() => {
    if (!activeDef) return;
    if (!activeDef.supportsBu) setBuId('');
    if (!activeDef.supportsCity) setCityId('');
    setPreviewData(null);
    setPreviewError('');
  }, [activeDef?.id, activeDef?.supportsBu, activeDef?.supportsCity]);

  const buildFilterPayload = (format) => {
    const payload = {
      reportId: activeDef?.id,
      format,
    };
    if (activeDef?.supportsBu && buId) payload.businessUnitId = buId;
    if (activeDef?.supportsCity && cityId) payload.cityId = cityId;
    if (activeDef?.supportsDateRange) {
      if (startDate) payload.startDate = startDate;
      if (endDate) payload.endDate = endDate;
    }
    return payload;
  };

  const activeScopeSummary = useMemo(() => {
    if (!activeDef) return '';
    const parts = [];
    if (activeDef.supportsBu) {
      const bu = businessUnits.find((b) => String(b.id) === String(buId));
      parts.push(bu ? `Branch: ${bu.name}` : user?.isSuperadmin ? 'Branch: All Authorized' : 'Branch: Assigned Scope');
    }
    if (activeDef.supportsCity) {
      const city = cities.find((c) => String(c.id) === String(cityId));
      parts.push(city ? `City: ${city.name}` : 'City: All Authorized');
    }
    if (activeDef.supportsDateRange) {
      parts.push(`Dates (IST): ${startDate || 'Beginning'} to ${endDate || 'Today'}`);
    }
    return parts.length > 0 ? parts.join(' · ') : 'Organization-wide summary in your authorized scope';
  }, [activeDef, businessUnits, buId, cities, cityId, startDate, endDate, user?.isSuperadmin]);

  const runPreview = async () => {
    if (!activeDef) return;
    if (activeDef.supportsDateRange && startDate && endDate && startDate > endDate) {
      setPreviewError('Start date cannot be after end date.');
      return;
    }
    setLoadingPreview(true);
    setPreviewError('');
    try {
      const res = await restRequest('/api/v1/reports/export', {
        method: 'POST',
        body: buildFilterPayload('json'),
      });
      setPreviewData(res);
    } catch (err) {
      setPreviewData(null);
      setPreviewError(err?.message || 'Report preview could not be loaded.');
    } finally {
      setLoadingPreview(false);
    }
  };

  // Auto-load initial preview on definition selection so the user sees live data right away
  useEffect(() => {
    if (!activeDef?.id) return;
    runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDef?.id]);

  const exportCsvMutation = useMutation({
    mutationFn: async () => {
      if (!activeDef) throw new Error('Select a report first.');
      if (activeDef.supportsDateRange && startDate && endDate && startDate > endDate) {
        throw new Error('Start date cannot be after end date.');
      }
      const csrfToken = getCsrfToken();
      const res = await fetch('/api/v1/reports/export', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
        body: JSON.stringify(buildFilterPayload('csv')),
      });
      if (!res.ok) {
        const txt = await res.text();
        let errMsg = `Export failed (${res.status})`;
        try {
          const parsed = JSON.parse(txt);
          if (parsed?.error?.message) errMsg = parsed.error.message;
        } catch {}
        throw new Error(errMsg);
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const fnameMatch = cd.match(/filename="?([^"]+)"?/);
      const filename = fnameMatch ? fnameMatch[1] : `cwp-${activeDef.id}-${today}.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return { filename, totalMatched: res.headers.get('X-Report-Total-Matched') };
    },
    onSuccess: ({ filename }) => toast.success(`Downloaded ${filename}`),
    onError: (err) => toast.error(err?.message || 'CSV export failed.'),
  });

  const numericTotals = useMemo(() => {
    if (!previewData || !Array.isArray(previewData.rows) || previewData.rows.length === 0) return [];
    const cols = Array.isArray(previewData.columns) ? previewData.columns : [];
    const out = [];
    for (const c of cols) {
      if (!CURRENCY_KEYS.has(c.key)) continue;
      const sum = previewData.rows.reduce((acc, r) => acc + (Number(r[c.key]) || 0), 0);
      out.push({
        key: c.key,
        label: MONEY_LABELS[c.key] || c.label,
        value: formatCurrency(sum),
      });
    }
    return out;
  }, [previewData]);

  const tableColumns = useMemo(() => {
    const cols = Array.isArray(previewData?.columns) ? previewData.columns : [];
    return cols.map((c) => ({
      key: c.key,
      label: c.label,
      render: (r) => (
        <span className={CURRENCY_KEYS.has(c.key) ? 'tabular-nums font-medium' : ''}>
          {formatReportCell(c.key, r[c.key])}
        </span>
      ),
    }));
  }, [previewData]);

  if (defsQuery.isLoading) {
    return (
      <Card title="Reports & Exports" subtitle="Loading authorized reports...">
        <div className="h-28 rounded-xl bg-slate-100 animate-pulse" />
      </Card>
    );
  }

  if (defsQuery.isError) {
    return (
      <Card title="Reports & Exports">
        <div role="alert" className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-center justify-between gap-2">
          <span>Unable to load report definitions: {defsQuery.error?.message || 'Error'}</span>
          <Button size="sm" variant="secondary" onClick={() => defsQuery.refetch()}>Retry</Button>
        </div>
      </Card>
    );
  }

  if (definitions.length === 0) {
    return (
      <Card title="Reports & Exports" subtitle="Permission Required">
        <p className="text-xs text-slate-500">Your current role does not have access to exportable reports.</p>
      </Card>
    );
  }

  const hasAnyFilter = Boolean(activeDef?.supportsBu || activeDef?.supportsCity || activeDef?.supportsDateRange);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Report Catalogue */}
        <Card title="Available Reports" subtitle={`${definitions.length} authorized exports`} padding="p-3" className="lg:col-span-4">
          <div className="space-y-1.5">
            {definitions.map((def) => {
              const isSelected = def.id === activeDef?.id;
              return (
                <button
                  key={def.id}
                  type="button"
                  onClick={() => setSelectedReportId(def.id)}
                  aria-pressed={isSelected}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer space-y-0.5 ${
                    isSelected
                      ? 'border-[#05EAF5] bg-[#05EAF5]/10 text-[var(--cwp-ink)]'
                      : 'border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-semibold text-[var(--cwp-ink)]">{def.title}</span>
                    <StatusBadge label={def.category} tone="neutral" />
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug">
                    {REPORT_DESCRIPTIONS[def.id] || 'Standard operational export'}
                  </p>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Right: Unified Filter Scope, Preview, Totals & CSV Export */}
        <div className="lg:col-span-8 space-y-4 min-w-0">
          {activeDef ? (
            <Card
              title={activeDef.title}
              subtitle={REPORT_DESCRIPTIONS[activeDef.id] || 'Preview and export use identical server filters'}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="preview"
                    loading={loadingPreview}
                    onClick={runPreview}
                  >
                    Refresh Preview
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="download"
                    loading={exportCsvMutation.isPending}
                    onClick={() => exportCsvMutation.mutate()}
                  >
                    Export CSV
                  </Button>
                </div>
              }
            >
              <div className="space-y-3">
                {hasAnyFilter ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                    {activeDef.supportsBu ? (
                      <Select
                        label="Business Unit"
                        value={buId}
                        onChange={(e) => setBuId(e.target.value)}
                        options={[
                          { value: '', label: 'All Authorized' },
                          ...businessUnits.map((b) => ({ value: b.id, label: b.name || b.code })),
                        ]}
                      />
                    ) : null}
                    {activeDef.supportsCity ? (
                      <Select
                        label="City"
                        value={cityId}
                        onChange={(e) => setCityId(e.target.value)}
                        options={[
                          { value: '', label: 'All Cities' },
                          ...cities.map((c) => ({ value: c.id, label: c.name })),
                        ]}
                      />
                    ) : null}
                    {activeDef.supportsDateRange ? (
                      <>
                        <DatePicker
                          label="Start Date (IST)"
                          value={startDate}
                          clearable={false}
                          onChange={(val) => setStartDate(val || monthStart)}
                        />
                        <DatePicker
                          label="End Date (IST)"
                          value={endDate}
                          clearable={false}
                          onChange={(val) => setEndDate(val || today)}
                        />
                      </>
                    ) : null}
                  </div>
                ) : null}

                <div className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-slate-600">
                    <AppIcon name="filter_list" size={15} className="text-slate-400" />
                    <span>{activeScopeSummary}</span>
                  </span>
                  {previewData ? (
                    <span className="font-semibold text-[var(--cwp-ink)] tabular-nums">
                      {previewData.rowCount} shown / {previewData.totalMatched} total matching record(s)
                    </span>
                  ) : null}
                </div>

                {previewError ? (
                  <div role="alert" className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
                    {previewError}
                  </div>
                ) : null}

                {numericTotals.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {numericTotals.map((t) => (
                      <div key={t.key} className="rounded-xl border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] px-3 py-2">
                        <div className="text-[11px] text-slate-500">{t.label}</div>
                        <div className="text-sm sm:text-base font-bold text-[var(--cwp-ink)] tabular-nums mt-0.5">
                          {t.value}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {previewData?.truncated ? (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                    Showing the first {previewData.rowCount} of {previewData.totalMatched} matching records (export limit: {previewData.maxRows}). Narrow your date range or city filter to inspect specific subsets.
                  </p>
                ) : null}

                <DataTable
                  columns={tableColumns}
                  rows={previewData?.rows || []}
                  loading={loadingPreview}
                  emptyTitle="No matching records for the selected filters."
                  emptyDescription="Adjust filters above and click Refresh Preview, or export CSV directly."
                  ariaLabel={`${activeDef.title} preview table`}
                />
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

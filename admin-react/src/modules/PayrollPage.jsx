import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'wouter';
import {
  restRequest,
  formatCurrency,
  formatIstDateTime,
} from '../lib/apiClient';
import { getCurrentIstDate, getCurrentIstMonthKey } from '../lib/dateTime';
import { formatBusinessStatus } from '../lib/businessLanguage';
import { useAuth } from '../lib/authContext';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Drawer,
  Input,
  IssueIndicator,
  KpiCard,
  LoadingState,
  Select,
  StatusBadge,
  Tabs,
  useToast,
} from '../components/ui';
import {
  NotIntegratedNotice,
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';
import PayrollAdvancesPanel from './PayrollAdvancesPanel';
import FuelClaimsPanel from './FuelClaimsPanel';

function runTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'settled' || s === 'finalized' || s === 'approved') return 'success';
  if (s === 'calculated' || s === 'pending_approval' || s === 'submitted') return 'warning';
  if (s === 'reversed' || s === 'rejected') return 'danger';
  return 'info';
}

export default function PayrollPage({ settingsMode = false } = {}) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [, navigate] = useLocation();

  const canViewPayroll = hasPermission('workforce.payroll.view');
  const canManageComp = hasPermission('workforce.compensation.manage');
  const canCalculate = hasPermission('workforce.payroll.calculate');
  const canApprove = hasPermission('workforce.payroll.approve');
  const canFinalize = hasPermission('workforce.payroll.finalize');
  const canSettle = hasPermission('workforce.payroll.settle');
  const canReverse = hasPermission('workforce.payroll.reverse');

  const initialPayrollTab = (() => {
    if (settingsMode) return "compensation";
    const raw = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : '';
    if (raw === 'rules' || raw === 'compensation') return 'compensation';
    if (raw === 'advances' || raw === 'claims') return 'advances';
    if (raw === 'permissions') return 'permissions';
    return 'runs';
  })();
  const [activeTab, setActiveTab] = useState(initialPayrollTab);
  const [selectedMonth, setSelectedMonth] = useState(() => getCurrentIstMonthKey());
  const [selectedBuFilter, setSelectedBuFilter] = useState('all');
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [newRunOpen, setNewRunOpen] = useState(false);
  const [runPeriodCode, setRunPeriodCode] = useState(() => `PAY-${getCurrentIstMonthKey()}`);
  const [runStartDate, setRunStartDate] = useState(() => `${getCurrentIstMonthKey()}-01`);
  const [runEndDate, setRunEndDate] = useState(() => getCurrentIstDate());
  const [settleTargetRun, setSettleTargetRun] = useState(null);
  const [reverseTargetRun, setReverseTargetRun] = useState(null);
  const [reverseReason, setReverseReason] = useState('');
  const [settleForm, setSettleForm] = useState({
    staffId: '',
    amount: '',
    paymentMode: 'bank_transfer',
    paymentDate: getCurrentIstDate(),
    referenceNumber: '',
    notes: '',
    idempotencyKey: '',
  });

  // D-09 Training Pay Configuration form state (UUID-backed via /api/v1/org/business-units)
  const [tpBuId, setTpBuId] = useState('');
  const [tpCityId, setTpCityId] = useState('');
  const [tpStaffId, setTpStaffId] = useState('');
  const [tpCategory, setTpCategory] = useState('cleaner');
  const [tpModelType, setTpModelType] = useState('per_cleaning');
  const [tpMode, setTpMode] = useState('fixed_stipend');
  const [tpRate, setTpRate] = useState('');
  const [tpEffectiveFrom, setTpEffectiveFrom] = useState(() => getCurrentIstDate());
  const [tpEffectiveTo, setTpEffectiveTo] = useState('');
  const [tpFormError, setTpFormError] = useState('');

  // Salary, Rate & Fuel Policy Rule form state
  const [compBuId, setCompBuId] = useState('');
  const [compStaffId, setCompStaffId] = useState('');
  const [compCategory, setCompCategory] = useState('cleaner');
  const [compRuleName, setCompRuleName] = useState('');
  const [compModelType, setCompModelType] = useState('fixed_monthly');
  const [compBaseAmount, setCompBaseAmount] = useState('');
  const [compPerUnitRate, setCompPerUnitRate] = useState('');
  const [compOvertimeRate, setCompOvertimeRate] = useState('');
  const [compFuelMode, setCompFuelMode] = useState('none');
  const [compFuelRatePerKm, setCompFuelRatePerKm] = useState('');
  const [compFuelFixedAllowance, setCompFuelFixedAllowance] = useState('');
  const [compEffectiveFrom, setCompEffectiveFrom] = useState(() => getCurrentIstDate());
  const [compEffectiveTo, setCompEffectiveTo] = useState('');
  const [compFormError, setCompFormError] = useState('');

  const buQuery = useQuery({
    queryKey: ['payroll-business-units'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    enabled: canViewPayroll,
    staleTime: 120_000,
  });
  const businessUnits = useMemo(() => buQuery.data?.businessUnits || [], [buQuery.data]);
  const staffQuery = useQuery({
    queryKey: ['payroll-staff-lookup'],
    queryFn: () => restRequest('/api/v1/workforce/staff'),
    enabled: canViewPayroll,
    staleTime: 120_000,
  });
  const staffList = useMemo(() => staffQuery.data?.staff || [], [staffQuery.data]);
  const attendancePolicyQuery = useQuery({
    queryKey: ['payrollAttendancePolicy'],
    queryFn: () => restRequest('/api/v1/payroll/attendance-policy'),
    enabled: canViewPayroll,
    staleTime: 60_000,
  });
  const fuelPolicyOverviewQuery = useQuery({
    queryKey: ['payrollFuelClaims'],
    queryFn: () => restRequest('/api/v1/payroll/fuel-claims'),
    enabled: canViewPayroll,
    staleTime: 60_000,
  });
  useEffect(() => {
    if (!tpBuId && businessUnits.length > 0) {
      setTpBuId(businessUnits[0].id);
    }
    if (!compBuId && businessUnits.length > 0) {
      setCompBuId(businessUnits[0].id);
    }
  }, [tpBuId, compBuId, businessUnits]);

  // Strict frontend defense-in-depth (backend also enforces assertPermission)
  const rulesQuery = useQuery({
    queryKey: ['admin-payroll-rules'],
    queryFn: () => restRequest('/api/v1/payroll/compensation-rules'),
    enabled: canViewPayroll,
    retry: false,
  });

  const compAuditQuery = useQuery({
    queryKey: ['admin-payroll-comp-audit'],
    queryFn: () => restRequest('/api/v1/payroll/compensation-rules/audit'),
    enabled: canViewPayroll && activeTab === 'compensation',
    retry: false,
  });

  const effectiveRuleQuery = useQuery({
    queryKey: ['admin-payroll-effective-rule', tpBuId, tpCityId, tpStaffId, tpCategory, tpEffectiveFrom],
    queryFn: () => {
      const qs = new URLSearchParams({
        businessUnitId: tpBuId.trim(),
        designationCode: tpCategory,
        ...(tpCityId.trim() ? { cityId: tpCityId.trim() } : {}),
        ...(tpStaffId.trim() ? { staffId: tpStaffId.trim() } : {}),
        ...(tpEffectiveFrom ? { asOfDate: tpEffectiveFrom } : {}),
      });
      return restRequest(`/api/v1/payroll/compensation-rules/effective?${qs.toString()}`);
    },
    enabled: canViewPayroll && activeTab === 'compensation' && Boolean(tpBuId.trim()),
    retry: false,
  });

  const createTrainingRuleMutation = useMutation({
    mutationFn: (body) =>
      restRequest('/api/v1/payroll/compensation-rules', {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Training pay configuration saved.');
      setTpFormError('');
      queryClient.invalidateQueries({ queryKey: ['admin-payroll-rules'] });
      queryClient.invalidateQueries({ queryKey: ['admin-payroll-comp-audit'] });
      queryClient.invalidateQueries({ queryKey: ['admin-payroll-effective-rule'] });
    },
    onError: (err) => {
      setTpFormError(err.message || 'Failed to save training pay configuration.');
      toast.error(err.message || 'Failed to save training pay configuration.');
    },
  });

  const runsQuery = useQuery({
    queryKey: ['admin-payroll-runs'],
    queryFn: () => restRequest('/api/v1/payroll/runs'),
    enabled: canViewPayroll,
    retry: false,
  });

  const auditQuery = useQuery({
    queryKey: ['admin-payroll-run-audit', selectedRunId],
    queryFn: () => restRequest(`/api/v1/payroll/runs/${encodeURIComponent(selectedRunId)}/audit`),
    enabled: canViewPayroll && Boolean(selectedRunId),
    retry: false,
  });

  const detailRunId = selectedRunId || settleTargetRun?.id || null;
  const runDetailQuery = useQuery({
    queryKey: ['admin-payroll-run-detail', detailRunId],
    queryFn: () => restRequest(`/api/v1/payroll/runs/${encodeURIComponent(detailRunId)}`),
    enabled: canViewPayroll && Boolean(detailRunId),
    retry: false,
  });

  const createRunMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/payroll/runs', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Payroll run created.');
      setNewRunOpen(false);
      queryClient.invalidateQueries({ queryKey: ['admin-payroll-runs'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create payroll run.'),
  });

  const runActionMutation = useMutation({
    mutationFn: ({ runId, action, body = {} }) =>
      restRequest(`/api/v1/payroll/runs/${encodeURIComponent(runId)}/${action}`, {
        method: 'POST',
        body,
      }),
    onSuccess: (_res, vars) => {
      toast.success(`Payroll run ${vars.action} succeeded.`);
      queryClient.invalidateQueries({ queryKey: ['admin-payroll-runs'] });
      if (detailRunId) {
        queryClient.invalidateQueries({ queryKey: ['admin-payroll-run-audit', detailRunId] });
        queryClient.invalidateQueries({ queryKey: ['admin-payroll-run-detail', detailRunId] });
      }
      if (vars.action === 'settle') {
        setSettleTargetRun(null);
        setSettleForm({
          staffId: '',
          amount: '',
          paymentMode: 'bank_transfer',
          paymentDate: getCurrentIstDate(),
          referenceNumber: '',
          notes: '',
          idempotencyKey: '',
        });
      }
    },
    onError: (err) => toast.error(err.message || 'Payroll action failed.'),
  });

  const rules = useMemo(() => rulesQuery.data?.rules || [], [rulesQuery.data]);
  const runs = useMemo(() => runsQuery.data?.runs || [], [runsQuery.data]);
  const selectedRun = useMemo(() => runs.find((r) => r.id === selectedRunId) || null, [runs, selectedRunId]);
  const buNameMap = useMemo(() => {
    const m = new Map();
    for (const bu of businessUnits) m.set(String(bu.id), bu.name || bu.code || bu.id);
    return m;
  }, [businessUnits]);
  const staffNameMap = useMemo(() => {
    const m = new Map();
    for (const st of staffList) {
      const label = st.staffCode ? `${st.name} (${st.staffCode})` : (st.name || st.id);
      m.set(String(st.id), label);
    }
    return m;
  }, [staffList]);
  const resolveBuLabel = (id) => {
    if (!id) return '—';
    return buNameMap.get(String(id)) || `BU (${String(id).slice(0, 8)})`;
  };
  const resolveScopeTarget = (staffId, designationCode, fallback = 'Default') => {
    if (staffId) return staffNameMap.get(String(staffId)) || `Staff (${String(staffId).slice(0, 8)})`;
    return designationCode || fallback;
  };
  const policySummary = useMemo(() => {
    const hasActiveTrainingRule = rules.some((r) => ['fixed_stipend', 'paid'].includes(r.trainingPayMode));
    const hasFuelPolicy = Boolean(fuelPolicyOverviewQuery.data?.d10PolicyConfigured) || rules.some(
      (r) => Number(r.fuelPolicy?.ratePerKm ?? r.attendanceAdjustmentRules?.fuelRatePerKm ?? 0) > 0
    );
    const attPol = attendancePolicyQuery.data?.policy || {};
    const hasHourlyProration = Boolean(attPol.isConfigured && attPol.hourlyProration);
    const hasIncentivePolicy = rules.some((r) => Array.isArray(r.incentive_rules || r.incentiveRules) && (r.incentive_rules || r.incentiveRules).length > 0);
    return {
      hasActiveTrainingRule,
      hasFuelPolicy,
      hasAttPolicyConfigured: Boolean(attPol.isConfigured),
      hasHourlyProration,
      hasIncentivePolicy,
    };
  }, [rules, fuelPolicyOverviewQuery.data, attendancePolicyQuery.data]);

  const monthRuns = useMemo(
    () =>
      runs.filter((r) => {
        const period = String(r.period_code || r.periodCode || r.period_start || '');
        const buMatch = selectedBuFilter === 'all' || String(r.business_unit_id || '') === selectedBuFilter;
        return buMatch && (!selectedMonth || period.includes(selectedMonth));
      }),
    [runs, selectedMonth, selectedBuFilter]
  );
  const eligibleStaffCount = useMemo(
    () =>
      staffList.filter(
        (s) =>
          (s.is_active !== false && String(s.status || '').toLowerCase() !== 'inactive') &&
          (selectedBuFilter === 'all' || String(s.businessUnitId || s.business_unit_id || '') === selectedBuFilter)
      ).length,
    [staffList, selectedBuFilter]
  );
  const pendingFuelClaimsCount = useMemo(
    () => (fuelPolicyOverviewQuery.data?.claims || []).filter((c) => c.status === 'pending').length,
    [fuelPolicyOverviewQuery.data]
  );

  if (!canViewPayroll) {
    return (
      <Card title="Payroll Access Restricted" subtitle="Permission Required">
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-900">
          Your current role does not include access to compensation or payroll records.
        </div>
      </Card>
    );
  }

  const requiredInputs = [
    { key: 'businessUnits', label: 'Business Units', query: buQuery },
    { key: 'staff', label: 'Staff Roster', query: staffQuery },
    { key: 'attendancePolicy', label: 'Attendance Policy', query: attendancePolicyQuery },
    { key: 'fuelPolicy', label: 'Fuel Claims & Policy', query: fuelPolicyOverviewQuery },
    { key: 'compensationRules', label: 'Compensation Rules', query: rulesQuery },
  ];
  const erroredInputs = requiredInputs.filter((item) => item.query.isError);
  const pendingInputs = requiredInputs.filter((item) => item.query.isPending);
  if (pendingInputs.length > 0 && erroredInputs.length === 0) {
    return (
      <LoadingState
        rows={6}
        label="Loading monthly salary inputs, staff roster, and policy configuration..."
      />
    );
  }
  if (erroredInputs.length > 0) {
    return (
      <Card
        title="Salary inputs unavailable"
        subtitle="Processing blocked until required dependencies can be verified"
        actions={
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => erroredInputs.forEach((item) => item.query.refetch())}
          >
            Retry inputs
          </Button>
        }
      >
        <div role="alert" className="space-y-3 text-sm text-rose-900 bg-rose-50 border border-rose-200 rounded-xl p-4">
          <p className="font-semibold">
            Monthly salary calculations and approvals are blocked because the following inputs failed to load:
          </p>
          <ul className="list-disc pl-5 text-xs space-y-1">
            {erroredInputs.map((item) => (
              <li key={item.key}>
                <strong>{item.label}:</strong> {item.query.error?.message || 'Unavailable or access denied'}
              </li>
            ))}
          </ul>
          <p className="text-xs text-rose-800">
            CWP never substitutes zero staff or default policies when a dependency fails.
          </p>
        </div>
      </Card>
    );
  }
  return (
    <div className="space-y-5">
      {!settingsMode && <>
      {/* Operational Salary Month & BU Control Strip */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="salary-month-picker" className="block text-[11px] font-semibold text-slate-600 mb-1">
              Salary Month
            </label>
            <input
              id="salary-month-picker"
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                const m = e.target.value;
                setSelectedMonth(m);
                if (m) {
                  setRunPeriodCode(`PAY-${m}`);
                  setRunStartDate(`${m}-01`);
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
            />
          </div>
          <div className="w-56">
            <Select
              label="Business Unit"
              value={selectedBuFilter}
              onChange={(e) => setSelectedBuFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All Authorized BUs' },
                ...businessUnits.map((bu) => ({ value: String(bu.id), label: bu.name || bu.code || bu.id })),
              ]}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            label={policySummary.hasFuelPolicy ? 'Fuel Policy Active' : 'Fuel Policy Pending'}
            tone={policySummary.hasFuelPolicy ? 'success' : 'warning'}
            dot
          />
          <Link href="/settings?section=salary" className="text-xs font-semibold text-blue-700 hover:underline">
            Salary Policies →
          </Link>
        </div>
      </div>

      {/* Live Monthly Readiness Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Eligible Staff"
          value={eligibleStaffCount}
          hint={selectedBuFilter === 'all' ? 'Active across authorized BUs' : 'Active in selected BU'}
          icon="groups"
        />
        <KpiCard
          label="Runs This Month"
          value={monthRuns.length}
          hint={`${runs.length} total run(s) across all months`}
          icon="event_note"
          tone={monthRuns.length > 0 ? 'info' : 'neutral'}
        />
        <KpiCard
          label="Pending Fuel Claims"
          value={pendingFuelClaimsCount}
          hint={policySummary.hasFuelPolicy ? 'Rate policy active' : 'Awaiting owner rate setup'}
          icon="local_gas_station"
          tone={pendingFuelClaimsCount > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="Active Salary Rules"
          value={rules.length}
          hint={policySummary.hasActiveTrainingRule ? 'Training pay configured' : 'Training pay pending'}
          icon="payments"
          tone={rules.length > 0 ? 'success' : 'warning'}
        />
      </div>

      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'runs', label: 'Monthly Processing', badge: runs.length || null },
          { id: 'advances', label: 'Advances & Fuel Claims', badge: pendingFuelClaimsCount || null },

        ]}
      />

      </>}
      {activeTab === 'advances' ? (
        <div className="space-y-6">
          <PayrollAdvancesPanel canApprove={canApprove} canManageComp={canManageComp} />
          <FuelClaimsPanel />
        </div>
      ) : null}

      {activeTab === 'overview' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card title="Supported Compensation Structures" subtitle="Active compensation rule types">
            <ul className="text-xs text-slate-700 space-y-2 list-disc list-inside">
              <li><strong>Fixed Monthly Salary:</strong> Base monthly rule visibility where configured.</li>
              <li><strong>Per-Job Compensation:</strong> Rate-per-job visibility where configured.</li>
              <li><strong>Incentives, Deductions &amp; Advances:</strong> Applied automatically during payroll run calculation.</li>
            </ul>
          </Card>
          <Card title="Pending Business Policies" subtitle="Features awaiting owner policy approval or configuration">
            <ul className="text-xs text-slate-700 space-y-2 list-disc list-inside">
              <li><strong>Fuel allowance calculation:</strong> {policySummary.hasFuelPolicy ? 'Configured via active compensation policy.' : 'Pending per-km rate policy approval.'}</li>
              <li><strong>Attendance proration formula:</strong> {policySummary.hasHourlyProration ? 'Hourly proration enabled in org policy.' : policySummary.hasAttPolicyConfigured ? 'Threshold mode configured; hourly proration formula pending.' : 'Pending business policy approval.'}</li>
              <li><strong>Incentive tier policy:</strong> {policySummary.hasIncentivePolicy ? 'Configured in active compensation rules.' : 'Pending business policy approval.'}</li>
            </ul>
          </Card>
        </div>
      ) : null}

      {(settingsMode || activeTab === 'compensation') ? (
        <div className="space-y-4">
          <Card
            title="Salary, Rate & Fuel Policy Rule"
            subtitle={
              canManageComp
                ? 'Configure base monthly salary, per-job/per-day rates, and fuel reimbursement policy.'
                : 'Read-only view (compensation management permission required to edit).'
            }
          >
            {canManageComp ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setCompFormError('');
                  if (!compBuId.trim()) {
                    setCompFormError('Business Unit is required.');
                    return;
                  }
                  if (compEffectiveTo && compEffectiveFrom && compEffectiveTo < compEffectiveFrom) {
                    setCompFormError('Effective To date must be on or after Effective From date.');
                    return;
                  }
                  const baseAmt = compBaseAmount.trim() === '' ? 0 : Number(compBaseAmount);
                  const unitAmt = compPerUnitRate.trim() === '' ? 0 : Number(compPerUnitRate);
                  const otAmt = compOvertimeRate.trim() === '' ? 0 : Number(compOvertimeRate);
                  if (!Number.isFinite(baseAmt) || baseAmt < 0 || !Number.isFinite(unitAmt) || unitAmt < 0 || !Number.isFinite(otAmt) || otAmt < 0) {
                    setCompFormError('Salary and rate amounts must be non-negative numbers.');
                    return;
                  }
                  if (['fixed_monthly', 'hybrid_fixed_variable'].includes(compModelType) && baseAmt <= 0) {
                    setCompFormError('Enter a positive Base Monthly Salary (₹) for this model.');
                    return;
                  }
                  if (['per_day', 'per_cleaning', 'per_job', 'per_service', 'hybrid_fixed_variable'].includes(compModelType) && unitAmt <= 0) {
                    setCompFormError('Enter a positive Per-Unit / Per-Job Rate (₹) for this model.');
                    return;
                  }
                  const fuelRate = compFuelRatePerKm.trim() === '' ? 0 : Number(compFuelRatePerKm);
                  const fuelFixed = compFuelFixedAllowance.trim() === '' ? 0 : Number(compFuelFixedAllowance);
                  if (['per_km', 'hybrid'].includes(compFuelMode) && (!Number.isFinite(fuelRate) || fuelRate <= 0)) {
                    setCompFormError('Enter a positive Fuel Rate (₹/km) or switch Fuel Mode to None.');
                    return;
                  }
                  if (['fixed', 'hybrid'].includes(compFuelMode) && (!Number.isFinite(fuelFixed) || fuelFixed <= 0)) {
                    setCompFormError('Enter a positive Fixed Fuel Allowance (₹) or switch Fuel Mode to None.');
                    return;
                  }
                  createTrainingRuleMutation.mutate(
                    {
                      businessUnitId: compBuId.trim(),
                      staffId: compStaffId.trim() || null,
                      designationCode: compStaffId.trim() ? null : compCategory,
                      ruleName: compRuleName.trim() || `${compModelType} (${compStaffId.trim() ? 'Staff Override' : compCategory})`,
                      modelType: compModelType,
                      baseAmount: baseAmt,
                      perUnitRate: unitAmt,
                      overtimeHourlyRate: otAmt,
                      fuelPolicy: compFuelMode === 'none'
                        ? { mode: 'none', ratePerKm: 0, fixedAllowance: 0 }
                        : {
                            mode: compFuelMode,
                            ratePerKm: ['per_km', 'hybrid'].includes(compFuelMode) ? fuelRate : 0,
                            fixedAllowance: ['fixed', 'hybrid'].includes(compFuelMode) ? fuelFixed : 0,
                          },
                      fixedFuelAllowance: ['fixed', 'hybrid'].includes(compFuelMode) ? fuelFixed : 0,
                      effectiveFrom: compEffectiveFrom || undefined,
                      effectiveTo: compEffectiveTo || null,
                    },
                    {
                      onSuccess: () => {
                        queryClient.invalidateQueries({ queryKey: ['payrollFuelClaims'] });
                      },
                    }
                  );
                }}
                className="space-y-4"
              >
                {compFormError ? (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800" role="alert">
                    {compFormError}
                  </div>
                ) : null}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <Select
                    label="Business Unit"
                    value={compBuId}
                    onChange={(e) => setCompBuId(e.target.value)}
                    options={[
                      { value: '', label: 'Select Business Unit...' },
                      ...businessUnits.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
                    ]}
                    required
                  />
                  <Select
                    label="Staff Override (Optional)"
                    value={compStaffId}
                    onChange={(e) => setCompStaffId(e.target.value)}
                    options={[
                      { value: '', label: 'Apply to Category Default' },
                      ...staffList.map((s) => ({ value: s.id || s.dbId, label: `${s.name} (${s.staffCode || s.id})` })),
                    ]}
                  />
                  <Select
                    label="Staff Category"
                    disabled={Boolean(compStaffId)}
                    value={compCategory}
                    onChange={(e) => setCompCategory(e.target.value)}
                    options={[
                      { value: 'cleaner', label: 'Cleaner / Field Executive (cleaner)' },
                      { value: 'supervisor', label: 'Zone Supervisor (supervisor)' },
                      { value: 'city_manager', label: 'City Manager (city_manager)' },
                      { value: 'business_unit_admin', label: 'Business Unit Admin' },
                      { value: 'finance_admin', label: 'Finance Admin' },
                    ]}
                  />
                  <Select
                    label="Compensation Model"
                    value={compModelType}
                    onChange={(e) => setCompModelType(e.target.value)}
                    options={[
                      { value: 'fixed_monthly', label: 'Fixed Monthly Salary' },
                      { value: 'per_day', label: 'Per Day Wage' },
                      { value: 'per_cleaning', label: 'Per Cleaning (DCC)' },
                      { value: 'per_job', label: 'Per Job (Service)' },
                      { value: 'per_service', label: 'Per Service' },
                      { value: 'hybrid_fixed_variable', label: 'Hybrid Fixed + Variable' },
                    ]}
                  />
                  {['fixed_monthly', 'hybrid_fixed_variable'].includes(compModelType) ? (
                    <Input
                      label="Base Monthly Salary (₹)"
                      type="number"
                      min="0"
                      step="0.01"
                      value={compBaseAmount}
                      onChange={(e) => setCompBaseAmount(e.target.value)}
                      placeholder="e.g., 14000"
                    />
                  ) : null}
                  {['per_day', 'per_cleaning', 'per_job', 'per_service', 'hybrid_fixed_variable'].includes(compModelType) ? (
                    <Input
                      label={compModelType === 'per_day' ? 'Per-Day Rate (₹)' : 'Per-Job / Per-Cleaning Rate (₹)'}
                      type="number"
                      min="0"
                      step="0.01"
                      value={compPerUnitRate}
                      onChange={(e) => setCompPerUnitRate(e.target.value)}
                      placeholder="e.g., 450"
                    />
                  ) : null}
                  <Input
                    label="Overtime Hourly Rate (₹/hr)"
                    type="number"
                    min="0"
                    step="0.01"
                    value={compOvertimeRate}
                    onChange={(e) => setCompOvertimeRate(e.target.value)}
                    placeholder="Optional (0)"
                  />
                  <Select
                    label="Fuel Allowance Mode"
                    value={compFuelMode}
                    onChange={(e) => setCompFuelMode(e.target.value)}
                    options={[
                      { value: 'none', label: 'None / Pending Policy' },
                      { value: 'per_km', label: 'Per Kilometre (₹/km)' },
                      { value: 'fixed', label: 'Fixed Monthly Allowance (₹)' },
                      { value: 'hybrid', label: 'Hybrid (₹/km + Fixed Allowance)' },
                    ]}
                  />
                  {['per_km', 'hybrid'].includes(compFuelMode) ? (
                    <Input
                      label="Fuel Rate (₹/km)"
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={compFuelRatePerKm}
                      onChange={(e) => setCompFuelRatePerKm(e.target.value)}
                      placeholder="Enter approved ₹/km rate"
                      required
                    />
                  ) : null}
                  {['fixed', 'hybrid'].includes(compFuelMode) ? (
                    <Input
                      label="Fixed Fuel Allowance (₹/period)"
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={compFuelFixedAllowance}
                      onChange={(e) => setCompFuelFixedAllowance(e.target.value)}
                      placeholder="Enter fixed allowance"
                      required
                    />
                  ) : null}
                  <Input
                    label="Rule Name (Optional)"
                    value={compRuleName}
                    onChange={(e) => setCompRuleName(e.target.value)}
                    placeholder="e.g., Standard Cleaner Monthly"
                  />
                  <DatePicker
                    label="Effective From (IST)"
                    value={compEffectiveFrom}
                    onChange={(val) => setCompEffectiveFrom(val)}
                    required
                    clearable={false}
                  />
                  <DatePicker
                    label="Effective To (Optional)"
                    value={compEffectiveTo}
                    minDate={compEffectiveFrom}
                    onChange={(val) => setCompEffectiveTo(val)}
                  />
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" loading={createTrainingRuleMutation.isPending}>
                    Save Compensation &amp; Fuel Rule
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-xs text-slate-600">
                Your role has read-only access. Only <code>superadmin</code> and <code>business_unit_admin</code> (with{' '}
                <code>workforce.compensation.manage</code>) can configure compensation and fuel rules.
              </p>
            )}
          </Card>

          <Card
            title="Training Day Pay Policy"
            subtitle={
              canManageComp
                ? 'Configure per-category training pay mode and INR/day stipend with effective dates.'
                : 'Read-only view (compensation management permission required to edit).'
            }
          >
            {canManageComp ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setTpFormError('');
                  if (!tpBuId.trim()) {
                    setTpFormError('Business Unit ID is required.');
                    return;
                  }
                  if (tpEffectiveTo && tpEffectiveFrom && tpEffectiveTo < tpEffectiveFrom) {
                    setTpFormError('Effective To date must be on or after Effective From date.');
                    return;
                  }
                  let parsedRate = 0;
                  if (tpMode === 'fixed_stipend') {
                    parsedRate = Number(tpRate);
                    if (!tpRate || !Number.isFinite(parsedRate) || parsedRate <= 0) {
                      setTpFormError('Enter a valid positive stipend amount in ₹/day.');
                      return;
                    }
                  }
                  createTrainingRuleMutation.mutate({
                    businessUnitId: tpBuId.trim(),
                    cityId: tpCityId.trim() || null,
                    staffId: tpStaffId.trim() || null,
                    designationCode: tpCategory,
                    ruleName: `Training ${tpCategory} (${tpMode})`,
                    modelType: tpModelType,
                    trainingPayMode: tpMode,
                    trainingStipendRate: tpMode === 'fixed_stipend' ? parsedRate : 0,
                    replaceBasePayOnTrainingDays: true,
                    effectiveFrom: tpEffectiveFrom || undefined,
                    effectiveTo: tpEffectiveTo || null,
                  });
                }}
                className="space-y-4"
              >
                {tpFormError ? (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800" role="alert">
                    {tpFormError}
                  </div>
                ) : null}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <Select
                    label="Business Unit"
                    value={tpBuId}
                    onChange={(e) => setTpBuId(e.target.value)}
                    options={[
                      { value: '', label: 'Select Business Unit...' },
                      ...businessUnits.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
                    ]}
                    required
                  />
                  <Select
                    label="Staff Category"
                    value={tpCategory}
                    onChange={(e) => {
                      const cat = e.target.value;
                      setTpCategory(cat);
                      if (cat === 'cleaner') setTpMode('fixed_stipend');
                      else setTpMode('paid');
                    }}
                    options={[
                      { value: 'cleaner', label: 'Cleaner / Field Executive (cleaner)' },
                      { value: 'supervisor', label: 'Zone Supervisor (supervisor)' },
                      { value: 'city_manager', label: 'City Manager (city_manager)' },
                      { value: 'business_unit_admin', label: 'Business Unit Admin' },
                      { value: 'finance_admin', label: 'Finance Admin' },
                    ]}
                  />
                  <Select
                    label="Training Pay Mode"
                    value={tpMode}
                    onChange={(e) => setTpMode(e.target.value)}
                    options={[
                      { value: 'fixed_stipend', label: 'Fixed Stipend (₹/day)' },
                      { value: 'paid', label: 'Paid (Normal Compensation)' },
                      { value: 'unpaid', label: 'Unpaid (₹0)' },
                    ]}
                  />
                  {tpMode === 'fixed_stipend' ? (
                    <Input
                      label="Training Stipend Rate (₹/day)"
                      type="number"
                      min="1"
                      step="0.01"
                      value={tpRate}
                      onChange={(e) => setTpRate(e.target.value)}
                      placeholder="Enter INR per training day"
                      required
                    />
                  ) : null}
                  <Select
                    label="Base Compensation Model"
                    value={tpModelType}
                    onChange={(e) => setTpModelType(e.target.value)}
                    options={[
                      { value: 'per_cleaning', label: 'Per Cleaning (Piece-Rate)' },
                      { value: 'per_job', label: 'Per Job (Piece-Rate)' },
                      { value: 'fixed_monthly', label: 'Fixed Monthly' },
                      { value: 'hybrid_fixed_variable', label: 'Hybrid Fixed + Variable' },
                      { value: 'per_day', label: 'Per Day' },
                    ]}
                  />
                  <Input
                    label="City Override (Optional)"
                    value={tpCityId}
                    onChange={(e) => setTpCityId(e.target.value)}
                    placeholder="Optional cityId"
                  />
                  <Input
                    label="Staff Override (Optional)"
                    value={tpStaffId}
                    onChange={(e) => setTpStaffId(e.target.value)}
                    placeholder="Optional staffId"
                  />
                  <DatePicker
                    label="Effective From (IST)"
                    value={tpEffectiveFrom}
                    onChange={(val) => setTpEffectiveFrom(val)}
                    required
                    clearable={false}
                  />
                  <DatePicker
                    label="Effective To (Optional)"
                    value={tpEffectiveTo}
                    minDate={tpEffectiveFrom}
                    onChange={(val) => setTpEffectiveTo(val)}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600">
                    Effective Rule Preview:{' '}
                    {effectiveRuleQuery.data?.rule ? (
                      <strong>
                        {effectiveRuleQuery.data.rule.trainingPayMode || 'default'}
                        {effectiveRuleQuery.data.rule.trainingPayMode === 'fixed_stipend'
                          ? ` (${formatCurrency(effectiveRuleQuery.data.rule.trainingStipendRate)}/day)`
                          : ''}{' '}
                        · v{effectiveRuleQuery.data.rule.versionNumber}
                      </strong>
                    ) : (
                      <span>No explicit rule configured for this selection</span>
                    )}
                  </div>
                  <Button type="submit" variant="primary" loading={createTrainingRuleMutation.isPending}>
                    Save Training Pay Rule
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-xs text-slate-600">
                Your role has read-only access. Only <code>superadmin</code> and <code>business_unit_admin</code> (with{' '}
                <code>workforce.compensation.manage</code>) can configure training stipend rates.
              </p>
            )}
          </Card>

          <Card
            title="Staff Compensation Rules (Active & Historical)"
            subtitle="Rate changes create a new version without altering finalized historical payroll."
          >
            {rulesQuery.isError ? (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
                Unable to load compensation rules: {rulesQuery.error?.message || 'Unavailable'}
              </div>
            ) : (
              <DataTable
                columns={[
                  { key: 'scope', label: 'Scope / Category', render: (r) => <span className="text-xs font-medium text-slate-800">{resolveBuLabel(r.businessUnitId)} · {resolveScopeTarget(r.staffId, r.designationCode, 'Default')}</span> },
                  { key: 'type', label: 'Model', render: (r) => <StatusBadge label={formatBusinessStatus(r.modelType || r.compensationType || 'rule')} tone="info" /> },
                  {
                    key: 'rates',
                    label: 'Base / Unit Rate',
                    render: (r) => {
                      const parts = [];
                      if (Number(r.baseAmount || 0) > 0) parts.push(`${formatCurrency(r.baseAmount)}/mo`);
                      if (Number(r.perUnitRate || 0) > 0) parts.push(`${formatCurrency(r.perUnitRate)}/unit`);
                      return <span className="text-xs font-semibold text-slate-800">{parts.length > 0 ? parts.join(' + ') : '—'}</span>;
                    },
                  },
                  {
                    key: 'fuel',
                    label: 'Fuel Policy',
                    render: (r) => {
                      const rate = Number(r.fuelPolicy?.ratePerKm ?? r.attendanceAdjustmentRules?.fuelRatePerKm ?? 0);
                      const fixed = Number(r.fuelPolicy?.fixedAllowance ?? r.fixedFuelAllowance ?? 0);
                      const parts = [];
                      if (rate > 0) parts.push(`${formatCurrency(rate)}/km`);
                      if (fixed > 0) parts.push(`${formatCurrency(fixed)} fixed`);
                      return parts.length > 0
                        ? <span className="text-xs font-medium text-emerald-700">{parts.join(' + ')}</span>
                        : <span className="text-xs text-slate-400">Not configured</span>;
                    },
                  },
                  {
                    key: 'training',
                    label: 'Training Pay',
                    render: (r) =>
                      r.trainingPayMode === 'fixed_stipend' ? (
                        <span className="font-semibold text-emerald-700">{formatCurrency(r.trainingStipendRate)} / day</span>
                      ) : (
                        <StatusBadge label={formatBusinessStatus(r.trainingPayMode || 'unpaid')} tone={r.trainingPayMode === 'paid' ? 'success' : 'neutral'} />
                      ),
                  },
                  { key: 'ver', label: 'Version', render: (r) => <span className="font-mono text-xs">v{r.versionNumber || 1}</span> },
                  { key: 'effective', label: 'Effective Window', render: (r) => <span className="font-mono text-xs">{r.effectiveFrom || '—'} → {r.effectiveTo || 'Open'}</span> },
                ]}
                rows={rules}
                loading={rulesQuery.isLoading}
                emptyTitle="No compensation rules configured yet"
                keyField="id"
              />
            )}
          </Card>

          <Card title="Compensation Configuration Audit History" subtitle="Append-only rule version history">
            <DataTable
              columns={[
                { key: 'time', label: 'Timestamp', render: (e) => <span className="font-mono text-xs">{formatIstDateTime(e.createdAt)}</span> },
                { key: 'actor', label: 'Actor', render: (e) => <span className="text-xs font-medium">{e.actor}</span> },
                { key: 'target', label: 'BU / Category', render: (e) => <span className="text-xs font-medium text-slate-800">{resolveBuLabel(e.businessUnitId)} · {resolveScopeTarget(e.staffId, e.designationCode, '—')}</span> },
                { key: 'mode', label: 'Training Mode / Rate', render: (e) => <span className="text-xs">{e.trainingPayMode || '—'} {e.trainingPayMode === 'fixed_stipend' ? `(${formatCurrency(e.trainingStipendRate)}/day)` : ''}</span> },
                { key: 'ver', label: 'Version', render: (e) => <span className="font-mono text-xs">v{e.versionNumber}</span> },
              ]}
              rows={compAuditQuery.data?.events || []}
              loading={compAuditQuery.isLoading}
              emptyTitle="No configuration audit events recorded yet"
              keyField="id"
            />
          </Card>
        </div>
      ) : null}

      {activeTab === 'runs' ? (
        <Card
          title="Payroll Runs & Settlement Workflow"
          subtitle="Server-enforced lifecycle: Draft -> Calculate -> Submit -> Approve -> Finalize -> Settle"
          actions={
            canCalculate ? (
              <Button size="sm" variant="primary" icon="add" onClick={() => setNewRunOpen(true)}>
                New Payroll Run
              </Button>
            ) : null
          }
        >
          {runsQuery.isError ? (
            <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-800">
              Unable to load payroll runs: {runsQuery.error?.message || 'Unavailable'}
            </div>
          ) : (
            <DataTable
              columns={[
                { key: 'period', label: 'Period', render: (r) => <span className="font-mono text-xs font-semibold">{r.periodLabel || r.periodCode || r.period_code || r.id}</span> },
                { key: 'bu', label: 'Business Unit', render: (r) => <span className="text-xs">{businessUnits.find((b) => b.id === (r.businessUnitId || r.business_unit_id))?.name || r.businessUnitId || r.business_unit_id || '—'}</span> },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status || 'draft'} tone={runTone(r.status)} dot /> },
                { key: 'net', label: 'Total Net Payable', render: (r) => <span className="font-semibold">{(r.totalNetPayable ?? r.total_net_payable) !== undefined ? formatCurrency(r.totalNetPayable ?? r.total_net_payable) : '—'}</span> },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (r) => {
                    const st = String(r.status || 'draft').toLowerCase();
                    return (
                      <div className="flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); setSelectedRunId(r.id); }}>
                          Audit & Details
                        </Button>
                        {canCalculate && ['draft', 'calculated'].includes(st) ? (
                          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); runActionMutation.mutate({ runId: r.id, action: 'calculate' }); }}>
                            Calculate
                          </Button>
                        ) : null}
                        {canCalculate && st === 'calculated' ? (
                          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); runActionMutation.mutate({ runId: r.id, action: 'submit' }); }}>
                            Submit
                          </Button>
                        ) : null}
                        {canApprove && st === 'pending_approval' ? (
                          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); runActionMutation.mutate({ runId: r.id, action: 'approve' }); }}>
                            Approve
                          </Button>
                        ) : null}
                        {canFinalize && st === 'approved' ? (
                          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); runActionMutation.mutate({ runId: r.id, action: 'finalize' }); }}>
                            Finalize
                          </Button>
                        ) : null}
                        {canSettle && ['finalized', 'partially_settled'].includes(st) ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSettleTargetRun(r);
                              setSettleForm({
                                staffId: '',
                                amount: '',
                                paymentMode: 'bank_transfer',
                                paymentDate: getCurrentIstDate(),
                                referenceNumber: '',
                                notes: '',
                                idempotencyKey: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `settle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                              });
                            }}
                          >
                            Settle
                          </Button>
                        ) : null}
                        {canReverse && ['calculated', 'pending_approval', 'approved', 'finalized'].includes(st) ? (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReverseTargetRun(r);
                              setReverseReason('');
                            }}
                          >
                            Reverse
                          </Button>
                        ) : null}
                      </div>
                    );
                  },
                },
              ]}
              rows={runs}
              loading={runsQuery.isLoading}
              emptyTitle="No payroll runs recorded yet"
              keyField="id"
            />
          )}
        </Card>
      ) : null}

      <Dialog
        open={newRunOpen}
        onClose={() => setNewRunOpen(false)}
        title="Create Payroll Run"
        subtitle="Creates a draft payroll period for calculation and approval"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewRunOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={createRunMutation.isPending}
              onClick={() =>
                createRunMutation.mutate({
                  businessUnitId: tpBuId || businessUnits[0]?.id,
                  periodCode: runPeriodCode.trim(),
                  startDate: runStartDate,
                  endDate: runEndDate,
                })
              }
            >
              Create Run
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Select
            label="Business Unit"
            value={tpBuId}
            onChange={(e) => setTpBuId(e.target.value)}
            options={[
              { value: '', label: 'Select Business Unit...' },
              ...businessUnits.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
            ]}
          />
          <Input label="Period Code" value={runPeriodCode} onChange={(e) => setRunPeriodCode(e.target.value)} required />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker label="Start Date (IST)" value={runStartDate} onChange={(val) => setRunStartDate(val)} required clearable={false} />
            <DatePicker label="End Date (IST)" value={runEndDate} minDate={runStartDate} onChange={(val) => setRunEndDate(val)} required clearable={false} />
          </div>
        </div>
      </Dialog>

      {activeTab === 'permissions' ? (
        <Card title="Payroll Access Permissions" subtitle="Your current permissions for compensation and payroll actions">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {[
              ['View Payroll & Runs', canViewPayroll],
              ['Manage Compensation Rules', canManageComp],
              ['Calculate Payroll Runs', canCalculate],
              ['Approve Payroll Runs', canApprove],
              ['Finalize Payroll Runs', canFinalize],
              ['Settle Payouts', canSettle],
              ['Reverse Payroll Runs', canReverse],
            ].map(([perm, allowed]) => (
              <div key={perm} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                <span className="font-medium text-slate-800">{perm}</span>
                <StatusBadge label={allowed ? 'Granted' : 'Restricted'} tone={allowed ? 'success' : 'danger'} />
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <Dialog
        open={Boolean(settleTargetRun)}
        onClose={() => setSettleTargetRun(null)}
        title={`Settle Payroll Run — ${settleTargetRun?.periodLabel || settleTargetRun?.period_code || settleTargetRun?.id || ''}`}
        subtitle="Marks finalized payroll run as settled (manual payout reference)"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSettleTargetRun(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={runActionMutation.isPending}
              disabled={!settleForm.staffId || !settleForm.amount || Number(settleForm.amount) <= 0}
              onClick={() =>
                runActionMutation.mutate({
                  runId: settleTargetRun.id,
                  action: 'settle',
                  body: {
                    staffId: settleForm.staffId,
                    amount: Number(settleForm.amount),
                    paymentMethod: settleForm.paymentMode,
                    paymentDate: settleForm.paymentDate,
                    referenceUtr: settleForm.referenceNumber.trim() || null,
                    notes: settleForm.notes.trim() || null,
                    idempotencyKey: settleForm.idempotencyKey || undefined,
                  },
                })
              }
            >
              Confirm Settlement
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Select
            label="Staff Member"
            value={settleForm.staffId}
            onChange={(e) => {
              const sid = e.target.value;
              const summaryRow = (runDetailQuery.data?.run?.staffSummary || []).find((s) => String(s.staffId) === String(sid));
              const remaining = summaryRow ? Math.max(0, Number(summaryRow.netPayable || 0) - Number(summaryRow.settledAmount || 0)) : '';
              setSettleForm((f) => ({ ...f, staffId: sid, amount: remaining !== '' ? String(remaining) : f.amount }));
            }}
            options={[
              { value: '', label: 'Select staff...' },
              ...((runDetailQuery.data?.run?.staffSummary || []).map((s) => ({
                value: s.staffId,
                label: `${s.staffName} (${s.staffCode || ''}) — Net ${formatCurrency(s.netPayable)}`,
              }))),
            ]}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Settlement Amount (₹)"
              type="number"
              min="1"
              step="0.01"
              value={settleForm.amount}
              onChange={(e) => setSettleForm((f) => ({ ...f, amount: e.target.value }))}
            />
            <Input
              label="Payment Date"
              type="date"
              value={settleForm.paymentDate}
              onChange={(e) => setSettleForm((f) => ({ ...f, paymentDate: e.target.value }))}
            />
          </div>
          <Select
            label="Settlement Mode"
            value={settleForm.paymentMode}
            onChange={(e) => setSettleForm((f) => ({ ...f, paymentMode: e.target.value }))}
            options={[
              { value: 'bank_transfer', label: 'Bank Transfer / NEFT / IMPS' },
              { value: 'upi', label: 'UPI' },
              { value: 'cash', label: 'Cash' },
              { value: 'other', label: 'Other' },
            ]}
          />
          <Input
            label="Payout Reference (UTR / Txn ID)"
            value={settleForm.referenceNumber}
            onChange={(e) => setSettleForm((f) => ({ ...f, referenceNumber: e.target.value }))}
            placeholder="e.g. NEFT-2026-001"
          />
          <Input
            label="Notes (optional)"
            value={settleForm.notes}
            onChange={(e) => setSettleForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </div>
      </Dialog>

      <Drawer
        open={Boolean(selectedRunId)}
        onClose={() => setSelectedRunId(null)}
        title={selectedRun ? `Payroll Run ${selectedRun.periodLabel || selectedRun.period_code || selectedRun.id}` : 'Payroll Run Details'}
        subtitle={selectedRun ? `Status: ${selectedRun.status || 'draft'}` : ''}
      >
        <div className="space-y-5">
          {(() => {
            const detail = runDetailQuery.data?.run || {};
            const exceptions = detail.configurationExceptions || [];
            const unresolved = exceptions.filter((ex) => ex.resolutionStatus !== 'resolved');
            const showConfigBlock = exceptions.length > 0 || detail.isStale;
            if (!showConfigBlock) return null;
            const runStatus = String(detail.status || '').toLowerCase();
            const canRecalc = canCalculate && ['draft', 'calculated', 'pending_approval', 'approved'].includes(runStatus);
            return (
              <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/70 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-amber-950">Configuration Required</div>
                  {canRecalc && detail.isStale ? (
                    <Button
                      size="xs"
                      variant="primary"
                      loading={runActionMutation.isPending}
                      onClick={() => runActionMutation.mutate({ runId: detail.id, action: 'calculate' })}
                    >
                      Recalculate Payroll
                    </Button>
                  ) : null}
                </div>
                {unresolved.length > 0 ? (
                  <p className="text-xs text-amber-900">
                    Payroll cannot be approved until staff configuration issues are resolved.
                  </p>
                ) : detail.isStale ? (
                  <p className="text-xs text-amber-900">
                    Attendance, leave, advances, or compensation rules changed after the last run. Please recalculate this payroll before approval so payable days and net amounts stay accurate.
                  </p>
                ) : null}
                <div className="space-y-1.5">
                  {exceptions.map((ex) => (
                    <div
                      key={`${ex.staffId}-${ex.code}`}
                      className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-white border border-amber-200/80 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">
                          {ex.staffName} — {ex.reason}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Affected dates: {(ex.affectedDates || []).slice(0, 5).join(', ')}
                          {(ex.affectedDates || []).length > 5 ? ` (+${ex.affectedDates.length - 5} more)` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <IssueIndicator
                          label={ex.resolutionStatus === 'resolved' ? 'Resolved' : 'Action needed'}
                          tone={ex.resolutionStatus === 'resolved' ? 'success' : 'warning'}
                          size="sm"
                        />
                        {ex.resolutionStatus !== 'resolved' ? (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setSelectedRunId(null);
                              navigate(ex.code === 'ATTENDANCE_UNVERIFIED' ? '/staff?tab=attendance' : '/security?tab=workforce_config');
                            }}
                          >
                            {ex.code === 'ATTENDANCE_UNVERIFIED' ? 'Review Attendance' : 'Configure Shift'}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          <div>
            <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Month-End Per-Staff Payroll Summary</h4>
            {runDetailQuery.isLoading ? (
              <div className="text-xs text-slate-500">Loading run line items...</div>
            ) : runDetailQuery.isError ? (
              <div className="text-xs text-rose-700">Failed to load run details: {runDetailQuery.error?.message}</div>
            ) : (() => {
              const detail = runDetailQuery.data?.run || {};
              const summaryRows = detail.staffSummary || [];
              if (summaryRows.length === 0) {
                return (
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600">
                    No calculated line items yet. Run <strong>Calculate</strong> on a draft run to generate staff payslip lines.
                  </div>
                );
              }
              return (
                <div className="space-y-2">
                  {summaryRows.map((row) => {
                    const remaining = Math.max(0, Number(row.netPayable || 0) - Number(row.settledAmount || 0));
                    return (
                      <div key={row.staffId} className="p-3 rounded-xl border border-slate-200 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-slate-900">{row.staffName}</span>{' '}
                            <span className="font-mono text-slate-500">({row.staffCode || '—'})</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusBadge label={row.settlementStatus || row.status} tone={runTone(row.settlementStatus)} />
                            {canSettle && ['finalized', 'partially_settled'].includes(String(detail.status || '').toLowerCase()) && remaining > 0 ? (
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => {
                                  setSettleTargetRun(detail);
                                  setSettleForm({
                                    staffId: row.staffId,
                                    amount: String(remaining),
                                    paymentMode: 'bank_transfer',
                                    paymentDate: getCurrentIstDate(),
                                    referenceNumber: '',
                                    notes: '',
                                    idempotencyKey: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `settle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                                  });
                                }}
                              >
                                Mark Paid
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                          <div><span className="text-slate-500">Gross:</span> <strong>{formatCurrency(row.gross)}</strong></div>
                          <div><span className="text-slate-500">Deductions:</span> <strong className="text-rose-600">-{formatCurrency(row.deductions)}</strong></div>
                          <div><span className="text-slate-500">Adv. Recovery:</span> <strong className="text-amber-700">-{formatCurrency(row.advanceRecovery)}</strong></div>
                          <div><span className="text-slate-500">Net Payable:</span> <strong className="text-emerald-700">{formatCurrency(row.netPayable)}</strong></div>
                          <div><span className="text-slate-500">Settled:</span> <strong>{formatCurrency(row.settledAmount)}</strong></div>
                        </div>
                        {row.shiftNotConfiguredDays > 0 ? (
                          <div className="text-[11px] text-amber-700 font-medium">
                            Flagged: {row.shiftNotConfiguredDays} day(s) with shift not configured (no deduction)
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Settlement History &amp; Payout UTR</h4>
            {runDetailQuery.isLoading ? (
              <div className="text-xs text-slate-500">Loading settlement history...</div>
            ) : (() => {
              const settlements = runDetailQuery.data?.run?.settlements || [];
              if (settlements.length === 0) {
                return <div className="text-xs text-slate-500">No salary settlements recorded for this run.</div>;
              }
              return (
                <div className="space-y-2">
                  {settlements.map((st) => (
                    <div key={st.id} className="p-2.5 rounded-xl border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-800">
                          {st.staff_name || resolveScopeTarget(st.staff_id, null, 'Staff')}{' '}
                          <span className="font-mono text-slate-500">({st.staff_code || String(st.staff_id).slice(0, 8)})</span>
                        </div>
                        <div className="text-slate-500">
                          {st.payment_method || 'bank_transfer'} · UTR: <span className="font-mono">{st.reference_utr || '—'}</span> · By {st.recorded_by || 'finance'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-semibold text-emerald-700">{formatCurrency(st.amount)}</div>
                        <div className="text-slate-500 font-mono">{formatIstDateTime(st.created_at || st.payment_date)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Audit Events</h4>
            {auditQuery.isLoading ? (
              <div className="text-xs text-slate-500">Loading audit events...</div>
            ) : auditQuery.isError ? (
              <div className="text-xs text-rose-700">Failed to load audit events: {auditQuery.error?.message}</div>
            ) : (auditQuery.data?.events || []).length === 0 ? (
              <div className="text-xs text-slate-500">No audit events recorded for this run.</div>
            ) : (
              <div className="space-y-2">
                {(auditQuery.data?.events || []).map((ev, idx) => (
                  <div key={ev.id || idx} className="p-2.5 rounded-xl border border-slate-200 text-xs flex justify-between">
                    <div>
                      <div className="font-semibold text-slate-800">{ev.eventType || ev.action || 'event'}</div>
                      <div className="text-slate-500">{ev.actor || 'system'}</div>
                    </div>
                    <div className="text-slate-500 font-mono">{formatIstDateTime(ev.createdAt || ev.timestamp)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Drawer>

      <Dialog
        open={Boolean(reverseTargetRun)}
        onClose={() => setReverseTargetRun(null)}
        title={`Reverse Payroll Run — ${reverseTargetRun?.periodLabel || reverseTargetRun?.period_code || ''}`}
        subtitle="Provide a reason for reversing this payroll run. Reversals are permanently logged."
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReverseTargetRun(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={runActionMutation.isPending}
              disabled={!reverseReason.trim()}
              onClick={() => {
                const target = reverseTargetRun;
                const reason = reverseReason.trim();
                setReverseTargetRun(null);
                setReverseReason('');
                if (target && reason) {
                  runActionMutation.mutate({ runId: target.id, action: 'reverse', body: { reason } });
                }
              }}
            >
              Confirm Reversal
            </Button>
          </div>
        }
      >
        <Input
          label="Reversal Reason"
          required
          placeholder="e.g. Incorrect attendance data for period"
          value={reverseReason}
          onChange={(e) => setReverseReason(e.target.value)}
          autoFocus
        />
      </Dialog>
    </div>
  );
}

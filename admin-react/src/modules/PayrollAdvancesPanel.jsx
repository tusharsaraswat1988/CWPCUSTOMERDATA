import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Button, Card, DataTable, Input, Select, StatusBadge, statusToneFor, useToast } from '../components/ui';
import { formatCurrency, restRequest } from '../lib/apiClient';
import { formatIstDateDisplay, getCurrentIstDate } from '../lib/dateTime';

export default function PayrollAdvancesPanel({ canApprove = false, canManageComp = false }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [advForm, setAdvForm] = useState({
    staffId: '',
    amount: '',
    recoveryPerPeriod: '',
    issuedDate: getCurrentIstDate(),
  });

  const [policyForm, setPolicyForm] = useState({
    blockMinutes: '30',
    roundingMode: 'floor',
    graceMinutes: '60',
    halfDayThresholdRatio: '0.5',
    weeklyOffPaid: true,
    hourlyProration: false,
    absentDeductionBasis: 'fixed_30_days',
    advanceRecoveryMode: 'full_balance',
  });

  const staffQuery = useQuery({
    queryKey: ['v1-workforce-staff-list'],
    queryFn: () => restRequest('/api/v1/workforce/staff').catch(() => ({ staff: [] })),
  });
  const advancesQuery = useQuery({
    queryKey: ['v1-payroll-advances'],
    queryFn: () => restRequest('/api/v1/payroll/advances'),
  });
  const policyQuery = useQuery({
    queryKey: ['v1-payroll-attendance-policy'],
    queryFn: () => restRequest('/api/v1/payroll/attendance-policy'),
  });
  const overridesQuery = useQuery({
    queryKey: ['v1-payroll-attendance-overrides'],
    queryFn: () => restRequest('/api/v1/payroll/attendance-overrides'),
  });

  useEffect(() => {
    const p = policyQuery.data?.policy;
    if (p) {
      setPolicyForm({
        blockMinutes: String(p.blockMinutes ?? 30),
        roundingMode: p.roundingMode || 'floor',
        graceMinutes: String(p.graceMinutes ?? 60),
        halfDayThresholdRatio: String(p.halfDayThresholdRatio ?? 0.5),
        weeklyOffPaid: p.weeklyOffPaid !== false,
        hourlyProration: Boolean(p.hourlyProration),
        absentDeductionBasis: p.absentDeductionBasis || 'fixed_30_days',
        advanceRecoveryMode: p.advanceRecoveryMode || 'full_balance',
      });
    }
  }, [policyQuery.data]);

  const createAdvanceMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/payroll/advances', {
        method: 'POST',
        body: {
          staffId: advForm.staffId,
          amount: Number(advForm.amount),
          recoveryPerPeriod: advForm.recoveryPerPeriod === '' ? 0 : Number(advForm.recoveryPerPeriod),
          issuedDate: advForm.issuedDate,
        },
      }),
    onSuccess: () => {
      toast.success('Staff advance recorded.');
      setAdvForm((f) => ({ ...f, amount: '', recoveryPerPeriod: '' }));
      queryClient.invalidateQueries({ queryKey: ['v1-payroll-advances'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to record advance'),
  });

  const cancelAdvanceMutation = useMutation({
    mutationFn: (id) => restRequest(`/api/v1/payroll/advances/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: { reason: 'Admin cancelled' } }),
    onSuccess: () => {
      toast.success('Advance cancelled.');
      queryClient.invalidateQueries({ queryKey: ['v1-payroll-advances'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to cancel advance'),
  });

  const savePolicyMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/payroll/attendance-policy', {
        method: 'PUT',
        body: {
          blockMinutes: Number(policyForm.blockMinutes || 30),
          roundingMode: policyForm.roundingMode,
          graceMinutes: Number(policyForm.graceMinutes || 60),
          halfDayThresholdRatio: Number(policyForm.halfDayThresholdRatio || 0.5),
          weeklyOffPaid: Boolean(policyForm.weeklyOffPaid),
          hourlyProration: Boolean(policyForm.hourlyProration),
          absentDeductionBasis: policyForm.absentDeductionBasis,
          advanceRecoveryMode: policyForm.advanceRecoveryMode,
        },
      }),
    onSuccess: () => {
      toast.success('Attendance & deduction policy saved.');
      queryClient.invalidateQueries({ queryKey: ['v1-payroll-attendance-policy'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save policy'),
  });

  const staffList = staffQuery.data?.staff || [];
  const staffOptions = [
    { value: '', label: 'Select staff...' },
    ...staffList.map((s) => {
      const staffName = s.fullName || s.name || s.staffName || 'Staff Member';
      const staffCode = s.staffCode || s.staff_code || '';
      return {
        value: s.dbId || s.id,
        label: staffCode ? `${staffName} (${staffCode})` : staffName,
      };
    }),
  ];
  const advances = advancesQuery.data?.advances || [];
  const overrides = overridesQuery.data?.overrides || [];

  return (
    <div className="space-y-6">
      <Card title="Staff Advances & Recovery" subtitle="Track salary advances issued to staff and period-by-period recovery">
        {canApprove && (
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end mb-4 p-3 rounded-xl bg-slate-50 border border-slate-200">
            <Select
              label="Staff Member"
              value={advForm.staffId}
              options={staffOptions}
              onChange={(e) => setAdvForm((f) => ({ ...f, staffId: e.target.value }))}
            />
            <Input
              label="Advance Amount (₹)"
              type="number"
              min="1"
              value={advForm.amount}
              onChange={(e) => setAdvForm((f) => ({ ...f, amount: e.target.value }))}
            />
            <Input
              label="Recovery / Period (₹, 0=full)"
              type="number"
              min="0"
              value={advForm.recoveryPerPeriod}
              onChange={(e) => setAdvForm((f) => ({ ...f, recoveryPerPeriod: e.target.value }))}
            />
            <Input
              label="Issued Date"
              type="date"
              value={advForm.issuedDate}
              onChange={(e) => setAdvForm((f) => ({ ...f, issuedDate: e.target.value }))}
            />
            <Button
              variant="primary"
              loading={createAdvanceMutation.isPending}
              disabled={!advForm.staffId || !advForm.amount}
              onClick={() => createAdvanceMutation.mutate()}
            >
              Issue Advance
            </Button>
          </div>
        )}

        <DataTable
          rows={advances}
          emptyTitle="No staff advances recorded"
          columns={[
            {
              key: 'staff',
              label: 'Staff',
              render: (r) => (
                <div>
                  <div className="font-medium text-slate-900">
                    {r.staff_name || '—'} {r.staff_code ? `(${r.staff_code})` : ''}
                  </div>
                  {r.source_type === 'customer_collection' ? (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-amber-800">
                      <StatusBadge label={`Customer Cash${r.source_receipt_number ? ` · ${r.source_receipt_number}` : ''}`} tone="warning" />
                      {r.source_customer_name ? <span>{r.source_customer_name}</span> : null}
                    </div>
                  ) : null}
                </div>
              ),
            },
            { key: 'amount', label: 'Issued', render: (r) => formatCurrency(r.amount) },
            { key: 'remaining', label: 'Remaining', render: (r) => formatCurrency(r.remaining_balance) },
            { key: 'rec', label: 'Recovery / Period', render: (r) => (Number(r.recovery_per_period) > 0 ? formatCurrency(r.recovery_per_period) : 'Full balance') },
            { key: 'date', label: 'Issued Date', render: (r) => String(r.issued_date || '').slice(0, 10) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status || 'active'} tone={statusToneFor(r.status)} dot /> },
            {
              key: 'actions',
              label: '',
              render: (r) =>
                canApprove && r.status === 'active' ? (
                  <Button size="sm" variant="ghost" onClick={() => cancelAdvanceMutation.mutate(r.id)}>
                    Cancel
                  </Button>
                ) : null,
            },
          ]}
        />
      </Card>

      <Card title="Hours-Worked & Deduction Policy (Org Configuration)" subtitle="No hardcoded shifts or rates; controls block rounding, grace, half-day, and advance recovery">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Input
            label="Block Size (min)"
            type="number"
            min="1"
            value={policyForm.blockMinutes}
            onChange={(e) => setPolicyForm((f) => ({ ...f, blockMinutes: e.target.value }))}
          />
          <Select
            label="Rounding Mode"
            value={policyForm.roundingMode}
            options={[
              { value: 'floor', label: 'Round Down' },
              { value: 'ceil', label: 'Round Up' },
              { value: 'nearest', label: 'Nearest Block' },
            ]}
            onChange={(e) => setPolicyForm((f) => ({ ...f, roundingMode: e.target.value }))}
          />
          <Input
            label="Grace Shortfall (min)"
            type="number"
            min="0"
            value={policyForm.graceMinutes}
            onChange={(e) => setPolicyForm((f) => ({ ...f, graceMinutes: e.target.value }))}
          />
          <Input
            label="Half-Day Threshold Ratio"
            type="number"
            step="0.05"
            min="0.1"
            max="0.9"
            value={policyForm.halfDayThresholdRatio}
            onChange={(e) => setPolicyForm((f) => ({ ...f, halfDayThresholdRatio: e.target.value }))}
          />
          <Select
            label="Absent Deduction Basis"
            value={policyForm.absentDeductionBasis}
            options={[
              { value: 'calendar_days', label: 'Calendar days in period' },
              { value: 'working_days', label: 'Working days (excl. weekly off)' },
              { value: 'fixed_30_days', label: 'Fixed 30 days' },
            ]}
            onChange={(e) => setPolicyForm((f) => ({ ...f, absentDeductionBasis: e.target.value }))}
          />
          <Select
            label="Advance Recovery Mode"
            value={policyForm.advanceRecoveryMode}
            options={[
              { value: 'installment', label: 'Per-period installment' },
              { value: 'full_balance', label: 'Full remaining balance' },
            ]}
            onChange={(e) => setPolicyForm((f) => ({ ...f, advanceRecoveryMode: e.target.value }))}
          />
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-5">
            <input
              type="checkbox"
              checked={policyForm.weeklyOffPaid}
              onChange={(e) => setPolicyForm((f) => ({ ...f, weeklyOffPaid: e.target.checked }))}
            />
            Weekly Off Paid
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-5">
            <input
              type="checkbox"
              checked={policyForm.hourlyProration}
              onChange={(e) => setPolicyForm((f) => ({ ...f, hourlyProration: e.target.checked }))}
            />
            Hourly Proration (instead of thresholds)
          </label>
        </div>
        {canManageComp && (
          <div className="flex justify-end mt-4">
            <Button variant="primary" loading={savePolicyMutation.isPending} onClick={() => savePolicyMutation.mutate()}>
              Save Policy
            </Button>
          </div>
        )}
      </Card>

      <Card
        title="Attendance Overrides (Authoritative Staff Attendance View)"
        subtitle="Attendance overrides are created, reviewed, and reverted on the Staff & Workforce Attendance screen (OD-PHC-03)."
        actions={
          <Link href="/staff">
            <Button size="sm" variant="secondary" icon="open_in_new">
              Manage Overrides in Staff &amp; Attendance
            </Button>
          </Link>
        }
      >
        <DataTable
          rows={overrides}
          emptyTitle="No attendance overrides recorded"
          columns={[
            {
              key: 'staff',
              label: 'Staff',
              render: (r) => (
                <div>
                  <div className="font-medium text-slate-900">
                    {r.staff_name || '—'} {r.staff_code ? `(${r.staff_code})` : ''}
                  </div>
                  {r.source_type === 'customer_collection' ? (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-amber-800">
                      <StatusBadge label={`Customer Cash${r.source_receipt_number ? ` · ${r.source_receipt_number}` : ''}`} tone="warning" />
                      {r.source_customer_name ? <span>{r.source_customer_name}</span> : null}
                    </div>
                  ) : null}
                </div>
              ),
            },
            { key: 'date', label: 'Date', render: (r) => formatIstDateDisplay(r.attendance_date, { compact: true }) },
            { key: 'status', label: 'Override Status', render: (r) => <StatusBadge label={r.day_status || 'full'} tone={statusToneFor(r.day_status)} /> },
            { key: 'reason', label: 'Reason', render: (r) => r.reason || '—' },
            { key: 'by', label: 'By', render: (r) => r.overridden_by || 'admin' },
          ]}
        />
      </Card>
    </div>
  );
}

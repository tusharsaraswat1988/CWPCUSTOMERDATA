import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { formatCurrency, restRequest } from '../lib/apiClient';
import { formatIstDateDisplay, getCurrentIstDate } from '../lib/dateTime';
import { Card, StatusBadge, Button, Input, useToast } from '../components/ui';
import { DependencyErrorBanner } from '../components/OperationalStatePanel';

/**
 * Staff 360 Contextual Panels (Architecture V2 Ch. 07)
 * Strictly permission-gated:
 * - Salary, Advances, Fuel Claims require 'workforce.payroll.view' (never exposed to cleaners or Staff PWA D-18)
 * - Staff-held collections require 'finance.ar.view'
 */

export function StaffPerformancePanel({ staff }) {
  const staffId = staff?.dbId || staff?.id;
  const historyQuery = useQuery({
    queryKey: ['staff-360-history', staffId],
    queryFn: () => restRequest(`/api/v1/workforce/staff/${encodeURIComponent(staffId)}/history`),
    enabled: Boolean(staffId),
    staleTime: 30_000,
  });
  const trainingQuery = useQuery({
    queryKey: ['staff-360-training'],
    queryFn: () => restRequest('/api/v1/workforce/training-sessions-v2'),
    enabled: Boolean(staffId),
    staleTime: 60_000,
  });

  const events = useMemo(() => {
    const data = historyQuery.data || {};
    return Array.isArray(data.history) ? data.history : Array.isArray(data.jobs) ? data.jobs : [];
  }, [historyQuery.data]);

  const completedCount = events.filter((e) => ['completed', 'verified', 'done'].includes(String(e.status || '').toLowerCase())).length;
  const pendingCount = events.filter((e) => ['scheduled', 'assigned', 'in_progress', 'pending'].includes(String(e.status || '').toLowerCase())).length;

  const staffTraining = useMemo(() => {
    const sessions = trainingQuery.data?.sessions || [];
    return sessions.filter((s) =>
      Array.isArray(s.attendance)
        ? s.attendance.some((a) => String(a.staff_id) === String(staffId))
        : false
    );
  }, [trainingQuery.data, staffId]);

  return (
    <div className="space-y-4 text-xs">
      {historyQuery.isError ? (
        <DependencyErrorBanner
          title="Work history unavailable"
          message={historyQuery.error?.message || 'Unable to load assigned work and completion history.'}
          onRetry={() => historyQuery.refetch()}
        />
      ) : (
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-slate-500">Total Records</div>
            <div className="text-lg font-bold text-slate-900 mt-0.5 tabular-nums">
              {historyQuery.isLoading ? '—' : events.length}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
            <div className="text-emerald-800">Completed</div>
            <div className="text-lg font-bold text-emerald-900 mt-0.5 tabular-nums">
              {historyQuery.isLoading ? '—' : completedCount}
            </div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
            <div className="text-amber-800">Open / Pending</div>
            <div className="text-lg font-bold text-amber-900 mt-0.5 tabular-nums">
              {historyQuery.isLoading ? '—' : pendingCount}
            </div>
          </div>
        </div>
      )}

      <Card
        title="Training History"
        subtitle="Verified training sessions recorded for this staff member"
        actions={
          <Link href="/staff?tab=schedule" className="text-[11px] font-semibold text-blue-700 hover:underline">
            All Training →
          </Link>
        }
        padding="p-3"
      >
        {trainingQuery.isError ? (
          <DependencyErrorBanner
            title="Training records unavailable"
            message={trainingQuery.error?.message || 'Unable to load training sessions.'}
            onRetry={() => trainingQuery.refetch()}
          />
        ) : trainingQuery.isLoading ? (
          <div className="text-slate-500">Loading training history...</div>
        ) : staffTraining.length === 0 ? (
          <div className="text-slate-500">No training attendance records linked yet.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {staffTraining.map((s) => (
              <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{s.title}</div>
                  <div className="text-[11px] text-slate-500">{formatIstDateDisplay(s.training_date, { compact: true })}</div>
                </div>
                <StatusBadge label="Recorded" tone="success" />
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export function StaffSalaryAndAdvancesPanel({ staff, canViewPayroll, canApprove = false }) {
  const staffId = staff?.dbId || staff?.id;

  const client = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState(null);
  const issue = useMutation({
    mutationFn: (draft) => restRequest('/api/v1/payroll/advances', {
      method: 'POST', body: { staffId: draft.staffId, amount: Number(draft.amount), recoveryPerPeriod: Number(draft.recovery || 0), issuedDate: draft.date },
    }),
    onSuccess: () => {
      setForm(null);
      toast.success('Staff advance recorded.');
      client.invalidateQueries({ queryKey: ['staff-360-advances'] });
      client.invalidateQueries({ queryKey: ['v1-payroll-advances'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to record advance'),
  });
  const rulesQuery = useQuery({
    queryKey: ['staff-360-comp-rules'],
    queryFn: () => restRequest('/api/v1/payroll/compensation-rules'),
    enabled: Boolean(canViewPayroll && staffId),
    staleTime: 60_000,
  });

  const advancesQuery = useQuery({
    queryKey: ['staff-360-advances', staffId],
    queryFn: () => restRequest(`/api/v1/payroll/advances?staffId=${encodeURIComponent(staffId)}`),
    enabled: Boolean(canViewPayroll && staffId),
    staleTime: 30_000,
  });

  const fuelQuery = useQuery({
    queryKey: ['staff-360-fuel', staffId],
    queryFn: () => restRequest('/api/v1/payroll/fuel-claims'),
    enabled: Boolean(canViewPayroll && staffId),
    staleTime: 30_000,
  });

  const effectiveRule = useMemo(() => {
    const rules = rulesQuery.data?.rules || [];
    const direct = rules.find((r) => String(r.staffId || r.staff_id || '') === String(staffId));
    if (direct) return { ...direct, _scope: 'Individual Override' };
    const byDesig = rules.find(
      (r) =>
        !(r.staffId || r.staff_id) &&
        String(r.designationCode || r.designation_code || '').toLowerCase() ===
          String(staff?.designationId || staff?.designation_id || 'cleaner').toLowerCase()
    );
    return byDesig ? { ...byDesig, _scope: 'Designation Default' } : null;
  }, [rulesQuery.data, staffId, staff]);

  const advances = useMemo(() => {
    const list = advancesQuery.data?.advances || [];
    return list.filter((a) => !a.staff_id || String(a.staff_id) === String(staffId));
  }, [advancesQuery.data, staffId]);

  const outstandingAdvanceTotal = advances
    .filter((a) => ['active', 'open', 'approved', 'partially_recovered'].includes(String(a.status || '').toLowerCase()))
    .reduce((sum, a) => sum + Number(a.remaining_amount ?? a.balance_amount ?? a.amount ?? 0), 0);

  const staffFuelClaims = useMemo(() => {
    const claims = fuelQuery.data?.claims || [];
    return claims.filter((c) => String(c.staff_id || c.staffId || '') === String(staffId));
  }, [fuelQuery.data, staffId]);

  if (!canViewPayroll) {
    return (
      <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
        Your current role does not have permission to view salary, advances, or fuel claims.
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {/* Effective Compensation */}
      <Card
        title="Effective Salary Configuration"
        subtitle={effectiveRule ? effectiveRule._scope : 'No rule linked yet'}
        actions={
          <Link href="/settings?section=salary" className="text-[11px] font-semibold text-blue-700 hover:underline">
            Edit Rule →
          </Link>
        }
        padding="p-3"
      >
        {rulesQuery.isError ? (
          <DependencyErrorBanner
            title="Compensation rules unavailable"
            message={rulesQuery.error?.message || 'Unable to verify salary configuration.'}
            onRetry={() => rulesQuery.refetch()}
          />
        ) : rulesQuery.isLoading ? (
          <div className="text-slate-500">Loading compensation rule...</div>
        ) : !effectiveRule ? (
          <div className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
            No active compensation rule matches this staff member yet. Configure an effective-dated rule in Salary &amp; Compensation Policy before finalizing monthly salary.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="text-slate-500">Model:</span>{' '}
              <strong className="text-slate-900">{String(effectiveRule.modelType || effectiveRule.model_type || '—').replace(/_/g, ' ')}</strong>
            </div>
            <div>
              <span className="text-slate-500">Base Amount:</span>{' '}
              <strong className="text-slate-900">{formatCurrency(effectiveRule.baseAmount ?? effectiveRule.base_amount ?? 0)}</strong>
            </div>
            <div>
              <span className="text-slate-500">Effective From:</span>{' '}
              <strong className="text-slate-900">{formatIstDateDisplay(effectiveRule.effectiveFrom || effectiveRule.effective_from, { compact: true })}</strong>
            </div>
            <div>
              <span className="text-slate-500">Training Mode:</span>{' '}
              <strong className="text-slate-900">{String(effectiveRule.trainingPayMode || 'unpaid').replace(/_/g, ' ')}</strong>
            </div>
          </div>
        )}
      </Card>

      {/* Advances & Recovery */}
      <Card
        title="Advances & Recovery"
        subtitle={`Outstanding balance: ${advancesQuery.isError ? 'Unavailable' : formatCurrency(outstandingAdvanceTotal)}`}
        actions={
          canApprove && <Button size="sm" disabled={!staffId || advancesQuery.isError || advancesQuery.isLoading || issue.isPending} onClick={() => setForm({ staffId, amount: '', recovery: '', date: getCurrentIstDate() })}>Issue Advance</Button>
        }
        padding="p-3"
      >
        {canApprove && form?.staffId === staffId && (
          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 mb-3">
            <div className="font-semibold">Record advance for {staff.fullName || staff.name || 'selected staff member'}</div>
            <Input label="Amount (INR)" type="number" min="1" value={form.amount} onChange={(e) => setForm(f => ({ ...f, amount: e.target.value }))} />
            <Input label="Recovery per period (INR, optional)" type="number" min="0" value={form.recovery} onChange={(e) => setForm(f => ({ ...f, recovery: e.target.value }))} />
            <Input label="Issue date" type="date" value={form.date} onChange={(e) => setForm(f => ({ ...f, date: e.target.value }))} />
            <div className="flex gap-2">
              <Button size="sm" disabled={issue.isPending || !form.date || !Number.isFinite(Number(form.amount)) || Number(form.amount) <= 0 || !Number.isFinite(Number(form.recovery)) || Number(form.recovery) < 0 || Number(form.recovery) > Number(form.amount)} onClick={() => issue.mutate(form)}>Confirm advance</Button>
              <Button size="sm" variant="ghost" disabled={issue.isPending} onClick={() => setForm(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {advancesQuery.isError ? (
          <DependencyErrorBanner
            title="Advances unavailable"
            message={advancesQuery.error?.message || 'Unable to load advance history.'}
            onRetry={() => advancesQuery.refetch()}
          />
        ) : advancesQuery.isLoading ? (
          <div className="text-slate-500">Loading advances...</div>
        ) : advances.length === 0 ? (
          <div className="text-slate-500">No salary advances recorded for this staff member.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {advances.slice(0, 8).map((adv) => (
              <div key={adv.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {formatCurrency(adv.amount)} · {adv.source_type === 'staff_cash_custody' ? 'Converted Collection' : 'Manual Advance'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatIstDateDisplay(adv.advance_date || adv.created_at, { compact: true })}
                    {adv.reason ? ` · ${adv.reason}` : ''}
                  </div>
                </div>
                <StatusBadge label={String(adv.status || 'active').replace(/_/g, ' ')} tone={adv.status === 'recovered' ? 'success' : 'warning'} />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Fuel Claims & Reimbursements */}
      <Card
        title="Fuel Claims & Reimbursements"
        subtitle="Submitted and approved claims linked to this staff member"
        actions={
          <Link href="/payroll?tab=claims" className="text-[11px] font-semibold text-blue-700 hover:underline">
            Review All →
          </Link>
        }
        padding="p-3"
      >
        {fuelQuery.isError ? (
          <DependencyErrorBanner
            title="Fuel claims unavailable"
            message={fuelQuery.error?.message || 'Unable to load fuel claims.'}
            onRetry={() => fuelQuery.refetch()}
          />
        ) : fuelQuery.isLoading ? (
          <div className="text-slate-500">Loading fuel claims...</div>
        ) : staffFuelClaims.length === 0 ? (
          <div className="text-slate-500">No fuel claims submitted for this staff member.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {staffFuelClaims.slice(0, 8).map((c) => (
              <div key={c.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {c.distance_km ?? 0} km · {formatCurrency(c.computed_amount ?? c.amount ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatIstDateDisplay(c.claim_date || c.created_at, { compact: true })}
                  </div>
                </div>
                <StatusBadge label={String(c.status || 'pending').replace(/_/g, ' ')} tone={c.status === 'approved' ? 'success' : c.status === 'rejected' ? 'danger' : 'warning'} />
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export function StaffCollectionsHeldPanel({ staff, canViewFinance }) {
  const staffId = staff?.dbId || staff?.id;
  const custodyQuery = useQuery({
    queryKey: ['admin-finance-staff-custody', 'all'],
    queryFn: () => restRequest('/api/v1/finance/staff-custody'),
    enabled: Boolean(canViewFinance && staffId),
    staleTime: 30_000,
  });

  if (!canViewFinance) {
    return (
      <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
        Your current role does not have permission to view finance collections.
      </div>
    );
  }

  const entry = (custodyQuery.data?.summary || []).find((s) => String(s.staff_id) === String(staffId)) || null;

  return (
    <Card
      title="Collections Held by Staff"
      subtitle="Pending customer cash or UPI awaiting office handover"
      actions={
        <Link href="/finance?tab=verification" className="text-[11px] font-semibold text-blue-700 hover:underline">
          Open Verify Queue →
        </Link>
      }
      padding="p-3"
    >
      {custodyQuery.isError ? (
        <DependencyErrorBanner
          title="Collection custody unavailable"
          message={custodyQuery.error?.message || 'Unable to verify money held by this staff member.'}
          onRetry={() => custodyQuery.refetch()}
        />
      ) : custodyQuery.isLoading ? (
        <div className="text-xs text-slate-500">Checking pending handovers...</div>
      ) : !entry ? (
        <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
          No pending customer cash or UPI collections held by this staff member.
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
          <div>
            <div className="font-semibold text-amber-950">{entry.payment_count} pending receipt(s) awaiting handover</div>
            <div className="text-[11px] text-amber-800 mt-0.5">
              Confirm physical handover or convert to salary advance inside Finance Verify Queue.
            </div>
          </div>
          <div className="text-lg font-bold text-amber-950 tabular-nums">
            {formatCurrency(entry.total_amount)}
          </div>
        </div>
      )}
    </Card>
  );
}

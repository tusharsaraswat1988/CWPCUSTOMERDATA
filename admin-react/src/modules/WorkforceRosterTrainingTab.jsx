import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, StatusBadge, statusToneFor, useToast } from '../components/ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function WorkforceRosterTrainingTab({ staffList = [] }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const buQuery = useQuery({
    queryKey: ['workforceOrgBUs'],
    queryFn: () => restRequest('/api/v1/org/business-units').catch(() => ({ businessUnits: [] })),
    staleTime: 60_000,
  });
  const businessUnits = buQuery.data?.businessUnits || buQuery.data?.items || [];

  const [rosterForm, setRosterForm] = useState({ staffId: '', day: '0', effectiveFrom: '' });
  const [subForm, setSubForm] = useState({ staffId: '', originalOffDate: '', substituteOffDate: '', reason: '' });
  const [trainForm, setTrainForm] = useState({
    businessUnitId: '',
    title: '',
    trainingDate: '',
    payTreatment: 'paid_full',
    stipendAmount: '0',
  });
  const [attFormBySession, setAttFormBySession] = useState({});

  const rosterQuery = useQuery({
    queryKey: ['weeklyOffRoster'],
    queryFn: () => restRequest('/api/v1/workforce/weekly-off-roster').catch(() => ({ roster: [] })),
  });
  const subsQuery = useQuery({
    queryKey: ['weeklyOffSubstitutions'],
    queryFn: () => restRequest('/api/v1/workforce/weekly-off-substitutions').catch(() => ({ substitutions: [] })),
  });
  const trainQuery = useQuery({
    queryKey: ['trainingSessionsV2'],
    queryFn: () => restRequest('/api/v1/workforce/training-sessions-v2').catch(() => ({ sessions: [] })),
  });
  const fuelClaimsQuery = useQuery({
    queryKey: ['payrollFuelClaims'],
    queryFn: () => restRequest('/api/v1/payroll/fuel-claims').catch(() => ({ claims: [] })),
  });

  const saveRosterMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/workforce/weekly-off-roster', {
        method: 'POST',
        body: {
          staffId: rosterForm.staffId,
          weeklyOffDays: [Number(rosterForm.day)],
          effectiveFrom: rosterForm.effectiveFrom,
        },
      }),
    onSuccess: () => {
      toast.success('Weekly-off roster saved.');
      queryClient.invalidateQueries({ queryKey: ['weeklyOffRoster'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save weekly-off roster.'),
  });

  const saveSubMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/workforce/weekly-off-substitutions', {
        method: 'POST',
        body: subForm,
      }),
    onSuccess: () => {
      toast.success('Weekly-off substitution recorded.');
      queryClient.invalidateQueries({ queryKey: ['weeklyOffSubstitutions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save substitution.'),
  });

  const createTrainingMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/workforce/training-sessions-v2', {
        method: 'POST',
        body: {
          ...trainForm,
          stipendAmount: Number(trainForm.stipendAmount || 0),
        },
      }),
    onSuccess: () => {
      toast.success('Training session created.');
      queryClient.invalidateQueries({ queryKey: ['trainingSessionsV2'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create training session.'),
  });

  const markTrainingAttendanceMutation = useMutation({
    mutationFn: ({ sessionId, staffId, attendanceStatus }) =>
      restRequest(`/api/v1/workforce/training-sessions-v2/${encodeURIComponent(sessionId)}/attendance`, {
        method: 'POST',
        body: { staffId, attendanceStatus },
      }),
    onSuccess: () => {
      toast.success('Training attendance marked.');
      queryClient.invalidateQueries({ queryKey: ['trainingSessionsV2'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to mark training attendance.'),
  });

  const fuelDecisionMutation = useMutation({
    mutationFn: ({ claimId, action, reason }) =>
      restRequest(`/api/v1/payroll/fuel-claims/${encodeURIComponent(claimId)}/${action}`, {
        method: 'POST',
        body: action === 'reject' ? { reason: reason || 'Rejected by admin' } : {},
      }),
    onSuccess: () => {
      toast.success('Fuel claim updated.');
      queryClient.invalidateQueries({ queryKey: ['payrollFuelClaims'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to update fuel claim.'),
  });

  const rosterRows = rosterQuery.data?.roster || [];
  const subRows = subsQuery.data?.substitutions || [];
  const sessions = trainQuery.data?.sessions || [];
  const fuelClaims = fuelClaimsQuery.data?.claims || [];

  return (
    <div className="space-y-6">
      <Card
        title="Monthly Weekly-Off Roster"
        subtitle="Staff-specific authoritative weekly-off schedules used by attendance, DCC, and payroll."
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
          <select
            aria-label="Roster Staff"
            value={rosterForm.staffId}
            onChange={(e) => setRosterForm((f) => ({ ...f, staffId: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="">Select staff...</option>
            {staffList.map((s) => (
              <option key={s.dbId || s.id} value={s.dbId || s.id}>{s.name} ({s.staffCode || s.staff_code})</option>
            ))}
          </select>
          <select
            aria-label="Weekly Off Day"
            value={rosterForm.day}
            onChange={(e) => setRosterForm((f) => ({ ...f, day: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            {DAY_LABELS.map((lbl, idx) => (
              <option key={idx} value={idx}>{lbl}</option>
            ))}
          </select>
          <input
            type="date"
            aria-label="Roster Effective From"
            value={rosterForm.effectiveFrom}
            onChange={(e) => setRosterForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          />
          <Button
            variant="primary"
            disabled={!rosterForm.staffId || !rosterForm.effectiveFrom}
            loading={saveRosterMutation.isPending}
            onClick={() => saveRosterMutation.mutate()}
          >
            Save Weekly Off
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3">Staff</th>
                <th className="py-2 pr-3">Weekly Off Days</th>
                <th className="py-2 pr-3">Effective From</th>
                <th className="py-2">Effective To</th>
              </tr>
            </thead>
            <tbody>
              {rosterRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className="py-2 pr-3 font-medium">{r.staff_name}</td>
                  <td className="py-2 pr-3">
                    {(r.weekly_off_days || []).map((d) => DAY_LABELS[Number(d)] || d).join(', ')}
                  </td>
                  <td className="py-2 pr-3 text-xs">{String(r.effective_from || '').slice(0, 10)}</td>
                  <td className="py-2 text-xs">{r.effective_to ? String(r.effective_to).slice(0, 10) : 'Ongoing'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Weekly-Off Substitutions"
        subtitle="Auditable date-specific weekly-off swaps."
      >
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 mb-4">
          <select
            aria-label="Substitution Staff"
            value={subForm.staffId}
            onChange={(e) => setSubForm((f) => ({ ...f, staffId: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="">Select staff...</option>
            {staffList.map((s) => (
              <option key={s.dbId || s.id} value={s.dbId || s.id}>{s.name}</option>
            ))}
          </select>
          <input
            type="date"
            aria-label="Original Off Date"
            value={subForm.originalOffDate}
            onChange={(e) => setSubForm((f) => ({ ...f, originalOffDate: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          />
          <input
            type="date"
            aria-label="Substitute Off Date"
            value={subForm.substituteOffDate}
            onChange={(e) => setSubForm((f) => ({ ...f, substituteOffDate: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          />
          <input
            type="text"
            placeholder="Reason"
            value={subForm.reason}
            onChange={(e) => setSubForm((f) => ({ ...f, reason: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          />
          <Button
            variant="tonal"
            disabled={!subForm.staffId || !subForm.originalOffDate || !subForm.substituteOffDate || !subForm.reason}
            loading={saveSubMutation.isPending}
            onClick={() => saveSubMutation.mutate()}
          >
            Record Substitution
          </Button>
        </div>
        {subRows.length > 0 && (
          <div className="space-y-1 text-xs text-slate-600">
            {subRows.map((s) => (
              <div key={s.id} className="flex items-center justify-between py-1 border-b border-slate-100">
                <span><strong>{s.staff_name}</strong>: {String(s.original_off_date).slice(0, 10)} → {String(s.substitute_off_date).slice(0, 10)}</span>
                <span className="text-slate-500">{s.reason} (by {s.authorized_by})</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title="Training Sessions & Pay Treatment"
        subtitle="Configure training days with full pay, half pay, unpaid, or fixed stipend."
      >
        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 mb-4">
          <select
            aria-label="Training BU"
            value={trainForm.businessUnitId}
            onChange={(e) => setTrainForm((f) => ({ ...f, businessUnitId: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="">Select BU...</option>
            {businessUnits.map((b) => (
              <option key={b.id} value={b.id}>{b.name || b.code}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Session title"
            value={trainForm.title}
            onChange={(e) => setTrainForm((f) => ({ ...f, title: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          />
          <input
            type="date"
            aria-label="Training Date"
            value={trainForm.trainingDate}
            onChange={(e) => setTrainForm((f) => ({ ...f, trainingDate: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          />
          <select
            aria-label="Training Pay Treatment"
            value={trainForm.payTreatment}
            onChange={(e) => setTrainForm((f) => ({ ...f, payTreatment: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="paid_full">Paid Full</option>
            <option value="paid_half">Paid Half</option>
            <option value="unpaid">Unpaid</option>
            <option value="stipend">Fixed Stipend</option>
          </select>
          <input
            type="number"
            placeholder="Stipend ₹"
            value={trainForm.stipendAmount}
            onChange={(e) => setTrainForm((f) => ({ ...f, stipendAmount: e.target.value }))}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
          />
          <Button
            variant="primary"
            disabled={!trainForm.businessUnitId || !trainForm.title || !trainForm.trainingDate}
            loading={createTrainingMutation.isPending}
            onClick={() => createTrainingMutation.mutate()}
          >
            Create Session
          </Button>
        </div>
        {sessions.length > 0 && (
          <div className="space-y-2 text-xs">
            {sessions.map((ts) => {
              const formState = attFormBySession[ts.id] || { staffId: '', status: 'attended' };
              return (
                <div key={ts.id} className="p-3 rounded-lg border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-slate-800">{ts.title}</span> · {String(ts.training_date).slice(0, 10)}
                    </div>
                    <StatusBadge label={ts.pay_treatment} tone="info" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Training attendee for ${ts.id}`}
                      value={formState.staffId}
                      onChange={(e) => setAttFormBySession((m) => ({ ...m, [ts.id]: { ...formState, staffId: e.target.value } }))}
                      className="px-2 py-1 border border-slate-300 rounded bg-white"
                    >
                      <option value="">Select staff...</option>
                      {staffList.map((s) => (
                        <option key={s.dbId || s.id} value={s.dbId || s.id}>{s.name}</option>
                      ))}
                    </select>
                    <select
                      aria-label={`Attendance status for ${ts.id}`}
                      value={formState.status}
                      onChange={(e) => setAttFormBySession((m) => ({ ...m, [ts.id]: { ...formState, status: e.target.value } }))}
                      className="px-2 py-1 border border-slate-300 rounded bg-white"
                    >
                      <option value="attended">Attended</option>
                      <option value="absent">Absent</option>
                      <option value="excused">Excused</option>
                    </select>
                    <Button
                      size="xs"
                      variant="tonal"
                      disabled={!formState.staffId}
                      onClick={() =>
                        markTrainingAttendanceMutation.mutate({
                          sessionId: ts.id,
                          staffId: formState.staffId,
                          attendanceStatus: formState.status,
                        })
                      }
                    >
                      Mark Attendance
                    </Button>
                    {Array.isArray(ts.attendees) && ts.attendees.length > 0 && (
                      <span className="text-slate-500">
                        ({ts.attendees.map((a) => `${a.staff_name}: ${a.attendance_status}`).join(', ')})
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card
        title="Fuel Claims (Pending D-10 Policy)"
        subtitle="Fuel per-km policy is pending owner setup (new claim submissions fail closed). Any seeded/test rows below are not approved payable entitlements."
      >
        {fuelClaims.length === 0 ? (
          <p className="text-sm text-slate-500">No fuel claims submitted.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3">Staff</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">KM × Rate</th>
                  <th className="py-2 pr-3">Calculated</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {fuelClaims.map((fc) => {
                  const isTestFixture = String(fc.notes || '').includes('[TEST]');
                  return (
                  <tr key={fc.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-medium">
                      <div>{fc.staff_name}</div>
                      {fc.notes && <div className="text-xs font-normal text-slate-500">{fc.notes}</div>}
                    </td>
                    <td className="py-2 pr-3 text-xs">{formatIstDateDisplay(fc.claim_date, { compact: true })}</td>
                    <td className="py-2 pr-3 text-xs">
                      <div>{fc.distance_km} km × ₹{fc.rate_per_km}</div>
                      {isTestFixture && <div className="text-[11px] text-amber-700 font-medium">Seeded test rate (unapproved)</div>}
                    </td>
                    <td className="py-2 pr-3 font-medium">
                      <div>₹{fc.amount}</div>
                      {isTestFixture && <div className="text-[11px] text-slate-500 font-normal">Non-payable fixture</div>}
                    </td>
                    <td className="py-2 pr-3"><StatusBadge label={fc.status} tone={statusToneFor(fc.status)} /></td>
                    <td className="py-2">
                      {fc.status === 'pending' && (
                        <div className="flex gap-1.5">
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => fuelDecisionMutation.mutate({ claimId: fc.id, action: 'approve' })}
                          >
                            Approve
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => fuelDecisionMutation.mutate({ claimId: fc.id, action: 'reject', reason: 'Rejected by admin' })}
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Input, Select, useToast } from '../components/ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';

const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function WorkforceRosterTrainingTab({ staffList = [] }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const buQuery = useQuery({
    queryKey: ['workforceOrgBUs'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    staleTime: 60_000,
  });
  const businessUnits = buQuery.data?.businessUnits || buQuery.data?.items || [];

  const [openForm, setOpenForm] = useState('');
  const toggle = (key) => setOpenForm((current) => current === key ? '' : key);
  const [rosterForm, setRosterForm] = useState({ staffId: '', day: '', effectiveFrom: '', reason: '' });
  const [subForm, setSubForm] = useState({ staffId: '', originalOffDate: '', substituteOffDate: '', reason: '' });
  const [trainForm, setTrainForm] = useState({
    businessUnitId: '',
    title: '',
    trainingDate: '',
  });
  const [attFormBySession, setAttFormBySession] = useState({});

  const rosterQuery = useQuery({
    queryKey: ['weeklyOffRoster'],
    queryFn: () => restRequest('/api/v1/workforce/weekly-off-roster'),
  });
  const subsQuery = useQuery({
    queryKey: ['weeklyOffSubstitutions'],
    queryFn: () => restRequest('/api/v1/workforce/weekly-off-substitutions'),
  });
  const trainQuery = useQuery({
    queryKey: ['trainingSessionsV2'],
    queryFn: () => restRequest('/api/v1/workforce/training-sessions-v2'),
  });

  const saveRosterMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/workforce/weekly-off-roster', {
        method: 'POST',
        body: {
          staffId: rosterForm.staffId,
          weeklyOffDays: [Number(rosterForm.day)],
          effectiveFrom: rosterForm.effectiveFrom,
          reason: rosterForm.reason || null,
        },
      }),
    onSuccess: () => {
      toast.success('Weekly-off roster saved.');
      setOpenForm('');
      setRosterForm({ staffId: '', day: '', effectiveFrom: '', reason: '' });
      queryClient.invalidateQueries({ queryKey: ['staff-profile-weekly-off'] });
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
      setOpenForm('');
      setSubForm({ staffId: '', originalOffDate: '', substituteOffDate: '', reason: '' });
      queryClient.invalidateQueries({ queryKey: ['weeklyOffSubstitutions'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save substitution.'),
  });

  const createTrainingMutation = useMutation({
    mutationFn: () =>
      restRequest('/api/v1/workforce/training-sessions-v2', {
        method: 'POST',
        body: {
          businessUnitId: trainForm.businessUnitId,
          title: trainForm.title,
          trainingDate: trainForm.trainingDate,
        },
      }),
    onSuccess: () => {
      toast.success('Training session created.');
      setOpenForm('');
      setTrainForm({ businessUnitId: trainForm.businessUnitId, title: '', trainingDate: '' });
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

  const rosterRows = rosterQuery.data?.roster || [];
  const subRows = subsQuery.data?.substitutions || [];
  const sessions = trainQuery.data?.sessions || [];

  return (
    <div className="space-y-6">
      <Card
        title="Regular weekly offs"
        subtitle="Set the recurring day a staff member is not expected to work. Applies from the selected start date."
        actions={<Button variant="secondary" onClick={() => toggle('roster')} aria-expanded={openForm === 'roster'}>{openForm === 'roster' ? 'Cancel' : 'Set weekly off'}</Button>}
      >
        {openForm === 'roster' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-4 rounded-lg border border-slate-200 p-4 items-start">
          <Select
            aria-label="Roster Staff" label="Staff member"
            value={rosterForm.staffId}
            onChange={(e) => setRosterForm((f) => ({ ...f, staffId: e.target.value }))}

          >
            <option value="">Select staff...</option>
            {staffList.map((s) => (
              <option key={s.dbId || s.id} value={s.dbId || s.id}>{s.name} ({s.staffCode || s.staff_code})</option>
            ))}
          </Select>
          <Select
            aria-label="Weekly Off Day" label="Regular day off"
            value={rosterForm.day}
            onChange={(e) => setRosterForm((f) => ({ ...f, day: e.target.value }))}

          >
            <option value="">Choose day...</option>
            {DAY_LABELS.map((lbl, idx) => (
              <option key={idx} value={idx}>{lbl}</option>
            ))}
          </Select>
          <Input
            type="date"
            aria-label="Roster Effective From" label="Starts on"
            value={rosterForm.effectiveFrom}
            onChange={(e) => setRosterForm((f) => ({ ...f, effectiveFrom: e.target.value }))}

          />
          <Input
            type="text"
            aria-label="Weekly Off Reason" label="Reason (optional)"
            placeholder="Reason (optional)"
            value={rosterForm.reason}
            onChange={(e) => setRosterForm((f) => ({ ...f, reason: e.target.value }))}

          />
          <Button
            variant="primary"
            disabled={!rosterForm.staffId || rosterForm.day === '' || !rosterForm.effectiveFrom}
            loading={saveRosterMutation.isPending}
            onClick={() => saveRosterMutation.mutate()}
          >
            Save Weekly Off
          </Button>
        </div>
        )}
        <div className="overflow-x-auto">
          {rosterQuery.isError ? (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
              <span>Failed to load weekly-off roster: {rosterQuery.error?.message || 'Permission or server error'}</span>
              <Button size="xs" variant="secondary" onClick={() => rosterQuery.refetch()}>Retry</Button>
            </div>
          ) : null}
          {rosterQuery.isLoading ? <p role="status" className="text-sm text-slate-500">Loading weekly offs...</p> : !rosterQuery.isError && rosterRows.length === 0 ? <p className="text-sm text-slate-500">No staff-specific weekly offs recorded. Use Set weekly off to add a schedule.</p> : rosterRows.length > 0 && <table className="w-full text-sm">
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
                  <td className="py-2 pr-3 text-xs">{formatIstDateDisplay(r.effective_from)}</td>
                  <td className="py-2 text-xs">{r.effective_to ? formatIstDateDisplay(r.effective_to) : 'Ongoing'}</td>
                </tr>
              ))}
            </tbody>
          </table>}
        </div>
      </Card>

      <Card
        title="One-time weekly off changes"
        subtitle="Move a scheduled day off to another date without changing the regular weekly schedule."
        actions={<Button variant="secondary" onClick={() => toggle('sub')} aria-expanded={openForm === 'sub'}>{openForm === 'sub' ? 'Cancel' : 'Move a day off'}</Button>}
      >
        {openForm === 'sub' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-4 rounded-lg border border-slate-200 p-4 items-start">
          <Select
            aria-label="Substitution Staff" label="Staff member"
            value={subForm.staffId}
            onChange={(e) => setSubForm((f) => ({ ...f, staffId: e.target.value }))}

          >
            <option value="">Select staff...</option>
            {staffList.map((s) => (
              <option key={s.dbId || s.id} value={s.dbId || s.id}>{s.name}</option>
            ))}
          </Select>
          <Input
            type="date"
            aria-label="Original Off Date" label="Original scheduled day off"
            value={subForm.originalOffDate}
            onChange={(e) => setSubForm((f) => ({ ...f, originalOffDate: e.target.value }))}

          />
          <Input
            type="date"
            aria-label="Substitute Off Date" label="New day off"
            value={subForm.substituteOffDate}
            onChange={(e) => setSubForm((f) => ({ ...f, substituteOffDate: e.target.value }))}

          />
          <Input
            type="text"
            label="Reason for change" placeholder="e.g. Staff requested a swap"
            value={subForm.reason}
            onChange={(e) => setSubForm((f) => ({ ...f, reason: e.target.value }))}

          />
          <Button
            variant="tonal"
            disabled={!subForm.staffId || !subForm.originalOffDate || !subForm.substituteOffDate || !subForm.reason.trim() || subForm.originalOffDate === subForm.substituteOffDate}
            loading={saveSubMutation.isPending}
            onClick={() => saveSubMutation.mutate()}
          >
            Save one-time change
          </Button>
        </div>
        )}
        {subsQuery.isError ? (
          <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
            <span>Failed to load weekly-off substitutions: {subsQuery.error?.message || 'Permission or server error'}</span>
            <Button size="xs" variant="secondary" onClick={() => subsQuery.refetch()}>Retry</Button>
          </div>
        ) : null}
        {subsQuery.isLoading ? <p role="status" className="text-sm text-slate-500">Loading changes...</p> : !subsQuery.isError && subRows.length === 0 ? <p className="text-sm text-slate-500">No one-time changes recorded. Use Move a day off only when a regular off date needs changing.</p> : null}
        {subRows.length > 0 && (
          <div className="space-y-1 text-xs text-slate-600">
            {subRows.map((s) => (
              <div key={s.id} className="flex items-center justify-between py-1 border-b border-slate-100">
                <span><strong>{s.staff_name}</strong>: {formatIstDateDisplay(s.original_off_date)} → {formatIstDateDisplay(s.substitute_off_date)}</span>
                <span className="text-slate-500">{s.reason} (by {s.authorized_by})</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title="Staff training"
        subtitle="Schedule training and record who attended. Salary treatment is configured in Payroll > Compensation."
        actions={<Button variant="secondary" onClick={() => toggle('train')} aria-expanded={openForm === 'train'}>{openForm === 'train' ? 'Cancel' : 'Schedule training'}</Button>}
      >
        {trainQuery.isError ? (
          <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
            <span>Failed to load training sessions: {trainQuery.error?.message || 'Permission or server error'}</span>
            <Button size="xs" variant="secondary" onClick={() => trainQuery.refetch()}>Retry</Button>
          </div>
        ) : null}
        {openForm === 'train' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-4 rounded-lg border border-slate-200 p-4 items-start">
          <Select
            aria-label="Training BU" label="Business unit"
            value={trainForm.businessUnitId}
            onChange={(e) => setTrainForm((f) => ({ ...f, businessUnitId: e.target.value }))}

          >
            <option value="">Select business unit...</option>
            {businessUnits.map((b) => (
              <option key={b.id} value={b.id}>{b.name || b.code}</option>
            ))}
          </Select>
          <Input
            type="text"
            label="Training topic" placeholder="e.g. Wash quality training"
            value={trainForm.title}
            onChange={(e) => setTrainForm((f) => ({ ...f, title: e.target.value }))}

          />
          <Input
            type="date"
            aria-label="Training Date" label="Training date"
            value={trainForm.trainingDate}
            onChange={(e) => setTrainForm((f) => ({ ...f, trainingDate: e.target.value }))}

          />
          <Button
            variant="primary"
            disabled={!trainForm.businessUnitId || !trainForm.title.trim() || !trainForm.trainingDate}
            loading={createTrainingMutation.isPending}
            onClick={() => createTrainingMutation.mutate()}
          >
            Schedule training
          </Button>
        </div>
        )}
        {trainQuery.isLoading ? <p role="status" className="text-sm text-slate-500">Loading training...</p> : !trainQuery.isError && sessions.length === 0 ? <p className="text-sm text-slate-500">No training sessions recorded. Schedule a session when staff training is planned.</p> : null}
        {sessions.length > 0 && (
          <div className="space-y-2 text-xs">
            {sessions.map((ts) => {
              const formState = attFormBySession[ts.id] || { staffId: '', status: 'attended' };
              return (
                <div key={ts.id} className="p-3 rounded-lg border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-slate-800">{ts.title}</span> · {formatIstDateDisplay(ts.training_date)}
                    </div>
                    <span className="text-slate-500">{ts.attendees?.length || 0} attendance records</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      label="Staff member" aria-label={`Training attendee for ${ts.id}`}
                      value={formState.staffId}
                      onChange={(e) => setAttFormBySession((m) => ({ ...m, [ts.id]: { ...formState, staffId: e.target.value } }))}

                    >
                      <option value="">Select staff...</option>
                      {staffList.map((s) => (
                        <option key={s.dbId || s.id} value={s.dbId || s.id}>{s.name}</option>
                      ))}
                    </Select>
                    <Select
                      label="Training attendance" aria-label={`Attendance status for ${ts.id}`}
                      value={formState.status}
                      onChange={(e) => setAttFormBySession((m) => ({ ...m, [ts.id]: { ...formState, status: e.target.value } }))}

                    >
                      <option value="attended">Attended</option>
                      <option value="absent">Absent</option>
                      <option value="excused">Excused</option>
                    </Select>
                    <Button
                      size="xs"
                      variant="tonal"
                      disabled={!formState.staffId || markTrainingAttendanceMutation.isPending}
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
    </div>
  );
}

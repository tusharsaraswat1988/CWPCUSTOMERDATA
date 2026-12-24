import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Input,
  Select,
  StatusBadge,
  TimePicker,
  useToast,
} from '../components/ui';
import { formatIstDate, formatIstDateTime, restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';

/**
 * Operational Calendar, Operating Hours, Holidays, Date Overrides & Audit History.
 * Relocated out of /admin/bookings into System Administration.
 */
export function CalendarSettingsPanel() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canManageCalendar = hasPermission('org.zone.manage') || hasPermission('ops.bookings.manage');

  const [closurePreview, setClosurePreview] = useState(null);
  const [replaceOverrideConfirm, setReplaceOverrideConfirm] = useState(null);

  const [calendarConfigForm, setCalendarConfigForm] = useState({
    openTime: '06:00',
    closeTime: '20:00',
    slotStepMinutes: '15',
    hourlyCapacity: '8',
    workingDays: [0, 1, 2, 3, 4, 5, 6],
    weeklyOffDays: [],
  });

  const [dateOverrideForm, setDateOverrideForm] = useState({
    date: formatIstDate(),
    mode: 'custom_hours',
    openTime: '08:00',
    closeTime: '18:00',
    partialStart: '12:00',
    partialEnd: '14:00',
    closurePolicy: 'exclude',
    reason: '',
  });

  const [closureForm, setClosureForm] = useState({
    startDate: formatIstDate(),
    endDate: formatIstDate(),
    closurePolicy: 'exclude',
    isSpecialWorkingDay: false,
    reason: '',
  });

  const slotsQuery = useQuery({
    queryKey: ['calendar-settings-hours'],
    queryFn: () => restRequest(`/api/v1/bookings/slots?date=${encodeURIComponent(formatIstDate())}`),
    staleTime: 20_000,
  });

  const dateOverrideQuery = useQuery({
    queryKey: ['booking-date-override', dateOverrideForm.date],
    queryFn: () => restRequest(`/api/v1/bookings/calendar/date-override?date=${encodeURIComponent(dateOverrideForm.date)}`),
    enabled: Boolean(dateOverrideForm.date),
    staleTime: 10_000,
  });

  const calendarHistoryQuery = useQuery({
    queryKey: ['booking-calendar-history'],
    queryFn: () => restRequest('/api/v1/bookings/calendar/history?limit=25'),
    staleTime: 30_000,
  });

  useEffect(() => {
    const oh = slotsQuery.data?.operatingHours;
    if (!oh) return;
    const rawWorking = Array.isArray(oh.working_days || oh.workingDays)
      ? (oh.working_days || oh.workingDays).map(Number)
      : [0, 1, 2, 3, 4, 5, 6];
    const rawOff = Array.isArray(oh.weekly_off_days || oh.weeklyOffDays)
      ? (oh.weekly_off_days || oh.weeklyOffDays).map(Number)
      : [];
    const effectiveOpenDays = rawWorking.filter((d) => !rawOff.includes(d));
    setCalendarConfigForm({
      openTime: String(oh.open_time || oh.openTime || '06:00').slice(0, 5),
      closeTime: String(oh.close_time || oh.closeTime || '20:00').slice(0, 5),
      slotStepMinutes: String(oh.slot_step_minutes ?? oh.slotStepMinutes ?? 15),
      hourlyCapacity: String(oh.hourly_capacity ?? oh.hourlyCapacity ?? 8),
      workingDays: effectiveOpenDays,
      weeklyOffDays: [0, 1, 2, 3, 4, 5, 6].filter((d) => !effectiveOpenDays.includes(d)),
    });
  }, [slotsQuery.data?.operatingHours]);

  const invalidateCalendarQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['calendar-settings-hours'] });
    queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
    queryClient.invalidateQueries({ queryKey: ['embedded-slots'] });
    queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
    queryClient.invalidateQueries({ queryKey: ['booking-date-override'] });
    queryClient.invalidateQueries({ queryKey: ['booking-calendar-history'] });
  };

  const saveCalendarConfigMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/calendar/config', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Weekly operating hours saved.');
      invalidateCalendarQueries();
    },
    onError: (err) => toast.error(err?.message || 'Failed to save operating hours'),
  });

  const saveDateOverrideMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/calendar/date-override', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(`Date override saved for ${res?.date || dateOverrideForm.date}.`);
      invalidateCalendarQueries();
    },
    onError: (err, variables) => {
      if (err?.code === 'OVERRIDE_EXISTS' || err?.status === 409) {
        setReplaceOverrideConfirm(variables);
        return;
      }
      toast.error(err?.message || 'Failed to save date override');
    },
  });

  const restoreDateDefaultMutation = useMutation({
    mutationFn: (dateStr) =>
      restRequest(`/api/v1/bookings/calendar/date-override?date=${encodeURIComponent(dateStr)}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Restored weekly default hours for this date.');
      invalidateCalendarQueries();
    },
    onError: (err) => toast.error(err?.message || 'Failed to restore weekly default'),
  });

  const previewClosureMutation = useMutation({
    mutationFn: (payload) => restRequest('/api/v1/bookings/calendar/closures/preview', { method: 'POST', body: payload }),
    onSuccess: (res) => {
      setClosurePreview(res);
      toast.info('Closure impact preview calculated.');
    },
    onError: (err) => toast.error(err?.message || 'Unable to preview closure impact.'),
  });

  const addClosureMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/calendar/closures', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Holiday / closure saved.');
      invalidateCalendarQueries();
      setClosurePreview(null);
      setClosureForm((f) => ({ ...f, reason: '' }));
    },
    onError: (err) => toast.error(err?.message || 'Failed to add closure'),
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          title="Weekly Operating Hours & Slot Capacity"
          subtitle="Applies to embedded slot pickers, appointment scheduling, and the Unified Calendar."
          padding="p-4"
        >
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (calendarConfigForm.openTime >= calendarConfigForm.closeTime) {
                return toast.error('Closing time must be later than opening time.');
              }
              const workingDays = calendarConfigForm.workingDays || [];
              const weeklyOffDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !workingDays.includes(d));
              saveCalendarConfigMutation.mutate({
                openTime: calendarConfigForm.openTime,
                closeTime: calendarConfigForm.closeTime,
                slotStepMinutes: Number(calendarConfigForm.slotStepMinutes || 15),
                hourlyCapacity: Number(calendarConfigForm.hourlyCapacity || 8),
                workingDays,
                weeklyOffDays,
              });
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <TimePicker
                label="Open (IST)"
                required
                clearable={false}
                value={calendarConfigForm.openTime}
                onChange={(val) => setCalendarConfigForm((f) => ({ ...f, openTime: val }))}
              />
              <TimePicker
                label="Close (IST)"
                required
                clearable={false}
                value={calendarConfigForm.closeTime}
                onChange={(val) => setCalendarConfigForm((f) => ({ ...f, closeTime: val }))}
              />
            </div>

            <div className="grid grid-cols-7 gap-1">
              {[
                { dow: 1, label: 'Mon' },
                { dow: 2, label: 'Tue' },
                { dow: 3, label: 'Wed' },
                { dow: 4, label: 'Thu' },
                { dow: 5, label: 'Fri' },
                { dow: 6, label: 'Sat' },
                { dow: 0, label: 'Sun' },
              ].map(({ dow, label }) => {
                const isOpen = (calendarConfigForm.workingDays || []).includes(dow);
                return (
                  <button
                    key={dow}
                    type="button"
                    onClick={() =>
                      setCalendarConfigForm((f) => {
                        const prev = f.workingDays || [];
                        const next = prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow];
                        return { ...f, workingDays: next, weeklyOffDays: [0, 1, 2, 3, 4, 5, 6].filter((d) => !next.includes(d)) };
                      })
                    }
                    className={`rounded border px-1 py-1.5 text-center text-[11px] font-semibold cursor-pointer ${
                      isOpen ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-100 text-slate-500'
                    }`}
                  >
                    <div>{label}</div>
                    <div className="text-[9px] font-normal">{isOpen ? 'Open' : 'Off'}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Slot Interval"
                value={calendarConfigForm.slotStepMinutes}
                options={[{ value: '15', label: '15 min' }, { value: '30', label: '30 min' }]}
                onChange={(e) => setCalendarConfigForm((f) => ({ ...f, slotStepMinutes: e.target.value }))}
              />
              <Input
                label="Area Concurrent Capacity"
                type="number"
                min="1"
                max="100"
                value={calendarConfigForm.hourlyCapacity}
                onChange={(e) => setCalendarConfigForm((f) => ({ ...f, hourlyCapacity: e.target.value }))}
              />
            </div>

            {canManageCalendar ? (
              <div className="flex justify-end">
                <Button type="submit" size="sm" variant="primary" icon="save" loading={saveCalendarConfigMutation.isPending}>
                  Save Weekly Hours
                </Button>
              </div>
            ) : null}
          </form>
        </Card>

        <Card
          title="Date-Specific Override"
          subtitle="Set custom hours, full-day closure, or partial closure for a single date."
          padding="p-4"
        >
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              saveDateOverrideMutation.mutate({
                date: dateOverrideForm.date,
                mode: dateOverrideForm.mode,
                openTime: dateOverrideForm.openTime,
                closeTime: dateOverrideForm.closeTime,
                partialWindows:
                  dateOverrideForm.mode === 'partial_closure'
                    ? [{ start: dateOverrideForm.partialStart, end: dateOverrideForm.partialEnd }]
                    : undefined,
                closurePolicy: dateOverrideForm.closurePolicy,
                reason: dateOverrideForm.reason.trim() || undefined,
              });
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <DatePicker
                label="Date (IST)"
                required
                clearable={false}
                value={dateOverrideForm.date}
                onChange={(val) => setDateOverrideForm((f) => ({ ...f, date: val }))}
              />
              <Select
                label="Mode"
                value={dateOverrideForm.mode}
                options={[
                  { value: 'custom_hours', label: 'Custom Hours' },
                  { value: 'full_day_closure', label: 'Full-Day Closure' },
                  { value: 'partial_closure', label: 'Partial Closure' },
                ]}
                onChange={(e) => setDateOverrideForm((f) => ({ ...f, mode: e.target.value }))}
              />
            </div>

            {dateOverrideQuery.data ? (
              <div className="rounded bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs flex justify-between items-center">
                <span>
                  Effective:{' '}
                  {dateOverrideQuery.data.isOpen
                    ? (dateOverrideQuery.data.effectiveWindows || []).map((w) => `${w.open}–${w.close}`).join(', ')
                    : `Closed (${dateOverrideQuery.data.reason || 'closure'})`}
                </span>
                <StatusBadge
                  label={dateOverrideQuery.data.source === 'weekly_default' ? 'Weekly Default' : 'Override'}
                  tone={dateOverrideQuery.data.source === 'weekly_default' ? 'neutral' : 'warning'}
                />
              </div>
            ) : null}

            {dateOverrideForm.mode === 'custom_hours' ? (
              <div className="grid grid-cols-2 gap-3">
                <TimePicker label="Open (IST)" clearable={false} value={dateOverrideForm.openTime} onChange={(val) => setDateOverrideForm((f) => ({ ...f, openTime: val }))} />
                <TimePicker label="Close (IST)" clearable={false} value={dateOverrideForm.closeTime} onChange={(val) => setDateOverrideForm((f) => ({ ...f, closeTime: val }))} />
              </div>
            ) : dateOverrideForm.mode === 'partial_closure' ? (
              <div className="grid grid-cols-2 gap-3">
                <TimePicker label="Closed From" clearable={false} value={dateOverrideForm.partialStart} onChange={(val) => setDateOverrideForm((f) => ({ ...f, partialStart: val }))} />
                <TimePicker label="Closed Until" clearable={false} value={dateOverrideForm.partialEnd} onChange={(val) => setDateOverrideForm((f) => ({ ...f, partialEnd: val }))} />
              </div>
            ) : null}

            <Input
              label="Reason"
              placeholder="Festival hours / maintenance"
              value={dateOverrideForm.reason}
              onChange={(e) => setDateOverrideForm((f) => ({ ...f, reason: e.target.value }))}
            />

            {canManageCalendar ? (
              <div className="flex justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={restoreDateDefaultMutation.isPending}
                  onClick={() => restoreDateDefaultMutation.mutate(dateOverrideForm.date)}
                >
                  Restore Default
                </Button>
                <Button type="submit" size="sm" variant="primary" loading={saveDateOverrideMutation.isPending}>
                  Apply Override
                </Button>
              </div>
            ) : null}
          </form>
        </Card>
      </div>

      <Card title="Add Holiday / Range Closure" padding="p-4">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            addClosureMutation.mutate({
              startDate: closureForm.startDate,
              endDate: closureForm.endDate || closureForm.startDate,
              closurePolicy: closureForm.closurePolicy,
              isSpecialWorkingDay: closureForm.isSpecialWorkingDay,
              reason: closureForm.reason.trim() || null,
            });
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <DatePicker label="Start Date (IST)" clearable={false} value={closureForm.startDate} onChange={(val) => setClosureForm((f) => ({ ...f, startDate: val }))} />
            <DatePicker label="End Date (IST)" value={closureForm.endDate} minDate={closureForm.startDate} onChange={(val) => setClosureForm((f) => ({ ...f, endDate: val }))} />
            <Select
              label="Policy"
              value={closureForm.closurePolicy}
              options={[
                { value: 'exclude', label: 'Exclude (Skip)' },
                { value: 'reschedule', label: 'Reschedule' },
                { value: 'carry_forward', label: 'Carry Forward' },
              ]}
              onChange={(e) => setClosureForm((f) => ({ ...f, closurePolicy: e.target.value }))}
            />
            <Input label="Reason" placeholder="Diwali Holiday" value={closureForm.reason} onChange={(e) => setClosureForm((f) => ({ ...f, reason: e.target.value }))} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={closureForm.isSpecialWorkingDay}
                onChange={(e) => setClosureForm((f) => ({ ...f, isSpecialWorkingDay: e.target.checked }))}
              />
              Mark as Special Working Day
            </label>
            {canManageCalendar ? (
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={previewClosureMutation.isPending}
                  onClick={() =>
                    previewClosureMutation.mutate({
                      startDate: closureForm.startDate,
                      endDate: closureForm.endDate || closureForm.startDate,
                      closurePolicy: closureForm.closurePolicy,
                    })
                  }
                >
                  Preview Impact
                </Button>
                <Button type="submit" size="sm" variant="primary" loading={addClosureMutation.isPending}>
                  Add Closure
                </Button>
              </div>
            ) : null}
          </div>
          {closurePreview ? (
            <div className="rounded bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-800 flex flex-wrap gap-x-4 gap-y-1">
              <span>Total affected: <strong>{closurePreview.affectedCount ?? 0}</strong></span>
              <span>Reservations: <strong>{closurePreview.counts?.reservations ?? closurePreview.affectedReservations?.length ?? 0}</strong></span>
              <span>Appointments: <strong>{closurePreview.counts?.serviceJobs ?? closurePreview.affectedServiceJobs?.length ?? 0}</strong></span>
              <span>Solar AMC Visits: <strong>{closurePreview.counts?.solarAmcVisits ?? closurePreview.affectedSolarVisits?.length ?? 0}</strong></span>
            </div>
          ) : null}
        </form>
      </Card>

      <Card title="Calendar Change History" padding="p-0">
        <DataTable
          columns={[
            { key: 'when', label: 'Time (IST)', render: (r) => <span className="text-xs font-mono">{formatIstDateTime(r.created_at || r.changed_at)}</span> },
            { key: 'action', label: 'Change', render: (r) => <StatusBadge label={String(r.action || 'update').replace(/_/g, ' ')} tone="info" /> },
            { key: 'actor', label: 'By', render: (r) => <span className="text-xs font-medium">{r.changed_by || '—'}</span> },
            { key: 'date', label: 'Effective Date', render: (r) => <span className="text-xs">{r.effective_date ? formatIstDateDisplay(r.effective_date, { compact: true }) : '—'}</span> },
          ]}
          rows={calendarHistoryQuery.data?.history || []}
          loading={calendarHistoryQuery.isLoading}
          emptyTitle="No calendar changes recorded yet"
          keyField="id"
        />
      </Card>

      <Dialog
        open={Boolean(replaceOverrideConfirm)}
        onClose={() => setReplaceOverrideConfirm(null)}
        title="Replace Existing Override?"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReplaceOverrideConfirm(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={saveDateOverrideMutation.isPending}
              onClick={() => {
                const vars = replaceOverrideConfirm;
                setReplaceOverrideConfirm(null);
                if (vars) saveDateOverrideMutation.mutate({ ...vars, confirmReplace: true });
              }}
            >
              Replace
            </Button>
          </>
        }
      >
        <p className="text-xs text-slate-700">
          An override already exists for {replaceOverrideConfirm?.date}. Replace it with the new hours/closure?
        </p>
      </Dialog>
    </div>
  );
}

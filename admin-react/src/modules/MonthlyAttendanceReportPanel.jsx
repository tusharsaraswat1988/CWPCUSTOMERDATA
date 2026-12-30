import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay, getCurrentIstMonthKey } from '../lib/dateTime';
import { Button, Card, Dialog, Select, StatusBadge, Textarea } from '../components/ui';

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const CELL_STYLES = {
  green: 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100',
  red: 'bg-rose-50 border-rose-200 text-rose-900 hover:bg-rose-100',
  orange: 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100',
  blue: 'bg-sky-50 border-sky-200 text-sky-900 hover:bg-sky-100',
  slate: 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200',
  neutral: 'bg-slate-50 border-slate-100 text-slate-400',
};

const DOT_STYLES = {
  green: 'bg-emerald-600',
  red: 'bg-rose-600',
  orange: 'bg-amber-500',
  blue: 'bg-sky-600',
  slate: 'bg-slate-400',
  neutral: 'bg-slate-300',
};

function formatIstClock(value) {
  if (!value) return '—';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

function shiftMonth(ym, delta) {
  const [y, m] = String(ym || getCurrentIstMonthKey()).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return ym;
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

function formatMinutes(mins) {
  const n = Number(mins || 0);
  if (n <= 0) return '0m';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Individual Staff Monthly Attendance Report (D-STAFF-03)
 * Reuses the 7-column calendar grid, legend, summary strip, and date drill-down
 * pattern from DCCJobDetailDrawer.jsx. All statuses and counts come strictly
 * from GET /api/v1/workforce/staff/:staffId/attendance-monthly (zero React math).
 */
export function MonthlyAttendanceReportPanel({
  staffRows = [],
  initialStaffId = '',
  canVerifyOnly = false,
  canOverrideAttendance = false,
  verifyMutation = null,
  overrideMutation = null,
  revertMutation = null,
  toast = null,
}) {
  const [selectedStaffId, setSelectedStaffId] = useState(
    () => initialStaffId || staffRows[0]?.dbId || staffRows[0]?.staffCode || staffRows[0]?.id || ''
  );
  const [month, setMonth] = useState(() => getCurrentIstMonthKey());
  const [selectedDate, setSelectedDate] = useState('');

  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideStatus, setOverrideStatus] = useState('present');
  const [overrideReason, setOverrideReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [revertOpen, setRevertOpen] = useState(false);
  const [revertReason, setRevertReason] = useState('');

  const effectiveStaffId =
    selectedStaffId || staffRows[0]?.dbId || staffRows[0]?.staffCode || staffRows[0]?.id || '';

  const reportQuery = useQuery({
    queryKey: ['staff-monthly-attendance', effectiveStaffId, month],
    queryFn: () =>
      restRequest(
        `/api/v1/workforce/staff/${encodeURIComponent(effectiveStaffId)}/attendance-monthly?month=${encodeURIComponent(month)}`
      ),
    enabled: Boolean(effectiveStaffId),
  });

  const data = reportQuery.data || null;
  const days = Array.isArray(data?.days) ? data.days : [];
  const summary = data?.summary || null;

  const dayMap = useMemo(() => {
    const map = new Map();
    for (const d of days) map.set(d.date, d);
    return map;
  }, [days]);

  const calendarCells = useMemo(() => {
    if (days.length === 0) return [];
    // Convert Sunday=0..Saturday=6 into Monday-first grid offset (0..6)
    const firstDow = days[0].dayOfWeek;
    const padCount = (firstDow + 6) % 7;
    const cells = [];
    for (let i = 0; i < padCount; i++) cells.push(null);
    for (const d of days) cells.push(d);
    return cells;
  }, [days]);

  const selectedDay = selectedDate ? dayMap.get(selectedDate) || null : null;

  return (
    <Card
      title="Monthly Individual Attendance Report"
      subtitle="Authoritative backend classification (reuses payroll calendar, weekly-off substitutions, leaves, holidays & training)."
      actions={
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <Select
            aria-label="Select staff member"
            value={effectiveStaffId}
            onChange={(e) => {
              setSelectedStaffId(e.target.value);
              setSelectedDate('');
            }}
            options={staffRows.map((s) => ({
              value: s.dbId || s.staffCode || s.id,
              label: `${s.name} (${s.staffCode || s.id})`,
            }))}
            className="w-full sm:w-56 min-w-0 max-w-full"
          />
          <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden">
            <Button
              size="sm"
              variant="ghost"
              icon="chevron_left"
              aria-label="Previous month"
              onClick={() => {
                setMonth((m) => shiftMonth(m, -1));
                setSelectedDate('');
              }}
            />
            <span className="px-2.5 text-xs font-semibold text-slate-800 whitespace-nowrap">
              {formatMonthLabel(month)}
            </span>
            <Button
              size="sm"
              variant="ghost"
              icon="chevron_right"
              aria-label="Next month"
              onClick={() => {
                setMonth((m) => shiftMonth(m, 1));
                setSelectedDate('');
              }}
            />
          </div>
        </div>
      }
    >
      {reportQuery.isError ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
          <span>Failed to load monthly report: {reportQuery.error?.message || 'Server error'}</span>
          <Button size="xs" variant="secondary" onClick={() => reportQuery.refetch()}>
            Retry
          </Button>
        </div>
      ) : !effectiveStaffId ? (
        <p className="text-xs text-slate-500 py-4 text-center">Select a staff member to view their monthly attendance report.</p>
      ) : reportQuery.isLoading ? (
        <p className="text-xs text-slate-500 py-6 text-center">Loading monthly attendance report…</p>
      ) : summary ? (
        <div className="space-y-4">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden tabular-nums text-xs">
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-emerald-700 font-medium">Present</div>
              <div className="text-sm font-semibold text-emerald-900">{summary.present}</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-rose-700 font-medium">Absent / Rejected</div>
              <div className="text-sm font-semibold text-rose-900">{summary.absent} / {summary.rejected}</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-sky-700 font-medium">Leave (Paid / LWP)</div>
              <div className="text-sm font-semibold text-sky-900">{summary.paidLeave} / {summary.unpaidLeave}</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-slate-600 font-medium">Weekly Off (Subs)</div>
              <div className="text-sm font-semibold text-slate-900">{summary.weeklyOff} ({summary.weeklyOffSubstitutions})</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-amber-700 font-medium">Missing / Pending</div>
              <div className="text-sm font-semibold text-amber-900">{summary.missingPunch} / {summary.pendingVerification}</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-slate-500 font-medium">Holiday / Remaining</div>
              <div className="text-sm font-semibold text-slate-800">{summary.holiday} / {summary.remainingDays}</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-emerald-700 font-medium">On-Time In / Out</div>
              <div className="text-sm font-semibold text-emerald-900">{summary.onTimeCheckIns} / {summary.onTimeCheckOuts}</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-amber-700 font-medium">Late (Total)</div>
              <div className="text-sm font-semibold text-amber-900">{summary.lateCount} ({formatMinutes(summary.lateMinutesTotal)})</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-amber-700 font-medium">Early Out (Total)</div>
              <div className="text-sm font-semibold text-amber-900">{summary.earlyCheckOuts} ({formatMinutes(summary.earlyMinutesTotal)})</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-slate-600 font-medium">Raw Worked Hrs</div>
              <div className="text-sm font-semibold text-slate-900">{summary.rawWorkedHoursTotal}h</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-indigo-700 font-medium">Payroll-Eligible Hrs</div>
              <div className="text-sm font-semibold text-indigo-900">{summary.payrollEligibleHoursTotal}h</div>
            </div>
            <div className="bg-white px-2.5 py-2">
              <div className="text-[10px] text-slate-500 font-medium">Extra Time (Info only)</div>
              <div className="text-sm font-semibold text-slate-700">{formatMinutes(summary.informationalExtraMinutesTotal)}</div>
            </div>
          </div>

          {/* Warnings for shift unconfigured / overnight */}
          {(summary.shiftNotConfiguredDays > 0 || summary.unsupportedOvernightDays > 0) ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              {summary.shiftNotConfiguredDays > 0 ? (
                <span>{summary.shiftNotConfiguredDays} day(s) flagged as <strong>Shift Not Configured</strong>. </span>
              ) : null}
              {summary.unsupportedOvernightDays > 0 ? (
                <span>{summary.unsupportedOvernightDays} day(s) flagged as <strong>Unsupported Overnight Shift</strong>.</span>
              ) : null}
            </div>
          ) : null}

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-600" /> Green: Present / On-Time</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-rose-600" /> Red: Absent / Rejected</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Orange: Late / Early / Missing / Pending</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-sky-600" /> Blue: Leave / Training</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> Slate: Weekly Off / Holiday / Remaining</span>
          </div>

          {/* 7-Column Calendar Grid (DCCJobDetailDrawer pattern) */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-200 text-center text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              {WEEKDAY_HEADERS.map((h) => (
                <div key={h} className="py-1.5">{h}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-px bg-slate-100 p-px">
              {calendarCells.map((d, idx) => {
                if (!d) return <div key={`pad-${idx}`} className="bg-slate-50/40 h-14" />;
                const dayNum = Number(d.date.slice(8, 10));
                const isSelected = d.date === selectedDate;
                const isToday = d.date === data?.todayIst;
                const tone = d.colorTone || 'neutral';
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => setSelectedDate(d.date === selectedDate ? '' : d.date)}
                    title={`${formatIstDateDisplay(d.date, { compact: true })}: ${d.label}`}
                    className={`h-14 px-1 flex flex-col items-center justify-center gap-1 border text-[11px] tabular-nums transition-colors cursor-pointer ${CELL_STYLES[tone] || CELL_STYLES.neutral} ${
                      isSelected ? 'ring-2 ring-inset ring-blue-600' : isToday ? 'ring-1 ring-inset ring-slate-800' : ''
                    }`}
                  >
                    <span className="font-semibold leading-none">{dayNum}</span>
                    <span className="inline-flex items-center gap-1 max-w-full">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_STYLES[tone] || DOT_STYLES.neutral}`} />
                      <span className="text-[9px] truncate max-w-[54px]">{d.isSubstitutedToWeeklyOff ? 'Sub Off' : d.isSubstitutedToWorkingDay ? 'Sub Work' : d.category === 'weekly_off' ? 'W-Off' : d.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Date-Wise Drill-Down */}
          {selectedDay ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-slate-900">
                  {formatIstDateDisplay(selectedDay.date, { compact: false })}
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusBadge
                    label={selectedDay.label}
                    tone={selectedDay.colorTone === 'green' ? 'success' : selectedDay.colorTone === 'red' ? 'danger' : selectedDay.colorTone === 'orange' ? 'warning' : selectedDay.colorTone === 'blue' ? 'info' : 'neutral'}
                  />
                  {selectedDay.verificationStatus ? (
                    <StatusBadge label={`Verification: ${selectedDay.verificationStatus}`} tone="neutral" />
                  ) : null}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <div className="bg-white rounded-lg border border-slate-200 p-2">
                  <div className="text-[10px] text-slate-500 uppercase">Shift ({selectedDay.shiftSource})</div>
                  <div className="font-medium text-slate-800">
                    {selectedDay.shiftStart && selectedDay.shiftEnd
                      ? `${selectedDay.shiftName ? `${selectedDay.shiftName} · ` : ''}${selectedDay.shiftStart}–${selectedDay.shiftEnd} IST`
                      : 'Not configured'}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-slate-200 p-2">
                  <div className="text-[10px] text-slate-500 uppercase">Check-In</div>
                  <div className="font-medium text-slate-800">
                    {formatIstClock(selectedDay.checkinAt)}
                    {selectedDay.isLate ? <span className="text-amber-700 ml-1">(+{selectedDay.lateMinutes}m late)</span> : null}
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-slate-200 p-2">
                  <div className="text-[10px] text-slate-500 uppercase">Check-Out</div>
                  <div className="font-medium text-slate-800">
                    {formatIstClock(selectedDay.checkoutAt)}
                    {selectedDay.isEarlyDeparture ? <span className="text-amber-700 ml-1">(-{selectedDay.earlyDepartureMinutes}m early)</span> : null}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                <div>Raw Worked: <strong>{selectedDay.rawWorkedHours || 0}h</strong></div>
                <div>Payroll-Eligible: <strong>{selectedDay.payrollEligibleMinutes != null ? formatMinutes(selectedDay.payrollEligibleMinutes) : '—'}</strong></div>
                <div>Extra Time (Non-payable): <strong>{formatMinutes(selectedDay.informationalExtraMinutes)}</strong></div>
              </div>
              {selectedDay.holidayWorkedConflict ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                  <strong>Holiday + Worked Punch:</strong> Staff recorded check-in/out on an operational closure/holiday date. Please review and verify/override as needed.
                </div>
              ) : null}
              {selectedDay.substitution ? (
                <div className="text-[11px] text-slate-600">
                  <strong>Weekly-Off Substitution:</strong> {selectedDay.substitution.reason} (by {selectedDay.substitution.authorizedBy || 'admin'})
                </div>
              ) : null}
              {selectedDay.adminNote ? (
                <div className="text-[11px] text-slate-600">
                  <strong>Admin / Audit Note:</strong> {selectedDay.adminNote}
                </div>
              ) : null}

              {(canVerifyOnly || canOverrideAttendance) ? (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                  {selectedDay.hasAttendanceLog && canVerifyOnly && verifyMutation ? (
                    <>
                      <Button
                        size="xs"
                        variant="primary"
                        loading={verifyMutation.isPending}
                        onClick={() =>
                          verifyMutation.mutate({
                            staffId: data?.staff?.id || effectiveStaffId,
                            attendanceDate: selectedDay.date,
                            decision: 'verified',
                          })
                        }
                      >
                        Verify
                      </Button>
                      <Button
                        size="xs"
                        variant="danger"
                        disabled={verifyMutation.isPending}
                        onClick={() => {
                          setRejectReason('');
                          setRejectOpen(true);
                        }}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}
                  {canOverrideAttendance && overrideMutation ? (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        setOverrideStatus(
                          selectedDay.category === 'paid_leave' || selectedDay.category === 'unpaid_leave'
                            ? 'on_leave'
                            : selectedDay.category === 'weekly_off'
                            ? 'weekly_off'
                            : selectedDay.category === 'absent'
                            ? 'present'
                            : 'present'
                        );
                        setOverrideReason('');
                        setOverrideOpen(true);
                      }}
                    >
                      {selectedDay.hasAttendanceLog ? 'Edit / Override' : 'Mark / Override Attendance'}
                    </Button>
                  ) : null}
                  {canOverrideAttendance && revertMutation && selectedDay.verificationStatus === 'overridden' ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setRevertReason('');
                        setRevertOpen(true);
                      }}
                    >
                      Revert Override
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <Dialog
            open={overrideOpen && Boolean(selectedDay)}
            onClose={() => setOverrideOpen(false)}
            size="sm"
            title={`Edit / Override Attendance — ${selectedDay ? formatIstDateDisplay(selectedDay.date, { compact: true }) : ''}`}
            subtitle="Original check-in/out punches, photos, and GPS are preserved. Writes an immutable audit record."
            footer={
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setOverrideOpen(false)} disabled={overrideMutation?.isPending}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  loading={overrideMutation?.isPending}
                  onClick={() => {
                    if (!overrideReason.trim()) {
                      toast?.error('A correction reason is required for audit.');
                      return;
                    }
                    overrideMutation?.mutate(
                      {
                        staffId: data?.staff?.id || effectiveStaffId,
                        attendanceDate: selectedDay.date,
                        status: overrideStatus,
                        adminNote: overrideReason.trim(),
                      },
                      { onSuccess: () => setOverrideOpen(false) }
                    );
                  }}
                >
                  Save Override
                </Button>
              </div>
            }
          >
            <div className="space-y-3">
              <Select
                label="Corrected Attendance Status"
                value={overrideStatus}
                onChange={(e) => setOverrideStatus(e.target.value)}
                options={[
                  { value: 'present', label: 'Present' },
                  { value: 'half_day', label: 'Half Day' },
                  { value: 'absent', label: 'Absent' },
                  { value: 'on_leave', label: 'On Leave' },
                  { value: 'weekly_off', label: 'Weekly Off' },
                ]}
              />
              <Textarea
                label="Correction Reason (required) *"
                rows={3}
                placeholder="Explain why this attendance is being corrected..."
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              />
            </div>
          </Dialog>

          <Dialog
            open={rejectOpen && Boolean(selectedDay)}
            onClose={() => setRejectOpen(false)}
            size="sm"
            title={`Reject Attendance — ${selectedDay ? formatIstDateDisplay(selectedDay.date, { compact: true }) : ''}`}
            subtitle="Rejected attendance is excluded from payable days unless overridden by an admin."
            footer={
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setRejectOpen(false)} disabled={verifyMutation?.isPending}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  loading={verifyMutation?.isPending}
                  onClick={() => {
                    if (!rejectReason.trim()) {
                      toast?.error('Rejection reason is required.');
                      return;
                    }
                    verifyMutation?.mutate(
                      {
                        staffId: data?.staff?.id || effectiveStaffId,
                        attendanceDate: selectedDay.date,
                        decision: 'rejected',
                        reason: rejectReason.trim(),
                      },
                      { onSuccess: () => setRejectOpen(false) }
                    );
                  }}
                >
                  Confirm Rejection
                </Button>
              </div>
            }
          >
            <Textarea
              label="Rejection Reason (required) *"
              rows={3}
              placeholder="Explain why this punch is being rejected..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </Dialog>

          <Dialog
            open={revertOpen && Boolean(selectedDay)}
            onClose={() => setRevertOpen(false)}
            size="sm"
            title={`Revert Override — ${selectedDay ? formatIstDateDisplay(selectedDay.date, { compact: true }) : ''}`}
            subtitle="Moves verification status back to pending and logs an immutable audit event."
            footer={
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setRevertOpen(false)} disabled={revertMutation?.isPending}>
                  Cancel
                </Button>
                <Button
                  variant="secondary"
                  loading={revertMutation?.isPending}
                  onClick={() => {
                    if (!revertReason.trim()) {
                      toast?.error('A reason is required to revert an override.');
                      return;
                    }
                    revertMutation?.mutate(
                      {
                        attendanceId: selectedDay.attendanceId,
                        staffId: data?.staff?.id || effectiveStaffId,
                        attendanceDate: selectedDay.date,
                        reason: revertReason.trim(),
                      },
                      { onSuccess: () => setRevertOpen(false) }
                    );
                  }}
                >
                  Revert to Pending
                </Button>
              </div>
            }
          >
            <Textarea
              label="Revert Reason (required) *"
              rows={3}
              placeholder="Explain why this override is being reverted..."
              value={revertReason}
              onChange={(e) => setRevertReason(e.target.value)}
            />
          </Dialog>

          <p className="text-[11px] text-slate-500">
            Note: Extra time is informational only and non-payable (OD-ATT-OT). Holidays are classified distinctly from weekly offs, leaves, and absences (OD-ATT-HOLIDAY).
          </p>
        </div>
      ) : null}
    </Card>
  );
}

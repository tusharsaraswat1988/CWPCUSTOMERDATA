import React, { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { AppIcon, Button, DatePicker, Select, StatusBadge } from './ui';
import { extractIstDate, formatIstDate, shiftIstDate } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { isStaffActive, staffMatchesCategory } from '../lib/staffFilters';

function toMin(hhmm) {
  if (!hhmm) return null;
  const m = String(hhmm).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return null;
  return h * 60 + min;
}

function fmtMin(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return formatIstTime(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, { includeSeconds: false });
}

function fmtMin24(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getDayOfWeekIst(dateStr) {
  const d = new Date(`${dateStr}T12:00:00+05:30`);
  return d.getUTCDay();
}

function resolveEffectiveDayState(dateStr, operatingHours, closures = []) {
  const activeClosures = (closures || []).filter((c) => {
    if ((c.status || 'active') !== 'active') return false;
    const s = extractIstDate(c.start_date || c.startDate);
    const e = extractIstDate(c.end_date || c.endDate) || s;
    return Boolean(s && dateStr >= s && dateStr <= e);
  });

  const special = activeClosures.find((c) => c.is_special_working_day || c.isSpecialWorkingDay);
  const fullClosure = activeClosures.find(
    (c) => !(c.is_special_working_day || c.isSpecialWorkingDay) && (c.closure_type || c.closureType || 'full_day') !== 'partial_day'
  );
  if (fullClosure && !special) {
    return {
      isOpen: false,
      reason: fullClosure.reason || fullClosure.closure_name || 'Holiday / Closure',
      openMin: 0,
      closeMin: 0,
      partialClosures: [],
    };
  }

  const openStr = String(operatingHours?.open_time || operatingHours?.openTime || '06:00').slice(0, 5);
  const closeStr = String(operatingHours?.close_time || operatingHours?.closeTime || '20:00').slice(0, 5);
  let openMin = toMin(openStr) ?? 360;
  let closeMin = toMin(closeStr) ?? 1200;

  if (special) {
    const sw = special.special_windows_json || special.specialWindows || [];
    if (Array.isArray(sw) && sw.length > 0) {
      openMin = toMin(sw[0].open || sw[0].start) ?? openMin;
      closeMin = toMin(sw[0].close || sw[0].end) ?? closeMin;
    }
  } else {
    const dow = getDayOfWeekIst(dateStr);
    const weeklyOff = Array.isArray(operatingHours?.weekly_off_days || operatingHours?.weeklyOffDays)
      ? (operatingHours.weekly_off_days || operatingHours.weeklyOffDays).map(Number)
      : [];
    const workingDays = Array.isArray(operatingHours?.working_days || operatingHours?.workingDays)
      ? (operatingHours.working_days || operatingHours.workingDays).map(Number)
      : [0, 1, 2, 3, 4, 5, 6];
    if (weeklyOff.includes(dow) || !workingDays.includes(dow)) {
      return { isOpen: false, reason: 'Weekly Off', openMin: 0, closeMin: 0, partialClosures: [] };
    }
  }

  const partialClosures = [];
  for (const pc of activeClosures) {
    if ((pc.closure_type || pc.closureType) === 'partial_day') {
      const wins = pc.partial_windows_json || pc.partialWindows || [];
      for (const w of wins) {
        const s = toMin(w.start || w.open);
        const e = toMin(w.end || w.close);
        if (s !== null && e !== null && e > s) {
          partialClosures.push({ startMin: s, endMin: e, reason: pc.reason || 'Partial Closure' });
        }
      }
    }
  }

  return {
    isOpen: closeMin > openMin,
    reason: special ? 'Special Working Day' : 'Open',
    openMin,
    closeMin,
    partialClosures,
  };
}

function buildStaffTimelineSegments(dayState, staffJobs = [], onLeave = false) {
  if (!dayState.isOpen) {
    return [{ kind: 'closed', startMin: 0, endMin: 0, label: `Closed — ${dayState.reason}` }];
  }
  if (onLeave) {
    return [{ kind: 'leave', startMin: dayState.openMin, endMin: dayState.closeMin, label: 'On Approved Leave' }];
  }

  const blocks = [];
  for (const pc of dayState.partialClosures || []) {
    blocks.push({
      kind: 'closed',
      startMin: Math.max(dayState.openMin, pc.startMin),
      endMin: Math.min(dayState.closeMin, pc.endMin),
      label: pc.reason || 'Closed',
    });
  }

  const untimedJobs = [];
  for (const j of staffJobs) {
    if (String(j.status || '').toLowerCase() === 'cancelled') continue;
    const sMin = toMin(j.scheduled_time);
    if (sMin === null) {
      untimedJobs.push(j);
      continue;
    }
    const dur = Math.max(15, Number(j.duration_minutes) || 60);
    blocks.push({
      kind: 'booked',
      startMin: sMin,
      endMin: sMin + dur,
      job: j,
      label: `${j.customer_name || 'Customer'} — ${j.service_name || j.service_category}`,
    });
  }

  blocks.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  const segments = [];
  let cursor = dayState.openMin;
  for (const b of blocks) {
    if (b.endMin <= dayState.openMin || b.startMin >= dayState.closeMin) continue;
    const clampedStart = Math.max(dayState.openMin, b.startMin);
    const clampedEnd = Math.min(dayState.closeMin, b.endMin);
    if (clampedStart > cursor) {
      segments.push({ kind: 'available', startMin: cursor, endMin: clampedStart, label: 'Available' });
    }
    segments.push({ ...b, startMin: clampedStart, endMin: clampedEnd });
    cursor = Math.max(cursor, clampedEnd);
  }
  if (cursor < dayState.closeMin) {
    segments.push({ kind: 'available', startMin: cursor, endMin: dayState.closeMin, label: 'Available' });
  }
  return { segments, untimedJobs };
}

function isStaffOnLeaveForDate(leaveRequests = [], staffId, dateStr) {
  return leaveRequests.some((lr) => {
    const st = String(lr.status || '').toLowerCase();
    if (st !== 'approved') return false;
    const lrStaff = lr.staff_id || lr.staffId;
    if (String(lrStaff) !== String(staffId)) return false;
    const s = extractIstDate(lr.start_date || lr.startDate || lr.from_date);
    const e = extractIstDate(lr.end_date || lr.endDate || lr.to_date) || s;
    return Boolean(s && dateStr >= s && dateStr <= e);
  });
}

/**
 * Staff-Level Operational Calendar (Day / Week / Agenda)
 * Distinguishes One-Time service commitments from Recurring DCC route responsibilities.
 */
export function StaffCalendarView({
  calendarDate,
  onChangeDate,
  jobs = [],
  unifiedEvents = null,
  dccRouteSummaries = null,
  staffList = [],
  routes = [],
  leaveRequests = [],
  operatingHours = null,
  closures = [],
  onSelectJob,
  onSelectSolarVisit = null,
  onQuickBookSlot,
  canManageBookings = false,
}) {
  const [viewMode, setViewMode] = useState('day'); // day | week | agenda
  const [serviceFilter, setServiceFilter] = useState('all');
  const [staffFilter, setStaffFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Normalize Unified Calendar events (service_jobs + Solar AMC work_occurrences)
  const normalizedJobs = useMemo(() => {
    if (Array.isArray(unifiedEvents)) {
      return unifiedEvents.map((ev) => ({
        id: ev.sourceId,
        sourceType: ev.sourceType,
        eventKind: ev.eventKind,
        customer_name: ev.customer?.name || 'Customer',
        service_category: ev.serviceCategory,
        service_name: ev.serviceName,
        scheduled_date: ev.scheduledDate,
        scheduled_time: ev.scheduledTime,
        duration_minutes: ev.durationMinutes || 60,
        assigned_staff_id: ev.assignedStaff?.id || null,
        assigned_staff_name: ev.assignedStaff?.name || null,
        status: ev.status,
        registration_no: ev.asset?.type === 'vehicle' ? ev.asset?.label : null,
        panel_count: null,
        location_label: ev.asset?.label || null,
        parentRef: ev.parentRef || null,
        _unifiedEvent: ev,
      }));
    }
    return jobs;
  }, [unifiedEvents, jobs]);

  const effectiveRouteSummaries = useMemo(() => {
    if (Array.isArray(dccRouteSummaries)) return dccRouteSummaries;
    return routes.map((r) => ({
      sourceId: r.id,
      routeName: r.name,
      assignedStaff: r.staff_id ? { id: r.staff_id, name: r.staff_name } : null,
      stopCount: r.stop_count || r.stops?.length || 0,
      dailyJobCount: 0,
      completedJobCount: 0,
    }));
  }, [dccRouteSummaries, routes]);

  const activeStaff = useMemo(() => {
    return staffList
      .filter((s) => isStaffActive(s))
      .filter((s) => {
        if (serviceFilter === 'all') return true;
        return staffMatchesCategory(s, serviceFilter);
      })
      .filter((s) => (staffFilter === 'all' ? true : String(s.id) === String(staffFilter)));
  }, [staffList, serviceFilter, staffFilter]);

  const filteredJobs = useMemo(() => {
    return normalizedJobs.filter((j) => {
      if (String(j.status || '').toLowerCase() === 'cancelled' && statusFilter !== 'cancelled') return false;
      if (serviceFilter !== 'all' && String(j.service_category || '').toLowerCase() !== serviceFilter) return false;
      if (staffFilter !== 'all' && String(j.assigned_staff_id || '') !== staffFilter) return false;
      if (statusFilter !== 'all' && String(j.status || '').toLowerCase() !== statusFilter) return false;
      return true;
    });
  }, [normalizedJobs, serviceFilter, staffFilter, statusFilter]);

  const handleSelectItem = (item) => {
    if (item?.sourceType === 'work_occurrence' && onSelectSolarVisit) {
      onSelectSolarVisit(item._unifiedEvent || item);
      return;
    }
    onSelectJob?.(item);
  };

  const dayState = useMemo(
    () => resolveEffectiveDayState(calendarDate, operatingHours, closures),
    [calendarDate, operatingHours, closures]
  );

  const jobsForSelectedDay = useMemo(
    () => filteredJobs.filter((j) => extractIstDate(j.scheduled_date) === calendarDate),
    [filteredJobs, calendarDate]
  );

  const unassignedForDay = useMemo(
    () => jobsForSelectedDay.filter((j) => !j.assigned_staff_id && !['completed', 'verified', 'cancelled'].includes(j.status)),
    [jobsForSelectedDay]
  );

  const weekDates = useMemo(() => {
    const out = [];
    for (let offset = -1; offset <= 5; offset += 1) {
      out.push(shiftIstDate(calendarDate, offset));
    }
    return out;
  }, [calendarDate]);

  return (
    <div className="space-y-3">
      {/* Compact Aligned Calendar Toolbar */}
      <div className="rounded-md border border-slate-200 bg-white px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" icon="chevron_left" aria-label="Previous day" onClick={() => onChangeDate(shiftIstDate(calendarDate, -1))} />
          <Button size="sm" variant="secondary" onClick={() => onChangeDate(formatIstDate())}>Today</Button>
          <Button size="sm" variant="secondary" icon="chevron_right" aria-label="Next day" onClick={() => onChangeDate(shiftIstDate(calendarDate, 1))} />
          <DatePicker
            aria-label="Calendar date (IST)"
            value={calendarDate}
            clearable={false}
            compact
            className="min-w-[148px]"
            onChange={(val) => val && onChangeDate(val)}
          />
          <StatusBadge
            label={dayState.isOpen ? `${fmtMin(dayState.openMin)}–${fmtMin(dayState.closeMin)} IST` : `Slots closed: ${dayState.reason}`}
            tone={dayState.isOpen ? 'info' : 'neutral'}
            dot
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex h-8 items-center rounded-md border border-slate-300 bg-slate-50 p-0.5" role="group" aria-label="Calendar view mode">
            {[
              { id: 'day', label: 'Day' },
              { id: 'week', label: 'Week' },
              { id: 'agenda', label: 'Agenda' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={viewMode === m.id}
                onClick={() => setViewMode(m.id)}
                className={`h-full px-2 text-xs font-medium rounded transition cursor-pointer ${
                  viewMode === m.id ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <Select
            aria-label="Filter by service"
            value={serviceFilter}
            options={[
              { value: 'all', label: 'All Services' },
              { value: 'car_wash', label: 'Car Wash' },
              { value: 'detailing', label: 'Detailing' },
              { value: 'solar', label: 'Solar Cleaning' },
            ]}
            onChange={(e) => setServiceFilter(e.target.value)}
            className="w-[116px]"
          />
          <Select
            aria-label="Filter by staff"
            value={staffFilter}
            options={[
              { value: 'all', label: 'All Staff' },
              ...staffList.filter(isStaffActive).map((s) => ({
                value: s.id,
                label: s.name || s.staff_name || 'Staff',
              })),
            ]}
            onChange={(e) => setStaffFilter(e.target.value)}
            className="w-[120px]"
          />
          <Select
            aria-label="Filter by job status"
            value={statusFilter}
            options={[
              { value: 'all', label: 'Open & Done' },
              { value: 'scheduled', label: 'Scheduled' },
              { value: 'assigned', label: 'Assigned' },
              { value: 'in_progress', label: 'In Progress' },
              { value: 'completed', label: 'Awaiting Verify' },
              { value: 'verified', label: 'Verified' },
              { value: 'cancelled', label: 'Cancelled' },
            ]}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-[140px]"
          />
        </div>
      </div>

      {/* Legend & Scheduling Model Note */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-600">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-100 border border-emerald-400" /> Available</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-sky-100 border border-sky-400" /> Appointment</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-teal-100 border border-teal-500" /> Solar AMC Visit</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-amber-100 border border-amber-400" /> On Leave</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-slate-200 border border-slate-400" /> Closed / Holiday</span>
        </div>
        <span>
          One-time appointments block staff time below. Recurring DCC is route-based.
        </span>
      </div>

      {/* Unassigned Appointments Alert for Selected Day */}
      {unassignedForDay.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
          <div className="flex items-center gap-2 flex-wrap">
            <AppIcon name="assignment_late" size={16} />
            <strong>{unassignedForDay.length} unassigned appointment{unassignedForDay.length > 1 ? 's' : ''} on {formatIstDateDisplay(calendarDate, { compact: true })}:</strong>
            {unassignedForDay.slice(0, 4).map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => handleSelectItem(j)}
                className="underline font-medium hover:text-amber-800 cursor-pointer"
              >
                {j.customer_name} ({j.scheduled_time ? fmtMin(toMin(j.scheduled_time)) : 'Flexible'})
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* DAY VIEW — Staff Time-Occupancy Timeline */}
      {viewMode === 'day' ? (
        <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
          {activeStaff.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No active staff match the current service/staff filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {activeStaff.map((staff) => {
                const staffJobs = jobsForSelectedDay.filter(
                  (j) => String(j.assigned_staff_id || '') === String(staff.id)
                );
                const onLeave = isStaffOnLeaveForDate(leaveRequests, staff.id, calendarDate);
                const timeline = buildStaffTimelineSegments(dayState, staffJobs, onLeave);
                const segments = Array.isArray(timeline) ? timeline : timeline.segments;
                const untimedJobs = Array.isArray(timeline) ? [] : timeline.untimedJobs;
                const totalDayMin = Math.max(60, dayState.closeMin - dayState.openMin);
                const assignedRoute = routes.find((r) => String(r.staff_id) === String(staff.id) && r.is_active !== false);

                return (
                  <div key={staff.id} className="p-3 flex flex-col lg:flex-row lg:items-center gap-3 hover:bg-slate-50/60">
                    {/* Staff label */}
                    <div className="lg:w-48 shrink-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{staff.name || staff.staff_name}</p>
                      <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px] text-slate-500">
                        {staff.can_car_wash ? <span className="px-1.5 py-0.5 rounded bg-slate-100">Wash</span> : null}
                        {staff.can_detailing ? <span className="px-1.5 py-0.5 rounded bg-slate-100">Detail</span> : null}
                        {staff.can_solar ? <span className="px-1.5 py-0.5 rounded bg-slate-100">Solar</span> : null}
                        {assignedRoute ? (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                            DCC: {assignedRoute.name}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Visual Interval Timeline + Exact Ranges */}
                    <div className="flex-1 min-w-0 space-y-1.5">
                      {!dayState.isOpen ? (
                        <div className="rounded bg-slate-100 px-3 py-1.5 text-xs text-slate-600">
                          One-time appointment slots closed — {dayState.reason}
                        </div>
                      ) : onLeave ? (
                        <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 font-medium">
                          Unavailable — On Approved Leave
                        </div>
                      ) : (
                        <>
                          {/* Proportional bar */}
                          <div className="flex w-full h-9 rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                            {segments.map((seg, idx) => {
                              const pct = Math.max(4, ((seg.endMin - seg.startMin) / totalDayMin) * 100);
                              if (seg.kind === 'booked') {
                                return (
                                  <button
                                    key={`${seg.job?.id || idx}`}
                                    type="button"
                                    style={{ width: `${pct}%`, minWidth: '58px' }}
                                    onClick={() => handleSelectItem(seg.job)}
                                    title={`${fmtMin(seg.startMin)}–${fmtMin(seg.endMin)} · ${seg.label}`}
                                    className={`h-full border-x px-1.5 text-[10px] font-semibold truncate text-center cursor-pointer transition-colors ${
                                      seg.job?.sourceType === 'work_occurrence'
                                        ? 'bg-teal-100 hover:bg-teal-200 border-teal-500 text-teal-950'
                                        : 'bg-sky-100 hover:bg-sky-200 border-sky-400 text-sky-950'
                                    }`}
                                  >
                                    {pct > 14 ? `${fmtMin24(seg.startMin)}–${fmtMin24(seg.endMin)} ${seg.job?.customer_name || ''}` : `${fmtMin24(seg.startMin)}`}
                                  </button>
                                );
                              }
                              if (seg.kind === 'closed') {
                                return (
                                  <div
                                    key={`closed-${idx}`}
                                    style={{ width: `${pct}%` }}
                                    title={`${fmtMin(seg.startMin)}–${fmtMin(seg.endMin)} · ${seg.label}`}
                                    className="h-full bg-slate-200 border-x border-slate-300 text-slate-600 px-1.5 text-[10px] flex items-center truncate"
                                  >
                                    Closed
                                  </div>
                                );
                              }
                              return canManageBookings && onQuickBookSlot ? (
                                <button
                                  key={`avail-${idx}`}
                                  type="button"
                                  style={{ width: `${pct}%` }}
                                  onClick={() => onQuickBookSlot({ date: calendarDate, time: fmtMin24(seg.startMin), staffId: staff.id })}
                                  title={`Available ${fmtMin(seg.startMin)}–${fmtMin(seg.endMin)} — Click to book`}
                                  className="h-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-1.5 text-[10px] truncate text-left cursor-pointer transition-colors"
                                >
                                  {pct > 18 ? `${fmtMin24(seg.startMin)}–${fmtMin24(seg.endMin)} Open` : ''}
                                </button>
                              ) : (
                                <div
                                  key={`avail-${idx}`}
                                  style={{ width: `${pct}%` }}
                                  title={`Available ${fmtMin(seg.startMin)}–${fmtMin(seg.endMin)}`}
                                  className="h-full bg-emerald-50 text-emerald-800 px-1.5 text-[10px] flex items-center truncate"
                                >
                                  {pct > 18 ? `${fmtMin24(seg.startMin)}–${fmtMin24(seg.endMin)} Open` : ''}
                                </div>
                              );
                            })}
                          </div>

                          {/* Exact textual interval breakdown */}
                          <div className="flex flex-wrap gap-1.5 text-[10px]">
                            {segments.map((seg, idx) => (
                              <span
                                key={`lbl-${idx}`}
                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 tabular-nums ${
                                  seg.kind === 'booked'
                                    ? 'bg-sky-50 text-sky-900 border border-sky-200 font-semibold'
                                    : seg.kind === 'closed'
                                      ? 'bg-slate-100 text-slate-600 border border-slate-200'
                                      : 'bg-emerald-50/70 text-emerald-800 border border-emerald-200'
                                }`}
                              >
                                {fmtMin(seg.startMin)}–{fmtMin(seg.endMin)}{' '}
                                {seg.kind === 'booked' ? `Booked: ${seg.job?.customer_name || 'Customer'}` : seg.kind === 'closed' ? 'Closed' : 'Available'}
                              </span>
                            ))}
                            {untimedJobs.map((uj) => (
                              <button
                                key={uj.id}
                                type="button"
                                onClick={() => handleSelectItem(uj)}
                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 border font-medium cursor-pointer ${
                                  uj.sourceType === 'work_occurrence'
                                    ? 'bg-teal-50 text-teal-900 border-teal-200'
                                    : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                }`}
                              >
                                {uj.sourceType === 'work_occurrence' ? 'Solar AMC (flexible)' : 'Flexible time'}: {uj.customer_name} ({uj.service_name || uj.service_category})
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* WEEK VIEW — Compact 7-day Matrix */}
      {viewMode === 'week' ? (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[780px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left px-3 py-2 font-semibold text-slate-600 w-44 sticky left-0 bg-slate-50">Staff</th>
                {weekDates.map((d) => {
                  const st = resolveEffectiveDayState(d, operatingHours, closures);
                  const isSel = d === calendarDate;
                  return (
                    <th key={d} className={`px-2 py-2 text-center font-semibold border-l border-slate-200 ${isSel ? 'bg-sky-50 text-sky-900' : 'text-slate-700'}`}>
                      <button type="button" onClick={() => { onChangeDate(d); setViewMode('day'); }} className="hover:underline cursor-pointer">
                        {formatIstDateDisplay(d, { compact: true })}
                      </button>
                      {!st.isOpen ? <div className="text-[10px] font-normal text-slate-500">Closed</div> : null}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeStaff.map((staff) => (
                <tr key={staff.id}>
                  <td className="px-3 py-2 font-semibold text-slate-900 sticky left-0 bg-white border-r border-slate-100">
                    {staff.name || staff.staff_name}
                  </td>
                  {weekDates.map((d) => {
                    const st = resolveEffectiveDayState(d, operatingHours, closures);
                    const onLeave = isStaffOnLeaveForDate(leaveRequests, staff.id, d);
                    const cellJobs = filteredJobs.filter(
                      (j) => extractIstDate(j.scheduled_date) === d && String(j.assigned_staff_id || '') === String(staff.id)
                    );
                    return (
                      <td key={d} className={`px-1.5 py-1.5 align-top border-l border-slate-100 ${!st.isOpen ? 'bg-slate-50' : onLeave ? 'bg-amber-50/70' : ''}`}>
                        {!st.isOpen ? (
                          <span className="text-[10px] text-slate-400">Closed</span>
                        ) : onLeave ? (
                          <span className="text-[10px] text-amber-800 font-medium">Leave</span>
                        ) : cellJobs.length === 0 ? (
                          <span className="text-[10px] text-emerald-700">Available</span>
                        ) : (
                          <div className="space-y-1">
                            {cellJobs.map((j) => (
                              <button
                                key={j.id}
                                type="button"
                                onClick={() => handleSelectItem(j)}
                                className={`w-full text-left rounded border px-1.5 py-0.5 text-[10px] truncate cursor-pointer ${
                                  j.sourceType === 'work_occurrence'
                                    ? 'bg-teal-100 border-teal-300 text-teal-950 hover:bg-teal-200'
                                    : 'bg-sky-100 border-sky-200 text-sky-950 hover:bg-sky-200'
                                }`}
                              >
                                {j.scheduled_time ? fmtMin24(toMin(j.scheduled_time)) : 'Flex'} {j.customer_name}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* AGENDA VIEW — Chronological appointments for selected date */}
      {viewMode === 'agenda' ? (
        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {jobsForSelectedDay.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No one-time service appointments scheduled for {formatIstDateDisplay(calendarDate)}.
            </div>
          ) : (
            [...jobsForSelectedDay]
              .sort((a, b) => (toMin(a.scheduled_time) ?? 9999) - (toMin(b.scheduled_time) ?? 9999))
              .map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => handleSelectItem(j)}
                  className="w-full text-left px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-24 text-xs font-bold text-slate-800 tabular-nums shrink-0">
                      {j.scheduled_time ? fmtMin(toMin(j.scheduled_time)) : 'Flexible'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{j.customer_name} — {j.service_name || j.service_category}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {j.registration_no || (j.panel_count ? `${j.panel_count} panels` : j.location_label || 'Asset')} · {j.assigned_staff_name || 'Unassigned'}
                      </p>
                    </div>
                  </div>
                  <StatusBadge
                    label={j.assigned_staff_name ? String(j.status || 'assigned').replace(/_/g, ' ') : 'Awaiting Assignment'}
                    tone={j.assigned_staff_name ? (j.status === 'verified' ? 'success' : 'info') : 'warning'}
                    dot
                  />
                </button>
              ))
          )}
        </div>
      ) : null}

      {/* Compact Read-Only Recurring DCC Route Responsibility Strip */}
      <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 flex-wrap text-slate-700">
          <strong className="text-slate-900">Recurring DCC Routes ({effectiveRouteSummaries.length} active):</strong>
          {effectiveRouteSummaries.length > 0 ? (
            <span className="text-slate-600">
              {effectiveRouteSummaries
                .slice(0, 4)
                .map((r) => `${r.routeName} (${r.stopCount} stops${r.dailyJobCount ? ` · ${r.completedJobCount}/${r.dailyJobCount} today` : ''})`)
                .join(' · ')}
            </span>
          ) : (
            <span className="text-slate-600">Managed in Route Planning, separate from hourly appointments.</span>
          )}
        </div>
        <Link href="/routes">
          <Button size="xs" variant="secondary" icon="open_in_new">
            Route Planning
          </Button>
        </Link>
      </div>
    </div>
  );
}

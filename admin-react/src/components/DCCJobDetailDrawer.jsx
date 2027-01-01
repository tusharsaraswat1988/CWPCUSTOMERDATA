import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DccCorrectionDialog } from './DccCorrectionDialog';
import { AppIcon, Button, Dialog, Drawer, Input, Select, StatusBadge, Textarea, useToast } from './ui';
import { restRequest, extractIstDate, shiftIstDate, formatIstDate } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstDateTime } from '../lib/dateTime';

const WEEKDAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const STATUS_OPTIONS = [
  { value: 'completed', label: 'Completed' },
  { value: 'car_not_available', label: 'Customer Unavailable (Car Not Present)' },
  { value: 'customer_skipped', label: 'Customer Skipped' },
  { value: 'missed', label: 'Company Missed Work' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'auto_generated', label: 'Pending Cleaning' },
];

// Reuse exact IST weekday helper matching services/operationalCalendarService.js
function getDayOfWeekIst(ymd) {
  return new Date(`${ymd}T12:00:00+05:30`).getUTCDay();
}

// Reuse exact alternate-day helper matching db/repositories/dccDailyJobsRepo.js:isAlternateDayDue
function isAlternateDayDue(startDateYmd, targetDateYmd) {
  if (!startDateYmd || !targetDateYmd) return true;
  const [sy, sm, sd] = startDateYmd.split('-').map(Number);
  const [ty, tm, td] = targetDateYmd.split('-').map(Number);
  const diffDays = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(sy, sm - 1, sd)) / 86400000);
  return diffDays >= 0 && diffDays % 2 === 0;
}

function enumerateDatesInclusive(startYmd, endYmd) {
  if (!startYmd || !endYmd || endYmd < startYmd) return [];
  const out = [];
  let cur = startYmd;
  let guard = 0;
  while (cur <= endYmd && guard < 400) {
    out.push(cur);
    cur = shiftIstDate(cur, 1);
    guard += 1;
  }
  return out;
}

function listSpannedMonths(startYmd, endYmd) {
  if (!startYmd || !endYmd || endYmd < startYmd) return [];
  const months = [];
  let [y, m] = startYmd.split('-').map(Number);
  const [ey, em] = endYmd.split('-').map(Number);
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 24) {
    months.push({ year: y, month: m, key: `${y}-${String(m).padStart(2, '0')}`, label: `${MONTH_NAMES[m - 1]} ${y}` });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    guard += 1;
  }
  return months;
}

function buildMonthGridCells(year, month) {
  const firstYmd = `${year}-${String(month).padStart(2, '0')}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const leadPad = getDayOfWeekIst(firstYmd);
  const cells = [];
  for (let i = 0; i < leadPad; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function classifyDccJob(record) {
  const raw = String(record?.status || '').toLowerCase().trim();
  if (raw === 'missed') return { code: 'missed', label: 'Company Missed', tone: 'danger' };
  if (raw === 'car_not_available' || raw === 'car_not_present') return { code: 'car_not_available', label: 'Customer Unavailable', tone: 'warning' };
  if (raw === 'customer_skipped' || raw === 'skipped') return { code: 'customer_skipped', label: 'Customer Skipped', tone: 'warning' };
  if (raw === 'completed') return { code: 'completed', label: 'Cleaned', tone: 'success' };
  if (raw === 'cancelled') return { code: 'cancelled', label: 'Cancelled', tone: 'neutral' };
  return { code: 'auto_generated', label: 'Pending Cleaning', tone: 'info' };
}

function evaluateOperatingDay(dateYmd, operatingHours, closures = [], contractWeeklyOff = null) {
  const activeClosures = (closures || []).filter((c) => {
    if ((c.status || 'active') !== 'active') return false;
    const s = extractIstDate(c.start_date || c.startDate);
    const e = extractIstDate(c.end_date || c.endDate) || s;
    return Boolean(s && dateYmd >= s && dateYmd <= e);
  });

  const special = activeClosures.find((c) => c.is_special_working_day || c.isSpecialWorkingDay);
  if (special) {
    return { isOpen: true, reason: special.reason || 'Special Working Day', isSpecial: true };
  }
  const fullClosure = activeClosures.find(
    (c) => !(c.is_special_working_day || c.isSpecialWorkingDay) && (c.closure_type || c.closureType || 'full_day') !== 'partial_day'
  );
  if (fullClosure) {
    return { isOpen: false, reason: fullClosure.reason || fullClosure.closure_name || 'Holiday / Closure', isClosure: true };
  }

  const dow = getDayOfWeekIst(dateYmd);
  const weeklyOff = Array.isArray(contractWeeklyOff)
    ? contractWeeklyOff.map(Number)
    : Array.isArray(operatingHours?.weekly_off_days || operatingHours?.weeklyOffDays)
      ? (operatingHours.weekly_off_days || operatingHours.weeklyOffDays).map(Number)
      : [];
  const workingDays = Array.isArray(operatingHours?.working_days || operatingHours?.workingDays)
    ? (operatingHours.working_days || operatingHours.workingDays).map(Number)
    : [0, 1, 2, 3, 4, 5, 6];

  if (weeklyOff.includes(dow) || !workingDays.includes(dow)) {
    return { isOpen: false, reason: 'Weekly Off', isWeeklyOff: true };
  }
  return { isOpen: true, reason: 'Scheduled Working Day' };
}

function formatGpsText(rec) {
  if (!rec) return { label: 'Missing GPS', tone: 'text-slate-500', detail: null };
  const hasCoords = rec.gps_lat != null && rec.gps_lng != null;
  const coords = hasCoords ? `${Number(rec.gps_lat).toFixed(5)}, ${Number(rec.gps_lng).toFixed(5)}` : null;
  const dist = rec.gps_distance_meters != null ? `${Math.round(Number(rec.gps_distance_meters))}m from location` : null;
  const acc = rec.gps_accuracy != null ? `±${Math.round(Number(rec.gps_accuracy))}m` : null;
  const meta = [coords, dist, acc].filter(Boolean).join(' · ') || null;

  if (rec.photo_source === 'admin_uploaded' && !hasCoords) return { label: 'Admin uploaded (no GPS)', tone: 'text-slate-600', detail: null };
  if (rec.gps_verified === true && rec.photo_source !== 'admin_uploaded') return { label: 'Verified inside radius', tone: 'text-emerald-700', detail: meta };
  if (rec.gps_verified === false) return { label: 'Outside verified radius', tone: 'text-amber-700', detail: meta };
  if (hasCoords) return { label: 'Coordinates recorded (unverified)', tone: 'text-slate-700', detail: meta };
  return { label: 'Not recorded', tone: 'text-slate-500', detail: null };
}

const CELL_STYLES = {
  cleaned: 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:border-emerald-400',
  missed: 'bg-rose-50 text-rose-900 border-rose-200 hover:border-rose-400',
  unavailable: 'bg-amber-50 text-amber-900 border-amber-200 hover:border-amber-400',
  skipped: 'bg-amber-50/70 text-amber-900 border-amber-200 hover:border-amber-400',
  pending: 'bg-sky-50 text-sky-900 border-sky-200 hover:border-sky-400',
  excluded: 'bg-slate-100 text-slate-500 border-slate-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200 line-through',
  future: 'bg-white text-slate-400 border-slate-200',
  unknown: 'bg-white text-slate-600 border-dashed border-slate-300 hover:border-slate-400',
  outside: 'bg-transparent text-slate-300 border-transparent',
};

const DOT_STYLES = {
  cleaned: 'bg-emerald-600',
  missed: 'bg-rose-600',
  unavailable: 'bg-amber-500',
  skipped: 'bg-amber-400',
  pending: 'bg-sky-600',
  excluded: 'bg-slate-400',
  cancelled: 'bg-slate-400',
  unknown: 'bg-slate-300',
};

/**
 * Dedicated Daily Cleaning (DCC) Job Detail Drawer.
 * Intentionally excludes customer-wide profile, address, other vehicles, payments, and unrelated packages.
 * Shows:
 *   Section A — Selected/Today's Cleaning Execution Record & Verification
 *   Section B — Vehicle- & Package-Linked Service-Month Cleaning History Calendar
 */
export function DCCJobDetailDrawer({
  job,
  open,
  onClose,
  canVerifyWork = false,
  onUpdateStatus,
  isUpdatingStatus = false,
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const todayIst = formatIstDate();

  const [isEditingStatus, setIsEditingStatus] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [historicalDate, setHistoricalDate] = useState('');
  const [statusDraft, setStatusDraft] = useState('');
  const [reasonDraft, setReasonDraft] = useState('');
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState(null);
  const [subModal, setSubModal] = useState({ open: false, candidates: [], newVehicleId: '', reason: '', saving: false, error: '' });
  const [selectedContractId, setSelectedContractId] = useState('');
  const [activeMonthKey, setActiveMonthKey] = useState('');
  const [selectedDateKey, setSelectedDateKey] = useState('');

  const jobDateIst = job ? extractIstDate(job.job_date) : '';
  const vehicleId = job?.vehicle_id || null;
  const customerId = job?.customer_id || null;

  // Reset local interactive state when switching to a different DCC job
  useEffect(() => {
    if (!open || !job) return;
    setIsEditingStatus(false);
    setCorrectionOpen(false);
    setHistoricalDate('');
    const cls = classifyDccJob(job);
    setStatusDraft(cls.code);
    setReasonDraft('');
    setPhotoPreviewUrl(null);
    setSelectedContractId(job.contract_id ? String(job.contract_id) : '');
    setSelectedDateKey('');
    setActiveMonthKey(jobDateIst ? jobDateIst.slice(0, 7) : '');
  }, [open, job?.id, jobDateIst]);

  // Fetch vehicle's DCC contracts (filtered strictly to THIS vehicle_id!)
  // Uses existing GET /api/v1/contracts?contractType=dcc&customerId=... — zero new endpoints.
  const contractsQuery = useQuery({
    queryKey: ['dcc-vehicle-contracts', customerId, vehicleId],
    queryFn: () =>
      restRequest(
        `/api/v1/contracts?contractType=dcc&customerId=${encodeURIComponent(customerId)}`
      ),
    enabled: Boolean(open && customerId && vehicleId),
    staleTime: 60_000,
  });

  const vehicleContracts = useMemo(() => {
    const raw = Array.isArray(contractsQuery.data?.contracts) ? contractsQuery.data.contracts : [];
    return raw
      .filter((c) => String(c.asset_id || '') === String(vehicleId))
      .sort((a, b) => {
        const sA = extractIstDate(a.start_date) || '';
        const sB = extractIstDate(b.start_date) || '';
        return sB.localeCompare(sA) || Number(b.cycle_number || 0) - Number(a.cycle_number || 0);
      });
  }, [contractsQuery.data, vehicleId]);

  // Determine ambiguity: >1 active overlapping contracts for this vehicle on jobDateIst
  const overlappingContracts = useMemo(() => {
    if (!jobDateIst) return [];
    return vehicleContracts.filter((c) => {
      const s = extractIstDate(c.start_date);
      const e = extractIstDate(c.end_date);
      return c.status === 'active' && s && e && jobDateIst >= s && jobDateIst <= e;
    });
  }, [vehicleContracts, jobDateIst]);

  // Resolve the active service period strictly from contract or job-linked booking dates
  const servicePeriod = useMemo(() => {
    if (!job) return null;
    // 1. User-selected contract for this vehicle
    if (selectedContractId) {
      const found = vehicleContracts.find((c) => String(c.id) === String(selectedContractId));
      if (found) {
        return {
          source: 'contract',
          contractId: found.id,
          packageName: found.package_name || job.package_name || 'Daily Cleaning Package',
          cycleNumber: found.cycle_number || null,
          status: found.status || 'active',
          startDate: extractIstDate(found.start_date),
          endDate: extractIstDate(found.end_date),
          frequency: String(found.service_frequency || job.frequency || 'daily').toLowerCase() === 'alternate' ? 'alternate' : 'daily',
          weeklyOffDays: Array.isArray(found.weekly_off_days) ? found.weekly_off_days : null,
        };
      }
    }
    // 2. Contract linked directly on the DCC job row
    if (job.contract_id && job.contract_start_date && job.contract_end_date) {
      return {
        source: 'contract',
        contractId: job.contract_id,
        packageName: job.package_name || 'Daily Cleaning Package',
        cycleNumber: job.cycle_number || null,
        status: job.contract_status || 'active',
        startDate: extractIstDate(job.contract_start_date),
        endDate: extractIstDate(job.contract_end_date),
        frequency: String(job.contract_service_frequency || job.frequency || 'daily').toLowerCase() === 'alternate' ? 'alternate' : 'daily',
        weeklyOffDays: null,
      };
    }
    // 3. Matching contract covering jobDateIst for THIS vehicle
    if (overlappingContracts.length === 1) {
      const c = overlappingContracts[0];
      return {
        source: 'contract',
        contractId: c.id,
        packageName: c.package_name || job.package_name || 'Daily Cleaning Package',
        cycleNumber: c.cycle_number || null,
        status: c.status || 'active',
        startDate: extractIstDate(c.start_date),
        endDate: extractIstDate(c.end_date),
        frequency: String(c.service_frequency || job.frequency || 'daily').toLowerCase() === 'alternate' ? 'alternate' : 'daily',
        weeklyOffDays: Array.isArray(c.weekly_off_days) ? c.weekly_off_days : null,
      };
    }
    // 4. Legacy contract matching date (expired/historical)
    const historicMatch = vehicleContracts.find((c) => {
      const s = extractIstDate(c.start_date);
      const e = extractIstDate(c.end_date);
      return s && e && jobDateIst >= s && jobDateIst <= e;
    });
    if (historicMatch) {
      return {
        source: 'contract',
        contractId: historicMatch.id,
        packageName: historicMatch.package_name || job.package_name || 'Daily Cleaning Package',
        cycleNumber: historicMatch.cycle_number || null,
        status: historicMatch.status || 'expired',
        startDate: extractIstDate(historicMatch.start_date),
        endDate: extractIstDate(historicMatch.end_date),
        frequency: String(historicMatch.service_frequency || job.frequency || 'daily').toLowerCase() === 'alternate' ? 'alternate' : 'daily',
        weeklyOffDays: Array.isArray(historicMatch.weekly_off_days) ? historicMatch.weekly_off_days : null,
      };
    }
    // 5. Fallback to job-linked booking validity dates (legacy DCC booking without contract row)
    if (job.booking_start_date && job.booking_end_date) {
      return {
        source: 'booking',
        contractId: null,
        packageName: job.package_name || 'Daily Cleaning Package',
        cycleNumber: null,
        status: 'booking',
        startDate: extractIstDate(job.booking_start_date),
        endDate: extractIstDate(job.booking_end_date),
        frequency: String(job.frequency || 'daily').toLowerCase() === 'alternate' ? 'alternate' : 'daily',
        weeklyOffDays: null,
      };
    }
    return null;
  }, [job, selectedContractId, vehicleContracts, overlappingContracts, jobDateIst]);

  const spannedMonths = useMemo(
    () => (servicePeriod ? listSpannedMonths(servicePeriod.startDate, servicePeriod.endDate) : []),
    [servicePeriod]
  );

  useEffect(() => {
    if (spannedMonths.length === 0) return;
    if (spannedMonths.some((m) => m.key === activeMonthKey)) return;
    const jobMonth = jobDateIst ? jobDateIst.slice(0, 7) : '';
    const match = spannedMonths.find((m) => m.key === jobMonth) || spannedMonths[0];
    setActiveMonthKey(match.key);
  }, [spannedMonths, activeMonthKey, jobDateIst]);

  // ONE bounded history fetch for this vehicle & service period (zero per-date API calls!)
  const historyQuery = useQuery({
    queryKey: ['dcc-vehicle-history', vehicleId, servicePeriod?.contractId || 'none', servicePeriod?.startDate, servicePeriod?.endDate],
    queryFn: () => {
      const qs = new URLSearchParams({
        vehicleId: String(vehicleId),
        startDate: servicePeriod.startDate,
        endDate: servicePeriod.endDate,
        limit: '120',
      });
      if (servicePeriod.contractId) qs.set('contractId', String(servicePeriod.contractId));
      return restRequest(`/api/v1/ops/dcc/reports?${qs.toString()}`);
    },
    enabled: Boolean(open && vehicleId && servicePeriod?.startDate && servicePeriod?.endDate),
    staleTime: 30_000,
  });

  // ONE bounded operational calendar closures fetch covering the full service period
  const calendarQuery = useQuery({
    queryKey: ['dcc-period-calendar', servicePeriod?.startDate, servicePeriod?.endDate],
    queryFn: () =>
      restRequest(
        `/api/v1/bookings/slots?date=${encodeURIComponent(servicePeriod.startDate)}&closureStartDate=${encodeURIComponent(servicePeriod.startDate)}&closureEndDate=${encodeURIComponent(servicePeriod.endDate)}`
      ),
    enabled: Boolean(open && servicePeriod?.startDate && servicePeriod?.endDate),
    staleTime: 60_000,
  });

  const correctionHistoryQuery = useQuery({
    queryKey: ['dcc-correction-history', job?.id],
    queryFn: () => restRequest(`/api/v1/ops/dcc/reports/${encodeURIComponent(job.id)}/history`),
    enabled: Boolean(open && job?.id && canVerifyWork),
    staleTime: 15_000,
  });

  // Map date -> authoritative job record strictly for THIS vehicle & period
  const jobsByDate = useMemo(() => {
    const map = new Map();
    const list = Array.isArray(historyQuery.data?.records) ? historyQuery.data.records : [];
    for (const r of list) {
      if (String(r.vehicle_id || '') !== String(vehicleId)) continue;
      if (servicePeriod?.contractId && r.contract_id && String(r.contract_id) !== String(servicePeriod.contractId)) continue;
      const d = extractIstDate(r.job_date);
      if (d) map.set(d, r);
    }
    // Always ensure the currently inspected job is reflected without waiting for refetch
    if (job && jobDateIst && (!servicePeriod?.contractId || !job.contract_id || String(job.contract_id) === String(servicePeriod.contractId))) {
      map.set(jobDateIst, job);
    }
    return map;
  }, [historyQuery.data, vehicleId, servicePeriod?.contractId, job, jobDateIst]);

  // Evaluate EVERY day in [servicePeriod.startDate, servicePeriod.endDate] with exact math
  const { dayMap, summary } = useMemo(() => {
    const map = new Map();
    const counts = {
      applicable: 0,
      cleaned: 0,
      missed: 0,
      unavailable: 0,
      skipped: 0,
      pending: 0,
      unknown: 0,
      excluded: 0,
      cancelled: 0,
      future: 0,
    };
    if (!servicePeriod?.startDate || !servicePeriod?.endDate) {
      return { dayMap: map, summary: counts };
    }
    const oh = calendarQuery.data?.operatingHours || null;
    const closures = Array.isArray(calendarQuery.data?.closures) ? calendarQuery.data.closures : [];
    const dates = enumerateDatesInclusive(servicePeriod.startDate, servicePeriod.endDate);

    for (const d of dates) {
      const rec = jobsByDate.get(d) || null;
      const opDay = evaluateOperatingDay(d, oh, closures, servicePeriod.weeklyOffDays);
      const freqDue = servicePeriod.frequency === 'alternate' ? isAlternateDayDue(servicePeriod.startDate, d) : true;

      if (rec) {
        const cls = classifyDccJob(rec);
        if (cls.code === 'completed') {
          map.set(d, { kind: 'cleaned', label: 'Cleaned', reason: null, record: rec, clickable: true });
          counts.cleaned += 1;
          counts.applicable += 1;
        } else if (cls.code === 'missed') {
          map.set(d, { kind: 'missed', label: 'Company Missed', reason: rec.notes || null, record: rec, clickable: true });
          counts.missed += 1;
          counts.applicable += 1;
        } else if (cls.code === 'car_not_available') {
          map.set(d, { kind: 'unavailable', label: 'Customer Unavailable', reason: rec.notes || null, record: rec, clickable: true });
          counts.unavailable += 1;
          counts.applicable += 1;
        } else if (cls.code === 'customer_skipped') {
          map.set(d, { kind: 'skipped', label: 'Customer Skipped', reason: rec.notes || null, record: rec, clickable: true });
          counts.skipped += 1;
          counts.applicable += 1;
        } else if (cls.code === 'cancelled') {
          map.set(d, { kind: 'cancelled', label: 'Cancelled', reason: rec.cancellation_reason || rec.admin_notes || 'Cancelled', record: rec, clickable: true });
          counts.cancelled += 1;
          counts.excluded += 1;
        } else {
          // auto_generated pending job
          map.set(d, {
            kind: 'pending',
            label: 'Pending Cleaning',
            reason: !opDay.isOpen ? `Job exists on closed day (${opDay.reason})` : null,
            record: rec,
            clickable: true,
          });
          counts.pending += 1;
          counts.applicable += 1;
        }
        continue;
      }

      // No job row exists for this date: never infer Company Missed!
      if (!opDay.isOpen) {
        map.set(d, { kind: 'excluded', label: 'Not Scheduled', reason: opDay.reason, record: null, clickable: true });
        counts.excluded += 1;
      } else if (!freqDue) {
        map.set(d, { kind: 'excluded', label: 'Not Scheduled', reason: 'Alternate-day rest day', record: null, clickable: true });
        counts.excluded += 1;
      } else if (d > todayIst) {
        map.set(d, { kind: 'future', label: 'Upcoming', reason: 'Not generated yet', record: null, clickable: false });
        counts.future += 1;
      } else {
        // Past or today applicable day without a record -> honest Unknown / No Record
        map.set(d, { kind: 'unknown', label: 'No Record', reason: 'No cleaning job record exists for this date', record: null, clickable: true });
        counts.unknown += 1;
        counts.applicable += 1;
      }
    }
    return { dayMap: map, summary: counts };
  }, [servicePeriod, jobsByDate, calendarQuery.data, todayIst]);

  const activeMonth = useMemo(() => {
    if (spannedMonths.length === 0) return null;
    return spannedMonths.find((m) => m.key === activeMonthKey) || spannedMonths[0];
  }, [spannedMonths, activeMonthKey]);

  const monthCells = useMemo(
    () => (activeMonth ? buildMonthGridCells(activeMonth.year, activeMonth.month) : []),
    [activeMonth]
  );

  const selectedDayInfo = selectedDateKey ? dayMap.get(selectedDateKey) || null : null;

  if (!job) return null;

  const jobCls = classifyDccJob(job);
  const jobGps = formatGpsText(job);
  const hasActualDifferent = Boolean(job.actual_staff_name && job.actual_staff_name !== job.staff_name);
  const hasIncompleteHistory = !historyQuery.isLoading && !historyQuery.isError && summary.unknown > 0;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={`Daily Cleaning · ${job.registration_no || 'Vehicle'}`}
      subtitle={`${job.customer_name || 'Customer'} · ${formatIstDateDisplay(job.job_date)}`}
      widthClass="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        {/* SECTION A — TODAY'S / SELECTED CLEANING RECORD */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge label={jobCls.label} tone={jobCls.tone} dot />
              {job.correction_source === 'admin_corrected' ? (
                <StatusBadge label="Admin Corrected" tone="info" />
              ) : job.correction_source === 'admin_recorded' ? (
                <StatusBadge label="Admin Recorded" tone="info" />
              ) : (
                jobCls.code !== 'auto_generated' ? <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">Staff Registered</span> : null
              )}
              {jobCls.code === 'completed' && !job.photo_url ? (
                <StatusBadge label="Photo Not Available" tone="neutral" />
              ) : null}
              {job.photo_url && job.photo_source === 'admin_uploaded' ? (
                <StatusBadge label="Admin Uploaded Evidence" tone="warning" />
              ) : null}
              <span className="text-[11px] text-slate-500 ml-0.5">
                {String(job.frequency || 'daily').toLowerCase() === 'alternate' ? 'Alternate-day DCC' : 'Daily DCC'}
              </span>
            </div>
            {canVerifyWork ? (
              <div className="flex items-center gap-1.5">
                {job.status === 'auto_generated' && job.contract_id ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    icon="swap_horiz"
                    onClick={async () => {
                      try {
                        const res = await restRequest(`/api/v1/contracts/${encodeURIComponent(job.contract_id)}/assets`);
                        const members = (res?.assets || []).filter((a) => String(a.asset_id) !== String(job.vehicle_id));
                        if (members.length === 0) {
                          toast.info('No other eligible vehicles on this package to substitute.');
                          return;
                        }
                        setSubModal({ open: true, candidates: members, newVehicleId: String(members[0].asset_id), reason: '', saving: false, error: '' });
                      } catch (err) {
                        toast.error(err?.message || 'Could not load eligible vehicles.');
                      }
                    }}
                  >
                    Substitute Vehicle
                  </Button>
                ) : null}
                <Button
                  size="xs"
                  variant="secondary"
                  icon="edit"
                  onClick={() => setCorrectionOpen(true)}
                >
                  Correct Entry
                </Button>
              </div>
            ) : null}
          </div>

          {/* Execution Details Grid (job-only fields; NO customer profile/phone/address/payments/other assets) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
            <div className="flex justify-between gap-2 border-b border-slate-100 pb-1.5">
              <span className="text-slate-500">Service</span>
              <span className="font-medium text-slate-900">Daily Car Cleaning</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-100 pb-1.5">
              <span className="text-slate-500">Route / Area</span>
              <span className="font-medium text-slate-900 text-right">{job.route_name || 'Direct Assignment'}</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-100 pb-1.5">
              <span className="text-slate-500">Assigned Staff</span>
              <span className="font-medium text-slate-900 text-right">{job.staff_name || job.assigned_staff_code || 'Unassigned'}</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-100 pb-1.5">
              <span className="text-slate-500">Actual Staff</span>
              <span className={`font-medium text-right ${hasActualDifferent ? 'text-blue-700' : 'text-slate-900'}`}>
                {job.actual_staff_name || (jobCls.code === 'completed' ? (job.staff_name || '—') : '—')}
                {hasActualDifferent ? ' (Cover)' : ''}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-100 pb-1.5">
              <span className="text-slate-500">Scheduled Date</span>
              <span className="font-medium text-slate-900 tabular-nums">{formatIstDateDisplay(job.job_date, { compact: true })}</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-100 pb-1.5">
              <span className="text-slate-500">Registered At</span>
              <span className="font-medium text-slate-900 tabular-nums">
                {(() => {
                  const ts =
                    jobCls.code === 'auto_generated'
                      ? null
                      : jobCls.code === 'completed'
                        ? (job.completed_at || job.updated_at || job.created_at)
                        : jobCls.code === 'cancelled'
                          ? (job.cancelled_at || job.updated_at || job.created_at)
                          : (job.updated_at || job.created_at);
                  return ts ? formatIstDateTime(ts, { includeSeconds: false }) : '—';
                })()}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-100 pb-1.5 sm:col-span-2">
              <span className="text-slate-500">GPS Verification</span>
              <div className="text-right">
                <span className={`font-medium ${jobGps.tone}`}>{jobGps.label}</span>
                {jobGps.detail ? <p className="text-[11px] text-slate-500 tabular-nums">{jobGps.detail}</p> : null}
              </div>
            </div>
            {job.notes || job.admin_notes || job.cancellation_reason ? (
              <div className="sm:col-span-2 space-y-1 pt-0.5">
                {job.notes ? (
                  <p className="text-slate-700"><span className="text-slate-500">Job remarks:</span> {job.notes}</p>
                ) : null}
                {job.admin_notes ? (
                  <p className="text-slate-700"><span className="text-slate-500">Verification note:</span> {job.admin_notes}</p>
                ) : null}
                {jobCls.code === 'cancelled' && (job.cancelled_by || job.cancellation_reason) ? (
                  <p className="text-rose-700">
                    Cancelled{job.cancelled_by ? ` by ${job.cancelled_by}` : ''}
                    {job.cancellation_reason ? `: ${job.cancellation_reason}` : ''}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Compact Cleaning Proof Photo */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
              Cleaning Proof
            </p>
            {job.photo_url ? (
              <div className="flex items-start gap-3 rounded-md border border-slate-200 bg-slate-50 p-2">
                <button
                  type="button"
                  onClick={() => setPhotoPreviewUrl(job.photo_url)}
                  className="shrink-0 rounded overflow-hidden border border-slate-200 hover:border-blue-500 cursor-pointer"
                  aria-label="Expand cleaning proof photo"
                >
                  <img
                    src={job.photo_url}
                    alt="DCC cleaning proof"
                    className="w-28 h-20 object-cover"
                  />
                </button>
                <div className="space-y-1 min-w-0">
                  <p className="font-medium text-slate-900">
                    {job.photo_source === 'admin_uploaded'
                      ? 'Admin Uploaded Supporting Image'
                      : job.photo_source === 'offline_camera'
                        ? 'Staff Offline Live Camera'
                        : 'Staff Live Camera Proof'}
                  </p>
                  <p className="text-[11px] text-slate-500">Click thumbnail to inspect full image.</p>
                  <button
                    type="button"
                    onClick={() => setPhotoPreviewUrl(job.photo_url)}
                    className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    View full photo
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-slate-500">
                No photo uploaded for this job.
              </div>
            )}
          </div>

          {/* Collapsible Authorized Status Update / Verification Form */}
          {canVerifyWork && isEditingStatus ? (
            <div className="rounded-md border border-slate-300 bg-slate-50 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                Update / Verify Cleaning Status
              </p>
              <Select
                label="Outcome"
                value={statusDraft}
                options={STATUS_OPTIONS}
                onChange={(e) => setStatusDraft(e.target.value)}
              />
              <Textarea
                label="Mandatory Reason"
                required
                rows={2}
                placeholder="Explain why this cleaning outcome is being updated…"
                value={reasonDraft}
                onChange={(e) => setReasonDraft(e.target.value)}
              />
              <div className="flex items-center justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setIsEditingStatus(false)} disabled={isUpdatingStatus}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  loading={isUpdatingStatus}
                  onClick={() => {
                    if (!reasonDraft.trim()) return toast.error('A mandatory reason is required to update status.');
                    onUpdateStatus?.({
                      reportId: job.id,
                      status: statusDraft,
                      reason: reasonDraft.trim(),
                    });
                    setIsEditingStatus(false);
                  }}
                >
                  Save Status
                </Button>
              </div>
            </div>
          ) : null}
        </section>

        {/* SECTION B — VEHICLE & PACKAGE-LINKED SERVICE-MONTH CALENDAR */}
        <section className="pt-4 border-t border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold text-slate-900">Service Month History</h3>
              {servicePeriod ? (
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {servicePeriod.packageName}
                  {servicePeriod.cycleNumber ? ` · Cycle #${servicePeriod.cycleNumber}` : ''} ·{' '}
                  {formatIstDateDisplay(servicePeriod.startDate, { compact: true })} – {formatIstDateDisplay(servicePeriod.endDate, { compact: true })} ·{' '}
                  {servicePeriod.frequency === 'alternate' ? 'Alternate days' : 'Daily'}
                </p>
              ) : null}
            </div>

            {vehicleContracts.length > 1 ? (
              <Select
                aria-label="Select service period"
                value={selectedContractId || (servicePeriod?.contractId ? String(servicePeriod.contractId) : '')}
                options={vehicleContracts.map((c) => ({
                  value: String(c.id),
                  label: `${c.cycle_number ? `Cycle #${c.cycle_number} · ` : ''}${formatIstDateDisplay(c.start_date, { compact: true })} – ${formatIstDateDisplay(c.end_date, { compact: true })} (${c.status})`,
                }))}
                onChange={(e) => {
                  setSelectedContractId(e.target.value);
                  setSelectedDateKey('');
                }}
                className="w-72"
              />
            ) : null}
          </div>

          {overlappingContracts.length > 1 && !selectedContractId ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              Multiple active DCC packages overlap for this vehicle on {formatIstDateDisplay(jobDateIst, { compact: true })}. Select the exact service period above to view its history.
            </div>
          ) : null}

          {!servicePeriod ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-4 text-center text-slate-600">
              No active DCC package period is linked to this vehicle. Service-month calendar cannot be generated without authoritative start and end dates.
            </div>
          ) : (
            <>
              {/* Monthly Summary (reconciles strictly with service period dates!) */}
              <div className="grid grid-cols-3 sm:grid-cols-6 border border-slate-200 rounded-md divide-x divide-y sm:divide-y-0 divide-slate-200 bg-white tabular-nums">
                <div className="px-2 py-1.5">
                  <p className="text-[10px] text-slate-500">Applicable</p>
                  <p className="text-sm font-semibold text-slate-900">{summary.applicable}</p>
                </div>
                <div className="px-2 py-1.5">
                  <p className="text-[10px] text-emerald-700">Cleaned</p>
                  <p className="text-sm font-semibold text-emerald-800">{summary.cleaned}</p>
                </div>
                <div className="px-2 py-1.5">
                  <p className="text-[10px] text-rose-700">Missed</p>
                  <p className="text-sm font-semibold text-rose-800">{summary.missed}</p>
                </div>
                <div className="px-2 py-1.5">
                  <p className="text-[10px] text-amber-700">Unavailable</p>
                  <p className="text-sm font-semibold text-amber-800">{summary.unavailable + summary.skipped}</p>
                </div>
                <div className="px-2 py-1.5">
                  <p className="text-[10px] text-sky-700">Pending</p>
                  <p className="text-sm font-semibold text-sky-800">{summary.pending}</p>
                </div>
                <div className="px-2 py-1.5">
                  <p className="text-[10px] text-slate-500">Excluded</p>
                  <p className="text-sm font-semibold text-slate-700">{summary.excluded}</p>
                </div>
              </div>

              {hasIncompleteHistory ? (
                <p className="text-[11px] text-slate-500">
                  {summary.unknown} applicable past/current date{summary.unknown === 1 ? ' has' : 's have'} no recorded job row (shown as <strong>No Record</strong>, never inferred as Company Missed).
                </p>
              ) : null}

              {historyQuery.isError || calendarQuery.isError ? (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                  Unable to load complete service-month history. Existing loaded records are shown without fabricating missing dates.
                </div>
              ) : null}

              {/* Month Switcher + Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {spannedMonths.length > 1 ? (
                  <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 text-[11px]" role="group" aria-label="Service period months">
                    {spannedMonths.map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        aria-pressed={activeMonth?.key === m.key}
                        onClick={() => setActiveMonthKey(m.key)}
                        className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                          activeMonth?.key === m.key ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-xs font-semibold text-slate-800">{activeMonth?.label}</span>
                )}

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-slate-600">
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-600" /> Cleaned</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-600" /> Missed</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" /> Unavailable</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-600" /> Pending</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-slate-400" /> Excluded</span>
                </div>
              </div>

              {/* Compact 7-Column Calendar Grid */}
              <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
                <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-200 text-center text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {WEEKDAY_HEADERS.map((h) => (
                    <div key={h} className="py-1.5">{h}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-px bg-slate-100 p-px">
                  {monthCells.map((ymd, idx) => {
                    if (!ymd) return <div key={`pad-${idx}`} className="bg-slate-50/40 h-11" />;
                    const info = dayMap.get(ymd) || null;
                    const dayNum = Number(ymd.slice(8, 10));
                    const isCurrentJobDate = ymd === jobDateIst;
                    const isToday = ymd === todayIst;
                    const isSelected = ymd === selectedDateKey;
                    const styleKey = info ? info.kind : 'outside';
                    const clickable = Boolean(info?.clickable);

                    return (
                      <button
                        key={ymd}
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && setSelectedDateKey(ymd === selectedDateKey ? '' : ymd)}
                        title={info ? `${formatIstDateDisplay(ymd, { compact: true })}: ${info.label}${info.reason ? ` (${info.reason})` : ''}` : 'Outside service period'}
                        aria-label={info ? `${formatIstDateDisplay(ymd, { compact: true })}, ${info.label}` : `${formatIstDateDisplay(ymd, { compact: true })}, outside service period`}
                        className={`h-11 px-1 flex flex-col items-center justify-center gap-1 border text-[11px] tabular-nums transition-colors ${CELL_STYLES[styleKey]} ${
                          isSelected ? 'ring-2 ring-inset ring-blue-600' : isCurrentJobDate ? 'ring-1 ring-inset ring-slate-700' : ''
                        } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                      >
                        <span className={`leading-none ${isToday ? 'font-bold underline' : 'font-medium'}`}>{dayNum}</span>
                        {info && info.kind !== 'future' ? (
                          <span className={`w-1.5 h-1.5 rounded-full ${DOT_STYLES[info.kind] || 'bg-slate-300'}`} />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Inline Date-Click Detail Panel */}
              {selectedDayInfo ? (
                <div className="rounded-md border border-slate-300 bg-slate-50 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">{formatIstDateDisplay(selectedDateKey)}</p>
                      <p className="text-[11px] text-slate-500">{job.registration_no}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        label={selectedDayInfo.label}
                        tone={
                          selectedDayInfo.kind === 'cleaned'
                            ? 'success'
                            : selectedDayInfo.kind === 'missed'
                              ? 'danger'
                              : selectedDayInfo.kind === 'unavailable' || selectedDayInfo.kind === 'skipped'
                                ? 'warning'
                                : selectedDayInfo.kind === 'pending'
                                  ? 'info'
                                  : 'neutral'
                        }
                        dot
                      />
                      <button
                        type="button"
                        onClick={() => setSelectedDateKey('')}
                        aria-label="Close date detail"
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <AppIcon name="close" size={16} />
                      </button>
                    </div>
                  </div>

                  {selectedDayInfo.record ? (
                    <div className="space-y-1.5 text-[11px] text-slate-700 border-t border-slate-200 pt-2">
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                        <span>Assigned: <strong className="text-slate-900">{selectedDayInfo.record.staff_name || 'Unassigned'}</strong></span>
                        <span>Actual: <strong className="text-slate-900">{selectedDayInfo.record.actual_staff_name || '—'}</strong></span>
                        <span>Time: <strong className="text-slate-900 tabular-nums">{selectedDayInfo.record.completed_at ? formatIstDateTime(selectedDayInfo.record.completed_at, { includeSeconds: false }) : '—'}</strong></span>
                        <span>GPS: <strong className={formatGpsText(selectedDayInfo.record).tone}>{formatGpsText(selectedDayInfo.record).label}</strong></span>
                      </div>
                      {selectedDayInfo.record.notes ? (
                        <p className="text-slate-600"><span className="text-slate-500">Remarks:</span> {selectedDayInfo.record.notes}</p>
                      ) : null}
                      {selectedDayInfo.record.cancellation_reason ? (
                        <p className="text-rose-700">Cancellation reason: {selectedDayInfo.record.cancellation_reason}</p>
                      ) : null}
                      {selectedDayInfo.record.photo_url ? (
                        <button
                          type="button"
                          onClick={() => setPhotoPreviewUrl(selectedDayInfo.record.photo_url)}
                          className="inline-flex items-center gap-1.5 text-blue-700 font-medium hover:underline cursor-pointer pt-0.5"
                        >
                          <AppIcon name="photo_camera" size={14} /> View cleaning photo proof
                        </button>
                      ) : (
                        <p className="text-slate-500">Photo proof: Missing</p>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2">
                      <p className="text-[11px] text-slate-600">
                        {selectedDayInfo.reason || 'No job record available.'}
                      </p>
                      {canVerifyWork && selectedDayInfo.kind === 'unknown' && selectedDateKey <= todayIst ? (
                        <Button
                          size="xs"
                          variant="secondary"
                          icon="add_task"
                          onClick={() => setHistoricalDate(selectedDateKey)}
                        >
                          Record Historical Entry
                        </Button>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* SECTION C — IMMUTABLE CORRECTION & EVIDENCE HISTORY (ADMIN ONLY) */}
        {canVerifyWork ? (
          <section className="pt-4 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-slate-900">Correction History</h3>
              <span className="text-[10px] text-slate-500 tabular-nums">Rev v{job.version ?? 1}</span>
            </div>
            {correctionHistoryQuery.isLoading ? (
              <p className="text-[11px] text-slate-500">Loading correction history…</p>
            ) : (correctionHistoryQuery.data?.corrections || []).length === 0 &&
              (correctionHistoryQuery.data?.evidenceHistory || []).filter((e) => e.is_invalidated).length === 0 ? (
              <p className="text-[11px] text-slate-500 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                No administrator corrections recorded for this entry.
              </p>
            ) : (
              <div className="space-y-1.5">
                {(correctionHistoryQuery.data?.corrections || []).map((entry) => {
                  const before = entry.before_state || {};
                  const after = entry.after_state || {};
                  const invalidatedCount = Array.isArray(after.invalidatedEvidenceIds) ? after.invalidatedEvidenceIds.length : 0;
                  return (
                    <div key={entry.id} className="rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px] space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-slate-900">
                          {entry.action === 'dcc_admin_record' ? 'Historical Entry Recorded' : 'Admin Correction'}
                          {before.status && after.status ? ` · ${before.status} → ${after.status}` : (after.status ? ` · ${after.status}` : '')}
                        </span>
                        <span className="text-[10px] text-slate-500 tabular-nums">
                          {entry.changed_by} · {formatIstDateTime(entry.created_at, { includeSeconds: false })}
                        </span>
                      </div>
                      {after.reason ? <p className="text-slate-700">Reason: {after.reason}</p> : null}
                      {after.remarks && after.remarks !== after.reason ? <p className="text-slate-600">Remarks: {after.remarks}</p> : null}
                      {(invalidatedCount > 0 || after.newEvidenceId) ? (
                        <p className="text-[10px] text-amber-800">
                          {invalidatedCount > 0 ? `${invalidatedCount} evidence item(s) invalidated & archived. ` : ''}
                          {after.newEvidenceId ? 'New Admin supporting image attached.' : ''}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
                {(correctionHistoryQuery.data?.evidenceHistory || []).filter((e) => e.is_invalidated).map((ev) => (
                  <div key={ev.id} className="rounded-md border border-rose-200 bg-rose-50/60 px-3 py-1.5 text-[10px] flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-rose-900">Invalidated Historical Evidence</span>
                      <span className="text-rose-700 ml-1.5">{ev.invalidation_reason || 'Archived by Admin correction'}</span>
                    </div>
                    {ev.storage_ref ? (
                      <button
                        type="button"
                        onClick={() => setPhotoPreviewUrl(ev.storage_ref)}
                        className="text-rose-800 font-medium hover:underline cursor-pointer shrink-0"
                      >
                        Inspect (Audit Only)
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}

        <DccCorrectionDialog
          open={correctionOpen}
          onClose={() => setCorrectionOpen(false)}
          mode="correct"
          job={job}
          onSuccess={(updatedJob) => {
            queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
            queryClient.invalidateQueries({ queryKey: ['dcc-vehicle-history'] });
            queryClient.invalidateQueries({ queryKey: ['dcc-correction-history', job?.id] });
            if (updatedJob && onUpdateStatus) {
              onUpdateStatus({ _refreshOnly: true, job: updatedJob });
            }
          }}
        />

        <DccCorrectionDialog
          open={Boolean(historicalDate)}
          onClose={() => setHistoricalDate('')}
          mode="historical"
          historicalContext={{
            vehicleId: job.vehicle_id,
            jobDate: historicalDate,
            customerName: job.customer_name,
            registrationNo: job.registration_no,
            assignedStaffName: job.staff_name || job.assigned_staff_code,
          }}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
            queryClient.invalidateQueries({ queryKey: ['dcc-vehicle-history'] });
          }}
        />

        {/* Authorized Single-Day Vehicle Substitution Dialog (Shared Multi-Asset Packages) */}
        <Dialog
          open={subModal.open}
          onClose={() => !subModal.saving && setSubModal((p) => ({ ...p, open: false }))}
          title="Substitute Scheduled Vehicle"
          subtitle={`Single-day substitution for ${formatIstDateDisplay(jobDateIst, { compact: true })} (no duplicate job created)`}
          size="sm"
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setSubModal((p) => ({ ...p, open: false }))} disabled={subModal.saving}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={subModal.saving}
                onClick={async () => {
                  if (!subModal.newVehicleId || subModal.reason.trim().length < 3) {
                    setSubModal((p) => ({ ...p, error: 'Select a target vehicle and provide a reason.' }));
                    return;
                  }
                  setSubModal((p) => ({ ...p, saving: true, error: '' }));
                  try {
                    const res = await restRequest(`/api/v1/ops/dcc/jobs/${encodeURIComponent(job.id)}/substitute-vehicle`, {
                      method: 'POST',
                      body: { newVehicleId: subModal.newVehicleId, reason: subModal.reason.trim() },
                    });
                    toast.success('Vehicle substituted for this date. Stale offline execution on the previous vehicle is blocked.');
                    setSubModal({ open: false, candidates: [], newVehicleId: '', reason: '', saving: false, error: '' });
                    queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
                    onUpdated?.(res?.job);
                  } catch (err) {
                    setSubModal((p) => ({ ...p, saving: false, error: err?.message || 'Substitution failed.' }));
                  }
                }}
              >
                Confirm Substitution
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <p className="text-slate-600">
              Current vehicle: <strong className="font-mono text-slate-900">{job.registration_no || '—'}</strong>
            </p>
            {subModal.error && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-800">{subModal.error}</p>}
            <Select
              label="Substitute With Eligible Vehicle"
              required
              value={subModal.newVehicleId}
              onChange={(e) => setSubModal((p) => ({ ...p, newVehicleId: e.target.value }))}
            >
              {subModal.candidates.map((c) => (
                <option key={c.asset_id} value={c.asset_id}>
                  #{c.rotation_order} · {c.registration_no || 'Plate pending'}{c.car_model ? ` · ${c.car_model}` : ''}
                </option>
              ))}
            </Select>
            <Input
              label="Substitution Reason"
              required
              placeholder="e.g., Primary vehicle out of town today"
              value={subModal.reason}
              onChange={(e) => setSubModal((p) => ({ ...p, reason: e.target.value }))}
            />
          </div>
        </Dialog>

        {/* Inline Full Photo Preview Overlay */}
        {photoPreviewUrl ? (
          <div
            role="dialog"
            aria-label="Cleaning proof photo viewer"
            className="fixed inset-0 z-[100] bg-slate-950/80 flex items-center justify-center p-4"
            onClick={() => setPhotoPreviewUrl(null)}
          >
            <div className="relative max-w-2xl w-full bg-white rounded-md p-2" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between pb-2 px-1">
                <span className="text-xs font-semibold text-slate-900">Cleaning Proof · {job.registration_no}</span>
                <button
                  type="button"
                  onClick={() => setPhotoPreviewUrl(null)}
                  aria-label="Close photo preview"
                  className="p-1 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                >
                  <AppIcon name="close" size={18} />
                </button>
              </div>
              <img src={photoPreviewUrl} alt="Expanded DCC cleaning proof" className="w-full max-h-[75vh] object-contain rounded bg-slate-100" />
            </div>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}

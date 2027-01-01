import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import {
  restRequest,
  formatIstDate,
  extractIstDate,
  shiftIstDate,
  formatIstDateTime,
} from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { getDomainStatusMeta } from '../lib/businessLanguage';
import { isStaffActive, staffMatchesCategory as staffMatchesJobCategory } from '../lib/staffFilters';
import { useAuth } from '../lib/authContext';
import { useOpsRoutesQueries } from '../lib/useOpsRoutesQueries';
import {
  matchesOrgScopeParams,
  parseDrillDownSearch,
  updateCurrentQueryParams,
} from '../lib/drillDown';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Drawer,
  Input,
  IssueCountIndicator,
  LoadingState,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  TimePicker,
  statusToneFor,
  useToast,
} from '../components/ui';
import {
  DatabaseUnavailableCard,
  DrillDownScopeBanner,
  NotIntegratedNotice,
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';
import { CompactKpiStrip } from '../components/CompactKpiStrip';
const ServiceJobReport = lazy(() =>
  import('../components/ServiceJobReport').then((m) => ({ default: m.ServiceJobReport }))
);
const DCCJobDetailDrawer = lazy(() =>
  import('../components/DCCJobDetailDrawer').then((m) => ({ default: m.DCCJobDetailDrawer }))
);
const CustomerContextPanel = lazy(() =>
  import('../components/CustomerContextPanel').then((m) => ({ default: m.CustomerContextPanel }))
);

export function classifyDccStatus(record) {
  const raw = String(record?.status || '').toLowerCase().trim();
  const note = String(record?.notes || record?.tag || '').toLowerCase();
  let code = 'auto_generated';
  if (raw === 'missed') code = 'missed';
  else if (raw === 'customer_skipped' || raw === 'skipped') code = 'customer_skipped';
  else if (raw === 'car_not_available' || raw === 'car_not_present' || record?.car_not_present === true || /(car_not_present|car\s*nhi\s*hai|car\s*nahi\s*hai|not\s*available)/i.test(note)) code = 'car_not_available';
  else if (raw === 'cancelled') code = 'cancelled';
  else if (raw === 'completed') code = 'completed';
  const meta = getDomainStatusMeta(code, 'dcc');
  return { code, label: meta.label, tone: meta.tone };
}

export function getDccRegisteredAt(record) {
  if (!record) return null;
  const cls = classifyDccStatus(record);
  if (cls.code === 'auto_generated') return null;
  if (cls.code === 'completed') {
    return record.completed_at || record.updated_at || record.created_at || null;
  }
  if (cls.code === 'cancelled') {
    return record.cancelled_at || record.updated_at || record.created_at || null;
  }
  return record.updated_at || record.created_at || null;
}

export function classifyServiceJobStatus(job, todayIst = formatIstDate()) {
  const raw = String(job?.status || 'scheduled').toLowerCase().trim();
  const schedDate = extractIstDate(job?.scheduled_date);
  const isOverdue = Boolean(schedDate && schedDate < todayIst && ['scheduled', 'assigned', 'enrolled', 'in_progress'].includes(raw));
  if (raw === 'cancelled') {
    const meta = getDomainStatusMeta('cancelled', 'job');
    return { code: 'cancelled', label: meta.label, tone: meta.tone, isOverdue: false };
  }
  const effectiveKey = raw === 'scheduled' && !job?.assigned_staff_id ? 'unassigned' : raw;
  const meta = getDomainStatusMeta(effectiveKey, 'job');
  return { code: raw, label: meta.label, tone: meta.tone, isOverdue };
}

function isClosedDate(dateStr, operatingHours, closures = []) {
  const active = (closures || []).filter((c) => {
    if ((c.status || 'active') !== 'active') return false;
    const s = extractIstDate(c.start_date || c.startDate);
    const e = extractIstDate(c.end_date || c.endDate) || s;
    return Boolean(s && dateStr >= s && dateStr <= e);
  });
  const special = active.find((c) => c.is_special_working_day || c.isSpecialWorkingDay);
  const full = active.find(
    (c) => !(c.is_special_working_day || c.isSpecialWorkingDay) && (c.closure_type || c.closureType || 'full_day') !== 'partial_day'
  );
  if (full && !special) return true;
  if (!special && operatingHours) {
    const dow = new Date(`${dateStr}T12:00:00+05:30`).getUTCDay();
    const off = Array.isArray(operatingHours.weekly_off_days || operatingHours.weeklyOffDays)
      ? (operatingHours.weekly_off_days || operatingHours.weeklyOffDays).map(Number)
      : [];
    const work = Array.isArray(operatingHours.working_days || operatingHours.workingDays)
      ? (operatingHours.working_days || operatingHours.workingDays).map(Number)
      : [0, 1, 2, 3, 4, 5, 6];
    if (off.includes(dow) || !work.includes(dow)) return true;
  }
  return false;
}

const WATCHLIST_DAY_PRIORITY = {
  completed: 5,
  customer_skipped: 4,
  missed: 3,
  car_not_available: 2,
  auto_generated: 1,
};

/**
 * Computes consecutive applicable missed cleaning days per vehicle.
 * Strictly keeps Company Missed ('missed') separate from Customer Unavailable ('car_not_available'),
 * excludes cancelled records and non-completed rows on holidays/closures/weekly off days,
 * keeps completed cleanings even on closed days so they break streaks,
 * deduplicates same-day records deterministically, and opens the latest missed/unavailable record.
 */
function computeRepeatedMissedWatchlist(
  records = [],
  operatingHours = null,
  closures = [],
  todayIst = formatIstDate()
) {
  const byVehicle = new Map();
  for (const r of records) {
    const normReg = r.registration_no
      ? String(r.registration_no).toUpperCase().replace(/[^A-Z0-9]/g, '')
      : '';
    const key = normReg || (r.vehicle_id ? String(r.vehicle_id) : '');
    if (!key) continue;
    const jobDate = extractIstDate(r.job_date);
    if (!jobDate) continue;
    const cls = classifyDccStatus(r);
    if (cls.code === 'cancelled') continue;
    // Keep 'completed' even on closed days (makeup clean) so it properly breaks any prior streak.
    if (cls.code !== 'completed' && isClosedDate(jobDate, operatingHours, closures)) continue;

    if (!byVehicle.has(key)) byVehicle.set(key, new Map());
    const byDate = byVehicle.get(key);
    const candidate = { ...r, _date: jobDate, _cls: cls };
    const existing = byDate.get(jobDate);
    if (!existing) {
      byDate.set(jobDate, candidate);
    } else {
      const existingPri = WATCHLIST_DAY_PRIORITY[existing._cls.code] || 0;
      const candidatePri = WATCHLIST_DAY_PRIORITY[cls.code] || 0;
      if (candidatePri > existingPri) {
        byDate.set(jobDate, candidate);
      }
    }
  }

  const flagged = [];
  for (const [vehicleKey, byDate] of byVehicle.entries()) {
    const rows = Array.from(byDate.values()).sort((a, b) =>
      a._date < b._date ? 1 : a._date > b._date ? -1 : 0
    ); // newest first, one record per date
    const lastCompleted = rows.find((r) => r._cls.code === 'completed') || null;
    let consecutiveMissed = 0;
    let consecutiveUnavailable = 0;
    let streakKind = null;
    let latestStreakRecord = null;
    for (const r of rows) {
      if (r._cls.code === 'completed') break;
      if (r._cls.code === 'auto_generated') {
        if (r._date === todayIst) continue; // only today's pending isn't missed yet
        break; // don't bridge older missed rows across unresolved past dates
      }
      if (r._cls.code === 'missed') {
        if (streakKind && streakKind !== 'missed') break;
        streakKind = 'missed';
        consecutiveMissed += 1;
        if (!latestStreakRecord) latestStreakRecord = r;
      } else if (r._cls.code === 'car_not_available') {
        if (streakKind && streakKind !== 'car_not_available') break;
        streakKind = 'car_not_available';
        consecutiveUnavailable += 1;
        if (!latestStreakRecord) latestStreakRecord = r;
      } else {
        break;
      }
    }
    const streakCount = streakKind === 'missed' ? consecutiveMissed : consecutiveUnavailable;
    if (streakCount >= 2) {
      const latest = latestStreakRecord || rows[0];
      flagged.push({
        id: `${vehicleKey}:${streakKind}`,
        vehicle_id: latest.vehicle_id,
        registration_no: latest.registration_no,
        customer_id: latest.customer_id,
        customer_name: latest.customer_name,
        route_name: latest.route_name,
        staff_name: latest.staff_name,
        last_completed_date: lastCompleted?._date || null,
        consecutive_days: streakCount,
        streak_kind: streakKind,
        latest_reason: latest.notes || (streakKind === 'missed' ? 'Not cleaned on scheduled day' : 'Car not present / unavailable'),
        latest_record: latest,
      });
    }
  }
  return flagged.sort((a, b) => {
    if (a.streak_kind !== b.streak_kind) return a.streak_kind === 'missed' ? -1 : 1;
    return b.consecutive_days - a.consecutive_days;
  });
}

function mapLegacyOpsTab(tab) {
  if (tab === 'exceptions' || tab === 'attention') return 'attention';
  if (tab === 'jobs') return 'jobs';
  if (tab === 'dcc') return 'dcc';
  // Duplicate routes tab removed — redirect users to authoritative /routes page or DCC view
  return 'dcc';
}

export default function OperationsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const wouterSearch = useSearch();

  const canVerifyWork = hasPermission('ops.work.verify');
  const canManageBookings = hasPermission('ops.bookings.manage');
  const canAssignWork = hasPermission('workforce.operations.assign') || canManageBookings;

  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);
  const todayIst = formatIstDate();

  const [activeTab, setActiveTab] = useState(mapLegacyOpsTab(urlParams.tab));
  const [selectedDate, setSelectedDate] = useState(urlParams.date || urlParams.endDate || todayIst);
  const [dccWindowMode, setDccWindowMode] = useState(urlParams.startDate && urlParams.startDate !== urlParams.endDate ? 'range' : 'day');
  const [dccStatusFilter, setDccStatusFilter] = useState(urlParams.status || 'all');
  const [dccRouteFilter, setDccRouteFilter] = useState(urlParams.routeId || 'all');
  const [dccStaffFilter, setDccStaffFilter] = useState(urlParams.staffId || 'all');
  const [dccSearch, setDccSearch] = useState(urlParams.search || '');

  const [jobScopeMode, setJobScopeMode] = useState(urlParams.date ? 'day' : 'all');
  const [jobCategoryFilter, setJobCategoryFilter] = useState(urlParams.category || 'all');
  const [jobStatusFilter, setJobStatusFilter] = useState(urlParams.status || 'all');
  const [jobAssignedFilter, setJobAssignedFilter] = useState(urlParams.assigned || 'all');
  const [jobSearch, setJobSearch] = useState(urlParams.search || '');

  const [orgScope, setOrgScope] = useState({
    businessUnitId: urlParams.businessUnitId || '',
    cityId: urlParams.cityId || '',
    zoneId: urlParams.zoneId || '',
  });

  useEffect(() => {
    if (urlParams.tab) setActiveTab(mapLegacyOpsTab(urlParams.tab));
    if (urlParams.date) setSelectedDate(urlParams.date);
    if (urlParams.status) {
      setDccStatusFilter(urlParams.status);
      setJobStatusFilter(urlParams.status);
    }
    if (urlParams.category) setJobCategoryFilter(urlParams.category);
    if (urlParams.assigned) setJobAssignedFilter(urlParams.assigned);
    if (urlParams.routeId) setDccRouteFilter(urlParams.routeId);
    if (urlParams.staffId) setDccStaffFilter(urlParams.staffId);
    if (urlParams.search !== undefined) {
      setDccSearch(urlParams.search);
      setJobSearch(urlParams.search);
    }
    setOrgScope({
      businessUnitId: urlParams.businessUnitId || '',
      cityId: urlParams.cityId || '',
      zoneId: urlParams.zoneId || '',
    });
  }, [urlParams]);

  // Drawers & Modals
  const [selectedDcc, setSelectedDcc] = useState(null);

  const [selectedJob, setSelectedJob] = useState(null);
  const [verifyNotes, setVerifyNotes] = useState('');
  const [assignModalJob, setAssignModalJob] = useState(null);
  const [assignStaffId, setAssignStaffId] = useState('');
  const [rescheduleModalJob, setRescheduleModalJob] = useState(null);
  const [rescheduleForm, setRescheduleForm] = useState({ scheduledDate: todayIst, scheduledTime: '', staffId: '', reason: '' });
  const [manualModalJob, setManualModalJob] = useState(null);
  const [manualStaffId, setManualStaffId] = useState('');
  const [manualReason, setManualReason] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [manualCustConfirmed, setManualCustConfirmed] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const opsFilterCount = useMemo(() => {
    if (activeTab === 'dcc') {
      let c = 0;
      if (dccRouteFilter !== 'all') c += 1;
      if (dccStaffFilter !== 'all') c += 1;
      if (dccStatusFilter !== 'all') c += 1;
      if (dccWindowMode !== 'day') c += 1;
      return c;
    }
    if (activeTab === 'jobs') {
      let c = 0;
      if (jobScopeMode !== 'all') c += 1;
      if (jobCategoryFilter !== 'all') c += 1;
      if (jobStatusFilter !== 'all') c += 1;
      if (jobAssignedFilter !== 'all') c += 1;
      return c;
    }
    return 0;
  }, [activeTab, dccRouteFilter, dccStaffFilter, dccStatusFilter, dccWindowMode, jobScopeMode, jobCategoryFilter, jobStatusFilter, jobAssignedFilter]);
  const [reopenModalJob, setReopenModalJob] = useState(null);
  const [reopenReason, setReopenReason] = useState('');
  const [cancelModalJob, setCancelModalJob] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  const lookbackStart = useMemo(() => shiftIstDate(selectedDate, -14), [selectedDate]);

  // Queries — single 14-day DCC window powers both Today's view AND consecutive missed watchlist!
  const dccQuery = useQuery({
    queryKey: ['dcc-reports', lookbackStart, selectedDate],
    queryFn: () =>
      restRequest(
        `/api/v1/ops/dcc/reports?startDate=${encodeURIComponent(lookbackStart)}&endDate=${encodeURIComponent(selectedDate)}&limit=5000`
      ),
    staleTime: 20_000,
  });

  const jobsQuery = useQuery({
    queryKey: ['special-jobs', 'operations'],
    queryFn: () => restRequest('/api/v1/bookings/special-jobs'),
    staleTime: 20_000,
  });

  const calendarMetaQuery = useQuery({
    queryKey: ['booking-slots', selectedDate, lookbackStart],
    queryFn: () =>
      restRequest(
        `/api/v1/bookings/slots?date=${encodeURIComponent(selectedDate)}&closureStartDate=${encodeURIComponent(lookbackStart)}&closureEndDate=${encodeURIComponent(selectedDate)}`
      ),
    staleTime: 60_000,
  });

  const {
    routes,
    unassignedCount,
  } = useOpsRoutesQueries({
    activeOnly: true,
    queryKeySuffix: 'operations',
    routesStaleTime: 45_000,
    unassignedStaleTime: 30_000,
  });

  const staffQuery = useQuery({
    queryKey: ['staff-list', 'operations'],
    queryFn: () => restRequest('/api/v1/workforce/staff?status=active'),
    staleTime: 120_000,
  });

  const readinessQuery = useQuery({
    queryKey: ['command-centre-readiness', 'operations'],
    queryFn: () => restRequest('/api/v1/command-centre/overview'),
    staleTime: 60_000,
  });

  const rawDccLookback = Array.isArray(dccQuery.data?.records) ? dccQuery.data.records : [];
  const dccPersistence = dccQuery.data?.persistenceMode || (dccQuery.isSuccess ? 'postgresql' : 'unknown');
  const rawJobs = Array.isArray(jobsQuery.data?.jobs) ? jobsQuery.data.jobs : [];
  const jobsPersistence = jobsQuery.data?.persistenceMode || (jobsQuery.isSuccess ? 'postgresql' : 'unknown');
  const staffList = Array.isArray(staffQuery.data?.staff)
    ? staffQuery.data.staff
    : (Array.isArray(staffQuery.data?.staffList) ? staffQuery.data.staffList : []);
  const pendingMigrations = readinessQuery.data?.readiness?.pendingMigrations || [];
  const migration054Pending = pendingMigrations.includes('054');

  const scopedDccLookback = useMemo(
    () => rawDccLookback.filter((r) => matchesOrgScopeParams(r, orgScope)),
    [rawDccLookback, orgScope]
  );

  const dccForSelectedDate = useMemo(
    () => scopedDccLookback.filter((r) => extractIstDate(r.job_date) === selectedDate),
    [scopedDccLookback, selectedDate]
  );

  const activeDccSource = dccWindowMode === 'day' ? dccForSelectedDate : scopedDccLookback;

  const filteredDcc = useMemo(() => {
    const q = dccSearch.trim().toLowerCase();
    return activeDccSource.filter((rec) => {
      const cls = classifyDccStatus(rec);
      if (dccStatusFilter === 'attention') {
        if (!['missed', 'car_not_available', 'customer_skipped'].includes(cls.code)) return false;
      } else if (dccStatusFilter === 'all') {
        if (cls.code === 'cancelled') return false;
      } else if (cls.code !== dccStatusFilter) {
        return false;
      }
      if (dccRouteFilter !== 'all' && String(rec.route_id || '') !== dccRouteFilter) return false;
      if (
        dccStaffFilter !== 'all' &&
        String(rec.assigned_staff_id || '') !== dccStaffFilter &&
        String(rec.actual_staff_id || '') !== dccStaffFilter
      ) {
        return false;
      }
      if (q) {
        const hay = [rec.customer_name, rec.registration_no, rec.staff_name, rec.route_name]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeDccSource, dccStatusFilter, dccRouteFilter, dccStaffFilter, dccSearch]);

  const scopedJobs = useMemo(
    () => rawJobs.filter((j) => matchesOrgScopeParams(j, orgScope)),
    [rawJobs, orgScope]
  );

  const jobsForSelectedDate = useMemo(
    () => scopedJobs.filter((j) => extractIstDate(j.scheduled_date) === selectedDate),
    [scopedJobs, selectedDate]
  );

  const activeJobsSource = jobScopeMode === 'day' ? jobsForSelectedDate : scopedJobs;

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return activeJobsSource.filter((j) => {
      const cls = classifyServiceJobStatus(j, todayIst);
      if (jobCategoryFilter !== 'all' && String(j.service_category || '').toLowerCase() !== jobCategoryFilter) return false;
      if (jobStatusFilter === 'overdue') {
        if (!cls.isOverdue) return false;
      } else if (jobStatusFilter === 'unassigned') {
        if (j.assigned_staff_id || ['cancelled', 'verified', 'completed'].includes(cls.code)) return false;
      } else if (jobStatusFilter === 'done') {
        if (!['completed', 'verified'].includes(cls.code)) return false;
      } else if (jobStatusFilter === 'pending') {
        if (!['scheduled', 'assigned', 'enrolled', 'in_progress'].includes(cls.code)) return false;
      } else if (jobStatusFilter === 'attention') {
        const isOpen = !['cancelled', 'verified', 'completed'].includes(cls.code);
        const qualifies = cls.isOverdue || (isOpen && !j.assigned_staff_id) || cls.code === 'completed';
        if (!qualifies) return false;
      } else if (jobStatusFilter === 'all') {
        if (cls.code === 'cancelled') return false;
      } else if (cls.code !== jobStatusFilter) {
        return false;
      }
      if (jobAssignedFilter === 'unassigned' && j.assigned_staff_id) return false;
      if (jobAssignedFilter === 'assigned' && !j.assigned_staff_id) return false;
      if (q) {
        const hay = [j.customer_name, j.customer_phone, j.registration_no, j.service_name, j.assigned_staff_name]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeJobsSource, todayIst, jobCategoryFilter, jobStatusFilter, jobAssignedFilter, jobSearch]);

  // Repeated Missed Cleaning Watchlist (excludes closures/holidays/weekly off!)
  const repeatedMissedWatchlist = useMemo(
    () =>
      computeRepeatedMissedWatchlist(
        scopedDccLookback,
        calendarMetaQuery.data?.operatingHours || null,
        calendarMetaQuery.data?.closures || [],
        todayIst
      ),
    [scopedDccLookback, calendarMetaQuery.data, todayIst]
  );

  // Strict Service-Wise KPI Separation (Zero Cross-Contamination, Zero Double Counting)
  const stats = useMemo(() => {
    // 1. DCC-only metrics (strictly from activeDccSource; excludes cancelled)
    const dccCounts = { auto_generated: 0, completed: 0, car_not_available: 0, missed: 0, customer_skipped: 0, cancelled: 0 };
    const dccMissed = [];
    const dccUnavailable = [];
    const dccSkipped = [];
    for (const r of activeDccSource) {
      const cls = classifyDccStatus(r);
      dccCounts[cls.code] = (dccCounts[cls.code] || 0) + 1;
      if (cls.code === 'missed') dccMissed.push(r);
      else if (cls.code === 'car_not_available') dccUnavailable.push(r);
      else if (cls.code === 'customer_skipped') dccSkipped.push(r);
    }
    const dccCompleted = dccCounts.completed;
    const dccPending = dccCounts.auto_generated;
    const dccAttentionCount = dccMissed.length + dccUnavailable.length + dccSkipped.length;
    const dccScheduled = dccCompleted + dccPending + dccAttentionCount;

    // 2. Other Services-only metrics (strictly from activeJobsSource; excludes cancelled)
    const otherNonCancelled = activeJobsSource.filter((j) => String(j.status || '').toLowerCase() !== 'cancelled');
    const otherCompleted = otherNonCancelled.filter((j) => ['completed', 'verified'].includes(String(j.status || '').toLowerCase())).length;
    const otherAwaitingVerifyInScope = otherNonCancelled.filter((j) => String(j.status || '').toLowerCase() === 'completed').length;
    const otherPending = otherNonCancelled.filter((j) => ['scheduled', 'assigned', 'enrolled', 'in_progress'].includes(String(j.status || '').toLowerCase())).length;
    const otherOverdueInScope = otherNonCancelled.filter((j) => classifyServiceJobStatus(j, todayIst).isOverdue).length;
    const otherUnassignedInScope = otherNonCancelled.filter(
      (j) => !j.assigned_staff_id && !['completed', 'verified'].includes(String(j.status || '').toLowerCase())
    ).length;
    const otherAttentionSet = new Set();
    for (const j of otherNonCancelled) {
      const code = String(j.status || '').toLowerCase();
      const isOpen = !['completed', 'verified', 'cancelled'].includes(code);
      if (classifyServiceJobStatus(j, todayIst).isOverdue || (isOpen && !j.assigned_staff_id) || code === 'completed') {
        otherAttentionSet.add(String(j.id));
      }
    }
    const otherAttentionCount = otherAttentionSet.size;
    const otherScheduled = otherNonCancelled.length;

    // 3. Combined Attention Required tab (deduplicated across DCC + Other Services + Unassigned DCC Vehicles)
    const allAwaitingVerify = scopedJobs.filter((j) => String(j.status || '').toLowerCase() === 'completed');
    const allOverdue = scopedJobs.filter((j) => classifyServiceJobStatus(j, todayIst).isOverdue);
    const allUnassignedJobs = scopedJobs.filter(
      (j) => !j.assigned_staff_id && !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase())
    );
    const allOtherAttentionIds = new Set([
      ...allAwaitingVerify.map((j) => String(j.id)),
      ...allOverdue.map((j) => String(j.id)),
      ...allUnassignedJobs.map((j) => String(j.id)),
    ]);
    const combinedOtherAttention = allOtherAttentionIds.size;
    const combinedAttentionCount = dccAttentionCount + combinedOtherAttention + unassignedCount;

    return {
      dccCounts,
      dccMissed,
      dccUnavailable,
      dccSkipped,
      dccScheduled,
      dccCompleted,
      dccPending,
      dccAttentionCount,
      otherScheduled,
      otherCompleted,
      otherPending,
      otherAttentionCount,
      otherAwaitingVerifyInScope,
      otherOverdueInScope,
      otherUnassignedInScope,
      allAwaitingVerify,
      allOverdue,
      allUnassignedJobs,
      combinedOtherAttention,
      combinedAttentionCount,
    };
  }, [activeDccSource, activeJobsSource, scopedJobs, todayIst, unassignedCount]);

  // Read-only route progress for selected date
  const routeProgress = useMemo(() => {
    const map = new Map();
    for (const rt of routes) {
      map.set(String(rt.id), {
        id: rt.id,
        name: rt.name,
        staffName: rt.staff_name || 'Unassigned',
        total: 0,
        completed: 0,
        pending: 0,
        missed: 0,
      });
    }
    for (const rec of dccForSelectedDate) {
      const k = String(rec.route_id || '');
      if (!k || !map.has(k)) continue;
      const entry = map.get(k);
      const code = classifyDccStatus(rec).code;
      if (code === 'cancelled') continue;
      entry.total += 1;
      if (code === 'completed') entry.completed += 1;
      else if (code === 'auto_generated') entry.pending += 1;
      else if (code === 'missed') entry.missed += 1;
    }
    return Array.from(map.values());
  }, [routes, dccForSelectedDate]);

  // Mutations
  const updateDccStatusMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/ops/dcc/reports/${encodeURIComponent(body.reportId || body.id)}/status`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Daily cleaning status updated.');
      queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
      setSelectedDcc(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to update status'),
  });

  const verifyJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/verify`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service job verified.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setSelectedJob(null);
      setVerifyNotes('');
    },
    onError: (err) => toast.error(err?.message || 'Failed to verify job'),
  });

  const assignOrReassignMutation = useMutation({
    mutationFn: ({ job, staffId }) =>
      job.assigned_staff_id
        ? restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(job.id)}/reassign`, {
            method: 'POST',
            body: { newStaffId: staffId, toStaffId: staffId },
          })
        : restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(job.id)}/assign`, {
            method: 'POST',
            body: { staffId },
          }),
    onSuccess: () => {
      toast.success('Staff assignment saved.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setAssignModalJob(null);
      setAssignStaffId('');
    },
    onError: (err) => toast.error(err?.message || 'Failed to assign staff'),
  });

  const rescheduleJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/reschedule`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service job rescheduled.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setRescheduleModalJob(null);
      setSelectedJob(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to reschedule job'),
  });

  const cancelJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/cancel`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service job cancelled.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setCancelModalJob(null);
      setCancelReason('');
      setSelectedJob(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to cancel job'),
  });

  const manualCompleteMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/complete`, {
        method: 'POST',
        body: { ...body, adminManualOverride: true },
      }),
    onSuccess: () => {
      toast.success('Service job manually completed and audited.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setManualModalJob(null);
      setManualReason('');
      setManualNotes('');
      setManualCustConfirmed(false);
      setSelectedJob(null);
    },
    onError: (err) => toast.error(err?.message || 'Manual completion failed'),
  });

  const reopenJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/reopen`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service job reopened.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setReopenModalJob(null);
      setReopenReason('');
      setSelectedJob(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to reopen job'),
  });

  const clearFilters = () => {
    setSelectedDate(todayIst);
    setDccWindowMode('day');
    setDccStatusFilter('all');
    setDccRouteFilter('all');
    setDccStaffFilter('all');
    setDccSearch('');
    setJobScopeMode('all');
    setJobCategoryFilter('all');
    setJobStatusFilter('all');
    setJobAssignedFilter('all');
    setJobSearch('');
    setOrgScope({ businessUnitId: '', cityId: '', zoneId: '' });
    updateCurrentQueryParams({
      tab: activeTab,
      date: '',
      startDate: '',
      endDate: '',
      status: '',
      category: '',
      assigned: '',
      routeId: '',
      staffId: '',
      search: '',
      businessUnitId: '',
      cityId: '',
      zoneId: '',
    });
  };

  return (
    <div className="space-y-3">
      {/* Compact Daily Operations Toolbar */}
      <div className="rounded-md border border-slate-200 bg-white px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" icon="chevron_left" aria-label="Previous day" onClick={() => setSelectedDate((d) => shiftIstDate(d, -1))} />
          <Button size="sm" variant={selectedDate === todayIst ? 'primary' : 'secondary'} onClick={() => setSelectedDate(todayIst)}>
            Today
          </Button>
          <Button size="sm" variant="secondary" icon="chevron_right" aria-label="Next day" onClick={() => setSelectedDate((d) => shiftIstDate(d, 1))} />
          <DatePicker
            aria-label="Operational date (IST)"
            value={selectedDate}
            clearable={false}
            compact
            className="min-w-[165px]"
            onChange={(val) => val && setSelectedDate(val)}
          />
          <PersistenceStatusPill
            persistenceMode={dccPersistence === 'unavailable' || jobsPersistence === 'unavailable' ? 'unavailable' : dccPersistence}
          />
        </div>

        <Button
          size="sm"
          variant="secondary"
          icon="refresh"
          loading={dccQuery.isFetching || jobsQuery.isFetching}
          onClick={() => {
            dccQuery.refetch();
            jobsQuery.refetch();
          }}
        >
          Refresh
        </Button>
      </div>

      {/* Primary 3-Tab Service Navigation (strictly ABOVE KPI summary) */}
      <Tabs
        activeId={activeTab}
        onChange={(next) => {
          setActiveTab(next);
          updateCurrentQueryParams({ tab: next });
        }}
        ariaLabel="Operations sections"
        tabs={[
          { id: 'dcc', label: 'Daily Cleaning (DCC)', icon: 'cleaning_services', badge: stats.dccScheduled },
          { id: 'jobs', label: 'Other Services', icon: 'build_circle', badge: stats.otherScheduled },
          { id: 'attention', label: 'Attention Required', icon: 'warning_amber', badge: stats.combinedAttentionCount },
        ]}
      />

      {/* Context-Sensitive KPI Strip (changes strictly with selected tab) */}
      {activeTab === 'dcc' ? (
        <CompactKpiStrip
          items={[
            {
              id: 'dcc-scheduled',
              label: `DCC Scheduled (${dccWindowMode === 'day' ? formatIstDateDisplay(selectedDate, { compact: true }) : 'Last 14 Days'})`,
              value: stats.dccScheduled,
              hint: 'Daily Cleaning only',
              tone: 'info',
              active: dccStatusFilter === 'all',
              onClick: () => setDccStatusFilter('all'),
            },
            {
              id: 'dcc-completed',
              label: 'DCC Completed',
              value: stats.dccCompleted,
              hint: stats.dccScheduled > 0 ? `${Math.round((stats.dccCompleted / stats.dccScheduled) * 100)}% done` : 'No DCC jobs',
              tone: 'success',
              active: dccStatusFilter === 'completed',
              onClick: () => setDccStatusFilter(dccStatusFilter === 'completed' ? 'all' : 'completed'),
            },
            {
              id: 'dcc-pending',
              label: 'DCC Pending',
              value: stats.dccPending,
              hint: 'Yet to finish',
              tone: stats.dccPending > 0 ? 'warning' : 'neutral',
              active: dccStatusFilter === 'auto_generated',
              onClick: () => setDccStatusFilter(dccStatusFilter === 'auto_generated' ? 'all' : 'auto_generated'),
            },
            {
              id: 'dcc-attention',
              label: 'DCC Attention Required',
              value: stats.dccAttentionCount,
              hint: `${stats.dccMissed.length} missed · ${stats.dccUnavailable.length} unavailable${stats.dccSkipped.length > 0 ? ` · ${stats.dccSkipped.length} skipped` : ''}`,
              tone: stats.dccAttentionCount > 0 ? 'danger' : 'success',
              active: dccStatusFilter === 'attention',
              onClick: () => setDccStatusFilter(dccStatusFilter === 'attention' ? 'all' : 'attention'),
            },
          ]}
        />
      ) : activeTab === 'jobs' ? (
        <CompactKpiStrip
          items={[
            {
              id: 'other-scheduled',
              label: `Other Scheduled (${jobScopeMode === 'day' ? formatIstDateDisplay(selectedDate, { compact: true }) : 'All Scheduled'})`,
              value: stats.otherScheduled,
              hint: 'Non-DCC services only',
              tone: 'info',
              active: jobStatusFilter === 'all' && jobAssignedFilter === 'all',
              onClick: () => {
                setJobStatusFilter('all');
                setJobAssignedFilter('all');
              },
            },
            {
              id: 'other-completed',
              label: 'Other Completed',
              value: stats.otherCompleted,
              hint: stats.otherAwaitingVerifyInScope > 0 ? `${stats.otherAwaitingVerifyInScope} awaiting verify` : (stats.otherScheduled > 0 ? `${Math.round((stats.otherCompleted / stats.otherScheduled) * 100)}% done` : 'No jobs'),
              tone: 'success',
              active: jobStatusFilter === 'done',
              onClick: () => setJobStatusFilter(jobStatusFilter === 'done' ? 'all' : 'done'),
            },
            {
              id: 'other-pending',
              label: 'Other Pending',
              value: stats.otherPending,
              hint: 'Open appointments',
              tone: stats.otherPending > 0 ? 'warning' : 'neutral',
              active: jobStatusFilter === 'pending',
              onClick: () => setJobStatusFilter(jobStatusFilter === 'pending' ? 'all' : 'pending'),
            },
            {
              id: 'other-attention',
              label: 'Other Attention Required',
              value: stats.otherAttentionCount,
              hint: `${stats.otherOverdueInScope} overdue · ${stats.otherUnassignedInScope} unassigned · ${stats.otherAwaitingVerifyInScope} verify`,
              tone: stats.otherAttentionCount > 0 ? 'danger' : 'success',
              active: jobStatusFilter === 'attention',
              onClick: () => setJobStatusFilter(jobStatusFilter === 'attention' ? 'all' : 'attention'),
            },
          ]}
        />
      ) : (
        <CompactKpiStrip
          items={[
            {
              id: 'att-total',
              label: 'Total Attention Required',
              value: stats.combinedAttentionCount,
              hint: 'Combined DCC + Other Services',
              tone: stats.combinedAttentionCount > 0 ? 'danger' : 'success',
            },
            {
              id: 'att-dcc',
              label: 'DCC Exceptions',
              value: stats.dccAttentionCount,
              hint: `${stats.dccMissed.length} missed · ${stats.dccUnavailable.length} unavailable${stats.dccSkipped.length > 0 ? ` · ${stats.dccSkipped.length} skipped` : ''}`,
              tone: stats.dccAttentionCount > 0 ? 'warning' : 'neutral',
            },
            {
              id: 'att-other',
              label: 'Other Service Exceptions',
              value: stats.combinedOtherAttention,
              hint: `${stats.allOverdue.length} overdue · ${stats.allUnassignedJobs.length} unassigned · ${stats.allAwaitingVerify.length} verify`,
              tone: stats.combinedOtherAttention > 0 ? 'warning' : 'neutral',
            },
            {
              id: 'att-unassigned-dcc',
              label: 'Unassigned DCC Vehicles',
              value: unassignedCount,
              hint: repeatedMissedWatchlist.length > 0 ? `${repeatedMissedWatchlist.length} repeat miss watchlist` : 'Route assignment queue',
              tone: unassignedCount > 0 ? 'warning' : 'neutral',
            },
          ]}
        />
      )}

      {activeTab !== 'attention' ? (
        <DrillDownScopeBanner
          params={{
            status: activeTab === 'dcc' ? dccStatusFilter : jobStatusFilter,
            category: activeTab === 'jobs' ? jobCategoryFilter : 'all',
            assigned: activeTab === 'jobs' ? jobAssignedFilter : 'all',
            ...orgScope,
          }}
          onClear={clearFilters}
        />
      ) : null}

      {dccPersistence === 'unavailable' && jobsPersistence === 'unavailable' ? (
        <DatabaseUnavailableCard
          title="Operations Data Unavailable"
          onRetry={() => {
            dccQuery.refetch();
            jobsQuery.refetch();
          }}
        />
      ) : null}

      {/* TAB 1: DAILY CLEANING (DCC) */}
      {activeTab === 'dcc' ? (
        <div className="space-y-3">
          {/* Mobile Search + Filters Trigger */}
          <div className="sm:hidden rounded-md border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] px-2.5 py-2 flex items-end gap-2">
            <Input
              label="Search"
              placeholder="Vehicle, customer, route…"
              leadingIcon="search"
              value={dccSearch}
              onChange={(e) => setDccSearch(e.target.value)}
              className="flex-1 min-w-0"
            />
            <Button
              type="button"
              variant={opsFilterCount > 0 ? 'primary' : 'secondary'}
              size="md"
              icon="tune"
              onClick={() => setMobileFiltersOpen(true)}
              className="min-h-[44px] shrink-0"
            >
              {opsFilterCount > 0 ? `Filters (${opsFilterCount})` : 'Filters'}
            </Button>
          </div>

          {/* Desktop compact filter bar */}
          <div className="hidden sm:flex rounded-md border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] px-3 py-2.5 flex-wrap items-end gap-2.5">
            <Input
              label="Search"
              placeholder="Vehicle, customer, route…"
              leadingIcon="search"
              value={dccSearch}
              onChange={(e) => setDccSearch(e.target.value)}
              className="flex-1 min-w-[200px]"
            />
            <Select
              label="Route"
              value={dccRouteFilter}
              options={[{ value: 'all', label: 'All Routes' }, ...routes.map((r) => ({ value: r.id, label: r.name }))]}
              onChange={(e) => setDccRouteFilter(e.target.value)}
              className="w-44"
            />
            <Select
              label="Staff"
              value={dccStaffFilter}
              options={[
                { value: 'all', label: 'All Staff' },
                ...staffList.filter(isStaffActive).map((s) => ({ value: s.id, label: s.name || s.staff_name || 'Staff' })),
              ]}
              onChange={(e) => setDccStaffFilter(e.target.value)}
              className="w-44"
            />
            <Select
              label="Status"
              value={dccStatusFilter}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'attention', label: 'Attention Required' },
                { value: 'auto_generated', label: 'Pending Cleaning' },
                { value: 'completed', label: 'Completed' },
                { value: 'car_not_available', label: 'Customer Unavailable' },
                { value: 'missed', label: 'Company Missed' },
                { value: 'customer_skipped', label: 'Customer Skipped' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(e) => setDccStatusFilter(e.target.value)}
              className="w-44"
            />
            <div className="inline-flex h-[34px] items-center rounded-md border border-slate-300 bg-slate-50 p-0.5 text-xs shrink-0" role="group" aria-label="DCC date window">
              <button
                type="button"
                aria-pressed={dccWindowMode === 'day'}
                onClick={() => setDccWindowMode('day')}
                className={`h-full px-2.5 rounded font-medium cursor-pointer whitespace-nowrap ${dccWindowMode === 'day' ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Selected Day
              </button>
              <button
                type="button"
                aria-pressed={dccWindowMode === 'range'}
                onClick={() => setDccWindowMode('range')}
                className={`h-full px-2.5 rounded font-medium cursor-pointer whitespace-nowrap ${dccWindowMode === 'range' ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Last 14 Days
              </button>
            </div>
          </div>

          {/* Main DCC Table */}
          <Card padding="p-0">
            <DataTable
              columns={[
                {
                  key: 'vehicle',
                  label: 'Vehicle',
                  render: (r) => (
                    <div>
                      <p className="font-semibold text-slate-900 whitespace-nowrap">{r.registration_no || '—'}</p>
                      <p className="text-[11px] text-slate-500 whitespace-nowrap">{formatIstDateDisplay(r.job_date, { compact: true })}</p>
                    </div>
                  ),
                },
                {
                  key: 'customer',
                  label: 'Customer',
                  render: (r) => (
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{r.customer_name || '—'}</p>
                      <p className="text-[11px] text-slate-500 truncate">{r.route_name || 'Direct Assignment'}</p>
                    </div>
                  ),
                },
                {
                  key: 'staff',
                  label: 'Assigned Staff',
                  render: (r) => (
                    <div className="text-xs whitespace-nowrap">
                      <p className="font-medium text-slate-800">{r.staff_name || r.assigned_staff_code || 'Unassigned'}</p>
                      {r.actual_staff_name && r.actual_staff_name !== r.staff_name ? (
                        <p className="text-[11px] text-slate-500">Cover: {r.actual_staff_name}</p>
                      ) : null}
                    </div>
                  ),
                },
                {
                  key: 'status',
                  label: 'Status',
                  render: (r) => {
                    const cls = classifyDccStatus(r);
                    return <StatusBadge label={cls.label} tone={cls.tone} dot />;
                  },
                },
                {
                  key: 'proof',
                  label: 'Proof / GPS',
                  render: (r) => (
                    <div className="text-[11px] leading-snug whitespace-nowrap">
                      <p className={r.photo_url ? 'text-slate-800 font-medium' : 'text-slate-400'}>
                        {r.photo_url ? 'Photo available' : 'Photo missing'}
                      </p>
                      <p className={r.gps_verified === true ? 'text-emerald-700' : r.gps_verified === false ? 'text-amber-700' : 'text-slate-400'}>
                        {r.gps_verified === true ? 'GPS verified' : r.gps_verified === false ? 'GPS outside radius' : r.gps_lat != null && r.gps_lng != null && String(r.gps_lat).trim() !== '' && String(r.gps_lng).trim() !== '' && Number.isFinite(Number(r.gps_lat)) && Number.isFinite(Number(r.gps_lng)) && Math.abs(Number(r.gps_lat)) <= 90 && Math.abs(Number(r.gps_lng)) <= 180 && (Number(r.gps_lat) !== 0 || Number(r.gps_lng) !== 0) ? 'GPS recorded (unverified)' : 'GPS missing'}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'registered',
                  label: 'Registered At',
                  render: (r) => {
                    const registeredAt = getDccRegisteredAt(r);
                    return (
                      <span className="text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        {registeredAt ? formatIstDateTime(registeredAt, { includeSeconds: false }) : '—'}
                      </span>
                    );
                  },
                },
                {
                  key: 'action',
                  label: 'Action',
                  render: (r) => (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDcc(r);
                      }}
                    >
                      Details
                    </Button>
                  ),
                },
              ]}
              rows={filteredDcc}
              loading={dccQuery.isLoading}
              error={dccQuery.error?.message}
              onRetry={() => dccQuery.refetch()}
              onRowClick={(r) => {
                setSelectedDcc(r);
              }}
              emptyTitle={dccWindowMode === 'day' ? `No DCC jobs scheduled for ${formatIstDateDisplay(selectedDate, { compact: true })}` : 'No DCC jobs found in last 14 days'}
              emptyDescription="Try switching to Last 14 Days or adjusting filters."
            />
          </Card>

          {/* Read-Only Daily Route Progress Strip (links to authoritative /routes) */}
          <div className="rounded-md border border-slate-200 bg-white px-3.5 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-slate-800">Daily Route Progress</span>
                <span className="text-slate-500">Read-only</span>
                {unassignedCount > 0 ? (
                  <StatusBadge label={`${unassignedCount} unassigned vehicle${unassignedCount === 1 ? '' : 's'}`} tone="warning" dot />
                ) : null}
              </div>
              <Link href="/routes">
                <Button size="xs" variant="secondary" icon="open_in_new">
                  Manage Routes &amp; Cover
                </Button>
              </Link>
            </div>
            {routeProgress.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {routeProgress.slice(0, 8).map((rp) => (
                  <button
                    key={rp.id}
                    type="button"
                    onClick={() => {
                      setDccRouteFilter(rp.id);
                      setDccWindowMode('day');
                    }}
                    className="rounded border border-slate-200 bg-slate-50 hover:border-slate-400 px-2.5 py-1 text-left text-[11px] cursor-pointer"
                  >
                    <p className="font-medium text-slate-900">{rp.name}</p>
                    <p className="text-slate-500 tabular-nums">
                      {rp.staffName} · <span className="text-emerald-700 font-medium">{rp.completed}</span>/{rp.total} done
                      {rp.missed > 0 ? <span className="text-rose-700 font-medium"> · {rp.missed} missed</span> : null}
                    </p>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* TAB 2: OTHER SERVICES (Non-DCC Jobs Exclusively) */}
      {activeTab === 'jobs' ? (
        <div className="space-y-3">
          <div className="sm:hidden rounded-md border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] px-2.5 py-2 flex items-end gap-2">
            <Input
              label="Search"
              placeholder="Customer, phone, reg, staff…"
              leadingIcon="search"
              value={jobSearch}
              onChange={(e) => setJobSearch(e.target.value)}
              className="flex-1 min-w-0"
            />
            <Button
              type="button"
              variant={opsFilterCount > 0 ? 'primary' : 'secondary'}
              size="md"
              icon="tune"
              onClick={() => setMobileFiltersOpen(true)}
              className="min-h-[44px] shrink-0"
            >
              {opsFilterCount > 0 ? `Filters (${opsFilterCount})` : 'Filters'}
            </Button>
          </div>
          <div className="hidden sm:grid rounded-md border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] px-3 py-2.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
            <Input
              label="Search"
              placeholder="Customer, phone, reg, staff…"
              leadingIcon="search"
              value={jobSearch}
              onChange={(e) => setJobSearch(e.target.value)}
            />
            <Select
              label="Date Scope"
              value={jobScopeMode}
              options={[
                { value: 'day', label: `Only ${formatIstDateDisplay(selectedDate, { compact: true })}` },
                { value: 'all', label: 'All Scheduled & Recent' },
              ]}
              onChange={(e) => setJobScopeMode(e.target.value)}
            />
            <Select
              label="Service"
              value={jobCategoryFilter}
              options={[
                { value: 'all', label: 'All Services' },
                { value: 'car_wash', label: 'Car Wash' },
                { value: 'detailing', label: 'Detailing' },
                { value: 'solar', label: 'Solar Cleaning' },
              ]}
              onChange={(e) => setJobCategoryFilter(e.target.value)}
            />
            <Select
              label="Status"
              value={jobStatusFilter}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'pending', label: 'Pending Jobs' },
                { value: 'done', label: 'Completed & Verified' },
                { value: 'attention', label: 'Attention Required' },
                { value: 'scheduled', label: 'Scheduled / Awaiting Assign' },
                { value: 'assigned', label: 'Assigned' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'completed', label: 'Awaiting Verification' },
                { value: 'verified', label: 'Verified' },
                { value: 'overdue', label: 'Overdue Only' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(e) => setJobStatusFilter(e.target.value)}
            />
            <Select
              label="Assignment"
              value={jobAssignedFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'assigned', label: 'Staff Assigned' },
                { value: 'unassigned', label: 'Awaiting Assignment' },
              ]}
              onChange={(e) => setJobAssignedFilter(e.target.value)}
            />
          </div>

          <Card padding="p-0">
            <DataTable
              columns={[
                {
                  key: 'customer',
                  label: 'Customer & Asset',
                  render: (j) => (
                    <div>
                      <p className="font-semibold text-slate-900">{j.customer_name || '—'}</p>
                      <p className="text-[11px] text-slate-500">
                        {j.registration_no || (j.panel_count ? `Solar ${j.panel_count} panels` : j.location_label || 'Asset')}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'service',
                  label: 'Service & Schedule',
                  render: (j) => (
                    <div>
                      <p className="font-medium text-slate-900">{j.service_name || j.service_category}</p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {j.scheduled_date ? formatIstDateDisplay(j.scheduled_date, { compact: true }) : 'Unscheduled'}
                        {j.scheduled_time ? ` · ${formatIstTime(j.scheduled_time, { includeSeconds: false })}` : ''}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'staff',
                  label: 'Assigned Staff',
                  render: (j) => {
                    const closed = ['cancelled', 'completed', 'verified'].includes(String(j.status || '').toLowerCase());
                    if (j.assigned_staff_name) {
                      return <span className="text-xs font-medium text-slate-800">{j.assigned_staff_name}</span>;
                    }
                    if (!closed && canAssignWork) {
                      return (
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAssignModalJob(j);
                            setAssignStaffId('');
                          }}
                        >
                          Assign Staff
                        </Button>
                      );
                    }
                    if (closed) {
                      return <span className="text-xs text-slate-400">—</span>;
                    }
                    return <StatusBadge label="Awaiting Assignment" tone="warning" />;
                  },
                },
                {
                  key: 'status',
                  label: 'Job Status',
                  render: (j) => {
                    const cls = classifyServiceJobStatus(j, todayIst);
                    return (
                      <div className="flex flex-wrap gap-1 items-center">
                        <StatusBadge label={cls.label} tone={cls.tone} dot className="whitespace-nowrap" />
                        {cls.isOverdue ? <StatusBadge label="Overdue" tone="danger" className="whitespace-nowrap" /> : null}
                      </div>
                    );
                  },
                },
                {
                  key: 'times',
                  label: 'Start / Finish',
                  render: (j) => (
                    <div className="text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                      <p>In: {j.started_at ? `${formatIstDateDisplay(extractIstDate(j.started_at), { compact: true })} · ${formatIstTime(j.started_at, { includeSeconds: false })}` : '—'}</p>
                      <p>Out: {j.completed_at ? `${formatIstDateDisplay(extractIstDate(j.completed_at), { compact: true })} · ${formatIstTime(j.completed_at, { includeSeconds: false })}` : '—'}</p>
                    </div>
                  ),
                },
                {
                  key: 'proof',
                  label: 'Proof',
                  render: (j) => {
                    const hasProof = Boolean(j.before_photo_url || j.after_photo_url);
                    return hasProof ? (
                      <StatusBadge label="Photos Ready" tone="info" />
                    ) : (
                      <span className="text-[11px] text-slate-400">—</span>
                    );
                  },
                },
                {
                  key: 'action',
                  label: 'Action',
                  render: (j) =>
                    j.status === 'completed' && canVerifyWork ? (
                      <Button
                        size="xs"
                        variant="primary"
                        className="whitespace-nowrap"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedJob(j);
                          setVerifyNotes('');
                        }}
                      >
                        Verify
                      </Button>
                    ) : (
                      <Button size="xs" variant="ghost" className="whitespace-nowrap" onClick={(e) => { e.stopPropagation(); setSelectedJob(j); }}>
                        Details
                      </Button>
                    ),
                },
              ]}
              rows={filteredJobs}
              loading={jobsQuery.isLoading}
              error={jobsQuery.error?.message}
              onRetry={() => jobsQuery.refetch()}
              onRowClick={(j) => {
                setSelectedJob(j);
                setVerifyNotes('');
              }}
              emptyTitle="No service jobs match these filters"
              emptyDescription="Try switching Date Scope to All Scheduled & Recent or clearing filters."
            />
          </Card>
        </div>
      ) : null}

      {/* TAB 3: ATTENTION REQUIRED (Consolidated Exceptions) */}
      {activeTab === 'attention' ? (
        <div className="space-y-3">
          {migration054Pending ? (
            <NotIntegratedNotice
              title="Carry-Forward Automation Pending Setup"
              description="Automated carry-forward rules are awaiting configuration. Live exceptions from DCC and Other Services appear below."
            />
          ) : null}

          {unassignedCount > 0 ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                <IssueCountIndicator
                  count={unassignedCount}
                  singular="unassigned active DCC vehicle"
                  plural="unassigned active DCC vehicles"
                  tone="warning"
                  icon="alt_route"
                  size="sm"
                />
                <span className="text-amber-900">— not mapped to any permanent route.</span>
              </span>
              <Link href="/routes">
                <Button size="xs" variant="secondary" icon="open_in_new">
                  Assign in Route Planning →
                </Button>
              </Link>
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Card title={`DCC · Company Missed (${stats.dccMissed.length})`} subtitle="Daily Cleaning — company responsibility requiring follow-up." padding="p-0">
              <DataTable
                columns={[
                  { key: 'veh', label: 'Vehicle / Customer', render: (r) => <div><p className="font-semibold text-slate-900">{r.registration_no || '—'}</p><p className="text-[11px] text-slate-500">{r.customer_name}</p></div> },
                  { key: 'svc', label: 'Service', render: () => <StatusBadge label="DCC" tone="neutral" /> },
                  { key: 'date', label: 'Date / Staff', render: (r) => <div className="text-[11px]"><p>{formatIstDateDisplay(r.job_date, { compact: true })}</p><p className="text-slate-500">{r.staff_name || 'Unassigned'}</p></div> },
                ]}
                rows={stats.dccMissed}
                loading={dccQuery.isLoading}
                onRowClick={(r) => setSelectedDcc(r)}
                emptyTitle="Zero company-missed DCC jobs"
                emptyDescription="All scheduled DCC cleanings are completed or pending normally."
              />
            </Card>

            <Card title={`DCC · Customer Unavailable (${stats.dccUnavailable.length})`} subtitle="Daily Cleaning — car not present (separate from company missed)." padding="p-0">
              <DataTable
                columns={[
                  { key: 'veh', label: 'Vehicle / Customer', render: (r) => <div><p className="font-semibold text-slate-900">{r.registration_no || '—'}</p><p className="text-[11px] text-slate-500">{r.customer_name}</p></div> },
                  { key: 'svc', label: 'Service', render: () => <StatusBadge label="DCC" tone="neutral" /> },
                  { key: 'date', label: 'Date / Note', render: (r) => <div className="text-[11px]"><p>{formatIstDateDisplay(r.job_date, { compact: true })}</p><p className="text-slate-500 truncate max-w-[180px]">{r.notes || 'Car unavailable'}</p></div> },
                ]}
                rows={stats.dccUnavailable}
                loading={dccQuery.isLoading}
                onRowClick={(r) => setSelectedDcc(r)}
                emptyTitle="Zero customer-unavailable records"
                emptyDescription="No customer-unavailable DCC vehicles recorded for the selected date."
              />
            </Card>
          </div>

          {stats.dccSkipped.length > 0 ? (
            <Card title={`DCC · Customer Skipped (${stats.dccSkipped.length})`} subtitle="Daily Cleaning — customer declined service." padding="p-0">
              <DataTable
                columns={[
                  { key: 'veh', label: 'Vehicle / Customer', render: (r) => <div><p className="font-semibold text-slate-900">{r.registration_no || '—'}</p><p className="text-[11px] text-slate-500">{r.customer_name}</p></div> },
                  { key: 'svc', label: 'Service', render: () => <StatusBadge label="DCC" tone="neutral" /> },
                  { key: 'date', label: 'Date / Note', render: (r) => <div className="text-[11px]"><p>{formatIstDateDisplay(r.job_date, { compact: true })}</p><p className="text-slate-500 truncate max-w-[220px]">{r.notes || 'Customer skipped'}</p></div> },
                ]}
                rows={stats.dccSkipped}
                loading={dccQuery.isLoading}
                onRowClick={(r) => setSelectedDcc(r)}
                emptyTitle="Zero customer-skipped records"
                emptyDescription="No customer-skipped DCC visits recorded for the selected date."
              />
            </Card>
          ) : null}

          {repeatedMissedWatchlist.length > 0 ? (
            <Card title={`DCC · Repeated Missed Watchlist (${repeatedMissedWatchlist.length})`} subtitle="Daily Cleaning — 2+ consecutive applicable days without completed service." padding="p-0">
              <DataTable
                columns={[
                  { key: 'c', label: 'Customer & Vehicle', render: (w) => <div><p className="font-semibold text-slate-900">{w.customer_name}</p><p className="text-[11px] text-slate-500">{w.registration_no}</p></div> },
                  { key: 'svc', label: 'Service', render: () => <StatusBadge label="DCC" tone="neutral" /> },
                  { key: 's', label: 'Streak', render: (w) => <StatusBadge label={`${w.consecutive_days} days · ${w.streak_kind === 'missed' ? 'Company Missed' : 'Unavailable'}`} tone={w.streak_kind === 'missed' ? 'danger' : 'warning'} dot /> },
                  { key: 'r', label: 'Route / Last Done', render: (w) => <div className="text-[11px]"><p>{w.route_name || 'No route'}</p><p className="text-slate-500">Last: {w.last_completed_date ? formatIstDateDisplay(w.last_completed_date, { compact: true }) : 'None in 14d'}</p></div> },
                ]}
                rows={repeatedMissedWatchlist}
                keyField="id"
                onRowClick={(w) => setSelectedDcc(w.latest_record)}
              />
            </Card>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Card title={`Other Services · Unassigned (${stats.allUnassignedJobs.length})`} subtitle="Non-DCC jobs waiting for staff assignment." padding="p-0">
              <DataTable
                columns={[
                  { key: 'c', label: 'Customer & Service', render: (j) => <div><p className="font-semibold text-slate-900">{j.customer_name}</p><p className="text-[11px] text-slate-500">{j.service_name || j.service_category}</p></div> },
                  { key: 'svc', label: 'Type', render: () => <StatusBadge label="Other Service" tone="info" /> },
                  { key: 'd', label: 'Date', render: (j) => <span className="text-[11px]">{formatIstDateDisplay(j.scheduled_date, { compact: true })}</span> },
                  {
                    key: 'a',
                    label: 'Assign',
                    render: (j) =>
                      canAssignWork ? (
                        <Button size="xs" variant="primary" onClick={(e) => { e.stopPropagation(); setAssignModalJob(j); setAssignStaffId(''); }}>
                          Assign Staff
                        </Button>
                      ) : null,
                  },
                ]}
                rows={stats.allUnassignedJobs}
                onRowClick={(j) => setSelectedJob(j)}
                emptyTitle="All one-time jobs have staff assigned"
                emptyDescription="Every open non-DCC service visit currently has an assigned staff member."
              />
            </Card>

            <Card title={`Other Services · Overdue & Verify (${stats.allOverdue.length + stats.allAwaitingVerify.length})`} subtitle="Non-DCC past-date open jobs and completed jobs awaiting sign-off." padding="p-0">
              <DataTable
                columns={[
                  { key: 'c', label: 'Customer & Service', render: (j) => <div><p className="font-semibold text-slate-900">{j.customer_name}</p><p className="text-[11px] text-slate-500">{j.service_name || j.service_category}</p></div> },
                  { key: 'svc', label: 'Type', render: () => <StatusBadge label="Other Service" tone="info" /> },
                  {
                    key: 's',
                    label: 'Attention Type',
                    render: (j) =>
                      j.status === 'completed'
                        ? <StatusBadge label="Awaiting Verification" tone="warning" dot />
                        : <StatusBadge label={`Overdue · ${formatIstDateDisplay(j.scheduled_date, { compact: true })}`} tone="danger" dot />,
                  },
                ]}
                rows={[...stats.allOverdue, ...stats.allAwaitingVerify]}
                onRowClick={(j) => setSelectedJob(j)}
                emptyTitle="Zero overdue or unverified jobs"
                emptyDescription="All past-date service visits are closed and no completed jobs await sign-off."
              />
            </Card>
          </div>
        </div>
      ) : null}

      {/* Dedicated DCC Job Detail Drawer (with Service-Month Vehicle History Calendar) */}
      {selectedDcc ? (
        <Suspense fallback={null}>
          <DCCJobDetailDrawer
            job={selectedDcc}
            open={Boolean(selectedDcc)}
            onClose={() => setSelectedDcc(null)}
            canVerifyWork={canVerifyWork}
            isUpdatingStatus={updateDccStatusMutation.isPending}
            onUpdateStatus={(payload) => {
              if (payload && payload._refreshOnly && payload.job) {
                setSelectedDcc(payload.job);
                return;
              }
              updateDccStatusMutation.mutate(payload);
            }}
          />
        </Suspense>
      ) : null}

      {/* Non-DCC Service Job + Full Customer Context Drawer */}
      <Drawer
        open={Boolean(selectedJob)}
        onClose={() => setSelectedJob(null)}
        title={selectedJob ? `${selectedJob.service_name || selectedJob.service_category}` : 'Service Job Details'}
        subtitle={selectedJob ? `${selectedJob.customer_name} · ${formatIstDateDisplay(selectedJob.scheduled_date)}` : ''}
        widthClass="max-w-2xl"
        footer={
          selectedJob ? (
            <div className="grid w-full min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-between">
              <div className="contents sm:flex sm:flex-wrap sm:gap-2">
                {canAssignWork && !['cancelled', 'verified'].includes(selectedJob.status) ? (
                  <Button className="min-w-0 min-h-11 !whitespace-normal sm:min-h-0" size="sm" variant="secondary" onClick={() => { setAssignModalJob(selectedJob); setAssignStaffId(selectedJob.assigned_staff_id || ''); }}>
                    {selectedJob.assigned_staff_id ? 'Reassign Staff' : 'Assign Staff'}
                  </Button>
                ) : null}
                {canManageBookings && !['cancelled', 'verified', 'completed'].includes(selectedJob.status) ? (
                  <Button className="min-w-0 min-h-11 !whitespace-normal sm:min-h-0"
                    size="sm"
                    variant="secondary"
                    icon="event"
                    onClick={() => {
                      setRescheduleModalJob(selectedJob);
                      setRescheduleForm({
                        scheduledDate: extractIstDate(selectedJob.scheduled_date) || todayIst,
                        scheduledTime: selectedJob.scheduled_time ? String(selectedJob.scheduled_time).slice(0, 5) : '',
                        staffId: selectedJob.assigned_staff_id || '',
                        reason: '',
                      });
                    }}
                  >
                    Reschedule
                  </Button>
                ) : null}
                {canVerifyWork && selectedJob.status === 'completed' ? (
                  <Button className="min-w-0 min-h-11 !whitespace-normal sm:min-h-0" size="sm" variant="primary" icon="verified" loading={verifyJobMutation.isPending} onClick={() => verifyJobMutation.mutate({ jobId: selectedJob.id, notes: verifyNotes || undefined })}>
                    Verify Work
                  </Button>
                ) : null}
                {(canVerifyWork || canManageBookings) && !['completed', 'verified', 'cancelled'].includes(selectedJob.status) ? (
                  <Button className="min-w-0 min-h-11 !whitespace-normal sm:min-h-0" size="sm" variant="tonal" icon="fact_check" onClick={() => { setManualModalJob(selectedJob); setManualStaffId(selectedJob.assigned_staff_id || ''); setManualReason(''); setManualNotes(''); setManualCustConfirmed(false); }}>
                    Manual Complete
                  </Button>
                ) : null}
                {canVerifyWork && ['completed', 'verified'].includes(selectedJob.status) ? (
                  <Button className="min-w-0 min-h-11 !whitespace-normal sm:min-h-0" size="sm" variant="secondary" icon="replay" onClick={() => { setReopenModalJob(selectedJob); setReopenReason(''); }}>
                    Reopen
                  </Button>
                ) : null}
              </div>
              {canManageBookings && !['verified', 'cancelled'].includes(selectedJob.status) ? (
                <Button className="min-w-0 min-h-11 !whitespace-normal sm:min-h-0" size="sm" variant="dangerOutline" onClick={() => { setCancelModalJob(selectedJob); setCancelReason(''); }}>
                  Cancel Job
                </Button>
              ) : null}
            </div>
          ) : null
        }
      >
        {selectedJob ? (
          <div className="space-y-3">
            <Suspense fallback={<LoadingState message="Loading job report..." rows={6} />}>
              <ServiceJobReport job={selectedJob} status={classifyServiceJobStatus(selectedJob, todayIst)} overdue={classifyServiceJobStatus(selectedJob, todayIst).isOverdue}/>
            </Suspense>
            {selectedJob.customer_id ? (
              <details className="rounded-lg border border-[var(--cwp-border)] bg-[var(--cwp-surface)] overflow-hidden">
                <summary className="cursor-pointer px-3 py-2 bg-[var(--cwp-section)] hover:bg-[var(--cwp-interactive)] text-xs font-semibold text-[var(--cwp-text-primary)] flex items-center justify-between select-none">
                  <span className="inline-flex items-center gap-1.5">
                    <AppIcon name="folder_shared" size={14} />
                    <span>Customer Context, Assets, Plans &amp; Payment Summary</span>
                  </span>
                  <AppIcon name="expand_more" size={15} className="text-[var(--cwp-text-muted)]" />
                </summary>
                <div className="px-3 py-2.5 border-t border-[var(--cwp-border)]">
                  <Suspense fallback={<LoadingState message="Loading customer context..." rows={4} />}>
                    <CustomerContextPanel
                      customerId={selectedJob.customer_id}
                      customerNameFallback={selectedJob.customer_name}
                      customerPhoneFallback={selectedJob.customer_phone}
                      activeJob={selectedJob}
                      onAssignStaff={(job) => {
                        setAssignModalJob(job);
                        setAssignStaffId(job?.assigned_staff_id || '');
                      }}
                      onPaymentRecorded={() => {
                        queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
                      }}
                    />
                  </Suspense>
                </div>
              </details>
            ) : null}
            {canVerifyWork && selectedJob.status === 'completed' ? (
              <Textarea label="Verification Remarks (Optional)" rows={2} value={verifyNotes} onChange={(e) => setVerifyNotes(e.target.value)} />
            ) : null}
          </div>
        ) : null}
      </Drawer>

      {/* Assign / Reassign Modal */}
      <Dialog
        open={Boolean(assignModalJob)}
        onClose={() => setAssignModalJob(null)}
        title={assignModalJob?.assigned_staff_id ? 'Reassign Staff' : 'Assign Staff'}
        subtitle={assignModalJob ? `${assignModalJob.customer_name} · ${assignModalJob.service_name || assignModalJob.service_category}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssignModalJob(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={assignOrReassignMutation.isPending}
              onClick={() => {
                if (!assignStaffId) return toast.error('Select a capable staff member.');
                assignOrReassignMutation.mutate({ job: assignModalJob, staffId: assignStaffId });
              }}
            >
              Confirm Staff
            </Button>
          </>
        }
      >
        <Select
          label="Eligible Active Staff"
          value={assignStaffId}
          options={[
            { value: '', label: 'Select staff…' },
            ...staffList
              .filter((s) => staffMatchesJobCategory(s, assignModalJob?.service_category))
              .map((s) => ({ value: s.id, label: `${s.name || s.staff_name || 'Staff'}${s.staff_code ? ` (${s.staff_code})` : ''}` })),
          ]}
          onChange={(e) => setAssignStaffId(e.target.value)}
        />
      </Dialog>

      {/* Reschedule Job Modal */}
      <Dialog
        open={Boolean(rescheduleModalJob)}
        onClose={() => setRescheduleModalJob(null)}
        title="Reschedule Service Job"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRescheduleModalJob(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={rescheduleJobMutation.isPending}
              onClick={() =>
                rescheduleJobMutation.mutate({
                  jobId: rescheduleModalJob.id,
                  scheduledDate: rescheduleForm.scheduledDate,
                  scheduledTime: rescheduleForm.scheduledTime || null,
                  staffId: rescheduleForm.staffId || undefined,
                  reason: rescheduleForm.reason || undefined,
                })
              }
            >
              Save Schedule
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <DatePicker label="Date (IST)" value={rescheduleForm.scheduledDate} clearable={false} onChange={(val) => setRescheduleForm((f) => ({ ...f, scheduledDate: val }))} />
            <TimePicker label="Time (IST)" value={rescheduleForm.scheduledTime} onChange={(val) => setRescheduleForm((f) => ({ ...f, scheduledTime: val }))} />
          </div>
          <Select
            label="Staff"
            value={rescheduleForm.staffId}
            options={[
              { value: '', label: 'Keep / Unassigned' },
              ...staffList
                .filter((s) => staffMatchesJobCategory(s, rescheduleModalJob?.service_category))
                .map((s) => ({ value: s.id, label: s.name || s.staff_name })),
            ]}
            onChange={(e) => setRescheduleForm((f) => ({ ...f, staffId: e.target.value }))}
          />
          <Input label="Reason" value={rescheduleForm.reason} onChange={(e) => setRescheduleForm((f) => ({ ...f, reason: e.target.value }))} />
        </div>
      </Dialog>

      {/* Cancel Service Job Modal */}
      <Dialog
        open={Boolean(cancelModalJob)}
        onClose={() => setCancelModalJob(null)}
        title="Cancel Service Job"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelModalJob(null)}>Keep Job</Button>
            <Button
              variant="danger"
              loading={cancelJobMutation.isPending}
              onClick={() => {
                if (!cancelReason.trim()) return toast.error('Cancellation reason is required.');
                cancelJobMutation.mutate({ jobId: cancelModalJob.id, reason: cancelReason.trim() });
              }}
            >
              Confirm Cancel
            </Button>
          </>
        }
      >
        <Input label="Mandatory Reason" required value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
      </Dialog>

      {/* Manual Complete Override Modal */}
      <Dialog
        open={Boolean(manualModalJob)}
        onClose={() => setManualModalJob(null)}
        title="Manual Completion Override"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setManualModalJob(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={manualCompleteMutation.isPending}
              onClick={() => {
                if (!manualReason.trim()) return toast.error('Override reason is required.');
                manualCompleteMutation.mutate({
                  jobId: manualModalJob.id,
                  staffId: manualStaffId || undefined,
                  reason: manualReason.trim(),
                  notes: manualNotes.trim() || undefined,
                  customerConfirmed: manualCustConfirmed,
                });
              }}
            >
              Confirm Override
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select
            label="Actual Staff"
            value={manualStaffId}
            options={[
              { value: '', label: 'Keep currently assigned…' },
              ...staffList
                .filter((s) => staffMatchesJobCategory(s, manualModalJob?.service_category))
                .map((s) => ({ value: s.id, label: s.name || s.staff_name })),
            ]}
            onChange={(e) => setManualStaffId(e.target.value)}
          />
          <Textarea label="Mandatory Reason" required rows={2} value={manualReason} onChange={(e) => setManualReason(e.target.value)} />
          <Textarea label="Notes (Optional)" rows={2} value={manualNotes} onChange={(e) => setManualNotes(e.target.value)} />
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input type="checkbox" checked={manualCustConfirmed} onChange={(e) => setManualCustConfirmed(e.target.checked)} />
            Customer confirmation obtained
          </label>
        </div>
      </Dialog>

      {/* Reopen Job Modal */}
      <Dialog
        open={Boolean(reopenModalJob)}
        onClose={() => setReopenModalJob(null)}
        title="Reopen Service Job"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReopenModalJob(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={reopenJobMutation.isPending}
              onClick={() => {
                if (!reopenReason.trim()) return toast.error('Reopen reason is required.');
                reopenJobMutation.mutate({ jobId: reopenModalJob.id, reason: reopenReason.trim() });
              }}
            >
              Confirm Reopen
            </Button>
          </>
        }
      >
        <Textarea label="Mandatory Reason" required rows={2} value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
      </Dialog>
      {/* Mobile Operations Filter Drawer */}
      <Drawer
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        title={activeTab === 'dcc' ? 'Filter Daily Cleaning (DCC)' : 'Filter Service Jobs'}
        subtitle="Filter operational jobs by service line, route, staff, or status"
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon="filter_alt_off"
              onClick={() => {
                clearFilters();
                setMobileFiltersOpen(false);
              }}
            >
              Reset All
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={() => setMobileFiltersOpen(false)}>
              Apply Filters
            </Button>
          </div>
        }
      >
        {activeTab === 'dcc' ? (
          <div className="space-y-3">
            <Select
              label="Route"
              value={dccRouteFilter}
              options={[{ value: 'all', label: 'All Routes' }, ...routes.map((r) => ({ value: r.id, label: r.name }))]}
              onChange={(e) => setDccRouteFilter(e.target.value)}
            />
            <Select
              label="Staff"
              value={dccStaffFilter}
              options={[
                { value: 'all', label: 'All Staff' },
                ...staffList.filter(isStaffActive).map((s) => ({ value: s.id, label: s.name || s.staff_name || 'Staff' })),
              ]}
              onChange={(e) => setDccStaffFilter(e.target.value)}
            />
            <Select
              label="Status"
              value={dccStatusFilter}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'attention', label: 'Attention Required' },
                { value: 'auto_generated', label: 'Pending Cleaning' },
                { value: 'completed', label: 'Completed' },
                { value: 'car_not_available', label: 'Customer Unavailable' },
                { value: 'missed', label: 'Company Missed' },
                { value: 'customer_skipped', label: 'Customer Skipped' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(e) => setDccStatusFilter(e.target.value)}
            />
            <Select
              label="Date Window"
              value={dccWindowMode}
              options={[
                { value: 'day', label: 'Selected Day' },
                { value: 'range', label: 'Last 14 Days' },
              ]}
              onChange={(e) => setDccWindowMode(e.target.value)}
            />
          </div>
        ) : (
          <div className="space-y-3">
            <Select
              label="Date Scope"
              value={jobScopeMode}
              options={[
                { value: 'day', label: `Only ${formatIstDateDisplay(selectedDate, { compact: true })}` },
                { value: 'all', label: 'All Scheduled & Recent' },
              ]}
              onChange={(e) => setJobScopeMode(e.target.value)}
            />
            <Select
              label="Service Category"
              value={jobCategoryFilter}
              options={[
                { value: 'all', label: 'All Services' },
                { value: 'car_wash', label: 'Car Wash' },
                { value: 'detailing', label: 'Detailing' },
                { value: 'solar', label: 'Solar Cleaning' },
              ]}
              onChange={(e) => setJobCategoryFilter(e.target.value)}
            />
            <Select
              label="Status"
              value={jobStatusFilter}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'pending', label: 'Pending Jobs' },
                { value: 'done', label: 'Completed & Verified' },
                { value: 'attention', label: 'Attention Required' },
                { value: 'scheduled', label: 'Scheduled / Awaiting Assign' },
                { value: 'assigned', label: 'Assigned' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'completed', label: 'Awaiting Verification' },
                { value: 'verified', label: 'Verified' },
                { value: 'overdue', label: 'Overdue Only' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(e) => setJobStatusFilter(e.target.value)}
            />
            <Select
              label="Assignment"
              value={jobAssignedFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'assigned', label: 'Staff Assigned' },
                { value: 'unassigned', label: 'Awaiting Assignment' },
              ]}
              onChange={(e) => setJobAssignedFilter(e.target.value)}
            />
          </div>
        )}
      </Drawer>
    </div>
  );
}

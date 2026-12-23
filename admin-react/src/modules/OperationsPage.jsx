import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import {
  restRequest,
  formatIstDate,
  extractIstDate,
  shiftIstDate,
  formatIstDateTime,
} from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime, getCurrentIstMonthKey } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
import { useOpsRoutesQueries } from '../lib/useOpsRoutesQueries';
import {
  matchesOrgScopeParams,
  parseDrillDownSearch,
  updateCurrentQueryParams,
} from '../lib/drillDown';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  DateRangePicker,
  Dialog,
  Drawer,
  Input,
  KpiCard,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  statusToneFor,
  useToast,
} from '../components/ui';
import {
  DatabaseUnavailableCard,
  DrillDownScopeBanner,
  NotIntegratedNotice,
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';

export function classifyDccStatus(record) {
  const raw = String(record?.status || '').toLowerCase().trim();
  const note = String(record?.notes || record?.tag || '').toLowerCase();
  if (raw === 'missed') {
    return { code: 'missed', label: 'Company Missed Work', tone: 'danger' };
  }
  if (raw === 'customer_skipped' || raw === 'skipped') {
    return { code: 'customer_skipped', label: 'Customer Skipped', tone: 'info' };
  }
  if (
    raw === 'car_not_available' ||
    raw === 'car_not_present' ||
    record?.car_not_present === true ||
    /(car_not_present|car\s*nhi\s*hai|car\s*nahi\s*hai|not\s*available)/i.test(note)
  ) {
    return { code: 'car_not_available', label: 'Customer Unavailable', tone: 'warning' };
  }
  if (raw === 'cancelled') {
    return { code: 'cancelled', label: 'Cancelled', tone: 'neutral' };
  }
  if (raw === 'completed') {
    return { code: 'completed', label: 'Work Completed', tone: 'success' };
  }
  return { code: 'auto_generated', label: 'Work Pending', tone: 'neutral' };
}

export function classifyServiceJobStatus(job, todayIst = formatIstDate()) {
  const raw = String(job?.status || 'scheduled').toLowerCase().trim();
  const schedDate = extractIstDate(job?.scheduled_date);
  const isOverdue = Boolean(
    schedDate &&
      schedDate < todayIst &&
      ['scheduled', 'assigned', 'enrolled', 'in_progress'].includes(raw)
  );

  let label = raw.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  let tone = statusToneFor(raw);
  if (raw === 'cancelled') {
    return { code: 'cancelled', label: 'Cancelled', tone: 'neutral' };
  }
  if (raw === 'completed') {
    label = 'Awaiting Verification';
    tone = 'warning';
  } else if (raw === 'verified') {
    label = 'Work Verified';
    tone = 'success';
  } else if (raw === 'in_progress') {
    label = 'Work In Progress';
    tone = 'info';
  } else if (raw === 'scheduled') {
    label = 'Work Pending (Unassigned)';
    tone = 'neutral';
  }

  return { code: raw, label, tone, isOverdue };
}

function staffMatchesJobCategory(staff, category) {
  if (!staff) return false;
  const active = staff.is_active === true || staff.active === true || staff.isActive === true || staff.active === 'Yes';
  if (!active || String(staff.status || '').toLowerCase() === 'inactive') return false;
  const cat = String(category || '').toLowerCase();
  if (cat === 'dcc') return Boolean(staff.can_dcc ?? true);
  if (cat === 'car_wash') return Boolean(staff.can_wash ?? staff.can_car_wash ?? true);
  if (cat === 'solar') return Boolean(staff.can_solar ?? true);
  if (cat === 'detailing') return Boolean(staff.can_detailing ?? true);
  return true;
}

export default function OperationsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const wouterSearch = useSearch();

  const canVerifyWork = hasPermission('ops.work.verify');
  const canManageRoutes = hasPermission('ops.routes.manage');
  const canManageBookings = hasPermission('ops.bookings.manage');
  const canAssignWork = hasPermission('workforce.operations.assign') || canManageBookings;
  const canSubstitute = hasPermission('workforce.operations.substitute') || canManageRoutes;

  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);
  const todayIst = formatIstDate();

  const [activeTab, setActiveTab] = useState(urlParams.tab || 'dcc');
  const [startDate, setStartDate] = useState(urlParams.startDate || urlParams.date || `${getCurrentIstMonthKey()}-01`);
  const [endDate, setEndDate] = useState(urlParams.endDate || urlParams.date || todayIst);
  const [dccStatusFilter, setDccStatusFilter] = useState(urlParams.status || 'all');
  const [dccRouteFilter, setDccRouteFilter] = useState(urlParams.routeId || 'all');
  const [dccStaffFilter, setDccStaffFilter] = useState(urlParams.staffId || 'all');
  const [dccSearch, setDccSearch] = useState(urlParams.search || '');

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
    if (urlParams.tab) setActiveTab(urlParams.tab);
    if (urlParams.date) {
      setStartDate(urlParams.date);
      setEndDate(urlParams.date);
    }
    if (urlParams.startDate) setStartDate(urlParams.startDate);
    if (urlParams.endDate) setEndDate(urlParams.endDate);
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
  const [dccVerifyStatus, setDccVerifyStatus] = useState('completed');
  const [dccVerifyNote, setDccVerifyNote] = useState('');

  const [selectedJob, setSelectedJob] = useState(null);
  const [verifyNotes, setVerifyNotes] = useState('');
  const [assignModalJob, setAssignModalJob] = useState(null);
  const [assignStaffId, setAssignStaffId] = useState('');
  const [manualModalJob, setManualModalJob] = useState(null);
  const [manualStaffId, setManualStaffId] = useState('');
  const [manualReason, setManualReason] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [manualCustConfirmed, setManualCustConfirmed] = useState(false);
  const [reopenModalJob, setReopenModalJob] = useState(null);
  const [reopenReason, setReopenReason] = useState('');
  const [cancelModalJob, setCancelModalJob] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [coverForm, setCoverForm] = useState({
    routeId: '',
    coverStaffId: '',
    startDate: todayIst,
    endDate: todayIst,
    reason: '',
  });

  // Queries
  const dccQuery = useQuery({
    queryKey: ['dcc-reports', startDate, endDate],
    queryFn: () =>
      restRequest(
        `/api/v1/ops/dcc/reports?startDate=${encodeURIComponent(startDate || '')}&endDate=${encodeURIComponent(endDate || '')}&limit=2000`
      ),
    staleTime: 20_000,
  });

  const jobsQuery = useQuery({
    queryKey: ['special-jobs', 'operations'],
    queryFn: () => restRequest('/api/v1/bookings/special-jobs'),
    staleTime: 20_000,
  });

  const {
    routesQuery,
    unassignedDccQuery,
    routes,
    unassignedCount,
  } = useOpsRoutesQueries({
    activeOnly: true,
    queryKeySuffix: 'operations',
    routesStaleTime: 45_000,
    unassignedStaleTime: 30_000,
  });

  const tempCoversQuery = useQuery({
    queryKey: ['route-temp-assignments'],
    queryFn: () => restRequest('/api/v1/ops/routes/temp-assignments?activeOnly=true'),
    staleTime: 30_000,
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

  const rawDccRecords = Array.isArray(dccQuery.data?.records) ? dccQuery.data.records : [];
  const dccPersistence = dccQuery.data?.persistenceMode || (dccQuery.isSuccess ? 'postgresql' : 'unknown');
  const rawJobs = Array.isArray(jobsQuery.data?.jobs) ? jobsQuery.data.jobs : [];
  const jobsPersistence = jobsQuery.data?.persistenceMode || (jobsQuery.isSuccess ? 'postgresql' : 'unknown');
  const tempCovers = Array.isArray(tempCoversQuery.data?.assignments) ? tempCoversQuery.data.assignments : [];
  const staffList = Array.isArray(staffQuery.data?.staff)
    ? staffQuery.data.staff
    : (Array.isArray(staffQuery.data?.staffList) ? staffQuery.data.staffList : []);

  const pendingMigrations = readinessQuery.data?.readiness?.pendingMigrations || [];
  const migration054Pending = pendingMigrations.includes('054');

  // Filtered DCC Records (preserving strict status distinctions)
  const filteredDcc = useMemo(() => {
    const q = dccSearch.trim().toLowerCase();
    return rawDccRecords.filter((rec) => {
      if (!matchesOrgScopeParams(rec, orgScope)) return false;
      const cls = classifyDccStatus(rec);
      if (dccStatusFilter !== 'all' && cls.code !== dccStatusFilter) return false;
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
  }, [rawDccRecords, orgScope, dccStatusFilter, dccRouteFilter, dccStaffFilter, dccSearch]);

  // Filtered Non-DCC Service Jobs (preserving overdue & awaiting verification distinctions)
  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return rawJobs.filter((j) => {
      if (!matchesOrgScopeParams(j, orgScope)) return false;
      const cls = classifyServiceJobStatus(j, todayIst);
      if (jobCategoryFilter !== 'all' && String(j.service_category || '').toLowerCase() !== jobCategoryFilter) return false;
      if (jobStatusFilter === 'overdue') {
        if (!cls.isOverdue) return false;
      } else if (jobStatusFilter === 'unassigned') {
        if (j.assigned_staff_id || ['cancelled', 'verified', 'completed'].includes(cls.code)) return false;
      } else if (jobStatusFilter !== 'all' && cls.code !== jobStatusFilter) {
        return false;
      }
      if (jobAssignedFilter === 'unassigned' && j.assigned_staff_id) return false;
      if (jobAssignedFilter === 'assigned' && !j.assigned_staff_id) return false;
      if (urlParams.date && activeTab === 'jobs') {
        const sd = extractIstDate(j.scheduled_date);
        if (sd && sd !== urlParams.date) return false;
      }
      if (q) {
        const hay = [j.customer_name, j.customer_phone, j.registration_no, j.service_name, j.assigned_staff_name]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rawJobs, orgScope, todayIst, jobCategoryFilter, jobStatusFilter, jobAssignedFilter, jobSearch, urlParams.date, activeTab]);

  // Strict Status Breakdown Counters (NO merging of distinct states)
  const summaryStats = useMemo(() => {
    const scopedDcc = rawDccRecords.filter((r) => matchesOrgScopeParams(r, orgScope));
    const scopedJobs = rawJobs.filter((j) => matchesOrgScopeParams(j, orgScope));
    const dccCounts = { auto_generated: 0, completed: 0, car_not_available: 0, missed: 0, customer_skipped: 0, cancelled: 0 };
    for (const r of scopedDcc) {
      const cls = classifyDccStatus(r);
      dccCounts[cls.code] = (dccCounts[cls.code] || 0) + 1;
    }
    const jobsAwaitingVerify = scopedJobs.filter((j) => String(j.status || '').toLowerCase() === 'completed').length;
    const jobsOverdue = scopedJobs.filter((j) => classifyServiceJobStatus(j, todayIst).isOverdue).length;
    const jobsUnassigned = scopedJobs.filter(
      (j) => !j.assigned_staff_id && !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase())
    ).length;
    return {
      dccTotal: scopedDcc.length,
      dccCounts,
      jobsAwaitingVerify,
      jobsOverdue,
      jobsUnassigned,
      exceptionsTotal: dccCounts.missed + dccCounts.car_not_available + jobsOverdue,
    };
  }, [rawDccRecords, rawJobs, orgScope, todayIst]);

  const dccExceptionsMissed = useMemo(
    () => rawDccRecords.filter((r) => matchesOrgScopeParams(r, orgScope) && classifyDccStatus(r).code === 'missed'),
    [rawDccRecords, orgScope]
  );
  const dccExceptionsUnavailable = useMemo(
    () => rawDccRecords.filter((r) => matchesOrgScopeParams(r, orgScope) && classifyDccStatus(r).code === 'car_not_available'),
    [rawDccRecords, orgScope]
  );
  const overdueServiceJobs = useMemo(
    () => rawJobs.filter((j) => matchesOrgScopeParams(j, orgScope) && classifyServiceJobStatus(j, todayIst).isOverdue),
    [rawJobs, orgScope, todayIst]
  );

  // Mutations
  const updateDccStatusMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/ops/dcc/reports/${encodeURIComponent(body.reportId || body.id)}/status`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Daily cleaning status updated.');
      queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
      setSelectedDcc(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to update DCC report status'),
  });

  const generateDccMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/ops/dcc/daily-jobs/generate', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(`Generated ${res?.generatedCount ?? 0} DCC daily jobs for ${res?.date || startDate}.`);
      queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to generate DCC jobs'),
  });

  const verifyJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/verify`, {
        method: 'POST',
        body,
      }),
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
      toast.success('Job assignment updated.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setAssignModalJob(null);
      setAssignStaffId('');
    },
    onError: (err) => toast.error(err?.message || 'Failed to assign/reassign job'),
  });

  const cancelJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/cancel`, {
        method: 'POST',
        body,
      }),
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
    onError: (err) => toast.error(err?.message || 'Manual completion override failed'),
  });

  const reopenJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/reopen`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Service job reopened for execution.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setReopenModalJob(null);
      setReopenReason('');
      setSelectedJob(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to reopen job'),
  });

  const createTempCoverMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/ops/routes/temp-assignments', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Temporary route cover created.');
      queryClient.invalidateQueries({ queryKey: ['route-temp-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
      setCoverModalOpen(false);
    },
    onError: (err) => toast.error(err?.message || 'Failed to assign route cover'),
  });

  const endTempCoverMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/ops/routes/temp-assignments/${encodeURIComponent(body.assignmentId || body.id)}/end`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Temporary route cover ended.');
      queryClient.invalidateQueries({ queryKey: ['route-temp-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to end route cover'),
  });

  function clearFilters() {
    setStartDate(todayIst);
    setEndDate(todayIst);
    setDccStatusFilter('all');
    setDccRouteFilter('all');
    setDccStaffFilter('all');
    setDccSearch('');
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
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PersistenceStatusPill
          persistenceMode={
            dccPersistence === 'unavailable' || jobsPersistence === 'unavailable'
              ? 'unavailable'
              : (dccQuery.isLoading || jobsQuery.isLoading)
                ? 'postgresql'
                : dccPersistence
          }
        />
        <div className="flex items-center gap-2 ml-auto">
          <Link href="/bookings">
            <Button variant="secondary" icon="event_note">
              Bookings &amp; Calendar
            </Button>
          </Link>
          {canManageRoutes || canManageBookings ? (
            <Button
              variant="primary"
              icon="autorenew"
              loading={generateDccMutation.isPending}
              onClick={() => generateDccMutation.mutate({ date: startDate })}
            >
              Generate Daily Jobs ({startDate})
            </Button>
          ) : null}
        </div>
      </div>

      <DrillDownScopeBanner
        params={{
          startDate,
          endDate,
          status: activeTab === 'dcc' ? dccStatusFilter : jobStatusFilter,
          category: jobCategoryFilter,
          assigned: jobAssignedFilter,
          ...orgScope,
        }}
        onClear={clearFilters}
      />

      {/* Explicit Distinct Operational KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard label="DCC Work Completed" value={summaryStats.dccCounts.completed} hint={`Pending: ${summaryStats.dccCounts.auto_generated}`} icon="local_car_wash" tone="success" />
        <KpiCard label="Customer Unavailable" value={summaryStats.dccCounts.car_not_available} hint="Car not present exceptions" icon="no_crash" tone="warning" />
        <KpiCard label="Company Missed" value={summaryStats.dccCounts.missed} hint="SLA miss requiring follow-up" icon="report_problem" tone={summaryStats.dccCounts.missed > 0 ? 'danger' : 'neutral'} />
        <KpiCard label="Awaiting Verification" value={summaryStats.jobsAwaitingVerify} hint="Completed service jobs" icon="verified_user" tone={summaryStats.jobsAwaitingVerify > 0 ? 'warning' : 'neutral'} />
        <KpiCard label="Overdue / Unassigned" value={`${summaryStats.jobsOverdue} / ${summaryStats.jobsUnassigned}`} hint="Service jobs past IST date / unassigned" icon="schedule_send" tone={summaryStats.jobsOverdue > 0 ? 'danger' : 'neutral'} />
      </div>

      {dccPersistence === 'unavailable' && jobsPersistence === 'unavailable' ? (
        <DatabaseUnavailableCard
          title="Operational Persistence Unavailable"
          onRetry={() => {
            dccQuery.refetch();
            jobsQuery.refetch();
          }}
        />
      ) : null}

      <Tabs
        activeId={activeTab}
        onChange={(next) => {
          setActiveTab(next);
          updateCurrentQueryParams({ tab: next });
        }}
        ariaLabel="Operations sections"
        tabs={[
          { id: 'dcc', label: 'Daily Cleaning (DCC)', icon: 'cleaning_services', badge: filteredDcc.length },
          { id: 'jobs', label: 'Other Service Jobs', icon: 'build_circle', badge: filteredJobs.length },
          { id: 'exceptions', label: 'Exceptions & Overdue', icon: 'warning_amber', badge: summaryStats.exceptionsTotal },
          { id: 'routes', label: 'Routes & Temp Cover', icon: 'alt_route', badge: routes.length },
        ]}
      />

      {activeTab === 'dcc' ? (
        <Card
          title="Daily Car Cleaning (DCC) Operations"
          subtitle="Click a row to inspect punch photo/GPS and verify status while keeping missed vs customer-unavailable distinct."
          actions={
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setStartDate(todayIst);
                  setEndDate(todayIst);
                }}
              >
                Today ({formatIstDateDisplay(todayIst, { compact: true })})
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const y = shiftIstDate(todayIst, -1);
                  setStartDate(y);
                  setEndDate(y);
                }}
              >
                Yesterday
              </Button>
            </div>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
            <DateRangePicker
              label="IST Date Window"
              startDate={startDate}
              endDate={endDate}
              clearable={false}
              className="md:col-span-2 lg:col-span-2"
              onChange={({ startDate: s, endDate: e }) => {
                if (s) setStartDate(s);
                if (e) setEndDate(e);
              }}
            />
            <Select
              label="DCC Status"
              value={dccStatusFilter}
              options={[
                { value: 'all', label: 'All Distinct Statuses' },
                { value: 'auto_generated', label: 'Work Pending' },
                { value: 'completed', label: 'Work Completed' },
                { value: 'car_not_available', label: 'Customer Unavailable' },
                { value: 'missed', label: 'Company Missed Work' },
                { value: 'customer_skipped', label: 'Customer Skipped' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(e) => setDccStatusFilter(e.target.value)}
            />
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
                ...staffList.map((s) => ({ value: s.id, label: `${s.fullName || s.full_name || s.staff_name || s.staffName || s.name || 'Staff'} (${s.staffCode || s.staff_code || s.staffId || ''})` })),
              ]}
              onChange={(e) => setDccStaffFilter(e.target.value)}
            />
            <Input
              label="Search"
              placeholder="Vehicle, customer, route…"
              value={dccSearch}
              leadingIcon="search"
              onChange={(e) => setDccSearch(e.target.value)}
            />
          </div>

          <DataTable
            columns={[
              {
                key: 'date',
                label: 'IST Date',
                sortable: true,
                sortValue: (r) => r.job_date || '',
                render: (r) => (
                  <div>
                    <p className="font-semibold text-slate-900">{formatIstDateDisplay(r.job_date, { compact: true })}</p>
                    <p className="text-[11px] text-slate-500">{r.route_name || 'Direct Assignment'}</p>
                  </div>
                ),
              },
              {
                key: 'customer',
                label: 'Vehicle & Customer',
                render: (r) => (
                  <div>
                    <p className="font-semibold text-slate-900">{r.registration_no || '—'}</p>
                    <p className="text-xs text-slate-500">{r.customer_name || '—'}</p>
                    {r.cycle_number ? (
                      <p className="text-[11px] font-medium text-indigo-700">
                        Cycle #{r.cycle_number} · {r.entitlement_consumed_qty ?? 0}/{r.entitlement_purchased_qty ?? 26} ({r.entitlement_status || 'active'})
                      </p>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'staff',
                label: 'Assigned / Actual Staff',
                render: (r) => (
                  <div className="text-xs">
                    <p className="font-medium text-slate-800">{r.staff_name || r.assigned_staff_code || 'Unassigned'}</p>
                    {r.actual_staff_name && r.actual_staff_name !== r.staff_name ? (
                      <p className="text-blue-700">Cover: {r.actual_staff_name}</p>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'status',
                label: 'Operational Status',
                render: (r) => {
                  const cls = classifyDccStatus(r);
                  return <StatusBadge label={cls.label} tone={cls.tone} dot />;
                },
              },
              {
                key: 'proof',
                label: 'Proof / Punch',
                render: (r) => (
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    {r.photo_url ? (
                      <img
                        src={r.photo_url}
                        alt="Cleaning proof"
                        className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                        loading="lazy"
                      />
                    ) : null}
                    <div>
                      <span>{r.photo_url ? 'Photo attached' : 'No photo'}</span>
                      {r.completed_at ? <p className="text-[11px] text-slate-500">{formatIstDateTime(r.completed_at)}</p> : null}
                    </div>
                  </div>
                ),
              },
            ]}
            rows={filteredDcc}
            loading={dccQuery.isLoading}
            error={dccQuery.error?.message}
            onRetry={() => dccQuery.refetch()}
            onRowClick={(r) => {
              setSelectedDcc(r);
              setDccVerifyStatus(classifyDccStatus(r).code === 'customer_skipped' ? 'car_not_available' : classifyDccStatus(r).code);
              setDccVerifyNote(r.notes || '');
            }}
            emptyTitle="No DCC daily jobs found"
            emptyDescription="Adjust the IST date range, route, staff, or click Generate DCC above."
          />
        </Card>
      ) : null}

      {activeTab === 'jobs' ? (
        <Card
          title="Non-DCC Service Jobs"
          subtitle="Car Wash, Solar Cleaning & Detailing visits. Click any job to inspect proofs, reassign, verify, or cancel."
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <Input
              label="Search"
              placeholder="Customer, phone, vehicle, staff…"
              value={jobSearch}
              leadingIcon="search"
              onChange={(e) => setJobSearch(e.target.value)}
            />
            <Select
              label="Service Category"
              value={jobCategoryFilter}
              options={[
                { value: 'all', label: 'All Categories' },
                { value: 'car_wash', label: 'Car Wash' },
                { value: 'solar', label: 'Solar Panel Cleaning' },
                { value: 'detailing', label: 'Detailing' },
              ]}
              onChange={(e) => setJobCategoryFilter(e.target.value)}
            />
            <Select
              label="Job Status / Exception"
              value={jobStatusFilter}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'scheduled', label: 'Work Pending (Scheduled)' },
                { value: 'assigned', label: 'Assigned' },
                { value: 'enrolled', label: 'Enrolled' },
                { value: 'in_progress', label: 'Work In Progress' },
                { value: 'completed', label: 'Awaiting Verification' },
                { value: 'verified', label: 'Work Verified' },
                { value: 'overdue', label: 'Overdue Only' },
                { value: 'unassigned', label: 'Unassigned Only' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
              onChange={(e) => setJobStatusFilter(e.target.value)}
            />
            <Select
              label="Assignment Queue"
              value={jobAssignedFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'assigned', label: 'Assigned Staff' },
                { value: 'unassigned', label: 'Unassigned' },
              ]}
              onChange={(e) => setJobAssignedFilter(e.target.value)}
            />
          </div>

          <DataTable
            columns={[
              {
                key: 'customer',
                label: 'Customer & Asset',
                render: (j) => (
                  <div>
                    <p className="font-semibold text-slate-900">{j.customer_name || '—'}</p>
                    <p className="text-xs text-slate-500">
                      {j.registration_no || (j.panel_count ? `Solar ${j.panel_count} panels` : j.location_label || 'Service Asset')}
                    </p>
                  </div>
                ),
              },
              {
                key: 'service',
                label: 'Category & Date',
                render: (j) => (
                  <div>
                    <p className="font-medium text-slate-900">{j.service_name || j.service_category}</p>
                    <p className="text-xs text-slate-500">
                      {j.scheduled_date ? formatIstDateDisplay(j.scheduled_date, { compact: true }) : 'Unscheduled'} {j.scheduled_time ? `· ${formatIstTime(j.scheduled_time, { includeSeconds: false })}` : ''}
                    </p>
                  </div>
                ),
              },
              {
                key: 'status',
                label: 'Operational Status',
                render: (j) => {
                  const cls = classifyServiceJobStatus(j, todayIst);
                  return (
                    <div className="flex flex-wrap gap-1.5 items-center">
                      <StatusBadge label={cls.label} tone={cls.tone} dot />
                      {cls.isOverdue ? <StatusBadge label="Overdue" tone="danger" /> : null}
                    </div>
                  );
                },
              },
              {
                key: 'staff',
                label: 'Assigned Staff',
                render: (j) =>
                  j.assigned_staff_name ? (
                    <span className="text-xs font-medium text-slate-800">{j.assigned_staff_name}</span>
                  ) : (
                    <StatusBadge label="Unassigned" tone="warning" />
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
            emptyTitle="No matching service jobs"
            emptyDescription="Try clearing category, status, or assignment filters."
          />
        </Card>
      ) : null}

      {activeTab === 'exceptions' ? (
        <div className="space-y-6">
          {migration054Pending ? (
            <NotIntegratedNotice
              title="Carry-Forward Automation Pending Setup"
              description="Automated carry-forward tracking is awaiting setup. Live daily cleaning exceptions and overdue service jobs are shown below."
            />
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card title="Company Missed DCC Work" subtitle="Jobs marked missed — company responsibility for follow-up recovery.">
              <DataTable
                columns={[
                  {
                    key: 'veh',
                    label: 'Vehicle / Customer',
                    render: (r) => (
                      <div>
                        <p className="font-semibold text-slate-900">{r.registration_no || '—'}</p>
                        <p className="text-xs text-slate-500">{r.customer_name}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'date',
                    label: 'IST Date & Staff',
                    render: (r) => (
                      <div className="text-xs">
                        <p>{formatIstDateDisplay(r.job_date, { compact: true })}</p>
                        <p className="text-slate-500">{r.staff_name || 'Unassigned'}</p>
                      </div>
                    ),
                  },
                ]}
                rows={dccExceptionsMissed}
                loading={dccQuery.isLoading}
                onRowClick={(r) => setSelectedDcc(r)}
                emptyTitle="Zero company-missed DCC jobs"
                emptyDescription="No missed work in the selected IST date window."
              />
            </Card>

            <Card title="Customer Unavailable (Car Not Present)" subtitle="Customer exceptions — kept strictly separate from company-missed work.">
              <DataTable
                columns={[
                  {
                    key: 'veh',
                    label: 'Vehicle / Customer',
                    render: (r) => (
                      <div>
                        <p className="font-semibold text-slate-900">{r.registration_no || '—'}</p>
                        <p className="text-xs text-slate-500">{r.customer_name}</p>
                      </div>
                    ),
                  },
                  {
                    key: 'date',
                    label: 'IST Date & Notes',
                    render: (r) => (
                      <div className="text-xs">
                        <p>{formatIstDateDisplay(r.job_date, { compact: true })}</p>
                        <p className="text-slate-500">{r.notes || 'Car unavailable'}</p>
                      </div>
                    ),
                  },
                ]}
                rows={dccExceptionsUnavailable}
                loading={dccQuery.isLoading}
                onRowClick={(r) => setSelectedDcc(r)}
                emptyTitle="Zero customer-unavailable exceptions"
                emptyDescription="No car-not-available exceptions in this date window."
              />
            </Card>
          </div>

          <Card title="Overdue Non-DCC Service Jobs" subtitle={`Non-terminal visits scheduled strictly before ${formatIstDateDisplay(todayIst)} (IST).`}>
            <DataTable
              columns={[
                {
                  key: 'cust',
                  label: 'Customer & Service',
                  render: (j) => (
                    <div>
                      <p className="font-semibold text-slate-900">{j.customer_name}</p>
                      <p className="text-xs text-slate-500">{j.service_name || j.service_category}</p>
                    </div>
                  ),
                },
                {
                  key: 'sched',
                  label: 'Scheduled Date',
                  render: (j) => <StatusBadge label={`Due ${formatIstDateDisplay(j.scheduled_date, { compact: true })}`} tone="danger" />,
                },
                {
                  key: 'status',
                  label: 'Current State',
                  render: (j) => <StatusBadge label={j.status} tone={statusToneFor(j.status)} />,
                },
                {
                  key: 'staff',
                  label: 'Staff',
                  render: (j) => <span className="text-xs text-slate-700">{j.assigned_staff_name || 'Unassigned'}</span>,
                },
              ]}
              rows={overdueServiceJobs}
              loading={jobsQuery.isLoading}
              onRowClick={(j) => setSelectedJob(j)}
              emptyTitle="No overdue service jobs"
              emptyDescription="All non-DCC jobs scheduled before today are completed, verified, or cancelled."
            />
          </Card>
        </div>
      ) : null}

      {activeTab === 'routes' ? (
        <div className="space-y-6">
          {routesQuery.isError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-3">
              <span>Failed to load active DCC routes: {routesQuery.error?.message || 'API error'}</span>
              <Button size="sm" variant="secondary" onClick={() => routesQuery.refetch()}>
                Retry
              </Button>
            </div>
          ) : null}

          <Card
            title="DCC Routes & Temporary Cover"
            subtitle="Read-only active cleaning routes and temporary staff cover windows."
            actions={
              canSubstitute ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon="swap_horiz"
                  onClick={() => {
                    setCoverForm({
                      routeId: routes[0]?.id || '',
                      coverStaffId: '',
                      startDate: todayIst,
                      endDate: todayIst,
                      reason: '',
                    });
                    setCoverModalOpen(true);
                  }}
                >
                  Assign Temp Cover
                </Button>
              ) : null
            }
          >
            <DataTable
              columns={[
                {
                  key: 'name',
                  label: 'Route',
                  render: (r) => (
                    <div>
                      <p className="font-semibold text-slate-900">{r.name}</p>
                      <p className="text-xs text-slate-500">{r.area || 'No operational area specified'}</p>
                    </div>
                  ),
                },
                {
                  key: 'staff',
                  label: 'Primary Cleaner',
                  render: (r) => (
                    <span className="text-xs font-medium text-slate-800">
                      {r.staff_name ? `${r.staff_name}${r.staff_code ? ` (${r.staff_code})` : ''}` : 'Unassigned'}
                    </span>
                  ),
                },
                {
                  key: 'active_cover',
                  label: 'Active Cover',
                  render: (r) =>
                    r.active_cover?.cover_staff_name ? (
                      <div>
                        <StatusBadge label={r.active_cover.cover_staff_name} tone="info" dot />
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {formatIstDateDisplay(r.active_cover.start_date, { compact: true })} → {formatIstDateDisplay(r.active_cover.end_date, { compact: true })}
                        </p>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    ),
                },
                {
                  key: 'stops',
                  label: 'Active Stops',
                  render: (r) => <span className="font-semibold tabular-nums">{r.stop_count ?? r.active_stops_count ?? '—'}</span>,
                },
                {
                  key: 'status',
                  label: 'Status',
                  render: (r) => <StatusBadge label={r.is_active === false ? 'Inactive' : 'Active'} tone={r.is_active === false ? 'neutral' : 'success'} />,
                },
              ]}
              rows={routes}
              loading={routesQuery.isLoading}
              emptyTitle={routesQuery.isError ? 'Unable to load DCC routes' : 'No DCC routes configured'}
            />
          </Card>

          <Card title="Active Temporary Route Cover Windows" subtitle="Replaces primary staff automatically on today's `auto_generated` DCC jobs.">
            <DataTable
              columns={[
                {
                  key: 'cover',
                  label: 'Cover Staff',
                  render: (a) => (
                    <div>
                      <p className="font-semibold text-slate-900">{a.cover_staff_name}</p>
                      <p className="text-xs text-slate-500">Replacing {a.original_staff_name || 'Unassigned'}</p>
                    </div>
                  ),
                },
                {
                  key: 'dates',
                  label: 'IST Dates',
                  render: (a) => (
                    <span className="text-xs">
                      {formatIstDateDisplay(a.start_date, { compact: true })} → {formatIstDateDisplay(a.end_date, { compact: true })}
                    </span>
                  ),
                },
                {
                  key: 'reason',
                  label: 'Reason',
                  render: (a) => <span className="text-xs text-slate-600">{a.reason || '—'}</span>,
                },
                {
                  key: 'end',
                  label: 'Action',
                  render: (a) =>
                    canSubstitute ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={endTempCoverMutation.isPending}
                        onClick={() => endTempCoverMutation.mutate({ assignmentId: a.id })}
                      >
                        End Cover
                      </Button>
                    ) : null,
                },
              ]}
              rows={tempCovers}
              loading={tempCoversQuery.isLoading}
              emptyTitle="No active temporary route cover"
            />
          </Card>

          <Card
            title="Route Management"
            subtitle="Manage permanent DCC routes, staff assignments, vehicle stops and route sequencing."
            actions={
              <Link href="/routes">
                <Button size="sm" variant="secondary" icon="alt_route">
                  Manage Routes &amp; Unassigned Queue →
                </Button>
              </Link>
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              {unassignedDccQuery.isError ? (
                <div className="flex items-center gap-2 text-xs text-red-700">
                  <span>Failed to check unassigned vehicles: {unassignedDccQuery.error?.message || 'API error'}</span>
                  <Button size="sm" variant="secondary" onClick={() => unassignedDccQuery.refetch()}>
                    Retry
                  </Button>
                </div>
              ) : unassignedDccQuery.isLoading ? (
                <span className="text-xs text-slate-500">Checking unassigned DCC vehicles…</span>
              ) : unassignedCount > 0 ? (
                <StatusBadge
                  label={`${unassignedCount} Unassigned Vehicle${unassignedCount === 1 ? '' : 's'}`}
                  tone="warning"
                  dot
                />
              ) : (
                <StatusBadge label="All DCC vehicles mapped" tone="success" dot />
              )}
              <span className="text-xs text-slate-500">
                Permanent route &amp; stop editing is managed exclusively in Route Planning.
              </span>
            </div>
          </Card>
        </div>
      ) : null}

      {/* DCC Detail & Admin Verification Drawer */}
      <Drawer
        open={Boolean(selectedDcc)}
        onClose={() => setSelectedDcc(null)}
        title={selectedDcc ? `DCC Job · ${selectedDcc.registration_no || ''}` : 'DCC Details'}
        subtitle={selectedDcc ? `${selectedDcc.customer_name} · ${formatIstDateDisplay(selectedDcc.job_date)}` : ''}
      >
        {selectedDcc ? (
          <div className="space-y-4 text-sm">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-xs text-slate-500">Current Operational Classification</p>
                <div className="mt-1">
                  <StatusBadge label={classifyDccStatus(selectedDcc).label} tone={classifyDccStatus(selectedDcc).tone} dot />
                </div>
              </div>
              <div className="text-right text-xs text-slate-600">
                <p>Route: <strong>{selectedDcc.route_name || '—'}</strong></p>
                <p>Staff: <strong>{selectedDcc.staff_name || '—'}</strong></p>
              </div>
            </div>

            {selectedDcc.photo_url ? (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Work Photo</p>
                <img
                  src={selectedDcc.photo_url}
                  alt="DCC punch verification"
                  className="w-full max-h-64 object-cover rounded-xl border border-slate-200"
                />
              </div>
            ) : null}

            <div className="p-3 rounded-xl border border-slate-200 text-xs space-y-1">
              <p>Completed At: <strong>{formatIstDateTime(selectedDcc.completed_at)}</strong></p>
              <p>GPS Verified: <strong>{selectedDcc.gps_verified === true ? 'Verified' : selectedDcc.gps_verified === false ? 'Outside Radius' : 'Not recorded'}</strong></p>
              {selectedDcc.notes ? <p>Notes: <em>{selectedDcc.notes}</em></p> : null}
            </div>

            {canVerifyWork ? (
              <div className="p-4 rounded-xl border border-slate-200 space-y-3 bg-white">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">Supervisor / Admin Status Decision</p>
                <Select
                  label="Distinct Outcome"
                  value={dccVerifyStatus}
                  options={[
                    { value: 'completed', label: 'Work Completed' },
                    { value: 'car_not_available', label: 'Customer Unavailable (Car Not Present)' },
                    { value: 'customer_skipped', label: 'Customer Skipped' },
                    { value: 'missed', label: 'Company Missed Work' },
                    { value: 'cancelled', label: 'Cancelled' },
                    { value: 'auto_generated', label: 'Reset to Pending (Auto-Generated)' },
                  ]}
                  onChange={(e) => setDccVerifyStatus(e.target.value)}
                />
                <Textarea
                  label="Mandatory Override / Verification Reason"
                  required
                  placeholder="Required reason explaining why Admin/Supervisor is setting this outcome…"
                  value={dccVerifyNote}
                  onChange={(e) => setDccVerifyNote(e.target.value)}
                />
                <Button
                  variant="primary"
                  loading={updateDccStatusMutation.isPending}
                  onClick={() => {
                    if (!dccVerifyNote.trim()) {
                      return toast.error('A mandatory reason is required for Admin DCC status overrides.');
                    }
                    updateDccStatusMutation.mutate({
                      reportId: selectedDcc.id,
                      status: dccVerifyStatus,
                      reason: dccVerifyNote.trim(),
                    });
                  }}
                >
                  Apply Verified Outcome
                </Button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Your role does not carry `ops.work.verify` permission.</p>
            )}
          </div>
        ) : null}
      </Drawer>

      {/* Service Job Detail Drawer */}
      <Drawer
        open={Boolean(selectedJob)}
        onClose={() => setSelectedJob(null)}
        title={selectedJob ? `${selectedJob.service_name || selectedJob.service_category} · ${selectedJob.customer_name}` : 'Job Details'}
        subtitle={selectedJob ? `${selectedJob.scheduled_date ? formatIstDateDisplay(selectedJob.scheduled_date) : 'Unscheduled'} · ${selectedJob.id}` : ''}
        footer={
          selectedJob ? (
            <div className="flex flex-wrap justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {canAssignWork && !['cancelled', 'verified'].includes(selectedJob.status) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setAssignModalJob(selectedJob);
                      setAssignStaffId(selectedJob.assigned_staff_id || '');
                    }}
                  >
                    {selectedJob.assigned_staff_id ? 'Reassign Staff' : 'Assign Staff'}
                  </Button>
                ) : null}
                {canVerifyWork && selectedJob.status === 'completed' ? (
                  <Button
                    size="sm"
                    variant="primary"
                    icon="verified"
                    loading={verifyJobMutation.isPending}
                    onClick={() => verifyJobMutation.mutate({ jobId: selectedJob.id, notes: verifyNotes || undefined })}
                  >
                    Verify Completed Work
                  </Button>
                ) : null}
                {(canVerifyWork || canManageBookings) && !['completed', 'verified', 'cancelled'].includes(selectedJob.status) ? (
                  <Button
                    size="sm"
                    variant="tonal"
                    icon="fact_check"
                    onClick={() => {
                      setManualModalJob(selectedJob);
                      setManualStaffId(selectedJob.assigned_staff_id || '');
                      setManualReason('');
                      setManualNotes('');
                      setManualCustConfirmed(false);
                    }}
                  >
                    Manual Complete (Override)
                  </Button>
                ) : null}
                {canVerifyWork && ['completed', 'verified'].includes(selectedJob.status) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="replay"
                    onClick={() => {
                      setReopenModalJob(selectedJob);
                      setReopenReason('');
                    }}
                  >
                    Reopen Job
                  </Button>
                ) : null}
              </div>
              {canManageBookings && !['verified', 'cancelled'].includes(selectedJob.status) ? (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setCancelModalJob(selectedJob);
                    setCancelReason('');
                  }}
                >
                  Cancel Job
                </Button>
              ) : null}
            </div>
          ) : null
        }
      >
        {selectedJob ? (
          <div className="space-y-4 text-sm">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-xs text-slate-500">Operational Status</p>
                <div className="mt-1 flex items-center gap-1.5">
                  <StatusBadge
                    label={classifyServiceJobStatus(selectedJob, todayIst).label}
                    tone={classifyServiceJobStatus(selectedJob, todayIst).tone}
                    dot
                  />
                  {classifyServiceJobStatus(selectedJob, todayIst).isOverdue ? (
                    <StatusBadge label="Overdue" tone="danger" />
                  ) : null}
                </div>
              </div>
              <div className="text-right text-xs text-slate-600">
                <p>Staff: <strong>{selectedJob.assigned_staff_name || 'Unassigned'}</strong></p>
                <p>Time: <strong>{selectedJob.scheduled_time || 'Flexible'}</strong></p>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-slate-200 text-xs space-y-1">
              <p>Customer: <strong>{selectedJob.customer_name}</strong> ({selectedJob.customer_phone || '—'})</p>
              <p>Address: <strong>{selectedJob.location_label || '—'}</strong> — {selectedJob.address_text || '—'}</p>
              <p>
                Asset:{' '}
                <strong>
                  {selectedJob.registration_no || (selectedJob.panel_count ? `Solar ${selectedJob.panel_count} panels` : 'Service asset')}
                </strong>
              </p>
              {selectedJob.notes ? <p className="italic pt-1">Notes: {selectedJob.notes}</p> : null}
            </div>

            {selectedJob.before_photo_url || selectedJob.after_photo_url ? (
              <div className="grid grid-cols-2 gap-3">
                {selectedJob.before_photo_url ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-1">Before Photo</p>
                    <img src={selectedJob.before_photo_url} alt="Before work" className="w-full h-36 object-cover rounded-xl border border-slate-200" />
                  </div>
                ) : null}
                {selectedJob.after_photo_url ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-1">After Photo</p>
                    <img src={selectedJob.after_photo_url} alt="After work" className="w-full h-36 object-cover rounded-xl border border-slate-200" />
                  </div>
                ) : null}
              </div>
            ) : null}

            {canVerifyWork && selectedJob.status === 'completed' ? (
              <Textarea
                label="Verification Remarks (Optional)"
                placeholder="Quality / checklist remarks before marking verified…"
                value={verifyNotes}
                onChange={(e) => setVerifyNotes(e.target.value)}
              />
            ) : null}
          </div>
        ) : null}
      </Drawer>

      {/* Assign / Reassign Modal */}
      <Dialog
        open={Boolean(assignModalJob)}
        onClose={() => setAssignModalJob(null)}
        title={assignModalJob?.assigned_staff_id ? 'Reassign Service Job' : 'Assign Service Job'}
        subtitle={assignModalJob ? `${assignModalJob.customer_name} · ${assignModalJob.service_name || assignModalJob.service_category}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssignModalJob(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={assignOrReassignMutation.isPending}
              onClick={() => {
                if (!assignStaffId) return toast.error('Select a capable staff member');
                assignOrReassignMutation.mutate({ job: assignModalJob, staffId: assignStaffId });
              }}
            >
              Confirm Staff
            </Button>
          </>
        }
      >
        <Select
          label="Capable Active Staff"
          value={assignStaffId}
          options={[
            { value: '', label: 'Select staff…' },
            ...staffList
              .filter((s) => staffMatchesJobCategory(s, assignModalJob?.service_category))
              .map((s) => ({ value: s.id, label: `${s.fullName || s.full_name || s.staff_name || s.staffName || s.name || 'Staff'} (${s.staffCode || s.staff_code || s.staffId || ''})` })),
          ]}
          onChange={(e) => setAssignStaffId(e.target.value)}
        />
      </Dialog>

      {/* Cancel Service Job Modal */}
      <Dialog
        open={Boolean(cancelModalJob)}
        onClose={() => setCancelModalJob(null)}
        title="Cancel Service Job"
        subtitle={cancelModalJob ? `${cancelModalJob.customer_name} · ${cancelModalJob.service_name || cancelModalJob.service_category}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelModalJob(null)}>Keep Job</Button>
            <Button
              variant="danger"
              loading={cancelJobMutation.isPending}
              onClick={() => {
                if (!cancelReason.trim()) return toast.error('Cancellation reason is required');
                cancelJobMutation.mutate({ jobId: cancelModalJob.id, reason: cancelReason.trim() });
              }}
            >
              Confirm Cancellation
            </Button>
          </>
        }
      >
        <Input
          label="Mandatory Cancellation Reason"
          required
          value={cancelReason}
          placeholder="e.g. Customer unavailable / requested cancellation"
          onChange={(e) => setCancelReason(e.target.value)}
        />
      </Dialog>

      {/* Admin Manual Completion Override Modal (GAP-012) */}
      <Dialog
        open={Boolean(manualModalJob)}
        onClose={() => setManualModalJob(null)}
        title="Admin Manual Job Completion Override"
        subtitle={manualModalJob ? `${manualModalJob.customer_name} · ${manualModalJob.service_name || manualModalJob.service_category}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setManualModalJob(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={manualCompleteMutation.isPending}
              onClick={() => {
                if (!manualReason.trim()) return toast.error('Override reason is mandatory');
                manualCompleteMutation.mutate({
                  jobId: manualModalJob.id,
                  staffId: manualStaffId || undefined,
                  reason: manualReason.trim(),
                  notes: manualNotes.trim() || undefined,
                  customerConfirmed: manualCustConfirmed,
                });
              }}
            >
              Confirm Override Completion
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select
            label="Actual Performer Staff"
            value={manualStaffId}
            options={[
              { value: '', label: 'Keep currently assigned staff…' },
              ...staffList
                .filter((s) => staffMatchesJobCategory(s, manualModalJob?.service_category))
                .map((s) => ({ value: s.id, label: `${s.fullName || s.full_name || s.staff_name || s.staffName || s.name || 'Staff'} (${s.staffCode || s.staff_code || s.staffId || ''})` })),
            ]}
            onChange={(e) => setManualStaffId(e.target.value)}
          />
          <Textarea
            label="Mandatory Override Reason"
            required
            placeholder="e.g. Staff phone dead on site; verified completion directly with customer"
            value={manualReason}
            onChange={(e) => setManualReason(e.target.value)}
          />
          <Textarea
            label="Completion Notes (Optional)"
            placeholder="Additional work notes or reference…"
            value={manualNotes}
            onChange={(e) => setManualNotes(e.target.value)}
          />
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={manualCustConfirmed}
              onChange={(e) => setManualCustConfirmed(e.target.checked)}
            />
            Customer verbal/WhatsApp confirmation obtained
          </label>
        </div>
      </Dialog>

      {/* Reopen Job Modal (GAP-012) */}
      <Dialog
        open={Boolean(reopenModalJob)}
        onClose={() => setReopenModalJob(null)}
        title="Reopen Service Job"
        subtitle={reopenModalJob ? `${reopenModalJob.customer_name} · Reverts job to scheduled and restores reserved credit` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setReopenModalJob(null)}>Cancel</Button>
            <Button
              variant="danger"
              loading={reopenJobMutation.isPending}
              onClick={() => {
                if (!reopenReason.trim()) return toast.error('Reopen reason is mandatory');
                reopenJobMutation.mutate({ jobId: reopenModalJob.id, reason: reopenReason.trim() });
              }}
            >
              Confirm Reopen
            </Button>
          </>
        }
      >
        <Textarea
          label="Mandatory Reopen Reason"
          required
          placeholder="Explain why this completed/verified job is being reopened…"
          value={reopenReason}
          onChange={(e) => setReopenReason(e.target.value)}
        />
      </Dialog>

      {/* Assign Temporary Route Cover Modal */}
      <Dialog
        open={coverModalOpen}
        onClose={() => setCoverModalOpen(false)}
        title="Assign Temporary Route Cover"
        subtitle="Automatically covers pending `auto_generated` DCC jobs on matching dates."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCoverModalOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={createTempCoverMutation.isPending}
              onClick={() => {
                if (!coverForm.routeId || !coverForm.coverStaffId) return toast.error('Route and cover staff are required');
                createTempCoverMutation.mutate(coverForm);
              }}
            >
              Save Route Cover
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select
            label="DCC Route"
            value={coverForm.routeId}
            options={[{ value: '', label: 'Select route…' }, ...routes.map((r) => ({ value: r.id, label: r.name }))]}
            onChange={(e) => setCoverForm((f) => ({ ...f, routeId: e.target.value }))}
          />
          <Select
            label="Cover Staff (DCC-Capable)"
            value={coverForm.coverStaffId}
            options={[
              { value: '', label: 'Select DCC staff…' },
              ...staffList
                .filter((s) => staffMatchesJobCategory(s, 'dcc'))
                .map((s) => ({ value: s.id, label: `${s.fullName || s.full_name || s.staff_name || s.staffName || s.name || 'Staff'} (${s.staffCode || s.staff_code || s.staffId || ''})` })),
            ]}
            onChange={(e) => setCoverForm((f) => ({ ...f, coverStaffId: e.target.value }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Start Date (IST)"
              value={coverForm.startDate}
              clearable={false}
              onChange={(val) => setCoverForm((f) => ({ ...f, startDate: val }))}
            />
            <DatePicker
              label="End Date (IST)"
              value={coverForm.endDate}
              minDate={coverForm.startDate}
              clearable={false}
              onChange={(val) => setCoverForm((f) => ({ ...f, endDate: val }))}
            />
          </div>
          <Input
            label="Reason"
            value={coverForm.reason}
            onChange={(e) => setCoverForm((f) => ({ ...f, reason: e.target.value }))}
          />
        </div>
      </Dialog>
    </div>
  );
}

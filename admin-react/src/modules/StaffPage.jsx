import React, { Suspense, lazy, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import {
  restRequest,
  formatIstDate,
  formatIstDateTime,
  extractIstDate,
} from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';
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
  LoadingState,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui';
import {
  DatabaseUnavailableCard,
} from '../components/OperationalStatePanel';
import { CompactKpiStrip } from '../components/CompactKpiStrip';
import {
  StaffCollectionsHeldPanel,
  StaffPerformancePanel,
  StaffSalaryAndAdvancesPanel,
} from './Staff360Panels';
import { StaffDevicesPanel } from './StaffDevicesPanel';

const PhotoCropDialog = lazy(() =>
  import('../components/PhotoCropDialog').then((m) => ({ default: m.PhotoCropDialog }))
);
const StaffFormDialog = lazy(() => import('./StaffFormDialog'));
const StaffKycDocumentsTab = lazy(() =>
  import('./StaffKycPanel').then((m) => ({ default: m.StaffKycDocumentsTab }))
);
const WorkforceRosterTrainingTab = lazy(() => import('./WorkforceRosterTrainingTab'));
const AttendanceVerificationPanel = lazy(() =>
  import('./AttendanceVerificationPanel').then((m) => ({ default: m.AttendanceVerificationPanel }))
);
const MonthlyAttendanceReportPanel = lazy(() =>
  import('./MonthlyAttendanceReportPanel').then((m) => ({ default: m.MonthlyAttendanceReportPanel }))
);

function attendanceTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'present' || s === 'verified') return 'success';
  if (s === 'late' || s === 'half_day' || s === 'pending' || s === 'exception' || s === 'overridden') return 'warning';
  if (s === 'absent' || s === 'rejected') return 'danger';
  if (s === 'leave' || s === 'on_leave' || s === 'weekly_off') return 'info';
  return 'neutral';
}

function normalizeCapabilities(staff) {
  const raw = staff?.capabilities || staff?.serviceCapabilities || staff?.skills || [];
  if (Array.isArray(raw)) {
    return raw.map((c) => String(c || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw.split(',').map((c) => c.trim()).filter(Boolean);
  }
  const derived = [];
  if (staff?.can_dcc) derived.push('daily_car_cleaning');
  if (staff?.can_car_wash) derived.push('car_washing');
  if (staff?.can_solar) derived.push('solar_cleaning');
  if (staff?.can_detailing) derived.push('detailing');
  return derived;
}

function isStaffActive(staff) {
  const val = staff?.active ?? staff?.isActive ?? staff?.is_active ?? staff?.status;
  if (typeof val === 'boolean') return val;
  const str = String(val || '').toLowerCase().trim();
  return str === 'yes' || str === 'true' || str === 'active' || str === '1';
}

export function maskPhoneNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '—';
  return `•••••${digits.slice(-4)}`;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function StaffScheduleSummaryCard({ staffId }) {
  const assignQuery = useQuery({
    queryKey: ['staff-profile-shift-assign', staffId],
    queryFn: () => restRequest(`/api/v1/workforce/shift-assignments?staffId=${encodeURIComponent(staffId)}`),
    enabled: Boolean(staffId),
    staleTime: 30_000,
  });
  const woQuery = useQuery({
    queryKey: ['staff-profile-weekly-off', staffId],
    queryFn: () => restRequest(`/api/v1/workforce/weekly-off-roster?staffId=${encodeURIComponent(staffId)}`),
    enabled: Boolean(staffId),
    staleTime: 30_000,
  });

  const assignments = assignQuery.data?.assignments || [];
  const todayIst = formatIstDate();
  const activeAssign =
    assignments.find((a) => a.isActive && a.assignmentType === 'temporary' && a.effectiveFrom <= todayIst && (!a.effectiveTo || a.effectiveTo >= todayIst)) ||
    assignments.find((a) => a.isActive && a.effectiveFrom <= todayIst && (!a.effectiveTo || a.effectiveTo >= todayIst)) ||
    assignments[0] ||
    null;

  const roster = woQuery.data?.roster || [];
  const activeWo = roster.find((w) => !w.effective_to || String(w.effective_to).slice(0, 10) >= todayIst) || roster[0] || null;
  const woLabel = activeWo && Array.isArray(activeWo.weekly_off_days) && activeWo.weekly_off_days.length > 0
    ? activeWo.weekly_off_days.map((d) => WEEKDAY_NAMES[Number(d)] || d).join(', ')
    : 'Not configured';

  return (
    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 col-span-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] text-slate-500 uppercase font-semibold">Authoritative Shift &amp; Weekly Off</div>
        <StatusBadge
          label={activeAssign ? (activeAssign.assignmentType === 'temporary' ? 'Temporary Shift' : 'Shift Assigned') : 'No Shift Assigned'}
          tone={activeAssign ? (activeAssign.assignmentType === 'temporary' ? 'warning' : 'success') : 'danger'}
        />
      </div>
      {assignQuery.isLoading || woQuery.isLoading ? (
        <div className="text-xs text-slate-500">Loading schedule...</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div>
            <span className="text-slate-500">Assigned Shift:</span>{' '}
            {activeAssign ? (
              <strong className="text-slate-900">
                {activeAssign.shiftName} ({activeAssign.startTime}–{activeAssign.endTime} IST) · from {formatIstDateDisplay(activeAssign.effectiveFrom, { compact: true })}
              </strong>
            ) : (
              <strong className="text-rose-700">Not assigned — configure in Workforce → Shifts &amp; Schedule</strong>
            )}
          </div>
          <div>
            <span className="text-slate-500">Weekly Off Schedule:</span>{' '}
            <strong className="text-slate-900">{woLabel}</strong>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Strips any sensitive fields defensively before rendering staff details.
 * PIN hashes, tokens, secrets, and raw KYC numbers are never displayed.
 */
export function maskSensitiveStaffView(staff = {}) {
  const kycFiles = staff.kycFiles && typeof staff.kycFiles === 'object' ? staff.kycFiles : {};
  const hasAnyKyc = Boolean(
    staff.hasKyc ||
    staff.aadharMasked ||
    staff.panMasked ||
    staff.drivingLicenseMasked ||
    Object.values(kycFiles).some(Boolean)
  );
  return {
    id: staff.id || staff.staffId || staff.staffCode || '',
    dbId: staff.dbId || null,
    staffCode: staff.staffCode || staff.staff_code || '',
    name: staff.name || staff.fullName || 'Unnamed Staff',
    phone: staff.phone || '',
    phoneMasked: maskPhoneNumber(staff.phone),
    role: staff.role || staff.designationName || staff.designation || staff.designationId || staff.designationCode || 'cleaner',
    designationId: staff.designationId || staff.designation_id || 'cleaner',
    designationName: staff.designationName || 'Cleaner',
    isSupervisory: Boolean(staff.isSupervisory),
    active: isStaffActive(staff),
    hasPin: Boolean(staff.hasPin),
    isLocked: Boolean(staff.isLocked),
    failedAttempts: Number(staff.failedAttempts || 0),
    hasActiveSession: Boolean(staff.hasActiveSession),
    activeDeviceId: staff.activeDeviceId || null,
    capabilities: normalizeCapabilities(staff),
    can_dcc: Boolean(staff.can_dcc),
    can_car_wash: Boolean(staff.can_car_wash),
    can_solar: Boolean(staff.can_solar),
    can_detailing: Boolean(staff.can_detailing),
    businessUnitId: staff.businessUnitId || staff.business_unit_id || '',
    businessUnitName: staff.businessUnitName || '',
    cityId: staff.cityId || staff.city_id || '',
    cityName: staff.cityName || '',
    zoneId: staff.zoneId || staff.zone_id || '',
    zoneName: staff.zoneName || '',
    teamId: staff.teamId || staff.team_id || '',
    teamName: staff.teamName || staff.team_name || '',
    reportsToId: staff.reportsToId || staff.reports_to_id || '',
    reportsToName: staff.reportsToName || '',
    reportsToCode: staff.reportsToCode || '',
    routeName: staff.routeName || staff.assignedRoute || '',
    dateOfJoining: staff.dateOfJoining || '',
    salary: staff.salary !== undefined && staff.salary !== null && staff.salary !== '' ? Number(staff.salary) : null,
    address: staff.address || '',
    employmentType: staff.employmentType || 'full_time',
    employmentStatus: staff.employmentStatus || (isStaffActive(staff) ? 'active' : 'inactive'),
    emergencyContactName: staff.emergencyContactName || '',
    emergencyContactPhone: staff.emergencyContactPhone || '',
    emergencyContactRelation: staff.emergencyContactRelation || '',
    aadharMasked: staff.aadharMasked || '',
    panMasked: staff.panMasked || '',
    drivingLicenseMasked: staff.drivingLicenseMasked || '',
    kycFiles,
    kycStatus: staff.kycSummary?.status || staff.kycStatus || (hasAnyKyc ? 'On file (masked)' : 'Not provided'),
    availability: staff.availability || (isStaffActive(staff) ? 'Available' : 'Inactive'),
  };
}

export default function StaffPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canManageStaff = hasPermission('staff.manage');
  const canResetPin = hasPermission('staff.pin.reset');
  const canViewKyc = hasPermission('workforce.staff.kyc.read');
  const canTransferStaff = hasPermission('workforce.staff.transfer');
  const canVerifyOnly = hasPermission(['workforce.attendance.verify', 'ops.attendance.manage']);
  const canOverrideAttendance = hasPermission(['workforce.attendance.override', 'ops.attendance.manage']);
  const canVerifyAttendance = canVerifyOnly || canOverrideAttendance;
  const canApproveLeave = hasPermission('workforce.leave.approve');
  const canViewPayroll = hasPermission('workforce.payroll.view');
  const canViewFinance = hasPermission('finance.ar.view');

  const todayIst = formatIstDate();
  const initialStaffSearch = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialStaffDate = initialStaffSearch?.get('date');
  const initialValidDate = initialStaffDate && /^\d{4}-\d{2}-\d{2}$/.test(initialStaffDate) ? initialStaffDate : todayIst;
  const initialGeofence = initialStaffSearch?.get('geofence') || 'all';
  const [activeTab, setActiveTab] = useState(() => {
    const raw = initialStaffSearch?.get('tab') || '';
    if (raw === 'attendance') return 'attendance';
    if (raw === 'schedule' || raw === 'leave' || raw === 'roster_training') return 'schedule';
    if (raw === 'dispatch' || raw === 'workforce_ops') return 'dispatch';
    if (raw === 'routes') return 'routes';
    return 'directory';
  });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [capabilityFilter, setCapabilityFilter] = useState('all');

  const [attStartDate, setAttStartDate] = useState(initialValidDate);
  const [attEndDate, setAttEndDate] = useState(initialValidDate);
  const [attStaffId, setAttStaffId] = useState('all');
  const [attGeofence, setAttGeofence] = useState(initialGeofence);

  const [rawSelectedStaff, setSelectedStaff] = useState(null);
  const [detailTab, setDetailTab] = useState('overview');
  const [uploadingKycDocKey, setUploadingKycDocKey] = useState(null);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);

  // Leave Requests state
  const [submittedLeaves, setSubmittedLeaves] = useState([]);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    staffId: '',
    leaveTypeCode: 'CL',
    startDate: todayIst,
    endDate: todayIst,
    reason: '',
  });
  const [attendanceSubView, setAttendanceSubView] = useState('daily');
  const [reviewLeaveTarget, setReviewLeaveTarget] = useState(null);
  const [reviewLeaveDecision, setReviewLeaveDecision] = useState('approved');
  const [reviewLeaveNote, setReviewLeaveNote] = useState('');

  // Add / Edit / Reset PIN / Confirm Deactivate dialogs
  const [formModal, setFormModal] = useState({ open: false, mode: 'add', staff: null });
  const [pinModalStaff, setPinModalStaff] = useState(null);
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [deactivateTarget, setDeactivateTarget] = useState(null);

  // Staff Transfer & KYC state
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferForm, setTransferForm] = useState({
    toBusinessUnitId: '',
    toCityId: '',
    toZoneId: '',
    toDesignationCode: '',
    effectiveDate: todayIst,
    reason: 'Operational transfer',
  });

  // --- Staff Directory ---
  const staffQuery = useQuery({
    queryKey: ['admin-staff-list'],
    queryFn: () => restRequest('/api/v1/workforce/staff'),
  });

  const staffPersistenceMode = staffQuery.data?.persistenceMode || (staffQuery.isError ? 'unavailable' : 'postgresql');

  const staffRows = useMemo(() => {
    const raw = staffQuery.data?.staff || staffQuery.data?.staffList || (Array.isArray(staffQuery.data) ? staffQuery.data : []);
    return raw.map(maskSensitiveStaffView);
  }, [staffQuery.data]);

  const selectedStaff = useMemo(() => {
    if (!rawSelectedStaff) return null;
    return (
      staffRows.find(
        (r) =>
          (r.dbId && rawSelectedStaff.dbId && String(r.dbId) === String(rawSelectedStaff.dbId)) ||
          (r.staffCode && rawSelectedStaff.staffCode && String(r.staffCode) === String(rawSelectedStaff.staffCode)) ||
          String(r.id) === String(rawSelectedStaff.id)
      ) || rawSelectedStaff
    );
  }, [rawSelectedStaff, staffRows]);

  const allCapabilities = useMemo(() => {
    const set = new Set();
    staffRows.forEach((s) => s.capabilities.forEach((c) => set.add(c)));
    return Array.from(set).sort();
  }, [staffRows]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffRows.filter((s) => {
      if (statusFilter === 'active' && !s.active) return false;
      if (statusFilter === 'inactive' && s.active) return false;
      if (capabilityFilter !== 'all' && !s.capabilities.includes(capabilityFilter)) return false;
      if (q) {
        const hay = `${s.name} ${s.staffCode} ${s.role} ${s.cityName} ${s.zoneName} ${s.routeName} ${s.teamName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [staffRows, search, statusFilter, capabilityFilter]);

  // --- Attendance ---
  const attendanceQuery = useQuery({
    queryKey: ['admin-staff-attendance', attStartDate, attEndDate, attStaffId, attGeofence],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (attStartDate) qs.set('startDate', attStartDate);
      if (attEndDate) qs.set('endDate', attEndDate);
      if (attStaffId && attStaffId !== 'all') qs.set('staffId', attStaffId);
      if (attGeofence && attGeofence !== 'all') qs.set('geofence', attGeofence);
      const qStr = qs.toString();
      return restRequest(`/api/v1/workforce/attendance${qStr ? `?${qStr}` : ''}`);
    },
    enabled: activeTab === 'attendance' || activeTab === 'directory',
  });

  const attendanceRows = useMemo(() => {
    const d = attendanceQuery.data;
    if (Array.isArray(d?.logs)) return d.logs;
    if (Array.isArray(d?.records)) return d.records;
    if (Array.isArray(d?.attendance)) return d.attendance;
    if (Array.isArray(d?.rows)) return d.rows;
    return [];
  }, [attendanceQuery.data]);

  const exceptionRows = useMemo(
    () =>
      attendanceRows.filter((r) => {
        const st = String(r.status || '').toLowerCase();
        const ver = String(r.verificationStatus || r.verification_status || '').toLowerCase();
        const inGf = String(r.checkinGeofenceStatus || r.checkin_geofence_status || '').toLowerCase();
        const outGf = String(r.checkoutGeofenceStatus || r.checkout_geofence_status || '').toLowerCase();
        const gfIssue = ['outside', 'location_unavailable', 'location_inaccurate', 'invalid_location', 'config_conflict'];
        return (
          st === 'exception' ||
          st === 'late' ||
          st === 'pending' ||
          ver === 'pending' ||
          ver === 'rejected' ||
          gfIssue.includes(inGf) ||
          gfIssue.includes(outGf) ||
          Boolean(r.checkinDeviceMismatch || r.checkin_device_mismatch || r.checkoutDeviceMismatch || r.checkout_device_mismatch) ||
          Boolean(r.isException)
        );
      }),
    [attendanceRows]
  );

  // --- Leave Requests ---
  const leaveQuery = useQuery({
    queryKey: ['admin-workforce-leave-requests'],
    queryFn: () => restRequest('/api/v1/workforce/leave-requests', { skipUnauthorizedHandler: true }),
    enabled: activeTab === 'schedule',
    retry: false,
  });

  const leaveRows = useMemo(() => {
    const remote = Array.isArray(leaveQuery.data?.leaveRequests)
      ? leaveQuery.data.leaveRequests
      : Array.isArray(leaveQuery.data?.requests)
      ? leaveQuery.data.requests
      : [];
    const byId = new Map();
    for (const r of [...submittedLeaves, ...remote]) {
      if (r && r.id) byId.set(String(r.id), r);
    }
    return Array.from(byId.values());
  }, [leaveQuery.data, submittedLeaves]);

  // --- Routes / Teams ---
  const routesQuery = useQuery({
    queryKey: ['admin-staff-routes'],
    queryFn: () => restRequest('/api/v1/ops/routes'),
    enabled: activeTab === 'routes' || activeTab === 'dispatch',
  });

  const hierarchyQuery = useQuery({
    queryKey: ['admin-staff-hierarchy'],
    queryFn: () => restRequest('/api/v1/workforce/hierarchy'),
    enabled: activeTab === 'routes',
  });

  // --- Staff Job History (for selected drawer) ---
  const historyQuery = useQuery({
    queryKey: ['admin-staff-history', selectedStaff?.staffCode || selectedStaff?.id],
    queryFn: () =>
      restRequest(
        `/api/v1/workforce/staff/${encodeURIComponent(selectedStaff?.staffCode || selectedStaff?.id || '')}/history?limit=25`
      ),
    enabled: Boolean(selectedStaff),
  });

  // --- Staff Audit History ---
  const auditQuery = useQuery({
    queryKey: ['admin-staff-audit', selectedStaff?.dbId || selectedStaff?.id],
    queryFn: () =>
      restRequest(
        `/api/v1/org/audit-logs?entityType=staff&entityId=${encodeURIComponent(selectedStaff?.dbId || selectedStaff?.id || '')}&limit=25`
      ),
    enabled: Boolean(selectedStaff && detailTab === 'audit'),
  });

  // --- Staff KYC Documents (canonical /api/v1/workforce/staff/:id/kyc) ---
  const kycQuery = useQuery({
    queryKey: ['admin-staff-kyc', selectedStaff?.dbId || selectedStaff?.staffCode],
    queryFn: () =>
      restRequest(
        `/api/v1/workforce/staff/${encodeURIComponent(selectedStaff?.dbId || selectedStaff?.staffCode || '')}/kyc`
      ),
    enabled: Boolean(selectedStaff && detailTab === 'documents' && canViewKyc),
  });

  const orgBusQuery = useQuery({
    queryKey: ['admin-staff-org-bus'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    enabled: transferModalOpen,
    staleTime: 120_000,
  });

  const orgCitiesQuery = useQuery({
    queryKey: ['admin-staff-org-cities'],
    queryFn: () => restRequest('/api/v1/org/cities'),
    enabled: transferModalOpen,
    staleTime: 120_000,
  });

  const orgZonesQuery = useQuery({
    queryKey: ['admin-staff-org-zones'],
    queryFn: () => restRequest('/api/v1/org/zones'),
    enabled: transferModalOpen,
    staleTime: 120_000,
  });

  const uploadKycMutation = useMutation({
    mutationFn: ({ staffId, docType, docNumber, file }) =>
      restRequest(`/api/v1/workforce/staff/${encodeURIComponent(staffId)}/kyc/upload`, {
        method: 'POST',
        body: { docType, docNumber, file },
      }),
    onMutate: (vars) => {
      setUploadingKycDocKey(vars.docType);
    },
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-staff-kyc'] });
      toast.success(res?.message || 'KYC document uploaded securely.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to upload KYC document.'),
    onSettled: () => {
      setUploadingKycDocKey(null);
    },
  });

  async function handleUploadKycDocument(vars) {
    try {
      await uploadKycMutation.mutateAsync(vars);
      return true;
    } catch (_) {
      return false;
    }
  }

  const transferStaffMutation = useMutation({
    mutationFn: ({ staffId, payload }) =>
      restRequest(`/api/v1/workforce/staff/${encodeURIComponent(staffId)}/transfer`, {
        method: 'POST',
        body: payload,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
      setTransferModalOpen(false);
      toast.success('Staff member transferred.');
    },
    onError: (err) => toast.error(err?.message || 'Failed to transfer staff member.'),
  });

  // --- Mutations ---
  const toggleActiveMutation = useMutation({
    mutationFn: ({ staff, nextActive }) =>
      restRequest(`/api/v1/workforce/staff/${encodeURIComponent(staff.dbId || staff.id || staff.staffCode)}/status`, {
        method: 'POST',
        body: {
          newStatus: nextActive ? 'active' : 'inactive',
          employmentStatus: nextActive ? 'active' : 'inactive',
          status: nextActive ? 'active' : 'inactive',
          active: nextActive,
        },
      }),
    onSuccess: (res, vars) => {
      const revokedCount = Number(res?.staff?.sessionsRevoked || 0);
      toast.success(
        vars.nextActive
          ? `${vars.staff.name} marked active.`
          : `${vars.staff.name} marked inactive${revokedCount > 0 ? ` (${revokedCount} active session${revokedCount === 1 ? '' : 's'} revoked)` : ' & active sessions revoked'}.`
      );
      setDeactivateTarget(null);
      queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
      if (selectedStaff && selectedStaff.id === vars.staff.id) {
        setSelectedStaff({
          ...selectedStaff,
          active: vars.nextActive,
          ...(vars.nextActive ? {} : { hasActiveSession: false, activeDeviceId: null }),
        });
      }
    },
    onError: (err) => toast.error(err.message || 'Failed to update staff status.'),
  });

  const resetPinMutation = useMutation({
    mutationFn: ({ staffId, newPin }) =>
      restRequest(`/api/v1/workforce/staff/${encodeURIComponent(staffId)}/reset-pin`, {
        method: 'POST',
        body: { newPin },
      }),
    onSuccess: (res) => {
      toast.success(res?.message || 'Staff PIN reset successfully. Existing sessions revoked.');
      setPinModalStaff(null);
      setNewPinInput('');
      setConfirmPinInput('');
      queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to reset PIN.'),
  });

  const unlockMutation = useMutation({
    mutationFn: (staff) =>
      restRequest(`/api/v1/workforce/staff/${encodeURIComponent(staff.dbId || staff.staffCode || staff.id)}/unlock`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res, staff) => {
      toast.success(res?.message || `${staff.name}'s account unlocked.`);
      queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
      if (selectedStaff && selectedStaff.id === staff.id) {
        setSelectedStaff({
          ...selectedStaff,
          isLocked: false,
          failedAttempts: 0,
          hasActiveSession: false,
          activeDeviceId: null,
        });
      }
    },
    onError: (err) => toast.error(err.message || 'Failed to unlock staff account.'),
  });

  const verifyAttendanceMutation = useMutation({
    mutationFn: async ({ staffId, attendanceDate, decision = 'verified', reason = '' }) =>
      restRequest('/api/v1/workforce/attendance/verify', {
        method: 'POST',
        body: { staffId, attendanceDate, decision, reason: reason || null },
      }),
    onSuccess: (_data, vars) => {
      toast.success(`Attendance ${vars.decision === 'rejected' ? 'rejected' : 'verified'}.`);
      queryClient.invalidateQueries({ queryKey: ['admin-staff-attendance'] });
      queryClient.invalidateQueries({ queryKey: ['staff-monthly-attendance'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to verify attendance.'),
  });

  const updateAttendanceMutation = useMutation({
    mutationFn: async ({ staffId, attendanceDate, status, adminNote }) =>
      restRequest('/api/v1/workforce/attendance/override', {
        method: 'POST',
        body: {
          staffId,
          attendanceDate,
          newStatus: status === 'leave' ? 'on_leave' : status,
          reason: String(adminNote || '').trim(),
        },
      }),
    onSuccess: () => {
      toast.success('Attendance override saved.');
      queryClient.invalidateQueries({ queryKey: ['admin-staff-attendance'] });
      queryClient.invalidateQueries({ queryKey: ['staff-monthly-attendance'] });
      queryClient.invalidateQueries({ queryKey: ['v1-payroll-attendance-overrides'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to override attendance.'),
  });

  const revertOverrideMutation = useMutation({
    mutationFn: async ({ attendanceId, staffId, attendanceDate, reason }) =>
      restRequest('/api/v1/workforce/attendance/revert-override', {
        method: 'POST',
        body: { attendanceId, staffId, attendanceDate, reason: String(reason || '').trim() },
      }),
    onSuccess: () => {
      toast.success('Attendance override reverted to pending.');
      queryClient.invalidateQueries({ queryKey: ['admin-staff-attendance'] });
      queryClient.invalidateQueries({ queryKey: ['staff-monthly-attendance'] });
      queryClient.invalidateQueries({ queryKey: ['v1-payroll-attendance-overrides'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to revert attendance override.'),
  });

  const createLeaveMutation = useMutation({
    mutationFn: async (form) =>
      restRequest('/api/v1/workforce/leave-requests', {
        method: 'POST',
        body: {
          staffId: form.staffId,
          leaveTypeCode: form.leaveTypeCode,
          startDate: form.startDate,
          endDate: form.endDate,
          reason: form.reason,
        },
      }),
    onSuccess: (res) => {
      toast.success('Leave request submitted.');
      const lr = res?.leaveRequest || res;
      if (lr?.id) {
        setSubmittedLeaves((prev) => [lr, ...prev.filter((x) => String(x.id) !== String(lr.id))]);
      }
      setLeaveModalOpen(false);
      setLeaveForm({ staffId: '', leaveTypeCode: 'CL', startDate: todayIst, endDate: todayIst, reason: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-leave-requests'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to submit leave request.'),
  });

  const reviewLeaveMutation = useMutation({
    mutationFn: ({ leaveRequestId, decision, reviewNote }) =>
      restRequest(`/api/v1/workforce/leave-requests/${encodeURIComponent(leaveRequestId)}/review`, {
        method: 'POST',
        body: { decision, reviewNote: reviewNote || null },
      }),
    onSuccess: (res, vars) => {
      toast.success(`Leave request ${vars.decision}.`);
      const updated = res?.leaveRequest;
      if (updated?.id) {
        setSubmittedLeaves((prev) => prev.map((x) => (String(x.id) === String(updated.id) ? updated : x)));
      } else {
        setSubmittedLeaves((prev) =>
          prev.map((x) => (String(x.id) === String(vars.leaveRequestId) ? { ...x, status: vars.decision, reviewNote: vars.reviewNote } : x))
        );
      }
      setReviewLeaveTarget(null);
      setReviewLeaveNote('');
      queryClient.invalidateQueries({ queryKey: ['admin-workforce-leave-requests'] });
      queryClient.invalidateQueries({ queryKey: ['admin-staff-attendance'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to review leave request.'),
  });

  const activeCount = staffRows.filter((s) => s.active).length;
  const inactiveCount = staffRows.length - activeCount;

  function openDetailsDrawer(staff) {
    setSelectedStaff(staff);
    setDetailTab('overview');
  }

  function handleSavedStaff(res) {
    setFormModal({ open: false, mode: 'add', staff: null });
    const updatedList = Array.isArray(res?.staffList) ? res.staffList.map(maskSensitiveStaffView) : null;
    const savedId = res?.staffId || res?.staffCode;
    if (updatedList && savedId) {
      const match = updatedList.find(
        (s) => String(s.dbId || s.id) === String(savedId) || String(s.staffCode) === String(res?.staffCode)
      );
      if (match) {
        openDetailsDrawer(match);
      }
    }
  }

  const uploadStaffPhotoMutation = useMutation({
    mutationFn: ({ staffId, photoBase64, mimeType }) =>
      restRequest(`/api/v1/workforce/staff/${encodeURIComponent(staffId)}/photo`, {
        method: 'POST',
        body: { photoBase64, mimeType },
      }),
    onSuccess: () => {
      toast.success('Staff profile photo updated.');
      setPhotoModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update staff photo.'),
  });

  const staffColumns = [
    {
      key: 'staff',
      label: 'Staff Member',
      render: (row) => (
        <div className="flex items-center gap-2.5">
          {row.photoUrl ? (
            <img
              src={row.photoUrl}
              alt={row.name}
              className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-bold text-slate-600 shrink-0">
              {String(row.name || 'S').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <div className="font-semibold text-slate-900">{row.name}</div>
            <div className="text-xs text-slate-500 font-mono">
              {row.staffCode || row.id || '—'} · {row.phoneMasked}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      label: 'Designation',
      render: (row) => <StatusBadge label={row.designationName || row.role} tone="info" />,
    },
    {
      key: 'capabilities',
      label: 'Capabilities',
      headerClassName: 'hidden xl:table-cell',
      cellClassName: 'hidden xl:table-cell',
      render: (row) =>
        row.capabilities.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {row.capabilities.slice(0, 3).map((cap) => (
              <span key={cap} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium">
                {cap}
              </span>
            ))}
            {row.capabilities.length > 3 ? (
              <span className="text-[11px] text-slate-500">+{row.capabilities.length - 3}</span>
            ) : null}
          </div>
        ) : (
          <span className="text-xs text-slate-500">{row.isSupervisory ? 'Supervisory' : 'Standard'}</span>
        ),
    },
    {
      key: 'scope',
      label: 'City / Zone / Route',
      headerClassName: 'hidden md:table-cell',
      cellClassName: 'hidden md:table-cell',
      render: (row) => (
        <div className="text-xs text-slate-700">
          <div>{[row.cityName, row.zoneName].filter(Boolean).join(' · ') || row.businessUnitName || 'Unassigned'}</div>
          {row.routeName ? <div className="text-slate-500">{row.routeName}</div> : null}
        </div>
      ),
    },
    {
      key: 'joining',
      label: 'Joined',
      headerClassName: 'hidden lg:table-cell',
      cellClassName: 'hidden lg:table-cell',
      render: (row) => (
        <span className="text-xs text-slate-600 font-mono whitespace-nowrap">
          {row.dateOfJoining ? formatIstDateDisplay(row.dateOfJoining, { compact: true }) : '—'}
        </span>
      ),
    },
    {
      key: 'auth',
      label: 'PIN / KYC',
      headerClassName: 'hidden lg:table-cell',
      cellClassName: 'hidden lg:table-cell',
      render: (row) => (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1 flex-wrap">
            <StatusBadge label={row.hasPin ? 'PIN Set' : 'No PIN'} tone={row.hasPin ? 'success' : 'warning'} dot />
            {row.isLocked ? <StatusBadge label="Locked" tone="danger" /> : null}
            {!row.isLocked && row.hasActiveSession ? <StatusBadge label="Signed In" tone="info" /> : null}
          </div>
          <span className="text-[11px] text-slate-500">{row.kycStatus}</span>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (row) => (
        <StatusBadge label={row.active ? 'Active' : 'Inactive'} tone={row.active ? 'success' : 'neutral'} dot />
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (row) => (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <Button size="sm" variant="secondary" onClick={() => openDetailsDrawer(row)}>
            Details
          </Button>
          {canManageStaff ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setFormModal({ open: true, mode: 'edit', staff: row })}
            >
              Edit
            </Button>
          ) : null}
          {canManageStaff ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={toggleActiveMutation.isPending}
              onClick={() => {
                if (row.active) {
                  setDeactivateTarget(row);
                } else {
                  toggleActiveMutation.mutate({ staff: row, nextActive: true });
                }
              }}
            >
              {row.active ? 'Deactivate' : 'Activate'}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const routeRows = useMemo(() => {
    const d = routesQuery.data;
    if (Array.isArray(d?.routes)) return d.routes;
    if (Array.isArray(d)) return d;
    return [];
  }, [routesQuery.data]);

  if (staffQuery.isError && staffQuery.error?.status === 503) {
    return <DatabaseUnavailableCard title="Staff & Attendance Unavailable" onRetry={() => staffQuery.refetch()} />;
  }

  return (
    <div className="space-y-3">
      {/* Compact KPI bar — saves ~110px over 4 full cards */}
      <CompactKpiStrip
        columnsClass="grid-cols-2 lg:grid-cols-4"
        items={[
          {
            id: 'total',
            label: 'Total Staff',
            value: staffRows.length,
            hint: 'roster',
            onClick: () => setActiveTab('directory'),
            active: activeTab === 'directory' && statusFilter === 'all',
          },
          {
            id: 'active',
            label: 'Active Staff',
            value: activeCount,
            tone: 'success',
            hint: 'crew',
            onClick: () => {
              setStatusFilter('active');
              setActiveTab('directory');
            },
            active: activeTab === 'directory' && statusFilter === 'active',
          },
          {
            id: 'inactive',
            label: 'Inactive',
            value: inactiveCount,
            tone: 'neutral',
            hint: 'paused',
            onClick: () => {
              setStatusFilter('inactive');
              setActiveTab('directory');
            },
            active: activeTab === 'directory' && statusFilter === 'inactive',
          },
          {
            id: 'exceptions',
            label: 'Attendance Exceptions',
            value: exceptionRows.length,
            tone: exceptionRows.length > 0 ? 'warning' : 'success',
            hint: attStartDate === attEndDate ? formatIstDateDisplay(attStartDate, { compact: true }) : `${attStartDate} → ${attEndDate}`,
            onClick: () => setActiveTab('attendance'),
            active: activeTab === 'attendance',
          },
        ]}
      />

      {/* Tabs + inline action buttons on one compact row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Tabs
            activeId={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: 'directory', label: 'Staff Directory', badge: staffRows.length },
              { id: 'attendance', label: 'Attendance', badge: exceptionRows.length || null },
              { id: 'schedule', label: 'Staff Schedule' },
              { id: 'dispatch', label: 'Work Dispatch' },
              { id: 'routes', label: 'Routes & Teams' },
            ]}
          />
        </div>
        <div className="flex items-center gap-2 shrink-0 pb-1">
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ['admin-staff-list'] });
              if (activeTab === 'attendance') {
                queryClient.invalidateQueries({ queryKey: ['admin-staff-attendance'] });
              }
            }}
          >
            Refresh
          </Button>
          {canManageStaff ? (
            <Button
              size="sm"
              icon="person_add"
              onClick={() => setFormModal({ open: true, mode: 'add', staff: null })}
            >
              Add Staff
            </Button>
          ) : null}
        </div>
      </div>

      {activeTab === 'directory' ? (
        <Card
          title="Staff Directory"
          subtitle="Manage staff roles, capabilities, branch assignments, and access PINs. Sensitive identity numbers are masked for privacy."
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
            <Input
              label="Search staff"
              placeholder="Name, code, role, city, zone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              label="Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'active', label: 'Active only' },
                { value: 'inactive', label: 'Inactive only' },
              ]}
            />
            <Select
              label="Capability"
              value={capabilityFilter}
              onChange={(e) => setCapabilityFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All capabilities' },
                ...allCapabilities.map((c) => ({ value: c, label: c })),
              ]}
            />
          </div>

          <DataTable
            columns={staffColumns}
            rows={filteredStaff}
            loading={staffQuery.isLoading}
            error={staffQuery.isError ? staffQuery.error : null}
            onRetry={() => staffQuery.refetch()}
            emptyTitle="No staff members match the current filters"
            keyField="id"
          />
        </Card>
      ) : null}

      {activeTab === 'attendance' ? (
        <div className="space-y-4">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setAttendanceSubView('daily')}
              className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                attendanceSubView === 'daily' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Daily Verification
            </button>
            <button
              type="button"
              onClick={() => setAttendanceSubView('monthly')}
              className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                attendanceSubView === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly Staff Report
            </button>
          </div>
          {attendanceSubView === 'monthly' ? (
            <Suspense fallback={<LoadingState message="Loading monthly attendance report..." rows={4} />}>
              <MonthlyAttendanceReportPanel
                staffRows={staffRows}
                canVerifyOnly={canVerifyOnly}
                canOverrideAttendance={canOverrideAttendance}
                verifyMutation={verifyAttendanceMutation}
                overrideMutation={updateAttendanceMutation}
                revertMutation={revertOverrideMutation}
                toast={toast}
              />
            </Suspense>
          ) : (
            <Suspense fallback={<LoadingState message="Loading attendance verification..." rows={4} />}>
              <AttendanceVerificationPanel
                rows={attendanceRows}
                staffRows={staffRows}
                loading={attendanceQuery.isLoading}
                error={attendanceQuery.isError ? attendanceQuery.error : null}
                onRetry={() => attendanceQuery.refetch()}
                attStartDate={attStartDate}
                attEndDate={attEndDate}
                onDateRangeChange={({ startDate, endDate }) => {
                  if (startDate) setAttStartDate(startDate);
                  if (endDate) setAttEndDate(endDate);
                }}
                attStaffId={attStaffId}
              onStaffIdChange={setAttStaffId}
              attGeofence={attGeofence}
              onGeofenceChange={setAttGeofence}
              canVerifyOnly={canVerifyOnly}
              canOverrideAttendance={canOverrideAttendance}
              verifyMutation={verifyAttendanceMutation}
              overrideMutation={updateAttendanceMutation}
              revertMutation={revertOverrideMutation}
              toast={toast}
              />
            </Suspense>
          )}
        </div>
      ) : null}

      {activeTab === 'dispatch' ? (
        <Card
          title="Work Dispatch Moved to Operations & Execution"
          subtitle="Per D-STAFF-01, daily work assignments, allocation, and substitutions are owned exclusively by the authoritative Assignment module."
          actions={
            <div className="flex items-center gap-2">
              <Link href="/operations">
                <Button size="sm" variant="primary" icon="directions_car">
                  Open Operations &amp; Execution
                </Button>
              </Link>
              <Link href="/routes">
                <Button size="sm" variant="secondary" icon="alt_route">
                  Open Route Planning
                </Button>
              </Link>
            </div>
          }
        >
          <p className="text-xs text-slate-600">
            Staff &amp; Workforce manages employee profiles, attendance, monthly reports, weekly-off schedules, leave approvals, and training attendance. To assign or reassign daily jobs, use <strong>Operations &amp; Execution</strong> or <strong>Route Planning</strong>.
          </p>
        </Card>
      ) : null}

      {activeTab === 'schedule' ? (
        <div className="space-y-6">
          <Card
            title="Staff Schedule"
            subtitle="Manage staff availability, weekly offs, leave requests, and training schedules."
          >
            <p className="text-xs text-slate-600">
              Use this section for recurring weekly-off assignments, date-specific weekly-off changes, leave approvals, and training attendance.
            </p>
          </Card>

          <Card
            title="Leave Requests & Approvals"
            subtitle="Review, approve, or record staff leave requests."
            actions={
              <div className="flex items-center gap-2">
                <StatusBadge label={canApproveLeave ? 'Approval Authorized' : 'Read-Only'} tone={canApproveLeave ? 'success' : 'warning'} dot />
                <Button
                  size="sm"
                  icon="event_busy"
                  onClick={() => {
                    setLeaveForm({
                      staffId: staffRows[0]?.dbId || staffRows[0]?.staffCode || staffRows[0]?.id || '',
                      leaveTypeCode: 'CL',
                      startDate: todayIst,
                      endDate: todayIst,
                      reason: '',
                    });
                    setLeaveModalOpen(true);
                  }}
                >
                  New Leave Request
                </Button>
              </div>
            }
          >
            <DataTable
              columns={[
                {
                  key: 'staff',
                  label: 'Staff',
                  render: (r) => {
                    const match = staffRows.find((s) => String(s.dbId || s.id) === String(r.staffId || r.staff_id) || String(s.staffCode) === String(r.staffCode));
                    return (
                      <div>
                        <div className="font-medium text-slate-900">{r.staffName || r.staff_name || match?.name || r.staffId || r.staff_id || '—'}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{r.staffCode || match?.staffCode || ''}</div>
                      </div>
                    );
                  },
                },
                {
                  key: 'type',
                  label: 'Leave Type',
                  render: (r) => <StatusBadge label={r.leaveTypeCode || r.leave_type_code || 'casual'} tone="info" />,
                },
                {
                  key: 'dates',
                  label: 'Dates (IST)',
                  render: (r) => (
                    <div className="text-xs font-mono">
                      {formatIstDateDisplay(r.startDate || r.start_date, { compact: true })} → {formatIstDateDisplay(r.endDate || r.end_date, { compact: true })}
                      {r.daysCount || r.days_count ? <span className="text-slate-500 ml-1">({r.daysCount || r.days_count}d)</span> : null}
                    </div>
                  ),
                },
                {
                  key: 'reason',
                  label: 'Reason',
                  render: (r) => <span className="text-xs text-slate-700">{r.reason || '—'}</span>,
                },
                {
                  key: 'status',
                  label: 'Status',
                  render: (r) => <StatusBadge label={r.status || 'pending'} tone={attendanceTone(r.status)} dot />,
                },
                {
                  key: 'actions',
                  label: 'Review',
                  render: (r) =>
                    canApproveLeave ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={reviewLeaveMutation.isPending || r.status === 'approved'}
                          onClick={() => {
                            setReviewLeaveTarget(r);
                            setReviewLeaveDecision('approved');
                            setReviewLeaveNote('');
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={reviewLeaveMutation.isPending || r.status === 'rejected'}
                          onClick={() => {
                            setReviewLeaveTarget(r);
                            setReviewLeaveDecision('rejected');
                            setReviewLeaveNote('');
                          }}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500">Approval restricted</span>
                    ),
                },
              ]}
              rows={leaveRows}
              loading={leaveQuery.isLoading}
              error={leaveQuery.isError ? leaveQuery.error : null}
              onRetry={() => leaveQuery.refetch()}
              emptyTitle="No leave requests found"
              keyField="id"
            />
          </Card>

          <Suspense fallback={<LoadingState message="Loading roster and training..." rows={4} />}>
            <WorkforceRosterTrainingTab staffList={staffRows} />
          </Suspense>
        </div>
      ) : null}

      {activeTab === 'routes' ? (
        <div className="space-y-4">
          <Card
            title="Route & Staff Relationships"
            subtitle="Operational overview of active cleaning routes and assigned primary staff."
            actions={
              <Link href="/routes">
                <Button size="sm" variant="secondary" icon="alt_route">
                  Open Route Planning
                </Button>
              </Link>
            }
          >
            <DataTable
              columns={[
                { key: 'name', label: 'Route', render: (r) => <span className="font-semibold text-slate-900">{r.name || r.route_name || r.id}</span> },
                { key: 'staff', label: 'Assigned Staff', render: (r) => <span>{r.assigned_staff_name || r.staffName || r.staff_code || 'Unassigned'}</span> },
                { key: 'stops', label: 'Stops', render: (r) => <span className="font-mono text-xs">{r.stop_count ?? r.stops?.length ?? 0}</span> },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.is_active === false ? 'Inactive' : 'Active'} tone={r.is_active === false ? 'neutral' : 'success'} dot /> },
              ]}
              rows={routeRows}
              loading={routesQuery.isLoading}
              error={routesQuery.isError ? routesQuery.error : null}
              onRetry={() => routesQuery.refetch()}
              emptyTitle="No routes configured"
              keyField="id"
            />
          </Card>

          {hierarchyQuery.data ? (
            <Card
              title="Staff Team Hierarchy"
              subtitle="Reporting relationships within your authorized scope. Team definitions are managed in Organization → Teams."
              actions={
                <Link href="/security?tab=org&section=teams">
                  <Button size="sm" variant="secondary" icon="groups">
                    Manage Teams
                  </Button>
                </Link>
              }
            >
              {(() => {
                const items = hierarchyQuery.data.hierarchy || hierarchyQuery.data.teams || [];
                if (!Array.isArray(items) || items.length === 0) {
                  return <p className="text-xs text-slate-500">No team hierarchies configured for your current scope.</p>;
                }
                return (
                  <div className="space-y-2">
                    {items.map((t, i) => (
                      <div key={t.id || i} className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-slate-900">{t.name || t.teamName || `Team ${i + 1}`}</div>
                          <div className="text-slate-500">{t.leadName || t.supervisorName || t.zoneName || 'Assigned operational group'}</div>
                        </div>
                        <StatusBadge label={t.memberCount != null ? `${t.memberCount} members` : 'Active'} tone="info" />
                      </div>
                    ))}
                  </div>
                );
              })()}
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* Staff Detail Drawer */}
      <Drawer
        open={Boolean(selectedStaff)}
        onClose={() => setSelectedStaff(null)}
        title={selectedStaff ? selectedStaff.name : 'Staff Details'}
        subtitle={selectedStaff ? `${selectedStaff.staffCode || selectedStaff.id} · ${selectedStaff.designationName || selectedStaff.role}` : ''}
        footer={
          selectedStaff ? (
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {canManageStaff ? (
                  <Button
                    size="sm"
                    onClick={() => setFormModal({ open: true, mode: 'edit', staff: selectedStaff })}
                  >
                    Edit Profile
                  </Button>
                ) : null}
                {canResetPin ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setPinModalStaff(selectedStaff);
                      setNewPinInput('');
                      setConfirmPinInput('');
                    }}
                  >
                    Reset PIN
                  </Button>
                ) : null}
                {canManageStaff && (selectedStaff.isLocked || selectedStaff.hasActiveSession) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={unlockMutation.isPending}
                    onClick={() => unlockMutation.mutate(selectedStaff)}
                  >
                    {selectedStaff.isLocked ? 'Unlock Account' : 'Unlock / Reset Device'}
                  </Button>
                ) : null}
              </div>
              <Button size="sm" variant="ghost" onClick={() => setSelectedStaff(null)}>
                Close
              </Button>
            </div>
          ) : null
        }
      >
        {selectedStaff ? (
          <div className="space-y-5">
            <Tabs
              activeId={detailTab}
              onChange={setDetailTab}
              tabs={[
                { id: 'overview', label: 'Overview' },
                { id: 'assignment', label: 'Work' },
                { id: 'performance', label: 'Performance' },
                ...(canViewPayroll ? [{ id: 'salary', label: 'Salary' }] : []),
                ...(canViewFinance ? [{ id: 'collections', label: 'Collections' }] : []),
                { id: 'documents', label: 'KYC' },
                { id: 'audit', label: 'Audit' },
              ]}
            />

            {detailTab === 'overview' ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-3">
                    {selectedStaff.photoUrl ? (
                      <img
                        src={selectedStaff.photoUrl}
                        alt={selectedStaff.name}
                        className="w-14 h-14 rounded-full object-cover border border-slate-300 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-full bg-slate-200 flex items-center justify-center text-base font-bold text-slate-600 shrink-0">
                        {String(selectedStaff.name || 'S').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{selectedStaff.name}</div>
                      <div className="text-xs text-slate-500">
                        {selectedStaff.photoUrl ? 'Profile photo on file' : 'No profile photo uploaded'}
                      </div>
                    </div>
                  </div>
                  {canManageStaff ? (
                    <Button size="sm" variant="secondary" icon="photo_camera" onClick={() => setPhotoModalOpen(true)}>
                      {selectedStaff.photoUrl ? 'Change Photo' : 'Upload Photo'}
                    </Button>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">Status</div>
                    <div className="mt-1 flex items-center gap-1.5">
                      <StatusBadge label={selectedStaff.active ? 'Active' : 'Inactive'} tone={selectedStaff.active ? 'success' : 'neutral'} dot />
                      <span className="text-xs text-slate-600">({selectedStaff.employmentStatus})</span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">Contact</div>
                    <div className="mt-1 font-medium text-slate-800">{selectedStaff.phoneMasked}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">Joining Date</div>
                    <div className="mt-1 text-slate-800">
                    {selectedStaff.dateOfJoining ? formatIstDateDisplay(selectedStaff.dateOfJoining, { compact: true }) : '—'}
                  </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">Employment Type</div>
                    <div className="mt-1 text-slate-800">{selectedStaff.employmentType}</div>
                  </div>
                  <StaffScheduleSummaryCard staffId={selectedStaff.dbId || selectedStaff.id} />
                  {canViewPayroll ? (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 col-span-2">
                      <div className="text-[11px] text-slate-500 uppercase font-semibold">Current Monthly Salary</div>
                      <div className="mt-1 font-semibold text-slate-900">
                        {selectedStaff.salary !== null && selectedStaff.salary !== undefined
                          ? `₹${Number(selectedStaff.salary).toLocaleString('en-IN')} / month`
                          : 'Not set on profile (uses Payroll compensation rule if configured)'}
                      </div>
                    </div>
                  ) : null}
                </div>

                {selectedStaff.address ? (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold mb-1">Address</div>
                    <div className="text-slate-800">{selectedStaff.address}</div>
                  </div>
                ) : null}

                {selectedStaff.emergencyContactName || selectedStaff.emergencyContactPhone ? (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold mb-1">Emergency Contact</div>
                    <div className="text-slate-800">
                      {selectedStaff.emergencyContactName || '—'}
                      {selectedStaff.emergencyContactRelation ? ` (${selectedStaff.emergencyContactRelation})` : ''}
                      {selectedStaff.emergencyContactPhone ? ` · ${maskPhoneNumber(selectedStaff.emergencyContactPhone)}` : ''}
                    </div>
                  </div>
                ) : null}

                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Capabilities</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedStaff.capabilities.length > 0 ? (
                      selectedStaff.capabilities.map((cap) => (
                        <StatusBadge key={cap} label={cap} tone="info" />
                      ))
                    ) : (
                      <span className="text-xs text-slate-500">
                        {selectedStaff.isSupervisory ? 'Supervisory role (no cleaning capabilities)' : 'No capabilities assigned'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
                  <strong>Security Notice:</strong> Staff PIN hashes, auth tokens, and raw KYC identifiers are strictly hidden by server sanitization and UI masking.
                </div>
              </div>
            ) : null}

            {detailTab === 'assignment' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">Business Unit</div>
                    <div className="mt-1 text-slate-800">{selectedStaff.businessUnitName || 'Unassigned'}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">City / Zone</div>
                    <div className="mt-1 text-slate-800">
                      {[selectedStaff.cityName, selectedStaff.zoneName].filter(Boolean).join(' · ') || 'Unassigned'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">Supervisor</div>
                    <div className="mt-1 text-slate-800">
                      {selectedStaff.reportsToName
                        ? `${selectedStaff.reportsToName} (${selectedStaff.reportsToCode})`
                        : selectedStaff.isSupervisory
                        ? 'Top-level Supervisor'
                        : 'None'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-semibold">Route / Team</div>
                    <div className="mt-1 text-slate-800">
                      {[selectedStaff.routeName, selectedStaff.teamName].filter(Boolean).join(' · ') || 'Unassigned'}
                    </div>
                  </div>
                </div>

                {canTransferStaff ? (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="tonal"
                      icon="swap_horiz"
                      onClick={() => {
                        setTransferForm({
                          toBusinessUnitId: selectedStaff.businessUnitId || '',
                          toCityId: selectedStaff.cityId || '',
                          toZoneId: selectedStaff.zoneId || '',
                          toDesignationCode: selectedStaff.designationCode || '',
                          effectiveDate: todayIst,
                          reason: 'Operational transfer',
                        });
                        setTransferModalOpen(true);
                      }}
                    >
                      Transfer Staff (BU / City / Zone)
                    </Button>
                  </div>
                ) : null}

                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Recent Service & Job History</h4>
                  {historyQuery.isLoading ? (
                    <div className="text-xs text-slate-500">Loading job history...</div>
                  ) : historyQuery.isError ? (
                    <div className="text-xs text-rose-700">Failed to load history: {historyQuery.error?.message}</div>
                  ) : (
                    <div className="space-y-2">
                      {(historyQuery.data?.history || historyQuery.data?.records || []).length === 0 ? (
                        <div className="text-xs text-slate-500">No recent service history recorded.</div>
                      ) : (
                        (historyQuery.data?.history || historyQuery.data?.records || []).slice(0, 15).map((item, idx) => (
                          <div key={item.id || idx} className="p-2.5 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                            <div>
                              <div className="font-medium text-slate-800">{item.serviceName || item.service_name || item.customerName || item.customer_name || item.category || 'Service Job'}</div>
                              <div className="text-slate-500">{formatIstDateDisplay(item.serviceDate || item.service_date || item.completed_at || item.date)}</div>
                            </div>
                            <StatusBadge label={item.status || 'completed'} tone={attendanceTone(item.status)} />
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {detailTab === 'performance' ? (
              <StaffPerformancePanel staff={selectedStaff} />
            ) : null}

            {detailTab === 'salary' && canViewPayroll ? (
              <StaffSalaryAndAdvancesPanel staff={selectedStaff} canViewPayroll={canViewPayroll} canApprove={hasPermission('workforce.payroll.approve')} />
            ) : null}

            {detailTab === 'collections' && canViewFinance ? (
              <StaffCollectionsHeldPanel staff={selectedStaff} canViewFinance={canViewFinance} />
            ) : null}

            {detailTab === 'documents' ? (
              <Suspense fallback={<LoadingState message="Loading KYC documents..." rows={3} />}>
                <StaffKycDocumentsTab
                  staff={selectedStaff}
                  canViewKyc={canViewKyc}
                  canManageStaff={canManageStaff}
                  kycQuery={kycQuery}
                  uploadingDocKey={uploadingKycDocKey}
                  onUploadDocument={handleUploadKycDocument}
                  onError={(msg) => toast.error(msg)}
                />
              </Suspense>
            ) : null}

            {detailTab === 'audit' ? (
              <div className="space-y-4">
                <StaffDevicesPanel staff={selectedStaff} />
                <div className="space-y-2">
                  {auditQuery.isLoading ? (
                  <div className="text-xs text-slate-500">Loading audit history...</div>
                ) : auditQuery.isError ? (
                  <div className="text-xs text-rose-700">Failed to load audit logs: {auditQuery.error?.message}</div>
                ) : (
                  (() => {
                    const logs = auditQuery.data?.logs || auditQuery.data?.auditLogs || [];
                    if (!Array.isArray(logs) || logs.length === 0) {
                      return <div className="text-xs text-slate-500">No audit history recorded for this staff member.</div>;
                    }
                    return logs.slice(0, 15).map((log, i) => (
                      <div key={log.id || i} className="p-2.5 rounded-xl border border-slate-200 text-xs flex justify-between items-center gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold flex items-center justify-center shrink-0">
                            {i + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{log.action || 'update'}</div>
                            <div className="text-slate-500">By {log.changed_by || log.actor || 'admin'}</div>
                          </div>
                        </div>
                        <div className="text-slate-500 font-mono whitespace-nowrap">{formatIstDateTime(log.created_at || log.timestamp)}</div>
                      </div>
                    ));
                  })()
                )}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>

      {/* Transfer Staff Dialog */}
      <Dialog
        open={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        size="md"
        title={`Transfer Staff: ${selectedStaff?.name || ''}`}
        subtitle={`${selectedStaff?.staffCode || ''} · Updates org assignment and closes current employment period`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setTransferModalOpen(false)} disabled={transferStaffMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={transferStaffMutation.isPending}
              onClick={() => {
                if (!transferForm.toBusinessUnitId) {
                  toast.error('Destination Business Unit is required.');
                  return;
                }
                transferStaffMutation.mutate({
                  staffId: selectedStaff.dbId || selectedStaff.id,
                  payload: {
                    toBusinessUnitId: transferForm.toBusinessUnitId,
                    toCityId: transferForm.toCityId || null,
                    toZoneId: transferForm.toZoneId || null,
                    toDesignationCode: transferForm.toDesignationCode || null,
                    effectiveDate: transferForm.effectiveDate || todayIst,
                    reason: transferForm.reason.trim() || 'Operational transfer',
                  },
                });
              }}
            >
              Confirm Transfer
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Destination Business Unit *"
              value={transferForm.toBusinessUnitId}
              onChange={(e) => setTransferForm((f) => ({ ...f, toBusinessUnitId: e.target.value, toCityId: '', toZoneId: '' }))}
              options={[
                { value: '', label: 'Select BU...' },
                ...((orgBusQuery.data?.businessUnits || []).map((b) => ({ value: b.id, label: b.name || b.code || b.id }))),
              ]}
            />
            <Select
              label="Destination City"
              value={transferForm.toCityId}
              onChange={(e) => setTransferForm((f) => ({ ...f, toCityId: e.target.value, toZoneId: '' }))}
              options={[
                { value: '', label: 'Keep / None' },
                ...((orgCitiesQuery.data?.cities || [])
                  .filter((c) => !transferForm.toBusinessUnitId || String(c.business_unit_id || c.businessUnitId || '') === String(transferForm.toBusinessUnitId))
                  .map((c) => ({ value: c.id, label: c.name || c.code || c.id }))),
              ]}
            />
            <Select
              label="Destination Zone"
              value={transferForm.toZoneId}
              onChange={(e) => setTransferForm((f) => ({ ...f, toZoneId: e.target.value }))}
              options={[
                { value: '', label: 'Keep / None' },
                ...((orgZonesQuery.data?.zones || [])
                  .filter((z) => !transferForm.toCityId || String(z.city_id || z.cityId || '') === String(transferForm.toCityId))
                  .map((z) => ({ value: z.id, label: z.name || z.code || z.id }))),
              ]}
            />
            <DatePicker
              label="Effective Date (IST)"
              value={transferForm.effectiveDate}
              onChange={(val) => setTransferForm((f) => ({ ...f, effectiveDate: val || todayIst }))}
            />
          </div>
          <Textarea
            label="Transfer Reason *"
            rows={2}
            value={transferForm.reason}
            onChange={(e) => setTransferForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="Reason for BU/city/zone transfer..."
          />
        </div>
      </Dialog>

      {/* Add / Edit Staff Dialog */}
      {formModal.open ? (
        <Suspense fallback={null}>
          <StaffFormDialog
            open={formModal.open}
            mode={formModal.mode}
            staff={formModal.staff}
            allStaff={staffRows}
            onClose={() => setFormModal({ open: false, mode: 'add', staff: null })}
            onSaved={handleSavedStaff}
          />
        </Suspense>
      ) : null}

      {/* Reset PIN Dialog */}
      <Dialog
        open={Boolean(pinModalStaff)}
        onClose={() => setPinModalStaff(null)}
        size="sm"
        title={`Reset Staff PIN: ${pinModalStaff?.name || ''}`}
        subtitle={`${pinModalStaff?.staffCode || ''} · Revokes all active staff sessions immediately`}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setPinModalStaff(null)} disabled={resetPinMutation.isPending}>
              Cancel
            </Button>
            <Button
              loading={resetPinMutation.isPending}
              onClick={() => {
                if (!/^\d{4,6}$/.test(newPinInput.trim())) {
                  toast.error('PIN must be 4 to 6 numeric digits.');
                  return;
                }
                if (newPinInput.trim() !== confirmPinInput.trim()) {
                  toast.error('PIN and Confirm PIN do not match.');
                  return;
                }
                resetPinMutation.mutate({
                  staffId: pinModalStaff.staffCode || pinModalStaff.dbId || pinModalStaff.id,
                  newPin: newPinInput.trim(),
                });
              }}
            >
              Reset PIN
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Input
            label="New PIN (4–6 numeric digits)"
            type="password"
            inputMode="numeric"
            maxLength={6}
            required
            placeholder="Enter new 4–6 digit PIN"
            value={newPinInput}
            onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          <Input
            label="Confirm New PIN"
            type="password"
            inputMode="numeric"
            maxLength={6}
            required
            placeholder="Re-enter new PIN"
            value={confirmPinInput}
            onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </div>
      </Dialog>

      {/* Confirm Deactivate Dialog */}
      <Dialog
        open={Boolean(deactivateTarget)}
        onClose={() => setDeactivateTarget(null)}
        size="sm"
        title="Deactivate Staff Member?"
        subtitle={deactivateTarget ? `${deactivateTarget.name} (${deactivateTarget.staffCode})` : ''}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setDeactivateTarget(null)} disabled={toggleActiveMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={toggleActiveMutation.isPending}
              onClick={() => toggleActiveMutation.mutate({ staff: deactivateTarget, nextActive: false })}
            >
              Deactivate &amp; Revoke Sessions
            </Button>
          </div>
        }
      >
        <p className="text-sm text-slate-700">
          Deactivating this staff member immediately revokes their active Staff PWA sessions and prevents new logins until reactivated.
        </p>
      </Dialog>
      {/* New Leave Request Dialog */}
      <Dialog
        open={leaveModalOpen}
        onClose={() => setLeaveModalOpen(false)}
        size="sm"
        title="Submit Leave Request"
        subtitle="Creates a pending leave request for supervisor review"
        footer={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setLeaveModalOpen(false)} disabled={createLeaveMutation.isPending}>
              Cancel
            </Button>
            <Button
              loading={createLeaveMutation.isPending}
              onClick={() => {
                if (!leaveForm.staffId) {
                  toast.error('Please select a staff member.');
                  return;
                }
                if (!leaveForm.startDate || !leaveForm.endDate || leaveForm.endDate < leaveForm.startDate) {
                  toast.error('Valid start and end dates are required.');
                  return;
                }
                if (!leaveForm.reason.trim()) {
                  toast.error('Please enter a reason for leave.');
                  return;
                }
                createLeaveMutation.mutate(leaveForm);
              }}
            >
              Submit Request
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Select
            label="Staff Member"
            value={leaveForm.staffId}
            onChange={(e) => setLeaveForm((p) => ({ ...p, staffId: e.target.value }))}
            options={staffRows.map((s) => ({
              value: s.dbId || s.staffCode || s.id,
              label: `${s.name} (${s.staffCode || s.id})`,
            }))}
          />
          <Select
            label="Leave Type"
            value={leaveForm.leaveTypeCode}
            onChange={(e) => setLeaveForm((p) => ({ ...p, leaveTypeCode: e.target.value }))}
            options={[
              { value: 'CL', label: 'Casual Leave (CL)' },
              { value: 'SL', label: 'Sick Leave (SL)' },
              { value: 'LWP', label: 'Leave Without Pay (LWP)' },
            ]}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Start Date (IST)"
              value={leaveForm.startDate}
              required
              clearable={false}
              onChange={(val) => setLeaveForm((p) => ({ ...p, startDate: val }))}
            />
            <DatePicker
              label="End Date (IST)"
              value={leaveForm.endDate}
              minDate={leaveForm.startDate}
              required
              clearable={false}
              onChange={(val) => setLeaveForm((p) => ({ ...p, endDate: val }))}
            />
          </div>
          <Input
            label="Reason"
            required
            placeholder="Reason for leave..."
            value={leaveForm.reason}
            onChange={(e) => setLeaveForm((p) => ({ ...p, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Review Leave Request Dialog */}
      <Dialog
        open={Boolean(reviewLeaveTarget)}
        onClose={() => setReviewLeaveTarget(null)}
        size="sm"
        title={`${reviewLeaveDecision === 'approved' ? 'Approve' : 'Reject'} Leave Request`}
        subtitle={reviewLeaveTarget ? `${formatIstDateDisplay(reviewLeaveTarget.startDate || reviewLeaveTarget.start_date, { compact: true })} → ${formatIstDateDisplay(reviewLeaveTarget.endDate || reviewLeaveTarget.end_date, { compact: true })}` : ''}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setReviewLeaveTarget(null)} disabled={reviewLeaveMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant={reviewLeaveDecision === 'approved' ? 'primary' : 'danger'}
              loading={reviewLeaveMutation.isPending}
              onClick={() =>
                reviewLeaveMutation.mutate({
                  leaveRequestId: reviewLeaveTarget.id,
                  decision: reviewLeaveDecision,
                  reviewNote: reviewLeaveNote.trim(),
                })
              }
            >
              Confirm {reviewLeaveDecision === 'approved' ? 'Approval' : 'Rejection'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Input
            label="Review Note (optional)"
            placeholder="Add supervisor note..."
            value={reviewLeaveNote}
            onChange={(e) => setReviewLeaveNote(e.target.value)}
          />
        </div>
      </Dialog>

      {photoModalOpen && Boolean(selectedStaff) ? (
        <Suspense fallback={null}>
          <PhotoCropDialog
            open={photoModalOpen && Boolean(selectedStaff)}
            onClose={() => setPhotoModalOpen(false)}
            saving={uploadStaffPhotoMutation.isPending}
            title={`Staff Photo: ${selectedStaff?.name || ''}`}
            onSave={({ base64, mimeType }) => {
              if (!selectedStaff) return;
              uploadStaffPhotoMutation.mutate({
                staffId: selectedStaff.dbId || selectedStaff.staffCode || selectedStaff.id,
                photoBase64: base64,
                mimeType,
              });
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
